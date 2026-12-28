// 손 파츠가 오른손인지 왼손인지를 비전 모델로 가린다 (AI 비서가 그림을 보지 않고).
// 모델: MediaPipe 손 랜드마크 모델 (models/hand_landmark_full.tflite, Apache-2.0).
// 이 모델은 손 사진 한 장에서 관절 21개의 자리와 함께 "손이 맞는지", "어느 쪽 손인지"를 낸다.
// 손등과 손바닥은 윤곽이 같아서 윤곽만으로는 가릴 수 없는데, 이 모델은 안쪽 그림(손금, 손마디, 엄지가 겹친 모양)까지 본다.
//
// 쓰는 법: 손목이 아래로 가게 돌린 손 그림을 224px 정사각에 얹어 모델에 넣는다.
// 크기와 배경색을 바꿔 가며 여러 번 넣고, 좌우를 뒤집은 그림도 넣는다.
// 뒤집으면 반대쪽 손이 되어야 하므로, 원본과 뒤집은 그림의 답이 서로 반대로 또렷이 갈릴 때만 판정한다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Raster } from '../core/raster.js';
import { TfliteModel } from './tflite.js';

export type HandSide = 'right' | 'left';

export interface HandSideResult {
  /** 판정. 또렷하지 않으면 null. */
  side: HandSide | null;
  /** -0.5(왼손)에서 +0.5(오른손) 사이. 원본 점수와 뒤집은 그림 점수의 차이의 절반. */
  score: number;
  /** 모델이 이 그림을 손으로 알아본 정도 (0에서 1). 원본과 뒤집은 그림 가운데 낮은 쪽. */
  presence: number;
  /** 손가락을 위로 세운 그림에서 모델이 본 엄지의 쪽. */
  thumb: 'left' | 'right' | null;
  /** 판정하지 못한 까닭. */
  why: string;
}

/** 판정 기준: 점수 차이의 절반이 이 값 이상, 손으로 알아본 정도가 이 값 이상. */
export const SIDE_MARGIN = 0.3;
export const SIDE_PRESENCE = 0.5;

/** 넣어 볼 그림들: [손이 정사각을 채우는 비율, 배경 밝기]. */
const VARIANTS: Array<[number, number]> = [[0.78, 128], [0.78, 245], [0.92, 128], [0.92, 40]];

let cached: TfliteModel | null = null;
export function modelPath(): string {
  // dist/src/vision/handside.js 기준으로 저장소 뿌리의 models 폴더.
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, '..', '..', '..', 'models', 'hand_landmark_full.tflite');
}
export function loadHandModel(path = modelPath()): TfliteModel {
  if (!cached) cached = new TfliteModel(readFileSync(path));
  return cached;
}

interface TurnedBox { u0: number; u1: number; v0: number; v1: number }
/** 손목이 아래로 가게 돌린 좌표 (u, v) = (c x - s y, s x + c y)에서 불투명한 화소의 범위. 그려진 것이 없으면 null. */
function turnedBox(img: Raster, c: number, s: number): TurnedBox | null {
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    if (img.data[(y * img.w + x) * 4 + 3] <= 40) continue;
    const u = c * (x + 0.5) - s * (y + 0.5), v = s * (x + 0.5) + c * (y + 0.5);
    if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
  }
  return isFinite(u0) ? { u0, u1, v0, v1 } : null;
}
const turnOf = (dir: [number, number]): [number, number] => { const n = Math.hypot(dir[0], dir[1]) || 1; return [-dir[1] / n, -dir[0] / n]; };
/** 손 그림의 1px이 모델에 넣는 그림에서 몇 px인지. */
const fitOf = (b: TurnedBox, S: number, fill: number): number => S * fill / Math.max(b.u1 - b.u0, b.v1 - b.v0, 1);

/**
 * 손 그림을 손목이 아래, 손가락이 위로 가게 돌리고 S×S 정사각에 얹는다. 값은 0에서 1.
 * dir은 손목에서 손끝으로 가는 방향 (그림 좌표). mirror면 좌우를 뒤집는다.
 */
