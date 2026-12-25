// 리그에 매이지 않는 동작 형식 (madirig-motion-1). 파일 입출력 없음.
//
// 뼈의 회전값을 그대로 적으면 체형이 다른 캐릭터에게 입힐 수 없다. 그래서 화면에서 보이는 것을 적는다:
// 팔은 가리키는 방향, 몸통과 머리는 선 자세에서 기운 만큼, 발은 바닥에서의 자리, 길이는 다리 길이의 배.
// 캐릭터는 오른쪽을 본다. x는 앞(오른쪽)이 +, y는 아래가 +, 각도는 시계 방향이 + (0 앞, 90 아래, -90 위).

import type { RigClip } from '../player/clip.js';
import { Allowance, validateAllow } from './rules.js';

export const MOTION_FORMAT = 'madirig-motion-1';

export type Side = 'R' | 'L';
export const SIDES: Side[] = ['R', 'L'];

/** 채널 이름. 없는 채널은 기본 자세 그대로. */
export const CHANNELS = [
  // 골반이 선 자리에서 옮겨 간 거리 (다리 길이의 배)
  'hip.x', 'hip.y',
  // 선 자세에서 기운 각도 (화면 기준, 도)
  'hip', 'chest', 'head',
  // 뼈가 가리키는 방향 (화면 기준, 도)
  'arm_R_up', 'arm_R_lo', 'arm_L_up', 'arm_L_lo',
  // 손목을 꺾은 각도 (아래팔 기준, 도)
  'hand_R', 'hand_L',
  // 무기 끝이 가리키는 방향 (화면 기준, 도)
  'weapon_R', 'weapon_L',
  // 발목 자리: x는 (선 자세에서) 그 다리의 고관절 바로 아래에서 앞으로, y는 디딘 높이에서 (위가 -). 다리 길이의 배
  'ankle_R.x', 'ankle_R.y', 'ankle_L.x', 'ankle_L.y',
  // 발바닥이 기운 각도 (바닥과 나란하면 0, 발끝이 내려가면 +)
  'foot_R', 'foot_L',
] as const;
export type Channel = typeof CHANNELS[number];

export const LIMBS = ['arm_R', 'arm_L', 'leg_R', 'leg_L'] as const;
export type Limbs = NonNullable<RigClip['limbs']>;
export type React = NonNullable<RigClip['react']>;
/** 왼쪽을 볼 때의 답 (setup.json의 flip). ok 그냥 뒤집어도 됨, never 게임에서 뒤집지 않음, keep 그대로여야 하는 파츠 (칼, 글자가 있는 몸통, 흉터가 있는 머리). */
export type FlipAnswer = 'ok' | 'never' | { keep: string[] };

export interface MotionEvent { f: number; name: string }

export interface Motion {
  format: typeof MOTION_FORMAT;
  name: string;
  /** 사람이 읽는 이름. */
  title?: string;
  fps: number;
  /** 마지막 프레임 번호. 도는 동작이면 이 프레임이 처음과 같다. */
  frames: number;
  loop: boolean;
  /** 끝난 자세로 멈춰 있는 동작 (쓰러짐, 승리). */
  hold?: boolean;
  /** 한 바퀴에 나아가는 거리 (다리 길이의 배). 걷기와 달리기에만 있다. */
  stride?: number;
  /** 동작하는 동안 앞으로 나아가는 거리 (다리 길이의 배). */
  travel?: number;
  /** 프레임마다 거기까지 나아간 거리 (다리 길이의 배, frames + 1개, 0에서 travel까지). 없으면 두 발이 뜬 동안 나아간다. */
  path?: number[];
  events?: MotionEvent[];
  /** 발마다 디딘 프레임들 [처음, 끝]. 없으면 입힐 때 발의 높이로 어림한다. */
  plant?: Partial<Record<Side, Array<[number, number]>>>;
  /** 일부러 한 과장과 그 까닭. 여기 적은 것만 검사가 봐주고, 봐준 것은 결과에 모두 나온다. */
  allow?: Allowance[];
  /** [프레임, 표정 이름] 이 프레임부터 이 표정. */
  face?: Array<[number, string]>;
  /** 대사의 소리 시간표 [프레임(소수도 됨), 소리]. 소리는 입 모양 표의 글자(A~H, X)이거나 입을 닫는 ㅁ, ㅂ, ㅍ. 검사만 읽는다. */
  voice?: Array<[number, string]>;
  /** 채널마다 프레임별 값. 도는 동작은 frames개, 아니면 frames + 1개. */
  ch: Partial<Record<Channel, number[]>>;
  /** 가져온 원래 동작의 무릎 각도 (곧게 편 자세 0, 굽히면 +, 거꾸로 꺾이면 -). 다리는 발목 자리로 다시 풀어 그리므로, 원래 꺾임은 여기 적어 두고 검사만 읽는다. */
  knee?: Partial<Record<Side, number[]>>;
  /** 게임이 이 동작을 틀 배속 (1이 만든 빠르기). 재생기는 읽지 않는다: 게임이 play의 speed로 준 값을 검사(자7)가 알게 적는다. */
  rate?: number;
  /** 맞는 쪽의 동작. */
  react?: React;
  /** 팔다리마다 움직이는지(move) 일부러 고정했는지(still). 적어 둔 것만 멈췄는지 검사한다(자8). */
  limbs?: Limbs;
  /** 어디서 온 동작인지. */
  source?: string;
  /** 가져올 때 잰 값과 알림. */
  notes?: string[];
}

