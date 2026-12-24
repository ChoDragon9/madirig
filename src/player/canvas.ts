// WebGL을 못 쓰는 곳에서 2D 캔버스로 그린다. 같은 정점을 쓰므로 모습은 같고, 조금 느리다. 브라우저 전용.
import type { Actor, Character, DrawPart } from './actor.js';
import type { Camera, Painter } from './webgl.js';

/** 그림의 px → 화면의 아핀 변환 [a, b, c, d, e, f]. */
export type Affine = [number, number, number, number, number, number];

/** 세 점의 그림 자리와 화면 자리에서 변환을 구한다. 납작한 삼각형이면 null. */
export function affineOf(u: ArrayLike<number>, p: ArrayLike<number>, i: number, j: number, k: number, w: number, h: number): Affine | null {
  const u0 = u[i * 2] * w, v0 = u[i * 2 + 1] * h, u1 = u[j * 2] * w - u0, v1 = u[j * 2 + 1] * h - v0, u2 = u[k * 2] * w - u0, v2 = u[k * 2 + 1] * h - v0;
  const D = u1 * v2 - u2 * v1; if (Math.abs(D) < 1e-6) return null;
  const x0 = p[i * 2], y0 = p[i * 2 + 1], x1 = p[j * 2] - x0, y1 = p[j * 2 + 1] - y0, x2 = p[k * 2] - x0, y2 = p[k * 2 + 1] - y0;
  const a = (x1 * v2 - x2 * v1) / D, b = (y1 * v2 - y2 * v1) / D, c = (x2 * u1 - x1 * u2) / D, d = (y2 * u1 - y1 * u2) / D;
  return [a, b, c, d, x0 - a * u0 - c * v0, y0 - b * u0 - d * v0];
}

/** 한 뼈에만 붙은 삼각형들의 묶음은 한 번에, 나머지는 하나씩 그린다. */
interface Batch { tris: number[]; box: [number, number, number, number]; whole: boolean }

export class CanvasPainter implements Painter {
  readonly kind = 'canvas' as const;
  private readonly ctx: CanvasRenderingContext2D;
  private cam: Affine = [1, 0, 0, 1, 0, 0];
  private readonly batches = new WeakMap<Character, Map<DrawPart, Batch[]>>();
  /** 작게 그릴 때 쓰는 줄인 그림들 (1/2, 1/4, ...). */
  private readonly small = new WeakMap<Character, CanvasImageSource[]>();

  constructor(ctx: CanvasRenderingContext2D) { this.ctx = ctx; }
  static create(canvas: HTMLCanvasElement): CanvasPainter | null { const c = canvas.getContext('2d'); return c ? new CanvasPainter(c) : null; }

  begin(width: number, height: number, ratio: number, c: Camera, bg: [number, number, number, number] | null): void {
    const x = this.ctx, k = c.zoom * ratio;
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
    if (bg) { x.clearRect(0, 0, width * ratio, height * ratio); if (bg[3] > 0) { x.fillStyle = `rgba(${bg.slice(0, 3).map(v => Math.round(v * 255)).join(',')},${bg[3]})`; x.fillRect(0, 0, width * ratio, height * ratio); } }
    x.imageSmoothingEnabled = true;
    this.cam = [k, 0, 0, k, (c.originX - c.x * c.zoom) * ratio, (c.originY - c.y * c.zoom) * ratio];
  }

