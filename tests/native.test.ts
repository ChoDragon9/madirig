// C++로 옮긴 계산(native/, src/native/)이 옮기기 전의 JavaScript와 같은 값을 내는지, 저장소에 든 빌드가 C++와 같은지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { matchPart, prepareRef } from '../src/core/refmatch.js';
import { Kernel } from '../src/native/kernel.js';
import { SOURCE } from '../src/native/wasm.js';
import { checkRigidJoint } from '../src/solve/checks.js';
import { overlapMeter } from '../src/solve/meshcheck.js';
import { holeMeter, measureHoles } from '../src/solve/seam.js';
import { TfliteModel } from '../src/vision/tflite.js';
import { modelPath } from '../src/vision/handside.js';
import { BEFORE } from './helpers/native-before.js';
import { Api, handInputs, hands, holes, joints, matches, overlaps } from './helpers/native-cases.js';
import { joint } from './helpers/joint.js';

const model = new TfliteModel(readFileSync(modelPath()));
const api: Api = { matchPart, prepareRef, measureHoles, checkRigidJoint, overlap: overlapMeter, hand: x => model.run(x) };

/**
 * 옮기기 전의 값과 다른 줄의 번호. 옮긴 날에는 비트까지 같았다. 1e-9의 여유는 계산이 아니라 Node의 Math.sin 같은 함수가 판에 따라 끝자리가 달라질 때를 위한 것이다
 * (값은 px, 점수, 몫이라 가장 촘촘한 합격선보다 백만 배 넘게 작다).
 */
const differ = (now: number[][], before: number[][]): number[] => {
  assert.equal(now.length, before.length);
  return now.flatMap((r, i) => (r.length === before[i].length && r.every((v, k) => Math.abs(v - before[i][k]) <= 1e-9 * Math.max(1, Math.abs(before[i][k]))) ? [] : [i]));
};

test('C++ 계산: 파츠 찾기는 옮기기 전과 같은 자리, 배율, 각도, 점수를 내고, 기준 그림이 한 칸 밀리면 다른 값을 낸다', () => {
  assert.deepEqual(differ(matches(api), BEFORE.matches), []);
  assert.ok(differ(matches(api, 1), BEFORE.matches).length >= BEFORE.matches.length * 0.9, '밀린 그림의 값이 옮기기 전 값과 같다고 나왔다');
});

test('C++ 계산: 관절의 구멍과 성근 재기는 옮기기 전과 같고, 자식을 3도 더 돌리면 다른 값을 낸다', () => {
  assert.deepEqual(differ(holes(api), BEFORE.holes), []);
  assert.deepEqual(differ(joints(api), BEFORE.joints), []);
  // 구멍이 정말 나는 입력이 들어 있어야 견준 뜻이 있다.
  assert.ok(BEFORE.holes.some(h => h[0] > 1) && BEFORE.holes.some(h => h[4] > 1));
  assert.ok(differ(joints(api, 3), BEFORE.joints).length > 0, '더 돌린 자식의 값이 옮기기 전 값과 같다고 나왔다');
});

test('C++ 계산: 굽힌 메시가 겹친 넓이는 옮기기 전과 같다', () => {
  assert.deepEqual(differ(overlaps(api), BEFORE.overlaps), []);
  assert.ok(BEFORE.overlaps.some(o => o[0] > 0) && BEFORE.overlaps.some(o => o[0] === 0));
});

test('C++ 계산: 손 인식 모델의 출력은 바로 넣은 손과 뒤집은 손 모두 옮기기 전과 같다', () => {
  assert.deepEqual(differ(hands(api), BEFORE.hands), []);
  // 뒤집은 그림의 값을 바로 넣은 그림의 자리에 두면 다르다고 해야 한다.
  assert.equal(differ([BEFORE.hands[1], BEFORE.hands[0], BEFORE.hands[3], BEFORE.hands[2]], BEFORE.hands).length, 4);
});

test('손 인식 기억: 같은 입력이면 계산한 것과 같은 값을 돌려주고, 돌려받은 값이나 넣은 배열을 고쳐도 섞이지 않는다', () => {
  const [x] = handInputs(), m = new TfliteModel(readFileSync(modelPath())), want = m.infer(x), first = m.run(x);
  assert.deepEqual(first, want);
  first[0].fill(-1);
  assert.deepEqual(m.run(x), want);
  // 같은 배열이라도 내용이 바뀌면 다시 계산한다.
  for (let i = 0; i < x.length; i += 3) x[i] = 1 - x[i];
  const changed = m.run(x);
  assert.notDeepEqual(changed, want);
  assert.deepEqual(changed, m.infer(x));
});

