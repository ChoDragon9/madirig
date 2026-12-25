// 받은 그림 검사 (검사 기준표 가1, 2, 3, 5, 7, 8, 9): 틀린 예는 잡고 맞는 예는 막지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgeGap, layerLines, nameLines, scaleLines, sheetLines, SheetInput, SheetPiece } from '../src/core/received.js';
import { judge, lookId, CheckLine } from '../src/core/verdict.js';
import { splitSheet } from '../src/core/split.js';
import { newRaster, strokeLine, RGBA } from '../src/core/raster.js';

/** 시트의 (x, y)에 꽉 찬 네모 조각. */
const box = (name: string, x: number, y: number, w: number, h: number): SheetPiece => ({ name, box: { x, y, w, h }, mask: new Uint8Array(w * h).fill(1), area: w * h });
const sheet = (o: Partial<SheetInput> = {}): SheetInput => ({ sheet: true, size: { w: 200, h: 200 }, uniform: 1, parts: [box('head', 10, 10, 40, 40), box('torso', 100, 100, 50, 60)], ...o });
const line = (v: CheckLine[], id: string): CheckLine => v.find(l => l.id === id)!;
const state = (l: CheckLine): [boolean, string] => [l.pass, l.grade];

test('가1 배경: 테두리가 90% 넘게 한 색이면 통과하고, 체크무늬처럼 섞이면 보고 답하게 한다', () => {
  for (const uniform of [1, 0.9, null]) assert.deepEqual(state(line(sheetLines(sheet({ uniform })), '가1')), [true, 'warn'], String(uniform));
  const bad = line(sheetLines(sheet({ uniform: 0.89 })), '가1');
  assert.deepEqual(state(bad), [false, 'warn']); assert.equal(bad.provisional, true); assert.equal(bad.show, 'debug/numbered.webp');
  // 출처 없는 값이라 불합격은 내지 않는다. 답해야 합격이고, 문제라고 답하면 불합격이다.
  assert.equal(judge([bad]).verdict, 'review');
  assert.equal(judge([bad], { [lookId(bad)]: 'ok' }).verdict, 'pass');
  assert.equal(judge([bad], { [lookId(bad)]: 'problem' }).verdict, 'fail');
});

test('가1 배경 (그림): 체크무늬 배경은 잡고, 색이 조금 흔들린 단색 배경은 막지 않는다', () => {
  const make = (at: (x: number, y: number) => RGBA) => {
    const r = newRaster(160, 160, [255, 0, 255, 255]);
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) r.data.set(at(x, y), (y * 160 + x) * 4);
    strokeLine(r, 80, 50, 80, 110, 30, [60, 40, 30, 255]);
    return splitSheet(r);
  };
  const checker = make((x, y) => (((x >> 3) + (y >> 3)) % 2 ? [255, 255, 255, 255] : [170, 170, 170, 255]));
  const jitter = make((x, y) => [250 + ((x * 7 + y) % 6), (x + y * 3) % 9, 250 + ((x + y) % 5), 255]);
  assert.ok(checker.uniform! < 0.9, String(checker.uniform)); assert.ok(jitter.uniform! >= 0.9, String(jitter.uniform));
  assert.ok(checker.warnings.some(w => w.code === 'BG_NOT_UNIFORM')); assert.ok(!jitter.warnings.some(w => w.code === 'BG_NOT_UNIFORM'));
});

test('가2 시트 끝: 빈칸이 2px보다 좁은 조각은 잡고, 2px부터는 통과한다. 파츠 폴더에는 시트 끝이 없다', () => {
  assert.equal(edgeGap(box('a', 0, 10, 5, 5), { w: 200, h: 200 }), 0);
  assert.equal(edgeGap(box('a', 10, 193, 5, 5), { w: 200, h: 200 }), 2);
  for (const [p, gap] of [[box('hand_R', 0, 50, 20, 20), 0], [box('hand_R', 50, 1, 20, 20), 1], [box('hand_R', 179, 50, 20, 20), 1], [box('hand_R', 50, 180, 20, 20), 0]] as Array<[SheetPiece, number]>) {
    const l = line(sheetLines(sheet({ parts: [p] })), '가2');
    assert.deepEqual([...state(l), l.value, l.where], [false, 'warn', gap, 'hand_R']);
  }
  const ok = line(sheetLines(sheet({ parts: [box('hand_R', 2, 10, 20, 20)] })), '가2');
  assert.deepEqual([ok.pass, ok.value, ok.provisional], [true, 2, undefined]);
  assert.ok(line(sheetLines(sheet({ sheet: false, parts: [box('hand_R', 0, 0, 20, 20)] })), '가2').pass);
});

