// 답과 검사가 지금 그림에 묶이는지: 옮긴 자리(nudge), 앞뒤 머리와 시점과 자리의 답, 다시 받은 파츠의 배경과 잘린 끝.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cmdRun } from '../src/cli/run.js';
import { EXIT } from '../src/cli/main.js';
import type { Answers, Question, RunReport } from '../src/cli/report.js';
import { loadInput } from '../src/io/input.js';
import { rasterHash, readRaster, writePng } from '../src/io/image.js';
import { newRaster, Raster, RGBA } from '../src/core/raster.js';
import { quiet } from './helpers/rigged.js';
import { sheetLines } from '../src/core/received.js';
import { explain } from '../src/core/problems.js';
import { runSeen } from './helpers/run.js';

const json = async <T>(f: string): Promise<T> => JSON.parse(await readFile(f, 'utf8')) as T;
const questions = async (dir: string): Promise<Question[]> => (await json<{ questions: Question[] }>(join(dir, 'questions.json'))).questions;
/** 눈 확인까지 답해 합격한 인형. 결과 폴더는 고치지 않는다: 이 파일의 테스트가 함께 쓴다. */
let once: ReturnType<typeof runSeen> | undefined;
const seen = (): ReturnType<typeof runSeen> => (once ??= runSeen({}));
interface Again { code: number; dir: string; qs: Question[]; open: string[]; report: RunReport }
/** 같은 입력에 답 파일의 내용만 바꿔 다시 돌린다. */
async function again(input: string, ref: string, a: Answers, out?: string): Promise<Again> {
  const at = await mkdtemp(join(tmpdir(), 'madirig-ans-')), answers = join(at, 'answers.json'), dir = out ?? join(at, 'out');
  await writeFile(answers, JSON.stringify(a));
  const code = await quiet(() => cmdRun({ input, ref, out: dir, answers, noAsk: true, noPreview: true, noVision: true, maxRefine: 10 }));
  const qs = await questions(dir);
  return { code, dir, qs, open: qs.filter(q => !q.answered || q.answer === 'unsure').map(q => q.id), report: await json<RunReport>(join(dir, 'report.json')) };
}
/** 남은 질문에 모두 ok라고 답하며 끝까지 돌린다 (사전 검수에서 한 번, 리그를 본 뒤 한 번 묻는다). */
async function answerAll(input: string, ref: string, a: Answers, out?: string): Promise<{ last: Again; answers: Answers; asked: Question[] }> {
  let cur = a, last = await again(input, ref, cur, out); const asked: Question[] = [];
  for (let i = 0; i < 4 && last.open.length; i++) {
    asked.push(...last.qs.filter(q => last.open.includes(q.id)));
    cur = { ...cur, checks: { ...cur.checks, ...Object.fromEntries(last.open.map(id => [id, 'ok'])) } };
    last = await again(input, ref, cur, out);
  }
  return { last, answers: cur, asked };
}

