// 나16: 손, 팔, 다리, 발, 머리의 크기를 키와 서로에 견주는 검사. 값만 받아 판정하므로 그림 없이 시험할 수 있다. 파일 입출력 없음.
//
// 기준 그림과 견주는 검사(가9)는 시트와 기준 그림이 함께 틀리거나 기준 그림의 손이 가려지면 아무 말도 못 한다. 여기서는 그 캐릭터 제 몸에 견준다.
// 어른의 비율을 그대로 쓰면 짧은 몸이 다 걸리므로 두 가지로 푼다.
// - 손은 키와 팔에 견준 값의 가운데(기하 평균)를 본다. 아래팔은 도구가 팔꿈치를 어디에 잡느냐에 따라 바뀌어서, 팔꿈치를 옮겨 손이 맞아 보이게 되므로 적기만 한다. 애니 캐릭터 180명을 잰 표에서 손은 머리가 크든 작든 키의 8~12%였다.
// - 팔과 다리는 키가 아니라 머리를 뺀 키에 견준다. 머리가 큰 만큼 짧아진 것은 문제가 아니다.
import type { Limit } from '../core/verdict.js';
import { iGa } from '../core/ko.js';
import { headsCheck, shareOf } from './bodycheck.js';
import type { GlobalItem, Redraw } from './solve.js';
import { HAND_KO, type HandKind } from '../core/handkind.js';

type Side = 'R' | 'L';
/**
 * 어른의 몸. 키를 1로 본 길이. 팔은 어깨에서 손목, 다리는 고관절에서 발목까지.
 * handWidth는 임시다: 자료의 손 폭은 엄지를 빼고 0.049~0.05인데, 윤곽의 가장 넓은 폭에는 엄지가 들어가서 1.25배로 잡았다.
 */
export const HUMAN = { hand: 0.108, handWidth: 0.0615, arm: 0.332, forearm: 0.146, leg: 0.491, head: 0.13, foot: 0.152 } as const;
const ADULT = '어른: 위팔 0.186, 아래팔 0.146, 허벅지와 정강이 0.491, 발 0.152 (Winter의 표, 기준표 [11]). 손 0.108 (PMC9171874 남자 200명, PMC9225906 중국 성인 0.11)';
const TOONS = '미국과 일본 극장 애니 캐릭터 180명을 잰 표 (Symmetry 2020, 12(8), 1261, 표 3)';

/**
 * 손 길이 ÷ 키가 이보다 크면 오류. 같은 표의 묶음별 평균에 표준편차 2배를 더한 값 (2배는 WHO 성장 표준이 정상과 비정상을 가르는 선).
 * 가장 큰 묶음을 고른 것과, 아이의 성장에 쓰는 2배를 그림에 옮겨 쓴 것은 자료가 정해 준 것이 아니라 여기서 고른 것이다. 표에는 단위가 적혀 있지 않아 키를 1000으로 읽었다.
 * 3등신보다 작은 몸은 머리가 가장 큰 묶음(미국 아이 캐릭터, 2.2등신: 0.118 ± 0.048), 나머지는 손이 가장 큰 묶음(미국 남자 캐릭터: 0.124 ± 0.036)을 쓴다.
 */
const cap = (value: number, who: string): Limit => ({ value, unit: '키 대비', about: `손 길이의 위 한계 (${who})`, source: `${TOONS}의 평균 + 표준편차 2배. 2배는 WHO 성장 표준의 비정상 기준` });
export const HAND_CAP = { chibi: cap(0.214, '3등신보다 작은 몸'), other: cap(0.196, '3등신부터') };
const CHIBI_HEADS = 3;

