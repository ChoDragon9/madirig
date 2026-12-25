// RGBA 래스터와 그 위에 그리는 기본 도형. 파일 입출력 없음.

export interface Raster {
  w: number;
  h: number;
  data: Uint8ClampedArray; // RGBA, 비프리멀티플라이드
}

export type RGBA = [number, number, number, number];

export function newRaster(w: number, h: number, fill: RGBA = [0, 0, 0, 0]): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  if (fill[0] || fill[1] || fill[2] || fill[3]) {
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = fill[0]; data[i * 4 + 1] = fill[1]; data[i * 4 + 2] = fill[2]; data[i * 4 + 3] = fill[3];
    }
  }
  return { w, h, data };
}

export function cloneRaster(r: Raster): Raster {
  return { w: r.w, h: r.h, data: new Uint8ClampedArray(r.data) };
}

export function cropRaster(r: Raster, x0: number, y0: number, w: number, h: number): Raster {
  const out = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    const sy = y0 + y;
    if (sy < 0 || sy >= r.h) continue;
    for (let x = 0; x < w; x++) {
      const sx = x0 + x;
      if (sx < 0 || sx >= r.w) continue;
      const s = (sy * r.w + sx) * 4, d = (y * w + x) * 4;
      out.data[d] = r.data[s]; out.data[d + 1] = r.data[s + 1]; out.data[d + 2] = r.data[s + 2]; out.data[d + 3] = r.data[s + 3];
    }
  }
  return out;
}

/** 정수 배율로 줄이기 (면적 평균, 알파 가중). */
export function downscale(r: Raster, k: number): Raster {
  if (k <= 1) return cloneRaster(r);
  const w = Math.floor(r.w / k), h = Math.floor(r.h / k);
  const out = newRaster(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sr = 0, sg = 0, sb = 0, sa = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) {
      const s = ((y * k + dy) * r.w + (x * k + dx)) * 4, a = r.data[s + 3];
      sr += r.data[s] * a; sg += r.data[s + 1] * a; sb += r.data[s + 2] * a; sa += a;
    }
    const d = (y * w + x) * 4;
    if (sa > 0) { out.data[d] = sr / sa; out.data[d + 1] = sg / sa; out.data[d + 2] = sb / sa; }
    out.data[d + 3] = sa / (k * k);
  }
  return out;
}

/**
 * 정수가 아닌 배율로 다시 뽑기 (알파 가중). 나온 그림의 (i, j)칸 가운데는 원본의 (x0 + (i + 0.5) * k, y0 + (j + 0.5) * k)다.
 * 줄일 때(k > 1)는 그 칸이 덮는 넓이의 평균, 키울 때는 이웃 사이를 고르게 잇는다. 원본 크기가 달라도 k를 같이 바꾸면 거의 같은 그림이 나온다.
 */
export function resample(r: Raster, k: number, w: number, h: number, x0 = 0, y0 = 0): Raster {
  const half = Math.max(1, k) / 2;
  /** 칸마다 겹치는 원본 칸의 범위와 무게. */
  const spans = (n: number, o: number, size: number): Array<[number, number[]]> => Array.from({ length: n }, (_, i) => {
    const c = o + (i + 0.5) * k, a = c - half, b = c + half, s = Math.max(0, Math.floor(a)), e = Math.min(size - 1, Math.ceil(b) - 1), ws: number[] = [];
    for (let q = s; q <= e; q++) ws.push(Math.max(0, Math.min(b, q + 1) - Math.max(a, q)));
    return [s, ws];
  });
  const sx = spans(w, x0, r.w), sy = spans(h, y0, r.h), row = new Float32Array(w * r.h * 4), out = newRaster(w, h);
  const y0s = Math.max(0, Math.floor(y0 - half)), y1s = Math.min(r.h, Math.ceil(y0 + h * k + half));
  for (let y = y0s; y < y1s; y++) for (let x = 0; x < w; x++) {
    let cr = 0, cg = 0, cb = 0, ca = 0; const [s, ws] = sx[x];
    for (let q = 0; q < ws.length; q++) { const o = (y * r.w + s + q) * 4, a = r.data[o + 3] * ws[q]; if (!a) continue; cr += r.data[o] * a; cg += r.data[o + 1] * a; cb += r.data[o + 2] * a; ca += a; }
    const d = (y * w + x) * 4; row[d] = cr; row[d + 1] = cg; row[d + 2] = cb; row[d + 3] = ca;
  }
  const area = 4 * half * half;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let cr = 0, cg = 0, cb = 0, ca = 0; const [s, ws] = sy[y];
    for (let q = 0; q < ws.length; q++) { const o = ((s + q) * w + x) * 4, v = ws[q]; cr += row[o] * v; cg += row[o + 1] * v; cb += row[o + 2] * v; ca += row[o + 3] * v; }
    if (ca <= 0) continue;
    const d = (y * w + x) * 4; out.data[d] = cr / ca; out.data[d + 1] = cg / ca; out.data[d + 2] = cb / ca; out.data[d + 3] = ca / area;
  }
  return out;
}

