// 네발 동물(옆모습) 동작 하나를 적은 자료의 형식과 살피기. 파일 입출력 없음. 자세한 설명은 docs/QUAD.md.
//
// madirig는 아직 네발 동물을 리깅하지 못한다. 그래서 검사할 자리는 사람이나 다른 도구가 이 형식으로 적어 넣는다.
import { nearName } from '../motion/setup.js';

export const QUAD_FORMAT = 'madirig-quad-1';
export const SPECIES = ['dog', 'cat', 'horse', 'other'] as const;
export type Species = (typeof SPECIES)[number];
export const SPECIES_KO: Record<Species, string> = { dog: '개', cat: '고양이', horse: '말', other: '종류를 모르는 동물' };
/** 기준이 있는 걸음. 다른 이름도 받지만 묻기로 넘긴다. */
export const GAITS = ['walk', 'trot', 'pace', 'canter', 'gallop', 'bound', 'half_bound', 'backward_walk'] as const;
export type Gait = (typeof GAITS)[number];
export const GAIT_KO: Record<Gait, string> = { walk: '평보', trot: '속보', pace: '측대보', canter: '구보', gallop: '습보', bound: '폴짝 뛰기', half_bound: '반 폴짝 뛰기', backward_walk: '뒤로 걷기' };
/** 땅을 딛는 곳: 발가락, 발굽, 발바닥. */
export const STANCES = ['toe', 'hoof', 'sole'] as const;
export type Stance = (typeof STANCES)[number];

export type LegName = 'near_fore' | 'far_fore' | 'near_hind' | 'far_hind';
export const LEGS: readonly LegName[] = ['near_hind', 'near_fore', 'far_hind', 'far_fore'];
export const LEG_KO: Record<LegName, string> = { near_fore: '앞쪽 앞다리', far_fore: '먼 쪽 앞다리', near_hind: '앞쪽 뒷다리', far_hind: '먼 쪽 뒷다리' };
export const isFore = (l: LegName): boolean => l.endsWith('fore');

export type Point = [number, number];
/** 프레임마다 한 점. */
export type Track = Point[];
export const FORE_JOINTS = ['scapula', 'shoulder', 'elbow', 'carpus', 'fetlock'] as const;
export const HIND_JOINTS = ['pelvis', 'hip', 'knee', 'hock', 'fetlock'] as const;
export type JointName = (typeof FORE_JOINTS)[number] | (typeof HIND_JOINTS)[number];

export interface QuadLeg {
  /** 관절마다 프레임별 자리. 위에서 아래로 이어진다. */
  joints: Partial<Record<JointName, Track>>;
  /** 발(발가락이나 발굽)에서 가장 낮은 점의 프레임별 자리. */
  foot: Track;
  /** 땅에 닿은 프레임. 적으면 이것이 정의다. */
  contact?: boolean[];
  /** 이 다리를 그리는 파츠 이름. */
  parts?: string[];
  /** 몸통의 앞에 그리는지 뒤에 그리는지. */
  layer?: 'front' | 'behind';
}
export interface QuadMotion {
  format: typeof QUAD_FORMAT;
  name: string;
  species: Species;
  gait: string;
  fps: number;
  frames: number;
  loop: boolean;
  facing: 'right' | 'left';
  /** 땅의 y. y는 아래로 +. */
  ground: number;
  /** 동물의 키 (자리와 같은 단위). */
  body_height: number;
  legs: Partial<Record<LegName, QuadLeg>>;
  stance?: Stance;
  /** 관절 없이 통짜로 그린 다리. */
  jointless?: boolean;
  /** 일부러 세 발로 그린 동물. */
  three_legged?: boolean;
  /** 몸이 나아가는 빠르기 (자리의 단위/초). 자리는 제자리걸음으로 적는다. */
  speed?: number;
  /** 실제 크기: 빠르기(m/초)와 엉덩이 높이(m). */
  metres?: { speed: number; hip_height: number };
  head?: Track;
  back?: { withers: Track; mid: Track; croup: Track };
}