export interface MotionSet { format: 'madirig-motions-1'; style: string; title: string; motions: Motion[] }

export const sampleCount = (m: { frames: number; loop: boolean }): number => (m.loop ? m.frames : m.frames + 1);

/** 각도를 (-180, 180]으로. */
export const norm = (deg: number): number => { let d = deg % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; };

/** 이웃 프레임과 180도 넘게 벌어지지 않게 편다 (사이를 이을 때 반대로 돌지 않게). */
export function unwrap(v: number[]): number[] {
  const out = v.slice();
  for (let i = 1; i < out.length; i++) { while (out[i] - out[i - 1] > 180) out[i] -= 360; while (out[i] - out[i - 1] < -180) out[i] += 360; }
  return out;
}

const isAngle = (c: string): boolean => !c.includes('.');

/** 채널 값을 소수 프레임에서 읽는다. */
export function sampleChannel(m: Motion, c: Channel, f: number): number | undefined {
  const v = m.ch[c];
  if (!v || !v.length) return undefined;
  const n = v.length;
  let i0: number, i1: number, t: number;
  if (m.loop) { const g = ((f % n) + n) % n; i0 = Math.floor(g); t = g - i0; i1 = (i0 + 1) % n; }
  else { const g = Math.max(0, Math.min(n - 1, f)); i0 = Math.floor(g); t = g - i0; i1 = Math.min(n - 1, i0 + 1); }
  const a = v[i0];
  let b = v[i1];
  if (isAngle(c)) b = a + norm(b - a);
  return a + (b - a) * t;
}

