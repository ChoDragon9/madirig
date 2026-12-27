// 동작 검사: 기준표의 번호마다, 표에 적힌 틀린 예는 걸리고 맞는 예는 통과한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dressed, motion, thrust, walk, Dressed } from './helpers/rigged.js';
import { packCharacter } from '../src/motion/pack.js';
import { Character, CharacterData } from '../src/player/actor.js';
import { RigClip } from '../src/player/clip.js';
import { checkClip, checkContext, checkMotions, CheckContext, MotionReport, openLines, resultOf } from '../src/motion/check.js';
import { atlasMismatch, checkJoining, exportShift, standings } from '../src/motion/check-set.js';
import { jointAngles } from '../src/motion/human.js';
import { judge, looksOf } from '../src/motion/look.js';
import { ALLOWS, MOTION_LIMITS as L, MOTION_MEASURES, MOTION_RULES, MotionLimit, RuleId, RULE_IDS, validateAllow } from '../src/motion/rules.js';
import { Motion, validateMotion } from '../src/motion/format.js';
import { GAIT2_LIMITS } from '../src/motion/rules-later-gait.js';
import { ACT2_LIMITS } from '../src/motion/rules-later-act.js';
import { FACE_LIMITS } from '../src/motion/rules-face.js';
import { CLOTH_LIMITS } from '../src/motion/rules-cloth.js';
import { FitResult } from '../src/motion/fit.js';
import { STYLES } from '../src/motion/library.js';
import { styleMotions } from '../src/cli/animate.js';

let ready: Promise<{ d: Dressed; cx: CheckContext }> | null = null;
const context = (d: Dressed): CheckContext => checkContext(d.rig, new Character(packCharacter('puppet', d.rig, [], d.images, 320, 'puppet.webp').data), d.solids, d.images, d.fitter.ground);
const setup = (): Promise<{ d: Dressed; cx: CheckContext }> => (ready ??= dressed().then(d => ({ d, cx: context(d) })));
const line = (r: MotionReport, id: RuleId) => { const c = r.checks.find(q => q.id === id && !q.skipped && q.grade !== 'info') ?? r.checks.find(q => q.id === id); assert.ok(c, `${id} 검사가 있어야 한다`); return c; };
const fit = async (m: Motion): Promise<FitResult> => { assert.deepEqual(validateMotion(m), []); return (await setup()).d.fitter.fit(m); };
/** 동작을 입혀 검사한다. */
const check = async (m: Motion): Promise<MotionReport> => { const r = await fit(m); return checkClip((await setup()).cx, r.clip, r); };
/** 입힌 동작의 한 군데를 망가뜨려 검사한다. */
const spoil = async (m: Motion, f: (c: RigClip, H: number) => void, name = 'bad'): Promise<MotionReport> => { const { cx } = await setup(), r = await fit(m), c = JSON.parse(JSON.stringify(r.clip)) as RigClip; c.name = name; f(c, cx.H); return checkClip(cx, c, r); };
const len = (c: RigClip): number => (c.loop ? c.frames : c.frames + 1);
const every = (c: RigClip, bone: string, g: (v: number, f: number) => number): void => { c.rot[bone] = Array.from({ length: len(c) }, (_, f) => g(c.rot[bone]?.[f] ?? 0, f)); };
const shift = (c: RigClip, x: (f: number) => number, y: (f: number) => number, bone = 'hip'): void => { const n = len(c), m = c.move?.[bone] ?? [new Array(n).fill(0), new Array(n).fill(0)]; c.move = { ...c.move, [bone]: [m[0].map((v, f) => v + x(f)), m[1].map((v, f) => v + y(f))] }; };
const idle = (n = 30, loop = true): Motion => motion('idle', n, {}, { loop });
const none = (): number => 0;
const caught = (r: MotionReport, id: RuleId, grade: string, msg?: string): void => { const c = line(r, id); assert.equal(c.pass, false, `${id} 걸려야 한다: ${c.text}`); assert.equal(c.grade, grade, `${c.text} ${msg ?? ''}`); assert.equal(c.allowed, undefined); };
const fine = (r: MotionReport, id: RuleId): void => { const c = line(r, id); assert.equal(c.pass, true, `${id} 통과해야 한다: ${c.text} ${c.where ?? ''}`); };

test('맞는 예: 제대로 된 서기, 걷기, 공격은 모든 검사를 통과한다', async () => {
  for (const m of [idle(), walk(), thrust()]) { const r = await check(m); assert.deepEqual(r.checks.filter(c => !c.pass && c.id !== '차4').map(c => `${c.id} ${c.text} ${c.where}`), [], m.name); assert.equal(r.result, 'look', '앞뒤는 늘 그림을 보고 답한다'); assert.equal(resultOf(r.checks.filter(c => c.id !== '차4')), 'pass'); }
});

test('맞는 예: 함께 넣어 둔 기본 동작은 어느 것도 오류로 막히지 않는다', async () => {
  const bad: string[] = []; let n = 0;
  for (const style of Object.keys(STYLES)) for (const m of await styleMotions(style)) { n++; const r = await check(m); for (const c of r.checks) if (!c.pass && c.grade === 'error' && !c.allowed) bad.push(`${style} ${m.name}: ${c.id} ${c.text} ${c.where ?? ''}`); }
  assert.ok(n >= 19 * 11, `${n}개`); assert.deepEqual(bad, []);
});

test('마3 먼 길로 도는 키: 170도에서 -170도로 적힌 팔은 경고, 한 바퀴 돈다고 적은 것은 봐준다', async () => {
  const jump = (allow?: Motion['allow']) => spoil({ ...idle(), ...(allow ? { allow } : {}) }, c => every(c, 'arm_R_up', (_, f) => (f < 10 ? 170 : -170)));
  const r = await jump(); caught(r, '마3', 'warn'); assert.match(line(r, '마3').where!, /arm_R_up 10/); assert.ok(line(r, '마3').value > 330);
  const ok = await jump([{ rule: 'spin', why: '창을 한 바퀴 돌리는 연출' }]); assert.equal(line(ok, '마3').allowed, '창을 한 바퀴 돌리는 연출'); fine(await check(idle()), '마3');
  // 180도를 넘어가며 적힌 각도는 가까운 길로 잇고, 그랬다고 숫자를 적는다.
  const got = await check(motion('flip', 20, { weapon_R: f => (f < 10 ? 170 : -170) })), l = got.checks.filter(c => c.id === '마3' && c.grade === 'info'); assert.equal(l.length, 1); fine(got, '마3'); assert.match(l[0].text, /weapon_R이 한 프레임에 340도 건너뛰어, 가까운 길 20도로/); assert.equal(l[0].where, 'weapon_R 10프레임');
});

