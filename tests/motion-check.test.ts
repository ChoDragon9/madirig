// 동작 검사: 검사마다 제대로 된 동작은 통과하고, 일부러 틀리게 만든 동작은 걸린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dressed, motion, thrust, walk, Dressed } from './helpers/rigged.js';
import { packCharacter } from '../src/motion/pack.js';
import { Character } from '../src/player/actor.js';
import { RigClip } from '../src/player/clip.js';
import { checkClip, checkContext, CheckContext, MotionCheckKey, MotionReport, MOTION_LIMITS, MOTION_MEASURES, MotionLimit } from '../src/motion/check.js';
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
  assert.equal(line(r, 'skate').pass, true, '빠르기만 보면 놓친다'); assert.equal(line(r, 'slide').pass, false); assert.equal(r.pass, false);
});

test('동작 검사: 한순간 빠르게 미끄러진 발은 멀리 가지 않아도 알린다', async () => {
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: false })), H = cx.H, L = MOTION_LIMITS;
  const kick = (k: number) => checkClip(cx, broken(clip, `kick_${k}`, c => { c.move = { ...c.move, hip: [Array.from({ length: 31 }, (_, f) => (c.move?.hip?.[0][f] ?? 0) + (f > 10 ? L.slideSpeed.value * k * H / clip.fps : 0)), c.move?.hip?.[1] ?? new Array(31).fill(0)] }; }));
  const fast = kick(1.3); assert.equal(line(fast, 'slide').pass, true, '밀린 거리는 기준 안이다'); assert.equal(line(fast, 'skate').pass, false); assert.ok(fast.watch.includes('skate')); assert.equal(fast.pass, true, '빠르기 기준은 합격선의 출처가 없어 알리기만 한다');
  assert.equal(line(kick(0.7), 'skate').pass, true);
});

test('동작 검사: 두 발을 바닥에서 살짝 띄워 놓고 미끄러져도 걸린다. 제대로 뛴 것은 걸리지 않는다', async () => {
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: false })), H = cx.H, T = MOTION_MEASURES.touch.value;
  // 열 프레임 동안 몸을 h만큼 띄운 채 앞으로 0.3키 옮긴다.
  const go = (h: (t: number) => number) => checkClip(cx, broken(clip, 'hover', c => { const x = c.move?.hip?.[0] ?? new Array(31).fill(0), y = c.move?.hip?.[1] ?? new Array(31).fill(0), t = (f: number): number => Math.max(0, Math.min(1, (f - 10) / 10)); c.move = { ...c.move, hip: [x.map((v, f) => v + 0.3 * H * t(f)), y.map((v, f) => v - (t(f) > 0 && t(f) < 1 ? h(t(f)) : 0) * H)] }; }));
  const hover = go(() => T * 1.3); assert.equal(line(hover, 'slide').pass, false, line(hover, 'slide').text); assert.equal(hover.pass, false);
  const T2 = (10 / 30) ** 2, top = MOTION_MEASURES.gravity.value * T2 / 8; const leap = go(t => Math.max(T * 1.3, top * 4 * t * (1 - t))); assert.equal(line(leap, 'slide').pass, true, line(leap, 'slide').text);
});

test('동작 검사: 거꾸로 돌린 걷기는 미끄러짐에 걸린다', async () => {
  const { clip, cx } = await good(walk()), r = checkClip(cx, broken(clip, 'moonwalk', c => { for (const v of Object.values(c.rot)) v.reverse(); for (const [x, y] of Object.values(c.move ?? {})) { x.reverse(); y.reverse(); } }));
  assert.equal(line(r, 'slide').pass, false, line(r, 'slide').text); assert.equal(r.pass, false);
});

test('동작 검사: 앞으로 나아가는 동작도 나아간 만큼을 넣어 미끄러짐을 잰다', async () => {
  const lunge = motion('dash', 16, { 'ankle_R.y': f => (f > 3 && f < 11 ? -0.12 : 0), 'ankle_L.y': f => (f > 3 && f < 11 ? -0.12 : 0) }, { travel: 1 }), { clip, report, cx } = await good(lunge);
  assert.equal(line(report, 'slide').info, undefined); assert.equal(line(report, 'slide').pass, true, line(report, 'slide').text);
  const r = checkClip(cx, broken(clip, 'bad_dash', c => { c.path = c.path!.map((_, f) => c.travel! * f / c.frames); })); assert.equal(line(r, 'slide').pass, false, '디딘 동안에도 나아가면 끌린다');
});

