// 파츠와 관절 선택으로 리그(뼈, 메시, 웨이트)를 조립한다. 파일 입출력 없음.
import { PartPiece } from './split.js';
import { PartFeatures, profilePoint } from './measure.js';
import { NamedPart } from './naming.js';
import { Candidate, LimbLandmarks, HeadLandmarks, TorsoLandmarks, HandLandmarks, limbLandmarks, headLandmarks, torsoLandmarks, handLandmarks } from './landmarks.js';
import { gridMesh, GridMesh } from './mesh.js';
import { Rig, RigPart, RigJoint, RigIK, bonesFromWorld } from '../player/rig.js';

/**
 * 메시 칸과 웨이트가 섞이는 폭의 아랫값 (시트 px). 그림이 아주 작을 때 0이 되는 것만 막는다.
 * 전에는 6에서 24px이라 절반 크기 시트에서 메시가 성글어지고 팔꿈치가 다르게 변형돼 같은 그림이 불합격했다. 칸 수는 파츠 폭의 몫으로 정해지므로 그림이 작아도 늘지 않는다.
 */
const MIN_CELL = 2;

export type Side = 'R' | 'L';
export const SIDES: Side[] = ['R', 'L'];

/**
 * 뼈마다 기본 자세에서 돌 수 있는 범위(도). 검수도 이 범위 전체를 본다 (기준표 다9: 검사한 각도와 쓰는 각도가 같아야 한다).
 * 검수에서 어느 각도부터 구멍이 나거나 그림이 접히면, 그 앞까지로 줄인 범위가 rig.limits에 들어간다.
 */
export const JOINT_RANGE = {
  neck: [-25, 25], shoulder: [-170, 60], elbow: [-140, 5], wrist: [-45, 45], hip: [-100, 40], knee: [-5, 140], ankle: [-35, 30],
} as const satisfies Record<string, readonly [number, number]>;
const rangeOf = (k: keyof typeof JOINT_RANGE): [number, number] => [JOINT_RANGE[k][0], JOINT_RANGE[k][1]];

export interface PartInfo { piece: PartPiece; named: NamedPart; feats: PartFeatures }

export interface Analysis {
  parts: Map<string, PartInfo>;
  head?: HeadLandmarks;
  torso?: TorsoLandmarks;
  /** 머리+몸통 합본이면 목 경계 자리 (시트 px)와 머리 높이. 머리 파츠가 따로 없어 head가 비어 있다. */
  headTorso?: { neck: [number, number]; headHeight: number };
  arm: Partial<Record<Side, LimbLandmarks>>;
  leg: Partial<Record<Side, LimbLandmarks>>;
  hand: Partial<Record<Side, HandLandmarks>>;
  /** 한 장을 양쪽에 같이 쓰는 파츠: 빌려 쓰는 쪽 이름 → 원본 이름. */
  shared: Map<string, string>;
}

/** 붙는 관절: 자식 파츠의 축점과 부모 파츠의 소켓 (각자 시트 좌표). */
export interface JointPick { child: [number, number]; parent: [number, number]; cue: string; prior: number }
/** 한 파츠 안에서 굽는 관절. */
export interface BendPick { t: number; x: number; y: number; cue: string; prior: number }

export interface RigChoice {
  neck?: JointPick;
  shoulder: Partial<Record<Side, JointPick>>;
  wrist: Partial<Record<Side, JointPick>>;
  hip: Partial<Record<Side, JointPick>>;
  elbow: Partial<Record<Side, BendPick>>;
  knee: Partial<Record<Side, BendPick>>;
  ankle: Partial<Record<Side, BendPick>>;
  /** 파츠 이름 → 몸통 대비 배율. */
  scale: Record<string, number>;
  /** 웨이트가 섞이는 폭 (관절 폭 대비 반폭). */
  blend: { elbow: number; knee: number; ankle: number; waist: number };
}

/** 소켓이 없는 파츠(머리카락, 소품)를 어디에 어떻게 붙일지. */
export interface Placement {
  part: string;
  /** 붙는 뼈. */
  bone: string;
  /** 붙는 기준 파츠. */
  anchor: string;
  /**
   * relative: 기준 파츠의 시트 좌표계에서 p → scale * R(rot) * p + (tx, ty).
   * held: 손에 쥔 소품. 소품의 grip(소품 시트 좌표)이 손의 쥐는 점에 오게 놓고, scale과 rot은 몸통 기준 절대값.
   */
  mode: 'relative' | 'held';
  scale: number; rot: number; tx: number; ty: number;
  grip?: [number, number];
  /** 그리는 순서: orderAnchor 바로 앞(front) 또는 바로 뒤(behind)에 끼운다. */
  orderAnchor: string;
  layer: 'front' | 'behind';
  source: 'reference' | 'heuristic' | 'answer';
  confidence: number;
}