test('마4 내보낸 파일: 도는 방향이 뒤집힌 동작, 빠진 파츠, 좌우가 바뀐 그림은 걸리고, 소수를 줄여 적은 것은 통과한다', async () => {
  const { d, cx } = await setup(), fits = [thrust(), walk()].map(m => d.fitter.fit(m)), clips = fits.map(f => f.clip), pk = packCharacter('p', d.rig, clips, d.images, 320, 'p.webp'), ship = (): CharacterData => JSON.parse(JSON.stringify(pk.data)) as CharacterData;
  const good = ship(); for (const c of Object.values(good.clips)) for (const v of Object.values(c.rot)) v.forEach((q, i) => { v[i] = Math.round(q * 1000) / 1000; });
  assert.ok(exportShift(d.rig, clips, good).shift * MOTION_MEASURES.view.value < 0.1); assert.equal(checkMotions(cx, fits, { data: good, atlas: pk.atlas }).whole.find(c => c.id === '마4')!.pass, true);
  const flip = ship(); flip.clips.attack_1.rot.arm_R_up = flip.clips.attack_1.rot.arm_R_up.map(v => -v); const w = checkMotions(cx, fits, { data: flip, atlas: pk.atlas }), l = w.whole.find(c => c.id === '마4')!; assert.equal(l.pass, false); assert.equal(l.grade, 'error'); assert.match(l.where!, /attack_1/); assert.equal(w.result, 'fail');
  const gone = ship(); delete gone.clips.move; gone.rig.parts = gone.rig.parts.filter(p => p.name !== 'hand_R'); assert.deepEqual(exportShift(d.rig, clips, gone).missing.sort(), ['hand_R', 'move']);
  const near = ship(); near.clips.move.move!.hip[0] = near.clips.move.move!.hip[0].map(v => v + 0.1); const tiny = checkMotions(cx, fits, { data: near, atlas: pk.atlas }).whole.filter(c => c.id === '마4'); assert.ok(tiny.every(c => c.pass)); assert.ok(tiny.some(c => c.grade === 'info'), '1px보다 작아도 키의 1/18,000보다 크면 숫자를 적는다'); assert.ok(!checkMotions(cx, fits, { data: ship(), atlas: pk.atlas }).whole.some(c => c.id === '마4' && c.grade === 'info'));
  assert.ok(atlasMismatch(d.rig, pk.data, d.images, pk.atlas).share < L.atlas.value);
  const mirror = { ...pk.atlas, data: new Uint8ClampedArray(pk.atlas.data) }; for (let y = 0; y < mirror.h; y++) for (let x = 0; x < mirror.w; x++) mirror.data.set(pk.atlas.data.subarray((y * mirror.w + x) * 4, (y * mirror.w + x) * 4 + 4), (y * mirror.w + mirror.w - 1 - x) * 4);
  assert.ok(atlasMismatch(d.rig, pk.data, d.images, mirror).share > L.atlas.value); assert.equal(checkMotions(cx, fits, { data: ship(), atlas: mirror }).whole.find(c => c.id === '마4' && !c.pass)?.grade, 'warn');
});

test('바1 사람의 관절 범위: 자르기 전에 받은 동작을 잰다. 목이 80도 꺾이면 경고, 머리 위로 든 팔은 통과', async () => {
  const r = await check(motion('neck', 10, { head: 80 })); caught(r, '바1', 'warn'); assert.match(line(r, '바1').text, /받은 동작의 목 80도/);
  fine(await check(motion('up', 10, { arm_R_up: -88, arm_R_lo: -92, weapon_R: -90 })), '바1');
  // 관절마다 기준 바로 위와 아래.
  const at = async (over: Parameters<typeof motion>[2], ok: boolean): Promise<void> => { const q = line(await check(motion('q', 8, over)), '바1'); assert.equal(q.pass, ok, `${JSON.stringify(over)} ${q.text}`); };
  await at({ head: L.neck.value - 2 }, true); await at({ head: L.neck.value + 2 }, false); await at({ head: -L.neck.value - 2 }, false);
  await at({ chest: -L.trunkBack.value + 2, head: -20 }, true); await at({ chest: -L.trunkBack.value - 2, head: -20 }, false); await at({ chest: L.trunkFront.value + 2, head: 80 }, false);
  await at({ arm_R_up: 90, arm_R_lo: 90 - L.elbowFlex.value + 2 }, true); await at({ arm_R_up: 90, arm_R_lo: 90 - L.elbowFlex.value - 2 }, false);
  const swing = (top: number) => ({ arm_R_up: (f: number) => 90 - top * Math.min(1, f / 6) }); await at(swing(L.shoulderUp.value - 2), true); await at(swing(L.shoulderUp.value + 2), false);
});

test('바1 다리: 그려진 자세의 고관절, 무릎, 발목도 잰다', async () => {
  const { cx } = await setup(), at = async (f: (c: RigClip) => void, want: string): Promise<void> => { const r = await spoil(motion('air', 10, { 'hip.y': -1, 'ankle_R.y': -1, 'ankle_L.y': -1 }), f); assert.equal(line(r, '바1').pass, false, line(r, '바1').text); assert.match(line(r, '바1').text, new RegExp(want)); };
  const rest = jointAngles(cx.dirs, { hip: 0, chest: 0, head: 0, leg_R_up: 0, leg_R_lo: 0, foot_R: 0, arm_R_up: 0, arm_R_lo: 0, hand_R: 0 });
  await at(c => every(c, 'leg_R_lo', () => L.kneeFlex.value + 4 - rest.knee_R), '무릎'); await at(c => { every(c, 'leg_R_up', () => -(L.hipFlex.value + 4 - rest.hip_R)); every(c, 'leg_R_lo', () => 60); }, '고관절'); await at(c => every(c, 'leg_R_up', () => L.hipBack.value + 6 + rest.hip_R), '뒤로 뻗은');
  await at(c => every(c, 'foot_R', () => -(L.ankleUp.value + 6)), '발등'); await at(c => every(c, 'foot_R', () => L.ankleDown.value + 20), '발끝');
});

test('바1 발목: 디딘 발은 60도, 뗀 발은 48도까지다. 쪼그려 앉아 55도 굽은 디딘 발목은 통과, 같은 각도의 뜬 발과 65도 굽은 디딘 발목은 경고', async () => {
  const { cx } = await setup(), rest = jointAngles(cx.dirs, { hip: 0, leg_R_up: 0, leg_R_lo: 0, foot_R: 0 }).ankle_R;
  const len = (b: string): number => cx.rig.bones.find(q => q.name === b)!.len, leg = len('leg_R_up') + len('leg_R_lo');
  // 허벅지는 앞으로, 정강이는 뒤로 같은 만큼 기울여 쪼그려 앉는다. 발은 거꾸로 돌려 바닥과 나란히 두고, 다리가 짧아진 만큼 몸을 내린다.
  const squat = (deg: number, up = 0) => spoil(motion('squat', 12, { 'hip.y': -up, 'ankle_R.y': -up, 'ankle_L.y': -up }), c => {
    for (const s of ['R', 'L']) { every(c, `leg_${s}_up`, () => -deg - rest); every(c, `leg_${s}_lo`, () => 2 * (deg - rest)); every(c, `foot_${s}`, () => -(deg - rest)); }
    if (!up) shift(c, none, () => leg * (1 - Math.cos((deg - rest) * Math.PI / 180)));
  });
  const ankle = async (deg: number, up = 0) => { const q = line(await squat(deg, up), '바1'); return q.pass || !/발목/.test(q.text); };
  assert.equal(await ankle(55), true, '디딘 55도'); assert.equal(await ankle(55, 1), false, '뜬 55도'); assert.equal(await ankle(65), false, '디딘 65도'); assert.equal(await ankle(45, 1), true, '뜬 45도');
});