const GAHIRI = '가히리 17벌의 1안: 맞는 13벌은 0.73~1.13배, 손이 큰 3벌은 1.27~1.46배, 일부러 크게 그린 1벌은 1.17~1.28배';
/** 손이 어른의 몇 배인지. 이 밖이면 그림을 보고 답하게 한다. */
export const HAND_LOOK: { min: Limit; max: Limit; chibiMax: Limit } = {
  min: { value: 0.65, unit: '어른의 배수', about: '손 크기의 아래 한계', basis: GAHIRI },
  max: { value: 1.2, unit: '어른의 배수', about: '손 크기의 위 한계', basis: `${GAHIRI}. 맞는 그림과 큰 그림의 사이에 두었다. ${TOONS}에서 키에 견준 묶음별 평균은 0.74~1.15배` },
  chibiMax: { value: 1.3, unit: '어른의 배수', about: '손 크기의 위 한계 (3등신보다 작은 몸)', basis: `${TOONS}에서 2.2등신 묶음의 평균이 1.09배라 1.2에 그만큼 곱함. 3등신보다 작은 실제 그림으로는 재 보지 못함` },
};
/** 손 종류별 크기 위 한계 (어른 손의 배수, 임시). 장갑은 패딩·입구만큼, 기계 손은 판 두께만큼 맨손보다 크게 나오는 것이 정상이라 맨손 한계(1.2배)보다 넓게 둔다. 근거는 말랑 손 종류 템플릿(2026-12-28: teen 손 비율 키의 0.108, large 0.12)과 아래 머리 대비 상한이다. 실제 장갑·기계 손 합격 사례가 쌓이면 다시 잰다. */
export const HAND_KIND_MAX: Record<'glove' | 'mech', Limit> = {
  glove: { value: 1.35, unit: '어른의 배수', about: '장갑 손 크기의 위 한계', basis: '임시. 말랑 템플릿 teen 손 0.108(키 대비)에 장갑 패딩 몫을 더한 값. 맨손 한계 1.2배보다는 넓고, 머리만큼 큰 장갑은 아래 머리 대비 상한으로 걸린다' },
  mech: { value: 1.3, unit: '어른의 배수', about: '기계 손 크기의 위 한계', basis: '임시. 말랑 템플릿 large 손 0.12(키 대비, 어른의 1.11배)에 판 두께 몫을 더한 값' },
};
/** 손 윤곽 길이 ÷ 머리 높이의 위 한계 (임시). 료헤이 1차 장갑은 머리 높이의 0.84배(248/295px)라 걸리고, 템플릿 목표 0.75배 이하는 지난다. 모스카 기계 손은 1.15배(225/196px)였고 large 템플릿은 손 0.12·머리 0.12로 1.0배가 기준이라 1.1배로 둔다. */
export const HAND_HEAD_CAP: Record<'glove' | 'mech', Limit> = {
  glove: { value: 0.8, unit: '머리 높이 대비', about: '장갑 손 길이의 위 한계', basis: '임시. 말랑 템플릿 목표 머리 높이의 0.75배 이하 + 여유. 료헤이 1차 장갑 0.84배는 걸린다 (직접 잰 값)' },
  mech: { value: 1.1, unit: '머리 높이 대비', about: '기계 손 길이의 위 한계', basis: '임시. 말랑 템플릿 large 손 0.12·머리 0.12(키 대비)로 1.0배가 기준 + 여유. 모스카 1차 기계 손 1.15배는 걸린다 (직접 잰 값)' },
};
/** 장갑·기계 손의 폭 ÷ 길이 정상 범위 (임시). 이 밖이면 손가락·엄지 비율이 이상한 것으로 보고 묻는다. 료헤이 장갑 0.67, 모스카 기계 손 0.56 (직접 잰 값). */
export const HAND_KIND_RATIO = { min: 0.3, max: 0.9 };
const LIMBS = `${ADULT}. 머리를 뺀 키에 견주면 팔 0.38, 다리 0.56. 가히리 17벌의 1안은 팔 0.26~0.46, 다리 0.38~0.69`;
const TIGHT = '어른 값(팔 0.38, 다리 0.56)의 약 ±20%. 상체가 길고 하체가 짧은 그림이 옛 범위(다리 0.33~0.79)를 통과해, 4등신 이상 몸만 좁혔다. 경고라 일부러 그런 캐릭터는 보고 답하면 통과한다';
/** 팔과 다리 ÷ (키 - 머리), 발 ÷ 키. 4등신보다 작은 몸(아이·치비)은 다리가 짧은 것이 자연스러워 옛 넓은 범위를 쓴다. */
export const LIMB_LOOK: Record<'arm' | 'leg' | 'foot', { min: Limit; max: Limit }> = {
  arm: { min: { value: 0.29, unit: '머리를 뺀 키 대비', about: '팔 길이의 아래 한계', basis: TIGHT }, max: { value: 0.47, unit: '머리를 뺀 키 대비', about: '팔 길이의 위 한계', basis: TIGHT } },
  leg: { min: { value: 0.44, unit: '머리를 뺀 키 대비', about: '다리 길이의 아래 한계', basis: TIGHT }, max: { value: 0.68, unit: '머리를 뺀 키 대비', about: '다리 길이의 위 한계', basis: TIGHT } },
  foot: { min: { value: 0.05, unit: '키 대비', about: '발 길이의 아래 한계', basis: ADULT }, max: { value: 0.21, unit: '키 대비', about: '발 길이의 위 한계', basis: `${ADULT}. 가히리 17벌의 1안은 0.12~0.20` } },
};
export type BodyType = 'arcobaleno_baby' | 'child' | 'teen' | 'adult' | 'large' | 'special';
export const BODY_TYPES: BodyType[] = ['arcobaleno_baby', 'child', 'teen', 'adult', 'large', 'special'];
export const BODY_KO: Record<BodyType, string> = { arcobaleno_baby: '아르코발레노 아기', child: '어린이', teen: '청소년', adult: '성인', large: '거구·로봇', special: '특수' };
const rng = (kind: string, min: number, max: number, basis: string): { min: Limit; max: Limit } => ({ min: { value: min, unit: '머리를 뺀 키 대비', about: `${kind} 길이의 아래 한계`, basis }, max: { value: max, unit: '머리를 뺀 키 대비', about: `${kind} 길이의 위 한계`, basis } });
const BABY = '아기 체형은 머리 크고 다리 짧은 것이 정상이라 옛 넓은 범위를 유지한다 (말랑 체형 표 2026-12-28). ' + LIMBS;
const CHILD = '어린이 체형: 아기보다 좁고 청소년보다 넓은 임시 범위 (말랑 체형 표 2026-12-28)';
const ADULTB = '성인 체형: 다리 긴 편이라 아래 한계를 청소년보다 올린 좁힌 범위 (말랑 체형 표 2026-12-28). ' + TIGHT;
const LARGEB = '거구·로봇: 길이는 성인 범위, 너비·굵기(발·손 위 한계)는 넓게 본다 (말랑 체형 표 2026-12-28)';
/** 체형 종류별 팔·다리 범위. large·special의 길이는 성인 기준이다. */
export const BODY_LIMB: Record<BodyType, Record<'arm' | 'leg', { min: Limit; max: Limit }>> = {
  arcobaleno_baby: { arm: rng('팔', 0.25, 0.54, BABY), leg: rng('다리', 0.33, 0.79, BABY) },
  child: { arm: rng('팔', 0.27, 0.52, CHILD), leg: rng('다리', 0.38, 0.75, CHILD) },
  teen: { arm: LIMB_LOOK.arm, leg: LIMB_LOOK.leg },
  adult: { arm: rng('팔', 0.30, 0.47, ADULTB), leg: rng('다리', 0.47, 0.70, ADULTB) },
  large: { arm: rng('팔', 0.30, 0.47, LARGEB), leg: rng('다리', 0.47, 0.70, LARGEB) },
  special: { arm: rng('팔', 0.30, 0.47, ADULTB), leg: rng('다리', 0.47, 0.70, ADULTB) },
};
/** 체형을 정한다: 옵션이 있으면 그 기준, 없으면 등신으로 자동 (3등신 미만 아기, 4등신 미만 어린이, 그 이상 청소년). */
export function bodyTypeOf(b: Pick<BodySize, 'height' | 'head' | 'body'>): { type: BodyType; source: 'option' | 'auto' } {
  if (b.body) return { type: b.body, source: 'option' };
  const heads = b.height && b.head ? b.height / b.head : undefined;
  return { type: heads !== undefined && heads < 3 ? 'arcobaleno_baby' : heads !== undefined && heads < 4 ? 'child' : 'teen', source: 'auto' };
}
export const bodySay = (b: Pick<BodySize, 'height' | 'head' | 'body'>): string => { const t = bodyTypeOf(b); return `체형 기준은 ${BODY_KO[t.type]}(${t.type})${t.source === 'option' ? ' (--body 옵션)' : ' (등신으로 자동 판정)'}예요.`; };

