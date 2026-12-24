// 동작 검사: 검사마다 제대로 된 동작은 통과하고, 일부러 틀리게 만든 동작은 걸린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dressed, motion, thrust, walk, Dressed } from './helpers/rigged.js';
import { packCharacter } from '../src/motion/pack.js';
import { Character } from '../src/player/actor.js';
import { RigClip } from '../src/player/clip.js';
import { checkClip, checkContext, CheckContext, MotionCheckKey, MotionReport, MOTION_LIMITS, MotionLimit } from '../src/motion/check.js';
import { Motion } from '../src/motion/format.js';

let ready: Promise<{ d: Dressed; cx: CheckContext }> | null = null;
const setup = (): Promise<{ d: Dressed; cx: CheckContext }> => (ready ??= (async () => {
  const d = await dressed(), ch = new Character(packCharacter('puppet', d.rig, [], d.images, 320, 'puppet.webp').data);
  return { d, cx: checkContext(d.rig, ch, d.solids, d.images, d.fitter.ground) };
})());
const line = (r: MotionReport, k: MotionCheckKey) => { const c = r.checks.find(q => q.key === k); assert.ok(c, `${k} 검사가 있어야 한다`); return c; };
const good = (m: Motion): Promise<{ clip: RigClip; report: MotionReport; cx: CheckContext }> => setup().then(({ d, cx }) => { const r = d.fitter.fit(m); return { clip: r.clip, report: checkClip(cx, r.clip, r.stats), cx }; });
/** 제대로 된 클립을 베껴 한 군데를 망가뜨린다. */
const broken = (clip: RigClip, name: string, f: (c: RigClip) => void): RigClip => { const c = JSON.parse(JSON.stringify(clip)) as RigClip; c.name = name; f(c); return c; };
const every = (c: RigClip, bone: string, g: (v: number, f: number) => number): void => { const n = c.loop ? c.frames : c.frames + 1; c.rot[bone] = Array.from({ length: n }, (_, f) => g(c.rot[bone]?.[f] ?? 0, f)); };

test('동작 검사: 제대로 된 서기, 걷기, 공격은 모든 검사를 통과한다', async () => {
  for (const m of [motion('idle', 30, {}, { loop: true }), walk(), thrust()]) {
    const { report } = await good(m);
    assert.deepEqual(report.checks.filter(c => !c.pass).map(c => `${c.key} ${c.text} ${c.where}`), [], m.name);
    assert.equal(report.pass, true); assert.deepEqual(report.watch, []);
  }
});

test('동작 검사: 손목을 근거 기준보다 더 꺾은 동작은 불합격이다', async () => {
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: true })), L = MOTION_LIMITS.wrist.value;
  const over = checkClip(cx, broken(clip, 'bad_wrist', c => every(c, 'hand_R', () => L + 1)));
  assert.equal(line(over, 'wrist').pass, false); assert.equal(over.pass, false, '근거가 있는 기준이라 합격을 가른다'); assert.match(line(over, 'wrist').where!, /hand_R/);
  assert.equal(line(checkClip(cx, broken(clip, 'edge_wrist', c => every(c, 'hand_R', () => L))), 'wrist').pass, true, '기준과 같으면 통과한다');
});

test('동작 검사: 나아가는 빠르기와 발이 맞지 않는 걷기는 미끄러짐에 걸린다', async () => {
  const { clip, cx } = await good(walk());
  const r = checkClip(cx, broken(clip, 'bad_slide', c => { c.speed = c.speed! * 1.5; }));
  assert.equal(line(r, 'slide').pass, false); assert.equal(r.pass, false); assert.match(line(r, 'slide').where!, /foot_/);
});

test('동작 검사: 나아간다고 적었는데 발을 한 번도 딛지 않는 동작은 불합격이다', async () => {
  const { d, cx } = await setup(), r = checkClip(cx, d.fitter.fit(motion('glide', 20, {}, { loop: true, stride: 1 })).clip);
  assert.equal(line(r, 'slide').pass, false); assert.equal(r.pass, false); assert.match(line(r, 'slide').text, /한 번도 딛지 않음/);
});

test('동작 검사: 빠르기는 느려도 디디는 동안 조금씩 밀려난 발은 걸린다', async () => {
  const { clip, cx } = await good(motion('idle', 60, {}, { loop: false })), H = cx.H, L = MOTION_LIMITS;
  // 한 프레임에는 기준보다 느리게, 다 합치면 기준보다 멀리 민다.
  const perFrame = L.slideSpeed.value * 0.3 * H / clip.fps, total = perFrame * clip.frames / H;
  assert.ok(total > L.slideTotal.value * 1.5);
  const r = checkClip(cx, broken(clip, 'bad_drift', c => { c.move = { ...c.move, hip: [Array.from({ length: 61 }, (_, f) => (c.move?.hip?.[0][f] ?? 0) + f * perFrame), c.move?.hip?.[1] ?? new Array(61).fill(0)] }; }));
  assert.ok(line(r, 'slide').value < L.slideSpeed.value); assert.equal(line(r, 'slide').pass, false);
});

