// 조립된 기준 그림에서 파츠가 어디에 어떤 크기로 있는지 찾는다 (색 맞추기, 거친 것에서 고운 것으로). 파일 입출력 없음.
import { createHash } from 'node:crypto';
import { Raster, downscale, resample } from './raster.js';
import { PartPiece, findBackdrop } from './split.js';
import { Xf } from './assemble.js';

export interface RefImage {
  /** 원본 크기. */
  w: number; h: number;
  /** 축소 단계: factor 배로 줄인 그림과 0/1 마스크. factor는 정수가 아니다: 원본 크기와 상관없이 인물 키가 늘 WORK_HEIGHT, 그 절반, 1/4이 되게 한다. */
  levels: Array<{ factor: number; img: Raster; mask: Uint8Array }>;
  /** 정수로만 줄인 그림 (인물 키 400에서 900px). 살색 덩어리의 넓이와 폭을 재는 proportion.ts가 쓴다: 정수가 아닌 배율로 줄이면 외곽선이 더 번져 손이 2% 크게 재진다. */
  crisp: { factor: number; img: Raster; mask: Uint8Array };
  /** 인물이 차지하는 상자 (원본 좌표). */
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

/**
 * 가장 고운 단계에서 인물의 키 (px). 같은 그림을 절반이나 두 배로 넣어도 같은 크기에서 견줘야 같은 결과가 나온다 (검사 기준표 3장 5번).
 * 전에는 정수로만 줄여서 이 키가 400에서 900 사이로 오갔고, 시트 크기에 따라 소품 붙일 곳과 방향 판정이 달라졌다.
 * 값은 출처 없는 임시 값이고 (전에 겨누던 크기와 가까운 값), 합격선이 아니라 재는 해상도다.
 */
export const WORK_HEIGHT = 480;

export interface RefMatch {
  /** 0..1, 클수록 색이 잘 맞음. */
  score: number;
  /** 파츠 시트 좌표 → 기준 그림 좌표. */
  xf: Xf;
  scale: number;
  rot: number;
}

/** 기준 그림에서 파츠들을 찾은 결과. 방향 검수가 같은 조건으로 다시 맞춰 볼 때 쓴다. */
export interface RefContext {
  ref: RefImage;
  /** 시트 px → 기준 그림 px 배율 (몸통 기준). */
  K: number;
  torso: RefMatch;
  matches: Map<string, RefMatch>;
  /** 파츠 이름 → 그 파츠를 찾기 직전에 앞쪽 파츠들이 차지하고 있던 곳. */
  before: Map<string, Uint8Array[]>;
  /** 방향을 견주며 찾은 팔의 자리 (그린 그대로 맞춘 것). 팔은 자세가 달라 자리를 찾을 때는 건너뛰고 directionGate가 채운다. */
  arms?: Map<string, RefMatch>;
  /** 모든 파츠를 찾은 뒤의 가려진 곳. */
  after: Uint8Array[];
}

/** 파츠를 제 상자 안에서 좌우로 뒤집은 것. 상자는 그대로이고 그림, 마스크, 무게중심만 뒤집힌다. */
export function mirrorPiece(piece: PartPiece): PartPiece {
  const { w, h } = piece.box;
  const image: Raster = { w: piece.image.w, h: piece.image.h, data: new Uint8ClampedArray(piece.image.data.length) };
  const mask = new Uint8Array(piece.mask.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = y * w + x, d = y * w + (w - 1 - x);
    mask[d] = piece.mask[s];
    image.data[d * 4] = piece.image.data[s * 4]; image.data[d * 4 + 1] = piece.image.data[s * 4 + 1];
    image.data[d * 4 + 2] = piece.image.data[s * 4 + 2]; image.data[d * 4 + 3] = piece.image.data[s * 4 + 3];
  }
  return { ...piece, image, mask, cx: mirrorX(piece, piece.cx) };
}
/** 파츠 상자 안에서 좌우로 뒤집었을 때 x가 가는 자리 (시트 좌표). */
export const mirrorX = (piece: PartPiece, x: number): number => 2 * piece.box.x + piece.box.w - x;

export function prepareRef(ref: Raster, tolerance = 110): RefImage {
  const { w, h, data } = ref;
  const img: Raster = { w, h, data: new Uint8ClampedArray(data) };
  let transparent = 0;
  for (let p = 0; p < w * h; p += 7) if (data[p * 4 + 3] < 128) transparent++;
  if (transparent / Math.ceil(w * h / 7) <= 0.05) {
    // 시트와 같은 방법으로 지운다: 흰 배경이면 테두리와 이어진 곳만 배경이다 (흰 옷을 뚫지 않는다).
    const { mask } = findBackdrop(ref, tolerance);
    for (let p = 0; p < w * h; p++) img.data[p * 4 + 3] = mask[p] ? 255 : 0;
  }
  // 작은 조각(워터마크)은 지운다: 가장 큰 덩어리와 그 3% 이상인 덩어리만 남긴다.
  const N = w * h, label = new Int32Array(N), stack = new Int32Array(N), areas: number[] = [0];
  for (let s = 0; s < N; s++) {
    if (img.data[s * 4 + 3] === 0 || label[s]) continue;
    const id = areas.length; let sp = 0, area = 0; stack[sp++] = s; label[s] = id;
    while (sp) {
      const p = stack[--sp]; area++;
      const x = p % w, y = (p / w) | 0;
      if (x > 0 && !label[p - 1] && img.data[(p - 1) * 4 + 3]) { label[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && !label[p + 1] && img.data[(p + 1) * 4 + 3]) { label[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && !label[p - w] && img.data[(p - w) * 4 + 3]) { label[p - w] = id; stack[sp++] = p - w; }
      if (y < h - 1 && !label[p + w] && img.data[(p + w) * 4 + 3]) { label[p + w] = id; stack[sp++] = p + w; }
    }
    areas.push(area);
  }
  const big = Math.max(...areas);
  const bbox = { x0: w, y0: h, x1: 0, y1: 0 };
  for (let p = 0; p < N; p++) {
    if (!label[p]) continue;
    if (areas[label[p]] < big * 0.03) { img.data[p * 4 + 3] = 0; continue; }
    const x = p % w, y = (p / w) | 0;
    if (x < bbox.x0) bbox.x0 = x; if (x > bbox.x1) bbox.x1 = x; if (y < bbox.y0) bbox.y0 = y; if (y > bbox.y1) bbox.y1 = y;
  }
  const levels: RefImage['levels'] = [], level = (d: Raster, factor: number): RefImage['levels'][number] => {
    const mask = new Uint8Array(d.w * d.h);
    for (let p = 0; p < d.w * d.h; p++) mask[p] = d.data[p * 4 + 3] >= 110 ? 1 : 0;
    return { factor, img: d, mask };
  };
  const b0 = Math.max(1, bbox.y1 - bbox.y0 + 1) / WORK_HEIGHT;
  for (const factor of [b0, b0 * 2, b0 * 4]) levels.push(level(resample(img, factor, Math.max(1, Math.round(w / factor)), Math.max(1, Math.round(h / factor))), factor));
  const whole = Math.max(1, Math.round((bbox.y1 - bbox.y0) / 600));
  return { w, h, levels, crisp: level(downscale(img, whole), whole), bbox };
}

/** 배율을 거칠게 훑는 간격. 이보다 작은 배율 차이는 이 찾기로 가리지 못한다. */
export const SCALE_STEP = 1.07;
const RING_W = 1.0;   // 바깥 고리 표본의 무게
const MIN_VISIBLE = 0.3; // 이미 자리 잡은 앞 파츠에 가려지지 않은 몫이 이보다 작으면 맞추지 않는다

interface Samples { n: number; x: Float32Array; y: Float32Array; r: Uint8Array; g: Uint8Array; b: Uint8Array; ring: Uint8Array; x2: Float32Array; y2: Float32Array; wt: Float32Array; total: number }

/**
 * 파츠를 q배로 줄여서 픽셀 하나를 표본 하나로 쓴다 (q는 정수가 아니어도 된다). 좌표는 무게중심 기준의 시트 px.
 * 칸은 무게중심에 맞춰 놓는다. 상자의 여백은 시트 크기와 상관없이 6px라서, 상자에 맞추면 시트 크기마다 다른 점을 뽑는다.
 * ring=1은 파츠 바로 바깥 표본이고, (x2, y2)는 그 표본에서 두어 칸 안쪽의 짝이다.
 * 파츠가 제자리에 있으면 바깥 표본과 안쪽 짝 사이에 기준 그림의 색 경계가 있어야 한다.
 */
function sampleSet(piece: PartPiece, q: number, maxSamples: number, heavy?: MatchOptions['heavy']): Samples {
  const { image, mask, box } = piece, src: Raster = { w: image.w, h: image.h, data: new Uint8ClampedArray(image.data) };
  // 가장자리 2px의 투명도는 시트 크기와 상관없이 같은 폭이라, 모양은 마스크로 본다.
  for (let p = 0; p < mask.length; p++) src.data[p * 4 + 3] = mask[p] ? 255 : 0;
  const nx = Math.ceil((piece.cx - box.x) / q + 0.5), ny = Math.ceil((piece.cy - box.y) / q + 0.5);
  const d = resample(src, q, nx + 1 + Math.ceil((box.x + box.w - piece.cx) / q + 0.5), ny + 1 + Math.ceil((box.y + box.h - piece.cy) / q + 0.5), piece.cx - box.x - (nx + 0.5) * q, piece.cy - box.y - (ny + 0.5) * q);
  const pts: Array<[number, number, number, number, number, number, number, number, number]> = [];
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < d.w && y < d.h && d.data[(y * d.w + x) * 4 + 3] >= 128;
  const sx = (x: number): number => (x - nx) * q, sy = (y: number): number => (y - ny) * q;
  for (let y = -1; y <= d.h; y++) for (let x = -1; x <= d.w; x++) {
    if (inside(x, y)) {
      const o = (y * d.w + x) * 4;
      // 무늬나 경계가 있는 곳(눈, 옷 경계)은 자리를 가리는 힘이 크므로 무게를 더 준다.
      let grad = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (inside(x + dx, y + dy)) {
        const o2 = ((y + dy) * d.w + (x + dx)) * 4;
        grad = Math.max(grad, (Math.abs(d.data[o] - d.data[o2]) + Math.abs(d.data[o + 1] - d.data[o2 + 1]) + Math.abs(d.data[o + 2] - d.data[o2 + 2])) / 3);
      }
      pts.push([sx(x), sy(y), d.data[o], d.data[o + 1], d.data[o + 2], 0, 0, 0, 1 + 3 * Math.min(1, grad / 50)]);
      continue;
    }
    let near = false;
    for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) near = inside(x + dx, y + dy);
    if (!near) continue;
    // 안쪽 짝: 둘레 5x5 안의 안쪽 픽셀들의 평균 자리.
    let ax = 0, ay = 0, n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (inside(x + dx, y + dy)) { ax += x + dx; ay += y + dy; n++; }
    if (n < 3) continue;
    let ix = Math.round(ax / n), iy = Math.round(ay / n);
    if (!inside(ix, iy)) continue;
    // 한 칸 더 안쪽으로 (외곽선을 지나치게).
    const fx = ix + Math.sign(ix - x), fy = iy + Math.sign(iy - y);
    if (inside(fx, fy)) { ix = fx; iy = fy; }
    pts.push([sx(x), sy(y), 0, 0, 0, 1, sx(ix), sy(iy), RING_W]);
  }
  if (heavy) for (const p of pts) p[8] *= heavy(p[0] + piece.cx, p[1] + piece.cy);
  // 너무 많으면 고르게 솎는다.
  const share = Math.min(1, maxSamples / Math.max(1, pts.length));
  const keep = pts.filter((_, i) => Math.floor((i + 1) * share) > Math.floor(i * share));
  const m = keep.length;
  const s: Samples = { n: m, x: new Float32Array(m), y: new Float32Array(m), r: new Uint8Array(m), g: new Uint8Array(m), b: new Uint8Array(m), ring: new Uint8Array(m), x2: new Float32Array(m), y2: new Float32Array(m), wt: new Float32Array(m), total: 0 };
  keep.forEach((p, i) => { s.x[i] = p[0]; s.y[i] = p[1]; s.r[i] = p[2]; s.g[i] = p[3]; s.b[i] = p[4]; s.ring[i] = p[5]; s.x2[i] = p[6]; s.y2[i] = p[7]; s.wt[i] = p[8]; if (!p[5]) s.total += p[8]; });
  s.total = Math.max(1, s.total);
  return s;
}

const TAU = 72;       // 색 차이가 이 값 이상이면 "안 맞음"
const EDGE = 26;      // 고리와 안쪽 짝의 색 차이가 이보다 작으면 "경계가 없음"

/** 표본마다의 자리 (칸 단위). li, li2는 너비 W인 그림에서의 한 줄 번호 차이이고, x0..y1은 모든 자리를 감싸는 네모다. */
interface Offs { ox: Int32Array; oy: Int32Array; ox2: Int32Array; oy2: Int32Array; li: Int32Array; li2: Int32Array; x0: number; x1: number; y0: number; y1: number }

// 색 차이는 세 채널 차이의 합(0에서 765)을 3으로 나눈 값이라, 나올 수 있는 766가지를 미리 셈해 두고 찾아 쓴다. 값은 그때마다 셈한 것과 비트까지 같다.
const MISS = new Float64Array(766), NOEDGE = new Float64Array(766);
for (let v = 0; v < 766; v++) { const d = v / 3; MISS[v] = d >= TAU ? 1 : d / TAU; NOEDGE[v] = d < EDGE ? 1 - d / EDGE : 0; }

/**
 * 한 변환에서의 평균 비용 (0 = 완벽). limit(가려지지 않았다고 쳤을 때의 평균 비용)를 넘으면 일찍 그만둔다.
 * claimed: 이미 자리 잡은 앞쪽 파츠가 차지한 픽셀. 그 위에 떨어진 표본은 "가려졌다"고 보고 세지 않는다.
 */
function cost(s: Samples, of: Offs, tx: number, ty: number, lvImg: Raster, lvMask: Uint8Array, claimed: Uint8Array | null, limit: number): number {
  const W = lvImg.w, H = lvImg.h, D = new Int32Array(lvImg.data.buffer, lvImg.data.byteOffset, W * H), { ox, oy, ox2, oy2, li, li2 } = of, { n, wt, ring, r, g, b } = s;
  // 모든 표본이 그림 안에 들어오는 자리(대부분)에서는 표본마다 가장자리를 다시 보지 않는다.
  const all = tx + of.x0 >= 0 && ty + of.y0 >= 0 && tx + of.x1 < W && ty + of.y1 < H, base = ty * W + tx;
  /** 그림 밖이면 -1. */
  const at = (dx: number, dy: number): number => { const x = dx + tx, y = dy + ty; return x >= 0 && y >= 0 && x < W && y < H ? y * W + x : -1; };
  let c = 0, counted = 0;
  const stop = limit * s.total;
  for (let i = 0; i < n; i++) {
    const p = all ? base + li[i] : at(ox[i], oy[i]);
    if (p >= 0 && claimed && claimed[p]) continue;
    const on = p >= 0 && lvMask[p] === 1;
    if (ring[i]) {
      if (on) {
        const p2 = all ? base + li2[i] : at(ox2[i], oy2[i]);
        if (p2 >= 0 && lvMask[p2] === 1 && !(claimed && claimed[p2])) {
          const u = D[p], v = D[p2];
          c += wt[i] * NOEDGE[Math.abs((u & 255) - (v & 255)) + Math.abs(((u >> 8) & 255) - ((v >> 8) & 255)) + Math.abs(((u >> 16) & 255) - ((v >> 16) & 255))];
        }
      }
      continue;
    }
    counted += wt[i];
    if (!on) c += wt[i];
    else { const u = D[p]; c += wt[i] * MISS[Math.abs((u & 255) - r[i]) + Math.abs(((u >> 8) & 255) - g[i]) + Math.abs(((u >> 16) & 255) - b[i])]; }
    if (c > stop) return 2;
  }
  if (counted < s.total * MIN_VISIBLE) return 1.5;
  return c / counted;
}

function offsets(s: Samples, scale: number, rotDeg: number, factor: number, W: number): Offs {
  const r = rotDeg * Math.PI / 180, cs = Math.cos(r) * scale / factor, sn = Math.sin(r) * scale / factor;
  const ox = new Int32Array(s.n), oy = new Int32Array(s.n), ox2 = new Int32Array(s.n), oy2 = new Int32Array(s.n), li = new Int32Array(s.n), li2 = new Int32Array(s.n);
  let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
  const grow = (x: number, y: number): void => { if (x < x0) x0 = x; else if (x > x1) x1 = x; if (y < y0) y0 = y; else if (y > y1) y1 = y; };
  for (let i = 0; i < s.n; i++) {
    ox[i] = Math.round(cs * s.x[i] - sn * s.y[i]); oy[i] = Math.round(sn * s.x[i] + cs * s.y[i]);
    li[i] = oy[i] * W + ox[i]; grow(ox[i], oy[i]);
    if (s.ring[i]) { ox2[i] = Math.round(cs * s.x2[i] - sn * s.y2[i]); oy2[i] = Math.round(sn * s.x2[i] + cs * s.y2[i]); li2[i] = oy2[i] * W + ox2[i]; grow(ox2[i], oy2[i]); }
  }
  return { ox, oy, ox2, oy2, li, li2, x0, x1, y0, y1 };
}

/**
 * cost와 같은 비용을, 표본 자리를 칸에 맞춰 반올림하지 않고 이웃 네 칸 사이를 이어서 잰다. (tx, ty)는 무게중심이 놓일 자리 (단계의 px, 소수).
 * 반올림하면 가는 파츠(막대, 지팡이)는 칸에 걸린 모양에 따라 점수가 0.05쯤 흔들려서, 같은 그림도 크기가 다르면 합격선을 오간다.
 */
function fineCost(s: Samples, scale: number, rotDeg: number, tx: number, ty: number, lv: RefImage['levels'][number], claimed: Uint8Array | null, limit: number): number {
  const W = lv.img.w, H = lv.img.h, D = lv.img.data, M = lv.mask, r = rotDeg * Math.PI / 180, cs = Math.cos(r) * scale / lv.factor, sn = Math.sin(r) * scale / lv.factor;
  let c = 0, counted = 0;
  const stop = limit * s.total, rgb = new Float64Array(3);
  /** 그 자리의 색을 rgb에 넣는다. 인물 밖이면 false. 색은 인물 안의 칸만 섞는다. */
  const read = (x: number, y: number): boolean => {
    const u = x - 0.5, v = y - 0.5, x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
    let on = 0, pr = 0, pg = 0, pb = 0;
    for (let k = 0; k < 4; k++) {
      const xx = x0 + (k & 1), yy = y0 + (k >> 1), w = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy);
      if (xx < 0 || yy < 0 || xx >= W || yy >= H || !M[yy * W + xx]) continue;
      const o = (yy * W + xx) * 4; on += w; pr += D[o] * w; pg += D[o + 1] * w; pb += D[o + 2] * w;
    }
    if (on < 0.5) return false;
    rgb[0] = pr / on; rgb[1] = pg / on; rgb[2] = pb / on;
    return true;
  };
  const taken = (x: number, y: number): boolean => { if (!claimed) return false; const a = Math.floor(x), b = Math.floor(y); return a >= 0 && b >= 0 && a < W && b < H && claimed[b * W + a] === 1; };
  for (let i = 0; i < s.n; i++) {
    const x = tx + cs * s.x[i] - sn * s.y[i], y = ty + sn * s.x[i] + cs * s.y[i];
    if (taken(x, y)) continue;
    const on = read(x, y);
    if (s.ring[i]) {
      if (!on) continue;
      const x2 = tx + cs * s.x2[i] - sn * s.y2[i], y2 = ty + sn * s.x2[i] + cs * s.y2[i], a = rgb[0], g = rgb[1], b = rgb[2];
      if (taken(x2, y2) || !read(x2, y2)) continue;
      const d = (Math.abs(a - rgb[0]) + Math.abs(g - rgb[1]) + Math.abs(b - rgb[2])) / 3;
      if (d < EDGE) c += s.wt[i] * (1 - d / EDGE);
      continue;
    }
    counted += s.wt[i];
    const d = on ? (Math.abs(rgb[0] - s.r[i]) + Math.abs(rgb[1] - s.g[i]) + Math.abs(rgb[2] - s.b[i])) / 3 : TAU;
    c += s.wt[i] * (d >= TAU ? 1 : d / TAU);
    if (c > stop) return 2;
  }
  if (counted < s.total * MIN_VISIBLE) return 1.5;
  return c / counted;
}

export interface MatchOptions {
  /** 시트 px → 기준 그림 px 배율의 범위. */
  scaleMin: number; scaleMax: number;
  rotations: number[];
  /**
   * 이 배율에서 멀수록 조금 불리하게 친다 (고르는 데만 쓰고, 돌려주는 점수에는 넣지 않는다). 가려진 파츠는 작게 줄여 보이는 곳에만 얹어도 점수가 거의 같아서,
   * 이것이 없으면 그림 크기에서 오는 0.01의 흔들림이 0.7배와 1배 가운데 하나를 고른다. 쥔 손에 가려 반쪽만 보이는 일이 흔한 소품에만 쓴다:
   * 몸 파츠에 쓰면 정말 다른 배율로 그려진 머리나 손의 배율을 틀리게 잰다.
   */
  prefer?: number;
  /** 파츠의 그 자리(시트 좌표)가 몇 배로 중요한지. 방향을 가르는 곳(다리의 발)을 더 보게 할 때 쓴다. */
  heavy?: (x: number, y: number) => number;
  /** 찾을 범위를 좁힐 때: 기준 그림 좌표의 상자 (무게중심이 놓일 곳). */
  window?: { x0: number; y0: number; x1: number; y1: number };
  /** 이미 자리 잡은 앞쪽 파츠가 차지한 곳 (단계별). */
  claimed?: Uint8Array[];
  /**
   * 파츠의 한 점(시트 좌표 sx, sy)이 기준 그림의 한 점(rx, ry)에서 radius(기준 그림 px) 안에 오는 자리만 찾는다.
   * 팔처럼 어디에 달려 있어야 하는지 아는 파츠에 쓴다 (어깨 쪽 끝은 몸통의 어깨 가까이에 있어야 한다).
   */
  pin?: { sx: number; sy: number; rx: number; ry: number; radius: number };
}

/** 바라는 배율에서 벗어난 만큼의 벌점. 배율 차이 11%까지는 벌점이 없다 (기준표 가9의 배율 한계). 기울기(배율의 로그에 곱함)는 출처 없는 임시 값이고 후보를 고르는 데만 쓴다. */
const FREE_SCALE = Math.log(1.11), SCALE_PULL = 0.5;
const pull = (scale: number, prefer?: number): number => (prefer ? SCALE_PULL * Math.max(0, Math.abs(Math.log(scale / prefer)) - FREE_SCALE) : 0);

/** c는 비용에 배율 벌점을 더한 것. */
interface Cand { c: number; scale: number; rot: number; cx: number; cy: number }

const worst = (all: Cand[]): number => { let w = all[0].c; for (let i = 1; i < all.length; i++) if (all[i].c > w) w = all[i].c; return w; };

/** 찾기 시작하는 단계에서 파츠의 크기(넓이의 제곱근)가 이만큼은 되어야 한다 (칸, 출처 없는 임시 값). */
const SMALL_CELLS = 14;

// 같은 파츠를 같은 조건으로 여러 번 찾는 일이 잦다 (답을 넣어 다시 돌리기, 방향 견주기, 테스트). 결과는 입력으로만 정해지므로 한 프로세스 안에서 기억해 둔다.
// 열쇠에는 matchPart가 읽는 것을 모두 넣는다: 파츠에서 뽑은 표본(모양, 색, 무게), 무게중심과 넓이, 기준 그림, 조건, 가려진 곳. 읽는 것을 늘리면 열쇠에도 넣어야 한다.
const CACHE_MAX = 20000;
const cache = new Map<string, RefMatch>(), refKeys = new WeakMap<RefImage, string>();
let hits = 0, misses = 0;
export function clearMatchCache(): void { cache.clear(); hits = 0; misses = 0; }
export function matchCacheStats(): { hits: number; misses: number } { return { hits, misses }; }
const copyMatch = (m: RefMatch): RefMatch => ({ ...m, xf: { ...m.xf } });
function refKey(ref: RefImage): string {
  let k = refKeys.get(ref);
  if (!k) {
    const h = createHash('sha1');
    for (const lv of ref.levels) { h.update(`${lv.img.w},${lv.img.h},${lv.factor};`); h.update(lv.img.data); h.update(lv.mask); }
    h.update(JSON.stringify(ref.bbox));
    refKeys.set(ref, k = h.digest('hex'));
  }
  return k;
}

/** 파츠 하나를 기준 그림에서 찾는다. */
export function matchPart(piece: PartPiece, ref: RefImage, opt: MatchOptions): RefMatch {
  const sMid = Math.sqrt(opt.scaleMin * opt.scaleMax), last = ref.levels.length - 1;
  // 손처럼 가장 거친 단계에서 열 칸 남짓인 파츠는 거기서 맞는 자리가 1위권에도 못 들 때가 있다. 한 단계 고운 그림에서 한 칸 걸러 찾고(stride), 그 단계에서부터 다듬는다.
  const cl = last > 0 && Math.sqrt(piece.area) * sMid / ref.levels[last].factor < SMALL_CELLS ? last - 1 : last, coarse = ref.levels[cl], stride = cl < last ? 2 : 1, apart = ref.levels[last].factor * 2.5;
  const mkSamples = (factor: number, max: number): Samples => sampleSet(piece, factor / sMid / 1.3, max, opt.heavy);
  const sc = mkSamples(coarse.factor, 260);
  const claimedOf = (li: number): Uint8Array | null => opt.claimed?.[li] ?? null;
  // 고운 단계의 표본. 열쇠를 만들려고 먼저 모두 뽑는다 (찾기에 드는 시간에 견주면 아주 작다).
  const fine = new Map<number, Samples>();
  for (let li = stride > 1 ? cl : cl - 1; li >= 0; li--) fine.set(li, mkSamples(ref.levels[li].factor, li === 0 ? 1400 : 700));
  const finestSamples = fine.get(0) ?? mkSamples(ref.levels[0].factor, 1400);
  const h = createHash('sha1');
  h.update(refKey(ref));
  h.update(JSON.stringify([piece.cx, piece.cy, piece.area, opt.scaleMin, opt.scaleMax, opt.rotations, opt.prefer ?? null, opt.pin ?? null, opt.window ?? null]));
  for (const s of [sc, finestSamples, ...fine.values()]) { h.update(`${s.n},${s.total};`); for (const a of [s.x, s.y, s.r, s.g, s.b, s.ring, s.x2, s.y2, s.wt]) h.update(a); }
  for (const c of opt.claimed ?? []) h.update(c);
  const key = h.digest('hex'), known = cache.get(key);
  if (known) { hits++; return copyMatch(known); }
  misses++;
  const scales: number[] = [];
  for (let s = opt.scaleMin; s <= opt.scaleMax * 1.001; s *= SCALE_STEP) scales.push(s);
  const win = opt.window ?? ref.bbox;
  const x0 = Math.floor(win.x0 / coarse.factor), x1 = Math.ceil(win.x1 / coarse.factor), y0 = Math.floor(win.y0 / coarse.factor), y1 = Math.ceil(win.y1 / coarse.factor);
  const keep: Cand[] = [];
  // 거친 단계에서는 맞는 자리가 1위가 아닐 때가 많다. 넉넉히 남겨 고운 단계에서 가린다.
  const K = 48;
  // 이웃한 각도 하나까지는 같은 후보로 본다. 더 묶으면 거친 단계에서 조금 나은 엉뚱한 각도가 맞는 각도를 밀어낸다.
  const turnNear = Math.min(21, 1.5 * Math.min(...opt.rotations.slice(1).map((r, i) => Math.abs(r - opt.rotations[i])), 21));
  let worstKept = 1e9;
  for (const rot of opt.rotations) for (const scale of scales) {
    const of = offsets(sc, scale, rot, coarse.factor, coarse.img.w), pen = pull(scale, opt.prefer);
    let ax0 = x0, ax1 = x1, ay0 = y0, ay1 = y1;
    if (opt.pin) {
      // 고정점이 제자리에 오려면 무게중심이 놓여야 하는 곳.
      const r = rot * Math.PI / 180, dx = opt.pin.sx - piece.cx, dy = opt.pin.sy - piece.cy;
      const gx = opt.pin.rx - scale * (Math.cos(r) * dx - Math.sin(r) * dy), gy = opt.pin.ry - scale * (Math.sin(r) * dx + Math.cos(r) * dy);
      ax0 = Math.max(x0, Math.floor((gx - opt.pin.radius) / coarse.factor)); ax1 = Math.min(x1, Math.ceil((gx + opt.pin.radius) / coarse.factor));
      ay0 = Math.max(y0, Math.floor((gy - opt.pin.radius) / coarse.factor)); ay1 = Math.min(y1, Math.ceil((gy + opt.pin.radius) / coarse.factor));
    }
    for (let ty = ay0; ty <= ay1; ty += stride) for (let tx = ax0; tx <= ax1; tx += stride) {
      const limit = keep.length >= K ? worstKept : 1e9;
      const c = cost(sc, of, tx, ty, coarse.img, coarse.mask, claimedOf(cl), limit - pen) + pen;
      if (keep.length >= K && c >= worstKept) continue;
      // 가까운 후보끼리는 더 좋은 것만 남긴다.
      const cx = (tx + 0.5) * coarse.factor, cy = (ty + 0.5) * coarse.factor;
      const near = keep.findIndex(k => Math.abs(k.cx - cx) < apart && Math.abs(k.cy - cy) < apart && Math.abs(Math.log(k.scale / scale)) < 0.1 && Math.abs(k.rot - rot) < turnNear);
      if (near >= 0) { if (c < keep[near].c) keep[near] = { c, scale, rot, cx, cy }; }
      else { keep.push({ c, scale, rot, cx, cy }); if (keep.length > K) { keep.sort((a, b) => a.c - b.c); keep.length = K; } }
      worstKept = keep.length >= K ? worst(keep) : 1e9;
    }
  }
  // 고운 단계에서 둘레를 다시 찾는다. 걸음을 거듭해도 처음 받은 배율 범위에서 한 걸음(4.5%) 넘게 벗어나지 않게 한다.
  // 각도도 주어진 것에서 7.5도까지만 벗어난다: 무릎이 곧은지 꺾였는지를 각도를 나눠 견주는 검사(가13)가 있다.
  const turnMin = Math.min(...opt.rotations) - 7.5, turnMax = Math.max(...opt.rotations) + 7.5;
  const within = (s: number, r: number): boolean => s >= opt.scaleMin * 0.95 && s <= opt.scaleMax * 1.05 && r >= turnMin && r <= turnMax;
  let cands = keep.sort((a, b) => a.c - b.c);
  for (let li = stride > 1 ? cl : cl - 1; li >= 0; li--) {
    const lv = ref.levels[li];
    const ss = fine.get(li)!;
    const rotStep = opt.rotations.length > 1 ? (li === 0 ? 2.5 : 5) : 0;
    cands = cands.map(k => {
      let best = { ...k, c: 1e9 };
      for (const ds of [0.955, 1, 1.045]) for (const dr of rotStep ? [-rotStep, 0, rotStep] : [0]) {
        const scale = k.scale * ds, rot = k.rot + dr;
        if (!within(scale, rot)) continue;
        const of = offsets(ss, scale, rot, lv.factor, lv.img.w), pen = pull(scale, opt.prefer);
        const bx = Math.round(k.cx / lv.factor - 0.5), by = Math.round(k.cy / lv.factor - 0.5);
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const c = cost(ss, of, bx + dx, by + dy, lv.img, lv.mask, claimedOf(li), best.c - pen) + pen;
          if (c < best.c) best = { c, scale, rot, cx: (bx + dx + 0.5) * lv.factor, cy: (by + dy + 0.5) * lv.factor };
        }
      }
      return best;
    }).sort((a, b) => a.c - b.c).slice(0, li > 0 ? 16 : 4);
  }
  // 배율과 각도의 걸음(4.5%, 2.5도) 사이를 좁혀 끝까지 다듬는다. 다듬지 않으면 출발한 배율이 1%만 달라도 (시트 크기가 다르면 그렇게 된다) 다른 자리에서 멈춘다.
  const finest = ref.levels[0], ff = finest.factor, fs = finestSamples, turn = opt.rotations.length > 1;
  const polish = (start: Cand): Cand => {
    const at = (scale: number, rot: number, cx: number, cy: number, limit: number): number => { const pen = pull(scale, opt.prefer); return fineCost(fs, scale, rot, cx / ff, cy / ff, finest, claimedOf(0), limit - pen) + pen; };
    let best: Cand = { ...start, c: at(start.scale, start.rot, start.cx, start.cy, 1e9) };
    const move = (scale: number, rot: number, cx: number, cy: number): void => {
      if (!within(scale, rot)) return;
      const c = at(scale, rot, cx, cy, best.c);
      if (c < best.c - 1e-9) best = { c, scale, rot, cx, cy };
    };
    for (const [ds, dr, dp] of [[0.02, 1.25, 0.5], [0.01, 0.6, 0.25]]) for (let k = 0; k < 10; k++) {
      const from = best;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) move(from.scale, from.rot, from.cx + dx * dp * ff, from.cy + dy * dp * ff);
      const mid = best;
      for (const s of [1 - ds, 1, 1 + ds]) for (const r of turn ? [-dr, 0, dr] : [0]) if (s !== 1 || r) move(mid.scale * s, mid.rot + r, mid.cx, mid.cy);
      if (best === from) break;
    }
    return best;
  };
  cands = cands.map(polish).sort((a, b) => a.c - b.c);
  const b = cands[0] ?? { c: 1, scale: sMid, rot: opt.rotations[0] ?? 0, cx: (win.x0 + win.x1) / 2, cy: (win.y0 + win.y1) / 2 };
  const r = b.rot * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
  // 무게중심(시트)이 (cx, cy)(기준 그림)에 오는 변환.
  const xf: Xf = { s: b.scale, cos, sin, tx: b.cx - b.scale * (cos * piece.cx - sin * piece.cy), ty: b.cy - b.scale * (sin * piece.cx + cos * piece.cy) };
  const found: RefMatch = { score: Math.max(0, Math.min(1, 1 - (b.c - pull(b.scale, opt.prefer)))), xf, scale: b.scale, rot: b.rot };
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(key, found);
  return copyMatch(found);
}

