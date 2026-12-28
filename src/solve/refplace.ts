// 기준 그림에서 찾은 자리로 어깨와 고관절을 놓고, 조립한 몸이 기준 그림과 같은 자리에 있는지 잰다 (기준표 나18). 파일 입출력 없음.
//
// 어깨와 고관절의 소켓은 몸통의 윤곽에서 어림한다. 옷에 덮인 몸통은 윤곽만으로 다리가 얼마나 깊이 들어가는지 알 수 없어서,
// 그 어림만 쓰면 다리가 키의 3~14%만큼 높거나 낮게 붙어도 이음매 검사는 모두 통과한다. 어디에 있어야 하는지는 기준 그림에 있다.
import { Analysis, Built, JointPick, SIDES, Side, Xf, xfApply, xfInvert } from '../core/assemble.js';
import { type Profile, profileCoords, profilePoint } from '../core/measure.js';
import type { Raster } from '../core/raster.js';
import type { Limit } from '../core/verdict.js';
import { shareOf } from './bodycheck.js';
import type { GlobalItem, Redraw } from './solve.js';

/** 기준 그림과, 거기서 찾은 파츠의 변환(시트 → 기준 그림)과 맞은 점수. */
export interface RefView { ref: Raster; found: Record<string, Xf>; score: Record<string, number> }

/** 이 점수부터 기준 그림에서 찾은 것으로 본다 (place.ts의 GOOD와 같은 값, 잠정). */
const SURE = 0.6;
/** 몸통이 다른 옷에 많이 덮이면 점수가 낮다. 머리가 제 목 위에 놓이면 이 점수까지 믿는다 (잠정. proportion.ts의 MIN_SCORE와 같은 값). */
const TORSO_LOW = 0.5;
/** 팔은 기준 그림에서 굽거나 가려질 때가 많다. 몸통과 배율이 이만큼 안에서 같고 이만큼 넘게 돌아가 있지 않을 때만, 그린 자세 그대로 보이는 팔로 친다 (잠정. 가히리에서 맞게 찾은 팔은 0.95~1.03배, 12.5도까지였고 잘못 찾은 팔은 0.76~0.87배나 1.10배 밖, 또는 21도부터였다). */
const ARM_SCALE = 0.09, ARM_TURN = 20;
/** 좌우 소켓의 높이가 키의 이만큼 넘게 다르면 어느 쪽도 믿지 않는다 (잠정. 가히리에서는 2.7%까지였다). */
const PAIR_APART = 0.05;

/** 팔이나 다리가 붙을 자리: 파츠의 점 child가 몸통의 점 parent에 온다 (각자 시트 좌표). */
export interface Spot { child: [number, number]; parent: [number, number]; /** seen: 이 파츠를 기준 그림에서 찾음, pair: 반대쪽의 높이를 따름. */ by: 'seen' | 'pair'; /** 손목: 손은 팔의 방향에 맞춰 돌려 붙이므로, 축점을 손의 축으로 옮긴 만큼 소켓을 팔의 축으로 옮긴다. */ along?: { hand: [number, number]; arm: [number, number] } }
export type Spots = Partial<Record<`${'shoulder' | 'hip' | 'wrist'}_${Side}`, Spot>>;

const turnOf = (m: Xf): number => Math.atan2(m.sin, m.cos) * 180 / Math.PI;
const rough = (a: Analysis): number => ['head', 'torso', a.parts.has('leg_R') ? 'leg_R' : 'leg_L'].reduce((s, n) => s + (a.parts.get(n)?.piece.box.h ?? 0), 0);
/** 몸통의 배율이 머리나 다리의 배율과 이만큼 안에서 같아야 한다 (잠정. 가히리에서는 5.9%까지였다). */
const TORSO_SCALE = 0.09;
/** 머리의 목 끝은 몸통의 목 끝보다 키의 NECK_SINK만큼 아래(옷깃 속)에 있고, 거기서 NECK_APART 넘게 벗어나면 몸통을 잘못 찾은 것이다 (잠정. 가히리에서는 0.7~3.0% 아래, 평균 1.6%였다). */
const NECK_SINK = 0.016, NECK_APART = 0.03;

/**
 * 기준 그림에서의 몸통의 변환. 무늬가 적은 몸통은 길이가 달라도 줄거나 밀려서 비슷하게 맞는다. 그러면 옷이 길게 그려진 것이 가려지므로, 머리와 다리에 견줘 말이 되는지 본다.
 * 말이 안 되면 머리와 다리의 배율로, 머리의 목에 맞춰 놓는다. 머리와 다리도 서로 맞지 않으면 null.
 */
export function sureTorso(a: Analysis, view: RefView | undefined, legs: readonly string[] = []): Xf | null {
  if (!view || !a.torso) return null;
  const t = view.found.torso, score = view.score.torso ?? 0, h = (view.score.head ?? 0) >= SURE ? view.found.head : undefined, hn = a.head?.neck[0], tn = a.torso.neck[0], sink = rough(a) * NECK_SINK;
  const leg = legs.map(n => view.found[n]).filter(m => !!m), like = (x: Xf, y: Xf, by: number): boolean => Math.abs(x.s / y.s - 1) <= by;
  const met = (m: Xf): boolean => { if (!h || !hn) return false; const at = xfInvert(m, ...xfApply(h, hn.x, hn.y)); return Math.hypot(at[0] - tn.x, at[1] - tn.y - sink) <= rough(a) * NECK_APART; };
  if (t && score >= TORSO_LOW && (h && hn ? met(t) : score >= SURE) && (!h && !leg.length || [h, ...leg].some(m => m && like(t, m, TORSO_SCALE)))) return t;
  const mate = h && leg.find(m => like(m, h, TORSO_SCALE)); if (!h || !hn || !mate) return null;
  const s = (h.s + mate.s) / 2, [x, y] = xfApply(h, hn.x, hn.y); return { s, cos: 1, sin: 0, tx: x - s * tn.x, ty: y - s * (tn.y + sink) };
}

