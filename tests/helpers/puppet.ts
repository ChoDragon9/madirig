// 테스트용 가짜 파츠 시트와 가짜 기준 그림(조립된 전신 그림)을 그린다. 실제 그림 없이도 테스트가 돌게 하려는 것.
import { Raster, newRaster, fillCircle, fillRect, strokeLine, RGBA, mirrorRaster, resample } from '../../src/core/raster.js';

export const KEY: RGBA = [255, 0, 255, 255];
const INK: RGBA = [60, 40, 30, 255];
export const SKIN: RGBA = [248, 216, 184, 255];
export const SHIRT: RGBA = [70, 110, 200, 255];
const PANTS: RGBA = [40, 60, 120, 255];
const HAIR: RGBA = [40, 170, 160, 255];
const BOOT: RGBA = [150, 96, 60, 255];
const GOLD: RGBA = [236, 190, 40, 255];
const EAR: RGBA = [150, 80, 60, 255];
const RED: RGBA = [200, 60, 50, 255];
const WHITE_CLOTH: RGBA = [252, 252, 250, 255];
const STICK: RGBA = [120, 60, 160, 255];
// 베이지색 코트의 색. 색상과 채도는 살색 범위 안이지만 붉은 기가 거의 없다.
const CREAM: RGBA = [224, 216, 200, 255];

/** 인형의 눈 확인 질문에 모두 "괜찮다"고 답한 것. 답하지 않은 질문이 있으면 합격이 아니라 확인 필요(종료 코드 5)다. */
export const SEEN = { hair: 'ok', view: 'ok', place_hair_back: 'ok' } as const;

/** 파츠 이름. 시트에서 왼쪽에 그린 팔, 손, 다리가 앞쪽(R)이다. */
export type PuppetPart = 'head' | 'hair_front' | 'hair_back' | 'torso' | 'head_torso' | 'arm_R' | 'arm_L' | 'hand_R' | 'hand_L' | 'leg_R' | 'leg_L' | 'upper_arm_R' | 'upper_arm_L' | 'forearm_R' | 'forearm_L' | 'thigh_R' | 'thigh_L' | 'shin_R' | 'shin_L' | 'foot_R' | 'foot_L' | 'prop' | 'hat';