/** 임시. 윤곽으로 잰 손은 주먹이면 편 손의 이 배로 짧게 재진다 (길이 0.6배, 폭 그대로: 넓이의 제곱근 0.77배). */
const FIST = 0.77;
/** 윤곽으로 잰 크기가 모델로 잰 크기의 이 배를 넘고 위 한계도 넘으면 모델의 길이를 믿지 않고 묻는다 (임시. 가히리 34손에서는 가장 커야 1.07배). 비스듬한 큰 손이나 장갑을 모델이 짧게 재는 경우다. */
const DISAGREE = 1.25;
/** 기준 그림의 손과 크기가 같다고 볼 폭 (임시. 가9가 파츠 배율에 쓰는 11%와 같다). 안내 글에 한 줄 더할지만 정한다. */
const SAME_AS_REF = 0.11;

export interface HandSize {
  side: Side;
  /** 손 인식 모델이 찾은 손목에서 가운뎃손가락 끝까지 (마디를 이은 길이). 못 알아봤으면 없다. */
  length?: number;
  /** 윤곽에서 잰 길이(손목 그루터기를 뺀)와 가장 넓은 폭. */
  outline: number; width: number;
  arm?: number; forearm?: number;
  /** 기준 그림의 손 ÷ 지금 손 (몸 크기를 맞춘 뒤). 찾지 못했으면 없다. */
  ref?: number;
  /** 파츠 그림의 손을 몇 배로 키워 썼는지 (몸통이 1). */
  scale?: number;
  /** 팔 끝의 폭이 그려진 손목 폭의 몇 배인지. */
  wrist?: number;
  /** 손의 배율을 무엇이 정했는지: 기준 그림의 손(ref), 팔 끝과 맞춘 손목 폭(wrist). 없으면 그려진 그대로. */
  by?: 'ref' | 'wrist';
}
export interface BodySize {
  /** 정수리(머리 파츠의 꼭대기)에서 바닥까지. 머리나 다리가 없으면 없다. */
  height?: number;
  /** 정수리에서 턱 밑까지. */
  head?: number;
  hands: HandSize[];
  arms: Array<{ side: Side; len: number }>;
  legs: Array<{ side: Side; len: number }>;
  feet: Array<{ side: Side; len: number }>;
  /** 팔은 있는데 손 파츠가 없는 쪽 (손이 없다고 적어 둔 것). 손이 팔 그림에 붙어 있을 수 있다. */
  bare?: Side[];
  /** 팔과 손에 쓴 배율 (몸통이 1). 손 크기에 한 답은 그림과 이 배율에 묶인다: 관절 자리나 머리, 다리의 배율만 다른 안에서 같은 손을 또 묻지 않는다. */
  drawn?: string;
  /** 체형 종류 (--body). 없으면 등신으로 자동 판정한다. */
  body?: BodyType;
  /** 손 종류 (--hand-kind). glove·mech면 종류별 크기 상한을 쓴다. */
  handKind?: HandKind;
}