/** 기준 그림에서 그린 자세 그대로 찾은 팔인지. */
const sureArm = (view: RefView, side: Side, torso: Xf): Xf | null => {
  const m = view.found[`arm_${side}`]; return m && (view.score[`arm_${side}`] ?? 0) >= SURE && Math.abs(m.s / torso.s - 1) <= ARM_SCALE && Math.abs(turnOf(m)) <= ARM_TURN ? m : null;
};

/**
 * 어깨와 고관절이 놓일 자리. legs는 골반에 묶지 않고 또렷이 찾은 다리의 이름이다 (place.ts의 refCentres). 묶어서 찾은 자리는 도구의 어림에서 나온 것이라 쓰지 않는다.
 * 한쪽만 찾았으면 다른 쪽은 높이만 따른다: 3/4 옆모습에서도 두 어깨와 두 고관절의 높이는 거의 같다.
 */
export function limbSpots(a: Analysis, view: RefView | undefined, legs: readonly string[]): Spots {
  const torso = sureTorso(a, view, legs), out: Spots = {}; if (!torso || !view || !a.torso) return out;
  // 소켓은 몸통 파츠 위에 있어야 한다. 기준 그림에서 팔을 엉뚱한 곳에서 찾으면 소켓이 몸통에서 한참 떨어진 자리로 계산돼, 팔이 몸에서 떨어져 조립된다 (2026-12-28 바질·라우지: 어깨가 몸통 상자에서 1000px 넘게 밖). 몸통 상자를 긴 변의 35%만큼 넓힌 밖이면 그 찾기는 버리고 윤곽 자리로 고른다 (잠정. 소켓이 옷 밖으로 조금 나가는 것은 이 안에 든다).
  const tb = a.parts.get('torso')!.piece.box, margin = Math.max(tb.w, tb.h) * 0.35;
  const onTorso = (p: [number, number]): boolean => p[0] >= tb.x - margin && p[0] <= tb.x + tb.w + margin && p[1] >= tb.y - margin && p[1] <= tb.y + tb.h + margin;
  for (const [joint, limb] of [['shoulder', 'arm'], ['hip', 'leg']] as const) {
    const seen: Partial<Record<Side, Spot>> = {};
    for (const s of SIDES) {
      const l = a[limb][s], m = limb === 'arm' ? sureArm(view, s, torso) : legs.includes(`leg_${s}`) ? view.found[`leg_${s}`] : undefined;
      if (!l || !m || a.shared.has(`${limb}_${s}`)) continue;
      const c: [number, number] = [l.prox[0].x, l.prox[0].y], parent = xfInvert(torso, ...xfApply(m, ...c));
      if (onTorso(parent)) seen[s] = { child: c, parent, by: 'seen' };
    }
    if (seen.R && seen.L && Math.abs(seen.R.parent[1] - seen.L.parent[1]) > rough(a) * PAIR_APART) continue;
    for (const s of SIDES) {
      const l = a[limb][s], other = seen[s === 'R' ? 'L' : 'R']; if (!l) continue;
      const own = (joint === 'shoulder' ? a.torso.shoulder : a.torso.hip)(s, l.capRadius)[0], spot = seen[s] ?? (other ? { child: [l.prox[0].x, l.prox[0].y], parent: [own.x, other.parent[1]], by: 'pair' } as Spot : undefined);
      if (spot) out[`${joint}_${s}`] = spot;
    }
  }
  return out;
}

/** 파츠를 이 배율로 놓을 때, child를 축점으로 쓰면 몸통의 어디에 와야 파츠가 기준 그림의 자리에 놓이는지. */
export function spotFor(s: Spot, child: [number, number], scale: number): [number, number] {
  const dx = scale * (child[0] - s.child[0]), dy = scale * (child[1] - s.child[1]); if (!s.along) return [s.parent[0] + dx, s.parent[1] + dy];
  const d = dx * s.along.hand[0] + dy * s.along.hand[1]; return [s.parent[0] + d * s.along.arm[0], s.parent[1] + d * s.along.arm[1]];
}
/** 이 자리로 붙이면 파츠가 기준 그림의 자리에서 얼마나 벗어나는지 (몸통 시트 px). */
function spotAway(s: Spot, pick: Pick<JointPick, 'child' | 'parent'>, scale: number): number { const p = spotFor(s, pick.child, scale); return Math.hypot(pick.parent[0] - p[0], pick.parent[1] - p[1]); }

/** 몸통의 윤곽에서 어림한 자리에서 기준 그림의 자리 쪽으로 이만큼씩 간 자리도 후보로 둔다. 몸통이 짧게 그려져 거기까지 가면 틈이 벌어지는 시트에서, 틈이 없는 가장 가까운 자리를 찾으려는 것이다. */
const TOWARD = [1, 0.85, 0.7, 0.55, 0.4, 0.25];
/** 윤곽에서 나온 후보(list)에 기준 그림의 자리에서 나온 후보를 더한다. */
export function withSpot(list: readonly JointPick[], s: Spot, scale: number): JointPick[] {
  if (!list.length) return [];
  const kids = [...new Map(list.map(p => [p.child.join(), p])).values()], out: JointPick[] = [];
  for (const k of TOWARD) for (const c of kids) {
    const to = spotFor(s, c.child, scale);
    out.push({ child: c.child, parent: [c.parent[0] + k * (to[0] - c.parent[0]), c.parent[1] + k * (to[1] - c.parent[1])], cue: `${c.cue.split(' / ')[0]} / ${k === 1 ? '기준 그림의 자리' : `기준 그림의 자리 쪽으로 ${Math.round(k * 100)}%`}`, prior: Math.min(1, c.prior + 0.1 * k) });
  }
  return [...out, ...list];
}

