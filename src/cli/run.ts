// run: 분리 → 이름 → 관절 후보 → 조립 → 검수 → 재시도 → 3안 → 미리보기 → 보고서.
import { join, resolve } from 'node:path';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { loadInput } from '../io/input.js';
import { readRaster, writePng, writeWebp, writeAnimatedWebp, sha256File } from '../io/image.js';
import { numberedSheet, referenceOverlay, handsSheet } from '../io/debug.js';
import { findSkinReference, measurePart } from '../core/measure.js';
import { nameParts, applyNameAnswers, NamingResult } from '../core/naming.js';
import { analyze, Analysis, PartInfo, SIDES } from '../core/assemble.js';
import { prepareRef } from '../core/refmatch.js';
import { placeWithReference, placeWithoutReference, PlaceResult } from '../solve/place.js';
import { Solver, SolveResult, SolvedRig } from '../solve/solve.js';
import { RigidInput } from '../solve/checks.js';
import { renderPreview, sideBySide, posesSheet, seamsSheet, FrameSet } from '../render/preview.js';
import { buildReport, reportMarkdown, Question, Answers, RunReport } from './report.js';
import { writeFixGuide, HandWrong } from '../guide/guide.js';
import { out, log, EXIT, version } from './main.js';

export interface RunOptions {
  input: string;
  ref?: string;
  out?: string;
  answers?: string;
  noAsk: boolean;
  name?: string;
  maxRefine: number;
  noPreview: boolean;
  keyTolerance?: number;
}

/** 지금 상황에서 물어볼 것들을 만든다. */
function buildQuestions(names: NamingResult, answers: Answers, place: PlaceResult | null): Question[] {
  const qs: Question[] = [];
  const has = (n: string): boolean => names.parts.some(p => p.name === n);
  const props = names.parts.filter(p => p.role === 'prop' && /^prop_\d+$/.test(p.name));
  const unsure = names.missing.length > 0 || names.minConfidence < 0.6 || props.length > 0;
  if (unsure) {
    const guess: Record<string, string> = {};
    for (const p of names.parts) guess[String(p.id)] = p.name;
    qs.push({
      id: 'parts', type: 'name_parts', blocking: true, show: 'debug/numbered.webp',
      ask: '번호 붙인 그림을 보고 파츠 이름을 확인해 주세요. 틀린 이름은 고치고, prop_번호로 남은 소품에는 이름(영문, 예: hat, staff)을 붙여 주세요. 소품이 어디에 붙는지 알면 attach에 적어 주세요 (head, hand_R, hand_L, torso, 다른 소품 이름). 비워 두면 기준 그림에서 찾아요.',
      guess,
      detail: names.parts.map(p => ({ id: p.id, name: p.name, confidence: Math.round(p.confidence * 100) / 100, why: p.why })),
      allowed: ['head', 'torso', 'arm_R', 'arm_L', 'hand_R', 'hand_L', 'leg_R', 'leg_L', 'hair_front', 'hair_back', '그 밖의 이름은 소품'],
      answered: !!answers.parts && props.every(p => answers.parts![String(p.id)] !== undefined),
    });
  }
  const check = (id: string, ask: string, options: string[], show: string): void => {
    qs.push({ id, type: 'choice', blocking: false, ask, options, show, answered: answers.checks?.[id] !== undefined, answer: answers.checks?.[id] });
  };
  // 손: 파츠마다 오른손인지 왼손인지 묻는다. 손등과 손바닥은 윤곽이 같아서 계산으로는 가릴 수 없다.
  const hands = names.parts.filter(p => p.role === 'hand' && p.side);
  if (hands.length === 2) for (const h of hands) {
    const arm = h.side === 'R' ? '화면 앞쪽 팔(캐릭터의 오른팔)' : '화면 뒤쪽 팔(캐릭터의 왼팔)';
    const want = h.side === 'R' ? '오른손' : '왼손';
    const m = place?.matches[h.name];
    const weak = m && m.score < 0.6 ? ` 기준 그림에서 이 손과 같은 모습을 찾지 못했어요 (맞춤 점수 ${m.score.toFixed(2)}). 기준 그림과 다르게 그려졌을 수 있으니 특히 잘 봐 주세요.` : '';
    check(`hand_${h.id}_is`, `${h.id}번 파츠(${h.name})는 오른손인가요, 왼손인가요? debug/hands.webp에서 이 파츠를 크게 보고 답해 주세요. 가리는 법: 손가락을 위로 세웠다고 할 때, 손바닥이 보이는 그림이면 엄지가 오른쪽에 있는 것이 오른손이고, 손등이 보이는 그림이면 엄지가 왼쪽에 있는 것이 오른손이에요. 이 파츠는 ${arm}에 붙어서 ${want}이어야 해요. 어느 손이 무엇을 쥐었는지로 짐작하지 말고 손 그림 자체를 보세요. 기준 그림이 있으면 그 팔의 손이 손등인지 손바닥인지도 견줘 보세요. 두 손이 서로 바뀐 것이면 도구가 바꿔 붙이고, 같은 쪽 손이 둘이면 그림을 다시 받아야 해요.${weak}`, ['right', 'left', 'unsure'], 'debug/hands.webp');
  }
  if (has('hair_front') && has('hair_back')) check('hair', '앞머리(hair_front)와 뒷머리(hair_back)가 바뀌지 않았나요?', ['ok', 'swapped', 'unsure'], 'debug/numbered.webp');
  check('view', '모든 파츠가 같은 시점(오른쪽을 보는 3/4 옆모습)으로 그려졌나요? 정면에서 본 파츠가 섞여 있으면 mixed라고 답해 주세요.', ['ok', 'mixed', 'unsure'], 'debug/numbered.webp');
  if (place) for (const pl of place.placements) if (pl.source === 'heuristic' || pl.confidence < 0.62) {
    check(`place_${pl.part}`, `${pl.part}의 자리가 맞나요? 기준 그림에서 또렷이 찾지 못해 어림으로 놓았어요. 틀리면 answers.json의 nudge에 { "${pl.part}": { "dx": 0, "dy": 0, "scale": 1 } } 꼴로 옮길 값을 적어 주세요 (머리 파츠 그림의 px 단위).`, ['ok', 'wrong', 'unsure'], 'candidates/1/poses.webp');
  }
  return qs;
}