test('옮긴 자리: nudge로 머리카락을 엉뚱한 곳에 옮기면, 옮긴 자리를 보고 답하기 전에는 합격이 아니다', async () => {
  const ok = await seen(), base = await json<Answers>(ok.answers!); assert.equal(ok.code, EXIT.OK);
  const go = (nudge: Answers['nudge'], checks: Record<string, string> = {}): Promise<Again> => again(ok.sheet, ok.refPath!, { ...base, nudge, checks: { ...base.checks, ...checks } });
  {
    const part = 'hair_front', far = await go({ [part]: { dx: 120, dy: 90 } });
    assert.equal(far.code, EXIT.REVIEW, `${part}: 틀린 자리가 묻지 않고 합격했다`);
    const q = far.qs.filter(x => far.open.includes(x.id) && x.id.startsWith(`place_${part}`));
    assert.equal(q.length, 1, far.open.join()); assert.equal(q[0].show, 'candidates/1/poses.webp'); assert.match(q[0].ask, /120/);
    assert.ok(far.report.problems.some(p => p.code === 'EYE_CHECK_PENDING'));
    // 본 것은 그 자리다: 괜찮다고 하면 합격, 틀렸다고 하면 불합격, 답한 뒤 값을 또 바꾸면 다시 묻는다.
    assert.equal((await go({ [part]: { dx: 120, dy: 90 } }, { [q[0].id]: 'ok' })).code, EXIT.OK);
    assert.equal((await go({ [part]: { dx: 120, dy: 90 } }, { [q[0].id]: 'wrong' })).code, EXIT.BELOW);
    assert.equal((await go({ [part]: { dx: 121, dy: 90 } }, { [q[0].id]: 'ok' })).code, EXIT.REVIEW);
  }
  // 맞는 예: 옮기지 않는 값(0, 0, 1배)과 빈 칸은 아무것도 바꾸지 않는다. 이미 한 답이 그대로 쓰인다.
  assert.equal((await go({ hair_front: { dx: 0, dy: 0, scale: 1 }, hair_back: {} })).code, EXIT.OK);
});

test('답과 그림: 앞뒤 머리, 시점, 자리의 답은 본 그림에 묶여서, 그림이 바뀌면 옛 답이 쓰이지 않고 다시 묻는다', async () => {
  const ok = await seen(); assert.equal(ok.code, EXIT.OK);
  const eye = (q: Question): boolean => /^(hair|view|place)_/.test(q.id);
  // 맞는 예: 그림이 그대로면 답이 쓰인다.
  const was = (await questions(ok.dir)).filter(eye); assert.ok(was.every(q => q.answered && q.answer === 'ok')); assert.deepEqual(was.map(q => q.id.split('_')[0]).sort(), ['hair', 'place', 'view']);
  // 틀린 예: 다른 색으로 다시 받은 시트에 옛 답 파일을 그대로 쓴다. 사전 검수(look_)에는 새 그림을 보고 답했다.
  const old = await json<Answers>(ok.answers!), at = await mkdtemp(join(tmpdir(), 'madirig-new-')), sheet = join(at, 'puppet_parts.png'), r = await readRaster(ok.sheet);
  r.data[4 * 5] ^= 1; await writePng(sheet, r);
  const gate = await again(sheet, ok.refPath!, old); assert.equal(gate.code, EXIT.NEEDS_INPUT);
  const looks = Object.fromEntries(gate.open.filter(id => id.startsWith('look_')).map(id => [id, 'ok']));
  // 그림을 가리지 않던 옛 이름(hair, view, place_hair_back)도 마찬가지로 쓰이지 않고, 왜 다시 묻는지 질문에 적힌다.
  for (const checks of [old.checks!, { hair: 'ok', view: 'ok', place_hair_back: 'ok' }] as Array<Record<string, string>>) {
    const n = await again(sheet, ok.refPath!, { checks: { ...checks, ...looks } });
    assert.equal(n.code, EXIT.REVIEW);
    const open = n.qs.filter(q => n.open.includes(q.id) && eye(q)); assert.equal(open.length, 3, n.open.join());
    if ('hair' in checks) for (const q of open) assert.match(q.ask, /어느 그림을 보고 한 답인지 알 수 없어/);
    for (const q of open) assert.ok(!(q.id in checks));
  }
});

