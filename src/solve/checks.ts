// 관절 하나를 숫자로 검수한다. 실제로 파츠를 돌려 가며 겹친 모습을 잰다. 파일 입출력 없음.
import { PartPiece } from '../core/split.js';
import { Lab, deltaE } from '../core/color.js';
import { JointPick, xfAbout, xfInvert, Xf } from '../core/assemble.js';
import { CheckLine, Grade, Limit, isProvisional } from '../core/verdict.js';
import { COLOR_LIMIT, bareSkin, nearSkin, sideColor, skinDelta } from './seamcolor.js';
import { SEAM_LIMITS, HoleResult, StepResult, HOLE_SHORT_PX, MEASURE_ERROR_PX, holeMeter, measureStep } from './seam.js';

export interface CheckItem {
  /** 기준표의 번호와 판정 (오류, 경고, 묻기, 알림). */
  id: string; grade: Grade;
  /** 출처 없는 기준이라 혼자서 불합격을 내지 않는다. */
  provisional?: true;
  /** 재지 못한 까닭. */
  unjudged?: string;
  /** 사람이 읽는 잰 값. 없으면 value와 unit으로 만든다. */
  text?: string;
  /** 잰 값. */
  value: number;
  /** 합격선. value가 이 값 이하면 통과. */
  limit: number;
  pass: boolean;
  /** 다른 파츠가 덮어 눈으로 봐야 아는 것. 보고 문제라고 답하기 전에는 그림을 다시 그리라고 하지 않는다. */
  unseen?: true;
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
  /** 오류가 없다 (경고는 남아 있을 수 있다). */
  pass: boolean;
  /** 오류도 경고도 없다. */
  clean: boolean;
  items: Record<string, CheckItem>;
  /** 기준을 넘은 항목의 문제 코드 (알림은 빼고). */
  fails: string[];
  /** 가장 나빴던 각도 (그림 표시용). */
  worstAngle: number;
  cue: string;
  /** 붙는 관절: 관절점이 두 파츠 안으로 들어간 깊이 (폭 대비)와 원판을 덮은 몫. */
  depth?: number;
  coverParent?: number;
  coverChild?: number;
  /** 굽는 관절의 검사 결과 (라). 붙이는 관절은 items에서 만든다. */
  lines?: CheckLine[];
  /** 관절 양쪽이 모두 살갗인지 (계단과 색은 살갗끼리 만날 때만 오류나 경고를 낸다). */
  skin?: boolean;
  /** 부모 쪽이 살갗인지 (소매 끝이면 거짓). */
  parentSkin?: boolean;
  /** 받는 쪽이 살색에 가깝지만 맨살이라고 하기에는 옅다. 옷인지 살인지는 임시 값이 가른 것이라 알림으로 넘기지 않는다. */
  parentDoubt?: boolean;
  /** 관절 양쪽 색의 차이 (ΔE). 살갗인지 가리지 않은 값이다. 한쪽이라도 못 쟀으면 없다. */
  tone?: number;
  /** 촘촘히 잰 값과, 구멍 없이 돌 수 있는 범위. inspectRigid를 거친 뒤에만 있다. */
  fine?: { hole: HoleResult; step: StepResult; range: [number, number] };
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
  /** 윤곽 검사를 건너뛴다. 목은 턱과 어깨 사이가 패인 것이 정상이라 뺀다. */
  skipContour?: boolean;
  /** 부모의 끝이 소맷부리다. 소매는 손목보다 넓어서 끝이 손 둘레로 보이는 것이 맞는 그림이라, 다2를 알리기만 한다. */
  cuff?: boolean;
  skin: Lab | null;
}

/** 자리를 고를 때 쓰는 성근 기준. 합격은 CHECKS의 판정과 seam.ts의 촘촘한 재기로 가른다. */
export const LIMITS = {
  gap: 0.01,        // 관절 원판에서 비는 몫
  exposed: 0.012,   // 숨어야 할 끝이 보이는 넓이 / 폭²
  cover: 0.05,      // 관절 원판을 두 파츠가 덮지 못한 몫의 합
  contour: 0.04,    // 윤곽 패임 깊이 / 폭
  width: 0.08,      // 폭 차이 비율
  color: 6,         // 색 차이 (ΔE)
};

