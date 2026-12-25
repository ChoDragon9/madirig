// 가10(가장자리에 남은 배경색)과 다8(관절을 가로지르는 선): 틀린 예는 잡고, 맞는 예는 막지 않고, 못 재는 것은 통과시키지 않는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { piece } from './helpers/joint.js';
import { drawPuppetSheet, KEY } from './helpers/puppet.js';
import { runSeen } from './helpers/run.js';
import { loadInput } from '../src/io/input.js';
import { writePng } from '../src/io/image.js';
import { Raster, RGBA, cropRaster, fillCircle, fillRect, newRaster, strokeCircle, strokeLine } from '../src/core/raster.js';
import { PartPiece, splitSheet } from '../src/core/split.js';
import { RGB } from '../src/core/color.js';
import { judge } from '../src/core/verdict.js';
import { PROBLEMS } from '../src/core/problems.js';
import type { Built, BuiltJoint, Xf } from '../src/core/assemble.js';
import { FRINGE_MIX, FRINGE_RUN, LINE_ACROSS, LineRef, VISIBLE_A, VISIBLE_B, VISIBLE_L, acrossLines, fringeLines, keyShift, measureFringe } from '../src/solve/edgeline.js';

const GREEN: RGB = [0, 255, 0], INK: RGBA = [30, 24, 20, 255], BROWN: RGBA = [120, 80, 50, 255], SKIN: RGBA = [248, 216, 184, 255], MIXED: RGBA = [40, 200, 60, 255];
const at = (tx: number, ty: number, s = 1): Xf => ({ s, cos: 1, sin: 0, tx, ty });
/** 키가 520인 조립: 배율 1이면 그림 1px이 화면 1px이다. */
const built = (parts: Record<string, { piece: PartPiece; xf?: Xf }>, joints: Partial<BuiltJoint>[] = []): Built =>
  ({ rig: { bounds: { x0: 0, y0: -520, x1: 100, y1: 0 } }, xf: new Map(Object.entries(parts).map(([n, p]) => [n, p.xf ?? at(0, 0)])), pieces: new Map(Object.entries(parts).map(([n, p]) => [n, p.piece])), joints } as unknown as Built);

// ---------------------------------------------------------------- 가10

/** 동그란 파츠: 바깥에서부터 테(rim px), 외곽선(ink px), 속. */
const ball = (o: { rim?: number; rimColor?: RGBA; ink?: number; fill?: RGBA; from?: number }): PartPiece => piece(120, 120, (x, y) => Math.hypot(x - 60, y - 60) <= 50, (x, y) => {
  const d = 50 - Math.hypot(x + 0.5 - 60, y + 0.5 - 60), side = x >= (o.from ?? 0);
  return side && d < (o.rim ?? 0) ? o.rimColor ?? MIXED : d < (o.rim ?? 0) + (o.ink ?? 0) ? INK : o.fill ?? BROWN;
});
const fringe = (p: PartPiece, key: RGB | null = GREEN) => fringeLines(built({ hair_front: { piece: p } }), { key })[0];

