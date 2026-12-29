// 파츠마다 관절이 올 수 있는 자리(후보)를 모양에서 찾는다. 좌표는 모두 시트 좌표. 파일 입출력 없음.
import { PartPiece } from './split.js';
import { Profile, buildProfile, profilePoint, smooth } from './measure.js';

export interface Candidate {
  x: number; y: number;
  /** 어떤 단서에서 나왔는지. */
  cue: string;
  /** 단서가 얼마나 믿을 만한지 0..1. */
  prior: number;
  /** 축을 따라 잰 위치 (팔다리, 머리, 몸통). */
  t?: number;
}

export interface LimbLandmarks {
  kind: 'arm' | 'leg';
  profile: Profile;
  /** 위쪽 둥근 끝에 들어가는 원의 반지름. */
  capRadius: number;
  /** 위쪽 끝 폭 (관절 폭). */
  topWidth: number;
  /** 아래쪽 끝 폭. 다리는 발목 폭. */
  distalWidth: number;
  /** 어깨 또는 고관절. */
  prox: Candidate[];
  /** 팔꿈치 또는 무릎. */
  bend: Candidate[];
  /** 손목(팔 끝) 또는 발목. */
  dist: Candidate[];
  /** 굽는 자리에서의 폭. */
  bendWidth: number;
  /** forward: 발끝이 향한 쪽 (화면 오른쪽 +1, 왼쪽 -1). lean: 그 판단이 얼마나 또렷한지. 정강이 가운데선에서 발끝 쪽과 뒤꿈치 쪽으로 나온 길이의 차를 발 길이로 나눈 값 (0이면 좌우가 같은 발). */
  foot?: { heel: [number, number]; toe: [number, number]; soleY: number; length: number; forward: 1 | -1; lean: number };
  notes: string[];
}

export interface HeadLandmarks {
  profile: Profile;
  neck: Candidate[];
  neckWidth: number;
  /** 목 그루터기 길이. 0이면 턱에서 바로 잘린 머리. */
  stubLength: number;
  top: [number, number];
  /** 턱 밑: 목 그루터기가 시작되는 자리. */
  chin: [number, number];
}

export interface TorsoLandmarks {
  profile: Profile;
  neck: Candidate[];
  neckWidth: number;
  /** 어깨선의 t. */
  shoulderT: number;
  /** 허리(굽는 자리)의 t. */
  waistT: number;
  /** 어깨 소켓. R = 화면 왼쪽, L = 화면 오른쪽. radius(팔 끝 반지름)에 따라 달라져서 함수로 둔다. */
  shoulder: (side: 'R' | 'L', radius: number) => Candidate[];
  /** 고관절 소켓. */
  hip: (side: 'R' | 'L', radius: number) => Candidate[];
  lobes: { found: boolean; crotchX: number; crotchY: number; left: { x0: number; x1: number; bottom: number }; right: { x0: number; x1: number; bottom: number } };
  bottomY: number;
}

export interface HandLandmarks {
  profile: Profile;
  /** 손목 끝이 축의 어느 쪽인지. 0 = t가 0인 쪽, 1 = t가 L인 쪽. */
  wristEnd: 0 | 1;
  wrist: Candidate[];
  wristWidth: number;
  stubLength: number;
  /** 그루터기를 뺀 손의 길이와 가장 넓은 폭 (윤곽). */
  length: number; width: number;
  /** 손목에서 손끝을 향하는 단위 벡터. */
  dir: [number, number];
  grip: [number, number];
  /** 손목 쪽을 고른 근거의 세기 0..1. */
  confidence: number;
}

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

function argExt(a: ArrayLike<number>, from: number, to: number, sign: 1 | -1): number {
  let best = from;
  for (let t = from; t <= to; t++) if (sign * a[t] > sign * a[best]) best = t;
  return best;
}