interface CheckDef { id: string; grade: Grade; code: string; label: string; unit: string; limit: Limit }
/** 붙이는 관절의 검사. 기준에 source가 없으면 임시라서 오류를 내지 않는다. */
export const CHECKS = {
  gap: { id: '다1', grade: 'error', code: 'SEAM_GAP', label: '비치는 구멍', unit: '화면 px', limit: SEAM_LIMITS.hole },
  exposed: { id: '다2', grade: 'warn', code: 'END_EXPOSED', label: '숨어야 할 끝이 보임', unit: '폭² 대비 넓이', limit: { value: LIMITS.exposed, unit: '폭²의 몫', about: '숨어야 할 끝이 보이는 넓이' } },
  cover: { id: '다3', grade: 'warn', code: 'JOINT_OUTSIDE', label: '관절의 원을 못 덮음', unit: '원판을 덮지 못한 몫', limit: { value: LIMITS.cover, unit: '원판의 몫', about: '관절 원에서 두 그림이 못 덮은 곳', basis: '둥근 끝을 겹치라고만 하고 몫은 적지 않는다 (Toon Boom, Spine, 기준표 [20][6])' } },
  step: { id: '다4', grade: 'error', code: 'CONTOUR_STEP', label: '윤곽선 계단', unit: '화면 px', limit: SEAM_LIMITS.step },
  width: { id: '다5', grade: 'info', code: 'WIDTH_MISMATCH', label: '폭 차이', unit: '폭 차이 비율', limit: { value: LIMITS.width, unit: '몫', about: '맞닿는 두 파츠의 폭 차이' } },
  pivot: { id: '다6', grade: 'warn', code: 'PIVOT_OFF', label: '관절점이 가운데에서 벗어남', unit: '폭의 몫', limit: SEAM_LIMITS.pivot },
  color: { id: '다7', grade: 'warn', code: 'COLOR_MISMATCH', label: '살갗 색 차이', unit: 'ΔE', limit: COLOR_LIMIT },
} as const satisfies Record<string, CheckDef>;
export type SeamKey = keyof typeof CHECKS;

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

/** 검사 한 칸을 결과 한 줄로 바꾼다. */
export function itemLine(it: CheckItem, where: string, about?: string, show?: string): CheckLine {
  const n = (v: number): string => (it.unit === 'ΔE' ? v.toFixed(1) : it.unit === '화면 px' ? `${v.toFixed(1)}px` : `${(v * 100).toFixed(1)}%`);
  return {
    id: it.id, label: it.label, grade: it.grade, pass: it.pass, value: it.value, limit: it.limit, where, code: it.code, ...(about ? { about } : {}), ...(show ? { show } : {}),
    ...(it.provisional ? { provisional: true as const } : {}), ...(it.unjudged ? { unjudged: it.unjudged } : {}), ...(it.unseen ? { unseen: true as const } : {}),
    text: it.text ?? `${n(it.value)} (${it.provisional ? '임시 기준' : '기준'} ${n(it.limit)} 이하, ${it.unit})`,
  };
}

