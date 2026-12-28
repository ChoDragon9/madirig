// 기준 그림과 견주는 검수: 파츠의 방향(좌우 뒤집힘). 가짜 시트와 가짜 기준 그림을 쓰고, 리깅은 하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawPuppetSheet } from './helpers/puppet.js';
import { splitSheet } from '../src/core/split.js';
import { mirrorPiece, mirrorX } from '../src/core/refmatch.js';
import { directionGate, directionVerdict, referenceFacesOtherWay, needsFacingCheck, selfSymmetry, headFaceSide, FACE_RIGHT_CLEAR, DirectionItem, DIR_MARGIN, DIR_MIN_SCORE } from '../src/core/direction.js';
import { load, direction } from './helpers/place.js';

test('머리 얼굴 자리: 옆모습은 살색이 보는 쪽으로 몰리고, 뒤집으면 반대쪽으로 몰린다', () => {
  // 왼쪽 절반 검은 머리카락, 오른쪽 절반 살색 얼굴인 가짜 머리.
  const w = 40, h = 40, data = new Uint8ClampedArray(w * h * 4), mask = new Uint8Array(w * h).fill(1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, skin = x >= w / 2;
    data[o] = skin ? 230 : 20; data[o + 1] = skin ? 180 : 20; data[o + 2] = skin ? 150 : 20; data[o + 3] = 255;
  }
  const piece = { id: 1, box: { x: 0, y: 0, w, h }, image: { w, h, data }, mask, area: w * h, cx: w / 2, cy: h / 2 };
  assert.ok(headFaceSide(piece)! >= FACE_RIGHT_CLEAR, `오른쪽 얼굴: ${headFaceSide(piece)}`);
  assert.ok(headFaceSide(mirrorPiece(piece))! < 1 - FACE_RIGHT_CLEAR, `뒤집은 얼굴: ${headFaceSide(mirrorPiece(piece))}`);
  // 살색이 없으면(투구·로봇) 재지 못한다.
  const dark = { ...piece, image: { w, h, data: new Uint8ClampedArray(data.map((v, i) => i % 4 === 3 ? 255 : 20)) } };
  assert.equal(headFaceSide(dark), undefined);
});

test('방향 판정: 점수 차가 0.08 이상이고 이긴 쪽이 0.6 이상일 때만 가린 것으로 친다', () => {
  assert.equal(DIR_MARGIN, 0.08);
  assert.equal(DIR_MIN_SCORE, 0.6);
  assert.equal(directionVerdict(0.70, 0.62), 'pass');
  assert.equal(directionVerdict(0.70, 0.63), 'unknown', '차가 0.07이면 가리지 못한 것');
  assert.equal(directionVerdict(0.62, 0.70), 'fail');
  assert.equal(directionVerdict(0.63, 0.70), 'unknown');
  assert.equal(directionVerdict(0.59, 0.30), 'unknown', '그대로 맞춘 점수가 0.6이 안 되면 찾지 못한 것');
  assert.equal(directionVerdict(0.30, 0.59), 'unknown', '뒤집어 맞춘 점수가 0.6이 안 되면 뒤집혔다고 하지 않는다');
  assert.equal(directionVerdict(0.60, 0.52), 'pass');
});

test('파츠 뒤집기: 좌우로 뒤집은 파츠는 상자는 그대로이고 그림과 무게중심만 뒤집힌다', () => {
  const split = splitSheet(drawPuppetSheet({ marks: true }));
  const p = split.parts[0], m = mirrorPiece(p);
  assert.deepEqual(m.box, p.box);
  assert.equal(m.area, p.area);
  assert.equal(m.cx, mirrorX(p, p.cx));
  assert.equal(m.cy, p.cy);
  // 두 번 뒤집으면 원래대로.
  const back = mirrorPiece(m);
  assert.deepEqual(Array.from(back.mask), Array.from(p.mask));
  assert.equal(back.cx, p.cx);
  // 한 번 뒤집은 것은 원래와 다르다 (좌우가 다른 그림이므로).
  assert.notDeepEqual(Array.from(m.image.data), Array.from(p.image.data));
});

