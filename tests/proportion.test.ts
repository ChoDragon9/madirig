// 파츠마다 다른 배율로 그린 시트 (검사 기준표 가9): 살색 덩어리를 재는 부분.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blobAxes, mergedWithArm, skinBlobs } from '../src/solve/proportion.js';
import { rgbToLab } from '../src/core/color.js';
import { newRaster, fillCircle } from '../src/core/raster.js';

test('가9 살색 덩어리: 떨어져 있는 살색을 따로 세고 넓은 것부터 준다', () => {
  const img = newRaster(100, 100, [255, 0, 255, 255]);
  fillCircle(img, 20, 20, 10, [248, 216, 184, 255]); fillCircle(img, 70, 70, 20, [248, 216, 184, 255]);
  const blobs = skinBlobs(img, () => true, rgbToLab(248, 216, 184));
  assert.equal(blobs.length, 2); assert.ok(blobs[0].n > blobs[1].n * 3); assert.ok(Math.abs(blobs[0].cx - 70) < 1 && Math.abs(blobs[1].cy - 20) < 1);
});

test('가9 살색 덩어리 축: 기울어져 있어도 긴 축과 짧은 축이 같게 나온다', () => {
  const skin = rgbToLab(248, 216, 184), box = { x0: 0, y0: 0, x1: 200, y1: 200 };
  const bar = (dx: number, dy: number): { long: number; short: number } => {
    const img = newRaster(200, 200, [255, 0, 255, 255]);
    for (let t = -60; t <= 60; t++) fillCircle(img, 100 + dx * t, 100 + dy * t, 20, [248, 216, 184, 255]);
    return blobAxes(img, () => true, skin, box);
  };
  const up = bar(0, 1), tilted = bar(Math.SQRT1_2, Math.SQRT1_2);
  assert.ok(up.long > up.short * 2.5, `${up.long} ${up.short}`);
  assert.ok(Math.abs(tilted.long / up.long - 1) < 0.03 && Math.abs(tilted.short / up.short - 1) < 0.05, `${tilted.long} ${tilted.short}`);
});

test('가9 손 덩어리: 팔뚝까지 이어진 살색은 손으로 재지 않고, 손만 있거나 손목이 가려진 것은 잰다', () => {
  const hand = { long: 20, short: 10 };
  assert.equal(mergedWithArm({ long: 50, short: 10 }, hand), true);
  assert.equal(mergedWithArm({ long: 10, short: 5 }, hand), false);
  assert.equal(mergedWithArm({ long: 7, short: 5 }, hand), false);
});