test('가10 틀린 예: 갈색 머리 끝에 남은 2~3px 초록 테를 경고하고, 보고 답하기 전에는 합격이 아니다', () => {
  for (const rim of [2, 3]) {
    const l = fringe(ball({ rim })); assert.equal(l.id, '가10'); assert.equal(l.pass, false, `${rim}px`); assert.equal(l.grade, 'warn'); assert.equal(l.where, 'hair_front'); assert.equal(l.unjudged, undefined); assert.match(l.text, /#00ff00/);
    assert.equal(l.provisional, true); assert.equal(judge([l]).verdict, 'review'); assert.ok(PROBLEMS[l.code!]);
  }
  assert.equal(fringe(ball({ rim: 2, from: 85 })).pass, false, '한쪽에만 남은 테도 잡는다');
  assert.equal(fringe(ball({ rim: 2, ink: 3 })).pass, false, '검은 외곽선 바깥에 남은 테도 잡는다');
  assert.equal(fringe(ball({ rim: 2, rimColor: [12, 60, 14, 255], fill: [70, 50, 45, 255] })).pass, false, '어두운 머리카락 끝의 어두운 초록 테');
  const tip = ball({}); fillRect(tip.image, 107, 57, 3, 6, MIXED); assert.equal(fringe(tip).pass, false, '머리카락 끝에만 남은 6px');
  assert.equal(fringe(ball({ rim: 3, rimColor: [215, 60, 200, 255], fill: SKIN }), [255, 0, 255]).pass, false, '자홍 배경');
});

test('가10 맞는 예: 초록 옷, 검은 외곽선, 부드럽게 번진 깨끗한 가장자리는 걸리지 않는다', () => {
  for (const [name, p, key] of [
    ['초록 옷', ball({ fill: [40, 120, 70, 255] }), GREEN], ['초록 옷과 외곽선', ball({ ink: 3, fill: [40, 120, 70, 255] }), GREEN],
    ['검은 외곽선', ball({ ink: 2 }), GREEN], ['검은 외곽선과 살', ball({ ink: 2, fill: SKIN }), GREEN], ['자홍 배경의 검은 외곽선', ball({ ink: 2, fill: SKIN }), [255, 0, 255]], ['외곽선 없음', ball({}), GREEN], ['검은 옷의 금테', ball({ rim: 3, rimColor: [212, 180, 110, 255], fill: [44, 43, 42, 255] }), GREEN], ['자홍 배경의 붉은 갈색 외곽선', (() => { const p = ball({ fill: [250, 236, 196, 255] }); strokeCircle(p.image, 60, 60, 48.5, 3, [92, 44, 48, 255]); return p; })(), [255, 0, 255]],
  ] as Array<[string, PartPiece, RGB]>) { const l = fringe(p, key); assert.equal(l.pass, true, `${name}: ${l.unjudged ?? l.text}`); }
});

test('가10: 1px 테와 짧은 얼룩은 판정하지 않고, 1px 테는 숫자로 적는다', () => {
  const l = fringe(ball({ rim: 1, rimColor: [20, 235, 40, 255] })); assert.equal(l.pass, true, l.text); assert.match(l.text, /가는 테는 판정하지 않고.*hair_front \d+px/);
  const dot = ball({}); fillRect(dot.image, 108, 59, 2, 2, MIXED); assert.equal(fringe(dot).pass, true);
});

test('가10: 화면에서 보이는 크기로 잰다. 크게 그린 시트의 가는 테는 줄이면 안 보이고, 굵은 테는 보인다', () => {
  const big = (rim: number): PartPiece => piece(480, 480, (x, y) => Math.hypot(x - 240, y - 240) <= 200, (x, y) => (200 - Math.hypot(x + 0.5 - 240, y + 0.5 - 240) < rim ? MIXED : BROWN));
  const l = (rim: number) => fringeLines(built({ head: { piece: big(rim), xf: at(0, 0, 0.25) } }), { key: GREEN })[0];
  assert.equal(l(2).pass, true, l(2).text); assert.equal(l(10).pass, false);
});

test('가10 판정 못 함: 옷 색이 배경색과 비슷하거나, 배경이 검정이나 남색이면 통과시키지 않는다', () => {
  for (const [p, key, why] of [[ball({ fill: [60, 235, 60, 255] }), GREEN, /비슷해서/], [ball({ ink: 2 }), [0, 0, 0], /어두워서/], [ball({ ink: 2 }), [10, 15, 60], /어두워서/]] as Array<[PartPiece, RGB, RegExp]>) {
    const l = fringe(p, key); assert.equal(l.pass, false); assert.match(l.unjudged ?? '', /판정 못 함/); assert.match(l.unjudged!, why); assert.equal(judge([l]).verdict, 'unjudged');
  }
  const thread = piece(20, 100, (x, y) => Math.abs(x - 10) <= 1.5 && y > 5 && y < 95, BROWN), t = fringe(thread); assert.equal(t.pass, false); assert.match(t.text, /판정 못 함.*가늘어/); assert.equal(judge([t]).verdict, 'review', '너무 가는 파츠는 보고 답해야 풀린다');
});

test('가10: 배경색을 모르는 투명 그림은 판정 못 함이라고 적고, 흔한 배경색의 테가 있으면 경고한다', () => {
  const l = fringe(ball({}), null); assert.equal(l.pass, false); assert.equal(l.grade, 'info'); assert.match(l.unjudged!, /판정 못 함: 투명한 그림/); assert.equal(judge([l], {}, []).verdict, 'pass', '지운 배경이 없는 그림을 막지는 않는다');
  const bad = fringe(ball({ rim: 3 }), null); assert.equal(bad.grade, 'warn'); assert.equal(bad.unjudged, undefined); assert.match(bad.text, /#00ff00/);
});

test('가10: 걸린 파츠마다 한 줄이고, 다시 받은 파츠는 제 배경색으로 잰다', () => {
  const b = built({ head: { piece: ball({}) }, torso: { piece: ball({ rim: 3 }) }, hand_R: { piece: ball({ rim: 3, rimColor: [215, 60, 200, 255], fill: SKIN }) } });
  assert.deepEqual(fringeLines(b, { key: GREEN }).map(l => l.where), ['torso']); assert.deepEqual(fringeLines(b, { key: GREEN, own: { hand_R: [255, 0, 255] } }).map(l => l.where), ['torso', 'hand_R']);
});

test('가10: 배경 제거를 거친 인형 시트는 깨끗하고, 굵게 물든 파츠만 걸린다', () => {
  const look = (o: Parameters<typeof drawPuppetSheet>[0]) => { const s = splitSheet(drawPuppetSheet(o)); return s.parts.map(p => measureFringe(p.image, s.key!, 0.55).run); };
  assert.ok(look({ marks: true, hat: true }).every(r => r < FRINGE_RUN.value)); assert.equal(look({ keyFringe: ['head'] }).filter(r => r >= FRINGE_RUN.value).length, 1);
});

test('가10: 다시 받은 파츠의 배경색은 입력을 읽을 때 파츠마다 적어 둔다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-key-')), r = newRaster(100, 100, [0, 255, 0, 255]); fillCircle(r, 50, 50, 30, BROWN); await writePng(join(dir, 'head.png'), r);
  const clear = newRaster(100, 100); fillCircle(clear, 50, 50, 30, BROWN); await writePng(join(dir, 'torso.png'), clear);
  const got = await loadInput(dir); assert.deepEqual(got.replacedKeys, { head: [0, 255, 0] }); assert.equal(got.split.key, null);
});

