// 파츠 시트를 배경에서 떼어 내고 파츠별로 나눈다. 파일 입출력 없음.
import { Raster, newRaster } from './raster.js';

export interface SplitOptions {
  /** 배경색과의 거리(|dr|+|dg|+|db|)가 이 값보다 크면 파츠로 본다. */
  keyTolerance?: number;
  /** 시트 넓이 대비 이 비율보다 작은 조각은 버린다. */
  minAreaRatio?: number;
  /** 잘라낼 때 둘레에 남기는 여백(px). */
  pad?: number;
}

export interface PartPiece {
  /** 읽는 순서(윗줄부터, 왼쪽부터)로 매긴 1부터의 번호. */
  id: number;
  /** 시트 좌표에서 잘라낸 상자 (여백 포함). */
  box: { x: number; y: number; w: number; h: number };
  /** 잘라낸 그림. 배경은 투명, 가장자리 색 번짐 제거됨. */
  image: Raster;
  /** 잘라낸 상자 크기의 0/1 마스크. */
  mask: Uint8Array;
  area: number;
  /** 무게중심 (시트 좌표). */
  cx: number;
  cy: number;
}

export interface SplitResult {
  mode: 'key' | 'alpha';
  key: [number, number, number] | null;
  sheet: { w: number; h: number };
  parts: PartPiece[];
  dropped: Array<{ area: number; x: number; y: number }>;
  warnings: Array<{ code: string; message: string }>;
}

const median = (a: number[]): number => { a.sort((p, q) => p - q); return a[a.length >> 1] ?? 0; };

/** 테두리 픽셀의 중앙값을 배경색으로 본다. */
export function estimateKey(sheet: Raster): { key: [number, number, number]; uniform: number } {
  const { w, h, data } = sheet;
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  const push = (x: number, y: number) => { const i = (y * w + x) * 4; rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]); };
  for (let x = 0; x < w; x += 2) { push(x, 0); push(x, 1); push(x, h - 2); push(x, h - 1); }
  for (let y = 0; y < h; y += 2) { push(0, y); push(1, y); push(w - 2, y); push(w - 1, y); }
  const n = rs.length;
  const key: [number, number, number] = [median([...rs]), median([...gs]), median([...bs])];
  let near = 0;
  for (let i = 0; i < n; i++) if (Math.abs(rs[i] - key[0]) + Math.abs(gs[i] - key[1]) + Math.abs(bs[i] - key[2]) < 60) near++;
  return { key, uniform: near / n };
}

export function splitSheet(sheet: Raster, opts: SplitOptions = {}): SplitResult {
  const { w: W, h: H, data } = sheet;
  const N = W * H;
  const tol = opts.keyTolerance ?? 110;
  const minArea = Math.max(40, Math.round(N * (opts.minAreaRatio ?? 0.0008)));
  const pad = opts.pad ?? 6;
  const warnings: SplitResult['warnings'] = [];

  // 이미 투명 배경이면 알파를 그대로 쓴다.
  let transparent = 0;
  for (let p = 0; p < N; p += 7) if (data[p * 4 + 3] < 128) transparent++;
  const alphaMode = transparent / Math.ceil(N / 7) > 0.05;

  const mask = new Uint8Array(N);
  let key: [number, number, number] | null = null;
  const dist = new Uint16Array(N); // 배경색과의 거리
  if (alphaMode) {
    for (let p = 0; p < N; p++) { mask[p] = data[p * 4 + 3] >= 128 ? 1 : 0; dist[p] = mask[p] ? 765 : 0; }
  } else {
    const est = estimateKey(sheet);
    key = est.key;
    if (est.uniform < 0.9) warnings.push({ code: 'BG_NOT_UNIFORM', message: `테두리 픽셀의 ${(100 - est.uniform * 100).toFixed(0)}%가 배경색과 달라요. 배경이 단색이 아니면 분리가 틀릴 수 있어요.` });
    for (let p = 0; p < N; p++) {
      const i = p * 4;
      const d = Math.abs(data[i] - key[0]) + Math.abs(data[i + 1] - key[1]) + Math.abs(data[i + 2] - key[2]);
      dist[p] = d;
      mask[p] = d > tol ? 1 : 0;
    }
  }

  // 8방향 연결 성분
  const label = new Int32Array(N);
  const stack = new Int32Array(N);
  interface Comp { id: number; area: number; x0: number; y0: number; x1: number; y1: number; sx: number; sy: number }
  const comps: Comp[] = [];
  for (let s = 0; s < N; s++) {
    if (!mask[s] || label[s]) continue;
    const c: Comp = { id: comps.length + 1, area: 0, x0: W, y0: H, x1: 0, y1: 0, sx: 0, sy: 0 };
    let sp = 0; stack[sp++] = s; label[s] = c.id;
    while (sp) {
      const p = stack[--sp]; const x = p % W, y = (p / W) | 0;
      c.area++; c.sx += x; c.sy += y;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const q = ny * W + nx;
        if (mask[q] && !label[q]) { label[q] = c.id; stack[sp++] = q; }
      }
    }
    comps.push(c);
  }

  const kept = comps.filter(c => c.area >= minArea);
  const dropped = comps.filter(c => c.area < minArea && c.area >= 12).map(c => ({ area: c.area, x: Math.round(c.sx / c.area), y: Math.round(c.sy / c.area) }));
  for (const c of kept) {
    if (c.x0 <= 0 || c.y0 <= 0 || c.x1 >= W - 1 || c.y1 >= H - 1) warnings.push({ code: 'PART_TOUCHES_EDGE', message: `(${Math.round(c.sx / c.area)}, ${Math.round(c.sy / c.area)}) 근처 조각이 시트 가장자리에 닿아 있어요. 잘린 파츠일 수 있어요.` });
    if (c.area > N * 0.35) warnings.push({ code: 'PART_TOO_BIG', message: `시트의 ${(c.area / N * 100).toFixed(0)}%를 차지하는 조각이 있어요. 파츠가 서로 붙었거나 배경 제거가 틀렸을 수 있어요.` });
  }
  if (kept.length < 4) warnings.push({ code: 'TOO_FEW_PARTS', message: `파츠가 ${kept.length}개만 나왔어요. 파츠가 서로 붙어 있는지 확인해 주세요.` });

  // 읽는 순서: 세로로 겹치는 것끼리 한 줄로 묶고, 줄 안에서는 왼쪽부터.
  const sorted = [...kept].sort((a, b) => (a.sy / a.area) - (b.sy / b.area));
  const rows: Comp[][] = [];
  for (const c of sorted) {
    const cy = c.sy / c.area;
    const row = rows[rows.length - 1];
    if (row) {
      const rowY1 = Math.max(...row.map(r => r.y1)), rowY0 = Math.min(...row.map(r => r.y0));
      const rowMid = (rowY0 + rowY1) / 2;
      if (cy < rowY1 - (rowY1 - rowY0) * 0.25 || Math.abs(cy - rowMid) < (rowY1 - rowY0) * 0.35) { row.push(c); continue; }
    }
    rows.push([c]);
  }
  const ordered = rows.flatMap(r => r.sort((a, b) => (a.sx / a.area) - (b.sx / b.area)));

  const parts: PartPiece[] = ordered.map((c, idx) => {
    const x = Math.max(0, c.x0 - pad), y = Math.max(0, c.y0 - pad);
    const w = Math.min(W, c.x1 + pad + 1) - x, h = Math.min(H, c.y1 + pad + 1) - y;
    const pm = new Uint8Array(w * h);
    const img = newRaster(w, h);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const p = (y + yy) * W + (x + xx);
      if (label[p] !== c.id) continue;
      const q = yy * w + xx;
      pm[q] = 1;
      img.data[q * 4] = data[p * 4]; img.data[q * 4 + 1] = data[p * 4 + 1]; img.data[q * 4 + 2] = data[p * 4 + 2]; img.data[q * 4 + 3] = 255;
    }
    if (key) defringe(img, pm, key);
    return { id: idx + 1, box: { x, y, w, h }, image: img, mask: pm, area: c.area, cx: c.sx / c.area, cy: c.sy / c.area };
  });

  return { mode: alphaMode ? 'alpha' : 'key', key, sheet: { w: W, h: H }, parts, dropped, warnings };
}

