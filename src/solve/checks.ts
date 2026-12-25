// 관절 하나를 숫자로 검수한다. 실제로 파츠를 돌려 가며 겹친 모습을 잰다. 파일 입출력 없음.
import { PartPiece } from '../core/split.js';
import { Lab, rgbToLab, deltaE, luma } from '../core/color.js';
import { JointPick, xfAbout, xfInvert, Xf } from '../core/assemble.js';

export interface CheckItem {
  /** 잰 값. */
  value: number;
  /** 합격선. value가 이 값 이하면 통과. */
  limit: number;
  pass: boolean;
  /** 해당 없음이면 true. */
  skipped?: boolean;
  /** 떨어졌을 때의 문제 코드. */
  code: string;
  label: string;
  unit: string;
}

export interface JointReport {
  joint: string;
  kind: 'rigid' | 'mesh';
  score: number;
  pass: boolean;
  items: Record<string, CheckItem>;
  /** 떨어진 항목의 문제 코드. */
  fails: string[];
  /** 가장 나빴던 각도 (그림 표시용). */
  worstAngle: number;
  cue: string;
  /** 붙는 관절: 관절점이 두 파츠 안으로 들어간 깊이 (폭 대비)와 원판을 덮은 몫. */
  depth?: number;
  coverParent?: number;
  coverChild?: number;
}

export interface RigidInput {
  name: string;
  parent: PartPiece; parentScale: number;
  child: PartPiece; childScale: number; childRot: number;
  pick: JointPick;
  /** 관절 폭 (기본 자세 단위). */
  width: number;
  childInFront: boolean;
  /** 관절에서 자식 파츠 몸 쪽을 향하는 단위 벡터 (기본 자세). */
  childDir: [number, number];
  /** 부모가 이 관절에서 끝날 때, 관절에서 부모 몸 쪽을 향하는 단위 벡터. */
  parentDir?: [number, number];
  range: [number, number];
  widths?: { parent: number; child: number };
  /** 폭 차이를 재기만 하고 불합격으로 치지 않는다. 크기를 기준 그림에서 정한 손과 소매 끝의 손은 폭이 다른 것이 맞는 그림이다 (다5는 알림). */
  widthNote?: boolean;
  /** 윤곽 검사를 건너뛴다. 목은 턱과 어깨 사이가 패인 것이 정상이라 뺀다. */
  skipContour?: boolean;
  skin: Lab | null;
}

export const LIMITS = {
  gap: 0.01,        // 관절 원판에서 비는 몫
  exposed: 0.012,   // 숨어야 할 끝이 보이는 넓이 / 폭²
  cover: 0.05,      // 관절 원판을 두 파츠가 덮지 못한 몫의 합
  contour: 0.04,    // 윤곽 패임 깊이 / 폭
  width: 0.08,      // 폭 차이 비율
  color: 6,         // 색 차이 (ΔE)
  deform: 0.12,     // 굽힐 때 넓이 변화 비율
};

const WEIGHT = { gap: 34, exposed: 22, cover: 14, contour: 10, width: 10, color: 10 };
const CAP = { gap: 0.25, exposed: 0.2, cover: 0.6, contour: 0.2, width: 0.4, color: 25 };

function maskAt(piece: PartPiece, x: number, y: number): boolean {
  const px = Math.floor(x - piece.box.x), py = Math.floor(y - piece.box.y);
  return px >= 0 && py >= 0 && px < piece.box.w && py < piece.box.h && piece.mask[py * piece.box.w + px] === 1;
}