test('바2 말없이 잘라 낸 각도: 리그가 못 하는 자세는 얼마를 어디서 잘랐는지 알린다. 자른 곳이 없으면 통과', async () => {
  const r = await check(motion('nod', 20, { head: f => (f === 7 ? 40 : 0) })), c = line(r, '바2'); caught(r, '바2', 'warn'); assert.match(c.where!, /head 7프레임/); assert.ok(Math.abs(c.value - 15) < 0.6, c.text);
  caught(await check(motion('small', 10, { head: 27 })), '바2', 'warn', '조금 자른 것도 알린다'); fine(await check(walk()), '바2');
  // 맞추기가 말없이 바로잡은 것도 고친 양을 적는다. 몸 비율로 생길 만한 만큼은 숫자만, 그보다 많으면 경고.
  const fixes = (r: MotionReport) => r.checks.filter(c => c.id === '바2' && /고친 양/.test(c.text)), fast = async (k: number) => fixes(await check({ ...walk(), stride: k })); const small = await fast(1.08); assert.equal(small[0].grade, 'info'); assert.match(small[0].text, /1\.\d\d배라/); const big = await fast(1.4); assert.equal(big[0].grade, 'warn'); assert.equal(big[0].pass, false);
  const slip = fixes(await check(motion('slide', 30, { 'ankle_R.x': f => 0.35 * Math.sin(f / 4) }, { plant: { R: [[0, 30]], L: [[0, 30]] } }))); assert.equal(slip[0].grade, 'warn'); assert.match(slip[0].text, /밀리던/); const sunk = fixes(await check(motion('sunk', 20, { 'hip.y': 0.15, 'ankle_R.y': 0.15, 'ankle_L.y': 0.15 }))); assert.equal(sunk[0].pass, false); assert.match(sunk[0].text, /묻힌 발을/); assert.deepEqual(fixes(await check(idle())), []);
  // 받은 동작을 모르면 모른다고 적는다.
  const { cx } = await setup(), only = checkClip(cx, (await fit(idle())).clip); assert.equal(line(only, '바2').skipped, true); assert.match(line(only, '바2').text, /재지 못함/);
});

test('다9 리그가 확인한 범위 밖으로 그린 각도는 불합격, 범위 안은 통과', async () => {
  const { d } = await setup(), top = d.rig.limits.foot_R![1], foot = (over: number) => spoil(idle(), c => every(c, 'foot_R', () => top + over)); caught(await foot(10), '다9', 'error'); assert.match(line(await foot(10), '다9').where!, /foot_R/); fine(await foot(-1), '다9'); caught(await foot(1), '다9', 'error');
  // 골반이 도는 것은 몸 전체가 눕는 것이라 막지 않는다.
  fine(await check(motion('down', 12, { hip: 85 }, { hold: true })), '다9');
  // 맞추기는 어떤 동작이든 범위 안으로 담는다.
  fine(await check(motion('wild', 12, { arm_R_up: f => 80 + f * 25, foot_R: 70, foot_L: -60, head: 80 })), '다9');
});

test('바3 거꾸로 꺾인 팔꿈치와 무릎: 불합격이고 적어도 봐주지 않는다. 5도 젖혀진 다리는 통과, 때리는 팔은 묻는다', async () => {
  const { cx } = await setup(), knee0 = jointAngles(cx.dirs, { hip: 0, leg_R_up: 0, leg_R_lo: 0, foot_R: 0 }).knee_R, knee = (deg: number) => spoil(motion('kick', 12, { 'hip.y': -0.5, 'ankle_R.y': -0.5, 'ankle_L.y': -0.5 }), c => { every(c, 'leg_R_up', () => 0); every(c, 'leg_R_lo', () => -deg - knee0); });
  caught(await knee(30), '바3', 'error'); assert.equal((await knee(30)).result, 'fail'); fine(await knee(5), '바3'); caught(await knee(14), '바3', 'warn'); caught(await knee(L.kneeBack.value + 1), '바3', 'error'); caught(await knee(L.kneeBack.value - 1), '바3', 'warn');
  // 받은 동작의 팔꿈치가 거꾸로면, 잘라서 곧게 펴 놓았어도 잡는다.
  const elbow = (deg: number, more: Partial<Motion> = {}) => check(motion('e', 12, { arm_L_up: 80, arm_L_lo: 80 + deg }, more)); const r = await elbow(30); caught(r, '바3', 'error'); assert.match(line(r, '바3').text, /받은 동작/); caught(await elbow(L.elbowBack.value - 2), '바3', 'warn'); fine(await elbow(L.backWarn.value - 1), '바3');
  caught(await elbow(30, { events: [{ f: 6, name: 'hit' }] }), '바3', 'ask'); assert.ok(!('allow' in MOTION_RULES['바3']));
});

test('바4 무릎을 편 채 든 다리: 130도는 경고, 무릎을 굽힌 채 120도 든 허벅지는 통과', async () => {
  const { cx } = await setup(), rest = jointAngles(cx.dirs, { hip: 0, leg_R_up: 0, leg_R_lo: 0, foot_R: 0 }), leg = (up: number, knee: number, allow?: Motion['allow']) => spoil(motion('k', 12, { 'hip.y': -0.5, 'ankle_R.y': -0.5, 'ankle_L.y': -0.5 }, allow ? { allow } : {}), c => { every(c, 'leg_R_up', () => rest.hip_R - up); every(c, 'leg_R_lo', () => knee - rest.knee_R); });
  caught(await leg(130, 5), '바4', 'warn'); fine(await leg(120, 80), '바4'); fine(await leg(L.straightLeg.value - 3, 5), '바4'); caught(await leg(L.straightLeg.value + 3, 5), '바4', 'warn'); assert.equal(line(await leg(130, 5, [{ rule: 'kick', why: '높이 차는 발차기' }]), '바4').allowed, '높이 차는 발차기');
});

test('바6 손목 꺾임: 100도는 경고, 60도 넘긴 준비 자세는 통과', async () => {
  const hand = (v: number) => spoil(idle(), c => every(c, 'hand_R', () => v)); const r = await hand(100); caught(r, '바6', 'warn'); assert.match(line(r, '바6').where!, /손목/); fine(await hand(60), '바6'); fine(await hand(-60), '바6');
  fine(await hand(L.wristFlex.value - 1), '바6'); caught(await hand(L.wristFlex.value + 1), '바6', 'warn'); caught(await hand(-L.wristExt.value - 1), '바6', 'warn');
  const { d, cx } = await setup(), bare = d.fitter.fit(motion('b', 10, { hand_L: 100 })); caught(checkClip(cx, bare.clip, bare), '바6', 'warn', '손목 범위로 잘렸어도 받은 동작을 본다');
});

/** 걷는 동안 몇 프레임 몸을 띄운다. */
const hop = (n: number, up: number) => (c: RigClip, H: number): void => shift(c, none, f => (f >= 4 && f < 4 + n ? -up * H : 0));
test('사1 걷는 동안 두 발이 함께 뜨면 경고: 100ms는 걸리고 한 프레임은 통과', async () => {
  const r = await spoil(walk(), hop(3, 0.03)); caught(r, '사1', 'warn'); assert.ok(line(r, '사1').value > 0.09); fine(await spoil(walk(), hop(1, 0.012)), '사1'); fine(await check(walk()), '사1');
});

test('사3 같은 쪽 팔과 다리가 함께 나가면 경고. 무기를 든 팔은 보지 않고, 흔들지 않는 팔은 판정하지 않는다', async () => {
  const w = walk(), camel = { ...w, ch: { ...w.ch, arm_L_up: w.ch.arm_L_up!.map((_, f) => w.ch.arm_L_up![(f + 12) % 24]), arm_L_lo: w.ch.arm_L_lo!.map((_, f) => w.ch.arm_L_lo![(f + 12) % 24]) } }; const r = await check(camel); caught(r, '사3', 'warn'); assert.match(line(r, '사3').where!, /arm_L/);
  const held = { ...w, ch: { ...w.ch, arm_R_up: w.ch.arm_L_up!.map(v => v), arm_R_lo: w.ch.arm_L_lo!.map(v => v) } }; fine(await check(held), '사3');
  const still = { ...w, ch: { ...w.ch, arm_L_up: new Array(24).fill(95), arm_L_lo: new Array(24).fill(75) } }; assert.equal(line(await check(still), '사3').skipped, true);
  const quick = { ...w, ch: { ...w.ch, arm_L_up: w.ch.arm_L_up!.map((_, f) => 95 + 20 * Math.sin(4 * Math.PI * f / 24) + 5 * Math.sin(2 * Math.PI * f / 24)) } }; assert.match(line(await check(quick), '사3').text, /느린 걸음/);
});

