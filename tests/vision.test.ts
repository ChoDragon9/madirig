// 손 인식 모델을 돌리는 실행기와, 그 판정을 쓰는 사전 검수 시험.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { conv1x1, TfliteModel } from '../src/vision/tflite.js';
import { classifyHandBothWays, classifyHandSide, handDirection, loadHandModel, modelPath, prepareHand } from '../src/vision/handside.js';
import { handLandmarks } from '../src/core/landmarks.js';
import { splitSheet } from '../src/core/split.js';
import { drawPuppetSheet } from './helpers/puppet.js';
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

test('1×1 합성곱: 출력 네 채널씩 묶어 더해도 한 채널씩 더한 값과 비트까지 같다 (채널 수가 4로 나뉘지 않아도)', () => {
  const pixels = 5, C = 7, f32 = (n: number, k: number): Float32Array => Float32Array.from({ length: n }, (_, i) => Math.sin(i * k + k) * 3);
  for (const O of [1, 3, 4, 5, 8, 11]) for (const bias of [null, f32(O, 0.7)]) {
    const x = f32(pixels * C, 1.3), w = f32(O * C, 2.1), want = new Float32Array(pixels * O);
    for (let p = 0; p < pixels; p++) for (let k = 0; k < O; k++) {
      let s = bias ? bias[k] : 0;
      for (let c = 0; c < C; c++) s += x[p * C + c] * w[k * C + c];
      want[p * O + k] = s;
    }
    assert.deepEqual(conv1x1(x, w, bias, pixels, C, O), want, `O=${O} bias=${!!bias}`);
  }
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

test('사전 검수: 두 손이 서로 반대면 이름 맞바꿈으로 통과시키지 않고 불합격이다', () => {
  const g = anatomyGate([hand('hand_R', 9, model('left')), hand('hand_L', 8, model('right'))], [], [], undefined);
  assert.equal(g.handsSwapped, false);
  assert.equal(g.verdict, 'fail');
  assert.equal(g.items.filter(i => i.code === 'HAND_WRONG_SIDE').length, 2);
});

test('사전 검수: 모델과 눈 확인 답이 다르면 멈추고, 사용자가 확인해 준 쪽이 있으면 그쪽을 따른다', () => {
  const hs = (): HandInput[] => [hand('hand_R', 9, model('right')), hand('hand_L', 8, model('left'))];
  const g = anatomyGate(hs(), [], [], { hand_9_is: 'left' });
  assert.equal(g.verdict, 'unknown');
  assert.ok(g.items.some(i => i.code === 'HAND_MODEL_CONFLICT' && i.id === 9));
  const h = anatomyGate(hs(), [], [], { hand_9_is: 'right' }, { human: { 9: 'left' } });
  assert.equal(h.verdict, 'fail');
  assert.equal(h.items.find(i => i.id === 9)!.measured.source, 'human');
  // 답 파일에 사람이라고 적은 줄은 비서도 적을 수 있다. 사람의 확인으로 치지 않는다.
  const forged = anatomyGate(hs(), [], [], { hand_9_is: 'left', hand_9_by: 'human' });
  assert.equal(forged.verdict, 'unknown'); assert.match(forged.items.find(i => i.id === 9)!.why, /hand_9_by는 사람의 확인으로 치지 않아요/);
});

test('사전 검수: 모델이 못 가린 손은 답이 없으면 멈추고, 비서가 맞다고 답해도 사용자가 확인하기 전에는 통과하지 않는다', () => {
  const hs = (): HandInput[] => [hand('hand_R', 9, model(null)), hand('hand_L', 8, model('left'))];
  const g = anatomyGate(hs(), [], [], undefined);
  assert.equal(g.verdict, 'unknown');
  assert.ok(g.items.some(i => i.code === 'HAND_SIDE_UNKNOWN' && i.id === 9));
  const ok = anatomyGate(hs(), [], [], { hand_9_surface: 'back', hand_9_thumb_drawn: 'right', hand_9_fingers: 'down', hand_9_is: 'right' });
  assert.equal(ok.verdict, 'unknown');
  assert.equal(ok.items.find(i => i.id === 9)!.code, 'HAND_HUMAN_NEEDED'); assert.equal(ok.items.find(i => i.id === 9)!.blocking, true);
  // 답 파일에 무엇을 더 적어도 그대로다.
  assert.equal(anatomyGate(hs(), [], [], { hand_9_is: 'right', hand_9_by: 'human' }).verdict, 'unknown');
  // 사용자가 확인하면 답이 없어도 통과하고, 반대쪽이라고 하면 불합격이다.
  assert.equal(anatomyGate(hs(), [], [], undefined, { human: { 9: 'right' } }).verdict, 'pass');
  assert.equal(anatomyGate(hs(), [], [], { hand_9_is: 'right' }, { human: { 9: 'left' } }).verdict, 'fail');
});

test('사전 검수: 한 손만 반대쪽으로 판정되고 다른 손을 모르면 불합격을 미룬다', () => {
  const g = anatomyGate([hand('hand_R', 9, model('left')), hand('hand_L', 8, model(null))], [], [], undefined);
  assert.equal(g.verdict, 'unknown');
  assert.ok(g.items.some(i => i.code === 'HAND_PAIR_PENDING' && i.id === 9));
});

test('손 인식: 손목 방향을 두 가지로 넣어 판정이 갈리면 정하지 않는다', () => {
  // 아래를 향한 막대, 손끝 쪽에 초록 점. 넣은 그림에서 점이 위에 있으면 손목을 맞게 넣은 것, 아래에 있으면 반대로 넣은 것이다.
  const img = newRaster(60, 120, [0, 0, 0, 0]);
  strokeLine(img, 30, 15, 30, 105, 22, [240, 200, 170, 255]); fillCircle(img, 24, 100, 7, [0, 200, 0, 255]);
  const S = 64;
  /** up, down: 맞게 넣은 그림과 거꾸로 넣은 그림에서, 점이 왼쪽에 보일 때의 "오른손" 출력. 좌우를 뒤집은 그림에서는 반대가 된다.
   *  그림을 거꾸로 돌리면 점의 좌우도 바뀌므로, up과 down이 서로 반대일 때 두 방향의 판정이 같다. */
  const fake = (up: number, down: number, downSeen = 1): Parameters<typeof handDirection>[1] => ({
    inputShape: [1, S, S, 3],
    run(x: Float32Array): Float32Array[] {
      let gx = 0, gy = 0, n = 0;
      for (let y = 0; y < S; y++) for (let k = 0; k < S; k++) { const o = (y * S + k) * 3; if (x[o + 1] > 0.6 && x[o] < 0.3) { gx += k; gy += y; n++; } }
      const top = gy / n < S / 2, v = top ? up : down;
      return [new Float32Array(63), new Float32Array([top ? 1 : downSeen]), new Float32Array([gx / n < S / 2 ? v : 1 - v])];
    },
  }) as unknown as Parameters<typeof handDirection>[1];
  const down: [number, number] = [0, 1], one = classifyHandSide(img, down, fake(0.95, 0.05)).side!, other = one === 'right' ? 'left' : 'right';
  assert.ok(one);
  // 두 방향의 답이 같으면 그대로 판정한다.
  assert.equal(classifyHandBothWays(img, down, fake(0.95, 0.05)).side, one);
  // 갈리면, 어느 쪽 끝을 손목이라고 넣었든 정하지 않는다. 한 방향만 보면 서로 반대인 판정이 또렷하게 나온다.
  const split = fake(0.95, 0.95);
  assert.equal(classifyHandSide(img, down, split).side, one); assert.equal(classifyHandSide(img, [0, -1], split).side, other);
  for (const d of [down, [0, -1]] as Array<[number, number]>) { const r = classifyHandBothWays(img, d, split); assert.equal(r.side, null); assert.match(r.why, /답이 갈려요/); }
  // 거꾸로 넣은 그림을 손으로 알아보지 못하면 갈린 것이 아니다.
  assert.equal(classifyHandBothWays(img, down, fake(0.95, 0.95, 0.1)).side, one);
  // 거꾸로 넣어도 반대쪽으로 보이지만 바른 방향을 훨씬 또렷이 알아보면(엔마 먼 손 0.99 대 0.58) 바른 판정을 쓴다.
  assert.equal(classifyHandBothWays(img, down, fake(0.95, 0.95, 0.6)).side, one);
  // 차이 0.2여도 바른 방향이 또렷하면 쓴다 (토리카부토 먼 손 0.994 대 0.761, 차이 0.233).
  assert.equal(classifyHandBothWays(img, down, fake(0.95, 0.95, 0.8)).side, one);
  // 반대로 손목을 잘못 찾은 방향이면 거꾸로 넣은 쪽이 더 또렷하므로 정하지 않는다.
  assert.equal(classifyHandBothWays(img, [0, -1], fake(0.95, 0.95, 0.6)).side, null);
  assert.equal(classifyHandBothWays(img, [0, -1], fake(0.95, 0.95, 0.8)).side, null);
});

test('손끝 방향: 네 방향으로 돌려 넣고, 모델이 손으로 가장 잘 알아본 방향에서 찾은 손끝 쪽을 그림 좌표로 되돌린다', () => {
  // 오른쪽을 향한 막대: 손목이 왼쪽 끝, 손끝이 오른쪽 끝(+x)이다. 손끝 쪽에 초록 점.
  const img = newRaster(120, 60, [0, 0, 0, 0]);
  strokeLine(img, 15, 30, 105, 30, 22, [240, 200, 170, 255]);
  fillCircle(img, 100, 30, 8, [0, 200, 0, 255]);
  // 가짜 모델: 넣은 그림에서 초록 점이 위쪽에 있을 때만(손끝을 위로 세운 그림) 손으로 알아보고, 손목(점 0)에서 가운뎃손가락 뿌리(점 9)가 위에 있다고 답한다.
  const S = 224;
  const fake = {
    inputShape: [1, S, S, 3],
    run(x: Float32Array): Float32Array[] {
      let gy = 0, n = 0;
      for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) { const o = (y * S + xx) * 3; if (x[o + 1] > 0.7 && x[o] < 0.2) { gy += y; n++; } }
      const up = n > 0 && gy / n < S * 0.45;
      const lms = new Float32Array(63); lms[0] = S / 2; lms[1] = S * 0.8; lms[27] = S / 2; lms[28] = S * 0.4;
      return [lms, new Float32Array([up ? 0.97 : 0.03]), new Float32Array([0.5])];
    },
  } as unknown as Parameters<typeof handDirection>[1];
  const r = handDirection(img, fake);
  assert.ok(r.presence > 0.9);
  assert.equal(r.tried.length, 4);
  assert.ok(r.dir && Math.abs(r.dir[0] - 1) < 0.01 && Math.abs(r.dir[1]) < 0.01, `손끝은 +x 쪽: ${r.dir}`);
  // 그림을 180도 돌리면 방향도 반대로 나온다.
  const turned = newRaster(120, 60, [0, 0, 0, 0]);
  strokeLine(turned, 15, 30, 105, 30, 22, [240, 200, 170, 255]);
  fillCircle(turned, 20, 30, 8, [0, 200, 0, 255]);
  const t = handDirection(turned, fake);
  assert.ok(t.dir && Math.abs(t.dir[0] + 1) < 0.01, `손끝은 -x 쪽: ${t.dir}`);
  // 손이 아닌 그림(어느 방향으로도 알아보지 못함)은 알아본 정도가 낮게 나온다. 방향을 믿지 않는다.
  const blank = newRaster(120, 60, [0, 0, 0, 0]);
  strokeLine(blank, 15, 30, 105, 30, 22, [240, 200, 170, 255]);
  assert.ok(handDirection(blank, fake).presence < 0.5);
});

test('손 길이: 손목에서 가운뎃손가락 끝까지 마디를 이어 재서, 손가락을 굽히거나 앞으로 뻗어도 짧아지지 않는다', () => {
  // 손목이 왼쪽, 손끝이 오른쪽인 길이 112px의 막대. 가짜 모델은 그려진 것의 아래 끝을 손목, 위 끝을 손끝이라고 답한다.
  const S = 224, img = newRaster(140, 60, [0, 0, 0, 0]);
  strokeLine(img, 25, 30, 115, 30, 22, [240, 200, 170, 255]); fillCircle(img, 110, 30, 8, [0, 200, 0, 255]);
  /** at: 점 0, 9, 10, 11, 12의 자리 (손목 0, 손끝 1)와 깊이 (막대 길이의 배). */
  const fake = (at: Array<[number, number]>): Parameters<typeof handDirection>[1] => ({
    inputShape: [1, S, S, 3],
    run(x: Float32Array): Float32Array[] {
      let y0 = S, y1 = -1, gy = 0, n = 0;
      for (let y = 0; y < S; y++) for (let k = 0; k < S; k++) { const o = (y * S + k) * 3; if (Math.abs(x[o] - 128 / 255) > 0.1) { y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); } if (x[o + 1] > 0.7 && x[o] < 0.2) { gy += y; n++; } }
      const lms = new Float32Array(63), h = y1 - y0;
      [0, 9, 10, 11, 12].forEach((p, i) => { lms[p * 3] = S / 2; lms[p * 3 + 1] = y1 - h * at[i][0]; lms[p * 3 + 2] = h * at[i][1]; });
      return [lms, new Float32Array([n > 0 && gy / n < S * 0.45 ? 0.97 : 0.03]), new Float32Array([0.5])];
    },
  }) as unknown as Parameters<typeof handDirection>[1];
  const len = (at: Array<[number, number]>): number => handDirection(img, fake(at)).length;
  const open = len([[0, 0], [0.5, 0], [0.7, 0], [0.85, 0], [1, 0]]);
  assert.ok(Math.abs(open - 112) < 4, `편 손 ${open}`);
  const bent = len([[0, 0], [0.5, 0], [0.7, 0], [0.55, 0], [0.4, 0]]), front = len([[0, 0], [0.5, 0], [0.5, 0.2], [0.5, 0.35], [0.5, 0.5]]);
  assert.ok(Math.abs(bent - open) < 2, `굽힌 손 ${bent}`); assert.ok(Math.abs(front - open) < 2, `앞으로 뻗은 손가락 ${front}`);
  assert.equal(handDirection(newRaster(20, 20, [0, 0, 0, 0]), fake([[0, 0], [0, 0], [0, 0], [0, 0], [0, 0]])).length, 0);
});

