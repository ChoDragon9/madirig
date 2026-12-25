// 배경 지우기: 흰 배경 위의 흰 옷과, 한 색이 아닌 배경에서 팔과 손을 잃지 않는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawPuppetSheet, drawPuppetReference, PuppetOptions } from './helpers/puppet.js';
import { newRaster, fillRect, strokeCircle, Raster, RGBA } from '../src/core/raster.js';
import { splitSheet, SplitResult } from '../src/core/split.js';
import { prepareRef } from '../src/core/refmatch.js';
import { readParts } from '../src/core/naming.js';
import { loadInput } from '../src/io/input.js';
import { writePng } from '../src/io/image.js';
import { EXIT } from '../src/cli/main.js';
import { exists, run, stopped } from './helpers/run.js';

const BODY = ['head', 'torso', 'arm_R', 'arm_L', 'hand_R', 'hand_L', 'leg_R', 'leg_L'];
const byName = (s: SplitResult): Map<string, SplitResult['parts'][number]> => new Map(readParts(s.parts).names.parts.map(n => [n.name, s.parts.find(p => p.id === n.id)!]));
const codes = (s: SplitResult): string[] => s.warnings.map(w => w.code);
/** 자홍 배경에서 나눈 것과 파츠마다 넓이가 같은지 (가장자리 px만큼은 다를 수 있다). */
function sameAsMagenta(opts: PuppetOptions): SplitResult {
  const good = byName(splitSheet(drawPuppetSheet({ ...opts, background: undefined }))), split = splitSheet(drawPuppetSheet(opts)), got = byName(split);
  for (const n of BODY) { assert.ok(got.has(n), `${n}이 없어요: ${[...got.keys()].join(', ')}`); const r = got.get(n)!.area / good.get(n)!.area; assert.ok(r > 0.95 && r < 1.05, `${n}의 넓이가 ${r.toFixed(2)}배예요`); }
  return split;
}

test('흰 배경의 흰 소매: 테두리와 이어지지 않은 흰 곳은 지우지 않아 두 팔이 온전하다', () => {
  const split = sameAsMagenta({ whiteSleeves: true, background: 'white' });
  assert.equal(split.parts.length, 10);
  // 소매 안쪽은 불투명한 흰색이고, 외곽선은 어두운 색으로 남는다.
  const row = (q: SplitResult): { mid: number[]; dark: number } => { const { image: { data: d }, mask, box: { w, h } } = byName(q).get('arm_R')!, m = (h >> 1) * w, xs = Array.from({ length: w }, (_, x) => m + x).filter(p => mask[p]); return { mid: Array.from(d.subarray(xs[xs.length >> 1] * 4, xs[xs.length >> 1] * 4 + 4)), dark: xs.filter(p => d[p * 4] < 120 && d[p * 4 + 3] > 200).length }; };
  const got = row(split), good = row(splitSheet(drawPuppetSheet({ whiteSleeves: true })));
  assert.deepEqual(got.mid, [252, 252, 250, 255]);
  assert.ok(good.dark > 0 && got.dark === good.dark, `외곽선 ${got.dark}px, 자홍 배경에서는 ${good.dark}px`);
  // 구멍일 수도 있으니 어느 조각인지 알린다.
  assert.equal(codes(split).filter(x => x === 'BG_LIKE_PART').length, 2);
  // 흰 옷이 없으면 말하지 않는다.
  assert.deepEqual(codes(splitSheet(drawPuppetSheet({ background: 'white' }))), []);
});

test('고리 모양 소품: 자홍 배경이면 가운데를 뚫고, 흰 배경이면 채운 뒤 알린다', () => {
  const ring = (bg: RGBA): SplitResult => { const r = newRaster(400, 400, bg); strokeCircle(r, 200, 200, 80, 20, [60, 40, 30, 255]); return splitSheet(r); };
  const at = (s: SplitResult): number => { const p = s.parts[0]; return p.mask[(p.box.h >> 1) * p.box.w + (p.box.w >> 1)]; };
  const key = ring([255, 0, 255, 255]), green = ring([0, 255, 0, 255]), white = ring([255, 255, 255, 255]);
  assert.equal(at(key), 0); assert.equal(at(green), 0); assert.ok(!codes(key).includes('BG_LIKE_PART'));
  assert.equal(at(white), 1); assert.ok(codes(white).includes('BG_LIKE_PART'));
});

test('흰 배경의 기준 그림: 흰 소매를 배경으로 뚫지 않는다', () => {
  const solid = (r: Raster): number => prepareRef(r).levels[0].mask.reduce((a, b) => a + b, 0);
  const good = solid(drawPuppetReference({ whiteSleeves: true })), got = solid(drawPuppetReference({ whiteSleeves: true, background: 'white' }));
  assert.ok(got / good > 0.98, `${(got / good).toFixed(3)}`);
});

