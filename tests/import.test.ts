// 밖에서 받은 동작 읽기: BVH와 glTF를 코드로 만들어 읽고, 옆모습 동작으로 옮긴다. 실제 동작 자료는 저장소에 넣지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseBvh } from '../src/motion/bvh.js';
import { parseGltf } from '../src/motion/gltf.js';
import { matchJoints, motionFromSkeleton, SkeletonClip, Vec3 } from '../src/motion/skeleton.js';
import { Motion, validateMotion } from '../src/motion/format.js';
import { dressed } from './helpers/rigged.js';
import { packCharacter } from '../src/motion/pack.js';
import { Character } from '../src/player/actor.js';
import { checkClip, checkContext } from '../src/motion/check.js';
import { quiet } from './helpers/rigged.js';
import { main } from '../src/cli/main.js';

const near = (a: number, b: number, e: number, what = ''): void => assert.ok(Math.abs(a - b) <= e, `${what} ${a}와 ${b}가 ${e}보다 더 다르다`);
const D = Math.PI / 180;
type Swing = Partial<Record<'legR' | 'legL' | 'kneeR' | 'kneeL' | 'armR' | 'armL' | 'elbowR' | 'spine' | 'yaw', number>>;
/** 앞(+Z)을 보고 선 사람 뼈대의 BVH. 팔은 옆으로 벌린 자세가 기본이고, 각도는 X축(앞뒤로 흔드는 쪽) 회전이다. */
function makeBvh(frames: Array<{ x?: number; z?: number; y?: number; s?: Swing }>, dt = 1 / 30, names: (n: string) => string = n => n): string {
  const C = 'CHANNELS 3 Zrotation Xrotation Yrotation', arm = (S: 'Left' | 'Right', k: number): string => `JOINT ${names(S + 'Arm')} { OFFSET ${k * 18} 45 0 ${C} JOINT ${names(S + 'ForeArm')} { OFFSET 0 -28 0 ${C} JOINT ${names(S + 'Hand')} { OFFSET 0 -26 0 ${C} End Site { OFFSET 0 -8 0 } } } }`;
  const leg = (S: 'Left' | 'Right', k: number): string => `JOINT ${names(S + 'UpLeg')} { OFFSET ${k * 9} 0 0 ${C} JOINT ${names(S + 'Leg')} { OFFSET 0 -42 0 ${C} JOINT ${names(S + 'Foot')} { OFFSET 0 -42 0 ${C} JOINT ${names(S + 'ToeBase')} { OFFSET 0 -6 14 ${C} End Site { OFFSET 0 0 4 } } } } }`;
  // 캐릭터가 +Z를 볼 때 오른쪽은 -X.
  const h = `HIERARCHY ROOT ${names('Hips')} { OFFSET 0 0 0 CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation JOINT ${names('Neck')} { OFFSET 0 50 0 ${C} JOINT ${names('Head')} { OFFSET 0 8 0 ${C} End Site { OFFSET 0 18 0 } } } ${arm('Left', 1)} ${arm('Right', -1)} ${leg('Left', 1)} ${leg('Right', -1)} }`;
  const rows = frames.map(({ x = 0, y = 90, z = 0, s = {} }) => {
    const r = (a = 0): string => `0 ${-a} 0`; // X축으로 -a도: 늘어뜨린 팔다리가 앞(+Z)으로 a도
    return [`${x} ${y} ${z} 0 ${s.spine ?? 0} ${s.yaw ?? 0}`, r(), r(), r(s.armL), r(), r(), r(s.armR), r(s.elbowR), r(), r(s.legL), r(-(s.kneeL ?? 0)), r(), r(), r(s.legR), r(-(s.kneeR ?? 0)), r(), r()].join(' ');
  });
  return `${h}\nMOTION\nFrames: ${frames.length}\nFrame Time: ${dt}\n${rows.join('\n')}\n`;
}
const from = (t: string, o = {}): Motion => motionFromSkeleton(parseBvh(t, 't'), { name: 't', ...o });