/** 자리 잡은 파츠가 덮는 픽셀을 단계별 마스크에 적는다. */
export function claim(piece: PartPiece, m: RefMatch, ref: RefImage, claimed: Uint8Array[]): void {
  ref.levels.forEach((lv, li) => {
    const W = lv.img.w, H = lv.img.h, f = lv.factor, out = claimed[li];
    const b = piece.box;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [px, py] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) {
      const rx = m.xf.s * (m.xf.cos * px - m.xf.sin * py) + m.xf.tx, ry = m.xf.s * (m.xf.sin * px + m.xf.cos * py) + m.xf.ty;
      x0 = Math.min(x0, rx); x1 = Math.max(x1, rx); y0 = Math.min(y0, ry); y1 = Math.max(y1, ry);
    }
    for (let y = Math.max(0, Math.floor(y0 / f)); y <= Math.min(H - 1, Math.ceil(y1 / f)); y++) for (let x = Math.max(0, Math.floor(x0 / f)); x <= Math.min(W - 1, Math.ceil(x1 / f)); x++) {
      const dx = ((x + 0.5) * f - m.xf.tx) / m.xf.s, dy = ((y + 0.5) * f - m.xf.ty) / m.xf.s;
      const sx = Math.floor(m.xf.cos * dx + m.xf.sin * dy - b.x), sy = Math.floor(-m.xf.sin * dx + m.xf.cos * dy - b.y);
      if (sx >= 0 && sy >= 0 && sx < b.w && sy < b.h && piece.mask[sy * b.w + sx]) out[y * W + x] = 1;
    }
  });
}