/** 손 길이 하나를 어른의 손과 견준 배수: 키와 팔에 견준 값의 기하 평균. 견줄 것이 없으면 null. */
export function handTimes(len: number, h: Pick<HandSize, 'arm'>, height?: number): number | null {
  const by = [[height, 1], [h.arm, HUMAN.arm]].flatMap(([own, adult]) => (own ? [(len / own) / (HUMAN.hand / adult!)] : []));
  return by.length ? by.reduce((s, v) => s * v, 1) ** (1 / by.length) : null;
}

/** 종합 점수에서 비율이 차지하는 몫 (임시). 여러 부위 가운데 가장 어긋난 것 하나의 점수를 쓴다: 평균을 내면 손 하나가 이상한 것이 묻힌다. */
export const PROPORTION_WEIGHT = 0.4;
/** 재지 못한 비율이 받을 수 있는 가장 높은 점수. 모르는 것에 만점을 주지 않는다. */
export const UNMEASURED_SHARE = 75;
/** 관절 점수와 비율 점수를 합친다. */
export function withProportion(joints: number, items: ReadonlyArray<Pick<GlobalItem, 'share'>>): number {
  const s = items.flatMap(i => (i.share === undefined ? [] : [i.share]));
  return s.length ? joints * (1 - PROPORTION_WEIGHT) + Math.min(...s) * PROPORTION_WEIGHT : joints;
}