export function prepareHand(img: Raster, dir: [number, number], S: number, fill: number, bg: number, mirror: boolean): Float32Array {
  const [c, s] = turnOf(dir), box = turnedBox(img, c, s), out = new Float32Array(S * S * 3).fill(bg / 255);
  if (!box) return out;
  const { u0, u1, v0, v1 } = box, k = fitOf(box, S, fill);
  const offX = (S - (u1 - u0) * k) / 2, offY = (S - (v1 - v0) * k) / 2;
  const sub = Math.max(1, Math.min(4, Math.ceil(1 / k)));
  const d = img.data, W = img.w, H = img.h;
  const sample = (x: number, y: number, acc: Float64Array): void => {
    // 겹선형 보간 (미리 곱한 알파).
    const fx = x - 0.5, fy = y - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const px = x0 + i, py = y0 + j;
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const wgt = (i ? tx : 1 - tx) * (j ? ty : 1 - ty), p = (py * W + px) * 4, a = d[p + 3] / 255 * wgt;
      acc[0] += d[p] * a; acc[1] += d[p + 1] * a; acc[2] += d[p + 2] * a; acc[3] += a;
    }
  };
  const acc = new Float64Array(4);
  for (let Y = 0; Y < S; Y++) for (let X = 0; X < S; X++) {
    acc.fill(0);
    for (let j = 0; j < sub; j++) for (let i = 0; i < sub; i++) {
      const u = u0 + (X + (i + 0.5) / sub - offX) / k, v = v0 + (Y + (j + 0.5) / sub - offY) / k;
      sample(c * u + s * v, -s * u + c * v, acc);
    }
    const m = sub * sub, a = acc[3] / m, o = (Y * S + (mirror ? S - 1 - X : X)) * 3;
    out[o] = (acc[0] / m + bg * (1 - a)) / 255; out[o + 1] = (acc[1] / m + bg * (1 - a)) / 255; out[o + 2] = (acc[2] / m + bg * (1 - a)) / 255;
  }
  return out;
}

interface Pass { presence: number; right: number; thumbDx: number }

function runOnce(model: TfliteModel, x: Float32Array, S: number): Pass {
  const outs = model.run(x);
  const lms = outs.find(o => o.length === 63)!, flags = outs.filter(o => o.length === 1);
  // 엄지 끝(4)과 새끼 끝(20), 엄지 뿌리(2)와 새끼 뿌리(17)의 가로 차이. 양수면 엄지가 오른쪽.
  const thumbDx = (lms[4 * 3] - lms[20 * 3] + lms[2 * 3] - lms[17 * 3]) / (2 * S);
  return { presence: flags[0][0], right: flags[1][0], thumbDx };
}

/** 손끝이 향하는 쪽을 모델로 찾은 결과. */
export interface HandDirectionResult {
  /** 손목에서 손끝으로 가는 방향 (그림 좌표, 길이 1). 모델이 손으로 알아보지 못했으면 null. */
  dir: [number, number] | null;
  /** 가장 잘 알아본 방향에서의 "손으로 알아본 정도" (0에서 1). */
  presence: number;
  /** 손목에서 가운뎃손가락 끝까지의 길이 (그림 px). 마디마다 이은 길이라 손가락을 굽혀도 편 손과 비슷하다. 비스듬한 손은 짧게 재질 수 있다 (나16). */
  length: number;
  /** 넣어 본 네 방향(위, 오른쪽, 아래, 왼쪽을 위로 세운 그림)마다의 알아본 정도. */
  tried: number[];
}

/** 손목(점 0)에서 가운뎃손가락 뿌리(9), 두 마디(10, 11), 끝(12)까지 이은 길이 (그림 px). 모델이 주는 깊이까지 넣어 앞뒤로 굽은 손가락도 이어 잰다. */
const MIDDLE = [0, 9, 10, 11, 12];
function handLength(img: Raster, dir: [number, number], model: TfliteModel): number {
  const S = model.inputShape[1], [c, s] = turnOf(dir), box = turnedBox(img, c, s), fills = [0.78, 0.92];
  if (!box) return 0;
  let sum = 0;
  for (const fill of fills) {
    const p = model.run(prepareHand(img, dir, S, fill, 128, false)).find(o => o.length === 63)!;
    for (let i = 1; i < MIDDLE.length; i++) { const a = MIDDLE[i - 1] * 3, b = MIDDLE[i] * 3; sum += Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]) / fitOf(box, S, fill) / fills.length; }
  }
  return +sum.toFixed(1);
}

/**
 * 손 그림에서 손끝이 향하는 쪽을 모델로 찾는다 (검사 기준표 나15). 윤곽에서 찾은 손목 방향과 따로 재는 두 번째 눈이다.
 * 그림을 네 방향으로 돌려 넣고, 모델이 손으로 가장 잘 알아본 방향에서 손목(점 0)에서 가운뎃손가락 뿌리(점 9)로 가는 방향을 그림 좌표로 되돌린다.
 */