/** 시트 좌표 → 기본 자세 좌표의 닮음 변환. */
export interface Xf { s: number; cos: number; sin: number; tx: number; ty: number }
export const xfApply = (m: Xf, x: number, y: number): [number, number] => [m.s * (m.cos * x - m.sin * y) + m.tx, m.s * (m.sin * x + m.cos * y) + m.ty];
export const xfInvert = (m: Xf, x: number, y: number): [number, number] => {
  const dx = (x - m.tx) / m.s, dy = (y - m.ty) / m.s;
  return [m.cos * dx + m.sin * dy, -m.sin * dx + m.cos * dy];
};
/** pivot(시트)가 target(기본 자세)에 오도록 하는 변환. */
export function xfAbout(pivot: [number, number], target: [number, number], s: number, rotDeg = 0): Xf {
  const r = rotDeg * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
  return { s, cos, sin, tx: target[0] - s * (cos * pivot[0] - sin * pivot[1]), ty: target[1] - s * (sin * pivot[0] + cos * pivot[1]) };
}
export const xfCompose = (outer: Xf, inner: Xf): Xf => {
  // outer(inner(p))
  const cos = outer.cos * inner.cos - outer.sin * inner.sin, sin = outer.sin * inner.cos + outer.cos * inner.sin;
  const [tx, ty] = xfApply(outer, inner.tx, inner.ty);
  return { s: outer.s * inner.s, cos, sin, tx, ty };
};

export interface BuiltJoint {
  name: string;
  kind: 'rigid' | 'mesh';
  bone: string;
  parentPart: string;
  childPart: string;
  /** 기본 자세 좌표. */
  x: number; y: number;
  /** 관절 폭 (기본 자세 단위). */
  width: number;
  /** 자식이 부모보다 앞에 그려지는지. */
  childInFront: boolean;
  /** 자식 몸통 쪽을 향하는 단위 벡터 (관절에서 자식 파츠 안쪽으로). */
  childDir: [number, number];
  /** 부모 파츠가 이 관절에서 끝나는 경우, 부모 안쪽을 향하는 단위 벡터. */
  parentDir?: [number, number];
  /** 검수 때 돌려 볼 범위 (도). */
  range: [number, number];
  /** 두 파츠의 관절 쪽 폭 (폭 맞음 검사용, 기본 자세 단위). 없으면 검사하지 않음. */
  widths?: { parent: number; child: number };
  cue: string;
  prior: number;
}

export interface Built {
  rig: Rig;
  /** 파츠 이름 → 그 파츠의 원본 조각과 변환. */
  xf: Map<string, Xf>;
  pieces: Map<string, PartPiece>;
  joints: BuiltJoint[];
  /** 기본 자세에서 두 발바닥의 y (원점 이동 뒤). */
  soles: Partial<Record<Side, number>>;
  /** 조립하면서 생긴 알림. */
  notes: Array<{ code: string; message: string }>;
  /** 붙이지 못한 파츠. */
  unplaced: string[];
  /** 파츠 이름 → 삼각형마다 파츠가 차지하는 몫. */
  triFill: Map<string, number[]>;
}

/**
 * share를 주면 거기 적힌 이름만 반대쪽 그림을 같이 쓴다 (답 파일의 same_as). 주지 않으면 전처럼 한 장뿐인 팔, 손, 다리를 양쪽에 쓴다.
 * run은 늘 share를 준다: 없는 부위를 말없이 반대쪽 그림으로 채우지 않는다 (검사 기준표 가4).
 * flipHands에 적힌 손은 반대쪽 끝을 손목으로 쓴다 (그림을 보고 손목을 반대로 찾았다고 답한 손, 나15).
 */