test('C++ 계산기: 두 관절을 번갈아 재고 그사이 다른 계산이 끼어들어도 따로 잰 것과 같다', () => {
  const a = joint({ hole: { x: 0, y: 0, d: 6 } }), b = joint({ w: 60, hole: { x: 10, y: 4, d: 9 } }), A = holeMeter(a.inp, a.height), B = holeMeter(b.inp, b.height), at = [-20, 0, 45];
  const mixed = at.map(d => { const x = A([d]); checkRigidJoint(b.inp); return [x, B([d])]; });
  assert.deepEqual(mixed, at.map(d => [measureHoles(a.inp, [d], a.height), measureHoles(b.inp, [d], b.height)]));
  assert.ok(mixed.some(([x]) => x.px > 1) && mixed.some(([, y]) => y.px > 1));
});

test('C++ 계산기: 그림 밖의 칸을 읽게 될 자리에서는 틀린 값을 내지 않고 멈춘다', () => {
  const k = new Kernel(), f = (v: number): number => k.put(Float32Array.of(v)), u = (v: number): number => k.put(Uint8Array.of(v));
  k.call.match_level(0, 1, 1, 1, u(0), u(1), 0, 2);
  for (const slot of [0, 7]) k.call.match_samples(slot, 1, 1, f(0), f(0), f(0), f(0), f(1), u(0), u(0), u(0), u(0));
  // 둘레의 빈 칸은 2인데 100번째 칸부터 훑으라고 한다.
  const search = k.put(Float64Array.of(1, 1, -8, 8, 21, 1, 0, 0, 0, 100, 0, 101, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0)), one = k.put(Float64Array.of(1)), zero = k.put(Float64Array.of(0));
  assert.throws(() => k.call.match_search(search, 0, 1, zero, 1, one, 1, k.room(5)), (e: Error) => /기준 그림을 벗어나.*알려 주세요.*match_search/.test(e.message) && e.cause instanceof WebAssembly.RuntimeError);
});

test('C++ 계산기: 메모리가 모자라 멈추면 까닭과 할 일을 한국어로 알리고, 그다음 계산은 새 계산기로 맞게 한다', () => {
  const k = new Kernel(), before = k.epoch;
  // 32비트 주소로 셀 수 있는 끝(4GB)에 가까운 자리는 늘릴 수 없다.
  k.put(new Uint8Array(1000));
  assert.throws(() => k.call.alloc(0xffff0000), (e: Error) => /메모리가 모자라요.*줄여서 돌려 주세요/.test(e.message) && !e.message.includes('unreachable'));
  assert.equal(k.epoch, before + 1);
  assert.deepEqual(k.floats(k.put(Float32Array.of(1, 2, 3)), 3), Float32Array.of(1, 2, 3));
});

test('C++ 계산기: 메모리가 모자라 새 계산기도 만들 수 없으면 같은 안내를 하고, 멈춘 계산기는 다시 쓰지 않는다', () => {
  const k = new Kernel(), me = {}, make = WebAssembly.Instance; let set = 0;
  const own = (): void => k.own(me, () => { set++; k.put(new Uint8Array(1000)); });
  own();
  assert.throws(() => k.call.alloc(0xffff0000), /메모리가 모자라요/);
  const after = k.epoch;
  WebAssembly.Instance = function () { throw new RangeError('WebAssembly.Instance(): Out of memory: Cannot allocate Wasm memory for new instance'); } as unknown as typeof make;
  try {
    // 멈추는 순간에도, 그 뒤에 다시 써 볼 때도 안내는 한국어다.
    for (let i = 0; i < 2; i++) assert.throws(own, (e: Error) => /메모리가 모자라요.*줄여서 돌려 주세요/.test(e.message) && e.cause instanceof RangeError);
    assert.equal(set, 1);
    const m = new TfliteModel(readFileSync(modelPath()));
    assert.throws(() => m.run(handInputs()[0]), (e: Error) => /메모리가 모자라요.*--no-vision.*--human-hand/.test(e.message) && !e.message.includes('줄여서'));
  } finally { WebAssembly.Instance = make; }
  // 메모리가 돌아오면 넣어 둔 것이 남았다고 여기지 않고 다시 넣는다.
  assert.equal(k.epoch, after);
  own(); own();
  assert.equal(set, 2);
});

