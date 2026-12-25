// 조립된 기준 그림에서 파츠가 어디에 어떤 크기로 있는지 찾는다 (색 맞추기, 거친 것에서 고운 것으로). 파일 입출력 없음.
import { Raster, downscale } from './raster.js';
import { PartPiece, findBackdrop } from './split.js';
import { Xf } from './assemble.js';

export interface RefImage {
  /** 원본 크기. */
  w: number; h: number;
  /** 축소 단계: factor 배로 줄인 그림과 0/1 마스크. */
  levels: Array<{ factor: number; img: Raster; mask: Uint8Array }>;
  /** 인물이 차지하는 상자 (원본 좌표). */
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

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
  const levels: RefImage['levels'] = [];
  // 인물 키가 600px쯤 되는 단계가 가장 고운 단계가 되게 한다 (그림 크기가 달라도 같은 방식으로 맞추려고).
  const b0 = Math.max(1, Math.round((bbox.y1 - bbox.y0) / 600));
  for (const factor of [b0, b0 * 2, b0 * 4]) {
    const d = downscale(img, factor);
    const mask = new Uint8Array(d.w * d.h);
    for (let p = 0; p < d.w * d.h; p++) mask[p] = d.data[p * 4 + 3] >= 110 ? 1 : 0;
    levels.push({ factor, img: d, mask });
  }
  return { w, h, levels, bbox };
}

/** 배율을 거칠게 훑는 간격. 이보다 작은 배율 차이는 이 찾기로 가리지 못한다. */
export const SCALE_STEP = 1.07;
const RING_W = 1.0;   // 바깥 고리 표본의 무게
const MIN_VISIBLE = 0.3; // 이미 자리 잡은 앞 파츠에 가려지지 않은 몫이 이보다 작으면 맞추지 않는다

interface Samples { n: number; x: Float32Array; y: Float32Array; r: Uint8Array; g: Uint8Array; b: Uint8Array; ring: Uint8Array; x2: Float32Array; y2: Float32Array; wt: Float32Array; total: number }

/**
 * 파츠를 q배로 줄여서 픽셀 하나를 표본 하나로 쓴다. 좌표는 무게중심 기준의 시트 px.
 * ring=1은 파츠 바로 바깥 표본이고, (x2, y2)는 그 표본에서 두어 칸 안쪽의 짝이다.
 * 파츠가 제자리에 있으면 바깥 표본과 안쪽 짝 사이에 기준 그림의 색 경계가 있어야 한다.
 */
function sampleSet(piece: PartPiece, q: number, maxSamples: number): Samples {
  const d = downscale(piece.image, q);
  const pts: Array<[number, number, number, number, number, number, number, number, number]> = [];
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < d.w && y < d.h && d.data[(y * d.w + x) * 4 + 3] >= 128;
  const sx = (x: number): number => (x + 0.5) * q + piece.box.x - piece.cx, sy = (y: number): number => (y + 0.5) * q + piece.box.y - piece.cy;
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
  // 너무 많으면 고르게 솎는다.
  const step = Math.max(1, Math.ceil(pts.length / maxSamples));
  const keep = pts.filter((_, i) => i % step === 0);
  const m = keep.length;
  const s: Samples = { n: m, x: new Float32Array(m), y: new Float32Array(m), r: new Uint8Array(m), g: new Uint8Array(m), b: new Uint8Array(m), ring: new Uint8Array(m), x2: new Float32Array(m), y2: new Float32Array(m), wt: new Float32Array(m), total: 0 };
  keep.forEach((p, i) => { s.x[i] = p[0]; s.y[i] = p[1]; s.r[i] = p[2]; s.g[i] = p[3]; s.b[i] = p[4]; s.ring[i] = p[5]; s.x2[i] = p[6]; s.y2[i] = p[7]; s.wt[i] = p[8]; if (!p[5]) s.total += p[8]; });
  s.total = Math.max(1, s.total);
  return s;
}

const TAU = 72;       // 색 차이가 이 값 이상이면 "안 맞음"
const EDGE = 26;      // 고리와 안쪽 짝의 색 차이가 이보다 작으면 "경계가 없음"

interface Offs { ox: Int32Array; oy: Int32Array; ox2: Int32Array; oy2: Int32Array }