/** src를 dst 위에 알파 합성 (정수 위치). */
export function blit(dst: Raster, src: Raster, dx: number, dy: number, opacity = 1): void {
  for (let y = 0; y < src.h; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dst.h) continue;
    for (let x = 0; x < src.w; x++) {
      const tx = dx + x;
      if (tx < 0 || tx >= dst.w) continue;
      const s = (y * src.w + x) * 4;
      const a = (src.data[s + 3] / 255) * opacity;
      if (a <= 0) continue;
      blendPixel(dst, tx, ty, src.data[s], src.data[s + 1], src.data[s + 2], a);
    }
  }
}

export function blendPixel(dst: Raster, x: number, y: number, r: number, g: number, b: number, a: number): void {
  if (x < 0 || y < 0 || x >= dst.w || y >= dst.h || a <= 0) return;
  const d = (y * dst.w + x) * 4;
  const da = dst.data[d + 3] / 255;
  const oa = a + da * (1 - a);
  if (oa <= 0) return;
  dst.data[d] = (r * a + dst.data[d] * da * (1 - a)) / oa;
  dst.data[d + 1] = (g * a + dst.data[d + 1] * da * (1 - a)) / oa;
  dst.data[d + 2] = (b * a + dst.data[d + 2] * da * (1 - a)) / oa;
  dst.data[d + 3] = oa * 255;
}

export function fillRect(dst: Raster, x0: number, y0: number, w: number, h: number, c: RGBA): void {
  const a = c[3] / 255;
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(dst.h, Math.ceil(y0 + h)); y++)
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(dst.w, Math.ceil(x0 + w)); x++) blendPixel(dst, x, y, c[0], c[1], c[2], a);
}

/** 원판 (가장자리 1px 부드럽게). */
export function fillCircle(dst: Raster, cx: number, cy: number, r: number, c: RGBA): void {
  const a = c[3] / 255;
  for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
    const d = Math.hypot(x - cx, y - cy);
    const cov = Math.max(0, Math.min(1, r - d + 0.5));
    if (cov > 0) blendPixel(dst, x, y, c[0], c[1], c[2], a * cov);
  }
}

/** 고리. dash > 0이면 점선 (호 길이 px 단위). */
export function strokeCircle(dst: Raster, cx: number, cy: number, r: number, width: number, c: RGBA, dash = 0): void {
  const a = c[3] / 255, hw = width / 2;
  for (let y = Math.floor(cy - r - hw - 1); y <= Math.ceil(cy + r + hw + 1); y++) for (let x = Math.floor(cx - r - hw - 1); x <= Math.ceil(cx + r + hw + 1); x++) {
    const d = Math.hypot(x - cx, y - cy);
    const cov = Math.max(0, Math.min(1, hw - Math.abs(d - r) + 0.5));
    if (cov <= 0) continue;
    if (dash > 0) {
      const arc = (Math.atan2(y - cy, x - cx) + Math.PI) * r;
      if (Math.floor(arc / dash) % 2 === 1) continue;
    }
    blendPixel(dst, x, y, c[0], c[1], c[2], a * cov);
  }
}

