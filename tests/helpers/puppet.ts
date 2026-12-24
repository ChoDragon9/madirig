// 테스트용 가짜 파츠 시트를 그린다. 실제 그림 없이도 테스트가 돌게 하려는 것.
import { Raster, newRaster, fillCircle, strokeLine, RGBA } from '../../src/core/raster.js';

export const KEY: RGBA = [255, 0, 255, 255];
const INK: RGBA = [60, 40, 30, 255];
const SKIN: RGBA = [248, 216, 184, 255];
const SHIRT: RGBA = [70, 110, 200, 255];
const PANTS: RGBA = [40, 60, 120, 255];
const HAIR: RGBA = [40, 170, 160, 255];
const BOOT: RGBA = [150, 96, 60, 255];

export interface PuppetOptions {
  size?: number;
  /** 앞쪽 팔의 둥근 위쪽 끝을 잘라 낸다 (망가뜨린 입력). */
  cutArmTop?: boolean;
  /** 앞쪽 손의 손목을 가늘게 만든다 (폭이 안 맞는 입력). */
  thinWrist?: boolean;
  /** 앞쪽 손의 살색을 다르게 칠한다 (색이 안 맞는 입력). */
  offColorHand?: boolean;
  /** 소품을 하나 넣는다. */
  prop?: boolean;
  /** 손에 엄지를 그린다 (윤곽이 좌우 비대칭이 되어 오른손인지 왼손인지 눈 확인이 필요해진다). */
  thumbs?: boolean;
  /** 앞쪽 팔을 팔꿈치에서 굽혀 그린다. forward는 아래팔이 앞(화면 오른쪽)으로, backward는 등 쪽으로 꺾인 잘못된 팔. */
  bentArm?: 'forward' | 'backward';
}

export function drawPuppetSheet(opts: PuppetOptions = {}): Raster {
  const S = (opts.size ?? 1024) / 1024;
  const img = newRaster(Math.round(1024 * S), Math.round(1024 * S), KEY);
  const o = 4 * S;
  const cap = (x0: number, y0: number, x1: number, y1: number, w: number, c: RGBA) => strokeLine(img, x0 * S, y0 * S, x1 * S, y1 * S, w * S, c);
  const capO = (x0: number, y0: number, x1: number, y1: number, w: number) => strokeLine(img, x0 * S, y0 * S, x1 * S, y1 * S, w * S + o * 2, INK);
  const dot = (x: number, y: number, r: number, c: RGBA) => fillCircle(img, x * S, y * S, r * S, c);
  const dotO = (x: number, y: number, r: number) => fillCircle(img, x * S, y * S, r * S + o, INK);

  // 머리 (목 그루터기 포함)
  dotO(170, 150, 95); capO(170, 235, 170, 268, 44);
  dot(170, 150, 95, SKIN); cap(170, 235, 170, 268, 44, SKIN);
  dot(140, 150, 9, INK); dot(205, 150, 9, INK); cap(160, 195, 190, 195, 5, INK);
  // 앞머리, 뒷머리
  dotO(400, 130, 58); dotO(470, 130, 58); dot(400, 130, 58, HAIR); dot(470, 130, 58, HAIR);
  dotO(720, 150, 105); dot(720, 150, 105, HAIR);
  // 몸통: 목, 윗몸, 두 다리 구멍
  capO(170, 345, 170, 400, 44); capO(170, 450, 170, 560, 170); dotO(125, 600, 46); dotO(215, 600, 46);
  cap(170, 450, 170, 560, 170, SHIRT); dot(125, 600, 46, PANTS); dot(215, 600, 46, PANTS); cap(170, 345, 170, 400, 44, SKIN);
  // 팔 둘: 위쪽은 소매, 아래쪽은 살색
  for (const [x, first] of [[420, true], [560, false]] as Array<[number, boolean]>) {
    if (first && opts.bentArm) {
      const dx = opts.bentArm === 'forward' ? 46 : -46;
      capO(x, 410, x + 2, 510, 52); capO(x + 2, 510, x + 2 + dx, 615, 52);
      cap(x, 410, x + 2, 510, 52, SKIN); cap(x + 2, 510, x + 2 + dx, 615, 52, SKIN); cap(x, 410, x + 1, 490, 52, SHIRT);
    } else { capO(x, 410, x + 8, 610, 52); cap(x, 410, x + 8, 610, 52, SKIN); cap(x, 410, x + 3, 490, 52, SHIRT); }
    if (first && opts.cutArmTop) for (let yy = 370; yy < 418; yy++) strokeLine(img, (x - 40) * S, yy * S, (x + 40) * S, yy * S, 2 * S, KEY);
  }
  // 손 둘: 손목 그루터기와 주먹
  for (const [x, first] of [[740, true], [860, false]] as Array<[number, boolean]>) {
    const wristW = first && opts.thinWrist ? 22 : 36;
    // 살색이지만 톤이 다른 손 (AI가 파츠마다 살색을 조금씩 다르게 칠하는 경우).
    const skin: RGBA = first && opts.offColorHand ? [236, 196, 172, 255] : SKIN;
    capO(x, 420, x, 462, wristW); dotO(x, 492, 30);
    if (opts.thumbs) dotO(x + 30, 478, 13);
    dot(x, 492, 30, skin); cap(x, 420, x, 462, wristW, skin);
    if (opts.thumbs) dot(x + 30, 478, 13, skin);
    // 그루터기 끝은 평평하게
    for (let yy = 395; yy < 412; yy++) strokeLine(img, (x - 30) * S, yy * S, (x + 30) * S, yy * S, 2 * S, KEY);
  }
  // 다리 둘: 살색 다리와 장화
  for (const x of [430, 600]) {
    capO(x, 700, x, 925, 62); capO(x - 4, 952, x + 44, 962, 46);
    cap(x, 700, x, 925, 62, SKIN); cap(x - 4, 952, x + 44, 962, 46, BOOT); cap(x, 905, x, 940, 66, BOOT);
  }
  if (opts.prop) { capO(860, 700, 900, 940, 16); cap(860, 700, 900, 940, 16, BOOT); }
  return img;
}
