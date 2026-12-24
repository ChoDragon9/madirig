// 미리보기에 쓰는 동작. 리그의 뼈 이름과 가동 범위만 보고 만든다 (의존성 없음).
import { Rig, RigPlayer, Pose } from './rig.js';

export interface Clip {
  name: string;
  /** 사람이 읽는 이름. */
  title: string;
  frames: Pose[];
  /** 프레임 사이 시간 (ms). */
  delay: number;
}

const ease = (t: number): number => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, t)));
const has = (rig: Rig, bone: string): boolean => rig.bones.some(b => b.name === bone);

function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const rot: Record<string, number> = {};
  for (const k of new Set([...Object.keys(a.rot ?? {}), ...Object.keys(b.rot ?? {})])) rot[k] = (a.rot?.[k] ?? 0) * (1 - t) + (b.rot?.[k] ?? 0) * t;
  const move: Record<string, [number, number]> = {};
  for (const k of new Set([...Object.keys(a.move ?? {}), ...Object.keys(b.move ?? {})])) {
    const p = a.move?.[k] ?? [0, 0], q = b.move?.[k] ?? [0, 0];
    move[k] = [p[0] * (1 - t) + q[0] * t, p[1] * (1 - t) + q[1] * t];
  }
  return { rot, move };
}

/** 열쇠 자세들 사이를 부드럽게 잇는다. 마지막에서 처음으로 돌아온다. */
function through(keys: Pose[], perKey: number): Pose[] {
  const out: Pose[] = [];
  for (let k = 0; k < keys.length; k++) {
    const a = keys[k], b = keys[(k + 1) % keys.length];
    for (let i = 0; i < perKey; i++) out.push(lerpPose(a, b, ease(i / perKey)));
  }
  return out;
}

/** 리그에 있는 뼈만 남긴다. 범위를 넘는 값은 범위 안으로 자른다. */
function clean(rig: Rig, pose: Pose): Pose {
  const rot: Record<string, number> = {};
  for (const [k, v] of Object.entries(pose.rot ?? {})) {
    if (!has(rig, k)) continue;
    const lim = rig.limits[k];
    rot[k] = lim ? Math.max(lim[0], Math.min(lim[1], v)) : v;
  }
  const move: Record<string, [number, number]> = {};
  for (const [k, v] of Object.entries(pose.move ?? {})) if (has(rig, k)) move[k] = v;
  return { rot, move, ik: pose.ik };
}

/** 관절을 하나씩 가동 범위 끝까지 돌려 본다. */
export function romClip(rig: Rig, scale = 0.75): Clip {
  const order = ['head', 'chest', 'arm_R_up', 'arm_R_lo', 'hand_R', 'arm_L_up', 'arm_L_lo', 'hand_L', 'leg_R_up', 'leg_R_lo', 'foot_R', 'leg_L_up', 'leg_L_lo', 'foot_L'];
  const checkRange: Record<string, [number, number]> = {
    head: [-18, 18], chest: [-10, 16], arm_R_up: [-100, 45], arm_L_up: [-100, 45], arm_R_lo: [-110, 0], arm_L_lo: [-110, 0],
    hand_R: [-35, 35], hand_L: [-35, 35], leg_R_up: [-60, 35], leg_L_up: [-60, 35], leg_R_lo: [0, 100], leg_L_lo: [0, 100], foot_R: [-25, 25], foot_L: [-25, 25],
  };
  const frames: Pose[] = [];
  for (const bone of order) {
    if (!has(rig, bone)) continue;
    const [lo, hi] = checkRange[bone] ?? rig.limits[bone] ?? [-20, 20];
    const keys: Pose[] = [{}, { rot: { [bone]: lo * scale } }, {}, { rot: { [bone]: hi * scale } }].filter((k, i) => i % 2 === 0 || Math.abs(Object.values(k.rot!)[0]) > 1);
    frames.push(...through(keys, 5));
  }
  return { name: 'rom', title: '관절별 가동 범위', frames: frames.map(f => clean(rig, f)), delay: 70 };
}

/** 숨쉬는 대기 자세. */
export function idleClip(rig: Rig): Clip {
  const h = rig.bounds.y1 - rig.bounds.y0;
  const a: Pose = { rot: { chest: -1.5, head: 1, arm_R_up: 2, arm_L_up: -2, arm_R_lo: -4, arm_L_lo: -4 }, move: { hip: [0, 0] } };
  const b: Pose = { rot: { chest: 1.5, head: -1.5, arm_R_up: -3, arm_L_up: 3, arm_R_lo: -9, arm_L_lo: -9 }, move: { chest: [h * 0.006, 0] } };
  return { name: 'idle', title: '숨쉬는 대기', frames: through([a, b], 9).map(f => clean(rig, f)), delay: 80 };
}

