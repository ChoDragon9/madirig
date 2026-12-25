// 한 장을 굽히는 관절(팔꿈치, 무릎, 발목)과 리그 전체의 메시를 잰다 (기준표 라). 리그 파일과 재생기만으로 잰다. 파일 입출력 없음.
import { Rig, RigPart, RigPlayer, RigJoint, Mat } from '../player/rig.js';
import { Raster } from '../core/raster.js';
import { CheckLine, Limit, checkLine } from '../core/verdict.js';
import { SEAM_LIMITS } from './seam.js';

export const MESH_LIMITS = {
  flip: { value: 0, unit: '개', about: '쓰는 각도 어디에서도 뒤집히는 삼각형이 없어야 한다', source: '정의: 삼각형 넓이의 부호가 바뀌면 접힌 것이다 (Smith 학위논문, 기준표 [22])' },
  overlap: { value: 104, unit: '도', about: '무릎을 이보다 덜 굽혔는데 종아리와 허벅지가 겹치면 이르다', source: '무릎을 깊이 굽힐 때 살이 닿는 각도의 평균 119.7도에서 표준편차 두 배를 뺀 값 (기준표 [27])' },
  overlapElbow: { value: 104, unit: '도', about: '팔꿈치 값은 찾지 못해 무릎 값을 임시로 쓴다' },
  cells: { value: 4, unit: '칸', about: '굽는 곳에 있어야 하는 칸 수', basis: 'Spine은 살짝 굽히는 물체에 칸 3개면 된다고 한다 (기준표 [31]). 140도에서 칸 4개는 둥근 바깥선에서 4.6% 어긋난다' },
} as const satisfies Record<string, Limit>;

/** 도움 뼈가 절반을 나눠 도는 관절이 이론에서 가늘어지는 몫. 90도 7.6%, 120도 13.4%, 140도 18.1%. */
export const thinTheory = (deg: number): number => 1 - Math.cos(Math.abs(deg) * Math.PI / 180 / 4);

const cross = (v: ArrayLike<number>, a: number, b: number, c: number): number => (v[b * 2] - v[a * 2]) * (v[c * 2 + 1] - v[a * 2 + 1]) - (v[c * 2] - v[a * 2]) * (v[b * 2 + 1] - v[a * 2 + 1]);

/** 삼각형마다 그림이 차지하는 몫 (0..1). 그림이 없으면 모두 1로 본다 (더 엄하게). */
export function drawnShare(part: RigPart, img?: Raster): Float32Array {
  const n = part.triangles.length / 3, out = new Float32Array(n).fill(1);
  if (!img) return out;
  const K = 6;
  for (let t = 0; t < n; t++) {
    const a = part.triangles[t * 3] * 2, b = part.triangles[t * 3 + 1] * 2, c = part.triangles[t * 3 + 2] * 2;
    let hit = 0, all = 0;
    for (let i = 0; i <= K; i++) for (let j = 0; j <= K - i; j++) {
      const w1 = i / K, w2 = j / K, w0 = 1 - w1 - w2;
      const x = Math.floor(part.uvs[a] * w0 + part.uvs[b] * w1 + part.uvs[c] * w2), y = Math.floor(part.uvs[a + 1] * w0 + part.uvs[b + 1] * w1 + part.uvs[c + 1] * w2);
      all++; if (x >= 0 && y >= 0 && x < img.w && y < img.h && img.data[(y * img.w + x) * 4 + 3] >= 128) hit++;
    }
    out[t] = hit / all;
  }
  return out;
}

/** 메시의 삼각형이 도는 방향 (1이나 -1). 가만히 선 자세의 넓이를 모두 더한 부호다. */
function winding(part: RigPart): number {
  let s = 0; for (let t = 0; t < part.triangles.length; t += 3) s += cross(part.vertices, part.triangles[t], part.triangles[t + 1], part.triangles[t + 2]);
  return Math.sign(s) || 1;
}

/** 자세에서 뒤집힌 삼각형. 메시 전체가 도는 방향과 견줘서, 가만히 서 있을 때 이미 접혀 있거나 꼭짓점이 거꾸로 적힌 삼각형도 센다. */
export function flippedAt(part: RigPart, posed: ArrayLike<number>, share: ArrayLike<number>): number[] {
  const out: number[] = [], turn = winding(part);
  for (let t = 0; t < part.triangles.length / 3; t++) {
    if (share[t] <= 0) continue;
    const a = part.triangles[t * 3], b = part.triangles[t * 3 + 1], c = part.triangles[t * 3 + 2];
    if (turn * cross(posed, a, b, c) <= 0) out.push(t);
  }
  return out;
}