/** 가장 가까운 후보보다 키의 이만큼 안에서 가까운 것만 남긴다 (잠정. 자리를 고를 때만 쓴다). */
const SPOT_SLACK = 0.01;
/** 자리를 고르며 촘촘히 재 볼 후보 수의 한도 (시간 한도). */
const LOOKS = 24;
/**
 * 이음매가 깨끗한 후보 가운데 기준 그림의 자리에 가장 가까운 것들만 남긴다. 깨끗한 것이 없으면 null이고, 그때는 윤곽에서 어림한 자리로 전처럼 고른다.
 * good은 촘촘히 쟀을 때 오류가 없는지다: 성글게 재면 깨끗해 보여도 구멍이 나는 자리가 있어서, 가까운 것부터 재 보고 처음 통과한 곳을 기준으로 삼는다.
 */
export function nearSpot<T extends { pick: JointPick; report: { clean: boolean } }>(list: readonly T[], s: Spot, scale: number, height: number, good: (e: T) => boolean = () => true): T[] | null {
  const away = new Map(list.map(e => [e, spotAway(s, e.pick, scale)])), near = list.filter(e => e.report.clean).sort((x, y) => away.get(x)! - away.get(y)!);
  const first = near.slice(0, LOOKS).find(good); if (!first) return null;
  const from = away.get(first)!; return list.filter(e => e.report.clean && away.get(e)! >= from && away.get(e)! <= from + height * SPOT_SLACK);
}

// ---------------------------------------------------------------- 나18

const BODY = 'PMC5990728 표 1: 다리 길이 ÷ 키 0.491 ± 0.015, 팔 길이 ÷ 키 0.349 ± 0.010';
const NOTICE = 'Harrison, Rensink, van de Panne 2004: 눈여겨보면 팔다리 길이가 3% 달라진 것을 알아챈다';
/**
 * 기준 그림과 이만큼 넘게 다르면 보고 답하게 한다. 다리는 사람마다 다른 폭의 2배(2 × 0.015), 팔은 3배(3 × 0.010)다. 2배와 3배는 WHO 성장 표준이 정상에서 벗어남과 심하게 벗어남을 가르는 선이다.
 * 팔에 2배(2.0%)를 쓰지 않는 까닭: 손목의 자리는 기준 그림에서 손을 찾아 재는데, 눈으로 보아 맞는 가히리의 팔에서 그 값이 3% 가까이까지 흔들렸다.
 * 사람과 사람의 차이를 그림 두 장의 차이에 옮겨 쓴 것이라 임시다.
 */
export const SPOT_LIMITS: { leg: Limit; arm: Limit } = {
  leg: { value: 0.03, unit: '키 대비', about: '다리 길이와 옷 밑단이 기준 그림과 다른 정도', basis: `${BODY}, 그 2배. ${NOTICE}` },
  arm: { value: 0.03, unit: '키 대비', about: '어깨의 높이와 팔 길이가 기준 그림과 다른 정도', basis: `${BODY}, 그 3배. ${NOTICE}` },
};

/** 기준 그림과 견준 차이. 비율은 모두 키 대비이고, 조립한 것에서 기준 그림을 뺀 값이다. */
export interface SpotGaps {
  /** 고관절에서 발바닥까지. 음수면 다리가 짧게(위로) 붙은 것. lift는 다리 그림의 위쪽을 이만큼(px) 더 그리면 맞는 길이이고, times는 그때 다리 그림의 길이가 지금의 몇 배인지다. */
  leg?: { v: number; side: Side; lift: number; times: number };
  /** 옷 밑단이 다리의 어디까지 내려오는지. 양수면 옷이 낮다. by는 거기를 덮은 파츠, px는 그 파츠의 그림에서의 길이. blur: 덮은 것과 다리의 색이 같거나 다리가 다 덮여 밑단을 잴 수 없다. */
  hem?: { v: number; side: Side; by: string; px: number };
  blur?: true;
  /** 어깨에서 손목까지. 음수면 팔이 짧다. sure: 기준 그림에서 팔을 그린 자세 그대로 찾았고, 길어서 넘친 끝에 팔이 보이지 않는다. times는 팔 길이를 지금의 몇 배로 하면 기준 그림과 같은지. */
  arms: Array<{ side: Side; v: number; sure: boolean; times: number; /** 손을 찾지 못해 소매 끝으로 쟀다: 손이 소매 끝을 기준 그림보다 이만큼(손 그림의 px) 더 덮는다. */ over?: number }>;
  /** 어깨의 높이. 음수면 위로 붙은 것. */
  shoulders: Array<{ side: Side; v: number }>;
}