/** 끝에서부터 재서, 중심선 위 t=r에 놓은 반지름 r의 원이 폭 안에 들어가는 가장 큰 r. */
function capRadiusFrom(p: Profile, fromTop: boolean): number {
  const L = p.L;
  let r = 2;
  for (let t = 2; t < L * 0.45; t++) {
    const w = p.wid[fromTop ? t : L - 1 - t];
    if (w >= 2 * t * 0.96) r = t; else if (t > r + Math.max(3, L * 0.02)) break;
  }
  return r;
}

/** 중심선을 두 직선으로 맞춰 꺾이는 자리를 찾는다. */
function bendPoint(p: Profile, a: number, b: number, from: number, to: number): { t: number; gain: number } | null {
  const M = p.mid;
  const fit = (s: number, e: number) => {
    let n = 0, st = 0, sm = 0, stt = 0, stm = 0;
    for (let t = s; t < e; t++) { n++; st += t; sm += M[t]; stt += t * t; stm += t * M[t]; }
    const den = n * stt - st * st;
    if (n < 4 || Math.abs(den) < 1e-9) return { e: 1e12 };
    const k = (n * stm - st * sm) / den, c = (sm - k * st) / n;
    let err = 0;
    for (let t = s; t < e; t++) { const d = M[t] - (k * t + c); err += d * d; }
    return { e: err };
  };
  let best: { t: number; e: number } | null = null;
  for (let bp = from; bp <= to; bp++) {
    const e = fit(a, bp).e + fit(bp, b).e;
    if (!best || e < best.e) best = { t: bp, e };
  }
  if (!best) return null;
  const one = fit(a, b).e;
  return { t: best.t, gain: one / Math.max(best.e, 1e-6) };
}

function cand(p: Profile, t: number, cue: string, prior: number): Candidate {
  const tt = clamp(t, 0, p.L - 1);
  const [x, y] = profilePoint(p, tt);
  return { x, y, cue, prior, t: tt };
}

/** 가까운 후보를 합친다 (prior가 큰 쪽을 남기고 단서 이름을 붙인다). */
function mergeCandidates(list: Candidate[], minGap: number): Candidate[] {
  const sorted = [...list].sort((a, b) => b.prior - a.prior);
  const out: Candidate[] = [];
  for (const c of sorted) {
    const near = out.find(o => Math.hypot(o.x - c.x, o.y - c.y) < minGap);
    if (near) { if (!near.cue.includes(c.cue)) { near.cue += '+' + c.cue; near.prior = Math.min(1, near.prior + c.prior * 0.35); } }
    else out.push({ ...c });
  }
  return out.sort((a, b) => b.prior - a.prior);
}

/**
 * 팔 또는 다리. 위쪽 끝이 몸에 붙는 쪽이라고 본다.
 * extraLength: 팔이면 손 파츠의 손목 그루터기가 더해 주는 길이 (팔꿈치 비율 계산에 씀).
 */
/** 옆을 보는 신발로 치는 기준: 발끝이 정강이 앞선보다 발 길이의 이만큼 넘게 나갔다 (임시. 가히리 54벌에서 앞을 보는 발은 0.21까지, 옆을 보는 발은 0.26부터였다). */
const SIDE_FOOT = 0.24;
/** 발목이 발등보다 이만큼(발 길이의 배수) 넘게 위에 있으면 버린다 (임시. 같은 그림에서 맞는 발목은 0.35까지, 바짓단은 0.54부터였다. 사람의 발목은 바닥에서 발 길이의 0.26배 높이다: Drillis와 Contini 1966). */
const ANKLE_ABOVE_INSTEP = 0.45;

/** 발등이 정강이 앞선에서 나가기 시작하는 자리 (축을 따라 잰 값). 발끝이 앞으로 나가지 않은 발이면 null. */
export function instepT(p: Profile, footLen: number, forward: 1 | -1): number | null {
  const L = p.L, edge = (t: number): number => forward > 0 ? p.hi[t] : -p.lo[t];
  let toe = -Infinity; for (let t = Math.round(L * 0.86); t < L; t++) toe = Math.max(toe, edge(t));
  const cuff: number[] = []; for (let t = Math.max(0, Math.round(L - 1 - footLen * 1.1)); t < L - 1 - footLen * 0.6; t++) cuff.push(edge(t));
  if (!cuff.length) return null;
  const shin = cuff.sort((a, b) => a - b)[cuff.length >> 1], out = toe - shin;
  if (out < footLen * SIDE_FOOT) return null;
  let t = L - 1; while (t > L * 0.6 && edge(t) < shin + out * 0.5) t--; while (t > L * 0.6 && edge(t) > shin + out * 0.15) t--;
  return t;
}

