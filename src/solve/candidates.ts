// 안 고르기의 순수 계산: 점수 묶기, 안끼리 다른 정도, 다른 안 고르기, 모자란 까닭, 굽는 관절 옮기기, 다음에 할 일. 그림도 파일도 보지 않는다.
import { CheckLine, Judged, Verdict, verdictRank } from '../core/verdict.js';
import { MAX_SCREEN_HEIGHT, VISIBLE_PX } from '../core/screen.js';
import { PROBLEMS } from '../core/problems.js';

/** 내려는 안의 수. */
export const WANTED = 3;
/** 불합격인 안의 점수가 넘지 못하고, 불합격이 아닌 안의 점수가 내려가지 않는 선. 점수를 읽기 위한 눈금일 뿐이고 합격은 정하지 않는다 (임시, 출처 없음). */
export const FAIL_CEILING = 50;

/** 보여 줄 점수. 불합격이면 반으로 눌러 50점 아래로, 아니면 50점 위로 둔다. 그래서 다른 실행과 견줘도 불합격이 합격보다 높지 않다. */
/** 사람이 직접 확인해 준 손 값(--human-hand)으로 통과한 안의 점수 상한. 확인이 진짜 사용자 확인인지 도구는 알 수 없어서, 높은 점수만으로 통합 기준으로 삼지 않게 한다. */
export const HUMAN_HAND_CEILING = 94.9;
export function shownScore(raw: number, verdict: Verdict, humanHand = false): number {
  const v = Math.max(0, Math.min(100, Number.isFinite(raw) ? raw : 0));
  const shown = verdict === 'fail' ? Math.floor(v / 100 * (FAIL_CEILING - 0.1) * 10) / 10 : Math.round(Math.max(FAIL_CEILING, v) * 10) / 10;
  return humanHand ? Math.min(shown, HUMAN_HAND_CEILING) : shown;
}

/** 안 하나에서 다른 정도를 재는 데 쓰는 값. 관절은 몸통에 견준 자리, 파츠는 배율과 그림의 긴 변 (모두 리그 좌표). */
export interface Shape { height: number; joints: Record<string, [number, number]>; parts: Record<string, { scale: number; size: number }> }

/** 두 안이 화면에서 가장 크게 보일 때 가장 많이 다른 곳 (화면 px): 관절 자리의 차이와 파츠 크기의 차이 가운데 큰 값. 몸 전체가 같이 옮겨진 것은 차이가 아니다. */
export function separationPx(a: Shape, b: Shape): number {
  // 키가 큰 쪽의 눈금으로 재서 작게 잡는다.
  const px = MAX_SCREEN_HEIGHT / Math.max(1, a.height, b.height);
  let d = 0;
  for (const [k, p] of Object.entries(a.joints)) { const q = b.joints[k]; if (q) d = Math.max(d, Math.hypot(p[0] - q[0], p[1] - q[1])); }
  for (const [k, p] of Object.entries(a.parts)) { const q = b.parts[k]; if (q) d = Math.max(d, Math.abs(p.scale - q.scale) * Math.max(p.size, q.size)); }
  return d * px;
}

/** 다른 안으로 치는 가장 작은 차이 (화면 px). 이보다 커야 한다. */
export const DISTINCT_PX = VISIBLE_PX.value;
/** 먼저 더 뚜렷이 다른 것부터 고르는 차례 (화면 px). 차례만 정하고, 마지막 선은 DISTINCT_PX다. */
const SPREAD = [6, 2, DISTINCT_PX];

/**
 * 좋은 차례로 놓인 안들에서 서로 다른 것을 고른다. 합격한 것에서 먼저 고르고, 모자랄 때만 확인 필요, 판정 못 함, 불합격 차례로 채운다.
 * 어느 단계에서도 화면에서 1px 넘게 다르지 않으면 고르지 않는다.
 */
export function pickDistinct<T extends { verdict: Verdict }>(list: T[], apart: (a: T, b: T) => number, want = WANTED): T[] {
  const picked: T[] = [];
  for (const group of [0, 1, 2, 3].map(k => list.filter(r => verdictRank(r.verdict) === k))) for (const min of SPREAD) for (const r of group) {
    if (picked.length >= want) return picked;
    if (!picked.includes(r) && picked.every(p => apart(p, r) > min)) picked.push(r);
  }
  return picked;
}

export interface Shortage { wanted: number; passing: number; considered: number; same: number; failed: number; waiting: number; why: string }