export interface PuppetOptions {
  size?: number;
  /** 크게(2048) 그린 뒤 이 크기로 줄인다 (run 도우미에서만). 처음부터 작게 그리는 size와 달리 같은 그림의 크기만 다르다. */
  shrinkTo?: number;
  /** 앞쪽 팔의 둥근 위쪽 끝을 잘라 낸다 (망가뜨린 입력). */
  cutArmTop?: boolean;
  /** 앞쪽 손의 손목을 가늘게 만든다 (폭이 안 맞는 입력). */
  thinWrist?: boolean;
  /** 앞쪽 손의 살색을 다르게 칠한다 (색이 안 맞는 입력). */
  offColorHand?: boolean;
  /** 소품(막대)을 하나 넣는다. 기준 그림에서는 앞쪽 손에 쥐고 있다. */
  prop?: boolean;
  /** 손에 엄지를 그린다 (윤곽이 좌우 비대칭이 되어 오른손인지 왼손인지 눈 확인이 필요해진다). */
  thumbs?: boolean;
  /** 앞쪽 팔을 팔꿈치에서 굽혀 그린다. forward는 아래팔이 앞(화면 오른쪽)으로, backward는 등 쪽으로 꺾인 잘못된 팔. */
  /** backward는 23.7도(불합격), slight_backward는 15.9도(경고) 거꾸로 꺾인 팔. */
  bentArm?: 'forward' | 'backward' | 'slight_backward';
  /**
   * 좌우를 가릴 수 있는 무늬를 그린다: 몸통의 비스듬한 띠, 머리의 귀, 팔 소매의 한쪽 줄.
   * 무늬가 없으면 이 인형의 머리, 몸통, 팔은 좌우가 거의 같아서 뒤집혀도 그림으로는 알 수 없다.
   */
  marks?: boolean;
  /** 모자를 하나 넣는다. 기준 그림에서는 머리에 쓰고 있다. */
  hat?: boolean;
  /** 시트에서 좌우로 뒤집어 그릴 파츠 (망가뜨린 입력). 기준 그림은 바르게 그린다. */
  mirror?: PuppetPart[];
  /** 앞쪽 팔을 손목 쪽이 가는 팔로 그린다. */
  taperedArm?: boolean;
  /** 시트에 그리지 않을 파츠 (부위가 빠진 시트). 기준 그림에도 그리지 않는다. */
  omit?: PuppetPart[];
  /** 앞쪽 팔을 손목 쪽이 가는 팔로 그리고, 시트에서 위아래를 뒤바꿔 놓는다 (어깨 쪽 끝이 아래로 간 망가뜨린 입력). */
  upsideDownArm?: boolean;
  /** 두 팔을 어깨부터 손목까지 천 소매로 그린다. 소매 끝은 손목보다 1.4배 넓다 (맞는 그림). */
  sleeves?: boolean;
  /** sleeves와 같이 쓴다. 소매 끝 아래로 손목 살 그루터기가 조금 나와 있다 (맞는 그림). */
  stub?: boolean;
  /** 두 손을 손목 그루터기가 긴 가는 손으로 그린다 (긴 쪽이 폭의 3배쯤인 맞는 손). */
  slimHands?: boolean;
  /** 팔을 하나 더 그린다 (팔이 셋인 시트). 뒤쪽 팔과 같은 그림을 시트의 빈 곳에 놓는다. 기준 그림에는 없다. */
  extraArm?: boolean;
  /** 몸통, 두 팔, 두 다리를 크림색 옷으로 덮는다. 살은 얼굴과 두 손에만 남는다 (맞는 그림: 긴 소매와 긴 바지). */
  creamClothes?: boolean;
  /** 뒤쪽 팔의 소매를 빨갛게 칠한다 (두 팔이 서로 다른 그림이라 앞뒤를 가릴 수 있다). 기준 그림도 같다. */
  redFarArm?: boolean;
  /** 시트에서 두 팔의 자리를 서로 바꿔 그린다 (망가뜨린 입력: 왼쪽 그림이 R이 되므로 두 이름이 바뀐다). 기준 그림은 바르다. */
  swapArms?: boolean;
  /**
   * 두 다리를 긴 바지와 신발로 그린다 (맞는 그림). 앞쪽 신발은 옆을, 뒤쪽 신발은 거의 앞을 보고, 뒤쪽 바지는 종아리에서 잘록하다가 바짓단이 벌어진다.
   * 신발의 높이는 두 다리가 같은데, 뒤쪽 다리에서는 바지의 잘록한 곳을 발목으로 찾게 된다.
   */
  trousers?: boolean;
  /** 두 손만 시트에 이 배율로 그린다 (기준 그림은 그대로). 파츠마다 배율이 다른 시트. */
  sheetHandScale?: number;
  /** 앞쪽 손(R)만 시트에 이 배율로 그린다. */
  sheetFrontHandScale?: number;
  /** 두 소매를 손목까지 거의 흰 천으로 그린다. 흰 배경에서는 소매 색이 배경색과 구별되지 않는다 (맞는 그림). */
  whiteSleeves?: boolean;
  /** 시트와 기준 그림의 배경. 안 주면 단색 자홍. white는 순백, gradient는 구석에서 구석으로 밝아지는 초록, checker는 그림으로 박힌 투명 무늬. */
  background?: 'white' | 'gradient' | 'checker';
  /** 머리만 시트에 이 배율로 그린다 (기준 그림은 그대로). 목 아래 끝은 제자리에 둔다. */
  sheetHeadScale?: number;
  /** 시트의 이 파츠들 가장자리에 배경색으로 물든 테를 남긴다 (망가뜨린 입력, 가10). 기준 그림은 깨끗하다. */
  keyFringe?: PuppetPart[];
  /** 앞쪽 팔의 팔꿈치 둘레에 폭 전체를 가로지르는 선을 긋는다 (망가뜨린 입력, 다8). 기준 그림에는 없다. */
  elbowLine?: boolean;
  /** 반바지 밑단을 이만큼 더 길게 그린다 (1024 기준 px). 기준 그림도 같다 (맞는 그림: 원래 긴 바지). */
  pants?: number;
  /** 시트에서만 반바지 밑단을 이만큼 더 길게(음수면 짧게) 그린다 (망가뜨린 입력, 나18). */
  sheetPants?: number;
  /** 시트에서만 두 팔의 손목 쪽을 이만큼 더 길게(음수면 짧게) 그린다 (망가뜨린 입력, 나18). */
  sheetArm?: number;
  /** 시트에서만 두 다리의 위쪽을 이만큼 잘라 짧게 그린다 (망가뜨린 입력, 나18: 기준 그림의 자리에 붙이면 옷과 떨어진다). */
  sheetLegCut?: number;
  /** 머리와 몸통을 한 파츠(head_torso)로 그린다. head와 torso는 따로 그리지 않는다. 목 경계는 상자 위쪽부터 약 0.38 비율이다. */
  headTorso?: boolean;
  /** 팔·다리를 구간 파츠(위팔·아래팔·허벅지·정강이·발)로 나눠 그린다. 기준 그림은 통째 팔다리로 그린다. */
  segments?: boolean;
}