export function limbLandmarks(part: PartPiece, kind: 'arm' | 'leg', extraLength = 0): LimbLandmarks {
  const p = buildProfile(part);
  const L = p.L;
  const notes: string[] = [];
  const capR = capRadiusFrom(p, true);
  const topWidth = p.wid[clamp(Math.round(capR), 0, L - 1)];

  // 몸에 붙는 쪽: 둥근 끝의 중심과 그보다 조금 안쪽.
  const prox: Candidate[] = [
    cand(p, capR * 1.0, '둥근 끝 중심', 0.8),
    cand(p, capR * 1.35, '둥근 끝 중심보다 안쪽', 0.7),
    cand(p, capR * 1.75, '둥근 끝 중심보다 더 안쪽', 0.5),
    cand(p, capR * 0.75, '둥근 끝 중심보다 바깥쪽', 0.4),
    // 다리만: 허벅지 위쪽이 긴 옷자락에 가려진 그림은 축점이 그려진 끝보다 위에 있어야 해부 고관절과 맞는다.
    ...(kind === 'leg' ? [
      cand(p, -capR * 1.0, '옷에 가려진 허벅지 위쪽 축점', 0.55),
      cand(p, -capR * 2.2, '옷에 가려진 허벅지 위쪽 축점, 더 위', 0.45),
      cand(p, -capR * 3.6, '옷에 가려진 허벅지 위쪽 축점, 아주 위', 0.38),
    ] : []),
  ];

  let dist: Candidate[] = [];
  let foot: LimbLandmarks['foot'];
  let distalT: number; // 해부 비율 계산에 쓰는 먼 쪽 끝
  let distalWidth: number;

  if (kind === 'arm') {
    const dR = capRadiusFrom(p, false);
    distalWidth = p.wid[clamp(L - 1 - Math.round(dR * 1.2), 0, L - 1)];
    dist = [
      cand(p, L - 1 - dR * 1.0, '팔 끝 중심', 0.8),
      cand(p, L - 1 - dR * 0.6, '팔 끝 가까이', 0.6),
      cand(p, L - 1 - dR * 1.6, '팔 끝보다 안쪽', 0.6),
    ];
    distalT = L - 1 + extraLength;
  } else {
    // 발: 끝 25% 안에서 가장 넓은 곳. 발 길이는 그 둘레의 가로 폭.
    const tf = argExt(p.wid, Math.round(L * 0.75), L - 1, 1);
    let lo = 1e9, hi = -1e9;
    for (let t = Math.round(L * 0.86); t < L; t++) { if (p.lo[t] < lo) lo = p.lo[t]; if (p.hi[t] > hi) hi = p.hi[t]; }
    const footLen = Math.max(hi - lo, p.wid[tf]);
    const shinMid = p.mid[clamp(Math.round(L * 0.62), 0, L - 1)];
    const forward: 1 | -1 = (hi - shinMid) >= (shinMid - lo) ? 1 : -1; // 발끝이 s의 어느 쪽으로 나갔는지
    const toeS = forward > 0 ? hi : lo, heelS = forward > 0 ? lo : hi;
    const toeT = argExt(forward > 0 ? p.hi : p.lo, Math.round(L * 0.86), L - 1, forward);
    const heelT = argExt(forward > 0 ? p.lo : p.hi, Math.round(L * 0.86), L - 1, (forward > 0 ? -1 : 1) as 1 | -1);
    const toe = profilePoint(p, toeT, toeS), heel = profilePoint(p, heelT, heelS);
    const sole = profilePoint(p, L - 1);
    const lean = Math.abs((hi - shinMid) - (shinMid - lo)) / Math.max(1, footLen);
    foot = { heel, toe, soleY: Math.max(sole[1], toe[1], heel[1]), length: footLen, forward: (p.vx * forward >= 0 ? 1 : -1) as 1 | -1, lean };
    // 발목: 발 위쪽에서 가장 잘록한 곳. 장화처럼 발목이 가려져 있으면 장화 윗단 아래에서 가장 잘록한 곳.
    let a0 = Math.round(clamp(L - 1 - footLen * 1.15, L * 0.55, L - 6));
    const a1 = Math.round(clamp(tf - footLen * 0.12, a0 + 2, L - 3));
    const stepSpan = Math.max(3, Math.round(L * 0.035));
    let stepT = -1, stepGain = 1.15;
    for (let t = Math.round(L * 0.5); t < a1 - stepSpan; t++) {
      const g = p.wid[t + stepSpan] / Math.max(1, p.wid[t]);
      if (g > stepGain) { stepGain = g; stepT = t + stepSpan; }
    }
    if (stepT > 0 && stepT + 4 < a1) { a0 = stepT + Math.round(stepSpan * 0.5); notes.push('장화 윗단처럼 폭이 갑자기 넓어지는 곳이 있어, 그 아래에서 발목을 찾았어요.'); }
    let tNarrow = argExt(p.wid, a0, a1, -1);
    // 신발이 옆을 보면 발목은 발등이 앞으로 나가기 시작하는 높이다. 바짓단의 잘록한 곳은 그보다 한참 위라서, 발등에서 발 길이의 절반 넘게 올라간 자리는 버린다.
    const tInstep = instepT(p, footLen, forward), high = tInstep !== null && tInstep - tNarrow > footLen * ANKLE_ABOVE_INSTEP;
    if (high) { tNarrow = tInstep!; notes.push('가장 잘록한 곳이 바짓단이라, 발등이 시작되는 높이를 발목으로 잡았어요.'); }
    const isLocalMin = tNarrow > a0 + 2 && tNarrow < a1 - 2;
    distalWidth = p.wid[tNarrow];
    dist = [
      cand(p, tNarrow, high ? '발등이 시작되는 높이' : isLocalMin ? '발 위의 잘록한 곳' : '발 위쪽', high || isLocalMin ? 0.8 : 0.5),
      cand(p, L - 1 - footLen * 0.5, '발 길이의 절반 높이', 0.55),
      cand(p, L - 1 - footLen * 0.72, '발 길이의 0.7배 높이', 0.45),
    ];
    if (!isLocalMin && !high) notes.push('발목의 잘록한 곳이 뚜렷하지 않아 발 길이 비율로 잡았어요.');
    distalT = dist[0].t!;
  }

  // 굽는 자리 (팔꿈치, 무릎): 해부 비율, 폭의 변화, 중심선 꺾임을 모아 후보를 만든다.
  const proxT = prox[1].t!;
  const span = distalT - proxT;
  const bend: Candidate[] = [];
  const ratio = kind === 'arm' ? 0.48 : 0.49;
  bend.push(cand(p, proxT + span * ratio, '해부 비율', 0.6));
  const w0 = Math.round(clamp(proxT + span * 0.3, 2, L - 3)), w1 = Math.round(clamp(proxT + span * 0.68, w0 + 2, L - 3));
  const fine = smooth(p.wid, Math.max(2, Math.round(L * 0.012)));
  if (kind === 'arm') {
    // 팔: 팔꿈치 바로 아래가 가장 도톰하다. 가운데 구간의 폭 극대.
    const locals: number[] = [];
    for (let t = w0 + 1; t < w1; t++) if (fine[t] >= fine[t - 1] && fine[t] > fine[t + 1] && isPeak(fine, t, Math.round(L * 0.05), 1)) locals.push(t);
    for (const t of locals.slice(0, 2)) bend.push(cand(p, t, '폭이 도톰해지는 곳', 0.55));
  } else {
    // 다리: 허벅지와 종아리 사이의 잘록한 곳.
    const locals: number[] = [];
    for (let t = w0 + 1; t < w1; t++) if (fine[t] <= fine[t - 1] && fine[t] < fine[t + 1] && isPeak(fine, t, Math.round(L * 0.05), -1)) locals.push(t);
    for (const t of locals.slice(0, 2)) bend.push(cand(p, t, '폭이 잘록한 곳', 0.55));
  }
  const bp = bendPoint(p, Math.round(proxT), Math.round(clamp(distalT, proxT + 8, L - 1)), w0, w1);
  if (bp && bp.gain >= 2.2) bend.push(cand(p, bp.t, '중심선이 꺾이는 곳', clamp(0.35 + (bp.gain - 2.2) * 0.08, 0.35, 0.7)));
  else notes.push('중심선이 거의 곧아서 꺾임 단서는 쓰지 않았어요.');
  bend.push(cand(p, proxT + span * (ratio - 0.07), '해부 비율보다 위', 0.4));
  bend.push(cand(p, proxT + span * (ratio + 0.07), '해부 비율보다 아래', 0.4));
  const merged = mergeCandidates(bend, Math.max(4, span * 0.045));
  const bendWidth = p.wid[Math.round(merged[0].t!)];

  return { kind, profile: p, capRadius: capR, topWidth, distalWidth, prox, bend: merged, dist, bendWidth, foot, notes };
}