test('가10: 배경색이 섞인 정도는 배경색이 많을수록 크고, 어두워지기만 한 색은 0이다', () => {
  const inner: RGB = [120, 80, 50], mix = (c: number): RGB => inner.map((v, i) => v * (1 - c) + GREEN[i] * c) as RGB;
  assert.ok(keyShift(mix(0.3), inner, GREEN) < keyShift(mix(0.6), inner, GREEN)); assert.equal(keyShift(mix(0.1), inner, GREEN), 0); assert.ok(keyShift(mix(0.6), inner, GREEN) >= 1);
  for (const c of [[60, 40, 25], [12, 8, 5], inner, [0, 0, 0]] as RGB[]) assert.ok(keyShift(c, inner, GREEN) < 0.05, String(c));
});

// ---------------------------------------------------------------- 다8

const W = 40, ARM = { w: 100, h: 300 }, C = 50;
type Draw = (r: Raster) => void;
/** 외곽선 두른 곧은 팔. draw로 선을 더 그린다. 관절은 (50, 150), 폭 40. */
function arm(draw: Draw = () => {}, outline = true): PartPiece {
  const r = newRaster(ARM.w, ARM.h); if (outline) strokeLine(r, C, 40, C, 260, W + 4, INK); strokeLine(r, C, 40, C, 260, W, SKIN); draw(r);
  const mask = new Uint8Array(ARM.w * ARM.h); let area = 0; for (let p = 0; p < mask.length; p++) if (r.data[p * 4 + 3] >= 128) { mask[p] = 1; area++; }
  return { id: 1, box: { x: 0, y: 0, ...ARM }, image: r, mask, area, cx: C, cy: 150 };
}
const line = (y: number, x0 = C - W / 2, x1 = C + W / 2, dy = 0): Draw => r => strokeLine(r, x0, y, x1, y + dy, 2, INK);
/** 팔꿈치의 검은 반원 (폭 전체). */
const arc: Draw = r => { const t = newRaster(ARM.w, ARM.h); strokeCircle(t, C, 150, W / 2 - 1, 2.5, INK); for (let y = 0; y < 150; y++) for (let x = 0; x < ARM.w; x++) { const o = (y * ARM.w + x) * 4; if (t.data[o + 3] > 100) r.data.set(INK, o); } };
const elbow: Partial<BuiltJoint> = { name: 'elbow_R', kind: 'mesh', parentPart: 'arm_R', childPart: 'arm_R', x: C, y: 150, width: W, childInFront: false, childDir: [0, 1] };
/** 기준 그림: 초록 바탕에 그린 팔. shift만큼 밀어 그린다. 도구가 찾은 자리는 늘 (0, 0)이다. */
function reference(p: PartPiece, shift = 0, cover?: RGBA): LineRef {
  const ref = newRaster(ARM.w, ARM.h, [0, 255, 0, 255]), m = p.image; for (let y = 0; y < ARM.h; y++) for (let x = 0; x < ARM.w; x++) { const s = (y * ARM.w + x) * 4, v = y + shift; if (m.data[s + 3] >= 128 && v >= 0 && v < ARM.h) ref.data.set(m.data.subarray(s, s + 3), (v * ARM.w + x) * 4); }
  if (cover) fillRect(ref, 0, 100, 100, 100, cover);
  return { ref, found: { arm_R: at(0, 0) }, score: { arm_R: 0.9 } };
}
const across = (p: PartPiece, view: LineRef | undefined, j = elbow) => acrossLines(built({ arm_R: { piece: p } }, [j]), view, n => n)[0];

