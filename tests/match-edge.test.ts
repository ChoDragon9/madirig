// 기준 그림에서 찾기(matchPart): 표본이 그림 밖으로 나가는 가장자리 자리에서도 값이 같아야 한다.
// 안쪽 자리는 가장자리를 다시 보지 않는 빠른 길로, 가장자리 자리는 표본마다 보는 길로 잰다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitSheet } from '../src/core/split.js';
import { matchPart, prepareRef, clearMatchCache } from '../src/core/refmatch.js';
import { Raster, newRaster, fillRect, fillCircle } from '../src/core/raster.js';

const shape = (img: Raster, x: number, y: number): void => {
  fillRect(img, x, y, 40, 90, [60, 90, 200, 255]); fillCircle(img, x + 20, y + 22, 13, [240, 200, 170, 255]); fillRect(img, x + 6, y + 60, 12, 24, [200, 40, 40, 255]);
};

test('찾기: 파츠가 기준 그림의 구석에 붙어 있어도 정해진 자리와 점수가 나온다', () => {
  const sheet = newRaster(120, 160, [0, 0, 0, 0]); shape(sheet, 30, 30);
  const piece = splitSheet(sheet).parts[0];
  // 기대값은 반복문을 빠르게 고치기 전(3cd50c4)의 코드로 잰 값이다.
  const cases: Array<[string, number, number, number[]]> = [
    ['왼쪽 위 구석', 0, 0, [0.9979351169780563, 1.0010475723793442, 0, -30.051854832777536, -30.093669142261135]],
    ['오른쪽 아래 구석', 60, 70, [0.995178292107017, 0.9997330914400001, 0, 30.013211973719997, 39.988634687719994]],
  ];
  for (const [name, x, y, want] of cases) {
    const img = newRaster(100, 160, [0, 0, 0, 0]); shape(img, x, y);
    clearMatchCache();
    const m = matchPart(piece, prepareRef(img), { scaleMin: 0.8, scaleMax: 1.25, rotations: [-15, 0, 15] });
    [m.score, m.scale, m.rot, m.xf.tx, m.xf.ty].forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-9, `${name} ${i}: ${v}`));
  }
});