test('방향 검수: 무늬가 있는 바른 시트는 몸통, 머리, 앞쪽 팔이 기준 그림과 같은 방향이라고 나온다', () => {
  const d = direction({ marks: true });
  for (const part of ['torso', 'head', 'arm_R']) {
    const it = d.get(part)!;
    assert.equal(it.verdict, 'pass', `${part}: 그대로 ${it.asDrawn}, 뒤집어서 ${it.mirrored}`);
    assert.ok(it.asDrawn - it.mirrored >= DIR_MARGIN);
  }
  assert.ok([...d.values()].every(i => i.verdict !== 'fail'), '바른 시트에서 불합격이 나오면 안 된다');
});

test('방향 검수: 머리를 좌우로 뒤집어 그린 시트는 머리가 뒤집혔다고 나온다', () => {
  const d = direction({ marks: true, mirror: ['head'] });
  const it = d.get('head')!;
  assert.equal(it.verdict, 'fail', `그대로 ${it.asDrawn}, 뒤집어서 ${it.mirrored}`);
  assert.equal(it.code, 'PART_MIRRORED');
  assert.match(it.why, /좌우가 뒤집혀/);
  assert.equal(d.get('torso')!.verdict, 'pass', '뒤집지 않은 몸통은 통과해야 한다');
});

test('방향 검수: 앞쪽 팔을 좌우로 뒤집어 그린 시트는 그 팔이 뒤집혔다고 나온다', () => {
  const d = direction({ marks: true, mirror: ['arm_R'] });
  const it = d.get('arm_R')!;
  assert.equal(it.verdict, 'fail', `그대로 ${it.asDrawn}, 뒤집어서 ${it.mirrored}`);
  assert.equal(it.code, 'PART_MIRRORED');
});

test('방향 검수: 뒤쪽 팔은 기준 그림에서 가려져 있어, 뒤집혀 보여도 불합격을 내지 않는다', () => {
  const d = direction({ marks: true, mirror: ['arm_L'] });
  assert.notEqual(d.get('arm_L')!.verdict, 'fail');
  assert.equal(d.get('arm_L')!.code, undefined);
});

test('방향 검수: 몸통이 뒤집혀 있으면 다른 파츠는 견주지 않고 몸통부터 고치라고 한다', () => {
  const d = direction({ marks: true, mirror: ['torso'] });
  assert.equal(d.get('torso')!.verdict, 'fail');
  assert.equal(d.get('torso')!.code, 'PART_MIRRORED');
  for (const part of ['head', 'arm_R', 'leg_R']) {
    assert.equal(d.get(part)!.verdict, 'unknown', part);
    assert.match(d.get(part)!.why, /몸통부터/);
  }
});

test('방향 검수: 좌우가 같은 모양의 파츠는 뒤집혀 있어도 가릴 수 없다고 나온다 (불합격이 아니라 물음으로 넘어간다)', () => {
  // 무늬가 없는 인형의 몸통은 좌우가 같아서, 뒤집어 그려도 같은 그림이다.
  const d = direction({ mirror: ['torso'] });
  const it = d.get('torso')!;
  assert.equal(it.verdict, 'unknown', `그대로 ${it.asDrawn}, 뒤집어서 ${it.mirrored}`);
  assert.ok(Math.abs(it.asDrawn - it.mirrored) < DIR_MARGIN);
  // 가리지 못한 까닭을 질문에 적어 줄 수 있게, 좌우가 얼마나 같은 모양인지 같이 낸다.
  assert.ok(it.symmetry !== undefined && it.symmetry > 0.95, `몸통의 좌우 같음 ${it.symmetry}`);
});

test('좌우가 같은 정도: 좌우가 같은 그림은 1에 가깝고, 한쪽에만 무늬나 발이 있는 그림은 낮다', () => {
  const { analysis } = load({});
  const sym = (name: string): number => selfSymmetry(analysis.parts.get(name)!.piece);
  // 맞는 예 (물음으로만 넘어가야 하는 파츠): 무늬 없는 인형의 몸통과 머리.
  assert.ok(sym('torso') > 0.95, `몸통 ${sym('torso')}`);
  assert.ok(sym('head') > 0.9, `머리 ${sym('head')}`);
  // 발이 한쪽으로 나온 다리는 좌우가 같지 않다.
  assert.ok(sym('leg_R') < 0.7, `다리 ${sym('leg_R')}`);
  // 한쪽에만 무늬를 그리면 같은 몸통도 값이 내려간다.
  const marked = load({ marks: true }).analysis;
  assert.ok(selfSymmetry(marked.parts.get('torso')!.piece) < sym('torso'));
  // 뒤집어도 값은 같다 (뒤집힘을 가리는 값이 아니라, 가릴 수 있는 그림인지 보는 값이다).
  const piece = analysis.parts.get('leg_R')!.piece;
  assert.ok(Math.abs(selfSymmetry(mirrorPiece(piece)) - sym('leg_R')) < 0.02);
});

