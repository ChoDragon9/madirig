// 파츠 하나하나의 모양과 색을 잰다. 파일 입출력 없음.
import { PartPiece, insideDistance } from './split.js';
import { Lab, rgbToLab, chromaDistance, rgbToHsv, luma } from './color.js';

/** 긴 축을 따라 잰 단면. t는 축을 따라 0..L-1 (0이 시트에서 위쪽 끝). */
export interface Profile {
  /** 무게중심 (시트 좌표). */
  cx: number; cy: number;
  /** 축 방향 단위 벡터 (아래쪽을 향함). */
  ux: number; uy: number;
  /** 축에 수직인 단위 벡터. */
  vx: number; vy: number;
  /** t=0에 해당하는 축 좌표. */
  tmin: number;
  L: number;
  /** 각 t에서 가로 방향 최소, 최대 (원본). */
  lo: Float32Array; hi: Float32Array;
  /** 매끄럽게 한 중심과 폭. */
  mid: Float32Array; wid: Float32Array;
}

export interface PartFeatures {
  id: number;
  area: number;
  /** 여백 없는 상자 (시트 좌표). */
  bbox: { x0: number; y0: number; x1: number; y1: number };
  cx: number; cy: number;
  axisDeg: number;
  length: number;
  maxWidth: number;
  medianWidth: number;
  slender: number;
  /** 살색 픽셀 비율 (0..1). 살색 기준을 못 찾으면 0. */
  skin: number;
  /** 살색도 외곽선도 아닌 픽셀 가운데 가장 많은 색상(도)과 그 몫. */
  hue: number; hueShare: number;
  /** 뚜렷이 다른 색 덩어리 수. */
  colorCount: number;
  /** 어두운 픽셀(외곽선, 그늘) 비율. */
  dark: number;
  profile: Profile;
}

export function buildProfile(part: PartPiece, forceAxis?: { ux: number; uy: number }): Profile {
  const { w, h } = part.box;
  const m = part.mask;
  const cx = part.cx - part.box.x, cy = part.cy - part.box.y;
  let ux: number, uy: number;
  if (forceAxis) { ux = forceAxis.ux; uy = forceAxis.uy; }
  else {
    let sxx = 0, syy = 0, sxy = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!m[y * w + x]) continue;
      const dx = x - cx, dy = y - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    let th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    if (Math.sin(th) < 0 || (Math.abs(Math.sin(th)) < 1e-6 && Math.cos(th) < 0)) th += Math.PI;
    ux = Math.cos(th); uy = Math.sin(th);
  }
  const vx = -uy, vy = ux;
  let tmin = 1e9, tmax = -1e9;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!m[y * w + x]) continue;
    const t = (x - cx) * ux + (y - cy) * uy;
    if (t < tmin) tmin = t; if (t > tmax) tmax = t;
  }
  const L = Math.max(1, Math.ceil(tmax - tmin) + 1);
  const lo = new Float32Array(L).fill(1e9), hi = new Float32Array(L).fill(-1e9);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!m[y * w + x]) continue;
    const dx = x - cx, dy = y - cy;
    const t = Math.min(L - 1, Math.max(0, Math.round(dx * ux + dy * uy - tmin)));
    const s = dx * vx + dy * vy;
    if (s < lo[t]) lo[t] = s; if (s > hi[t]) hi[t] = s;
  }
  // 빈 칸은 이웃에서 메운다.
  for (let t = 0; t < L; t++) if (lo[t] > 1e8) { const k = t > 0 ? t - 1 : nextFilled(lo, t); lo[t] = lo[k] > 1e8 ? 0 : lo[k]; hi[t] = hi[k] < -1e8 ? 0 : hi[k]; }
  const rawMid = new Float32Array(L), rawWid = new Float32Array(L);
  for (let t = 0; t < L; t++) { rawMid[t] = (lo[t] + hi[t]) / 2; rawWid[t] = hi[t] - lo[t]; }
  const r = Math.max(2, Math.round(L * 0.02));
  return { cx: part.cx, cy: part.cy, ux, uy, vx, vy, tmin, L, lo, hi, mid: smooth(rawMid, r), wid: smooth(rawWid, r) };
}

function nextFilled(a: Float32Array, from: number): number {
  for (let t = from; t < a.length; t++) if (a[t] < 1e8) return t;
  return from;
}

export function smooth(a: Float32Array, r: number): Float32Array {
  const o = new Float32Array(a.length);
  for (let t = 0; t < a.length; t++) {
    let s = 0, n = 0;
    for (let k = Math.max(0, t - r); k <= Math.min(a.length - 1, t + r); k++) { s += a[k]; n++; }
    o[t] = s / n;
  }
  return o;
}

/** 단면 좌표 (t, 가로 s) → 시트 좌표. */
export function profilePoint(p: Profile, t: number, s?: number): [number, number] {
  const ti = Math.max(0, Math.min(p.L - 1, Math.round(t)));
  const ss = s ?? p.mid[ti];
  return [p.cx + (t + p.tmin) * p.ux + ss * p.vx, p.cy + (t + p.tmin) * p.uy + ss * p.vy];
}

/** 시트 좌표 → 단면 좌표 (t, s). */
export function profileCoords(p: Profile, x: number, y: number): [number, number] {
  const dx = x - p.cx, dy = y - p.cy;
  return [dx * p.ux + dy * p.uy - p.tmin, dx * p.vx + dy * p.vy];
}

export function widthAt(p: Profile, t: number): number {
  return p.wid[Math.max(0, Math.min(p.L - 1, Math.round(t)))];
}