test('사4 걷기의 빠르기와 발: 20% 빠르면 불합격, 5% 빠르면 경고, 1%는 통과. 느린 쪽은 더 엄하다', async () => {
  const at = (k: number) => spoil(walk(), c => { c.speed = c.speed! * k; }); const r = await at(1.2); caught(r, '사4', 'error'); assert.equal(r.result, 'fail'); assert.match(line(r, '사4').where!, /foot_/);
  caught(await at(1.05), '사4', 'warn'); fine(await at(1.01), '사4'); fine(await at(0.995), '사4'); caught(await at(0.975), '사4', 'warn'); caught(await at(0.95), '사4', 'error'); caught(await at(1.1), '사4', 'warn'); caught(await at(1.14), '사4', 'error');
  const back = await spoil(walk(), c => { for (const v of Object.values(c.rot)) v.reverse(); for (const [x, y] of Object.values(c.move ?? {})) { x.reverse(); y.reverse(); } }); caught(back, '사4', 'error', '거꾸로 돌린 걷기');
  const glide = await check(motion('glide', 20, {}, { loop: true, stride: 1 })); caught(glide, '사4', 'error', '발을 딛지 않고 나아감'); assert.match(line(glide, '사4').text, /한 번도 딛지 않음/);
});

test('사5 디딘 발이 떠 있으면 경고: 키의 2%는 걸리고, 앞꿈치로 디뎌 뒤꿈치가 뜬 발은 통과', async () => {
  const r = await spoil(idle(), (c, H) => shift(c, none, () => -0.02 * H)); caught(r, '사5', 'warn'); assert.ok(Math.abs(line(r, '사5').value - 0.02) < 0.003); fine(await spoil(idle(), (c, H) => shift(c, none, () => -L.soleGap.value * 0.7 * H)), '사5');
  fine(await check(motion('toe', 20, { foot_R: 25, 'ankle_R.y': -0.06 }, { plant: { R: [[0, 20]], L: [[0, 20]] } })), '사5');
  // 걷기에서 두 발이 내내 살짝 떠 있으면, 디딘 때를 적지 않아도 잡는다.
  caught(await spoil(walk(), (c, H) => { delete c.plant; shift(c, none, () => -0.006 * H); }), '사5', 'warn'); assert.equal(line(await spoil(idle(), c => { delete c.plant; }), '사5').skipped, true);
});

test('사6 바닥 아래: 걷는 발이 2% 묻히면 경고, 바닥에 닿은 천은 통과. 때리는 동작은 임시 기준으로 본다', async () => {
  const down = (m: Motion, k: number) => spoil(m, (c, H) => shift(c, none, () => k * H)); caught(await down(walk(), 0.02), '사6', 'warn'); assert.match(line(await down(walk(), 0.02), '사6').where!, /leg_/); caught(await down(idle(), L.soleSink.value + 0.002), '사6', 'warn'); fine(await down(thrust(), 0.01), '사6'); caught(await down(thrust(), L.floor.value + 0.01), '사6', 'warn');
  // 누우면서 바닥에 깔린 망토는 통과.
  const lie = line(await check(lying()), '사6'); assert.ok(lie.pass, lie.text); assert.match(lie.text, /천과 머리카락은 [1-9]/);
  // 바닥 아래까지 늘어진 긴 망토.
  const e = await dressed({ place: { cape: { at: [75, 10], on: 'hip', layer: 'back', scale: 2.6 } } }), r = e.fitter.fit(idle(10, false)), q = checkClip(context(e), r.clip, r); caught(q, '사6', 'warn'); assert.match(line(q, '사6').where!, /cape/);
});

test('사7 걸을 때 든 허벅지: 80도는 경고, 45도는 통과. 달리기는 임시 기준으로 90도까지', async () => {
  const thigh = (m: Motion, deg: number) => spoil(m, c => every(c, 'leg_R_up', (v, f) => (f === 6 ? -deg : v))); caught(await thigh(walk(), 80), '사7', 'warn'); fine(await thigh(walk(), 45), '사7');
  const run = { ...walk('run', 12, 2.4), fps: 30 }; assert.match(line(await thigh(run, 75), '사7').text, /달리기/); fine(await thigh(run, 75), '사7'); caught(await thigh(run, 125), '사7', 'warn');
});

test('사9 한 발로 지날 때 골반이 가장 낮으면 경고, 높이가 그대로면 판정하지 않는다', async () => {
  const bob = (k: number) => { const w = walk(); return { ...w, ch: { ...w.ch, 'hip.y': Array.from({ length: 24 }, (_, f) => 0.14 + k * Math.cos(4 * Math.PI * f / 24)) } }; };
  fine(await check(bob(0.03)), '사9'); assert.equal(line(await check(bob(0.03)), '사9').skipped, undefined); const r = await check(bob(-0.03)); caught(r, '사9', 'warn'); assert.equal(line(await check(bob(0.002)), '사9').skipped, true);
});

test('사10 왼발만 20% 짧게 내딛으면 경고, 3% 차이는 통과. 다리를 저는 연출이라고 적으면 봐준다', async () => {
  // 두 발의 걸음 폭이 k만큼 다르게: 왼발의 자리를 앞뒤로 옮긴다.
  const limp = (k: number, allow?: Motion['allow']): Motion => { const w = walk(); return { ...w, ch: { ...w.ch, 'ankle_L.x': w.ch['ankle_L.x']!.map(v => v - w.stride! / 4 * k) }, ...(allow ? { allow } : {}) }; };
  caught(await check(limp(0.2)), '사10', 'warn'); fine(await check(limp(0.03)), '사10'); assert.equal(line(await check(limp(0.2, [{ rule: 'limp', why: '다친 연출' }])), '사10').allowed, '다친 연출');
});

