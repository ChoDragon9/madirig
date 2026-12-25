// run 명령을 처음부터 끝까지 돌려 보는 테스트. 가짜 파츠 시트를 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawPuppetSheet, drawPuppetReference, PuppetOptions, PuppetRefOptions, SEEN } from './helpers/puppet.js';
import { writePng, readRaster } from '../src/io/image.js';
import { cmdRun, RunOptions, lookAbout } from '../src/cli/run.js';
import { LOOKS_OK, lookNames, Looks } from './helpers/looks.js';
import { checkRig, loadRig } from '../src/cli/rigfile.js';
import { EXIT } from '../src/cli/main.js';
import { propOrder } from '../src/solve/place.js';
import { buildZip, crc32 } from '../src/io/zip.js';
import { iGa, eulReul, waGwa } from '../src/core/ko.js';
import type { Raster } from '../src/core/raster.js';
import type { RunReport } from '../src/cli/report.js';

const exists = async (p: string): Promise<boolean> => { try { await access(p); return true; } catch { return false; } };

/** 표준 출력으로 나온 한 줄 JSON에서 테스트가 보는 것. */
type Stdout = { status?: string; reason?: string; message?: string; anatomy?: Array<{ part: string; id: number; code?: string; why: string }>; attach?: Array<{ part: string; code: string; guess: string | null; options: string[] }> };

/**
 * 가짜 시트와 가짜 기준 그림을 만들어 run을 돌린다.
 * 기준 그림은 시트 옆에 <이름>_ref.png로 두어 run이 알아서 찾게 한다. ref에 null을 주면 기준 그림 없이 돌린다.
 */
async function run(opts: PuppetOptions, extra: Partial<RunOptions> = {}, name = 'puppet', ref: PuppetRefOptions | null = {}, into?: string, looks: Looks | false = LOOKS_OK): Promise<{ code: number; dir: string; sheet: string; refPath: string | null; answers?: string; report: RunReport | null; out: Stdout }> {
  const base = await mkdtemp(join(tmpdir(), 'madirig-'));
  const sheet = join(base, `${name}_parts.png`);
  await writePng(sheet, drawPuppetSheet(opts));
  const refPath = ref ? join(base, `${name}_ref.png`) : null;
  if (ref && refPath) await writePng(refPath, drawPuppetReference(opts, ref));
  // 눈으로 본 답(tests/helpers/looks.ts)을 답 파일에 합친다. 테스트가 직접 적은 답이 먼저다. 묻는 길 자체는 looks에 false를 줘서 따로 시험한다.
  if (looks) {
    const given = extra.answers ? JSON.parse(await readFile(extra.answers, 'utf8')) as { checks?: Record<string, string> } : {};
    const file = extra.answers ?? join(base, 'answers.json');
    await writeFile(file, JSON.stringify({ ...given, checks: { ...(await lookNames(looks, sheet, refPath)), ...(given.checks ?? {}) } }));
    extra = { ...extra, answers: file };
  }
  // into를 주면 앞선 실행의 결과 폴더에 다시 쓴다 (옛 결과가 남지 않는지 보려고).
  const dir = into ?? join(base, 'out');
  // 표준 출력의 JSON은 테스트 출력에 섞이지 않게 잠시 막고 따로 모은다.
  const write = process.stdout.write.bind(process.stdout), err = process.stderr.write.bind(process.stderr);
  let buf = '';
  process.stdout.write = ((s: string) => { buf += s; return true; }) as typeof process.stdout.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  let code: number;
  // 손 인식 모델은 따로 시험한다 (tests/vision.test.ts). 여기서는 꺼서 빨리 돈다.
  try { code = await cmdRun({ input: sheet, out: dir, noAsk: true, noPreview: true, noVision: true, maxRefine: 40, ...extra }); }
  finally { process.stdout.write = write; process.stderr.write = err; }
  const report = await exists(join(dir, 'report.json')) ? JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as RunReport : null;
  let out: Stdout = {};
  try { out = JSON.parse(buf.trim().split('\n').pop() ?? '{}') as Stdout; } catch { /* JSON이 아니면 비워 둔다 */ }
  return { code, dir, sheet, refPath, answers: extra.answers, report, out };
}

/** 눈 확인 질문에 모두 답한 답 파일을 같이 주고 run을 돌린다. more로 답을 더한다. */
async function runSeen(opts: PuppetOptions, extra: Partial<RunOptions> = {}, ref: PuppetRefOptions | null = {}, into?: string, more: Record<string, string> = {}, looks: Looks = LOOKS_OK): ReturnType<typeof run> {
  const answers = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
  // 이름 없는 소품(11번)은 이름까지 답해야 합격이다 (가5).
  await writeFile(answers, JSON.stringify({ ...(opts.prop ? { parts: { '11': 'stick' } } : {}), checks: { ...SEEN, ...(opts.prop ? { place_stick: 'ok' } : {}), ...more } }));
  return run(opts, { answers, ...extra }, 'puppet', ref, into, looks);
}

test('눈 확인: 아무도 보지 않은 리그는 합격이 아니라 확인 필요(종료 코드 5)이고, 무엇을 봐야 하는지 적힌다', async () => {
  const r = await run({});
  assert.equal(r.code, EXIT.REVIEW); assert.equal(r.report!.status, 'review'); assert.ok(r.report!.candidates.every(c => !c.pass && c.verdict === 'review'));
  assert.ok(r.report!.problems.some(p => p.code === 'EYE_CHECK_PENDING'));
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered: boolean }> };
  assert.deepEqual(q.questions.filter(x => !x.answered).map(x => x.id).sort(), Object.keys(SEEN).sort());
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /확인 필요/);
});

test('정상 시트: 눈 확인까지 답하면 합격한 안이 나오고 리그 파일이 검사를 통과한다', async () => {
  const r = await runSeen({});
  assert.equal(r.code, EXIT.OK);
  assert.ok(r.report);
  assert.equal(r.report.status, 'ok');
  assert.ok(r.report.candidates.length >= 1 && r.report.candidates.length <= 3);
  assert.ok(r.report.candidates[0].pass);
  for (const c of r.report.candidates) {
    const rig = await loadRig(join(r.dir, c.files.rig));
    assert.equal(rig.format, 'madirig-rig-1');
    const images = new Map<string, Raster>(); for (const p of rig.parts) images.set(p.name, await readRaster(join(r.dir, c.files.rig, '..', p.image)));
    const lines = checkRig(rig, images, new Set(rig.parts.map(p => p.image)));
    for (const line of lines) assert.ok(line.pass, `${c.id}안 ${line.id} ${line.label}: ${line.text}`);
    // 표에서 리그 파일로 재는 검사가 빠지지 않았는지.
    for (const id of ['마1', '마2', '라2', '라3', '라4', '라6', '라7', '라8', '라9', '다6', '다9', '다10']) assert.ok(lines.some(l => l.id === id), id);
    for (const id of ['다1', '다2', '다3', '다4', '다5', '다6', '다7', '차9']) assert.ok(c.checks.some(l => l.id === id), `보고서의 ${id}`);
    assert.ok(rig.limits.arm_R_lo[0] <= -120 && rig.limits.leg_R_lo[1] >= 120, `앉고 달리는 데 쓰는 각도까지는 접히지 않고 굽어야 한다 (${rig.limits.arm_R_lo}, ${rig.limits.leg_R_lo})`);
    assert.ok(rig.ik.length >= 4, '팔다리 IK가 있어야 한다');
    assert.ok(rig.meta && (rig.meta as Record<string, unknown>).sheet_joints);
  }
  for (const f of ['REPORT.md', 'attempts.jsonl', 'questions.json', 'answers.template.json', 'debug/numbered.webp', 'parts/parts.json', 'parts/head.png']) assert.ok(await exists(join(r.dir, f)), f);
  assert.equal(r.report.fix_guide, null, '정상 시트에는 수정 가이드가 없어야 한다');
});

test('같은 입력이면 같은 rig.json이 나온다', async () => {
  const a = await run({}), b = await run({});
  for (const c of a.report!.candidates) {
    const x = JSON.parse(await readFile(join(a.dir, c.files.rig), 'utf8')), y = JSON.parse(await readFile(join(b.dir, c.files.rig), 'utf8'));
    delete x.source; delete y.source; // 경로만 다르다
    assert.deepEqual(x, y);
  }
});

test('미리보기: 움직이는 webp와 자세 표, 이음매 확대가 나온다', async () => {
  const r = await run({}, { noPreview: false });
  assert.ok(await exists(join(r.dir, 'compare.webp')));
  for (const f of ['preview.webp', 'poses.webp', 'seams.webp']) assert.ok(await exists(join(r.dir, 'candidates', '1', f)), f);
  const { imageInfo } = await import('../src/io/image.js');
  const info = await imageInfo(join(r.dir, 'candidates', '1', 'preview.webp'));
  assert.equal(info.format, 'webp');
  assert.ok(info.pages > 20, `프레임 ${info.pages}장`);
});