/** 형식을 검사한다. 잘못이 있으면 까닭을 돌려준다. */
export function validateMotion(x: unknown): string[] {
  const err: string[] = [];
  const m = x as Motion;
  if (!m || typeof m !== 'object') return ['동작이 객체가 아니에요.'];
  if (m.format !== MOTION_FORMAT) err.push(`형식이 ${MOTION_FORMAT}가 아니에요 (${String(m.format)}).`);
  if (!m.name || !/^[\w가-힣-]+$/.test(m.name)) err.push('이름은 글자, 숫자, _, -만 쓸 수 있어요.');
  if (!(m.fps > 0 && m.fps <= 240)) err.push(`fps가 이상해요 (${m.fps}).`);
  if (!Number.isInteger(m.frames) || m.frames < 1) err.push(`frames는 1 이상의 정수여야 해요 (${m.frames}).`);
  if (!m.ch || typeof m.ch !== 'object') { err.push('채널(ch)이 없어요.'); return err; }
  const n = sampleCount(m);
  for (const [k, v] of Object.entries(m.ch)) {
    if (!(CHANNELS as readonly string[]).includes(k)) { err.push(`모르는 채널이에요: ${k}`); continue; }
    if (!Array.isArray(v) || v.length !== n) err.push(`${k}의 값이 ${n}개여야 하는데 ${Array.isArray(v) ? v.length : 0}개예요.`);
    else if (!v.every(q => typeof q === 'number' && Number.isFinite(q))) err.push(`${k}에 숫자가 아닌 값이 있어요.`);
    else { const top = k.includes('.') ? 20 : 36000, f = v.findIndex(q => Math.abs(q) > top); if (f >= 0) err.push(`${k}의 ${f}프레임 값이 너무 커요 (${v[f]}). ${k.includes('.') ? '길이는 다리 길이의 배로 적어요' : '각도는 도로 적어요'}.`); }
  }
  if (typeof m.loop !== 'boolean') err.push(`loop는 true나 false여야 해요 (${String(m.loop)}).`);
  for (const [k, top] of [['stride', 40], ['travel', 40]] as const) { const v = m[k] as unknown; if (v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= top)) err.push(`${k}는 다리 길이의 배로 적은 숫자여야 해요 (${JSON.stringify(v)}).`); }
  if (typeof m.stride === 'number' && m.stride < 0) err.push(`stride는 0보다 커야 해요 (${m.stride}).`);
  for (const k of ['events', 'face', 'voice'] as const) if (m[k] !== undefined && !Array.isArray(m[k])) { err.push(`${k}는 목록이어야 해요 (${JSON.stringify(m[k])}).`); return err; }
  if (m.plant !== undefined && (typeof m.plant !== 'object' || m.plant === null || Array.isArray(m.plant))) { err.push('plant는 { "R": [[처음, 끝]], "L": [[처음, 끝]] } 꼴이어야 해요.'); return err; }
  for (const s of SIDES) { const v = m.knee?.[s]; if (v !== undefined && (!Array.isArray(v) || v.length !== n || !v.every(q => typeof q === 'number' && Number.isFinite(q)))) err.push(`knee의 ${s}는 숫자 ${n}개여야 해요.`); }
  if (m.path && (!Array.isArray(m.path) || m.path.length !== m.frames + 1 || !m.path.every(q => Number.isFinite(q)))) err.push(`path는 숫자 ${m.frames + 1}개여야 해요.`);
  for (const e of m.events ?? []) if (!e || !(e.f >= 0 && e.f <= m.frames) || !e.name) err.push(`이벤트가 이상해요: ${JSON.stringify(e)}`);
  for (const s of Object.keys(m.plant ?? {})) if (!SIDES.includes(s as Side)) err.push(`plant에는 R과 L만 쓸 수 있어요: ${s}`);
  for (const s of SIDES) for (const q of m.plant?.[s] ?? []) if (!Array.isArray(q) || q.length !== 2 || !q.every(Number.isInteger) || q[0] < 0 || q[1] < q[0] || q[1] > m.frames) err.push(`plant의 ${s}가 이상해요: ${JSON.stringify(q)}. [처음 프레임, 끝 프레임]으로 적어 주세요.`);
  if (m.rate !== undefined && !(typeof m.rate === 'number' && m.rate > 0 && m.rate <= 20)) err.push(`rate는 0보다 큰 배속이어야 해요 (${JSON.stringify(m.rate)}).`);
  if (m.react !== undefined) {
    const r = m.react as unknown as Record<string, unknown> | null; if (!r || typeof r !== 'object' || Array.isArray(r)) err.push('react는 { "at": 맞는 프레임, "stop": 히트스톱 초 } 꼴이어야 해요.');
    else {
      for (const k of Object.keys(r)) if (k !== 'at' && k !== 'stop') err.push(`react에 모르는 항목이 있어요: ${k}. 쓸 수 있는 것: at, stop`);
      if (r.at !== undefined && !(typeof r.at === 'number' && r.at >= 0 && r.at <= m.frames)) err.push(`react.at은 0에서 ${m.frames}까지의 프레임이어야 해요 (${JSON.stringify(r.at)}).`);
      if (r.stop !== undefined && r.stop !== true && !(typeof r.stop === 'number' && r.stop >= 0 && r.stop <= 10)) err.push(`react.stop은 히트스톱의 길이(초)이거나, 길이를 모르면 true여야 해요 (${JSON.stringify(r.stop)}).`);
    }
  }
  if (m.limbs !== undefined) { const l = m.limbs as unknown; if (!l || typeof l !== 'object' || Array.isArray(l)) err.push('limbs는 { "arm_L": "move" } 꼴이어야 해요.'); else for (const [k, v] of Object.entries(l)) if (!(LIMBS as readonly string[]).includes(k) || (v !== 'move' && v !== 'still')) err.push(`limbs가 이상해요: ${k} ${JSON.stringify(v)}. ${LIMBS.join(', ')}에 "move"나 "still"을 적어 주세요.`); }
  err.push(...validateAllow(m.allow));
  for (const f of m.face ?? []) if (!Array.isArray(f) || typeof f[1] !== 'string') err.push(`표정이 이상해요: ${JSON.stringify(f)}`);
  (m.voice ?? []).forEach((v, i, a) => { if (!Array.isArray(v) || !(v[0] >= 0 && v[0] <= m.frames) || typeof v[1] !== 'string' || !/^([A-HX]|[ㅁㅂㅍ])$/.test(v[1])) err.push(`voice가 이상해요: ${JSON.stringify(v)}. [프레임, 소리]로 적고, 소리는 A~H, X, ㅁ, ㅂ, ㅍ 가운데 하나예요.`); else if (i && Array.isArray(a[i - 1]) && a[i - 1][0] > v[0]) err.push(`voice는 시간 차례로 적어야 해요: ${JSON.stringify(v)}`); });
  return err;
}