function isPeak(a: Float32Array, t: number, r: number, sign: 1 | -1): boolean {
  // 둘레 r 안에서 극값이고, 양옆과 1% 넘게 차이 나는지.
  let edge = 0;
  for (let k = Math.max(0, t - r); k <= Math.min(a.length - 1, t + r); k++) {
    if (sign * a[k] > sign * a[t] + 1e-6) return false;
    edge = Math.max(edge, Math.abs(a[k] - a[t]));
  }
  return edge >= Math.max(1, Math.abs(a[t]) * 0.012);
}

export function headLandmarks(part: PartPiece): HeadLandmarks {
  const p = buildProfile(part, { ux: 0, uy: 1 });
  const L = p.L;
  // 아래 40%에서 가장 좁은 곳이 목.
  const from = Math.round(L * 0.6), to = Math.round(L * 0.97);
  const tMin = argExt(p.wid, from, to, -1);
  let neckWidth: number, stubTop: number, stubBottom: number;
  if (tMin >= L * 0.9) {
    // 목 그루터기가 아래 끝까지 이어지는 머리.
    const end = Math.round(L * 0.94);
    const wEnd = median(p.wid, Math.round(L * 0.9), end);
    let top = end;
    while (top > from && p.wid[top] <= wEnd * 1.35) top--;
    neckWidth = median(p.wid, top, end);
    stubTop = top; stubBottom = L - 1;
  } else {
    // 목 아래로 어깨선이 벌어지는 머리: 가장 좁은 곳 둘레를 목으로 본다.
    neckWidth = p.wid[tMin];
    let top = tMin, bot = tMin;
    while (top > from && p.wid[top] <= neckWidth * 1.25) top--;
    while (bot < L - 1 && p.wid[bot] <= neckWidth * 1.25) bot++;
    stubTop = top; stubBottom = bot;
  }
  const len = Math.max(1, stubBottom - stubTop);
  const neck: Candidate[] = [
    cand(p, stubBottom - len * 0.55, '목 가운데', 0.8),
    cand(p, stubBottom - len * 0.3, '목 아래쪽', 0.6),
    cand(p, stubBottom - len * 0.85, '목 위쪽(턱 밑)', 0.6),
  ];
  return { profile: p, neck, neckWidth, stubLength: len, top: profilePoint(p, 0), chin: profilePoint(p, stubTop) };
}