/** 검사 한 칸을 만든다. limit을 따로 주면 그 값으로 견준다 (기준 그림에 맞춘 색 기준). */
export function seamItem(key: SeamKey, value: number, o: { skipped?: boolean; limit?: number; pass?: boolean; grade?: Grade; text?: string; unjudged?: string } = {}): CheckItem {
  const d: CheckDef = CHECKS[key], limit = o.limit ?? d.limit.value, loose = isProvisional(d.limit), grade = o.grade ?? d.grade;
  return {
    id: d.id, grade: loose && grade === 'error' ? 'warn' : grade, ...(loose ? { provisional: true as const } : {}),
    value: Math.round(value * 10000) / 10000, limit, pass: !!o.skipped || (o.pass ?? value <= limit) && !o.unjudged, skipped: o.skipped || undefined, code: d.code, label: d.label, unit: d.unit,
    ...(o.text ? { text: o.text } : {}), ...(o.unjudged ? { unjudged: o.unjudged } : {}),
  };
}
const over = (it: CheckItem): boolean => !it.pass && !it.skipped;
/** 항목들에서 오류가 없는지, 경고도 없는지, 어떤 코드가 걸렸는지 정한다. */
export function settle(items: Record<string, CheckItem>): Pick<JointReport, 'pass' | 'clean' | 'fails'> {
  const v = Object.values(items);
  return { pass: !v.some(i => over(i) && i.grade === 'error'), clean: !v.some(i => over(i) && i.grade !== 'info'), fails: [...new Set(v.filter(i => over(i) && i.grade !== 'info').map(i => i.code))] };
}