export function analyze(parts: PartInfo[], opts: { share?: Set<string>; flipHands?: Set<string>; headTorsoNeckT?: number } = {}): Analysis {
  const map = new Map(parts.map(p => [p.named.name, p]));
  // 머리+몸통 합본은 몸통 자리로 조립한다. 이름(head_torso)은 그대로 두어 그림 파일 이름과 보고서가 선언을 잃지 않는다.
  const combined = map.get('head_torso');
  if (combined && !map.has('torso')) map.set('torso', combined);
  const a: Analysis = { parts: map, arm: {}, leg: {}, hand: {}, shared: new Map() };
  const head = map.get('head'), torso = map.get('torso');
  if (head) a.head = headLandmarks(head.piece);
  if (torso) a.torso = torsoLandmarks(torso.piece, { neckT: opts.headTorsoNeckT });
  if (torso && opts.headTorsoNeckT !== undefined && a.torso) {
    const c = a.torso.neck[0];
    a.headTorso = { neck: [c.x, c.y], headHeight: opts.headTorsoNeckT };
  }
  for (const kind of ['hand', 'arm', 'leg'] as const) {
    for (const side of SIDES) {
      let info = map.get(`${kind}_${side}`);
      if (!info) {
        // 한 장뿐이면 반대쪽 것을 같이 쓴다.
        const other = map.get(`${kind}_${side === 'R' ? 'L' : 'R'}`);
        if (!other || (opts.share && !opts.share.has(`${kind}_${side}`))) continue;
        info = other;
        a.shared.set(`${kind}_${side}`, other.named.name);
        map.set(`${kind}_${side}`, other);
      }
      if (kind === 'hand') a.hand[side] = handLandmarks(info.piece, { flip: opts.flipHands?.has(info.named.name) });
      else if (kind === 'arm') a.arm[side] = limbLandmarks(info.piece, 'arm', (a.hand[side]?.stubLength ?? 0) * 0.45);
      else a.leg[side] = limbLandmarks(info.piece, 'leg');
    }
  }
  return a;
}

const pt = (c: Candidate): [number, number] => [c.x, c.y];

/** 관절마다 고를 수 있는 선택지를 만든다 (prior가 높은 순). */
export function jointOptions(a: Analysis, scale: Record<string, number> = {}): {
  neck: JointPick[];
  shoulder: Partial<Record<Side, JointPick[]>>; wrist: Partial<Record<Side, JointPick[]>>; hip: Partial<Record<Side, JointPick[]>>;
  elbow: Partial<Record<Side, BendPick[]>>; knee: Partial<Record<Side, BendPick[]>>; ankle: Partial<Record<Side, BendPick[]>>;
} {
  const cross = (child: Candidate[], parent: Candidate[]): JointPick[] => {
    const out: JointPick[] = [];
    for (const c of child) for (const p of parent) out.push({ child: pt(c), parent: pt(p), cue: `${c.cue} / ${p.cue}`, prior: c.prior * p.prior });
    return out.sort((x, y) => y.prior - x.prior);
  };
  const bends = (list: Candidate[]): BendPick[] => list.map(c => ({ t: c.t ?? 0, x: c.x, y: c.y, cue: c.cue, prior: c.prior }));
  const out = { neck: [] as JointPick[], shoulder: {}, wrist: {}, hip: {}, elbow: {}, knee: {}, ankle: {} } as ReturnType<typeof jointOptions>;
  if (a.head && a.torso) out.neck = cross(a.head.neck, a.torso.neck);
  for (const side of SIDES) {
    const arm = a.arm[side], leg = a.leg[side], hand = a.hand[side];
    if (arm && a.torso) out.shoulder[side] = cross(arm.prox, a.torso.shoulder(side, arm.capRadius * (scale[`arm_${side}`] ?? 1)));
    if (arm) out.elbow[side] = bends(arm.bend);
    if (arm && hand) out.wrist[side] = cross(hand.wrist, arm.dist);
    if (leg && a.torso) out.hip[side] = cross(leg.prox, a.torso.hip(side, leg.capRadius * (scale[`leg_${side}`] ?? 1)));
    if (leg) { out.knee[side] = bends(leg.bend); out.ankle[side] = bends(leg.dist); }
  }
  return out;
}

export function defaultChoice(a: Analysis): RigChoice {
  const o = jointOptions(a);
  const c: RigChoice = { neck: o.neck[0], shoulder: {}, wrist: {}, hip: {}, elbow: {}, knee: {}, ankle: {}, scale: {}, blend: { elbow: 0.55, knee: 0.55, ankle: 0.4, waist: 0.12 } };
  for (const side of SIDES) {
    if (o.shoulder[side]) c.shoulder[side] = o.shoulder[side]![0];
    if (o.wrist[side]) c.wrist[side] = o.wrist[side]![0];
    if (o.hip[side]) c.hip[side] = o.hip[side]![0];
    if (o.elbow[side]) c.elbow[side] = o.elbow[side]![0];
    if (o.knee[side]) c.knee[side] = o.knee[side]![0];
    if (o.ankle[side]) c.ankle[side] = o.ankle[side]![0];
  }
  return c;
}

