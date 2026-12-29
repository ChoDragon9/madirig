// 해부학 사전 검수: 리깅하기 전에, 손과 팔이 몸에 맞는 방향으로 그려졌는지 본다.
// 여기서 정상이 아니라고 나오면 리깅을 하지 않는다. 틀린 그림에 뼈를 심어 봐야 고칠 수 없기 때문이다.
//
// 규칙 (캐릭터는 화면 오른쪽을 보고, 화면 앞쪽 팔다리가 캐릭터의 오른쪽이다):
// - 손: 앞쪽 팔(R)에는 오른손, 뒤쪽 팔(L)에는 왼손. 손등과 손바닥은 윤곽이 같아 계산으로 가릴 수 없어서,
//   윤곽이 좌우 대칭이 아닌 손은 눈 확인 답이 있어야만 통과한다.
// - 팔: 팔꿈치는 아래팔이 앞으로(보는 쪽으로) 접히는 방향으로만 굽는다. 거꾸로 꺾여 그려진 팔은 통과하지 못한다.
// - 다리: 무릎은 정강이가 뒤로 접히는 방향으로만 굽는다. 발끝은 보는 쪽을 향한다.
// - 방향: 기준 그림과 견줘 좌우가 뒤집혔거나 위아래가 뒤바뀐 파츠는 통과하지 못한다 (견주는 일은 direction.ts가 한다).
// - 보는 쪽: 두 발끝이 모두 화면 왼쪽을 향하면 왼쪽을 보는 캐릭터다. 이 도구는 오른쪽을 보는 그림만 리깅한다.
import { Profile } from './measure.js';
import { LimbLandmarks, HandLandmarks } from './landmarks.js';
import { iGa, eunNeun } from './ko.js';
import { checkLine, lookId } from './verdict.js';
import type { CheckLine, Limit, Grade } from './verdict.js';
import type { RosterEntry, ExtraPart, HiddenHand } from './naming.js';
import { EXTRA_LIKE } from './naming.js';
import { ORDER_MARGIN, ORDER_MIN_SCORE, ORDER_SAME, ORDER_SHARED } from './order.js';
import type { OrderPair } from './order.js';
import type { RefFinding } from './refcheck.js';
import { evidenceVerdict, HAND_KO, type HandKind } from './handkind.js';

export type Verdict = 'pass' | 'fail' | 'unknown';
export type HandSide = 'right' | 'left';
/** 사용자가 --human-hand로 확인한 것: 그려진 손의 쪽, 또는 손이 아님(none). */
export type HumanHand = HandSide | 'none';

export interface AnatomyItem {
  /** 검사 이름: roster(있어야 할 부위가 하나씩 있는지), hand_angle(손목을 맞는 끝에서 찾았는지: 손이 팔에 거꾸로 붙지 않는지), hand_side, hand_named(손 조각이 다른 이름으로 숨지 않았는지), arm_ends(팔의 위아래), arm_bend, leg_bend, foot_dir, direction(기준 그림과 같은 방향인지), limb_order(가까운 팔다리가 앞인지), facing(보는 쪽), ref_match(기준 그림에서 파츠를 찾았는지), hands_intact(손 그림이 온전한지), part_pure(한 파츠에 다른 부위가 없는지), ref_self(기준 그림 자체가 맞는지). */
  check: 'head_torso' | 'segments' | 'structure_lock' | 'roster' | 'extra_part' | 'torso_name' | 'hand_angle' | 'hand_side' | 'hand_named' | 'arm_ends' | 'arm_bend' | 'leg_bend' | 'foot_dir' | 'direction' | 'limb_order' | 'facing' | 'ref_match' | 'hands_intact' | 'part_pure' | 'ref_self';
  part: string;
  id: number;
  verdict: Verdict;
  /** false면 알려만 주고 리깅을 막지는 않는다. */
  blocking: boolean;
  code?: string;
  /** 잰 값 (도, 비율) 또는 답한 값. */
  measured: Record<string, number | string>;
  /** 한 줄 설명. */
  why: string;
  /** 검사 기준표(madirig 검사 기준표)의 번호. 예: 나2. */
  table?: string;
  /**
   * 통과하지 못한 항목의 등급 (기준표의 판정). error는 불합격, ask는 멈추고 물음(답이 있어야 리깅),
   * warn은 리깅은 하되 그림을 보고 답해야 합격, info는 알리기만.
   */
  grade?: Grade;
  /** 눈으로 보고 답할 질문의 이름. answers.json의 checks에 ok(문제없음), problem(문제 있음), unsure로 답한다. */
  look?: string;
  /** 질문에 쓸 글 (look이 있을 때). */
  ask?: string;
  /** 공통 판정 틀(verdict.ts)의 결과 줄. judge(줄 목록, 답)에 그대로 넣을 수 있다. 잰 것만 담고, 답은 담지 않는다. */
  line?: CheckLine;
}

export type { Grade } from './verdict.js';

/** 눈으로 보고 한 답을 읽는다. ok와 problem만 답으로 치고, 그 밖(unsure, 빈칸)은 답하지 않은 것이다. */
export function lookAnswer(checks: Record<string, string> | undefined, key: string): 'ok' | 'problem' | null {
  const v = checks?.[key];
  return v === 'ok' || v === 'problem' ? v : null;
}

export interface AnatomyResult {
  verdict: Verdict;
  items: AnatomyItem[];
  /** 손 이름을 서로 바꿔 붙였는지 (이름이 틀렸던 것이지 그림 문제가 아니다). */
  handsSwapped: boolean;
}

/**
 * 팔꿈치(나2)와 무릎(나3)이 거꾸로 꺾인 각도의 기준 (도). 출처는 검사 기준표의 [9], [10].
 * - 10도: 관절이 이보다 더 젖혀지면 과신전으로 본다 [9]. 여기부터는 그림을 보고 답해야 합격이다 (경고).
 * - 팔꿈치 22도, 무릎 19도: 사람 674명 가운데 가장 많이 젖혀진 값 [10]. 이보다 크면 사람의 관절이 아니다 (오류).
 * 실제 그림에서 이름이 바르게 붙은 팔 96개의 최댓값은 11.5도, 다리 96개의 최댓값은 10.5도였다.
 */
export const ELBOW_WARN = 10;
export const ELBOW_ERROR = 22;
export const KNEE_WARN = 10;
export const KNEE_ERROR = 19;
/**
 * 정상 방향으로 너무 굽어 그려진 각도 (도). 파츠는 곧게 서 있어야 리그의 기본 자세가 되는데,
 * 팔꿈치·무릎이 크게 휜 채 그려지면 기본 자세부터 휘어 보인다. 출처 없는 임시 값이라
 * 불합격으로 막지 않고 그림을 보고 답하게만 한다 (일부러 굽힌 자세면 ok).
 */
export const ELBOW_FLEX_LOOK = 30;
export const KNEE_FLEX_LOOK = 20;
/** 전에 쓰던 이름. 팔꿈치의 경고 기준과 같다. */
export const BEND_LIMIT = ELBOW_WARN;
/**
 * 팔의 아래쪽 끝이 위쪽 끝보다 이 배율 이상 넓고, 위쪽 끝이 손목만큼 가늘면 위아래가 뒤바뀐 팔로 본다.
 * 실제 그림 100개 남짓한 팔에서 (아래 끝 폭 / 위 끝 폭)은 0.47~1.25였고, 어깨가 넓은 팔을 거꾸로 놓으면 1.4를 넘는다 (루미노 1.81).
 */
export const ARM_END_RATIO = 1.4;
/** 위쪽 끝 폭이 손목 폭의 이 배율 이하면 "손목만큼 가늘다"고 본다. 바르게 놓인 팔은 1.47배 이상이었다. */
export const ARM_TOP_WRIST = 1.25;
/** 모델이 찾은 손끝 방향을 믿을 "손으로 알아본 정도" (잠정 값). 손 49장 가운데 이 값 이상인 37장은 모두 적어 둔 방향과 60도 안으로 맞았다. */
/**
 * 몸통이라고 이름 붙인 조각을 기준 그림에서 찾았다고 치는 맞춤 점수 (가5). 그 아래이고 이름 없는 더 넓은 조각이 있으면 이름을 의심해 묻는다.
 * 출처 없는 임시 값 (기준 그림에서 파츠를 찾았다고 치는 기존 값 0.6과 같다). 묻기만 정하고 불합격은 정하지 않는다.
 */
export const TORSO_MATCH = 0.6;
export const HAND_SEEN = 0.5;
/**
 * 기준 그림에서 파츠를 찾았다고 치는 맞춤 점수 (가6). 손은 작은 살색 덩어리라 엉뚱한 데 잘 얹혀서 더 높게 잡는다.
 * 검사 기준표에 적힌 임시 값 (출처 없음). 물을지만 정하고 불합격은 정하지 않는다.
 */
export const PART_MATCH = 0.6;
export const HAND_MATCH = 0.66;
/** 윤곽에서 찾은 손끝 방향과 모델이 찾은 방향이 이 각도보다 벌어지면, 손목을 반대쪽 끝에서 찾은 것이다 (손끝이 팔 쪽을 본다). */
export const HAND_REVERSED = 90;
/** 손끝 방향이 팔과 이만큼(도) 넘게 벌어져 붙으면, 손목이 굽을 수 있는 범위 밖이라 그림을 보고 답해야 합격한다 (나15). [15] 손목 굽힘의 정상 범위 80도. */
export const HAND_WRIST_WARN = 80;
/** 발끝이 향한 쪽을 또렷하다고 볼 기울기 (정강이 가운데선에서 발끝 쪽과 뒤꿈치 쪽 길이의 차 ÷ 발 길이). 이보다 작으면 좌우가 같은 발로 보고 보는 쪽을 판정하지 않는다 (잠정 값). */
export const FOOT_CLEAR = 0.15;
/**
 * 두 발끝이 서로 반대쪽일 때, 뒤쪽(화면 왼쪽)을 본 발이 이만큼 또렷해야 "뒤집힌 다리"로 막는다. 그보다 흐리면 묻는다.
 * 두 발을 벌리고 선 맞는 그림(앞발이 조금 왼쪽을 봄)을 막지 않으려는 값이다. 출처 없는 임시 값.
 * 잰 값 (검사 쪽, 실제 그림 25벌): 맞는 그림에서 왼쪽으로 잡힌 발은 0.01~0.17, 바르게 오른쪽을 본 발은 0.33~0.57.
 */
export const FOOT_BACKWARD_CLEAR = 0.25;

/** 손 윤곽의 좌우 비대칭이 이 값보다 작으면 좌우가 없는 손 모양으로 본다. */
export const HAND_SYMMETRIC = 0.02;

const deg = (r: number): number => r * 180 / Math.PI;

/** 가운데선의 한 구간에 직선을 맞춰 기울기(s/t)를 낸다. */
function slope(p: Profile, from: number, to: number): number | null {
  const a = Math.max(0, Math.round(from)), b = Math.min(p.L - 1, Math.round(to));
  if (b - a < 6) return null;
  let n = 0, st = 0, ss = 0, stt = 0, sts = 0;
  for (let t = a; t <= b; t++) { const s = p.mid[t]; n++; st += t; ss += s; stt += t * t; sts += t * s; }
  const d = n * stt - st * st;
  return Math.abs(d) < 1e-9 ? null : (n * sts - st * ss) / d;
}

/**
 * 팔다리 파츠 안에서 굽은 각도. 화면에서 시계 방향이 양수.
 * 위쪽 마디(몸에 붙는 쪽)의 방향에서 아래쪽 마디의 방향으로 얼마나 돌았는지를 잰다.
 * 오른쪽을 보는 캐릭터라면 팔은 음수(아래팔이 앞으로), 다리는 양수(정강이가 뒤로)가 정상이다.
 */
export function limbBendDeg(l: LimbLandmarks): number | null {
  const p = l.profile, L = p.L;
  const tb = l.bend[0]?.t, td = l.dist[0]?.t ?? L * 0.95;
  if (tb === undefined) return null;
  const top = Math.max(l.capRadius, L * 0.06), pad = L * 0.07;
  const b1 = slope(p, top, tb - pad), b2 = slope(p, tb + pad, td - L * 0.03);
  if (b1 === null || b2 === null) return null;
  return deg(Math.atan(b2) - Math.atan(b1));
}

/** 손 윤곽이 긴 축을 기준으로 얼마나 비대칭인지. 0이면 완전 대칭 (엄지가 따로 나오지 않은 손 모양). */
export function handAsymmetry(h: HandLandmarks): number {
  const p = h.profile;
  let diff = 0, width = 0;
  for (let t = 0; t < p.L; t++) {
    if (p.hi[t] < p.lo[t]) continue;
    diff += Math.abs(p.hi[t] + p.lo[t]); width += p.hi[t] - p.lo[t];
  }
  return width > 0 ? diff / width : 0;
}

/** 손가락을 위로 세운 그림에서, 보이는 면과 엄지의 쪽으로 오른손인지 왼손인지를 낸다. */
export function sideFromEvidence(surface?: string, thumb?: string, fingers?: string): HandSide | null {
  if ((surface !== 'palm' && surface !== 'back') || (thumb !== 'left' && thumb !== 'right')) return null;
  if (fingers !== undefined && fingers !== 'up' && fingers !== 'down') return null;
  // 손가락이 위일 때: 손바닥이 보이면 엄지가 오른쪽에 있는 것이 오른손, 손등이 보이면 엄지가 왼쪽에 있는 것이 오른손.
  // 손가락이 아래면 엄지의 좌우가 뒤집힌다 (손바닥·엄지 오른쪽·손가락 아래 = 왼손).
  const thumbUp = fingers === 'down' ? (thumb === 'right' ? 'left' : 'right') : thumb;
  return (surface === 'palm') === (thumbUp === 'right') ? 'right' : 'left';
}

