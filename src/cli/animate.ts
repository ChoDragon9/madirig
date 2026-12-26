// animate: 리그에 동작을 입혀 게임에서 바로 쓰는 폴더를 만든다. 그림을 주면 run부터 한다.
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { jsonPath } from '../io/paths.js';
import { fileURLToPath } from 'node:url';
import { newRaster, Raster } from '../core/raster.js';
import { decodeImage, encodeWebp, rasterHash, readRaster, writeAnimatedWebp, writeWebp } from '../io/image.js';
import { bundlePlayer } from '../io/bundle.js';
import { demoPage } from '../io/demo.js';
import { Rig, RigPlayer } from '../player/rig.js';
import { Character, CharacterData } from '../player/actor.js';
import { RigClip } from '../player/clip.js';
import { addExtras, Setup } from '../motion/extras.js';
import { buildSolids, rigFeet } from '../motion/solid.js';
import { Fitter } from '../motion/fit.js';
import { checkContext, checkMotions, openLines } from '../motion/check.js';
import { judge, lineText, looksOf } from '../motion/look.js';
import { packCharacter } from '../motion/pack.js';
import { softMatches } from '../core/split.js';
import { FACES, guessStyle, mergeMotions, motionsOf, STYLES } from '../motion/library.js';
import { validateSetup } from '../motion/setup.js';
import { Motion } from '../motion/format.js';
import { motionGrid, motionStrips, overlapSheet, setupPicture } from '../render/motion.js';
import { cmdRun, RunOptions } from './run.js';
import { openRig, rigFaults } from './rigfile.js';
import { Verdict, verdictRank } from '../core/verdict.js';
import { motionReport, AnimateSummary } from './motionreport.js';
import { readMotionFile } from './motionfile.js';
import { EXIT, log, out, version } from './main.js';

export interface AnimateOptions {
  input: string;
  out?: string;
  name?: string;
  /** 기본 동작 묶음. */
  style?: string;
  /** 꾸밈 설정 파일. */
  setup?: string;
  /** 더하거나 갈아 끼울 동작 파일들. */
  motions: string[];
  /** 이 동작들만. */
  only?: string[];
  /** 몇 번째 안을 쓸지. */
  candidate: number;
  /** 그림에 담을 캐릭터의 키 (px). */
  height: number;
  noPreview: boolean;
  /** 그림에서 시작할 때 run에 그대로 넘기는 것. */
  run: Omit<RunOptions, 'input' | 'out' | 'name' | 'noPreview'>;
}

const here = dirname(fileURLToPath(import.meta.url));
export const motionsDir = join(here, '..', '..', '..', 'motions');
const isFile = async (p: string): Promise<boolean> => stat(p).then(s => s.isFile(), () => false);
const readJson = async (p: string): Promise<unknown> => { try { return JSON.parse(await readFile(p, 'utf8')); } catch (e) { throw new Error(`${p}를 읽지 못했어요: ${(e as Error).message}`); } };

export async function styleMotions(style: string): Promise<Motion[]> {
  if (!(style in STYLES)) throw new Error(`모르는 동작 묶음이에요: ${style}. 있는 것: ${Object.keys(STYLES).join(', ')}`);
  return motionsOf(await readJson(join(motionsDir, `${style}.json`)), style);
}