function median(a: Float32Array, from: number, to: number): number {
  const v = Array.from(a.slice(Math.max(0, from), Math.max(from + 1, to + 1))).sort((x, y) => x - y);
  return v[v.length >> 1] ?? 0;
}

/** neckT를 주면 머리+몸통 합본이다: 그 높이(파츠 상자 위쪽부터 px, 축 t와 같은 자리)를 목 경계로 보고 경계 아래만 몸통으로 잰다. */
export function torsoLandmarks(part: PartPiece, opts: { neckT?: number } = {}): TorsoLandmarks {
  const p = buildProfile(part, { ux: 0, uy: 1 });
  const L = p.L;
  const { w, h } = part.box;
  // 목: 맨 위의 좁은 그루터기. 합본이면 선언한 목 경계가 목 자리다 (머리만 따로 흔드는 관절은 만들지 않는다).
  const combined = opts.neckT !== undefined && opts.neckT > 0 && opts.neckT < L;
  const top = combined ? Math.round(opts.neckT!) : 0;
  const wRef = Math.max(...Array.from(p.wid.slice(top, Math.max(top + 2, Math.round(top + (L - top) * 0.05)))));
  const bodyW = median(p.wid, Math.round(top + (L - top) * 0.2), Math.round(top + (L - top) * 0.6));
  let neckBase = top;
  if (!combined) while (neckBase < L * 0.3 && p.wid[neckBase] <= Math.min(wRef * 1.4, bodyW * 0.55)) neckBase++;
  const neckWidth = combined ? median(p.wid, Math.max(0, top - 2), Math.min(L - 1, top + 2)) : median(p.wid, Math.round(neckBase * 0.3), Math.max(1, neckBase - 1));
  let shoulderT = neckBase;
  while (shoulderT < top + (L - top) * 0.4 && p.wid[shoulderT] < bodyW * 0.8) shoulderT++;
  const neck: Candidate[] = combined ? [
    cand(p, top, '합본 목 경계', 0.9),
  ] : [
    cand(p, neckBase * 0.55, '목 가운데', 0.8),
    cand(p, neckBase * 0.8, '목 아래쪽(깃 가까이)', 0.6),
    cand(p, neckBase * 0.3, '목 위쪽', 0.6),
  ];
  // 허리: 몸통 구간 가운데에서 가장 좁은 곳, 뚜렷하지 않으면 몸통 길이의 58%.
  const w0 = Math.round(top + (L - top) * 0.42), w1 = Math.round(top + (L - top) * 0.72);
  const tw = argExt(p.wid, w0, w1, -1);
  const waistT = (tw > w0 + 3 && tw < w1 - 3 && p.wid[tw] < bodyW * 0.97) ? tw : Math.round(top + (L - top) * 0.58);

  // 아래쪽 윤곽에서 두 다리 구멍(둥근 덩이)과 가랑이를 찾는다.
  const bottom = new Float32Array(w).fill(-1);
  let x0 = w, x1 = -1;
  for (let x = 0; x < w; x++) for (let y = h - 1; y >= 0; y--) if (part.mask[y * w + x]) { bottom[x] = y; if (x < x0) x0 = x; if (x > x1) x1 = x; break; }
  const bottomY = Math.max(...Array.from(bottom)) + part.box.y;
  const sm = new Float32Array(w);
  const br = Math.max(1, Math.round((x1 - x0) * 0.022)); // 아래쪽 윤곽을 고르는 폭. 파츠 폭의 몫이라 시트 크기와 상관없다.
  for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let k = -br; k <= br; k++) { const q = x + k; if (q >= x0 && q <= x1 && bottom[q] >= 0) { s += bottom[q]; n++; } } sm[x] = n ? s / n : -1; }
  const c0 = Math.round(x0 + (x1 - x0) * 0.25), c1 = Math.round(x0 + (x1 - x0) * 0.75);
  let cx = c0;
  for (let x = c0; x <= c1; x++) if (sm[x] >= 0 && sm[x] < sm[cx]) cx = x;
  let lb = x0, rb = x1;
  for (let x = x0; x < cx; x++) if (sm[x] > sm[lb]) lb = x;
  for (let x = cx + 1; x <= x1; x++) if (sm[x] > sm[rb]) rb = x;
  const notch = Math.min(sm[lb], sm[rb]) - sm[cx];
  const found = notch >= Math.max(2, (x1 - x0) * 0.04);
  const lobes = {
    found,
    crotchX: cx + part.box.x, crotchY: sm[cx] + part.box.y,
    left: { x0: x0 + part.box.x, x1: cx + part.box.x, bottom: sm[lb] + part.box.y },
    right: { x0: cx + part.box.x, x1: x1 + part.box.x, bottom: sm[rb] + part.box.y },
  };
  if (!found) {
    const mid = (x0 + x1) / 2 + part.box.x;
    lobes.left.x1 = mid; lobes.right.x0 = mid; lobes.crotchX = mid; lobes.crotchY = bottomY;
    lobes.left.bottom = bottomY; lobes.right.bottom = bottomY;
  }

  // 화면 왼쪽(R, 앞쪽 팔)이 가로 좌표 s의 어느 쪽인지.
  const leftIsPlus = p.vx < 0;
  const outerIsHi = (side: 'R' | 'L'): boolean => (side === 'R') === leftIsPlus;
  const edge = (t: number, side: 'R' | 'L'): number => {
    const tt = clamp(Math.round(t), 0, L - 1);
    return outerIsHi(side) ? p.hi[tt] : p.lo[tt];
  };
  const shoulder = (side: 'R' | 'L', radius: number): Candidate[] => {
    const hiSide = outerIsHi(side);
    const inward = hiSide ? -1 : 1;
    const mk = (a: number, b: number, cue: string, prior: number): Candidate => {
      const t = clamp(shoulderT + radius * a, 0, L - 1);
      // 그 높이 둘레에서 가장 바깥 가장자리를 기준으로 안쪽으로 들인다.
      let e = edge(t, side);
      for (let k = -Math.round(radius * 0.5); k <= Math.round(radius * 0.5); k++) { const v = edge(t + k, side); if (hiSide ? v > e : v < e) e = v; }
      const s = e + inward * radius * b;
      const [x, y] = profilePoint(p, t, s);
      return { x, y, cue, prior, t };
    };
    return [
      mk(1.0, 1.0, '어깨 모서리에 팔 끝 원을 맞춤', 0.8),
      mk(1.3, 1.0, '어깨 모서리보다 아래', 0.6),
      mk(0.75, 1.0, '어깨 모서리보다 위', 0.55),
      mk(1.0, 0.7, '어깨 모서리, 바깥쪽으로', 0.5),
      mk(1.0, 1.35, '어깨 모서리, 안쪽으로', 0.5),
    ];
  };
  const hip = (side: 'R' | 'L', radius: number): Candidate[] => {
    const lobe = side === 'R' ? lobes.left : lobes.right;
    const cxl = (lobe.x0 + lobe.x1) / 2;
    const mk = (a: number, dx: number, cue: string, prior: number): Candidate => {
      const x = cxl + dx * radius * (side === 'R' ? 1 : -1), y = lobe.bottom - radius * a;
      return { x, y, cue, prior, t: y - part.box.y };
    };
    const out = [
      mk(1.15, 0, '다리 구멍 가운데, 끝이 가려지게', 0.8),
      mk(1.5, 0, '다리 구멍 가운데, 더 깊이', 0.65),
      mk(0.9, 0, '다리 구멍 가운데, 얕게', 0.5),
      mk(1.15, 0.3, '다리 구멍에서 안쪽으로', 0.5),
      mk(1.9, 0, '다리 구멍 가운데, 아주 깊이', 0.4),
    ];
    // 긴 코트: 몸통 아래 끝이 골반이 아니라 옷자락(무릎 가까이)이라, 그 기준으로 잡으면 고관절이 한참 아래로 내려가 다리 뼈가 짧게 재진다
    // (2026-12-28 스쿠알로·레비 등 긴 코트 종 다리 32~39%). 허리 아래 해부 고관절 자리 후보를 같이 낸다.
    const waistY = part.box.y + waistT;
    if (lobe.bottom - waistY > radius * 3) {
      const midX = (lobes.left.x0 + lobes.right.x1) / 2;
      for (const [a, prior] of [[1.0, 0.72], [2.0, 0.6], [0.2, 0.5], [-1.2, 0.62], [-2.6, 0.52]] as const)
        // 허리 높이에서는 옷이 좁아 다리 구멍 가운데가 실루엣 밖일 수 있어 몸 가운데 쪽으로 당긴다.
        out.push({ x: cxl * 0.45 + midX * 0.55, y: waistY + radius * a, cue: '긴 옷자락에 가려진 해부 고관절', prior, t: waistT + radius * a });
    }
    return out;
  };
  return { profile: p, neck, neckWidth, shoulderT, waistT, shoulder, hip, lobes, bottomY };
}