/** 손 인식 모델의 판정 (src/vision/handside.ts의 결과에서 필요한 것만). */
export interface HandModelVerdict { side: HandSide | null; score: number; presence: number; why: string }
export interface HandInput {
  name: string; id: number; side: 'R' | 'L'; landmarks?: HandLandmarks; model?: HandModelVerdict;
  /**
   * 손 인식 모델이 찾은 손끝 방향 (손목에서 손끝으로, 그림 좌표)과 손으로 알아본 정도. 모델을 돌리지 않았으면 null.
   * 이 칸을 주면 손목을 맞는 끝에서 찾았는지 본다 (나15). 주지 않으면(undefined) 그 검사를 하지 않는다.
   */
  pointing?: { dir: [number, number] | null; presence: number } | null;
  /** 그림을 보고 한 답에 따라 손목 끝을 반대쪽으로 바꿔 놓았는지. */
  /** 반대쪽 끝을 손목으로 바꿔 쓴 손: 'answer'(또는 true)는 그림을 보고 한 답으로, 'model'은 손 인식 모델이 또렷이 반대라고 봐서. */
  flipped?: boolean | 'answer' | 'model';
  /** 이 손 그림을 같이 쓰는 반대쪽 자리 (답 파일의 same_as). 좌우가 있는 손은 한 장으로 두 팔에 붙을 수 없다. */
  sharedAs?: 'hand_R' | 'hand_L';
}
export interface LimbInput { name: string; id: number; side: 'R' | 'L'; landmarks: LimbLandmarks }

/** 기준 그림과 견준 방향 판정 하나 (direction.ts의 DirectionItem과 같은 꼴). */
export interface DirectionFinding { part: string; id: number; verdict: Verdict; code?: string; asDrawn: number; mirrored: number; why: string; /** 좌우로 뒤집었을 때 원래 그림과 같은 픽셀의 몫 (0..1). 질문 글에만 쓴다. */ symmetry?: number; /** 머리만: 얼굴 살색 무게중심의 가로 자리 (0..1, direction.ts headFaceSide). */ face?: number }

/**
 * 기준값과 그 출처 (검사 기준표의 번호). source가 없는 것은 잠정 값이라 혼자서 불합격을 내지 않는다: 물을지 말지만 정한다.
 * 나4와 나5의 불합격은 뜻으로 정해진다 (발끝이 서로 반대, 기준 그림과 반대). 거기 쓰는 0.15, 0.6, 0.08은 "또렷한지"를 가르는 값이다.
 */
const LIMITS = {
  elbowWarn: { value: ELBOW_WARN, unit: '도', about: '팔꿈치가 거꾸로 젖혀진 각도 (넘으면 그림을 보고 답해야 합격)', source: '[9] Beighton 기준: 10도 넘게 젖혀지면 과신전 (PMC12297819)' },
  elbowError: { value: ELBOW_ERROR, unit: '도', about: '팔꿈치가 거꾸로 젖혀진 각도 (넘으면 불합격)', source: '[10] 미국 CDC 관절 각도 자료, 674명 가운데 가장 큰 값 22도' },
  kneeWarn: { value: KNEE_WARN, unit: '도', about: '무릎이 거꾸로(정강이가 앞으로) 젖혀진 각도 (넘으면 그림을 보고 답해야 합격)', source: '[9] Beighton 기준: 10도 넘게 젖혀지면 과신전 (PMC12297819)' },
  kneeError: { value: KNEE_ERROR, unit: '도', about: '무릎이 거꾸로 젖혀진 각도 (넘으면 불합격)', source: '[10] 미국 CDC 관절 각도 자료, 674명 가운데 가장 큰 값 19도' },
  elbowFlex: { value: ELBOW_FLEX_LOOK, unit: '도', about: '팔꿈치가 정상 방향으로 굽어 그려진 각도 (넘으면 그림을 보고 답해야 합격)', basis: '출처 없는 임시 값. 파츠는 곧게 그려야 기본 자세가 곧다. 묻기만 정함' },
  kneeFlex: { value: KNEE_FLEX_LOOK, unit: '도', about: '무릎이 정상 방향으로 굽어 그려진 각도 (넘으면 그림을 보고 답해야 합격)', basis: '출처 없는 임시 값. 파츠는 곧게 그려야 기본 자세가 곧다. 묻기만 정함' },
  footOpposite: { value: 0, unit: '쌍', about: '서로 반대쪽을 향한 발끝', source: '정의: 옆에서 본 그림은 두 발끝이 같은 쪽을 향한다 (검사 기준표 나4)' },
  mirrored: { value: 0, unit: '개', about: '기준 그림과 좌우가 반대인 파츠', source: '정의: 기준 그림과 반대면 틀렸다 (검사 기준표 나5)' },
  roster: { value: 0, unit: '개', about: '빠졌거나 같은 이름이 겹친 부위', source: '정의: 사람형 리그에는 머리, 몸통, 두 팔, 두 손, 두 다리가 하나씩 있다 (검사 기준표 가4)' },
  handSide: { value: 0, unit: '개', about: '반대쪽 손', source: '정의: 앞쪽 팔에는 오른손, 뒤쪽 팔에는 왼손 (검사 기준표 나1)' },
  handReversed: { value: HAND_REVERSED, unit: '도', about: '윤곽에서 찾은 손끝 방향과 모델이 찾은 방향이 벌어진 각도', source: '정의: 손끝이 팔 쪽을 보게 붙으면 틀렸다 (검사 기준표 나15)' },
  handWrist: { value: HAND_WRIST_WARN, unit: '도', about: '손끝 방향이 팔과 벌어져 붙은 각도 (넘으면 그림을 보고 답해야 합격)', source: '[15] AAOS 관절 가동 범위: 손목 굽힘 80도' },
  torsoMatch: { value: TORSO_MATCH, unit: '', about: '몸통이라고 이름 붙인 조각이 기준 그림에 맞은 점수', basis: '기준 그림에서 파츠를 찾았다고 치는 기존 값과 같음. 묻기만 정함' },
  extraLike: { value: EXTRA_LIKE.area, unit: '', about: '이름 없는 조각이 팔, 다리, 손과 닮았다고 보는 범위 (넓이 28%, 길이 15%, 폭 25%)', basis: '팔다리의 짝을 찾을 때 쓰는 범위와 같음. 묻기만 정함' },
  handSeen: { value: HAND_SEEN, unit: '', about: '모델이 손으로 알아본 정도', basis: '손 49장 가운데 0.5 이상인 37장은 모두 손끝 방향이 60도 안으로 맞음 (직접 잰 값)' },
  armEndRatio: { value: ARM_END_RATIO, unit: '배', about: '팔 아래쪽 끝 폭 ÷ 위쪽 끝 폭', basis: '맞는 팔 0.47~1.25배, 루미노 팔을 뒤집으면 1.81배 (직접 잰 값)' },
  armTopWrist: { value: ARM_TOP_WRIST, unit: '배', about: '팔 위쪽 끝 폭 ÷ 손목 폭', basis: '맞는 팔 1.47배 이상, 뒤집은 팔 0.96배 (직접 잰 값)' },
  footClear: { value: FOOT_CLEAR, unit: '', about: '발끝 쪽이 또렷한 정도', basis: '실제 다리 115개의 가운데값 0.32, 다섯에 하나는 0.15 미만 (직접 잰 값)' },
  footBackward: { value: FOOT_BACKWARD_CLEAR, unit: '', about: '뒤쪽을 본 발이 또렷한 정도', basis: '실제 그림 25벌: 발을 벌리고 선 맞는 그림에서 왼쪽으로 잡힌 발은 0.01~0.17, 바르게 본 발은 0.33~0.57 (검사 쪽이 잰 값)' },
  orderMargin: { value: ORDER_MARGIN, unit: '', about: '한 자리에 두 그림이 다 맞을 때 주인을 가르는 점수 차', basis: '방향 검수의 점수 차와 같음. 경고와 묻기만 정함' },
  orderScore: { value: ORDER_MIN_SCORE, unit: '', about: '팔다리를 기준 그림에서 찾았다고 치는 점수', basis: '기준 그림에서 파츠를 찾았다고 치는 기존 값과 같음. 경고와 묻기만 정함' },
  orderShared: { value: ORDER_SHARED, unit: '', about: '두 그림이 같은 자리에 맞았다고 보는 겹침', basis: '두 손이 같은 자리인지 가르는 값과 같음. 경고와 묻기만 정함' },
  orderSame: { value: ORDER_SAME, unit: '', about: '두 팔(다리)이 같은 그림이라고 보는 픽셀의 몫', basis: '출처 없는 임시 값. 실제 그림의 두 팔은 0.12~0.22, 두 다리는 0.18~0.69 (직접 잰 값)' },
  partMatch: { value: PART_MATCH, unit: '', about: '파츠가 기준 그림에 맞은 점수', basis: '검사 기준표 가6의 임시 값. 묻기만 정함' },
  handMatch: { value: HAND_MATCH, unit: '', about: '손이 기준 그림에 맞은 점수', basis: '검사 기준표 가6의 임시 값. 묻기만 정함' },
} satisfies Record<string, Limit>;
export const GATE_LIMITS: Record<keyof typeof LIMITS, Limit> = LIMITS;

/** 검사 기준표의 번호 → 눈으로 보고 답할 질문이 무엇을 두고 묻는지. 질문 이름(lookId)에 들어가므로 바꾸면 옛 답이 쓰이지 않는다. */
const LOOK_TEXT: Record<string, string> = {
  '나2': '팔꿈치가 10도 넘게 거꾸로 젖혀져 보임',
  '나3': '무릎이 10도 넘게 거꾸로 젖혀져 보임',
  '나4': '발 모양이 둥글어 두 발끝이 같은 쪽을 향하는지 가리지 못함',
  '나5': '기준 그림으로 좌우 방향을 가리지 못함',
  '나6': '팔의 위아래가 뒤바뀌어 보임',
  '나9': '가까운 팔다리가 앞, 먼 팔다리가 뒤인지 기준 그림으로 확인하지 못함',
  '나7': '시트가 오른쪽을 보는지 가리지 못함',
  '나15': '손목을 맞는 끝에서 찾았는지 가리지 못함',
  '가5': '몸통이라고 이름 붙인 조각이 기준 그림에서 맞지 않고, 이름 없는 더 넓은 조각이 있음',
  '가6': '기준 그림에서 또렷이 찾지 못한 파츠가 있음',
  '가11': '손 그림이 온전한지 눈으로 봄',
  '가12': '한 파츠에 다른 부위가 함께 그려지지 않았는지 눈으로 봄',
  '가13': '기준 그림 자체가 맞는지 눈으로 봄',
  '가4': '이름 없는 조각이 이미 찾은 팔, 다리, 손과 닮음',
};
const CHECK_LABEL: Record<AnatomyItem['check'], string> = { segments: '구간 파츠 짝과 길이 비율이 맞는가', head_torso: '머리+몸통 합본 선언과 목 경계가 맞는가', structure_lock: '그림이 잠근 구조 템플릿과 맞는가', roster: '있어야 할 부위가 다 있고 더 있지 않은가', extra_part: '있어야 할 부위가 더 있지 않은가', torso_name: '몸통이라고 이름 붙인 조각이 몸통이 맞는가', hand_angle: '손이 말이 되는 각도로 붙었는가', hand_side: '손이 맞는 쪽인가', hand_named: '손 조각이 다른 이름으로 숨지 않았는가', arm_ends: '팔의 위아래가 바뀌지 않았는가', arm_bend: '팔꿈치가 거꾸로 그려지지 않았는가', leg_bend: '무릎이 거꾸로 그려지지 않았는가', foot_dir: '두 발끝이 같은 쪽을 보는가', direction: '파츠가 기준 그림과 좌우로 뒤집히지 않았는가', limb_order: '가까운 팔다리가 앞, 먼 팔다리가 뒤인가', facing: '캐릭터가 오른쪽을 보는가', ref_match: '기준 그림에서 파츠를 찾았는가', hands_intact: '손 그림 자체가 온전한가', part_pure: '한 파츠에 다른 부위가 함께 그려지지 않았는가', ref_self: '기준 그림 자체가 맞는가' };
const CHECK_TABLE: Record<AnatomyItem['check'], string> = { segments: '가4', head_torso: '가4', structure_lock: '가4', roster: '가4', extra_part: '가4', torso_name: '가5', hand_angle: '나15', hand_side: '나1', hand_named: '나1', arm_bend: '나2', leg_bend: '나3', foot_dir: '나4', direction: '나5', limb_order: '나9', arm_ends: '나6', facing: '나7', ref_match: '가6', hands_intact: '가11', part_pure: '가12', ref_self: '가13' };
/** 질문마다 보고 답할 그림. 여기 없는 것은 번호 그림. */
const CHECK_SHOW: Partial<Record<AnatomyItem['check'], string>> = { direction: 'debug/reference.webp', limb_order: 'debug/reference.webp', ref_match: 'debug/reference.webp', ref_self: 'debug/reference.webp', hand_angle: 'debug/hands.webp', hand_named: 'debug/hands.webp', hands_intact: 'debug/hands.webp' };
export const gateShow = (check: AnatomyItem['check']): string => CHECK_SHOW[check] ?? 'debug/numbered.webp';

/**
 * 눈으로 보고 답할 질문의 이름. 공통 틀의 lookId로 만든다: look_<표 번호>_<어디>_<지문>.
 * about은 입력 그림들의 지문이다. 파츠 그림이나 기준 그림이 바뀌면 이름이 달라져서, 옛 그림을 보고 한 답으로 새 그림이 통과하지 못한다.
 * where: 파츠 이름. 두 발끝(나4)은 'feet', 시트가 보는 쪽(나7)은 'sheet'.
 * pieces: 그 질문이 본 조각의 번호. 답은 이름이 아니라 조각에 묶인다: 답한 뒤 parts에서 이름을 다른 조각으로 옮기면
 * 질문 이름이 달라져서, 보지 않은 조각이 옛 답으로 통과하지 못한다. 파츠 하나를 묻는 질문은 그 조각 하나, 두 발끝과 보는 쪽은 두 다리 조각.
 * 번호가 where에 이미 들어 있는 질문(hand_<번호>, wrist_<번호>, torso_<번호>)은 비워 둔다.
 */