export function newClaim(ref: RefImage): Uint8Array[] {
  return ref.levels.map(lv => new Uint8Array(lv.img.w * lv.img.h));
}

export interface LayerVotes {
  /** a가 앞이라고 본 픽셀 수, b가 앞이라고 본 픽셀 수. */
  front: number; behind: number;
  /** a의 상자 크기 마스크: b 뒤에 있어야 한다고 본 a의 픽셀. */
  behindMask: Uint8Array;
}

/** 두 파츠가 기준 그림에서 겹치는 곳마다, 그 자리의 색이 어느 파츠의 색에 가까운지 센다. */
export function layerVotes(a: PartPiece, ma: RefMatch, b: PartPiece, mb: RefMatch, ref: RefImage): LayerVotes {
  const lv = ref.levels[0], f = lv.factor, D = lv.img.data, W = lv.img.w, H = lv.img.h;
  const locate = (piece: PartPiece, m: RefMatch, rx: number, ry: number): number => {
    const dx = (rx - m.xf.tx) / m.xf.s, dy = (ry - m.xf.ty) / m.xf.s;
    const sx = m.xf.cos * dx + m.xf.sin * dy, sy = -m.xf.sin * dx + m.xf.cos * dy;
    const px = Math.floor(sx - piece.box.x), py = Math.floor(sy - piece.box.y);
    if (px < 0 || py < 0 || px >= piece.box.w || py >= piece.box.h || !piece.mask[py * piece.box.w + px]) return -1;
    return py * piece.box.w + px;
  };
  const out: LayerVotes = { front: 0, behind: 0, behindMask: new Uint8Array(a.box.w * a.box.h) };
  const r = Math.max(1, Math.ceil(f / ma.xf.s / 2));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!lv.mask[y * W + x]) continue;
    const rx = (x + 0.5) * f, ry = (y + 0.5) * f;
    const ia = locate(a, ma, rx, ry); if (ia < 0) continue;
    const ib = locate(b, mb, rx, ry); if (ib < 0) continue;
    const o = (y * W + x) * 4, A = a.image.data, B = b.image.data;
    const da = Math.abs(D[o] - A[ia * 4]) + Math.abs(D[o + 1] - A[ia * 4 + 1]) + Math.abs(D[o + 2] - A[ia * 4 + 2]);
    const db = Math.abs(D[o] - B[ib * 4]) + Math.abs(D[o + 1] - B[ib * 4 + 1]) + Math.abs(D[o + 2] - B[ib * 4 + 2]);
    if (Math.abs(da - db) < 40) continue; // 두 파츠 색이 비슷한 곳은 판단에 쓰지 않는다.
    if (Math.min(da, db) > 110) continue;  // 기준 그림의 그 자리가 둘 다 아닌 것(다른 파츠에 가려짐)도 쓰지 않는다.
    if (da < db) out.front++;
    else {
      out.behind++;
      const px = ia % a.box.w, py = (ia / a.box.w) | 0;
      for (let yy = Math.max(0, py - r); yy <= Math.min(a.box.h - 1, py + r); yy++) for (let xx = Math.max(0, px - r); xx <= Math.min(a.box.w - 1, px + r); xx++) if (a.mask[yy * a.box.w + xx]) out.behindMask[yy * a.box.w + xx] = 1;
    }
  }
  return out;
}

/**
 * 두 파츠가 기준 그림에서 겹치는 곳의 색을 보고 어느 쪽이 앞인지 가린다.
 * +1 = a가 앞, -1 = b가 앞, 0 = 가릴 수 없음.
 */
export function frontOf(a: PartPiece, ma: RefMatch, b: PartPiece, mb: RefMatch, ref: RefImage): number {
  const v = layerVotes(a, ma, b, mb, ref), n = v.front + v.behind;
  if (n < 40) return 0;
  if (v.front > v.behind * 1.5) return 1;
  if (v.behind > v.front * 1.5) return -1;
  return 0;
}