/** 범위를 step도 간격으로 나눈 각도. 양 끝과 0을 꼭 넣는다. */
export function sweep(lo: number, hi: number, step = 5): number[] {
  const n = Math.max(1, Math.ceil((hi - lo) / step)), out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(lo + (hi - lo) * i / n);
  if (lo < 0 && hi > 0 && !out.some(a => Math.abs(a) < 1e-9)) out.push(0);
  return out.sort((a, b) => a - b);
}

/** 여러 회전을 웨이트로 섞었을 때 남는 크기 (1이면 줄지 않음). */
const linearScale = (rot: number[], w: number[]): number => { let x = 0, y = 0; for (let i = 0; i < rot.length; i++) { const r = rot[i] * Math.PI / 180; x += w[i] * Math.cos(r); y += w[i] * Math.sin(r); } return Math.hypot(x, y); };

export interface BendResult {
  /** 접힌 삼각형이 처음 나오는 각도 (0에서 양쪽으로). 없으면 null. */
  foldLo: number | null; foldHi: number | null;
  /** 범위 전체에서 가장 많이 접힌 개수와 그 각도. */
  folded: number; foldAngle: number;
  /** 가늘어진 몫이 이론보다 가장 많이 넘은 각도에서의 값. */
  thin: number; thinLimit: number; thinAngle: number;
  /** 가장 많이 늘고 눌린 배수. */
  stretch: number; squash: number;
  /** 굽는 곳의 칸 수. */
  cells: number;
  /** 스스로 겹치기 시작하는 각도 (크기만). 범위 안에서 겹치지 않으면 null. */
  overlapAt: number | null;
}

/** 굽는 관절 하나를 쓰는 각도 전체에서 잰다. others는 같은 파츠를 함께 휘는 다른 뼈의 각도 조합. */
export function measureBend(rig: Rig, player: RigPlayer, j: Pick<RigJoint, 'bone' | 'childPart' | 'x' | 'y' | 'width'>, range: [number, number], share: ArrayLike<number>, screenPx: number, img?: Raster, step = 5): BendResult | null {
  const part = rig.parts.find(p => p.name === j.childPart);
  if (!part) return null;
  const angles = sweep(range[0], range[1], step), others = partnerPoses(rig, part, j.bone);
  const res: BendResult = { foldLo: null, foldHi: null, folded: 0, foldAngle: 0, thin: 0, thinLimit: 0, thinAngle: 0, stretch: 1, squash: 1, cells: 0, overlapAt: null };
  const mixed = part.weights.map(w => w.length > 2);
  const nearV = part.weights.map((_, i) => Math.hypot(part.vertices[i * 2] - j.x, part.vertices[i * 2 + 1] - j.y) <= j.width * 2.5);
  const nearT = (t: number): boolean => { const c = (k: number): number => (part.vertices[part.triangles[t * 3] * 2 + k] + part.vertices[part.triangles[t * 3 + 1] * 2 + k] + part.vertices[part.triangles[t * 3 + 2] * 2 + k]) / 3; return Math.hypot(c(0) - j.x, c(1) - j.y) <= j.width * 1.3; };
  // 그려진 삼각형의 꼭짓점만 본다.
  const drawnV = new Uint8Array(part.weights.length);
  for (let t = 0; t < part.triangles.length / 3; t++) if (share[t] > 0) for (let k = 0; k < 3; k++) drawnV[part.triangles[t * 3 + k]] = 1;
  const base = player.world({}), deg = (m: Mat): number => Math.atan2(m[1], m[0]) * 180 / Math.PI;
  const turn = (w: Mat[], b: number): number => { let d = deg(w[b]) - deg(base[b]); while (d > 180) d -= 360; while (d <= -180) d += 360; return d; };
  let over = -1e9;
  for (const a of angles) {
    for (const o of others) {
      const posed = player.skin(part, player.world({ rot: { ...o, [j.bone]: a } }));
      // 다른 관절까지 함께 굽힌 자세에서는 이 관절 둘레의 삼각형만 센다 (그 관절이 혼자 접히는 것은 그 관절에서 센다).
      const alone = !Object.keys(o).length, f = flippedAt(part, posed, share).filter(t => alone || nearT(t)).length;
      if (f) {
        if (a <= 0 && (res.foldLo === null || a > res.foldLo)) res.foldLo = a;
        if (a >= 0 && (res.foldHi === null || a < res.foldHi)) res.foldHi = a;
        if (f > res.folded) { res.folded = f; res.foldAngle = a; }
      }
    }
    if (Math.abs(a) < 20) continue;
    const world = player.world({ rot: { [j.bone]: a } }), posed = player.skin(part, world);
    let thin = 0;
    for (let i = 0; i < part.weights.length; i++) {
      if (!mixed[i] || !nearV[i] || !drawnV[i]) continue;
      const w = part.weights[i], rot: number[] = [], wt: number[] = [];
      for (let k = 0; k < w.length; k += 2) { rot.push(turn(world, w[k])); wt.push(w[k + 1]); }
      // 큰 각도에서 180도를 넘나들지 않게 첫 뼈에 이어 붙인다.
      for (let k = 1; k < rot.length; k++) { while (rot[k] - rot[0] > 180) rot[k] -= 360; while (rot[k] - rot[0] < -180) rot[k] += 360; }
      thin = Math.max(thin, 1 - linearScale(rot, wt));
    }
    // 표의 값은 90도부터다. 그보다 덜 굽는 관절(발목)은 도움 뼈가 없어도 눈에 띄게 가늘어지지 않는다.
    if (Math.abs(a) >= 90) { const lim = thinTheory(a), d = thin / lim; if (d >= over) { over = d; res.thin = thin; res.thinLimit = lim; res.thinAngle = a; } }
    for (let t = 0; t < part.triangles.length / 3; t++) {
      if (share[t] < 0.35) continue;
      const [s1, s2] = singular(part.vertices, posed, part.triangles[t * 3], part.triangles[t * 3 + 1], part.triangles[t * 3 + 2]);
      if (s1 > res.stretch) res.stretch = s1; if (s2 < res.squash) res.squash = s2;
    }
  }
  // 겹침: 덜 굽힌 쪽부터 본다.
  const big = Math.abs(range[0]) > Math.abs(range[1]) ? range[0] : range[1];
  for (let a = 10; a <= Math.abs(big) + 1e-6; a += 10) {
    const posed = player.skin(part, player.world({ rot: { [j.bone]: Math.sign(big) * a } }));
    if (overlapArea(part, posed, share, screenPx, img) >= 1) { res.overlapAt = a; break; }
  }
  res.cells = countRows(part, j, mixed);
  return res;
}

