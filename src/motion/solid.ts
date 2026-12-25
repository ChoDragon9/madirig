// 파츠 그림의 윤곽 점과 발바닥 점을 메시에 묶어 둔다. 자세가 바뀌어도 "그려진 곳"이 어디인지 잴 수 있다. 파일 입출력 없음.
import { Raster } from '../core/raster.js';
import { Rig, RigPart, RigPlayer, rigHeight, Mat } from '../player/rig.js';
import { Side, SIDES } from './format.js';

/** 메시 삼각형 하나에 묶인 점들. tri는 정점 번호 셋, w는 무게중심 좌표 셋. */
export interface SolidPoints { part: string; n: number; tri: Uint32Array; w: Float32Array }

/** 그림 좌표의 점들을 메시에 묶는다. 어느 삼각형에도 안 든 점은 버린다. */
export function bindPoints(part: RigPart, pts: Array<[number, number]>): SolidPoints {
  const T = part.triangles, U = part.uvs, tri: number[] = [], w: number[] = [];
  for (const [u, v] of pts) {
    for (let i = 0; i < T.length; i += 3) {
      const a = T[i] * 2, b = T[i + 1] * 2, c = T[i + 2] * 2;
      const d = (U[b] - U[a]) * (U[c + 1] - U[a + 1]) - (U[c] - U[a]) * (U[b + 1] - U[a + 1]);
      if (Math.abs(d) < 1e-9) continue;
      const w1 = ((u - U[a]) * (U[c + 1] - U[a + 1]) - (U[c] - U[a]) * (v - U[a + 1])) / d;
      const w2 = ((U[b] - U[a]) * (v - U[a + 1]) - (u - U[a]) * (U[b + 1] - U[a + 1])) / d;
      if (w1 < -1e-4 || w2 < -1e-4 || w1 + w2 > 1.0001) continue;
      tri.push(T[i], T[i + 1], T[i + 2]); w.push(1 - w1 - w2, w1, w2);
      break;
    }
  }
  return { part: part.name, n: tri.length / 3, tri: Uint32Array.from(tri), w: Float32Array.from(w) };
}

/** 자세를 적용한 정점 자리에서 묶인 점의 자리를 읽는다. */
export function solidAt(s: SolidPoints, i: number, verts: ArrayLike<number>): [number, number] {
  let x = 0, y = 0;
  for (let k = 0; k < 3; k++) { const v = s.tri[i * 3 + k] * 2, w = s.w[i * 3 + k]; x += verts[v] * w; y += verts[v + 1] * w; }
  return [x, y];
}

