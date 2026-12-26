// 파츠 시트를 배경에서 떼어 내고 파츠별로 나눈다. 파일 입출력 없음.
import { Raster, newRaster } from './raster.js';
import { RECEIVED_LIMITS, edgeGap } from './received.js';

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
  /** 투명 배경 시트에서 부드러운 가장자리(반투명)를 살린 그림. 내보내는 게임 그림에만 쓰고, 재기와 검수는 image를 쓴다. */
  soft?: Raster;
  area: number;
  /** 무게중심 (시트 좌표). */
  cx: number;
  cy: number;
  /** 받은 그림에서 잰 것 (가1, 가2). 재지 못했으면 없다. */
  received?: ReceivedAs;
}

/** 배경을 지우기 전의 그림에서만 잴 수 있는 것. 배경을 지워 parts 폴더에 적은 뒤에도 parts.json으로 따라간다. */
export interface ReceivedAs {
  /** 테두리 픽셀 가운데 배경색에 가까운 몫. 투명 배경이면 null. */
  uniform: number | null;
  /** 받은 그림의 끝까지 빈칸 (px). 바싹 잘라 둔 투명 그림이라 알 수 없으면 null. */
  gap: number | null;
}

/** parts.json에 같이 적는 말. madirig를 돌리지 않고 결과 파일만 가져다 쓰는 사람도 상자만으로 다시 오려 내지 않게. */
export const PARTS_NOTE = 'box는 시트에서 파츠를 감싸는 네모(둘레 여백 포함)라 이웃 파츠의 조각이 같이 들어올 수 있어요. 시트를 box로 다시 오리지 말고 image의 PNG를 쓰세요. 크기가 box와 같고, 이웃은 지워져 그 파츠만 들어 있어요. 알파는 부드러운 가장자리까지 담고 있으니 그대로 쓰세요. 예/아니요 마스크가 필요하면 알파 128 이상을 파츠로 보세요 (madirig가 parts 폴더를 다시 읽을 때의 기준).';