/** 입력에서 rig.json의 자리를 찾는다. 그림이면 run을 먼저 돌리고, 리그가 나오지 않으면 그 종료 코드를 돌려준다. */
async function findRig(o: AnimateOptions): Promise<{ rig: string } | { code: number }> {
  const s = await stat(o.input).catch(() => null);
  if (!s) throw new Error(`입력을 찾지 못했어요: ${o.input}`);
  if (s.isFile() && extname(o.input) === '.json') return { rig: o.input };
  if (s.isDirectory()) {
    const at = join(o.input, 'candidates', String(o.candidate), 'rig.json');
    if (await isFile(at)) return { rig: at };
    // run의 결과 폴더인데 리그가 없으면, 검수에서 멈춘 것이다. 다시 묻거나 고치기 전에는 동작을 입히지 않는다.
    if (await isFile(join(o.input, 'report.json'))) {
      const r = await readJson(join(o.input, 'report.json')) as { status?: string; verdict?: string };
      if (r.status === 'blocked' || r.status === 'needs_input') { out({ status: r.status, out: o.input, message: r.verdict, report: join(o.input, 'REPORT.md') }); return { code: r.status === 'blocked' ? EXIT.BLOCKED : EXIT.NEEDS_INPUT }; }
      throw new Error(`${o.candidate}번째 안이 없어요: ${o.input}`);
    }
  }
  // 그림이나 파츠 폴더: 리깅부터. 손과 팔의 검수를 포함해 run이 멈추면 여기서도 멈춘다.
  const name = o.name ?? basename(o.input, extname(o.input)).replace(/_parts$/, ''), dir = join(o.out ?? join('out', name), 'rig');
  let shown = ''; const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((t: string) => { shown += t; return true; }) as typeof process.stdout.write;
  let code: number; try { code = await cmdRun({ ...o.run, input: o.input, out: dir, name, noPreview: o.noPreview }); } finally { process.stdout.write = write; }
  // 확인 필요(5)와 판정 못 함(6)은 리그가 있으니 동작을 입혀 보되, 결과도 합격이라고 하지 않는다.
  if (code !== EXIT.OK && code !== EXIT.BELOW && code !== EXIT.REVIEW && code !== EXIT.UNJUDGED) { process.stdout.write(shown); return { code }; }
  const rig = join(dir, 'candidates', String(o.candidate), 'rig.json');
  if (!await isFile(rig)) throw new Error(`${o.candidate}번째 안이 없어요. run이 낸 안의 수를 넘었어요.`);
  return { rig };
}