/** 기준 그림에만 쓰는 선택지. */
export interface PuppetRefOptions {
  /** 앞쪽 손을 그리지 않는다 (기준 그림에서 손이 가려진 경우). */
  hideNearHand?: boolean;
  /** 두 손을 다 그리지 않는다. */
  hideHands?: boolean;
  /** 두 손을 이 배율로 그린다 (손목 끝은 제자리). */
  handScale?: number;
  /** 소품을 그리지 않는다 (기준 그림에 없는 소품). */
  noProp?: boolean;
  /** 소품을 몸에서 멀리 떨어뜨려 그린다 (어디에 붙는지 알 수 없는 경우). */
  floatingProp?: boolean;
  /** 기준 그림 전체를 좌우로 뒤집는다 (시트와 반대쪽을 보는 기준 그림). */
  mirrored?: boolean;
  /** 뒤쪽 팔도 몸통 앞에 그린다 (두 팔이 모두 앞에 있는 맞는 자세). */
  farArmInFront?: boolean;
  /** 기준 그림에서만 좌우를 뒤집어 그릴 파츠 (틀린 기준 그림: 앞쪽 손을 뒤집으면 왼손이 둘이 된다). */
  mirror?: PuppetPart[];
  /** 기준 그림의 앞쪽 팔을 팔꿈치에서 굽혀 그린다. backward는 거꾸로 꺾인 틀린 기준 그림. */
  bentArm?: 'forward' | 'backward';
  /** 파츠를 기준 그림의 다른 자리에 그린다: 몸통의 시트 자리를 기준으로 옮길 거리 (1024 기준 px). 예: 손을 모자 옆으로 든 자세. */
  at?: Partial<Record<PuppetPart, [number, number]>>;
}