test('동작 검사: 발 미끄러짐을 재지 못한 동작은 재지 못했다고 적는다', async () => {
  const { report } = await good(motion('lie', 10, { hip: -80, 'hip.y': 0.7 })); assert.equal(line(report, 'slide').info, true); assert.match(line(report, 'slide').text, /재지 못함/);
});

test('동작 검사: 바닥 아래로 내려간 몸을 알아챈다', async () => {
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: true }));
  const soft = (k: number) => line(checkClip(cx, broken(clip, `soft_${k}`, c => { const n = c.frames; c.move = { ...c.move, hip: [new Array(n).fill(0), new Array(n).fill(cx.H * k)] }; })), 'floor');
  // 천은 몸보다 봐 주는 폭이 넓지만, 그 폭을 넘으면 어느 천인지 말한다. 망토 끝은 발보다 위에 있다.
  assert.match(soft(0.7).text, /천과 머리카락은 [1-9]\d/);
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
  // 본래 빠른 아래팔은 더 봐 준다.
  const fast = MOTION_LIMITS.jumpFast.value, flick = (k: number) => line(checkClip(cx, broken(clip, `flick_${k}`, c => every(c, 'arm_R_lo', (v, f) => v + (f === 10 ? k : 0)))), 'jump'); assert.equal(flick(L + 5).pass, true); assert.equal(flick(fast + 5).pass, false); assert.match(flick(fast + 5).where!, /(arm_R_lo|hand_R|weapon_R) 10/);
  const seam = checkClip(cx, broken(clip, 'bad_seam', c => every(c, 'arm_R_up', (v, f) => v + f * 1.5)));
  assert.equal(line(seam, 'jump').pass, false); assert.match(line(seam, 'jump').where!, /이음매/);
});

test('동작 검사: 한쪽으로만 뚝 돌아간 팔과 몸, 한 번에 옮겨진 몸을 알아챈다', async () => {
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: false })), L = MOTION_LIMITS;
  const step = (bone: string, k: number) => { const q = checkClip(cx, broken(clip, `step_${bone}_${k}`, c => every(c, bone, (v, f) => v + (f >= 10 ? k : 0)))); return line(q, 'snap'); };
  assert.equal(step('arm_R_up', L.snapArm.value + 5).pass, false); assert.match(step('arm_R_up', L.snapArm.value + 5).where!, /arm_R_up 10/); assert.equal(step('arm_R_up', L.snapArm.value - 5).pass, true);
  assert.equal(step('chest', L.snap.value + 5).pass, false); assert.equal(step('chest', L.snap.value - 5).pass, true);
  const hop = checkClip(cx, broken(clip, 'warp', c => { c.move = { ...c.move, hip: [new Array(31).fill(0).map((_, f) => (f >= 10 ? cx.H * (L.snapMove.value + 0.02) : 0)), new Array(31).fill(0)] }; })); assert.equal(line(hop, 'snap').pass, false); assert.match(line(hop, 'snap').where!, /hip 10/); assert.ok(hop.watch.includes('snap'));
});

test('동작 검사: 관절 범위를 많이 넘어 잘라낸 동작과, 주먹 안에서 무기가 돈 각도를 알린다', async () => {
  const { report } = await good(motion('bad_head', 10, { head: 150 })); assert.equal(line(report, 'cut').pass, false); assert.match(line(report, 'cut').where!, /head/); assert.ok(report.watch.includes('cut'));
  const spin = (await good(motion('spin', 10, { weapon_R: 170 }))).report, g = line(spin, 'grip'); assert.equal(g.info, true); assert.ok(g.value > 60, g.text); assert.ok(!spin.watch.includes('grip'), '기준이 없으니 잰 값만 적는다');
});