const pct = (v: number): string => `${(v * 100).toFixed(1)}%`, x2 = (v: number): string => `${v.toFixed(2)}배`;
const SIDE: Record<Side, string> = { R: '앞쪽', L: '뒤쪽' };

interface HandRead { h: HandSize; /** 어른의 몇 배로 볼지. */ times: number; /** 모델로 잰 값. */ sure: boolean; big: boolean; small: boolean; over: boolean; vague: boolean; /** 윤곽 길이 ÷ 머리 높이 (장갑·기계 손만). */ headRatio?: number }
function readHand(h: HandSize, b: BodySize, chibi: boolean): HandRead | null {
  const est = Math.sqrt(Math.max(0, h.outline) / HUMAN.hand * h.width / HUMAN.handWidth) * HUMAN.hand, byShape = handTimes(est, h, b.height), byModel = h.length ? handTimes(h.length, h, b.height) : null;
  if (byShape === null) return null;
  const kind = b.handKind === 'glove' || b.handKind === 'mech' ? b.handKind : null;
  const max = Math.max(chibi ? HAND_LOOK.chibiMax.value : HAND_LOOK.max.value, kind ? HAND_KIND_MAX[kind].value : 0), min = HAND_LOOK.min.value;
  // 굽힌 손가락과 비스듬한 손은 실제보다 짧게 재질 뿐 길게 재지지 않는다. 그래서 작다는 판정은 윤곽으로 재도 작을 때만 한다.
  const times = byModel === null ? byShape : byModel >= 1 ? byModel : Math.min(1, Math.max(byModel, byShape)), split = byModel !== null && byShape > max && byShape > byModel * DISAGREE;
  const over = !!h.length && !!b.height && h.length / b.height > (chibi ? HAND_CAP.chibi : HAND_CAP.other).value;
  // 장갑·기계 손은 머리 높이와도 견준다: 패딩 몫을 봐줘도 머리만큼 큰 장갑은 걸려야 한다.
  const headRatio = kind && b.head ? h.outline / b.head : undefined;
  const big = over || times > max || (headRatio !== undefined && headRatio > HAND_HEAD_CAP[kind!].value), small = times < (byModel === null ? min * FIST : min);
  // 모델이 못 알아본 맨손은 주먹인지 편 손인지 모른다. 주먹이어도 크지 않고 편 손이어도 작지 않을 때만 잰 것으로 친다.
  // 장갑·기계 손은 윤곽 자체가 잰 크기다 (모델이 못 알아보는 것이 정상). 대신 폭÷길이 비율이 이상하면 묻는다.
  const ratio = h.outline > 0 ? h.width / h.outline : 0;
  const vague = !big && !small && (split || (kind ? ratio < HAND_KIND_RATIO.min || ratio > HAND_KIND_RATIO.max : byModel === null && (times / FIST > max || times < min)));
  return { h, times, sure: (byModel !== null || !!kind) && !split, big, small, over, vague, ...(headRatio !== undefined ? { headRatio } : {}) };
}