test('C++ 계산: 고정점의 자리나 반지름을 모르면(NaN) 멈추지 않고, 옮기기 전처럼 찾지 못한 것(0점)으로 낸다', () => {
  const piece = joint({}).inp.child, ref = prepareRef(piece.image), pin = { sx: piece.cx, sy: piece.cy, rx: 200, ry: 200, radius: 60 }, opt = { scaleMin: 0.9, scaleMax: 1.1, rotations: [0] };
  assert.ok(matchPart(piece, ref, { ...opt, pin }).score > 0.5);
  assert.equal(matchPart(piece, ref, { ...opt, pin: { ...pin, radius: NaN } }).score, 0);
  assert.equal(matchPart(piece, ref, { ...opt, pin: { ...pin, rx: NaN } }).score, 0);
});

test('손 인식: 가중치를 넣다가 멈추면 그 손은 오류로 끝나고, 다음 손을 넣다 만 가중치로 판정하지 않는다', () => {
  const [x] = handInputs(), m = new TfliteModel(readFileSync(modelPath())), inner = (m as unknown as { kernel: Kernel }).kernel, alloc = inner.call.alloc;
  for (const at of [1, 60, 130]) {
    let n = 0; const fresh = new TfliteModel(readFileSync(modelPath())), k = (fresh as unknown as { kernel: Kernel }).kernel, real = k.call.alloc;
    k.call.alloc = (...a) => { if (++n === at) throw new Error('메모리 부족 흉내'); return real(...a); };
    assert.throws(() => fresh.run(x), /메모리 부족 흉내/, `${at}번째`);
    assert.equal(n, at);
    assert.deepEqual(differ([[...fresh.run(x).filter(o => o.length === 1).map(o => o[0])]], [BEFORE.hands[0].slice(0, 2)]), [], `${at}번째`);
  }
  // 다 넣은 뒤 재는 도중에 멈춰도 같다.
  m.run(x); inner.call.alloc = () => { inner.call.alloc = alloc; throw new Error('메모리 부족 흉내'); };
  assert.throws(() => m.infer(x), /메모리 부족 흉내/);
  assert.deepEqual(differ([m.infer(x).filter(o => o.length === 1).map(o => o[0])], [BEFORE.hands[0].slice(0, 2)]), []);
});

test('C++ 계산: 잴 수 없어 NaN이 된 값은 버리지 않고 남겨서, 숨어야 할 끝을 통과로 치지 않는다', () => {
  // 폭이 말도 안 되게 크면 넓이가 무한대끼리의 나눗셈이 된다. 옮기기 전에도 NaN이라 걸렸다.
  const { inp } = joint({}), r = checkRigidJoint({ ...inp, width: 1e200 });
  assert.ok(Number.isNaN(r.items.exposed.value));
  assert.equal(r.items.exposed.pass, false);
  assert.ok(r.fails.includes('END_EXPOSED'));
  assert.ok(!checkRigidJoint(inp).fails.includes('END_EXPOSED'));
});

test('C++ 빌드: 저장소에 든 WebAssembly는 지금의 C++로 빌드한 것이고, C++를 한 글자라도 고치면 지문이 달라진다', async () => {
  const native = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'native');
  const { sourceHash } = await import(pathToFileURL(join(native, 'sources.mjs')).href) as { sourceHash: (dir: string) => string };
  assert.equal(SOURCE, sourceHash(native), 'native/의 C++를 고쳤으면 node native/build.mjs를 돌려 주세요');
  const dir = mkdtempSync(join(tmpdir(), 'madirig-native-'));
  try {
    cpSync(native, dir, { recursive: true });
    assert.equal(sourceHash(dir), SOURCE);
    const file = join(dir, 'match.cpp'), code = readFileSync(file, 'utf8');
    writeFileSync(file, code.replace('TAU = 72', 'TAU = 73'));
    assert.notEqual(sourceHash(dir), SOURCE);
    // 줄 끝만 다른 것(Windows에서 받은 저장소)은 같은 것으로 본다.
    writeFileSync(file, code.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n'));
    assert.equal(sourceHash(dir), SOURCE);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