test('답과 이름: 앞뒤 머리가 바뀌었다고 답한 뒤 parts에서 이름까지 바로잡으면, 두 번 뒤집히지 않고 다시 묻는다', async () => {
  const ok = await seen(), base = await json<Answers>(ok.answers!), id = (await questions(ok.dir)).find(q => /^hair_/.test(q.id))!.id;
  // 도우미가 넣어 둔 다른 번호의 답은 빼고, 실제로 물은 이름에만 답한다.
  const checks = { ...Object.fromEntries(Object.entries(base.checks!).filter(([k]) => !/^hair_/.test(k))), [id]: 'swapped' };
  const swapped = await again(ok.sheet, ok.refPath!, { ...base, checks });
  const names = (await json<{ parts: Array<{ id: number; name: string }> }>(join(swapped.dir, 'parts', 'parts.json'))).parts, before = ok.report!.parts.find(p => p.name === 'hair_front')!.id;
  assert.equal(names.find(p => p.name === 'hair_back')!.id, before, '바뀌었다고 답하면 이름이 바뀐다');
  const both = await again(ok.sheet, ok.refPath!, { ...base, parts: Object.fromEntries(names.map(p => [String(p.id), p.name])), checks });
  const now = (await json<{ parts: Array<{ id: number; name: string }> }>(join(both.dir, 'parts', 'parts.json'))).parts;
  assert.equal(now.find(p => p.name === 'hair_back')!.id, before, '두 번 뒤집혀 제자리로 돌아오면 안 된다');
  assert.ok(both.open.some(q => /^hair_/.test(q) && q !== id));
});

const INK: RGBA = [60, 40, 30, 255], GREEN: RGBA = [0, 255, 0, 255];
/** 단색(또는 체크무늬) 배경에 네모 하나. gap은 왼쪽 끝까지의 빈칸. 배경에 t를 주면 투명한 그림. */
function pic(gap: number, bg: 'green' | 'checker' | 'clear' = 'green'): Raster {
  const r = newRaster(120, 120, bg === 'clear' ? [0, 0, 0, 0] : GREEN);
  if (bg === 'checker') for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) r.data.set(((x >> 3) + (y >> 3)) % 2 ? [255, 255, 255, 255] : [170, 170, 170, 255], (y * 120 + x) * 4);
  for (let y = 40; y < 80; y++) for (let x = gap; x < gap + 40; x++) r.data.set(INK, (y * 120 + x) * 4);
  return r;
}
const got = async (dir: string): Promise<Record<string, unknown>> => Object.fromEntries((await loadInput(dir)).split.parts.map((p, i) => [['hand_L', 'hand_R', 'head'][i], p.received ?? null]));

test('다시 받은 파츠 읽기: 단색 배경 그림은 배경과 끝까지의 빈칸을 파츠마다 재고, 바싹 잘라 둔 투명 PNG는 잘린 그림으로 치지 않는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-recv-'));
  await writePng(join(dir, 'hand_L.png'), pic(0)); await writePng(join(dir, 'hand_R.png'), pic(20)); await writePng(join(dir, 'head.png'), pic(0, 'clear'));
  const v = await got(dir) as Record<string, { uniform: number; gap: number } | null>;
  assert.equal(v.hand_L!.gap, 0); assert.equal(v.hand_R!.gap, 20); assert.equal(v.hand_R!.uniform, 1); assert.equal(v.head, null);
  await writePng(join(dir, 'hand_R.png'), pic(20, 'checker'));
  assert.ok((await got(dir) as Record<string, { uniform: number }>).hand_R.uniform < 0.9);
});