/** 체스판 근사 거리 변환: 0인 픽셀까지의 거리 (src가 1인 곳에서만 값이 큼). */
function distTo(zero: Uint8Array, n: number): Float32Array {
  // zero[p] === 1 인 픽셀까지의 거리
  const d = new Float32Array(n * n).fill(1e6);
  const A = 1, B = 1.4142;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const p = y * n + x;
    if (zero[p]) { d[p] = 0; continue; }
    let v = d[p];
    if (x > 0) v = Math.min(v, d[p - 1] + A);
    if (y > 0) { v = Math.min(v, d[p - n] + A); if (x > 0) v = Math.min(v, d[p - n - 1] + B); if (x < n - 1) v = Math.min(v, d[p - n + 1] + B); }
    d[p] = v;
  }
  for (let y = n - 1; y >= 0; y--) for (let x = n - 1; x >= 0; x--) {
    const p = y * n + x;
    let v = d[p];
    if (x < n - 1) v = Math.min(v, d[p + 1] + A);
    if (y < n - 1) { v = Math.min(v, d[p + n] + A); if (x < n - 1) v = Math.min(v, d[p + n + 1] + B); if (x > 0) v = Math.min(v, d[p + n - 1] + B); }
    d[p] = v;
  }
  return d;
}

/** 반지름 rho로 닫기(팽창 후 침식)한 뒤 새로 채워진 픽셀. */
function closingFill(mask: Uint8Array, n: number, rho: number): Uint8Array {
  const d1 = distTo(mask, n);
  const notDil = new Uint8Array(n * n);
  for (let p = 0; p < n * n; p++) notDil[p] = d1[p] > rho ? 1 : 0;
  const d2 = distTo(notDil, n);
  const out = new Uint8Array(n * n);
  for (let p = 0; p < n * n; p++) out[p] = (!mask[p] && d2[p] > rho) ? 1 : 0;
  return out;
}

const item = (value: number, limit: number, code: string, label: string, unit: string, skipped = false): CheckItem =>
  ({ value: Math.round(value * 10000) / 10000, limit, pass: skipped || value <= limit, skipped: skipped || undefined, code, label, unit });

export function sampleAngles(range: [number, number], k = 7): number[] {
  const out: number[] = [];
  for (let i = 0; i < k; i++) out.push(range[0] + (range[1] - range[0]) * i / (k - 1));
  if (!out.some(a => Math.abs(a) < 1e-6)) out.push(0);
  return out.sort((a, b) => a - b);
}

