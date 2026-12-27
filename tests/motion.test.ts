// 동작 형식, 기본 동작 묶음, 꾸밈(무기, 흔들리는 천, 표정), 동작 입히기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { drawCape, dressed, motion, puppetRig, thrust, walk } from './helpers/rigged.js';
import { CHANNELS, Motion, MotionSet, SIDES, despike, norm, sampleChannel, swapArms, swapLegs, uncrossLegs, unwrap, validateMotion } from '../src/motion/format.js';
import { motionsOf } from '../src/motion/library.js';
import { motionFromRigkit, RigkitClip, RigkitRig } from '../src/motion/from-rigkit.js';
import { Fitter, cutNear, easeSpikes } from '../src/motion/fit.js';
import { addExtras, guessSoft } from '../src/motion/extras.js';
import { moveWith } from '../src/motion/solid.js';
import { RigPlayer, normDeg, rigHeight } from '../src/player/rig.js';
import { newRaster, Raster } from '../src/core/raster.js';

const motionsDir = fileURLToPath(new URL('../../motions/', import.meta.url));
const near = (a: number, b: number, e: number, what = ''): void => assert.ok(Math.abs(a - b) <= e, `${what} ${a}와 ${b}가 ${e}보다 더 다르다`);

test('동작 형식: 틀린 파일은 까닭을 알려 준다', () => {
  assert.deepEqual(validateMotion(walk()), []);
  const bad = (f: (m: Motion) => void): string => { const m = structuredClone(walk()); f(m); return validateMotion(m).join(' '); };
  assert.match(bad(m => { (m as { format: string }).format = 'x'; }), /형식/);
  assert.match(bad(m => { m.ch.chest!.pop(); }), /chest의 값이 24개여야/);
  assert.match(bad(m => { m.ch.chest![3] = NaN; }), /숫자가 아닌/);
  assert.match(bad(m => { (m.ch as Record<string, number[]>).tail = []; }), /모르는 채널이에요: tail/);
  assert.match(bad(m => { m.events = [{ f: 99, name: 'hit' }]; }), /이벤트/);
  assert.match(bad(m => { m.fps = 0; }), /fps/);
  assert.match(validateMotion(null).join(' '), /객체/);
  assert.match(bad(m => { (m as { events: unknown }).events = null; }), /events는 목록/); assert.match(bad(m => { (m as { events: unknown }).events = [null]; }), /이벤트/); assert.match(bad(m => { (m as { plant: unknown }).plant = 3; }), /plant/);
  assert.match(bad(m => { m.ch['hip.x']![4] = 1e300; }), /hip.x의 4프레임 값이 너무 커요/); assert.match(bad(m => { m.ch.chest![2] = 1e9; }), /도로 적어요/); assert.match(bad(m => { (m.ch.chest as unknown[])[2] = '3'; }), /숫자가 아닌/);
  assert.match(bad(m => { (m as { stride: unknown }).stride = '1.2'; }), /stride는/); assert.match(bad(m => { m.stride = -1; }), /0보다/); assert.match(bad(m => { (m as { loop: unknown }).loop = 'yes'; }), /loop는/); assert.match(bad(m => { m.knee = { R: [1] }; }), /knee의 R/);
  assert.throws(() => motionsOf([walk('a'), walk('b'), walk('a')], '내 파일'), /내 파일에 같은 이름의 동작이 둘 있어요: a/); assert.equal(motionsOf([walk('a'), walk('b')], 'x').length, 2);
});

test('동작 형식: 소수 프레임은 가까운 쪽으로 돌며 잇고, 도는 동작은 처음으로 이어진다', () => {
  const m = motion('t', 4, { weapon_R: [170, -170, 0, 90] }, { loop: true });
  near(norm(sampleChannel(m, 'weapon_R', 0.5)!), 180, 1e-9); near(sampleChannel(m, 'weapon_R', 3.5)!, 130, 1e-9);
  assert.deepEqual(unwrap([170, -170, -160]), [170, 190, 200]);
  assert.deepEqual(despike([0, 5, 100, 12, 15]).map(Math.round), [0, 5, 9, 12, 15], '한 프레임만 튄 값은 이웃 사이로');
  assert.deepEqual(despike([0, 40, 80, 120, 160]), [0, 40, 80, 120, 160], '한 방향으로 빠르게 도는 것은 그대로');
});