/** 불투명한 부분의 윤곽 점을 고르게 고른다 (그림 좌표). */
export function outlinePoints(img: Raster, want = 90): Array<[number, number]> {
  const { w, h, data } = img, on = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] >= 128;
  const all: Array<[number, number]> = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y) && !(on(x - 1, y) && on(x + 1, y) && on(x, y - 1) && on(x, y + 1))) all.push([x + 0.5, y + 0.5]);
  // 격자 칸마다 하나씩: 윤곽을 따라 고르게 남는다.
  const cell = Math.max(2, Math.sqrt(all.length / want) * 3), seen = new Set<string>(), out: Array<[number, number]> = [];
  for (const p of all) { const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`; if (!seen.has(k)) { seen.add(k); out.push(p); } }
  // 맨 위, 맨 아래, 맨 왼쪽, 맨 오른쪽은 꼭 넣는다.
  if (all.length) for (const f of [(p: [number, number]) => p[0], (p: [number, number]) => -p[0], (p: [number, number]) => p[1], (p: [number, number]) => -p[1]]) out.push(all.reduce((a, b) => (f(b) < f(a) ? b : a)));
  return out;
}

export interface Solids {
  outline: Map<string, SolidPoints>;
  /** 발마다 발뒤꿈치와 발끝 바닥 점 (기본 자세의 리그 좌표). */
  sole: Partial<Record<Side, { heel: [number, number]; toe: [number, number] }>>;
}

/** 리그의 파츠 그림에서 윤곽 점과 발바닥을 찾는다. images는 파츠 이름 → 그림. */
export function buildSolids(rig: Rig, player: RigPlayer, images: Map<string, Raster>): Solids {
  const outline = new Map<string, SolidPoints>(), sole: Solids['sole'] = {};
  for (const p of rig.parts) { if (p.face) continue; const im = images.get(p.name); if (im) outline.set(p.name, bindPoints(p, outlinePoints(im))); }
  for (const s of SIDES) {
    const leg = rig.parts.find(p => p.name === `leg_${s}`), o = outline.get(`leg_${s}`), fi = player.index.get(`foot_${s}`);
    if (fi === undefined) continue;
    const an = player.bonePoint(`foot_${s}`, player.restWorld), H = rigHeight(rig);
    let heel: [number, number] | null = null, toe: [number, number] | null = null;
    if (leg && o) {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < o.n; i++) { const q = solidAt(o, i, leg.vertices); if (q[1] > an[1]) pts.push(q); }
      const low = Math.max(...pts.map(p => p[1]));
      // 바닥에 닿는 점들 (키의 1.6% 안) 가운데 맨 뒤와 맨 앞.
      const touch = pts.filter(p => p[1] > low - H * 0.016);
      for (const p of touch) { if (!heel || p[0] < heel[0]) heel = p; if (!toe || p[0] > toe[0]) toe = p; }
    }
    if (!heel || !toe) { const L = rig.bones[fi].len, y = an[1] + L * 0.6; heel = [an[0] - L * 0.3, y]; toe = [an[0] + L * 0.9, y]; }
    sole[s] = { heel, toe };
  }
  return { outline, sole };
}

/** 뼈 하나의 자세 행렬로 기본 자세의 점을 옮긴다. */
export const moveWith = (player: RigPlayer, world: Mat[], bone: string, p: [number, number]): [number, number] => {
  const i = player.index.get(bone)!, inv = player.restInv[i], m = world[i];
  const x = inv[0] * p[0] + inv[2] * p[1] + inv[4], y = inv[1] * p[0] + inv[3] * p[1] + inv[5];
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
};

/** 다리 파츠의 윤곽 점 가운데 발목 아래(발)인 것. */
export function footPoints(rig: Rig, player: RigPlayer, solids: Solids): Record<Side, boolean[]> {
  return Object.fromEntries(SIDES.map(s => { const o = solids.outline.get(`leg_${s}`), leg = rig.parts.find(p => p.name === `leg_${s}`), y = player.index.has(`foot_${s}`) ? player.bonePoint(`foot_${s}`, player.restWorld)[1] : 0; return [s, o && leg ? Array.from({ length: o.n }, (_, i) => solidAt(o, i, leg.vertices)[1] > y) : []]; })) as Record<Side, boolean[]>;
}
/** 그려진 발의 가장 낮은 점이 디뎌야 하는 높이. 발바닥의 가운데가 뒤꿈치와 발끝보다 낮게 그려진 만큼 ground보다 낮다. */
export function footFloors(rig: Rig, solids: Solids, ground: Record<Side, number>, foot: Record<Side, boolean[]>): Record<Side, number> {
  return Object.fromEntries(SIDES.map(s => { const o = solids.outline.get(`leg_${s}`), leg = rig.parts.find(p => p.name === `leg_${s}`), q = solids.sole[s]; let low = -1e9; if (o && leg) for (let i = 0; i < o.n; i++) if (foot[s][i]) low = Math.max(low, solidAt(o, i, leg.vertices)[1]); return [s, ground[s] + (q && low > -1e9 ? Math.max(0, low - Math.max(q.heel[1], q.toe[1])) : 0)]; })) as Record<Side, number>;
}

/** 재생기가 쓰는 발 정보. */
export const rigFeet = (solids: Solids, ground: Record<Side, number>): NonNullable<Rig['feet']> => { const r = (v: number): number => Math.round(v * 100) / 100; return SIDES.flatMap(s => { const o = solids.sole[s]; return o ? [{ bone: `foot_${s}`, heel: [r(o.heel[0]), r(o.heel[1])] as [number, number], toe: [r(o.toe[0]), r(o.toe[1])] as [number, number], ground: r(ground[s]) }] : []; }); };