/** 붙는 관절(목, 어깨, 손목, 고관절) 하나를 검수한다. */
export function checkRigidJoint(inp: RigidInput): JointReport {
  const w = Math.max(4, inp.width);
  const res = Math.min(1, 44 / w);                 // 검수 해상도 (픽셀 / 기본 자세 단위)
  const half = w * 1.75;
  const n = Math.max(24, Math.ceil(half * 2 * res));
  const J: [number, number] = [inp.pick.parent[0] * inp.parentScale, inp.pick.parent[1] * inp.parentScale];
  const cx: Xf = xfAbout(inp.pick.child, J, inp.childScale, inp.childRot);
  const toRest = (i: number): number => (i + 0.5) / res - half;
  const rDisc = 0.45 * w, rEnd = 0.5 * w;

  // 부모 마스크 (고정).
  const P = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const rx = J[0] + toRest(x), ry = J[1] + toRest(y);
    if (maskAt(inp.parent, rx / inp.parentScale, ry / inp.parentScale)) P[y * n + x] = 1;
  }
  const pxArea = 1 / (res * res);
  let discN = 0, coverP = 0, coverC0 = 0;
  const C = new Uint8Array(n * n), E = new Uint8Array(n * n);
  const renderChild = (deg: number): void => {
    const r = -deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const vx = toRest(x), vy = toRest(y);
      const [sx, sy] = xfInvert(cx, J[0] + c * vx - s * vy, J[1] + s * vx + c * vy);
      C[y * n + x] = maskAt(inp.child, sx, sy) ? 1 : 0;
    }
  };

  const rho = Math.max(2, 0.18 * w * res);
  const notchOwnP = inp.widths && !inp.skipContour ? closingFill(P, n, rho) : null;
  let gapMax = 0, expMax = 0, contourMax = 0, worstAngle = 0, worst = -1;
  for (const deg of sampleAngles(inp.range)) {
    renderChild(deg);
    const rr = deg * Math.PI / 180;
    const dx = Math.cos(rr) * inp.childDir[0] - Math.sin(rr) * inp.childDir[1], dy = Math.sin(rr) * inp.childDir[0] + Math.cos(rr) * inp.childDir[1];
    let gap = 0, exposed = 0, disc = 0, cP = 0, cC = 0;
    E.fill(0);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const vx = toRest(x), vy = toRest(y), p = y * n + x;
      const d2 = vx * vx + vy * vy;
      if (d2 <= rDisc * rDisc) {
        disc++;
        if (P[p]) cP++; if (C[p]) cC++;
        if (!P[p] && !C[p]) gap++;
      }
      if (!inp.childInFront) {
        // 자식이 뒤: 자식의 관절 너머 끝은 부모에 가려져야 한다.
        if (C[p] && !P[p] && vx * dx + vy * dy < 0) E[p] = 1;
      } else if (inp.parentDir) {
        // 자식이 앞이고 부모가 여기서 끝남: 부모의 관절 너머 끝은 자식에 가려져야 한다.
        if (P[p] && !C[p] && vx * inp.parentDir[0] + vy * inp.parentDir[1] < 0 && d2 > rEnd * rEnd * 0.25) E[p] = 1;
      }
    }
    // 가장자리 한 줄은 뺀다: 외곽선의 번짐 때문에 생기는 한 픽셀 띠는 보이지 않고, 작은 그림에서 값을 흔든다.
    for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) { const p = y * n + x; if (E[p] && E[p - 1] && E[p + 1] && E[p - n] && E[p + n]) exposed++; }
    if (Math.abs(deg) < 1e-6) { discN = disc; coverP = cP; coverC0 = cC; }
    const gapF = gap / Math.max(1, disc), expF = exposed * pxArea / (w * w);
    let contour = 0;
    if (inp.widths && notchOwnP) {
      const U = new Uint8Array(n * n);
      for (let p = 0; p < n * n; p++) U[p] = P[p] | C[p];
      const fU = closingFill(U, n, rho), fC = closingFill(C, n, rho);
      let area = 0;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const p = y * n + x;
        if (!fU[p] || notchOwnP[p] || fC[p]) continue;
        const vx = toRest(x), vy = toRest(y);
        if (vx * vx + vy * vy <= w * w) area++;
      }
      contour = (area * pxArea) / (2 * rho / res) / w;
    }
    const bad = gapF / LIMITS.gap + expF / LIMITS.exposed + contour / LIMITS.contour;
    if (bad > worst) { worst = bad; worstAngle = deg; }
    gapMax = Math.max(gapMax, gapF); expMax = Math.max(expMax, expF); contourMax = Math.max(contourMax, contour);
  }
  const cover = (1 - coverP / Math.max(1, discN)) + (1 - coverC0 / Math.max(1, discN));
  // 관절점이 두 파츠 가장자리에서 얼마나 안쪽인지.
  renderChild(0);
  const notP = new Uint8Array(n * n), notC = new Uint8Array(n * n);
  for (let p = 0; p < n * n; p++) { notP[p] = P[p] ? 0 : 1; notC[p] = C[p] ? 0 : 1; }
  const mid = Math.floor(n / 2) * n + Math.floor(n / 2);
  const depth = Math.min(distTo(notP, n)[mid], distTo(notC, n)[mid]) / res / w;

  // 폭과 색.
  let widthV = 0, colorV = 0, colorSkipped = true;
  if (inp.widths) {
    widthV = Math.abs(inp.widths.parent - inp.widths.child) / Math.max(inp.widths.parent, inp.widths.child, 1e-6);
    const meanLab = (piece: PartPiece, toSheet: (x: number, y: number) => [number, number], dir: [number, number]): Lab | null => {
      let L = 0, a = 0, b = 0, cnt = 0;
      const step = Math.max(1, w / 40);
      for (let vy = -w * 0.7; vy <= w * 0.7; vy += step) for (let vx = -w * 0.7; vx <= w * 0.7; vx += step) {
        const d = Math.hypot(vx, vy);
        if (d < w * 0.12 || d > w * 0.7 || vx * dir[0] + vy * dir[1] <= 0) continue;
        const [sx, sy] = toSheet(J[0] + vx, J[1] + vy);
        const px = Math.floor(sx - piece.box.x), py = Math.floor(sy - piece.box.y);
        if (px < 0 || py < 0 || px >= piece.box.w || py >= piece.box.h || !piece.mask[py * piece.box.w + px]) continue;
        const o = (py * piece.box.w + px) * 4;
        const r = piece.image.data[o], g = piece.image.data[o + 1], bb = piece.image.data[o + 2];
        if (luma(r, g, bb) < 90) continue;
        const lab = rgbToLab(r, g, bb); L += lab[0]; a += lab[1]; b += lab[2]; cnt++;
      }
      return cnt >= 12 ? [L / cnt, a / cnt, b / cnt] : null;
    };
    const lc = meanLab(inp.child, (x, y) => xfInvert(cx, x, y), inp.childDir);
    const lp = inp.parentDir ? meanLab(inp.parent, (x, y) => [x / inp.parentScale, y / inp.parentScale], inp.parentDir) : null;
    // 두 쪽 다 살색일 때만 색을 비교한다 (옷과 살이 만나는 곳은 색이 다른 게 정상).
    // 살색에서 꽤 벗어난 색(ΔE 22 이상)은 장갑이나 소매로 보고 비교하지 않는다.
    if (lc && lp && inp.skin && deltaE(lc, inp.skin) < 22 && deltaE(lp, inp.skin) < 22) { colorV = deltaE(lc, lp); colorSkipped = false; }
  }

  const items: Record<string, CheckItem> = {
    gap: item(gapMax, LIMITS.gap, 'SEAM_GAP', '이음매 틈', '관절 원판에서 비는 몫'),
    exposed: item(expMax, LIMITS.exposed, 'END_EXPOSED', '끝단 노출', '폭² 대비 넓이', inp.childInFront && !inp.parentDir),
    cover: item(cover, LIMITS.cover, 'JOINT_OUTSIDE', '관절 자리', '원판을 덮지 못한 몫'),
    contour: item(contourMax, LIMITS.contour, 'CONTOUR_STEP', '윤곽 완만함', '폭 대비 패임 깊이', !inp.widths || !!inp.skipContour),
    width: item(widthV, LIMITS.width, 'WIDTH_MISMATCH', '폭 맞음', '폭 차이 비율', !inp.widths || !!inp.widthNote),
    color: item(colorV, LIMITS.color, 'COLOR_MISMATCH', '색 이어짐', 'ΔE', colorSkipped),
  };
  let score = 100;
  for (const k of Object.keys(WEIGHT) as Array<keyof typeof WEIGHT>) {
    const it = items[k];
    if (it.skipped) continue;
    // 합격선 안에서는 조금만, 넘으면 크게 깎는다.
    const over = Math.max(0, it.value - it.limit) / Math.max(1e-9, CAP[k] - it.limit);
    const within = Math.min(1, it.value / it.limit);
    score -= WEIGHT[k] * (Math.min(1, over) * 0.85 + within * 0.15 * (it.value <= it.limit ? 1 : 1));
  }
  score += (inp.pick.prior - 0.5) * 6;
  const fails = Object.values(items).filter(i => !i.pass).map(i => i.code);
  return { joint: inp.name, kind: 'rigid', score: Math.max(0, Math.min(100, Math.round(score * 10) / 10)), pass: fails.length === 0, items, fails, worstAngle, cue: inp.pick.cue,
    depth: Math.round(depth * 1000) / 1000, coverParent: Math.round(coverP / Math.max(1, discN) * 1000) / 1000, coverChild: Math.round(coverC0 / Math.max(1, discN) * 1000) / 1000 };
}

