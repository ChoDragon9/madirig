// 파츠 위에 격자 메시를 얹는다. 파일 입출력 없음.
import { PartPiece } from './split.js';

export interface GridMesh {
  /** 시트 좌표 [x0, y0, ...]. */
  vertices: number[];
  /** 파츠 그림 픽셀 좌표 [u0, v0, ...]. */
  uvs: number[];
  triangles: number[];
  /** 정점마다 축을 따라 잰 위치 t와 가로 위치 s (축 원점 기준). */
  ts: number[];
  /** 삼각형마다 파츠가 차지하는 몫 (0..1). 거의 투명한 삼각형을 검수에서 빼는 데 쓴다. */
  fill: number[];
}

export interface MeshFrame {
  /** 축 원점 (시트 좌표)과 축 방향 단위 벡터. */
  ox: number; oy: number; ux: number; uy: number;
}

function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  let cur = mask;
  for (let k = 0; k < r; k++) {
    const next = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (cur[p] || (x > 0 && cur[p - 1]) || (x < w - 1 && cur[p + 1]) || (y > 0 && cur[p - w]) || (y < h - 1 && cur[p + w])) next[p] = 1;
    }
    cur = next;
  }
  return cur;
}

/**
 * 축에 나란한 격자 메시. 파츠가 조금이라도 걸친 칸만 남긴다.
 * cell은 칸 크기(px). 그림의 투명한 부분이 윤곽을 만들기 때문에 메시는 윤곽보다 조금 넉넉하다.
 */
export function gridMesh(part: PartPiece, frame: MeshFrame, cell: number): GridMesh {
  const { w, h } = part.box;
  const m = dilate(part.mask, w, h, 3);
  const { ux, uy } = frame, vx = -uy, vy = ux;
  const ox = frame.ox - part.box.x, oy = frame.oy - part.box.y; // 파츠 그림 좌표의 원점
  let t0 = 1e9, t1 = -1e9, s0 = 1e9, s1 = -1e9;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!m[y * w + x]) continue;
    const dx = x + 0.5 - ox, dy = y + 0.5 - oy;
    const t = dx * ux + dy * uy, s = dx * vx + dy * vy;
    if (t < t0) t0 = t; if (t > t1) t1 = t; if (s < s0) s0 = s; if (s > s1) s1 = s;
  }
  if (t1 < t0) return { vertices: [], uvs: [], triangles: [], ts: [], fill: [] };
  const nt = Math.max(1, Math.ceil((t1 - t0 + 2) / cell)), ns = Math.max(1, Math.ceil((s1 - s0 + 2) / cell));
  const ct = (t1 - t0 + 2) / nt, cs = (s1 - s0 + 2) / ns;
  const tb = t0 - 1, sb = s0 - 1;
  const inside = (t: number, s: number): boolean => {
    const x = Math.floor(ox + t * ux + s * vx), y = Math.floor(oy + t * uy + s * vy);
    return x >= 0 && y >= 0 && x < w && y < h && m[y * w + x] === 1;
  };
  const vid = new Map<number, number>();
  const out: GridMesh = { vertices: [], uvs: [], triangles: [], ts: [], fill: [] };
  const solid = (t: number, s: number): boolean => {
    const x = Math.floor(ox + t * ux + s * vx), y = Math.floor(oy + t * uy + s * vy);
    return x >= 0 && y >= 0 && x < w && y < h && part.mask[y * w + x] === 1;
  };
  const vert = (i: number, j: number): number => {
    const key = i * (ns + 1) + j;
    let id = vid.get(key);
    if (id === undefined) {
      const t = tb + i * ct, s = sb + j * cs;
      const u = ox + t * ux + s * vx, v = oy + t * uy + s * vy;
      id = out.vertices.length / 2;
      out.vertices.push(u + part.box.x, v + part.box.y);
      out.uvs.push(u, v);
      out.ts.push(t, s);
      vid.set(key, id);
    }
    return id;
  };
  const K = 5;
  for (let i = 0; i < nt; i++) for (let j = 0; j < ns; j++) {
    let hit = false, n = 0;
    for (let a = 0; a <= K; a++) for (let b = 0; b <= K; b++) {
      if (inside(tb + (i + a / K) * ct, sb + (j + b / K) * cs)) hit = true;
      if (solid(tb + (i + a / K) * ct, sb + (j + b / K) * cs)) n++;
    }
    if (!hit) continue;
    const a = vert(i, j), b = vert(i + 1, j), c = vert(i + 1, j + 1), d = vert(i, j + 1);
    out.triangles.push(a, b, c, a, c, d);
    const f = n / ((K + 1) * (K + 1));
    out.fill.push(f, f);
  }
  return out;
}

/** 삼각형 넓이의 합과 뒤집힌 삼각형 수 (기준 메시와 비교). */
export function meshArea(vertices: ArrayLike<number>, triangles: number[], restVertices?: ArrayLike<number>): { area: number; flipped: number } {
  let area = 0, flipped = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 2, b = triangles[i + 1] * 2, c = triangles[i + 2] * 2;
    const s = (vertices[b] - vertices[a]) * (vertices[c + 1] - vertices[a + 1]) - (vertices[c] - vertices[a]) * (vertices[b + 1] - vertices[a + 1]);
    area += Math.abs(s) / 2;
    if (restVertices) {
      const r = (restVertices[b] - restVertices[a]) * (restVertices[c + 1] - restVertices[a + 1]) - (restVertices[c] - restVertices[a]) * (restVertices[b + 1] - restVertices[a + 1]);
      if (r * s < 0) flipped++;
    }
  }
  return { area, flipped };
}