const smoothstep = (v: number): number => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };
/**
 * 굽는 곳의 웨이트가 바뀌는 모양: 양 끝만 부드럽고 가운데는 고르게 바뀐다.
 * 안쪽 가장자리가 접히지 않으려면 웨이트가 바뀌는 빠르기의 최댓값이 작아야 한다 (빠르기 × 반폭 < 1).
 * smoothstep은 가운데가 1.5배 빨라서 같은 폭에서 먼저 접힌다. 이 모양은 1.04배다.
 */
const BEND_EASE = 0.04;
export const bendEase = (v: number): number => {
  const t = Math.max(0, Math.min(1, v)), e = BEND_EASE, k = 1 / (1 - e);
  return t < e ? k * t * t / (2 * e) : t > 1 - e ? 1 - k * (1 - t) * (1 - t) / (2 * e) : k * (t - e / 2);
};
const angleOf = (dx: number, dy: number): number => Math.atan2(dy, dx) * 180 / Math.PI;
const unit = (dx: number, dy: number): [number, number] => { const l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };

/** 그리는 순서 (뒤에서 앞으로). 소품은 붙는 곳에 따라 끼워 넣는다. */
export function slotOrder(names: string[], placements: Placement[]): string[] {
  const base = ['hair_back', 'arm_L', 'hand_L', 'leg_L', 'leg_R', 'torso', 'head', 'hair_front', 'arm_R', 'hand_R'];
  const order = base.filter(n => names.includes(n));
  const pending = placements.filter(p => names.includes(p.part) && !base.includes(p.part));
  let guard = 0;
  while (pending.length && guard++ < 60) {
    // 끼울 자리의 기준이 이미 순서에 있는 것부터.
    let k = pending.findIndex(p => order.includes(p.orderAnchor));
    if (k < 0) k = 0;
    const p = pending.splice(k, 1)[0];
    const i = order.indexOf(p.orderAnchor);
    if (i < 0) order.push(p.part);
    else order.splice(p.layer === 'front' ? i + 1 : i, 0, p.part);
  }
  for (const n of names) if (!order.includes(n)) order.push(n);
  return order;
}