type Rgb = [number, number, number];
/** 조립한 그림에서 (x, y)에 보이는 파츠와 색. 앞에 그린 파츠부터 본다. 아무것도 없으면 null. */
function seenAt(built: Built, front: readonly string[], x: number, y: number): { part: string; c: Rgb } | null {
  for (const n of front) {
    const p = built.pieces.get(n)!, [sx, sy] = xfInvert(built.xf.get(n)!, x, y), u = Math.floor(sx - p.box.x), v = Math.floor(sy - p.box.y);
    if (u < 0 || v < 0 || u >= p.box.w || v >= p.box.h) continue;
    const i = (v * p.box.w + u) * 4, d = p.image.data; if (d[i + 3] >= 128) return { part: n, c: [d[i], d[i + 1], d[i + 2]] };
  }
  return null;
}
/** 다리의 색과 이만큼 안에서 같으면 다리가 보이는 것으로 친다 (RGB 거리, 잠정). 그늘은 색을 그대로 두고 어둡게만 하므로, 밝기가 SHADE배까지 다른 것은 같은 색으로 본다. */
const SAME = 40, SHADE: [number, number] = [0.6, 1.5];
function sameColour(c: Rgb, d: ArrayLike<number>, i: number): boolean {
  const q = d[i] ** 2 + d[i + 1] ** 2 + d[i + 2] ** 2, k = q ? Math.max(SHADE[0], Math.min(SHADE[1], (c[0] * d[i] + c[1] * d[i + 1] + c[2] * d[i + 2]) / q)) : 1;
  return Math.hypot(c[0] - k * d[i], c[1] - k * d[i + 1], c[2] - k * d[i + 2]) <= SAME;
}
type LegPiece = { box: { x: number; y: number; w: number; h: number }; image: Raster; mask: Uint8Array };
/** 다리 파츠에서 위쪽이 옷에 가려지지 않기 시작하는 줄 (파츠 높이의 몫, 0..1). seen은 시트의 점에 다리가 보이는지이고, null이면 세지 않는다. */
function shownFrom(piece: LegPiece, seen: (x: number, y: number, i: number) => boolean | null): number {
  const { w, h, x: bx, y: by } = piece.box, step = Math.max(1, Math.round(h / 200)), rows: number[] = [];
  for (let y = 0; y < h; y += step) {
    let n = 0, same = 0;
    for (let x = 0; x < w; x += step) { const p = y * w + x; if (!piece.mask[p]) continue; const v = seen(bx + x + 0.5, by + y + 0.5, p * 4); if (v === null) continue; n++; if (v) same++; }
    // 손에 다 가려진 줄은 윗줄과 같다고 본다.
    rows.push(n ? same / n : rows.at(-1) ?? 0);
  }
  // 이 줄부터 아래로 다리 높이의 6%가 절반 넘게 보이는 첫 줄. 무늬나 외곽선 한두 줄에 흔들리지 않게 한다.
  const span = Math.max(1, Math.round(rows.length * 0.06));
  for (let i = 0; i + span <= rows.length; i++) { let s = 0; for (let k = 0; k < span; k++) s += rows[i + k]; if (rows[i] >= 0.5 && s / span >= 0.5) return i * step / h; }
  return 1;
}

/** 다리마다 옷 밑단의 자리: 파츠 높이의 몫으로 조립한 것(now)과 기준 그림(ref). 색으로 가를 수 없으면 null. */
function hemOf(a: Analysis, built: Built, view: RefView, side: Side): { now: number; ref: number; by: string } | null {
  const own = `leg_${side}`, p = a.parts.get(own)!.piece, d = p.image.data, mb = built.xf.get(own)!, mr = view.found[own], { w, h, data } = view.ref;
  const front = [...built.rig.slots].reverse().filter(n => built.pieces.has(n) && !/^(arm|hand)_/.test(n)), at = (x: number, y: number) => seenAt(built, front, ...xfApply(mb, x, y));
  const over = shownFrom(p, (x, y) => at(x, y)?.part === own), now = shownFrom(p, (x, y, i) => { const v = at(x, y); return !!v && sameColour(v.c, d, i); });
  // 다리 앞에 놓인 손과 팔은 뺀다. 맨다리 앞의 손은 다리와 색이 같아서, 손이 옷을 가린 곳을 다리가 드러난 것으로 잘못 본다.
  const limbs = SIDES.flatMap(s => [`hand_${s}`, `arm_${s}`]).flatMap(n => { const m = view.found[n], q = a.parts.get(n)?.piece; return m && q && (view.score[n] ?? 0) >= SURE ? [{ m, q }] : []; });
  const armAt = (u: number, v: number): boolean => limbs.some(({ m, q }) => { const [x, y] = xfInvert(m, u, v), c = Math.floor(x - q.box.x), r = Math.floor(y - q.box.y); return c >= 0 && r >= 0 && c < q.box.w && r < q.box.h && !!q.mask[r * q.box.w + c]; });
  const ref = shownFrom(p, (x, y, i) => { const at = xfApply(mr, x, y); if (armAt(...at)) return null; const [u, v] = at.map(Math.floor), j = (v * w + u) * 4; return u >= 0 && v >= 0 && u < w && v < h && sameColour([data[j], data[j + 1], data[j + 2]], d, i); });
  if (now >= 1 || ref >= 1 || Math.abs(over - now) > HEM_BLUR) return null;
  // 밑단 바로 위를 가장 많이 덮은 파츠.
  const by = new Map<string, number>(), y0 = Math.max(0, now * p.box.h - p.box.h * 0.06);
  for (let y = y0; y < now * p.box.h; y += 2) for (let x = 0; x < p.box.w; x += 2) { const n = p.mask[Math.floor(y) * p.box.w + x] ? at(p.box.x + x + 0.5, p.box.y + Math.floor(y) + 0.5)?.part : undefined; if (n && n !== own) by.set(n, (by.get(n) ?? 0) + 1); }
  return { now, ref, by: [...by].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'torso' };
}
/** 덮은 순서로 잰 밑단과 색으로 잰 밑단이 다리 높이의 이만큼 넘게 다르면, 덮은 것의 색이 다리와 같은 것이다 (잠정). */
const HEM_BLUR = 0.05;