test('서서히 바뀌는 배경: 팔과 손을 잃지 않고, 확인하라고 알린다', () => {
  const split = sameAsMagenta({ background: 'gradient' });
  assert.equal(split.parts.length, 10);
  assert.match(split.warnings.find(w => w.code === 'BG_NOT_UNIFORM')!.message, /서서히 바뀌는 배경/);
});

test('그림으로 박힌 투명 무늬: 지우지 못하므로 단색 배경으로 다시 받으라고 말한다', () => {
  const split = splitSheet(drawPuppetSheet({ background: 'checker' }));
  assert.match(split.warnings.find(w => w.code === 'BG_NOT_UNIFORM')!.message, /단색\(#00FF00 또는 #FF00FF\) 배경으로 다시 받아/);
});

test('다시 받은 파츠: 배경이 고르지 않은 그림이면 어느 파일인지 알린다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-bg-')), r = newRaster(200, 200, [255, 0, 255, 255]);
  fillRect(r, 0, 0, 200, 90, [0, 255, 0, 255]); fillRect(r, 60, 40, 80, 120, [60, 90, 200, 255]);
  await writePng(join(dir, 'arm_R.png'), r);
  const w = (await loadInput(dir)).split.warnings;
  assert.ok(w.some(x => x.code === 'BG_NOT_UNIFORM' && /^arm_R:/.test(x.message)), JSON.stringify(w));
});

test('run: 지우지 못한 배경에서 멈추면, 부위가 없다는 말과 함께 배경 탓일 수 있다고 알린다', async () => {
  const said = (r: Awaited<ReturnType<typeof run>>): string => ((r.out as { warnings?: string[] }).warnings ?? []).join(' ');
  const bad = await run({ background: 'checker' }, { noAsk: true });
  assert.equal(bad.code, EXIT.BLOCKED); assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.match(said(bad), /단색\(#00FF00 또는 #FF00FF\)/); assert.ok(stopped(bad).next.some(n => /단색\(#00FF00 또는 #FF00FF\)/.test(n)));
  // 이름을 묻고 멈출 때도 알린다.
  const ask = await run({ background: 'gradient', prop: true }, { noAsk: false });
  assert.equal(ask.code, EXIT.NEEDS_INPUT); assert.match(said(ask), /서서히 바뀌는 배경/);
  const q = JSON.parse(await readFile(join(ask.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; ask: string }> };
  assert.match(q.questions.find(x => x.id === 'parts')!.ask, /서서히 바뀌는 배경/);
  // 팔을 정말 빠뜨린 자홍 시트에는 배경 이야기를 하지 않고, 흰 시트에는 흰 옷이 지워졌을 수 있다고 한다.
  const plain = await run({ omit: ['arm_L'] }, { noAsk: true }), white = await run({ omit: ['arm_L'], background: 'white' }, { noAsk: true });
  assert.equal(plain.code, EXIT.BLOCKED); assert.equal(white.code, EXIT.BLOCKED);
  assert.ok(!stopped(plain).next.some(n => /배경/.test(n)));
  assert.ok(stopped(white).next.some(n => /배경과 같은 색인 옷/.test(n)));
});

test('run: 흰 배경에 흰 소매인 시트와 기준 그림도 끝까지 가서 합격한다', async () => {
  const r = await run({ whiteSleeves: true, background: 'white' }, { noAsk: true });
  assert.ok(r.report, JSON.stringify(r.out));
  assert.ok(!r.report!.problems.some(p => p.code === 'BG_LIKE_PART'), '할 일이 없는 알림은 문제로 세지 않는다');
  assert.equal(r.report!.notices.filter(p => p.code === 'BG_LIKE_PART').length, 2);
  // 흰 배경에서는 배경색 테(가10)를 살색이나 흰 옷과 가릴 수 없어 판정 못 함(종료 코드 6)이다. 그 밖에 남는 것은 자홍 배경과 같아야 한다.
  const magenta = await run({ whiteSleeves: true }, { noAsk: true });
  assert.equal(magenta.code, 5, '자홍 배경은 눈 확인만 남는다');
  assert.equal(r.code, 6, '흰 배경은 가10을 재지 못한다');
  type Line = { id: string; grade: string; pass: boolean; unjudged?: string };
  const open = async (dir: string): Promise<Line[]> => (JSON.parse(await readFile(join(dir, 'candidates', '1', 'score.json'), 'utf8')) as { checks: Line[] }).checks.filter(l => !l.pass && l.grade !== 'info');
  const white = await open(r.dir);
  assert.deepEqual([...new Set(white.filter(l => l.unjudged).map(l => l.id))], ['가10'], '재지 못한 것은 가10뿐');
  assert.deepEqual(white.filter(l => !l.unjudged).map(l => l.id), (await open(magenta.dir)).map(l => l.id), '그 밖에 남는 것은 같다');
});