/** 팔 들기와 숙이기. */
export function reachClip(rig: Rig): Clip {
  const keys: Pose[] = [
    {},
    { rot: { arm_R_up: -95, arm_R_lo: -35, hand_R: -10, arm_L_up: 25, arm_L_lo: -20, chest: -4, head: -8 } },
    { rot: { arm_R_up: -150, arm_R_lo: -20, arm_L_up: -130, arm_L_lo: -25, chest: -6, head: -12 } },
    {},
    { rot: { chest: 20, head: 14, arm_R_up: -25, arm_L_up: -20, arm_R_lo: -25, arm_L_lo: -25, leg_R_up: -8, leg_L_up: -8, leg_R_lo: 14, leg_L_lo: 14 } },
  ];
  return { name: 'reach', title: '팔 들기와 숙이기', frames: through(keys, 8).map(f => clean(rig, f)), delay: 70 };
}

/** 걷기 한 주기. 다리는 IK로 발목 목표를 따라간다. */
export function walkClip(rig: Rig, player: RigPlayer, n = 20): Clip {
  const rest = player.restWorld;
  const frames: Pose[] = [];
  const legs = (['R', 'L'] as const).filter(s => has(rig, `leg_${s}_up`) && has(rig, `foot_${s}`));
  const info = legs.map(s => {
    const hip = player.bonePoint(`leg_${s}_up`, rest), ankle = player.bonePoint(`foot_${s}`, rest);
    const len = Math.hypot(ankle[0] - hip[0], ankle[1] - hip[1]);
    return { s, hip, ankle, len };
  });
  for (let i = 0; i < n; i++) {
    const ph = i / n;
    const bob = Math.abs(Math.sin(ph * Math.PI * 2));
    const pose: Pose = { rot: { chest: 3 + 1.5 * Math.sin(ph * Math.PI * 4), head: -2 }, move: {}, ik: {} };
    const avgLen = info.reduce((a, l) => a + l.len, 0) / Math.max(1, info.length);
    pose.move!.hip = [0, 0];
    pose.move!.root = [0, avgLen * 0.035 * (1 - bob) + avgLen * 0.03];
    info.forEach((l, k) => {
      const p = (ph + (k === 0 ? 0 : 0.5)) * Math.PI * 2;
      const stride = l.len * 0.3, lift = l.len * 0.16;
      // 발이 땅에 있는 동안은 뒤로 밀리고, 뜬 동안은 앞으로 간다.
      const x = l.ankle[0] + stride * Math.cos(p);
      const y = l.ankle[1] - lift * Math.max(0, Math.sin(p)) - l.len * 0.012;
      pose.ik![`leg_${l.s}`] = [x, y];
      // 뜬 발은 발끝을 조금 내린다.
      pose.rot![`foot_${l.s}`] = 12 * Math.max(0, Math.sin(p));
      const arm = l.s === 'R' ? 'L' : 'R';
      pose.rot![`arm_${arm}_up`] = -22 * Math.cos(p) + 4;
      pose.rot![`arm_${arm}_lo`] = -18 - 10 * Math.cos(p);
    });
    frames.push(pose);
  }
  // 발은 다리가 돌아간 만큼 되돌려 바닥과 나란하게 둔다.
  const out = frames.map(f => {
    const solved = player.solveIK(f);
    const rot = { ...(solved.rot ?? {}) };
    for (const l of info) rot[`foot_${l.s}`] = (rot[`foot_${l.s}`] ?? 0) - (rot[`leg_${l.s}_up`] ?? 0) - (rot[`leg_${l.s}_lo`] ?? 0);
    return clean(rig, { rot, move: f.move });
  });
  return { name: 'walk', title: '걷기 한 주기', frames: out, delay: 60 };
}

export function previewClips(rig: Rig, player: RigPlayer): Clip[] {
  return [romClip(rig), idleClip(rig), reachClip(rig), walkClip(rig, player)];
}

/** 정지 자세 표에 쓰는 대표 자세. */
export function keyPoses(rig: Rig, player: RigPlayer): Array<{ title: string; pose: Pose }> {
  const walk = walkClip(rig, player, 8);
  const c = (p: Pose): Pose => clean(rig, p);
  return [
    { title: 'REST', pose: {} },
    { title: 'ARM UP', pose: c({ rot: { arm_R_up: -150, arm_R_lo: -20, arm_L_up: -130, arm_L_lo: -25, head: -10 } }) },
    { title: 'ELBOW', pose: c({ rot: { arm_R_up: -50, arm_R_lo: -100, arm_L_up: 30, arm_L_lo: -90, hand_R: 20 } }) },
    { title: 'BOW', pose: c({ rot: { chest: 20, head: 14, arm_R_up: -25, arm_L_up: -20, leg_R_lo: 14, leg_L_lo: 14, leg_R_up: -8, leg_L_up: -8 } }) },
    { title: 'KNEE', pose: c({ rot: { leg_R_up: -70, leg_R_lo: 100, foot_R: 15, arm_R_up: 20, arm_L_up: -30 } }) },
    { title: 'WALK', pose: walk.frames[0] },
  ];
}
