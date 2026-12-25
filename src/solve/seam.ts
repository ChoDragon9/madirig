// 붙이는 관절(목, 어깨, 손목, 골반)을 화면에서 가장 크게 보일 때의 크기로 잰다 (기준표 다). 파일 입출력 없음.
// checks.ts의 checkRigidJoint는 자리를 고르려고 성글게 재고, 여기서는 고른 자리를 촘촘히 재서 합격을 가른다.
import { PartPiece } from '../core/split.js';
import { xfAbout, xfInvert, Xf } from '../core/assemble.js';
import { Limit } from '../core/verdict.js';
import { VISIBLE_PX, unitsPerScreenPx } from '../core/screen.js';
import type { RigidInput } from './checks.js';

export const SEAM_LIMITS = {
  hole: { ...VISIBLE_PX, about: '관절에서 뒤가 비쳐 보이는 구멍의 지름' },
  step: { ...VISIBLE_PX, about: '살갗끼리 만나는 목과 손목에서 윤곽선이 어긋난 폭' },
  pivot: { value: 0.1, unit: '폭의 몫', about: '관절점이 파츠 폭의 가운데에서 벗어난 거리', basis: 'Toon Boom은 회전점을 관절 원의 가운데에 두라고 한다 (기준표 [20]). 10%의 출처는 없다' },
} as const satisfies Record<string, Limit>;

/** 화면 1px을 몇 칸으로 나눠 재는지. */
const SAMPLES = 4;
/** 재는 오차: 한 칸. 합격선에서 이 안이면 틀렸다고 잘라 말하지 않고 보고 답하게 한다. */
export const MEASURE_ERROR_PX = 1 / SAMPLES;
/** 구멍은 가장자리가 부드러운 만큼 참값보다 0.2~0.6px 작게 재진다 (코드로 그린 구멍으로 잼). 그래서 이만큼 작은 것부터 보고 답하게 하고, 1px로 재지면 바로 오류다. */
export const HOLE_SHORT_PX = 0.45;

/** 파츠 그림의 불투명도 (0..255, 사이는 이어서 읽음). 시트 좌표. */
function alphaAt(piece: PartPiece, x: number, y: number): number {
  const im = piece.image, u = x - piece.box.x - 0.5, v = y - piece.box.y - 0.5;
  const x0 = Math.floor(u), y0 = Math.floor(v);
  if (x0 < -1 || y0 < -1 || x0 >= im.w || y0 >= im.h) return 0;
  const fx = u - x0, fy = v - y0, D = im.data, W = im.w, H = im.h;
  const g = (xx: number, yy: number): number => (xx < 0 || yy < 0 || xx >= W || yy >= H ? 0 : D[(yy * W + xx) * 4 + 3]);
  return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy;
}

/** 0이 아닌 칸에서 0인 칸까지의 거리 (체스판 근사). 창 밖은 0으로 본다. */
function depthOf(mask: Uint8Array, n: number): Float32Array {
  const d = new Float32Array(n * n), B = Math.SQRT2;
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= n || y >= n ? 0 : d[y * n + x]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const p = y * n + x; d[p] = mask[p] ? Math.min(at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + B, at(x + 1, y - 1) + B) : 0; }
  for (let y = n - 1; y >= 0; y--) for (let x = n - 1; x >= 0; x--) { const p = y * n + x; if (mask[p]) d[p] = Math.min(d[p], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + B, at(x - 1, y + 1) + B); }
  return d;
}

export interface HoleResult {
  /** 가장 큰 구멍의 지름 (화면 px). */
  px: number;
  /** 그때의 각도와 자리 (관절에서 잰 리그 좌표). */
  angle: number; x: number; y: number;
  /** 파츠 하나 안에 그려진 구멍이라 세지 않은 것의 지름 (화면 px). */
  drawnPx: number;
}

/** 관절을 돌려 가며 뒤가 비치는 구멍을 찾는다. rigHeight는 기본 자세의 키(리그 좌표). */
export function measureHoles(inp: RigidInput, angles: number[], rigHeight: number): HoleResult {
  return holeMeter(inp, rigHeight)(angles);
}

/**
 * 한 관절의 구멍을 여러 번 잴 때 쓴다. 부모 그림(각도와 상관없다)은 한 번만 만들고, 부를 때마다 그 각도들만 새로 잰다.
 * inp이나 rigHeight가 다르면 새로 만들어야 한다.
 */