/** 파츠 하나만 시트 자리에 그린 그림 (배경은 KEY). */
function drawPart(name: PuppetPart, opts: PuppetOptions, S: number, W: number, H: number): Raster {
  const img = newRaster(W, H, KEY);
  const o = 4 * S;
  const cap = (x0: number, y0: number, x1: number, y1: number, w: number, c: RGBA) => strokeLine(img, x0 * S, y0 * S, x1 * S, y1 * S, w * S, c);
  const capO = (x0: number, y0: number, x1: number, y1: number, w: number) => strokeLine(img, x0 * S, y0 * S, x1 * S, y1 * S, w * S + o * 2, INK);
  const dot = (x: number, y: number, r: number, c: RGBA) => fillCircle(img, x * S, y * S, r * S, c);
  const dotO = (x: number, y: number, r: number) => fillCircle(img, x * S, y * S, r * S + o, INK);
  const first = name.endsWith('_R');

  if (name === 'head') {
    // 머리 (목 그루터기 포함)
    dotO(170, 150, 95); capO(170, 235, 170, 268, 44);
    dot(170, 150, 95, SKIN); cap(170, 235, 170, 268, 44, SKIN);
    dot(140, 150, 9, INK); dot(205, 150, 9, INK); cap(160, 195, 190, 195, 5, INK);
    if (opts.marks) dot(105, 160, 26, EAR);
  } else if (name === 'hair_front') {
    dotO(400, 130, 58); dotO(470, 130, 58); dot(400, 130, 58, HAIR); dot(470, 130, 58, HAIR);
  } else if (name === 'hair_back') {
    dotO(720, 150, 105); dot(720, 150, 105, HAIR);
  } else if (name === 'head_torso') {
    // 머리+몸통 합본: 머리와 몸통이 목으로 이어진 한 조각. 기준 그림에서는 머리가 몸통에 붙은 자리(아래로 110)에 온다.
    const dy = opts.headTorso && (opts as { refHeadTorso?: boolean }).refHeadTorso ? 110 : 0;
    capO(170, 345, 170, 400, 44); capO(170, 450, 170, 560, 170); dotO(125, 600, 46); dotO(215, 600, 46);
    cap(170, 450, 170, 560, 170, SHIRT); dot(125, 600, 46, PANTS); dot(215, 600, 46, PANTS);
    cap(170, 235 + dy, 170, 400, 44, SKIN);
    dotO(170, 150 + dy, 95); dot(170, 150 + dy, 95, SKIN);
    dot(140, 150 + dy, 9, INK); dot(205, 150 + dy, 9, INK); cap(160, 195 + dy, 190, 195 + dy, 5, INK);
    if (opts.marks) { dot(105, 160 + dy, 26, EAR); cap(118, 428, 222, 532, 30, GOLD); }
  } else if (name === 'torso') {
    // 몸통: 목, 윗몸, 두 다리 구멍
    capO(170, 345, 170, 400, 44); capO(170, 450, 170, 560, 170); dotO(125, 600, 46); dotO(215, 600, 46);
    cap(170, 450, 170, 560, 170, opts.creamClothes ? CREAM : SHIRT); dot(125, 600, 46, opts.creamClothes ? CREAM : PANTS); dot(215, 600, 46, opts.creamClothes ? CREAM : PANTS);
    const longer = (opts.pants ?? 0) + (opts.sheetPants ?? 0);
    if (longer) { for (const x of [125, 215]) capO(x, 600, x, 600 + longer, 92); for (const x of [125, 215]) cap(x, 600, x, 600 + longer, 92, PANTS); cap(170, 450, 170, 560, 170, SHIRT); cap(170, 345, 170, 400, 44, SKIN); }
    cap(170, 345, 170, 400, 44, opts.creamClothes ? CREAM : SKIN);
    if (opts.marks) cap(118, 428, 222, 532, 30, GOLD);
  } else if (name === 'arm_R' || name === 'arm_L') {
    // 팔: 위쪽은 소매, 아래쪽은 살색
    const x = first ? 420 : 560, end = 610 + (opts.sheetArm ?? 0);
    if (first && (opts.taperedArm || opts.upsideDownArm)) {
      // 어깨 쪽은 굵고 손목 쪽은 가는 팔.
      capO(x, 410, x + 4, 510, 52); capO(x + 4, 510, x + 8, 610, 30);
      cap(x, 410, x + 4, 510, 52, SKIN); cap(x + 4, 510, x + 8, 610, 30, SKIN); cap(x, 410, x + 3, 490, 52, SHIRT);
    } else if (first && opts.bentArm) {
      const dx = opts.bentArm === 'forward' ? 46 : opts.bentArm === 'slight_backward' ? -30 : -46;
      capO(x, 410, x + 2, 510, 52); capO(x + 2, 510, x + 2 + dx, 615, 52);
      cap(x, 410, x + 2, 510, 52, SKIN); cap(x + 2, 510, x + 2 + dx, 615, 52, SKIN); cap(x, 410, x + 1, 490, 52, SHIRT);
    } else if (opts.sleeves && opts.stub) {
      capO(x + 8, 581, x + 8.6, 607, 34); cap(x + 8, 581, x + 8.6, 607, 34, SKIN);
      capO(x, 410, x + 8, 580, 60); cap(x, 410, x + 8, 580, 60, SHIRT);
    } else if (opts.creamClothes) { capO(x, 410, x + 8, 610, 52); cap(x, 410, x + 8, 610, 52, CREAM); }
    else { capO(x, 410, x + 8, end, 52); cap(x, 410, x + 8, end, 52, opts.whiteSleeves ? WHITE_CLOTH : opts.sleeves ? SHIRT : SKIN); cap(x, 410, x + 3, 490, 52, opts.whiteSleeves ? WHITE_CLOTH : SHIRT); }
    if (!first && opts.redFarArm) cap(x, 410, x + 3, 490, 52, RED);
    if (opts.marks) cap(x - 14, 425, x - 9, 585, 10, GOLD);
    if (first && opts.elbowLine) cap(x - 20, 530, x + 28, 530, 5, INK);
    if (first && opts.cutArmTop) for (let yy = 370; yy < 418; yy++) strokeLine(img, (x - 40) * S, yy * S, (x + 40) * S, yy * S, 2 * S, KEY);
  } else if ((name === 'hand_R' || name === 'hand_L') && opts.slimHands) {
    const x = first ? 740 : 860;
    capO(x, 375, x, 462, 30); dotO(x, 492, 22); dot(x, 492, 22, SKIN); cap(x, 375, x, 462, 30, SKIN);
    for (let yy = 345; yy < 368; yy++) strokeLine(img, (x - 30) * S, yy * S, (x + 30) * S, yy * S, 2 * S, KEY);
  } else if (name === 'hand_R' || name === 'hand_L') {
    // 손: 손목 그루터기와 주먹
    const x = first ? 740 : 860;
    const wristW = first && opts.thinWrist ? 22 : 36;
    // 살색이지만 톤이 다른 손 (AI가 파츠마다 살색을 조금씩 다르게 칠하는 경우).
    const skin: RGBA = first && opts.offColorHand ? [236, 196, 172, 255] : SKIN;
    capO(x, 420, x, 462, wristW); dotO(x, 492, 30);
    if (opts.thumbs) dotO(x + 30, 478, 13);
    dot(x, 492, 30, skin); cap(x, 420, x, 462, wristW, skin);
    if (opts.thumbs) dot(x + 30, 478, 13, skin);
    // 그루터기 끝은 평평하게
    for (let yy = 395; yy < 412; yy++) strokeLine(img, (x - 30) * S, yy * S, (x + 30) * S, yy * S, 2 * S, KEY);
  } else if ((name === 'leg_R' || name === 'leg_L') && opts.trousers) {
    const x = first ? 430 : 600, y0 = 665, len = 320, k = len / 600, hem = 0.86, pinch = first ? 34 : 25, flare = first ? 9 : 25, toe = first ? 85 : 20;
    const mix = (a: number, b: number, t: number): number => a + (b - a) * Math.max(0, Math.min(1, t));
    for (let y = 0; y < len * S; y++) {
      const t = y / (len * S), d = 54 - t * 600, e = (t - hem) / (0.95 - hem);
      const half = t < 0.09 ? Math.sqrt(Math.max(1, 54 * 54 - d * d)) : t < 0.72 ? mix(54, pinch, (t - 0.09) / 0.63) : mix(pinch, pinch + flare, (t - 0.72) / (hem - 0.72));
      const back = t < hem ? half : pinch + 3, front = t < hem ? half : pinch + 4 + toe * Math.min(1, e * e);
      fillRect(img, Math.round((x - back * k) * S), Math.round(y0 * S) + y, Math.round((back + front) * k * S), 1, t < hem ? PANTS : BOOT);
    }
  } else if (name === 'leg_R' || name === 'leg_L') {
    // 다리: 살색 다리와 장화
    const x = first ? 430 : 600, top = 700 + (opts.sheetLegCut ?? 0);
    capO(x, top, x, 925, 62); capO(x - 4, 952, x + 44, 962, 46);
    cap(x, top, x, 925, 62, opts.creamClothes ? CREAM : SKIN); cap(x - 4, 952, x + 44, 962, 46, BOOT); cap(x, 905, x, 940, 66, BOOT);
  } else if (name === 'upper_arm_R' || name === 'upper_arm_L' || name === 'forearm_R' || name === 'forearm_L') {
    // 구간 팔: 위팔은 소매, 아래팔은 살색. 칸을 나눠 따로 놓는다.
    const upper = name.startsWith('upper');
    const x = upper ? (first ? 380 : 560) : (first ? 465 : 645);
    const y0 = upper ? 410 : 505, y1 = upper ? 515 : 610;
    capO(x, y0, x + 4, y1, 52); cap(x, y0, x + 4, y1, 52, upper ? SHIRT : SKIN);
    if (opts.marks) cap(x - 14, y0 + 15, x - 10, y1 - 15, 10, GOLD);
  } else if (name === 'thigh_R' || name === 'thigh_L' || name === 'shin_R' || name === 'shin_L' || name === 'foot_R' || name === 'foot_L') {
    // 구간 다리: 허벅지·정강이는 살색, 발은 장화. 발끝은 앞(오른쪽).
    if (name.startsWith('thigh')) { const x = first ? 380 : 600; capO(x, 705, x, 805, 62); cap(x, 705, x, 805, 62, SKIN); }
    else if (name.startsWith('shin')) { const x = first ? 480 : 700; capO(x, 705, x, 815, 56); cap(x, 705, x, 815, 56, SKIN); cap(x, 790, x, 825, 60, BOOT); }
    else { const x = first ? 380 : 600; capO(x - 4, 900, x + 44, 910, 46); cap(x - 4, 900, x + 44, 910, 46, BOOT); }
  } else if (name === 'prop') {
    // 장화와 같은 색이면 기준 그림에서 장화 위에 얹혀 찾아지므로 다른 색으로 칠한다.
    // 길게 그린다: 기준 그림에서 주먹에 가려지는 몫이 작아야 소품을 찾을 수 있다.
    capO(850, 560, 905, 985, 16); cap(850, 560, 905, 985, 16, STICK);
  } else if (name === 'hat') {
    // 모자: 둥근 윗부분과 챙
    dotO(190, 800, 78); capO(100, 850, 280, 850, 30);
    dot(190, 800, 78, RED); cap(100, 850, 280, 850, 30, RED);
    // 챙 아래는 평평하게
    for (let yy = 868; yy < 900; yy++) strokeLine(img, 70 * S, yy * S, 310 * S, yy * S, 2 * S, KEY);
  }
  return img;
}