/** 편 손이 어른의 비율이 되는 길이 (지금 파츠 그림의 px). */
const adultPx = (h: HandSize, height?: number): number => Math.round(1 / handTimes(1, h, height)! / (h.scale ?? 1));
/** 파츠 그림의 손을 어떻게 고쳐야 하는지. 도구가 배율을 정한 손은 그림의 크기만 줄여서는 도로 커지므로 그 까닭을 고치게 한다. */
function handFix(r: HandRead, max: number, height?: number): { redraw?: Redraw; say: string } {
  const s = r.h.scale ?? 1, drawn = r.times / s, part = `hand_${r.h.side}`, ko = SIDE[r.h.side], px = adultPx(r.h, height);
  // 그려진 손은 맞는데, 손목이 팔 끝보다 가늘어서 손 전체를 키운 것이다.
  if (r.h.by === 'wrist' && r.big && s > 1 && drawn <= max && drawn >= HAND_LOOK.min.value) return { redraw: { part, what: 'wrist', times: r.h.wrist ?? s }, say: `${ko} 손은 그려진 크기(어른의 ${x2(drawn)})가 맞는데, 손목이 팔 끝보다 가늘어서 도구가 ${x2(s)}로 키웠어요. 손은 그대로 두고 손목의 폭만 약 ${x2(r.h.wrist ?? s)}로 다시 받으세요` };
  const ref = r.h.by === 'ref' ? { ref: 1 / r.times } : {}, times = 1 / drawn;
  if (r.h.by === 'ref' && Math.abs(times - 1) <= SAME_AS_REF) return { say: `${ko} 손은 파츠 그림의 크기가 맞는데, 도구가 기준 그림의 손 크기에 맞췄어요. 파츠는 그대로 두고 기준 그림의 손을 약 ${x2(1 / r.times)}로 고쳐서 다시 넣으세요` };
  return { redraw: { part, what: 'size', times, px, ...ref }, say: `${ko} 손은 지금 그림의 약 ${x2(times)}로 다시 받으세요${r.h.by === 'ref' ? `. 도구가 손을 기준 그림의 손 크기에 맞추므로, 기준 그림의 손도 약 ${x2(1 / r.times)}로 고쳐야 해요` : ''}` };
}