test('BVH 읽기: 앞으로 든 팔은 화면에서 오른쪽을 가리키고, 굽힌 무릎과 숙인 몸이 그대로 옮겨진다', () => {
  const m = from(makeBvh(Array.from({ length: 11 }, () => ({ s: { armR: 90, elbowR: 0, armL: 0, legL: 30, kneeL: 40, spine: 20 } }))), { loop: false });
  assert.deepEqual(validateMotion(m), []);
  near(m.ch.arm_R_up![5], 0 + 20, 1, '몸이 20도 숙었으니 앞으로 뻗은 팔도 20도 아래로'); near(m.ch.arm_L_up![5], 90 + 20, 1, '늘어뜨린 팔'); near(m.ch.chest![5], 20, 0.5);
  // 왼 다리: 허벅지는 앞으로 30도 - 몸 20도, 발목은 고관절 앞에 있다.
  const th = (30 - 20) * D, sh = (30 - 20 - 40) * D; near(m.ch['ankle_L.x']![5], 42 * (Math.sin(th) + Math.sin(sh)) / 84, 0.02);
});

test('BVH 읽기: 거꾸로 꺾인 무릎은 다시 풀어 그려도 원래 각도를 적어 두어 불합격이 되고, 굽힌 무릎과 앞으로 든 다리의 무릎은 통과한다', async () => {
  const d = await dressed(), cx = checkContext(d.rig, new Character(packCharacter('p', d.rig, [], d.images, 256, 'p.webp').data), d.solids, d.images, d.fitter.ground), look = (s: Swing) => { const m = from(makeBvh(Array.from({ length: 12 }, () => ({ s }))), { loop: false }), r = d.fitter.fit(m); assert.deepEqual(validateMotion(m), []); return { m, c: checkClip(cx, r.clip, r).checks.find(c => c.id === '바3')! }; };
  const bad = look({ kneeR: -30 }); near(bad.m.knee!.R![3], -30, 1.5); near(bad.m.knee!.L![3], 0, 1.5); assert.equal(bad.c.grade, 'error'); assert.equal(bad.c.pass, false); assert.match(bad.c.text, /받은 동작에서 무릎이 거꾸로 30도/);
  const ok = look({ kneeR: 70, legR: 80, kneeL: 20 }); near(ok.m.knee!.R![3], 70, 2); near(ok.m.knee!.L![3], 20, 2); assert.equal(ok.c.pass, true, ok.c.text); assert.equal(look({ kneeR: -5 }).c.pass, true); assert.equal(look({ kneeR: -14 }).c.grade, 'warn');
  // 몸이 옆을 보고 돌아도 굽힌 무릎은 굽힌 것이다.
  const turned = look({ kneeR: 60, yaw: 70 }); assert.equal(turned.c.pass, true); near(turned.m.knee!.R![3], 60, 3);
});
test('BVH 읽기: 회전 순서, 이름의 빈칸, 틀린 파일을 다룬다', () => {
  const c = parseBvh('HIERARCHY ROOT a b { OFFSET 0 0 0 CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation JOINT c { OFFSET 0 10 0 CHANNELS 3 Zrotation Xrotation Yrotation End Site { OFFSET 0 5 0 } } } MOTION Frames: 2 Frame Time: 0.1 1 2 3 90 0 0 0 90 0  1 2 3 90 0 0 0 90 0', 'x');
  assert.deepEqual(c.joints.map(j => j.name), ['a b', 'c', 'c_end']); const p = c.at(0).map(v => v.map(q => Math.round(q * 1000) / 1000));
  assert.deepEqual(p[0], [1, 2, 3]); assert.deepEqual(p[1], [-9, 2, 3], 'Z로 90도 돌면 위쪽이 왼쪽이 된다'); assert.deepEqual(p[2], [-9, 2, 8], '그 안에서 X로 90도');
  // 각도는 가까운 쪽으로 잇는다: 350도에서 10도로.
  const spin = parseBvh('HIERARCHY ROOT a { OFFSET 0 0 0 CHANNELS 1 Zrotation JOINT b { OFFSET 10 0 0 CHANNELS 0 } } MOTION Frames: 2 Frame Time: 1 350 10', 's'); near(spin.at(0.5)[1][0], 10, 1e-6);
  assert.throws(() => parseBvh('hello', 'x'), /HIERARCHY/); assert.throws(() => parseBvh(makeBvh([{}, {}]).replace('Frames: 2', 'Frames: 3'), 'x'), /모자라요/); assert.throws(() => parseBvh(makeBvh([{}, {}]).replace('OFFSET 0 50 0', 'OFFSET 0 q 0'), 'x'), /숫자가 없어요/);
});