const isKey = (r: Raster, i: number): boolean => r.data[i] === KEY[0] && r.data[i + 1] === KEY[1] && r.data[i + 2] === KEY[2];

/** 그려진 곳의 상자 안에서 좌우(또는 위아래까지)를 뒤집는다. */
function flipInPlace(r: Raster, vertical: boolean): void {
  let x0 = r.w, x1 = -1, y0 = r.h, y1 = -1;
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (!isKey(r, (y * r.w + x) * 4)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return;
  const src = new Uint8ClampedArray(r.data);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const sx = x0 + x1 - x, sy = vertical ? y0 + y1 - y : y;
    const d = (y * r.w + x) * 4, s = (sy * r.w + sx) * 4;
    r.data[d] = src[s]; r.data[d + 1] = src[s + 1]; r.data[d + 2] = src[s + 2]; r.data[d + 3] = src[s + 3];
  }
}

/** 그려진 곳의 가장자리 d px를 배경색이 섞인 색으로 칠한다. */
function dirtyEdge(r: Raster, d: number): void {
  const src: Raster = { w: r.w, h: r.h, data: new Uint8ClampedArray(r.data) };
  for (let y = d; y < r.h - d; y++) for (let x = d; x < r.w - d; x++) {
    const i = (y * r.w + x) * 4; if (isKey(src, i)) continue;
    let near = false; for (let dy = -d; dy <= d && !near; dy++) for (let dx = -d; dx <= d && !near; dx++) near = dx * dx + dy * dy <= d * d && isKey(src, i + (dy * r.w + dx) * 4);
    if (near) { r.data[i] = 205; r.data[i + 1] = 50; r.data[i + 2] = 200; }
  }
}