/** 팔 그림의 손목 쪽 끝 15%가 기준 그림의 그 자리에서 팔의 색으로 보이는 몫. 그림이 길면 끝이 손이나 배경 위로 나간다. */
function endSeen(piece: LegPiece, m: Xf, axis: { ux: number; uy: number }, end: { x: number; y: number }, len: number, ref: Raster): number {
  let n = 0, same = 0; const { w, x: bx, y: by } = piece.box, d = piece.image.data;
  for (let p = 0; p < piece.mask.length; p += 3) {
    if (!piece.mask[p]) continue; const x = bx + p % w + 0.5, y = by + ((p / w) | 0) + 0.5, back = (end.x - x) * axis.ux + (end.y - y) * axis.uy; if (back < 0 || back > len * 0.15) continue;
    const [u, v] = xfApply(m, x, y).map(Math.floor), j = (v * ref.w + u) * 4; n++;
    if (u >= 0 && v >= 0 && u < ref.w && v < ref.h && sameColour([ref.data[j], ref.data[j + 1], ref.data[j + 2]], d, p * 4)) same++;
  }
  return n ? same / n : 1;
}

/** 기준 그림에서 소매 끝이 팔 그림 길이의 이만큼 넘게 가려져 있으면, 손이 아니라 소품이나 옷에 가려진 것이라 쓰지 않는다 (잠정). */
const COVER_MAX = 0.15;
/** 팔 그림의 손목 쪽 끝에서부터 가려진 길이 (팔 길이의 몫). seen은 시트의 점에 팔이 보이는지다. */
function coverOf(piece: LegPiece, pr: Profile, seen: (x: number, y: number, i: number) => boolean): number {
  const BINS = 100, n = new Float64Array(BINS), same = new Float64Array(BINS), { w, x: bx, y: by } = piece.box;
  for (let p = 0; p < piece.mask.length; p += 2) {
    if (!piece.mask[p]) continue; const x = bx + p % w + 0.5, y = by + ((p / w) | 0) + 0.5, b = Math.floor((1 - profileCoords(pr, x, y)[0] / pr.L) * BINS); if (b < 0 || b >= BINS) continue;
    n[b]++; if (seen(x, y, p * 4)) same[b]++;
  }
  // 외곽선 한 줄에 흔들리지 않게, 이어서 네 칸이 보이기 시작하는 곳을 쓴다.
  for (let b = 0; b + 4 <= BINS; b++) { let k = 0; for (let q = b; q < b + 4; q++) if (!n[q] || same[q] / n[q] >= 0.5) k++; if (k === 4) return b / BINS; }
  return 1;
}
/** 기준 그림에서 소매 끝이 손에 가려진 몫. 팔을 그린 자세 그대로 찾지 못했거나, 손과 소매의 색이 같아 가릴 수 없거나, 다른 것에 많이 가려졌으면 null. */
function cuffCover(a: Analysis, view: RefView, side: Side, torso: Xf): number | null {
  const al = a.arm[side], hd = a.hand[side], arm = a.parts.get(`arm_${side}`)?.piece, hand = a.parts.get(`hand_${side}`)?.piece, m = sureArm(view, side, torso); if (!al || !hd || !arm || !hand || !m || a.shared.has(`arm_${side}`) || a.shared.has(`hand_${side}`)) return null;
  // 손의 가운데 색이 소매 끝에서도 나오면 맨팔이거나 같은 색의 장갑이다.
  const gx = Math.floor(hd.grip[0] - hand.box.x), gy = Math.floor(hd.grip[1] - hand.box.y), near: Rgb[] = []; for (let y = gy - 6; y <= gy + 6; y += 3) for (let x = gx - 6; x <= gx + 6; x += 3) { const p = y * hand.box.w + x; if (x >= 0 && y >= 0 && x < hand.box.w && y < hand.box.h && hand.mask[p]) near.push([hand.image.data[p * 4], hand.image.data[p * 4 + 1], hand.image.data[p * 4 + 2]]); }
  if (!near.length) return null; const c = [0, 1, 2].map(i => near.map(q => q[i]).sort((x, y) => x - y)[near.length >> 1]) as Rgb, d = arm.image.data; let n = 0, like = 0;
  for (let p = 0; p < arm.mask.length; p += 3) if (arm.mask[p] && 1 - profileCoords(al.profile, arm.box.x + p % arm.box.w, arm.box.y + ((p / arm.box.w) | 0))[0] / al.profile.L < COVER_MAX) { n++; if (sameColour(c, d, p * 4)) like++; }
  if (!n || like / n > 0.3) return null;
  const { w, h, data } = view.ref, got = coverOf(arm, al.profile, (x, y, i) => { const [u, v] = xfApply(m, x, y).map(Math.floor), j = (v * w + u) * 4; return u >= 0 && v >= 0 && u < w && v < h && sameColour([data[j], data[j + 1], data[j + 2]], d, i); });
  return got <= COVER_MAX ? got : null;
}
/** 손이 놓일 자리: 기준 그림에서 소매 끝이 보이는 데까지 손목 끝을 내린다. 손목을 소매 속에 깊이 넣으면 이음매는 깨끗해도 손이 소매 끝을 덮어 팔이 짧아 보인다. */
export function wristSpots(a: Analysis, view: RefView | undefined, legs: readonly string[]): Spots {
  const T = sureTorso(a, view, legs), out: Spots = {}; if (!T || !view) return out;
  for (const s of SIDES) {
    const r = cuffCover(a, view, s, T); if (r === null) continue; const al = a.arm[s]!.profile, hd = a.hand[s]!, e = profilePoint(al, (al.L - 1) * (1 - r)), t = profilePoint(hd.profile, hd.wristEnd === 0 ? 0 : hd.profile.L - 1);
    out[`wrist_${s}`] = { child: t, parent: e, by: 'seen', along: { hand: hd.dir, arm: [al.ux, al.uy] } };
  }
  return out;
}