test('다8 틀린 예: 곧게 편 팔꿈치를 가로지르는 검은 반원과 곧은 선을 경고하고, 보고 답하기 전에는 합격이 아니다', () => {
  for (const [name, d] of [['반원', arc], ['가로선', line(150)], ['비스듬한 선', line(145, 30, 70, 14)], ['관절 조금 위의 선', line(135)]] as Array<[string, Draw]>) {
    const l = across(arm(d), reference(arm())); assert.equal(l.id, '다8'); assert.equal(l.pass, false, name); assert.equal(l.grade, 'warn'); assert.equal(l.provisional, true); assert.equal(l.where, 'elbow_R'); assert.ok(l.value! > 0.8, `${name} ${l.value}`); assert.match(l.text, /기준 그림에 없는 선/); assert.match(l.text, /굽혔을 때/);
    assert.equal(judge([l]).verdict, 'review'); assert.ok(PROBLEMS[l.code!]);
  }
});

test('다8 맞는 예: 기준 그림에도 있는 소매 끝 띠, 1~2px 밀린 같은 선, 짧은 주름, 팔을 따라 내려가는 선은 걸리지 않는다', () => {
  const ok = (name: string, p: PartPiece, v: LineRef): void => { const l = across(p, v); assert.equal(l.pass, true, `${name}: ${l.text}`); assert.equal(judge([l]).verdict, 'pass'); };
  ok('선 없는 팔', arm(), reference(arm())); ok('외곽선 없는 그림', arm(() => {}, false), reference(arm(() => {}, false)));
  ok('같은 띠', arm(line(150)), reference(arm(line(150)))); for (const s of [-2, -1, 1, 2]) { ok(`${s}px 밀림`, arm(line(150)), reference(arm(line(150)), s)); ok(`반원 ${s}px 밀림`, arm(arc), reference(arm(arc), s)); }
  ok('짧은 주름', arm(line(150, 30, 45)), reference(arm())); ok('세로선', arm(r => strokeLine(r, C, 110, C, 190, 2, INK)), reference(arm()));
  ok('소매와 살의 경계', arm(r => fillRect(r, 30, 60, 40, 90, [70, 110, 200, 255])), reference(arm()));
});

test('다8: 기준 그림의 선에서 멀리 떨어진 선은 새 선이다', () => { assert.equal(across(arm(line(150)), reference(arm(line(150)), 9)).pass, false); });

test('다8 판정 못 함: 기준 그림이 없으면 판정 못 함, 가려졌거나 찾지 못한 자리에 선이 있으면 보고 답하게 한다', () => {
  const none = across(arm(), undefined); assert.equal(none.pass, false); assert.match(none.unjudged!, /판정 못 함: 기준 그림이 없어서/); assert.equal(judge([none]).verdict, 'unjudged');
  const lost = { ...reference(arm()), score: { arm_R: 0.4 } };
  for (const v of [reference(arm(), 0, [70, 40, 160, 255]), lost, { ...lost, found: {}, score: {} }]) { const l = across(arm(line(150)), v); assert.equal(l.pass, false); assert.match(l.text, /판정 못 함/); assert.equal(judge([l]).verdict, 'review'); }
  assert.equal(across(arm(), lost).pass, true, '가로지르는 선이 아예 없으면 기준 그림에서 못 찾아도 통과한다');
});