/** 파츠 그림을 (dx, dy)만큼 옮겨 덧그린다. KEY 색은 비치는 곳이다. */
function stamp(dst: Raster, part: Raster, dx: number, dy: number): void {
  for (let y = 0; y < part.h; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= dst.h) continue;
    for (let x = 0; x < part.w; x++) {
      const s = (y * part.w + x) * 4;
      if (isKey(part, s)) continue;
      const tx = x + dx;
      if (tx < 0 || tx >= dst.w) continue;
      const d = (ty * dst.w + tx) * 4;
      dst.data[d] = part.data[s]; dst.data[d + 1] = part.data[s + 1]; dst.data[d + 2] = part.data[s + 2]; dst.data[d + 3] = 255;
    }
  }
}

/**
 * 자홍 배경을 다른 배경으로 바꾼다. 가장자리에서 배경과 섞인 색은 외곽선(또는 살)과 자홍이 섞인 만큼을 되짚어 새 배경과 다시 섞는다.
 */
function changeBackground(img: Raster, kind: PuppetOptions['background']): Raster {
  if (!kind) return img;
  const { w, h, data } = img;
  const bg = (x: number, y: number): [number, number, number] => {
    if (kind === 'white') return [255, 255, 255];
    if (kind === 'checker') return ((x >> 4) + (y >> 4)) % 2 ? [255, 255, 255] : [190, 190, 190];
    const t = (x / w + y / h) / 2; return [Math.round(200 * t), Math.round(110 + 145 * t), Math.round(180 * t)];
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, b = bg(x, y);
    for (const c of [INK, SKIN]) {
      const v = [0, 1, 2].map(k => c[k] - KEY[k]), d = [0, 1, 2].map(k => data[i + k] - KEY[k]);
      const a = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / (v[0] ** 2 + v[1] ** 2 + v[2] ** 2);
      if (a >= 0.999 || a < 0 || [0, 1, 2].some(k => Math.abs(d[k] - v[k] * a) > 4)) continue;
      for (let k = 0; k < 3; k++) data[i + k] = c[k] * a + b[k] * (1 - a);
      break;
    }
  }
  return img;
}