/** 나16의 손: 어른과 견준 크기. 손도 팔도 없으면 null. */
export function handSizeCheck(b: BodySize): GlobalItem | null {
  const btt = bodyTypeOf(b), bt = btt.type, chibi = bt === 'arcobaleno_baby' || (bt === 'child' && btt.source === 'option'), bare = b.bare ?? [];
  const rs = b.hands.flatMap(h => readHand(h, b, chibi || bt === 'large') ?? []), noPart = bare.length ? `${bare.map(s => SIDE[s]).join(', ')} 손은 파츠가 없어서 재지 못했어요. 손이 팔 그림에 붙어 있으면 그 손이 얼굴이나 팔에 견줘 너무 크거나 작지 않은지도 봐 주세요.` : '';
  if (!rs.length) return b.hands.length ? unmeasured('손', '키도 팔 길이도 알 수 없어 손 크기를 견줄 것이 없어요.') : bare.length ? unmeasured('손', noPart) : null;
  const kind = b.handKind === 'glove' || b.handKind === 'mech' ? b.handKind : null;
  const baseMax = chibi || bt === 'large' ? HAND_LOOK.chibiMax : HAND_LOOK.max;
  const max = kind && HAND_KIND_MAX[kind].value > baseMax.value ? HAND_KIND_MAX[kind] : baseMax, min = HAND_LOOK.min, share = (r: HandRead): number => Math.min(r.sure ? 100 : UNMEASURED_SHARE, shareOf(r.times, { full: min.value, zero: 0.35 }, { full: max.value, zero: max.value + 0.3 }));
  const bad = rs.filter(r => r.big || r.small), vague = rs.filter(r => r.vague), over = rs.some(r => r.over), worst = Math.min(...rs.map(share), bare.length ? UNMEASURED_SHARE : 100);
  const say = (r: HandRead): string => {
    const len = r.h.length, own = len ? [b.height ? `키의 ${pct(len / b.height)}` : '', r.h.arm ? `팔의 ${pct(len / r.h.arm)}` : '', r.h.forearm ? `아래팔의 ${pct(len / r.h.forearm)}` : ''].filter(Boolean).join(', ') : '윤곽으로 어림';
    return `${SIDE[r.h.side]} 손 어른의 ${x2(r.times)} (${own})`;
  };
  const state = (r: HandRead): string => `${r.h.side}${r.over ? '불합격' : r.big ? '큼' : r.small ? '작음' : r.vague ? '모름' : '맞음'}`;
  const base = { key: 'handsize', label: '크기 (몸 비율)', where: '손', value: rs.map(say).join(', '), kind: 'fail' as const, id: '나16', share: worst, ...(b.drawn ? { same: [b.drawn, ...rs.map(state), ...bare.map(s => `${s}없음`)].join('|') } : {}) };
  const std = `${bodySay(b)} 어른은 손목에서 가운뎃손가락 끝까지가 키의 ${pct(HUMAN.hand)}, 팔의 ${pct(HUMAN.hand / HUMAN.arm)}, 아래팔의 ${pct(HUMAN.hand / HUMAN.forearm)}예요.`;
  const unsure = vague.length ? (kind ? `${HAND_KO[kind]}의 폭과 길이 비율이 이상해요 (정상 ${HAND_KIND_RATIO.min}~${HAND_KIND_RATIO.max}). 손가락과 엄지 비율이 맞는지, 손이 얼굴이나 팔에 견줘 너무 크거나 작지 않은지 보고 답해 주세요.` : `손 인식 모델이 ${vague.length === rs.length ? '손을' : `${vague.map(r => SIDE[r.h.side]).join(', ')} 손을`} 알아보지 못했거나 윤곽과 다르게 재서, 주먹인지 편 손인지에 따라 크기가 달라져요. 손이 얼굴이나 팔에 견줘 너무 크거나 작지 않은지 보고 답해 주세요.`) : '';
  const kindSay = kind ? ` ${HAND_KO[kind]}이라 크기 위 한계는 어른의 ${max.value}배, 길이는 머리 높이의 ${HAND_HEAD_CAP[kind].value}배까지예요${rs.some(r => r.headRatio !== undefined) ? ` (지금 ${rs.map(r => `${SIDE[r.h.side]} ${r.headRatio?.toFixed(2) ?? '?'}배`).join(', ')})` : ''}.` : '';
  if (bad.length) {
    const like = bad.every(r => r.h.ref !== undefined && Math.abs(r.h.ref - 1) <= SAME_AS_REF), fix = bad.map(r => handFix(r, max.value, b.height));
    const odd = (['big', 'small'] as const).flatMap(k => { const v = bad.filter(r => r[k]); return v.length ? [`${v.map(r => SIDE[r.h.side]).join(', ')} 손이 몸에 견줘 너무 ${k === 'big' ? '커요' : '작아요'}`] : []; }).join('. ');
    return {
      ...base, pass: false, grade: over ? 'error' : 'warn', code: 'PROPORTION_ODD', limits: over ? [chibi ? HAND_CAP.chibi : HAND_CAP.other] : bad.some(r => r.big) ? [max] : [min],
      redraw: fix.flatMap(f => f.redraw ?? []),
      detail: [std + kindSay, over ? `손 길이가 키의 ${pct((chibi ? HAND_CAP.chibi : HAND_CAP.other).value)}를 넘으면 불합격이에요.` : `임시 기준은 어른의 ${min.value}~${max.value}배예요.`, `${odd}.`, `고치려면: ${fix.map(f => f.say).join('. ')}.`, like ? '기준 그림의 손도 같은 크기예요. 일부러 이렇게 그린 캐릭터인지 봐 주세요.' : '', unsure, noPart].filter(Boolean).join(' '),
    };
  }
  if (vague.length || bare.length) return { ...base, pass: false, grade: 'ask', provisional: true, code: 'PROPORTION_UNMEASURED', redraw: vague.map(r => ({ part: `hand_${r.h.side}`, what: 'look' as const, px: adultPx(r.h, b.height) })), detail: [std, unsure, noPart].filter(Boolean).join(' ') };
  return { ...base, pass: true, grade: 'warn', limits: [min, max, ...(kind ? [HAND_HEAD_CAP[kind]] : [])], detail: `${std}${kindSay} 임시 기준은 어른의 ${min.value}~${max.value}배예요.` };
}

const unmeasured = (where: string, detail: string): GlobalItem => ({ key: 'bodysize', label: '크기 (몸 비율)', where, value: '재지 못함', pass: false, kind: 'fail', id: '나16', grade: 'ask', provisional: true, code: 'PROPORTION_UNMEASURED', share: UNMEASURED_SHARE, detail: `${detail} 그림을 보고 답해 주세요.` });