test('사13 걷지 않는 동작에서 디딘 발: 좌우로 밀리면 경고, 새로 내딛는 발은 통과', async () => {
  const slide = (g: (f: number, H: number) => number, m = idle(30, false)) => spoil(m, (c, H) => shift(c, f => g(f, H), none));
  caught(await slide((f, H) => 0.03 * H * Math.sin(f / 3)), '사13', 'warn'); const step = thrust('step'); step.ch['ankle_R.x'] = step.ch['ankle_R.x']!.map((_, f) => 0.3 * Math.max(0, Math.min(1, (f - 5) / 5))); step.ch['ankle_R.y'] = step.ch['ankle_R.y']!.map((_, f) => (f > 5 && f < 10 ? -0.12 : 0)); fine(await check(step), '사13');
  // 빠르기는 느려도 오래 밀린 발, 짧게 빨리 밀린 발.
  const slow = await slide((f, H) => f * L.slideSpeed.value * 0.3 / 30 * H); caught(slow, '사13', 'warn'); assert.ok(line(slow, '사13').value < L.slideSpeed.value); caught(await slide((f, H) => (f > 10 ? L.slideSpeed.value * 1.3 / 30 * H : 0)), '사13', 'warn'); fine(await slide((f, H) => (f > 10 ? L.slideSpeed.value * 0.7 / 30 * H : 0)), '사13');
  // 두 발을 살짝 띄워 놓고 미끄러지는 것도 잡고, 제대로 뛴 것은 잡지 않는다.
  const go = (h: (t: number) => number) => spoil(idle(30, false), (c, H) => { const t = (f: number): number => Math.max(0, Math.min(1, (f - 10) / 10)); shift(c, f => 0.3 * H * t(f), f => (t(f) > 0 && t(f) < 1 ? -h(t(f)) * H : 0)); }), T = MOTION_MEASURES.touch.value, top = MOTION_MEASURES.gravity.value * (10 / 30) ** 2 / 8;
  caught(await go(() => T * 1.3), '사13', 'warn'); fine(await go(t => Math.max(T * 1.3, top * 4 * t * (1 - t))), '사13');
  // 서 있기만 하는 되풀이 동작에서 받은 발이 밀리면, 붙들어 그리되 알린다.
  const drift = (k: number) => check(motion('sway', 30, { 'ankle_R.x': f => k * Math.sin(2 * Math.PI * f / 30), 'ankle_L.x': f => k * Math.sin(2 * Math.PI * f / 30) }, { loop: true })), dr = (await drift(0.05)).checks.filter(c => c.id === '사13' && !c.pass); assert.equal(dr.length, 1); assert.match(dr[0].text, /붙들었음/); assert.ok(!(await drift(0.005)).checks.some(c => c.id === '사13' && !c.pass));
  assert.match(line(await check(motion('lie', 10, { hip: -80, 'hip.y': 0.7 })), '사13').text, /재지 못함/);
});

test('사13 나아가는 동작: 나아간 만큼을 넣어 재고, 디딘 동안에도 나아가면 걸린다', async () => {
  const dash = motion('dash', 16, { 'ankle_R.y': f => (f > 3 && f < 11 ? -0.12 : 0), 'ankle_L.y': f => (f > 3 && f < 11 ? -0.12 : 0) }, { travel: 1 }); fine(await check(dash), '사13');
  caught(await spoil(dash, c => { c.path = c.path!.map((_, f) => c.travel! * f / c.frames); }), '사13', 'warn');
});

test('라2 접힌 그림: 관절 밖에서 몸의 삼각형이 하나라도 뒤집히면 불합격, 관절 안쪽과 천은 넓이의 2%를 넘으면 경고', async () => {
  const r = await spoil(idle(), c => { every(c, 'arm_R_lo', () => -220); every(c, 'arm_L_lo', () => 220); }); caught(r, '라2', 'warn'); /* 도움 뼈가 셋이라 180도까지는 거의 접히지 않는다 */ assert.match(line(r, '라2').where!, /arm_/); fine(await check(idle()), '라2');
  // 관절에서 먼 점 하나가 엉뚱한 뼈를 따르면, 팔꿈치를 굽힐 때 그 둘레의 삼각형이 뒤집힌다.
  const { d } = await setup(), rig = JSON.parse(JSON.stringify(d.rig)) as Dressed['rig'], part = rig.parts.find(p => p.name === 'arm_R')!, up = d.player.bonePoint('arm_R_up', d.player.restWorld), lo = rig.bones.findIndex(b => b.name === 'arm_R_lo'), elbow = d.player.bonePoint('arm_R_lo', d.player.restWorld), mid = [up[0] * 0.75 + elbow[0] * 0.25, up[1] * 0.75 + elbow[1] * 0.25];
  let pick = 0, near = 1e9; for (let i = 0; i < part.vertices.length / 2; i++) { const q = Math.hypot(part.vertices[i * 2] - mid[0], part.vertices[i * 2 + 1] - mid[1]); if (q < near) { near = q; pick = i; } } part.weights[pick] = [lo, 1];
  const cx = checkContext(rig, new Character(packCharacter('p', rig, [], d.images, 256, 'p.webp').data), d.solids, d.images, d.fitter.ground), bent = await fit(motion('bend', 10, { arm_R_up: 90, arm_R_lo: -10 })), bad = checkClip(cx, bent.clip, bent); caught(bad, '라2', 'error'); assert.match(line(bad, '라2').where!, /arm_R/); fine(checkClip((await setup()).cx, bent.clip, bent), '라2');
});

test('아1 멈춘 자세의 무게중심: 발끝보다 앞으로 나간 몸은 경고, 뛰쳐나가는 순간은 재지 않는다', async () => {
  const lean = motion('lean', 20, { chest: 24, head: 40, hip: 20, 'hip.x': 0.55, 'hip.y': 0.15 }, { loop: true }), r = await check(lean); caught(r, '아1', 'warn'); fine(await check(idle()), '아1');
  const rush = await check(motion('rush', 8, { chest: f => 3 * f, 'hip.x': f => 0.07 * f, 'hip.y': 0.1 })); assert.notEqual(line(rush, '아1').pass, false, line(rush, '아1').text);
});

test('아3 까닭 없이 뜬 몸: 때리는 내내 두 발이 떠 있으면 경고, 뛰는 공격이라고 적으면 봐주고 목록에 남는다', async () => {
  const float = (allow?: Motion['allow']): Motion => { const t = thrust(); return { ...t, ch: { ...t.ch, 'hip.y': new Array(19).fill(-0.2), 'ankle_R.y': new Array(19).fill(-0.2), 'ankle_L.y': new Array(19).fill(-0.2) }, ...(allow ? { allow } : {}) }; };
  const r = await check(float()); caught(r, '아3', 'warn'); assert.equal(r.result, 'look'); const ok = await check(float([{ rule: 'float', why: '점프 공격' }])); assert.equal(line(ok, '아3').allowed, '점프 공격'); assert.equal(line(ok, '아3').pass, false, '봐준 것도 벗어난 것으로 남는다'); assert.deepEqual(openLines(ok.checks).map(c => c.id), ['차4']);
  const brief = (n: number, up: number) => spoil(idle(30, false), hop(n, up)); fine(await brief(4, 0.05), '아3'); caught(await brief(7, 0.05), '아3', 'warn'); fine(await brief(20, 0.006), '아3');
});

const lying = (more: Partial<Motion> = {}): Motion => motion('lie', 24, { hip: f => -88 * Math.min(1, f / 10), chest: f => -88 * Math.min(1, f / 10), head: f => -72 * Math.min(1, f / 10), 'hip.y': f => 0.95 * Math.min(1, f / 10), 'ankle_R.x': f => 0.9 * Math.min(1, f / 10), 'ankle_L.x': f => 0.9 * Math.min(1, f / 10), arm_R_up: f => 80 - 75 * Math.min(1, f / 10), arm_R_lo: f => 60 - 60 * Math.min(1, f / 10), arm_L_up: f => 100 - 95 * Math.min(1, f / 10), arm_L_lo: f => 80 - 80 * Math.min(1, f / 10), weapon_R: 0 }, { hold: true, ...more });
test('아4 쓰러진 몸: 바닥에서 5% 떠서 누우면 경고, 등이 닿은 자세는 통과, 되풀이하며 일어서면 경고', async () => {
  const flat = await check(lying()); fine(flat, '아4'); assert.equal(line(flat, '아4').skipped, undefined);
  // 발만 닿은 채 몸이 떠 있는 자세도 발로는 봐주지 않는다.
  const up = await spoil(lying(), (c, H) => shift(c, none, f => (f > 10 ? -0.05 * H : 0))); caught(up, '아4', 'warn'); assert.ok(line(up, '아4').value > 0.03 && line(up, '아4').value < 0.055, line(up, '아4').text); fine(await spoil(lying(), (c, H) => shift(c, none, f => (f > 10 ? -L.lieGap.value * 0.5 * H : 0))), '아4');
  const again = lying({ loop: true, hold: false }); const r = await check(again); caught(r, '아4', 'warn'); assert.match(line(r, '아4').text, /저절로/);
});