function partList(opts: PuppetOptions): PuppetPart[] {
  const limbs: PuppetPart[] = opts.segments
    ? ['upper_arm_R', 'upper_arm_L', 'forearm_R', 'forearm_L', 'hand_R', 'hand_L', 'thigh_R', 'thigh_L', 'shin_R', 'shin_L', 'foot_R', 'foot_L']
    : ['arm_R', 'arm_L', 'hand_R', 'hand_L', 'leg_R', 'leg_L'];
  const list: PuppetPart[] = opts.headTorso
    ? ['head_torso', 'hair_front', 'hair_back', ...limbs]
    : ['head', 'hair_front', 'hair_back', 'torso', ...limbs];
  if (opts.prop) list.push('prop');
  if (opts.hat) list.push('hat');
  return list.filter(n => !opts.omit?.includes(n));
}

export function drawPuppetSheet(opts: PuppetOptions = {}): Raster {
  const S = (opts.size ?? 1024) / 1024;
  const W = Math.round(1024 * S), H = Math.round(1024 * S);
  const img = newRaster(W, H, KEY);
  for (const name of partList(opts)) {
    // 배율을 바꿔 그릴 때는 붙는 쪽 끝(손목, 목 아래)이 제자리에 있게 한다.
    const k = name === 'hand_R' && opts.sheetFrontHandScale ? opts.sheetFrontHandScale : /^hand_/.test(name) ? opts.sheetHandScale ?? 1 : name === 'head' ? opts.sheetHeadScale ?? 1 : 1;
    if (k !== 1) {
      const [ax, ay] = name === 'head' ? [170, 290] : [name === 'hand_R' ? 740 : 860, 412];
      stamp(img, drawPart(name, opts, S * k, Math.ceil(W * Math.max(1, k)), Math.ceil(H * Math.max(1, k))), Math.round(ax * (1 - k) * S), Math.round(ay * (1 - k) * S));
      continue;
    }
    const part = drawPart(name, opts, S, W, H);
    if (name === 'arm_R' && opts.upsideDownArm) flipInPlace(part, true);
    if (opts.mirror?.includes(name)) flipInPlace(part, false);
    // 두 팔은 시트에서 140 떨어져 있다.
    const to = opts.swapArms && /^arm_/.test(name) ? (name === 'arm_R' ? 140 : -140) : 0;
    if (opts.keyFringe?.includes(name)) dirtyEdge(part, Math.round(7 * S));
    // 길게 그린 팔은 아래의 다리와 닿지 않게 그만큼 올려 놓는다.
    stamp(img, part, Math.round(to * S), /^arm_/.test(name) ? -Math.round(Math.max(0, opts.sheetArm ?? 0) * S) : 0);
  }
  // 세 번째 팔: 손 아래, 뒤쪽 다리 오른쪽의 빈 곳.
  if (opts.extraArm) stamp(img, drawPart('arm_L', opts, S, W, H), Math.round(290 * S), Math.round(300 * S));
  return changeBackground(img, opts.background);
}

/**
 * 조립된 전신 그림. 시트의 파츠를 그대로 가져다 몸에 붙여 그린다 (오른쪽을 보는 모습, 팔을 몸 옆으로 내린 자세).
 * 두 손은 다리 옆에 둔다. 맨다리 위에 놓인 살색 손은 다리의 살색과 구별되지 않아, 도구가 손 자리를 믿지 않는다.
 * 뒤에서 앞으로: 뒷머리, 뒤쪽 팔과 손, 다리, 몸통, 머리, 앞머리, 모자, 앞쪽 팔, 소품(막대), 앞쪽 손.
 * 시트를 망가뜨리는 선택지(mirror, upsideDownArm, cutArmTop, thinWrist, offColorHand, bentArm)는 따르지 않는다. 기준 그림은 바른 그림이다.
 */