export interface SplitResult {
  mode: 'key' | 'alpha';
  key: [number, number, number] | null;
  sheet: { w: number; h: number };
  parts: PartPiece[];
  dropped: Array<{ area: number; x: number; y: number }>;
  warnings: Array<{ code: string; message: string }>;
  /** 테두리 픽셀 가운데 배경색에 가까운 몫 (가1). 투명 배경이면 없다. */
  uniform?: number;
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

/** 배경색의 세 채널 차가 이 값 이하면 무채색(흰색, 회색, 검정)으로 본다. 흰 옷처럼 그림에도 흔한 색이다. 출처를 찾지 못한 임시 기준. */
export const NEUTRAL_KEY = 40;
export const isNeutralKey = (k: readonly number[]): boolean => Math.max(...k) - Math.min(...k) <= NEUTRAL_KEY;

export interface Backdrop {
  /** 1 = 그림, 0 = 배경. */
  mask: Uint8Array;
  /** 배경색과 비슷하지만 그림에 둘러싸여 있어 그림으로 남긴 px (흰 배경 위의 흰 소매). */
  enclosed: Uint8Array;
  key: [number, number, number];
  /** 테두리 px 가운데 배경색과 맞는 몫. */
  uniform: number;
  /** 배경이 한 색이 아니라서, 테두리에서 읽은 서서히 바뀌는 색으로 지웠다. */
  fitted: boolean;
  /** 그 자리의 배경색. */
  at: (x: number, y: number) => [number, number, number];
}

/** 테두리 색을 x, y의 이차식으로 맞춘다 (그라데이션 배경). 테두리의 90%를 60 안으로 설명하지 못하면 null. */
function fitGradient(sheet: Raster): Backdrop['at'] | null {
  const { w, h, data } = sheet;
  const terms = (x: number, y: number): number[] => { const u = x / w * 2 - 1, v = y / h * 2 - 1; return [1, u, v, u * u, v * v, u * v]; };
  let pts: Array<[number, number]> = [];
  for (let x = 0; x < w; x += 2) pts.push([x, 1], [x, h - 2]);
  for (let y = 0; y < h; y += 2) pts.push([1, y], [w - 2, y]);
  const total = pts.length;
  let coef: number[][] = [];
  const at = (x: number, y: number): [number, number, number] => {
    const t = terms(x, y);
    return [0, 1, 2].map(c => Math.max(0, Math.min(255, t.reduce((s, v, i) => s + v * coef[i][c], 0)))) as [number, number, number];
  };
  const off = ([x, y]: [number, number]): number => { const b = at(x, y), i = (y * w + x) * 4; return Math.abs(data[i] - b[0]) + Math.abs(data[i + 1] - b[1]) + Math.abs(data[i + 2] - b[2]); };
  // 테두리에 닿은 파츠는 두 번 걸러 낸다.
  for (let round = 0; round < 3; round++) {
    const m = Array.from({ length: 6 }, () => new Array<number>(9).fill(0));
    for (const [x, y] of pts) {
      const t = terms(x, y), i = (y * w + x) * 4;
      for (let r = 0; r < 6; r++) { for (let c = 0; c < 6; c++) m[r][c] += t[r] * t[c]; for (let c = 0; c < 3; c++) m[r][6 + c] += t[r] * data[i + c]; }
    }
    // 가우스 소거. 테두리만으로는 u², v²가 상수와 겹칠 수 있어 아주 작은 값을 더해 푼다.
    for (let r = 0; r < 6; r++) m[r][r] += pts.length * 1e-6;
    for (let c = 0; c < 6; c++) {
      let best = c; for (let r = c + 1; r < 6; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
      [m[c], m[best]] = [m[best], m[c]];
      if (Math.abs(m[c][c]) < 1e-9) return null;
      for (let r = 0; r < 6; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k < 9; k++) m[r][k] -= f * m[c][k]; }
    }
    coef = m.map((row, r) => [row[6] / row[r], row[7] / row[r], row[8] / row[r]]);
    const near = pts.filter(p => off(p) < 60);
    if (round === 2) return near.length / total >= 0.9 ? at : null;
    if (near.length < total / 2) return null;
    pts = near;
  }
  return null;
}

/**
 * 불투명한 그림에서 배경을 가려낸다. 파츠 시트와 기준 그림이 같이 쓴다.
 * 배경이 흰색 같은 무채색이면 시트 테두리와 이어진 곳만 배경으로 지운다. 그림에 둘러싸인 같은 색은 흰 옷일 수 있어 남긴다.
 * 자홍이나 초록처럼 그림에 없는 색이면, 둘러싸인 곳도 뚫린 구멍이므로 지운다.
 */
export function findBackdrop(sheet: Raster, tol = 110): Backdrop {
  const { w: W, h: H, data } = sheet, N = W * H;
  const { key, uniform } = estimateKey(sheet);
  const fit = uniform < 0.9 ? fitGradient(sheet) : null;
  const at: Backdrop['at'] = fit ?? (() => key);
  const mask = new Uint8Array(N), enclosed = new Uint8Array(N);
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) {
    const i = p * 4, b = fit ? fit(x, y) : key;
    mask[p] = Math.abs(data[i] - b[0]) + Math.abs(data[i + 1] - b[1]) + Math.abs(data[i + 2] - b[2]) > tol ? 1 : 0;
  }
  if (isNeutralKey(key)) {
    const out = new Uint8Array(N), stack = new Int32Array(N);
    let sp = 0;
    const visit = (p: number): void => { if (!mask[p] && !out[p]) { out[p] = 1; stack[sp++] = p; } };
    for (let x = 0; x < W; x++) { visit(x); visit(N - W + x); }
    for (let y = 0; y < H; y++) { visit(y * W); visit(y * W + W - 1); }
    while (sp) {
      const p = stack[--sp], x = p % W;
      if (x > 0) visit(p - 1);
      if (x < W - 1) visit(p + 1);
      if (p >= W) visit(p - W);
      if (p < N - W) visit(p + W);
    }
    for (let p = 0; p < N; p++) if (!mask[p] && !out[p]) { mask[p] = 1; enclosed[p] = 1; }
  }
  return { mask, enclosed, key, uniform, fitted: !!fit, at };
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

  const back = alphaMode ? null : findBackdrop(sheet, tol);
  const mask = back?.mask ?? new Uint8Array(N);
  const key = back?.key ?? null;
  if (!back) for (let p = 0; p < N; p++) mask[p] = data[p * 4 + 3] >= 128 ? 1 : 0;
  else if (back.uniform < RECEIVED_LIMITS.bgUniform.value) {
    const off = `테두리 픽셀의 ${(100 - back.uniform * 100).toFixed(0)}%가 배경색과 달라요.`;
    warnings.push({ code: 'BG_NOT_UNIFORM', message: back.fitted
      ? `${off} 서서히 바뀌는 배경으로 보고 자리마다 배경색을 어림해 지웠어요. debug/numbered.webp에서 빠지거나 잘린 파츠가 없는지 확인해 주세요.`
      : `${off} 배경이 단색이 아니면 팔이나 손이 배경과 함께 지워지거나 파츠끼리 붙을 수 있어요. 순수한 단색(#00FF00 또는 #FF00FF) 배경으로 다시 받아 주세요.` });
  }