test('다시 받은 파츠: 끝이 잘린 그림은 보고 답해야 합격이고, 배경을 지운 파츠 폴더로 다시 돌려도 그 질문이 사라지지 않는다', async () => {
  const ok = await seen(); assert.equal(ok.code, EXIT.OK);
  const parts = join(ok.dir, 'parts'), at = await mkdtemp(join(tmpdir(), 'madirig-recv-'));
  /** 다리 그림을 단색 배경에 다시 그린다. cut이면 왼쪽 가장자리가 그림 끝에 닿게 자른다. */
  const redraw = async (name: string, cut: boolean): Promise<string> => {
    const dir = join(at, name, 'parts'); await cp(parts, dir, { recursive: true });
    const p = await readRaster(join(dir, 'leg_R.png')), m = 30, r = newRaster(p.w + m * (cut ? 1 : 2), p.h + m * 2, GREEN), off = cut ? -7 : m;
    for (let y = 0; y < p.h; y++) for (let x = Math.max(0, -off); x < p.w; x++) { const i = (y * p.w + x) * 4; if (p.data[i + 3] >= 128) r.data.set([p.data[i], p.data[i + 1], p.data[i + 2], 255], ((y + m) * r.w + x + off) * 4); }
    await writePng(join(dir, 'leg_R.png'), r); return dir;
  };
  const about = (qs: Question[]): Question[] => qs.filter(q => /^look_가[12]_/.test(q.id));
  // 맞는 예: 여백을 두고 다시 받은 파츠와, 함께 있는 도구가 적은 파츠에는 묻지 않는다.
  const good = await loadInput(await redraw('good', false)), lines = sheetLines({ sheet: false, size: good.split.sheet, uniform: null, parts: good.split.parts.map(p => ({ ...p, name: good.nameHints[p.id] })) });
  assert.deepEqual(good.replaced, ['leg_R']); assert.ok(lines.every(l => l.pass), JSON.stringify(lines));
  const cut = await redraw('cut', true), c = await answerAll(cut, ok.refPath!, {}, join(cut, '..'));
  const asked = about(c.asked); const edge = asked.find(q => q.id.startsWith('look_가2_'))!; assert.ok(edge, c.asked.map(q => q.id).join()); assert.match(edge.ask, /leg_R 0px/); assert.equal(edge.show, 'debug/numbered.webp');
  // 위에서 이미 여러 번 돌려 배경이 지워진 폴더다. 답 없이 다시 돌려도 같은 이름으로 묻고, 답이 있으면 지나간다.
  const checks = { ...c.answers.checks }; delete checks[edge.id];
  assert.ok((await again(cut, ok.refPath!, { checks }, join(cut, '..'))).open.includes(edge.id));
  assert.ok(([EXIT.OK, EXIT.UNJUDGED] as number[]).includes(c.last.code) && !c.last.open.length, `보고 답하면 지나간다 (${c.last.code})`);
});

test('시트에서 잘린 파츠: 시트를 나눈 parts 폴더로 다시 돌려도 배경과 잘린 끝이 통과로 바뀌지 않는다', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'madirig-recv-')), 'parts'), file = join(dir, 'parts.json'); await cp(join((await seen()).dir, 'parts'), dir, { recursive: true });
  const back = (await loadInput(dir)).split.parts;
  assert.ok(back.every(p => p.received && p.received.uniform === 1 && p.received.gap! >= 2), '시트에서 잰 값이 파츠를 따라온다');
  // 틀린 예: 시트에서 끝이 잘리고 배경이 섞였던 파츠. 폴더로 다시 읽어도 두 검사에 걸린다. 다른 그림으로 덮어쓰면 옛 값은 쓰지 않는다.
  const lines = async (): Promise<boolean[]> => { const i = await loadInput(dir); return sheetLines({ sheet: false, size: i.split.sheet, uniform: null, parts: i.split.parts.map(p => ({ ...p, name: i.nameHints[p.id] })) }).slice(0, 2).map(l => l.pass); };
  assert.deepEqual(await lines(), [true, true]);
  const bad = await json<{ parts: Array<{ name: string; received: { uniform: number; gap: number } }> }>(file), hand = bad.parts.find(p => p.name === 'hand_R')!; hand.received.gap = 0; hand.received.uniform = 0.5;
  await writeFile(file, JSON.stringify(bad)); assert.deepEqual(await lines(), [false, false]);
  await writePng(join(dir, 'hand_R.png'), pic(20)); assert.deepEqual(await lines(), [true, true]);
  // 옛 판이 남긴 폴더(잰 값이 없음)도 읽는다.
  const meta = await json<{ parts: Array<{ received?: unknown }> }>(file); for (const p of meta.parts) delete p.received;
  await writeFile(file, JSON.stringify(meta)); assert.equal((await loadInput(dir)).split.parts.length, back.length);
});

