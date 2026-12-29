// 관절 후보를 검수하고, 떨어지는 관절은 값을 바꿔 다시 시도하고, 서로 다른 좋은 안 3개를 고른다. 파일 입출력 없음.
import { Lab, luma, rgbToLab } from '../core/color.js';
import { Raster } from '../core/raster.js';
import { isSkin, profileCoords, profilePoint, Profile } from '../core/measure.js';
import type { PartPiece } from '../core/split.js';
import { Analysis, JointPick, BendPick, RigChoice, Placement, Built, Side, SIDES, JOINT_RANGE, jointOptions, defaultChoice, assemble, xfApply, Xf } from '../core/assemble.js';
import { RigPlayer } from '../player/rig.js';
import { iGa } from '../core/ko.js';
import { checkRigidJoint, inspectRigid, itemLine, settle, JointReport, RefAt, RigidInput } from './checks.js';
import { refSkinDelta } from './seamcolor.js';
import { measureStep, StepResult } from './seam.js';
import { BendResult, measureBend, bendLines, pivotLine, drawnShare, safeRange, sweep, flippedAt } from './meshcheck.js';
import { restLine } from './restcheck.js';
import { contactLines } from './contact.js';
import { SheetKey, acrossLines, fringeLines } from './edgeline.js';
import { LIKE_LIMIT, evenAnkles, feetCheck, postureCheck, ratioCheck, similarity, symmetryCheck } from './bodycheck.js';
import { type BodySize, type BodyType, bodySizeChecks, withProportion } from './bodysize.js';
import type { HandKind } from '../core/handkind.js';
import { type Spot, type Spots, limbSpots, nearSpot, spotChecks, spotFor, spotGaps, withSpot, wristSpots } from './refplace.js';
import { integrityLines } from '../core/integrity.js';
import { CheckLine, Grade, Judged, Limit, Verdict, checkLine, judge, verdictRank } from '../core/verdict.js';
import { unitsPerScreenPx, toScreenPx } from '../core/screen.js';
import { BendCost, DISTINCT_PX, Shape, Shortage, WANTED, costFree, pickDistinct, searchBend, separationPx, shortage, shownScore } from './candidates.js';
import { scaleLines } from '../core/received.js';

/** 기준 그림에서 손을 찾았다고 믿는 맞춤 점수 (임시. 가히리 18벌에서 이 위로 맞춘 손은 모두 제자리였다). */
export const HAND_REF_SCORE = 0.6;
/** 두 손의 배율이 이보다 더 다르면 기준 그림에서 손이 아닌 것을 찾은 것으로 본다. 기준표 가9의 배율 한계와 같은 값. */
export const HAND_PAIR_RATIO = 1.11;
/** 기준 그림에서 배율을 찾는 마지막 걸음이 4.5%라서, 한 걸음까지는 잰 오차다 (같은 크기로 그린 인형의 다리도 0.955배로 재질 때가 있다). 이보다 작은 차이면 손을 그려진 그대로 둔다. */
export const HAND_REF_STEP = 0.05;
/** 파츠의 한쪽 끝에서 살색인 몫. dir은 그 끝을 향하는 방향, 끝에서 폭의 0.35배까지를 본다. 가장 바깥은 선이라 뺀다. */
export function endSkin(p: PartPiece, dir: [number, number], width: number, ref: Lab): number {
  const { w, h, data } = p.image, at = (x: number, y: number): number => x * dir[0] + y * dir[1]; let top = -Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] >= 128) top = Math.max(top, at(x, y));
  let n = 0, skin = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4, d = top - at(x, y); if (data[o + 3] < 255 || d < width * 0.06 || d > width * 0.35) continue; if (luma(data[o], data[o + 1], data[o + 2]) < 70) continue; n++; if (isSkin(rgbToLab(data[o], data[o + 1], data[o + 2]), ref)) skin++; }
  return n ? skin / n : 0;
}

/**
 * 팔 끝의 폭을 잰 자리(끝에서 폭의 0.6배, limbLandmarks의 distalWidth)를 가로지르는 줄의 살색 몫 (외곽선처럼 어두운 점은 뺀다).
 * 소매 끝에 살 그루터기가 조금 나온 팔은 끝(endSkin)은 살색이어도 폭을 잰 자리는 소매라, 손목 폭을 그 폭에 맞추면 손이 커진다.
 */
export function widthSkin(p: PartPiece, profile: Profile, width: number, ref: Lab): number {
  const { data } = p.image, { w, h } = p.box, t0 = Math.max(0, Math.min(profile.L - 1, Math.round(profile.L - 1 - width * 0.6)));
  let n = 0, skin = 0;
  for (let t = Math.max(0, t0 - 2); t <= Math.min(profile.L - 1, t0 + 2); t++) for (let s = profile.lo[t]; s <= profile.hi[t]; s++) {
    const [sx, sy] = profilePoint(profile, t, s), x = Math.floor(sx - p.box.x), y = Math.floor(sy - p.box.y);
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const o = (y * w + x) * 4;
    if (data[o + 3] < 255 || luma(data[o], data[o + 1], data[o + 2]) < 70) continue;
    n++; if (isSkin(rgbToLab(data[o], data[o + 1], data[o + 2]), ref)) skin++;
  }
  return n ? skin / n : 0;
}

/**
 * 기준 그림과 닮음이 이 값보다 낮으면 알림으로 넘기지 않고 보고 답하게 한다 (출처 없는 임시 값이고, 묻기만 정한다).
 * 가히리 시트에서 치마를 몸통이라고 부른 것이 0.12, 이름이 맞는 시트 가운데 가장 낮은 것이 0.39였다.
 */
export const LIKE_ASK = 0.25;

/** high와 low는 팔꿈치와 무릎을 일부러 위나 아래로 옮긴 안이다 (다른 안이 셋이 안 될 때만 만든다). */
export type Preset = 'balanced' | 'tight' | 'cue' | 'high' | 'low';
/** high와 low에서 옮기는 거리 (팔다리 길이 대비). landmarks.ts의 '해부 비율보다 위/아래' 후보와 같은 값. */
const PRESET_MOVE = { high: -0.07, low: 0.07 } as const;
export interface Variant { scale: string; preset: Preset; feet: 'drawn' | 'level' }

export interface Attempt {
  n: number;
  phase: 'candidate' | 'refine' | 'blend' | 'symmetry';
  scale: string;
  joint: string;
  child?: [number, number];
  parent?: [number, number];
  cue: string;
  score: number;
  fails: string[];
  note?: string;
}

/**
 * 크기를 고쳐 다시 받을 파츠. times는 지금 파츠 그림의 몇 배로 받아야 하는지, what은 무엇을 바꿀지:
 * size 전체, length 길이만(폭은 그대로), foot 발만, wrist 손목의 폭만, look 도구가 재지 못해 보고 맞출 것(times 없음).
 */
export interface Redraw { part: string; what: 'size' | 'length' | 'foot' | 'wrist' | 'look' | 'hem' | 'stub'; times?: number; /** look: 편 손이 어른의 비율이 되는 길이. hem: 옷 밑단을 올릴 길이 (음수면 내린다). stub: 손목 쪽에 더 그릴 길이. 지금 그림의 px. */ px?: number; /** 다리의 위쪽에 더 그릴 길이 (px). 있으면 길이를 고루 늘리지 않는다. */ top?: number; /** 기준 그림의 손도 이 배로 고쳐야 한다. */ ref?: number }

export interface GlobalItem {
  key: string;
  label: string;
  value: string;
  pass: boolean;
  /** fail = 합격에 영향, info = 알림만. */
  kind: 'fail' | 'info';
  code?: string;
  detail: string;
  /** 기준표의 번호와 판정. 판정이 없으면 fail은 오류, info는 알림이다. */
  id?: string; grade?: Grade;
  /** 나11: 기준을 넘은 뼈의 이름. 수정 요청서가 떨어진 쌍만 고르는 데 쓴다. */
  over?: string[];
  /** 잰 기준. 하나라도 출처가 없으면 결과 줄이 임시로 적힌다. */
  limits?: Limit[];
  /** 출처 없는 기준. */
  provisional?: true;
  unjudged?: string;
  /** 이 항목을 푸는 곳이 따로 있으면 그곳 (verdict.ts의 settledAt). */
  settledAt?: string;
  /** 어느 부위를 두고 한 말인지 (나13, 나16). */
  where?: string;
  /** 비율 점수 (0..100). 있으면 -4점 대신 종합 점수의 비율 몫(bodysize.ts)에 들어간다. */
  share?: number;
  /** 질문 이름을 묶을 값 (verdict.ts의 same). */
  same?: string;
  /** 다시 받을 것 (수정 요청서). */
  redraw?: Redraw[];
}

export interface SolvedRig {
  variant: Variant;
  choice: RigChoice;
  built: Built;
  joints: JointReport[];
  global: GlobalItem[];
  /** 보여 줄 점수: 불합격은 50점 아래, 아니면 50점 위 (candidates.ts의 shownScore). raw는 누르기 전의 점수. */
  score: number;
  raw: number;
  /** 모든 검사의 결과 줄과, 거기에 답을 맞춰 정한 판정. */
  lines: CheckLine[];
  judged: Judged;
  verdict: Verdict;
  /** 합격 (verdict가 pass). */
  pass: boolean;
  /** 뼈마다 실제로 검사한 각도의 범위. */
  checked: Record<string, [number, number]>;
  /** 이 안이 어떤 안인지 한 줄. */
  summary: string;
  /** 1위 안과 무엇이 다른지 한 줄 (1위 안은 빈 문자열). */
  diff: string;
}

export interface PartsLimit {
  joint: string; code: string; item: string; best: number; limit: number; scale: string; attempts: number;
  /** true면 한 항목이 늘 떨어진 것이 아니라, 항목은 번갈아 떨어졌지만 합격한 자리가 하나도 없었던 경우. best는 고른 자리의 값. */
  mixed?: boolean;
}

export interface SolveOptions {
  analysis: Analysis;
  skin: Lab | null;
  placements: Placement[];
  /** 배율 묶음: 이름 → 파츠별 배율. 'sheet'는 꼭 있어야 한다. */
  scaleSets: Record<string, Record<string, number>>;
  scaleNotes: Record<string, string>;
  name: string;
  /** 관절 하나에 쓰는 재시도 한도. */
  maxRefine: number;
  /** 관절 검수 캐시를 파일로 남길 때 쓰는 입력 지문. */
  cacheSeed?: string;
  jointCache?: Record<string, JointReport>;
  /** 눈 확인에서 나온 문제와 남은 질문 수. */
  eye: { pending: number; failed: string[] };
  /** 붙일 곳을 믿을 만큼 가리지 못했는데 답도 없는 소품들 (한 줄 설명). 하나라도 있으면 합격으로 치지 않는다. */
  attachOpen?: string[];
  /** 답을 받지 못한 이름 (확신이 낮은 몸 파츠, 이름 없는 소품). --no-ask로 끝까지 가도 하나라도 있으면 합격으로 치지 않는다. */
  namesOpen?: string[];
  /** 사전 검수에서 경고로 남아 눈으로 보고 답해야 하는 것들 (기준표의 번호와 한 줄 설명). 하나라도 있으면 합격으로 치지 않는다. */
  reviewOpen?: Array<{ id: string; why: string }>;
  /** 답 파일이 일부러 리그에서 뺀 소품 (attach가 none). 이 밖의 소품이 리그에 들어가지 못했으면 합격으로 치지 않는다. */
  dropped?: string[];
  /** 소품마다, 기준 그림에서 몸과 이어져 있는지 (contact.ts). 떨어져 그려진 소품은 떠 있어도 묻지 않는다. */
  joinedProps?: Record<string, boolean>;
  /** 기준 그림에서 찾은 파츠의 배율 (몸통을 1로 보고)과 맞춤 점수. 손 크기를 정할 때 쓴다. */
  refScales?: Record<string, { score: number; scale: number }>;
  /** 손 인식 모델이 찾은 손의 길이 (손목에서 가운뎃손가락 끝, 시트 px). 못 알아본 손은 없다. */
  handLengths?: Record<string, number>;
  /** 기준 그림에서 재서 이미 정한 배율의 파츠 (가9). 손목 폭에 맞춘다고 다시 바꾸지 않는다. */
  fixedScales?: string[];
  /** 보고 답한 것 (answers.json의 checks). */
  answers?: Record<string, string | undefined>;
  /** 입력 그림의 지문. 그림이 바뀌면 앞서 보고 한 답은 쓰지 않는다. */
  seal?: string;
  /** 기준 그림에서 잰 파츠 중심 (몸통 시트 좌표). 닮음 검사에 쓴다. */
  refCentres?: Record<string, [number, number]>;
  /** 기준 그림에서 이름을 견줄 근거를 하나도 얻지 못했다. */
  refUnseen?: boolean;
  /** 손 좌우를 사람이 직접 확인해 준 값(--human-hand)으로 통과했다. 점수에 상한을 둔다. */
  humanHand?: boolean;
  /** 체형 종류 (--body). 없으면 등신으로 자동 판정한다. */
  body?: BodyType;
  /** 손 종류 (--hand-kind). glove·mech면 종류별 손 크기 상한을 쓴다. */
  handKind?: HandKind;
  /** 기준 그림과, 거기서 찾은 파츠의 변환(시트 → 기준 그림)과 맞은 점수. 색과 관절점을 견준다. */
  refView?: { ref: Raster; found: Record<string, Xf>; score: Record<string, number> };
  /** 시트에서 지운 배경색 (가10). 없으면 모르는 것으로 친다. */
  sheetKey?: SheetKey;
  progress?: (msg: string) => void;
  /** 받은 그림을 본 결과 줄 (가1, 2, 3, 5, 7). 어느 안에나 똑같이 들어간다. */
  received?: CheckLine[];
}

