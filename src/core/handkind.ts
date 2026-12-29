// 손 종류(맨손·장갑·기계 손)별 좌우 증거 판정. 파일 입출력 없음.
//
// 맨손은 손 인식 모델이 먼저 가린다. 권투장갑·붕대·로봇 금속 손은 모델이 사람 손으로
// 알아보지 못해(실측: 료헤이 장갑 알아본 정도 0/0.002, 모스카 금속 손 0.066/0.045)
// 모델 판정만으로는 영영 막힌다. 그래서 종류를 선언받아 전용 증거로 가린다.
// 종류 선언은 통과권이 아니다: 선언하면 아래 증거 검사가 강제될 뿐이고,
// 증거가 모자라거나 어긋나면 맨손과 똑같이 막는다.
import type { HandSide } from './anatomy.js';

/** 손 종류 (--hand-kind). bare 맨손, glove 장갑(권투장갑·붕대 포함), mech 기계 손(로봇·금속·갑옷). */
export type HandKind = 'bare' | 'glove' | 'mech';
export const HAND_KINDS: HandKind[] = ['bare', 'glove', 'mech'];
export const HAND_KO: Record<HandKind, string> = { bare: '맨손', glove: '장갑 손', mech: '기계 손' };

/** 손 하나에 대한 증거 답 (answers.json의 checks). mark는 종류별 표식: 장갑은 주먹 마디 솔기(back)/손바닥 패드(palm), 기계 손은 손등 판(back)/손바닥 판·나사(palm). */
export interface HandEvidence {
  surface?: string;
  thumb?: string;
  fingers?: string;
  mark?: string;
  direct?: string;
}

export interface EvidenceVerdict {
  /** 증거로 계산한 쪽. 증거가 모자라거나 어긋나면 null. */
  side: HandSide | null;
  /** 같은 쪽을 가리킨 증거 수 (엄지, 보이는 면, 표식 가운데). 통과에는 2개 이상이 같은 쪽을 가리켜야 한다. */
  agreeing: number;
  /** 증거끼리 서로 다른 쪽을 가리키는지. */
  conflict: boolean;
  /** 모자란 증거의 이름 (한글). 비어 있지 않으면 판정 못 함이다. */
  missing: string[];
  /** 쓸 수 없는 답 값 설명. */
  invalid: string[];
}

/** 손가락 방향까지 넣어, 보이는 면과 엄지 쪽으로 쪽을 낸다 (anatomy.ts의 sideFromEvidence와 같은 규칙). */
function sideOf(surface: string | undefined, thumb: string | undefined, fingers: string | undefined): HandSide | null {
  if ((surface !== 'palm' && surface !== 'back') || (thumb !== 'left' && thumb !== 'right')) return null;
  if (fingers !== 'up' && fingers !== 'down') return null;
  const thumbUp = fingers === 'down' ? (thumb === 'right' ? 'left' : 'right') : thumb;
  return (surface === 'palm') === (thumbUp === 'right') ? 'right' : 'left';
}

/**
 * 장갑·기계 손의 좌우 증거를 판정한다.
 * 증거는 셋이다: 엄지가 붙은 쪽, 보이는 면(손등/손바닥), 종류별 표식(솔기·패드·판).
 * 엄지와 면, 엄지와 표식이 각각 쪽을 내고, 최소 두 증거가 같은 쪽을 가리켜야 한다.
 * 엄지가 안 보이거나(hidden) 손가락 방향이 옆(sideways)이면 어떤 조합으로도 못 가리므로 모자란 것으로 막는다.
 * 그림을 좌우로 뒤집으면 엄지 쪽이 뒤집혀 판정도 뒤집힌다 (뒤집은 그림 시험이 지킨다).
 */
export function evidenceVerdict(id: number, checks: Record<string, string> | undefined): EvidenceVerdict {
  const surface = checks?.[`hand_${id}_surface`], thumb = checks?.[`hand_${id}_thumb_drawn`], fingers = checks?.[`hand_${id}_fingers`], mark = checks?.[`hand_${id}_mark`], direct = checks?.[`hand_${id}_is`];
  const invalid: string[] = [];
  if (surface !== undefined && !['palm', 'back', 'unsure'].includes(surface)) invalid.push(`hand_${id}_surface='${surface}' (palm|back|unsure 중 하나여야 해요)`);
  if (thumb !== undefined && !['left', 'right', 'hidden', 'unsure'].includes(thumb)) invalid.push(`hand_${id}_thumb_drawn='${thumb}' (left|right|hidden|unsure 중 하나여야 해요)`);
  if (fingers !== undefined && !['up', 'down', 'sideways', 'unsure'].includes(fingers)) invalid.push(`hand_${id}_fingers='${fingers}' (up|down|sideways|unsure 중 하나여야 해요)`);
  if (mark !== undefined && !['palm', 'back', 'unsure'].includes(mark)) invalid.push(`hand_${id}_mark='${mark}' (palm|back|unsure 중 하나여야 해요)`);
  if (direct !== undefined && !['right', 'left', 'unsure'].includes(direct)) invalid.push(`hand_${id}_is='${direct}' (right|left|unsure 중 하나여야 해요)`);
  const missing: string[] = [];
  if (thumb !== 'left' && thumb !== 'right') missing.push(thumb === 'hidden' ? '엄지가 안 보임' : '엄지가 붙은 쪽');
  if (fingers !== 'up' && fingers !== 'down') missing.push('손가락 방향');
  const bySurface = sideOf(surface, thumb, fingers), byMark = sideOf(mark, thumb, fingers);
  if (!bySurface && !byMark) missing.push('손등/손바닥 표식');
  const derived = [bySurface, byMark].filter((s): s is HandSide => !!s);
  const conflict = derived.length === 2 && derived[0] !== derived[1]
    || (direct === 'right' || direct === 'left') && derived.length > 0 && derived.some(s => s !== direct);
  if (conflict || missing.length) return { side: null, agreeing: 0, conflict, missing, invalid };
  // 엄지 + 면(또는 표식)이 같은 쪽을 가리킨다. 면과 표식이 둘 다 있으면 증거 셋이 맞는 것이다.
  return { side: derived[0], agreeing: 1 + derived.length, conflict: false, missing, invalid };
}

/**
 * 검수자 확인 기록 (--hand-review). 검수자가 손 확대 그림을 보고 남긴 기록이다.
 * 기록은 입력 그림 지문(input_sha256)과 손 종류, 손별 쪽·증거에 묶인다. 그림이 바뀌면 지문이 달라져 무효다.
 * 한계: 기록 파일 자체를 누가 썼는지는 도구가 암호학적으로 증명할 수 없다. 그래서 만든 쪽(--made-by)과
 * 검수자 이름이 같은 기록은 거부하고, 두 이름을 보고서에 남기고 점수 상한을 두어, 검수 검증에서 대조하게 한다.
 */
export interface HandReview {
  /** 검수자 이름 (예: 또렷). 만든 쪽(--made-by)과 같은 이름이면 run이 거부한다. 이름이 다르다는 것만으로 기록을 검수자가 썼다고 증명되지는 않는다. */
  by: string;
  at: string;
  input_sha256: string;
  hand_kind: HandKind;
  /** 파츠 번호 → 검수자가 확인한 쪽과 증거. 증거는 answers.json의 답과 정확히 같아야 한다. */
  hands: Record<string, { side: HandSide; surface: string; thumb: string; fingers: string; mark: string }>;
}

/** 이름 대조용 정규화: 앞뒤·사이 공백과 대소문자 차이는 같은 이름으로 본다. */
export const samePerson = (a: string, b: string): boolean =>
  a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