/** 도구가 적은 parts 폴더를 새 결과 폴더에 옮긴다. 그 폴더를 입력으로도 쓰고 그 자리에 다시 적는다. */
async function reused(): Promise<{ parts: string; out: string }> {
  const out = await mkdtemp(join(tmpdir(), 'madirig-reuse-')), parts = join(out, 'parts'); await cp(join((await seen()).dir, 'parts'), parts, { recursive: true });
  return { parts, out };
}

const hashIn = async (parts: string, n: string): Promise<string> => rasterHash(await readRaster(join(parts, `${n}.png`)));

test('파츠 폴더와 답: 도구가 적은 폴더를 그대로 다시 돌리면 묻지 않고, 두 파일의 그림이 서로 바뀌면 옛 답을 쓰지 않는다', async () => {
  const ok = await seen(), { parts, out } = await reused(), done = await answerAll(parts, ok.refPath!, {}, out); assert.deepEqual(done.last.open, []);
  // 맞는 예: 그대로인 폴더. 답이 모두 쓰인다.
  const same = await again(parts, ok.refPath!, done.answers, out); assert.deepEqual(same.open, []); assert.equal(same.code, done.last.code);
  // 틀린 예: 두 파일의 내용만 맞바꾼 폴더. 그림의 목록은 같아도 어느 파츠의 그림인지가 달라졌다.
  const mixed = await reused(); assert.notEqual(await hashIn(parts, 'hair_front'), await hashIn(parts, 'hair_back'));
  await cp(join(parts, 'hair_front.png'), join(mixed.parts, 'hair_back.png')); await cp(join(parts, 'hair_back.png'), join(mixed.parts, 'hair_front.png'));
  const m = await again(mixed.parts, ok.refPath!, done.answers, mixed.out); assert.equal(m.code, EXIT.NEEDS_INPUT);
  assert.ok(m.open.some(q => q.startsWith('hair_')) && m.open.some(q => q.startsWith('look_')), m.open.join());
});

test('파츠 폴더와 답: 앞뒤 머리가 바뀌었다는 답은 한 번만 쓰이고, 같은 답으로 또 돌려도 도로 뒤집히지 않고 다시 묻는다', async () => {
  const ok = await seen(), { parts, out } = await reused(), front = await hashIn(parts, 'hair_front'), back = await hashIn(parts, 'hair_back');
  const hair = (await again(parts, ok.refPath!, {}, out)).qs.find(q => q.id.startsWith('hair_'))!.id, answers: Answers = { checks: { [hair]: 'swapped' } };
  for (let i = 0; i < 3; i++) {
    const n = await again(parts, ok.refPath!, answers, out);
    assert.deepEqual([await hashIn(parts, 'hair_front'), await hashIn(parts, 'hair_back')], [back, front], `${i + 1}번째 실행`);
    if (i) assert.ok(n.open.some(q => q.startsWith('hair_') && q !== hair), n.open.join());
  }
});

test('파츠 파일 이름 바꾸기: 시트에서 끝이 잘리고 배경이 섞였던 파츠는 파일 이름을 바꿔도 두 검사에 걸리고, 그림을 바꾸면 옛 값은 쓰지 않는다', async () => {
  const { parts } = await reused(), file = join(parts, 'parts.json'), meta = await json<{ parts: Array<{ name: string; received: { uniform: number; gap: number } }> }>(file);
  const read = async (n: string): Promise<unknown> => { const i = await loadInput(parts); return i.split.parts.find(p => i.nameHints[p.id] === n)!.received; };
  Object.assign(meta.parts.find(p => p.name === 'head')!.received, { gap: 0, uniform: 0.5 }); await writeFile(file, JSON.stringify(meta));
  assert.deepEqual(await read('head'), { uniform: 0.5, gap: 0 });
  await rename(join(parts, 'head.png'), join(parts, 'face.png')); assert.deepEqual(await read('face'), { uniform: 0.5, gap: 0 });
  await cp(join(parts, 'torso.png'), join(parts, 'face.png')); assert.equal((await read('face') as { uniform: number }).uniform, 1, '다른 그림에는 그 그림의 값을 쓴다');
});

