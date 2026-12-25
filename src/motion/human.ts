// 사람 관절의 각도. 곧게 편 자세를 0도로 하고, 뼈가 화면에서 가리키는 방향에서 구한다. 파일 입출력 없음.
import { RigPlayer, Mat, normDeg } from '../player/rig.js';
import { SIDES, Side } from './format.js';

/** 몸의 방향을 정하는 뼈들. 값은 기본 자세에서 화면 기준으로 더 돈 각도(도). */
export const BODY_BONES = ['hip', 'chest', 'head', ...SIDES.flatMap(s => [`arm_${s}_up`, `arm_${s}_lo`, `hand_${s}`, `leg_${s}_up`, `leg_${s}_lo`, `foot_${s}`])];
export type Turns = Record<string, number>;

/** 관절 각도 하나. 부호가 +면 사람이 굽히는 쪽(팔꿈치는 앞, 무릎은 뒤, 고관절과 어깨는 앞으로 들기, 발목은 발등 쪽, 목과 몸통은 앞). */
export type JointKey = 'elbow' | 'knee' | 'hip' | 'shoulder' | 'ankle' | 'wrist' | 'neck' | 'trunk';
export type JointAngles = Record<string, number>;
export const JOINT_NAMES: Record<JointKey, string> = { elbow: '팔꿈치', knee: '무릎', hip: '고관절', shoulder: '어깨', ankle: '발목', wrist: '손목', neck: '목', trunk: '몸통' };
export const jointLabel = (k: string): string => { const [j, s] = k.split('_') as [JointKey, Side | undefined]; return `${s ? (s === 'R' ? '오른쪽 ' : '왼쪽 ') : ''}${JOINT_NAMES[j]}`; };

const D = Math.PI / 180;

/** 기본 자세에서 팔다리의 마디가 가리키는 방향 (관절점과 관절점을 이은 선, 도). */
export function limbDirections(player: RigPlayer): Record<string, number> {
  const at = (b: string): [number, number] | null => (player.index.has(b) ? player.bonePoint(b, player.restWorld) : null), out: Record<string, number> = {};
  const put = (name: string, a: string, b: string): void => { const p = at(a), q = at(b); if (p && q) out[name] = Math.atan2(q[1] - p[1], q[0] - p[0]) / D; };
  for (const s of SIDES) { put(`arm_${s}_up`, `arm_${s}_up`, `arm_${s}_lo`); put(`arm_${s}_lo`, `arm_${s}_lo`, `hand_${s}`); put(`leg_${s}_up`, `leg_${s}_up`, `leg_${s}_lo`); put(`leg_${s}_lo`, `leg_${s}_lo`, `foot_${s}`); }
  return out;
}

/** 그 자세에서 뼈마다 기본 자세보다 더 돈 각도 (화면 기준). */
export function turnsOf(player: RigPlayer, world: Mat[]): Turns {
  const out: Turns = {};
  for (const b of BODY_BONES) { const i = player.index.get(b); if (i !== undefined) out[b] = normDeg(Math.atan2(world[i][1], world[i][0]) / D - player.restAngle[i]); }
  return out;
}

/** 돈 각도에서 관절 각도를 구한다. dirs는 limbDirections의 값. 발바닥은 기본 자세에서 바닥과 나란하다고 본다. */
export function jointAngles(dirs: Record<string, number>, t: Turns): JointAngles {
  const out: JointAngles = {}, dir = (b: string): number | null => (dirs[b] === undefined || t[b] === undefined ? null : dirs[b] + t[b]);
  const hip = t.hip ?? 0, chest = t.chest ?? hip;
  out.trunk = normDeg(chest - hip); if (t.head !== undefined) out.neck = normDeg(t.head - chest);
  for (const s of SIDES) {
    const up = dir(`arm_${s}_up`), lo = dir(`arm_${s}_lo`), th = dir(`leg_${s}_up`), sh = dir(`leg_${s}_lo`);
    // 캐릭터는 오른쪽을 본다: 아래가 90도, 앞이 0도, 뒤가 180도.
    if (up !== null) { const v = normDeg(90 + chest - up); out[`shoulder_${s}`] = v < -120 ? v + 360 : v; }
    if (up !== null && lo !== null) out[`elbow_${s}`] = normDeg(up - lo);
    if (t[`hand_${s}`] !== undefined && t[`arm_${s}_lo`] !== undefined) out[`wrist_${s}`] = normDeg(t[`hand_${s}`] - t[`arm_${s}_lo`]);
    if (th !== null) out[`hip_${s}`] = normDeg(90 + hip - th);
    if (th !== null && sh !== null) out[`knee_${s}`] = normDeg(sh - th);
    if (sh !== null && t[`foot_${s}`] !== undefined) out[`ankle_${s}`] = normDeg(sh - 90 - t[`foot_${s}`]);
  }
  return out;
}

/** 프레임마다의 관절 각도. 어깨는 팔을 한 바퀴 돌릴 수 있어서 앞 프레임에서 이어서 잰다. */
export function jointTrack(dirs: Record<string, number>, turns: Turns[]): JointAngles[] {
  const out: JointAngles[] = [];
  for (const t of turns) { const a = jointAngles(dirs, t), p = out[out.length - 1]; if (p) for (const s of SIDES) { const k = `shoulder_${s}`; if (a[k] !== undefined && p[k] !== undefined) a[k] = p[k] + normDeg(a[k] - p[k]); } out.push(a); }
  return out;
}
