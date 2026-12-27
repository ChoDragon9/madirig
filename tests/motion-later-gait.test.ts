// 바5, 사2, 사8, 사11, 사12, 사14, 사15, 사16, 아5, 아6: 일부러 틀리게 만든 동작은 걸리고, 맞는 동작은 통과한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dressed, Dressed, motion, puppetRig, quiet, thrust, walk } from './helpers/rigged.js';
import { packCharacter } from '../src/motion/pack.js';
import { Character } from '../src/player/actor.js';
import { RigClip } from '../src/player/clip.js';
import { checkClip, checkContext, CheckContext, MotionReport, resultOf } from '../src/motion/check.js';
import { gaitOf, pullOf, riseAgain } from '../src/motion/check-later-gait.js';
import { jointAngles } from '../src/motion/human.js';
import { unmeasured } from '../src/motion/look.js';
import { MOTION_LIMITS as L, MotionLimit, RuleId } from '../src/motion/rules.js';
import { GAIT2_LIMITS, GAIT2_RULES } from '../src/motion/rules-later-gait.js';
import { Motion, validateMotion } from '../src/motion/format.js';
import { validateSetup } from '../src/motion/setup.js';
import { main } from '../src/cli/main.js';

const IDS = Object.keys(GAIT2_RULES) as RuleId[];
let ready: Promise<{ d: Dressed; cx: CheckContext }> | null = null;
const setup = () => (ready ??= dressed().then(d => ({ d, cx: checkContext(d.rig, new Character(packCharacter('puppet', d.rig, [], d.images, 320, 'puppet.webp').data), d.solids, d.images, d.fitter.ground) })));
/** 동작을 입히고, 필요하면 한 군데를 망가뜨려 검사한다. more로 검사 환경(키, 무게중심)을 바꾼다. */
const check = async (m: Motion, f: (c: RigClip, cx: CheckContext) => void = () => {}, more: Partial<CheckContext> = {}): Promise<MotionReport> => { assert.deepEqual(validateMotion(m), []); const { d, cx } = await setup(), r = d.fitter.fit(m), c = JSON.parse(JSON.stringify(r.clip)) as RigClip; f(c, cx); return checkClip({ ...cx, ...more }, c, r); };
const lines = (r: MotionReport, id: RuleId) => r.checks.filter(c => c.id === id), line = (r: MotionReport, id: RuleId) => { const c = lines(r, id)[0]; assert.ok(c, `${id} 줄이 있어야 한다`); return c; };
const caught = (r: MotionReport, id: RuleId, grade: string): void => { const c = line(r, id); assert.equal(c.pass, false, `${id} 걸려야 한다: ${c.text}`); assert.equal(c.grade, grade, c.text); assert.equal(c.allowed, undefined); assert.ok(c.where, '어디인지 적는다'); };
const fine = (r: MotionReport, id: RuleId): void => { const c = line(r, id); assert.equal(c.pass, true, `${id} 통과해야 한다: ${c.text}`); assert.equal(c.skipped, undefined, `재기는 해야 한다: ${c.text}`); };
const unjudged = (r: MotionReport, id: RuleId, why: RegExp): void => { const c = line(r, id); assert.equal(c.skipped, true, c.text); assert.match(c.text, why); assert.equal(unmeasured(c), false, '잴 것이 없는 것은 사용자에게 묻지 않는다'); };
const every = (c: RigClip, bone: string, g: (f: number) => number): void => { c.rot[bone] = Array.from({ length: c.loop ? c.frames : c.frames + 1 }, (_, f) => g(f)); };

test('맞는 예: 보통의 서기, 걷기, 찌르기는 새 걷기·점프 검사에 하나도 걸리지 않는다', async () => {
  for (const m of [motion('idle', 30, {}, { loop: true }), walk(), thrust()]) { const r = await check(m, undefined, { heightM: 1.2 }), mine = r.checks.filter(c => IDS.includes(c.id)); assert.ok(mine.length, m.name); assert.deepEqual(mine.filter(c => !c.pass || unmeasured(c)).map(c => `${c.id} ${c.text}`), [], m.name); }
  assert.deepEqual([...new Set((await check(walk(), undefined, { heightM: 1.2 })).checks.map(c => c.id).filter(id => IDS.includes(id)))], ['바5', '사8', '사11', '사14', '사15', '사16', '사12'], '걷기에서 재는 것');
});

