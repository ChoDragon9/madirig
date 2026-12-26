// 파츠 그림을 한 장에 모은다. 파일 입출력 없음.
import { Raster, newRaster } from '../core/raster.js';
import { Rig, rigHeight } from '../player/rig.js';
import { CharacterData } from '../player/actor.js';
import { RigClip } from '../player/clip.js';

export interface PackResult { data: CharacterData; atlas: Raster; /** 그림을 줄인 배율. */ scale: number; used: number }

/** 면적 평균으로 줄이면서 (u0, v0)부터 w x h 칸을 채운다. 그림 밖은 투명하다. */
function shrinkInto(dst: Raster, dx: number, dy: number, w: number, h: number, src: Raster, u0: number, v0: number, k: number): void {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = u0 + x / k, x1 = u0 + (x + 1) / k, y0 = v0 + y / k, y1 = v0 + (y + 1) / k;
    let r = 0, g = 0, b = 0, a = 0, tot = 0;
    for (let sy = Math.floor(y0); sy < y1; sy++) {
      const wy = Math.min(sy + 1, y1) - Math.max(sy, y0); if (wy <= 0) continue;
      for (let sx = Math.floor(x0); sx < x1; sx++) {
        const wx = Math.min(sx + 1, x1) - Math.max(sx, x0); if (wx <= 0) continue;
        const wt = wx * wy; tot += wt;
        if (sx < 0 || sy < 0 || sx >= src.w || sy >= src.h) continue;
        const o = (sy * src.w + sx) * 4, al = src.data[o + 3] * wt;
        r += src.data[o] * al; g += src.data[o + 1] * al; b += src.data[o + 2] * al; a += al;
      }
    }
    if (a <= 0) continue;
    const d = ((dy + y) * dst.w + dx + x) * 4;
    dst.data[d] = r / a; dst.data[d + 1] = g / a; dst.data[d + 2] = b / a; dst.data[d + 3] = a / tot;
  }
}

interface Box { key: string; w: number; h: number; u0: number; v0: number; img: Raster; x: number; y: number }

/** 선반 채우기: 큰 것부터 줄을 맞춰 놓는다. 못 놓으면 null. */
function shelf(boxes: Box[], W: number, H: number, pad: number): boolean {
  let x = pad, y = pad, row = 0;
  for (const b of boxes) {
    if (b.w + pad * 2 > W) return false;
    if (x + b.w + pad > W) { x = pad; y += row + pad; row = 0; }
    if (y + b.h + pad > H) return false;
    b.x = x; b.y = y; x += b.w + pad; row = Math.max(row, b.h);
  }
  return true;
}

const SIZES: Array<[number, number]> = [];
for (let p = 7; p <= 12; p++) { const n = 1 << p; SIZES.push([n, n / 2], [n, n]); }

/**
 * 게임용 자료를 만든다: 그림 한 장과, 그 그림을 가리키는 리그와 동작.
 * height는 그림에 담을 캐릭터의 키(px). 게임에서 가장 크게 그릴 크기의 두 배쯤이면 충분하다.
 */
export function packCharacter(name: string, rig: Rig, clips: RigClip[], images: Map<string, Raster>, height: number, imageFile: string): PackResult {
  const H = rigHeight(rig), unit = height / H, pad = 4;
  const boxes: Box[] = [], keyOf = new Map<string, string>(), kOf = new Map<string, number>();
  for (const p of rig.parts) {
    const img = images.get(p.name); if (!img) throw new Error(`파츠 그림이 없어요: ${p.name}`);
    // 그림 px 하나가 리그에서 차지하는 크기로, 파츠마다 줄일 배율을 정한다 (키우지는 않는다).
    let s = 0, c = 0; for (let i = 2; i < p.vertices.length; i += 2) { const du = Math.hypot(p.uvs[i] - p.uvs[0], p.uvs[i + 1] - p.uvs[1]); if (du > 1) { s += Math.hypot(p.vertices[i] - p.vertices[0], p.vertices[i + 1] - p.vertices[1]) / du; c++; } }
    const k = Math.min(1, unit * (c ? s / c : 1));
    let u0 = 1e9, v0 = 1e9, u1 = -1e9, v1 = -1e9;
    for (let i = 0; i < p.uvs.length; i += 2) { u0 = Math.min(u0, p.uvs[i]); u1 = Math.max(u1, p.uvs[i]); v0 = Math.min(v0, p.uvs[i + 1]); v1 = Math.max(v1, p.uvs[i + 1]); }
    u0 = Math.floor(u0); v0 = Math.floor(v0);
    const key = `${p.image}|${u0},${v0},${Math.ceil(u1)},${Math.ceil(v1)}|${k.toFixed(4)}`;
    keyOf.set(p.name, key); kOf.set(p.name, k);
    if (!boxes.some(b => b.key === key)) boxes.push({ key, w: Math.ceil((u1 - u0) * k) + 1, h: Math.ceil((v1 - v0) * k) + 1, u0, v0, img, x: 0, y: 0 });
  }
  const order = boxes.slice().sort((a, b) => b.h - a.h || b.w - a.w || (a.key < b.key ? -1 : 1));
  const size = SIZES.find(([w, h]) => shelf(order, w, h, pad));
  if (!size) throw new Error('파츠 그림이 4096px 한 장에 다 들어가지 않아요. --height를 줄여 주세요.');
  shelf(order, size[0], size[1], pad);
  const atlas = newRaster(size[0], size[1]);
  const at = new Map(boxes.map(b => [b.key, b]));
  for (const p of rig.parts) { const b = at.get(keyOf.get(p.name)!)!; if (b.img) shrinkInto(atlas, b.x, b.y, b.w, b.h, b.img, b.u0, b.v0, kOf.get(p.name)!); }
  let used = 0; for (const b of boxes) used += b.w * b.h;
  const r2 = (v: number): number => Math.round(v * 100) / 100, r6 = (v: number): number => Math.round(v * 1e6) / 1e6;
  const out = JSON.parse(JSON.stringify(rig)) as Rig;
  for (const p of out.parts) {
    const b = at.get(keyOf.get(p.name)!)!, k = kOf.get(p.name)!;
    p.uvs = p.uvs.map((v, i) => r2(i % 2 ? b.y + (v - b.v0) * k : b.x + (v - b.u0) * k));
    p.atlas = { x: b.x, y: b.y, w: b.w, h: b.h, u0: b.u0, v0: b.v0, scale: r6(k) };
    // 놓은 자리도 uvs와 같은 모은 그림의 px에서 재게 고친다.
    if (p.place) { const [m0, m1, m2, m3, e, f] = p.place, du = b.u0 - b.x / k, dv = b.v0 - b.y / k; p.place = [r6(m0 / k), r6(m1 / k), r6(m2 / k), r6(m3 / k), r6(e + m0 * du + m2 * dv), r6(f + m1 * du + m3 * dv)]; }
    p.image = ''; // 그림은 한 장뿐이다.
  }
  delete out.source; delete out.meta;
  return {
    data: { format: 'madirig-character-1', name, image: imageFile, imageSize: size, height: Math.round(H * 100) / 100, rig: out, clips: Object.fromEntries(clips.map(c => [c.name, c])) },
    atlas, scale: unit, used: used / (size[0] * size[1]),
  };
}
