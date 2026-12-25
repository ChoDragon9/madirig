// 메시와 리그 자료 검사 테스트용: 코드로 만든 곧은 팔다리 하나짜리 리그.
import { Rig, RigBone } from '../../src/player/rig.js';
import { Raster, newRaster, fillRect } from '../../src/core/raster.js';
import { SKIN } from './joint.js';

export interface StripOptions {
  /** 팔다리의 길이와 폭 (리그 px). 관절은 한가운데에 있다. */
  len?: number; w?: number;
  /** 격자 한 칸의 길이. */
  cell?: number;
  /** 웨이트가 섞이는 반폭 (관절 폭 대비). */
  blend?: number;
  /** 도움 뼈의 수. 0이면 두 뼈만으로 굽힌다. */
  helpers?: 0 | 1 | 3;
  range?: [number, number];
  /** 관절점을 옆으로 민 거리. */
  off?: number;
  kind?: 'elbow' | 'knee';
}

/** 아래로 뻗은 띠 하나. 위 뼈 up, 아래 뼈 lo, 그 사이의 도움 뼈가 몫을 나눠 돈다. */
export function strip(o: StripOptions = {}): { rig: Rig; image: Raster } {
  const len = o.len ?? 600, w = o.w ?? 100, cell = o.cell ?? 12, b = (o.blend ?? 1) * w, nh = o.helpers ?? 3, kind = o.kind ?? 'elbow', range = o.range ?? [-140, 5];
  const J = len / 2, X = w / 2 + 10, jx = X + (o.off ?? 0), top = -len - 100;
  const bones: RigBone[] = [{ name: 'root', parent: null, x: 0, y: 0, rot: 0, len: 10 }, { name: 'up', parent: 'root', x: jx, y: top, rot: 0, len: J }];
  const chain = ['up']; let parent = 'up';
  for (let i = 0; i < nh; i++) { const n = `h${i}_el`; bones.push({ name: n, parent, x: i ? 0 : 0, y: i ? 0 : J, rot: 0, len: 1, follow: [{ bone: 'lo', mix: 1 / (nh + 1) }] }); chain.push(n); parent = n; }
  bones.push({ name: 'lo', parent, x: 0, y: nh ? 0 : J, rot: 0, len: J, ...(nh ? { follow: [{ bone: 'lo', mix: -nh / (nh + 1) }] } : {}) }); chain.push('lo');
  const at = (n: string): number => bones.findIndex(q => q.name === n);
  const rows = Math.round(len / cell), cols = Math.max(2, Math.round(w / cell)), vertices: number[] = [], uvs: number[] = [], weights: number[][] = [], triangles: number[] = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    const u = 10 + c / cols * w, v = r / rows * len, t = Math.max(0, Math.min(1, (v - (J - b)) / (2 * b))) * (chain.length - 1), i = Math.min(chain.length - 2, Math.floor(t)), f = t - i;
    uvs.push(u, v); vertices.push(u, v + top); weights.push(f <= 0 ? [at(chain[i]), 1] : f >= 1 ? [at(chain[i + 1]), 1] : [at(chain[i]), 1 - f, at(chain[i + 1]), f]);
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const a = r * (cols + 1) + c, d = a + cols + 1; triangles.push(a, a + 1, d + 1, a, d + 1, d); }
  const image = newRaster(w + 20, len); fillRect(image, 10, 0, w, len, SKIN);
  const rig: Rig = {
    format: 'madirig-rig-1', name: 'strip', facing: 'right', unit: 'px', bounds: { x0: 0, y0: -1508, x1: w + 20, y1: 0 }, bones, slots: ['limb'],
    parts: [{ name: 'limb', image: 'limb.png', size: [w + 20, len], bone: 'up', vertices, uvs, triangles, weights, place: [1, 0, 0, 1, 0, top] }],
    ik: [], limits: { up: [-30, 30], lo: range }, joints: [{ name: `${kind}_R`, bone: 'lo', x: jx, y: J + top, kind: 'mesh', parentPart: 'limb', childPart: 'limb', width: w }],
    meta: { checked: { up: [-30, 30], lo: range }, verdict: 'pass' },
  };
  return { rig, image };
}
