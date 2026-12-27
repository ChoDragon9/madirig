// 동작을 리그에 입힌다: 방향을 회전값으로 바꾸고, 가동 범위에 맞추고, 디딘 발을 바닥에 붙인다. 파일 입출력 없음.
import { Rig, RigPlayer, rigHeight, Pose, normDeg } from '../player/rig.js';
import { RigClip } from '../player/clip.js';
import { Motion, Channel, Side, SIDES, sampleCount, swapArms, swapLegs } from './format.js';
import { footFloors, footPoints, Solids, SolidPoints, moveWith, solidAt } from './solid.js';
import { MOTION_LIMITS, MOTION_MEASURES } from './rules.js';
import { Turns } from './human.js';

export interface FitOptions {
  /** 주로 쓰는 무기를 쥔 손. L이면 두 팔의 역할을 바꾼다. */
  main?: Side;
  /** 손목이 편하게 꺾이는 각도. 나머지는 무기가 주먹 안에서 돈다. */
  wrist?: number;
  /** 서 있을 때 무릎을 펴는 정도 (다리 길이의 배). 가히리 동작은 자세를 낮춘 채 서 있어서, 다리가 짧은 캐릭터는 엉거주춤해 보인다. */
  rise?: number;
  /** 바닥과 발을 맞추지 않고 옮기기만 한다 (견주기용). */
  raw?: boolean;
}

export interface FitStats {
  /** 가동 범위를 넘어 자른 값의 비율과, 뼈마다 가장 많이 자른 각도. */
  clamped: number; total: number; over: Record<string, number>;
  /** 뼈마다 가장 많이 자른 프레임. */
  overAt?: Record<string, number>;
  /** 바닥에 맞추려고 몸을 들어 올린 가장 큰 거리 (키의 배). */
  lifted: number;
  /** 쓰러져 멈춘 몸을 바닥에 닿게 내린 가장 큰 거리 (키의 배). */
  laid?: number;
  /** 바닥에 닿지 않게 팔이나 무기를 돌린 가장 큰 각도. */
  armFix: number;
  /** 디딘 발을 받은 자리에서 옮긴 만큼 (키의 배): 디딘 동안 앞뒤로 밀리던 폭, 올린 높이, 내린 높이. ratio는 받은 발의 빠르기에 견준 걷는 빠르기 (1이면 맞음). */
  fixed?: { slide: number; up: number; down: number; at: string; ratio?: number; /** 골반을 받은 높이에서 옮긴 만큼 (+는 내림). */ body: number };
  /** 이웃한 키가 반 바퀴 넘게 벌어져 가까운 길로 이은 곳. */
  leaps?: { channel: string; f: number; deg: number };
  /** 미끄러지지 않게 발을 붙들어 옮긴 가장 큰 거리 (키의 배). */
  pinned: number;
  /** 발을 들어 옮기도록 바꾼 걸음 수. */
  steps: number;
}

/**
 * asked는 손대기 전에 동작이 시킨 자세다: 프레임마다 뼈가 기본 자세에서 (화면 기준) 더 돌아야 하는 각도. 관절 범위로 자르거나, 튄 것을 펴거나, 바닥에서 떼기 전의 값이다.
 * 검사가 받은 동작의 잘못을 볼 수 있게 따로 남긴다. 입힌 결과만 보면 잘라서 가려진 잘못이 보이지 않는다.
 */
export interface FitResult { clip: RigClip; stats: FitStats; asked: Turns[]; /** 가져온 원래 동작의 무릎 각도 (있으면). */ knee?: Motion['knee'] }

const D = Math.PI / 180, CUT = MOTION_LIMITS.cut.value;
/** 옮기는 발을 바닥에서 떼는 높이 (키의 배). 사람이 걸을 때 발끝은 바닥에서 평균 1.29cm 떠서 지나간다 (Winter 1992, Phys Ther 72(1)). 키 1.7m로 나누면 0.0076. */
const CLEAR = 0.0085;
const r2 = (v: number): number => { const r = Math.round(v * 100) / 100; return Object.is(r, -0) ? 0 : r; };

/** 이웃과 부드럽게 잇되, 그 프레임에 필요한 만큼보다 작아지지 않게 고른다. */
export function smoothNeed(d: number[], loop: boolean): number[] {
  const n = d.length, w = [1, 2, 3, 2, 1];
  const at = (i: number): number => d[loop ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i))];
  return d.map((v, f) => { let s = 0; for (let k = -2; k <= 2; k++) s += at(f + k) * w[k + 2]; s /= 9; return Math.abs(v) >= Math.abs(s) ? v : s; });
}

/** 가동 범위로 자른다. 범위를 넘으면 앞 프레임(near)과 가까운 쪽 끝에 붙인다: 한 프레임 만에 반대쪽 끝으로 넘어가지 않게. */
export function cutNear(v: number, lim: [number, number], near: number): { value: number; over: number } {
  const cut = (q: number): number => Math.max(lim[0], Math.min(lim[1], q)), cost = (q: number): number => Math.abs(cut(q) - q) + Math.abs(cut(q) - near) * 0.6;
  const w = normDeg(v), best = [w, w - 360, w + 360].sort((x, y) => cost(x) - cost(y))[0];
  return { value: cut(best), over: Math.abs(cut(best) - best) };
}

/** 한 프레임에 갔다가 다음 프레임에 되돌아오는 각도가 lim보다 크면, 그 프레임과 덜 움직인 이웃을 서로 당겨 줄인다. */
export function easeSpikes(src: number[], lim: number, loop: boolean): number[] {
  const v = src.slice(), n = v.length, turn = loop ? normDeg(v[0] - v[n - 1]) - (v[0] - v[n - 1]) : 0;
  const at = (i: number): number => (i < 0 ? v[i + n] - turn : i >= n ? v[i - n] + turn : v[i]);
  for (let pass = 0; pass < 12; pass++) {
    let worst = 0;
    for (let i = loop ? 0 : 1; i < (loop ? n : n - 1); i++) {
      const a = at(i) - at(i - 1), b = at(i + 1) - at(i); if (a * b >= 0) continue;
      const over = Math.min(Math.abs(a), Math.abs(b)) - lim; if (over <= 0.01) continue;
      worst = Math.max(worst, over);
      v[i] -= Math.sign(a) * over * 0.6;
      const j = Math.abs(a) < Math.abs(b) ? i - 1 : i + 1, q = loop ? (j + n) % n : j;
      if (loop || (q > 0 && q < n - 1)) v[q] += Math.sign(a) * over * 0.4;
    }
    if (!worst) break;
  }
  return v;
}