export async function cmdAnimate(o: AnimateOptions): Promise<number> {
  if (o.name !== undefined && !/^[\w가-힣-]+$/.test(o.name)) throw new Error(`이름은 글자, 숫자, _, -만 쓸 수 있어요: ${o.name}`);
  const found = await findRig(o); if ('code' in found) return found.code;
  const t0 = Date.now(), base = await openRig(found.rig), meta = (base.meta ?? {}) as Record<string, unknown>;
  if (meta.anatomy !== 'pass') {
    out({ status: 'blocked', reason: 'ANATOMY_NOT_CHECKED', message: '이 리그에는 손과 팔의 방향을 검수했다는 기록이 없어서 동작을 입히지 않아요. 파츠 그림으로 madirig run을 다시 돌려 주세요.', rig: found.rig });
    return EXIT.BLOCKED;
  }
  const name = o.name ?? (base.name.replace(/[^\w가-힣-]+/g, '_') || 'character'), dir = o.out ?? join('out', name), ver = await version();

  // 파츠 그림: 리그가 쓰는 것과, 같은 폴더에 있지만 리그에서 빠진 것(망토, 바꿔 든 무기).
  const images = new Map<string, Raster>();
  for (const p of base.parts) images.set(p.name, await readRaster(resolve(dirname(found.rig), p.image)));
  const partsDir = dirname(resolve(dirname(found.rig), base.parts[0].image));
  for (const f of (await readdir(partsDir)).sort()) if (/\.(png|webp)$/i.test(f) && !images.has(basename(f, extname(f)))) images.set(basename(f, extname(f)), await readRaster(join(partsDir, f)));

  // 투명 배경 시트에서 살려 둔 부드러운 가장자리. 게임에 넘기는 그림에만 쓰고, 재기와 검수는 images 그대로다.
  const softOf = new Map<string, Raster>();
  for (const [n, file] of [...base.parts.map(p => [p.name, resolve(dirname(found.rig), p.image)]), ...[...images.keys()].map(n => [n, join(partsDir, `${n}.png`)])]) {
    const soft = softOf.has(n) ? null : await readRaster(join(dirname(file), 'soft', basename(file))).catch(() => null);
    if (soft) softOf.set(n, soft);
  }

  // 검수를 통과한 바로 그 그림인지. 손이나 팔을 바꿔 그려 놓고 검수를 건너뛰지 못하게, 하나라도 다르면 입히지 않는다.
  const seal = (meta.parts ?? null) as Record<string, string> | null, changed = seal ? [...new Set([...Object.keys(seal), ...base.parts.map(p => p.name)])].filter(n => !images.has(n) || rasterHash(images.get(n)!) !== seal[n]) : [];
  if (!seal || changed.length) {
    out({
      status: 'blocked', reason: seal ? 'PARTS_CHANGED' : 'ANATOMY_NOT_CHECKED', rig: found.rig, ...(seal ? { changed } : {}),
      message: seal ? `검수를 통과한 뒤에 파츠 그림이 바뀌었어요: ${changed.join(', ')}. 바뀐 손과 팔이 정상 방향인지 아직 보지 않았으니 madirig run을 다시 돌려 주세요.` : '이 리그는 어느 그림을 검수했는지 적기 전에 만든 것이라, 지금 그림이 검수를 통과한 그림인지 알 수 없어요. madirig run을 다시 돌려 주세요.',
    });
    return EXIT.BLOCKED;
  }
  await mkdir(dir, { recursive: true });

  // 꾸밈 설정과 표정.
  const setup = (o.setup ? await readJson(o.setup) : {}) as Setup, wrong = validateSetup(setup, new Map([...images].map(([n, r]) => [n, [r.w, r.h]])), [...base.bones.map(b => b.name), 'neck', 'hip', ...['R', 'L'].flatMap(s => ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'].map(j => `${j}_${s}`))]);
  if (wrong.length) throw new Error(`${o.setup}에 잘못된 곳이 있어요. ${wrong.join(' ')}`);
  const faces = new Map<string, Raster | Map<string, Raster>>(), pic = (f: string): Promise<Raster> => readRaster(resolve(dirname(o.setup!), f));
  for (const [k, f] of Object.entries(setup.faces ?? {})) {
    if (typeof f === 'string') { const im = await pic(f); faces.set(k, im); images.set(`face_${k}`, im); continue; }
    // 얼굴 파츠만 바꾸는 표정. null은 그 표정에서 끄는 것이라 빈 그림을 끼운다.
    const some = new Map<string, Raster>(); for (const [slot, q] of Object.entries(f)) { const own = images.get(slot)!, im = q === null ? newRaster(own.w, own.h) : await pic(q); some.set(slot, im); }
    faces.set(k, some);
  }
  const x = addExtras({ rig: base, images, setup, attach: (meta.attach ?? {}) as Record<string, string>, faces });
  for (const [k, f] of faces) if (f instanceof Map) for (const [slot, im] of f) images.set(`face_${k}_${slot}`, im);
  for (const n of x.notes) log(`[animate] ${n.message}`);

  // 동작 고르기.
  const g = guessStyle(x.rig), style = o.style ?? setup.style ?? g.style;
  if (!o.style && !setup.style) { x.guessed.push('style'); log(`[animate] 동작 묶음을 ${style}로 어림했어요: ${g.why}`); }
  let motions = await styleMotions(style);
  for (const f of o.motions) motions = mergeMotions(motions, await readMotionFile(f));
  if (o.only) { const miss = o.only.filter(n => !motions.some(m => m.name === n)); if (miss.length) throw new Error(`없는 동작이에요: ${miss.join(', ')}. 있는 것: ${motions.map(m => m.name).join(', ')}`); motions = motions.filter(m => o.only!.includes(m.name)); }

  // 넣어 준 표정 가운데 이 동작들이 부르지 않는 것, 동작이 부르는데 없는 것.
  if (x.rig.faces?.length) {
    const used = new Set(motions.flatMap(m => (m.face ?? []).map(q => q[1]))), idle = x.rig.faces.filter(n => !used.has(n));
    if (idle.length) x.notes.push({ code: 'FACE_UNUSED', message: `표정 ${idle.join(', ')}은 고른 동작이 부르지 않아 저절로 나오지 않아요. 게임에서 hero.face로 직접 켜거나, 동작이 쓰는 이름으로 바꿔 주세요: ${Object.keys(FACES).join(', ')}` });
  }

  // 입히고, 모으고, 검사한다.
  const player = new RigPlayer(x.rig), solids = buildSolids(x.rig, player, images), fitter = new Fitter(x.rig, solids); x.rig.feet = rigFeet(solids, fitter.ground);
  const main = setup.main ?? (x.rig.weapons?.length && !x.rig.weapons.some(w => w.hand === 'R') ? 'L' : 'R');
  const fits = motions.map(m => fitter.fit(m, { main })), clips: RigClip[] = fits.map(f => f.clip);
  const pk = packCharacter(name, x.rig, clips, images, o.height, `${name}.webp`), ch = new Character(pk.data);
  // 그 뒤에 고치거나 새로 만든 그림에는 옛 가장자리를 쓰지 않는다. 놓는 자리는 pk와 같다.
  const draw = new Map(images); for (const [n, soft] of softOf) if (images.has(n) && softMatches(images.get(n)!, soft)) draw.set(n, soft);
  const soft = [...draw].some(([n, r]) => r !== images.get(n)) ? packCharacter(name, x.rig, clips, draw, o.height, `${name}.webp`).atlas : null;

  // 게임 폴더.
  const game = join(dir, 'game'), plain = await encodeWebp(pk.atlas, 90), atlas = soft ? await encodeWebp(soft, 90) : plain, bundle = await bundlePlayer(ver);
  await mkdir(game, { recursive: true });
  await writeFile(join(game, `${name}.json`), JSON.stringify(pk.data)); await writeFile(join(game, `${name}.webp`), atlas);
  // 게임에 넘길 파일을 다시 읽어서 검사한다. 적는 동안 달라진 것도 잡게.
  const shipped = { data: JSON.parse(await readFile(join(game, `${name}.json`), 'utf8')) as CharacterData, atlas: await decodeImage(soft ? plain : await readFile(join(game, `${name}.webp`))), ...(setup.flip ? { flip: setup.flip } : {}) };
  const cx = checkContext(x.rig, ch, solids, images, fitter.ground); if (setup.heightM) cx.heightM = setup.heightM;
  const set = checkMotions(cx, fits, shipped), reports = set.motions;
  log(`[animate] 동작 ${clips.length}개를 입히고 검사했어요 (${((Date.now() - t0) / 1000).toFixed(1)}초)`);
  await writeFile(join(game, 'madirig-player.mjs'), bundle.esm); await writeFile(join(game, 'madirig-player.js'), bundle.classic);
  await writeFile(join(dir, 'demo.html'), demoPage({ title: name, player: bundle.classic, data: pk.data, image: `data:image/webp;base64,${atlas.toString('base64')}` }));

  // 다음에 고쳐 쓸 설정과, 무기와 흔들리는 곳을 확인하는 그림.
  await writeFile(join(dir, 'setup.json'), JSON.stringify({ ...x.setup, style, main, ...(setup.flip ? { flip: setup.flip } : {}), ...(setup.faces ? { faces: Object.fromEntries(Object.entries(setup.faces).map(([k, f]) => { const to = (q: string): string => jsonPath(relative(dir, resolve(dirname(o.setup!), q))); return [k, typeof f === 'string' ? to(f) : Object.fromEntries(Object.entries(f).map(([s, q]) => [s, q === null ? null : to(q)]))]; })) } : {}) }, null, 1));
  await writeWebp(join(dir, 'setup.webp'), setupPicture(ch, pk.atlas, o.height), 88);
  const shown = [join(dir, 'setup.webp')];
  if (!o.noPreview) {
    const names = clips.map(c => c.name), g2 = motionGrid(ch, pk.atlas, o.height, { charPx: 140, clips: names, cols: Math.min(5, names.length) });
    await writeAnimatedWebp(join(dir, 'motions.webp'), g2.frames, g2.delay, 72);
    await writeWebp(join(dir, 'strips.webp'), motionStrips(ch, pk.atlas, o.height, names, 10, 135), 80);
    await writeWebp(join(dir, 'overlaps.webp'), overlapSheet(ch, pk.atlas, o.height, reports.map(r => ({ name: r.name, f: parseInt(r.checks.find(c => c.id === '차4')?.where ?? '0', 10) }))), 86);
    shown.unshift(join(dir, 'motions.webp'), join(dir, 'overlaps.webp'));
  }

  // 리그의 판정. 판정이 적히기 전의 리그는 합격이라고 하지 않는다.
  // run이 적어 둔 판정과, 지금 이 파일을 다시 잰 것 가운데 나쁜 쪽을 쓴다.
  const faults = rigFaults(base, images), madeVerdict: Verdict = meta.verdict === 'pass' || meta.verdict === 'review' || meta.verdict === 'fail' ? meta.verdict : 'unjudged';
  const rigVerdict = [madeVerdict, faults.some(l => !l.unjudged) ? 'fail' as const : faults.length ? 'unjudged' as const : 'pass' as const].sort((p, q) => verdictRank(q) - verdictRank(p))[0];
  // 경고와 묻기에 대한 답. run의 답 파일과 같은 파일의 checks에 적는다.
  const answers = o.run.answers ? ((await readJson(o.run.answers)) as { checks?: Record<string, unknown> }).checks ?? {} : {};
  const looks = looksOf(set, clips, JSON.stringify([seal, x.rig.bones.length])), judged = judge(set, looks, answers);
  const summary: AnimateSummary = {
    tool: 'madirig', version: ver, name, style, main, guessed: x.guessed, rig: { file: found.rig, candidate: meta.candidate as number | undefined, score: meta.score as number | undefined, pass: rigVerdict === 'pass', verdict: rigVerdict },
    notes: x.notes, weapons: x.rig.weapons ?? [], springs: (x.rig.springs ?? []).map(s => s.name), faces: x.rig.faces ?? [],
    files: { character: `game/${name}.json`, image: `game/${name}.webp`, player: 'game/madirig-player.mjs', script: 'game/madirig-player.js', demo: 'demo.html', setup: 'setup.json' },
    size: { atlas: pk.data.imageSize, json: JSON.stringify(pk.data).length, image: atlas.length, player: bundle.esm.length }, clips, motions: reports, whole: set.whole, verdict: judged.verdict, looks: judged.open, problems: judged.problems,
  };
  await writeFile(join(dir, 'motion-report.json'), JSON.stringify({ ...summary, clips: clips.map(c => ({ name: c.name, title: c.title, seconds: c.frames / c.fps, loop: c.loop, events: c.events ?? [], speed: c.speed, travel: c.travel })) }, null, 1));
  await writeFile(join(dir, 'MOTION.md'), motionReport(summary));
  if (judged.open.length) await writeFile(join(dir, 'answers.template.json'), JSON.stringify({ checks: { ...answers, ...Object.fromEntries(judged.open.map(l => [l.id, 'unsure'])) } }, null, 1));
  const failed = reports.filter(r => r.result === 'fail'), badWhole = openLines(set.whole).filter(c => c.grade === 'error'), verdict = [judged.verdict, rigVerdict].sort((p, q) => verdictRank(q) - verdictRank(p))[0], status = { pass: 'ok', review: 'review', unjudged: 'unjudged', fail: 'below' }[verdict];
  const allowed = reports.flatMap(r => r.checks.filter(c => c.allowed !== undefined).map(c => ({ motion: r.name, check: `${c.id} ${c.label}`, why: c.allowed })));
  out({
    status, out: dir, character: join(game, `${name}.json`), demo: join(dir, 'demo.html'), style, guessed: x.guessed, motions: clips.map(c => c.name),
    failed: [...failed.map(r => ({ motion: r.name, checks: openLines(r.checks).filter(c => c.grade === 'error').map(lineText) })), ...(badWhole.length ? [{ motion: null, checks: badWhole.map(lineText) }] : []), ...judged.problems.map(l => ({ motion: l.motion, checks: [`그림을 보고 문제가 있다고 답함: ${l.title}`] }))],
    look: judged.open.map(l => ({ id: l.id, motion: l.motion, checks: l.lines })), ...(judged.open.length ? { answer_template: join(dir, 'answers.template.json'), how: 'overlaps.webp, strips.webp, motions.webp를 보고 checks의 값을 ok, problem, unsure 중 하나로 고친 뒤 --answers로 넘겨 다시 실행하세요.' } : {}), allowed,
    rig: { score: summary.rig.score ?? null, pass: summary.rig.pass, verdict: rigVerdict, ...(faults.length ? { faults: faults.map(l => ({ id: l.id, label: l.label, where: l.where ?? '', text: l.text })) } : {}) }, notes: x.notes.map(n => n.message), show: shown, report: join(dir, 'MOTION.md'), setup: join(dir, 'setup.json'),
  });
  return { pass: EXIT.OK, review: EXIT.REVIEW, unjudged: EXIT.UNJUDGED, fail: EXIT.BELOW }[verdict];
}
export type { Rig };