/**
 * 손 파츠에서 손목 그루터기와 손끝 쪽을 찾는다. 두 끝 가운데 폭이 고른 쪽을 손목으로 본다.
 * flip을 주면 반대쪽 끝을 손목으로 쓴다: 윤곽만으로는 손목을 반대로 찾는 손이 있어서(손 49장 가운데 9장), 그림을 보고 반대라고 답한 손에 쓴다 (검사 기준표 나15).
 */
export function handLandmarks(part: PartPiece, opts: { flip?: boolean } = {}): HandLandmarks {
  const p = buildProfile(part);
  const L = p.L;
  // 양 끝 30%에서 폭이 고른 쪽이 손목 그루터기.
  const seg = Math.max(4, Math.round(L * 0.3));
  const stats = (from: number, to: number) => {
    let s = 0, s2 = 0, n = 0;
    for (let t = from; t <= to; t++) { s += p.wid[t]; s2 += p.wid[t] * p.wid[t]; n++; }
    const m = s / n;
    return { mean: m, cv: Math.sqrt(Math.max(0, s2 / n - m * m)) / Math.max(1, m) };
  };
  const skip = Math.max(2, Math.round(L * 0.06));
  const a = stats(skip, seg), b = stats(L - 1 - seg, L - 1 - skip);
  const maxW = Math.max(...Array.from(p.wid));
  // 끝이 평평한지: 끝에서 4% 들어간 곳의 폭이 그루터기 폭에 가까운지.
  const flatA = p.wid[Math.round(L * 0.04)] / Math.max(1, a.mean), flatB = p.wid[L - 1 - Math.round(L * 0.04)] / Math.max(1, b.mean);
  const scoreA = (1 - Math.min(1, a.cv * 3)) + Math.min(1, flatA) * 0.6 + (a.mean < maxW * 0.8 ? 0.3 : 0);
  const scoreB = (1 - Math.min(1, b.cv * 3)) + Math.min(1, flatB) * 0.6 + (b.mean < maxW * 0.8 ? 0.3 : 0);
  const found: 0 | 1 = scoreA >= scoreB ? 0 : 1;
  const wristEnd: 0 | 1 = opts.flip ? (found === 0 ? 1 : 0) : found;
  const confidence = clamp(Math.abs(scoreA - scoreB) / 0.8, 0, 1);
  const at = (d: number): number => (wristEnd === 0 ? d : L - 1 - d); // 손목 끝에서 d만큼 들어간 t
  const wristWidth = wristEnd === 0 ? a.mean : b.mean;
  // 그루터기 길이: 손목 끝에서부터 폭이 1.25배를 넘기 전까지.
  let stub = skip;
  while (stub < L * 0.7 && p.wid[at(stub)] <= wristWidth * 1.25) stub++;
  const wrist: Candidate[] = [
    { ...cand(p, at(wristWidth * 0.55), '손목 그루터기, 끝에서 폭의 절반', 0.8) },
    { ...cand(p, at(wristWidth * 0.9), '손목 그루터기, 더 안쪽', 0.6) },
    { ...cand(p, at(wristWidth * 0.3), '손목 그루터기, 끝 가까이', 0.55) },
  ];
  let width = 0; for (let d = stub; d < L; d++) width = Math.max(width, p.wid[at(d)]);
  const sgn = wristEnd === 0 ? 1 : -1;
  const dir: [number, number] = [p.ux * sgn, p.uy * sgn];
  const grip = profilePoint(p, at(stub + (L - stub) * 0.5));
  return { profile: p, wristEnd, wrist, wristWidth, stubLength: stub, length: L - stub, width, dir, grip, confidence };
}