export function gateLookId(table: string, where: string, about = '', pieces: number[] = []): string {
  return lookId({ id: table, label: '', grade: 'ask', pass: false, text: LOOK_TEXT[table] ?? '', where, about: boundAbout(about, pieces) });
}
/** 나9 질문의 '어디': 어느 조각이 R이고 어느 조각이 L인지. 예: limbs_5-6_9-10. */
export function limbsWhere(pairs: ReadonlyArray<{ idR: number; idL: number }>): string {
  return `limbs_${pairs.map(p => `${p.idR}-${p.idL}`).join('_')}`;
}
/** 그림들의 지문에 조각 번호를 더한다 (번호는 작은 것부터). */
function boundAbout(about: string, pieces: number[]): string {
  return pieces.length ? `${about}#${[...pieces].sort((a, b) => a - b).join(',')}` : about;
}

/** 사전 검수의 결과를 공통 판정 틀의 줄 목록으로 낸다. judge(anatomyLines(결과), answers.checks)로 판정할 수 있다. */
export function anatomyLines(r: AnatomyResult): CheckLine[] {
  return r.items.map(i => i.line).filter((l): l is CheckLine => !!l);
}

const PART_KO: Record<string, string> = { head: '머리', torso: '몸통', arm_R: '앞쪽 팔', arm_L: '뒤쪽 팔', hand_R: '앞쪽 손', hand_L: '뒤쪽 손', leg_R: '앞쪽 다리', leg_L: '뒤쪽 다리', hair_front: '앞머리', hair_back: '뒷머리' };

/**
 * 있어야 할 부위를 센 결과(naming.ts의 roster)를 검수 항목으로 바꾼다 (가4).
 * 없는데 적어 둔 것도 없거나 같은 이름이 둘이면 불합격이다. 없다고 까닭을 적어 둔 것과 같이 쓴다고 적어 둔 것은 지나가고, 적어 둔 말이 보고서에 남는다.
 */
export function rosterItems(roster: RosterEntry[], about = ''): AnatomyItem[] {
  return roster.map(r => {
    const ko = PART_KO[r.name] ?? r.name;
    const base = { check: 'roster' as const, part: r.name, id: r.ids[0] ?? 0, blocking: true, table: '가4', measured: { count: r.ids.length, state: r.state, ...(r.note ? { note: r.note } : {}) } as Record<string, number | string> };
    const item: AnatomyItem = r.state === 'present' ? { ...base, verdict: 'pass', why: `${ko} 파츠가 하나 있어요.` }
      : r.state === 'absent' ? { ...base, verdict: 'pass', why: `${ko} 파츠는 없다고 적어 두셨어요 (까닭: ${r.note}). 리그에서 빼요.` }
      : r.state === 'shared' ? { ...base, verdict: 'pass', why: `${ko} 파츠는 따로 없고, ${r.note}의 그림을 같이 쓴다고 적어 두셨어요.` }
      : r.state === 'duplicate' ? { ...base, verdict: 'fail', grade: 'error', code: 'PART_DUPLICATE', why: `${r.name}라는 이름이 ${r.ids.length}개 조각(${r.ids.join(', ')}번)에 붙어 있어요. 어느 것을 쓸지 알 수 없어요.` }
      : { ...base, verdict: 'fail', grade: 'error', code: 'PART_MISSING', why: `${ko}(${r.name}) 파츠가 시트에 없어요. 없다고 적어 둔 것도 없어요.` };
    item.line = checkLine({ id: '가4', label: CHECK_LABEL.roster, grade: 'error', pass: item.verdict === 'pass', text: item.why, where: r.name, ...(item.code ? { code: item.code } : {}), about, limits: LIMITS.roster });
    return item;
  });
}

export interface GateOptions {
  /**
   * 기준 그림과 견준 방향 판정. 주면 결과에 direction 항목으로 들어간다.
   * 뒤집힌 파츠는 불합격이고, 가리지 못한 파츠는 눈으로 보고 답해야 한다 (발끝으로 방향이 확인된 다리는 묻지 않는다).
   */
  direction?: DirectionFinding[];
  /** 두 팔과 두 다리의 앞뒤를 기준 그림에서 잰 것 (order.ts의 limbOrder). 주면 결과에 limb_order 항목 하나로 들어간다. */
  order?: OrderPair[];
  /** direction의 점수 차 기준 (보고서에 같이 적는다). */
  directionMargin?: number;
  /** 입력 그림들(파츠 그림과 기준 그림)의 지문. 눈으로 본 답을 그 그림에 묶는다. */
  about?: string;
  /**
   * 사용자가 직접 보고 확인한 손 (--human-hand). 파츠 번호 → 그려진 손의 쪽. 모델과 답보다 앞선다.
   * 답 파일은 비서가 쓰므로, 답 파일의 어떤 줄도 이 길을 대신하지 못한다.
   */
  human?: Record<string, HumanHand>;
  /** 손 종류 (--hand-kind). glove·mech면 증거 두 가지가 맞아야 하고, 윤곽이 대칭이어도 증거 없이 통과하지 않는다. 없으면 bare로 본다. */
  handKind?: HandKind;
  /** 검수자가 확인 기록(--hand-review)으로 확인한 쪽. 파츠 번호 → 쪽. 기록의 지문·증거 대조는 run이 한다. */
  handReview?: Record<string, HandSide>;
  /** 손일 수 있는데 손이 아닌 이름이 붙은 조각 (naming.ts의 hiddenHands). 사용자가 손이 아니라고(none) 확인해야 지나간다. */
  hiddenHands?: HiddenHand[];
  /** 있어야 할 부위를 센 결과 (naming.ts의 roster). 주면 결과에 roster 항목으로 들어간다. */
  roster?: RosterEntry[];
  /** 몸통 이름이 의심스러운 까닭 (torsoDoubt의 결과). 주면 리깅하기 전에 몸통이 어느 조각인지 묻는다. */
  torsoDoubt?: TorsoDoubt;
  /** 이미 찾은 팔, 다리, 손과 닮은 이름 없는 조각 (naming.ts의 extraParts). 주면 리깅하기 전에 부위가 더 그려진 시트인지 묻는다. */
  extras?: ExtraPart[];
  /** 시트의 조각 모두. 주면 한 조각에 다른 부위가 함께 그려지지 않았는지 묻는다 (가12). */
  pieces?: Array<{ id: number; name: string }>;
  /** 손 조각. 주면 손 그림이 온전한지 묻는다 (가11). 비어 있으면 묻지 않는다. */
  handPieces?: Array<{ id: number; name: string }>;
  /** 기준 그림에서 찾은 점수. 주면 또렷이 찾지 못한 파츠를 한 질문으로 묻는다 (가6). */
  matches?: PartMatch[];
  /** 기준 그림 자체를 잰 결과 (refcheck.ts). 주면 틀렸거나 재지 못한 것이 있을 때 한 질문으로 묻는다 (가13). 빈 목록은 아무것도 재지 못한 것이다. */
  refCheck?: RefFinding[];
}

export interface PartMatch { id: number; name: string; score: number }
const matchNeed = (name: string): number => (/^hand_/.test(name) ? HAND_MATCH : PART_MATCH);
/** 기준 그림에서 또렷이 찾지 못한 파츠 (가6). */
export const weakMatches = (list: PartMatch[]): PartMatch[] => list.filter(m => m.score < matchNeed(m.name));

/** problem이라고 답할 때 어느 조각인지 적는 칸의 이름과, 거기 적힌 조각 번호. 시트에 없는 번호는 버린다. */
export const whichKey = (look: string): string => `${look}_which`;
export function whichPieces<T extends { id: number }>(checks: Record<string, string> | undefined, look: string, pieces: T[]): T[] {
  const ids = new Set((String(checks?.[whichKey(look)] ?? '').match(/\d+/g) ?? []).map(Number));
  return pieces.filter(p => ids.has(p.id));
}

export interface TorsoDoubt { id: number; score: number; bigger: Array<{ id: number; name: string; times: number }> }

/**
 * 몸통 이름을 의심할 일인지 (가5). 뒷머리나 망토를 몸통이라고 부르고 진짜 몸통을 소품으로 두면, 엉뚱한 뼈대가 높은 점수로 나온다.
 * 몸통이라고 이름 붙인 조각이 기준 그림에서 맞지 않고(TORSO_MATCH 미만), 이름 없는 조각(소품) 가운데 그보다 넓은 것이 있을 때만 의심한다.
 * 큰 망토가 있어도 몸통이 기준 그림과 맞으면 의심하지 않는다.
 */
export function torsoDoubt(torso: { id: number; area: number; score: number } | undefined, props: Array<{ id: number; name: string; area: number }>): TorsoDoubt | undefined {
  if (!torso || torso.score >= TORSO_MATCH) return undefined;
  const bigger = props.filter(p => p.area > torso.area).map(p => ({ id: p.id, name: p.name, times: +(p.area / Math.max(1, torso.area)).toFixed(1) }));
  return bigger.length ? { id: torso.id, score: +torso.score.toFixed(2), bigger } : undefined;
}

const needOf = (side: 'R' | 'L'): HandSide => (side === 'R' ? 'right' : 'left');
const ko = (s: HandSide): string => (s === 'right' ? '오른손' : '왼손');
const armKo = (side: 'R' | 'L'): string => (side === 'R' ? '화면 앞쪽 팔(캐릭터의 오른팔)' : '화면 뒤쪽 팔(캐릭터의 왼팔)');
const SOURCE_KO: Record<string, string> = { model: '손 인식 모델', 'model+answer': '손 인식 모델과 눈 확인 답', answer: '눈 확인 답', human: '사용자가 --human-hand로 직접 확인한 답', evidence: '손 종류 증거 답', 'model+evidence': '손 인식 모델과 손 종류 증거', review: '손 종류 증거와 검수자 확인 기록' };

/** 손 하나에 대한 답을 읽는다. 쓸 수 없는 값(ok 같은 것)은 invalid에 적어, 무엇이 유효한 값인지 알려줄 수 있게 한다. */
export function readHandAnswer(id: number, checks: Record<string, string> | undefined): { side: HandSide | null; conflict: boolean; evidence: 'full' | 'weak' | 'none'; surface?: string; thumb?: string; fingers?: string; direct?: string; invalid: string[] } {
  const direct = checks?.[`hand_${id}_is`], surface = checks?.[`hand_${id}_surface`], thumb = checks?.[`hand_${id}_thumb_drawn`], fingers = checks?.[`hand_${id}_fingers`];
  const invalid: string[] = [];
  if (surface !== undefined && !['palm', 'back', 'unsure'].includes(surface)) invalid.push(`hand_${id}_surface='${surface}' (palm|back|unsure 중 하나여야 해요)`);
  if (thumb !== undefined && !['left', 'right', 'hidden', 'unsure'].includes(thumb)) invalid.push(`hand_${id}_thumb_drawn='${thumb}' (left|right|hidden|unsure 중 하나여야 해요)`);
  if (fingers !== undefined && !['up', 'down', 'sideways', 'unsure'].includes(fingers)) invalid.push(`hand_${id}_fingers='${fingers}' (up|down|sideways|unsure 중 하나여야 해요)`);
  if (checks?.[`hand_${id}_thumb`] !== undefined) invalid.push(`hand_${id}_thumb는 옛 이름이라 쓰지 않아요 (가운데 돌린 그림 기준이었어요). 그려진 그대로의 hand_${id}_thumb_drawn과 hand_${id}_fingers에 다시 답해 주세요`);
  if (direct !== undefined && !['right', 'left', 'unsure'].includes(direct)) invalid.push(`hand_${id}_is='${direct}' (right|left|unsure 중 하나여야 해요)`);
  const derived = sideFromEvidence(surface, thumb, fingers);
  const d = direct === 'right' || direct === 'left' ? direct : null;
  if (d && derived && d !== derived) return { side: null, conflict: true, evidence: 'full', surface, thumb, fingers, direct, invalid };
  return { side: d ?? derived, conflict: false, evidence: derived ? 'full' : d ? 'weak' : 'none', surface, thumb, fingers, direct, invalid };
}

/**
 * 사전 검수. 가릴 수 없는 것은 unknown, 정상이 아닌 것은 fail.
 * 손 좌우는 이 순서로 정한다:
 *  0. 한 장을 두 팔에 같이 쓰는 손(sharedAs)은 좌우가 있으면 불합격, 다른 이름이 붙은 손(opts.hiddenHands)은 사용자가 손이 아니라고 해야 통과.
 *  1. 사용자가 명령 옵션으로 직접 확인해 준 쪽 (opts.human, --human-hand). 답 파일로는 줄 수 없다.
 *  2. 손 인식 모델의 판정. 눈 확인 답이 있는데 모델과 다르면 정하지 않고 사람에게 넘긴다.
 *  3. 모델이 판정하지 못했으면 눈 확인 답. 다만 비서의 답만으로는 통과시키지 않는다: 반대로 답해도 도구가 알 수 없어서, 맞는 손이라는 답은 사용자의 확인을 기다린다 (HAND_HUMAN_NEEDED).
 *  장갑·기계 손(opts.handKind)은 모델이 못 알아보는 것이 정상이라, 엄지·면·표식 증거 두 가지 이상이 같은 쪽을 가리켜야 한다.
 *  이 증거 검사는 사용자 확인(opts.human) 경로에서도 건너뛰지 않는다: 증거가 모자라거나 어긋나거나 확인한 쪽과 다르면 막는다.
 *  증거가 맞아도 증거 답만으로는 통과하지 않고, 검수자 확인 기록(opts.handReview)·모델 판정·사용자 확인 중 하나가 그 쪽과 맞아야 한다 (HAND_REVIEW_NEEDED).
 * 손 두 개가 서로 반대여도 이름을 맞바꿔 통과시키지 않는다. 둘 다 반대쪽이면 불합격이다.
 */