test('아4 입히기: 다리가 짧거나 몸이 얇아 떠 있게 되는 쓰러짐은 몸을 바닥까지 내린다', async () => {
  // 발을 디디지 않고 누우면서, 골반을 덜 내린 동작.
  const high = lying({ plant: { R: [], L: [] } }); high.ch['hip.y'] = high.ch['hip.y']!.map(v => v * 0.75); for (const c of ['ankle_R.y', 'ankle_L.y'] as const) high.ch[c] = high.ch[c]!.map((_, f) => -0.25 * Math.min(1, f / 10));
  const r = await fit(high); assert.ok(r.stats.laid! > 0.01, `내린 거리 ${r.stats.laid}`); fine(await check(high), '아4'); assert.equal((await fit(idle())).stats.laid, undefined);
});

test('공중제비: 한 바퀴 돌아 바로 선 몸을 누운 몸으로 보고 바닥으로 내리지 않는다', async () => {
  const flip = (turn: number): Motion => motion('flip', 30, { hip: f => turn * Math.min(1, Math.max(0, (f - 5) / 12)), chest: f => turn * Math.min(1, Math.max(0, (f - 5) / 12)), head: f => turn * Math.min(1, Math.max(0, (f - 5) / 12)), 'hip.y': f => (f > 5 && f < 17 ? -0.6 : 0), 'ankle_R.y': f => (f > 5 && f < 17 ? -0.6 : 0), 'ankle_L.y': f => (f > 5 && f < 17 ? -0.6 : 0) }), r = await fit(flip(-360)), y = r.clip.move!.hip[1];
  assert.equal(r.stats.laid, undefined); assert.ok(Math.abs(y[30] - y[0]) < 2, `끝난 높이 ${y[30]}, 시작 ${y[0]}`); assert.ok(!(await check(flip(-360))).checks.some(c => c.id === '아4' && !c.skipped), '쓰러져 멈춘 때가 없다');
});

test('자1 뼈 길이: 걷기에서 팔이 10% 늘어나면 불합격, 5%는 경고, 2%는 통과. 늘린다고 적은 것은 봐준다', async () => {
  const { cx } = await setup(), arm = cx.rig.bones.find(b => b.name === 'arm_L_up')!.len, pull = (k: number, m: Motion = walk()) => spoil(m, c => shift(c, () => arm * k, none, 'arm_L_lo'));
  const r = await pull(0.1); caught(r, '자1', 'error'); assert.equal(r.result, 'fail'); assert.match(line(r, '자1').where!, /arm_L_up/); caught(await pull(0.05), '자1', 'warn'); fine(await pull(0.02), '자1'); caught(await pull(-0.15), '자1', 'warn', '줄어든 것은 더 봐준다'); caught(await pull(-0.25), '자1', 'error');
  const ok = await pull(0.2, { ...walk(), allow: [{ rule: 'stretch', why: '필살기에서 팔을 늘림' }] }); assert.equal(line(ok, '자1').allowed, '필살기에서 팔을 늘림'); fine(await check(walk()), '자1');
});

test('자2 갑자기 튐: 한 프레임만 튄 팔, 뚝 돌아 그대로 있는 몸통, 한 번에 옮겨진 골반을 알린다. 빠른 주먹은 통과', async () => {
  const m = idle(30, false), spike = (bone: string, k: number) => spoil(m, c => every(c, bone, (v, f) => v + (f === 10 ? k : 0))), step = (bone: string, k: number) => spoil(m, c => every(c, bone, (v, f) => v + (f >= 10 ? k : 0)));
  const s = await spike('arm_R_up', L.jump.value + 5); caught(s, '자2', 'warn'); assert.match(line(s, '자2').where!, /arm_R_up 10/); fine(await spike('arm_R_up', L.jump.value - 5), '자2'); fine(await spike('arm_L_lo', L.jump.value + 5), '자2'); caught(await spike('arm_L_lo', L.jumpFast.value + 5), '자2', 'warn');
  caught(await step('chest', 70), '자2', 'warn'); caught(await step('chest', L.snap.value + 5), '자2', 'warn'); fine(await step('chest', L.snap.value - 5), '자2'); fine(await step('arm_L_up', -L.snapArm.value + 8), '자2'); caught(await step('arm_L_up', -L.snapArm.value - 8), '자2', 'warn');
  const warp = (k: number) => spoil(m, (c, H) => shift(c, f => (f >= 10 ? k * H : 0), none)); caught(await warp(L.snapMove.value + 0.02), '자2', 'warn'); assert.match(line(await warp(0.5), '자2').where!, /hip 10/); fine(await warp(L.snapMove.value - 0.02), '자2');
});

test('자3 되풀이하는 동작의 이음매: 걷기에서 마지막 두 장을 빼면 경고, 모두 갖추면 통과', async () => {
  // 한 장만 빼도, 빨리 옮기는 발에 가려지지 않고 천천히 움직이는 곳의 덜컥임으로 잡힌다.
  const cut = (n: number) => spoil(walk(), c => { c.frames -= n; for (const v of Object.values(c.rot)) v.length = c.frames; for (const [x, y] of Object.values(c.move ?? {})) { x.length = c.frames; y.length = c.frames; } }); const r = await cut(2); caught(r, '자3', 'warn'); assert.match(line(r, '자3').where!, /이음매/); fine(await cut(0), '자3');
  caught(await spoil(idle(), c => every(c, 'arm_L_up', (v, f) => v + f * 0.5)), '자3', 'warn'); assert.ok(!(await check(thrust())).checks.some(c => c.id === '자3'), '되풀이하지 않는 동작은 재지 않는다');
});

test('자4 동작이 섞이는 동안: 발이 바닥을 뚫지 않게 재생기가 몸을 올리고, 그래도 나빠지는 짝은 경고한다', async () => {
  const { d } = await setup(), sit = motion('sit', 20, { 'hip.y': 0.62, 'hip.x': -0.3, 'ankle_R.x': 0.45, 'ankle_L.x': 0.5 }, { hold: true }), clips = [idle(), sit].map(m => d.fitter.fit(m).clip), cx = context(d);
  const down = (feet: boolean) => { const rig = { ...d.rig, ...(feet ? {} : { feet: undefined }) }, c = checkContext(rig, new Character(packCharacter('p', rig, [], d.images, 256, 'p.webp').data), d.solids, d.images, d.fitter.ground); return checkJoining(c, clips); };
  const raw = down(false).filter(j => j.bad), fixed = down(true); assert.ok(raw.length, '재생기가 고치지 않으면 걸려야 한다'); assert.match(raw[0].bad!.what, /바닥 아래로/); assert.match(raw[0].bad!.where, /프레임에서/); assert.deepEqual(fixed.filter(j => j.bad), []); assert.equal(fixed.length, 2);
  // 같은 박자끼리 섞는 것은 통과하고, 혼자 틀 때 이미 있던 잘못은 세지 않는다.
  assert.deepEqual(checkJoining(cx, [walk('a'), walk('b')].map(m => d.fitter.fit(m).clip)).filter(j => j.bad), []);
  const set = checkMotions(cx, [idle(), sit].map(m => d.fitter.fit(m))); assert.ok(set.motions.every(m => m.checks.some(c => c.id === '자4' && c.pass))); assert.equal(checkMotions(cx, [d.fitter.fit(idle())]).whole.find(c => c.id === '자4')!.skipped, true);
});