/** 1안에 쓴 손의 배율과, 그 까닭이 적힌 한 줄. */
async function handScale(r: { dir: string; report: RunReport | null }): Promise<{ R: number; L: number; summary: string; notes: string }> {
  const c = r.report!.candidates[0], m = JSON.parse(await readFile(join(r.dir, c.files.rig), 'utf8')).meta.scale as Record<string, number>;
  return { R: m.hand_R ?? 1, L: m.hand_L ?? 1, summary: c.summary, notes: await readFile(join(r.dir, 'attempts.jsonl'), 'utf8') };
}
const near = (v: number, want: number, tol = 0.05): boolean => Math.abs(v / want - 1) <= tol;

test('손 크기: 소매가 손목보다 넓어도 손을 키우지 않는다. 기준 그림의 손이 0.8배면 0.8배로 쓴다', async () => {
  // 하나씩 돌린다. run은 표준 출력을 잠시 가로채서, 함께 돌리면 뒤따르는 테스트의 결과가 사라진다.
  const go = async (ref: PuppetRefOptions): Promise<Awaited<ReturnType<typeof handScale>>> => handScale(await run({ sleeves: true }, {}, 'puppet', ref));
  const wide = await go({}), hidden = await go({ hideHands: true }), small = await go({ handScale: 0.8 });
  // 배율을 찾는 걸음보다 작은 차이는 잰 오차라서, 손을 바꾸지 않는다.
  assert.deepEqual([wide.R, wide.L], [1, 1]); assert.match(wide.summary, /기준 그림을 따라/);
  // 기준 그림에서 손을 못 찾아도 소매면 그려진 그대로다.
  assert.deepEqual([hidden.R, hidden.L], [1, 1]); assert.match(hidden.summary, /소매 끝이라/); assert.match(hidden.notes, /소매라서 손 크기를 바꾸지 않음/);
  assert.ok(near(small.R, 0.8) && near(small.L, 0.8), `기준 그림의 손 0.8배: ${small.R}, ${small.L}`); assert.equal(small.R, small.L);
  assert.match(small.notes, /기준 그림의 손이 몸에 견줘 0\.\d\d배라 손 크기를 1\.00배에서 0\.\d\d배로 바꿈/);
});

test('손 크기: 소매 끝에 살 그루터기가 조금 나온 팔에서 손을 소매 폭에 맞춰 키우지 않는다', async () => {
  const s = await handScale(await run({ sleeves: true, stub: true }));
  assert.ok(s.R <= 1.05 && s.L <= 1.05, `${s.R}, ${s.L}`); assert.doesNotMatch(s.summary, /손목 폭에 맞춰/);
});

test('손 크기: 살갗끼리 만나는 손목이면 손목 폭에 맞춘다', async () => {
  const r = await run({}), s = await handScale(r);
  assert.ok(s.R > 1.08 && s.R <= 1.3 * 1.06 && s.R === s.L, `${s.R}, ${s.L}`); assert.match(s.summary, /손목 폭에 맞춰/);
  assert.ok(!r.report!.candidates[0].joints.some(j => j.joint.startsWith('wrist') && j.fails.includes('WIDTH_MISMATCH')));
});

