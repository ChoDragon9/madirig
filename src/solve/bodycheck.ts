// 나10~나14: 몸 전체의 비율을 보는 검사 (손, 팔다리의 크기를 보는 나16은 bodysize.ts). 값만 받아 판정하므로 그림 없이 시험할 수 있다. 파일 입출력 없음.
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

/** 점수가 줄어드는 자리: 여기까지 100점(full), 보고 답할 선에서 50점(look), 여기부터 0점(zero). 모두 임시다: 점수만 정하고 합격은 정하지 않는다. */
export interface Curve { full: number; look: number; zero: number }
/** 점수: 안쪽(full)이면 100, 보고 답할 선(look)에서 50, 끝(zero)에서 0. 사이는 고르게 줄어든다. */
export function shareOf(v: number, low: Curve | null, high: Curve | null): number {
  const side = (d: number, look: number, zero: number): number => (d <= 0 ? 100 : d <= look ? 100 - 50 * d / look : Math.max(0, 50 - 50 * (d - look) / (zero - look)));
  const a = low ? side(low.full - v, low.full - low.look, low.full - low.zero) : 100, b = high ? side(v - high.full, high.look - high.full, high.zero - high.full) : 100;
  return Math.min(a, b);
}

const pct = (v: number): string => `${+(v * 100).toFixed(1)}%`;

/** 나10: 위팔과 아래팔, 허벅지와 정강이의 길이 비율. 잴 것이 없으면 null. */
export function ratioCheck(limbs: Array<{ label: string; up: number; lo: number }>): GlobalItem | null {
  if (!limbs.length) return null;
  const { min, max } = RATIO_LIMITS, rs = limbs.map(l => ({ label: l.label, r: l.up / l.lo }));
  return {
    key: 'ratio', label: '길이 비율 (위:아래)', value: rs.map(x => `${x.label} ${x.r.toFixed(2)}`).join(', '), pass: rs.every(x => x.r >= min.value && x.r <= max.value),
    kind: 'fail', id: '나10', grade: 'warn', share: Math.min(...rs.map(x => shareOf(x.r, { full: min.value, look: 0.55, zero: 0.35 }, { full: max.value, look: 1.8, zero: 2.8 }))), limits: [min, max], code: 'LENGTH_RATIO', detail: `위팔:아래팔과 허벅지:정강이 모두 임시 기준 ${min.value}~${max.value} 안이어야 해요.`,
  };
}

/** 나11: 좌우 같은 뼈의 길이 차. drawn은 파츠 그림 자체의 좌우 길이 차로, 까닭을 적는 데만 쓴다. */
export function symmetryCheck(pairs: Array<{ label: string; r: number; l: number; drawn?: number }>): GlobalItem | null {
  if (!pairs.length) return null;
  const ds = pairs.map(p => ({ ...p, d: Math.abs(p.r - p.l) / Math.max(p.r, p.l) })), over = ds.filter(p => !(p.d <= SYMMETRY_LIMIT.value));
  const art = over.filter(p => (p.drawn ?? 0) > 0.03 && p.d < (p.drawn ?? 0) + 0.04).map(p => p.label);
  return {
    key: 'symmetry', label: '좌우 뼈 길이 차', value: ds.map(p => `${p.label} ${(p.d * 100).toFixed(1)}%`).join(', '), pass: !over.length,
    kind: 'fail', id: '나11', grade: 'warn', limits: [SYMMETRY_LIMIT], code: 'ASYMMETRY', share: shareOf(Math.max(...ds.map(p => p.d)), null, { full: SYMMETRY_LIMIT.value, look: 0.25, zero: 0.5 }), over: over.map(p => p.label),
    detail: `임시 기준은 ${pct(SYMMETRY_LIMIT.value)} 이하예요.${art.length ? ` ${art.join(', ')}의 차이는 파츠 그림의 길이가 좌우로 달라서 생겼어요. 3/4 옆모습의 먼 쪽이라 짧게 그린 것이면 괜찮아요.` : ''}`,
  };
}

/**
 * 좌우 길이 차에서 떨어진 쌍 가운데, 그림을 다시 받아야 하는 팔다리와 짧은 쪽.
 * 뼈 길이가 떨어진 쌍(over)만 본다: 아래팔이 떨어졌는데 다리 그림의 길이도 다르다고 다리를 다시 그리라고 하지 않는다.
 * 파츠 그림의 길이가 기준 안에서 같으면 그림이 아니라 관절 자리의 문제라 요청하지 않는다. drawn은 배율을 먹인 파츠의 길이.
 */