test('등급: 아5만 경고이고 나머지는 알림이라 합격을 막지 않는다. 출처 없는 기준은 임시라고 적는다', async () => {
  for (const id of IDS) assert.equal(GAIT2_RULES[id as keyof typeof GAIT2_RULES].grade, id === '아5' ? 'warn' : 'info', id);
  assert.deepEqual(Object.entries(GAIT2_LIMITS as Record<string, MotionLimit>).filter(([, v]) => !v.source).map(([k]) => k), ['trunkRun', 'strideWalk', 'pelvisBob', 'armSwingWalk', 'arcNoise', 'arcWindow', 'landKnee', 'landTime', 'landTogether']);
  const bow = await check(walk(), c => every(c, 'chest', () => 60)); caught(bow, '사12', 'info'); assert.equal(resultOf(bow.checks.filter(c => c.id === '사12')), 'pass');
});

/** 뜬 채 다리를 펴고(무릎 k도) 발목을 deg도 굽힌다. up이 0이면 디딘 발이다. */
const ankle = async (deg: number, knee: number, up: number): Promise<MotionReport> => {
  const { cx } = await setup(), rest = jointAngles(cx.dirs, { hip: 0, leg_R_up: 0, leg_R_lo: 0, foot_R: 0, leg_L_up: 0, leg_L_lo: 0, foot_L: 0 }), leg = ['leg_R_up', 'leg_R_lo'].reduce((a, b) => a + cx.rig.bones.find(q => q.name === b)!.len, 0);
  // 발은 바닥과 나란히 두고 다리 전체를 발 앞으로 기울인다. 몸은 다리가 기운 만큼 내린다.
  return check(motion('lean', 12, { 'hip.y': -up, 'ankle_R.y': -up, 'ankle_L.y': -up }), c => {
    for (const s of ['R', 'L'] as const) { const shin = deg - rest[`ankle_${s}`], thigh = shin - (knee - rest[`knee_${s}`]); every(c, `leg_${s}_up`, () => thigh); every(c, `leg_${s}_lo`, () => shin - thigh); every(c, `foot_${s}`, () => -shin); }
    if (!up) { const n = c.frames + 1; c.move = { ...c.move, hip: [new Array(n).fill(0), new Array(n).fill(leg * (1 - Math.cos((deg - rest.ankle_R) * Math.PI / 180)))] }; }
  });
};
test('바5 편 무릎의 발목: 무릎 5도로 디딘 발목 45도와 뗀 발목 35도는 알림, 15도와 25도는 통과, 쪼그려 앉은 50도는 보지 않는다', async () => {
  const bad = await ankle(45, 5, 0); caught(bad, '바5', 'info'); assert.match(line(bad, '바5').text, /디딘 발의 발목이 발등 쪽으로 45도/); fine(await ankle(15, 5, 0), '바5'); fine(await ankle(L.ankleStraightLoaded.value - 2, 5, 0), '바5');
  const up = await ankle(35, 5, 1); caught(up, '바5', 'info'); assert.match(line(up, '바5').text, /뗀 발/); fine(await ankle(25, 5, 1), '바5'); assert.equal(line(await ankle(35, 5, 0), '바5').pass, true, '디딘 발은 40도까지');
  unjudged(await ankle(50, 60, 1), '바5', /무릎을 편 때가 없음/);
});

/** 한 발이 땅에 share만큼 닿아 있는 걸음. */
const gait = (name: string, share: number, stride: number, frames = 16, more: Partial<Motion> = {}): Motion => {
  const half = stride * share / 2, foot = (f: number, ph: number): [number, number] => { const t = ((f / frames + ph) % 1 + 1) % 1; if (t <= share) return [half - stride * t, 0]; const u = (t - share) / (1 - share); return [-half + 2 * half * u * u * (3 - 2 * u), -0.25 * Math.sin(Math.PI * u)]; };
  return { ...motion(name, frames, { 'hip.y': 0.12, 'ankle_R.x': f => foot(f, 0)[0], 'ankle_R.y': f => foot(f, 0)[1], 'ankle_L.x': f => foot(f, 0.5)[0], 'ankle_L.y': f => foot(f, 0.5)[1] }, { loop: true, stride }), ...more };
};
test('사2 달리기의 뜨는 때: 달리기라고 적고 땅에 65% 닿아 있으면 알림, 35%면 통과. 걷기는 보지 않는다', async () => {
  const bad = await check(gait('run', 0.65, 1.6)); caught(bad, '사2', 'info'); assert.ok(Math.abs(line(bad, '사2').value - 0.65) < 0.08, line(bad, '사2').text); assert.equal(lines(bad, '사8').length, 0, '달리기는 디딘 무릎을 보지 않는다');
  const ok = await check(gait('run', 0.35, 1.6)); fine(ok, '사2'); assert.ok(Math.abs(line(ok, '사2').value - 0.35) < 0.08, line(ok, '사2').text); assert.equal(lines(await check(walk()), '사2').length, 0);
  // 여덟 장짜리도 가려내고, 기준과 한 장 안쪽으로 가까우면 말하지 않는다.
  fine(await check(gait('run', 0.4, 1.6, 8)), '사2'); caught(await check(gait('run', 0.625, 1.6, 8)), '사2', 'info'); unjudged(await check(gait('run', 0.5, 1.6)), '사2', /한 장 안쪽/);
});