/** 조립한 몸이 기준 그림과 얼마나 다른 자리에 있는지. 몸통을 찾지 못했으면 null. */
export function spotGaps(a: Analysis, built: Built, view: RefView | undefined, legs: readonly string[]): SpotGaps | null {
  const T = sureTorso(a, view, legs), tn = a.torso?.neck[0], out: SpotGaps = { arms: [], shoulders: [] };
  const bt = built.xf.get('torso'); if (!T || !view || !tn || !bt) return null;
  const neckR = xfApply(T, tn.x, tn.y), neckB = xfApply(bt, tn.x, tn.y), hp = a.parts.get('head'), hr = view.found.head, hb = built.xf.get('head');
  const onLeg = SIDES.filter(s => legs.includes(`leg_${s}`) && a.leg[s]?.foot && built.xf.has(`leg_${s}`) && !a.shared.has(`leg_${s}`));
  const sole = (m: Xf, s: Side): number => { const f = a.leg[s]!.foot!; return Math.max(xfApply(m, ...f.toe)[1], xfApply(m, ...f.heel)[1]); };
  // 조립한 길이를 기준 그림의 크기로 옮기는 배율 k: 또렷이 찾은 머리, 몸통, 다리의 배율의 가운데값. 키로 견주면 목을 깊이 넣었는지에 따라 팔다리까지 길거나 짧게 재진다.
  const ks = [['torso', T] as const, ...['head', ...onLeg.map(s => `leg_${s}`)].filter(n => (view.score[n] ?? 0) >= SURE || n !== 'head').map(n => [n, view.found[n]] as const)].flatMap(([n, m]) => (m && built.xf.has(n) ? [m.s / built.xf.get(n)!.s] : [])).sort((x, y) => x - y), k = (ks[(ks.length - 1) >> 1] + ks[ks.length >> 1]) / 2;
  // 키로 나눈다. 기준 그림의 키는 무기 때문에 인물 상자로 잴 수 없어, 찾은 머리와 발로 잰다. 둘 중 하나라도 없으면 조립한 키를 옮겨 쓴다.
  const crown = (m: Xf): number => xfApply(m, hp!.piece.cx, hp!.piece.box.y)[1];
  const HR = hp && hr && (view.score.head ?? 0) >= SURE && onLeg.length ? Math.max(...onLeg.map(s => sole(view.found[`leg_${s}`], s))) - crown(hr) : -(hp && hb ? crown(hb) : neckB[1]) * k;
  if (!(HR > 0)) return null;
  // 두 다리 가운데 덜 어긋난 쪽을 쓴다: 발 높이를 맞춘 안은 한쪽을 일부러 늘린 것이고, 한쪽만 틀린 것은 나11과 나12가 본다.
  const least = <V extends { v: number }>(l: V[]): V | undefined => (l.length ? l.reduce((x, y) => (Math.abs(y.v) < Math.abs(x.v) ? y : x)) : undefined);
  out.leg = least(onLeg.flatMap(s => {
    const j = built.joints.find(q => q.name === `hip_${s}`), m = built.xf.get(`leg_${s}`)!, r = view.found[`leg_${s}`]; if (!j) return [];
    // 고관절을 몸통의 같은 점으로 견준다. 다리 그림에서는 그 점이 기준 그림에서 어디에 오는지가 모자란 길이다.
    const hipR = xfApply(T, ...xfInvert(bt, j.x, j.y));
    const lift = xfInvert(m, j.x, j.y)[1] - xfInvert(r, ...hipR)[1], len = a.parts.get(`leg_${s}`)!.piece.box.h;
    return [{ v: ((sole(m, s) - j.y) * k - (sole(r, s) - hipR[1])) / HR, side: s, lift, times: (len + lift) / len }];
  }));
  const hems = onLeg.map(s => ({ s, h: hemOf(a, built, view, s) }));
  out.hem = least(hems.flatMap(({ s, h }) => {
    if (!h) return []; const p = a.parts.get(`leg_${s}`)!.piece, mr = view.found[`leg_${s}`];
    return [{ v: (h.now - h.ref) * p.box.h * mr.s / HR, side: s, by: h.by, px: (h.now - h.ref) * p.box.h * built.xf.get(`leg_${s}`)!.s / (built.xf.get(h.by)?.s ?? 1) }];
  }));
  if (hems.length && !out.hem) out.blur = true;
  for (const s of SIDES) {
    const jS = built.joints.find(j => j.name === `shoulder_${s}`), jW = built.joints.find(j => j.name === `wrist_${s}`), al = a.arm[s], hd = a.hand[s];
    if (!jS || !al || a.shared.has(`arm_${s}`)) continue;
    const own = sureArm(view, s, T), am = built.xf.get(`arm_${s}`)!, hm = built.xf.get(`hand_${s}`), hand = view.found[`hand_${s}`];
    if (own) out.shoulders.push({ side: s, v: ((xfApply(am, al.prox[0].x, al.prox[0].y)[1] - neckB[1]) * k - (xfApply(own, al.prox[0].x, al.prox[0].y)[1] - neckR[1])) / HR });
    if (!jW || !hd || !hm || a.shared.has(`hand_${s}`)) continue;
    if (!hand || (view.score[`hand_${s}`] ?? 0) < SURE) {
      const r = cuffCover(a, view, s, T); if (r === null) continue; const q = a.parts.get(`hand_${s}`)!.piece, piece = a.parts.get(`arm_${s}`)!.piece;
      const now = coverOf(piece, al.profile, (x, y) => { const [u, v] = xfInvert(hm, ...xfApply(am, x, y)), c = Math.floor(u - q.box.x), l = Math.floor(v - q.box.y); return c < 0 || l < 0 || c >= q.box.w || l >= q.box.h || !q.mask[l * q.box.w + c]; }), more = (now - r) * al.profile.L * am.s;
      out.arms.push({ side: s, v: -more * k / HR, sure: true, times: 1, over: more / hm.s }); continue;
    }
    // 손목은 손 파츠의 같은 점으로 견준다. 팔을 찾지 못했으면 어깨는 조립한 자리를 기준 그림으로 옮겨 쓴다.
    const c = xfInvert(am, jS.x, jS.y), S = own ? xfApply(own, ...c) : xfApply(T, ...xfInvert(bt, jS.x, jS.y)), pc = a.parts.get(`hand_${s}`)!.piece, B = xfApply(hm, pc.cx, pc.cy), W = xfApply(hand, pc.cx, pc.cy);
    const now = Math.hypot(B[0] - jS.x, B[1] - jS.y) * k / HR, want = Math.hypot(W[0] - S[0], W[1] - S[1]) / HR, v = now - want, p = al.profile;
    // 굽히거나 앞으로 뻗은 팔은 기준 그림에서 짧게 보일 뿐이다. 길다는 것은 그린 자세 그대로 찾은 팔에서만 말한다.
    if (v < 0 || own) out.arms.push({ side: s, v, times: want / Math.max(1e-6, now), sure: v < 0 || endSeen(a.parts.get(`arm_${s}`)!.piece, own!, p, al.dist[0], Math.hypot(al.dist[0].x - al.prox[0].x, al.dist[0].y - al.prox[0].y), view.ref) < 0.5 });
  }
  return out;
}