test('남의 parts.json: madirig가 적은 꼴(파츠마다 box)이 아니면 없는 것으로 치고, 바싹 자른 투명 PNG를 잘린 그림이라 하지 않는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-json-')); await writePng(join(dir, 'hand_L.png'), pic(0, 'clear'));
  for (const other of [{}, { parts: [] }, { key: [1, 2, 3], parts: [{ name: 'hand_L' }] }, { parts: { hand_L: 1 } }, null]) {
    await writeFile(join(dir, 'parts.json'), JSON.stringify(other)); const i = await loadInput(dir);
    assert.equal(i.split.parts[0].received, undefined, JSON.stringify(other)); assert.equal(i.split.key, null);
  }
  await writeFile(join(dir, 'parts.json'), JSON.stringify({ parts: [{ name: 'hand_L', box: { x: 0, y: 0, w: 52, h: 52 } }] }));
  assert.equal((await loadInput(dir)).split.parts[0].received!.gap, 0);
});

test('답의 글자: 고를 수 없는 말(problem, 빈칸)을 앞뒤 머리, 시점, 자리에 적으면 답한 것으로 치지 않아 합격이 아니다', async () => {
  const ok = await seen(), base = await json<Answers>(ok.answers!);
  const ids = (await questions(ok.dir)).map(q => q.id).filter(k => /^(hair|view)_/.test(k)); assert.equal(ids.length, 2);
  for (const id of ids) for (const word of ['problem', '']) {
    const r = await again(ok.sheet, ok.refPath!, { ...base, checks: { ...base.checks, [id]: word } });
    assert.equal(r.code, EXIT.REVIEW, `${id}="${word}"`); assert.match(r.qs.find(q => q.id === id)!.ask, /쓸 수 없는 답/);
  }
});

/** 리깅하지 않고 멈추는 길까지 보는 실행: 보고서가 없어도 된다. */
async function raw(input: string, ref: string, a: Answers, out: string, humanHands?: Record<string, 'right' | 'left'>): Promise<{ code: number; template: Answers }> {
  const answers = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json'); await writeFile(answers, JSON.stringify(a));
  const code = await quiet(() => cmdRun({ input, ref, out, answers, humanHands, noAsk: true, noPreview: true, noVision: true, maxRefine: 10 }));
  return { code, template: await json<Answers>(join(out, 'answers.template.json')) };
}

test('파츠 폴더의 이름 답: 그 파일들을 보고 적은 답(parts_about)만 이름을 바꾸고, 같은 답으로 또 돌려도 도로 뒤집지 않는다', async () => {
  const ok = await seen(), { parts, out } = await reused(), L = await hashIn(parts, 'arm_L'), R = await hashIn(parts, 'arm_R'), swap = { '1': 'arm_R', '2': 'arm_L' };
  const arms = async (): Promise<string[]> => [await hashIn(parts, 'arm_L'), await hashIn(parts, 'arm_R')];
  // 틀린 예: 어느 파일들을 보고 적었는지 없는 답. 파일은 그대로 두고 멈춰서 다시 묻는다 (--no-ask여도).
  const stale = await raw(parts, ok.refPath!, { parts: swap }, out);
  assert.equal(stale.code, EXIT.NEEDS_INPUT); assert.deepEqual(await arms(), [L, R]);
  assert.ok(stale.template.parts_about); assert.equal(stale.template.parts!['1'], 'arm_L');
  assert.match((await questions(out)).find(q => q.id === 'parts')!.ask, /parts_about/);
  // 맞는 예: 답 틀의 parts_about과 함께 적으면 바꾼다. 같은 답을 또 써도 그대로다.
  const good: Answers = { parts: { ...stale.template.parts, ...swap }, parts_about: stale.template.parts_about };
  for (let i = 0; i < 3; i++) { await raw(parts, ok.refPath!, good, out); assert.deepEqual(await arms(), [R, L], `${i + 1}번째 실행`); }
  // 손댄 폴더(그림 하나를 바꿈)에 옛 답을 쓰면 다시 묻는다.
  await cp(join(parts, 'torso.png'), join(parts, 'head.png'));
  assert.equal((await raw(parts, ok.refPath!, good, out)).code, EXIT.NEEDS_INPUT); assert.deepEqual(await arms(), [R, L]);
});

