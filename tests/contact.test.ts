// 나17: 붙인 소품이 몸에 닿는지. 틀린 예(떠 있는 모자, 손을 비켜 간 창)와 맞는 예(원래 떠 있는 소품, 자루 끝을 쥔 창, 뒷머리에 얹힌 왕관)를 함께 둔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { piece } from './helpers/joint.js';
import { contactLines, joinedInReference, pieceGap, pointGap } from '../src/solve/contact.js';
import { prepareRef } from '../src/core/refmatch.js';
import { newRaster, fillRect, RGBA } from '../src/core/raster.js';
import { judge } from '../src/core/verdict.js';
import { PROBLEMS } from '../src/core/problems.js';
import type { Built, Placement, Xf } from '../src/core/assemble.js';
import type { PartPiece } from '../src/core/split.js';

const box = (w: number, h: number): PartPiece => piece(w, h, () => true), at = (tx: number, ty: number, s = 1): Xf => ({ s, cos: 1, sin: 0, tx, ty });
/** 키가 520인 몸: 화면 1px이 리그의 1이다. 바닥이 0, 위가 음수. */
function body(extra: Record<string, { piece: PartPiece; xf: Xf }>): Built {
  const all: Record<string, { piece: PartPiece; xf: Xf }> = { torso: { piece: box(100, 400), xf: at(-50, -400) }, head: { piece: box(80, 120), xf: at(-40, -520) }, hand_R: { piece: box(30, 40), xf: at(60, -240) }, ...extra };
  const parts = Object.entries(all).map(([name, p]) => ({ name, vertices: [p.xf.tx, p.xf.ty, p.xf.tx + p.piece.box.w * p.xf.s, p.xf.ty + p.piece.box.h * p.xf.s] }));
  return { rig: { bounds: { x0: -100, y0: -520, x1: 200, y1: 0 }, parts }, xf: new Map(Object.entries(all).map(([n, p]) => [n, p.xf])), pieces: new Map(Object.entries(all).map(([n, p]) => [n, p.piece])) } as unknown as Built;
}
const worn = (part: string, anchor = 'head'): Placement => ({ part, bone: 'head', anchor, mode: 'relative', scale: 1, rot: 0, tx: 0, ty: 0, source: 'reference', confidence: 1 } as unknown as Placement);
const held = (part: string, grip: [number, number]): Placement => ({ ...worn(part, 'hand_R'), bone: 'hand_R', mode: 'held', grip } as unknown as Placement);
const isProp = (n: string): boolean => ['hat', 'spear', 'crown', 'ribbon', 'skirt'].includes(n);

test('나17 틀린 예: 머리에서 키의 6%만큼 뜬 모자를 묻고, 얼마나 떨어졌는지 화면 px과 키 대비로 말한다', () => {
  const l = contactLines(body({ hat: { piece: box(100, 30), xf: at(-50, -520 - 30 - 31) } }), [worn('hat')], isProp, { hat: true })[0];
  assert.equal(l.id, '나17'); assert.equal(l.pass, false); assert.equal(l.grade, 'ask'); assert.equal(l.code, 'PROP_FLOATING'); assert.equal(l.value, 31); assert.match(l.text, /머리에서 화면 31\.0px \(키의 6\.0%\) 떨어져/); assert.ok(PROBLEMS.PROP_FLOATING);
  // 근거가 있는 기준이고, 답하기 전에는 합격이 아니다. 문제라고 답하면 불합격이다.
  assert.equal(l.provisional, undefined); assert.equal(judge([l]).verdict, 'review');
});

test('나17 틀린 예: 손을 비켜 간 창은, 몸의 다른 곳에 겹쳐 있어도 떨어진 것이다', () => {
  // 창은 몸통 위를 지나가지만 쥔 손에서는 20 떨어져 있다.
  const l = contactLines(body({ spear: { piece: box(6, 300), xf: at(34, -400) } }), [held('spear', [26, 180])], isProp, { spear: true })[0];
  assert.equal(l.pass, false); assert.equal(l.value, 20); assert.match(l.text, /앞쪽 손에서/); assert.match(l.text, /쥐는 점은 소품 그림에서 화면 20\.0px 벗어나/);
});

test('나17 맞는 예: 쓴 모자, 가운데나 자루 끝을 쥔 창, 뒷머리에 얹힌 왕관, 맞닿기만 한 모자는 묻지 않는다', () => {
  const ok = (b: Built, p: Placement): void => { const l = contactLines(b, [p], isProp, { [p.part]: true })[0]; assert.ok(l.pass, l.text); assert.equal(l.value, 0); assert.match(l.text, /닿아 있어요/); };
  ok(body({ hat: { piece: box(100, 40), xf: at(-50, -540) } }), worn('hat')); ok(body({ hat: { piece: box(100, 30), xf: at(-50, -550) } }), worn('hat'));
  ok(body({ spear: { piece: box(6, 300), xf: at(72, -400) } }), held('spear', [3, 180])); ok(body({ spear: { piece: box(6, 300), xf: at(72, -510) } }), held('spear', [3, 290]));
  ok(body({ hair_back: { piece: box(100, 60), xf: at(-90, -570) }, crown: { piece: box(40, 20), xf: at(-85, -585) } }), worn('crown'));
});

