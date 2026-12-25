// 파츠마다 다른 배율로 그린 시트 (검사 기준표 가9): 살색 덩어리를 재는 부분.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { skinBlobs } from '../src/solve/proportion.js';
import { rgbToLab } from '../src/core/color.js';
import { newRaster, fillCircle } from '../src/core/raster.js';

test('가9 살색 덩어리: 떨어져 있는 살색을 따로 세고 넓은 것부터 준다', () => {
  const img = newRaster(100, 100, [255, 0, 255, 255]);
  fillCircle(img, 20, 20, 10, [248, 216, 184, 255]); fillCircle(img, 70, 70, 20, [248, 216, 184, 255]);
  const blobs = skinBlobs(img, () => true, rgbToLab(248, 216, 184));
  assert.equal(blobs.length, 2); assert.ok(blobs[0].n > blobs[1].n * 3); assert.ok(Math.abs(blobs[0].cx - 70) < 1 && Math.abs(blobs[1].cy - 20) < 1);
});