  // 8방향 연결 성분
  const label = new Int32Array(N);
  const stack = new Int32Array(N);
  interface Comp { id: number; area: number; x0: number; y0: number; x1: number; y1: number; sx: number; sy: number; inner: number }
  const comps: Comp[] = [];
  for (let s = 0; s < N; s++) {
    if (!mask[s] || label[s]) continue;
    const c: Comp = { id: comps.length + 1, area: 0, x0: W, y0: H, x1: 0, y1: 0, sx: 0, sy: 0, inner: 0 };
    let sp = 0; stack[sp++] = s; label[s] = c.id;
    while (sp) {
      const p = stack[--sp]; const x = p % W, y = (p / W) | 0;
      c.area++; c.sx += x; c.sy += y; if (back?.enclosed[p]) c.inner++;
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
    if (Math.min(c.x0, c.y0, W - 1 - c.x1, H - 1 - c.y1) < RECEIVED_LIMITS.edgeGap.value) warnings.push({ code: 'PART_TOUCHES_EDGE', message: `(${Math.round(c.sx / c.area)}, ${Math.round(c.sy / c.area)}) 근처 조각이 시트 가장자리에 닿아 있거나 빈칸이 ${RECEIVED_LIMITS.edgeGap.value}px보다 좁아요. 잘린 파츠일 수 있어요.` });
    if (c.area > N * RECEIVED_LIMITS.pieceArea.value) warnings.push({ code: 'PART_TOO_BIG', message: `시트의 ${(c.area / N * 100).toFixed(0)}%를 차지하는 조각이 있어요. 파츠가 서로 붙었거나 배경 제거가 틀렸을 수 있어요.` });
  }
  // 넓게 남긴 곳만 알린다 (눈의 흰자 같은 작은 곳은 말하지 않는다).
  for (const c of kept) if (c.inner >= minArea) warnings.push({ code: 'BG_LIKE_PART', message: `(${Math.round(c.sx / c.area)}, ${Math.round(c.sy / c.area)}) 근처 조각의 ${(c.inner / c.area * 100).toFixed(0)}%가 배경과 거의 같은 색이에요. 그림에 둘러싸여 있어 지우지 않고 파츠로 남겼어요. 흰 옷이 아니라 뚫린 구멍이면 #00FF00이나 #FF00FF 배경으로 다시 받아 주세요.` });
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
    const img = newRaster(w, h), inner = new Uint8Array(w * h);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const p = (y + yy) * W + (x + xx);
      if (label[p] !== c.id) continue;
      const q = yy * w + xx;
      pm[q] = 1;
      if (back?.enclosed[p]) inner[q] = 1;
      img.data[q * 4] = data[p * 4]; img.data[q * 4 + 1] = data[p * 4 + 1]; img.data[q * 4 + 2] = data[p * 4 + 2]; img.data[q * 4 + 3] = 255;
    }
    if (back) defringe(img, pm, inner, (xx, yy) => back.at(x + xx, y + yy));
    const soft = back ? undefined : softEdges(img, data, label, c.id, { x, y }, W);
    return { id: idx + 1, box: { x, y, w, h }, image: img, mask: pm, area: c.area, cx: c.sx / c.area, cy: c.sy / c.area, ...(soft ? { soft } : {}), received: { uniform: back?.uniform ?? null, gap: edgeGap({ name: '', box: { x, y, w, h }, mask: pm, area: c.area }, { w: W, h: H }) } };
  });

  return { mode: alphaMode ? 'alpha' : 'key', key, sheet: { w: W, h: H }, parts, dropped, warnings, ...(back ? { uniform: back.uniform } : {}) };
}

/** 반투명 가장자리가 조각에서 뻗는 거리 (px). 출처 없는 임시 값이고, 내보내는 그림에만 쓴다. */
const SOFT_REACH = 3;