test('다8 붙는 관절: 앞에 얹힌 파츠의 둥근 끝선이 드러나면 잡고, 뒤에 숨은 끝선은 세지 않는다', () => {
  const upper = arm(r => fillRect(r, 0, 170, 100, 130, [0, 0, 0, 0])), cut = (p: PartPiece, y0: number, y1: number): PartPiece => { const im = cropRaster(p.image, 0, y0, ARM.w, y1 - y0), q = new Uint8Array(ARM.w * (y1 - y0)); for (let i = 0; i < q.length; i++) q[i] = im.data[i * 4 + 3] >= 128 ? 1 : 0; return { ...p, box: { x: 0, y: y0, w: ARM.w, h: y1 - y0 }, image: im, mask: q }; };
  const top = cut(upper, 0, 170), hand = (() => { const r = newRaster(ARM.w, ARM.h); strokeLine(r, C, 150, C, 250, W + 4, INK); strokeLine(r, C, 150, C, 250, W, SKIN); return cut({ ...upper, image: r }, 120, 300); })();
  const j: Partial<BuiltJoint> = { ...elbow, name: 'wrist_R', kind: 'rigid', childPart: 'hand_R', childInFront: true }, plain = reference(arm()), view: LineRef = { ...plain, found: { arm_R: at(0, 0), hand_R: at(0, 0) }, score: { arm_R: 0.9, hand_R: 0.9 } };
  const see = (front: boolean) => acrossLines(built({ arm_R: { piece: top }, hand_R: { piece: hand } }, [{ ...j, childInFront: front }]), view, n => n)[0];
  assert.equal(see(true).pass, false); assert.equal(see(true).where, 'wrist_R'); assert.equal(see(false).pass, true, see(false).text);
  // 손을 기준 그림에서 못 찾았으면, 팔의 자리만 보고 새 선이라고 단정하지 않는다.
  const half = acrossLines(built({ arm_R: { piece: top }, hand_R: { piece: hand } }, [j]), { ...view, score: { arm_R: 0.9, hand_R: 0.2 } }, n => n)[0]; assert.equal(half.pass, false); assert.match(half.text, /판정 못 함/);
});

// ---------------------------------------------------------------- 공통, 끝까지

test('가10과 다8의 기준: 합격선은 임시라 출처가 비어 있고, 옮겨 쓴 값은 출처를 적는다. 오류를 내지 않는다', () => {
  for (const l of [FRINGE_MIX, FRINGE_RUN, LINE_ACROSS]) assert.equal(l.source, undefined);
  assert.deepEqual([VISIBLE_L, VISIBLE_A, VISIBLE_B].map(l => l.value), [15.35, 13.92, 19.47]); for (const l of [VISIBLE_L, VISIBLE_A, VISIBLE_B]) assert.match(l.source!, /옮겨 씀/);
  assert.equal(judge([fringe(ball({ rim: 3 })), across(arm(arc), reference(arm()))]).errors.length, 0);
});

test('가10과 다8 끝까지: 깨끗한 인형은 합격하고, 테와 팔꿈치 선이 있는 시트는 확인 필요로 묻는다', async () => {
  const good = await runSeen({}), g = good.report!.candidates[0]; assert.equal(good.code, 0); for (const id of ['가10', '다8']) assert.ok(g.checks.some(l => l.id === id && l.pass), id);
  const bad = await runSeen({ keyFringe: ['head'], elbowLine: true }), c = bad.report!.candidates[0].checks; assert.equal(bad.code, 5);
  const a = c.find(l => l.id === '가10' && !l.pass)!, b = c.find(l => l.id === '다8' && !l.pass && /팔꿈치/.test(l.where ?? ''))!;
  assert.equal(a.where, 'head'); assert.equal(a.code, 'KEY_FRINGE'); assert.match(a.text, new RegExp(`#${KEY.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('')}`)); assert.equal(b?.code, 'LINE_ACROSS_JOINT');
  const q = JSON.parse(await readFile(join(bad.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string }> }; for (const l of [a, b]) assert.ok(q.questions.some(x => x.id === l.look!.id), l.id);
});