/** 마스크 안쪽으로의 거리 (체스판 거리 근사, 최대 cap). */
export function insideDistance(mask: Uint8Array, w: number, h: number, cap = 255): Uint8Array {
  const d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x;
    if (!mask[p]) { d[p] = 0; continue; }
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { d[p] = 1; continue; }
    const m = Math.min(d[p - 1], d[p - w], d[p - w - 1], d[p - w + 1]);
    d[p] = Math.min(cap, m + 1);
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const p = y * w + x;
    if (!mask[p]) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) continue;
    const m = Math.min(d[p + 1], d[p + w], d[p + w + 1], d[p + w - 1]);
    if (m + 1 < d[p]) d[p] = m + 1;
  }
  return d;
}

/**
 * 가장자리 2px 띠의 색 번짐을 없앤다.
 * 띠의 픽셀은 "안쪽 색 F와 배경색 K가 섞인 것"으로 보고, F는 가장 가까운 안쪽 픽셀에서 가져와 알파를 푼다.
 */
function defringe(img: Raster, mask: Uint8Array, key: [number, number, number]): void {
  const { w, h, data } = img;
  const depth = insideDistance(mask, w, h, 8);
  const src = new Uint8ClampedArray(data);
  const R = 3;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x;
    if (!mask[p] || depth[p] > 2) continue;
    // 가장 깊은 이웃을 찾는다.
    let best = -1, bestDepth = depth[p], bestDist = 1e9;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const q = ny * w + nx;
      if (!mask[q]) continue;
      const dd = dx * dx + dy * dy;
      if (depth[q] > bestDepth || (depth[q] === bestDepth && depth[q] > depth[p] && dd < bestDist)) { best = q; bestDepth = depth[q]; bestDist = dd; }
    }
    const i = p * 4;
    if (best < 0 || bestDepth < 3) {
      // 가는 조각: 색은 두고 알파만 살짝 낮춘다.
      const d = Math.abs(src[i] - key[0]) + Math.abs(src[i + 1] - key[1]) + Math.abs(src[i + 2] - key[2]);
      data[i + 3] = Math.max(0, Math.min(255, Math.round((d - 60) / 140 * 255)));
      continue;
    }
    const j = best * 4;
    const fr = src[j], fg = src[j + 1], fb = src[j + 2];
    const vr = fr - key[0], vg = fg - key[1], vb = fb - key[2];
    const len2 = vr * vr + vg * vg + vb * vb;
    let a = len2 > 1 ? ((src[i] - key[0]) * vr + (src[i + 1] - key[1]) * vg + (src[i + 2] - key[2]) * vb) / len2 : 1;
    a = Math.max(0, Math.min(1, a));
    // 맨 바깥 1px는 더 믿지 않는다.
    if (depth[p] === 1) a = Math.min(a, 0.85);
    data[i] = fr; data[i + 1] = fg; data[i + 2] = fb; data[i + 3] = Math.round(a * 255);
  }
}