test('소품 이름과 파츠 폴더: 시트의 답을 parts 폴더에 다시 써도 그림을 덮어쓰지 않고, 폴더에서 이름을 바꾸면 옛 파일은 debug/renamed로 옮긴다', async () => {
  const first = await runSeen({ prop: true }), parts = join(first.dir, 'parts'), a = await json<Answers>(first.answers!), stick = await hashIn(parts, 'stick'), torso = await hashIn(parts, 'torso');
  const files = async (): Promise<string[]> => (await readdir(parts)).filter(f => f.endsWith('.png')).sort();
  const before = await files();
  await raw(parts, first.refPath!, a, first.dir);
  assert.deepEqual(await files(), before); assert.equal(await hashIn(parts, 'stick'), stick); assert.equal(await hashIn(parts, 'torso'), torso);
  // 직접 만든 폴더: 이름 없는 소품에 답으로 이름을 붙인다.
  const out = await mkdtemp(join(tmpdir(), 'madirig-prop-')), own = join(out, 'parts');
  await mkdir(own); for (const f of before) await cp(join(parts, f), join(own, f === 'stick.png' ? 'prop_11.png' : f));
  const asked = await raw(own, first.refPath!, {}, out);
  const id = Object.entries(asked.template.parts!).find(([, n]) => n === 'prop_11')![0];
  const named: Answers = { parts: { ...asked.template.parts, [id]: 'stick' }, parts_about: asked.template.parts_about };
  for (let i = 0; i < 2; i++) {
    const r = await raw(own, first.refPath!, named, out);
    assert.equal((await readdir(own)).filter(f => f.endsWith('.png')).length, before.length, `${i + 1}번째 실행`); assert.equal(await hashIn(own, 'stick'), stick);
    assert.notEqual(r.code, EXIT.BLOCKED, `${i + 1}번째 실행`);
  }
  assert.equal((await readdir(join(out, 'debug', 'renamed'))).length, 1);
});

test('손 확인과 파츠 폴더: 확인대로 두 파일 이름을 바로잡은 뒤 같은 --human-hand를 또 주면, 도로 뒤바꾸지 않고 멈춘다', async () => {
  const ok = await seen(), { parts, out } = await reused();
  const odd = await readRaster(join(parts, 'hand_R.png')); odd.data.set([200, 0, 0, 255], (Math.floor(odd.h / 2) * odd.w + Math.floor(odd.w / 2)) * 4); await writePng(join(parts, 'hand_R.png'), odd);
  const L = await hashIn(parts, 'hand_L'), R = await hashIn(parts, 'hand_R'), hands = async (): Promise<string[]> => [await hashIn(parts, 'hand_L'), await hashIn(parts, 'hand_R')];
  const ids = async (): Promise<string[]> => { const i = await loadInput(parts); return ['hand_L', 'hand_R'].map(n => Object.entries(i.nameHints).find(([, v]) => v === n)![0]); };
  const [a, b] = await ids();
  await raw(parts, ok.refPath!, {}, out, { [a]: 'right', [b]: 'left' }); assert.deepEqual(await hands(), [R, L]);
  await assert.rejects(raw(parts, ok.refPath!, {}, out, { [a]: 'right', [b]: 'left' }), new RegExp(`--human-hand ${a}=left,${b}=right`));
  assert.deepEqual(await hands(), [R, L]);
  await raw(parts, ok.refPath!, {}, out, { [a]: 'left', [b]: 'right' }); assert.deepEqual(await hands(), [R, L]);
});