export function holeMeter(inp: RigidInput, rigHeight: number): (angles: number[]) => HoleResult {
  const w = Math.max(4, inp.width), step = unitsPerScreenPx(rigHeight) / SAMPLES;
  const half = w * 1.1, n = Math.min(900, Math.max(24, Math.ceil(half * 2 / step))), st = half * 2 / n;
  const J: [number, number] = [inp.pick.parent[0] * inp.parentScale, inp.pick.parent[1] * inp.parentScale];
  const cx: Xf = xfAbout(inp.pick.child, J, inp.childScale, inp.childRot);
  const at = (i: number): number => (i + 0.5) * st - half;
  const P = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) P[y * n + x] = alphaAt(inp.parent, (J[0] + at(x)) / inp.parentScale, (J[1] + at(y)) / inp.parentScale) / 255;
  const C = new Float32Array(n * n), bg = new Uint8Array(n * n), seen = new Uint8Array(n * n), hole = new Uint8Array(n * n);
  const rDisc = 0.45 * w, stack = new Int32Array(n * n);
  return (angles: number[]): HoleResult => {
    const best: HoleResult = { px: 0, angle: 0, x: 0, y: 0, drawnPx: 0 };
    const pxPer = st / unitsPerScreenPx(rigHeight);
    for (const deg of angles) {
      const r = -deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      // 시트 좌표로 바로 가는 아핀 (칸마다 삼각함수를 부르지 않게).
      const O = xfInvert(cx, J[0], J[1]), ax = xfInvert(cx, J[0] + c, J[1] + s), ay = xfInvert(cx, J[0] - s, J[1] + c);
      const ux = ax[0] - O[0], uy = ax[1] - O[1], vx = ay[0] - O[0], vy = ay[1] - O[1];
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const X = at(x), Y = at(y), p = y * n + x;
        C[p] = alphaAt(inp.child, O[0] + ux * X + vx * Y, O[1] + uy * X + vy * Y) / 255;
        bg[p] = 1 - (1 - P[p]) * (1 - C[p]) < 0.5 ? 1 : 0;
      }
      seen.fill(0); hole.fill(0);
      let any = false, drawn = false;
      const drawnMask = new Uint8Array(n * n);
      for (let q = 0; q < n * n; q++) {
        if (!bg[q] || seen[q]) continue;
        // 뒤가 비치는 덩어리 하나. 창 끝에 닿으면 바깥이다.
        let top = 0, open = false, near = false, rp = 0, rc = 0, ring = 0; const cells: number[] = [];
        stack[top++] = q; seen[q] = 1;
        while (top) {
          const p = stack[--top], x = p % n, y = (p / n) | 0; cells.push(p);
          if (x === 0 || y === 0 || x === n - 1 || y === n - 1) { open = true; continue; }
          const X = at(x), Y = at(y); if (X * X + Y * Y <= w * w * 0.25) near = true;
          // 이웃 네 칸. 배열을 만들지 않는다 (비치는 칸마다 도는 곳이라 느려진다).
          for (let m = 0; m < 4; m++) { const k = m === 0 ? p - 1 : m === 1 ? p + 1 : m === 2 ? p - n : p + n; if (bg[k]) { if (!seen[k]) { seen[k] = 1; stack[top++] = k; } } else { ring++; if (P[k] >= 0.5) rp++; if (C[k] >= 0.5) rc++; } }
        }
        if (open || !near) continue;
        // 둘레가 한 파츠로만 이루어진 구멍은 그 파츠 안에 그려진 것이다 (뚫린 갑옷). 관절 원 안이면 그래도 센다.
        const single = rp >= ring * 0.98 && rc <= ring * 0.02 || rc >= ring * 0.98 && rp <= ring * 0.02;
        for (const p of cells) if (single) { drawnMask[p] = 1; drawn = true; } else { hole[p] = 1; any = true; }
      }
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const X = at(x), Y = at(y), p = y * n + x; if (bg[p] && X * X + Y * Y <= rDisc * rDisc) { hole[p] = 1; any = true; } }
      if (any) { const d = depthOf(hole, n); for (let p = 0; p < n * n; p++) { const v = d[p] ? (2 * d[p] - 0.5) * pxPer : 0; if (v > best.px) { best.px = v; best.angle = deg; best.x = at(p % n); best.y = at((p / n) | 0); } } }
      if (drawn) { const d = depthOf(drawnMask, n); for (let p = 0; p < n * n; p++) best.drawnPx = Math.max(best.drawnPx, d[p] ? (2 * d[p] - 0.5) * pxPer : 0); }
    }
    return best;
  };
}