/** image는 알파를 0과 255로만 자른다. 받은 알파를 되살리고, 조각에서 SOFT_REACH px 안의 옅은 점(알파 128 미만)도 담는다. 되살릴 것이 없으면 undefined. */
function softEdges(img: Raster, sheet: Uint8ClampedArray, label: Int32Array, id: number, at: { x: number; y: number }, W: number): Raster | undefined {
  const { w, h } = img, out = newRaster(w, h);
  let near = new Uint8Array(w * h), changed = false;
  for (let q = 0; q < w * h; q++) near[q] = img.data[q * 4 + 3] ? 1 : 0;
  for (let step = 0; step < SOFT_REACH; step++) {
    const next = near.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const q = y * w + x, p = (at.y + y) * W + (at.x + x);
      if (near[q] || label[p] || !sheet[p * 4 + 3]) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < w && y + dy < h && near[(y + dy) * w + x + dx]) next[q] = 1;
    }
    near = next;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const q = y * w + x, i = ((at.y + y) * W + (at.x + x)) * 4;
    if (!near[q]) continue;
    for (let c = 0; c < 4; c++) out.data[q * 4 + c] = sheet[i + c];
    if (sheet[i + 3] !== img.data[q * 4 + 3]) changed = true;
  }
  return changed ? out : undefined;
}