export interface SolveResult {
  rigs: SolvedRig[];
  considered: number;
  attempts: Attempt[];
  partsLimits: PartsLimit[];
  /** 서로 다른 합격 안이 셋보다 적은 까닭. 셋이면 null. */
  shortage: Shortage | null;
}

/** 마지막 촘촘한 검사를 돌릴 안의 수의 한도 (시간 한도. 판정과 상관없다). */
const FINAL_CHECKS = 9;

const lenOf = (rig: Built['rig']) => (b: string): number => rig.bones.find(x => x.name === b)?.len ?? 0;

interface Evaluated { pick: JointPick; report: JointReport }

/**
 * 점수가 같은 후보끼리의 순서를 후보 내용으로 고정한다.
 * 같은 입력에서 실행마다 다른 안이 골라지지 않게, 동점일 때의 순서를 입력 순서에만 맡기지 않는다.
 */
export const pickTie = (a: Evaluated, b: Evaluated): number => {
  const ka = JSON.stringify(a.pick), kb = JSON.stringify(b.pick);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
};
const byScore = (a: Evaluated, b: Evaluated): number => (b.report.searchScore ?? b.report.score) - (a.report.searchScore ?? a.report.score) || pickTie(a, b);

/** 기준 그림에서 찾은 파츠를 색과 관절점을 견주는 데 써도 될 만큼 맞은 점수 (잠정). */
const REF_SURE = 0.6;
/** 손목의 윤곽선을 이으려고 손을 돌려 보는 각도 (도). */
const HAND_TURN = [1.5, -1.5, 3, -3, 4.5, -4.5, 6, -6, 8, -8];
/** 손목의 윤곽선을 이으려고 손 크기를 바꿔 보는 배율. 적게 바꾸는 것부터 본다. */
const HAND_NUDGE = [1, 0.98, 1.02, 0.96, 1.04, 0.94, 1.06];
/** 관절마다 촘촘히 재 볼 후보 수. */
const LOOK_AT = 3;
/** 구멍이나 접힘 때문에 범위를 줄이더라도 이만큼은 돌 수 있어야 한다. 못 돌면 줄이지 않고 오류로 남긴다 (줄이기 전 검사가 보던 범위). */
export const KEEP_RANGE: Record<string, [number, number]> = { neck: [-18, 18], shoulder: [-100, 45], elbow: [-110, 0], wrist: [-35, 35], hip: [-60, 35], knee: [0, 100], ankle: [-25, 25], waist: [-5, 10] };
/** 접히는 각도에서 이만큼 앞까지만 쓰게 한다 (도). 검사한 간격(5도)보다 좁혀서 사이에 접히는 각도가 숨지 않게 한다. */
const FOLD_MARGIN = 5;

/** 접히는 관절의 범위를 접히기 전까지로 줄인다. 꼭 있어야 하는 만큼(KEEP_RANGE)도 남지 않으면 줄이지 않고 null (오류로 남는다). */
export function cutRange(kind: string, range: [number, number], m: BendResult): { range: [number, number]; note: string } | null {
  const want = safeRange(range, m, FOLD_MARGIN), keep = KEEP_RANGE[kind];
  return m.folded && want[0] <= keep[0] && want[1] >= keep[1] ? { range: want, note: ` (${Math.round(range[0])}도에서 ${Math.round(range[1])}도이던 범위를 접히기 전까지로 줄였어요)` } : null;
}

/** 웨이트가 섞이는 폭의 후보 (관절 폭 대비 반폭). 좁은 것부터 본다. */
const BLENDS = { elbow: [0.55, 0.62, 0.7, 0.78, 0.85, 0.92, 1, 1.15, 1.3], knee: [0.55, 0.62, 0.7, 0.78, 0.85, 0.92, 1, 1.15, 1.3], ankle: [0.4, 0.55, 0.7, 0.9] } as const;
/**
 * 웨이트 폭을 고를 때 접히지 않아야 하는 각도. 폭을 140도까지 넓히면 팔이 고무줄처럼 둥글게 휘어서, 여기까지만 버티는 가장 좁은 폭을 쓰고
 * 가동 범위는 접히기 전까지로 둔다 (다9). 앉거나 달릴 때 쓰는 각도다.
 */
const BEND_WANT: Record<string, [number, number]> = { elbow: [-125, 5], knee: [-5, 125] };

/** run의 판정에 꼭 있어야 하는 검사 (기준표의 번호). 다4, 다5, 다7은 목이나 손목이 있을 때만 있다. */
export const RUN_NEEDS = ['가1', '가2', '가3', '가5', '가7', '가8', '가9', '나16', '다1', '다2', '다3', '다6', '다9', '라2', '라3', '라4', '라6', '라7', '라8', '라9', '마1', '마2', '차9'] as const;

/** 고른 관절 자리. */
export function pickOf(c: RigChoice, joint: string): JointPick | undefined {
  const [kind, side] = joint.split('_') as [string, Side | undefined];
  return kind === 'neck' ? c.neck : (c as unknown as Record<string, Partial<Record<Side, JointPick>>>)[kind]?.[side!];
}

/** 다9: 리그가 허용하는 각도가 모두 검사한 각도 안에 있는지. checked가 없으면 판정하지 못한다. */
export function rangeLine(rig: { limits: Record<string, [number, number]>; joints: Array<{ bone: string }> }, checked: Record<string, [number, number]> | undefined): CheckLine {
  const L: Limit = { value: 0, unit: '건', about: '검사하지 않은 각도를 쓰게 하는 관절', source: '정의: 검사하지 않은 각도에서 깨지면 합격이 뜻이 없다' };
  if (!checked) return checkLine({ id: '다9', label: '검사한 각도와 쓰는 각도', grade: 'error', pass: false, unjudged: '어느 각도까지 검사했는지 리그에 적혀 있지 않아요', limits: L, code: 'RANGE_UNCHECKED', text: '재지 못함' });
  const bad = Object.entries(rig.limits).filter(([b, l]) => { const c = checked[b]; return !c || l[0] < c[0] - 1e-6 || l[1] > c[1] + 1e-6; });
  return checkLine({ id: '다9', label: '검사한 각도와 쓰는 각도', grade: 'error', pass: !bad.length, value: bad.length, limits: L, code: 'RANGE_UNCHECKED', text: bad.length ? bad.map(([b, l]) => `${b}은 ${checked[b] ? `${checked[b][0]}도에서 ${checked[b][1]}도까지` : '아무 각도도'} 검사하고 ${l[0]}도에서 ${l[1]}도까지 쓰게 해요`).join(', ') : `뼈 ${Object.keys(rig.limits).length}개 모두 쓰는 각도 전체를 검사했어요` });
}

/** 옆으로 옮겨 두 윤곽선의 어긋남을 가장 작게 하는 거리와, 그래도 남는 어긋남 (리그 좌표). */
export function sideShift(st: StepResult, width: number): { shift: number; left: number } | null {
  if (st.left.atChildEnd === null && st.right.atChildEnd === null) return null;
  const cost = (d: number): number => Math.max(0, st.right.atChildEnd === null ? 0 : st.right.atChildEnd + d, st.right.atParentEnd === null ? 0 : -(st.right.atParentEnd + d), st.left.atChildEnd === null ? 0 : st.left.atChildEnd - d, st.left.atParentEnd === null ? 0 : -(st.left.atParentEnd - d));
  let shift = 0, left = cost(0);
  for (let k = 1; k <= 60; k++) for (const s of [1, -1]) { const d = s * k * width * 0.0025, c = cost(d); if (c < left - 1e-9) { left = c; shift = d; } }
  return { shift, left };
}

const ang = (dx: number, dy: number): number => Math.atan2(dy, dx) * 180 / Math.PI;
const r1 = (v: number): number => Math.round(v * 10) / 10;

export class Solver {
  private attempts: Attempt[] = [];
  private cache = new Map<string, JointReport>();
  private pools = new Map<string, Evaluated[]>(); // `${scaleKey}|${joint}`
  /** 기준 그림에서 찾은 어깨와 고관절의 자리. 못 찾은 관절은 없다. */
  private spots: Spots;
  /** 기준 그림에서 골반에 묶지 않고 또렷이 찾은 다리. */
  private seenLegs: string[];
  constructor(private opt: SolveOptions) {
    this.seenLegs = Object.keys(opt.refCentres ?? {}).filter(n => /^leg_/.test(n));
    this.spots = { ...limbSpots(opt.analysis, opt.refView, this.seenLegs), ...wristSpots(opt.analysis, opt.refView, this.seenLegs) };
    if (opt.jointCache) for (const [k, v] of Object.entries(opt.jointCache)) this.cache.set(k, v);
  }

  private log(a: Omit<Attempt, 'n'>): void { this.attempts.push({ n: this.attempts.length + 1, ...a }); }
  dumpJointCache(): string { return JSON.stringify(Object.fromEntries(this.cache)); }

  /** 붙는 관절의 검수 입력을 만든다. */
  rigidInput(joint: string, pick: JointPick, scale: Record<string, number>): RigidInput | null {
    const a = this.opt.analysis, sc = (n: string): number => scale[n] ?? 1;
    const [kind, side] = joint.split('_') as [string, Side | undefined];
    const torso = a.parts.get('torso'), tl = a.torso;
    if (kind === 'neck') {
      const head = a.parts.get('head'), hl = a.head;
      if (!torso || !tl || !head || !hl) return null;
      return {
        name: joint, parent: torso.piece, parentScale: 1, child: head.piece, childScale: sc('head'), childRot: 0, pick,
        width: Math.min(hl.neckWidth * sc('head'), tl.neckWidth), childInFront: true, childDir: [0, -1], parentDir: [0, 1], range: [...JOINT_RANGE.neck],
        widths: { parent: tl.neckWidth, child: hl.neckWidth * sc('head') }, skipContour: true, skin: this.opt.skin,
      };
    }
    if (!side) return null;
    const arm = a.parts.get(`arm_${side}`), al = a.arm[side];
    if (kind === 'shoulder') {
      if (!torso || !arm || !al) return null;
      return {
        name: joint, parent: torso.piece, parentScale: 1, child: arm.piece, childScale: sc(`arm_${side}`), childRot: 0, pick,
        width: al.topWidth * sc(`arm_${side}`), childInFront: side === 'R', childDir: [al.profile.ux, al.profile.uy], range: [...JOINT_RANGE.shoulder], skin: this.opt.skin,
      };
    }
    if (kind === 'wrist') {
      const hand = a.parts.get(`hand_${side}`), hd = a.hand[side];
      if (!arm || !al || !hand || !hd) return null;
      const rot = ang(al.profile.ux, al.profile.uy) - ang(hd.dir[0], hd.dir[1]);
      const sa = sc(`arm_${side}`), sh = sc(`hand_${side}`);
      return {
        name: joint, parent: arm.piece, parentScale: sa, child: hand.piece, childScale: sh, childRot: rot, pick,
        width: Math.min(hd.wristWidth * sh, al.distalWidth * sa), childInFront: true, childDir: [al.profile.ux, al.profile.uy], parentDir: [-al.profile.ux, -al.profile.uy],
        range: [...JOINT_RANGE.wrist], widths: { parent: al.distalWidth * sa, child: hd.wristWidth * sh }, skipContour: this.sleeve(side), cuff: this.cuffed(side), skin: this.opt.skin,
      };
    }
    if (kind === 'hip') {
      const leg = a.parts.get(`leg_${side}`), ll = a.leg[side];
      if (!torso || !leg || !ll) return null;
      return {
        name: joint, parent: torso.piece, parentScale: 1, child: leg.piece, childScale: sc(`leg_${side}`), childRot: 0, pick,
        width: ll.topWidth * sc(`leg_${side}`), childInFront: false, childDir: [ll.profile.ux, ll.profile.uy], range: [...JOINT_RANGE.hip], skin: this.opt.skin,
      };
    }
    return null;
  }

  private scaleKey(joint: string, scale: Record<string, number>): string {
    const [kind, side] = joint.split('_');
    const names = kind === 'neck' ? ['head'] : kind === 'shoulder' ? [`arm_${side}`] : kind === 'wrist' ? [`arm_${side}`, `hand_${side}`] : [`leg_${side}`];
    return names.map(n => (scale[n] ?? 1).toFixed(4)).join(',');
  }