test('동작 검사: 무릎이 허리 높이까지 올라오는 걷기를 알아챈다', async () => {
  const { clip, cx } = await good(walk());
  const r = checkClip(cx, broken(clip, 'bad_knee', c => { every(c, 'leg_R_up', (v, f) => (f === 6 ? -88 : v)); }));
  assert.equal(line(r, 'knee').pass, false); assert.ok(r.watch.includes('knee'));
  // 달리기는 무릎이 더 올라와도 되지만 고관절보다 위로는 안 된다.
  const run = (await good({ ...walk('run', 12, 2.4), fps: 30 })).clip, high = (k: number) => line(checkClip(cx, broken(run, `run_${k}`, c => { every(c, 'leg_R_up', (v, f) => (f === 3 ? k : v)); })), 'knee');
  assert.match(high(-70).text, /달리기/); assert.equal(high(-70).pass, true, high(-70).text); assert.equal(high(-125).pass, false, high(-125).text);
});

test('동작 검사: 준비 동작 없이 바로 때리는 공격을 알아챈다', async () => {
  const { d, cx } = await setup();
  const m = thrust('bad_windup'); for (const c of ['arm_R_up', 'arm_R_lo', 'weapon_R', 'chest'] as const) m.ch[c] = m.ch[c]!.map((_, f) => (f < 9 ? m.ch[c]![0] : m.ch[c]![f]));
  const r = checkClip(cx, d.fitter.fit(m).clip);
  assert.equal(line(r, 'windup').pass, false, line(r, 'windup').text);
});

test('동작 검사: 기준값을 느슨하게 바꾸면 드러난다. 누가 봐도 틀린 동작은 숫자와 상관없이 걸린다', async () => {
  // 다른 테스트는 기준표의 값을 기준으로 틀린 동작을 만들어서, 값을 크게 바꿔도 통과할 수 있다. 여기서는 값을 못 박는다.
  assert.deepEqual(Object.fromEntries(Object.entries(MOTION_LIMITS).map(([k, v]) => [k, v.value])), { wrist: 54, slideTotal: 0.0124, slideSpeed: 0.118, floor: 0.02, floorSoft: 0.12, face: 0.3, fold: 0.02, jump: 30, jumpFast: 45, snap: 60, snapArm: 120, snapMove: 0.2, cut: 45, knee: 0.3, kneeRun: 0, windup: 0.03 });
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: false }));
  assert.equal(line(checkClip(cx, broken(clip, 'wrist90', c => every(c, 'hand_R', () => 90))), 'wrist').pass, false);
  assert.equal(line(checkClip(cx, broken(clip, 'warp_half', c => { c.move = { ...c.move, hip: [Array.from({ length: 31 }, (_, f) => (f >= 10 ? cx.H * 0.5 : 0)), new Array(31).fill(0)] }; })), 'snap').pass, false);
  // 바닥 아래까지 늘어진 긴 망토: 몸은 바닥 위에 있어도 알린다.
  const e = await dressed({ place: { cape: { at: [75, 10], on: 'hip', layer: 'back', scale: 2.6 } } }), ce = new Character(packCharacter('p', e.rig, [], e.images, 256, 'p.webp').data), q = checkClip(checkContext(e.rig, ce, e.solids, e.images, e.fitter.ground), e.fitter.fit(motion('idle', 10)).clip), f = line(q, 'floor');
  assert.equal(f.pass, false, f.text); assert.match(f.where!, /cape/); assert.match(f.text, /몸과 무기는 가장 깊이 키의 [01]\./);
});

test('동작 검사: 출처가 없는 기준은 임시로 표시하고 합격을 가르지 않는다', async () => {
  const { clip, cx } = await good(motion('idle', 30, {}, { loop: true }));
  const r = checkClip(cx, broken(clip, 'only_loose', c => { c.move = { ...c.move, hip: [new Array(30).fill(0), new Array(30).fill(cx.H * 0.06)] }; }));
  assert.equal(line(r, 'floor').provisional, true); assert.match(line(r, 'floor').text, /임시 기준/); assert.equal(r.pass, true);
  assert.equal(line(r, 'wrist').provisional, undefined);
  for (const [k, v] of Object.entries(MOTION_LIMITS) as Array<[string, MotionLimit]>) { assert.ok(v.about && v.unit, k); if ('source' in v) assert.ok(v.source!.length > 10, `${k}의 출처를 적어야 한다`); }
  for (const [k, v] of Object.entries(MOTION_MEASURES) as Array<[string, MotionLimit]>) assert.ok(v.about && v.unit, k);
});