test('걷기인지 달리기인지: 적힌 이름과 제목이 먼저고, 없으면 빠르기로 가른다', async () => {
  const { cx } = await setup(), of = (name: string, title: string | undefined, speed: number, loop = true) => gaitOf(cx, { name, title, speed: speed * cx.leg, loop, fps: 30, frames: 10, rot: {} });
  assert.equal(of('move', '걷기', 5), 'walk'); assert.equal(of('run', '달리기', 1), 'run'); assert.equal(of('move', undefined, 5), 'run'); assert.equal(of('move', undefined, 1), 'walk'); assert.equal(of('crunch', undefined, 1), 'walk'); assert.equal(of('run', undefined, 0), null); assert.equal(of('run', undefined, 3, false), null);
});

test('사8 디딘 무릎: 가장 펴진 순간에도 60도 넘게 굽은 걷기는 알림, 30도쯤이면 통과. 숨어 걷기라고 적으면 봐준다', async () => {
  const low = (y: number, allow?: Motion['allow']): Motion => { const w = walk(); return { ...w, ch: { ...w.ch, 'hip.y': new Array(24).fill(y) }, ...(allow ? { allow } : {}) }; };
  const bad = await check(low(0.3)); caught(bad, '사8', 'info'); assert.ok(line(bad, '사8').value > 55, line(bad, '사8').text); const ok = await check(low(0.09)); fine(ok, '사8'); assert.ok(line(ok, '사8').value > 15 && line(ok, '사8').value < 45, line(ok, '사8').text);
  assert.equal(line(await check(low(0.3, [{ rule: 'crouch', why: '풀숲에 숨어 걷기' }])), '사8').allowed, '풀숲에 숨어 걷기');
});

test('사11 걷는 빠르기: 다리에 견주어 너무 빠르면 알림, 1.0을 넘으면 크게 넘음. 키를 모르면 판정하지 않는다', async () => {
  const { d, cx } = await setup(), rise = (cx.ground.R + cx.ground.L) / 2 - (d.player.bonePoint('leg_R_up', d.player.restWorld)[1] + d.player.bonePoint('leg_L_up', d.player.restWorld)[1]) / 2, heightM = 0.4 * cx.H / rise;
  /** 다리 0.4m인 캐릭터가 초당 v미터로 걷는다. */
  const at = (v: number) => check({ ...walk(), title: '걷기' }, c => { c.speed = v / heightM * cx.H; }, { heightM });
  const bad = await at(3); caught(bad, '사11', 'info'); assert.ok(Math.abs(line(bad, '사11').value - 2.3) < 0.02, line(bad, '사11').text); assert.match(line(bad, '사11').text, /크게 넘음/);
  const mid = await at(1.6); caught(mid, '사11', 'info'); assert.ok(Math.abs(line(mid, '사11').value - 0.653) < 0.01); assert.doesNotMatch(line(mid, '사11').text, /크게/); const ok = await at(1); fine(ok, '사11'); assert.ok(Math.abs(line(ok, '사11').value - 0.255) < 0.01);
  unjudged(await check(walk()), '사11', /판정하지 않음: 캐릭터의 키를 모름.*heightM/);
});