test('자5 동작끼리의 바닥과 자리: 12px 낮은 공격과 적지 않고 나아간 공격은 경고, 나아간다고 적은 찌르기는 통과', async () => {
  const { d, cx } = await setup(), base = d.fitter.fit(idle()), hit = d.fitter.fit(thrust()), bend = (f: (c: RigClip) => void): FitResult => { const c = JSON.parse(JSON.stringify(hit.clip)) as RigClip; f(c); return { ...hit, clip: c }; }, of = (r: FitResult) => line(checkMotions(cx, [base, r]).motions[1], '자5'), px = cx.H / MOTION_MEASURES.view.value;
  assert.equal(of(hit).pass, true, of(hit).text); const low = of(bend(c => shift(c, none, () => 12 * px))); assert.equal(low.pass, false); assert.match(low.text, /12\.0px 낮음/); assert.equal(of(bend(c => shift(c, none, () => 0.6 * px))).pass, true); assert.equal(of(bend(c => shift(c, none, () => -1.6 * px))).pass, false);
  const away = of(bend(c => shift(c, f => f / 18 * 0.2 * cx.H, none))); assert.equal(away.pass, false); assert.match(away.text, /벗어남/); assert.equal(of(bend(c => { shift(c, f => f / 18 * 0.2 * cx.H, none); c.path = new Array(19).fill(0); })).pass, true, '나아간다고 적으면 통과'); assert.equal(standings(cx, [base.clip])[0].away, null);
});

test('차1 준비 동작 없이 바로 때리면 경고, 빠른 잽이라고 적으면 봐준다', async () => {
  const jab = (allow?: Motion['allow']): Motion => { const m = thrust('jab'); for (const c of ['arm_R_up', 'arm_R_lo', 'weapon_R', 'chest'] as const) m.ch[c] = m.ch[c]!.map((_, f) => (f < 9 ? m.ch[c]![0] : m.ch[c]![f])); return { ...m, ...(allow ? { allow } : {}) }; };
  caught(await check(jab()), '차1', 'warn'); assert.equal(line(await check(jab([{ rule: 'quick', why: '빠른 잽' }])), '차1').allowed, '빠른 잽'); const r = await check(thrust()); fine(r, '차1'); assert.ok(line(r, '차1').value >= 0.05);
});

test('차2 팔이 얼굴을 오래 가리면 경고, 0.2초 지나가는 팔은 통과. 막는 자세라고 적으면 봐준다', async () => {
  const { d, cx } = await setup(), face = (from: number, to: number, allow?: Motion['allow']): MotionReport => { const on = (f: number): boolean => f >= from && f < to, r = d.fitter.fit(motion('guard', 40, { arm_R_up: f => (on(f) ? -60 : 80), arm_R_lo: f => (on(f) ? -130 : 60), weapon_R: 0 }, allow ? { allow } : {}), { raw: true }); return checkClip(cx, r.clip, r); };
  caught(face(0, 41), '차2', 'warn'); fine(face(10, 16), '차2'); assert.equal(line(face(0, 41, [{ rule: 'cover', why: '얼굴 앞을 막는 자세' }]), '차2').allowed, '얼굴 앞을 막는 자세');
});

test('차3 무기를 잘못 단 설정: 쥔 자리가 무기 그림 밖이거나, 무기를 아래팔에 붙이면 경고', async () => {
  const run = async (setup: Parameters<typeof dressed>[0]) => { const e = await dressed(setup), r = e.fitter.fit(thrust()); return checkClip(context(e), r.clip, r).checks.filter(c => c.id === '차3' && !c.pass); };
  assert.deepEqual(await run({}), []); const off = await run({ weapons: [{ part: 'spear', hand: 'R', grip: [70, 250], tip: [20, 14] }] }); assert.equal(off.length, 1); assert.match(off[0].text, /쥔 자리가 spear의 그림에서/);
  const arm = await run({ weapons: [], place: { cape: { at: [75, 10], on: 'neck', layer: 'back' }, spear: { at: [20, 250], on: 'wrist_R', bone: 'arm_R_lo', layer: 'front' } } }); assert.equal(arm.length, 1); assert.match(arm[0].text, /손이 아니라 arm_R_lo/);
});

test('차3 손에 쥔 무기: 손이 아니라 아래팔을 따라다니거나 손 밖에 있으면 경고', async () => {
  const { d, cx } = await setup(), ok = await check(thrust()); fine(ok, '차3'); assert.ok(ok.checks.some(c => c.id === '차3' && c.grade === 'info' && /손 안에서/.test(c.text)), '주먹 안에서 돈 각도는 숫자만 적는다');
  const other = (parent: string, dx = 0): CheckContext => { const rig = JSON.parse(JSON.stringify(d.rig)) as Dressed['rig'], P = cx.player, w = rig.bones.find(b => b.name === 'weapon_R')!, at = P.bonePoint('weapon_R', P.restWorld), m = P.restInv[P.index.get(parent)!], a = (i: number): number => P.restAngle[i]; w.parent = parent; w.x = m[0] * (at[0] + dx) + m[2] * at[1] + m[4]; w.y = m[1] * (at[0] + dx) + m[3] * at[1] + m[5]; w.rot = a(P.index.get('weapon_R')!) - a(P.index.get(parent)!); return checkContext(rig, new Character(packCharacter('p', rig, [], d.images, 256, 'p.webp').data), d.solids, d.images, d.fitter.ground); };
  const clip = async (c: CheckContext, allow?: Motion['allow']) => { const r = await fit({ ...thrust(), ...(allow ? { allow } : {}) }), k = JSON.parse(JSON.stringify(r.clip)) as RigClip; every(k, 'hand_R', (_, f) => (f > 5 ? 40 : 0)); return checkClip(c, k, r); };
  const loose = await clip(other('arm_R_lo')); caught(loose, '차3', 'warn'); assert.match(line(loose, '차3').text, /옮겨감/); assert.equal(line(await clip(other('arm_R_lo'), [{ rule: 'release', why: '창을 던짐' }]), '차3').allowed, '창을 던짐'); fine(await clip(other('hand_R')), '차3');
  const apart = await clip(other('hand_R', cx.H * 0.2)); caught(apart, '차3', 'warn'); assert.match(line(apart, '차3').text, /벗어남/);
});

test('차4 팔이나 무기가 몸과 가장 많이 겹치는 순간을 동작마다 하나 고른다', async () => {
  const over = await check(motion('cross', 20, { arm_R_up: f => (f === 12 ? 60 : 170), arm_R_lo: f => (f === 12 ? -40 : 170), arm_L_up: 10, arm_L_lo: 0, weapon_R: 90 })), c = over.checks.find(q => q.id === '차4')!; assert.equal(c.grade, 'ask'); assert.equal(c.where, '12프레임', c.text); assert.ok(c.value > 0.05); assert.equal((await check(idle())).checks.filter(q => q.id === '차4').length, 1);
});