test('나17 틀린 예: 몸통 모서리에 살짝 걸친 치마 조각은 거리가 0이어도 떨어진 조각으로 묻는다', () => {
  // 몸통은 x -50..50, y -400..0. 치마는 x 48..208, y -40..140이라 모서리 2x40만 겹치고 나머지는 발밑에 떨어져 있다.
  const l = contactLines(body({ skirt: { piece: box(160, 180), xf: at(48, -40) } }), [worn('skirt', 'torso')], isProp, { skirt: true })[0];
  assert.equal(l.pass, false); assert.equal(l.value, 0); assert.match(l.text, /모서리에 살짝 걸쳤을 뿐/); assert.match(l.text, /닿은 둘레는 소품 둘레의/);
  // 몸통에 제대로 겹친 치마는 묻지 않는다.
  const ok = contactLines(body({ skirt: { piece: box(160, 180), xf: at(-80, -200) } }), [worn('skirt', 'torso')], isProp, { skirt: true })[0];
  assert.ok(ok.pass, ok.text);
});

test('나17 맞는 예: 기준 그림에서도 떨어져 있는 소품은 거리만 적고 묻지 않는다. 기준 그림을 모르면 봐주지 않는다', () => {
  const b = body({ hat: { piece: box(100, 30), xf: at(-50, -600) } });
  const l = contactLines(b, [worn('hat')], isProp, { hat: false })[0]; assert.ok(l.pass); assert.equal(l.value, 50); assert.match(l.text, /기준 그림에서도/);
  assert.equal(contactLines(b, [worn('hat')], isProp, {})[0].pass, false);
});

test('나17 경계: 화면 1px 미만으로 떨어진 것은 통과하고, 1px부터 묻는다', () => {
  const gap = (g: number): boolean => contactLines(body({ hat: { piece: box(100, 30), xf: at(-50, -550 - g) } }), [worn('hat')], isProp, { hat: true })[0].pass;
  assert.deepEqual([gap(0.5), gap(0.9), gap(1), gap(2)], [true, true, false, false]);
});

test('나17: 다른 소품에 붙은 소품은 그 소품에 닿아야 하고, 머리카락처럼 소품이 아닌 파츠와 리그에서 빠진 소품은 재지 않는다', () => {
  const b = body({ hat: { piece: box(100, 40), xf: at(-50, -540) }, ribbon: { piece: box(20, 20), xf: at(60, -540) }, hair_front: { piece: box(20, 20), xf: at(150, -500) } });
  const v = contactLines(b, [worn('hat'), worn('ribbon', 'hat'), worn('hair_front'), worn('crown')], isProp, {});
  assert.deepEqual(v.map(l => [l.where, l.pass]), [['hat', true], ['ribbon', false]]); assert.match(v[1].text, /hat에서/);
});

test('거리 재기: 겹치거나 맞닿으면 0이고, 배율과 회전이 있어도 가장 가까운 두 점의 거리다', () => {
  const a = box(20, 20); assert.equal(pieceGap(a, at(0, 0), a, at(10, 10)), 0); assert.equal(pieceGap(a, at(0, 0), a, at(20, 0)), 0); assert.ok(Math.abs(pieceGap(a, at(0, 0), a, at(35, 0)) - 15) < 1e-6);
  assert.ok(Math.abs(pieceGap(a, at(0, 0, 2), a, at(70, 0)) - 30) < 0.01); assert.equal(pieceGap(box(60, 60), at(0, 0), box(4, 4), at(20, 20)), 0, '안에 쏙 들어간 것도 닿은 것이다');
  assert.equal(pointGap(a, [10, 10]), 0); assert.equal(pointGap(a, [25, 10]), 5);
});

test('기준 그림에서 몸과 이어졌는지: 몸과 한 덩어리면 닿은 소품, 따로 떨어진 덩어리면 떠 있는 소품이다', () => {
  const INK: RGBA = [90, 60, 40, 255], ref = newRaster(400, 600); fillRect(ref, 100, 50, 100, 500, INK); fillRect(ref, 198, 200, 20, 200, INK); fillRect(ref, 300, 200, 20, 200, INK);
  const torso = { piece: box(100, 500), xf: at(100, 50) }, stick = box(20, 200);
  assert.deepEqual(joinedInReference(prepareRef(ref), [torso], [{ name: 'spear', piece: stick, xf: at(198, 200) }, { name: 'orb', piece: stick, xf: at(300, 200) }]), { spear: true, orb: false });
});

test('기준 그림에서 몸과 이어졌는지: 흰 옷깃이 지워져 머리가 따로 떨어진 그림에서도 머리에 쓴 모자는 닿은 소품이고, 몸을 못 찾으면 떠 있다고 하지 않는다', () => {
  const INK: RGBA = [90, 60, 40, 255], ref = newRaster(400, 600); fillRect(ref, 100, 200, 100, 380, INK); fillRect(ref, 110, 60, 80, 120, INK); fillRect(ref, 100, 40, 100, 24, INK); fillRect(ref, 300, 200, 20, 200, INK);
  const torso = { piece: box(100, 380), xf: at(100, 200) }, head = { piece: box(80, 120), xf: at(110, 60) }, props = [{ name: 'hat', piece: box(100, 24), xf: at(100, 40) }, { name: 'orb', piece: box(20, 200), xf: at(300, 200) }];
  assert.deepEqual(joinedInReference(prepareRef(ref), [torso, head], props), { hat: true, orb: false });
  assert.deepEqual(joinedInReference(prepareRef(ref), [], props), {});
});