const MAX_FRAMES = 2000;
const TOP = ['format', 'name', 'species', 'gait', 'fps', 'frames', 'loop', 'facing', 'ground', 'body_height', 'legs', 'stance', 'jointless', 'three_legged', 'speed', 'metres', 'head', 'back'];
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 잘못된 곳을 모두 적어 돌려준다. 비어 있으면 QuadMotion으로 쓸 수 있다. 다리가 모자라는 것은 형식이 아니라 네1에서 본다. */
export function validateQuad(x: unknown): string[] {
  if (!isObj(x)) return ['네발 동작 파일은 {"format": "madirig-quad-1", ...} 같은 객체여야 해요.'];
  const err: string[] = [];
  const known = (o: Obj, names: readonly string[], where: string): void => { for (const k of Object.keys(o)) if (!names.includes(k)) { const n = nearName(k, names); err.push(`${where}에 모르는 칸이 있어요: ${k}.${n ? ` 혹시 ${n}인가요?` : ''} 쓸 수 있는 것: ${names.join(', ')}`); } };
  const oneOf = (v: unknown, names: readonly string[], where: string): void => { if (typeof v !== 'string' || !names.includes(v)) err.push(`${where}에는 ${names.join(', ')} 가운데 하나를 적어 주세요 (받은 값: ${JSON.stringify(v) ?? '없음'}).`); };
  const positive = (v: unknown, where: string, max = 1e9): void => { if (!isNum(v) || v <= 0 || v > max) err.push(`${where}에는 0보다 크고 ${max} 이하인 숫자를 적어 주세요 (받은 값: ${JSON.stringify(v) ?? '없음'}).`); };
  const bool = (v: unknown, where: string): void => { if (typeof v !== 'boolean') err.push(`${where}에는 true나 false를 적어 주세요.`); };
  known(x, TOP, '맨 위');
  if (x.format !== QUAD_FORMAT) err.push(`format은 "${QUAD_FORMAT}"이어야 해요.`);
  for (const k of ['name', 'gait']) if (typeof x[k] !== 'string' || !(x[k] as string).trim()) err.push(`${k}에 이름을 적어 주세요.`);
  oneOf(x.species, SPECIES, 'species'); oneOf(x.facing, ['right', 'left'], 'facing');
  positive(x.fps, 'fps', 240); positive(x.body_height, 'body_height');
  if (!isNum(x.ground)) err.push('ground에 땅의 y를 숫자로 적어 주세요.');
  bool(x.loop, 'loop');
  for (const k of ['jointless', 'three_legged']) if (x[k] !== undefined) bool(x[k], k);
  if (x.stance !== undefined) oneOf(x.stance, STANCES, 'stance');
  if (x.speed !== undefined) positive(x.speed, 'speed');
  const n = x.frames, ok = isNum(n) && Number.isInteger(n) && n >= 2 && n <= MAX_FRAMES;
  if (!ok) err.push(`frames에는 2에서 ${MAX_FRAMES} 사이의 정수를 적어 주세요.`);
  const track = (v: unknown, where: string): v is Track => {
    if (!Array.isArray(v)) { err.push(`${where}에 프레임마다 [x, y]를 적은 목록을 주세요.`); return false; }
    if (ok && v.length !== n) { err.push(`${where}의 프레임 수(${v.length})가 frames(${String(n)})와 달라요.`); return false; }
    const bad = v.findIndex(p => !Array.isArray(p) || p.length !== 2 || !isNum(p[0]) || !isNum(p[1]));
    if (bad >= 0) { err.push(`${where}의 ${bad}프레임이 [x, y] 숫자 두 개가 아니에요.`); return false; }
    return true;
  };
  if (x.metres !== undefined) {
    if (!isObj(x.metres)) err.push('metres에는 {"speed": m/초, "hip_height": m}를 적어 주세요.');
    else { known(x.metres, ['speed', 'hip_height'], 'metres'); positive(x.metres.speed, 'metres.speed'); positive(x.metres.hip_height, 'metres.hip_height'); }
  }
  if (x.head !== undefined) track(x.head, 'head');
  if (x.back !== undefined) {
    if (!isObj(x.back)) err.push('back에는 withers, mid, croup의 자리를 적어 주세요.');
    else { known(x.back, ['withers', 'mid', 'croup'], 'back'); for (const k of ['withers', 'mid', 'croup']) track(x.back[k], `back.${k}`); }
  }
  if (!isObj(x.legs)) { err.push(`legs에 다리를 적어 주세요: ${LEGS.join(', ')}`); return err; }
  known(x.legs, LEGS, 'legs');
  if (!LEGS.some(l => (x.legs as Obj)[l] !== undefined)) err.push('legs에 다리가 하나도 없어요.');
  const tracks: Track[] = [];
  for (const l of LEGS) {
    const leg = x.legs[l]; if (leg === undefined) continue;
    const at = `legs.${l}`;
    if (!isObj(leg)) { err.push(`${at}에 {"joints": ..., "foot": ...}를 적어 주세요.`); continue; }
    known(leg, ['joints', 'foot', 'contact', 'parts', 'layer'], at);
    const foot = track(leg.foot, `${at}.foot`) ? leg.foot : null; if (foot) tracks.push(foot);
    if (leg.contact !== undefined && (!Array.isArray(leg.contact) || (ok && leg.contact.length !== n) || leg.contact.some(c => typeof c !== 'boolean'))) err.push(`${at}.contact에는 프레임마다 true나 false를 하나씩 적어 주세요.`);
    if (leg.parts !== undefined && (!Array.isArray(leg.parts) || !leg.parts.length || leg.parts.some(p => typeof p !== 'string' || !p.trim()))) err.push(`${at}.parts에는 파츠 이름의 목록을 적어 주세요.`);
    if (leg.layer !== undefined) oneOf(leg.layer, ['front', 'behind'], `${at}.layer`);
    if (!isObj(leg.joints)) { err.push(`${at}.joints에 관절의 자리를 적어 주세요. 통짜 다리면 빈 객체 {}를 적고 jointless를 true로 해 주세요.`); continue; }
    const names: readonly string[] = isFore(l) ? FORE_JOINTS : HIND_JOINTS; known(leg.joints, names, `${at}.joints`);
    const chain: Array<[string, Track]> = [];
    for (const j of names) { const t = leg.joints[j]; if (t !== undefined && track(t, `${at}.joints.${j}`)) chain.push([j, t]); }
    if (foot) chain.push(['foot', foot]);
    tracks.push(...chain.map(c => c[1]));
    for (let i = 1; i < chain.length; i++) {
      const k = chain[i][1].findIndex((p, f) => { const q = chain[i - 1][1][f]; return q && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9; });
      if (k >= 0) err.push(`${at}의 ${chain[i - 1][0]}와 ${chain[i][0]}가 ${k}프레임에서 같은 자리예요. 뼈의 길이가 0이면 각도를 잴 수 없어요.`);
    }
  }
  // 되풀이하는 동작의 끝에 첫 프레임을 한 번 더 넣으면 한 주기의 길이가 틀어진다.
  const same = (a: Point, b: Point): boolean => a[0] === b[0] && a[1] === b[1];
  if (!err.length && x.loop === true && (n as number) > 2 && tracks.every(t => same(t[0], t[t.length - 1])) && tracks.some(t => t.some(p => !same(p, t[0])))) err.push('되풀이하는 동작의 마지막 프레임이 첫 프레임과 똑같아요. 이음매가 겹치지 않게 마지막 프레임을 빼 주세요.');
  return err;
}