test('기준 그림이 보는 쪽: 뒤집어 견준 결과에서 몸통과 다른 파츠가 맞고 뒤집힌 파츠가 없을 때만 보는 쪽이 반대라고 한다', () => {
  const it = (part: string, verdict: DirectionItem['verdict']): DirectionItem => ({ part, id: 1, verdict, asDrawn: 0.8, mirrored: 0.6, why: '' });
  assert.equal(referenceFacesOtherWay([it('torso', 'pass'), it('head', 'pass'), it('leg_R', 'unknown')]), true);
  assert.equal(referenceFacesOtherWay([it('torso', 'pass'), it('head', 'unknown')]), false, '몸통 하나만으로는 판정하지 않는다');
  assert.equal(referenceFacesOtherWay([it('torso', 'pass'), it('head', 'pass'), it('arm_R', 'fail')]), false, '뒤집힌 파츠가 있으면 그림 문제다');
  assert.equal(referenceFacesOtherWay([it('torso', 'unknown'), it('head', 'pass')]), false);
  assert.equal(referenceFacesOtherWay([it('torso', 'fail'), it('head', 'pass')]), false);
  assert.equal(referenceFacesOtherWay([]), false);
  // 뒤집어 견줘 볼 때: 몸통이 뒤집혀 보이거나, 그대로도 뒤집어서도 0.6에 못 미쳐 찾지 못했을 때만. 좌우가 같은 몸통(둘 다 높음)은 아니다.
  const torso = (verdict: DirectionItem['verdict'], asDrawn: number, mirrored: number): DirectionItem => ({ part: 'torso', id: 1, verdict, asDrawn, mirrored, why: '' });
  assert.equal(needsFacingCheck(torso('fail', 0.65, 0.81)), true);
  assert.equal(needsFacingCheck(torso('unknown', 0.496, 0.543)), true, '실제 그림(루미노)에 반대쪽을 보는 기준 그림을 넣었을 때의 값');
  assert.equal(needsFacingCheck(torso('unknown', 0.59, 0.599)), true);
  assert.equal(needsFacingCheck(torso('unknown', 0.59, 0.6)), false);
  assert.equal(needsFacingCheck(torso('unknown', 0.83, 0.83)), false);
  assert.equal(needsFacingCheck(torso('pass', 0.77, 0.49)), false);
});

test('기준 그림이 보는 쪽: 반대쪽을 보는 기준 그림은 몸통이 뒤집힌 시트와 구별된다', () => {
  // 1) 시트는 바르고 기준 그림만 반대쪽을 본다: 그대로 견주면 몸통이 뒤집혀 보이지만, 기준 그림을 뒤집어 견주면 다 맞는다.
  const asIs = load({ marks: true }, { mirrored: true });
  assert.equal(new Map(directionGate(asIs.analysis, asIs.place.ctx!).map(i => [i.part, i])).get('torso')!.verdict, 'fail');
  const flippedBack = load({ marks: true }, {});
  assert.equal(referenceFacesOtherWay(directionGate(flippedBack.analysis, flippedBack.place.ctx!)), true);
  // 2) 몸통만 뒤집혀 그려진 시트: 기준 그림을 뒤집어 견주면 머리나 팔이 뒤집혀 나오므로, 보는 쪽 문제로 치지 않는다.
  const torsoOnly = load({ marks: true, mirror: ['torso'] }, { mirrored: true });
  const items = directionGate(torsoOnly.analysis, torsoOnly.place.ctx!);
  assert.equal(referenceFacesOtherWay(items), false, items.map(i => `${i.part}:${i.verdict}`).join(' '));
});
