// 나10~나14: 몸 전체의 비율을 보는 검사. 값만 받아 판정하므로 그림 없이 시험할 수 있다. 파일 입출력 없음.
import type { Limit } from '../core/verdict.js';
import type { GlobalItem } from './solve.js';

/** 나10: 위쪽 뼈 ÷ 아래쪽 뼈. 팔과 다리가 같은 범위를 쓴다. */
const HUMAN = '사람은 위팔÷아래팔 1.22~1.27, 허벅지÷정강이 1.00~1.35. 맞는 가히리 리그는 0.83~1.27과 0.74~1.10';
export const RATIO_LIMITS: { min: Limit; max: Limit } = {
  min: { value: 0.7, unit: '배', about: '위쪽 뼈의 길이를 아래쪽 뼈로 나눈 값의 아래 한계', basis: HUMAN },
  max: { value: 1.4, unit: '배', about: '위쪽 뼈의 길이를 아래쪽 뼈로 나눈 값의 위 한계', basis: HUMAN },
};
/** 나11: 좌우 같은 뼈의 길이 차 (긴 쪽 대비). */
export const SYMMETRY_LIMIT: Limit = { value: 0.1, unit: '긴 쪽 대비', about: '좌우 같은 뼈의 길이 차', basis: '맞는 가히리 리그 36개 가운데 5%를 넘은 것 7개, 10%를 넘은 것 2개. 비스듬한 그림은 먼 쪽이 짧게 그려진다' };
/** 나12: 두 발바닥의 높이 차 (다리 길이 대비). */
export const FEET_LIMIT: Limit = { value: 0.02, unit: '다리 길이 대비', about: '두 발바닥의 높이 차' };
/** 나13: 키 ÷ 머리 길이. 아래 한계만 출처가 있다. */
export const HEADS_LIMITS: { min: Limit; max: Limit } = {
  min: { value: 1.5, unit: '등신', about: '가장 작은 등신', source: '김석래, 정진헌 2015, EBS 캐릭터 81개의 등신: 가장 작은 칸이 1.5~1.9등신' },
  max: { value: 9, unit: '등신', about: '가장 큰 등신' },
};
/** 나14: 기준 그림과 닮음. */
export const LIKE_LIMIT: Limit = { value: 0.8, unit: '닮음 (0..1)', about: '기준 그림에서 찾은 파츠 중심과 리그의 파츠 중심이 가까운 정도' };

const pct = (v: number): string => `${+(v * 100).toFixed(1)}%`;

/** 나10: 위팔과 아래팔, 허벅지와 정강이의 길이 비율. 잴 것이 없으면 null. */
export function ratioCheck(limbs: Array<{ label: string; up: number; lo: number }>): GlobalItem | null {
  if (!limbs.length) return null;
  const { min, max } = RATIO_LIMITS, rs = limbs.map(l => ({ label: l.label, r: l.up / l.lo }));
  return {
    key: 'ratio', label: '길이 비율 (위:아래)', value: rs.map(x => `${x.label} ${x.r.toFixed(2)}`).join(', '), pass: rs.every(x => x.r >= min.value && x.r <= max.value),
    kind: 'fail', id: '나10', grade: 'warn', limits: [min, max], code: 'LENGTH_RATIO', detail: `위팔:아래팔과 허벅지:정강이 모두 임시 기준 ${min.value}~${max.value} 안이어야 해요.`,
  };
}

/** 나11: 좌우 같은 뼈의 길이 차. drawn은 파츠 그림 자체의 좌우 길이 차로, 까닭을 적는 데만 쓴다. */
export function symmetryCheck(pairs: Array<{ label: string; r: number; l: number; drawn?: number }>): GlobalItem | null {
  if (!pairs.length) return null;
  const ds = pairs.map(p => ({ ...p, d: Math.abs(p.r - p.l) / Math.max(p.r, p.l) })), over = ds.filter(p => !(p.d <= SYMMETRY_LIMIT.value));
  const art = over.filter(p => (p.drawn ?? 0) > 0.03 && p.d < (p.drawn ?? 0) + 0.04).map(p => p.label);
  return {
    key: 'symmetry', label: '좌우 뼈 길이 차', value: ds.map(p => `${p.label} ${(p.d * 100).toFixed(1)}%`).join(', '), pass: !over.length,
    kind: 'fail', id: '나11', grade: 'warn', limits: [SYMMETRY_LIMIT], code: 'ASYMMETRY',
    detail: `임시 기준은 ${pct(SYMMETRY_LIMIT.value)} 이하예요.${art.length ? ` ${art.join(', ')}의 차이는 파츠 그림의 길이가 좌우로 달라서 생겼어요. 3/4 옆모습의 먼 쪽이라 짧게 그린 것이면 괜찮아요.` : ''}`,
  };
}

/** 나12: 두 발바닥의 높이 차. */
export function feetCheck(soleR: number, soleL: number, legLen: number): GlobalItem {
  const d = Math.abs(soleR - soleL), f = d / legLen;
  return {
    key: 'feet', label: '두 발 높이 차', value: `${d.toFixed(0)}px (다리 길이의 ${(f * 100).toFixed(1)}%)`, pass: f <= FEET_LIMIT.value,
    kind: 'info', id: '나12', limits: [FEET_LIMIT], code: 'FEET_NOT_LEVEL', detail: `임시 기준은 ${pct(FEET_LIMIT.value)} 이하예요. 3/4 옆모습 그림은 먼 쪽 발이 높게 그려지는 것이 보통이에요. 옆에서 보는 게임이면 발 높이를 맞춘 안을 쓰세요.`,
  };
}

/** 나13: 등신. */
export function headsCheck(height: number, headLen: number): GlobalItem {
  const { min, max } = HEADS_LIMITS, n = height / headLen;
  return {
    key: 'proportion', label: '몸 비율', value: `${n.toFixed(1)}등신`, pass: n >= min.value && n <= max.value,
    kind: 'info', id: '나13', limits: [min, max], detail: `키를 머리 길이로 나눈 값이에요. ${min.value}~${max.value}등신을 벗어나면 머리나 다리를 잘못 잡았을 수 있어요 (${max.value}는 임시 기준). 그림체에 따라 달라서 알림만 해요.`,
  };
}

/** 나14: 파츠마다 기준 그림의 자리에서 벗어난 거리(몸통 길이 대비)로 낸 닮음. 몸통 길이의 절반 넘게 벗어난 파츠는 0으로 친다. */
export const similarity = (errs: number[]): number => 1 - errs.reduce((s, e) => s + Math.min(1, e / 0.5), 0) / errs.length;