/** limbs에서 두 팔이나 두 다리에 적은 것을 서로 바꾼다. */
const swapLimbs = (m: Motion, k: 'arm' | 'leg'): Pick<Motion, 'limbs'> => { if (!m.limbs) return {}; const { [`${k}_R` as const]: r, [`${k}_L` as const]: l, ...rest } = m.limbs; return { limbs: { ...rest, ...(l ? { [`${k}_R`]: l } : {}), ...(r ? { [`${k}_L`]: r } : {}) } }; };

/** 두 팔과 무기의 앞뒤를 바꾼다 (주로 쓰는 무기를 뒤쪽 손에 쥔 캐릭터용). 다리는 그대로 둔다. */
export function swapArms(m: Motion): Motion {
  const ch: Motion['ch'] = { ...m.ch };
  for (const k of ['arm_#_up', 'arm_#_lo', 'hand_#', 'weapon_#']) {
    const r = k.replace('#', 'R') as Channel, l = k.replace('#', 'L') as Channel;
    const a = m.ch[r], b = m.ch[l];
    if (b) ch[r] = b; else delete ch[r];
    if (a) ch[l] = a; else delete ch[l];
  }
  return { ...m, ch, ...swapLimbs(m, 'arm') };
}

/** 두 다리의 앞뒤를 바꾼다 (옆모습에서는 어느 발이 앞이든 같은 동작이다). */
export function swapLegs(m: Motion): Motion {
  const ch: Motion['ch'] = { ...m.ch };
  for (const k of ['ankle_#.x', 'ankle_#.y', 'foot_#']) {
    const r = k.replace('#', 'R') as Channel, l = k.replace('#', 'L') as Channel;
    const a = m.ch[r], b = m.ch[l];
    if (b) ch[r] = b; else delete ch[r];
    if (a) ch[l] = a; else delete ch[l];
  }
  return { ...m, ch, ...swapLimbs(m, 'leg'), ...(m.knee ? { knee: { ...(m.knee.L ? { R: m.knee.L } : {}), ...(m.knee.R ? { L: m.knee.R } : {}) } } : {}), ...(m.plant ? { plant: { ...(m.plant.L ? { R: m.plant.L } : {}), ...(m.plant.R ? { L: m.plant.R } : {}) } } : {}) };
}

/**
 * 동작 묶음에서 가까운 쪽 발이 앞으로 나와 서 있으면 두 다리를 바꾼다.
 * 3/4 옆모습 그림은 가까운 다리가 뒤쪽(화면 왼쪽)에 붙어 있어서, 그대로 두면 다리를 꼬고 선 것처럼 보인다.
 */
export function uncrossLegs(set: Motion[]): Motion[] {
  const idle = set.find(m => m.name === 'idle'), r = idle?.ch['ankle_R.x']?.[0], l = idle?.ch['ankle_L.x']?.[0];
  // 걷기와 달리기는 두 발이 번갈아 나오니 꼬일 일이 없다. 다리만 바꾸면 같은 쪽 팔과 다리가 함께 나가게 된다.
  return r !== undefined && l !== undefined && r > l ? set.map(m => (m.stride ? m : swapLegs(m))) : set;
}

/** 한 프레임만 크게 튀었다 돌아온 각도를 이웃 사이 값으로 바꾼다 (한 바퀴를 두세 프레임에 돌다가 놓친 자리). */
export function despike(v: number[], limit = 60): number[] {
  const out = v.slice();
  for (let i = 1; i + 1 < out.length; i++) {
    const a = norm(out[i] - out[i - 1]), b = norm(out[i + 1] - out[i]);
    if (a * b < 0 && Math.min(Math.abs(a), Math.abs(b)) > limit) out[i] = out[i - 1] + norm(out[i + 1] - out[i - 1]) / 2;
  }
  return unwrap(out);
}

const rd = (v: number, k: number): number => { const r = Math.round(v * k) / k; return Object.is(r, -0) ? 0 : r; };

/** 파일에 적기 좋게 반올림한다 (각도 0.1도, 길이 다리의 0.0005배). */
export function roundMotion(m: Motion): Motion {
  const ch: Motion['ch'] = {};
  for (const c of CHANNELS) { const v = m.ch[c]; if (v) ch[c] = v.map(q => rd(q, isAngle(c) ? 10 : 2000)); }
  return { ...m, ch, ...(m.knee ? { knee: Object.fromEntries(Object.entries(m.knee).map(([s, v]) => [s, v!.map(q => rd(q, 10))])) } : {}) };
}