/** 자리를 고를 때 보는 각도. 넓은 범위는 20도 간격보다 성글지 않게 본다. */
export function sampleAngles(range: [number, number], k = Math.max(7, Math.ceil((range[1] - range[0]) / 20) + 1)): number[] {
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
  let widthV = 0, colorV = 0, colorSkipped = true, tone: number | undefined, parentSkin = false, parentDoubt = false;
  if (inp.widths) {
    widthV = Math.abs(inp.widths.parent - inp.widths.child) / Math.max(inp.widths.parent, inp.widths.child, 1e-6);
    const side = (piece: PartPiece, toSheet: (x: number, y: number) => [number, number], dir: [number, number]): Lab | null => sideColor((vx, vy) => {
      const [sx, sy] = toSheet(J[0] + vx, J[1] + vy), px = Math.floor(sx - piece.box.x), py = Math.floor(sy - piece.box.y);
      if (px < 0 || py < 0 || px >= piece.box.w || py >= piece.box.h || !piece.mask[py * piece.box.w + px]) return null;
      const o = (py * piece.box.w + px) * 4, D = piece.image.data;
      return [D[o], D[o + 1], D[o + 2]];
    }, w, dir);
    const lc = side(inp.child, (x, y) => xfInvert(cx, x, y), inp.childDir), lp = inp.parentDir ? side(inp.parent, (x, y) => [x / inp.parentScale, y / inp.parentScale], inp.parentDir) : null;
    if (lc && lp) { tone = deltaE(lc, lp); parentSkin = bareSkin(lp, inp.skin); parentDoubt = !parentSkin && nearSkin(lp, inp.skin); }
    // 자리를 고를 때는 두 쪽 다 살색일 때만 색을 비교한다 (옷과 살이 만나는 곳은 색이 다른 게 정상).
    const dE = skinDelta(lc, lp, inp.skin);
    if (dE !== null) { colorV = dE; colorSkipped = false; }
  }

  const items: Record<string, CheckItem> = {
    // 성글게 잰 구멍: 자리를 고르는 데만 쓰고, 고른 뒤에 inspectRigid가 화면 px로 다시 잰다.
    gap: seamItem('gap', gapMax, { limit: LIMITS.gap }),
    exposed: seamItem('exposed', expMax, { skipped: inp.childInFront && !inp.parentDir, ...(inp.cuff ? { grade: 'info' as const, text: `소맷부리가 손 둘레로 폭²의 ${(expMax * 100).toFixed(1)}%만큼 보여요. 소매는 손목보다 넓은 것이 보통이라 알리기만 해요` } : {}) }),
    cover: seamItem('cover', cover),
    width: seamItem('width', widthV, { skipped: !inp.widths }),
    color: seamItem('color', colorV, { skipped: colorSkipped, limit: LIMITS.color }),
  };
  const search: Record<string, Pick<CheckItem, 'value' | 'limit' | 'skipped'>> = { ...items, contour: { value: contourMax, limit: LIMITS.contour, skipped: !inp.widths || !!inp.skipContour } };
  let score = 100;
  for (const k of Object.keys(WEIGHT) as Array<keyof typeof WEIGHT>) {
    const it = search[k];
    if (it.skipped) continue;
    // 합격선 안에서는 조금만, 넘으면 크게 깎는다.
    const over = Math.max(0, it.value - it.limit) / Math.max(1e-9, CAP[k] - it.limit);
    const within = Math.min(1, it.value / it.limit);
    score -= WEIGHT[k] * (Math.min(1, over) * 0.85 + within * 0.15 * (it.value <= it.limit ? 1 : 1));
  }
  score += (inp.pick.prior - 0.5) * 6;
  return { joint: inp.name, kind: 'rigid', score: Math.max(0, Math.min(100, Math.round(score * 10) / 10)), ...settle(items), items, worstAngle, skin: !colorSkipped, ...(tone === undefined ? {} : { tone, parentSkin, parentDoubt }), cue: inp.pick.cue,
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

/** 기준 그림의 같은 관절에서 잰 것. 재지 못했으면 null. */
export interface RefAt {
  /** 관절 양쪽 살갗의 색 차이 (ΔE). 숫자가 있으면 기준 그림에서 두 쪽 다 살갗인 자리다. */
  color?: number | null;
  /** 두 파츠의 관절점이 기준 그림에서 벌어진 거리 (폭 대비). 어깨와 골반처럼 몸통 속에 있는 관절에서 본다. */
  apart?: number | null;
}

/**
 * 고른 자리를 화면에서 가장 크게 보일 때의 크기로 다시 잰다 (다1, 다4, 다6).
 * 어느 각도부터 구멍이 나면 그 앞까지로 줄인 범위를 fine.range에 낸다. 그래도 쓸 범위가 너무 좁으면 구멍을 오류로 남긴다.
 */
export function inspectRigid(rep: JointReport, inp: RigidInput, rigHeight: number, angles: number[], keep: [number, number], ref: RefAt = {}): JointReport {
  const items = { ...rep.items }, px = (v: number): string => `${v.toFixed(1)}px`;
  const holes = holeMeter(inp, rigHeight);
  let hole = holes([0]), range: [number, number] = [...inp.range];
  const holed = (h: HoleResult): boolean => h.px >= SEAM_LIMITS.hole.value - HOLE_SHORT_PX;
  if (!holed(hole)) {
    // 0도에서 양쪽으로 나가며 처음 구멍이 나는 각도를 찾는다.
    for (const dir of [-1, 1] as const) {
      const list = angles.filter(a => a * dir > 1e-6).sort((a, b) => (a - b) * dir); let last = 0;
      for (const a of list) {
        const h = holes([a]);
        hole = { ...hole, drawnPx: Math.max(hole.drawnPx, h.drawnPx) };
        if (!holed(h)) { if (h.px > hole.px) hole = { ...h, drawnPx: hole.drawnPx }; last = a; continue; }
        if (dir < 0 ? last <= keep[0] : last >= keep[1]) { range[dir < 0 ? 0 : 1] = last; break; } // 이 앞까지만 쓰게 한다.
        // 꼭 돌아야 하는 각도에서 비친다: 줄이지 않고, 남은 각도에서 가장 큰 구멍을 찾는다.
        if (h.px > hole.px || !holed(hole)) hole = { ...h, drawnPx: hole.drawnPx };
      }
    }
  }
  const lim = SEAM_LIMITS.hole.value, sure = hole.px >= lim, near = holed(hole) && !sure;
  items.gap = seamItem('gap', hole.px, {
    pass: !holed(hole), grade: near ? 'warn' : 'error',
    text: holed(hole) ? `${Math.round(hole.angle)}도에서 지름 ${px(hole.px)}의 구멍으로 뒤가 비쳐요${near ? ' (작게 재질 수 있는 크기라 보고 정해야 해요)' : ''}` : `구멍 없음 (${Math.round(range[0])}도에서 ${Math.round(range[1])}도)${range[0] !== inp.range[0] || range[1] !== inp.range[1] ? `. 더 돌리면 구멍이 나서 ${Math.round(inp.range[0])}도에서 ${Math.round(inp.range[1])}도이던 범위를 줄였어요` : ''}`,
  });
  const step = measureStep(inp, rigHeight), kind = inp.name.split('_')[0];
  // 소매나 어깨처럼 한 파츠가 다른 파츠 위에 얹히는 곳은 원래 계단이 있어서 알리기만 한다.
  // 살갗끼리 만나는 곳인지는 기준 그림에서도 본다: 리그의 색만 보면 색이 많이 틀린 살갗을 옷으로 보고 지나친다.
  // 손목은 아래팔 쪽이 소매면 원래 다른 색이다 (기준 그림에서는 소매 위로 나온 손목 살이 그 자리를 덮는다).
  // 맨살이라고 하기에는 옅은 색(doubt)은 옷일 수도 살일 수도 있다. 임시 값 하나로 알림이 되어 합격하지 않게, 어긋나면 보고 답하게 한다.
  const measured = !!rep.skin || typeof ref.color === 'number';
  const skinSeam = (kind === 'neck' || kind === 'wrist' && !!rep.parentSkin) && measured, doubt = kind === 'wrist' && !!rep.parentDoubt && measured;
  if (kind === 'neck' || kind === 'wrist') {
    // 옆으로 밀린 것은 오류다. 폭이 달라 한쪽에 턱이 진 것은 맞는 그림(원래 벌어진 손)에도 있어서 확실히 넘을 때만 경고로 두고 보고 정한다.
    // 목은 양쪽이 다 목(폭이 비슷한 관)인 구간에서만 잰다. 턱이나 옷깃이 목을 덮은 그림에는 그런 구간이 없어서 윤곽선에 계단이 드러나는지 숫자로 알 수 없다.
    // 맞는 가히리 18벌 중 13벌의 목이 이래서 1px를 넘으므로, 넘으면 오류가 아니라 보고 답하게 한다.
    const hidden = kind === 'neck' && step.tubeShift === null, lim = SEAM_LIMITS.step.value, covered = hidden && (step.shift ?? 0) >= lim, sh = (kind === 'neck' ? step.tubeShift : step.shift) ?? 0, s = sh >= lim, near = !s && sh >= lim - MEASURE_ERROR_PX, jut = !s && (step.px ?? 0) >= lim + MEASURE_ERROR_PX, n = near || jut;
    const v = near && !jut ? sh : Math.max(sh, step.px ?? 0), why = jut ? '폭이 달라서 생긴 턱이라' : `재는 오차 ${MEASURE_ERROR_PX}px 안이라`;
    items.step = seamItem('step', s ? sh : v, {
      pass: hidden ? !covered : !s && !n, grade: covered || doubt || kind === 'neck' && s && !skinSeam ? 'warn' : !skinSeam || hidden ? 'info' : n ? 'warn' : 'error', // 옷깃이 목을 덮었다는 것은 못 봤다는 뜻이지 괜찮다는 뜻이 아니다. 알림으로 내리지 않고 묻는다.
      ...(step.px === null && !hidden ? { unjudged: '관절 둘레에서 두 파츠의 끝을 찾지 못해 윤곽선을 견주지 못했어요' } : {}),
      text: hidden ? `턱이나 옷깃이 목을 덮어 두 목이 이어지는 곳이 안 보여요${covered ? `. 덮인 곳의 가운데선은 ${px(step.shift!)} 달라요. 그림에서 목이 어긋나 보이는지 보고 정해야 해요` : ''}` : step.px === null ? '재지 못함' : `${s ? `옆으로 ${px(sh)} 밀림` : `가장 크게 보일 때 ${px(v)} 어긋남`}${skinSeam ? '' : doubt ? (s || n ? ' (옅은 옷인지 살갗인지 확신하지 못해 보고 정해야 해요)' : '') : kind === 'neck' && s ? ' (옷깃이나 목폴라의 색이 달라도 목이 옆으로 밀린 것일 수 있어 보고 정해야 해요)' : ' (옷이나 장갑이 얹히는 곳이라 알리기만 해요)'}${n && skinSeam ? ` (${why} 보고 정해야 해요)` : ''}`,
    });
    if (covered) { items.step.label = '가려서 보고 정해야 함'; items.step.unseen = true; }
    if (doubt) items.step.unseen = true; // 옷일 수 있는 색이다. 답하기 전에 손을 다시 그리라고 하면 소매를 입은 맞는 그림에 엉뚱한 요청이 간다.
    if (step.px === null && !skinSeam && !doubt && !covered) { items.step.unjudged = undefined; items.step.skipped = true; items.step.pass = true; }
  }
  // 관절점: 자식 파츠의 폭 가운데. 목과 손목은 부모 파츠의 폭 가운데도 본다. 어깨와 골반의 부모(몸통)는 기준 그림의 자리와 견줘야 한다.
  const w = Math.max(4, inp.width), offs: Array<[string, number]> = [];
  if (step.childOff !== null) offs.push(['붙는 파츠', Math.abs(step.childOff) / Math.max(w, step.childWidth ?? w)]);
  if (inp.parentDir && step.parentOff !== null) offs.push(['받는 파츠', Math.abs(step.parentOff) / Math.max(w, step.parentWidth ?? w)]);
  const worst = offs.sort((a, b) => b[1] - a[1])[0];
  items.pivot = worst ? seamItem('pivot', worst[1], { text: `${worst[0]} 폭의 가운데에서 폭의 ${(worst[1] * 100).toFixed(1)}% 벗어남` }) : seamItem('pivot', 0, { unjudged: '관절점이 두 파츠 밖에 있어 폭을 재지 못했어요' });
  // 어깨와 골반의 몸통 쪽 점은 폭으로 알 수 없다. 기준 그림에 두 파츠를 놓았을 때 관절점이 벌어진 거리를 적어 두되, 판정에는 쓰지 않는다:
  // 옷에 가린 허벅지는 찾는 자리가 흔들려서 맞는 루미노도 폭의 35%, 가짜 인형도 130%로 나온다 (임시 기준은 10%).
  if (!inp.parentDir && !items.pivot.unjudged) items.pivot.text += typeof ref.apart === 'number'
    ? `. 몸통 쪽은 기준 그림에 놓아 보면 폭의 ${(ref.apart * 100).toFixed(0)}% 벌어지는데, 찾는 자리가 흔들려서 판정에는 쓰지 않아요` : '. 몸통 쪽 자리는 기준 그림에서 이 파츠를 찾지 못해 견주지 못했어요';
  // 색: 기준 그림의 같은 자리와 견준다. 잴 수 없으면 눈에 띄지 않을 만큼 같을 때만 통과시키고, 아니면 보고 정하게 한다.
  if (rep.tone !== undefined) {
    const v = rep.tone, r = ref.color, lim = COLOR_LIMIT.value + (r ?? 0);
    items.color = !skinSeam && !doubt ? seamItem('color', v, { pass: true, grade: 'info', limit: lim, text: `색 차이 ${v.toFixed(1)}. 한쪽이 옷이나 장갑이라 견주지 않고 알리기만 해요` })
      : seamItem('color', v, { limit: Math.round(lim * 100) / 100, text: typeof r === 'number'
        ? `색 차이 ${v.toFixed(1)}, 기준 그림의 같은 자리는 ${r.toFixed(1)} (임시 기준: ${COLOR_LIMIT.value} 넘게 더 다르면 보고 정함)`
        : `색 차이 ${v.toFixed(1)}. 기준 그림에서는 이 자리를 잴 수 없었어요${v > lim ? '. 그림자로 그려진 것인지, 색이 다른 것인지 보고 정해야 해요' : ''}` });
    if (doubt) items.color.unseen = true;
  }
  return { ...rep, items, ...settle(items), fine: { hole, step, range } };
}