function answerTemplate(qs: Question[], answers: Answers): Answers {
  const t: Answers = { parts: { ...(answers.parts ?? {}) }, attach: { ...(answers.attach ?? {}) }, checks: { ...(answers.checks ?? {}) }, nudge: { ...(answers.nudge ?? {}) } };
  for (const q of qs) {
    if (q.type === 'name_parts' && q.guess) for (const [id, name] of Object.entries(q.guess)) if (t.parts![id] === undefined) t.parts![id] = name;
    if (q.type === 'choice' && t.checks![q.id] === undefined) t.checks![q.id] = 'unsure';
  }
  return t;
}

/** 파츠별 관절 자리를 입력 그림 좌표로 모은다 (다른 파이프라인이 읽거나 정답지와 견주는 데 쓴다). */
function sheetJoints(r: SolvedRig, a: Analysis): Record<string, Record<string, [number, number]>> {
  const o: Record<string, Record<string, [number, number]>> = {};
  const put = (part: string, joint: string, p: [number, number] | undefined): void => { if (p && a.parts.has(part)) (o[part] ??= {})[joint] = [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]; };
  const c = r.choice;
  put('head', 'neck', c.neck?.child); put('torso', 'neck', c.neck?.parent);
  for (const s of SIDES) {
    put(`arm_${s}`, 'shoulder', c.shoulder[s]?.child); put('torso', `shoulder_${s}`, c.shoulder[s]?.parent);
    const e = c.elbow[s]; put(`arm_${s}`, 'elbow', e ? [e.x, e.y] : undefined);
    put(`arm_${s}`, 'wrist', c.wrist[s]?.parent); put(`hand_${s}`, 'wrist', c.wrist[s]?.child);
    put(`leg_${s}`, 'hip', c.hip[s]?.child); put('torso', `hip_${s}`, c.hip[s]?.parent);
    const k = c.knee[s], an = c.ankle[s];
    put(`leg_${s}`, 'knee', k ? [k.x, k.y] : undefined); put(`leg_${s}`, 'ankle', an ? [an.x, an.y] : undefined);
    const foot = a.leg[s]?.foot;
    put(`leg_${s}`, 'heel', foot?.heel); put(`leg_${s}`, 'toe', foot?.toe);
  }
  return o;
}