/** 굵기 있는 선분. dash > 0이면 점선. */
export function strokeLine(dst: Raster, x0: number, y0: number, x1: number, y1: number, width: number, c: RGBA, dash = 0): void {
  const a = c[3] / 255, hw = width / 2;
  const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy || 1e-9, len = Math.sqrt(len2);
  const minX = Math.floor(Math.min(x0, x1) - hw - 1), maxX = Math.ceil(Math.max(x0, x1) + hw + 1);
  const minY = Math.floor(Math.min(y0, y1) - hw - 1), maxY = Math.ceil(Math.max(y0, y1) + hw + 1);
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    let t = ((x - x0) * dx + (y - y0) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy));
    const cov = Math.max(0, Math.min(1, hw - d + 0.5));
    if (cov <= 0) continue;
    if (dash > 0 && Math.floor((t * len) / dash) % 2 === 1) continue;
    blendPixel(dst, x, y, c[0], c[1], c[2], a * cov);
  }
}

export function strokePolyline(dst: Raster, pts: Array<[number, number]>, width: number, c: RGBA, closed = false, dash = 0): void {
  for (let i = 0; i + 1 < pts.length; i++) strokeLine(dst, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], width, c, dash);
  if (closed && pts.length > 2) strokeLine(dst, pts[pts.length - 1][0], pts[pts.length - 1][1], pts[0][0], pts[0][1], width, c, dash);
}

// 5x7 숫자·영문 대문자 비트맵 글꼴. 시스템 글꼴에 기대지 않으려고 직접 그린다.
const GLYPHS: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  'A': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  'C': ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  'D': ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  'F': ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  'I': ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  'J': ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  'L': ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  'M': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  'N': ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  'O': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  'Q': ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  'S': ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  'U': ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  'V': ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  'W': ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  'X': ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  'Y': ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  'Z': ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '%': ['11001', '11010', '00010', '00100', '01000', '01011', '10011'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

export function textWidth(text: string, scale: number): number {
  return text.length * 6 * scale - scale;
}

/** 숫자와 영문 대문자만 그린다. halo가 있으면 글자 둘레에 테두리를 넣는다. */
export function drawText(dst: Raster, text: string, x: number, y: number, scale: number, c: RGBA, halo?: RGBA): void {
  const up = text.toUpperCase();
  const pass = (col: RGBA, grow: number) => {
    let cx = x;
    for (const ch of up) {
      const g = GLYPHS[ch] ?? GLYPHS['?'];
      for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 5; gx++) {
        if (g[gy][gx] !== '1') continue;
        fillRect(dst, cx + gx * scale - grow, y + gy * scale - grow, scale + grow * 2, scale + grow * 2, col);
      }
      cx += 6 * scale;
    }
  };
  if (halo) pass(halo, Math.max(1, Math.round(scale * 0.6)));
  pass(c, 0);
}

/** 번호 딱지: 둥근 바탕 위에 글자. */
export function drawBadge(dst: Raster, text: string, cx: number, cy: number, scale: number, fg: RGBA = [255, 255, 255, 255], bg: RGBA = [20, 20, 28, 235]): void {
  const tw = textWidth(text, scale), th = 7 * scale, pad = Math.round(scale * 2.2);
  const w = tw + pad * 2, h = th + pad * 2, x0 = Math.round(cx - w / 2), y0 = Math.round(cy - h / 2);
  fillRect(dst, x0, y0, w, h, bg);
  drawText(dst, text, x0 + pad, y0 + pad, scale, fg);
}

/** 그림을 좌우로 뒤집은 사본. */
export function mirrorRaster(r: Raster): Raster {
  const out = new Uint8ClampedArray(r.data.length);
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    const a = (y * r.w + x) * 4, b = (y * r.w + (r.w - 1 - x)) * 4;
    out[b] = r.data[a]; out[b + 1] = r.data[a + 1]; out[b + 2] = r.data[a + 2]; out[b + 3] = r.data[a + 3];
  }
  return { w: r.w, h: r.h, data: out };
}