/** 두 발이 같은 동작을 번갈아 하면 몇 프레임 차이인지. 아니면 0. */
export function halfCycle(m: Motion): number {
  const n = sampleCount(m), pick = (k: string): number[] | undefined => m.ch[k as Channel], pairs = ['ankle_#.x', 'ankle_#.y'].map(k => [pick(k.replace('#', 'R')), pick(k.replace('#', 'L'))]);
  if (pairs.some(([a, b]) => !a || !b)) return 0;
  for (let k = Math.max(2, Math.floor(n / 8)); k <= n / 2; k++) if (pairs.every(([a, b]) => a!.every((v, f) => Math.abs(v - b![(f + k) % n]) < 0.02))) return k;
  return 0;
}

/** true가 이어진 프레임들을 [처음, 끝]으로. */
const spansOf = (v: boolean[]): Array<[number, number]> => { const out: Array<[number, number]> = []; v.forEach((q, f) => { if (q) { if (f && v[f - 1]) out[out.length - 1][1] = f; else out.push([f, f]); } }); return out; };

export class Fitter {
  readonly rig: Rig;
  readonly player: RigPlayer;
  readonly solids: Solids;
  private readonly rest: Record<string, number>;
  private readonly parent: Record<string, string>;
  readonly H: number;
  readonly L: Record<Side, number>;
  readonly leg: number;
  /** 선 자세에서 고관절의 x. */
  private readonly hipX: Record<Side, number>;
  private readonly ankle: Record<Side, [number, number]>;
  /** 발마다 디디는 높이. 3/4 옆모습에서는 먼 쪽 발이 화면에서 조금 위에 선다. */
  readonly ground: Record<Side, number>;
  /** 몸이 닿는 바닥의 높이와, 다리에서 발인 점들. */
  private readonly floor: number;
  private readonly floors: Record<Side, number>;
  private readonly foot: Record<Side, boolean[]>;

  constructor(rig: Rig, solids: Solids) {
    this.rig = rig; this.player = new RigPlayer(rig); this.solids = solids;
    const P = this.player, at = (b: string): [number, number] => P.bonePoint(b, P.restWorld);
    for (const b of ['hip', 'chest', ...SIDES.flatMap(s => [`leg_${s}_up`, `leg_${s}_lo`, `foot_${s}`])]) if (!P.index.has(b)) throw new Error(`동작을 입힐 수 없어요. 리그에 ${b} 뼈가 없어요.`);
    this.rest = Object.fromEntries(rig.bones.map((b, i) => [b.name, P.restAngle[i]]));
    this.parent = { chest: 'hip', head: 'chest' };
    for (const s of SIDES) Object.assign(this.parent, { [`arm_${s}_up`]: 'chest', [`arm_${s}_lo`]: `arm_${s}_up`, [`hand_${s}`]: `arm_${s}_lo`, [`weapon_${s}`]: `hand_${s}` });
    this.H = rigHeight(rig);
    const d = (a: [number, number], b: [number, number]): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
    this.L = { R: 0, L: 0 };
    for (const s of SIDES) this.L[s] = d(at(`leg_${s}_up`), at(`leg_${s}_lo`)) + d(at(`leg_${s}_lo`), at(`foot_${s}`));
    this.leg = (this.L.R + this.L.L) / 2;
    this.hipX = { R: at('leg_R_up')[0], L: at('leg_L_up')[0] };
    this.ankle = { R: at('foot_R'), L: at('foot_L') };
    const low = (s: Side): number => { const o = solids.sole[s]; return o ? Math.max(o.heel[1], o.toe[1]) : 0; };
    const near = Math.max(low('R'), low('L'));
    this.ground = { R: Math.max(low('R'), near - this.H * 0.04), L: Math.max(low('L'), near - this.H * 0.04) };
    this.foot = footPoints(rig, P, solids); const f = footFloors(rig, solids, this.ground, this.foot); this.floors = f; this.floor = Math.max(f.R, f.L);
  }