test('동작 형식: 팔과 다리의 앞뒤를 바꾸고, 가까운 발이 앞에 있는 묶음만 다리를 바꾼다', () => {
  const m = motion('idle', 2, { arm_R_up: 10, arm_L_up: 20, 'ankle_R.x': 0.3, 'ankle_L.x': -0.2 });
  assert.equal(swapArms(m).ch.arm_R_up![0], 20); assert.equal(swapArms(m).ch.weapon_L![0], -60); assert.equal(swapArms(m).ch.weapon_R, undefined); assert.equal(swapArms(m).ch['ankle_R.x']![0], 0.3);
  assert.deepEqual(swapLegs({ ...m, knee: { R: [1, 2, 3], L: [4, 5, 6] } }).knee, { R: [4, 5, 6], L: [1, 2, 3] });
  assert.equal(uncrossLegs([m])[0].ch['ankle_R.x']![0], -0.2);
  assert.equal(uncrossLegs([swapLegs(m)])[0].ch['ankle_R.x']![0], -0.2);
});

test('기본 동작: 무기 11종이 모두 19가지 동작을 담고, 형식이 맞고, 때리는 순간이 적혀 있다', async () => {
  const files = (await readdir(motionsDir)).filter(f => f.endsWith('.json')); assert.equal(files.length, 11);
  const names = new Set<string>();
  for (const f of files) {
    const set = JSON.parse(await readFile(motionsDir + f, 'utf8')) as MotionSet;
    assert.equal(set.format, 'madirig-motions-1'); assert.equal(set.motions.length, 19, f); assert.ok(set.title);
    for (const m of set.motions) { assert.deepEqual(validateMotion(m), [], `${f} ${m.name}`); names.add(m.name); if (/^attack_/.test(m.name)) assert.ok(m.events?.some(e => e.name === 'hit'), `${f} ${m.name}`); }
    for (const k of ['move', 'run']) assert.ok(set.motions.find(m => m.name === k)!.stride! > 0, `${f} ${k}`);
  }
  for (const k of ['idle', 'move', 'run', 'attack_1', 'attack_2', 'attack_3', 'skill_cast', 'ultimate', 'hit', 'defeat', 'victory', 'jump', 'land']) assert.ok(names.has(k), k);
});

const kit: RigkitRig = {
  format: 'rigkit', name: 't', bones: [
    ['root', -1, 0, 0, 0, 0], ['hip', 0, 0, -100, -90, 40], ['chest', 1, 40, 0, 0, 60], ['head', 2, 60, 0, 0, 40],
    ['arm_R_up', 2, 50, 0, 180, 30], ['arm_R_lo', 4, 30, 0, 0, 30], ['hand_R', 5, 30, 0, 0, 10], ['weapon_main', 6, 5, 0, -90, 80],
    ['arm_L_up', 2, 50, 0, 180, 30], ['arm_L_lo', 8, 30, 0, 0, 30], ['hand_L', 9, 30, 0, 0, 10],
    ['leg_R_up', 1, 0, 0, 180, 50], ['leg_R_lo', 11, 50, 0, 0, 50], ['foot_R', 12, 50, 0, -90, 10],
    ['leg_L_up', 1, 0, 0, 180, 50], ['leg_L_lo', 14, 50, 0, 0, 50], ['foot_L', 15, 50, 0, -90, 10],
  ].map(([name, parent, x, y, rot, len]) => ({ name, parent, x, y, rot, len }) as RigkitRig['bones'][number]),
};
test('가히리 동작 바꾸기: 뼈 회전을 화면에서의 방향으로 바꾸고, 던진 무기가 돌던 각도는 손에 남기지 않는다', () => {
  const zeros = (v: number[]): number[] => v, clip = { frames: 6, fps: 30, loop: false, events: [{ f: 1, name: 'throw' }, { f: 5, name: 'catch' }], tracks: { arm_R_up: { r: [0, -30, -30, -30, -30, -30, 0] }, weapon_main: { r: zeros([0, 0, 120, 240, 360, 480, 480]) } } } as unknown as RigkitClip;
  const m = motionFromRigkit(kit, 'attack_1', clip);
  assert.deepEqual(validateMotion(m), []);
  near(m.ch.arm_R_up![0], 90, 0.1, '늘어뜨린 팔'); near(m.ch.arm_R_up![1], 60, 0.1, '앞으로 30도 든 팔');
  const w = m.ch.weapon_R!; for (let i = 2; i <= 5; i++) assert.ok(Math.abs(w[i] - w[i - 1]) < 60, `던진 동안 손목이 돌면 안 된다: ${w.join(' ')}`);
  assert.throws(() => motionFromRigkit({ ...kit, bones: kit.bones.filter(b => b.name !== 'leg_L_lo') }, 'x', clip), /leg_L_lo/);
});