/** 줄이 가리키는 곳과 검사 이름. */
const nameOf = (l: Pick<CheckLine, 'label' | 'where'>): string => `${l.where ? `${l.where} ` : ''}${l.label}`;
/** 가장 잦은 것부터 몇 개. */
function common(rows: string[][], most = 3): string {
  const n = new Map<string, number>();
  for (const r of rows) for (const k of new Set(r)) n.set(k, (n.get(k) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, most).map(([k, v]) => `${k} ${v}개`).join(', ');
}

/** 서로 다른 합격 안이 셋보다 적으면 그 까닭. 셋이 다 있으면 null. list는 검수한 모든 안, picked는 고른 안이다. */
export function shortage<T extends { verdict: Verdict; judged: Pick<Judged, 'errors' | 'rejected' | 'open' | 'unjudged'> }>(list: T[], picked: T[], apart: (a: T, b: T) => number, want = WANTED): Shortage | null {
  const passing = picked.filter(r => r.verdict === 'pass').length;
  if (passing >= want) return null;
  const alive = list.filter(r => r.verdict !== 'fail'), failed = list.filter(r => r.verdict === 'fail'), waiting = alive.filter(r => r.verdict !== 'pass');
  const same = alive.filter(r => !picked.includes(r) && picked.some(p => p.verdict !== 'fail' && apart(p, r) <= DISTINCT_PX)).length;
  const why: string[] = [`조합 ${list.length}개를 검수했어요`];
  if (failed.length) why.push(`${failed.length}개는 불합격이에요 (많이 걸린 것: ${common(failed.map(r => [...r.judged.errors, ...r.judged.rejected].map(nameOf)))})`);
  if (waiting.length) why.push(`${waiting.length}개는 아직 합격이 아니에요 (답하지 않았거나 재지 못한 것: ${common(waiting.map(r => [...r.judged.open, ...r.judged.unjudged].map(nameOf)))})`);
  if (same) why.push(`${same}개는 고른 안과 화면에서 ${DISTINCT_PX}px 넘게 다르지 않아 같은 안으로 보고 뺐어요`);
  return { wanted: want, passing, considered: list.length, same, failed: failed.length, waiting: waiting.length, why: `${why.join('. ')}.` };
}

/** 굽는 관절을 옮겨 보는 걸음과 한도 (팔다리 길이 대비). 어디까지 찾아볼지만 정하고 합격은 검사가 정한다 (임시, 출처 없음). */
export const BEND_STEP = 0.02, BEND_REACH = 0.1;
/** 가까운 곳부터 양쪽으로 옮겨 볼 거리들. */
export const bendMoves = (step = BEND_STEP, reach = BEND_REACH): number[] => Array.from({ length: Math.round(reach / step) }, (_, i) => Math.round((i + 1) * step * 1e6) / 1e6).flatMap(d => [d, -d]);

/** 굽는 관절에서 걸린 것의 크기: 오류, 경고, 접혀서 못 쓰는 각도 차례로 앞의 것이 하나라도 적으면 낫다. */
export interface BendCost { errors: number; warns: number; lost: number }
export const costLess = (a: BendCost, b: BendCost): boolean => a.errors !== b.errors ? a.errors < b.errors : a.warns !== b.warns ? a.warns < b.warns : a.lost < b.lost - 1e-6;
export const costFree = (c: BendCost): boolean => !c.errors && !c.warns && c.lost <= 1e-6;

/** 걸린 관절을 가까운 곳부터 옮겨 가며 다시 잰다. 걸린 것이 없는 자리가 나오면 멈추고, 끝까지 없으면 가장 덜 걸린 자리를 준다. 나아지지 않으면 옮기지 않는다 (move 0). */
export function searchBend(start: BendCost, measure: (move: number) => BendCost | null, budget: number, moves = bendMoves()): { move: number; cost: BendCost; tried: number } {
  let best = { move: 0, cost: start }, tried = 0;
  for (const m of moves) {
    if (costFree(best.cost) || tried >= budget) break;
    const c = measure(m); tried++;
    if (c && costLess(c, best.cost)) best = { move: m, cost: c };
  }
  return { ...best, tried };
}

/**
 * 합격하지 못한 안에서 다음에 바꿔 볼 것. 합격이 아니면 꼭 한 줄은 낸다.
 * 수정 가이드로 이미 보낸 것(guided)은 빼되, 그래서 남는 것이 없고 가이드도 없으면 그대로 적는다.
 */
export function nextSteps(verdict: Verdict, judged: Pick<Judged, 'errors' | 'rejected' | 'open' | 'unjudged'>, hasGuide: boolean, guided: (l: CheckLine) => boolean = () => false, most = 5): string[] {
  if (verdict === 'pass') return [];
  const hard = [...judged.errors, ...judged.rejected, ...judged.unjudged], rest = hard.filter(l => !(hasGuide && guided(l)));
  const from = verdict === 'review' ? judged.open : rest;
  const seen = new Map<string, { where: string[]; fix: string }>();
  for (const l of from) {
    const fix = (l.code && PROBLEMS[l.code]?.fix) || '결과 그림에서 이 항목을 보고, 파츠 그림이나 answers.json의 답을 바꿔 다시 실행하세요.';
    const k = l.code ?? l.id, s = seen.get(k) ?? { where: [], fix }; s.where.push(nameOf(l)); seen.set(k, s);
  }
  const out = [...seen.values()].slice(0, most).map(s => `${s.where.slice(0, 3).join(', ')}${s.where.length > 3 ? ` 외 ${s.where.length - 3}건` : ''}: ${s.fix}`);
  if (seen.size > most) out.push(`걸린 것이 ${seen.size - most}가지 더 있어요. REPORT.md의 "1안 검사" 표를 보세요.`);
  if (!out.length && !hasGuide) out.push('REPORT.md의 "1안 검사" 표에서 걸린 항목을 보고, 그 파츠 그림을 고치거나 --max-refine 값을 늘려 다시 실행하세요.');
  return out;
}