export async function cmdRun(o: RunOptions): Promise<number> {
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  const lap = (k: string, from: number): void => { timings[k] = Date.now() - from; };
  log(`[run] ${o.input} 읽는 중`);
  let t = Date.now();
  const input = await loadInput(o.input, { keyTolerance: o.keyTolerance });
  const name = o.name ?? input.name;
  const dir = o.out ?? join('out', name);
  await mkdir(dir, { recursive: true });
  const { split } = input;
  lap('split', t);
  log(`[run] 파츠 ${split.parts.length}개로 나눔`);

  // 이름 붙이기와 답 파일.
  t = Date.now();
  let answers: Answers = {};
  if (o.answers) answers = JSON.parse(await readFile(o.answers, 'utf8')) as Answers;
  const skin = findSkinReference(split.parts);
  const feats = split.parts.map(p => measurePart(p, skin));
  let names = nameParts(feats);
  const hinted: Record<string, string> = { ...input.nameHints, ...(answers.parts ?? {}) };
  if (Object.keys(hinted).length) names = applyNameAnswers(names, hinted);
  // 눈 확인 답에 따라 이름을 바꾼다 (이름이 틀렸던 것이지 그림 문제가 아니다).
  const swap = (a: string, b: string): void => {
    const pa = names.parts.find(p => p.name === a), pb = names.parts.find(p => p.name === b);
    if (pa && pb) names = applyNameAnswers(names, { [String(pa.id)]: b, [String(pb.id)]: a });
  };
  // 손 파츠가 오른손인지 왼손인지에 대한 답을 적용한다. 앞쪽 팔(R)에는 오른손, 뒤쪽 팔(L)에는 왼손이 붙어야 한다.
  const handWrong: HandWrong[] = [];
  let handsSwapped = false;
  {
    const hs = names.parts.filter(p => p.role === 'hand' && p.side);
    const known = (v?: string): v is 'right' | 'left' => v === 'right' || v === 'left';
    const need = (side?: string): 'right' | 'left' => (side === 'R' ? 'right' : 'left');
    if (hs.length === 2) {
      const [a, b] = hs, sa = answers.checks?.[`hand_${a.id}_is`], sb = answers.checks?.[`hand_${b.id}_is`];
      if (known(sa) && known(sb)) {
        // 둘 다 반대쪽 손이면 이름이 바뀐 것이라 바꿔 붙인다. 같은 쪽 손이 둘이면 한 장은 그림을 다시 받아야 한다.
        if (sa !== need(a.side) && sb !== need(b.side)) { swap(a.name, b.name); handsSwapped = true; }
        else for (const [h, v] of [[a, sa], [b, sb]] as const) if (v !== need(h.side)) handWrong.push({ part: h.name, id: h.id, is: v });
      }
    }
  }
  if (answers.checks?.hair === 'swapped') swap('hair_front', 'hair_back');
  lap('naming', t);

  const labels = new Map(names.parts.map(n => [n.id, n.name]));
  // 입력이 바로 이 결과의 parts 폴더면 지우지 않는다 (다시 받은 파츠를 덮어쓴 뒤 다시 돌리는 경우).
  if (resolve(o.input) !== resolve(join(dir, 'parts'))) await rm(join(dir, 'parts'), { recursive: true, force: true });
  for (const p of split.parts) await writePng(join(dir, 'parts', `${labels.get(p.id)}.png`), p.image);
  await writeWebp(join(dir, 'debug', 'numbered.webp'), numberedSheet(input.sheet, split, labels));
  // 손을 크게 보는 그림 (눈 확인용): 손 파츠와 기준 그림을 나란히.
  const handParts = names.parts.filter(p => p.role === 'hand');
  if (handParts.length) {
    const refEarly = o.ref ?? input.autoRef;
    await writeWebp(join(dir, 'debug', 'hands.webp'), await handsSheet(handParts.map(h => ({ piece: split.parts.find(p => p.id === h.id)!, label: `${h.id} ${h.name.toUpperCase()}` })), refEarly ? await readRaster(refEarly) : undefined), 90);
  }
  await writeFile(join(dir, 'parts', 'parts.json'), JSON.stringify({
    sheet: split.sheet, mode: split.mode, key: split.key,
    parts: split.parts.map(p => { const f = feats.find(q => q.id === p.id)!, n = names.parts.find(q => q.id === p.id)!; return { id: p.id, name: n.name, role: n.role, confidence: +n.confidence.toFixed(2), why: n.why, box: p.box, area: p.area, length: f.length, width: +f.maxWidth.toFixed(1), skin: +f.skin.toFixed(3) }; }),
    dropped: split.dropped, warnings: split.warnings,
  }, null, 1));

  // 답이 꼭 필요한지.
  const firstQs = buildQuestions(names, answers, null);
  const blocking = firstQs.filter(q => q.blocking && !q.answered);
  if (blocking.length && !o.noAsk) {
    await writeFile(join(dir, 'questions.json'), JSON.stringify({ version: 1, questions: firstQs, how: 'answers.template.json을 고쳐 answers.json으로 저장하고 --answers로 넘겨 다시 실행하세요. --no-ask를 주면 지금 추정대로 끝까지 가요.' }, null, 1));
    await writeFile(join(dir, 'answers.template.json'), JSON.stringify(answerTemplate(firstQs, answers), null, 1));
    log('[run] 파츠 이름에 답이 필요해서 멈춰요');
    out({ status: 'needs_input', out: dir, questions: join(dir, 'questions.json'), answer_template: join(dir, 'answers.template.json'), show: [join(dir, 'debug', 'numbered.webp')], reason: names.missing.length ? 'ROLE_MISSING' : names.minConfidence < 0.6 ? 'NAMES_UNSURE' : 'PROP_UNNAMED' });
    return EXIT.NEEDS_INPUT;
  }

  // 분석과 자리 찾기.
  t = Date.now();
  const infos: PartInfo[] = names.parts.map(n => ({ piece: split.parts.find(p => p.id === n.id)!, named: n, feats: feats.find(f => f.id === n.id)! }));
  const analysis = analyze(infos);
  if (!analysis.torso) { out({ status: 'error', error: '몸통 파츠를 찾지 못했어요. answers.json의 parts에서 몸통 번호에 torso를 지정해 주세요.', show: [join(dir, 'debug', 'numbered.webp')] }); return EXIT.ERROR; }
  const refPath = o.ref ?? input.autoRef;
  let place: PlaceResult;
  if (refPath) {
    log(`[run] 기준 그림 ${refPath}에서 파츠 자리 찾는 중`);
    const refRaster = await readRaster(refPath);
    const ref = prepareRef(refRaster);
    place = placeWithReference(analysis, ref, answers.attach ?? {}, m => log(`[ref] ${m}`));
    // 기준 그림에서 찾은 자리를 눈으로 확인하는 그림. 앞에 그려지는 파츠가 위에 오게 그린다.
    const seen = Object.entries(place.found).filter(([n]) => (place.matches[n]?.score ?? 0) >= 0.6 && analysis.parts.has(n));
    const backToFront = ['hair_back', 'leg_L', 'leg_R', 'torso', 'head', 'hand_L', 'hand_R'];
    seen.sort((x, y) => (backToFront.indexOf(x[0]) < 0 ? 50 : backToFront.indexOf(x[0])) - (backToFront.indexOf(y[0]) < 0 ? 50 : backToFront.indexOf(y[0])));
    await writeWebp(join(dir, 'debug', 'reference.webp'), referenceOverlay(refRaster, seen.map(([n, xf]) => ({ piece: analysis.parts.get(n)!.piece, xf, label: String(analysis.parts.get(n)!.named.id) }))), 84);
  } else place = placeWithoutReference(analysis);
  // 답 파일의 미세 이동.
  for (const [part, n] of Object.entries(answers.nudge ?? {})) {
    const pl = place.placements.find(p => p.part === part);
    if (!pl || pl.mode !== 'relative') continue;
    pl.tx += n.dx ?? 0; pl.ty += n.dy ?? 0; pl.scale *= n.scale ?? 1; pl.source = 'answer'; pl.confidence = 1;
  }
  lap('reference', t);

  // 눈 확인 상태.
  const qs = buildQuestions(names, answers, place);
  const choice = qs.filter(q => q.type === 'choice');
  const eyeFailed: string[] = [];
  for (const h of handWrong) eyeFailed.push(`${h.id}번 손 파츠(${h.part})가 ${h.is === 'left' ? '왼손' : '오른손'}으로 그려져 있다고 답함. ${h.part.endsWith('_R') ? '화면 앞쪽 팔(캐릭터의 오른팔)에는 오른손' : '화면 뒤쪽 팔(캐릭터의 왼팔)에는 왼손'}이 필요해요. 리그에서 뒤집지 않고 그림을 다시 받아야 해요`);
  if (answers.checks?.view === 'mixed') eyeFailed.push('시점이 다른 파츠가 섞여 있다고 답함');
  for (const q of choice) if (q.id.startsWith('place_') && q.answer === 'wrong' && !answers.nudge?.[q.id.slice(6)]) eyeFailed.push(`${q.id.slice(6)}의 자리가 틀렸다고 답함 (nudge 값이 필요해요)`);
  const pending = choice.filter(q => !q.answered || q.answer === 'unsure').map(q => q.id);

  // 풀기.
  t = Date.now();
  const scaleSets: Record<string, Record<string, number>> = { sheet: {} };
  const scaleNotes: Record<string, string> = { sheet: '시트에 그려진 크기 그대로' };
  if (place.scaleHints) {
    scaleSets.reference = place.scaleHints;
    scaleNotes.reference = `기준 그림의 비율로 (${Object.entries(place.scaleHints).filter(([k]) => !k.endsWith('_L')).map(([k, v]) => `${k.replace('_R', '')} ${v.toFixed(2)}배`).join(', ')})`;
  }
  const solver = new Solver({
    analysis, skin, placements: place.placements, scaleSets, scaleNotes, name, maxRefine: o.maxRefine,
    eye: { pending: pending.length, failed: eyeFailed }, refCentres: Object.keys(place.refCentres).length ? place.refCentres : undefined,
    progress: m => log(`[solve] ${m}`),
  });
  const solved: SolveResult = solver.solve();
  lap('solve', t);
  if (!solved.rigs.length) { out({ status: 'error', error: '리그를 하나도 만들지 못했어요.' }); return EXIT.ERROR; }
  log(`[run] ${solved.considered}개 조합을 검수했고 (시도 ${solved.attempts.length}번) ${solved.rigs.length}안을 골랐어요`);

  // 출력.
  t = Date.now();
  const sha = await sha256File(input.hashPath);
  const ver = await version();
  await rm(join(dir, 'candidates'), { recursive: true, force: true });
  const sets: FrameSet[] = [];
  const PW = 340, PH = 440;
  for (let i = 0; i < solved.rigs.length; i++) {
    const r: SolvedRig = solved.rigs[i], id = i + 1, cdir = join(dir, 'candidates', String(id));
    await mkdir(cdir, { recursive: true });
    r.built.rig.source = { image: o.input, sha256: sha, size: [split.sheet.w, split.sheet.h], ...(refPath ? { reference: refPath } : {}) };
    r.built.rig.meta = { tool: 'madirig', version: ver, candidate: id, score: r.score, pass: r.pass, variant: r.variant, scale: r.choice.scale, blend: r.choice.blend, summary: r.summary, sheet_joints: sheetJoints(r, analysis) };
    await writeFile(join(cdir, 'rig.json'), JSON.stringify(r.built.rig));
    await writeFile(join(cdir, 'score.json'), JSON.stringify({ candidate: id, score: r.score, pass: r.pass, variant: r.variant, summary: r.summary, diff: r.diff, joints: r.joints, global: r.global, picks: { neck: r.choice.neck, shoulder: r.choice.shoulder, elbow: r.choice.elbow, wrist: r.choice.wrist, hip: r.choice.hip, knee: r.choice.knee, ankle: r.choice.ankle }, scale: r.choice.scale, blend: r.choice.blend }, null, 1));
    if (!o.noPreview) {
      log(`[run] ${id}안 미리보기 그리는 중`);
      const fs = renderPreview(r.built, PW, PH, `${id}  ${r.score.toFixed(1)}`);
      sets.push(fs);
      await writeAnimatedWebp(join(cdir, 'preview.webp'), fs.frames, fs.delays, 78);
      await writeWebp(join(cdir, 'poses.webp'), posesSheet(r.built), 86);
      const inputs = new Map<string, RigidInput>();
      for (const j of r.built.joints) {
        if (j.kind !== 'rigid') continue;
        const [kind, side] = j.name.split('_');
        const pick = kind === 'neck' ? r.choice.neck : (r.choice as unknown as Record<string, Record<string, typeof r.choice.neck>>)[kind]?.[side];
        const inp = pick ? solver.rigidInput(j.name, pick, r.choice.scale) : null;
        if (inp) inputs.set(j.name, inp);
      }
      await writeWebp(join(cdir, 'seams.webp'), seamsSheet(r.built, r.joints, inputs), 88);
    }
  }
  if (!o.noPreview && sets.length) {
    const cmp = sideBySide(sets);
    await writeAnimatedWebp(join(dir, 'compare.webp'), cmp.frames, cmp.delays, 76);
  }
  await writeFile(join(dir, 'attempts.jsonl'), solved.attempts.map(a => JSON.stringify(a)).join('\n') + '\n');
  await writeFile(join(dir, 'questions.json'), JSON.stringify({ version: 1, questions: qs, how: 'answers.template.json을 고쳐 answers.json으로 저장하고 --answers로 넘겨 다시 실행하세요.' }, null, 1));
  await writeFile(join(dir, 'answers.template.json'), JSON.stringify(answerTemplate(qs, answers), null, 1));
  lap('output', t);

  // 수정 가이드.
  t = Date.now();
  await rm(join(dir, 'fix-guide'), { recursive: true, force: true });
  const guide = await writeFixGuide({ dir, name, solved, solver, analysis, refPath, eyeFailed, answers, key: split.key, layerConflicts: place.layerConflicts, handWrong });
  lap('guide', t);
  timings.total = Date.now() - t0;

  const report: RunReport = buildReport({ dir, name, version: ver, input: o.input, sha, sheet: split.sheet, refPath, names, split, place, solved, questions: qs, pending, eyeFailed, guide, timings, preview: !o.noPreview, noAsk: o.noAsk, handsSwapped });
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 1));
  await writeFile(join(dir, 'REPORT.md'), reportMarkdown(report, solved.rigs));
  const anyPass = solved.rigs.some(r => r.pass);
  out({
    status: anyPass ? 'ok' : 'below', out: dir, best: 1,
    candidates: solved.rigs.map((r, i) => ({ id: i + 1, score: r.score, pass: r.pass, rig: join(dir, 'candidates', String(i + 1), 'rig.json') })),
    show: report.show.map(s => join(dir, s)), report: join(dir, 'REPORT.md'),
    fix_guide: guide ? join(dir, guide.file) : null,
    pending_checks: pending, problems: report.problems.map(p => p.code).filter((c, i, a) => a.indexOf(c) === i),
  });
  return anyPass ? EXIT.OK : EXIT.BELOW;
}