  private split(ch: Character): Map<DrawPart, Batch[]> {
    let m = this.batches.get(ch); if (m) return m;
    m = new Map(); const [w, h] = ch.data.imageSize, uv = ch.uvs;
    const boxOf = (vs: Iterable<number>): Batch['box'] => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const v of vs) { a = Math.min(a, uv[v * 2] * w); c = Math.max(c, uv[v * 2] * w); b = Math.min(b, uv[v * 2 + 1] * h); d = Math.max(d, uv[v * 2 + 1] * h); } a = Math.max(0, Math.floor(a) - 1); b = Math.max(0, Math.floor(b) - 1); return [a, b, Math.min(w, Math.ceil(c) + 1) - a, Math.min(h, Math.ceil(d) + 1) - b]; };
    // 정점이 뼈 하나에 온전히 붙어 있으면 그 뼈, 아니면 -1.
    const only = (v: number): number => { let k = -1; for (let i = ch.inflStart[v]; i < ch.inflStart[v + 1]; i++) if (ch.inflWeight[i] > 0.001) { if (ch.inflWeight[i] < 0.999) return -1; k = ch.inflBone[i]; } return k; };
    for (const p of ch.parts) {
      const list: Batch[] = [], by = new Map<number, number[]>(), T = ch.triangles;
      const all: number[] = []; for (let i = p.indexStart; i < p.indexStart + p.indexCount; i += 3) all.push(T[i], T[i + 1], T[i + 2]);
      if (p.rigidBone >= 0) { m.set(p, [{ tris: all, box: boxOf(all), whole: true }]); continue; }
      const loose: Batch[] = [];
      for (let i = 0; i < all.length; i += 3) {
        const t = [all[i], all[i + 1], all[i + 2]], b = only(t[0]);
        if (b >= 0 && only(t[1]) === b && only(t[2]) === b) { const q = by.get(b); if (q) q.push(...t); else by.set(b, t); } else loose.push({ tris: t, box: boxOf(t), whole: false });
      }
      for (const t of by.values()) list.push({ tris: t, box: boxOf(t), whole: false });
      m.set(p, [...loose, ...list]);
    }
    this.batches.set(ch, m); return m;
  }

  /** 그리는 크기에 맞는 그림: 절반보다 작게 그리면 미리 줄인 그림을 써서 자글거리지 않게 한다. */
  private imageFor(ch: Character, scale: number): { img: CanvasImageSource; k: number } {
    const base = ch.image as CanvasImageSource | null; if (!base) throw new Error(`${ch.name}의 그림을 아직 읽지 않았어요. load로 읽거나 image를 넣어 주세요.`);
    const level = Math.max(0, Math.min(3, Math.floor(Math.log2(1 / Math.max(1e-3, scale)) + 0.15)));
    if (!level || typeof document === 'undefined') return { img: base, k: 1 };
    let list = this.small.get(ch); if (!list) { list = []; this.small.set(ch, list); }
    const [w, h] = ch.data.imageSize;
    for (let i = list.length; i < level; i++) {
      const c = document.createElement('canvas'); c.width = Math.max(1, w >> (i + 1)); c.height = Math.max(1, h >> (i + 1));
      const x = c.getContext('2d')!; x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(i ? list[i - 1] : base, 0, 0, c.width, c.height); list.push(c);
    }
    return { img: list[level - 1], k: 1 / (1 << level) };
  }

  draw(a: Actor): void {
    if (a.alpha <= 0) return;
    const x = this.ctx, ch = a.character, P = a.positions, [w, h] = ch.data.imageSize, C = this.cam, parts = this.split(ch);
    let img: { img: CanvasImageSource; k: number } | null = null;
    for (const p of a.visible) {
      x.globalAlpha = Math.min(1, a.alpha) * p.opacity;
      for (const b of parts.get(p)!) {
        // 묶음은 한 덩어리로 움직이므로 가장 큰 삼각형 하나로 변환을 구한다.
        const T = b.tris; let bi = 0, bs = -1;
        for (let i = 0; i < T.length && (bi === 0 || T.length > 3); i += 3) { const s = Math.abs((ch.uvs[T[i + 1] * 2] - ch.uvs[T[i] * 2]) * (ch.uvs[T[i + 2] * 2 + 1] - ch.uvs[T[i] * 2 + 1]) - (ch.uvs[T[i + 2] * 2] - ch.uvs[T[i] * 2]) * (ch.uvs[T[i + 1] * 2 + 1] - ch.uvs[T[i] * 2 + 1])); if (s > bs) { bs = s; bi = i; } }
        const m = affineOf(ch.uvs, P, T[bi], T[bi + 1], T[bi + 2], w, h); if (!m) continue;
        img ??= this.imageFor(ch, Math.hypot(m[0], m[1]) * C[0]);
        const [bx, by, bw, bh] = b.box, k = img.k;
        if (!b.whole) {
          // 이웃 삼각형과의 틈이 실금으로 보이지 않게 화면에서 0.6px쯤 넓혀 자른다.
          x.save(); x.setTransform(C[0], 0, 0, C[3], C[4], C[5]); x.beginPath();
          const grow = 0.6 / C[0];
          for (let i = 0; i < T.length; i += 3) {
            const q = [0, 1, 2].map(j => [P[T[i + j] * 2], P[T[i + j] * 2 + 1]]), cx = (q[0][0] + q[1][0] + q[2][0]) / 3, cy = (q[0][1] + q[1][1] + q[2][1]) / 3;
            // 돌아간 방향을 맞춰, 겹친 자리가 비지 않게 한다.
            if ((q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) < (q[2][0] - q[0][0]) * (q[1][1] - q[0][1])) q.reverse();
            q.forEach(([px, py], j) => { const dx = px - cx, dy = py - cy, l = Math.hypot(dx, dy) || 1, g = T.length > 3 ? 0 : grow; if (j) x.lineTo(px + dx / l * g, py + dy / l * g); else x.moveTo(px + dx / l * g, py + dy / l * g); });
            x.closePath();
          }
          x.clip();
        }
        x.setTransform(C[0] * m[0], C[3] * m[1], C[0] * m[2], C[3] * m[3], C[0] * m[4] + C[4], C[3] * m[5] + C[5]);
        x.drawImage(img.img, bx * k, by * k, bw * k, bh * k, bx, by, bw, bh);
        if (!b.whole) x.restore();
      }
    }
    x.globalAlpha = 1;
  }

  end(): void { this.ctx.setTransform(1, 0, 0, 1, 0, 0); }
  dispose(): void { /* 캔버스가 치워지면 함께 사라진다. */ }
}
