// 밖에서 받은 사람 동작(관절의 3D 자리)을 옆모습 동작으로 옮긴다. 파일 입출력 없음.
import { Channel, Motion, MOTION_FORMAT, SIDES, Side, norm, roundMotion, unwrap } from './format.js';

export type Vec3 = [number, number, number];
/** 파일 형식과 상관없이, 시각을 주면 관절들의 세상 자리를 돌려주는 동작. */
export interface SkeletonClip {
  name: string;
  joints: Array<{ name: string; parent: number }>;
  /** 길이 (초). */
  duration: number;
  /** 원본의 초당 장수 (알 수 없으면 30). */
  fps: number;
  /** 시각 t초의 관절 자리. */
  at(t: number): Vec3[];
  /** 아무 동작도 하지 않은 자세 (보통 두 팔을 벌리고 선 자세). */
  rest: Vec3[];
}

/** 옮기는 데 쓰는 관절의 역할. */
export const ROLES = ['hips', 'neck', 'head', 'head_top', ...['R', 'L'].flatMap(s => ['shoulder', 'elbow', 'wrist', 'index', 'pinky', 'hip', 'knee', 'ankle', 'toe'].map(k => `${k}_${s}`))] as string[];
const NEEDED = ['hips', 'neck', ...['R', 'L'].flatMap(s => ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'].map(k => `${k}_${s}`))];

/** 자주 쓰는 이름들. 숫자와 기호를 뺀 소문자로 견준다. {r}은 r, right이고 앞뒤 어디에 붙어도 된다. */
const ALIAS: Record<string, string[]> = {
  hips: ['hips', 'pelvis', 'hip', 'root'], neck: ['neck'], head: ['head'], head_top: ['headtopend', 'headend', 'headleaf', 'headnub', 'headtop', 'headsite'],
  shoulder: ['arm', 'upperarm', 'uparm', 'shldr'], elbow: ['forearm', 'lowerarm', 'elbow', 'lowarm'], wrist: ['hand', 'wrist'], index: ['handindex', 'index', 'fingersindex'], pinky: ['handpinky', 'pinky', 'fingerspinky', 'handring', 'ring'],
  hip: ['upleg', 'thigh', 'upperleg', 'hipjoint'], knee: ['leg', 'calf', 'lowerleg', 'shin', 'knee', 'lowleg'], ankle: ['foot', 'ankle'], toe: ['toebase', 'ball', 'toes', 'toe', 'balltoe'],
};
const plain = (n: string): string => n.replace(/^.*[:|]/, '').replace(/^(mixamorig|bip001|bip01|def|org|cc_base_|b_)[-_ .]*/i, '').toLowerCase();

/** 관절 이름을 보고 역할을 찾는다. map으로 직접 정할 수 있다 (역할 → 관절 이름). */
export function matchJoints(joints: SkeletonClip['joints'], map: Record<string, string> = {}): { at: Record<string, number>; missing: string[] } {
  const at: Record<string, number> = {};
  for (const [role, name] of Object.entries(map)) { const i = joints.findIndex(j => j.name === name); if (!ROLES.includes(role)) throw new Error(`모르는 관절 역할이에요: ${role}. 쓸 수 있는 것: ${ROLES.join(', ')}`); if (i < 0) throw new Error(`${role}로 정한 관절 ${name}이 파일에 없어요.`); at[role] = i; }
  const split = joints.map(j => {
    let n = plain(j.name), side: Side | null = null;
    // 옆 표시: left/right, 또는 떨어져 있는 l/r (upperarm_r, R_Hand, Hand.L).
    const word = /(left|right)/.exec(n), one = /(?:^|[^a-z])([lr])(?=$|[^a-z])/.exec(n), tail = /^[lr](?=(shldr|forearm|hand|thigh|shin|foot|toe|upperarm|upleg|leg|arm))/.exec(n);
    if (word) { side = word[1] === 'left' ? 'L' : 'R'; n = n.replace(word[1], ''); } else if (one) { side = one[1] === 'l' ? 'L' : 'R'; n = n.slice(0, one.index) + n.slice(one.index + one[0].length); } else if (tail) { side = tail[0] === 'l' ? 'L' : 'R'; n = n.slice(1); }
    return { key: n.replace(/[^a-z]/g, ''), side };
  });
  for (const role of ROLES) {
    if (at[role] !== undefined) continue;
    const m = /^(.*)_([RL])$/.exec(role), side = m ? m[2] : null, names = ALIAS[m ? m[1] : role];
    for (const a of names) { const i = split.findIndex(q => q.key === a && q.side === side); if (i >= 0) { at[role] = i; break; } }
  }
  // 목 관절이 없으면 두 어깨의 부모(가슴)를 쓴다. 머리 끝이 없으면 머리의 자식.
  if (at.neck === undefined && at.shoulder_R !== undefined) { let p = joints[at.shoulder_R].parent; if (p >= 0 && split[p].side) p = joints[p].parent; if (p >= 0) at.neck = p; }
  if (at.head_top === undefined && at.head !== undefined) { const i = joints.findIndex(j => j.parent === at.head); if (i >= 0) at.head_top = i; }
  for (const s of SIDES) if (at[`toe_${s}`] === undefined && at[`ankle_${s}`] !== undefined) { const i = joints.findIndex(j => j.parent === at[`ankle_${s}`]); if (i >= 0) at[`toe_${s}`] = i; }
  return { at, missing: NEEDED.filter(r => at[r] === undefined) };
}

export interface ProjectOptions {
  name?: string; title?: string; source?: string;
  /** 결과의 초당 장수. */
  fps?: number;
  /** 쓸 구간 (초). */
  from?: number; to?: number;
  /** 도는 동작으로 만든다. true면 처음과 가장 비슷한 때를 찾아 잇는다. 없으면 처음과 끝이 같은지 보고 정한다. */
  loop?: boolean;
  map?: Record<string, string>;
  /** 몸을 돌리는 동작: fixed는 정해진 옆에서 보고, follow는 몸을 따라 옆에서 본다. 없으면 많이 돌 때만 follow. */
  turn?: 'fixed' | 'follow';
  /** 때리는 때 (초). auto면 손이 가장 빠른 때. */
  hit?: number | 'auto';
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = (a: Vec3): number => Math.hypot(...a), dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const D = Math.PI / 180;

/** 3D 동작을 옆에서 본 madirig 동작으로. 잰 값과 믿기 어려운 곳은 notes에 적는다. */
export function motionFromSkeleton(c: SkeletonClip, o: ProjectOptions = {}, swapped = false): Motion {
  const { at: J, missing } = matchJoints(c.joints, o.map);
  if (missing.length) throw new Error(`사람 관절을 다 찾지 못했어요. 없는 것: ${missing.join(', ')}. --map으로 {"역할": "관절 이름"}을 알려 주세요. 파일의 관절: ${c.joints.map(j => j.name).slice(0, 80).join(', ')}`);
  const notes: string[] = [], fps = o.fps ?? 30, p = (w: Vec3[], r: string): Vec3 => w[J[r]];
  // 위쪽: 가만히 선 자세에서 골반에서 목으로 가는 쪽과 가장 가까운 축.
  const spine = sub(p(c.rest, 'neck'), p(c.rest, 'hips')), ax = [0, 1, 2].reduce((a, b) => (Math.abs(spine[b]) > Math.abs(spine[a]) ? b : a)), up: Vec3 = [0, 0, 0]; up[ax] = Math.sign(spine[ax]) || 1;
  const flat = (v: Vec3): Vec3 => sub(v, up.map(q => q * dot(v, up)) as Vec3);
  /** 몸이 보는 쪽: 두 고관절과 두 어깨를 잇는 선에 직각. */
  const facing = (w: Vec3[]): Vec3 => { const a = unit(flat(sub(p(w, 'hip_R'), p(w, 'hip_L')))), b = unit(flat(sub(p(w, 'shoulder_R'), p(w, 'shoulder_L')))); return unit(cross(up, [a[0] + b[0] * 0.5, a[1] + b[1] * 0.5, a[2] + b[2] * 0.5])); };

  let from = Math.max(0, o.from ?? 0), to = Math.min(c.duration, o.to ?? c.duration); if (to - from < 2 / fps) throw new Error(`동작이 너무 짧아요 (${(to - from).toFixed(2)}초).`);
  // 녹화의 첫 장이 두 팔을 벌린 기준 자세인 파일이 많다. 첫 장만 뚝 떨어져 있으면 빼고 시작한다.
  const pose = (t: number): number[] => { const w = c.at(t), h = p(w, 'hips'); return NEEDED.flatMap(r => sub(p(w, r), h)); };
  const legLen = SIDES.reduce((s, q) => s + len(sub(p(c.rest, `knee_${q}`), p(c.rest, `hip_${q}`))) + len(sub(p(c.rest, `ankle_${q}`), p(c.rest, `knee_${q}`))), 0) / 2;
  const gap = (a: number[], b: number[]): number => { let m = 0; for (let i = 0; i < a.length; i++) m += (a[i] - b[i]) ** 2; return Math.sqrt(m / (a.length / 3)) / legLen; };
  if (o.from === undefined && c.duration > 6 / fps) {
    const step = 1 / fps, g = [0, 1, 2, 3, 4].map(i => gap(pose(i * step), pose((i + 1) * step))), usual = Math.max(...g.slice(1));
    if (g[0] > 0.08 && g[0] > usual * 5) { from = step; notes.push('첫 장이 다음 장과 뚝 떨어진 기준 자세라 빼고 시작했어요'); }
  }
  let loop = o.loop ?? gap(pose(from), pose(to)) < 0.04;
  if (o.loop) {
    // 걷기처럼 긴 녹화에서 한 바퀴를 찾는다: 자세와 움직임이 다시 같아지는 두 때. 시작을 정해 주지 않으면 시작도 찾는다.
    // 녹화의 첫 장은 두 팔을 벌린 자세인 때가 많아, 처음부터 잇는다고 믿지 않는다.
    const hz = 30, last = Math.min(to, from + 20), N = Math.floor((last - from) * hz), P = Array.from({ length: N + 1 }, (_, i) => pose(from + i / hz));
    let best = Infinity, a = 0, b = N; const starts = o.from === undefined ? N : 0, shift = (i: number): number[] => P[Math.min(N, i + 2)];
    for (let i = 0; i <= starts; i += 2) for (let k = i + Math.round(0.35 * hz); k <= Math.min(N - 1, i + 3 * hz); k++) { const g = gap(P[i], P[k]) + gap(shift(i), shift(k)) + (k - i) / hz * 0.004 + i / hz * 0.001; if (g < best) { best = g; a = i; b = k; } }
    // 끝은 더 촘촘히 다시 맞춘다.
    const t0 = from + a / hz, p0 = P[a]; let end = from + b / hz, near = Infinity;
    for (let t = end - 1 / hz; t <= Math.min(last, end + 1 / hz) + 1e-9; t += 1 / 240) { const g = gap(p0, pose(t)); if (g < near) { near = g; end = t; } }
    from = t0; to = end; const left = near; notes.push(`한 바퀴를 ${from.toFixed(2)}~${to.toFixed(2)}초로 잡았어요 (이음매 차이 다리 길이의 ${(left * 100).toFixed(0)}%)`); if (left > 0.12) notes.push('처음과 끝의 자세가 많이 달라요. --from과 --to로 구간을 직접 정하는 것이 좋아요');
  }
  const frames = Math.max(2, Math.round((to - from) * fps)), n = loop ? frames : frames + 1, W = Array.from({ length: frames + 1 }, (_, f) => c.at(from + (to - from) * f / frames));

  // 앞쪽: 멀리 나아가면 나아가는 쪽, 아니면 몸이 보는 쪽의 평균.
  const go = flat(sub(p(W[frames], 'hips'), p(W[0], 'hips'))), face = W.map(facing), sum = face.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]] as Vec3, [0, 0, 0] as Vec3);
  let fwd = len(sum) > 0.2 * W.length ? unit(sum) : face[0];
  // 가만히 선 자세에서 발끝이 가리키는 쪽. 움직이는 동안에는 뒤로 찬 발끝이 뒤를 향하므로 쓰지 않는다.
  const rf = facing(c.rest), toes = SIDES.reduce((q, k) => q + (J[`toe_${k}`] !== undefined ? dot(flat(sub(p(c.rest, `toe_${k}`), p(c.rest, `ankle_${k}`))), rf) : 0), 0) / legLen;
  // 발끝이 뒤를 보면 왼쪽과 오른쪽 이름이 뒤바뀐 뼈대다. 바꿔서 다시 옮긴다.
  if (toes < -0.03 && !swapped) {
    const map = Object.fromEntries(Object.entries(J).map(([r, i]) => [r.replace(/_([RL])$/, (_, q: string) => (q === 'R' ? '_L' : '_R')), c.joints[i].name])), m = motionFromSkeleton(c, { ...o, map }, true);
    return { ...m, notes: ['발끝이 몸의 앞과 반대를 향해서, 왼쪽과 오른쪽 이름이 뒤바뀐 파일로 보고 바꿔 읽었어요', ...(m.notes ?? [])] };
  }
  if (len(go) > legLen * 0.8 && dot(unit(go), fwd) > 0.5) fwd = unit(go);
  const yaw = face.map(q => Math.atan2(dot(cross(fwd, q), up), dot(q, fwd)) / D), turned = Math.max(...yaw.map(Math.abs)), follow = o.turn ? o.turn === 'follow' : turned > 75;
  if (turned > 45) notes.push(`몸이 옆모습에서 최대 ${Math.round(turned)}도 돌아가요. 옆모습 그림으로는 그대로 보이지 않아 ${follow ? '몸을 따라 옆에서 본 것으로 옮겼어요' : '팔다리가 짧아 보일 수 있어요'}`);
  const sideways = Math.abs(dot(go, cross(fwd, up))) / legLen; if (sideways > 0.8) notes.push('옆걸음이나 뒤돌기가 들어 있어 나아가는 거리가 맞지 않을 수 있어요');

  const smoothDir = face.map((_, f) => { let s: Vec3 = [0, 0, 0]; for (let k = -3; k <= 3; k++) { const q = face[Math.max(0, Math.min(frames, f + k))]; s = [s[0] + q[0], s[1] + q[1], s[2] + q[2]]; } return unit(s); });
  /** 화면에서의 방향 (도). 카메라 쪽으로 뻗어 짧아 보이면 null. */
  const dir = (w: Vec3[], a: string, b: string, F: Vec3): number | null => { const v = sub(p(w, b), p(w, a)), x = dot(v, F), y = -dot(v, up); return Math.hypot(x, y) < len(v) * 0.3 ? null : Math.atan2(y, x) / D; };
  // 선 자세에서도 방향을 모르면: 몸통과 머리는 위, 발은 앞, 팔과 다리는 아래.
  const restDir = (a: string, b: string): number => dir(c.rest, a, b, rf) ?? (a === 'hips' || a === 'head' ? -90 : b.startsWith('toe') ? 0 : 90);
  /** 처음부터 카메라 쪽으로 뻗어 있으면, 나중에 처음 보인 방향. */
  const seenLater = (a: string, b: string): number | null => { for (let f = 0; f < n; f++) { const d = dir(W[f], a, b, follow ? smoothDir[f] : fwd); if (d !== null) return d; } return null; };
  const height = (w: Vec3[], r: string): number => dot(p(w, r), up);
  const low = (r: string): number => { const h = W.map(w => height(w, r)).sort((a, b) => a - b); return h[Math.floor(h.length * 0.05)]; };
  // 디딘 발목의 높이: 가만히 선 자세에서 발목이 발끝보다 높은 만큼을, 동작에서 가장 낮은 자리와 맞춘다.
  const ground = Math.min(low('ankle_R'), low('ankle_L')), stand = SIDES.reduce((s, q) => s + height(c.rest, 'hips') - height(c.rest, `ankle_${q}`), 0) / 2;

  const ch: Partial<Record<Channel, number[]>> = {}, put = (k: Channel, v: number): void => { (ch[k] ??= []).push(v); };
  const travel = dot(go, fwd) / legLen, moves = Math.abs(travel) > (loop ? 0.35 : 0.6);
  const x0 = dot(p(W[0], 'hips'), fwd), keep: Record<string, number> = {};
  // 원래 무릎의 각도: 허벅지와 정강이 사이를 몸의 옆축 둘레로 잰다. 굽히면 +, 앞으로 꺾이면 -.
  const knee: Record<Side, number[]> = { R: [], L: [] };
  let hidden = 0, seen = 0;
  const along = (f: number): number => { if (!moves) return 0; const t = f / frames; return travel * (loop ? t : t * t * (3 - 2 * t)); };
  // 처음에 선 자리: 골반이 두 발의 가운데에 온다고 보고, 고관절 바로 아래를 0으로 한다.
  for (let f = 0; f < n; f++) {
    const w = W[f], F = follow ? smoothDir[f] : fwd, hips = p(w, 'hips'), hx = (dot(hips, fwd) - x0) / legLen - along(f), wrap = loop ? (dot(p(W[frames], 'hips'), fwd) - x0) / legLen - along(frames) : 0;
    put('hip.x', hx - wrap * f / frames); put('hip.y', -(dot(hips, up) - ground - stand) / legLen);
    const ang = (a: string, b: string): number => { const k = `${a}>${b}`, d = dir(w, a, b, F); seen++; if (d === null) hidden++; const v = d ?? keep[k] ?? seenLater(a, b) ?? restDir(a, b); keep[k] = v; return v; };
    const lean = norm(ang('hips', 'neck') - restDir('hips', 'neck')), big = Math.min(1, Math.max(0, (Math.abs(lean) - 25) / 45));
    put('chest', lean); put('hip', lean * (0.4 + 0.6 * big));
    const nod = J.head_top !== undefined && J.head !== undefined ? norm(ang('head', 'head_top') - restDir('head', 'head_top')) : lean; put('head', lean * 0.4 + norm(nod - lean * 0.4) * 0.6);
    for (const s of SIDES) {
      put(`arm_${s}_up`, ang(`shoulder_${s}`, `elbow_${s}`)); put(`arm_${s}_lo`, ang(`elbow_${s}`, `wrist_${s}`)); put(`hand_${s}`, 0);
      // 쥔 무기는 새끼손가락 쪽에서 집게손가락 쪽으로 뻗는다.
      if (J[`index_${s}`] !== undefined && J[`pinky_${s}`] !== undefined && J[`index_${s}`] !== J[`pinky_${s}`]) put(`weapon_${s}`, ang(`pinky_${s}`, `index_${s}`));
      const t = unit(sub(p(w, `knee_${s}`), p(w, `hip_${s}`))), c2 = unit(sub(p(w, `ankle_${s}`), p(w, `knee_${s}`))), ax = cross(t, c2), bend = Math.atan2(len(ax), dot(t, c2)) / D; knee[s].push(bend < 0.5 ? 0 : bend * dot(unit(ax), cross(up, face[f])));
      const a = p(w, `ankle_${s}`); put(`ankle_${s}.x`, dot(sub(a, hips), F) / legLen + hx - wrap * f / frames); put(`ankle_${s}.y`, -(dot(a, up) - ground) / legLen);
      put(`foot_${s}`, J[`toe_${s}`] !== undefined ? norm(ang(`ankle_${s}`, `toe_${s}`) - restDir(`ankle_${s}`, `toe_${s}`)) : 0);
    }
  }
  for (const [k, v] of Object.entries(ch) as Array<[Channel, number[]]>) {
    if (!k.includes('.')) { const u = unwrap(v), d = norm(u[0]) - u[0]; ch[k] = u.map(q => q + d); }
    // 도는 동작의 이음매: 남은 차이를 한 바퀴에 고르게 나눈다.
    if (loop && n > 3) { const q = ch[k]!, step = q[n - 1] - q[n - 2], e = (k.includes('.') ? q[0] - q[n - 1] : norm(q[0] - q[n - 1])) - step; if (!k.includes('.') || k === 'hip.y') ch[k] = q.map((x, f) => x - (-e) * f / n); }
  }
  if (hidden / Math.max(1, seen) > 0.08) notes.push(`팔다리가 화면 쪽으로 뻗어 방향을 알기 어려운 때가 ${Math.round(100 * hidden / seen)}% 있어 앞뒤 자세로 이었어요`);

  // 제자리에서 걷는 동작(게임용 클립)은 디딘 발이 뒤로 가는 빠르기로 나아가는 거리를 구한다.
  let stride = loop && moves && travel > 0 ? travel : 0;
  if (loop && !stride) {
    // 프레임마다 더 낮은 쪽이 디딘 발이다.
    const X = (q: Side, f: number): number => ch[`ankle_${q}.x`]![f % n], Y = (q: Side, f: number): number => ch[`ankle_${q}.y`]![f % n], back: number[] = [];
    for (let f = 0; f < n; f++) { const s: Side = Y('R', f) >= Y('L', f) ? 'R' : 'L', q: Side = Y('R', f + 1) >= Y('L', f + 1) ? 'R' : 'L'; if (s === q) back.push(X(s, f) - X(s, f + 1)); }
    back.sort((p1, p2) => p1 - p2); const mid = back[Math.floor(back.length / 2)] ?? 0;
    // 디딘 발이 대부분 뒤로 가고, 발이 앞뒤로 넉넉히 움직일 때만 걷기로 본다.
    const reach = Math.max(...SIDES.map(q => Math.max(...ch[`ankle_${q}.x`]!) - Math.min(...ch[`ankle_${q}.x`]!)));
    if (mid > 0.004 && reach > 0.3 && back.filter(v => v > 0).length > back.length * 0.75) { stride = mid * n; notes.push('제자리에서 걷는 동작이라, 디딘 발이 뒤로 가는 빠르기로 나아가는 거리를 구했어요'); }
  }
  const events: Motion['events'] = [];
  const speedAt = (f: number): number => Math.max(...SIDES.map(s => (f ? len(sub(sub(p(W[f], `wrist_${s}`), p(W[f], 'hips')), sub(p(W[f - 1], `wrist_${s}`), p(W[f - 1], 'hips')))) : 0)));
  if (o.hit !== undefined && !loop) { let h = 0; if (o.hit === 'auto') { let b = 0; for (let f = 1; f < n; f++) { const v = speedAt(f); if (v > b) { b = v; h = f; } } notes.push(`손이 가장 빠른 ${(h / fps).toFixed(2)}초를 때리는 때로 어림했어요`); } else h = Math.round((o.hit - from) * fps); events.push({ f: Math.max(0, Math.min(frames, h)), name: 'hit' }); }
  const name = o.name ?? (c.name.replace(/[^\w가-힣-]+/g, '_').replace(/^_+|_+$/g, '') || 'motion');
  return roundMotion({
    format: MOTION_FORMAT, name, ...(o.title ? { title: o.title } : {}), fps, frames, loop, ...(stride ? { stride: Math.round(stride * 1000) / 1000 } : {}), ...(!loop && moves ? { travel: Math.round(travel * 1000) / 1000, path: Array.from({ length: frames + 1 }, (_, f) => Math.round(along(f) * 1000) / 1000) } : {}),
    ...(events.length ? { events } : {}), ch, knee, ...(o.source ? { source: o.source } : {}), ...(notes.length ? { notes } : {}),
  });
}