/** 여러 파츠에 두루 나오는 밝은 살구색을 살색 기준으로 삼는다. */
export function findSkinReference(parts: PartPiece[]): Lab | null {
  return skinCandidates(parts)[0] ?? null;
}

/** 살색일 수 있는 색들 (두 파츠 이상에 나오는 것), 먼저 고를 차례대로. 첫 색으로 머리와 손을 못 찾으면 다음 색을 본다 (naming.ts의 readParts). */
export function skinCandidates(parts: PartPiece[]): Lab[] {
  // 4비트 양자화 색상 칸마다, 그 칸이 15% 이상을 차지하는 파츠 수를 센다.
  const votes = new Map<number, { parts: number; share: number; r: number; g: number; b: number; n: number }>();
  for (const p of parts) {
    const { w, h, data } = p.image;
    const hist = new Map<number, { n: number; r: number; g: number; b: number }>();
    let total = 0;
    for (let i = 0; i < w * h; i++) {
      if (!p.mask[i] || data[i * 4 + 3] < 255) continue;
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      if (luma(r, g, b) < 70) continue;
      total++;
      const [hh, s, v] = rgbToHsv(r, g, b);
      if (hh < 6 || hh > 50 || s < 0.08 || s > 0.62 || v < 0.5) continue;
      const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const e = hist.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += r; e.g += g; e.b += b; hist.set(k, e);
    }
    if (!total) continue;
    for (const [k, e] of hist) {
      const share = e.n / total;
      if (share < 0.15) continue;
      const v = votes.get(k) ?? { parts: 0, share: 0, r: 0, g: 0, b: 0, n: 0 };
      v.parts++; v.share += share; v.r += e.r; v.g += e.g; v.b += e.b; v.n += e.n; votes.set(k, v);
    }
  }
  type Vote = { parts: number; share: number; r: number; g: number; b: number; n: number };
  const labOf = (v: Vote): Lab => rgbToLab(v.r / v.n, v.g / v.n, v.b / v.n);
  // 베이지색, 크림색 옷은 색상 범위로는 살색과 같고 여러 파츠에 두루 나온다. 살에는 붉은 기(a*)가 있으므로 그런 색을 먼저 고른다.
  const red = (v: Vote): number => (labOf(v)[1] >= SKIN_MIN_REDNESS ? 1 : 0);
  return [...votes.values()].filter(v => v.parts >= 2).sort((a, b) => red(b) - red(a) || b.parts - a.parts || b.share - a.share).map(labOf);
}

/**
 * 살색 기준으로 먼저 고르는 색의 붉은 기(CIELAB a*)의 아랫값. 출처 없는 임시 값이고, 파츠 이름을 어림하는 데만 쓴다 (합격과 불합격을 정하지 않는다).
 * 가히리 시트에서 살이 뽑힌 값은 5.0에서 14.2, 옷이 뽑힌 값은 -2.3에서 3.7이었다. 이 값을 넘는 색이 두 파츠에 없으면 전처럼 고른다.
 */
export const SKIN_MIN_REDNESS = 4;

export const SKIN_TOLERANCE = 5.5;

export function isSkin(lab: Lab, ref: Lab): boolean {
  return chromaDistance(lab, ref, 0.4) <= SKIN_TOLERANCE;
}

export function measurePart(part: PartPiece, skinRef: Lab | null): PartFeatures {
  const { w, h, data } = part.image;
  const profile = buildProfile(part);
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (part.mask[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const depth = insideDistance(part.mask, w, h, 8);
  let n = 0, skin = 0, dark = 0;
  const hueHist = new Float32Array(36);
  let hueN = 0;
  const bins = new Map<number, number>();
  for (let i = 0; i < w * h; i++) {
    if (!part.mask[i] || depth[i] < 3) continue;
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    n++;
    if (luma(r, g, b) < 70) { dark++; continue; }
    const lab = rgbToLab(r, g, b);
    if (skinRef && isSkin(lab, skinRef)) { skin++; continue; }
    const [hh, s, v] = rgbToHsv(r, g, b);
    if (s > 0.18 && v > 0.2) { hueHist[Math.min(35, Math.floor(hh / 10))]++; hueN++; }
    const k = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    bins.set(k, (bins.get(k) ?? 0) + 1);
  }
  let hb = 0;
  for (let i = 1; i < 36; i++) if (hueHist[i] > hueHist[hb]) hb = i;
  const hueShare = hueN ? (hueHist[hb] + hueHist[(hb + 1) % 36] + hueHist[(hb + 35) % 36]) / hueN : 0;
  const colorCount = [...bins.values()].filter(c => c / Math.max(1, n) > 0.04).length;
  const wids = Array.from(profile.wid).sort((a, b) => a - b);
  const maxWidth = wids[Math.floor(wids.length * 0.97)] ?? 1;
  const medianWidth = wids[wids.length >> 1] ?? 1;
  return {
    id: part.id, area: part.area,
    bbox: { x0: part.box.x + x0, y0: part.box.y + y0, x1: part.box.x + x1, y1: part.box.y + y1 },
    cx: part.cx, cy: part.cy,
    axisDeg: Math.atan2(profile.uy, profile.ux) * 180 / Math.PI,
    length: profile.L, maxWidth, medianWidth, slender: profile.L / Math.max(1, maxWidth),
    skin: n ? skin / n : 0, hue: hb * 10 + 5, hueShare, colorCount, dark: n ? dark / n : 0,
    profile,
  };
}