test('망가뜨린 입력: 손목 폭을 줄이면 윤곽선의 턱을 보고 답하게 하고, 문제라고 답하면 불합격과 수정 가이드를 낸다', async () => {
  const first = await runSeen({ thinWrist: true }), step = first.report!.candidates[0].checks.find(l => l.id === '다4' && l.where === '앞쪽 손목')!;
  // 폭 차이는 알림이고, 폭이 달라서 생긴 턱(다4)은 맞는 그림에도 있어서 보고 정하게 한다. 답하기 전에는 합격이 아니다.
  assert.equal(first.code, EXIT.REVIEW); assert.equal(step.grade, 'warn'); assert.equal(step.pass, false); assert.match(step.text, /폭이 달라서/);
  const r = await runSeen({ thinWrist: true }, {}, {}, undefined, Object.fromEntries(first.report!.candidates.flatMap(c => c.checks).filter(l => l.look).map(l => [l.look!.id, 'problem'])));
  assert.equal(r.code, EXIT.BELOW);
  assert.ok(r.report!.problems.some(p => p.code === 'CONTOUR_STEP' && p.kind === 'parts'));
  assert.ok(r.report!.candidates[0].checks.some(l => l.id === '다5' && l.where === '앞쪽 손목' && l.grade === 'info' && !l.pass), '까닭은 폭 차이로 적힌다');
  assert.ok(r.report!.fix_guide);
  assert.ok(r.report!.fix_guide.items.some(i => i.part === 'hand_R' && i.code.includes('CONTOUR_STEP')));
  const md = await readFile(join(r.dir, r.report!.fix_guide.file), 'utf8');
  assert.match(md, /```text/);
  assert.match(md, /저장 이름: `hand_R\.png`/);
  assert.ok(await exists(join(r.dir, r.report!.fix_guide.zip)));
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'hand_R.png')));
});

test('망가뜨린 입력: 팔 위쪽 끝을 자르면 합격하지 못하고 그 팔을 다시 받으라고 한다', async () => {
  // 짧아진 팔은 좌우 길이 차(나11)로 드러난다. 그 기준에는 출처가 없어 불합격이 아니라 경고다: 보고 답하기 전에는 합격이 아니다.
  const r = await runSeen({ cutArmTop: true });
  assert.equal(r.code, EXIT.REVIEW);
  assert.ok(r.report!.candidates[0].checks.some(l => l.id === '나11' && l.grade === 'warn' && !l.pass));
  assert.ok(r.report!.candidates.every(c => !c.pass));
  assert.ok(r.report!.fix_guide, '수정 가이드가 있어야 한다');
  assert.ok(r.report!.fix_guide.items.some(i => i.part === 'arm_R'));
});

test('망가뜨린 입력: 손 살색이 다르면 색 문제를 잡는다', async () => {
  // 톤이 다른 손은 계산만으로는 손인지 확신하지 못한다. 비서가 이름을 답해 준 상황을 만든다.
  const first = await run({ offColorHand: true });
  const guess = JSON.parse(await readFile(join(first.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string> };
  const answers = join(first.dir, 'answers.json');
  const parts: Record<string, string> = {};
  for (const [id, name] of Object.entries(guess.parts)) parts[id] = /^prop_/.test(name) ? 'hand_R' : name === 'hand_R' ? 'hand_L' : name;
  await writeFile(answers, JSON.stringify({ parts }));
  const r = await run({ offColorHand: true }, { answers });
  assert.ok(r.report!.problems.some(p => p.code === 'COLOR_MISMATCH'), JSON.stringify(r.report!.problems.map(p => p.code)));
  assert.ok(r.report!.fix_guide?.items.some(i => i.code.includes('COLOR_MISMATCH')));
});

test('비서 왕복: 이름 모르는 소품이 있으면 멈춰서 묻고, 답을 주면 끝까지 간다', async () => {
  const base = await mkdtemp(join(tmpdir(), 'madirig-'));
  const sheet = join(base, 'ask_parts.png');
  await writePng(sheet, drawPuppetSheet({ prop: true }));
  await writePng(join(base, 'ask_ref.png'), drawPuppetReference({ prop: true }));
  const dir = join(base, 'out');
  const quiet = async (o: RunOptions): Promise<{ code: number; out: string }> => {
    const write = process.stdout.write.bind(process.stdout), err = process.stderr.write.bind(process.stderr);
    let buf = '';
    process.stdout.write = ((s: string) => { buf += s; return true; }) as typeof process.stdout.write;
    process.stderr.write = (() => true) as typeof process.stderr.write;
    try { return { code: await cmdRun(o), out: buf }; } finally { process.stdout.write = write; process.stderr.write = err; }
  };
  const first = await quiet({ input: sheet, out: dir, noAsk: false, noPreview: true, maxRefine: 40 });
  assert.equal(first.code, EXIT.NEEDS_INPUT);
  const res = JSON.parse(first.out) as { status: string; questions: string; answer_template: string; show: string[] };
  assert.equal(res.status, 'needs_input');
  assert.ok(await exists(res.questions) && await exists(res.show[0]));
  const q = JSON.parse(await readFile(res.questions, 'utf8')) as { questions: Array<{ id: string; blocking: boolean }> };
  assert.ok(q.questions.some(x => x.id === 'parts' && x.blocking));
  // 답: 소품에 이름을 붙이고 눈 확인에 답한다.
  const t = JSON.parse(await readFile(res.answer_template, 'utf8')) as { parts: Record<string, string>; checks: Record<string, string> };
  for (const [id, name] of Object.entries(t.parts)) if (/^prop_/.test(name)) t.parts[id] = 'stick';
  t.checks = { hair: 'ok', view: 'ok' };
  for (const [id, name] of Object.entries(t.parts)) { if (name === 'hand_R') t.checks[`hand_${id}_is`] = 'right'; if (name === 'hand_L') t.checks[`hand_${id}_is`] = 'left'; }
  const answers = join(dir, 'answers.json');
  await writeFile(answers, JSON.stringify(t));
  // 이름을 알고 나면 사전 검수가 돈다. 계산으로 가리지 못한 좌우 방향은 리깅하기 전에 한꺼번에 묻는다 (검사 기준표 나5).
  const asked = await quiet({ input: sheet, out: dir, answers, noAsk: false, noPreview: true, maxRefine: 40 });
  assert.equal(asked.code, EXIT.NEEDS_INPUT);
  assert.equal((JSON.parse(asked.out) as { reason: string }).reason, 'ANATOMY_CHECK_NEEDED');
  assert.ok(!(await exists(join(dir, 'candidates'))), '답을 받기 전에는 리깅하지 않는다');
  const q2 = JSON.parse(await readFile(join(dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; answered: boolean; options: string[]; show?: string }> };
  const lookQs = q2.questions.filter(x => x.id.startsWith('look_'));
  assert.ok(lookQs.length > 0 && lookQs.every(x => x.blocking && !x.answered && x.options.join() === 'ok,problem,unsure' && x.show));
  const t2 = JSON.parse(await readFile(join(dir, 'answers.template.json'), 'utf8')) as { checks: Record<string, string> };
  for (const x of lookQs) assert.ok(x.id in t2.checks, `${x.id}: 답 틀에 자리가 있어야 한다`);
  // unsure는 답이 아니다. 다시 묻는다.
  await writeFile(answers, JSON.stringify({ ...t, checks: { ...t.checks, ...Object.fromEntries(lookQs.map(x => [x.id, 'unsure'])) } }));
  assert.equal((await quiet({ input: sheet, out: dir, answers, noAsk: false, noPreview: true, maxRefine: 40 })).code, EXIT.NEEDS_INPUT);
  await writeFile(answers, JSON.stringify({ ...t, checks: { ...t.checks, ...Object.fromEntries(lookQs.map(x => [x.id, 'ok'])) } }));
  const second = await quiet({ input: sheet, out: dir, answers, noAsk: false, noPreview: true, maxRefine: 40 });
  assert.notEqual(second.code, EXIT.NEEDS_INPUT);
  assert.notEqual(second.code, EXIT.ERROR);
  const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as RunReport;
  assert.ok(report.parts.some(p => p.name === 'stick'));
  assert.equal(report.placements.find(p => p.part === 'stick')?.on, 'hand_R', '막대는 기준 그림에서 쥐고 있는 앞쪽 손에 붙어야 한다');
  assert.ok(!report.eye.pending.some(q => q.startsWith('hand_')), JSON.stringify(report.eye.pending));
  assert.ok(await exists(join(dir, 'debug', 'hands.webp')), '손을 크게 보는 그림이 있어야 한다');
});

type Stopped = { status: string; next: string[]; parts: Array<{ id: number; name: string; role: string }>; anatomy: { verdict: string; hands_swapped: boolean; items: Array<{ check: string; part: string; id: number; verdict: string; code?: string }> }; fix_guide: { file: string; items: Array<{ part: string; code: string }> } | null };
const stopped = (r: { report: RunReport | null }): Stopped => r.report as unknown as Stopped;

test('해부학 사전 검수: 윤곽이 대칭인 손과 곧은 팔은 묻지 않고 통과한다', async () => {
  const r = await runSeen({});
  assert.equal(r.code, EXIT.OK);
  assert.equal(r.report!.anatomy.verdict, 'pass');
  assert.ok(r.report!.anatomy.items.some(i => i.check === 'hand_side' && i.verdict === 'pass'));
  assert.ok(r.report!.anatomy.items.some(i => i.check === 'arm_bend' && i.verdict === 'pass'));
  assert.ok(await exists(join(r.dir, 'anatomy.json')));
});

test('해부학 사전 검수: 엄지가 있는 손은 답이 없으면 리깅하지 않고 멈춘다 (--no-ask로도 못 건너뛴다)', async () => {
  const r = await run({ thumbs: true });
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.equal(stopped(r).status, 'needs_input');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '리깅 결과가 있으면 안 된다');
  const hands = stopped(r).parts.filter(p => p.role === 'hand');
  assert.equal(hands.length, 2);
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; show: string; blocking: boolean; options?: string[] }> };
  for (const h of hands) for (const k of ['surface', 'thumb', 'is']) {
    const hq = q.questions.find(x => x.id === `hand_${h.id}_${k}`);
    assert.ok(hq, `hand_${h.id}_${k}`);
    assert.equal(hq!.show, 'debug/hands.webp');
    assert.equal(hq!.blocking, true);
  }
  assert.ok(await exists(join(r.dir, 'debug', 'hands.webp')));
  assert.ok(stopped(r).anatomy.items.filter(i => i.code === 'HAND_SIDE_UNKNOWN').length === 2);
});

test('해부학 사전 검수: 두 손이 모두 왼손이면 리깅하지 않고 앞쪽 팔의 손을 다시 받으라고 한다', async () => {
  const first = await run({ thumbs: true });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks: Record<string, string> = { hair: 'ok', view: 'ok' };
  for (const h of hands) { checks[`hand_${h.id}_surface`] = 'palm'; checks[`hand_${h.id}_thumb`] = 'left'; checks[`hand_${h.id}_is`] = 'left'; }
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.equal(stopped(r).status, 'blocked');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '손이 틀린 채로 리깅하면 안 된다');
  const items = stopped(r).fix_guide?.items ?? [];
  assert.equal(items.filter(i => i.code === 'HAND_WRONG_SIDE').length, 1);
  assert.equal(items.find(i => i.code === 'HAND_WRONG_SIDE')!.part, 'hand_R');
  const md = await readFile(join(r.dir, stopped(r).fix_guide!.file), 'utf8');
  assert.match(md, /오른손으로 다시 그려/);
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'hand_R.png')));
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /리깅하지 않음/);
});

test('해부학 사전 검수: 손 답이 서로 맞지 않으면 다시 묻는다', async () => {
  const first = await run({ thumbs: true });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks: Record<string, string> = {};
  // 손바닥이 보이고 엄지가 오른쪽이면 오른손인데, 왼손이라고 답한 경우.
  for (const h of hands) { checks[`hand_${h.id}_surface`] = 'palm'; checks[`hand_${h.id}_thumb`] = 'right'; checks[`hand_${h.id}_is`] = 'left'; }
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.ok(stopped(r).anatomy.items.some(i => i.code === 'HAND_ANSWER_CONFLICT'));
});

test('해부학 사전 검수: 두 손이 서로 반대쪽 손이면 바꿔 붙이고 리깅한다', async () => {
  const first = await run({ thumbs: true });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks: Record<string, string> = { hair: 'ok', view: 'ok' };
  for (const h of hands) checks[`hand_${h.id}_is`] = h.name === 'hand_R' ? 'left' : 'right';
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.notEqual(r.code, EXIT.BLOCKED);
  assert.notEqual(r.code, EXIT.NEEDS_INPUT);
  assert.equal(r.report!.anatomy.hands_swapped, true);
  assert.equal(r.report!.anatomy.verdict, 'pass');
  const before = hands.find(h => h.name === 'hand_R')!.id;
  assert.equal(r.report!.parts.find(p => p.id === before)!.name, 'hand_L');
});

test('해부학 사전 검수: 팔꿈치가 거꾸로 꺾인 팔은 리깅하지 않고, 앞으로 굽은 팔은 통과한다', async () => {
  const bad = await run({ bentArm: 'backward' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(stopped(bad).anatomy.items.some(i => i.code === 'ARM_BENT_BACKWARD' && i.verdict === 'fail'));
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.code === 'ARM_BENT_BACKWARD'));
  const good = await run({ bentArm: 'forward' });
  assert.notEqual(good.code, EXIT.BLOCKED);
  assert.ok(good.report!.anatomy.items.filter(i => i.check === 'arm_bend').every(i => i.verdict === 'pass'));
});

test('나2 팔꿈치 경고: 10도에서 22도 사이로 젖혀진 팔은 리깅은 하되, 그림을 보고 답하기 전에는 어떤 안도 합격하지 못한다', async () => {
  const open = await run({ bentArm: 'slight_backward' });
  const item = open.report!.anatomy.items.find(i => i.check === 'arm_bend' && i.part === 'arm_R')!;
  assert.equal(item.code, 'ARM_BEND_REVIEW');
  assert.equal(item.verdict, 'unknown');
  assert.equal(open.code, EXIT.REVIEW, '안은 내지만 합격은 아니다');
  assert.ok(open.report!.candidates[0].checks.some(l => l.id === '나2' && l.grade === 'warn' && !l.pass), '판정 줄로도 남는다');
  assert.ok(await exists(join(open.dir, 'candidates', '1', 'rig.json')));
  assert.ok(open.report!.candidates.every(c => !c.pass));
  const metaOf = async (dir: string): Promise<{ anatomy?: string }> => (JSON.parse(await readFile(join(dir, 'candidates', '1', 'rig.json'), 'utf8')) as { meta: { anatomy?: string } }).meta;
  assert.notEqual((await metaOf(open.dir)).anatomy, 'pass', '경고가 열려 있는 리그에는 검수를 통과했다고 적지 않는다 (animate가 동작을 입히지 않는다)');
  assert.ok(open.report!.problems.some(p => p.code === 'REVIEW_NEEDED'));
  const qs = JSON.parse(await readFile(join(open.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; answered: boolean }> };
  const q = qs.questions.find(x => x.id.startsWith('look_나2_arm_R_'))!;
  assert.ok(q && !q.blocking && !q.answered, '경고는 리깅을 막지 않는 질문으로 나온다');
  // 그림을 보고 문제없다고 답하면 합격할 수 있다.
  const fine = await runSeen({ bentArm: 'slight_backward' }, {}, {}, undefined, {}, { ...LOOKS_OK, '나2:arm_R': 'ok' });
  assert.equal(fine.code, EXIT.OK);
  assert.ok(!fine.report!.problems.some(p => p.code === 'REVIEW_NEEDED'));
  assert.equal((await metaOf(fine.dir)).anatomy, 'pass');
  const fineQs = JSON.parse(await readFile(join(fine.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered: boolean; answer?: string }> };
  assert.ok(fineQs.questions.some(x => x.id.startsWith('look_나2_arm_R_') && x.answered && x.answer === 'ok'), '답한 질문도 결과에 남는다');
  // 거꾸로 꺾인 것이 맞다고 답하면 리깅하지 않고 그 팔을 다시 받으라고 한다.
  const bad = await run({ bentArm: 'slight_backward' }, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '나2:arm_R': 'problem' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.part === 'arm_R' && i.code === 'ARM_BENT_BACKWARD'));
});

test('나5 좌우 방향 묻기: 기준 그림으로 가리지 못한 파츠는 답 없이는 리깅하지 않고 (--no-ask로도 못 건너뛴다), 뒤집혔다고 답하면 그 파츠를 다시 받으라고 한다', async () => {
  const ask = await run({}, {}, 'puppet', {}, undefined, false);
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.equal(ask.out.reason, 'ANATOMY_CHECK_NEEDED');
  assert.ok(!(await exists(join(ask.dir, 'candidates'))));
  const open = stopped(ask).anatomy.items.filter(i => i.code === 'DIRECTION_UNSURE');
  assert.deepEqual(open.map(i => i.part).sort(), ['arm_L', 'arm_R'], '무늬 없는 곧은 팔만 묻는다');
  // 나15: 손 인식 모델을 끄고 돌리면 손목을 맞는 끝에서 찾았는지 견줄 것이 없어, 두 손 모두 묻는다 (재지 못한 것을 통과로 치지 않는다).
  assert.deepEqual(stopped(ask).anatomy.items.filter(i => i.code === 'HAND_WRIST_UNSURE').map(i => i.part).sort(), ['hand_L', 'hand_R']);
  const askQs = JSON.parse(await readFile(join(ask.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; show?: string }> };
  const wristQs = askQs.questions.filter(x => /^look_나15_hand_\d+_[0-9a-z]{8}$/.test(x.id));
  assert.ok(wristQs.length === 2 && wristQs.every(x => x.blocking && x.show === 'debug/hands.webp'));
  // 좌우가 같은 그림(이 인형의 몸통, 머리, 앞머리)은 뒤집어 그려도 같은 그림이라 묻지 않는다.
  for (const part of ['torso', 'head', 'hair_front']) assert.equal((stopped(ask).anatomy.items.find(i => i.check === 'direction' && i.part === part) as { measured?: { confirmed_by?: string } } | undefined)?.measured?.confirmed_by, 'symmetry', part);
  assert.ok(!stopped(ask).anatomy.items.some(i => i.check === 'direction' && /^leg_/.test(i.part) && i.verdict !== 'pass'), '발끝이 또렷이 오른쪽인 다리는 묻지 않는다');
  assert.ok(stopped(ask).next.some(n => /ok\(문제없음\), problem\(문제 있음\), unsure\(모름\)/.test(n)));
  assert.match(await readFile(join(ask.dir, 'REPORT.md'), 'utf8'), /look_나5_arm_R_[0-9a-z]{8}/);
  const bad = await run({}, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '나5:arm_R': 'problem' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(stopped(bad).anatomy.items.some(i => i.part === 'arm_R' && i.code === 'PART_MIRRORED' && i.verdict === 'fail'));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.part === 'arm_R' && i.code === 'PART_MIRRORED'));
});

test('가4 있어야 할 부위: 손이 하나 없는 시트는 반대쪽 그림을 베껴 쓰지 않고 리깅을 막는다. 묻게 하면 답 틀에 적을 자리가 나온다', async () => {
  // 틀린 예: 손을 한 장만 그린 시트. --no-ask로 돌려도 리깅하지 않는다.
  const bad = await run({ omit: ['hand_L'] });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.equal(bad.out.reason, 'PARTS_INCOMPLETE');
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.deepEqual(stopped(bad).anatomy.items.filter(i => i.verdict === 'fail').map(i => `${i.part}:${i.code}`), ['hand_L:PART_MISSING']);
  assert.ok(stopped(bad).next.some(n => /absent/.test(n) && /same_as/.test(n)));
  assert.match(await readFile(join(bad.dir, 'REPORT.md'), 'utf8'), /있어야 할 부위/);
  // 멈춰도 답 틀은 남긴다: 이름을 고치거나 없는 까닭을 적을 자리가 있어야 한다.
  assert.deepEqual((JSON.parse(await readFile(join(bad.dir, 'answers.template.json'), 'utf8')) as { absent?: Record<string, string> }).absent, { hand_L: '' });
  // 묻게 하면 이름 질문에서 멈추고, 답 틀에 없는 까닭을 적을 자리가 있다.
  const ask = await run({ omit: ['hand_L'] }, { noAsk: false });
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.equal(ask.out.reason, 'PART_MISSING');
  const tpl = JSON.parse(await readFile(join(ask.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string>; absent?: Record<string, string> };
  assert.deepEqual(tpl.absent, { hand_L: '' });
  // 이름만 확인해 주고 없는 까닭을 비워 두면 여전히 리깅하지 않는다.
  const answers = join(ask.dir, 'answers.json');
  await writeFile(answers, JSON.stringify(tpl));
  assert.equal((await run({ omit: ['hand_L'] }, { answers, noAsk: false })).code, EXIT.BLOCKED);
  // 같은 이름을 두 조각에 붙인 답도 막는다 (왼손만 두 장).
  const full = await run({}, { noAsk: false }, 'puppet', null);
  const parts = (JSON.parse(await readFile(join(full.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> }).parts;
  const twice = join(full.dir, 'twice.json');
  await writeFile(twice, JSON.stringify({ parts: Object.fromEntries(parts.map(p => [p.id, p.name === 'hand_R' ? 'hand_L' : p.name])) }));
  const dup = await run({}, { answers: twice });
  assert.equal(dup.code, EXIT.BLOCKED);
  assert.deepEqual(stopped(dup).anatomy.items.filter(i => i.verdict === 'fail').map(i => `${i.part}:${i.code}`).sort(), ['hand_L:PART_DUPLICATE', 'hand_R:PART_MISSING']);
});

test('가4 있어야 할 부위: 먼 팔과 손이 가려 없다고 까닭을 적어 두면 그 팔 없이 끝까지 가고, 까닭이 보고서에 나온다', async () => {
  const first = await run({ omit: ['arm_L', 'hand_L'] }, { noAsk: false });
  assert.equal(first.code, EXIT.NEEDS_INPUT);
  const tpl = JSON.parse(await readFile(join(first.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string>; absent: Record<string, string> };
  assert.deepEqual(Object.keys(tpl.absent).sort(), ['arm_L', 'hand_L']);
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ parts: tpl.parts, absent: { arm_L: '망토에 가림', hand_L: '망토에 가림' }, checks: { hair: 'ok', view: 'ok' } }));
  const r = await run({ omit: ['arm_L', 'hand_L'] }, { answers });
  assert.notEqual(r.code, EXIT.BLOCKED);
  assert.notEqual(r.code, EXIT.NEEDS_INPUT);
  assert.notEqual(r.code, EXIT.ERROR);
  const items = r.report!.anatomy.items.filter(i => i.check === 'roster');
  assert.ok(items.every(i => i.verdict === 'pass'));
  assert.match(items.find(i => i.part === 'arm_L')!.why, /망토에 가림/);
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /망토에 가림/);
  // 리그에 뒤쪽 팔과 손이 없다 (앞쪽 팔의 그림을 베껴 넣지 않았다).
  const rig = JSON.parse(await readFile(join(r.dir, 'candidates', '1', 'rig.json'), 'utf8')) as { parts: Array<{ name: string }> };
  assert.ok(rig.parts.some(p => p.name === 'arm_R') && !rig.parts.some(p => p.name === 'arm_L' || p.name === 'hand_L'), rig.parts.map(p => p.name).join());
});

test('나15 손목: 그림을 보고 손목이 반대쪽 끝이라고 답하면 반대쪽 끝을 손목으로 바꿔 붙이고, 그 답이 보고서에 남는다', async () => {
  // 두 손 모두 "도구가 손목을 반대쪽 끝에서 찾았다"고 답한다 (problem). 인형의 손은 번호를 몰라 있을 만한 번호에 모두 답한다.
  const flip = { ...LOOKS_OK, ...Object.fromEntries(Object.keys(LOOKS_OK).filter(k => k.startsWith('나15:')).map(k => [k, 'problem'])) };
  const r = await run({}, {}, 'puppet', {}, undefined, flip);
  assert.notEqual(r.code, EXIT.NEEDS_INPUT, '답했으니 다시 묻지 않는다');
  assert.notEqual(r.code, EXIT.BLOCKED, '그림이 잘못된 것이 아니라 도구가 찾은 손목을 바로잡은 것이라 막지 않는다');
  const items = r.report!.anatomy.items.filter(i => i.check === 'hand_angle') as Array<{ part: string; verdict: string; why: string; measured?: { answer?: string; wrist_end?: string } }>;
  assert.equal(items.length, 2);
  assert.ok(items.every(i => i.verdict === 'pass' && i.measured?.answer === 'problem' && i.measured?.wrist_end === 'flipped' && /반대쪽 끝을 손목으로/.test(i.why)));
  // 바꿔 붙였으니 손의 관절 자리가 답하지 않았을 때와 다르다 (손목이 주먹 쪽으로 간다).
  const normal = await run({});
  const wristOf = async (dir: string): Promise<number[]> => (JSON.parse(await readFile(join(dir, 'candidates', '1', 'rig.json'), 'utf8')) as { meta: { sheet_joints: Record<string, Record<string, number[]>> } }).meta.sheet_joints.hand_R.wrist;
  const a = await wristOf(normal.dir), b = await wristOf(r.dir);
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 20, `손목 자리 ${a} → ${b}`);
});

test('가4 더 있는 부위: 팔이 셋인 시트는 아무 말 없이 리깅하지 않고, 남는 조각이 팔인지 묻는다 (--no-ask로도 못 건너뛴다)', async () => {
  const r = await run({ extraArm: true });
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.equal(r.out.reason, 'ANATOMY_CHECK_NEEDED');
  const extra = (r.out.anatomy ?? []).filter(i => i.code === 'PART_EXTRA_UNSURE');
  assert.equal(extra.length, 1);
  assert.match(extra[0].why, /arm_[RL]와 모양과 크기가 닮았어요/);
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '답을 받기 전에는 리깅하지 않는다');
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean }> };
  const eq = q.questions.find(x => x.id.startsWith(`look_가4_extra_${extra[0].id}_`))!;
  assert.ok(eq.blocking);
  // 하나 더 그려진 팔이라고 답하면 막는다 (종료 4).
  const answers = join(r.dir, 'extra.json');
  await writeFile(answers, JSON.stringify({ checks: { [eq.id]: 'problem' } }));
  const bad = await run({ extraArm: true }, { answers });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(bad.report!.anatomy.items.some(i => i.code === 'PART_EXTRA'));
});

test('눈으로 본 답과 이름 바꾸기: 답한 뒤 parts에서 두 팔의 이름을 서로 바꾸면, 보지 않은 조각이 옛 답으로 통과하지 않고 다시 묻는다', async () => {
  // 답 없이 돌려 질문을 받는다.
  const a = await run({}, {}, 'puppet', {}, undefined, false);
  assert.equal(a.code, EXIT.NEEDS_INPUT);
  const tpl = JSON.parse(await readFile(join(a.dir, 'answers.template.json'), 'utf8')) as { checks: Record<string, string> };
  const pj = JSON.parse(await readFile(join(a.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> };
  const armKeys = Object.keys(tpl.checks).filter(k => /^look_나5_arm_[RL]_/.test(k));
  assert.equal(armKeys.length, 2);
  // 틀린 예: 모든 질문에 ok라고 답한 뒤, 두 팔의 이름만 서로 바꿔 다시 돌린다. 이제 arm_R은 본 적 없는 조각이다.
  const checks = Object.fromEntries(Object.keys(tpl.checks).filter(k => k.startsWith('look_')).map(k => [k, 'ok']));
  const swapped = Object.fromEntries(pj.parts.map(p => [String(p.id), p.name === 'arm_R' ? 'arm_L' : p.name === 'arm_L' ? 'arm_R' : p.name]));
  const answers = join(a.dir, 'swapped.json');
  await writeFile(answers, JSON.stringify({ parts: swapped, checks: { ...checks, hair: 'ok', view: 'ok' } }));
  const c = await run({}, { answers }, 'puppet', {}, undefined, false);
  assert.equal(c.code, EXIT.NEEDS_INPUT, '옛 답으로 지나가면 안 된다');
  const q = JSON.parse(await readFile(join(c.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered?: boolean; blocking: boolean }> };
  const again = q.questions.filter(x => /^look_나5_arm_[RL]_/.test(x.id));
  assert.equal(again.length, 2);
  assert.ok(again.every(x => !armKeys.includes(x.id) && !x.answered && x.blocking), '두 팔의 질문 이름이 달라져 다시 묻는다');
  // 손목 질문은 처음부터 조각 번호로 물어서, 이름을 바꾸지 않은 손의 답은 그대로 쓰인다.
  assert.deepEqual((c.out.anatomy ?? []).map(i => i.code), ['DIRECTION_UNSURE', 'DIRECTION_UNSURE']);
});

test('가5 몸통 이름: 뒷머리를 몸통이라고 부르고 진짜 몸통을 소품으로 두면, 리깅하지 않고 몸통이 어느 조각인지 묻는다', async () => {
  // 조각 번호를 알아낸다 (기준 그림 없이 돌리면 이름만 붙이고 바로 멈춘다).
  const first = await run({}, {}, 'puppet', null);
  const pj = JSON.parse(await readFile(join(first.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> };
  const hairId = pj.parts.find(p => p.name === 'hair_back')!.id;
  // 틀린 이름: 뒷머리 조각에 torso, 진짜 몸통(더 넓은 조각)에는 소품 이름.
  const wrong = Object.fromEntries(pj.parts.map(p => [String(p.id), p.name === 'torso' ? 'cape' : p.name === 'hair_back' ? 'torso' : p.name]));
  const answers = join(first.dir, 'names.json');
  await writeFile(answers, JSON.stringify({ parts: wrong, checks: { hair: 'ok', view: 'ok' } }));
  const r = await run({}, { answers });
  assert.equal(r.code, EXIT.NEEDS_INPUT, '--no-ask로도 건너뛰지 못한다');
  assert.equal(r.out.reason, 'ANATOMY_CHECK_NEEDED');
  assert.deepEqual(r.out.anatomy?.map(i => [i.part, i.id, i.code]), [['torso', hairId, 'TORSO_NAME_UNSURE']]);
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '답을 받기 전에는 리깅하지 않는다');
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; show?: string }> };
  const tq = q.questions.find(x => x.id.startsWith(`look_가5_torso_${hairId}_`))!;
  assert.ok(tq.blocking && tq.show === 'debug/numbered.webp');
  // 몸통이 아니라고 답하면 막되, 그림을 다시 받으라는 요청서가 아니라 이름을 고치라는 안내가 나온다.
  await writeFile(answers, JSON.stringify({ parts: wrong, checks: { hair: 'ok', view: 'ok', [tq.id]: 'problem' } }));
  const no = await run({}, { answers });
  assert.equal(no.code, EXIT.BLOCKED);
  assert.equal(no.report!.fix_guide, null);
  assert.ok(no.report!.next.some(n => /parts에서 진짜 몸통 조각의 번호에 torso라고 적고/.test(n)));
});

test('기준 그림: 없으면 리깅하지 않고 멈춘다 (--no-ask로도 못 건너뛴다)', async () => {
  const r = await run({}, {}, 'puppet', null);
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.equal(r.out.status, 'needs_input');
  assert.equal(r.out.reason, 'REFERENCE_NEEDED');
  assert.equal(stopped(r).status, 'needs_input');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '기준 그림 없이 리깅하면 안 된다');
  assert.ok(stopped(r).next.some(n => /--ref/.test(n)));
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /리깅하지 않음: 기준 그림이 필요함/);
});

test('기준 그림: 다른 질문보다 먼저 본다. 손 질문이나 이름 질문에 답하게 한 뒤에야 알리지 않는다', async () => {
  // 엄지가 있는 손(손 질문이 나오는 시트)에 소품(이름 질문이 나오는 시트)까지 있어도, 기준 그림이 없으면 그것부터 알린다.
  const r = await run({ thumbs: true, prop: true }, { noAsk: false }, 'puppet', null);
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.equal(r.out.reason, 'REFERENCE_NEEDED');
  assert.ok(!(await exists(join(r.dir, 'questions.json'))), '기준 그림이 없을 때는 다른 질문을 내지 않는다');
});

test('옛 결과: 같은 폴더에 다시 돌려 멈추면 앞선 실행의 합격 결과와 보고서가 남지 않는다', async () => {
  const ok = await runSeen({ prop: true });
  assert.equal(ok.code, EXIT.OK);
  for (const f of ['candidates', 'attempts.jsonl', 'questions.json', 'answers.template.json', 'debug/reference.webp']) assert.ok(await exists(join(ok.dir, f)), f);
  // 1) 같은 폴더에, 이번에는 이름 질문에서 멈춘다.
  const ask = await run({ prop: true }, { noAsk: false }, 'puppet', {}, ok.dir);
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.equal(ask.out.reason, 'PROP_UNNAMED');
  for (const f of ['candidates', 'attempts.jsonl', 'REPORT.md', 'report.json', 'compare.webp', 'fix-guide']) assert.ok(!(await exists(join(ask.dir, f))), `${f}: 옛 결과가 남아 있다`);
  assert.ok(await exists(join(ask.dir, 'questions.json')), '이번 실행의 질문은 있어야 한다');
  // 2) 다시 합격 결과를 만든 뒤, 같은 폴더에 기준 그림 없이 돌린다.
  const again = await runSeen({ prop: true }, {}, {}, ok.dir);
  assert.equal(again.code, EXIT.OK);
  const noRef = await run({ prop: true }, {}, 'puppet', null, ok.dir);
  assert.equal(noRef.code, EXIT.NEEDS_INPUT);
  for (const f of ['candidates', 'attempts.jsonl', 'questions.json', 'answers.template.json', 'debug/reference.webp']) assert.ok(!(await exists(join(noRef.dir, f))), `${f}: 옛 결과가 남아 있다`);
  assert.equal(stopped(noRef).status, 'needs_input', '보고서는 이번 실행의 것이어야 한다');
  // 3) 답 파일이 결과 폴더 안에 있어도 지우지 않는다.
  const answers = join(ok.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks: { hair: 'ok' } }));
  await run({ prop: true }, { answers }, 'puppet', null, ok.dir);
  assert.ok(await exists(answers), '답 파일을 지우면 안 된다');
});

test('기준 그림: 있으면 파츠마다 기준 그림과 같은 방향인지 견준 결과가 보고서에 들어간다', async () => {
  const r = await runSeen({ marks: true });
  assert.equal(r.code, EXIT.OK);
  assert.ok(r.report!.input.reference?.endsWith('_ref.png'));
  const dir = r.report!.anatomy.items.filter(i => i.check === 'direction');
  for (const part of ['torso', 'head', 'arm_R']) assert.equal(dir.find(i => i.part === part)?.verdict, 'pass', part);
  assert.ok(dir.every(i => i.verdict !== 'fail'));
  assert.ok(await exists(join(r.dir, 'debug', 'reference.webp')));
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /기준 그림과 같은 방향/);
  // 가리지 못해 물은 파츠가 남아 있지 않다: 기준 그림으로 가렸거나, 좌우가 같은 그림이거나, 그림을 보고 한 답으로 통과했다.
  assert.ok(dir.every(i => i.verdict === 'pass'), JSON.stringify(dir.filter(i => i.verdict !== 'pass').map(i => i.part)));
  assert.ok(!r.report!.problems.some(p => p.code === 'DIRECTION_UNSURE'));
});
test('방향 검수: 기준 그림이 시트와 반대쪽을 보면 파츠를 다시 그리라고 하지 않고, 그림을 뒤집으라고 한다', async () => {
  const r = await run({ marks: true }, {}, 'puppet', { mirrored: true });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
  const bad = stopped(r).anatomy.items.filter(i => i.verdict === 'fail');
  assert.deepEqual(bad.map(i => i.code), ['REF_FACING_MISMATCH']);
  assert.ok(!stopped(r).anatomy.items.some(i => i.code === 'PART_MIRRORED'), '파츠가 뒤집혔다고 하면 안 된다');
  assert.equal(stopped(r).fix_guide, null, '다시 그릴 파츠가 없으니 요청서도 없다');
  assert.ok(!(await exists(join(r.dir, 'fix-guide'))));
  assert.ok(stopped(r).next.some(n => /서로 반대쪽/.test(n) && /좌우로 뒤집어/.test(n)));
});

test('방향 검수: 몸통을 좌우로 뒤집어 그린 시트는 리깅하지 않고 그 파츠를 다시 받으라고 한다', async () => {
  const r = await run({ marks: true, mirror: ['torso'] });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.equal(stopped(r).status, 'blocked');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '뒤집힌 파츠로 리깅하면 안 된다');
  const it = stopped(r).anatomy.items.find(i => i.code === 'PART_MIRRORED')!;
  assert.equal(it.part, 'torso');
  assert.equal(it.check, 'direction');
  assert.equal(it.verdict, 'fail');
  const items = stopped(r).fix_guide?.items ?? [];
  assert.ok(items.some(i => i.part === 'torso' && i.code === 'PART_MIRRORED'));
  const md = await readFile(join(r.dir, stopped(r).fix_guide!.file), 'utf8');
  assert.match(md, /좌우 방향/);
  assert.match(md, /저장 이름: `torso\.png`/);
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'torso.png')));
  assert.ok(await exists(join(r.dir, 'debug', 'reference.webp')), '기준 그림에서 찾은 자리를 보는 그림이 있어야 한다');
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /리깅하지 않음/);
});

test('나7 보는 쪽: 두 발끝이 왼쪽이면 멈춰서 묻고, 왼쪽을 보는 시트라고 답하면 리깅하지 않고 시트와 기준 그림을 뒤집으라고 한다', async () => {
  // 왼쪽을 보는 시트와 왼쪽을 보는 기준 그림 (이 인형은 몸통과 머리의 좌우가 같아서, 다리와 기준 그림을 뒤집으면 통째로 뒤집은 것과 같다).
  const left: PuppetOptions = { mirror: ['leg_R', 'leg_L'] };
  const ask = await run(left, {}, 'puppet', { mirrored: true });
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.ok(stopped(ask).anatomy.items.some(i => i.code === 'FACING_UNSURE' && i.verdict === 'unknown'));
  assert.ok(!(await exists(join(ask.dir, 'candidates'))));
  const qs = JSON.parse(await readFile(join(ask.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean }> };
  assert.ok(qs.questions.some(x => x.id.startsWith('look_나7_sheet_') && x.blocking));
  const r = await run(left, {}, 'puppet', { mirrored: true }, undefined, { ...LOOKS_OK, '나7:sheet': 'problem' });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.ok(stopped(r).anatomy.items.some(i => i.code === 'FACING_LEFT' && i.verdict === 'fail'));
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
  assert.equal(stopped(r).fix_guide, null, '다시 그릴 파츠가 아니라 입력을 뒤집을 일이라 요청서는 없다');
  assert.ok(stopped(r).next.some(n => /둘 다 좌우로 뒤집/.test(n)));
  // 기준 그림은 오른쪽을 보는데 시트의 다리만 왼쪽을 보면: 기준 그림과 반대로 맞는 다리가 나온다.
  // 시트가 통째로 뒤집힌 것일 수 있으니, 보는 쪽을 답하기 전에는 다리를 다시 그리라는 요청서를 내지 않는다.
  const mixed = await run(left);
  assert.equal(mixed.code, EXIT.BLOCKED);
  assert.ok(stopped(mixed).anatomy.items.some(i => /^leg_/.test(i.part) && i.code === 'PART_MIRRORED'));
  assert.equal(stopped(mixed).fix_guide, null);
  assert.ok(stopped(mixed).next.some(n => /시트가 왼쪽을 보는 그림이면/.test(n)) && stopped(mixed).next.some(n => /look_나7_sheet_[0-9a-z]{8}/.test(n)));
});
test('나6 팔의 위아래: 위아래가 뒤바뀌어 보이는 팔은 멈춰서 묻고, 뒤바뀌었다고 답하면 리깅하지 않는다. 바르게 놓인 가는 팔은 묻지 않는다', async () => {
  const ask = await run({ upsideDownArm: true });
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.ok(stopped(ask).anatomy.items.some(i => i.code === 'ARM_ENDS_UNSURE' && i.part === 'arm_R' && i.verdict === 'unknown'));
  assert.ok(!(await exists(join(ask.dir, 'candidates'))));
  const bad = await run({ upsideDownArm: true }, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '나6:arm_R': 'problem' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(stopped(bad).anatomy.items.some(i => i.code === 'ARM_UPSIDE_DOWN' && i.part === 'arm_R' && i.verdict === 'fail'));
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.part === 'arm_R' && i.code === 'ARM_UPSIDE_DOWN'));
  assert.match(await readFile(join(bad.dir, stopped(bad).fix_guide!.file), 'utf8'), /위아래 방향/);
  const good = await run({ taperedArm: true });
  assert.notEqual(good.code, EXIT.BLOCKED);
  assert.notEqual(good.code, EXIT.NEEDS_INPUT);
  assert.ok(good.report!.anatomy.items.filter(i => i.check === 'arm_ends').every(i => i.verdict === 'pass'));
});
test('소품 붙일 곳: 가리지 못한 소품이 있으면 답 없이는 합격이 안 나고, 묻게 하면 멈추고, 빼라고 답하면 끝까지 간다', async () => {
  // 기준 그림에 막대가 없다. 1) --no-ask: 끝까지 가지만 합격으로 치지 않는다.
  const a = await run({ prop: true }, {}, 'puppet', { noProp: true });
  assert.equal(a.code, EXIT.REVIEW);
  assert.ok(a.report!.candidates.every(c => !c.pass), '붙일 곳을 모르는 소품이 있는데 합격이 나오면 안 된다');
  assert.ok(a.report!.problems.some(p => p.code === 'ATTACH_UNSURE'));
  assert.ok(a.report!.candidates[0].global.some(g => g.key === 'attach' && !g.pass));
  // 기준 그림에서 못 찾은 소품은 붙는 곳을 적어도 놓을 수 없으므로, 된다고 안내하지 않는다.
  const said = await readFile(join(a.dir, 'REPORT.md'), 'utf8');
  assert.match(said, /놓을 자리를 알 수 없어요.*none/); assert.doesNotMatch(said, /붙는 곳을 적으면 확인됨/);
  // 같은 보고서의 고치는 법도 반대로 말하지 않는다: 고를 곳이 none뿐인 소품에는 붙는 곳을 적으라고만 하지 않는다.
  assert.match(said, /고를 수 있는 곳이 none뿐인 소품은 붙는 곳을 적어도 놓을 수 없/); assert.doesNotMatch(said, /적으세요\. 붙는 곳은 head/);
  // 2) 이름은 답했고 붙일 곳은 답하지 않았다: 리깅하지 않고 멈춘다.
  const t = JSON.parse(await readFile(join(a.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string>; attach: Record<string, string>; checks: Record<string, string> };
  for (const [id, name] of Object.entries(t.parts)) if (/^prop_/.test(name)) t.parts[id] = 'stick';
  const answers = join(a.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ parts: t.parts, attach: { stick: 'unsure' }, checks: { hair: 'ok', view: 'ok' } }));
  const b = await run({ prop: true }, { answers, noAsk: false }, 'puppet', { noProp: true });
  assert.equal(b.code, EXIT.NEEDS_INPUT);
  assert.equal(b.out.reason, 'ATTACH_UNSURE');
  assert.equal(b.out.attach?.[0].part, 'stick');
  assert.ok(!(await exists(join(b.dir, 'candidates'))), '묻는 동안에는 리깅 결과가 있으면 안 된다');
  const q = JSON.parse(await readFile(join(b.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; type: string; blocking: boolean; options?: string[] }> };
  const aq = q.questions.find(x => x.id === 'attach_stick')!;
  assert.equal(aq.type, 'attach');
  assert.equal(aq.blocking, true);
  assert.ok(aq.options!.includes('none'));
  const tpl = JSON.parse(await readFile(join(b.dir, 'answers.template.json'), 'utf8')) as { attach: Record<string, string> };
  assert.equal(tpl.attach.stick, 'unsure', '답 틀에 어림을 미리 채워 넣지 않는다');
  assert.match(await readFile(join(b.dir, 'REPORT.md'), 'utf8'), /소품을 붙일 곳에 답이 필요함/);
  // 2b) 사전 검수의 묻기도 남아 있으면 한 번만 멈춘다: 소품 질문이 같은 질문 파일에 함께 들어 있고, 그렇다고 알려 준다.
  //     (위에서 쓴 답 파일에는 눈으로 본 답이 이미 합쳐져 있어서, 그 답이 없는 파일을 따로 쓴다.)
  const noLooks = join(a.dir, 'answers_no_looks.json');
  await writeFile(noLooks, JSON.stringify({ parts: t.parts, attach: { stick: 'unsure' }, checks: { hair: 'ok', view: 'ok' } }));
  const both = await run({ prop: true }, { answers: noLooks, noAsk: false }, 'puppet', { noProp: true }, undefined, false);
  assert.equal(both.code, EXIT.NEEDS_INPUT);
  assert.equal(both.out.reason, 'ANATOMY_CHECK_NEEDED');
  assert.equal(both.out.attach?.[0].part, 'stick');
  assert.match(both.out.message ?? '', /소품을 붙일 곳 1건\(stick\)도 같은 questions\.json에 있어요/);
  const bq = JSON.parse(await readFile(join(both.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean }> };
  assert.ok(bq.questions.some(x => x.id === 'attach_stick' && x.blocking) && bq.questions.some(x => /^look_나5_arm_R_/.test(x.id) && x.blocking), '소품 질문과 방향 질문이 한 파일에 있다');
  // 3) 빼라고 답했다: 끝까지 가고, 그 소품은 리그에 없다.
  await writeFile(answers, JSON.stringify({ parts: t.parts, attach: { stick: 'none' }, checks: SEEN }));
  const c = await run({ prop: true }, { answers, noAsk: false }, 'puppet', { noProp: true });
  assert.equal(c.code, EXIT.OK);
  // 빼라고 답한 것은 할 일이 없는 알림이다. 문제로 세지 않고, 기록은 알림에 남는다.
  assert.ok(c.report!.notices.some(p => p.code === 'PROP_DROPPED')); assert.ok(!c.report!.problems.some(p => p.code === 'PROP_DROPPED'));
  assert.ok(!c.report!.problems.some(p => p.code === 'ATTACH_UNSURE'));
  assert.ok(!c.report!.problems.some(p => p.code === 'PROP_UNPLACED'), '일부러 뺀 소품을 "자리를 몰라 뺐다"고 하면 안 된다');
  assert.ok(!c.report!.next.some(n => /리그에서 빠진 파츠/.test(n)));
  const rig = await loadRig(join(c.dir, c.report!.candidates[0].files.rig));
  assert.ok(!rig.parts.some(p => p.name === 'stick'));
});

test('다시 받은 파츠: parts 폴더에 단색 배경 그림을 덮어쓰고 그 폴더로 다시 돌릴 수 있다. 옛 그림을 보고 한 답은 쓰이지 않는다', async () => {
  const first = await runSeen({});
  type PartsJson = { parts: Array<{ name: string; box: { w: number; h: number } }> };
  const boxOf = async (): Promise<{ w: number; h: number }> => (JSON.parse(await readFile(join(first.dir, 'parts', 'parts.json'), 'utf8')) as PartsJson).parts.find(p => p.name === 'head')!.box;
  const before = await boxOf();
  // head.png를 1.4배로 키우고 자홍 배경을 깔아 "AI가 다시 그린 그림"처럼 만든다.
  const sharp = (await import('sharp')).default;
  const f = join(first.dir, 'parts', 'head.png');
  const meta = await sharp(f).metadata();
  const big = await sharp(f).resize(Math.round((meta.width ?? 100) * 1.4)).extend({ top: 30, bottom: 30, left: 30, right: 30, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  await writeFile(f, await sharp(big).flatten({ background: '#ff00ff' }).removeAlpha().png().toBuffer());
  const write = process.stdout.write.bind(process.stdout), err = process.stderr.write.bind(process.stderr);
  process.stdout.write = (() => true) as typeof process.stdout.write; process.stderr.write = (() => true) as typeof process.stderr.write;
  const again = async (answers?: string): Promise<number> => {
    try { return await cmdRun({ input: join(first.dir, 'parts'), ref: first.refPath!, out: first.dir, noAsk: true, noPreview: true, maxRefine: 40, ...(answers ? { answers } : {}) }); }
    finally { process.stdout.write = write; process.stderr.write = err; }
  };
  // 그림이 바뀌었으니, 앞에서 옛 그림을 보고 한 답(팔의 좌우 방향)은 쓰이지 않고 다시 묻는다.
  const old = first.answers!;
  assert.equal(await again(old), EXIT.NEEDS_INPUT, '옛 그림을 보고 한 답으로 새 그림이 통과하면 안 된다');
  const asked = JSON.parse(await readFile(join(first.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered: boolean }> };
  const lookQs = asked.questions.filter(q => q.id.startsWith('look_'));
  assert.ok(lookQs.length > 0 && lookQs.every(q => !q.answered));
  const oldChecks = (JSON.parse(await readFile(old, 'utf8')) as { checks: Record<string, string> }).checks;
  for (const q of lookQs) assert.ok(!(q.id in oldChecks), `${q.id}: 질문 이름이 옛 그림 때와 달라야 한다`);
  // 새 그림을 보고 답하면 끝까지 간다.
  const fresh = join(first.dir, 'answers.json');
  await writeFile(fresh, JSON.stringify({ checks: { ...SEEN, ...Object.fromEntries(lookQs.map(q => [q.id, 'ok'])) } }));
  process.stdout.write = (() => true) as typeof process.stdout.write; process.stderr.write = (() => true) as typeof process.stderr.write;
  const code = await again(fresh);
  // 배경이 지워지고, 원래 파츠 크기로 돌아와 있어야 한다.
  const after = await boxOf();
  assert.ok(Math.abs(after.w - before.w) <= 4 && Math.abs(after.h - before.h) <= 4, `머리 상자 ${before.w}x${before.h} → ${after.w}x${after.h}`);
  const head = await readRaster(f);
  assert.ok(head.data[3] < 10, '다시 쓴 파츠의 모서리는 투명해야 한다');
});

test('답을 그림에 묶는 지문: 그림 순서와는 상관없고, 파츠 그림이나 기준 그림이 하나라도 바뀌면 달라진다', () => {
  assert.equal(lookAbout(['a', 'b'], 'r'), lookAbout(['b', 'a'], 'r'));
  assert.notEqual(lookAbout(['a', 'b'], 'r'), lookAbout(['a', 'c'], 'r'));
  assert.notEqual(lookAbout(['a', 'b'], 'r'), lookAbout(['a', 'b'], 'r2'));
  assert.notEqual(lookAbout(['a', 'b'], 'r'), lookAbout(['a'], 'r'));
});

test('소품 순서: 다른 소품에 매단 소품은 그 소품을 놓은 뒤에 놓는다', () => {
  assert.deepEqual(propOrder(['lantern', 'staff', 'hat'], { lantern: 'staff', staff: 'hand_R', hat: 'head' }), ['staff', 'hat', 'lantern']);
  assert.deepEqual(propOrder(['a', 'b', 'c'], { a: 'b', b: 'c', c: 'head' }), ['c', 'b', 'a']);
  assert.deepEqual(propOrder(['a', 'b'], { a: 'b', b: 'a' }).sort(), ['a', 'b'], '서로 매달라는 답에도 멈추지 않는다');
});

test('zip: 한글 파일 이름과 CRC', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  const z = buildZip([{ name: '지금/a.txt', data: Buffer.from('hello hello hello hello') }, { name: 'b.txt', data: Buffer.from('x') }]);
  assert.equal(z.readUInt32LE(0), 0x04034b50);
  assert.equal(z.readUInt32LE(z.length - 22), 0x06054b50);
  assert.equal(z.readUInt16LE(z.length - 22 + 10), 2);
});

test('조사', () => {
  assert.equal(iGa('머리'), '머리가');
  assert.equal(iGa('손목'), '손목이');
  assert.equal(eulReul('prop_4'), 'prop_4를');
  assert.equal(eulReul('prop_13'), 'prop_13을');
  assert.equal(waGwa('몸통'), '몸통과');
});

/** 1안의 배율. */
async function scales(r: { dir: string; report: RunReport | null }): Promise<Record<string, number>> {
  return JSON.parse(await readFile(join(r.dir, r.report!.candidates[0].files.rig), 'utf8')).meta.scale as Record<string, number>;
}

// 앞머리가 따로인 시트는 얼굴이 가려 재지 않는다. 긴 옷을 입혀 살은 얼굴과 손에만 남긴다.
const BARE: PuppetOptions = { sleeves: true, creamClothes: true, omit: ['hair_front', 'hair_back'] };

test('가9 파츠 배율: 손을 몸의 1.3배로 그린 시트는 손을 기준 그림의 크기로 줄인다', async () => {
  const r = await run({ ...BARE, sheetHandScale: 1.3 }), m = await scales(r);
  // 이 가짜 손은 둥글어서 폭으로 재면 11%쯤 크게 재진다 (몸의 배율 오차 5% 포함).
  assert.ok(near(m.hand_R, 1 / 1.3, 0.12) && m.hand_R === m.hand_L, `손 배율 ${m.hand_R}, ${m.hand_L}`);
  // 잰 값이 솔버의 손목 맞춤을 거치지 않고 리그에 그대로 들어간다.
  const said = Number(/손 ([0-9.]+)배/.exec(r.report!.problems.find(p => p.code === 'PART_SCALE')!.detail)![1]);
  assert.ok(Math.abs(m.hand_R - said) < 0.006, `알린 배율 ${said}, 리그 ${m.hand_R}`);
});

test('가9 파츠 배율: 앞쪽 손만 크게 그린 시트는 뒤쪽 손을 줄이지 않는다', async () => {
  const r = await run({ ...BARE, sheetFrontHandScale: 1.3 }), m = await scales(r);
  assert.ok(near(m.hand_R, 1 / 1.3, 0.12), `앞쪽 손 배율 ${m.hand_R}`);
  assert.equal(m.hand_L ?? 1, 1);
});

test('가9 파츠 배율: 맨팔에 손을 몸과 같은 배율로 그린 시트는 손을 줄이지 않는다', async () => {
  const r = await run({ omit: ['hair_front', 'hair_back'] });
  assert.ok(!r.report!.problems.some(p => p.code === 'PART_SCALE' && /비율에 맞췄어요/.test(p.detail)));
});

test('가9 파츠 배율: 머리를 몸의 1.3배로 그린 시트는 머리를 기준 그림의 크기로 줄인다', async () => {
  const r = await run({ ...BARE, sheetHeadScale: 1.3 }), m = await scales(r);
  assert.ok(near(m.head, 1 / 1.3, 0.1), `머리 배율 ${m.head}`);
  assert.ok(r.report!.problems.some(p => p.code === 'PART_SCALE'));
});

test('가9 파츠 배율: 머리를 몸의 0.75배로 그린 시트는 키우지 않고 알려 주기만 한다', async () => {
  const r = await run({ ...BARE, sheetHeadScale: 0.75 }), m = await scales(r);
  assert.equal(m.head ?? 1, 1);
  assert.ok(r.report!.problems.some(p => p.code === 'PART_SCALE'));
});

test('가9 파츠 배율: 모두 같은 배율로 그린 시트와, 앞머리가 얼굴을 가린 시트는 건드리지 않는다', async () => {
  // 하나씩 돌린다 (run은 표준 출력을 가로챈다).
  const same = await run(BARE), hidden = await run({ sleeves: true, sheetHeadScale: 0.75 });
  for (const r of [same, hidden]) {
    assert.ok(!r.report!.problems.some(p => p.code === 'PART_SCALE'));
    assert.equal((await scales(r)).head ?? 1, 1);
  }
  assert.ok(hidden.report!.problems.some(p => p.code === 'PART_SCALE_UNKNOWN'), '재지 않았으면 그렇게 알린다');
});

test('가5 이름: 답하지 않은 이름이 있으면 --no-ask로 끝까지 가도 합격이 아니고, 빈 parts는 답이 아니다. 답하면 풀린다', async () => {
  const named = async (parts: Record<string, string>): ReturnType<typeof run> => {
    const answers = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
    await writeFile(answers, JSON.stringify({ parts, checks: { ...SEEN, place_prop_11: 'ok' } }));
    return run({ prop: true }, { answers });
  };
  // 틀린 예: 소품 이름을 하나도 답하지 않았다 (빈 parts, 빈 칸).
  const unanswered: Array<Record<string, string>> = [{}, { '11': '' }];
  for (const parts of unanswered) {
    const r = await named(parts);
    assert.equal(r.code, EXIT.REVIEW);
    assert.ok(r.report!.candidates.every(c => !c.pass));
    assert.ok(r.report!.problems.some(p => p.code === 'NAMES_UNSURE'));
  }
  const ok = await named({ '11': 'stick' });
  assert.ok(!ok.report!.problems.some(p => p.code === 'NAMES_UNSURE'));
  assert.ok(ok.report!.candidates[0].global.every(g => g.key !== 'names'));
});

test('가5 몸통 이름: 몸통과 뒷머리의 이름이 서로 바뀌어 기준 그림과 아주 다르면, 다른 답이 다 있어도 보고 답하기 전에는 합격이 아니다', async () => {
  const answers = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
  // 틀린 예: 3번(뒷머리)을 몸통, 4번(몸통)을 뒷머리라고 답했다. 고치기 전에는 합격(종료 0)이 나왔다.
  await writeFile(answers, JSON.stringify({ parts: { '3': 'torso', '4': 'hair_back' }, checks: SEEN }));
  const r = await run({}, { answers });
  assert.equal(r.code, EXIT.REVIEW);
  assert.ok(r.report!.candidates.every(c => !c.pass));
  assert.ok(r.report!.candidates[0].global.some(g => g.key === 'reference' && !g.pass && g.kind === 'fail'), JSON.stringify(r.report!.candidates[0].global));
  // 바르게 붙은 인형에는 묻지 않는다.
  const good = await run({});
  assert.ok(good.report!.candidates[0].global.every(g => g.key !== 'reference' || g.kind === 'info'));
});

test('가9 두 손의 크기: 소매라서 손을 그려진 그대로 둘 때, 앞쪽 손만 1.3배이거나 0.77배면 묻고, 같으면 묻지 않는다', async () => {
  const hands = (r: Awaited<ReturnType<typeof run>>) => r.report!.candidates[0].global.find(g => g.key === 'hands');
  // 틀린 예: 한 손만 크게, 한 손만 작게 그린 시트. 앞머리가 따로라 기준 그림으로 배율을 재지 않는다.
  for (const sheetFrontHandScale of [1.3, 0.77]) {
    const bad = await run({ sleeves: true, sheetFrontHandScale });
    assert.ok(hands(bad) && !hands(bad)!.pass, `${sheetFrontHandScale}: ${JSON.stringify(bad.report!.candidates[0].global)}`);
    assert.ok(bad.report!.candidates.every(c => !c.pass));
  }
  assert.equal(hands(await run({ sleeves: true })), undefined);
});