/** 굽는 곳을 가로지르는 칸 수: 관절을 지나는 가운데선을 따라가며 웨이트가 섞인 삼각형 띠를 센다. */
function countRows(part: RigPart, j: { x: number; y: number; width: number }, mixed: boolean[]): number {
  // 격자든 아니든 셀 수 있게, 관절에서 가까운 섞인 꼭짓점들을 웨이트 값이 같은 것끼리 묶는다 (같은 줄은 같은 웨이트를 갖는다).
  const key = new Set<string>();
  for (let i = 0; i < part.weights.length; i++) {
    if (!mixed[i] || Math.hypot(part.vertices[i * 2] - j.x, part.vertices[i * 2 + 1] - j.y) > j.width * 2.5) continue;
    const w = part.weights[i]; const parts: string[] = [];
    for (let k = 0; k < w.length; k += 2) parts.push(`${w[k]}:${w[k + 1].toFixed(2)}`);
    key.add(parts.sort().join(','));
  }
  // 섞인 줄이 n개면 그 둘레의 칸은 n + 1개다.
  return key.size ? key.size + 1 : 0;
}

/** 같은 파츠를 함께 휘는 다른 관절을 끝까지 돌린 자세들 (무릎을 볼 때의 발목). 쓰는 각도에서 함께 일어날 수 있는 조합이다. */
function partnerPoses(rig: Rig, part: RigPart, bone: string): Array<Record<string, number>> {
  const used = new Set<string>(); for (const w of part.weights) for (let k = 0; k < w.length; k += 2) used.add(rig.bones[w[k]].name);
  const out: Array<Record<string, number>> = [{}];
  for (const j of rig.joints) {
    if (j.kind !== 'mesh' || j.childPart !== part.name || j.bone === bone || !used.has(j.bone)) continue;
    const l = rig.limits[j.bone]; if (l) out.push({ [j.bone]: l[0] }, { [j.bone]: l[1] });
  }
  return out;
}