const walkFrames = (n: number, period: number, perCycle: number, still = 0): Array<{ z: number; y: number; s: Swing }> => Array.from({ length: n }, (_, i) => { const t = Math.max(0, i - still) / period * 2 * Math.PI, w = i < still ? 0 : 1; return { z: perCycle * Math.max(0, i - still) / period, y: 90 - 2 * w * Math.abs(Math.sin(t)), s: { legR: 28 * Math.sin(t) * w, legL: -28 * Math.sin(t) * w, kneeR: w * 80 * Math.max(0, Math.cos(t)), kneeL: w * 80 * Math.max(0, -Math.cos(t)), armR: -25 * Math.sin(t) * w, armL: 25 * Math.sin(t) * w } }; });
test('한 바퀴 찾기: 긴 녹화에서 걷기의 한 바퀴를 찾고, 나아간 거리를 다리 길이로 적는다', async () => {
  const m = from(makeBvh(walkFrames(120, 36, 90, 6)), { loop: true });
  assert.equal(m.loop, true); near(m.frames, 36, 1, '한 바퀴 36장'); near(m.stride!, 90 / 84, 0.04); assert.ok(!m.notes!.some(x => /많이 달라요/.test(x)), m.notes!.join(' '));
  near(m.ch['hip.x']![0], m.ch['hip.x']![m.frames - 1], 0.05, '제자리에서 돈다');
  const d = await dressed(), r = d.fitter.fit(m); assert.ok(r.clip.speed! > 0);
});
test('제자리에서 걷는 게임용 동작은 디딘 발의 빠르기로 나아가는 거리를 구하고, 발의 빠르기가 고르지 않아도 미끄러지지 않게 입힌다', async () => {
  const m = from(makeBvh(walkFrames(37, 36, 0)), { loop: true, from: 0 }); near(m.stride!, 4 * Math.sin(28 * D), 0.35, '두 발이 번갈아 뒤로 간 거리');
  // 흔드는 다리의 빠르기는 고르지 않고, 디딘 발도 바닥에서 조금 떠 있다. 그래도 걷는 동안 한 발은 늘 바닥에 붙어 있어야 한다.
  const d = await dressed(), ch = new Character(packCharacter('p', d.rig, [], d.images, 256, 'p.webp').data), cx = checkContext(d.rig, ch, d.solids, d.images, d.fitter.ground);
  for (const lift of [0, 0.08]) { const q = structuredClone(m); q.name = `w${lift * 100}`; for (const s of ['R', 'L'] as const) q.ch[`ankle_${s}.y`] = q.ch[`ankle_${s}.y`]!.map(v => v - lift); const r = checkClip(cx, d.fitter.fit(q).clip), k = r.checks.find(c => c.id === '사4')!; assert.equal(k.skipped, undefined); assert.equal(k.pass, true, `${lift} ${k.text} ${k.where}`); }
});

test('몸을 많이 돌리는 동작은 알려 주고 몸을 따라 옮긴다', () => {
  const m = from(makeBvh(Array.from({ length: 31 }, (_, i) => ({ s: { yaw: i * 12, armR: 90 } }))), { loop: false });
  assert.ok(m.notes!.some(x => /돌아가요/.test(x))); for (const v of m.ch.arm_R_up!) near(((v + 180) % 360 + 360) % 360 - 180, 0, 25, '몸을 따라 보면 팔은 늘 앞을 가리킨다');
  const still = from(makeBvh(Array.from({ length: 11 }, () => ({ s: { armR: 90 } }))), { loop: false }); assert.ok(!still.notes?.some(x => /돌아가요/.test(x)));
});

test('녹화의 첫 장이 두 팔을 벌린 기준 자세면 빼고, 때리는 때로 잘못 잡지 않는다', () => {
  const swing = Array.from({ length: 31 }, (_, i) => ({ s: { armR: i < 15 ? -30 : i > 18 ? 90 : -30 + 40 * (i - 15) } })), t = makeBvh([{ s: { armR: 150, armL: 150, legR: 60 } }, ...swing]), m = from(t, { loop: false, hit: 'auto' });
  assert.ok(m.notes!.some(x => /기준 자세라 빼고/.test(x)), m.notes!.join(' ')); assert.ok(m.events![0].f >= 15 && m.events![0].f <= 18, String(m.events![0].f)); near(m.ch.arm_L_up![0], 90, 2, '처음부터 팔을 늘어뜨리고 있다');
  assert.ok(!from(makeBvh(swing), { loop: false }).notes?.some(x => /기준 자세라 빼고/.test(x)), '멀쩡한 첫 장은 빼지 않는다');
});