test('사12 몸통과 머리: 40도 숙인 걷기와 35도 끄덕이는 머리는 알림, 몸통 10도와 머리 8도는 통과. 달리기는 25도까지', async () => {
  const both = (m: Motion, lean: number, nod: number) => check(m, c => { every(c, 'hip', () => lean); for (const s of ['R', 'L']) c.rot[`leg_${s}_up`] = (c.rot[`leg_${s}_up`] ?? new Array(c.frames).fill(0)).map(v => v - lean); every(c, 'chest', () => 0); every(c, 'head', f => -lean + nod / 2 * Math.sin(2 * Math.PI * f / c.frames)); });
  const bow = await both(walk(), 40, 0); caught(bow, '사12', 'info'); assert.match(line(bow, '사12').text, /평균 40도 앞으로/); assert.equal(line(bow, '사12').where, 'chest'); const nod = await both(walk(), 0, 35); caught(nod, '사12', 'info'); assert.equal(line(nod, '사12').where, 'head'); assert.ok(Math.abs(line(nod, '사12').value - 35) < 1.5);
  fine(await both(walk(), 10, 8), '사12'); caught(await both(walk(), 20, 0), '사12', 'info'); fine(await both(gait('run', 0.35, 1.6), 20, 0), '사12'); caught(await both(gait('run', 0.35, 1.6), 30, 0), '사12', 'info'); fine(await both(walk(), -10, 0), '사12');
  // 목 관절이 아니라 화면 기준: 몸통이 흔들려도 머리가 가만히 있으면 통과.
  fine(await check(walk(), c => { every(c, 'chest', f => 12 * Math.sin(2 * Math.PI * f / 24)); every(c, 'head', f => -12 * Math.sin(2 * Math.PI * f / 24)); }), '사12');
});


test('사14·사15·사16 걷기 보폭·골반·빈 팔: 영상보다 크게 벗어나면 알림만 내고, 보통 걷기와 달리기는 막지 않는다', async () => {
  const ok = await check(walk()); for (const id of ['사14', '사15', '사16'] as const) fine(ok, id);
  const wide = await check(walk(), (c, cx) => { c.speed = 2 * cx.leg * c.fps / c.frames; }); caught(wide, '사14', 'info'); assert.ok(Math.abs(line(wide, '사14').value - 2) < 0.01, line(wide, '사14').text); assert.equal(resultOf(lines(wide, '사14')), 'pass');
  const bob = await check(walk(), (c, cx) => { c.move = { ...c.move, hip: [c.move!.hip[0], c.move!.hip[1].map((v, f) => v + 0.06 * cx.leg * Math.sin(4 * Math.PI * f / c.frames))] }; }); caught(bob, '사15', 'info'); assert.ok(line(bob, '사15').value > 0.1, line(bob, '사15').text);
  const arm = await check(walk(), c => every(c, 'arm_L_up', f => 95 + 45 * Math.sin(2 * Math.PI * f / c.frames))); caught(arm, '사16', 'info'); assert.ok(Math.abs(line(arm, '사16').value - 90) < 2, line(arm, '사16').text);
  const run = await check(gait('run', 0.35, 1.6)); for (const id of ['사14', '사15', '사16'] as const) assert.equal(lines(run, id).length, 0, id);
});

/** 높이 h(키의 배)를 그대로 따라 뛰어올랐다 내려서는 동작. 앞뒤 네 프레임은 서 있다. */
const leap = (h: number[], allow?: Motion['allow'], knee = 0) => async (more: Partial<CheckContext> = {}): Promise<MotionReport> => {
  const n = h.length + 8, m = motion('hop', n, {}, { ...(allow ? { allow } : {}) });
  return check(m, (c, cx) => { const y = Array.from({ length: n + 1 }, (_, f) => -(h[f - 4] ?? 0) * cx.H), after = (f: number): number => f - 4 - h.length, bend = (f: number): number => (after(f) >= 0 ? knee * Math.min(1, (after(f) + 1) / 3) : 0), leg = cx.rig.bones.find(b => b.name === 'leg_R_up')!.len + cx.rig.bones.find(b => b.name === 'leg_R_lo')!.len;
    c.move = { hip: [new Array(n + 1).fill(0), y.map((v, f) => v + leg * (1 - Math.cos(bend(f) / 2 * Math.PI / 180)))] };
    if (knee) for (const s of ['R', 'L']) { const base = (b: string): number => c.rot[b]?.[0] ?? 0, u = base(`leg_${s}_up`), l = base(`leg_${s}_lo`), t = base(`foot_${s}`); every(c, `leg_${s}_up`, f => u - bend(f) / 2); every(c, `leg_${s}_lo`, f => l + bend(f)); every(c, `foot_${s}`, f => t - bend(f) / 2); } }, more);
};
/** 30fps에서 t초 동안 뜨는 포물선. g는 키/초². */
const arc = (n: number, g: number): number[] => Array.from({ length: n }, (_, i) => { const t = (i + 1) / 30, T = (n + 1) / 30; return g / 2 * t * (T - t); });
/** 꼭짓점들을 곧은 선으로 잇는다. */
const path = (...k: Array<[number, number]>): number[] => Array.from({ length: k[k.length - 1][0] - 1 }, (_, i) => { const f = i + 1, j = k.findIndex(q => q[0] >= f), [a, x] = k[j - 1], [b, y] = k[j]; return x + (y - x) * (f - a) / (b - a); });