  private evalRigid(joint: string, pick: JointPick, scale: Record<string, number>, phase: Attempt['phase'], scaleName: string): JointReport | null {
    const key = `${this.opt.cacheSeed ?? ''}|${joint}|${this.scaleKey(joint, scale)}|${pick.child[0].toFixed(1)},${pick.child[1].toFixed(1)}|${pick.parent[0].toFixed(1)},${pick.parent[1].toFixed(1)}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const inp = this.rigidInput(joint, pick, scale);
    if (!inp) return null;
    const rep = checkRigidJoint(inp);
    this.cache.set(key, rep);
    this.log({ phase, scale: scaleName, joint, child: [r1(pick.child[0]), r1(pick.child[1])], parent: [r1(pick.parent[0]), r1(pick.parent[1])], cue: pick.cue, score: rep.searchScore ?? rep.score, fails: rep.fails });
    return rep;
  }

  /** 한 관절의 후보를 모두 검수하고, 합격한 것이 없으면 둘레를 조금씩 옮겨 본다. */
  private pool(joint: string, scale: Record<string, number>, scaleName: string): Evaluated[] {
    const pk = `${this.scaleKey(joint, scale)}|${joint}`;
    const have = this.pools.get(pk);
    if (have) return have;
    const o = jointOptions(this.opt.analysis, scale);
    const [kind, side] = joint.split('_') as [string, Side | undefined];
    const drawn: JointPick[] = kind === 'neck' ? o.neck : ((o as unknown as Record<string, Partial<Record<Side, JointPick[]>>>)[kind]?.[side!] ?? []);
    // 기준 그림에서 자리를 찾은 관절은 거기에 가장 가까운 것만 쓴다. 이음매가 깨끗해도 몸의 비율이 달라지는 자리는 고르지 않는다.
    const spot = kind === 'wrist' ? this.spots[`wrist_${side!}`] : undefined, seated = kind === 'shoulder' || kind === 'hip' ? this.seated(kind, scale, scaleName)[side!] : spot ? this.nearest(joint, drawn, spot, (scale[`hand_${side}`] ?? 1) / (scale[`arm_${side}`] ?? 1), scale, scaleName, this.heightOf(scale) / (scale[`arm_${side}`] ?? 1)) : undefined;
    const out = seated ?? this.poolOf(joint, drawn, scale, scaleName);
    this.pools.set(pk, out);
    return out;
  }

  /**
   * 어깨나 고관절을 기준 그림의 자리에 가장 가깝게 붙이는 후보. 한쪽이라도 거기서 이음매가 깨끗하지 않으면 둘 다 쓰지 않는다: 한쪽만 옮기면 두 어깨나 두 다리의 높이가 달라진다.
   * 못 쓰는 자리로 키를 재면 틈을 화면 크기로 옮기는 값까지 틀리므로, heightOf도 여기서 버린 것은 쓰지 않는다.
   */
  private seated(kind: 'shoulder' | 'hip', scale: Record<string, number>, scaleName: string): Partial<Record<Side, Evaluated[]>> {
    const k = this.seatKey(kind, scale), have = this.seats.get(k); if (have) return have;
    const own = jointOptions(this.opt.analysis, scale)[kind], out: Partial<Record<Side, Evaluated[]>> = {}, h = this.heightOf(scale);
    for (const side of SIDES) {
      const joint = `${kind}_${side}` as const, spot = this.spots[joint], drawn = own[side]; if (!spot || !drawn) continue;
      const near = this.nearest(joint, drawn, spot, scale[`${kind === 'hip' ? 'leg' : 'arm'}_${side}`] ?? 1, scale, scaleName, h);
      if (!near) { this.seats.set(k, {}); return {}; }
      out[side] = near;
    }
    this.seats.set(k, out); return out;
  }
  /** 윤곽에서 나온 후보(drawn)와 기준 그림의 자리(spot)에서 나온 후보 가운데, 이음매가 깨끗하고 그 자리에 가장 가까운 것들. height는 부모 파츠의 px로 잰 키. */
  private nearest(joint: string, drawn: readonly JointPick[], spot: Spot, limb: number, scale: Record<string, number>, scaleName: string, height: number): Evaluated[] | undefined {
    const sound = (e: Evaluated): boolean => !Object.values(this.inspect(joint, e, scale).items).some(i => !i.pass && !i.skipped && i.grade === 'error');
    return nearSpot(this.poolOf(joint, withSpot(drawn, spot, limb), scale, scaleName), spot, limb, height, sound) ?? undefined;
  }
  private seats = new Map<string, Partial<Record<Side, Evaluated[]>>>();
  private seatKey(kind: 'shoulder' | 'hip', scale: Record<string, number>): string { return SIDES.map(s => `${kind}|${this.scaleKey(`${kind}_${s}`, scale)}`).join(); }

  /** 후보를 모두 재고, 깨끗한 것이 없으면 둘레를 조금씩 옮겨 본다. 점수순. */
  private poolOf(joint: string, list: readonly JointPick[], scale: Record<string, number>, scaleName: string): Evaluated[] {
    const kind = joint.split('_')[0], out: Evaluated[] = [];
    // 축점과 소켓은 각자 파츠 상자 근처에 있어야 한다. 한참 밖에 있는 후보는 그림이 아니라 자리 계산이 틀린 것이라, 그대로 고르면 팔이 몸에서 떨어져 조립되고 키까지 부풀어 작게 보인다 (2026-12-28 바질·라우지: 어깨 소켓이 몸통에서 1000px 넘게 밖). 상자를 긴 변의 35%만큼 넓힌 밖의 후보는 버리고, 전부 밖이면 가장자리로 당긴 후보만 남겨 이음매 검사가 판단하게 한다 (잠정).
    const sane = (pick: JointPick): JointPick | null => {
      const inp = this.rigidInput(joint, pick, scale); if (!inp) return pick;
      const near = (p: [number, number], piece: PartPiece): boolean => { const b = piece.box, m = Math.max(b.w, b.h) * 0.35; return p[0] >= b.x - m && p[0] <= b.x + b.w + m && p[1] >= b.y - m && p[1] <= b.y + b.h + m; };
      return near(pick.parent, inp.parent) && near(pick.child, inp.child) ? pick : null;
    };
    const kept = list.map(sane).filter((p): p is JointPick => !!p);
    const picks = kept.length ? kept : list.map(pick => {
      const inp = this.rigidInput(joint, pick, scale); if (!inp) return pick;
      const clampTo = (p: [number, number], piece: PartPiece): [number, number] => { const b = piece.box, m = Math.max(b.w, b.h) * 0.35; return [Math.max(b.x - m, Math.min(b.x + b.w + m, p[0])), Math.max(b.y - m, Math.min(b.y + b.h + m, p[1]))]; };
      return { ...pick, parent: clampTo(pick.parent, inp.parent), child: clampTo(pick.child, inp.child), cue: `${pick.cue} (파츠 밖이라 가장자리로 당김)` };
    });
    for (const pick of picks) { const report = this.evalRigid(joint, pick, scale, 'candidate', scaleName); if (report) out.push({ pick, report }); }
    out.sort(byScore);
    // 목과 손목: 윤곽선이 옆으로 어긋난 후보는 이어지게 옮긴 것으로 바꾼다.
    if (kind === 'neck' || kind === 'wrist') {
      const h = this.heightOf(scale);
      out.forEach((e, i) => {
        const al = this.aligned(joint, e.pick, scale, h);
        if (!al || al.pick === e.pick) return;
        const report = this.evalRigid(joint, al.pick, scale, 'refine', scaleName);
        // 옮겨서 다른 검사가 새로 걸리면 옮기지 않는다.
        if (report && (report.clean || !e.report.clean) && (report.searchScore ?? report.score) > (e.report.searchScore ?? e.report.score) - 6) out[i] = { pick: al.pick, report };
      });
      out.sort(byScore);
    }
    // 재시도: 합격한 후보가 없을 때, 점수가 좋은 두 후보에서 출발해 축점과 소켓을 조금씩 옮긴다.
    if (out.length && !out.some(e => e.report.clean)) {
      let budget = this.opt.maxRefine;
      const starts = out.slice(0, 2);
      for (const st of starts) {
        let cur = st;
        const w = this.rigidInput(joint, st.pick, scale)!.width;
        for (const frac of [0.12, 0.06, 0.03]) {
          let improved = true, stall = 0;
          while (improved && budget > 0 && !cur.report.clean && stall < 3) {
            improved = false;
            let best = cur;
            for (const [who, dx, dy] of [['parent', 1, 0], ['parent', -1, 0], ['parent', 0, 1], ['parent', 0, -1], ['child', 1, 0], ['child', -1, 0], ['child', 0, 1], ['child', 0, -1]] as Array<['parent' | 'child', number, number]>) {
              if (budget-- <= 0) break;
              const d = w * frac;
              const pick: JointPick = {
                child: who === 'child' ? [cur.pick.child[0] + dx * d, cur.pick.child[1] + dy * d] : cur.pick.child,
                parent: who === 'parent' ? [cur.pick.parent[0] + dx * d, cur.pick.parent[1] + dy * d] : cur.pick.parent,
                cue: cur.pick.cue.includes('재시도') ? cur.pick.cue : `${cur.pick.cue} (재시도로 옮김)`, prior: cur.pick.prior * 0.97,
              };
              const report = this.evalRigid(joint, pick, scale, 'refine', scaleName);
              if (report && (report.searchScore ?? report.score) > (best.report.searchScore ?? best.report.score) + 0.05) best = { pick, report };
            }
            if (best !== cur) { cur = best; improved = true; out.push(best); } else stall++;
          }
        }
      }
      out.sort(byScore);
    }
    return out;
  }

  private pickRigid(joint: string, scale: Record<string, number>, scaleName: string, preset: Preset): Evaluated | undefined {
    const pool = this.pool(joint, scale, scaleName);
    if (!pool.length) return undefined;
    const passing = pool.filter(e => e.report.clean);
    const order = !passing.length || (preset !== 'tight' && preset !== 'cue') ? pool
      : preset === 'tight' ? [...passing].sort((a, b) => (b.report.depth ?? 0) - (a.report.depth ?? 0) || byScore(a, b))
      : [...passing].sort((a, b) => b.pick.prior - a.pick.prior || byScore(a, b));
    return this.firstGood(order.slice(0, LOOK_AT).map(e => ({ v: this.inspect(joint, e, scale), e }))).e;
  }

  /** 좌우 한 쌍의 관절은 같은 종류의 자리(같은 단서)를 쓰게 고른다. 그래야 좌우 뼈 길이가 같아진다. */
  private pickPair(kind: string, scale: Record<string, number>, scaleName: string, preset: Preset): Partial<Record<Side, Evaluated>> {
    const pr = this.pool(`${kind}_R`, scale, scaleName), pl = this.pool(`${kind}_L`, scale, scaleName);
    const solo = (side: Side): Evaluated | undefined => this.pickRigid(`${kind}_${side}`, scale, scaleName, preset);
    if (!pr.length || !pl.length) return { R: solo('R'), L: solo('L') };
    const label = (e: Evaluated): string => e.pick.cue.replace(' (재시도로 옮김)', '');
    const key = (e: Evaluated): number => preset !== 'tight' && preset !== 'cue' ? e.report.searchScore ?? e.report.score
      : preset === 'tight' ? (e.report.clean ? 1000 : 0) + (e.report.depth ?? 0) * 100 + (e.report.searchScore ?? e.report.score) / 100
      : (e.report.clean ? 1000 : 0) + e.pick.prior * 100 + (e.report.searchScore ?? e.report.score) / 100;
    const best = (pool: Evaluated[], lb: string): Evaluated | undefined => {
      const list = pool.filter(e => label(e) === lb).sort((a, b) => key(b) - key(a) || pickTie(a, b));
      // 해부 고관절은 점수가 비슷한 clean 후보 가운데 가장 높은 자리(해부 자리에 가까운 쪽)를 쓴다.
      if (kind === 'hip' && lb.includes('해부 고관절') && list[0]?.report.clean) {
        const top = key(list[0]);
        return list.filter(e => e.report.clean && key(e) >= top - 1.5).sort((a, b) => a.pick.parent[1] - b.pick.parent[1])[0] ?? list[0];
      }
      return list[0];
    };
    const pairs: Array<{ v: number; R: Evaluated; L: Evaluated }> = [];
    for (const lb of new Set(pr.map(label))) {
      const r = best(pr, lb), l = best(pl, lb);
      // 긴 옷자락에 가려진 해부 고관절 후보는 이음매 점수가 조금 낮아도 우선한다. 옷자락 기준 자리는 다리 뼈를 짧게 재서 몸 비율을 크게 깎기 때문이다.
      const coat = kind === 'hip' && lb.includes('해부 고관절') && r?.report.clean && l?.report.clean ? 3 + (lb.includes('가려진 허벅지') ? 3 : 0) : 0;
      if (r && l) pairs.push({ v: key(r) + key(l) + coat, R: r, L: l });
    }
    if (!pairs.length) return { R: solo('R'), L: solo('L') };
    pairs.sort((a, b) => b.v - a.v || pickTie(a.R, b.R) || pickTie(a.L, b.L));
    const e = this.firstGood(pairs.slice(0, LOOK_AT).map(q => ({ v: { ...this.inspect(`${kind}_R`, q.R, scale), more: this.inspect(`${kind}_L`, q.L, scale) }, e: q }))).e;
    return { R: e.R, L: e.L };
  }

  /** 앞에 있을수록 좋은 후보들 가운데, 촘촘히 재서 오류와 경고가 가장 적은 첫 후보. */
  private firstGood<T>(list: Array<{ v: JointReport & { more?: JointReport }; e: T }>): { v: JointReport; e: T } {
    const count = (r: JointReport): number => Object.values(r.items).reduce((s, i) => s + (i.pass || i.skipped ? 0 : i.grade === 'error' ? 100 : i.grade === 'info' ? 0 : 1), 0);
    let best = list[0], low = 1e9;
    for (const q of list) { const n = count(q.v) + (q.v.more ? count(q.v.more) : 0); if (n < low) { low = n; best = q; } if (!n) break; }
    return best;
  }

  private heights = new Map<string, number>();
  /** 기본 자세의 키. 자리를 고르기 전에 화면 1px의 크기를 알아야 해서, 배율마다 한 번 어림으로 조립해 잰다. */
  private heightOf(scale: Record<string, number>): number {
    const kinds = (['shoulder', 'hip'] as const).filter(kind => { const s = this.seats.get(this.seatKey(kind, scale)); return !s || SIDES.some(side => s[side]); });
    const k = `${kinds}|${JSON.stringify(Object.entries(scale).sort())}`;
    let h = this.heights.get(k);
    if (h === undefined) {
      const c = defaultChoice(this.opt.analysis); c.scale = { ...scale };
      for (const kind of kinds) for (const side of SIDES) { const sp = this.spots[`${kind}_${side}`], own = c[kind][side]; if (sp && own) c[kind][side] = { ...own, parent: spotFor(sp, own.child, scale[`${kind === 'hip' ? 'leg' : 'arm'}_${side}`] ?? 1) }; }
      h = Math.max(1, -assemble(this.opt.analysis, c, this.opt.placements, this.opt.name).rig.bounds.y0); this.heights.set(k, h);
    }
    return h;
  }

  private fine = new Map<string, JointReport>();
  /** 고른 자리를 화면에서 가장 크게 보일 때의 크기로 다시 잰다. 자리를 고를 때는 성글게, 마지막에는 촘촘히(5도) 본다. */
  private inspect(joint: string, e: Evaluated, scale: Record<string, number>, height = this.heightOf(scale), step = 15): JointReport {
    const inp = this.rigidInput(joint, e.pick, scale);
    if (!inp) return e.report;
    // 키가 0.5% 안에서 같으면 같은 것으로 본다 (화면 1px이 0.005px만큼만 달라진다).
    const h = Math.round(Math.log(height) / 0.005), key = `${joint}|${this.scaleKey(joint, scale)}|${e.pick.child.map(v => v.toFixed(2))}|${e.pick.parent.map(v => v.toFixed(2))}|${h}|${step}`;
    let r = this.fine.get(key);
    if (!r) { r = inspectRigid(e.report, inp, Math.exp(h * 0.005), sweep(inp.range[0], inp.range[1], step), KEEP_RANGE[joint.split('_')[0]], this.refAt(joint, inp)); this.fine.set(key, r); }
    return r;
  }

  /** 기준 그림의 같은 관절에서 잰 색 차이와 관절점 사이. 파츠를 믿을 만큼 찾지 못했으면 null. */
  private refAt(joint: string, inp: RigidInput): RefAt {
    const v = this.opt.refView, [kind, side] = joint.split('_');
    if (!v || !this.opt.skin) return { color: null, apart: null };
    const at = (n: string): Xf | undefined => ((v.score[n] ?? 0) >= REF_SURE ? v.found[n] : undefined);
    const torso = at('torso'), child = at(kind === 'neck' ? 'head' : kind === 'wrist' ? `hand_${side}` : kind === 'hip' ? `leg_${side}` : `arm_${side}`);
    if (!child) return { color: null, apart: null };
    const r = -inp.childRot * Math.PI / 180, turn = (d: [number, number]): [number, number] => [Math.cos(r) * d[0] - Math.sin(r) * d[1], Math.sin(r) * d[0] + Math.cos(r) * d[1]];
    const w = Math.max(4, inp.width) / inp.childScale, cd = turn(inp.childDir), pd: [number, number] = [-cd[0], -cd[1]];
    if (kind === 'neck' || kind === 'wrist') return { color: refSkinDelta({ ref: v.ref, child, ...(kind === 'neck' && torso ? { parent: torso } : {}) }, inp.pick.child, inp.pick.parent, w, cd, kind === 'neck' && torso && inp.parentDir ? inp.parentDir : pd, this.opt.skin) };
    if (!torso) return { apart: null };
    const a = xfApply(torso, inp.pick.parent[0], inp.pick.parent[1]), b = xfApply(child, inp.pick.child[0], inp.pick.child[1]);
    return { apart: Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.max(1e-6, torso.s * inp.width / inp.parentScale) };
  }

  /** 목과 손목: 두 윤곽선이 이어지게 붙는 파츠를 옆으로 옮긴 자리. 옮길 것이 없으면 null. */
  private aligned(joint: string, pick: JointPick, scale: Record<string, number>, height: number): { pick: JointPick; left: number } | null {
    const inp = this.rigidInput(joint, pick, scale);
    if (!inp) return null;
    const st = measureStep(inp, height), best = sideShift(st, inp.width);
    if (!best) return null;
    if (Math.abs(best.shift) < 1e-6) return { pick, left: best.left };
    // 붙는 파츠를 +s 쪽으로 옮기는 것은, 그 파츠의 축점을 반대로 옮기는 것과 같다.
    const r = -inp.childRot * Math.PI / 180, nx = -inp.childDir[1] * -best.shift / inp.childScale, ny = inp.childDir[0] * -best.shift / inp.childScale;
    return { left: best.left, pick: { ...pick, child: [pick.child[0] + Math.cos(r) * nx - Math.sin(r) * ny, pick.child[1] + Math.sin(r) * nx + Math.cos(r) * ny] } };
  }

  private pickBend(list: BendPick[] | undefined, preset: Preset): BendPick | undefined {
    if (!list || !list.length) return undefined;
    if (preset === 'balanced' || preset === 'high' || preset === 'low') return list[0];
    if (preset === 'cue') return list.find(b => /폭|꺾이는|잘록/.test(b.cue)) ?? list[0];
    return list.find(b => b.cue.startsWith('해부 비율') && !/위|아래/.test(b.cue)) ?? list.find(b => b.cue.includes('해부 비율')) ?? list[0];
  }

  /** 한 가지 조합으로 리그를 만들고 검수한다. */
  private compose(v: Variant, scale: Record<string, number>): SolvedRig | null {
    const a = this.opt.analysis;
    const o = jointOptions(a, scale);
    const choice: RigChoice = { shoulder: {}, wrist: {}, hip: {}, elbow: {}, knee: {}, ankle: {}, scale: { ...scale }, blend: { elbow: BLENDS.elbow[0], knee: BLENDS.knee[0], ankle: BLENDS.ankle[0], waist: 0.12 } };
    const rigidPicks = new Map<string, Evaluated>();
    const take = (joint: string): JointPick | undefined => {
      const e = this.pickRigid(joint, scale, v.scale, v.preset);
      if (e) rigidPicks.set(joint, e);
      return e?.pick;
    };
    choice.neck = take('neck');
    for (const kind of ['shoulder', 'wrist', 'hip'] as const) {
      const pair = this.pickPair(kind, scale, v.scale, v.preset);
      for (const side of SIDES) { const e = pair[side]; if (e) { choice[kind][side] = e.pick; rigidPicks.set(`${kind}_${side}`, e); } }
    }
    for (const side of SIDES) {
      const el = this.pickBend(o.elbow[side], v.preset); if (el) choice.elbow[side] = el;
      const kn = this.pickBend(o.knee[side], v.preset); if (kn) choice.knee[side] = kn;
      const an = this.pickBend(o.ankle[side], v.preset); if (an) choice.ankle[side] = an;
    }
    // 무릎의 비율은 발목 자리에서 재므로 발목을 먼저 맞춘다.
    this.levelAnkles(choice, v.scale);
    this.symmetrise(choice, v.scale);
    if (v.preset === 'high' || v.preset === 'low') for (const kind of ['elbow', 'knee'] as const) this.shiftBend(choice, kind, PRESET_MOVE[v.preset], v.preset === 'high' ? '위로 옮긴 안' : '아래로 옮긴 안');

    // 굽는 관절: 쓰는 각도 끝까지 굽혀도 접히지 않는 가장 좁은 폭을 고른다. 넓을수록 관절이 둥글게 퍼진다.
    let built: Built = assemble(a, choice, this.opt.placements, this.opt.name);
    for (const kind of ['ankle', 'elbow', 'knee'] as const) {
      const names = built.joints.filter(j => j.name.startsWith(kind));
      if (!names.length) continue;
      let bestBlend: number = BLENDS[kind][0], bestBad = Infinity;
      for (const f of BLENDS[kind]) {
        const tb = f === choice.blend[kind] ? built : assemble(a, { ...choice, blend: { ...choice.blend, [kind]: f } }, this.opt.placements, this.opt.name);
        // 접히지 않고 굽힐 수 있는 각도가 넓을수록 좋다.
        let bad = 0;
        for (const j of names) { const lost = this.foldLoss(tb, j.name, choice, f); bad += lost; if (lost) this.log({ phase: 'blend', scale: v.scale, joint: j.name, cue: j.cue, score: 0, fails: ['MESH_FOLD'], note: `웨이트가 섞이는 폭 ${f} (관절 폭 대비): 쓰려는 각도보다 ${Math.round(lost)}도 앞에서 접힘` }); }
        if (bad < bestBad - 1e-6) { bestBad = bad; bestBlend = f; }
        if (!bad) break;
      }
      choice.blend[kind] = bestBlend;
      if (kind !== 'ankle') this.moveBends(choice, kind, v.scale);
      built = assemble(a, choice, this.opt.placements, this.opt.name);
    }
    return this.finish(v, choice, built, rigidPicks, 15);
  }

  /** 팔꿈치나 무릎을 좌우 함께 팔다리 길이의 move만큼 옮긴다 (아래가 +). 옮길 자리가 없으면 false. */
  private shiftBend(choice: RigChoice, kind: 'elbow' | 'knee', move: number, note: string): boolean {
    const next = SIDES.flatMap(side => { const s = this.bendSpan(choice, kind, side); return s ? [{ side, ...s, t: s.bend.t + move * (s.t1 - s.t0) }] : []; });
    if (!next.length || next.some(n => n.t <= n.t0 || n.t >= n.t1)) return false;
    for (const n of next) { const [x, y] = profilePoint(n.p, n.t); choice[kind][n.side] = { t: n.t, x, y, cue: `${n.bend.cue} (${note})`, prior: n.bend.prior }; }
    return true;
  }

  private moved = new Map<string, number>();
  /** 팔꿈치와 무릎이 걸렸으면(접힘, 가늘어짐, 겹침, 가운데에서 벗어남) 웨이트 폭만 바꾸지 않고 자리도 옮겨 다시 잰다. 좌우를 함께 옮긴다. */
  private moveBends(choice: RigChoice, kind: 'elbow' | 'knee', scaleName: string): void {
    const limb = kind === 'elbow' ? 'arm' : 'leg';
    const even = this.symmetry(assemble(this.opt.analysis, choice, this.opt.placements, this.opt.name), choice, limb)?.pass !== false;
    const measure = (c: RigChoice): BendCost => {
      const b = assemble(this.opt.analysis, c, this.opt.placements, this.opt.name), cost: BendCost = { errors: 0, warns: 0, lost: 0 };
      // 좌우 길이 차는 옮겨서 고칠 것이 아니라(그림에서 온다) 옮긴 탓에 새로 걸리지 않는지만 본다.
      if (this.lengthRatio(b, c, limb)?.pass === false) cost.warns++;
      if (this.symmetry(b, c, limb)?.pass === false && c !== choice && even) cost.warns++;
      for (const j of b.joints) {
        if (!j.name.startsWith(kind)) continue;
        cost.lost += this.foldLoss(b, j.name, c, c.blend[kind]);
        for (const l of this.meshReport(b, j, {})?.lines ?? []) if (!l.pass && l.grade === 'error') cost.errors++; else if (!l.pass && l.grade !== 'info') cost.warns++;
      }
      return cost;
    };
    const key = [kind, choice.blend[kind], choice.blend.ankle, ...SIDES.map(s => { const p = this.bendSpan(choice, kind, s); return `${choice.scale[`${limb}_${s}`] ?? 1},${p?.bend.t.toFixed(1)},${p?.t0.toFixed(1)},${p?.t1.toFixed(1)}`; })].join('|');
    let move = this.moved.get(key);
    if (move === undefined) {
      const start = measure(choice), say = (c: BendCost): string => `오류 ${c.errors}건, 경고 ${c.warns}건, 접혀서 못 쓰는 각도 ${Math.round(c.lost)}도`;
      const found = costFree(start) ? { move: 0 } : searchBend(start, m => {
        const c: RigChoice = { ...choice, elbow: { ...choice.elbow }, knee: { ...choice.knee } };
        if (!this.shiftBend(c, kind, m, '')) return null;
        const cost = measure(c);
        this.log({ phase: 'refine', scale: scaleName, joint: kind, cue: '굽는 자리 옮김', score: 0, fails: costFree(cost) ? [] : ['BEND_MOVE'], note: `길이의 ${(m * 100).toFixed(0)}%만큼 ${m > 0 ? '아래' : '위'}로 옮겨 다시 잼: ${say(cost)} (옮기기 전 ${say(start)})` });
        return cost;
      }, this.opt.maxRefine);
      move = found.move; this.moved.set(key, move);
    }
    if (move) this.shiftBend(choice, kind, move, '재시도로 옮김');
  }

  /** 고른 자리로 만든 리그를 재고, 구멍이 나거나 접히는 각도 앞까지로 가동 범위를 줄인 뒤, 모든 검사를 줄로 모아 판정한다. */
  private finish(v: Variant, choice: RigChoice, built: Built, picks: Map<string, Evaluated>, step: number): SolvedRig {
    const rig = built.rig, height = Math.max(1, -rig.bounds.y0), checked: Record<string, [number, number]> = {};
    const joints: JointReport[] = [];
    for (const j of built.joints) {
      if (j.kind === 'rigid') {
        const e = picks.get(j.name);
        if (!e) continue;
        const rep = this.inspect(j.name, e, choice.scale, height, step);
        if (rep.fine) { rig.limits[j.bone] = [...rep.fine.range]; checked[j.bone] = [...rep.fine.range]; j.range = [...rep.fine.range]; }
        joints.push(rep);
      } else {
        const rep = this.meshReport(built, j, checked);
        if (rep) joints.push(rep);
      }
    }
    const lines = this.torsoFold(built, checked);
    const global = this.globalChecks(built, choice);
    const wsum = joints.reduce((s, j) => s + (j.kind === 'rigid' ? 1 : 0.6), 0) || 1;
    let score = joints.reduce((s, j) => s + j.score * (j.kind === 'rigid' ? 1 : 0.6), 0) / wsum;
    score = withProportion(score, global);
    // 재지 못한 것(측정 실패)은 그림 문제가 아니라서 감점하지 않는다. 묻기만 한다.
    for (const g of global) if (!g.pass && g.kind === 'fail' && g.share === undefined && !(g.code ?? '').endsWith('_UNMEASURED')) score -= 4;
    const r: SolvedRig = { variant: v, choice, built, joints, global, score: 0, raw: Math.max(0, Math.round(score * 10) / 10), lines: [], judged: judge([]), verdict: 'pass', pass: true, checked, summary: '', diff: '' };
    r.lines = this.allLines(r, lines);
    this.rejudge(r);
    return r;
  }

  private rejudge(r: SolvedRig): void {
    r.judged = judge(r.lines, this.opt.answers, RUN_NEEDS);
    // 빠진 검사도 결과 목록에 보이게 한다.
    for (const l of r.judged.unjudged) if (!r.lines.includes(l)) r.lines.push(l);
    r.verdict = r.judged.verdict; r.pass = r.verdict === 'pass'; r.score = shownScore(r.raw, r.verdict, this.opt.humanHand);
  }

  /** 모든 검사를 결과 줄로 모은다. */
  private allLines(r: SolvedRig, extra: CheckLine[]): CheckLine[] {
    const out: CheckLine[] = [], seal = this.opt.seal ?? '';
    for (const j of r.joints) {
      const where = jointKo(j.joint);
      if (j.lines) { out.push(...j.lines); continue; }
      const pick = pickOf(r.choice, j.joint), about = `${seal}|${this.scaleKey(j.joint, r.choice.scale)}|${pick?.child.map(v => v.toFixed(1)) ?? ''}|${pick?.parent.map(v => v.toFixed(1)) ?? ''}`;
      for (const it of Object.values(j.items)) if (!it.skipped) out.push(itemLine(it, where, about, 'seams.webp'));
    }
    const used = r.built.rig.parts.flatMap(p => (p.place ? [{ name: p.name, scale: Math.hypot(p.place[0], p.place[1]) }] : []));
    out.push(...(this.opt.received ?? []), ...scaleLines(used, -r.built.rig.bounds.y0, seal), ...extra, ...integrityLines(r.built.rig), this.rangeLine(r));
    for (const g of r.global) {
      out.push({ ...checkLine({
        id: g.id ?? g.key, label: g.label, grade: g.grade ?? (g.kind === 'fail' ? 'error' : 'info'), pass: g.pass, text: `${g.value}. ${g.detail}`,
        ...(g.code ? { code: g.code } : {}), ...(g.limits ? { limits: g.limits } : {}), ...(g.unjudged ? { unjudged: g.unjudged } : {}), ...(g.settledAt ? { settledAt: g.settledAt } : {}), ...(g.where ? { where: g.where } : {}), ...(g.same ? { same: g.same } : {}), about: seal, show: 'poses.webp',
      }), ...(g.provisional ? { provisional: true as const } : {}) });
    }
    return out;
  }

  /** 다9: 리그가 허용하는 모든 각도를 실제로 검사했는지. */
  private rangeLine(r: SolvedRig): CheckLine { return rangeLine(r.built.rig, r.checked); }

  private folds = new Map<string, number>();
  /** 이 폭으로 만들었을 때, 쓰려는 각도 가운데 접혀서 못 쓰는 각도 (도). */
  private foldLoss(b: Built, joint: string, choice: RigChoice, f: number): number {
    const j = b.joints.find(q => q.name === joint)!, side = joint.slice(-1) as Side;
    const bend = joint.startsWith('elbow') ? [choice.elbow[side]] : [choice.knee[side], choice.ankle[side]];
    const key = `${joint}|${f}|${choice.blend.ankle}|${(choice.scale[j.childPart] ?? 1).toFixed(4)}|${bend.map(q => `${q?.x.toFixed(1)},${q?.y.toFixed(1)}`)}`;
    let lost = this.folds.get(key);
    if (lost !== undefined) return lost;
    const part = b.rig.parts.find(p => p.name === j.childPart)!, player = new RigPlayer(b.rig), share = drawnShare(part, b.pieces.get(part.name)?.image);
    const first = (dir: -1 | 1): number => {
      const want = BEND_WANT[joint.split('_')[0]] ?? j.range, end = dir < 0 ? want[0] : want[1];
      for (let k = 5; k <= Math.abs(end) + 1e-6; k += 5) { const d = dir * Math.min(k, Math.abs(end)); if (flippedAt(part, player.skin(part, player.world({ rot: { [j.bone]: d } })), share).length) return Math.abs(end) - Math.abs(d) + FOLD_MARGIN; }
      return 0;
    };
    lost = first(-1) + first(1); this.folds.set(key, lost);
    return lost;
  }

  private bends = new Map<string, JointReport>();
  /** 굽는 관절 하나를 쓰는 각도 전체에서 잰다. 접히면 그 앞까지로 범위를 줄이고, 줄인 범위로 다시 잰다. */
  private meshReport(b: Built, j: Built['joints'][number], checked: Record<string, [number, number]>): JointReport | null {
    const part = b.rig.parts.find(p => p.name === j.childPart), kind = j.name.split('_')[0];
    if (!part) return null;
    const img = b.pieces.get(part.name)?.image, share = drawnShare(part, img), player = new RigPlayer(b.rig), px = unitsPerScreenPx(Math.max(1, -b.rig.bounds.y0));
    let range: [number, number] = [...j.range], m = measureBend(b.rig, player, j, range, share, px, img)!;
    const less = cutRange(kind, range, m), cut = less?.note ?? '';
    if (less) {
      range = less.range; b.rig.limits[j.bone] = [...range]; j.range = [...range];
      m = measureBend(b.rig, new RigPlayer(b.rig), j, range, share, px, img)!;
    }
    checked[j.bone] = [...range];
    const about = `${this.opt.seal ?? ''}|${j.x.toFixed(1)},${j.y.toFixed(1)}`, lines = bendLines(kind, m, range, jointKo(j.name), about).map(l => ({ ...l, show: 'bends.webp', ...(cut && l.id === '라2' ? { text: l.text + cut } : {}) }));
    const pv = pivotLine(part, j, img, jointKo(j.name), about); if (pv) lines.push({ ...pv, show: 'bends.webp' });
    const bad = lines.filter(l => !l.pass && l.grade !== 'info');
    const score = 62 + 38 * Math.min(1, j.prior / 0.8) - bad.reduce((s, l) => s + (l.grade === 'error' ? 25 : 8), 0);
    return { joint: j.name, kind: 'mesh', score: Math.max(0, Math.min(100, Math.round(score * 10) / 10)), pass: !bad.some(l => l.grade === 'error'), clean: !bad.length, items: {}, fails: [...new Set(bad.map(l => l.code ?? l.id))], worstAngle: m.foldAngle || m.thinAngle || (Math.abs(range[0]) > Math.abs(range[1]) ? range[0] : range[1]), cue: j.cue, lines };
  }

  /** 몸통도 허리에서 휘는 그림이다. 숙이고 젖히는 범위에서 접히지 않는지 본다. */
  private torsoFold(b: Built, checked: Record<string, [number, number]>): CheckLine[] {
    const part = b.rig.parts.find(p => p.name === 'torso'), out: CheckLine[] = [];
    if (!part) return out;
    const player = new RigPlayer(b.rig), i = player.index.get('chest'), img = b.pieces.get('torso')?.image;
    if (i === undefined) return out;
    const at = player.bonePoint('chest', player.restWorld), xs = part.vertices.filter((_, k) => k % 2 === 0), waist = { bone: 'chest', childPart: 'torso', x: at[0], y: at[1], width: Math.max(...xs) - Math.min(...xs) }, share = drawnShare(part, img), px = unitsPerScreenPx(Math.max(1, -b.rig.bounds.y0));
    let range: [number, number] = [...b.rig.limits.chest];
    let m = measureBend(b.rig, player, waist, range, share, px, img);
    // 팔꿈치와 무릎처럼, 접히면 그 앞까지만 쓰게 한다.
    const less = m && cutRange('waist', range, m);
    if (less) { range = less.range; b.rig.limits.chest = [...range]; m = measureBend(b.rig, new RigPlayer(b.rig), waist, range, share, px, img); }
    if (m) { checked.chest = [...range]; const l = bendLines('waist', m, range, '허리', this.opt.seal ?? '')[0]; out.push({ ...l, text: l.text + (less?.note ?? ''), show: 'poses.webp' }); }
    // 골반 뼈는 몸 전체를 통째로 기울여서 이음매와 메시를 바꾸지 않는다.
    if (b.rig.limits.hip) checked.hip = [...b.rig.limits.hip];
    return out;
  }

  /** 굽는 관절 하나가 놓인 팔다리: 고른 자리와, 위 관절(t0)에서 아래 관절(t1)까지. */
  private bendSpan(choice: RigChoice, kind: 'elbow' | 'knee', side: Side): { bend: BendPick; p: Profile; t0: number; t1: number } | null {
    const a = this.opt.analysis, bend = choice[kind][side], lm = kind === 'elbow' ? a.arm[side] : a.leg[side], prox = kind === 'elbow' ? choice.shoulder[side] : choice.hip[side];
    if (!bend || !lm || !prox) return null;
    const t0 = profileCoords(lm.profile, prox.child[0], prox.child[1])[0], wr = choice.wrist[side];
    const t1 = kind === 'elbow' ? (wr ? profileCoords(lm.profile, wr.parent[0], wr.parent[1])[0] : lm.profile.L - 1) + (a.hand[side]?.stubLength ?? 0) * 0.45 : choice.ankle[side]?.t ?? lm.profile.L * 0.8;
    return { bend, p: lm.profile, t0, t1 };
  }

  /** 좌우 발목을 다리 길이의 같은 비율 자리에 놓는다. 한쪽만 바짓단이나 장화 윗단을 발목으로 잡으면 두 정강이의 길이가 크게 달라진다. */
  private levelAnkles(choice: RigChoice, scaleName: string): void {
    const a = this.opt.analysis, R = a.leg.R, L = a.leg.L, r = choice.ankle.R, l = choice.ankle.L;
    if (!R || !L || !r || !l) return;
    const up = (p: Profile, t: number): number => (p.L - 1 - t) / p.L, spots = (p: Profile, c: Array<{ t?: number; prior: number }>) => c.flatMap(q => (q.t === undefined ? [] : [{ up: up(p, q.t), prior: q.prior }]));
    const h = evenAnkles([{ up: up(R.profile, r.t), prior: r.prior }, { up: up(L.profile, l.t), prior: l.prior }], [spots(R.profile, R.dist), spots(L.profile, L.dist)]);
    if (h === null) return;
    for (const [side, p, old] of [['R', R.profile, r], ['L', L.profile, l]] as Array<[Side, Profile, BendPick]>) {
      if (Math.abs(up(p, old.t) - h) < 1e-6) continue;
      const t = p.L - 1 - h * p.L, [x, y] = profilePoint(p, t);
      choice.ankle[side] = { t, x, y, cue: `${old.cue} (좌우 같은 비율로 맞춤)`, prior: old.prior };
      this.log({ phase: 'symmetry', scale: scaleName, joint: `ankle_${side}`, cue: old.cue, score: 0, fails: [], note: `발목 높이를 다리 길이의 ${(up(p, old.t) * 100).toFixed(1)}%에서 ${(h * 100).toFixed(1)}%로 옮김` });
    }
  }

  /** 좌우의 굽는 자리를 같은 비율로 맞춘다. */
  private symmetrise(choice: RigChoice, scaleName: string): void {
    const frac = (p: Profile, t: number, t0: number, t1: number): number => (t - t0) / Math.max(1, t1 - t0);
    for (const kind of ['elbow', 'knee'] as const) {
      const info: Array<{ side: Side; p: Profile; t0: number; t1: number; f: number; prior: number }> = [];
      for (const side of SIDES) {
        const sp = this.bendSpan(choice, kind, side);
        if (sp) info.push({ side, p: sp.p, t0: sp.t0, t1: sp.t1, f: frac(sp.p, sp.bend.t, sp.t0, sp.t1), prior: sp.bend.prior });
      }
      if (info.length !== 2 || Math.abs(info[0].f - info[1].f) <= 0.03) continue;
      const wsum = info[0].prior + info[1].prior;
      const f = (info[0].f * info[0].prior + info[1].f * info[1].prior) / wsum;
      for (const it of info) {
        const t = it.t0 + f * (it.t1 - it.t0);
        const [x, y] = profilePoint(it.p, t);
        const old = choice[kind][it.side]!;
        choice[kind][it.side] = { t, x, y, cue: `${old.cue} (좌우 같은 비율로 맞춤)`, prior: old.prior };
        this.log({ phase: 'symmetry', scale: scaleName, joint: `${kind}_${it.side}`, cue: old.cue, score: 0, fails: [], note: `굽는 자리를 길이의 ${(it.f * 100).toFixed(0)}%에서 ${(f * 100).toFixed(0)}%로 옮김` });
      }
    }
  }

  /** 리그 전체를 보는 검사들. 하나에 함수 하나씩이다. 자기 검사만 고치면 된다. 해당이 없으면 null을 준다. */
  private globalChecks(built: Built, choice: RigChoice): GlobalItem[] {
    return [this.lengthRatio(built, choice), this.symmetry(built, choice), this.footLevel(built), this.balance(built), this.posture(built), ...bodySizeChecks(this.bodySize(built, choice)), ...this.placeGaps(built), this.handPair(choice), this.likeness(built), this.props(built), this.unnamed(), ...this.gateLooks(), this.eyes()].filter(i => i !== null);
  }

  /** 나10: 위팔과 아래팔, 허벅지와 정강이의 길이 비율. only를 주면 팔이나 다리만 본다. */
  private lengthRatio(built: Built, choice: RigChoice, only?: 'arm' | 'leg'): GlobalItem | null {
    const a = this.opt.analysis, len = lenOf(built.rig);
    const limbs: Array<{ label: string; up: number; lo: number }> = [];
    for (const side of SIDES) {
      const armUp = len(`arm_${side}_up`), armLo = len(`arm_${side}_lo`), legUp = len(`leg_${side}_up`), legLo = len(`leg_${side}_lo`);
      // 손에 그려진 손목 그루터기는 아래팔의 일부다.
      if (armUp && armLo && only !== 'leg') limbs.push({ label: `팔 ${side}`, up: armUp, lo: armLo + (a.hand[side]?.stubLength ?? 0) * 0.45 * (choice.scale[`hand_${side}`] ?? 1) });
      if (legUp && legLo && only !== 'arm') limbs.push({ label: `다리 ${side}`, up: legUp, lo: legLo });
    }
    return ratioCheck(limbs);
  }

  /** 나11: 좌우 같은 뼈의 길이 차. */
  private symmetry(built: Built, choice: RigChoice, only?: 'arm' | 'leg'): GlobalItem | null {
    const a = this.opt.analysis, len = lenOf(built.rig);
    const drawn = (kind: 'arm' | 'leg'): number => {
      const r = (a[kind].R?.profile.L ?? 0) * (choice.scale[`${kind}_R`] ?? 1), l = (a[kind].L?.profile.L ?? 0) * (choice.scale[`${kind}_L`] ?? 1);
      return r && l ? Math.abs(r - l) / Math.max(r, l) : 0;
    };
    const pairs = ([['arm', 'up', '위팔'], ['arm', 'lo', '아래팔'], ['leg', 'up', '허벅지'], ['leg', 'lo', '정강이']] as const).filter(([kind]) => !only || kind === only)
      .map(([kind, seg, label]) => ({ label, r: len(`${kind}_R_${seg}`), l: len(`${kind}_L_${seg}`), drawn: drawn(kind) }));
    return symmetryCheck(pairs.filter(p => p.r && p.l));
  }

  /** 나12: 두 발의 높이 차. */
  private footLevel(built: Built): GlobalItem | null {
    const len = lenOf(built.rig), sR = built.soles.R, sL = built.soles.L;
    const leg = (len('leg_R_up') + len('leg_R_lo')) || (len('leg_L_up') + len('leg_L_lo'));
    return sR !== undefined && sL !== undefined && leg ? feetCheck(sR, sL, leg) : null;
  }

  /** 나19: 기본 자세 몸통 기울기와 목 높이. 대기 클립이 얹히기 전 자세를 본다. */
  private posture(built: Built): GlobalItem | null {
    const j = (n: string) => built.joints.find(x => x.name === n), hips = SIDES.map(s => j(`hip_${s}`)).filter(Boolean), shs = SIDES.map(s => j(`shoulder_${s}`)).filter(Boolean);
    // 합본은 목 관절이 따로 없어 선언한 목 경계 자리를 목으로 본다.
    const ht = this.opt.analysis.headTorso, txf = built.xf.get('torso');
    const neck = j('neck') ?? (ht && txf ? (() => { const [x, y] = xfApply(txf, ...ht.neck); return { x, y }; })() : undefined);
    const H = -built.rig.bounds.y0;
    if (!neck || !hips.length || !shs.length || H <= 0) return null;
    const hipX = hips.reduce((a, x) => a + x!.x, 0) / hips.length, hipY = hips.reduce((a, x) => a + x!.y, 0) / hips.length;
    const lean = Math.atan2(neck.x - hipX, hipY - neck.y) * 180 / Math.PI;
    const neckH = (Math.min(...shs.map(x => x!.y)) - neck.y) / H;
    const small = this.opt.body !== undefined && this.opt.body !== 'teen' && this.opt.body !== 'adult';
    return postureCheck(lean, neckH, small);
  }

  /** 아1: 기본 자세에서 무게중심이 두 발 사이에 있는지. */
  private balance(built: Built): GlobalItem | null {
    const a = this.opt.analysis, rig = built.rig;
    let mx = 0, m = 0;
    for (const p of rig.parts) { const piece = built.pieces.get(p.name)!, xf = built.xf.get(p.name)!; const [x] = xfApply(xf, piece.cx, piece.cy); const w = piece.area * xf.s * xf.s; mx += x * w; m += w; }
    const feetX: number[] = [];
    for (const side of SIDES) { const ll = a.leg[side], xf = built.xf.get(`leg_${side}`); if (ll?.foot && xf) { feetX.push(xfApply(xf, ll.foot.heel[0], ll.foot.heel[1])[0], xfApply(xf, ll.foot.toe[0], ll.foot.toe[1])[0]); } }
    if (m && feetX.length) {
      const cx = mx / m, lo = Math.min(...feetX), hi = Math.max(...feetX);
      return ({ key: 'balance', label: '무게중심', value: `발 범위 ${lo.toFixed(0)}~${hi.toFixed(0)}, 중심 ${cx.toFixed(0)}`, pass: cx >= lo && cx <= hi, kind: 'fail', id: '아1', grade: 'warn', code: 'OFF_BALANCE', detail: '기본 자세에서 몸의 무게중심이 두 발 사이에 있어야 해요.' });
    }
    return null;
  }

  /**
   * 가9: 두 손의 크기. 팔찌나 긴 소매 끝에서는 손을 그려진 그대로 두므로, 한 손만 크거나 작게 그린 시트가 아무 말 없이 합격할 수 있다.
   * 자세(주먹, 편 손)에 덜 흔들리는 손목 폭을 리그의 배율로 견준다. 크게 다르면 보고 답하게만 한다.
   */
  private handPair(choice: RigChoice): GlobalItem | null {
    const a = this.opt.analysis;
    if (!a.hand.R || !a.hand.L || a.shared.has('hand_R') || a.shared.has('hand_L')) return null;
    const r = a.hand.R.wristWidth * (choice.scale.hand_R ?? 1), l = a.hand.L.wristWidth * (choice.scale.hand_L ?? 1);
    const d = Math.max(r, l) / Math.max(1e-9, Math.min(r, l));
    if (d <= HAND_PAIR_RATIO) return null;
    return ({ key: 'hands', label: '두 손의 크기', value: `손목 폭이 ${d.toFixed(2)}배 차이 (${r > l ? '앞쪽' : '뒤쪽'} 손이 큼)`, pass: false, kind: 'fail', id: '가9', grade: 'ask', code: 'REVIEW_NEEDED', detail: '한 사람의 두 손은 같은 크기예요. 한 손만 크거나 작게 그려진 것은 아닌지 보고 답해 주세요. 원근이나 손 모양 때문이면 ok예요.' });
  }

  /** 나13, 나16에 넣을 크기들 (리그 좌표). 정수리는 머리 파츠의 꼭대기다: 무기, 모자, 앞머리는 키에 넣지 않는다 (사람의 키도 머리카락을 빼고 잰다). */
  private bodySize(built: Built, choice: RigChoice): BodySize {
    const a = this.opt.analysis, len = lenOf(built.rig), out: BodySize = { hands: [], arms: [], legs: [], feet: [], ...(this.opt.body ? { body: this.opt.body } : {}), ...(this.opt.handKind ? { handKind: this.opt.handKind } : {}) };
    const topOf = (n: string): number[] => { const x = built.xf.get(n), p = built.pieces.get(n); return x && p ? [xfApply(x, p.cx, p.box.y)[1]] : []; };
    const [crown] = topOf('head'), hx = built.xf.get('head');
    if (hx && a.head && crown !== undefined && (built.soles.R ?? built.soles.L) !== undefined) { out.height = -crown; out.head = xfApply(hx, ...a.head.chin)[1] - crown; }
    // 합본: 정수리는 합본 파츠 꼭대기, 머리 높이는 정수리부터 목 경계까지다.
    const [htCrown] = topOf('torso'), txf2 = built.xf.get('torso');
    if (!out.height && a.headTorso && txf2 && htCrown !== undefined && (built.soles.R ?? built.soles.L) !== undefined) { out.height = -htCrown; out.head = xfApply(txf2, ...a.headTorso.neck)[1] - htCrown; }
    out.drawn = SIDES.flatMap(s => [`arm_${s}`, `hand_${s}`]).map(n => ((built.xf.get(n)?.s ?? 0) / (built.xf.get('torso')?.s ?? 1)).toFixed(2)).join(',');
    // 한 장을 양쪽에 같이 쓰는 파츠는 한 번만 본다.
    for (const side of SIDES) {
      const hd = a.hand[side], hm = built.xf.get(`hand_${side}`), ll = a.leg[side], lm = built.xf.get(`leg_${side}`), lo = len(`arm_${side}_lo`), arm = len(`arm_${side}_up`) + lo, leg = len(`leg_${side}_up`) + len(`leg_${side}_lo`);
      if (arm && !a.shared.has(`arm_${side}`)) out.arms.push({ side, len: arm });
      if (leg && !a.shared.has(`leg_${side}`)) out.legs.push({ side, len: leg });
      if (ll?.foot && lm && !a.shared.has(`leg_${side}`)) out.feet.push({ side, len: ll.foot.length * lm.s });
      if (a.shared.has(`hand_${side}`)) continue;
      if (!hd || !hm) { if (arm) (out.bare ??= []).push(side); continue; }
      const px = this.opt.handLengths?.[`hand_${side}`], ref = this.refHand(side, hm.s), skin = !this.sleeve(side), torso = built.xf.get('torso')?.s ?? 1;
      const by = this.opt.fixedScales?.includes(`hand_${side}`) || this.handRef(choice.scale) !== null ? 'ref' as const : skin ? 'wrist' as const : undefined;
      out.hands.push({ side, ...(px ? { length: px * hm.s } : {}), outline: hd.length * hm.s, width: hd.width * hm.s, scale: hm.s / torso, ...(skin && a.arm[side] && hd.wristWidth > 0 ? { wrist: a.arm[side]!.distalWidth * (built.xf.get(`arm_${side}`)?.s ?? torso) / (hd.wristWidth * torso) } : {}), ...(by ? { by } : {}), ...(arm ? { arm } : {}), ...(lo ? { forearm: lo } : {}), ...(ref === null ? {} : { ref }) });
    }
    return out;
  }

  /** 기준 그림에서 또렷이 찾은 손이 지금 리그의 손의 몇 배인지 (몸통이 1). 못 찾았으면 null. */
  private refHand(side: Side, now: number): number | null {
    const m = this.opt.refScales ?? {}, h = m[`hand_${side}`], t = m.torso;
    return h && t && h.score >= HAND_REF_SCORE && t.score >= HAND_REF_SCORE ? h.scale / t.scale / now : null;
  }

  /** 나18: 다리와 옷, 어깨와 팔이 기준 그림과 같은 자리에 같은 길이로 있는지. */
  private placeGaps(built: Built): GlobalItem[] {
    if (!this.opt.refView) return [];
    return spotChecks(spotGaps(this.opt.analysis, built, this.opt.refView, this.seenLegs), partKo);
  }

  /** 나14: 기준 그림에서 찾은 파츠 중심과의 거리. */
  private likeness(built: Built): GlobalItem | null {
    const a = this.opt.analysis;
    if (this.opt.refUnseen) return ({ key: 'reference', label: '기준 그림과 닮음', value: '견주지 못함', pass: false, kind: 'fail', id: '나14', grade: 'ask', provisional: true, code: 'REVIEW_NEEDED', detail: '머리와 다리를 견줄 만큼 또렷이 찾지 못해, 파츠 이름이 맞는지 기준 그림으로 견주지 못했어요. debug/numbered.webp와 결과 그림을 보고 답해 주세요.' });
    if (this.opt.refCentres) {
      const torso = a.parts.get('torso')!;
      const tlen = torso.feats.length;
      const errs: string[] = [], dist: number[] = [];
      const tx = built.xf.get('torso')!;
      const [tcx, tcy] = xfApply(tx, torso.piece.cx, torso.piece.cy);
      for (const [name, c] of Object.entries(this.opt.refCentres)) {
        const xf = built.xf.get(name), piece = built.pieces.get(name);
        if (!xf || !piece || name === 'torso') continue;
        const [x, y] = xfApply(xf, piece.cx, piece.cy);
        const e = Math.hypot((x - tcx) - (c[0] - torso.piece.cx), (y - tcy) - (c[1] - torso.piece.cy)) / tlen;
        errs.push(`${name} ${(e * 100).toFixed(0)}%`); dist.push(e);
      }
      if (dist.length) {
        const sim = similarity(dist);
        const off = sim < LIKE_ASK;
        return ({ key: 'reference', label: '기준 그림과 닮음', value: sim.toFixed(2), pass: sim >= LIKE_LIMIT.value, kind: off ? 'fail' : 'info', id: '나14', limits: [LIKE_LIMIT], ...(off ? { grade: 'ask' as const, code: 'REVIEW_NEEDED' } : {}), detail: `기준 그림에서 찾은 파츠 중심과의 거리 (몸통 길이 대비): ${errs.join(', ')}. ${off ? '아주 많이 달라요. 파츠 이름이 서로 바뀌었을 수 있으니(특히 몸통) debug/numbered.webp와 결과 그림을 보고 답해 주세요.' : '기준 그림은 자세가 달라서 알림만 해요.'}` });
      }
    }
    return null;
  }

  /** 나8: 소품을 붙일 곳. 어림으로 붙였거나 붙이지 못한 소품이 있으면 합격이 아니다. */
  private props(built: Built): GlobalItem | null {
    const open = [...(this.opt.attachOpen ?? [])];
    // 자리 찾기가 놓쳤더라도, 리그에 들어가지 못한 소품이 있으면 여기서 한 번 더 막는다.
    for (const u of built.unplaced) {
      if (this.opt.analysis.parts.get(u)?.named.role !== 'prop' || (this.opt.dropped ?? []).includes(u) || open.some(o => o.startsWith(`${u}:`))) continue;
      open.push(`${u}: 붙일 곳이 없어 리그에 들어가지 못했어요. questions.json의 attach 질문에 적힌 곳 가운데 하나를 answers.json의 attach에 적어 주세요 (none이면 리그에서 빼요).`);
    }
    if (open.length) return ({ key: 'attach', label: '소품을 붙일 곳', value: `확인 안 됨 ${open.length}건`, pass: false, kind: 'fail', id: '나8', grade: 'ask', code: 'ATTACH_UNSURE', settledAt: 'attach', detail: open.join(' / ') });
    return null;
  }

  /** 가5: 답하지 않은 이름 질문. 치마가 몸통으로 붙어도 리깅은 되므로, 이름을 확인하기 전에는 합격이 아니다. */
  private unnamed(): GlobalItem | null {
    const open = this.opt.namesOpen ?? [];
    if (!open.length) return null;
    return ({ key: 'names', label: '파츠 이름', value: `확인 안 됨 ${open.length}건`, pass: false, kind: 'fail', id: '가5', grade: 'ask', code: 'NAMES_UNSURE', settledAt: 'parts', detail: `${open.join(', ')}: debug/numbered.webp를 보고 answers.json의 parts에 번호마다 이름을 적어 주세요. 맞게 붙은 이름도 적어야 확인한 것으로 쳐요.` });
  }

  /** 사전 검수의 경고(나2, 나3): 리깅은 하지만, 그림을 보고 답하기 전에는 합격이 아니다. 답은 저마다 제 질문에 적는다. */
  private gateLooks(): GlobalItem[] {
    return (this.opt.reviewOpen ?? []).map(r => ({ key: 'review', label: '눈으로 확인할 경고', value: '답 없음', pass: false, kind: 'fail', id: r.id, grade: 'warn', code: 'REVIEW_NEEDED', settledAt: 'checks', detail: `${r.why} questions.json의 질문에 답하면 합격을 가릴 수 있어요.` }));
  }

  /** 차9: 사람이나 비서가 눈으로 봤는지. 답하지 않은 질문이 있으면 합격이 아니다. */
  private eyes(): GlobalItem {
    const eye = this.opt.eye;
    if (eye.failed.length) return ({ key: 'eye', label: '눈 확인', value: `문제 ${eye.failed.length}건`, pass: false, kind: 'fail', id: '차9', code: 'EYE_CHECK_FAILED', detail: eye.failed.join(' / ') });
    if (eye.pending) return ({ key: 'eye', label: '눈 확인', value: `확인 안 됨 ${eye.pending}건`, pass: false, kind: 'fail', id: '차9', grade: 'ask', code: 'EYE_CHECK_PENDING', settledAt: 'checks', detail: 'questions.json의 그림을 보고 answers.json의 checks에 답을 적으면 확인됨으로 바뀌어요.' });
    return ({ key: 'eye', label: '눈 확인', value: '문제 없음', pass: true, kind: 'fail', id: '차9', grade: 'ask', detail: '비서가 답한 눈 확인 항목에 문제가 없어요.' });
  }

  /** 두 발 높이를 맞추도록 짧은 쪽 다리 배율을 키운 배율 묶음. 바꿀 것이 없으면 null. */
  private levelScale(base: SolvedRig): Record<string, number> | null {
    const a = this.opt.analysis, scale = base.choice.scale;
    const sR = base.built.soles.R, sL = base.built.soles.L;
    if (sR === undefined || sL === undefined || Math.abs(sR - sL) < 2) return null;
    const short: Side = sR < sL ? 'R' : 'L'; // 발바닥이 더 위에 있는 쪽
    const ll = a.leg[short], hp = base.choice.hip[short];
    if (!ll?.foot || !hp) return null;
    const s0 = scale[`leg_${short}`] ?? 1;
    const drop = (ll.foot.soleY - hp.child[1]) * s0;
    const s1 = s0 * (drop + Math.abs(sR - sL)) / drop;
    if (s1 / s0 > 1.2) return null;
    return { ...scale, [`leg_${short}`]: Math.round(s1 * 10000) / 10000 };
  }

  /**
   * 기준 그림에서 잰 손의 배율. scale은 지금 쓰는 배율 묶음이다. 한 사람의 두 손은 같은 크기라, 둘 다 찾았으면 가운데 값이고 하나만 찾았으면 그 값이다.
   * 잰 배율은 몸통이 1인데, 몸통 하나를 잘못 재면 손까지 틀린다. 그래서 몸통, 머리, 팔다리가 커진 만큼의 가운데 값에 견준다.
   * 못 찾았거나, 두 값이 11% 넘게 달라 엉뚱한 것을 찾은 듯하면 null. 두 손목이 다 맨살이면 폭이 이어지는 쪽이 더 믿을 만해서 역시 null.
   */
  private handRef(scale: Record<string, number>): number | null {
    if (!SIDES.some(s => this.sleeve(s))) return null;
    const m = this.opt.refScales ?? {}, sure = (n: string): number | null => (m[n] && m[n].score >= HAND_REF_SCORE ? m[n].scale : null);
    const seen = SIDES.map(s => sure(`hand_${s}`)).filter((v): v is number => v !== null);
    if (!seen.length || (seen.length === 2 && Math.max(...seen) / Math.min(...seen) > HAND_PAIR_RATIO)) return null;
    const body = ['torso', 'head', 'leg_R', 'leg_L', 'arm_R', 'arm_L'].flatMap(n => { const v = sure(n); return v === null ? [] : [v / (scale[n] ?? 1)]; }).sort((a, b) => a - b), k = body.length >> 1;
    const mid = !body.length ? 1 : body.length % 2 ? body[k] : (body[k - 1] + body[k]) / 2;
    return seen.reduce((s, v) => s + v, 0) / seen.length / mid;
  }

  /**
   * 손 크기를 정한다. 살갗끼리 만나는 손목이면 폭이 같아지게, 소매 끝이면 기준 그림에서 찾은 손의 크기로, 소매 끝이고 손을 못 찾았으면 그려진 그대로.
   * 소매 끝에서 폭을 맞추면 소매가 넓은 만큼 손이 몸보다 커진다. 기준 그림을 따른 손의 폭 차이는 적어만 둔다 (다5는 알림). scaleName이 없으면 기록하지 않는다.
   */
  private fitCoarse(scale: Record<string, number>, scaleName?: string): { out: Record<string, number>; why: Set<string> } {
    const a = this.opt.analysis, out = { ...scale }, why = new Set<string>(), ref = this.handRef(out);
    for (const side of SIDES) {
      const al = a.arm[side], hd = a.hand[side], name = `hand_${side}`;
      if (!al || !hd || a.shared.has(name)) continue;
      if (this.opt.fixedScales?.includes(name)) { why.add('손 크기는 기준 그림에서 잰 대로'); continue; }
      const wp = al.distalWidth * (out[`arm_${side}`] ?? 1), s0 = out[name] ?? 1, wc = hd.wristWidth * s0, off = Math.abs(wp - wc) / Math.max(wp, wc);
      const log = (note: string): void => { if (scaleName) this.log({ phase: 'refine', scale: scaleName, joint: `wrist_${side}`, cue: '손 크기', score: 0, fails: [], note }); };
      let s1 = s0, because = '';
      if (ref !== null) { s1 = Math.abs(ref / s0 - 1) <= HAND_REF_STEP ? s0 : ref; because = `기준 그림의 손이 몸에 견줘 ${ref.toFixed(2)}배라`; why.add(`손 크기는 기준 그림을 따라 ${s1.toFixed(2)}배`); }
      else if (off <= 0.08) continue;
      else if (this.sleeve(side)) { why.add('소매 끝이라 손 크기는 그려진 그대로'); log(`팔 끝(${wp.toFixed(0)}px)과 손목(${wc.toFixed(0)}px)의 폭이 다르지만 소매라서 손 크기를 바꾸지 않음`); continue; }
      else { s1 = Math.max(s0 * 0.75, Math.min(s0 * 1.3, s0 * wp / wc)); because = `손목 폭 ${wc.toFixed(0)}px와 팔 끝 폭 ${wp.toFixed(0)}px가 달라`; why.add(`손 크기는 손목 폭에 맞춰 ${s1.toFixed(2)}배`); }
      if (Math.abs(s1 - s0) >= 0.005) { out[name] = Math.round(s1 * 1000) / 1000; log(`${because} 손 크기를 ${s0.toFixed(2)}배에서 ${s1.toFixed(2)}배로 바꿈`); }
      const left = Math.abs(wp - hd.wristWidth * s1) / Math.max(wp, hd.wristWidth * s1);
      if (ref !== null && left > 0.08) log(`손목과 팔 끝의 폭이 ${(left * 100).toFixed(0)}% 다름 (알림. 기준 그림의 크기를 따라 그대로 둠)`);
    }
    return { out, why };
  }

  /** 손 크기를 정하고, 살갗끼리 만나는 손목이면 윤곽선이 이어지게 조금 더 다듬는다 (재시도에서 바꾸는 값 가운데 하나). */
  private fitWidths(scale: Record<string, number>, scaleName: string): { scale: Record<string, number>; why: string } {
    const a = this.opt.analysis, { out, why } = this.fitCoarse(scale, scaleName), ref = this.handRef(scale);
    // 폭은 비슷해도 화면에서 1px 넘게 어긋날 수 있다. 눈에 띄지 않을 만큼만 손 크기를 바꿔 윤곽선을 잇는다.
    for (const side of SIDES) {
      const n = `hand_${side}`, s0 = out[n] ?? 1, joint = `wrist_${side}`;
      if (!a.arm[side] || !a.hand[side] || a.shared.has(n) || this.opt.fixedScales?.includes(n)) continue;
      const picks = this.pool(joint, out, scaleName).slice(0, LOOK_AT);
      if (!picks.length || !picks[0].report.skin) continue;
      const h = this.heightOf(out), px = unitsPerScreenPx(h);
      let best = 1, low = Infinity;
      for (const f of HAND_NUDGE) {
        // 기준 그림에서 잰 크기에서 5% 넘게 벗어나면서까지 윤곽선을 잇지는 않는다.
        if (f !== 1 && ref !== null && Math.abs(s0 * f / ref - 1) > 0.05) continue;
        const left = Math.min(...picks.map(e => this.aligned(joint, e.pick, { ...out, [n]: s0 * f }, h)?.left ?? Infinity)) / px;
        if (left < low - 0.05) { low = left; best = f; }
        if (low <= 0.5) break;
      }
      if (best === 1 || !Number.isFinite(low)) continue;
      out[n] = Math.round(s0 * best * 1000) / 1000;
      this.log({ phase: 'refine', scale: scaleName, joint, cue: '윤곽선 맞춤', score: 0, fails: [], note: `손목의 윤곽선이 이어지게 손 크기를 ${s0.toFixed(3)}배에서 ${out[n].toFixed(3)}배로 바꿈` });
    }
    // 한 장을 양쪽에 같이 쓰는 손은 원본 쪽 배율을 따른다.
    for (const [alias, src] of a.shared) if (/^hand_/.test(alias) && out[src] !== undefined) out[alias] = out[src];
    return { scale: out, why: [...why].join(', ') };
  }

  private cuffs = new Map<Side, boolean>();
  /** 팔 끝이 옷인지 (소맷부리): 팔 끝이나 팔의 폭을 잰 자리의 절반 넘게가 살색이 아니다. 살색을 찾지 못한 그림은 온통 옷이나 갑옷이라 옷으로 본다. */
  private cuffed(side: Side): boolean {
    const a = this.opt.analysis, arm = a.parts.get(`arm_${side}`), al = a.arm[side], ref = this.opt.skin, had = this.cuffs.get(side);
    if (had !== undefined) return had;
    if (!arm || !al) return false;
    const v = !ref || endSkin(arm.piece, [al.profile.ux, al.profile.uy], al.distalWidth, ref) < 0.5 || widthSkin(arm.piece, al.profile, al.distalWidth, ref) < 0.5;
    this.cuffs.set(side, v); return v;
  }

  /** 손목이 옷에 덮였는지: 팔 끝이 소매이거나 손목 끝이 장갑이다. 그러면 폭과 윤곽을 살갗끼리처럼 맞추지 않는다. */
  private sleeve(side: Side): boolean {
    const a = this.opt.analysis, hand = a.parts.get(`hand_${side}`), hd = a.hand[side], ref = this.opt.skin;
    if (!a.parts.has(`arm_${side}`) || !a.arm[side] || !hand || !hd) return false;
    return this.cuffed(side) || !ref || endSkin(hand.piece, [-hd.dir[0], -hd.dir[1]], hd.wristWidth, ref) < 0.5;
  }

  /**
   * 손을 몇 도 돌려 손목 그루터기의 두 옆선이 아래팔의 옆선과 나란해지게 한다. 손의 방향은 그림의 덩어리에서 어림한 것이라 몇 도씩 어긋나고,
   * 그러면 어디에 붙여도 한쪽 모서리가 튀어나온다. 살갗끼리 만나는 손목에서만, HAND_TURN 안에서만 돌린다.
   */
  private alignHands(): void {
    const a = this.opt.analysis;
    for (const side of SIDES) {
      const hd = a.hand[side], n = `hand_${side}`, joint = `wrist_${side}`; if (!hd || !a.arm[side]) continue;
      const base = this.fitCoarse(this.opt.scaleSets.reference ?? this.opt.scaleSets.sheet ?? {}).out, picks = this.pool(joint, base, '손 방향').slice(0, 4);
      if (!picks.length || !picks[0].report.skin) continue;
      const h = this.heightOf(base), px = unitsPerScreenPx(h), s0 = base[n] ?? 1, dir = [...hd.dir] as [number, number];
      const left = (deg: number): number => {
        const r = deg * Math.PI / 180; a.hand[side] = { ...hd, dir: [dir[0] * Math.cos(r) - dir[1] * Math.sin(r), dir[0] * Math.sin(r) + dir[1] * Math.cos(r)] };
        let low = Infinity; for (const f of [1, 0.96, 1.04]) for (const e of picks) low = Math.min(low, this.aligned(joint, e.pick, { ...base, [n]: s0 * f }, h)?.left ?? Infinity);
        return low / px;
      };
      let best = 0, low = left(0);
      for (const d of HAND_TURN) { if (low <= 0.4) break; const v = left(d); if (v < low - 0.1) { low = v; best = d; } }
      if (!best) { a.hand[side] = hd; continue; }
      left(best); this.log({ phase: 'refine', scale: 'sheet', joint, cue: '손 방향 맞춤', score: 0, fails: [], note: `손목의 윤곽선이 이어지게 손을 ${best}도 돌림` });
    }
    // 돌리기 전에 잰 것은 버린다.
    this.pools.clear(); this.cache.clear(); this.fine.clear(); this.heights.clear(); this.seats.clear();
  }

  solve(): SolveResult {
    const rigs: SolvedRig[] = [];
    this.alignHands();
    for (const [name, raw] of Object.entries(this.opt.scaleSets)) {
      const { scale, why } = this.fitWidths(raw, name);
      if (why) this.opt.scaleNotes[name] = `${this.opt.scaleNotes[name] ?? name}, ${why}`;
      for (const preset of ['balanced', 'tight', 'cue'] as Preset[]) {
        this.opt.progress?.(`조합 검수: 배율 ${name}, 관절 ${preset}`);
        const r = this.compose({ scale: name, preset, feet: 'drawn' }, scale);
        if (!r) continue;
        rigs.push(r);
        // 두 발 높이를 맞춘 안: 맞을 때까지 두 번까지 다시 맞춘다.
        let lv = this.levelScale(r), leveled: SolvedRig | null = null;
        for (let k = 0; k < 2 && lv; k++) {
          leveled = this.compose({ scale: name, preset, feet: 'level' }, lv);
          if (!leveled) break;
          const d = Math.abs((leveled.built.soles.R ?? 0) - (leveled.built.soles.L ?? 0));
          if (d < 2.5) break;
          lv = this.levelScale(leveled);
        }
        if (leveled) rigs.push(leveled);
      }
    }
    // 기준 그림과 자리나 길이가 다른 안(나18)은, 답할 것이 하나 적더라도 같은 안보다 뒤에 둔다.
    const astray = (r: SolvedRig): number => r.global.filter(g => g.id === '나18' && !g.pass).length;
    const better = (x: SolvedRig, y: SolvedRig): number => verdictRank(x.verdict) - verdictRank(y.verdict) || x.judged.errors.length + x.judged.rejected.length - y.judged.errors.length - y.judged.rejected.length || astray(x) - astray(y) || x.judged.open.length - y.judged.open.length || y.score - x.score;
    rigs.sort(better);
    // 가장 좋은 안과 판정이 같은 서로 다른 안이 셋이 안 되면, 그 안의 배율에서 팔꿈치와 무릎이 정말 다른 자리에 있는 안을 더 만들어 똑같이 검수한다.
    if (rigs.length && pickDistinct(rigs, rigSeparation).filter(r => r.verdict === rigs[0].verdict).length < WANTED) {
      const top = rigs[0];
      for (const preset of ['high', 'low'] as Preset[]) {
        this.opt.progress?.(`서로 다른 안이 모자라 더 만드는 중: 굽는 관절 ${preset}`);
        const r = this.compose({ ...top.variant, preset }, top.choice.scale); if (r) rigs.push(r);
      }
      rigs.sort(better);
    }
    // 고른 안은 5도 간격으로 다시 재고, 가만히 세운 그림이 놓은 그림과 같은지도 본다. 그때 불합격이 되면 다음으로 좋은 다른 안을 올려 다시 잰다.
    const done = new Set<SolvedRig>();
    let picked = pickDistinct(rigs, rigSeparation);
    for (let left = FINAL_CHECKS; ;) {
      const todo = picked.filter(r => !done.has(r));
      if (!todo.length) break;
      for (const r of todo) {
        const q = this.finish(r.variant, r.choice, assemble(this.opt.analysis, r.choice, this.opt.placements, this.opt.name), this.picksOf(r), 5);
        q.lines.push(restLine(q.built.rig, p => q.built.pieces.get(p.name)?.image), ...contactLines(q.built, this.opt.placements, n => this.opt.analysis.parts.get(n)?.named.role === 'prop', this.opt.joinedProps ?? {}, this.opt.seal)); this.rejudge(q); // 다10, 나17
        q.lines.push(...fringeLines(q.built, this.opt.sheetKey ?? { key: null }, this.opt.seal), ...acrossLines(q.built, this.opt.refView, jointKo, this.opt.seal)); this.rejudge(q); // 가10, 다8
        rigs[rigs.indexOf(r)] = q; picked[picked.indexOf(r)] = q; done.add(q); left--;
      }
      const fresh = picked.filter(r => r.verdict !== 'fail').length < WANTED ? pickDistinct(rigs, rigSeparation) : picked;
      if (left < fresh.filter(r => !done.has(r)).length) break;
      picked = fresh;
    }
    picked.sort(better);
    picked.forEach((r, i) => { r.summary = this.describe(r); r.diff = i === 0 ? '' : describeDiff(picked[0], r); });
    return { rigs: picked, considered: rigs.length, attempts: this.attempts, partsLimits: this.partsLimits(picked), shortage: shortage(rigs, picked, rigSeparation) };
  }

  /** 고른 안의 붙이는 관절마다 자리와 성근 검수 결과. */
  private picksOf(r: SolvedRig): Map<string, Evaluated> {
    const out = new Map<string, Evaluated>();
    for (const j of r.joints) { const pick = j.kind === 'rigid' ? pickOf(r.choice, j.joint) : undefined, report = pick && this.evalRigid(j.joint, pick, r.choice.scale, 'candidate', r.variant.scale); if (pick && report) out.set(j.joint, { pick, report }); }
    return out;
  }

  private describe(r: SolvedRig): string {
    const scaleNote = this.opt.scaleNotes[r.variant.scale] ?? r.variant.scale;
    const preset = r.variant.preset === 'balanced' ? '검수 점수가 가장 높은 관절 자리' : r.variant.preset === 'tight' ? '합격한 자리 가운데 가장 깊이 겹친 관절 자리' : r.variant.preset === 'cue' ? '합격한 자리 가운데 그림 단서를 가장 따른 관절 자리' : `팔꿈치와 무릎을 ${r.variant.preset === 'high' ? '위' : '아래'}로 길이의 7%만큼 옮긴 안`;
    const feet = r.variant.feet === 'level' ? ', 두 발 높이를 맞춤' : '';
    return `${scaleNote}, ${preset}${feet}`;
  }

  /** 고른 안에서 떨어진 항목이, 그 관절의 모든 시도에서 똑같이 떨어졌다면 그림 한계로 분류한다. */
  private partsLimits(picked: SolvedRig[]): PartsLimit[] {
    const out: PartsLimit[] = [], seen = new Set<string>();
    for (const r of picked) for (const j of r.joints) {
      // 보고 괜찮다고 답한 경고는 그림 문제로 보내지 않는다.
      const at = (v: CheckLine[]): Set<string | undefined> => new Set(v.filter(l => l.where === jointKo(j.joint)).map(l => l.code)), settled = at(r.judged.cleared), said = at(r.judged.rejected);
      if (j.kind !== 'rigid' || j.clean) continue;
      const scale = r.choice.scale, pool = this.pools.get(`${this.scaleKey(j.joint, scale)}|${j.joint}`) ?? [];
      // 촘촘히 재는 항목(구멍, 계단, 관절점)은 그렇게 잰 시도끼리 견준다.
      const looked = pool.slice(0, 10).map(e => this.inspect(j.joint, e, scale, Math.max(1, -r.built.rig.bounds.y0), 15));
      const failing = Object.entries(j.items).filter(([, it]) => !it.pass && !it.skipped && it.grade !== 'info' && !settled.has(it.code) && (!it.unseen || said.has(it.code)));
      for (const [key, it] of failing) {
        const all = looked.map(q => q.items[key]).filter(x => x && !x.skipped);
        if (!all.length || all.some(x => x.pass)) continue;
        const k = `${j.joint}|${it.code}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ joint: j.joint, code: it.code, item: key, best: Math.min(...all.map(x => x.value)), limit: it.limit, scale: r.variant.scale, attempts: all.length });
      }
      // 항목은 번갈아 걸렸지만 깨끗한 시도가 하나도 없는 관절: 오류가 있으면 오류를, 없으면 가장 크게 넘은 항목을 그림 문제로 본다.
      if (failing.length && !out.some(o => o.joint === j.joint) && looked.length && looked.every(q => Object.values(q.items).some(it => !it.pass && !it.skipped && it.grade !== 'info' && !it.unseen))) {
        const worst = failing.sort((x, y) => Number(y[1].grade === 'error') - Number(x[1].grade === 'error') || y[1].value / Math.max(1e-9, y[1].limit) - x[1].value / Math.max(1e-9, x[1].limit))[0];
        if (!seen.has(`${j.joint}|${worst[1].code}`)) { seen.add(`${j.joint}|${worst[1].code}`); out.push({ joint: j.joint, code: worst[1].code, item: worst[0], best: worst[1].value, limit: worst[1].limit, scale: r.variant.scale, attempts: pool.length, mixed: true }); }
      }
    }
    return out;
  }
}