test('받은 그림의 안내: 파츠 폴더에서 배경이나 끝에 걸리면 처음 받은 파일도 보라고 한다', () => {
  const p = { name: 'head', box: { x: 0, y: 0, w: 4, h: 4 }, mask: new Uint8Array(16).fill(1), area: 16, received: { uniform: 0.5, gap: 0 } };
  for (const l of sheetLines({ sheet: false, size: { w: 100, h: 100 }, uniform: null, parts: [p] }).slice(0, 2)) assert.match(l.text, /처음 받은 파일/);
});

test('nudge의 값: 숫자가 아닌 값은 무엇이 틀렸는지 알리며 멈추고, 쓰이지 않은 이름은 보고서에 적는다', async () => {
  const ok = await seen(), base = await json<Answers>(ok.answers!);
  const go = (nudge: unknown): Promise<Again> => again(ok.sheet, ok.refPath!, { ...base, nudge: nudge as Answers['nudge'] });
  for (const bad of [{ hair_front: null }, { hair_front: 3 }, { hair_front: { dx: '120' } }, { hair_front: { dy: null } }, { hair_front: { scale: 0 } }, [1]]) await assert.rejects(go(bad), /nudge/, JSON.stringify(bad));
  // 없는 이름(x, dX)은 말없이 버리지 않는다. 따옴표 안내는 글자로 적었을 때만 한다. null은 안 적은 것이다.
  await assert.rejects(go({ hair_front: { x: 50 } }), /x는 쓸 수 없는 이름/); await assert.rejects(go({ hair_front: { dX: 50 } }), /dX/);
  await assert.rejects(go({ hair_front: { scale: -1 } }), e => /0보다 큰/.test((e as Error).message) && !/따옴표/.test((e as Error).message));
  assert.equal((await go(null)).code, EXIT.OK);
  const n = await go({ hair_frnt: { dx: 5 }, hand_R: { dx: 5 } }), said = n.report.problems.filter(p => p.code === 'NUDGE_UNUSED');
  assert.equal(said.length, 1); assert.match(said[0].detail, /hair_frnt/); assert.match(said[0].detail, /hand_R/); assert.ok(explain('NUDGE_UNUSED')?.fix);
  assert.ok(!(await go({ hair_front: { dx: 0 }, hair_back: {} })).report.problems.some(p => p.code === 'NUDGE_UNUSED'));
});

test('다시 그린 팔: 같은 폭에 길게 그려 온 그림은 옛 길이로 줄이지 않고, 크기만 다르게 그린 그림은 옛 크기에 맞춘다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-long-'));
  const arm = async (w: number, h: number): Promise<number> => {
    const r = newRaster(w + 40, h + 40, [255, 0, 255, 255]);
    for (let y = 20; y < 20 + h; y++) for (let x = 20; x < 20 + w; x++) r.data.set([200, 150, 120, 255], (y * r.w + x) * 4);
    await writePng(join(dir, 'arm_R.png'), r);
    return (await loadInput(dir)).split.parts[0].box.h;
  };
  // 앞선 실행의 크기는 40x120.
  await writeFile(join(dir, 'parts.json'), JSON.stringify({ parts: [{ name: 'arm_R', box: { w: 52, h: 132 }, length: 120, width: 40 }] }));
  assert.ok(Math.abs(await arm(40, 180) - 192) <= 4, '길게 그린 팔이 줄었어요');
  assert.ok(Math.abs(await arm(80, 240) - 132) <= 4, '두 배로 그린 팔은 옛 크기로 맞춰요');
});