/** 나16의 팔, 다리, 발. */
export function limbSizeChecks(b: BodySize): GlobalItem[] {
  if (!b.height || !b.head) return b.arms.length || b.legs.length ? [unmeasured('팔다리', '머리나 다리가 없어 키를 알 수 없고, 팔다리 길이를 견줄 것이 없어요.')] : [];
  const h = b.height, body = h - b.head, bt = bodyTypeOf(b).type, small = bt === 'arcobaleno_baby' || bt === 'child';
  const one = (kind: 'arm' | 'leg', ko: string, list: BodySize['arms'], zero: { low: number; high: number }, adult: number): GlobalItem[] => {
    if (!list.length) return [];
    const { min, max } = BODY_LIMB[bt][kind], rs = list.map(l => ({ side: l.side, v: l.len / body })), bad = rs.filter(r => r.v < min.value || r.v > max.value);
    return [{
      key: `${kind}size`, label: '길이 (몸 비율)', where: ko, value: rs.map(r => `${SIDE[r.side]} ${pct(r.v)}`).join(', '), pass: !bad.length, kind: 'fail', id: '나16', grade: 'warn', limits: [min, max], code: 'PROPORTION_ODD',
      share: Math.min(...rs.map(r => shareOf(r.v, { full: min.value, zero: zero.low }, { full: max.value, zero: zero.high }))), redraw: bad.map(r => ({ part: `${kind}_${r.side}`, what: 'length' as const, times: (r.v < min.value ? min.value * 1.2 : max.value / 1.2) / r.v })),
      detail: `${bodySay(b)} 머리를 뺀 키에 견준 길이예요. 어른은 ${pct(adult)}, 임시 기준은 ${pct(min.value)}~${pct(max.value)}예요.${bad.length ? ` ${bad.map(r => `${SIDE[r.side]} ${iGa(ko)} 너무 ${r.v < min.value ? '짧아요' : '길어요'}`).join(', ')}. 관절 자리를 잘못 잡은 것인지, 그림이 그런 것인지 봐 주세요.` : ''}`,
    }];
  };
  const out = [
    ...one('arm', '팔', b.arms, small ? { low: 0.12, high: 0.85 } : { low: 0.16, high: 0.7 }, HUMAN.arm / (1 - HUMAN.head)),
    ...one('leg', '다리', b.legs, small ? { low: 0.18, high: 1 } : { low: 0.28, high: 0.88 }, HUMAN.leg / (1 - HUMAN.head)),
  ];
  if (b.feet.length) {
    // 앞을 보는 발은 짧게 그려진다. 그래서 두 발 가운데 긴 쪽만 본다.
    const { min, max } = bt === 'large' ? { min: { ...LIMB_LOOK.foot.min, value: 0.04 }, max: { ...LIMB_LOOK.foot.max, value: 0.25, basis: LARGEB } } : LIMB_LOOK.foot, f = b.feet.reduce((x, y) => (y.len > x.len ? y : x)), v = f.len / h, pass = v >= min.value && v <= max.value;
    out.push({
      key: 'footsize', label: '길이 (몸 비율)', where: '발', value: `${SIDE[f.side]} ${pct(v)}`, pass, kind: 'fail', id: '나16', grade: 'warn', limits: [min, max], code: 'PROPORTION_ODD', share: shareOf(v, { full: min.value, zero: 0.02 }, { full: max.value, zero: max.value + 0.06 }),
      redraw: pass ? [] : b.feet.filter(x => v < min.value || x.len / h > max.value).map(x => ({ part: `leg_${x.side}`, what: 'foot' as const, times: (v < min.value ? min.value * 1.2 : max.value / 1.2) * h / x.len })),
      detail: `두 발 가운데 긴 쪽을 키에 견준 길이예요. 어른은 ${pct(HUMAN.foot)}, 임시 기준은 ${pct(min.value)}~${pct(max.value)}예요.${pass ? '' : ` 발이 너무 ${v < min.value ? '작아요' : '커요'}.`}`,
    });
  }
  return out;
}

/** 나13과 나16 모두. */
export function bodySizeChecks(b: BodySize): GlobalItem[] {
  const head = b.height && b.head ? [headsCheck(b.height, b.head)] : [], hand = handSizeCheck(b);
  return [...head, ...(hand ? [hand] : []), ...limbSizeChecks(b)];
}