/** 다른 정도를 재는 데 쓰는 값만 뽑는다. 관절 자리는 몸통에 견준 자리다. */
export function shapeOf(r: Pick<SolvedRig, 'built' | 'choice'>): Shape {
  const t = r.built.xf.get('torso'), joints: Shape['joints'] = {}, parts: Shape['parts'] = {};
  for (const j of r.built.joints) joints[j.name] = [j.x - (t?.tx ?? 0), j.y - (t?.ty ?? 0)];
  for (const [n, p] of r.built.pieces) parts[n] = { scale: r.choice.scale[n] ?? 1, size: Math.max(p.box.w, p.box.h) };
  return { height: Math.max(1, -r.built.rig.bounds.y0), joints, parts };
}
/** 두 안이 화면에서 가장 많이 다른 곳 (화면 px). */
export const rigSeparation = (a: SolvedRig, b: SolvedRig): number => separationPx(shapeOf(a), shapeOf(b));

const JOINT_KO: Record<string, string> = { neck: '목', shoulder: '어깨', elbow: '팔꿈치', wrist: '손목', hip: '고관절', knee: '무릎', ankle: '발목' };
const PART_KO: Record<string, string> = { head: '머리', arm: '팔', hand: '손', leg: '다리' };
export function jointKo(name: string): string {
  const [k, s] = name.split('_');
  return `${s === 'R' ? '앞쪽 ' : s === 'L' ? '뒤쪽 ' : ''}${JOINT_KO[k] ?? k}`;
}
export function partKo(name: string): string {
  const [k, s] = name.split('_');
  if (name === 'hair_front') return '앞머리';
  if (name === 'hair_back') return '뒷머리';
  if (name === 'torso') return '몸통';
  return `${s === 'R' ? '앞쪽 ' : s === 'L' ? '뒤쪽 ' : ''}${PART_KO[k] ?? name}`;
}