test('손끝 방향: 진짜 모델도 손이 아닌 그림은 손으로 알아보지 못한다', () => {
  const img = newRaster(120, 60, [0, 0, 0, 0]);
  strokeLine(img, 15, 30, 105, 30, 22, [60, 120, 200, 255]);
  const r = handDirection(img, loadHandModel());
  assert.ok(r.presence < 0.5, `알아본 정도 ${r.presence}`);
});

test('손목 뒤집기: 그림을 보고 손목이 반대쪽 끝이라고 답한 손은 반대쪽 끝을 손목으로 쓴다', () => {
  const split = splitSheet(drawPuppetSheet({}));
  // 인형의 손: 위쪽이 손목 그루터기, 아래쪽이 주먹. 작고 살색이 많은 조각 둘 가운데 하나를 쓴다.
  const hand = split.parts.filter(p => p.box.h < 140 * (split.sheet.h / 1024) && p.box.w < 90 * (split.sheet.w / 1024)).sort((a, b) => a.area - b.area)[0];
  const as = handLandmarks(hand), flipped = handLandmarks(hand, { flip: true });
  assert.ok(as.dir[1] > 0.9, `그루터기가 위에 있으니 손끝은 아래쪽: ${as.dir}`);
  assert.ok(Math.abs(flipped.dir[0] + as.dir[0]) < 1e-6 && Math.abs(flipped.dir[1] + as.dir[1]) < 1e-6, '방향이 반대로 바뀐다');
  assert.notEqual(flipped.wristEnd, as.wristEnd);
  assert.deepEqual(handLandmarks(hand, { flip: false }).dir, as.dir);
});