/** soft가 지금의 파츠 그림에서 나온 것인지. 파츠 그림을 고치거나 바꿨으면 거짓이라, 옛 가장자리 그림을 쓰지 않는다. */
export function softMatches(hard: Raster, soft: Raster): boolean {
  if (hard.w !== soft.w || hard.h !== soft.h) return false;
  for (let i = 0; i < hard.data.length; i += 4) {
    const a = hard.data[i + 3];
    if (a === 255) { if (soft.data[i + 3] < 128 || hard.data[i] !== soft.data[i] || hard.data[i + 1] !== soft.data[i + 1] || hard.data[i + 2] !== soft.data[i + 2]) return false; }
    else if (a !== 0 || soft.data[i + 3] >= 128) return false;
  }
  return true;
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

/** 색 c가 안쪽 색 f와 배경색 k를 잇는 선에서 벗어난 거리. 두 색이 섞인 것이면 0에 가깝다. */
function offLine(d: Uint8ClampedArray, c: number, f: number, k: [number, number, number]): number {
  const v0 = d[f] - k[0], v1 = d[f + 1] - k[1], v2 = d[f + 2] - k[2], q0 = d[c] - k[0], q1 = d[c + 1] - k[1], q2 = d[c + 2] - k[2];
  const l = v0 * v0 + v1 * v1 + v2 * v2, a = l > 1 ? Math.max(0, Math.min(1, (q0 * v0 + q1 * v1 + q2 * v2) / l)) : 0;
  return Math.hypot(q0 - a * v0, q1 - a * v1, q2 - a * v2);
}
/** 섞인 색으로 치는 거리 (0..441). 출처 없는 임시 값이고, 가장자리 색을 고르는 데만 쓴다. */
const MIX_FAR = 50;

/**
 * 색 c에 섞인 배경색 k의 몫 (0..1). 배경색에서 센 채널이 약한 채널보다 얼마나 더 센지로 잰다 (초록 배경이면 초록 - max(빨강, 파랑)).
 * 그림의 제 색도 배경색 쪽일 수 있어서(초록 옷), 안쪽 색 f가 이미 가진 만큼은 섞인 것으로 치지 않는다.
 * 흰색, 회색 배경은 이렇게 가릴 수 없어 0이다.
 */
function keyShare(c: ArrayLike<number>, f: ArrayLike<number>, k: [number, number, number]): number {
  const mid = (Math.max(...k) + Math.min(...k)) / 2;
  const excess = (v: ArrayLike<number>): number => {
    let hi = 255, lo = 0;
    for (let n = 0; n < 3; n++) if (k[n] > mid) hi = Math.min(hi, v[n]); else lo = Math.max(lo, v[n]);
    return hi - lo;
  };
  const full = excess(k), own = Math.max(0, excess(f));
  return full <= NEUTRAL_KEY || full <= own ? 0 : Math.max(0, Math.min(1, (excess(c) - own) / (full - own)));
}

/**
 * 가장자리 2px 띠의 색 번짐을 없앤다.
 * 띠의 픽셀은 "안쪽 색 F와 배경색 K가 섞인 것"으로 보고, 그 픽셀을 가장 잘 설명하는 이웃의 색을 F로 삼아 알파를 푼다.
 * 가장 깊은 이웃을 무조건 F로 쓰면, 작은 시트에서는 외곽선이 2px뿐이라 외곽선이 통째로 안쪽 옷 색으로 바뀐다
 * (같은 그림을 절반으로 줄이면 기준 그림과 덜 맞아 판정이 달라졌다). 안쪽 색으로 설명되지 않는 픽셀은 제 색을 둔다.
 * 다만 가는 외곽선은 안쪽까지 배경색이 번져 있어, 그 제 색이나 안쪽 색으로 고른 이웃의 색에도 배경색이 섞여 있다. 그 몫은 빼고 쓴다.
 * 배경과 같은 색이라 둘러싸여 남은 곳(inner)은 그대로 두고, 안쪽 색으로도 쓰지 않는다 (흰 소매의 외곽선이 희게 바뀌지 않게).
 */
function defringe(img: Raster, mask: Uint8Array, inner: Uint8Array, keyAt: Backdrop['at']): void {
  const { w, h, data } = img;
  const depth = insideDistance(mask, w, h, 8);
  const src = new Uint8ClampedArray(data);
  const R = 3;
  /** 배경색이 가장 덜 번진 이웃: 가장 깊은 것 (같으면 가까운 것). */
  const deepest = (x: number, y: number): number => {
    let q = y * w + x, dist = 0;
    for (let ny = Math.max(0, y - R); ny <= Math.min(h - 1, y + R); ny++) for (let nx = Math.max(0, x - R); nx <= Math.min(w - 1, x + R); nx++) {
      const n = ny * w + nx, d = (nx - x) ** 2 + (ny - y) ** 2;
      if (mask[n] && !inner[n] && (depth[n] > depth[q] || (depth[n] === depth[q] && d < dist))) { q = n; dist = d; }
    }
    return q * 4;
  };
  /** 자리 i의 색에서 배경색을 뺀 색과, 뺀 몫. */
  const unmix = (i: number, deep: number, key: [number, number, number]): [number, number, number, number] => {
    const c = src.subarray(i, i + 3), t = keyShare(c, src.subarray(deep, deep + 3), key);
    if (t <= 0 || t >= 1) return [c[0], c[1], c[2], t];
    const own = (n: number): number => Math.max(0, Math.min(255, (c[n] - t * key[n]) / (1 - t)));
    return [own(0), own(1), own(2), t];
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x;
    if (!mask[p] || inner[p] || depth[p] > 2) continue;
    const key = keyAt(x, y);
    const i = p * 4;
    /** 깊이가 min 이상인 이웃 가운데 이 픽셀을 가장 잘 설명하는 것 (비슷하면 가까운 것). */
    const pick = (min: number): { q: number; off: number } => {
      let q = -1, off = 1e9, score = 1e9;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (!mask[n] || inner[n] || depth[n] < min) continue;
        const o = offLine(src, i, n * 4, key), v = o + Math.hypot(dx, dy) * 2;
        if (v < score) { score = v; q = n; off = o; }
      }
      return { q, off };
    };
    let best = pick(3);
    if (best.q < 0) {
      // 가는 조각: 알파를 살짝 낮추고, 바로 옆의 더 두꺼운 곳보다 배경색이 더 섞인 몫만 뺀다. 리본처럼 두께가 고른 초록 줄은 옆도 같은 색이라 그대로다.
      const [r, g, b, t] = unmix(i, deepest(x, y), key);
      const d = Math.abs(src[i] - key[0]) + Math.abs(src[i + 1] - key[1]) + Math.abs(src[i + 2] - key[2]);
      const a = Math.max(0, Math.min(255, Math.round((d - 60) / 140 * 255)));
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = Math.min(a, Math.round((1 - t) * 255));
      continue;
    }
    const deep = deepest(x, y);
    if (best.off > MIX_FAR) {
      if (depth[p] === 2) {
        // 안쪽 색과 배경색이 섞인 것이 아니다: 2px짜리 외곽선의 제 색. 번진 배경색만 뺀다.
        const [r, g, b, t] = unmix(i, deep, key);
        data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = Math.round((1 - t) * 255);
        continue;
      }
      const rim = pick(2);
      if (rim.off < best.off) best = rim;
    }
    const [fr, fg, fb] = unmix(best.q * 4, deep, key);
    const vr = fr - key[0], vg = fg - key[1], vb = fb - key[2];
    const len2 = vr * vr + vg * vg + vb * vb;
    let a = len2 > 1 ? ((src[i] - key[0]) * vr + (src[i + 1] - key[1]) * vg + (src[i + 2] - key[2]) * vb) / len2 : 1;
    a = Math.max(0, Math.min(1, a));
    // 맨 바깥 1px는 더 믿지 않는다.
    if (depth[p] === 1) a = Math.min(a, 0.85);
    data[i] = fr; data[i + 1] = fg; data[i + 2] = fb; data[i + 3] = Math.round(a * 255);
  }
}