/**
 * 확대 그림용: 관절 둘레 n×n 창(관절이 한가운데, res 픽셀/단위)에서 문제 픽셀을 표시한다.
 * 0 = 없음, 1 = 틈 (관절 원판 안인데 두 파츠 모두 없음), 2 = 숨어야 할 끝이 보임.
 */
export function seamMap(inp: RigidInput, deg: number, n: number, res: number): Uint8Array {
  const w = Math.max(4, inp.width), half = n / 2 / res;
  const J: [number, number] = [inp.pick.parent[0] * inp.parentScale, inp.pick.parent[1] * inp.parentScale];
  const cx: Xf = xfAbout(inp.pick.child, J, inp.childScale, inp.childRot);
  const r = -deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const rr = deg * Math.PI / 180;
  const dx = Math.cos(rr) * inp.childDir[0] - Math.sin(rr) * inp.childDir[1], dy = Math.sin(rr) * inp.childDir[0] + Math.cos(rr) * inp.childDir[1];
  const out = new Uint8Array(n * n);
  const rDisc = 0.45 * w, rEnd = 0.5 * w;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const vx = (x + 0.5) / res - half, vy = (y + 0.5) / res - half;
    const P = maskAt(inp.parent, (J[0] + vx) / inp.parentScale, (J[1] + vy) / inp.parentScale);
    const [sx, sy] = xfInvert(cx, J[0] + c * vx - s * vy, J[1] + s * vx + c * vy);
    const C = maskAt(inp.child, sx, sy);
    const d2 = vx * vx + vy * vy;
    if (d2 <= rDisc * rDisc && !P && !C) out[y * n + x] = 1;
    else if (!inp.childInFront) { if (C && !P && vx * dx + vy * dy < 0) out[y * n + x] = 2; }
    else if (inp.parentDir && P && !C && vx * inp.parentDir[0] + vy * inp.parentDir[1] < 0 && d2 > rEnd * rEnd * 0.25) out[y * n + x] = 2;
  }
  return out;
}