/** 기본 자세에서 자세로 가는 변환이 삼각형을 가장 많이 늘리고 누른 배수. */
function singular(rest: ArrayLike<number>, posed: ArrayLike<number>, a: number, b: number, c: number): [number, number] {
  const x1 = rest[b * 2] - rest[a * 2], y1 = rest[b * 2 + 1] - rest[a * 2 + 1], x2 = rest[c * 2] - rest[a * 2], y2 = rest[c * 2 + 1] - rest[a * 2 + 1], det = x1 * y2 - x2 * y1;
  if (Math.abs(det) < 1e-9) return [1, 1];
  const p1 = posed[b * 2] - posed[a * 2], q1 = posed[b * 2 + 1] - posed[a * 2 + 1], p2 = posed[c * 2] - posed[a * 2], q2 = posed[c * 2 + 1] - posed[a * 2 + 1];
  const A = (p1 * y2 - p2 * y1) / det, B = (p2 * x1 - p1 * x2) / det, C = (q1 * y2 - q2 * y1) / det, D = (q2 * x1 - q1 * x2) / det;
  const e = (A + D) / 2, f = (A - D) / 2, g = (C + B) / 2, h = (C - B) / 2, q = Math.hypot(e, h), r = Math.hypot(f, g);
  return [q + r, q - r];
}

/** 자세에서 그림이 스스로 겹친 넓이 (화면 px²). 그려진 점만 센다. */
export function overlapArea(part: RigPart, posed: ArrayLike<number>, share: ArrayLike<number>, screenPx: number, img?: Raster): number {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < posed.length; i += 2) { x0 = Math.min(x0, posed[i]); x1 = Math.max(x1, posed[i]); y0 = Math.min(y0, posed[i + 1]); y1 = Math.max(y1, posed[i + 1]); }
  const st = screenPx / 2, W = Math.ceil((x1 - x0) / st) + 1, H = Math.ceil((y1 - y0) / st) + 1, cnt = new Uint8Array(W * H);
  let over = 0;
  for (let t = 0; t < part.triangles.length / 3; t++) {
    if (share[t] <= 0) continue;
    const a = part.triangles[t * 3] * 2, b = part.triangles[t * 3 + 1] * 2, c = part.triangles[t * 3 + 2] * 2;
    const ax = posed[a], ay = posed[a + 1], bx = posed[b], by = posed[b + 1], cx = posed[c], cy = posed[c + 1], q = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(q) < 1e-9) continue;
    for (let y = Math.max(0, Math.ceil((Math.min(ay, by, cy) - y0) / st - 0.5)); y < H && y0 + (y + 0.5) * st <= Math.max(ay, by, cy); y++) for (let x = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / st - 0.5)); x < W && x0 + (x + 0.5) * st <= Math.max(ax, bx, cx); x++) {
      const px = x0 + (x + 0.5) * st, py = y0 + (y + 0.5) * st;
      const w1 = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / q, w2 = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / q, w0 = 1 - w1 - w2;
      // 변 위의 점은 한쪽 삼각형에서만 센다.
      if (w0 <= 1e-9 || w1 < 0 || w2 < 0) continue;
      if (img) { const u = Math.floor(part.uvs[a] * w0 + part.uvs[b] * w1 + part.uvs[c] * w2), v = Math.floor(part.uvs[a + 1] * w0 + part.uvs[b + 1] * w1 + part.uvs[c + 1] * w2); if (u < 0 || v < 0 || u >= img.w || v >= img.h || img.data[(v * img.w + u) * 4 + 3] < 128) continue; }
      if (++cnt[y * W + x] === 2) over++;
    }
  }
  return over / 4;
}

/** 관절점이 그림의 폭 가운데에서 벗어난 몫 (폭 대비, 0이면 한가운데). 관절을 지나는 가장 짧은 가로선으로 잰다. 그림 밖이면 0.5보다 크다. 놓은 자리를 모르면 null. */
export function pivotOffset(part: RigPart, x: number, y: number, img: Raster | undefined): { off: number; width: number } | null {
  if (!img || !part.place) return null;
  const [a, b, c, d, e, f] = part.place, det = a * d - b * c, X = x - e, Y = y - f, u = (d * X - c * Y) / det, v = (-b * X + a * Y) / det, sc = Math.sqrt(Math.abs(det));
  const solid = (p: number, q: number): boolean => { const i = Math.floor(p), k = Math.floor(q); return i >= 0 && k >= 0 && i < img.w && k < img.h && img.data[(k * img.w + i) * 4 + 3] >= 128; };
  if (!solid(u, v)) return { off: 1, width: 0 };
  let best = { off: 0, width: Infinity };
  for (let k = 0; k < 36; k++) {
    const r = k * Math.PI / 36, ux = Math.cos(r) * 0.25, uy = Math.sin(r) * 0.25; let m = 0, n = 0;
    while (solid(u + ux * (m + 1), v + uy * (m + 1))) m++;
    while (solid(u - ux * (n + 1), v - uy * (n + 1))) n++;
    const w = (m + n + 1) * 0.25; if (w < best.width) best = { off: Math.abs(m - n) * 0.125 / w, width: w };
  }
  return { off: best.off, width: best.width * sc };
}
/** 다6을 굽는 관절에서 본다: 팔꿈치 점이 팔의 가장자리에 잡히면 굽힐 때 팔이 옆으로 튀어나온다. */
export function pivotLine(part: RigPart, j: { x: number; y: number }, img: Raster | undefined, where: string, about: string): CheckLine | null {
  const p = pivotOffset(part, j.x, j.y, img);
  return p && checkLine({ id: '다6', label: '관절점이 가운데에서 벗어남', grade: 'warn', pass: p.off <= SEAM_LIMITS.pivot.value, value: Math.round(p.off * 1e4) / 1e4, limits: SEAM_LIMITS.pivot, where, about, code: 'PIVOT_OFF', text: p.width ? `폭의 가운데에서 폭의 ${(p.off * 100).toFixed(1)}% 벗어남 (임시 기준 ${SEAM_LIMITS.pivot.value * 100}%)` : '관절점이 그림 밖에 있어요' });
}

