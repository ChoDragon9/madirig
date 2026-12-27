// 미리보기 프레임 줄이기: 비교 그림용으로 들고 있는 메모리를 줄인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thin, FrameSet } from '../src/render/preview.js';
import { newRaster } from '../src/core/raster.js';

test('thin: 두 장에 한 장만 남기고 표시 시간은 합쳐서 전체 길이가 같다', () => {
  const set: FrameSet = {
    frames: Array.from({ length: 5 }, () => newRaster(2, 2)),
    delays: [80, 80, 100, 100, 50],
    clipOf: ['idle', 'idle', 'walk', 'walk', 'walk'],
  };
  const out = thin(set, 2);
  assert.equal(out.frames.length, 3);
  assert.deepEqual(out.delays, [160, 200, 50]);
  assert.equal(out.delays.reduce((a, b) => a + b, 0), set.delays.reduce((a, b) => a + b, 0));
  assert.equal(out.frames[0], set.frames[0]);
  assert.equal(out.frames[1], set.frames[2]);
});