/** 1위 안과 무엇이 다른지 한 줄로. */
export function describeDiff(best: SolvedRig, other: SolvedRig): string {
  const parts: Array<{ w: number; text: string }> = [];
  const h = Math.max(1, -best.built.rig.bounds.y0);
  for (const k of new Set([...Object.keys(best.choice.scale), ...Object.keys(other.choice.scale)])) {
    const a = best.choice.scale[k] ?? 1, b = other.choice.scale[k] ?? 1;
    const piece = best.built.pieces.get(k), size = piece ? Math.max(piece.box.w, piece.box.h) : h;
    if (toScreenPx(Math.abs(a - b) * size, h) > DISTINCT_PX) parts.push({ w: Math.abs(a - b) * 3, text: `${partKo(k)} 크기가 ${b > a ? '+' : ''}${((b / a - 1) * 100).toFixed(Math.abs(b / a - 1) < 0.01 ? 1 : 0)}%` });
  }
  // 몸 전체가 같이 옮겨진 것은 빼고, 부모 관절(없으면 몸통)에 대한 상대 이동만 본다.
  const CHAIN: Record<string, string | null> = { neck: null, shoulder: null, hip: null, elbow: 'shoulder', wrist: 'elbow', knee: 'hip', ankle: 'knee' };
  const tb = best.built.xf.get('torso'), to = other.built.xf.get('torso');
  const base: [number, number] = tb && to ? [to.tx - tb.tx, to.ty - tb.ty] : [0, 0];
  const disp = (name: string): [number, number] | null => {
    const jo = other.built.joints.find(j => j.name === name), jb = best.built.joints.find(j => j.name === name);
    return jo && jb ? [jo.x - jb.x, jo.y - jb.y] : null;
  };
  // 1px 넘게 옮긴 관절이 하나도 없으면(조금씩 쌓여 넘은 것) 가장 많이 옮긴 하나를 적는다.
  let most: { w: number; text: string } | null = null;
  for (const jo of other.built.joints) {
    const d0 = disp(jo.name);
    if (!d0) continue;
    const [kind, side] = jo.name.split('_');
    const parent = CHAIN[kind] ? disp(`${CHAIN[kind]}_${side}`) : null;
    const ref = parent ?? base;
    const dx = d0[0] - ref[0], dy = d0[1] - ref[1], d = Math.hypot(dx, dy);
    const dir = Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? '아래' : '위') : (dx > 0 ? '오른쪽' : '왼쪽');
    const it = { w: d / h, text: `${iGa(jointKo(jo.name))} 화면에서 ${toScreenPx(d, h).toFixed(1)}px ${dir}` };
    if (toScreenPx(d, h) > DISTINCT_PX) parts.push(it); else if (d > 0 && it.w > (most?.w ?? 0)) most = it;
  }
  if (!parts.length && most) parts.push(most);
  const sb = best.joints.reduce((m, j) => Math.min(m, j.score), 100), so = other.joints.reduce((m, j) => Math.min(m, j.score), 100);
  const top = parts.sort((x, y) => y.w - x.w).slice(0, 3).map(p => p.text);
  if (!top.length) return '관절 자리와 파츠 크기가 같아요.';
  const fails = (r: SolvedRig): number => r.joints.filter(j => !j.clean).length;
  const tail = fails(other) !== fails(best) ? ` 걸린 것이 있는 관절은 ${fails(other)}개(1안 ${fails(best)}개)예요.` : (Math.abs(sb - so) >= 1 ? ` 가장 낮은 관절 점수는 ${so.toFixed(0)}점(1안 ${sb.toFixed(0)}점)이에요.` : '');
  return `1안보다 ${top.join(', ')}.${tail}`;
}