/**
 * 한 변환에서의 평균 비용 (0 = 완벽). limit(가려지지 않았다고 쳤을 때의 평균 비용)를 넘으면 일찍 그만둔다.
 * claimed: 이미 자리 잡은 앞쪽 파츠가 차지한 픽셀. 그 위에 떨어진 표본은 "가려졌다"고 보고 세지 않는다.
 */
function cost(s: Samples, of: Offs, tx: number, ty: number, lvImg: Raster, lvMask: Uint8Array, claimed: Uint8Array | null, limit: number): number {
  const W = lvImg.w, H = lvImg.h, D = lvImg.data;
  let c = 0, counted = 0;
  const stop = limit * s.total;
  for (let i = 0; i < s.n; i++) {
    const x = of.ox[i] + tx, y = of.oy[i] + ty;
    const inb = x >= 0 && y >= 0 && x < W && y < H;
    if (inb && claimed && claimed[y * W + x]) continue;
    const on = inb && lvMask[y * W + x] === 1;
    if (s.ring[i]) {
      if (on) {
        const x2 = of.ox2[i] + tx, y2 = of.oy2[i] + ty;
        if (x2 >= 0 && y2 >= 0 && x2 < W && y2 < H && lvMask[y2 * W + x2] === 1 && !(claimed && claimed[y2 * W + x2])) {
          const o = (y * W + x) * 4, o2 = (y2 * W + x2) * 4;
          const d = (Math.abs(D[o] - D[o2]) + Math.abs(D[o + 1] - D[o2 + 1]) + Math.abs(D[o + 2] - D[o2 + 2])) / 3;
          if (d < EDGE) c += s.wt[i] * (1 - d / EDGE);
        }
      }
      continue;
    }
    counted += s.wt[i];
    if (!on) c += s.wt[i];
    else {
      const o = (y * W + x) * 4;
      const d = (Math.abs(D[o] - s.r[i]) + Math.abs(D[o + 1] - s.g[i]) + Math.abs(D[o + 2] - s.b[i])) / 3;
      c += s.wt[i] * (d >= TAU ? 1 : d / TAU);
    }
    if (c > stop) return 2;
  }
  if (counted < s.total * MIN_VISIBLE) return 1.5;
  return c / counted;
}

function offsets(s: Samples, scale: number, rotDeg: number, factor: number): Offs {
  const r = rotDeg * Math.PI / 180, cs = Math.cos(r) * scale / factor, sn = Math.sin(r) * scale / factor;
  const ox = new Int32Array(s.n), oy = new Int32Array(s.n), ox2 = new Int32Array(s.n), oy2 = new Int32Array(s.n);
  for (let i = 0; i < s.n; i++) {
    ox[i] = Math.round(cs * s.x[i] - sn * s.y[i]); oy[i] = Math.round(sn * s.x[i] + cs * s.y[i]);
    if (s.ring[i]) { ox2[i] = Math.round(cs * s.x2[i] - sn * s.y2[i]); oy2[i] = Math.round(sn * s.x2[i] + cs * s.y2[i]); }
  }
  return { ox, oy, ox2, oy2 };
}

