// 발이 땅에 닿은 때와, 거기서 나오는 걸음의 박자. 파일 입출력 없음.
import { LEGS, LegName, QuadMotion } from './format.js';
import { QUAD_LIMITS as Q } from './rules.js';

const EPS = 1e-9;
/** 0 이상 n 미만으로 돌린다. */
export const wrap = (v: number, n: number): number => { const r = ((v % n) + n) % n; return n - r < EPS ? 0 : r; };
/** 도는 길에서 가까운 쪽으로 잰 거리. */
export const around = (a: number, b: number, n: number): number => { const d = wrap(a - b, n); return Math.min(d, n - d); };

export interface Contacts { on: Partial<Record<LegName, boolean[]>>; estimated: LegName[]; /** 어림한 발이 땅 아래로 가장 깊이 내려간 양 (키의 몫). */ sink: number }
/** 네15: 적어 준 접지 프레임이 먼저다. 없으면 발의 가장 낮은 점이 땅에서 키의 0.76% 안일 때 (땅 아래 포함) 닿은 것으로 어림한다. */
export function contactsOf(m: QuadMotion): Contacts {
  const c: Contacts = { on: {}, estimated: [], sink: 0 };
  for (const l of LEGS) {
    const leg = m.legs[l]; if (!leg) continue;
    if (leg.contact) { c.on[l] = leg.contact; continue; }
    c.estimated.push(l);
    c.on[l] = leg.foot.map(p => { const h = (m.ground - p[1]) / m.body_height; c.sink = Math.max(c.sink, -h); return h <= Q.touch.value + EPS; });
  }
  return c;
}

/** true가 이어진 구간 [시작, 길이]. 되풀이하는 동작은 이음매를 넘겨 잇는다. */
export function runsOf(v: boolean[], loop: boolean): Array<[number, number]> {
  const n = v.length, out: Array<[number, number]> = [];
  if (v.every(Boolean)) return [[0, n]];
  for (let i = 0; i < n; i++) {
    if (!v[i] || (loop ? v[(i - 1 + n) % n] : i > 0 && v[i - 1])) continue;
    let k = 1; while ((loop || i + k < n) && v[(i + k) % n]) k++;
    out.push([i, k]);
  }
  return out;
}
/** 발이 땅에 내려앉은 프레임. 되풀이하지 않는 동작의 첫 프레임은 언제 닿았는지 몰라 세지 않는다. */
export const touchdowns = (v: boolean[], loop: boolean): number[] => (v.every(Boolean) ? [] : runsOf(v, loop).map(r => r[0]).filter(i => loop || i > 0).sort((a, b) => a - b));

/** 한 걸음 주기. 앞쪽 뒷발이 닿은 때를 0으로 놓고 나머지 발이 닿은 때를 프레임으로 적는다. */
export interface Stride { start: number; period: number; at: Record<LegName, number> }
/** 걸음의 박자. 정하지 못하면 까닭을 돌려준다. */
export function strides(m: QuadMotion, c: Contacts): Stride[] | string {
  const missing = LEGS.filter(l => !m.legs[l]); if (missing.length) return '네 다리가 다 있어야 재요';
  const ev = Object.fromEntries(LEGS.map(l => [l, touchdowns(c.on[l]!, m.loop)])) as Record<LegName, number[]>, n = m.frames;
  if (LEGS.some(l => !ev[l].length)) return '한 번도 땅에 새로 닿지 않는 발이 있어요';
  const base = ev.near_hind, spans: Array<[number, number]> = [];
  if (m.loop) {
    if (LEGS.some(l => ev[l].length !== base.length)) return `발마다 닿은 횟수가 달라요 (${LEGS.map(l => ev[l].length).join(', ')}번)`;
    for (const t of base) spans.push([t, n / base.length]);
  } else for (let i = 1; i < base.length; i++) spans.push([base[i - 1], base[i] - base[i - 1]]);
  if (!spans.length) return '한 걸음 주기가 다 들어 있지 않아요';
  const out: Stride[] = [];
  for (const [start, period] of spans) {
    if (period < 4) return '한 걸음 주기가 4프레임보다 짧아 네 발의 때를 가릴 수 없어요';
    const at = { near_hind: 0 } as Record<LegName, number>;
    for (const l of LEGS) {
      if (l === 'near_hind') continue;
      const all = m.loop ? ev[l].flatMap(e => [e - n, e, e + n]) : ev[l];
      // 두 발이 거의 함께 닿으면 주기의 끝에서 하나가 넘어갈 수 있어 반 주기 앞에서도 찾아본다.
      const got = [0, period / 2].map(back => all.filter(e => e >= start - back - EPS && e < start + period - back - EPS)).find(g => g.length === 1);
      if (!got) return '한 주기에 발마다 한 번씩 닿지 않아요';
      at[l] = wrap(got[0] - start, period);
    }
    out.push({ start, period, at });
  }
  return out;
}

/** 디딤 비율과, 프레임이 띄엄띄엄이라 생기는 오차. 한 주기가 들어 있지 않으면 null. */
export function dutyOf(v: boolean[], loop: boolean): { duty: number; slack: number } | null {
  const td = touchdowns(v, loop);
  if (loop) return { duty: v.filter(Boolean).length / v.length, slack: Math.max(1, td.length) / v.length };
  if (td.length < 2) return null;
  const a = td[0], b = td[td.length - 1];
  return { duty: v.slice(a, b).filter(Boolean).length / (b - a), slack: (td.length - 1) / (b - a) };
}