/** 굽는 관절의 검사 줄 (라2, 라3, 라4, 라6, 라9). 이름은 부르는 쪽에서 붙인다. */
export function bendLines(kind: 'elbow' | 'knee' | 'ankle' | string, b: BendResult, range: [number, number], where: string, about: string): CheckLine[] {
  const L = MESH_LIMITS, d = (v: number): string => `${Math.round(Math.abs(v))}도`;
  const early = kind === 'knee' ? L.overlap : L.overlapElbow, pct = (v: number): string => `${(v * 100).toFixed(1)}%`;
  const firstFold = [b.foldLo, b.foldHi].filter((v): v is number => v !== null).sort((x, y) => Math.abs(x) - Math.abs(y))[0];
  const lines = [
    checkLine({ id: '라2', label: '뒤집힌 삼각형', grade: 'error', pass: b.folded === 0, value: b.folded, limits: L.flip, where, about, code: 'MESH_FOLD', text: b.folded ? `쓰는 각도(${Math.round(range[0])}도에서 ${Math.round(range[1])}도) 안에서 ${d(firstFold)}부터 접히고, 가장 많을 때 ${b.folded}개가 뒤집혀요` : `쓰는 각도(${Math.round(range[0])}도에서 ${Math.round(range[1])}도) 전체에서 0개` }),
    checkLine({ id: '라3', label: '굽힐 때 가늘어짐', grade: 'warn', pass: b.thin <= b.thinLimit + 0.001, value: Math.round(b.thin * 1e4) / 1e4, where, about, code: 'BEND_THIN', text: b.thinAngle ? `${d(b.thinAngle)}에서 ${pct(b.thin)} 가늘어져요 (도움 뼈가 있을 때의 이론값 ${pct(b.thinLimit)})` : '90도까지 굽히지 않는 관절' }),
    checkLine({ id: '라4', label: '삼각형이 늘고 눌림', grade: 'info', pass: true, value: Math.round(b.stretch * 100) / 100, where, about, text: `가장 많이 늘어난 곳 ${b.stretch.toFixed(2)}배, 가장 눌린 곳 ${b.squash.toFixed(2)}배 (기준 없음, 잰 값만)` }),
    checkLine({ id: '라9', label: '굽는 곳의 칸 수', grade: 'warn', pass: b.cells >= L.cells.value, value: b.cells, limits: L.cells, where, about, code: 'MESH_COARSE', text: `굽는 곳에 칸 ${b.cells}개 (임시 기준 ${L.cells.value}개 이상)` }),
  ];
  if (kind !== 'ankle') lines.splice(3, 0, checkLine({ id: '라6', label: '스스로 겹침', grade: 'warn', pass: b.overlapAt === null || b.overlapAt >= early.value, value: b.overlapAt ?? undefined, limits: early, where, about, code: 'MESH_OVERLAP', text: b.overlapAt === null ? '쓰는 각도에서 겹치지 않아요' : `${b.overlapAt}도에서 겹치기 시작해요 (${kind === 'knee' ? '기준' : '임시 기준'} ${early.value}도)` }));
  return lines;
}

/** 접히는 각도 앞까지로 줄인 범위. 접히지 않으면 그대로 돌려준다. */
export function safeRange(range: [number, number], b: Pick<BendResult, 'foldLo' | 'foldHi'>, margin: number): [number, number] {
  return [b.foldLo === null ? range[0] : Math.min(0, Math.ceil(b.foldLo + margin)), b.foldHi === null ? range[1] : Math.max(0, Math.floor(b.foldHi - margin))];
}