export function shortLimbs(over: string[], drawn: Record<'arm' | 'leg', { R: number; L: number } | null>): Array<{ kind: 'arm' | 'leg'; short: 'R' | 'L'; diff: number }> {
  const names = { arm: ['위팔', '아래팔'], leg: ['허벅지', '정강이'] };
  return (['arm', 'leg'] as const).flatMap(kind => {
    const d = drawn[kind]; if (!d || !d.R || !d.L || !over.some(l => names[kind].includes(l))) return [];
    const diff = Math.abs(d.R - d.L) / Math.max(d.R, d.L);
    return diff <= SYMMETRY_LIMIT.value ? [] : [{ kind, short: d.R < d.L ? 'R' as const : 'L' as const, diff }];
  });
}

/** 좌우 발목의 높이가 이만큼(다리 길이의 몫) 넘게 다르면 같은 비율 자리로 맞춘다. 정강이 길이로는 4%쯤이다 (잠정. 자리를 고를 때만 쓰고 합격을 정하지 않는다). */
export const ANKLE_APART = 0.015;
/** 두 다리의 발목 후보가 이 안에서 가까우면 같은 자리를 찾은 것으로 본다 (잠정. 자리를 고를 때만 쓴다). */
export const ANKLE_NEAR = 0.03;
export interface AnkleSpot { /** 바닥에서 잰 높이 ÷ 다리 길이. */ up: number; prior: number }
/**
 * 좌우 발목이 놓일 같은 높이 (다리 길이의 몫). 이미 비슷하면 null.
 * 한쪽이 바짓단이나 장화 윗단을 발목으로 잡은 것이면 가운데 값은 두 쪽 다 틀리게 한다. 그래서 두 다리의 후보 가운데 높이가 서로 맞는 짝을 찾아
 * 그 짝에서 더 믿을 만한 쪽의 높이를 쓰고, 맞는 짝이 없으면 고른 두 자리 가운데 더 믿을 만한 쪽(같으면 낮은 쪽)을 따른다.
 */
export function evenAnkles(picked: [AnkleSpot, AnkleSpot], all: [AnkleSpot[], AnkleSpot[]]): number | null {
  if (Math.abs(picked[0].up - picked[1].up) <= ANKLE_APART) return null;
  const surer = (a: AnkleSpot, b: AnkleSpot): number => (a.prior !== b.prior ? (a.prior > b.prior ? a.up : b.up) : Math.min(a.up, b.up));
  let best: [AnkleSpot, AnkleSpot] | null = null;
  for (const a of [picked[0], ...all[0]]) for (const b of [picked[1], ...all[1]]) if (Math.abs(a.up - b.up) <= ANKLE_NEAR && (!best || a.prior + b.prior > best[0].prior + best[1].prior + 1e-9)) best = [a, b];
  return surer(...(best ?? picked));
}

/** 나12: 두 발바닥의 높이 차. */
export function feetCheck(soleR: number, soleL: number, legLen: number): GlobalItem {
  const d = Math.abs(soleR - soleL), f = d / legLen;
  return {
    key: 'feet', label: '두 발 높이 차', value: `${d.toFixed(0)}px (다리 길이의 ${(f * 100).toFixed(1)}%)`, pass: f <= FEET_LIMIT.value,
    kind: 'info', id: '나12', limits: [FEET_LIMIT], code: 'FEET_NOT_LEVEL', detail: `임시 기준은 ${pct(FEET_LIMIT.value)} 이하예요. 3/4 옆모습 그림은 먼 쪽 발이 높게 그려지는 것이 보통이에요. 옆에서 보는 게임이면 발 높이를 맞춘 안을 쓰세요.`,
  };
}

/** 나13: 등신. 정수리에서 바닥까지를 정수리에서 턱 밑까지로 나눈 값. */
export function headsCheck(height: number, headLen: number): GlobalItem {
  const { min, max } = HEADS_LIMITS, n = height / headLen, pass = n >= min.value && n <= max.value;
  return {
    key: 'proportion', label: '크기 (등신)', where: '머리', value: `${n.toFixed(1)}등신`, pass,
    kind: 'fail', id: '나13', grade: 'warn', limits: [min, max], code: 'PROPORTION_ODD', share: shareOf(n, { full: 1.7, look: min.value, zero: 1 }, { full: 8.5, look: max.value, zero: 12 }),
    redraw: pass ? [] : [{ part: 'head', what: 'size', times: n / (n < min.value ? 1.7 : 8.5) }],
    detail: `키를 머리 길이로 나눈 값이에요. 기준은 ${min.value}~${max.value}등신이에요 (${max.value}는 임시 기준).${pass ? '' : ` 머리가 몸에 견줘 너무 ${n < min.value ? '크거나' : '작거나'}, 머리나 다리를 잘못 잡았을 수 있어요.`}`,
  };
}

/** 나14: 파츠마다 기준 그림의 자리에서 벗어난 거리(몸통 길이 대비)로 낸 닮음. 몸통 길이의 절반 넘게 벗어난 파츠는 0으로 친다. */
export const similarity = (errs: number[]): number => 1 - errs.reduce((s, e) => s + Math.min(1, e / 0.5), 0) / errs.length;