test('카메라 쪽으로 뻗은 팔은 위로 든 것으로 읽지 않는다', () => {
  // 처음 다섯 장은 팔이 화면 쪽(옆)을 가리키고, 그 뒤로 앞을 가리킨다.
  const base = makeBvh(Array.from({ length: 11 }, () => ({}))).split('\n'), at = base.findIndex(l => l.startsWith('Frame Time')) + 1;
  const rows = base.slice(at).filter(Boolean), arm = 6 + 3 * 5; // 뿌리 6칸, 목, 머리, 왼팔 셋 다음이 오른팔
  for (let i = 0; i < rows.length; i++) { const v = rows[i].split(' '); if (i < 5) v[arm] = '-88'; rows[i] = v.join(' '); }
  const m = from([...base.slice(0, at), ...rows, ''].join('\n'), { loop: false, turn: 'fixed' }); near(m.ch.arm_R_up![0], 90, 5, '보이기 시작한 뒤의 방향(아래)을 쓴다');
});

test('때리는 때: 손이 가장 빠른 때를 어림하거나, 알려 준 때를 쓴다', () => {
  const t = makeBvh(Array.from({ length: 31 }, (_, i) => ({ s: { armR: i < 15 ? -30 : i > 18 ? 90 : -30 + 40 * (i - 15) } })));
  const a = from(t, { loop: false, hit: 'auto' }); assert.ok(a.events![0].f >= 15 && a.events![0].f <= 18); assert.equal(from(t, { loop: false, hit: 0.5 }).events![0].f, 15); assert.equal(from(t, { loop: false }).events, undefined);
});

test('관절 이름: 믹사모, 언리얼, 줄인 이름을 알아보고, 모르는 이름은 무엇이 없는지 말한다', () => {
  const chain = (names: string[]): SkeletonClip['joints'] => names.map((name, i) => ({ name, parent: i - 1 }));
  const has = (names: string[]): string[] => matchJoints(chain(names)).missing;
  assert.deepEqual(has(['Hips', 'Neck', ...['Left', 'Right'].flatMap(s => ['Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot'].map(k => `mixamorig:${s}${k}`))]), []);
  assert.deepEqual(has(['pelvis', 'neck_01', ...['l', 'r'].flatMap(s => ['upperarm', 'lowerarm', 'hand', 'thigh', 'calf', 'foot'].map(k => `${k}_${s}`))]), []);
  assert.deepEqual(has(['Hips', 'Neck', ...['l', 'r'].flatMap(s => ['Shldr', 'ForeArm', 'Hand', 'Thigh', 'Shin', 'Foot'].map(k => s + k))]), []);
  assert.deepEqual(has(['Hips', 'neck', ...['L', 'R'].flatMap(s => ['UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot'].map(k => `${k}.${s}`))]), []);
  assert.ok(has(['Hips', 'Neck']).includes('knee_L'));
  assert.throws(() => motionFromSkeleton(parseBvh(makeBvh([{}, {}, {}, {}], 1 / 30, n => `j_${[...n].map(c => c.charCodeAt(0)).join('')}`), 'x')), /관절을 다 찾지 못했어요.*--map/);
});

test('왼쪽과 오른쪽 이름이 뒤바뀐 파일은 발끝을 보고 바꿔 읽는다', () => {
  const m = from(makeBvh(Array.from({ length: 11 }, () => ({ s: { armR: 90 } })), 1 / 30, n => (n.startsWith('Left') ? n.replace('Left', 'Right') : n.replace('Right', 'Left'))), { loop: false });
  assert.ok(m.notes!.some(x => /뒤바뀐/.test(x))); near(m.ch.arm_R_up![5], 0, 1, '앞으로 든 팔은 여전히 앞쪽 팔');
});