test('꾸밈: 무기는 손의 뼈에, 망토는 앞뒤 두 줄의 흔들리는 뼈에 붙고, 원래 리그는 바뀌지 않는다', async () => {
  const { rig: base } = await puppetRig(), before = JSON.stringify(base), d = await dressed();
  assert.equal(JSON.stringify(base), before);
  assert.deepEqual(d.rig.bones.slice(0, base.bones.length).map(b => b.name), base.bones.map(b => b.name), '있던 뼈의 번호는 그대로');
  const w = d.rig.weapons![0]; assert.equal(w.bone, 'weapon_R'); assert.equal(d.rig.bones.find(b => b.name === 'weapon_R')!.parent, 'hand_R'); near(w.reach, 236, 3, '쥔 자리에서 창끝까지');
  const cape = d.rig.springs!.filter(s => s.name.startsWith('cape')); assert.equal(cape.length, 2);
  assert.ok(d.rig.slots.indexOf('cape') < d.rig.slots.indexOf('torso'), '망토는 몸 뒤에 그린다');
  assert.ok(d.rig.slots.indexOf('spear') < d.rig.slots.indexOf('arm_R'), '무기는 쥔 팔 바로 뒤에 그린다');
  near(rigHeight(d.rig), rigHeight(base), 1e-9, '창이 머리 위로 솟아도 키는 그대로');
  // 가중치의 합은 1이다.
  for (const p of d.rig.parts) for (const q of p.weights) { let s = 0; for (let i = 1; i < q.length; i += 2) s += q[i]; near(s, 1, 0.01, p.name); }
  assert.equal(guessSoft('hair_back'), 'hair'); assert.equal(guessSoft('torso'), 'none');
});

test('꾸밈: 한쪽 자락만 길게 내려온 망토도 뒷자락 뼈가 앞자락으로 건너가지 않는다', async () => {
  const cape = drawCape(150, 300); for (let y = 300 - 60; y < 300; y++) for (let x = 0; x < 105; x++) cape.data[(y * 150 + x) * 4 + 3] = 0; // 오른쪽 자락만 남긴다
  const { rig, images: base } = await puppetRig(), images = new Map(base); images.set('cape', cape);
  const r = addExtras({ rig, images, setup: { place: { cape: { at: [75, 10], on: 'neck', layer: 'back' } } } }).rig, P = new RigPlayer(r), B = r.springs!.find(s => s.name === 'cape_B')!.bones, F = r.springs!.find(s => s.name === 'cape_F')!.bones;
  const tip = (b: string): number => P.bonePoint(b, P.restWorld, r.bones.find(q => q.name === b)!.len)[0], root = (b: string): number => P.bonePoint(b, P.restWorld)[0];
  assert.ok(tip(B.at(-1)!) < (root(B[0]) + root(F[0])) / 2, '뒷자락의 끝은 뒤쪽 절반에 있다'); assert.ok(tip(F.at(-1)!) > tip(B.at(-1)!));
});

test('꾸밈: 없는 무기 그림, 비율이 다른 표정은 건너뛰고 알린다', async () => {
  const p = await puppetRig(), head = p.images.get('head')!, ok: Raster = { w: head.w, h: head.h, data: head.data.slice() };
  const r = addExtras({ rig: p.rig, images: p.images, setup: { weapons: [{ part: 'nothing', hand: 'R' }] }, faces: new Map([['smile', ok], ['bad', newRaster(head.w, head.h * 2)]]) });
  assert.deepEqual(r.notes.map(n => n.code).filter(c => c !== 'SOFT_TOO_SHORT').sort(), ['FACE_SIZE', 'WEAPON_MISSING']);
  assert.deepEqual(r.rig.faces, ['smile']); const f = r.rig.parts.find(q => q.face === 'smile')!; assert.equal(f.slot, 'head');
});

test('동작 입히기: 팔은 동작이 가리키는 방향을 보고, 관절은 리그의 한계를 넘지 않는다', async () => {
  const d = await dressed(), m = motion('aim', 6, { arm_R_up: 40, arm_R_lo: 10, weapon_R: -20 }), { clip } = d.fitter.fit(m);
  const w = d.player.world({ rot: Object.fromEntries(Object.entries(clip.rot).map(([b, v]) => [b, v[3]])), move: { hip: [clip.move!.hip[0][3], clip.move!.hip[1][3]] } });
  const at = (b: string): number => { const q = w[d.player.index.get(b)!]; return Math.atan2(q[1], q[0]) * 180 / Math.PI; };
  near(at('arm_R_up'), 40, 1); near(at('arm_R_lo'), 10, 1); near(at('weapon_R'), -20, 1, '무기는 손목과 나눠 돌아도 끝은 그 방향');
  const wild = d.fitter.fit(motion('wild', 12, { arm_R_up: f => 80 + f * 25, arm_R_lo: f => 60 - f * 30, head: 80 })).clip;
  for (const [b, v] of Object.entries(wild.rot)) { const l = d.rig.limits[b]; if (l) for (const q of v) assert.ok(normDeg(q) >= l[0] - 0.02 && normDeg(q) <= l[1] + 0.02, `${b} ${q} [${l}]`); }
});