export function handDirection(img: Raster, model = loadHandModel()): HandDirectionResult {
  const S = model.inputShape[1];
  const ups: Array<[number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  let best: HandDirectionResult = { dir: null, presence: 0, length: 0, tried: [] };
  const tried: number[] = [];
  for (const up of ups) {
    let presence = 0, du = 0, dv = 0;
    const variants: Array<[number, number]> = [[0.78, 128], [0.92, 128]];
    for (const [fill, bg] of variants) {
      const outs = model.run(prepareHand(img, up, S, fill, bg, false));
      const lms = outs.find(o => o.length === 63)!, flags = outs.filter(o => o.length === 1);
      presence += flags[0][0] / variants.length;
      du += (lms[9 * 3] - lms[0]) / variants.length; dv += (lms[9 * 3 + 1] - lms[1]) / variants.length;
    }
    tried.push(+presence.toFixed(3));
    if (presence <= best.presence) continue;
    // prepareHand는 (x, y)를 (u, v) = (c x - s y, s x + c y)로 돌린다. 되돌리면 x = c u + s v, y = -s u + c v.
    const c = -up[1], s = -up[0], x = c * du + s * dv, y = -s * du + c * dv, n = Math.hypot(x, y);
    best = { dir: n > 1e-6 ? [x / n, y / n] : null, presence, length: 0, tried };
  }
  return { ...best, length: best.dir ? handLength(img, best.dir, model) : 0, presence: +best.presence.toFixed(3), tried };
}

/**
 * 손목 방향을 dir과 그 반대, 두 가지로 넣어 보고 가린다. 두 판정이 서로 반대로 갈리면 판정하지 않는다:
 * 손목을 어느 끝에서 찾았는지에 따라 답이 뒤집히는 손이라, 손목을 잘못 찾은 것이면 반대쪽 손을 또렷하게 맞다고 하게 된다.
 * 반대로 넣은 쪽이 판정하지 못했으면(거꾸로 선 손은 대개 알아보지 못한다) dir로 넣은 판정을 쓴다.
 */
export function classifyHandBothWays(img: Raster, dir: [number, number], model = loadHandModel()): HandSideResult {
  const r = classifyHandSide(img, dir, model);
  if (!r.side) return r;
  const back = classifyHandSide(img, [-dir[0], -dir[1]], model);
  if (!back.side || back.side === r.side) return r;
  // 거꾸로 넣어도 반대쪽 손으로 또렷이 보이는 손이 있다 (엔마 먼 손: 바른 방향 알아본 정도 0.99, 거꾸로 0.58.
  // 토리카부토 먼 손: 바른 방향 0.994에 점수 -0.455, 거꾸로 0.761이라 차이 0.233이 옛 기준 0.25에 못 미쳐 막혔다).
  // 바른 방향을 모델이 훨씬 또렷이 알아보고 점수도 또렷하면 손목 끝이 맞는 것이므로 그 판정을 쓴다.
  // 손목을 잘못 찾은 경우라면 거꾸로 넣은 쪽이 더 또렷하므로, 그때는 아래처럼 정하지 않는다.
  if (r.presence >= 0.9 && r.presence - back.presence >= 0.15 && Math.abs(r.score) >= 0.4) return r;
  const ko = (s: HandSide): string => (s === 'right' ? '오른손' : '왼손');
  return { ...r, side: null, why: `손목이 어느 끝인지에 따라 답이 갈려요: 찾은 손목대로 넣으면 ${ko(r.side)}(점수 ${r.score.toFixed(2)}), 반대쪽 끝을 손목으로 넣으면 ${ko(back.side)}(점수 ${back.score.toFixed(2)})이라 정하지 않았어요.` };
}

/**
 * 손 파츠 한 장이 오른손인지 왼손인지 가린다.
 * 모델의 "어느 쪽 손" 출력은 뒤집지 않은 그림에서 값이 크면 오른손이다 (손 파츠 17개로 맞춰 봄).
 */
export function classifyHandSide(img: Raster, dir: [number, number], model = loadHandModel()): HandSideResult {
  const S = model.inputShape[1];
  const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
  const orig = VARIANTS.map(([fill, bg]) => runOnce(model, prepareHand(img, dir, S, fill, bg, false), S));
  const mirr = VARIANTS.map(([fill, bg]) => runOnce(model, prepareHand(img, dir, S, fill, bg, true), S));
  const presence = Math.min(mean(orig.map(p => p.presence)), mean(mirr.map(p => p.presence)));
  const score = (mean(orig.map(p => p.right)) - mean(mirr.map(p => p.right))) / 2;
  const dx = mean(orig.map(p => p.thumbDx)) - mean(mirr.map(p => p.thumbDx));
  const thumb = Math.abs(dx) < 0.1 ? null : dx > 0 ? 'right' : 'left';
  let side: HandSide | null = null, why = '';
  if (presence < SIDE_PRESENCE) why = `모델이 이 그림을 사람 손으로 또렷이 알아보지 못했어요 (알아본 정도 ${presence.toFixed(2)}, 기준 ${SIDE_PRESENCE}). 장갑, 갑옷, 괴물 손, 손이 아주 작게 그려진 그림에서 그래요.`;
  else if (Math.abs(score) < SIDE_MARGIN) why = `원본과 좌우를 뒤집은 그림의 답이 또렷이 갈리지 않았어요 (점수 ${score.toFixed(2)}, 기준 ±${SIDE_MARGIN}). 옆에서 본 손이나 오므린 손에서 그래요.`;
  else side = score > 0 ? 'right' : 'left';
  return { side, score: +score.toFixed(3), presence: +presence.toFixed(3), thumb, why };
}