/** 작은 GLB를 만든다. 마디와 회전 트랙 하나씩. */
function makeGlb(joints: Array<{ name: string; parent: number; t: Vec3 }>, tracks: Array<{ node: number; path: 'rotation' | 'translation'; times: number[]; values: number[]; mode?: string }>, tweak?: (j: Record<string, unknown>) => void): Uint8Array {
  const parts: number[][] = [], views: object[] = [], acc: object[] = []; let at = 0;
  const add = (v: number[], type: string, n: number): number => { parts.push(v); views.push({ buffer: 0, byteOffset: at, byteLength: v.length * 4 }); at += v.length * 4; acc.push({ bufferView: views.length - 1, componentType: 5126, count: v.length / n, type }); return acc.length - 1; };
  const samplers = tracks.map(k => ({ input: add(k.times, 'SCALAR', 1), output: add(k.values, k.path === 'rotation' ? 'VEC4' : 'VEC3', k.path === 'rotation' ? 4 : 3), ...(k.mode ? { interpolation: k.mode } : {}) }));
  const json: Record<string, unknown> = { asset: { version: '2.0' }, nodes: joints.map((j, i) => ({ name: j.name, translation: j.t, children: joints.flatMap((q, k) => (q.parent === i ? [k] : [])) })), animations: [{ name: 'Punch', channels: tracks.map((k, i) => ({ sampler: i, target: { node: k.node, path: k.path } })), samplers }], accessors: acc, bufferViews: views, buffers: [{ byteLength: at }] };
  tweak?.(json);
  let text = JSON.stringify(json); while (Buffer.byteLength(text) % 4) text += ' ';
  const jb = Buffer.from(text), bin = Buffer.from(new Float32Array(parts.flat()).buffer), head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + jb.length + bin.length, 8); head.writeUInt32LE(jb.length, 12); head.writeUInt32LE(0x4e4f534a, 16); mid.writeUInt32LE(bin.length, 0); mid.writeUInt32LE(0x004e4942, 4);
  return new Uint8Array(Buffer.concat([head, jb, mid, bin]));
}
const body: Array<{ name: string; parent: number; t: Vec3 }> = [
  { name: 'pelvis', parent: -1, t: [0, 0.9, 0] }, { name: 'neck_01', parent: 0, t: [0, 0.5, 0] },
  ...(['l', 'r'] as const).flatMap((s, i): Array<{ name: string; parent: number; t: Vec3 }> => { const b = 2 + i * 7, k = s === 'l' ? 1 : -1; return [{ name: `upperarm_${s}`, parent: 0, t: [0.18 * k, 0.45, 0] }, { name: `lowerarm_${s}`, parent: b, t: [0, -0.28, 0] }, { name: `hand_${s}`, parent: b + 1, t: [0, -0.26, 0] }, { name: `thigh_${s}`, parent: 0, t: [0.09 * k, 0, 0] }, { name: `calf_${s}`, parent: b + 3, t: [0, -0.42, 0] }, { name: `foot_${s}`, parent: b + 4, t: [0, -0.42, 0] }, { name: `ball_${s}`, parent: b + 5, t: [0, -0.06, 0.14] }]; }),
];
const quat = (deg: number): number[] => [Math.sin(-deg * D / 2), 0, 0, Math.cos(deg * D / 2)]; // X축으로 -deg도: 늘어뜨린 팔이 앞으로

test('glTF 읽기: 뼈의 회전을 잇는 세 가지 방법과 여러 뼈를 읽는다', () => {
  const arm = 9, q = [quat(0), quat(90)], run = (mode: string | undefined, values: number[], t: number): number => { const c = parseGltf(makeGlb(body, [{ node: arm, path: 'rotation', times: [0, 1], values, mode }]))[0]; assert.equal(c.name, 'Punch'); near(c.duration, 1, 1e-6); const p = c.at(t), a = p[c.joints.findIndex(j => j.name === 'upperarm_r')], b = p[c.joints.findIndex(j => j.name === 'lowerarm_r')]; return Math.atan2(b[2] - a[2], a[1] - b[1]) / D; };
  near(run(undefined, q.flat(), 0.5), 45, 0.5); near(run('STEP', q.flat(), 0.5), 0, 0.01); near(run('CUBICSPLINE', [[0, 0, 0, 0], q[0], [0, 0, 0, 0], [0, 0, 0, 0], q[1], [0, 0, 0, 0]].flat(), 0.5), 45, 0.5);
  near(run(undefined, [...q[0], ...q[1].map(v => -v)], 0.5), 45, 0.5, '부호가 뒤집힌 회전도 가까운 쪽으로 돈다');
  const m = motionFromSkeleton(parseGltf(makeGlb(body, [{ node: arm, path: 'rotation', times: [0, 0.5], values: q.flat() }]))[0], { loop: false }); assert.equal(m.name, 'Punch'); near(m.ch.arm_R_up![0], 90, 0.5); near(m.ch.arm_R_up!.at(-1)!, 0, 0.5);
});