test('동작 검사: 바닥 아래로 내려간 몸을 알아챈다', async () => {
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: true }));
  const r = checkClip(cx, broken(clip, 'bad_floor', c => { const n = c.frames; c.move = { ...c.move, hip: [new Array(n).fill(0), new Array(n).fill(cx.H * 0.06)] }; }));
  assert.equal(line(r, 'floor').pass, false); assert.ok(r.watch.includes('floor')); assert.ok(line(r, 'floor').value > 0.04);
});

test('동작 검사: 팔이 얼굴 앞에 오래 머물면 알아챈다', async () => {
  const { d, cx } = await setup();
  // 앞쪽 팔을 들어 아래팔을 얼굴 위에 1초 넘게 둔다.
  const up = d.fitter.fit(motion('bad_face', 40, { arm_R_up: -60, arm_R_lo: -130, weapon_R: 0 }), { raw: true }).clip;
  const r = checkClip(cx, up);
  assert.equal(line(r, 'face').pass, false, line(r, 'face').text); assert.ok(r.watch.includes('face'));
});

test('동작 검사: 팔꿈치를 끝까지 접어 뒤집힌 그림을 알아챈다', async () => {
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: true }));
  const r = checkClip(cx, broken(clip, 'bad_fold', c => { every(c, 'arm_R_lo', () => -178); every(c, 'arm_L_lo', () => 178); }));
  assert.equal(line(r, 'fold').pass, false, line(r, 'fold').text); assert.match(line(r, 'fold').where!, /arm_/);
});

test('동작 검사: 한 프레임만 튄 팔과, 처음과 끝이 이어지지 않는 도는 동작을 알아챈다', async () => {
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: true })), L = MOTION_LIMITS.jump.value;
  const spike = (k: number) => checkClip(cx, broken(clip, `spike_${k}`, c => every(c, 'arm_R_up', (v, f) => v + (f === 10 ? k : 0))));
  assert.equal(line(spike(L + 5), 'jump').pass, false); assert.match(line(spike(L + 5), 'jump').where!, /arm_R_up 10/);
  assert.equal(line(spike(L - 5), 'jump').pass, true);
  const seam = checkClip(cx, broken(clip, 'bad_seam', c => every(c, 'arm_R_up', (v, f) => v + f * 1.5)));
  assert.equal(line(seam, 'jump').pass, false); assert.match(line(seam, 'jump').where!, /이음매/);
});

test('동작 검사: 무릎이 허리 높이까지 올라오는 걷기를 알아챈다', async () => {
  const { clip, cx } = await good(walk());
  const r = checkClip(cx, broken(clip, 'bad_knee', c => { every(c, 'leg_R_up', (v, f) => (f === 6 ? -88 : v)); }));
  assert.equal(line(r, 'knee').pass, false); assert.ok(r.watch.includes('knee'));
});

test('동작 검사: 준비 동작 없이 바로 때리는 공격을 알아챈다', async () => {
  const { d, cx } = await setup();
  const m = thrust('bad_windup'); for (const c of ['arm_R_up', 'arm_R_lo', 'weapon_R', 'chest'] as const) m.ch[c] = m.ch[c]!.map((_, f) => (f < 9 ? m.ch[c]![0] : m.ch[c]![f]));
  const r = checkClip(cx, d.fitter.fit(m).clip);
  assert.equal(line(r, 'windup').pass, false, line(r, 'windup').text);
});

test('동작 검사: 출처가 없는 기준은 임시로 표시하고 합격을 가르지 않는다', async () => {
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: true }));
  const r = checkClip(cx, broken(clip, 'only_loose', c => { c.move = { ...c.move, hip: [new Array(30).fill(0), new Array(30).fill(cx.H * 0.06)] }; }));
  assert.equal(line(r, 'floor').provisional, true); assert.match(line(r, 'floor').text, /임시 기준/); assert.equal(r.pass, true);
  assert.equal(line(r, 'wrist').provisional, undefined);
  for (const [k, v] of Object.entries(MOTION_LIMITS) as Array<[string, MotionLimit]>) { assert.ok(v.about && v.unit, k); if ('source' in v) assert.ok(v.source!.length > 10, `${k}의 출처를 적어야 한다`); }
});