const SIDE: Record<Side, string> = { R: '앞쪽', L: '뒤쪽' }, pct = (v: number): string => `${(Math.abs(v) * 100).toFixed(1)}%`;
/** 끝이 팔로 보이는지까지는 확인하지 못한 긴 팔은 이만큼부터 묻는다 (잠정. 살과 손의 색이 같은 팔은 끝을 가릴 수 없고, 가히리의 맞는 팔이 손의 자리가 흔들려 5.3%까지 길게 재졌다). */
const LONG_UNSURE = 0.06;
const share = (v: number, limit: number): number => shareOf(Math.abs(v), null, { full: limit, zero: limit * 2.5 });

/**
 * 나18: 다리와 옷의 자리, 어깨와 팔 길이를 기준 그림과 견준다. 기준 그림에서 몸통을 찾지 못해 견줄 수 없으면(g가 null) 묻는다.
 * 사람마다 다른 폭에서 가져온 기준을 그림 두 장의 차이에 쓰는 것이라, 넘어도 불합격이 아니라 보고 답하게 한다.
 */
export function spotChecks(g: SpotGaps | null, ko: (part: string) => string = p => p): GlobalItem[] {
  const base = { key: 'refplace', id: '나18', kind: 'fail' as const, grade: 'warn' as const, code: 'REF_PLACE_OFF', provisional: true as const }, L = SPOT_LIMITS.leg, A = SPOT_LIMITS.arm;
  const blind = (where: string, why: string): GlobalItem => ({ ...base, label: '기준 그림과 견준 자리', where, value: '재지 못함 (측정 실패, 감점 없음)', pass: false, grade: 'ask', code: 'REF_PLACE_UNMEASURED', detail: `${why} candidates/1의 그림을 기준 그림과 나란히 놓고, 다리 길이와 옷 밑단의 자리, 어깨와 팔 길이가 같은지 보고 답해 주세요.` });
  if (!g) return [blind('다리와 옷', '기준 그림에서 몸통을 또렷이 찾지 못해서, 다리와 팔이 기준 그림과 같은 자리에 있는지 잴 수 없어요.')];
  // 같은 그림에서 같은 쪽으로 어긋난 것은 안마다 따로 묻지 않는다: 어긋난 쪽과, 크게(키의 10% 넘게) 어긋났는지만 같으면 같은 질문이다 (verdict.ts의 same).
  const way = (what: string, v: number): string => `${what}${v < 0 ? '-' : '+'}${Math.abs(v) > 0.1 ? '크게' : ''}`;
  const out: GlobalItem[] = [], { leg, hem } = g;
  if (!leg) out.push(blind('다리와 옷', '기준 그림에서 다리를 또렷이 찾지 못해서, 다리와 옷이 기준 그림과 같은 자리에 있는지 잴 수 없어요.'));
  else {
    const offLeg = Math.abs(leg.v) > L.value, offHem = !!hem && Math.abs(hem.v) > L.value, redraw: Redraw[] = [], say: string[] = [];
    if (offLeg) {
      const short = leg.v < 0, n = Math.abs(Math.round(leg.lift));
      redraw.push(...SIDES.map(s => ({ part: `leg_${s}`, what: 'length' as const, times: leg.times, top: Math.round(leg.lift) })));
      say.push(short ? `다리가 기준 그림보다 키의 ${pct(leg.v)}만큼 짧게 붙었어요. 기준 그림의 자리에 붙이면 옷과 다리 사이가 벌어져서, 틈이 없는 곳까지 끌어올린 거예요. 다리 그림의 위쪽(옷 속으로 들어가는 곳)을 약 ${n}px 더 그려서 다시 받으세요` : `다리가 기준 그림보다 키의 ${pct(leg.v)}만큼 길게 붙었어요. 다리 그림을 지금의 약 ${leg.times.toFixed(2)}배로 짧게 다시 받으세요`);
    }
    // 다리가 짧게 붙으면 옷도 그만큼 다리를 더 가린다. 다리를 고쳐도 남는 만큼만 옷의 탓이다.
    const rest = hem ? hem.v + (offLeg ? Math.min(0, leg.v) : 0) : 0;
    if (offHem && !offLeg || hem && offLeg && Math.abs(rest) > L.value && Math.abs(leg.v) < Math.abs(hem.v) / 2) {
      const px = Math.round(hem.px * rest / hem.v); redraw.push({ part: hem.by, what: 'hem', px });
      say.push(`${ko(hem.by)} 그림의 옷 밑단이 기준 그림보다 키의 ${pct(rest)}만큼 ${rest > 0 ? '아래로 내려와 다리를 더 가려요' : '위에 있어 다리가 더 드러나요'}. 밑단을 약 ${Math.abs(px)}px ${rest > 0 ? '올려서' : '내려서'} 다시 받으세요`);
    } else if (offHem) say.push(`그래서 옷이 다리를 키의 ${pct(hem.v)}만큼 ${hem.v > 0 ? '더' : '덜'} 가려요`);
    out.push({
      ...base, label: '다리와 옷 (기준 그림 대비)', where: '다리와 옷', same: offLeg ? way('leg', leg.v) : offHem ? way('hem', hem!.v) : 'ok', value: `다리 ${sign(leg.v)}, 옷 밑단 ${hem ? `${pct(hem.v)} ${hem.v >= 0 ? '낮음' : '높음'}` : '재지 못함'}`, pass: !offLeg && !offHem, limits: [L], share: Math.min(share(leg.v, L.value), hem ? share(hem.v, L.value) : 100), redraw,
      detail: `키에 견준 차이이고, 임시 기준은 ${pct(L.value)} 이하예요.${say.length ? ` ${say.join('. ')}. 그림이 아니라 관절 자리가 틀린 것인지도 기준 그림과 나란히 놓고 봐 주세요.` : ''}${g.blur ? ' 옷과 다리의 색이 같거나 옷이 다리를 다 덮어서 밑단의 자리는 재지 못했어요.' : ''}`,
    });
  }
  const armOff = g.arms.filter(x => x.v < -A.value || x.v > (x.sure ? A.value : LONG_UNSURE)), shOff = g.shoulders.filter(x => Math.abs(x.v) > A.value), missing = SIDES.filter(s => !g.arms.some(x => x.side === s));
  // 키의 절반 넘게 어긋난 팔은 그림 길이가 아니라 붙인 자리가 틀린 것이다 (팔 전체가 키의 35%쯤이라, 그보다 크게 짧을 수 없다). 그런 값으로 다시 그리라고 하면 안 된다 (2026-12-28 바질: 112% 짧다며 4.27배로 다시 받으라고 했었다).
  const misplaced = (v: number): boolean => Math.abs(v) > 0.5;
  const said = [...shOff.map(x => `${SIDE[x.side]} 어깨가 기준 그림보다 키의 ${pct(x.v)}만큼 ${x.v < 0 ? '높아요' : '낮아요'}. 몸통 그림의 어깨(소매 구멍)가 기준 그림과 같은 높이인지 봐 주세요`), ...armOff.map(x => misplaced(x.v) ? `${SIDE[x.side]} 팔이 몸에서 떨어져 붙은 것으로 보여요 (키의 ${pct(x.v)}만큼 어긋남). 그림 길이가 아니라 관절 자리가 틀린 것이니, 다시 그리지 말고 조립 그림을 봐 주세요` : `${SIDE[x.side]} 팔이 기준 그림보다 키의 ${pct(x.v)}만큼 ${x.v < 0 ? '짧아요' : '길어요'}. ${x.over ? `손이 소매 끝을 덮어서 그래요. 손 그림의 손목(소매 속으로 들어가는 쪽)을 약 ${Math.round(x.over)}px 더 길게 그려 다시 받으세요` : '어깨와 손목의 자리가 맞으면, 팔 그림을 지금의 약 ' + `${x.times.toFixed(2)}배 길이로 다시 받으세요`}`)];
  const worst = Math.max(0, ...g.shoulders.map(x => Math.abs(x.v)), ...g.arms.filter(x => x.sure || armOff.includes(x)).map(x => Math.abs(x.v)));
  out.push({
    ...base, ...(g.arms.length || g.shoulders.length ? { share: share(worst, A.value) } : { kind: 'info' as const, grade: 'info' as const }), label: '어깨와 팔 (기준 그림 대비)', where: '어깨와 팔', same: [...shOff.map(x => way(`shoulder_${x.side}`, x.v)), ...armOff.map(x => way(`arm_${x.side}`, x.v))].join(' '),
    value: [...g.shoulders.map(x => `${SIDE[x.side]} 어깨 ${pct(x.v)} ${x.v < 0 ? '높음' : '낮음'}`), ...g.arms.map(x => `${SIDE[x.side]} 팔 ${sign(x.v)}`)].join(', ') || '재지 못함', pass: !said.length, limits: [A],
    redraw: armOff.filter(x => !misplaced(x.v)).map(x => (x.over ? { part: `hand_${x.side}`, what: 'stub' as const, px: Math.round(x.over) } : { part: `arm_${x.side}`, what: 'length' as const, times: x.times })),
    detail: `키에 견준 차이이고, 임시 기준은 ${pct(A.value)} 이하예요.${said.length ? ` ${said.join('. ')}.` : ''}${missing.length ? ` ${missing.map(s => SIDE[s]).join('과 ')} 팔 길이는 기준 그림에서 손이나 팔이 가려지거나 굽어 있어 재지 못했어요.` : ''}`,
  });
  return out;
}
const sign = (v: number): string => `${pct(v)} ${v < 0 ? '짧음' : '긺'}`;