test('glTF 읽기: 압축된 파일, 동작이 없는 파일, 밖을 가리키는 파일은 까닭을 말하고 멈춘다', () => {
  const tr = [{ node: 9, path: 'rotation' as const, times: [0, 1], values: [...quat(0), ...quat(90)] }];
  assert.throws(() => parseGltf(makeGlb(body, tr, j => { (j.bufferViews as Array<Record<string, unknown>>)[0].extensions = { EXT_meshopt_compression: {} }; })), /압축된 glTF.*EXT_meshopt_compression/);
  assert.throws(() => parseGltf(makeGlb(body, tr, j => { delete j.animations; })), /동작이 없어요/); assert.throws(() => parseGltf(makeGlb(body, tr, j => { (j.buffers as Array<Record<string, unknown>>)[0].uri = 'x.bin'; })), /옆에 있어야 할 파일/);
  assert.throws(() => parseGltf(new TextEncoder().encode('not json')), /glTF 파일이 아니에요/);
});

async function cli(...args: string[]): Promise<{ code: number; json: Record<string, unknown> }> {
  let text = ''; const w = process.stdout.write.bind(process.stdout); const code = await quiet(async () => { process.stdout.write = ((t: string) => { text += t; return true; }) as typeof process.stdout.write; return main(args); }); process.stdout.write = w;
  return { code, json: JSON.parse(text) as Record<string, unknown> };
}
test('motion 명령: 파일을 바꿔 저장하고, 여럿이면 고르게 하고, 못 읽는 형식은 다른 길을 알려 준다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-import-')), bvh = join(dir, 'walk 1.bvh'), glb = join(dir, 'two.glb'); await writeFile(bvh, makeBvh(walkFrames(80, 36, 90)));
  await writeFile(glb, makeGlb(body, [{ node: 9, path: 'rotation', times: [0, 1], values: [...quat(0), ...quat(90)] }], j => { const a = j.animations as object[]; a.push({ ...a[0], name: 'Kick' }); }));
  const r = await cli('motion', 'import', bvh, '--loop', '--out', join(dir, 'w.json')); assert.equal(r.code, 0); assert.equal(r.json.name, 'walk_1'); assert.deepEqual(validateMotion(JSON.parse(await readFile(join(dir, 'w.json'), 'utf8'))), []);
  const two = await cli('motion', 'import', glb); assert.equal(two.code, 3); assert.equal((two.json.clips as object[]).length, 2); assert.equal((await cli('motion', 'import', glb, '--clip', 'Kick', '--out', join(dir, 'k.json'))).code, 0);
  await writeFile(join(dir, 'a.fbx'), 'x'); const fbx = await cli('motion', 'import', join(dir, 'a.fbx')); assert.equal(fbx.code, 1); assert.match(String(fbx.json.error), /FBX.*glTF/);
  await writeFile(join(dir, 'odd.bvh'), makeBvh(walkFrames(10, 36, 90), 1 / 30, n => (n === 'LeftLeg' ? 'zzz' : n))); const odd = await cli('motion', 'import', join(dir, 'odd.bvh')); assert.equal(odd.code, 3); assert.equal(odd.json.reason, 'JOINTS_UNKNOWN'); await writeFile(join(dir, 'm.json'), '{"knee_L":"zzz"}'); assert.equal((await cli('motion', 'import', join(dir, 'odd.bvh'), '--map', join(dir, 'm.json'), '--out', join(dir, 'o.json'))).code, 0);
  assert.equal(Object.keys((await cli('motion', 'list')).json.styles as object).length, 11); assert.equal(((await cli('motion', 'list', 'spear')).json.motions as object[]).length, 19); assert.equal((await cli('motion', 'list', '없는묶음')).code, 1);
});