  fit(motion: Motion, opt: FitOptions = {}): FitResult {
    // 걷기와 달리기는 두 팔만 바꾸면 같은 쪽 팔과 다리가 함께 나가므로 다리도 같이 바꾼다.
    const m = opt.main === 'L' ? (motion.stride ? swapLegs(swapArms(motion)) : swapArms(motion)) : motion;
    const { player: P, rig } = this, n = sampleCount(m), wristMax = opt.wrist ?? 30, rise = opt.raw ? 0 : opt.rise ?? 0.04;
    const stats: FitStats = { clamped: 0, total: 0, over: {}, overAt: {}, lifted: 0, armFix: 0, pinned: 0, steps: 0 };
    // 한 프레임 만에 튀었다 돌아오는 팔과 무기는 이웃 프레임과 나눠 편다. 원본의 빠른 휘두르기는 한 방향이라 그대로 남는다.
    const eased: Partial<Record<Channel, number[]>> = {};
    if (!opt.raw) for (const s of SIDES) for (const [c, lim] of [[`arm_${s}_up`, 28], [`arm_${s}_lo`, 40], [`weapon_${s}`, 40]] as Array<[Channel, number]>) if (m.ch[c]) eased[c] = easeSpikes(m.ch[c]!, lim, m.loop);
    const ch = (c: Channel, f: number): number | undefined => (eased[c] ?? m.ch[c])?.[f];
    const has = (b: string): boolean => P.index.has(b);
    /** 자른 각도를 뼈마다 가장 큰 것만 남긴다. */
    const noteCut = (bone: string, over: number, f: number): void => { const v = Math.round(over * 10) / 10; if (v > (stats.over[bone] ?? 0)) { stats.over[bone] = v; stats.overAt![bone] = f; } };
    const upper: Array<Record<string, number>> = [], asked: Turns[] = [];
    let prev: Record<string, number> = {};

    // 1) 몸통, 머리, 팔, 무기: 화면에서의 방향 → 회전값.
    for (let f = 0; f < n; f++) {
      const rot: Record<string, number> = {}, wd: Record<string, number> = {};
      /** 화면에서 기본 자세보다 target도 더 돌게 만든다. 범위를 넘으면 자른다. */
      const aim = (bone: string, target: number, free = false): void => {
        if (!has(bone)) return;
        const base = this.parent[bone] ? (wd[this.parent[bone]] ?? 0) : 0, lim = free ? undefined : rig.limits[bone];
        let r = target - base;
        const near = prev[bone] ?? 0;
        if (lim) {
          const c = cutNear(r, lim, near);
          stats.total++;
          if (c.over > CUT) { stats.clamped++; noteCut(bone, c.over, f); }
          r = c.value;
        } else r = near + normDeg(r - near);
        rot[bone] = r; wd[bone] = base + r;
      };
      aim('hip', ch('hip', f) ?? 0, true);
      aim('chest', ch('chest', f) ?? 0);
      aim('head', ch('head', f) ?? wd.chest * 0.5);
      for (const s of SIDES) {
        const up = `arm_${s}_up`, lo = `arm_${s}_lo`, hd = `hand_${s}`, wp = `weapon_${s}`;
        const du = ch(`arm_${s}_up`, f), dl = ch(`arm_${s}_lo`, f), dw = ch(`weapon_${s}`, f);
        aim(up, du === undefined ? wd.chest : du - this.rest[up]);
        aim(lo, dl === undefined ? wd[up] ?? 0 : dl - this.rest[lo]);
        if (has(wp) && dw !== undefined) {
          // 무기가 아래팔에 대해 돌아야 하는 각도를 손목과 주먹이 나눠 맡는다. 손목은 편한 만큼만 꺾는다.
          let t = normDeg(dw - this.rest[wp] - (wd[lo] ?? 0));
          const near = (prev[hd] ?? 0) + (prev[wp] ?? 0);
          if (f > 0) t = near + normDeg(t - near);
          const h = wristMax * Math.tanh(t / wristMax);
          aim(hd, (wd[lo] ?? 0) + h);
          rot[wp] = t - (rot[hd] ?? 0); wd[wp] = (wd[hd] ?? 0) + rot[wp];
        } else aim(hd, (wd[lo] ?? 0) + (ch(`hand_${s}`, f) ?? 0));
      }
      upper.push(rot); prev = rot;
      // 시킨 자세. 채널이 없는 뼈는 부모를 따라간다.
      const raw = (c: Channel): number | undefined => m.ch[c]?.[f], q: Turns = { hip: raw('hip') ?? 0 }; q.chest = raw('chest') ?? 0; q.head = raw('head') ?? q.chest * 0.5;
      for (const s of SIDES) {
        const up = `arm_${s}_up`, lo = `arm_${s}_lo`, du = raw(`arm_${s}_up`), dl = raw(`arm_${s}_lo`); if (!has(up)) continue;
        q[up] = du === undefined ? q.chest : du - this.rest[up]; q[lo] = dl === undefined ? q[up] : dl - this.rest[lo]; q[`hand_${s}`] = q[lo] + (raw(`hand_${s}`) ?? 0);
      }
      asked.push(q);
    }

    // 2) 다리: 발목 자리를 다리 길이에 맞춰 옮긴다.
    const stride = m.stride ? m.stride * this.leg : 0, vx = stride / m.frames; // 프레임마다 나아가는 거리
    const given = m.path?.map(v => v * this.leg), walking = !!vx || !!given;
    /** 프레임 f에서 다음 프레임까지 몸이 나아가는 거리. */
    const adv = (f: number): number => vx || (given ? (given[Math.min(given.length - 1, f + 1)] ?? 0) - (given[f] ?? 0) : 0);
    const hipX: number[] = [], hipY: number[] = [];
    const ax: Record<Side, number[]> = { R: [], L: [] }, ay: Record<Side, number[]> = { R: [], L: [] }, pitch: Record<Side, number[]> = { R: [], L: [] };
    for (let f = 0; f < n; f++) {
      hipX.push((ch('hip.x', f) ?? 0) * this.leg); const hy = ch('hip.y', f) ?? 0; hipY.push((hy > 0 ? Math.max(hy - rise, hy * 0.35) : hy) * this.leg);
      for (const s of SIDES) {
        const x = ch(`ankle_${s}.x`, f), y = ch(`ankle_${s}.y`, f);
        ax[s].push(x === undefined ? this.ankle[s][0] : this.hipX[s] + x * this.leg); ay[s].push(this.ankle[s][1] + (y ?? 0) * this.leg);
        pitch[s].push(ch(`foot_${s}`, f) ?? 0);
      }
    }
    const sole = this.solids.sole;
    /** 발이 pitch도 기울었을 때, 발목에서 본 발뒤꿈치와 발끝. */
    const soleOf = (s: Side, p: number): { heel: [number, number]; toe: [number, number] } => {
      const c = Math.cos(p * D), q = Math.sin(p * D), a = this.ankle[s], o = sole[s]!;
      const t = (v: [number, number]): [number, number] => { const x = v[0] - a[0], y = v[1] - a[1]; return [c * x - q * y, q * x + c * y]; };
      return { heel: t(o.heel), toe: t(o.toe) };
    };
    const lowest = (s: Side, f: number): { y: number; at: 'heel' | 'toe' } => { const o = soleOf(s, pitch[s][f]); return o.heel[1] > o.toe[1] ? { y: ay[s][f] + o.heel[1], at: 'heel' } : { y: ay[s][f] + o.toe[1], at: 'toe' }; };
    // 한 번에 나아가는 동작(돌진, 내딛는 공격): 나아간 자리가 적혀 있지 않으면, 발을 든 가장 긴 동안에 고르게 나아간다.
    // 그동안은 두 발이 다 떠 있어야 끌리지 않는다. 떠 있는 시간에 맞는 높이(중력 × 시간² ÷ 8)로 몸과 발을 띄운다.
    let path = given; const leap = new Array(n).fill(0) as number[];
    if (!path && m.travel && !m.loop && !opt.raw) {
      const total = m.travel * this.leg, off = Array.from({ length: n }, (_, f) => SIDES.some(s => sole[s] && lowest(s, f).y < this.ground[s] - this.H * 0.02)); let a = 0, b = 0;
      for (let f = 0; f < n; f++) if (off[f] && (f === 0 || !off[f - 1])) { let e = f; while (e + 1 < n && off[e + 1]) e++; const p = Math.max(0, f - 1), q = Math.min(n - 1, e + 1); if (q - p > b - a) { a = p; b = q; } }
      if (b - a >= 2) {
        const T = (b - a) / m.fps, top = 9.81 / 1.7 * T * T / 8 * this.H * 1.15, need = (f: number): number => top * 4 * (f - a) / (b - a) * (1 - (f - a) / (b - a));
        for (let f = a + 1; f < b; f++) { leap[f] = Math.max(this.H * CLEAR, need(f)); for (const s of SIDES) if (sole[s]) { const y = this.ground[s] - lowest(s, f).y; if (y < leap[f]) ay[s][f] -= leap[f] - y; } hipY[f] -= leap[f]; }
        // 떼고 디디는 순간에는 조금 느리게 나아간다. 발이 바닥에 스치는 동안 덜 끌린다.
        path = Array.from({ length: n }, (_, f) => { const u = Math.max(0, Math.min(1, (f - a) / (b - a))); return total * (u + u * u * (3 - 2 * u)) / 2; });
      } else path = Array.from({ length: n }, (_, f) => { const t = f / (n - 1); return total * t * t * (3 - 2 * t); });
    }
    const planted: Record<Side, boolean[]> = { R: [], L: [] };
    const ax0 = { R: ax.R.slice(), L: ax.L.slice() }, ay0 = { R: ay.R.slice(), L: ay.L.slice() };
    const slow = !!m.stride && m.stride * m.fps / m.frames < 2.6; // 달리기가 아닌 걷기
    const plant = (): void => {
      const still: Record<Side, (f: number) => boolean> = { R: () => false, L: () => false };
      for (const s of SIDES) {
        if (!sole[s]) continue;
        ax[s] = ax0[s].slice(); ay[s] = ay0[s].slice();
        const near = this.H * 0.02;
        // 동작에 디딘 때가 적혀 있으면 어림하지 않고 그대로 쓴다.
        const told = m.plant?.[s]; if (told) { planted[s] = ax[s].map((_, f) => told.some(([a, b]) => f >= a && f <= b)); continue; }
        planted[s] = ax[s].map((_, f) => !leap[f] && lowest(s, f).y > this.ground[s] - near);
        // 제자리 동작: 디딘 발이 몸 비율 때문에 살짝 뜬 것은 계속 디딘 것으로 본다. 들었다 내렸다 하지 않게.
        if (!walking) for (const back of [false, true]) for (let i = 1; i < n; i++) { const f = back ? n - 1 - i : i, q = back ? f + 1 : f - 1; if (!leap[f] && planted[s][q] && Math.abs(normDeg(ch('hip', f) ?? 0)) < 35 && lowest(s, f).y > this.ground[s] - near * 1.75) planted[s][f] = true; }
        if (walking) {
          // 걷기와 달리기: 바닥 가까이 있어도 앞으로 옮기는 중이면 디딘 것이 아니다. 닿은 점이 몸이 나아가는 만큼 뒤로 가야 디딘 것이다.
          // 제자리에서 걷게 만든 동작은 디딘 발이 뒤로 가는 빠르기가 고르지 않아, 더 빨리 뒤로 가는 것은 넉넉히 봐준다.
          still[s] = (f: number): boolean => { const g = m.loop ? (f + 1) % n : Math.min(n - 1, f + 1), k = lowest(s, g).at, a = soleOf(s, pitch[s][f])[k], b = soleOf(s, pitch[s][g])[k]; const slip = ax[s][g] + b[0] - ax[s][f] - a[0] + adv(f), tol = Math.max(adv(f) * 0.5, this.H * 0.004); return slip < tol && slip > -tol * 3; };
          const st = planted[s].map((_, f) => still[s](f));
          planted[s] = planted[s].map((p, f) => p && (st[f] || st[(f - 1 + n) % n]));
        }
      }
      // 걷는 동안에는 늘 한 발이 바닥에 있다. 두 발이 다 떠 있으면 더 낮은 발이 디딘 발이다 (게임용 동작은 디딘 발이 조금 떠 있기도 하다).
      if (slow && !m.plant && planted.R.length && planted.L.length) for (let f = 0; f < n; f++) if (!planted.R[f] && !planted.L[f]) {
        // 낮은 발부터 보되, 앞으로 옮기는 중인 발은 디딘 발이 아니다.
        const up = { R: this.ground.R - lowest('R', f).y, L: this.ground.L - lowest('L', f).y }, s = [...SIDES].sort((a, b) => up[a] - up[b]).find(q => up[q] < this.H * 0.08 && (still[q](f) || still[q]((f - 1 + n) % n)));
        // 그런 발이 없으면 바로 앞까지 디디던 발이 다른 발이 닿을 때까지 버틴다.
        const last = s ?? SIDES.find(q => up[q] < this.H * 0.08 && [1, 2, 3].some(k => (m.loop || f >= k) && planted[q][(f - k + n) % n]));
        if (last) planted[last][f] = true;
      }
      // 두 발이 같은 동작을 번갈아 하는 걸음이면, 발 모양이 달라도 두 발을 같은 동안 디디게 한다.
      const twin = m.loop && walking && !m.plant ? halfCycle(m) : 0;
      if (twin && planted.R.length && planted.L.length) { const R = planted.R.map((p, f) => p || planted.L[(f + twin) % n]); planted.R = R; planted.L = R.map((_, f) => R[(f - twin + n) % n]); }
      if (!walking && !m.plant) this.stepFeet(m, n, ax, ay, planted, stats);
      for (const s of SIDES) if (sole[s]) this.plantFeet(s, m, n, adv, ax, ay, pitch, planted, soleOf, stats);
    };
    if (!opt.raw) plant();

    // 3) 합쳐서 풀고, 다리가 안 닿으면 골반을 내린다. 바닥 아래로 내려간 몸은 들어 올린다.
    const legPrev: Record<string, number> = {};
    /** 무릎을 끝까지 접었을 때 고관절에서 발목까지의 거리. 이보다 낮게 앉으면 디딘 발이 바닥을 뚫는다. */
    const folded = (s: Side): number => {
      const at = (b: string): [number, number] => P.bonePoint(b, P.restWorld), h = at(`leg_${s}_up`), k = at(`leg_${s}_lo`), a = at(`foot_${s}`);
      const l1 = Math.hypot(k[0] - h[0], k[1] - h[1]), l2 = Math.hypot(a[0] - k[0], a[1] - k[1]), bend = normDeg(Math.atan2(a[1] - k[1], a[0] - k[0]) / D - Math.atan2(k[1] - h[1], k[0] - h[0]) / D);
      const q = (rig.limits[`leg_${s}_lo`]?.[1] ?? 140) - 4 + bend;
      return Math.sqrt(l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(q * D));
    };
    const minLeg: Record<Side, number> = { R: folded('R'), L: folded('L') };
    /** short가 +면 골반을 그만큼 내려야 발이 닿고, -면 그만큼 올려야 무릎이 접힌다. */
    const solveLegs = (f: number, dy: number, note = false): { pose: Pose; short: number } => {
      const pose: Pose = { rot: { ...upper[f] }, move: { hip: [hipX[f], hipY[f] + dy] }, ik: {} };
      let short = 0;
      const w = P.world({ rot: pose.rot, move: pose.move });
      for (const s of SIDES) {
        const h = P.bonePoint(`leg_${s}_up`, w), dx = ax[s][f] - h[0], dyy = ay[s][f] - h[1], R = this.L[s] * 0.998;
        if (Math.hypot(dx, dyy) > R && planted[s][f]) short = Math.max(short, dyy - Math.sqrt(Math.max(0, R * R - dx * dx)));
        else if (planted[s][f] && Math.hypot(dx, dyy) < minLeg[s] && Math.abs(dx) < minLeg[s]) short = Math.min(short, dyy - Math.sqrt(minLeg[s] ** 2 - dx * dx));
        pose.ik![`leg_${s}`] = [ax[s][f], ay[s][f]];
      }
      const solved = P.solveIK(pose), rot = solved.rot!;
      for (const s of SIDES) {
        const up = `leg_${s}_up`, lo = `leg_${s}_lo`, ft = `foot_${s}`;
        if (note) { const q = asked[f], h = rot.hip ?? 0; q[up] = h + (rot[up] ?? 0); q[lo] = q[up] + (rot[lo] ?? 0); q[ft] = pitch[s][f]; }
        for (const b of [up, lo]) {
          const l = rig.limits[b]; let v = normDeg(rot[b] ?? 0);
          if (l) { const c = cutNear(v, l, legPrev[b] ?? 0); if (note && c.over > CUT) noteCut(b, c.over, f); v = c.value; }
          rot[b] = v; legPrev[b] = v;
        }
        // 발목도 리그가 확인한 범위 안에서만 쓴다. 못 굽히는 만큼은 뒤꿈치를 든다.
        let v = pitch[s][f] - (rot.hip ?? 0) - rot[up] - rot[lo];
        const l = rig.limits[ft]; if (l) { const c = cutNear(v, l, legPrev[ft] ?? 0); if (note && c.over > CUT) noteCut(ft, c.over, f); v = c.value; } else v = normDeg(v);
        legPrev[ft] = v;
        rot[ft] = v;
      }
      return { pose: { rot, move: { hip: pose.move!.hip } }, short };
    };
    let dyAll = new Array(n).fill(0) as number[];
    // 도는 동작은 한 바퀴 먼저 풀어, 처음과 끝에서 다리가 같은 쪽으로 굽게 한다.
    if (m.loop) for (let f = 0; f < n; f++) solveLegs(f, 0);
    if (!opt.raw) {
      const settle = (): void => { dyAll = smoothNeed(dyAll.map((_, f) => solveLegs(f, 0).short), m.loop); };
      settle();
      // 깊이 앉아 발목이 끝까지 꺾이면 발바닥을 붙일 수 없다. 그만큼 뒤꿈치를 들고 발끝으로 디딘 것으로 다시 붙인다.
      for (let k = 0; k < 4; k++) {
        let off = 0; const want = { R: pitch.R.slice(), L: pitch.L.slice() };
        for (let f = 0; f < n; f++) { const w = P.world(solveLegs(f, dyAll[f]).pose); for (const s of SIDES) { const i = P.index.get(`foot_${s}`); if (i === undefined || !planted[s][f]) continue; const got = normDeg(Math.atan2(w[i][1], w[i][0]) / D - this.rest[`foot_${s}`]), d = normDeg(got - pitch[s][f]); if (Math.abs(d) > 0.8) { want[s][f] = pitch[s][f] + d; off = Math.max(off, Math.abs(d)); } } }
        if (!off) break;
        for (const s of SIDES) pitch[s] = want[s];
        plant(); dyAll = new Array(n).fill(0); settle();
      }
      const total = new Array(n).fill(0) as number[];
      for (let pass = 0; pass < 2; pass++) {
        const lift = dyAll.map((d, f) => { const p = solveLegs(f, d).pose, w = P.world(p); return Math.max(0, this.lowestOf(['torso', 'head', 'leg_R', 'leg_L'], w) - this.H * 0.012); });
        if (!lift.some(v => v > this.H * 0.001)) break;
        const up = smoothNeed(lift, m.loop);
        dyAll = dyAll.map((d, f) => d - up[f]);
        for (let f = 0; f < n; f++) { total[f] += up[f]; if (up[f] > 0.5) for (const s of SIDES) if (!planted[s][f]) ay[s][f] -= up[f] * 0.6; }
      }
      stats.lifted = Math.max(...total) / this.H;
      this.layDown(m, n, dyAll, f => solveLegs(f, dyAll[f]).pose, stats);
      // 옮기는 발의 그림이 바닥을 뚫으면 그만큼 발목을 든다. 발바닥 두 점만 보면 발끝을 세운 발의 앞코를 놓친다.
      for (let pass = 0; pass < 3; pass++) for (const s of SIDES) { const part = rig.parts.find(p => p.name === `leg_${s}`), o = this.solids.outline.get(`leg_${s}`); if (!part || !o) continue; const deep = Array.from({ length: n }, (_, f) => { if (planted[s][f]) return 0; const v = P.skin(part, P.world(solveLegs(f, dyAll[f]).pose)); let y = -1e9; for (let i = 0; i < o.n; i++) if (this.foot[s][i]) y = Math.max(y, solidAt(o, i, v)[1]); return Math.max(0, y - this.floors[s]); }); if (Math.max(...deep) < this.H * 0.002) continue; smoothNeed(deep, m.loop).forEach((v, f) => { if (!planted[s][f]) ay[s][f] -= v; }); }
      for (const s of SIDES) stats.armFix = Math.max(stats.armFix, this.liftArm(s, n, m.loop, upper, f => solveLegs(f, dyAll[f]).pose));
    }

    // 4) 담는다.
    const rot: Record<string, number[]> = {}, mx: number[] = [], my: number[] = [];
    for (let f = 0; f < n; f++) {
      const p = solveLegs(f, dyAll[f], true).pose;
      for (const [b, v] of Object.entries(p.rot!)) (rot[b] ??= new Array(n).fill(0))[f] = v;
      mx.push(r2(p.move!.hip[0])); my.push(r2(p.move!.hip[1]));
    }
    // 골반의 이동은 부모(root) 좌표계인데 root는 돌지 않으므로 그대로 쓴다.
    for (const [b, v] of Object.entries(rot)) {
      const out = v.slice(); for (let i = 1; i < n; i++) out[i] = out[i - 1] + normDeg(out[i] - out[i - 1]);
      if (out.some(q => Math.abs(q) > 0.005)) rot[b] = out.map(r2); else delete rot[b];
    }
    stats.clamped = stats.total ? stats.clamped / stats.total : 0;
    const clip: RigClip = {
      name: m.name, ...(m.title ? { title: m.title } : {}), fps: m.fps, frames: m.frames, loop: m.loop, ...(m.hold ? { hold: true } : {}),
      ...(m.stride ? { speed: r2(stride * m.fps / m.frames) } : {}), ...(path && !m.loop ? { travel: r2(path[path.length - 1]), path: path.map(r2) } : {}),
      ...(opt.raw ? {} : { plant: { R: spansOf(planted.R), L: spansOf(planted.L) } }), ...(m.allow?.length ? { allow: m.allow.map(a => ({ ...a })) } : {}),
      // 걷기·달리기에는 발이 닿는 순간(contact_R/contact_L)을 이벤트로 넣는다. 게임이 걷기↔달리기 전환 위상과 발소리 시점을 맞출 근거다.
      ...((m.events?.length || (m.stride && !opt.raw)) ? { events: [...(m.events ?? []).map(e => ({ ...e })), ...(m.stride && !opt.raw ? (['R', 'L'] as const).flatMap(s => spansOf(planted[s]).map(([f]) => ({ f, name: `contact_${s}` }))) : [])].sort((a, b) => a.f - b.f) } : {}), ...(m.face?.length ? { face: m.face.map(x => [x[0], x[1]] as [number, string]) } : {}), ...(m.voice?.length ? { voice: m.voice.map(x => [x[0], x[1]] as [number, string]) } : {}),
      ...(m.rate !== undefined ? { rate: m.rate } : {}), ...(m.react ? { react: { ...m.react } } : {}), ...(m.limbs ? { limbs: { ...m.limbs } } : {}),
      rot, move: { hip: [mx, my] },
    };
    if (!opt.raw) {
      const got = { slide: 0, up: 0, down: 0, at: '', body: dyAll.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0) / this.H };
      for (const [c, v] of Object.entries(m.ch)) if (!c.includes('.')) for (let f = 1; f < v.length; f++) { const d = Math.abs(v[f] - v[f - 1]); if (d > MOTION_LIMITS.turn.value && d > (stats.leaps?.deg ?? 0)) stats.leaps = { channel: c, f, deg: d }; } let gone = 0, back = 0;
      for (const s of SIDES) {
        if (!sole[s]) continue; const on = planted[s], add = (q: number, f: number, k: 'slide' | 'up' | 'down'): void => { if (q / this.H > got[k]) { got[k] = q / this.H; if (Math.max(got.slide, got.up, got.down) === got[k]) got.at = `foot_${s} ${f}프레임`; } };
        for (const [a, b] of spansOf(on)) { let lo = 1e9, hi = -1e9; for (let f = a; f <= b; f++) { const d = ax[s][f] - ax0[s][f]; lo = Math.min(lo, d); hi = Math.max(hi, d); add(hi - lo, f, 'slide'); add(ay0[s][f] - ay[s][f], f, 'up'); add(ay[s][f] - ay0[s][f], f, 'down'); } }
        if (vx) for (let f = 0; f < n; f++) { const g = (f + 1) % n; if (on[f] && on[g]) { gone += adv(f); back += ax0[s][f] + soleOf(s, pitch[s][f])[lowest(s, g).at][0] - ax0[s][g] - soleOf(s, pitch[s][g])[lowest(s, g).at][0]; } }
      }
      stats.fixed = { ...got, ...(vx && back > 0 ? { ratio: gone / back } : {}) };
    }
    return { clip, stats, asked, ...(m.knee ? { knee: m.knee } : {}) };
  }

  /** 제자리 동작에서 바닥에 붙은 채 끌리는 발을 걸음으로 바꾼다. 두 발이 같이 끌리면 한 발씩 차례로 옮긴다: 떠 있는 채로 두 발이 미끄러지지 않게. */
  private stepFeet(m: Motion, n: number, ax: Record<Side, number[]>, ay: Record<Side, number[]>, planted: Record<Side, boolean[]>, stats: FitStats): void {
    interface Step { from: number; end: number; x0: number; x1: number; used?: boolean }
    const found: Record<Side, Step[]> = { R: [], L: [] }, idx = (i: number): number => (m.loop ? ((i % n) + n) % n : i);
    for (const s of SIDES) {
      const pl = planted[s], src = ax[s];
      const moving = src.map((x, f) => { const g = idx(f + 1); return pl[f] && pl[g] !== undefined && pl[g] && g !== f && Math.abs(src[g] - x) > this.H * 0.004; });
      for (let f = 0; f < n; f++) {
        if (!moving[f] || (f > 0 && moving[f - 1])) continue;
        let e = f; while (e < n && moving[e]) e++; // [f, e]를 한 걸음으로
        const end = Math.min(e, n - 1); if (Math.abs(src[end] - src[f]) < this.H * 0.012 || end === f) continue;
        found[s].push({ from: f, end, x0: src[f], x1: src[end] });
      }
    }
    /** 발이 바닥에 있는 동안에서 [from, end]를 적어도 want 구간으로 넓힌다. */
    const widen = (sides: Side[], from: number, end: number, want: number): [number, number] => {
      const ok = (f: number): boolean => f >= 0 && f < n && sides.every(s => planted[s][f]);
      while (end - from < want && (ok(end + 1) || ok(from - 1))) { if (ok(end + 1)) end++; else from--; }
      return [from, end];
    };
    const put = (s: Side, q: Step, from: number, end: number): void => {
      stats.steps++; q.used = true;
      const dist = Math.abs(q.x1 - q.x0), top = Math.max(this.H * 0.016, Math.min(this.H * 0.035, dist * 0.3)), pl = planted[s], src = ax[s];
      for (let k = Math.min(q.from, from); k <= Math.max(q.end, end); k++) {
        const t = Math.max(0, Math.min(1, (k - from) / (end - from))), h = k > from && k < end ? Math.max(this.H * 0.013, top * Math.sin(Math.PI * t)) : 0;
        src[k] = q.x0 + (q.x1 - q.x0) * t * t * (3 - 2 * t);
        if (h) { pl[k] = false; ay[s][k] = Math.min(ay[s][k], this.ankle[s][1]) - h; }
      }
    };
    for (const a of found.R) {
      const b = found.L.find(q => !q.used && Math.min(q.end, a.end) > Math.max(q.from, a.from)); if (!b) continue;
      const [from, end] = widen(['R', 'L'], Math.min(a.from, b.from), Math.max(a.end, b.end), 8); if (end - from < 4) continue;
      // 더 멀리 옮기는 발이 먼저 간다.
      const mid = Math.round((from + end) / 2), first: Side = Math.abs(a.x1 - a.x0) >= Math.abs(b.x1 - b.x0) ? 'R' : 'L';
      put('R', a, first === 'R' ? from : mid, first === 'R' ? mid : end); put('L', b, first === 'L' ? from : mid, first === 'L' ? mid : end);
    }
    for (const s of SIDES) for (const q of found[s]) if (!q.used) { const [from, end] = widen([s], q.from, q.end, 5); put(s, q, from, end); }
  }

  /** 디딘 발을 바닥 높이에 맞추고, 디딘 동안 닿은 점이 세상에서 움직이지 않게 붙든다. */
  private plantFeet(s: Side, m: Motion, n: number, adv: (f: number) => number, ax: Record<Side, number[]>, ay: Record<Side, number[]>, pitch: Record<Side, number[]>, planted: Record<Side, boolean[]>,
    soleOf: (s: Side, p: number) => { heel: [number, number]; toe: [number, number] }, stats: FitStats): void {
    const pl = planted[s], src = ax[s].slice(), idx = (i: number): number => (m.loop ? ((i % n) + n) % n : i);
    // 바닥 높이: 디딘 발은 닿은 점이 정확히 디딤 높이에, 뜬 발은 그보다 아래로 내려가지 않게.
    const contact: Array<'heel' | 'toe'> = [], fixY = new Array(n).fill(0) as number[], lowOf = (f: number): number => { const o = soleOf(s, pitch[s][f]); return Math.max(o.heel[1], o.toe[1]); };
    for (let f = 0; f < n; f++) { const o = soleOf(s, pitch[s][f]); contact[f] = o.heel[1] > o.toe[1] ? 'heel' : 'toe'; if (pl[f]) fixY[f] = this.ground[s] - lowOf(f) - ay[s][f]; }
    // 뜬 동안에는 앞뒤 디딤에서 고친 높이를 이어, 디디는 순간 발이 툭 내려앉지 않게 한다.
    for (let f = 0; f < n; f++) if (!pl[f]) {
      let a = 1, b = 1; while (a < n && (m.loop || f - a >= 0) && !pl[idx(f - a)]) a++; while (b < n && (m.loop || f + b < n) && !pl[idx(f + b)]) b++;
      const ya = pl[idx(f - a)] ? fixY[idx(f - a)] : null, yb = pl[idx(f + b)] ? fixY[idx(f + b)] : null;
      fixY[f] = ya !== null && yb !== null ? (ya * b + yb * a) / (a + b) : (ya ?? yb ?? 0) * Math.max(0, 1 - (ya !== null ? a : b) / 6);
    }
    // 옮기는 중인 발은 사람이 걸을 때 발끝을 드는 높이보다 조금 더 바닥에서 뗀다.
    const clear = this.H * CLEAR;
    for (let f = 0; f < n; f++) { ay[s][f] += fixY[f]; if (!pl[f]) ay[s][f] = Math.min(ay[s][f], this.ground[s] - clear - lowOf(f)); }
    // 디딘 동안: 닿은 점의 세상 자리를 지킨다. 구르는 발은 뒤꿈치에서 발끝으로 넘어간다.
    const off = new Array(n).fill(0) as number[], starts: number[] = [];
    for (let f = 0; f < n; f++) if (pl[f] && !(m.loop ? pl[idx(f - 1)] : f > 0 && pl[f - 1])) starts.push(f);
    if (!starts.length && pl[0]) starts.push(0);
    const spans: Array<[number, number]> = [];
    for (const st of starts) {
      let f = st, len = 0;
      while (len < n - 1) {
        const g = f + 1;
        if (!m.loop && g >= n) break;
        if (!pl[idx(g)]) break;
        // 두 프레임에서 모두 바닥에 가까운 점을 잡고 있는다.
        const a = soleOf(s, pitch[s][idx(f)]), b = soleOf(s, pitch[s][idx(g)]), c = contact[idx(g)];
        const want = src[idx(f)] + off[idx(f)] + a[c][0] - adv(idx(f)) - b[c][0];
        off[idx(g)] = want - src[idx(g)];
        f = g; len++;
      }
      spans.push([st, f]);
    }
    // 걷기와 달리기는 디딘 동안의 가운데를 원래 자리에 맞춘다. 디디는 순간에 맞추면 뒤꿈치부터 닿는 발과 발바닥 전체로 닿는 발의 걸음 폭이 달라진다.
    if (m.loop && m.stride) for (const [st, e] of spans) { const mid = off[idx((st + e) >> 1)]; for (let f = st; f <= e; f++) off[idx(f)] -= mid; }
    // 발이 뜬 동안 어긋난 만큼을 풀어 다음 디딤에 맞춘다.
    spans.forEach(([, e], k) => {
      const last = off[idx(e)], next = spans[k + 1] ?? (m.loop ? spans[0] : null), to = next ? off[idx(next[0])] : 0;
      stats.pinned = Math.max(stats.pinned, Math.abs(last) / this.H);
      const nx = spans[k + 1] ? spans[k + 1][0] : m.loop ? spans[0][0] + n : n - 1 + (n - e);
      for (let g = e + 1; g < Math.min(nx, m.loop ? nx : n); g++) { const t = (g - e) / (nx - e); off[idx(g)] = last + (to - last) * t * t * (3 - 2 * t); }
    });
    for (let f = 0; f < n; f++) ax[s][f] = src[f] + off[f];
    // 내려딛기 바로 앞과 떼기 바로 뒤: 바닥에 스치는 동안 앞으로 가지 않게, 거의 곧게 내리고 곧게 든다.
    const at = ax[s].slice(), point = (f: number, c: 'heel' | 'toe'): number => at[idx(f)] + soleOf(s, pitch[s][idx(f)])[c][0], pull = (f: number, by: number, room: number): void => { if (m.loop || (f >= 0 && f < n)) ax[s][idx(f)] += by * room; };
    for (const [st, e] of spans) {
      let gapA = 0; while (gapA < n && (m.loop || st - 1 - gapA >= 0) && !pl[idx(st - 1 - gapA)]) gapA++; let gapB = 0; while (gapB < n && (m.loop || e + 1 + gapB < n) && !pl[idx(e + 1 + gapB)]) gapB++;
      if (gapA >= 3) { const c = contact[idx(st)], d = point(st, c) - point(st - 1, c) + adv(idx(st - 1)); pull(st - 1, d, 0.85); if (gapA >= 5) pull(st - 2, d, 0.35); }
      if (gapB >= 3) { const c = contact[idx(e)], d = point(e + 1, c) - point(e, c) + adv(idx(e)); pull(e + 1, -d, 0.85); if (gapB >= 5) pull(e + 2, -d, 0.35); }
    }
  }

  /** 쓰러져 멈춘 몸이 바닥에서 떠 있으면 닿을 때까지 내린다. 다리가 짧거나 몸이 얇은 캐릭터는 원래 동작의 골반 높이로는 떠 있게 된다. */
  private layDown(m: Motion, n: number, dy: number[], poseAt: (f: number) => Pose, stats: FitStats): void {
    const P = this.player, rest = P.bonePoint('hip', P.restWorld)[1], Q = MOTION_MEASURES, hip = (f: number): [number, number] => { const g = m.loop ? ((f % n) + n) % n : Math.max(0, Math.min(n - 1, f)), q = poseAt(g).move!.hip; return [q[0], q[1]]; };
    if (m.loop) return;
    /** 몸과 발의 가장 낮은 곳. */
    const low = (f: number): { body: number; foot: number } => { const w = P.world(poseAt(f)), q = { body: -1e9, foot: -1e9 }; for (const [name, o] of this.solids.outline) { const leg = /^leg_([RL])$/.exec(name)?.[1] as Side | undefined; if (!leg && name !== 'torso' && name !== 'head') continue; const v = P.skin(this.rig.parts.find(p => p.name === name)!, w); for (let i = 0; i < o.n; i++) { const k = leg && this.foot[leg][i] ? 'foot' : 'body'; q[k] = Math.max(q[k], solidAt(o, i, v)[1]); } } return q; };
    const down = Array.from({ length: n }, (_, f) => { const p = poseAt(f), h = P.bonePoint('hip', P.world(p))[1]; return Math.abs(normDeg(p.rot?.hip ?? 0)) >= Q.standLean.value || h >= rest * Q.standHip.value; });
    // 멈춘 프레임: 쓰러졌고 골반이 거의 움직이지 않는 때. 끝난 자세는 늘 멈춘 것이다.
    const still = down.map((d, f) => d && (f === n - 1 || Math.max(...[f - 1, f + 1].map(g => Math.hypot(hip(g)[0] - hip(f)[0], hip(g)[1] - hip(f)[1]))) < this.H * 0.004));
    // 공중제비의 꼭대기처럼 잠깐 멈춘 것은 뺀다. 끝까지 이어진 때는 짧아도 센다.
    for (const [a, b] of spansOf(still)) if (b < n - 1 && b - a + 1 < Q.stillTime.value * m.fps) for (let f = a; f <= b; f++) still[f] = false;
    if (!still.some(Boolean)) return;
    for (let pass = 0; pass < 3; pass++) {
      // 다리를 더 접을 수 없는 캐릭터는 몸을 내리면 발이 바닥을 뚫는다. 그 앞까지만 내린다.
      const need = still.map((s, f) => { if (!s) return 0; const q = low(f), want = Math.max(0, this.floor - q.body), top = Math.max(q.foot, this.floor + this.H * 0.003), was = dy[f]; let v = want; for (let k = 0; k < 6 && v > 0; k++) { dy[f] = was + v; if (low(f).foot <= top) break; v = k === 5 ? 0 : v * 0.6; } dy[f] = was; return v; }); if (Math.max(...need) < this.H * 0.001) break;
      // 앞뒤로 여덟 프레임에 걸쳐 부드럽게 내리고 올린다.
      for (let f = 0; f < n; f++) { let v = need[f]; if (!still[f]) for (let k = 1; k <= 8; k++) for (const g of [f - k, f + k]) if (still[g]) { const t = 1 - k / 9; v = Math.max(v, need[g] * t * t * (3 - 2 * t)); } dy[f] += v; stats.laid = Math.max(stats.laid ?? 0, v / this.H); }
    }
  }

  private lowestOf(parts: string[], world: ReturnType<RigPlayer['world']>): number {
    let y = -1e9;
    for (const n of parts) {
      const o = this.solids.outline.get(n), p = this.rig.parts.find(q => q.name === n);
      if (!o || !p) continue;
      // 매달린 파츠는 뼈가 어디를 향하든 아래로 늘어진다.
      const hang = this.rig.springs?.find(q => q.hang && q.bones[0] === p.bone);
      if (hang) { const i = this.player.index.get(p.bone)!; y = Math.max(y, world[i][5] + this.rig.bones[i].len); continue; }
      const v = this.player.skin(p, world);
      for (let i = 0; i < o.n; i++) { const q = solidAt(o, i, v)[1]; if (q > y) y = q; }
    }
    return y;
  }

  /** 바닥 아래로 내려간 팔과 무기를 가장 조금 돌려 들어 올린다. */
  private liftArm(s: Side, n: number, loop: boolean, upper: Array<Record<string, number>>, poseAt: (f: number) => Pose): number {
    const tol = this.H * 0.01, arm = [`arm_${s}`, `hand_${s}`], weapon = this.rig.weapons?.find(w => w.hand === s);
    let worst = 0;
    const run = (lead: string, parts: string[], pass = 0): void => {
      if (!this.player.index.has(lead)) return;
      const need = new Array(n).fill(0) as number[], both: [Array<[number, number]>, Array<[number, number]>] = [[], []];
      for (let f = 0; f < n; f++) {
        const pose = poseAt(f), low = (d: number): number => this.lowestOf(parts, this.player.world({ rot: { ...pose.rot, [lead]: (pose.rot![lead] ?? 0) + d }, move: pose.move }));
        const best = low(0) - tol; if (best <= 0) continue;
        // 두 방향을 다 재 두고, 이어진 프레임에서는 한 방향으로만 돌린다.
        need[f] = 1e-3;
        for (const k of [0, 1]) { let b = best, pick = 0; for (let a = 3; a <= 120 && b > 0; a += 3) { const v = low(k ? -a : a) - tol; if (v < b - 0.2) { b = v; pick = a; } } both[k][f] = [pick, Math.max(0, b)]; }
      }
      if (!need.some(v => v)) return;
      for (let f = 0; f < n; f++) {
        if (!need[f] || (f > 0 && need[f - 1])) continue;
        let e = f; while (e + 1 < n && need[e + 1]) e++;
        const cost = (k: 0 | 1): number => { let c = 0; for (let i = f; i <= e; i++) c = Math.max(c, both[k][i][0] + both[k][i][1] / this.H * 2000); return c; };
        const k = cost(0) <= cost(1) ? 0 : 1;
        // 어느 쪽으로 돌려도 바닥에 걸리는 휘두르기: 아래로 돌아가던 무기를 위로 돌아가게 한다.
        if (!pass && weapon && lead === weapon.bone && cost(k) > 100 && f > 0 && e + 1 < n) {
          const dir = (i: number): number => { const w = this.player.world(poseAt(i)), m = w[this.player.index.get(lead)!]; return Math.atan2(m[1], m[0]) / D; };
          const path = [dir(f - 1)]; for (let i = f; i <= e + 1; i++) path.push(path[path.length - 1] + normDeg(dir(i) - path[path.length - 1]));
          const total = path[path.length - 1] - path[0], other = total - 360 * Math.sign(total || 1);
          for (let i = f; i <= e; i++) { const t = (i - f + 1) / (e - f + 2), u = t * t * (3 - 2 * t); upper[i][lead] = (upper[i][lead] ?? 0) + normDeg(path[0] + other * u - path[i - f + 1]); }
          return run(lead, parts, 1);
        }
        for (let i = f; i <= e; i++) need[i] = (k ? -1 : 1) * Math.max(0.01, both[k][i][0]);
        f = e;
      }
      // 첫 번째는 이웃과 부드럽게 잇고, 그래도 걸리는 프레임은 그 뒤에 그 프레임만 고친다.
      const d = pass ? need : smoothNeed(need, loop);
      worst = Math.max(worst, ...d.map(Math.abs));
      const lim = this.rig.limits[lead];
      for (let f = 0; f < n; f++) { let v = (upper[f][lead] ?? 0) + d[f]; if (lim) v = Math.max(lim[0], Math.min(lim[1], v)); upper[f][lead] = v; }
      if (pass < 2) run(lead, parts, pass + 1);
    };
    run(`arm_${s}_up`, arm); run(`arm_${s}_lo`, arm);
    if (weapon) {
      // 무기에 달린 것(등불)도 같이 본다.
      const under = (b: string | null): boolean => { for (let q = b; q; q = this.rig.bones[this.player.index.get(q)!].parent) if (q === weapon.bone) return true; return false; };
      const parts = this.rig.parts.filter(p => under(p.bone)).map(p => p.name);
      run(weapon.bone, parts);
      // 손이 너무 낮아 무기를 돌려도 자루가 걸리면 팔을 조금 든다.
      run(`arm_${s}_lo`, parts);
    }
    return worst;
  }
}

export { moveWith };
export type { SolidPoints };