test('가2 시트 끝 (그림): 끝에서 1px 떨어진 조각도 분리 경고가 나고, 10px 떨어진 조각은 나지 않는다', () => {
  const make = (x: number) => { const r = newRaster(120, 120, [255, 0, 255, 255]); for (let y = 30; y < 90; y++) for (let k = x; k < x + 30; k++) r.data.set([60, 40, 30, 255], (y * 120 + k) * 4); return splitSheet(r); };
  assert.ok(make(1).warnings.some(w => w.code === 'PART_TOUCHES_EDGE'));
  assert.ok(!make(10).warnings.some(w => w.code === 'PART_TOUCHES_EDGE'));
});

test('가3 큰 조각: 시트의 35%를 넘으면 알리기만 한다. 판정은 바꾸지 않는다', () => {
  const big = line(sheetLines(sheet({ parts: [box('torso', 5, 5, 190, 80)] })), '가3');
  assert.deepEqual([...state(big), big.provisional], [false, 'info', true]); assert.equal(judge([big]).verdict, 'pass');
  // 망토가 시트의 30%를 차지하는 것은 맞는 그림이다.
  assert.ok(line(sheetLines(sheet({ parts: [box('cape', 5, 5, 100, 120)] })), '가3').pass);
});

test('가5 이름: 확인 안 된 이름이 없을 때만 통과 줄을 적고, 남아 있으면 줄을 비워 솔버의 묻기에 맡긴다', () => {
  assert.deepEqual(nameLines(2, 0.3), []);
  assert.deepEqual(nameLines(0, 0.95).map(l => [l.id, l.pass, l.value]), [['가5', true, 0.95]]);
  // 확신이 낮아도 눈으로 답해 확인한 이름(앞뒤 머리)은 통과다.
  assert.match(nameLines(0, 0.4)[0].text, /답해서 확인/);
  // 줄이 통째로 없으면 통과가 아니라 판정 못 함이다.
  assert.equal(judge([], {}, ['가5']).verdict, 'unjudged');
});

test('가7 앞뒤 순서: 뒤섞인 파츠는 하나씩 보고 답하게 하고, 없으면 통과 줄 하나다', () => {
  assert.deepEqual(layerLines([]).map(l => [l.id, l.pass]), [['가7', true]]);
  const bad = layerLines([{ part: 'scarf', anchor: 'head', front: 300, behind: 200 }, { part: 'hat', anchor: 'head', front: 100, behind: 300 }]);
  assert.deepEqual(bad.map(l => [l.where, l.pass, l.grade, l.value]), [['scarf', false, 'warn', 0.4], ['hat', false, 'warn', 0.25]]);
  assert.equal(judge(bad).verdict, 'review');
});

test('가8 억지 확대: 키 300 리그를 520px로 키우면 잡고, 1,000 리그를 줄여 쓰면 통과한다', () => {
  const parts = [{ name: 'torso', scale: 1 }, { name: 'head', scale: 1 }];
  const bad = line(scaleLines(parts, 300), '가8');
  assert.deepEqual([...state(bad), bad.code, bad.provisional], [false, 'warn', 'PART_ENLARGED', undefined]); assert.match(bad.text, /1\.73배/);
  assert.ok(line(scaleLines(parts, 1000), '가8').pass);
  assert.ok(line(scaleLines(parts, 520), '가8').pass, '딱 1배는 키운 것이 아니다');
  // 몸은 줄여 쓰는데 한 파츠만 크게 늘린 것도 잡는다.
  const hand = line(scaleLines([...parts, { name: 'hand_R', scale: 2 }], 1000), '가8');
  assert.equal(hand.pass, false); assert.match(hand.text, /hand_R 1\.04배/); assert.doesNotMatch(hand.text, /torso/);
});

test('가9 파츠 배율: 손만 1.3배로 키우면 잡고, 차이가 11% 안이면 통과한다', () => {
  const at = (hand: number) => line(scaleLines([{ name: 'torso', scale: 1 }, { name: 'head', scale: 1 }, { name: 'hand_R', scale: hand }], 800), '가9');
  for (const s of [1.3, 0.77, 1.12]) { const l = at(s); assert.deepEqual([...state(l), l.code], [false, 'warn', 'PART_SCALE_MIXED'], String(s)); assert.match(l.text, /hand_R/); }
  for (const s of [1, 1.11, 0.91]) assert.ok(at(s).pass, String(s));
  assert.equal(judge([at(1.3)]).verdict, 'review');
  assert.equal(line(scaleLines([], 800), '가9').unjudged, '잴 파츠가 없어요');
});