export interface MatchOptions {
  /** 시트 px → 기준 그림 px 배율의 범위. */
  scaleMin: number; scaleMax: number;
  rotations: number[];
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

interface Cand { c: number; scale: number; rot: number; cx: number; cy: number }

/** 파츠 하나를 기준 그림에서 찾는다. */
export function matchPart(piece: PartPiece, ref: RefImage, opt: MatchOptions): RefMatch {
  const coarse = ref.levels[ref.levels.length - 1];
  const sMid = Math.sqrt(opt.scaleMin * opt.scaleMax);
  const mkSamples = (factor: number, max: number): Samples => sampleSet(piece, Math.max(1, Math.round(factor / sMid / 1.3)), max);
  const sc = mkSamples(coarse.factor, 260);
  const claimedOf = (li: number): Uint8Array | null => opt.claimed?.[li] ?? null;
  const cl = ref.levels.length - 1;
  const scales: number[] = [];
  for (let s = opt.scaleMin; s <= opt.scaleMax * 1.001; s *= SCALE_STEP) scales.push(s);
  const win = opt.window ?? ref.bbox;
  const x0 = Math.floor(win.x0 / coarse.factor), x1 = Math.ceil(win.x1 / coarse.factor), y0 = Math.floor(win.y0 / coarse.factor), y1 = Math.ceil(win.y1 / coarse.factor);
  const keep: Cand[] = [];
  const K = 10;
  let worstKept = 1e9;
  for (const rot of opt.rotations) for (const scale of scales) {
    const of = offsets(sc, scale, rot, coarse.factor);
    let ax0 = x0, ax1 = x1, ay0 = y0, ay1 = y1;
    if (opt.pin) {
      // 고정점이 제자리에 오려면 무게중심이 놓여야 하는 곳.
      const r = rot * Math.PI / 180, dx = opt.pin.sx - piece.cx, dy = opt.pin.sy - piece.cy;
      const gx = opt.pin.rx - scale * (Math.cos(r) * dx - Math.sin(r) * dy), gy = opt.pin.ry - scale * (Math.sin(r) * dx + Math.cos(r) * dy);
      ax0 = Math.max(x0, Math.floor((gx - opt.pin.radius) / coarse.factor)); ax1 = Math.min(x1, Math.ceil((gx + opt.pin.radius) / coarse.factor));
      ay0 = Math.max(y0, Math.floor((gy - opt.pin.radius) / coarse.factor)); ay1 = Math.min(y1, Math.ceil((gy + opt.pin.radius) / coarse.factor));
    }
    for (let ty = ay0; ty <= ay1; ty++) for (let tx = ax0; tx <= ax1; tx++) {
      const limit = keep.length >= K ? worstKept : 1e9;
      const c = cost(sc, of, tx, ty, coarse.img, coarse.mask, claimedOf(cl), limit);
      if (keep.length >= K && c >= worstKept) continue;
      // 가까운 후보끼리는 더 좋은 것만 남긴다.
      const cx = (tx + 0.5) * coarse.factor, cy = (ty + 0.5) * coarse.factor;
      const near = keep.findIndex(k => Math.abs(k.cx - cx) < coarse.factor * 2.5 && Math.abs(k.cy - cy) < coarse.factor * 2.5 && Math.abs(Math.log(k.scale / scale)) < 0.15 && Math.abs(k.rot - rot) < 21);
      if (near >= 0) { if (c < keep[near].c) keep[near] = { c, scale, rot, cx, cy }; }
      else { keep.push({ c, scale, rot, cx, cy }); if (keep.length > K) { keep.sort((a, b) => a.c - b.c); keep.length = K; } }
      worstKept = keep.length >= K ? Math.max(...keep.map(k => k.c)) : 1e9;
    }
  }
  // 고운 단계에서 둘레를 다시 찾는다.
  let cands = keep.sort((a, b) => a.c - b.c).slice(0, 6);
  for (let li = ref.levels.length - 2; li >= 0; li--) {
    const lv = ref.levels[li];
    const ss = mkSamples(lv.factor, li === 0 ? 1400 : 700);
    const rotStep = opt.rotations.length > 1 ? (li === 0 ? 2.5 : 5) : 0;
    cands = cands.map(k => {
      let best = { ...k, c: 1e9 };
      for (const ds of [0.955, 1, 1.045]) for (const dr of rotStep ? [-rotStep, 0, rotStep] : [0]) {
        const scale = k.scale * ds, rot = k.rot + dr;
        const of = offsets(ss, scale, rot, lv.factor);
        const bx = Math.round(k.cx / lv.factor - 0.5), by = Math.round(k.cy / lv.factor - 0.5);
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          const c = cost(ss, of, bx + dx, by + dy, lv.img, lv.mask, claimedOf(li), best.c);
          if (c < best.c) best = { c, scale, rot, cx: (bx + dx + 0.5) * lv.factor, cy: (by + dy + 0.5) * lv.factor };
        }
      }
      return best;
    }).sort((a, b) => a.c - b.c).slice(0, li === 1 ? 3 : 6);
  }
  const b = cands[0] ?? { c: 1, scale: sMid, rot: opt.rotations[0] ?? 0, cx: (win.x0 + win.x1) / 2, cy: (win.y0 + win.y1) / 2 };
  const r = b.rot * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
  // 무게중심(시트)이 (cx, cy)(기준 그림)에 오는 변환.
  const xf: Xf = { s: b.scale, cos, sin, tx: b.cx - b.scale * (cos * piece.cx - sin * piece.cy), ty: b.cy - b.scale * (sin * piece.cx + cos * piece.cy) };
  return { score: Math.max(0, Math.min(1, 1 - b.c)), xf, scale: b.scale, rot: b.rot };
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