export function drawPuppetReference(opts: PuppetOptions = {}, ref: PuppetRefOptions = {}): Raster {
  const S = (opts.size ?? 1024) / 1024;
  const W = Math.round(1024 * S), H = Math.round(1024 * S);
  const clean: PuppetOptions = { size: opts.size, headTorso: opts.headTorso, omit: opts.omit, prop: opts.prop, thumbs: opts.thumbs, marks: opts.marks, hat: opts.hat, sleeves: opts.sleeves, creamClothes: opts.creamClothes, trousers: opts.trousers, whiteSleeves: opts.whiteSleeves, redFarArm: opts.redFarArm, pants: opts.pants, taperedArm: opts.taperedArm || opts.upsideDownArm };
  if (ref.bentArm) clean.bentArm = ref.bentArm;
  const img = newRaster(Math.round(560 * S), Math.round(980 * S), KEY);
  // 몸통의 시트 자리를 기준으로, 파츠마다 옮길 거리 (1024 기준 px). 가로로 100만큼 밀어 둘레에 여백을 둔다.
  const OX = 100;
  const at: Record<PuppetPart, [number, number]> = {
    hair_back: [-555, 105], arm_L: [-290, 30], hand_L: [-582, 215], leg_L: [-385, -95], leg_R: [-305, -95], torso: [0, 0], head_torso: [0, 0],
    head: [0, 110], hair_front: [-265, 55], hat: [-20, -650], prop: ref.floatingProp ? [-477, -23] : [-794, -23], arm_R: [-350, 30], hand_R: [-662, 215], upper_arm_R: [0, 0], upper_arm_L: [0, 0], forearm_R: [0, 0], forearm_L: [0, 0], thigh_R: [0, 0], thigh_L: [0, 0], shin_R: [0, 0], shin_L: [0, 0], foot_R: [0, 0], foot_L: [0, 0],
    ...(ref.at ?? {}),
  };
  const order: PuppetPart[] = ['hair_back', 'arm_L', 'hand_L', 'leg_L', 'leg_R', 'torso', 'head_torso', 'head', 'hair_front', 'hat', 'arm_R', 'prop', 'hand_R'];
  if (ref.farArmInFront) order.splice(order.indexOf('arm_R'), 0, ...order.splice(order.indexOf('arm_L'), 1));
  const have = partList(clean);
  for (const name of order) {
    if (!have.includes(name)) continue;
    if (name === 'hand_R' && ref.hideNearHand || /^hand_/.test(name) && ref.hideHands) continue;
    if (name === 'prop' && ref.noProp) continue;
    const [dx, dy] = at[name], k = /^hand_/.test(name) ? ref.handScale ?? 1 : 1;
    // 손을 줄여 그릴 때는 손목 끝(시트의 740 또는 860, 412)이 제자리에 있게 한다.
    if (k !== 1) { const hx = name === 'hand_R' ? 740 : 860; stamp(img, drawPart(name, clean, S * k, W, H), Math.round((dx + OX + hx * (1 - k)) * S), Math.round((dy + 412 * (1 - k)) * S)); continue; }
    const part = drawPart(name, name === 'head_torso' ? { ...clean, refHeadTorso: true } as PuppetOptions : clean, S, W, H);
    if (ref.mirror?.includes(name)) flipInPlace(part, false);
    stamp(img, part, Math.round((dx + OX) * S), Math.round(dy * S));
  }
  changeBackground(img, opts.background);
  return ref.mirrored ? mirrorRaster(img) : img;
}

/**
 * 같은 그림을 크기만 바꾼 시트와 기준 그림. 크게(2048) 한 번 그린 것을 줄인다: 처음부터 작게 그리면(size) 번진 가장자리가 늘 1px이라 같은 그림이 아니다.
 */
export function puppetAt(opts: PuppetOptions, size: number, ref: PuppetRefOptions = {}): { sheet: Raster; ref: Raster } {
  const k = 2048 / size, small = (r: Raster): Raster => (k === 1 ? r : resample(r, k, Math.round(r.w / k), Math.round(r.h / k)));
  return { sheet: small(drawPuppetSheet({ ...opts, size: 2048 })), ref: small(drawPuppetReference({ ...opts, size: 2048 }, ref)) };
}