export function assemble(a: Analysis, choice: RigChoice, placements: Placement[], name: string): Built {
  const notes: Built['notes'] = [];
  const xf = new Map<string, Xf>();
  const pieces = new Map<string, PartPiece>();
  const joints: BuiltJoint[] = [];
  const sc = (n: string): number => choice.scale[n] ?? 1;
  const torso = a.parts.get('torso'), tl = a.torso;
  if (!torso || !tl) throw new Error('몸통 파츠가 없어서 조립할 수 없어요.');
  const ID: Xf = { s: 1, cos: 1, sin: 0, tx: 0, ty: 0 };
  xf.set('torso', ID); pieces.set('torso', torso.piece);

  interface BoneW { name: string; parent: string | null; x: number; y: number; angle: number; len: number; follow?: Array<{ bone: string; mix: number }> }
  // 한 파츠 안에서 굽는 관절은 네 번에 나눠 굽힌다: 위 뼈 → 도움 뼈 셋(1/4, 1/2, 3/4) → 아래 뼈.
  // 한 번에 섞는 각도가 작을수록 관절이 덜 가늘어지고, 같은 폭에서 더 깊이 굽혀도 안쪽이 접히지 않는다.
  const bendZone = (chain: string[], te: number, b: number) => (t: number): Array<[string, number]> => {
    const at = bendEase((t - (te - b)) / (2 * b)) * (chain.length - 1), i = Math.min(chain.length - 2, Math.floor(at)), f = at - i;
    return [[chain[i], 1 - f], [chain[i + 1], f]];
  };
  /** 도움 뼈 셋과 아래 뼈를 넣는다. 도움 뼈는 아래 뼈가 도는 만큼의 1/4씩 따라 돈다. */
  const pushBend = (up: string, tag: 'el' | 'kn', lo: string, x: number, y: number, angle: number, len: number): string[] => {
    const base = lo.replace(/_lo$/, ''), helpers = [`${base}_a_${tag}`, `${base}_${tag}`, `${base}_b_${tag}`];
    let parent = up;
    for (const h of helpers) { bones.push({ name: h, parent, x, y, angle, len: 1, follow: [{ bone: lo, mix: 0.25 }] }); parent = h; }
    bones.push({ name: lo, parent, x, y, angle, len, follow: [{ bone: lo, mix: -0.75 }] });
    return [up, ...helpers, lo];
  };
  const bones: BoneW[] = [];
  const limits: Record<string, [number, number]> = {};
  const ik: RigIK[] = [];
  const weightsFor = new Map<string, (t: number, s: number, x: number, y: number) => Array<[string, number]>>();
  const meshFrame = new Map<string, { ox: number; oy: number; ux: number; uy: number; tmin: number; cell: number }>();

  // 골반과 가슴.
  const hipR = choice.hip.R?.parent, hipL = choice.hip.L?.parent;
  const pelvis: [number, number] = hipR && hipL ? [(hipR[0] + hipL[0]) / 2, (hipR[1] + hipL[1]) / 2]
    : hipR ?? hipL ?? profilePoint(tl.profile, tl.profile.L * 0.85);
  const waist = profilePoint(tl.profile, tl.waistT);
  const neckT: [number, number] = choice.neck?.parent ?? a.headTorso?.neck ?? profilePoint(tl.profile, 2); // 합본은 목 경계가 가슴 뼈 끝이다
  bones.push({ name: 'root', parent: null, x: 0, y: 0, angle: 0, len: 40 }); // 자리는 나중에 정한다.
  bones.push({ name: 'hip', parent: 'root', x: pelvis[0], y: pelvis[1], angle: angleOf(waist[0] - pelvis[0], waist[1] - pelvis[1]), len: Math.hypot(waist[0] - pelvis[0], waist[1] - pelvis[1]) });
  bones.push({ name: 'chest', parent: 'hip', x: waist[0], y: waist[1], angle: angleOf(neckT[0] - waist[0], neckT[1] - waist[1]), len: Math.hypot(neckT[0] - waist[0], neckT[1] - waist[1]) });
  limits.hip = [-10, 10]; limits.chest = [-15, 25];
  {
    const p = tl.profile, L = p.L, b = Math.max(MIN_CELL, L * choice.blend.waist);
    meshFrame.set('torso', { ox: p.cx, oy: p.cy, ux: p.ux, uy: p.uy, tmin: p.tmin, cell: Math.max(MIN_CELL, torso.feats.maxWidth / 9) });
    weightsFor.set('torso', (t) => { const wHip = smoothstep((t - (tl.waistT - b)) / (2 * b)); return [['chest', 1 - wHip], ['hip', wHip]]; });
  }

  // 머리.
  const head = a.parts.get('head'), hl = a.head;
  if (head && hl && choice.neck) {
    const m = xfAbout(choice.neck.child, neckT, sc('head'));
    xf.set('head', m); pieces.set('head', head.piece);
    const top = xfApply(m, hl.top[0], hl.top[1]);
    bones.push({ name: 'head', parent: 'chest', x: neckT[0], y: neckT[1], angle: -90, len: Math.max(10, neckT[1] - top[1]) });
    limits.head = rangeOf('neck');
    joints.push({
      name: 'neck', kind: 'rigid', bone: 'head', parentPart: 'torso', childPart: 'head', x: neckT[0], y: neckT[1],
      width: Math.min(hl.neckWidth * m.s, tl.neckWidth), childInFront: true, childDir: [0, -1], parentDir: [0, 1], range: rangeOf('neck'),
      widths: { parent: tl.neckWidth, child: hl.neckWidth * m.s }, cue: choice.neck.cue, prior: choice.neck.prior,
    });
  } else if (!head && !a.headTorso) notes.push({ code: 'NO_HEAD', message: '머리 파츠가 없어요.' });
  // 합본: 머리가 몸통 파츠에 붙어 있어 머리만 따로 흔드는 뼈·관절은 만들지 않는다. 가슴 뼈가 목 경계까지 이어진다.

  // 팔과 손.
  for (const side of SIDES) {
    const armName = `arm_${side}`, handName = `hand_${side}`;
    const arm = a.parts.get(armName), al = a.arm[side], sh = choice.shoulder[side], el = choice.elbow[side];
    if (!arm || !al || !sh || !el) continue;
    const m = xfAbout(sh.child, sh.parent, sc(armName));
    xf.set(armName, m); pieces.set(armName, arm.piece);
    const S = sh.parent;
    const E = xfApply(m, el.x, el.y);
    const wr = choice.wrist[side];
    const Wsheet: [number, number] = wr ? wr.parent : profilePoint(al.profile, al.profile.L - 1 - al.capRadius * 0.5);
    const W = xfApply(m, Wsheet[0], Wsheet[1]);
    const up = `arm_${side}_up`, lo = `arm_${side}_lo`;
    bones.push({ name: up, parent: 'chest', x: S[0], y: S[1], angle: angleOf(E[0] - S[0], E[1] - S[1]), len: Math.hypot(E[0] - S[0], E[1] - S[1]) });
    const chain = pushBend(up, 'el', lo, E[0], E[1], angleOf(W[0] - E[0], W[1] - E[1]), Math.hypot(W[0] - E[0], W[1] - E[1]));
    limits[up] = rangeOf('shoulder'); limits[lo] = rangeOf('elbow');
    const p = al.profile;
    const bw = Math.max(MIN_CELL, al.bendWidth * choice.blend.elbow);
    meshFrame.set(armName, { ox: p.cx, oy: p.cy, ux: p.ux, uy: p.uy, tmin: p.tmin, cell: Math.max(MIN_CELL, al.topWidth / 6) });
    weightsFor.set(armName, bendZone(chain, el.t, bw));
    const front = side === 'R';
    joints.push({
      name: `shoulder_${side}`, kind: 'rigid', bone: up, parentPart: 'torso', childPart: armName, x: S[0], y: S[1],
      width: al.topWidth * m.s, childInFront: front, childDir: unit(E[0] - S[0], E[1] - S[1]), range: rangeOf('shoulder'), cue: sh.cue, prior: sh.prior,
    });
    joints.push({
      name: `elbow_${side}`, kind: 'mesh', bone: lo, parentPart: armName, childPart: armName, x: E[0], y: E[1],
      width: al.bendWidth * m.s, childInFront: false, childDir: unit(W[0] - E[0], W[1] - E[1]), range: rangeOf('elbow'), cue: el.cue, prior: el.prior,
    });
    ik.push({ name: `arm_${side}`, bones: [up, lo], end: handName, bend: -1 });

    const hand = a.parts.get(handName), hd = a.hand[side];
    if (hand && hd && wr) {
      // 손목 그루터기가 아래팔을 이어 가도록 돌린다.
      const fore = unit(p.ux, p.uy);
      const rot = angleOf(fore[0], fore[1]) - angleOf(hd.dir[0], hd.dir[1]);
      const hm = xfAbout(wr.child, W, sc(handName), rot);
      xf.set(handName, hm); pieces.set(handName, hand.piece);
      const g = xfApply(hm, hd.grip[0], hd.grip[1]);
      bones.push({ name: handName, parent: lo, x: W[0], y: W[1], angle: angleOf(g[0] - W[0], g[1] - W[1]), len: Math.max(6, Math.hypot(g[0] - W[0], g[1] - W[1])) });
      limits[handName] = rangeOf('wrist');
      joints.push({
        name: `wrist_${side}`, kind: 'rigid', bone: handName, parentPart: armName, childPart: handName, x: W[0], y: W[1],
        width: Math.min(hd.wristWidth * hm.s, al.distalWidth * m.s), childInFront: true, childDir: unit(g[0] - W[0], g[1] - W[1]), parentDir: unit(E[0] - W[0], E[1] - W[1]),
        range: rangeOf('wrist'), widths: { parent: al.distalWidth * m.s, child: hd.wristWidth * hm.s }, cue: wr.cue, prior: wr.prior,
      });
    } else {
      // 손이 없으면 끝 뼈만 둔다.
      bones.push({ name: handName, parent: lo, x: W[0], y: W[1], angle: angleOf(W[0] - E[0], W[1] - E[1]), len: 10 });
    }
  }

  // 다리.
  const soleY: Partial<Record<Side, number>> = {};
  const ankleX: number[] = [];
  for (const side of SIDES) {
    const legName = `leg_${side}`;
    const leg = a.parts.get(legName), ll = a.leg[side], hp = choice.hip[side], kn = choice.knee[side], an = choice.ankle[side];
    if (!leg || !ll || !hp || !kn || !an || !ll.foot) continue;
    const m = xfAbout(hp.child, hp.parent, sc(legName));
    xf.set(legName, m); pieces.set(legName, leg.piece);
    const H = hp.parent, K = xfApply(m, kn.x, kn.y), A = xfApply(m, an.x, an.y);
    const toe = xfApply(m, ll.foot.toe[0], ll.foot.toe[1]);
    const up = `leg_${side}_up`, lo = `leg_${side}_lo`, ft = `foot_${side}`;
    bones.push({ name: up, parent: 'hip', x: H[0], y: H[1], angle: angleOf(K[0] - H[0], K[1] - H[1]), len: Math.hypot(K[0] - H[0], K[1] - H[1]) });
    const chain = pushBend(up, 'kn', lo, K[0], K[1], angleOf(A[0] - K[0], A[1] - K[1]), Math.hypot(A[0] - K[0], A[1] - K[1]));
    bones.push({ name: ft, parent: lo, x: A[0], y: A[1], angle: angleOf(toe[0] - A[0], toe[1] - A[1]), len: Math.hypot(toe[0] - A[0], toe[1] - A[1]) });
    limits[up] = rangeOf('hip'); limits[lo] = rangeOf('knee'); limits[ft] = rangeOf('ankle');
    const p = ll.profile;
    const bk = Math.max(MIN_CELL, ll.bendWidth * choice.blend.knee), ba = Math.max(MIN_CELL, ll.distalWidth * choice.blend.ankle);
    meshFrame.set(legName, { ox: p.cx, oy: p.cy, ux: p.ux, uy: p.uy, tmin: p.tmin, cell: Math.max(MIN_CELL, ll.topWidth / 6) });
    const knee = bendZone(chain, kn.t, bk);
    weightsFor.set(legName, (t) => {
      const wa = smoothstep((t - (an.t - ba)) / (2 * ba));
      return knee(t).flatMap(([b, w]): Array<[string, number]> => (b === lo ? [[lo, w * (1 - wa)], [ft, w * wa]] : [[b, w]]));
    });
    joints.push({
      name: `hip_${side}`, kind: 'rigid', bone: up, parentPart: 'torso', childPart: legName, x: H[0], y: H[1],
      width: ll.topWidth * m.s, childInFront: false, childDir: unit(K[0] - H[0], K[1] - H[1]), range: rangeOf('hip'), cue: hp.cue, prior: hp.prior,
    });
    joints.push({ name: `knee_${side}`, kind: 'mesh', bone: lo, parentPart: legName, childPart: legName, x: K[0], y: K[1], width: ll.bendWidth * m.s, childInFront: false, childDir: unit(A[0] - K[0], A[1] - K[1]), range: rangeOf('knee'), cue: kn.cue, prior: kn.prior });
    joints.push({ name: `ankle_${side}`, kind: 'mesh', bone: ft, parentPart: legName, childPart: legName, x: A[0], y: A[1], width: ll.distalWidth * m.s, childInFront: false, childDir: unit(toe[0] - A[0], toe[1] - A[1]), range: rangeOf('ankle'), cue: an.cue, prior: an.prior });
    ik.push({ name: `leg_${side}`, bones: [up, lo], end: ft, bend: 1 });
    soleY[side] = xfApply(m, 0, ll.foot.soleY)[1];
    ankleX.push(A[0]);
  }

  // 소켓이 없는 파츠.
  const unplaced: string[] = [];
  const pendingPl = placements.filter(p => a.parts.has(p.part));
  let guard = 0;
  while (pendingPl.length && guard++ < 40) {
    const k = pendingPl.findIndex(p => xf.has(p.anchor));
    if (k < 0) break;
    const pl = pendingPl.splice(k, 1)[0];
    const piece = a.parts.get(pl.part)!.piece;
    let m: Xf;
    if (pl.mode === 'held' && pl.grip) {
      const side = pl.anchor.endsWith('_L') ? 'L' : 'R';
      const hd = a.hand[side], hm = xf.get(pl.anchor)!;
      const g = hd ? xfApply(hm, hd.grip[0], hd.grip[1]) : xfApply(hm, a.parts.get(pl.anchor)!.piece.cx, a.parts.get(pl.anchor)!.piece.cy);
      m = xfAbout(pl.grip, g, pl.scale, pl.rot);
    } else {
      const r = pl.rot * Math.PI / 180;
      m = xfCompose(xf.get(pl.anchor)!, { s: pl.scale, cos: Math.cos(r), sin: Math.sin(r), tx: pl.tx, ty: pl.ty });
    }
    xf.set(pl.part, m); pieces.set(pl.part, piece);
    if (!bones.find(b => b.name === pl.bone)) notes.push({ code: 'PLACEMENT_BONE_MISSING', message: `${pl.part}를 붙일 뼈 ${pl.bone}가 없어 가슴 뼈에 붙였어요.` });
  }
  for (const p of pendingPl) unplaced.push(p.part);
  for (const [n, info] of a.parts) if (!xf.has(n) && !a.shared.has(n) && !unplaced.includes(n) && info.named.name === n && !(n === 'head_torso' && xf.has('torso'))) unplaced.push(n);

  // 원점: 두 발 사이, 바닥.
  const soles = Object.values(soleY) as number[];
  const ground = soles.length ? Math.max(...soles) : Math.max(...[...xf.entries()].map(([n, m]) => { const b = pieces.get(n)!.box; return xfApply(m, b.x, b.y + b.h)[1]; }));
  const ox = ankleX.length ? ankleX.reduce((s, v) => s + v, 0) / ankleX.length : pelvis[0];
  const shift = (x: number, y: number): [number, number] => [x - ox, y - ground];
  bones[0] = { name: 'root', parent: null, x: ox, y: ground, angle: 0, len: 40 };
  for (const b of bones) { const [x, y] = shift(b.x, b.y); b.x = x; b.y = y; }
  for (const j of joints) { const [x, y] = shift(j.x, j.y); j.x = x; j.y = y; }
  for (const [n, m] of xf) xf.set(n, { ...m, tx: m.tx - ox, ty: m.ty - ground });
  const solesShifted: Partial<Record<Side, number>> = {};
  for (const side of SIDES) if (soleY[side] !== undefined) solesShifted[side] = soleY[side]! - ground;

  // 메시와 웨이트.
  const boneIndex = new Map(bones.map((b, i) => [b.name, i]));
  const parts: RigPart[] = [];
  const bounds = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
  const placementOf = new Map(placements.map(p => [p.part, p]));
  const triFill = new Map<string, number[]>();
  for (const [n, m] of xf) {
    const piece = pieces.get(n)!;
    const fr = meshFrame.get(n) ?? { ox: piece.cx, oy: piece.cy, ux: 0, uy: 1, tmin: 0, cell: Math.max(MIN_CELL, Math.max(piece.box.w, piece.box.h) / 5) };
    const g: GridMesh = gridMesh(piece, fr, fr.cell);
    triFill.set(n, g.fill);
    const wf = weightsFor.get(n);
    const single = boneFor(n, placementOf, boneIndex);
    const vertices: number[] = [], weights: number[][] = [];
    for (let i = 0; i < g.vertices.length; i += 2) {
      const [x, y] = xfApply(m, g.vertices[i], g.vertices[i + 1]);
      vertices.push(Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000);
      if (x < bounds.x0) bounds.x0 = x; if (x > bounds.x1) bounds.x1 = x; if (y < bounds.y0) bounds.y0 = y; if (y > bounds.y1) bounds.y1 = y;
      if (wf) {
        const list = wf(g.ts[i] - fr.tmin, g.ts[i + 1], x, y).filter(([, w]) => w > 0.001);
        const sum = list.reduce((s, [, w]) => s + w, 0) || 1;
        const flat: number[] = [];
        for (const [bn, w] of list) flat.push(boneIndex.get(bn)!, Math.round((w / sum) * 10000) / 10000);
        // 반올림 오차를 첫 항에 몰아 합을 1로 맞춘다.
        let s2 = 0; for (let k = 1; k < flat.length; k += 2) s2 += flat[k];
        flat[1] = Math.round((flat[1] + 1 - s2) * 10000) / 10000;
        weights.push(flat);
      } else weights.push([single, 1]);
    }
    const mainBone = wf ? bones[weights[0][0]].name : bones[single].name;
    parts.push({
      name: n, image: `../../parts/${a.shared.get(n) ?? a.parts.get(n)?.named.name ?? n}.png`, size: [piece.box.w, piece.box.h], bone: mainBone,
      vertices, uvs: g.uvs.map(v => Math.round(v * 1000) / 1000), triangles: g.triangles, weights,
      place: [m.s * m.cos, m.s * m.sin, -m.s * m.sin, m.s * m.cos, ...xfApply(m, piece.box.x, piece.box.y)].map(v => Math.round(v * 1e6) / 1e6) as [number, number, number, number, number, number],
    });
  }
  const names = parts.map(p => p.name);
  const rig: Rig = {
    format: 'madirig-rig-1', name, facing: 'right', unit: 'px',
    bounds: { x0: Math.floor(bounds.x0), y0: Math.floor(bounds.y0), x1: Math.ceil(bounds.x1), y1: Math.ceil(bounds.y1) },
    bones: bonesFromWorld(bones), slots: slotOrder(names, placements), parts, ik, limits,
    joints: joints.map(j => ({ name: j.name, bone: j.bone, x: r2(j.x), y: r2(j.y), kind: j.kind, parentPart: j.parentPart, childPart: j.childPart, width: r2(j.width) } as RigJoint)),
  };
  return { rig, xf, pieces, joints, soles: solesShifted, notes, unplaced, triFill };
}

function boneFor(part: string, placements: Map<string, Placement>, boneIndex: Map<string, number>): number {
  const pl = placements.get(part);
  if (pl && boneIndex.has(pl.bone)) return boneIndex.get(pl.bone)!;
  if (part === 'head') return boneIndex.get('head') ?? boneIndex.get('chest')!;
  if (/^hand_/.test(part)) return boneIndex.get(part) ?? boneIndex.get('chest')!;
  return boneIndex.get('chest') ?? 0;
}

const r2 = (v: number): number => Math.round(v * 100) / 100;