export interface EdgeSide {
  /** 자식이 바깥으로 나온 폭 (+)이나 안으로 들어간 폭 (-)을 자식 끝과 부모 끝에서 잰 값 (리그 좌표). 못 재면 null. */
  atChildEnd: number | null; atParentEnd: number | null;
}
/** 두 파츠의 폭이 이만큼 안에서 같으면 둘 다 목으로 본다. */
const TUBE_ALIKE = 0.12;
/** 둘 다 목인 구간이 관절 폭의 이만큼은 있어야 잰다. */
const TUBE_LEN = 0.2;

export interface StepResult {
  /** 윤곽선이 어긋난 폭 (화면 px). 양쪽 가운데 큰 값. 못 재면 null. */
  px: number | null;
  /** 두 파츠의 가운데선이 옆으로 밀린 거리 (화면 px). 폭이 달라서 생긴 어긋남은 왼쪽과 오른쪽이 반대라 지워진다. 겹친 곳이 없으면 null. */
  shift: number | null;
  /** 같은 값을, 두 파츠의 폭이 비슷한 구간(둘 다 목인 곳)에서만 잰 것. 그런 구간이 폭의 TUBE_LEN배보다 짧으면 null. */
  tubeShift: number | null;
  /** 관절 폭 가운데가 부모와 자식에서 벗어난 거리 (리그 좌표, 옆 방향). */
  parentOff: number | null; childOff: number | null;
  /** 관절점에서 잰 폭 (리그 좌표). */
  parentWidth: number | null; childWidth: number | null;
  left: EdgeSide; right: EdgeSide;
}

