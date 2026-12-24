// 손 인식 모델을 돌리는 실행기와, 그 판정을 쓰는 사전 검수 시험.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TfliteModel } from '../src/vision/tflite.js';
import { classifyHandSide, loadHandModel, modelPath, prepareHand } from '../src/vision/handside.js';
import { anatomyGate, HandInput, HandModelVerdict } from '../src/core/anatomy.js';
import { newRaster, fillCircle, strokeLine } from '../src/core/raster.js';

const model = (side: 'right' | 'left' | null, score = side === 'right' ? 0.45 : side === 'left' ? -0.45 : 0.05): HandModelVerdict => ({ side, score, presence: 0.95, why: side ? '' : '또렷하지 않음' });
const hand = (name: 'hand_R' | 'hand_L', id: number, m?: HandModelVerdict): HandInput => ({ name, id, side: name === 'hand_R' ? 'R' : 'L', model: m });

test('TFLite 실행기: 정해진 입력에서 원래 실행기(LiteRT)와 같은 값이 나온다', () => {
  const m = new TfliteModel(readFileSync(modelPath()));
  assert.deepEqual(m.inputShape, [1, 224, 224, 3]);
  const a = new Float32Array(224 * 224 * 3);
  for (let y = 0; y < 224; y++) for (let x = 0; x < 224; x++) for (let c = 0; c < 3; c++) a[(y * 224 + x) * 3 + c] = 0.5 + 0.5 * Math.sin(x * 0.11 + c) * Math.cos(y * 0.07 - c * 0.5);
  const out = m.run(a);
  const lms = out.find(o => o.length === 63)!, flags = out.filter(o => o.length === 1);
  // LiteRT 2로 같은 입력을 돌려 얻은 값.
  assert.ok(Math.abs(lms[0] - 135.44073) < 0.01, `x0 ${lms[0]}`);
  assert.ok(Math.abs(lms[1] - 151.18681) < 0.01, `y0 ${lms[1]}`);
  assert.ok(Math.abs(flags[0][0] - 0.00005) < 0.0001, `presence ${flags[0][0]}`);
  assert.ok(Math.abs(flags[1][0] - 0.34346) < 0.001, `handedness ${flags[1][0]}`);
});

test('손 그림 준비: 손목이 아래로 가게 돌리고, 뒤집으면 좌우가 바뀐다', () => {
  // 오른쪽을 향한 막대 (손목 → 손끝이 +x) 한쪽에 점 하나.
  const img = newRaster(120, 60, [0, 0, 0, 0]);
  strokeLine(img, 15, 30, 105, 30, 22, [240, 200, 170, 255]);
  fillCircle(img, 60, 12, 9, [200, 40, 40, 255]);
  const S = 64, a = prepareHand(img, [1, 0], S, 0.8, 128, false), b = prepareHand(img, [1, 0], S, 0.8, 128, true);
  const red = (x: Float32Array, X: number, Y: number): number => x[(Y * S + X) * 3] - x[(Y * S + X) * 3 + 1];
  let ax = 0, an = 0, bx = 0, bn = 0;
  for (let Y = 0; Y < S; Y++) for (let X = 0; X < S; X++) { if (red(a, X, Y) > 0.4) { ax += X; an++; } if (red(b, X, Y) > 0.4) { bx += X; bn++; } }
  assert.ok(an > 5 && bn > 5);
  // 그림에서 위쪽(y가 작은 쪽)에 있던 점은 손끝을 위로 돌리면 왼쪽으로 간다. 뒤집으면 오른쪽.
  assert.ok(ax / an < S / 2 - 4, `orig ${ax / an}`);
  assert.ok(bx / bn > S / 2 + 4, `mirror ${bx / bn}`);
});

test('손 인식: 손이 아닌 그림은 판정하지 않는다', () => {
  const img = newRaster(90, 90, [0, 0, 0, 0]);
  fillCircle(img, 45, 45, 38, [90, 120, 200, 255]);
  const r = classifyHandSide(img, [0, 1], loadHandModel());
  assert.equal(r.side, null);
  assert.ok(r.why.length > 0);
});

test('사전 검수: 모델이 두 손을 맞게 판정하면 답 없이 통과한다', () => {
  const g = anatomyGate([hand('hand_R', 9, model('right')), hand('hand_L', 8, model('left'))], [], [], undefined);
  assert.equal(g.verdict, 'pass');
  assert.ok(g.items.every(i => i.measured.source === 'model'));
});

test('사전 검수: 모델이 두 손을 모두 왼손으로 판정하면 답 없이도 불합격이다 (루미노의 경우)', () => {
  const g = anatomyGate([hand('hand_R', 9, model('left')), hand('hand_L', 8, model('left'))], [], [], undefined);
  assert.equal(g.verdict, 'fail');
  const bad = g.items.filter(i => i.verdict === 'fail');
  assert.equal(bad.length, 1);
  assert.equal(bad[0].part, 'hand_R');
  assert.equal(bad[0].code, 'HAND_WRONG_SIDE');
});

test('사전 검수: 모델이 두 손을 서로 반대로 판정하면 바꿔 붙인다', () => {
  const g = anatomyGate([hand('hand_R', 9, model('left')), hand('hand_L', 8, model('right'))], [], [], undefined);
  assert.equal(g.handsSwapped, true);
  assert.equal(g.verdict, 'pass');
});

test('사전 검수: 모델과 눈 확인 답이 다르면 멈추고, 사람이 확인했다고 적으면 그 답을 따른다', () => {
  const hs = (): HandInput[] => [hand('hand_R', 9, model('right')), hand('hand_L', 8, model('left'))];
  const g = anatomyGate(hs(), [], [], { hand_9_is: 'left' });
  assert.equal(g.verdict, 'unknown');
  assert.ok(g.items.some(i => i.code === 'HAND_MODEL_CONFLICT' && i.id === 9));
  const h = anatomyGate(hs(), [], [], { hand_9_is: 'left', hand_9_by: 'human' });
  assert.equal(h.verdict, 'fail');
  assert.equal(h.items.find(i => i.id === 9)!.measured.source, 'human');
});

test('사전 검수: 모델이 못 가린 손은 눈 확인 답으로 정하고, 답도 없으면 멈춘다', () => {
  const hs = (): HandInput[] => [hand('hand_R', 9, model(null)), hand('hand_L', 8, model('left'))];
  const g = anatomyGate(hs(), [], [], undefined);
  assert.equal(g.verdict, 'unknown');
  assert.ok(g.items.some(i => i.code === 'HAND_SIDE_UNKNOWN' && i.id === 9));
  const ok = anatomyGate(hs(), [], [], { hand_9_surface: 'back', hand_9_thumb: 'left', hand_9_is: 'right' });
  assert.equal(ok.verdict, 'pass');
  assert.equal(ok.items.find(i => i.id === 9)!.measured.source, 'answer');
});

test('사전 검수: 한 손만 반대쪽으로 판정되고 다른 손을 모르면 불합격을 미룬다', () => {
  const g = anatomyGate([hand('hand_R', 9, model('left')), hand('hand_L', 8, model(null))], [], [], undefined);
  assert.equal(g.verdict, 'unknown');
  assert.ok(g.items.some(i => i.code === 'HAND_PAIR_PENDING' && i.id === 9));
});
