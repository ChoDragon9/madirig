// 리그를 자세대로 그린다 (소프트웨어 래스터라이저). 파일 입출력 없음.
import { Raster } from '../core/raster.js';
import { Rig, RigPlayer, Pose, Mat } from '../player/rig.js';

export interface View {
  /** 리그 좌표 → 화면 좌표: sx = (x - ox) * scale, sy = (y - oy) * scale */
  scale: number;
  ox: number; oy: number;
}

/** 텍스처 입힌 삼각형들을 dst에 알파 합성한다. verts는 화면 좌표. */
export function drawMesh(dst: Raster, tex: Raster, verts: ArrayLike<number>, uvs: ArrayLike<number>, tris: number[], opacity = 1, uvScale = 1): void {
  const W = dst.w, H = dst.h, D = dst.data, T = tex.data, tw = tex.w, th = tex.h;
  for (let i = 0; i < tris.length; i += 3) {
    const ia = tris[i] * 2, ib = tris[i + 1] * 2, ic = tris[i + 2] * 2;
    let x0 = verts[ia], y0 = verts[ia + 1], x1 = verts[ib], y1 = verts[ib + 1], x2 = verts[ic], y2 = verts[ic + 1];
    let u0 = uvs[ia] * uvScale, v0 = uvs[ia + 1] * uvScale, u1 = uvs[ib] * uvScale, v1 = uvs[ib + 1] * uvScale, u2 = uvs[ic] * uvScale, v2 = uvs[ic + 1] * uvScale;
    let area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) continue;
    if (area < 0) { // 감는 방향을 맞춘다.
      [x1, x2] = [x2, x1]; [y1, y2] = [y2, y1]; [u1, u2] = [u2, u1]; [v1, v2] = [v2, v1]; area = -area;
    }
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minX > maxX || minY > maxY) continue;
    // 왼쪽 위 규칙: 이웃 삼각형과 겹쳐 그리지 않게. 변 위에 놓인 점은 두 삼각형이 -0과 +0으로 엇갈리게 재서 둘 다 빠뜨릴 수 있다
    // (한 점짜리 구멍). 그래서 가져가는 쪽은 그만큼 넉넉히, 넘기는 쪽은 그만큼 모자라게 본다.
    const bias = (ax: number, ay: number, bx: number, by: number): number => ((by - ay < 0) || (by - ay === 0 && bx - ax > 0) ? 1e-7 : -1e-7);
    const b0 = bias(x1, y1, x2, y2), b1 = bias(x2, y2, x0, y0), b2 = bias(x0, y0, x1, y1);
    const inv = 1 / area;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = (x1 - px) * (y2 - py) - (x2 - px) * (y1 - py);
        const w1 = (x2 - px) * (y0 - py) - (x0 - px) * (y2 - py);
        const w2 = (x0 - px) * (y1 - py) - (x1 - px) * (y0 - py);
        if (w0 + b0 < 0 || w1 + b1 < 0 || w2 + b2 < 0) continue;
        const l0 = w0 * inv, l1 = w1 * inv, l2 = w2 * inv;
        const u = l0 * u0 + l1 * u1 + l2 * u2 - 0.5, v = l0 * v0 + l1 * v1 + l2 * v2 - 0.5;
        const ui = Math.floor(u), vi = Math.floor(v);
        if (ui < -1 || vi < -1 || ui >= tw || vi >= th) continue;
        const fu = u - ui, fv = v - vi;
        // 이선형 보간 (알파를 곱한 색으로).
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < 4; k++) {
          const xx = ui + (k & 1), yy = vi + (k >> 1);
          if (xx < 0 || yy < 0 || xx >= tw || yy >= th) continue;
          const wgt = ((k & 1) ? fu : 1 - fu) * ((k >> 1) ? fv : 1 - fv);
          const o = (yy * tw + xx) * 4, al = T[o + 3] * wgt;
          r += T[o] * al; g += T[o + 1] * al; b += T[o + 2] * al; a += al;
        }
        if (a <= 0.5) continue;
        const sr = r / a, sg = g / a, sb = b / a, sa = (a / 255) * opacity;
        const d = (y * W + x) * 4;
        const da = D[d + 3] / 255, oa = sa + da * (1 - sa);
        D[d] = (sr * sa + D[d] * da * (1 - sa)) / oa;
        D[d + 1] = (sg * sa + D[d + 1] * da * (1 - sa)) / oa;
        D[d + 2] = (sb * sa + D[d + 2] * da * (1 - sa)) / oa;
        D[d + 3] = oa * 255;
      }
    }
  }
}

/** 그림 경로 → 텍스처. uvScale은 텍스처를 미리 줄여 둔 배율 (1/k). */
export interface Textures { images: Map<string, Raster>; uvScale: number }

/** 리그를 자세대로 dst에 그린다. only가 있으면 그 파츠만. */
export function drawRig(dst: Raster, player: RigPlayer, textures: Textures, pose: Pose, view: View, only?: Set<string>): Mat[] {
  const rig: Rig = player.rig;
  const world = player.world(pose);
  const byName = new Map(rig.parts.map(p => [p.name, p]));
  for (const slot of rig.slots) {
    if (only && !only.has(slot)) continue;
    const part = byName.get(slot);
    if (!part) continue;
    const tex = textures.images.get(part.image);
    if (!tex) continue;
    const sk = player.skin(part, world);
    const scr = new Float32Array(sk.length);
    for (let i = 0; i < sk.length; i += 2) { scr[i] = (sk[i] - view.ox) * view.scale; scr[i + 1] = (sk[i + 1] - view.oy) * view.scale; }
    drawMesh(dst, tex, scr, part.uvs, part.triangles, part.opacity ?? 1, textures.uvScale);
  }
  return world;
}

/** 기본 자세 상자에 여백을 두고 화면에 맞추는 보기. */
export function fitView(rig: Rig, width: number, height: number, margin = 0.08, extra?: { x0: number; y0: number; x1: number; y1: number }): View {
  const b = extra ?? rig.bounds;
  const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
  const scale = Math.min(width * (1 - margin * 2) / bw, height * (1 - margin * 2) / bh);
  const ox = (b.x0 + b.x1) / 2 - width / 2 / scale;
  const oy = b.y1 - (height * (1 - margin)) / scale;
  return { scale, ox, oy };
}