/** 기본 자세에서 두 파츠의 윤곽선이 관절에서 이어지는지 잰다. 축은 자식 쪽을 향한다. */
export function measureStep(inp: RigidInput, rigHeight: number): StepResult {
  const w = Math.max(4, inp.width), u = unitsPerScreenPx(rigHeight), st = u / SAMPLES;
  const J: [number, number] = [inp.pick.parent[0] * inp.parentScale, inp.pick.parent[1] * inp.parentScale];
  const cx: Xf = xfAbout(inp.pick.child, J, inp.childScale, inp.childRot);
  const [dx, dy] = inp.childDir, nx = -dy, ny = dx;
  const T = Math.ceil(w * 1.2 / st), S = Math.ceil(w * 1.6 / st);
  const inParent = (t: number, s: number): boolean => alphaAt(inp.parent, (J[0] + t * dx + s * nx) / inp.parentScale, (J[1] + t * dy + s * ny) / inp.parentScale) >= 128;
  const inChild = (t: number, s: number): boolean => { const [x, y] = xfInvert(cx, J[0] + t * dx + s * nx, J[1] + t * dy + s * ny); return alphaAt(inp.child, x, y) >= 128; };
  /** t마다 축을 품은 이어진 구간의 양 끝. 축이 비어 있으면 가까운 안쪽에서 찾는다. */
  const edges = (inside: (t: number, s: number) => boolean): Array<[number, number] | null> => {
    const out: Array<[number, number] | null> = [];
    for (let i = -T; i <= T; i++) {
      const t = i * st; let k0: number | null = null;
      for (let k = 0; k * st <= w * 0.4; k++) { if (inside(t, k * st)) { k0 = k; break; } if (inside(t, -k * st)) { k0 = -k; break; } }
      if (k0 === null) { out.push(null); continue; }
      let a = k0, b = k0;
      while (a > -S && inside(t, (a - 1) * st)) a--;
      while (b < S && inside(t, (b + 1) * st)) b++;
      out.push([a * st, b * st]);
    }
    return out;
  };
  const eP = edges(inParent), eC = edges(inChild), O = T; // O번이 t = 0
  const res: StepResult = { px: null, shift: null, tubeShift: null, parentOff: null, childOff: null, parentWidth: null, childWidth: null, left: { atChildEnd: null, atParentEnd: null }, right: { atChildEnd: null, atParentEnd: null } };
  const p0 = eP[O], c0 = eC[O];
  if (p0) { res.parentOff = (p0[0] + p0[1]) / 2; res.parentWidth = p0[1] - p0[0]; }
  if (c0) { res.childOff = (c0[0] + c0[1]) / 2; res.childWidth = c0[1] - c0[0]; }
  // 자식의 끝(관절 너머)과 부모의 끝. 끝이 창 밖이면 그 파츠는 여기서 끝나지 않는다.
  const cs = eC.findIndex(e => e !== null); let pe = -1; for (let i = eP.length - 1; i >= 0; i--) if (eP[i]) { pe = i; break; }
  if (cs < 0 || pe < 0) return res;
  // 둘 다 그려진 구간의 가운데 절반에서 잰다. 둥근 끝에서는 윤곽이 한쪽으로 쏠려 보인다.
  const both: number[] = []; for (let i = cs; i <= pe; i++) if (eP[i] && eC[i]) both.push(i);
  const midShift = (at: number[]): number | null => {
    if (at.length < 4) return null;
    const mid = at.slice(Math.floor(at.length / 4), Math.ceil(at.length * 3 / 4)).map(i => (eC[i]![0] - eP[i]![0] + eC[i]![1] - eP[i]![1]) / 2).sort((a, b) => a - b);
    return Math.abs(mid[Math.floor(mid.length / 2)]) / u;
  };
  res.shift = midShift(both);
  const wide = (e: [number, number]): number => e[1] - e[0], tube = both.filter(i => Math.abs(wide(eP[i]!) - wide(eC[i]!)) <= TUBE_ALIKE * Math.max(wide(eP[i]!), wide(eC[i]!)) && wide(eP[i]!) <= w * 1.25);
  if (tube.length * st >= w * TUBE_LEN) res.tubeShift = midShift(tube);
  const run = Math.max(2, Math.round(w * 0.12 / st)), slope = run * Math.tan(12 * Math.PI / 180);
  /**
   * 둥글게 깎인 끝을 지나 윤곽이 곧게 자리 잡는 첫 칸. 기울기가 12도 안으로 들어온 뒤에도 둥근 끝은 아직 조금 모자라므로
   * (폭 100px에서 2px쯤), 가장 곧은 곳까지 관절 폭의 0.35배만 더 들어간다. 손바닥처럼 다시 넓어지는 곳까지는 가지 않는다.
   */
  const settle = (e: Array<[number, number] | null>, from: number, dir: 1 | -1, side: 0 | 1): number | null => {
    const bend = (i: number): number | null => { const a = e[i], b = e[i + dir * run]; return a && b ? Math.abs(b[side] - a[side]) / st : null; };
    let i = from; for (; ; i += dir) { const v = i >= 0 && i < e.length ? bend(i) : null; if (v === null) return null; if (v <= slope) break; }
    const more = Math.round(w * 0.35 / st); let low = Infinity;
    for (let k = 0; k <= more; k++) { const v = bend(i + dir * k); if (v === null || v > slope + 1.5) break; low = Math.min(low, v); } // 1.5칸: 칸에 맞춰 잰 값의 흔들림
    for (; ; i += dir) if (bend(i)! <= low + run * Math.tan(Math.PI / 180)) return i;
  };
  let worst: number | null = null;
  for (const side of [0, 1] as const) {
    const sg = side === 0 ? -1 : 1, tc = settle(eC, cs, 1, side), tp = settle(eP, pe, -1, side), o = side === 0 ? res.left : res.right;
    if (tc === null || tp === null) continue;
    // 바깥으로 나온 쪽이 +.
    const c1 = eC[tc]![side] * sg, p1 = eP[Math.min(tc, tp)]?.[side], p2 = eP[tp]![side] * sg, c2 = eC[Math.max(tc, tp)]?.[side];
    if (p1 === undefined || c2 === undefined) continue;
    o.atChildEnd = c1 - p1 * sg; o.atParentEnd = c2 * sg - p2;
    // 자식 끝에서는 자식이 밖으로 나와야, 부모 끝에서는 자식이 안으로 들어가야 계단이 보인다.
    const v = Math.max(0, tc > 0 ? o.atChildEnd : 0, -o.atParentEnd);
    worst = Math.max(worst ?? 0, v);
  }
  if (worst !== null) res.px = worst / u;
  return res;
}