test('동작 입히기: 걷는 동안 디딘 발끝은 세상에서 제자리에 머문다', async () => {
  const d = await dressed(), { clip } = d.fitter.fit(walk()), P = new RigPlayer(d.rig), vx = clip.speed! / clip.fps;
  let planted = 0, worst = 0;
  for (const s of SIDES) for (let f = 0; f < clip.frames; f++) {
    const at = (i: number): [number, number] => { const g = i % clip.frames, w = P.world({ rot: Object.fromEntries(Object.entries(clip.rot).map(([b, v]) => [b, v[g]])), move: { hip: [clip.move!.hip[0][g], clip.move!.hip[1][g]] } }); return moveWith(P, w, `foot_${s}`, d.solids.sole[s]!.toe); };
    const a = at(f), b = at(f + 1); if (a[1] < d.fitter.ground[s] - d.H * 0.004 || b[1] < d.fitter.ground[s] - d.H * 0.004) continue;
    planted++; worst = Math.max(worst, Math.abs(b[0] - a[0] + vx) / d.H);
  }
  assert.ok(planted >= clip.frames * 0.7, `디딘 프레임 ${planted}`); assert.ok(worst < 0.002, `가장 크게 미끄러진 거리 ${worst}`);
  // 발이 닿는 순간이 이벤트로 들어 있고, plant 구간의 시작과 같다.
  for (const s of SIDES) {
    const contacts = (clip.events ?? []).filter(e => e.name === `contact_${s}`).map(e => e.f);
    assert.deepEqual(contacts, (clip.plant?.[s] ?? []).map(([a]) => a), `contact_${s}`);
    assert.ok(contacts.length >= 1, `contact_${s}가 있어야 한다`);
  }
});

test('동작 입히기: 바닥에 끌리는 발은 걸음으로 바꾸고, 쓰러진 몸은 바닥 위에 눕힌다', async () => {
  const d = await dressed();
  const drag = d.fitter.fit(motion('drag', 20, { 'ankle_L.x': f => (f < 5 ? 0 : f > 12 ? 0.4 : 0.4 * (f - 5) / 7) }));
  assert.equal(drag.stats.steps, 1);
  const lie = d.fitter.fit(motion('lie', 20, { hip: f => -90 * Math.min(1, f / 12), 'hip.y': f => 1.2 * Math.min(1, f / 12) }));
  assert.ok(lie.stats.lifted > 0);
});

test('각도 다루기: 한계를 넘으면 앞 프레임과 가까운 쪽 끝에 붙고, 되돌아오는 튐만 편다', () => {
  assert.equal(cutNear(178, [-120, 120], 115).value, 120); assert.equal(cutNear(-178, [-120, 120], 115).value, 120, '반대쪽 끝으로 넘어가지 않는다');
  const s = easeSpikes([0, 0, 60, 0, 0], 28, false); assert.ok(Math.min(Math.abs(s[2] - s[1]), Math.abs(s[3] - s[2])) <= 28.1); assert.equal(s[0], 0); assert.equal(s[4], 0);
  assert.deepEqual(easeSpikes([0, 50, 100, 150], 28, false), [0, 50, 100, 150]);
});

test('동작 입히기: 다리가 없는 리그에는 입히지 않고 까닭을 말한다', async () => {
  const d = await dressed(), rig = structuredClone(d.rig); for (const b of rig.bones) if (b.name === 'leg_R_lo') b.name = 'tail';
  for (const b of rig.bones) if (b.parent === 'leg_R_lo') b.parent = 'tail';
  rig.ik = [];
  assert.throws(() => new Fitter(rig, d.solids), /leg_R_lo/);
  assert.equal(CHANNELS.length, 19);
});

test('동작 입히기: 같은 입력이면 같은 결과가 나온다', async () => {
  const d = await dressed(); assert.deepEqual(d.fitter.fit(thrust()).clip, new Fitter(d.rig, d.solids).fit(thrust()).clip);
});