/** 한 파츠 안에서 굽는 관절(팔꿈치, 무릎, 발목): 굽혔을 때 메시가 얼마나 찌그러지는지. */
export function checkMeshJoint(name: string, rest: ArrayLike<number>, bent: Array<ArrayLike<number>>, triangles: number[], jx: number, jy: number, width: number, prior: number, cue: string, fill?: number[]): JointReport {
  const near: number[] = [];
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 2, b = triangles[i + 1] * 2, c = triangles[i + 2] * 2;
    const mx = (rest[a] + rest[b] + rest[c]) / 3, my = (rest[a + 1] + rest[b + 1] + rest[c + 1]) / 3;
    if (Math.hypot(mx - jx, my - jy) <= width * 1.3) near.push(i);
  }
  const area = (v: ArrayLike<number>, i: number): number => {
    const a = triangles[i] * 2, b = triangles[i + 1] * 2, c = triangles[i + 2] * 2;
    return ((v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (v[b + 1] - v[a + 1])) / 2;
  };
  let restArea = 0;
  for (const i of near) restArea += Math.abs(area(rest, i));
  let deform = 0, flipped = 0;
  for (const v of bent) {
    let a = 0, f = 0;
    // 뒤집힘은 파츠가 실제로 보이는 삼각형에서만 센다 (투명한 가장자리 칸은 뒤집혀도 보이지 않는다).
    for (const i of near) { const s = area(v, i); a += Math.abs(s); if (s * area(rest, i) < 0 && (!fill || fill[i / 3] >= 0.35)) f++; }
    deform = Math.max(deform, Math.abs(a - restArea) / Math.max(1e-6, restArea));
    flipped = Math.max(flipped, f);
  }
  const items: Record<string, CheckItem> = {
    deform: item(deform, LIMITS.deform, 'BEND_DEFORM', '굽힘 변형', '관절 둘레 넓이 변화 비율'),
    flipped: item(flipped, 0, 'BEND_DEFORM', '뒤집힌 삼각형', '개'),
  };
  let score = 62 + 38 * Math.min(1, prior / 0.8);
  score -= 30 * Math.min(1, Math.max(0, deform - LIMITS.deform) / 0.3) + (flipped > 0 ? 25 : 0);
  const fails = Object.values(items).filter(i => !i.pass).map(i => i.code);
  return { joint: name, kind: 'mesh', score: Math.max(0, Math.min(100, Math.round(score * 10) / 10)), pass: fails.length === 0, items, fails: [...new Set(fails)], worstAngle: 0, cue };
}