test('차4와 답: 그림을 보고 답하지 않으면 합격이 아니다. 오류는 답으로 넘길 수 없고, 동작이 바뀌면 옛 답은 쓰이지 않는다', async () => {
  const { d, cx } = await setup(), fits = [idle(), thrust()].map(m => d.fitter.fit(m)), clips = fits.map(f => f.clip), set = checkMotions(cx, fits); assert.ok(set.motions.every(m => m.checks.some(c => c.id === '차4' && c.grade === 'ask' && !c.pass))); assert.equal(set.result, 'look');
  const looks = looksOf(set, clips, 'seal'); assert.deepEqual(looks.map(l => l.motion), ['idle', 'attack_1']); assert.equal(judge(set, looks).verdict, 'review'); const ok = Object.fromEntries(looks.map(l => [l.id, 'ok']));
  assert.equal(judge(set, looks, ok).verdict, 'pass'); assert.equal(judge(set, looks, { ...ok, [looks[0].id]: 'unsure' }).verdict, 'review'); const no = judge(set, looks, { ...ok, [looks[1].id]: 'problem' }); assert.equal(no.verdict, 'fail'); assert.equal(no.problems[0].motion, 'attack_1');
  assert.equal(judge(set, looksOf(set, clips, 'other'), ok).verdict, 'review', '파츠 그림이 바뀌면 다시 묻는다'); const moved = JSON.parse(JSON.stringify(clips)) as RigClip[]; moved[0].rot.head = new Array(30).fill(3); assert.equal(judge(set, looksOf(set, moved, 'seal'), ok).open.length, 1, '바뀐 동작만 다시 묻는다');
  const w = d.fitter.fit(walk()); w.clip.speed = w.clip.speed! * 1.3; const bad = checkMotions(cx, [fits[0], w]), l = looksOf(bad, [clips[0], w.clip], 's'); assert.equal(judge(bad, l, Object.fromEntries(l.map(q => [q.id, 'ok']))).verdict, 'fail');
});

test('기준표: 모든 검사와 기준에 설명이 있고, 출처 없는 기준은 불합격을 내지 않는다. 값은 여기 못 박는다', () => {
  const keys = Object.entries(L) as Array<[string, MotionLimit]>; for (const [k, v] of keys) { assert.ok(v.about && v.unit && v.rule && RULE_IDS.includes(v.rule), k); if (MOTION_RULES[v.rule!].grade === 'error' && !['atlas', 'fold', 'eyeLeft', /* 표2에서 묻기만 한다 */ 'eyeLike', 'eyeRest', /* 천2와 천3에서 경고만 가른다 */ 'clothCalm', 'clothRate'].includes(k)) assert.ok(v.source && v.source.length > 10, `${k}는 불합격을 가르니 출처가 있어야 한다`); }
  for (const [k, v] of Object.entries(MOTION_MEASURES) as Array<[string, MotionLimit]>) assert.ok(v.about && v.unit, k); assert.deepEqual(RULE_IDS.filter(id => MOTION_RULES[id].grade === 'error'), ['마4', '바3', '사4', '다9', '라2', '자1', '표1', '표2', '천1', '천2', '천3', '천11']);
  // 차례 7의 기준은 영역마다의 테스트 파일(motion-later-act 등)에서 못 박는다.
  const later = { ...ACT2_LIMITS }; assert.deepEqual(Object.fromEntries(keys.filter(([k]) => !(k in later)).map(([k, v]) => [k, +v.value.toFixed(6)])), {
    turn: 180, exportShift: 1, exportFine: 0.000056, atlas: 0.2, elbowFlex: 166, kneeFlex: 164, hipFlex: 159, hipBack: 42, shoulderUp: 192, ankleUp: 48, ankleLoaded: 60, ankleDown: 90, neck: 45, trunkFront: 90, trunkBack: 30, cut: 0.5, range: 0.5, backWarn: 10, elbowBack: 22, kneeBack: 19, straightLeg: 115, wristFlex: 80, wristExt: 70,
    flight: 0.06, armPhase: 90, slowWarn: 0.016, fastWarn: 0.028, slowBad: 0.029, fastBad: 0.115, soleGap: 0.003, soleSink: 0.003, floor: 0.02, floorSoft: 0.12, thighWalk: 60, thighRun: 90, bob: 0.01, uneven: 0.13, slideSpeed: 0.118, slideTotal: 0.0124, fixSlide: 0.12, fixHeight: 0.04, fixSlow: 0.65, fixFast: 1.15, foldBody: 0, fold: 0.02, lean: 0, float: 0.01, floatTime: 0.2, lieGap: 0.003,
    lengthWarn: 0.027, stretchBad: 0.069, shrinkBad: 0.197, jump: 30, jumpFast: 45, snap: 60, snapArm: 120, snapMove: 0.2, seam: 1.5, groundShift: 1, comeBack: 0.05, windup: 0.03, face: 0.3, grip: 1,
    ankleStraightLoaded: 40, ankleStraightUp: 30, duty: 0.5, stanceKnee: 50, froude: 0.5, froudeBig: 1, trunkWalk: 15, trunkRun: 25, headSwing: 20, strideWalk: 1.4, pelvisBob: 0.08, armSwingWalk: 60, arcNoise: 0.01, arcWindow: 0.1, gravityLow: 9, gravityHigh: 12.7, landKnee: 27, landDrop: 0.129, landTime: 0.5, landTogether: 0.1,
    eyeLeft: 1, eyeLike: 0.5, eyeRest: 0.1, mouthMissing: 0.5, pupilOut: 1, blinkLong: 0.367, closeOpen: 1, blinkRate: 36, blinkSame: 1, mouthOut: 2, mouthSet: 6, mouthClosed: 1, lipHold: 2, lipTime: 0.083, soundFirst: 0.09, mouthFirst: 0.185, flap: 7, moodShift: 1, faceJump: 1,
    clothFinite: 0, clothStable: 1, clothCalm: 0.98, clothSame: 0, clothRate: 1, clothSeam: 1, clothStart: 1, clothRoot: 1, clothStretch: 1.1, clothStretchNote: 1.01, clothInside: 1, clothLead: 1, clothSlow: 2, clothFast: 0.5, clothChain: 0, clothCross: 0,
  });
});

test('일부러 한 과장: 모르는 이름과 까닭 없는 것은 받지 않고, 몸이 거꾸로 꺾이거나 미끄러지는 걷기는 봐주는 이름이 없다', () => {
  assert.deepEqual(validateAllow([{ rule: 'float', why: '점프 공격' }]), []); assert.match(validateAllow([{ rule: 'anything', why: '그냥' }]).join(), /모르는 이름/); assert.match(validateAllow([{ rule: 'float' }]).join(), /까닭/); assert.match(validateAllow('float').join(), /목록/); assert.match(validateAllow([{ rule: 'toString', why: '몰래' }]).join(), /모르는 이름/);
  assert.match(validateMotion({ ...idle(), allow: [{ rule: 'float', why: '' }] }).join(), /까닭/); for (const id of ['바3', '사4', '마4', '바1', '사13'] as RuleId[]) assert.ok(!('allow' in MOTION_RULES[id]), id); for (const r of RULE_IDS.map(id => MOTION_RULES[id])) if ('allow' in r) assert.ok(r.allow in ALLOWS);
  const bad = { id: '자2' as const, label: '', grade: 'warn' as const, pass: false, value: 1, text: '' }; assert.equal(resultOf([bad]), 'look'); assert.equal(resultOf([{ ...bad, grade: 'error' }]), 'fail'); assert.equal(resultOf([{ ...bad, grade: 'info' }]), 'pass'); assert.equal(resultOf([{ ...bad, allowed: '연출' }]), 'pass'); assert.equal(openLines([{ ...bad, allowed: '연출' }]).length, 0);
});