export function anatomyGate(hands: HandInput[], arms: LimbInput[], legs: LimbInput[], checks: Record<string, string> | undefined, opts: GateOptions = {}): AnatomyResult {
  const items: AnatomyItem[] = opts.roster ? rosterItems(opts.roster, opts.about ?? '') : [];
  const handsSwapped = false;

  // 손.
  const kind = opts.handKind ?? 'bare', special = kind !== 'bare';
  const read = hands.map(h => {
    const asym = h.landmarks ? handAsymmetry(h.landmarks) : 1;
    const ans = readHandAnswer(h.id, checks), model = h.model;
    const told = opts.human?.[h.id], human = told === 'none' ? undefined : told;
    const ev = special ? evidenceVerdict(h.id, checks) : null, reviewed = opts.handReview?.[h.id];
    let side: HandSide | null = null, source = '', modelConflict = false, reviewConflict = false, humanConflict = false;
    if (special && ev?.side && model?.side && ev.side !== model.side) modelConflict = true;
    if (special && ev?.side && reviewed && reviewed !== ev.side) reviewConflict = true;
    if (special && ev?.side && human && ev.side !== human) humanConflict = true;
    if (human) { side = human; source = 'human'; }
    else if (special && ev) {
      if (ev.side && model?.side && !modelConflict) { side = ev.side; source = 'model+evidence'; }
      else if (ev.side && reviewed && !reviewConflict) { side = ev.side; source = 'review'; }
      else if (ev.side) { side = ev.side; source = 'evidence'; }
    }
    else if (!ans.conflict) {
      if (model?.side) { if (ans.side && ans.side !== model.side) modelConflict = true; else { side = model.side; source = ans.side ? 'model+answer' : 'model'; } }
      else if (ans.side) { side = ans.side; source = 'answer'; }
    }
    // 장갑·기계 손은 윤곽이 대칭이어도(엄지가 숨은 장갑 등) 증거 없이 통과하지 않는다.
    return { h, asym, symmetric: asym < HAND_SYMMETRIC && !human && !special, ans, model, ev, reviewed, side, source, modelConflict, reviewConflict, humanConflict };
  });
  const live = read.filter(r => !r.symmetric);
  const decided = live.filter(r => r.side);
  // 둘 다 반대쪽이어도 이름을 맞바꿔 통과시키지 않는다. 손이 좌우 바뀌어 그려진 그림이
  // 이름 맞바꿈과 --human-hand로 우회해 높은 점수를 받는 일이 있었다 (사용자 지적 2026-12-27).
  // 이름이 틀린 것이면 답 파일에서 이름을 고쳐 다시 실행하면 된다.
  // 한 손만 정해졌으면, 다른 손에 따라 바꿔 붙이면 되는 경우일 수 있어서 불합격을 미룬다.
  const pairPending = read.length === 2 && live.length === 2 && decided.length === 1;
  for (const r of read) {
    const { h, asym, ans, model } = r;
    const measured: Record<string, number | string> = { asymmetry: +asym.toFixed(3) };
    if (model) { measured.model = model.side ?? 'undecided'; measured.model_score = model.score; measured.model_presence = model.presence; }
    if (ans.surface) measured.surface = ans.surface;
    if (ans.thumb) measured.thumb = ans.thumb;
    if (ans.fingers) measured.fingers = ans.fingers;
    if (ans.direct) measured.is = ans.direct;
    if (special) { measured.hand_kind = kind; const mark = checks?.[`hand_${h.id}_mark`]; if (mark) measured.mark = mark; if (r.ev) measured.evidence_count = r.ev.agreeing; }
    const base = { check: 'hand_side' as const, part: h.name, id: h.id, blocking: true, measured, table: '나1' };
    const invalids = [...ans.invalid, ...(r.ev?.invalid ?? [])].filter((v, i, a) => a.indexOf(v) === i);
    const invalidNote = invalids.length && r.source !== 'human' ? ` 답 파일에 쓸 수 없는 값이 있어요: ${invalids.join(', ')}. 그 답은 쓰지 않았어요.` : '';
    if (r.symmetric) { items.push({ ...base, verdict: 'pass', why: `윤곽이 좌우 대칭이라(비대칭 ${(asym * 100).toFixed(1)}%) 오른손과 왼손의 구별이 없는 손 모양이에요.${invalidNote}` }); continue; }
    // 답 파일의 hand_<번호>_by는 비서도 적을 수 있어서 쓰지 않는다. 적혀 있으면 그렇다고 알린다.
    const byLine = checks?.[`hand_${h.id}_by`] !== undefined && r.source !== 'human' ? ` 답 파일의 hand_${h.id}_by는 사람의 확인으로 치지 않아요.` : '';
    const askHuman = `사용자가 debug/hands.webp를 직접 보고 정한 쪽을 --human-hand ${h.id}=right 또는 --human-hand ${h.id}=left로 주어야 해요.${byLine}`;
    if (special && r.ev?.conflict) { items.push({ ...base, verdict: 'unknown', code: 'HAND_EVIDENCE_CONFLICT', why: `${HAND_KO[kind]} 증거가 서로 다른 쪽을 가리켜요 (엄지 ${ans.thumb === 'left' ? '왼쪽' : '오른쪽'}, 보이는 면 ${ans.surface === 'palm' ? '손바닥' : ans.surface === 'back' ? '손등' : '모름'}, 표식 ${checks?.[`hand_${h.id}_mark`] === 'palm' ? '손바닥 쪽' : checks?.[`hand_${h.id}_mark`] === 'back' ? '손등 쪽' : '모름'}). debug/hands.webp를 다시 보고 증거 답을 고쳐 주세요. 두 손이 모두 반대쪽이면 그림의 손 좌우가 바뀐 것이니 다시 받아야 해요.${invalidNote}` }); continue; }
    if (special && r.reviewConflict) { items.push({ ...base, verdict: 'unknown', code: 'HAND_REVIEW_CONFLICT', why: `증거 답은 ${ko(r.ev!.side!)}인데 검수자 확인 기록은 ${ko(r.reviewed!)}이에요. 둘이 달라서 리깅을 시작하지 않아요. 검수자에게 debug/hands.webp를 다시 보여 주고 기록을 새로 받아 주세요.${invalidNote}` }); continue; }
    if (special && r.humanConflict) { items.push({ ...base, verdict: 'unknown', code: 'HAND_EVIDENCE_CONFLICT', why: `${HAND_KO[kind]} 증거 두 가지 이상은 ${ko(r.ev!.side!)}을 가리키는데 사용자 확인(--human-hand)은 ${ko(r.side!)}이에요. 장갑·기계 손은 사용자 확인 경로에서도 증거 검사를 건너뛰지 않아요. debug/hands.webp를 다시 보고 증거 답과 확인한 쪽 가운데 틀린 쪽을 고쳐 주세요.${invalidNote}` }); continue; }
    if (special && r.ev && r.ev.missing.length) { items.push({ ...base, verdict: 'unknown', code: 'HAND_EVIDENCE_NEEDED', why: `${HAND_KO[kind]}은 엄지가 붙은 쪽과 손등/손바닥 표식, 증거 두 가지가 같은 쪽을 가리켜야 가릴 수 있는데 ${r.ev.missing.join(', ')} 증거가 모자라요. debug/hands.webp를 보고 questions.json의 손 증거 질문에 답해 주세요. 사용자 확인(--human-hand)이 있어도 이 증거 검사는 건너뛰지 않아요. 엄지가 안 보이게 그려진 손이면 엄지 돌출이 보이게 다시 받아야 해요.${invalidNote}` }); continue; }
    if (!special && ans.conflict && r.source !== 'human') { items.push({ ...base, verdict: 'unknown', code: 'HAND_ANSWER_CONFLICT', why: `답이 서로 맞지 않아요: ${ans.surface === 'palm' ? '손바닥' : '손등'}이 보이고 엄지가 그려진 그대로 ${ans.thumb === 'left' ? '왼쪽' : '오른쪽'}에 있고 손가락이 ${ans.fingers === 'down' ? '아래' : '위'}를 향하면 ${ko(sideFromEvidence(ans.surface, ans.thumb, ans.fingers)!)}인데, ${ko(ans.direct as HandSide)}이라고 답했어요. 큰 그림을 다시 보고 답해 주세요. 두 손이 모두 반대쪽이면 그림의 손 좌우가 바뀐 것이니 다시 받아야 해요.${invalidNote}` }); continue; }
    if (r.modelConflict) { items.push({ ...base, verdict: 'unknown', code: 'HAND_MODEL_CONFLICT', why: `손 인식 모델은 ${ko(model!.side!)}으로 판정했는데(점수 ${model!.score.toFixed(2)}) ${special ? '증거 답' : '눈 확인 답'}은 ${ko(special ? r.ev!.side! : ans.side!)}이에요. 둘이 달라서 리깅을 시작하지 않아요. ${askHuman}${invalidNote}` }); continue; }
    if (!r.side) { items.push({ ...base, verdict: 'unknown', code: 'HAND_SIDE_UNKNOWN', why: `오른손인지 왼손인지 아직 확인되지 않았어요.${model ? ` 손 인식 모델은 판정하지 못했어요: ${model.why}` : ''} debug/hands.webp를 보고 답하고, ${askHuman}${invalidNote}` }); continue; }
    measured.side = r.side; measured.source = r.source;
    if (r.source === 'answer') measured.evidence = ans.evidence;
    const need = needOf(h.side), by = SOURCE_KO[r.source] ?? r.source;
    if (r.side === need && r.source === 'answer') items.push({ ...base, verdict: 'unknown', code: 'HAND_HUMAN_NEEDED', why: `눈 확인 답은 ${ko(r.side)}이라 ${armKo(h.side)}에 맞지만, 손 인식 모델이 확인하지 못한 손이라 비서의 답만으로는 리깅하지 않아요 (반대로 답해도 도구가 알 수 없어요). ${askHuman}${invalidNote}` });
    else if (r.side === need && r.source === 'evidence') items.push({ ...base, verdict: 'unknown', code: 'HAND_REVIEW_NEEDED', why: `${HAND_KO[kind]} 증거 ${r.ev!.agreeing}가지가 ${ko(r.side)}을 가리켜 ${armKo(h.side)}에 맞지만, 만든 쪽의 증거 답만으로는 리깅하지 않아요. 검수자가 debug/hands.webp를 보고 남긴 확인 기록을 --hand-review <기록.json>으로 주어야 해요 (기록은 이 그림과 증거 답에 묶여요).${invalidNote}` });
    else if (r.side === need) items.push({ ...base, verdict: 'pass', why: `${ko(r.side)}이고 ${armKo(h.side)}에 붙어요 (${by}).${invalidNote}` });
    else if (pairPending) items.push({ ...base, verdict: 'unknown', code: 'HAND_PAIR_PENDING', why: `이 손은 ${ko(r.side)}으로 판정됐는데(${by}) ${armKo(h.side)}에는 ${ko(need)}이 붙어야 해요. 다만 다른 손이 아직 확인되지 않아, 두 손을 바꿔 붙이면 되는 경우인지 그림을 다시 받아야 하는 경우인지 알 수 없어요. 다른 손의 답이 필요해요.${invalidNote}` });
    else items.push({ ...base, verdict: 'fail', code: 'HAND_WRONG_SIDE', why: `${ko(r.side)}으로 그려져 있는데 ${armKo(h.side)}에 붙는 손이라 ${ko(need)}이어야 해요 (${by}). 두 손이 모두 반대쪽이면 그림의 손 좌우가 바뀐 것이니 다시 받아야 해요 (이름만 틀린 것이면 답 파일에서 두 손 이름을 고쳐 다시 실행하세요).${invalidNote}` });
  }
  // 한 장을 두 팔에 같이 쓰는 손(same_as): 좌우가 있는 손은 어느 쪽이든 한 팔에는 반대쪽 손이 된다. 누가 어느 쪽이라고 답해도 달라지지 않으니 묻지 않고 막는다.
  for (const r of read) if (r.h.sharedAs && !r.symmetric) {
    const side = r.h.sharedAs === 'hand_R' ? 'R' : 'L';
    items.push({ check: 'hand_side', part: r.h.sharedAs, id: r.h.id, blocking: true, table: '나1', measured: { asymmetry: +r.asym.toFixed(3) }, verdict: 'fail', code: 'HAND_SHARED_TWO_SIDES', why: `${r.h.id}번 ${r.h.name}의 그림을 ${armKo(side)}에도 같이 쓰라고 적어 두셨는데(same_as), 이 손은 오른손과 왼손의 구별이 있는 모양이에요. 한 장으로 두 팔에 붙이면 한쪽은 반대쪽 손이 돼요.` });
  }
  // 손 조각을 다른 이름으로 부르면 위의 손 검사를 하나도 받지 않는다. 이름은 답 파일에서 오므로, 손이 아니라는 말은 사용자에게서만 받는다.
  const HIDDEN_WHY: Record<HiddenHand['why'], string> = { read: '도구는 이 조각을 손으로 읽었어요', model: '손 인식 모델이 이 조각을 손으로 알아봤어요', size: '손만 한 조각인데, 손 자리가 비었거나 손인지 확인되지 않은 조각이 채우고 있어요', human: '사용자가 이 조각을 손이라고 했어요' };
  for (const p of opts.hiddenHands ?? []) {
    const told = opts.human?.[p.id], base = { check: 'hand_named' as const, part: p.name, id: p.id, blocking: true, table: '나1', measured: { suspect: p.why, ...(told ? { source: 'human' } : {}) } };
    if (told === 'none') items.push({ ...base, verdict: 'pass', why: `사용자가 직접 보고 손이 아니라고 확인했어요 (${HIDDEN_WHY[p.why]}).` });
    else if (told) items.push({ ...base, verdict: 'fail', code: 'HAND_MISNAMED', why: `사용자가 ${ko(told)}이라고 확인한 조각인데 ${p.name}라는 이름이 붙어 있어요. 이대로 리깅하면 손 검사를 하나도 받지 않아요.` });
    else items.push({ ...base, verdict: 'unknown', code: 'HAND_RENAMED', why: `${HIDDEN_WHY[p.why]}. 그런데 ${p.name}라는 이름이 붙어 있어 손 검사를 받지 않아요. 손이 맞으면 parts에서 hand_R이나 hand_L로 고치고, 손이 아니면 사용자가 debug/hands.webp를 직접 보고 --human-hand ${p.id}=none으로 확인해 주어야 해요.` });
  }

  /**
   * 눈으로 보고 답하는 항목. 답이 ok면 통과, problem이면 불합격(막음), 답이 없으면 등급대로 남는다:
   * ask는 답이 있어야 리깅하고(막음), warn은 리깅은 하되 답이 있어야 합격한다.
   */
  const look = (base: Omit<AnatomyItem, 'verdict' | 'why' | 'blocking'>, grade: 'ask' | 'warn', where: string, limits: Limit | Limit[] | undefined, o: { ask: string; openCode: string; open: string; ok: string; problemCode: string; problem: string }, pieces?: number[]): void => {
    const table = base.table ?? CHECK_TABLE[base.check];
    // 답을 조각에 묶는다: 파츠 하나를 묻는 질문은 그 조각의 번호, 여러 조각을 묻는 질문은 넘겨받은 번호들.
    const about = boundAbout(opts.about ?? '', pieces ?? (where === base.part ? [base.id] : []));
    const line = checkLine({ id: table, label: CHECK_LABEL[base.check], grade, pass: false, text: LOOK_TEXT[table] ?? '', where, code: o.openCode, show: gateShow(base.check), about, limits });
    const key = lookId(line);
    const ans = lookAnswer(checks, key);
    const measured = { ...base.measured, ...(ans ? { answer: ans } : {}) };
    const common = { ...base, table, measured, look: key, ask: o.ask, line };
    if (ans === 'ok') items.push({ ...common, blocking: true, verdict: 'pass', why: o.ok });
    else if (ans === 'problem') items.push({ ...common, blocking: true, verdict: 'fail', grade: 'error', code: o.problemCode, why: o.problem });
    else items.push({ ...common, blocking: grade === 'ask', verdict: 'unknown', grade, code: o.openCode, why: o.open });
  };

  // 손이 붙는 각도(나15): 조립할 때 손을 윤곽에서 찾은 손목 쪽으로 팔에 잇는다. 그래서 손목을 반대쪽 끝에서 찾으면 손이 거꾸로 붙는다.
  // 리그에서 재면 늘 반듯하게 나오므로, 윤곽과 따로 잰 두 번째 눈(손 인식 모델이 찾은 손끝 방향)과 견준다.
  // 모델이 손으로 알아보지 못했거나 둘이 반대면, 계산으로 정하지 않고 그림을 보고 답하게 한다.
  for (const h of hands) {
    if (h.pointing === undefined) continue;
    const contour = h.landmarks?.dir, p = h.pointing;
    const seen = !!p && !!p.dir && p.presence >= HAND_SEEN;
    const angle = seen && contour ? Math.acos(Math.max(-1, Math.min(1, (p!.dir![0] * contour[0] + p!.dir![1] * contour[1]) / ((Math.hypot(p!.dir![0], p!.dir![1]) || 1) * (Math.hypot(contour[0], contour[1]) || 1))))) * 180 / Math.PI : null;
    const measured: Record<string, number | string> = { ...(p ? { model_presence: +p.presence.toFixed(2) } : { model: 'off' }), ...(angle !== null ? { angle_deg: +angle.toFixed(0), limit_deg: HAND_REVERSED } : {}), ...(h.flipped ? { wrist_end: h.flipped === 'model' ? 'flipped_by_model' : 'flipped' } : {}) };
    const base = { check: 'hand_angle' as const, part: h.name, id: h.id, measured, table: '나15' };
    const where = `hand_${h.id}`;
    const key = gateLookId('나15', where, opts.about ?? '');
    const ans = lookAnswer(checks, key);
    const passLine = (text: string): CheckLine => checkLine({ id: '나15', label: CHECK_LABEL.hand_angle, grade: 'error', pass: true, text, where, about: opts.about ?? '', limits: LIMITS.handReversed });
    if (ans) {
      // 그림을 보고 답했다. ok면 찾은 끝이 손목이고, problem이면 반대쪽 끝이 손목이라 바꿔 놓았다 (run이 손 자리를 그렇게 다시 잰다). 어느 쪽이든 손목은 정해졌다.
      const why = ans === 'ok' ? '그림을 보고, 도구가 찾은 끝이 손목이 맞다고 답했어요.' : '그림을 보고, 도구가 손목을 반대쪽 끝에서 찾았다고 답했어요. 반대쪽 끝을 손목으로 바꿔 붙여요.';
      items.push({ ...base, measured: { ...measured, answer: ans }, blocking: true, verdict: 'pass', why, look: key, line: passLine(why) });
    } else if (seen && angle !== null && angle <= HAND_REVERSED) {
      const fixed = h.flipped === 'model' ? ' 윤곽만으로는 손목을 반대쪽 끝에서 찾았는데, 모델이 손끝을 또렷이 반대쪽으로 봐서 반대쪽 끝을 손목으로 바꿔 썼어요.' : '';
      if (angle > HAND_WRIST_WARN) {
        // 같은 끝이기는 하지만 손목이 굽을 수 있는 범위(80도)를 넘게 꺾여 붙는다: 만들기는 하되, 그림을 보고 답해야 합격한다.
        look(base, 'warn', `wrist_${h.id}`, LIMITS.handWrist, {
          ask: `${h.id}번 파츠(${h.name}): 손끝 방향이 팔에 이어지는 방향과 ${angle.toFixed(0)}도 벌어져 붙어요 (손목이 굽는 범위는 ${HAND_WRIST_WARN}도까지). debug/hands.webp와 후보 그림에서 이 손을 보고, 손이 팔에 자연스럽게 이어지면 ok, 손이 옆이나 거꾸로 붙었으면 problem.`,
          openCode: 'HAND_ANGLE_REVIEW', open: `손끝 방향이 팔과 ${angle.toFixed(0)}도 벌어져 붙어요 (${HAND_WRIST_WARN}도 초과). 그림을 보고 답해야 합격해요.${fixed}`,
          ok: `손끝 방향이 팔과 ${angle.toFixed(0)}도 벌어져 붙지만, 그림을 보고 괜찮다고 답했어요.`,
          problemCode: 'HAND_ANGLE_WRONG', problem: `손끝 방향이 팔과 ${angle.toFixed(0)}도 벌어져 붙고, 그림을 보고 손이 잘못 붙었다고 답했어요. 손 그림을 손목이 한쪽 끝에 오게 다시 받아 주세요.`,
        });
      } else {
        const why = `손 인식 모델이 찾은 손끝 방향과 손목에서 손끝으로 가는 방향이 ${angle.toFixed(0)}도 차이예요. 손이 팔에 맞는 쪽으로 붙어요.${fixed}`;
        items.push({ ...base, blocking: true, verdict: 'pass', why, line: passLine(why) });
      }
    } else {
      const clash = seen && angle !== null;
      const seenWhy = clash
        ? `손 인식 모델은 손끝이 반대쪽을 향한다고 봐요 (윤곽에서 찾은 방향과 ${angle!.toFixed(0)}도 차이). 도구가 손목을 반대쪽 끝에서 찾았을 수 있어요.`
        : p ? `손 인식 모델이 이 그림을 손으로 또렷이 알아보지 못해서(알아본 정도 ${p.presence.toFixed(2)}, 기준 ${HAND_SEEN}), 손목을 맞는 끝에서 찾았는지 견줄 것이 없어요.` : '손 인식 모델을 돌리지 않아서, 손목을 맞는 끝에서 찾았는지 견줄 것이 없어요.';
      look(base, 'ask', where, clash ? [LIMITS.handReversed, LIMITS.handSeen] : LIMITS.handSeen, {
        ask: `${h.id}번 파츠(${h.name}): debug/hands.webp의 가운데 그림은 도구가 찾은 손목이 아래로 가게 돌린 그림이에요. 그 그림에서 정말 손목(팔에 이어지는 끝)이 아래에 있나요? ${seenWhy} 손목이 아래에 있으면 ok, 손목이 위에 있으면(손끝이 아래를 보면) problem이라고 답해 주세요. problem이라고 답하면 반대쪽 끝을 손목으로 바꿔 붙여요.`,
        openCode: 'HAND_WRIST_UNSURE', open: `${seenWhy} 이대로 리깅하면 손이 팔에 거꾸로 붙을 수 있어서, 그림을 보고 답해야 리깅해요.`,
        ok: '', problemCode: 'HAND_WRIST_UNSURE', problem: '',
      });
    }
  }

  // 더 있는 부위(가4): 이름 없는 조각이 이미 찾은 팔, 다리, 손과 닮았으면, 부위가 하나 더 그려진 시트인지 묻는다 (--no-ask로도 못 건너뛴다).
  for (const e of opts.extras ?? []) {
    const kind = /^arm/.test(e.like) ? '팔' : /^leg/.test(e.like) ? '다리' : '손';
    look({ check: 'extra_part', part: e.name, id: e.id, measured: { like: e.like, like_id: e.likeId }, table: '가4' }, 'ask', `extra_${e.id}`, LIMITS.extraLike, {
      ask: `이름 없는 ${e.id}번 조각이 ${e.likeId}번 ${e.like}와 모양과 크기가 닮았어요. ${kind}이 하나 더 그려진 시트일 수 있어요. debug/numbered.webp를 보고, ${e.id}번이 ${kind}이 아니라 소품이면 ok, ${kind}이 하나 더 그려진 것이면 problem.`,
      openCode: 'PART_EXTRA_UNSURE', open: `이름 없는 ${e.id}번 조각이 ${e.likeId}번 ${e.like}와 모양과 크기가 닮았어요. ${kind}이 하나 더 그려진 시트인지 그림을 보고 답해야 리깅해요.`,
      ok: `${e.id}번 조각은 ${e.like}와 닮았지만, 그림을 보고 ${kind}이 아니라 소품이라고 답했어요.`,
      problemCode: 'PART_EXTRA', problem: `그림을 보고 ${e.id}번 조각은 하나 더 그려진 ${kind}이라고 답했어요. 사람형 리그에는 ${kind}이 좌우 하나씩만 있어요. 쓰지 않을 ${kind}을 시트에서 빼고 다시 받거나, 쓸 조각이 이것이면 answers.json의 parts에서 이름을 바꿔 주세요.`,
    });
  }

  // 몸통 이름(가5): 몸통이 기준 그림에서 맞지 않고 이름 없는 더 넓은 조각이 있으면, 리깅하기 전에 몸통이 어느 조각인지 묻는다.
  if (opts.torsoDoubt) {
    const d = opts.torsoDoubt, big = d.bigger.map(b => `${b.id}번 ${b.name}(몸통의 ${b.times}배 넓이)`).join(', ');
    look({ check: 'torso_name', part: 'torso', id: d.id, measured: { match: d.score, match_needed: TORSO_MATCH, bigger: d.bigger.map(b => b.id).join(',') }, table: '가5' }, 'ask', `torso_${d.id}`, LIMITS.torsoMatch, {
      ask: `${d.id}번 조각을 몸통(torso)이라고 이름 붙였는데, 기준 그림에서 맞는 자리를 찾지 못했어요 (맞춤 점수 ${d.score.toFixed(2)}, ${TORSO_MATCH} 이상이어야 찾은 것). 그리고 이름 없는 ${big}이 그보다 넓어요. 뒷머리나 망토를 몸통으로 잘못 부른 것일 수 있어요. debug/numbered.webp를 보고, ${d.id}번이 몸통이 맞으면 ok, 몸통이 다른 조각이면 problem (그러면 answers.json의 parts에서 진짜 몸통에 torso라고 적고 다시 실행해요).`,
      openCode: 'TORSO_NAME_UNSURE', open: `몸통이라고 이름 붙인 ${d.id}번 조각이 기준 그림에서 맞지 않고(맞춤 점수 ${d.score.toFixed(2)}), 이름 없는 ${big}이 더 넓어요. 몸통이 어느 조각인지 그림을 보고 답해야 리깅해요.`,
      ok: `몸통이 기준 그림에서 잘 맞지 않았지만(맞춤 점수 ${d.score.toFixed(2)}), 그림을 보고 ${d.id}번이 몸통이 맞다고 답했어요.`,
      problemCode: 'TORSO_MISNAMED', problem: `그림을 보고 ${d.id}번 조각은 몸통이 아니라고 답했어요. answers.json의 parts에서 진짜 몸통 조각에 torso라고 적고, ${d.id}번에는 맞는 이름(예: hair_back)을 적어 다시 실행하세요. 그림을 다시 받을 일은 아니에요.`,
    });
  }

  /** 방금 넣은 "문제 있음" 항목을 답에 적힌 조각마다 하나씩으로 바꾼다. 질문은 하나로 남긴다. */
  const spread = (bad: Array<{ id: number; name: string }>, why: (p: { id: number; name: string }) => string): void => {
    const first = items.pop()!;
    bad.forEach((p, i) => { const { look: _l, ask: _a, line: _n, ...rest } = first; items.push({ ...(i ? rest : first), part: p.name, id: p.id, why: why(p) }); });
  };
  const isBad = (): boolean => items[items.length - 1].verdict === 'fail';
  const nameOf = (p: { id: number; name: string }): string => `${p.id}번 ${p.name}`;

  // 손 그림(가11): 손 인식 모델은 망가진 손에서도 점을 모두 찾아서, 숫자로 합격시키지 않고 늘 눈으로 보게 한다. 두 손을 한 질문으로 묻는다.
  if (opts.handPieces?.length) {
    const hs = opts.handPieces, list = hs.map(nameOf).join(', ');
    look({ check: 'hands_intact', part: 'hands', id: 0, measured: { hands: hs.map(h => h.id).join(',') } }, 'ask', 'hands', undefined, {
      ask: `손 그림이 온전한가요 (${list})? debug/hands.webp를 크게 보고 손마다 손가락을 세어 주세요. 손가락이 여섯이거나, 손가락끼리 녹아 붙었거나, 끊겼거나, 엄지가 둘이면 problem. 일부러 네 손가락으로 그린 그림체, 주먹이나 물건을 쥐어 몇 개가 가려진 손은 ok. problem이면 어느 손인지 번호를 같은 이름 뒤에 _which를 붙인 칸에 적어 주세요 (예: "${hs[0].id}"). 적지 않으면 모든 손을 다시 받으라고 해요.`,
      openCode: 'HAND_DRAWING_UNSEEN', open: `손 그림이 온전한지(손가락 수, 녹아 붙은 손가락) 아직 보지 않았어요 (${list}). 손 인식 모델은 망가진 손에서도 점을 모두 찾아서 계산으로는 알 수 없어요. 그림을 보고 답해야 리깅해요.`,
      ok: `그림을 보고 손 그림이 온전하다고 답했어요 (${list}).`,
      problemCode: 'HAND_BROKEN', problem: '그림을 보고 손 그림이 온전하지 않다고 답했어요.',
    }, hs.map(h => h.id));
    if (isBad()) { const w = whichPieces(checks, items[items.length - 1].look!, hs); spread(w.length ? w : hs, p => `그림을 보고 ${nameOf(p)}의 손 그림이 온전하지 않다고 답했어요 (손가락 수가 다르거나 녹아 붙음).`); }
  }

  // 섞인 부위(가12): 몸통에 팔이 남아 있으면 팔을 들 때 팔이 셋이 된다. 시트 전체를 한 질문으로 묻는다.
  if (opts.pieces?.length) {
    const ps = opts.pieces;
    look({ check: 'part_pure', part: 'parts', id: 0, measured: { pieces: ps.length } }, 'ask', 'parts', undefined, {
      ask: `한 조각에 다른 부위가 함께 그려진 것이 있나요? debug/numbered.webp의 조각 ${ps.length}개를 하나씩 봐 주세요. 몸통에 팔이나 손이 남아 있거나, 팔에 손이, 머리에 몸이, 손에 무기가 붙어 있으면 problem. 저마다 한 부위만 있으면 ok. 몸통의 목과 어깨 끝, 팔 밑까지 빈틈없이 그린 옆구리, 발이 달린 다리, 손목 그루터기는 괜찮아요. problem이면 어느 조각인지 번호를 같은 이름 뒤에 _which를 붙인 칸에 적어 주세요 (예: "${ps[0].id}").`,
      openCode: 'PART_MIXED_UNSEEN', open: '한 조각에 다른 부위가 함께 그려지지 않았는지(예: 몸통에 남은 팔) 아직 보지 않았어요. 그림을 보고 답해야 리깅해요.',
      ok: '그림을 보고 조각마다 한 부위만 그려져 있다고 답했어요.',
      problemCode: 'PART_MIXED', problem: '그림을 보고 다른 부위가 함께 그려진 조각이 있다고 답했어요. 어느 조각인지 적지 않아 요청서는 만들지 못했어요. 질문 이름 뒤에 _which를 붙인 칸에 조각 번호를 적어 다시 실행하면 요청서를 내요.',
    }, []);
    if (isBad()) { const w = whichPieces(checks, items[items.length - 1].look!, ps); if (w.length) spread(w, p => `그림을 보고 ${nameOf(p)} 조각에 다른 부위가 함께 그려져 있다고 답했어요. 이대로 움직이면 남은 부위가 겹쳐 보여요.`); }
  }

  // 기준 그림에서 파츠를 찾았는가(가6): 못 찾은 파츠를 모두 한 질문으로 묻는다. 몸통 이름을 따로 묻는 중이면(가5) 몸통은 거기서 답한다.
  // 묻는 것은 기준 그림 전체가 같은 캐릭터인지라, 답은 못 찾은 조각 목록이 아니라 그림들(about)에만 묶는다:
  // 다른 답을 넣어 다시 돌리면 못 찾은 파츠가 달라질 수 있는데, 그때마다 같은 그림을 다시 묻지 않는다.
  if (opts.matches) {
    const weak = weakMatches(opts.matches).filter(m => !(opts.torsoDoubt && m.name === 'torso'));
    const say = weak.map(m => `${nameOf(m)}(${(Math.floor(m.score * 100) / 100).toFixed(2)})`).join(', ');
    const base = { check: 'ref_match' as const, part: 'reference', id: 0, measured: { found: opts.matches.length - weak.length, not_found: weak.length } };
    if (!weak.length) items.push({ ...base, table: '가6', blocking: true, verdict: 'pass', why: `파츠 ${opts.matches.length}개를 기준 그림에서 모두 찾았어요 (맞춤 점수 ${PART_MATCH} 이상, 손은 ${HAND_MATCH} 이상).`, line: checkLine({ id: '가6', label: CHECK_LABEL.ref_match, grade: 'ask', pass: true, text: '기준 그림에서 모두 찾음', where: 'match', about: opts.about ?? '', limits: [LIMITS.partMatch, LIMITS.handMatch] }) });
    else look(base, 'ask', 'match', [LIMITS.partMatch, LIMITS.handMatch], {
      ask: `기준 그림이 이 파츠들과 같은 캐릭터, 같은 옷인가요? 기준 그림에서 또렷이 찾지 못한 파츠가 ${opts.matches.length}개 가운데 ${weak.length}개 있어요: ${say} (괄호 안은 맞춤 점수, ${PART_MATCH} 이상이면 찾은 것, 손은 ${HAND_MATCH}). debug/reference.webp의 왼쪽(기준 그림)과 debug/numbered.webp의 파츠를 견줘 보고, 같은 캐릭터인데 가려졌거나(망토에 반쯤 가린 뒷머리) 자세가 달라서 못 찾은 것이면 ok, 다른 캐릭터이거나 옷, 머리 모양이 다르면 problem.`,
      openCode: 'REF_MATCH_UNSURE', open: `기준 그림에서 또렷이 찾지 못한 파츠가 있어요: ${say}. 다른 캐릭터의 그림일 수 있어서, 그림을 보고 답해야 리깅해요.`,
      ok: `기준 그림에서 또렷이 찾지 못한 파츠가 있지만(${say}), 그림을 보고 같은 캐릭터가 맞다고 답했어요.`,
      problemCode: 'REF_OTHER_CHARACTER', problem: `그림을 보고 기준 그림이 이 파츠들과 다른 캐릭터(또는 다른 옷)라고 답했어요. 찾지 못한 파츠: ${say}. 파츠를 다시 그릴 일이 아니라 기준 그림을 바꿀 일이에요.`,
    }, []);
  }

  // 기준 그림 자체(가13): 손 좌우, 팔꿈치, 무릎, 발끝을 기준 그림에서도 재고, 틀렸거나 재지 못한 것이 있으면 한 질문으로 묻는다.
  // 가6과 같이 묻는 것은 기준 그림 전체라, 답은 틀려 보이는 곳 목록이 아니라 그림들(about)에만 묶고 질문 이름도 하나로 둔다:
  // 재지 못한 것만 있던 실행에서 답한 뒤, 틀려 보이는 곳이 새로 재져도 같은 그림을 다시 묻지 않는다.
  if (opts.refCheck) {
    const f = opts.refCheck, wrong = f.filter(x => x.state === 'wrong'), open = f.filter(x => x.state === 'unmeasured');
    const text = (l: RefFinding[]): string => l.map(x => x.why).join('; ');
    const REF_KO: Record<RefFinding['what'], string> = { hand: '손', elbow: '팔꿈치', knee: '무릎', foot: '발끝' };
    const lost = open.map(x => `${x.part.endsWith('_R') ? '앞쪽' : '뒤쪽'} ${REF_KO[x.what]}`).join(', ');
    const base = { check: 'ref_self' as const, part: 'reference', id: 0, measured: { ref_ok: f.length - wrong.length - open.length, ref_wrong: wrong.length, ref_unmeasured: open.length } };
    if (f.length && !wrong.length && !open.length) items.push({ ...base, table: '가13', blocking: true, verdict: 'pass', why: `기준 그림의 손, 팔꿈치, 무릎, 발끝이 모두 바른 방향이에요 (${text(f)}).` });
    else look(base, 'ask', 'ref', undefined, {
      ask: `기준 그림 자체가 맞게 그려졌나요?${wrong.length ? ` 재 보니 틀려 보이는 곳이 있어요: ${text(wrong)}. 특히 잘 봐 주세요.` : ''}${open.length ? ` 가려졌거나 또렷하지 않아 계산으로 재지 못한 곳: ${lost}.` : ''} debug/reference.webp의 왼쪽(기준 그림)과 debug/hands.webp의 오른쪽 큰 기준 그림을 보고, 화면 앞쪽 팔에 오른손, 뒤쪽 팔에 왼손이 달려 있고, 팔꿈치와 무릎이 거꾸로 꺾이지 않고, 두 발끝이 캐릭터가 보는 쪽(오른쪽)이면 ok, 왼손이 둘이거나 하나라도 틀리면 problem. 손이 망토나 몸에 가려 보이지 않는 것은 틀린 것이 아니에요: 보이는 것이 맞으면 ok. 가리지 못하겠으면 unsure로 두고 사람에게 물어 주세요.`,
      openCode: 'REF_UNSURE', open: `${wrong.length ? `기준 그림에 틀려 보이는 곳이 있어요: ${text(wrong)}. ` : ''}${open.length ? `기준 그림에서 재지 못한 곳이 있어요 (가려졌거나 또렷하지 않음): ${lost}. ` : ''}${f.length ? '' : '기준 그림 자체를 재지 못했어요. '}기준 그림이 틀리면 틀린 것을 정답으로 삼게 되니, 그림을 보고 답해야 리깅해요.`,
      ok: `그림을 보고 기준 그림이 맞게 그려졌다고 답했어요.${wrong.length ? ` 재 본 값은 달랐어요: ${text(wrong)}.` : ''}`,
      problemCode: 'REF_WRONG', problem: `그림을 보고 기준 그림 자체가 틀리게 그려졌다고 답했어요.${wrong.length ? ` 재 본 것: ${text(wrong)}.` : ''} 틀린 그림을 정답으로 삼을 수 없으니, 기준 그림부터 고쳐 주세요.`,
    }, []);
  }

  // 팔꿈치(나2)와 무릎(나3): 파츠 안에서 굽은 방향.
  /** 파츠 → 거꾸로 굽은 각도 (양수가 거꾸로). 좌우 방향을 물을 때 까닭에 같이 적는다. */
  const bendOf = new Map<string, number>();
  const bend = (l: LimbInput, kind: 'arm' | 'leg'): void => {
    const b = limbBendDeg(l.landmarks);
    const arm = kind === 'arm';
    const warn = arm ? ELBOW_WARN : KNEE_WARN, error = arm ? ELBOW_ERROR : KNEE_ERROR;
    const base = { check: (arm ? 'arm_bend' : 'leg_bend') as 'arm_bend' | 'leg_bend', part: l.name, id: l.id, table: arm ? '나2' : '나3' };
    const joint = arm ? '팔꿈치' : '무릎';
    if (b === null) { items.push({ ...base, blocking: true, verdict: 'pass', measured: {}, why: `굽은 자리를 잴 수 없을 만큼 곧은 파츠예요.` }); return; }
    // 팔은 음수(아래팔이 앞으로), 다리는 양수(정강이가 뒤로)가 정상.
    const wrong = arm ? b : -b;
    bendOf.set(l.name, wrong);
    const measured = { bend_deg: +b.toFixed(1), warn_deg: warn, limit_deg: error };
    const how = arm ? '아래팔이 캐릭터의 등 쪽으로 꺾임' : '정강이가 앞으로 꺾임';
    const rule = arm ? '팔꿈치는 아래팔이 앞으로 접히는 방향으로만 굽어요.' : '무릎은 정강이가 뒤로 접히는 방향으로만 굽어요.';
    const code = arm ? 'ARM_BENT_BACKWARD' : 'LEG_BENT_FORWARD';
    if (wrong > error) items.push({ ...base, measured, blocking: true, verdict: 'fail', grade: 'error', code, why: `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 꺾여 그려져 있어요 (${how}). ${rule} 사람의 ${joint}는 ${error}도보다 더 젖혀지지 않아요.` });
    else if (wrong > warn) look({ ...base, measured }, 'warn', l.name, arm ? GATE_LIMITS.elbowWarn : GATE_LIMITS.kneeWarn, {
      ask: `${l.id}번 파츠(${l.name}): ${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 젖혀져 보여요 (${how}). debug/numbered.webp에서 이 파츠를 보고 답해 주세요. 그림체나 옷 주름 때문에 그렇게 재진 것이고 ${joint}가 바른 방향이면 ok, 정말 거꾸로 꺾여 그려졌으면 problem. 좌우가 뒤집혔거나 위아래가 뒤바뀐 파츠도 이렇게 재지니, 그런 그림이어도 problem.`,
      openCode: arm ? 'ARM_BEND_REVIEW' : 'LEG_BEND_REVIEW',
      open: `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 젖혀져 보여요 (${how}). ${warn}도를 넘으면 과신전이라, 그림을 보고 바른 방향인지 답해야 합격이에요.`,
      ok: `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 젖혀져 보이지만, 그림을 보고 바른 방향이라고 답했어요.`,
      problemCode: code, problem: `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 꺾여 그려져 있어요 (${how}). 그림을 보고 그렇다고 답했어요. ${rule}`,
    });
    else if (-wrong > (arm ? ELBOW_FLEX_LOOK : KNEE_FLEX_LOOK)) look({ ...base, measured: { ...measured, flex_deg: +(-wrong).toFixed(1), flex_limit: arm ? ELBOW_FLEX_LOOK : KNEE_FLEX_LOOK } }, 'warn', l.name, arm ? GATE_LIMITS.elbowFlex : GATE_LIMITS.kneeFlex, {
      ask: `${l.id}번 파츠(${l.name}): ${iGa(joint)} 정상 방향으로 ${(-wrong).toFixed(0)}도 굽어 그려져 있어요. 파츠는 곧게 그려야 기본 자세가 곧은데, 이만큼 휘면 서 있는 모습부터 휘어 보여요. debug/numbered.webp에서 이 파츠를 보고 답해 주세요. 일부러 굽힌 자세로 그린 것이고 서 있는 모습이 자연스러우면 ok, 이상하게 휘어 그려졌으면 problem.`,
      openCode: arm ? 'ARM_BENT_REVIEW' : 'LEG_BENT_REVIEW',
      open: `${iGa(joint)} 정상 방향으로 ${(-wrong).toFixed(0)}도 굽어 그려져 있어요. 곧게 그려야 할 파츠가 휘어 보이는지 그림을 보고 답해야 합격이에요.`,
      ok: `${iGa(joint)} ${(-wrong).toFixed(0)}도 굽어 그려져 있지만, 그림을 보고 괜찮다고 답했어요.`,
      problemCode: arm ? 'ARM_BENT_TOO_MUCH' : 'LEG_BENT_TOO_MUCH', problem: `${iGa(joint)} ${(-wrong).toFixed(0)}도 굽어 그려져 있어요. 그림을 보고 이상하게 휘었다고 답했어요. 곧게 내린 모습으로 다시 받으세요.`,
    });
    else items.push({ ...base, measured, blocking: true, verdict: 'pass', why: Math.abs(b) <= 3 ? '곧게 그려졌어요.' : wrong > 0 ? `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 휘어 보이지만 과신전 기준(${warn}도) 안이에요.` : `${iGa(joint)} 정상 방향으로 ${Math.abs(b).toFixed(0)}도 굽어 있어요.` });
  };
  // 팔의 위아래(나6): 위쪽 끝이 어깨여야 한다. 아래쪽 끝이 훨씬 넓고 위쪽 끝이 손목만큼 가늘면 뒤바뀐 것일 수 있다.
  // 기준값이 잠정이라 숫자만으로 불합격을 내지 않고, 멈추고 묻는다.
  const median = (w: Float32Array, f0: number, f1: number): number => {
    const v = Array.from(w.slice(Math.round(w.length * f0), Math.max(Math.round(w.length * f0) + 1, Math.round(w.length * f1)))).sort((x, y) => x - y);
    return v[v.length >> 1] ?? 0;
  };
  const endsOpen = new Set<string>();
  for (const l of arms) {
    const p = l.landmarks.profile;
    const top = median(p.wid, 0.08, 0.25), bottom = median(p.wid, 0.75, 0.92);
    if (top <= 0) continue;
    const wrist = hands.find(h => h.side === l.side)?.landmarks?.wristWidth;
    const ratio = bottom / top;
    const measured: Record<string, number | string> = { top_width: +top.toFixed(1), bottom_width: +bottom.toFixed(1), end_ratio: +ratio.toFixed(2), ratio_limit: ARM_END_RATIO };
    if (wrist) measured.top_over_wrist = +(top / wrist).toFixed(2);
    const base = { check: 'arm_ends' as const, part: l.name, id: l.id, measured, table: '나6' };
    if (ratio >= ARM_END_RATIO && (!wrist || top <= wrist * ARM_TOP_WRIST)) {
      const seen = `아래쪽 끝(폭 ${bottom.toFixed(0)}px)이 위쪽 끝(폭 ${top.toFixed(0)}px)보다 ${ratio.toFixed(1)}배 넓${wrist ? `고, 위쪽 끝이 손목(폭 ${wrist.toFixed(0)}px)만큼 가늘어요` : '어요'}`;
      look(base, 'ask', l.name, [GATE_LIMITS.armEndRatio, GATE_LIMITS.armTopWrist], {
        ask: `${l.id}번 파츠(${l.name}): ${seen}. 위아래가 뒤바뀌어 그려진 팔처럼 보여요. debug/numbered.webp에서 이 파츠를 보고 답해 주세요. 어깨 쪽 끝이 위에 있으면(소매 끝이 넓은 옷처럼) ok, 손목 쪽 끝이 위에 있으면 problem.`,
        openCode: 'ARM_ENDS_UNSURE', open: `${seen}. 위아래가 뒤바뀐 팔일 수 있어, 그림을 보고 답해야 리깅해요.`,
        ok: `${seen}. 그림을 보고 어깨 쪽 끝이 위에 있다고 답했어요.`,
        problemCode: 'ARM_UPSIDE_DOWN', problem: `위아래가 뒤바뀌어 그려져 있어요. ${seen}. 그림을 보고 그렇다고 답했어요. 팔 파츠는 어깨 쪽 끝이 위에 와야 해요.`,
      });
      const last = items[items.length - 1];
      if (last.verdict !== 'pass') endsOpen.add(l.name);
    } else items.push({ ...base, blocking: true, verdict: 'pass', why: '어깨 쪽 끝이 위에 있어요.' });
  }
  // 위아래를 아직 모르는 팔은 굽은 방향을 재도 뜻이 없다.
  for (const a of arms) if (!endsOpen.has(a.name)) bend(a, 'arm');
  for (const l of legs) bend(l, 'leg');

  // 발끝 방향(나4)과 보는 쪽(나7). 발끝 쪽이 또렷한 발(lean이 FOOT_CLEAR 이상)만 계산으로 판정하고, 둥근 발은 묻는다.
  const feet = legs.filter(l => l.landmarks.foot);
  /** 두 발끝과 보는 쪽을 묻는 질문은 두 다리 조각에 묶는다. */
  const legIds = legs.map(l => l.id);
  /** 발끝이 또렷이 오른쪽을 향한 다리: 이 다리는 좌우가 뒤집히지 않았다고 볼 수 있다. */
  const footRight = new Set<string>();
  /** 그중 두 발끝이 또렷해서(FOOT_CLEAR 이상) 계산으로 본 다리. 답으로 보는 쪽만 확인한 둥근 발은 넣지 않는다. */
  const toeRight = new Set<string>();
  if (legs.length === 2 && feet.length < 2) {
    // 발을 찾지 못한 다리가 있다: 발끝 방향과 보는 쪽을 재지 못했다. 재지 못한 것을 통과로 치지 않고 묻는다.
    const lost = legs.filter(l => !l.landmarks.foot), names = lost.map(l => `${l.id}번 ${l.name}`).join(', ');
    look({ check: 'foot_dir', part: lost[0].name, id: lost[0].id, measured: { foot: 'not_found' }, table: '나4' }, 'ask', 'feet', GATE_LIMITS.footClear, {
      ask: `${names}에서 발을 찾지 못해, 두 발끝이 같은 쪽을 향하는지 재지 못했어요. debug/numbered.webp에서 두 다리를 보고, 두 다리에 발이 달려 있고 발끝이 같은 쪽을 향하면 ok, 발끝이 서로 반대쪽이거나 발이 없는 다리면 problem.`,
      openCode: 'FOOT_DIR_UNSURE', open: `${names}에서 발을 찾지 못해 두 발끝이 같은 쪽을 향하는지 재지 못했어요. 그림을 보고 답해야 리깅해요.`,
      ok: '발을 찾지 못해 계산으로는 재지 못했고, 그림을 보고 두 발끝이 같은 쪽을 향한다고 답했어요.',
      problemCode: 'FOOT_BACKWARD', problem: `${names}: 그림을 보고 발끝이 다른 발과 반대쪽이거나 발이 없다고 답했어요. 발이 달린 다리를 발끝이 캐릭터가 보는 쪽을 향하게 다시 받아 주세요.`,
    }, legIds);
    look({ check: 'facing', part: legs[0].name, id: legs[0].id, measured: { foot: 'not_found', facing: 'unknown' }, table: '나7' }, 'ask', 'sheet', GATE_LIMITS.footClear, {
      ask: `이 시트가 오른쪽을 보는 캐릭터가 맞나요? ${names}에서 발을 찾지 못해 발끝으로는 가리지 못했어요. debug/numbered.webp를 보고, 오른쪽을 보면 ok, 왼쪽을 보면 problem.`,
      openCode: 'FACING_UNSURE', open: `${names}에서 발을 찾지 못해 시트가 어느 쪽을 보는지 발끝으로는 가리지 못했어요. 그림을 보고 답해야 리깅해요.`,
      ok: '그림을 보고 오른쪽을 보는 시트라고 답했어요.',
      problemCode: 'FACING_LEFT', problem: '그림을 보고 왼쪽을 보는 시트라고 답했어요. 왼쪽을 보는 캐릭터로 그려진 시트예요. madirig는 오른쪽을 보는 그림만 리깅해요 (앞쪽 팔다리와 오른손, 왼손을 그 기준으로 정해요).',
    }, legIds);
  }
  if (feet.length === 2) {
    const [a, b] = feet, fa = a.landmarks.foot!.forward, fb = b.landmarks.foot!.forward;
    const leanOf = (l: LimbInput): number => l.landmarks.foot!.lean ?? 1;
    const lean = Math.min(leanOf(a), leanOf(b)), clear = lean >= FOOT_CLEAR;
    const dirs = { forward_R: a.side === 'R' ? fa : fb, forward_L: a.side === 'R' ? fb : fa, foot_lean: +lean.toFixed(2), lean_needed: FOOT_CLEAR };
    const dirKo = (f: 1 | -1): string => (f === 1 ? '오른쪽' : '왼쪽');
    const bad = fa === 1 ? b : a;
    // 나4: 두 발끝이 같은 쪽을 보는가.
    const foot = { check: 'foot_dir' as const, part: fa !== fb ? bad.name : a.name, id: fa !== fb ? bad.id : a.id, measured: dirs, table: '나4' };
    const backward = '두 발끝이 서로 반대쪽을 향해요. 이 다리는 발끝이 캐릭터의 등 쪽을 향해 그려져 있어요 (좌우가 뒤집힌 다리).';
    let footOk = false;
    // 서로 반대일 때: 뒤쪽을 본 발이 아주 또렷하면(FOOT_BACKWARD_CLEAR 이상) 뒤집힌 다리로 막고, 그보다 흐리면 두 발을 벌리고 선 그림일 수 있어 묻는다.
    const badLean = leanOf(bad), splayed = fa !== fb && clear && badLean < FOOT_BACKWARD_CLEAR;
    if (fa !== fb) Object.assign(dirs, { backward_lean: +badLean.toFixed(2), backward_needed: FOOT_BACKWARD_CLEAR });
    if (clear && fa !== fb && !splayed) items.push({ ...foot, blocking: true, verdict: 'fail', grade: 'error', code: 'FOOT_BACKWARD', why: backward });
    else if (splayed) {
      look(foot, 'ask', 'feet', GATE_LIMITS.footBackward, {
        ask: `${bad.id}번 ${bad.name}의 발끝이 다른 발과 반대쪽(화면 왼쪽)을 향해 보이는데, 또렷하지는 않아요 (또렷한 정도 ${badLean.toFixed(2)}, ${FOOT_BACKWARD_CLEAR} 이상이면 묻지 않고 막아요). 두 발을 벌리고 선 그림이면 괜찮아요. debug/numbered.webp에서 두 발을 보고, 벌리고 선 그림이거나 두 발이 같은 쪽을 향하면 ok, 이 다리만 좌우가 뒤집혀 그려졌으면 problem.`,
        openCode: 'FOOT_DIR_UNSURE', open: `${bad.name}의 발끝이 다른 발과 반대쪽을 향해 보이지만 또렷하지 않아요 (또렷한 정도 ${badLean.toFixed(2)}, ${FOOT_BACKWARD_CLEAR} 미만). 두 발을 벌리고 선 그림일 수 있어, 그림을 보고 답해야 리깅해요.`,
        ok: '발끝이 서로 조금 다른 쪽을 향해 보였지만, 그림을 보고 뒤집힌 다리가 아니라고(벌리고 선 그림) 답했어요.',
        problemCode: 'FOOT_BACKWARD', problem: `${backward} 그림을 보고 그렇다고 답했어요.`,
      }, legIds);
      footOk = items[items.length - 1].verdict === 'pass';
    } else if (clear) { footOk = true; for (const f of feet) items.push({ check: 'foot_dir', part: f.name, id: f.id, blocking: true, verdict: 'pass', measured: { forward: f.landmarks.foot!.forward, foot_lean: +leanOf(f).toFixed(2) }, table: '나4', why: f.landmarks.foot!.forward === 1 ? '발끝이 캐릭터가 보는 쪽(화면 오른쪽)을 향해요.' : '발끝이 화면 왼쪽을 향해요. 두 발이 같은 쪽이라 한쪽 다리만 뒤집힌 것은 아니에요.' }); }
    else {
      look(foot, 'ask', 'feet', GATE_LIMITS.footClear, {
        ask: `두 다리(${a.id}번 ${a.name}, ${b.id}번 ${b.name})의 발끝이 같은 쪽을 향하나요? 발 모양이 둥글어 계산으로는 또렷이 가리지 못했어요 (재진 값: ${a.name} ${dirKo(fa)}, ${b.name} ${dirKo(fb)}). debug/numbered.webp에서 두 발을 보고, 같은 쪽을 향하면 ok, 서로 반대쪽이면 problem.`,
        openCode: 'FOOT_DIR_UNSURE', open: `발 모양이 좌우로 거의 같아서(또렷한 정도 ${lean.toFixed(2)}, ${FOOT_CLEAR} 이상이어야 계산으로 판정) 두 발끝이 같은 쪽을 향하는지 가리지 못했어요. 그림을 보고 답해야 리깅해요.`,
        ok: '발 모양이 둥글어 계산으로는 가리지 못했고, 그림을 보고 두 발끝이 같은 쪽을 향한다고 답했어요.',
        problemCode: 'FOOT_BACKWARD', problem: `${backward} 그림을 보고 그렇다고 답했어요.`,
      }, legIds);
      footOk = items[items.length - 1].verdict === 'pass';
    }
    // 나7: 캐릭터가 오른쪽을 보는가. 발끝이 서로 다르면 나4가 먼저 가려야 해서 여기서는 따지지 않는다.
    const allLeft = fa === -1 && fb === -1, allRight = fa === 1 && fb === 1;
    const facing = { check: 'facing' as const, part: a.name, id: a.id, measured: { foot_lean: +lean.toFixed(2), lean_needed: FOOT_CLEAR, facing: allRight ? 'right' : allLeft ? 'left' : 'mixed' }, table: '나7' };
    const leftWhy = '왼쪽을 보는 캐릭터로 그려진 시트예요. madirig는 오른쪽을 보는 그림만 리깅해요 (앞쪽 팔다리와 오른손, 왼손을 그 기준으로 정해요).';
    if (allRight && clear) { items.push({ ...facing, blocking: true, verdict: 'pass', why: '발끝이 화면 오른쪽을 향해요. 오른쪽을 보는 캐릭터예요.' }); for (const f of feet) { footRight.add(f.name); toeRight.add(f.name); } }
    else if (allLeft || allRight) {
      look(facing, 'ask', 'sheet', GATE_LIMITS.footClear, {
        ask: allLeft && clear
          ? `두 발끝이 모두 화면 왼쪽을 향해 보여요. 이 시트가 오른쪽을 보는 캐릭터가 맞나요? debug/numbered.webp를 보고, 오른쪽을 보는 시트가 맞으면(도구가 발을 잘못 본 것이면) ok, 왼쪽을 보는 시트면 problem.`
          : `이 시트가 오른쪽을 보는 캐릭터가 맞나요? 발 모양이 둥글어 발끝으로는 가리지 못했어요. debug/numbered.webp를 보고, 오른쪽을 보면 ok, 왼쪽을 보면 problem.`,
        openCode: 'FACING_UNSURE', open: allLeft && clear ? `두 발끝이 모두 화면 왼쪽을 향해 보여요. 왼쪽을 보는 시트일 수 있어, 그림을 보고 답해야 리깅해요.` : `발 모양이 좌우로 거의 같아서 시트가 어느 쪽을 보는지 발끝으로는 가리지 못했어요. 그림을 보고 답해야 리깅해요.`,
        ok: '그림을 보고 오른쪽을 보는 시트라고 답했어요.',
        problemCode: 'FACING_LEFT', problem: `그림을 보고 왼쪽을 보는 시트라고 답했어요. ${leftWhy}`,
      }, legIds);
      if (items[items.length - 1].verdict === 'pass' && footOk) for (const f of feet) footRight.add(f.name);
    } else items.push({ ...facing, blocking: true, verdict: 'pass', why: '두 발끝의 방향이 달라 보는 쪽은 발끝 검사에서 따로 가려요.' });
  }

  // 기준 그림과 견준 방향(나5): 뒤집힌 파츠는 불합격. 가리지 못한 파츠는 그림을 보고 답해야 한다.
  // 좌우가 거의 같아 보이는 그림도 묻는다 (그 몫의 기준값에 출처가 없어 말없이 통과시키지 않는다). 발끝으로 방향이 확인된 다리만 묻지 않는다.
  for (const d of opts.direction ?? []) {
    const measured: Record<string, number | string> = { as_drawn: d.asDrawn, mirrored: d.mirrored };
    if (opts.directionMargin !== undefined) measured.margin_needed = opts.directionMargin;
    if (d.symmetry !== undefined) measured.self_symmetry = d.symmetry;
    const base = { check: 'direction' as const, part: d.part, id: d.id, measured, table: '나5' };
    const bent = bendOf.get(d.part);
    const bentNote = bent !== undefined && Math.abs(bent) > 3 ? ` 이 파츠는 ${Math.abs(bent).toFixed(0)}도 ${bent > 0 ? '거꾸로' : '정상 방향으로'} 굽어 재졌어요. 좌우가 뒤집혔거나 위아래가 뒤바뀐 그림이면 굽은 방향이 반대로 재지니, 어깨(골반) 쪽 끝이 위에 있는지도 같이 봐 주세요.` : '';
    if (d.verdict === 'pass') items.push({ ...base, blocking: true, verdict: 'pass', why: d.why });
    else if (d.verdict === 'fail' && d.code === 'PART_MIRRORED' && d.part === 'head' && (d.face ?? 0) >= 0.58) {
      // 얼굴 살색은 또렷이 오른쪽(보는 쪽)에 몰려 있는데 맞춤 점수만 뒤집혔다고 한다. 검은 머리카락·코트 같은 단색 덩어리는
      // 뒤집어 얹어도 단색끼리 겹쳐 점수가 높게 나온다 (잔저스 0.62 대 0.73, 얼굴 자리 0.633). 불합격 대신 묻는다.
      // 0.58은 실제 머리 잰 값(옆모습 0.607~0.708, 정면 0.497) 사이 임시 값이라 묻기만 정한다.
      const both = `${d.why} 그런데 얼굴 살색은 머리 폭의 ${(d.face! * 100).toFixed(0)}% 자리(오른쪽)에 몰려 있어 얼굴은 오른쪽을 봐요. 단색 덩어리가 크면 맞춤이 틀릴 수 있어요.`;
      look({ ...base, measured: { ...measured, face_skin: d.face! } }, 'ask', d.part, undefined, {
        ask: `${d.id}번 파츠(${d.part}): ${both} debug/numbered.webp의 이 파츠와 기준 그림(debug/reference.webp의 왼쪽)을 견줘 보고, 같은 방향이면 ok, 좌우가 뒤집혀 그려졌으면 problem.`,
        openCode: 'DIRECTION_UNSURE', open: `${both} 그림을 보고 답해야 리깅해요.`,
        ok: `${both} 그림을 보고 기준 그림과 같은 방향이라고 답했어요.`,
        problemCode: 'PART_MIRRORED', problem: `좌우가 뒤집혀 그려진 파츠예요. 기준 그림과 견줘 보고 그렇다고 답했어요 (맞춘 점수: 그대로 ${d.asDrawn.toFixed(2)}, 뒤집어서 ${d.mirrored.toFixed(2)}).`,
      });
    }
    else if (d.verdict === 'fail' && d.code === 'PART_MIRRORED' && toeRight.has(d.part)) {
      // 발끝과 기준 그림 맞춤이 서로 다른 말을 한다. 다리는 옷에 가리면 맞춤이 거꾸로 나오므로, 불합격을 내지도 말없이 넘기지도 않고 묻는다.
      const both = `${d.why} 그런데 두 발끝은 또렷이 화면 오른쪽을 향해요. 다리가 옷에 가려 있으면 맞춤이 틀릴 수 있어요.`;
      look(base, 'ask', d.part, undefined, {
        ask: `${d.id}번 파츠(${d.part}): ${both} debug/numbered.webp의 이 파츠와 기준 그림(debug/reference.webp의 왼쪽)을 견줘 보고, 같은 방향이면 ok, 좌우가 뒤집혀 그려졌으면 problem.`,
        openCode: 'DIRECTION_UNSURE', open: `${both} 그림을 보고 답해야 리깅해요.`,
        ok: `${both} 그림을 보고 기준 그림과 같은 방향이라고 답했어요.`,
        problemCode: 'PART_MIRRORED', problem: `좌우가 뒤집혀 그려진 파츠예요. 기준 그림과 견줘 보고 그렇다고 답했어요 (맞춘 점수: 그대로 ${d.asDrawn.toFixed(2)}, 뒤집어서 ${d.mirrored.toFixed(2)}).`,
      });
    }
    else if (d.verdict === 'fail' && d.code) items.push({ ...base, blocking: true, verdict: 'fail', grade: 'error', code: d.code, why: d.why });
    else if (footRight.has(d.part)) items.push({ ...base, measured: { ...measured, confirmed_by: 'foot' }, blocking: true, verdict: 'pass', why: `${d.why} 발끝이 화면 오른쪽을 향해 있어, 좌우가 뒤집힌 다리는 아니에요.` });
    else look(base, 'ask', d.part, undefined, {
      ask: `${d.id}번 파츠(${d.part})가 기준 그림과 같은 좌우 방향으로 그려졌나요? ${d.why}${bentNote} debug/numbered.webp의 이 파츠와 기준 그림(debug/reference.webp의 왼쪽)을 견줘 보고, 같은 방향이면 ok, 좌우가 뒤집혀 그려졌으면 problem.`,
      openCode: 'DIRECTION_UNSURE', open: `${d.why} 그림을 보고 답해야 리깅해요.`,
      ok: `${d.why} 그림을 보고 기준 그림과 같은 방향이라고 답했어요.`,
      problemCode: 'PART_MIRRORED', problem: `좌우가 뒤집혀 그려진 파츠예요. 기준 그림과 견줘 보고 그렇다고 답했어요 (점수로는 가리지 못했어요: 그대로 ${d.asDrawn.toFixed(2)}, 뒤집어서 ${d.mirrored.toFixed(2)}).`,
    });
  }

  // 팔다리의 앞뒤(나9): 두 팔과 두 다리를 한 질문으로 묶는다 (캐릭터마다 많아야 하나).
  if (opts.order) {
    const pairs = opts.order, word = { arm: '팔', leg: '다리' } as const;
    const say = (p: OrderPair): string => {
      const k = word[p.kind], a = `${p.idR}번 ${p.kind}_R`, b = `${p.idL}번 ${p.kind}_L`;
      return p.verdict === 'ok' ? `기준 그림에서도 ${a}이 가까운 ${p.kind === 'arm' ? '팔이에요' : '다리예요'}.`
        : p.verdict === 'same' ? `두 ${eunNeun(k)} 같은 그림이라 이름이 바뀌어도 리그가 같아요.`
        : p.verdict === 'swapped' ? `기준 그림에서는 ${b}의 그림이 앞에 있어요. ${a}과 ${b}의 그림이 서로 바뀐 것처럼 보여요.`
        : p.verdict === 'both_front' ? `기준 그림에서는 두 ${iGa(k)} 모두 몸통 앞에 있고 서로 겹치지 않아, ${a}과 ${b} 가운데 어느 쪽이 가까운 ${k}인지 가리지 못했어요. 리그는 ${b}을 몸통 뒤에 그려요.`
        : `두 ${k}(${a}, ${b})의 그림은 기준 그림에서 또렷이 겹치지 않거나, 가려졌거나, 색이 비슷해 앞뒤를 가리지 못했어요.`;
    };
    const measured: Record<string, number | string> = {};
    for (const { kind, verdict, evidence: e } of pairs) Object.assign(measured, { [`${kind}_order`]: verdict, [`${kind}_same`]: +e.same.toFixed(2), ...(verdict === 'same' ? {} : { [`${kind}_score_R`]: +e.scoreR.toFixed(2), [`${kind}_score_L`]: +e.scoreL.toFixed(2) }) });
    const doubt = pairs.filter(p => p.verdict !== 'ok' && p.verdict !== 'same');
    const first = doubt[0] ?? pairs[0];
    const base = { check: 'limb_order' as const, part: first ? `${first.kind}_R` : 'arm_R', id: first?.idR ?? 0, measured, table: '나9' };
    if (!doubt.length) items.push({ ...base, blocking: true, verdict: 'pass', why: pairs.map(say).join(' ') || '두 팔이나 두 다리가 저마다 그려진 쌍이 없어 견줄 것이 없어요.' });
    else {
      const what = doubt.map(say).join(' '), swapped = doubt.some(p => p.verdict === 'swapped'), stop = doubt.some(p => p.verdict === 'unknown');
      const fix = doubt.map(p => `"${p.idR}": "${p.kind}_L", "${p.idL}": "${p.kind}_R"`).join(' 또는 ');
      // 하나라도 알 수 없으면 멈추고 묻고, 어긋나 보이거나 두 팔이 다 앞인 것뿐이면 리깅은 하되 답이 있어야 합격한다 (임시 기준이라 불합격은 내지 않는다).
      // 질문은 어느 조각이 R이고 L인지에 묶는다: 이름을 서로 바꾸면 질문 이름도 바뀌어 다시 본다.
      look(base, stop ? 'ask' : 'warn', limbsWhere(pairs), [GATE_LIMITS.orderMargin, GATE_LIMITS.orderScore, GATE_LIMITS.orderShared, GATE_LIMITS.orderSame], {
        ask: `이름에 R이 붙은 팔다리가 화면에서 가까운(앞쪽) 팔다리가 맞나요? ${what} debug/numbered.webp의 조각과 기준 그림(debug/reference.webp의 왼쪽)을 견줘 보고, ${doubt.map(p => `${p.idR}번이 가까운 ${word[p.kind]}, ${p.idL}번이 먼 ${word[p.kind]}`).join(', ')}인 것이 맞으면 ok, 하나라도 서로 바뀌었으면 problem.${doubt.some(p => p.evidence.alike) ? ' 두 그림이 무늬까지 같은 그림이면 이름이 바뀌어도 리그가 같으니 ok라고 답하세요.' : ''}`,
        openCode: swapped ? 'LIMB_ORDER_REVIEW' : 'LIMB_ORDER_UNSURE', open: `${what} 그림을 보고 답해야 ${stop ? '리깅해요' : '합격해요'}.`,
        ok: `${what} 그림을 보고 R이 가까운 쪽이 맞다고 답했어요.`,
        problemCode: 'LIMB_SWAPPED', problem: `그림을 보고 가까운 팔다리와 먼 팔다리의 그림이 서로 바뀌었다고 답했어요. answers.json의 parts에서 바뀐 쌍의 이름을 서로 바꿔 다시 실행하세요 (${fix}). 그림을 다시 받을 일은 아니에요.`,
      });
    }
  }

  // 공통 판정 틀의 줄: 눈으로 보고 답하는 항목은 위에서 만들었고, 나머지(계산으로 통과했거나 떨어진 것, 손 질문)는 여기서 만든다.
  const errorLimit: Partial<Record<AnatomyItem['check'], Limit>> = { hand_side: GATE_LIMITS.handSide, hand_named: GATE_LIMITS.handSide, foot_dir: GATE_LIMITS.footOpposite, direction: GATE_LIMITS.mirrored, limb_order: GATE_LIMITS.orderScore, facing: GATE_LIMITS.footOpposite };
  for (const i of items) {
    if (i.line) continue;
    const table = i.table ?? CHECK_TABLE[i.check];
    const limits = i.check === 'arm_bend' ? GATE_LIMITS.elbowError : i.check === 'leg_bend' ? GATE_LIMITS.kneeError : errorLimit[i.check];
    i.line = checkLine({ id: table, label: CHECK_LABEL[i.check], grade: i.verdict === 'unknown' ? 'ask' : 'error', pass: i.verdict === 'pass', text: i.why, where: i.part, ...(i.code ? { code: i.code } : {}), about: opts.about ?? '', limits });
  }

  const blockers = items.filter(i => i.blocking);
  const verdict: Verdict = blockers.some(i => i.verdict === 'fail') ? 'fail' : blockers.some(i => i.verdict === 'unknown') ? 'unknown' : 'pass';
  return { verdict, items, handsSwapped };
}