test('아5 점프 곡선: 오르다 멈추고 다시 오르면 경고, 내려오다 다시 올라도 경고. 포물선과 꼭대기에서 오래 머무는 점프는 통과', async () => {
  const stall = path([0, 0], [5, 0.15], [11, 0.15], [16, 0.3], [24, 0]), bad = await leap(stall)(); caught(bad, '아5', 'warn'); assert.equal(bad.result, 'look'); assert.match(line(bad, '아5').where!, /^8프레임$/); assert.ok(Math.abs(line(bad, '아5').value - 0.15) < 0.02, line(bad, '아5').text);
  caught(await leap(path([0, 0], [6, 0.25], [10, 0.12], [15, 0.28], [22, 0]))(), '아5', 'warn'); fine(await leap(arc(15, 5.77))(), '아5');
  // 꼭대기에서 오래 머물고, 떨어질 때만 빠른 게임 점프.
  const hang = await leap(path([0, 0], [4, 0.2], [7, 0.27], [10, 0.29], [18, 0.29], [22, 0]))(); fine(hang, '아5'); fine(await leap(path([0, 0], [6, 0.25], [10, 0.25], [13, 0.12], [17, 0.12], [20, 0]))(), '아5');
  assert.equal(lines(await check(thrust()), '아5').length, 0, '뜨지 않는 동작에는 줄이 없다');
});

test('아5 봐주는 것과 못 재는 것: 이단 점프라고 적으면 봐주고, 골반으로만 재면 알림, 내내 떠 있으면 재지 않는다', async () => {
  const twice = path([0, 0], [6, 0.25], [10, 0.12], [15, 0.28], [22, 0]); assert.equal(line(await leap(twice, [{ rule: 'midair', why: '이단 점프' }])(), '아5').allowed, '이단 점프');
  const hip = await leap(twice)({ mass: [] }); caught(hip, '아5', 'info'); assert.match(line(hip, '아5').text, /골반이/); assert.equal(resultOf(lines(hip, '아5')), 'pass');
  unjudged(await check(motion('fall', 8, { 'hip.y': -0.5, 'ankle_R.y': -0.5, 'ankle_L.y': -0.5 }, { loop: true })), '아5', /바닥에 닿는 때가 없는/);
  const still = await leap(new Array(8).fill(0.05))(); unjudged(still, '아5', /높이가 거의 그대로/);
});

test('아5 높이만 넣어: 흔들림 1%는 봐주고 넘으면 잡는다. 어떤 중력의 포물선도 잡지 않는다', () => {
  const dip = (k: number): number[] => path([0, 0], [6, 0.2], [9, 0.2 - k], [12, 0.2], [18, 0]); assert.equal(riseAgain(dip(0.008), 30), null); assert.equal(riseAgain(dip(0.015), 30)!.at, 8);
  for (const fps of [12, 24, 30, 60]) for (const g of [0.5, 1.5, 5.77, 12, 40]) for (const T of [0.3, 0.6, 1.2]) { const n = Math.round(T * fps); assert.equal(riseAgain(Array.from({ length: n }, (_, i) => g / 2 * (i / fps) * (T - i / fps)), fps), null, `${fps}fps ${g} ${T}`); }
  assert.ok(riseAgain(path([0, 0], [10, 0.15], [22, 0.15], [32, 0.3], [48, 0]), 60)); assert.equal(riseAgain([0], 30), null);
  assert.equal(riseAgain(Array.from({ length: 12 }, (_, i) => 0.3 * (i / 11) ** 2), 30), null, '천천히 떠오르기 시작한 것은 멈춘 것이 아니다');
});

test('아5 점프 중력: 키를 적으면 숫자만 적고 합격과 상관없다. 키가 없으면 판정하지 않는다', async () => {
  const at = async (g: number, heightM?: number) => lines(await leap(arc(17, g / (heightM ?? 1.7)))(heightM ? { heightM } : {}), '아5')[1];
  const real = await at(9.81, 1.7); assert.ok(Math.abs(real.value - 9.81) < 0.15, real.text); assert.match(real.text, /범위 9~12\.7m\/s² 안/); const far = await at(30, 1.2); assert.match(far.text, /밖/); assert.ok(Math.abs(far.value - 30) < 0.5); assert.equal(far.pass, true); assert.equal(far.grade, 'info');
  const none = await at(9.81); assert.equal(none.skipped, true); assert.match(none.text, /판정하지 않음.*heightM/); assert.equal(unmeasured(none), false);
  assert.ok(Math.abs(pullOf(arc(12, 7), 30)! - 7) < 1e-6); assert.equal(pullOf([0, 1, 0], 30), null);
});

