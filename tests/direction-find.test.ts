// 기준 그림과 견주는 검수: 기준 그림에서 파츠 찾기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawPuppetReference, SHIRT, SKIN } from './helpers/puppet.js';
import { Raster } from '../src/core/raster.js';
import { prepareRef } from '../src/core/refmatch.js';
import { placeWithReference } from '../src/solve/place.js';
import { load, shade, copyOf, placeOn, off } from './helpers/place.js';

test('기준 그림에서 찾기: 거의 같게 생긴 두 다리와 두 손이 서로의 자리에 얹히지 않는다', () => {
  // 앞쪽(R) 다리와 손은 화면 왼쪽에 있다. 전에는 앞다리가 뒷다리 자리에 얹혀, 발끝을 견줄 때 골반이 엇갈렸다.
  const { analysis, place } = load({});
  const x = (n: string): number => { const f = place.found[n], p = analysis.parts.get(n)!.piece; return f.s * (f.cos * p.cx - f.sin * p.cy) + f.tx; };
  assert.ok(x('leg_R') < x('leg_L') - 60, `다리 ${x('leg_R').toFixed(0)}, ${x('leg_L').toFixed(0)}`);
  assert.ok(x('hand_R') < x('hand_L') - 100, `손 ${x('hand_R').toFixed(0)}, ${x('hand_L').toFixed(0)}`);
});

test('기준 그림에서 찾기: 색이 더 잘 맞는 반 크기 닮은꼴이 있어도, 몸통을 인물보다 작게 줄여 그곳에 얹지 않는다', () => {
  // 틀린 예: 진짜 몸통 자리는 색이 어둡고, 옆에 시트 색 그대로인 0.45배 몸통이 있다.
  const { analysis, place } = placeOn((ref, a) => {
    shade(ref, SHIRT, () => true);
    copyOf(ref, a.parts.get('torso')!.piece, 0.45, 420, 640);
  });
  assert.ok(place.found.torso.s > 0.85, `몸통 배율 ${place.found.torso.s}`);
  assert.ok(off(analysis, place, 'torso', 100, 0) < 40, `몸통이 ${off(analysis, place, 'torso', 100, 0)}px 벗어남`);
});

test('기준 그림에서 찾기: 깃대 때문에 인물 상자가 커져 아래 끝이 조금 높아도, 작은 닮은꼴에 남지 않고 제 크기 몸통을 찾는다', () => {
  // 틀린 예: 0.65배 몸통 닮은꼴이 있고, 머리 위로 솟은 막대 때문에 상자 키로 정한 아래 끝이 실제 크기보다 높다.
  const { analysis } = load({});
  const plain = drawPuppetReference({});
  shade(plain, SHIRT, () => true, 0.99);
  copyOf(plain, analysis.parts.get('torso')!.piece, 0.65, 420, 640, 0.975);
  const tall: Raster = { w: plain.w, h: plain.h + 200, data: new Uint8ClampedArray(plain.w * (plain.h + 200) * 4) };
  for (let i = 0; i < tall.w * tall.h; i++) tall.data.set(plain.data.subarray(0, 4), i * 4);
  tall.data.set(plain.data, 200 * plain.w * 4);
  for (let y = 10; y < 350; y++) for (let x = 300; x < 306; x++) tall.data.set([20, 20, 20, 255], (y * tall.w + x) * 4);
  const place = placeWithReference(analysis, prepareRef(tall), {});
  assert.ok(place.found.torso.s > 0.9, `몸통 배율 ${place.found.torso.s}`);
  assert.ok(off(analysis, place, 'torso', 100, 200) < 40, `몸통이 ${off(analysis, place, 'torso', 100, 200)}px 벗어남`);
});

test('기준 그림에서 찾기: 골반에서 먼 곳에 색이 더 잘 맞는 다리 닮은꼴이 있어도, 다리는 골반 가까이에서 찾는다', () => {
  // 틀린 예: 진짜 다리는 색이 어둡고, 머리 옆에 시트 색 그대로인 다리가 하나 더 있다.
  const { analysis, place } = placeOn((ref, a) => {
    shade(ref, SKIN, (_x, y) => y > 560);
    copyOf(ref, a.parts.get('leg_R')!.piece, 1, 430, 40);
  });
  assert.ok(off(analysis, place, 'leg_R', 100 - 305, -95) < 40, `앞쪽 다리가 ${off(analysis, place, 'leg_R', 100 - 305, -95)}px 벗어남`);
});

test('기준 그림에서 찾기: 긴 깃대처럼 가는 것이 머리 위로 솟아 인물 상자가 커져도, 몸통을 억지로 키우지 않는다', () => {
  // 틀린 예: 인물보다 훨씬 높이 솟은 가는 막대. 상자 키로 정한 아래 끝을 그대로 믿으면 몸통이 1.2배 넘게 커진다.
  const { analysis } = load({});
  const plain = drawPuppetReference({});
  const tall: Raster = { w: plain.w, h: plain.h + 550, data: new Uint8ClampedArray(plain.w * (plain.h + 550) * 4) };
  for (let i = 0; i < tall.w * tall.h; i++) tall.data.set(plain.data.subarray(0, 4), i * 4);
  tall.data.set(plain.data, 550 * plain.w * 4);
  for (let y = 10; y < 700; y++) for (let x = 300; x < 306; x++) tall.data.set([20, 20, 20, 255], (y * tall.w + x) * 4);
  const place = placeWithReference(analysis, prepareRef(tall), {});
  assert.ok(Math.abs(place.found.torso.s - 1) < 0.15, `몸통 배율 ${place.found.torso.s}`);
  assert.ok(off(analysis, place, 'torso', 100, 550) < 40);
});

test('기준 그림에서 찾기: 머리와 다리를 하나도 또렷이 찾지 못하면 견주지 못했다고 알리고, 찾으면 알리지 않는다', () => {
  // 틀린 예: 머리와 다리의 색이 시트와 아주 다른 기준 그림. 견줄 것이 없는데 조용히 넘어가면 바꿔 붙인 이름이 지나간다.
  const { place } = placeOn(ref => {
    for (let i = 0; i < ref.w * ref.h; i++) {
      const p = i * 4, y = Math.floor(i / ref.w);
      if ((y < 340 || y > 560) && !(ref.data[p] === 255 && ref.data[p + 1] === 0 && ref.data[p + 2] === 255)) ref.data.set([(i * 37) % 256, (i * 91) % 256, (i * 53) % 256, 255], p);
    }
  });
  assert.equal(Object.keys(place.refCentres).length, 0, JSON.stringify(place.matches));
  assert.equal(place.unseen, true);
  assert.equal(load({}).place.unseen, false);
});