test('아6 착지 무릎: 닿은 뒤에도 다리를 편 채면 알림, 45도와 80도 굽히면 통과', async () => {
  const jump = arc(15, 5.77), bad = await leap(jump, undefined, 0)(); caught(bad, '아6', 'info'); assert.ok(line(bad, '아6').value < 15, line(bad, '아6').text); assert.match(line(bad, '아6').where!, /^(18|19)프레임부터$/);
  for (const k of [45, 80]) { const ok = await leap(jump, undefined, k)(); fine(ok, '아6'); assert.ok(Math.abs(line(ok, '아6').value - k) < 12, line(ok, '아6').text); assert.match(line(ok, '아6').text, /골반은 키의 [1-9]/); }
  assert.equal(resultOf(lines(bad, '아6')), 'pass');
});

test('아6 못 재는 착지: 낮은 폴짝, 공중에서 끝나는 동작, 한 발씩 내려오는 착지, 구르는 착지는 재지 않는다', async () => {
  unjudged(await leap(arc(7, 5.77))(), '아6', /견줄 자료가 없음/); unjudged(await check(motion('jump', 10, { 'hip.y': f => -0.06 * f, 'ankle_R.y': f => -0.06 * f, 'ankle_L.y': f => -0.06 * f })), '아6', /공중에서 끝남/);
  // 오른발만 먼저 닿고, 왼발은 0.3초 넘게 든 채.
  const one = await check(motion('hop', 30, {}), (c, cx) => { const y = Array.from({ length: 31 }, (_, f) => -(arc(15, 5.77)[f - 4] ?? 0) * cx.H); c.move = { hip: [new Array(31).fill(0), y] }; every(c, 'leg_L_up', f => (f > 4 && f < 30 ? -50 : 0)); every(c, 'leg_L_lo', f => (f > 4 && f < 30 ? 80 : 0)); }); unjudged(one, '아6', /한 발씩/);
  const roll = await check(motion('roll', 30, {}), (c, cx) => { c.move = { hip: [new Array(31).fill(0), Array.from({ length: 31 }, (_, f) => (f > 18 ? 0.25 : -(arc(15, 5.77)[f - 4] ?? 0)) * cx.H)] }; every(c, 'hip', f => (f > 6 ? 60 : f * 10)); }); unjudged(roll, '아6', /발로 내려서지 않음/);
});

test('heightM: 0보다 큰 숫자만 받고, 꾸밈 설정에 남아 다시 돌릴 때도 쓰인다', async () => {
  const bad = (heightM: unknown): string => validateSetup({ heightM }, new Map(), []).join(); assert.equal(bad(1.2), ''); for (const v of [0, -1, '1.2', 120, null]) assert.match(bad(v), /heightM/, String(v)); assert.match(validateSetup({ height: 1 }, new Map(), []).join(), /모르는 항목/);
  assert.equal((await dressed({ heightM: 1.2 })).setup.heightM, 1.2); assert.ok(!('heightM' in (await dressed()).setup));
});

test('animate: setup.json에 적은 키로 걷는 빠르기를 재고, 결과의 setup.json에도 남긴다', async () => {
  const at = await mkdtemp(join(tmpdir(), 'madirig-gait-')), file = join(at, 'in.json'), dir = join(at, 'out'), { dir: rig } = await puppetRig(); await writeFile(file, JSON.stringify({ heightM: 1.2 }));
  await quiet(() => main(['animate', rig, '--style', 'spear', '--only', 'idle,move', '--setup', file, '--no-preview', '--out', dir]));
  const rep = JSON.parse(await readFile(join(dir, 'motion-report.json'), 'utf8')) as { motions: MotionReport[] }, c = line(rep.motions.find(m => m.name === 'move')!, '사11'); assert.equal(c.skipped, undefined, c.text); assert.match(c.text, /프루드 수/);
  assert.equal((JSON.parse(await readFile(join(dir, 'setup.json'), 'utf8')) as { heightM?: number }).heightM, 1.2);
});
