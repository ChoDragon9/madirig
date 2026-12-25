// 차례 7의 이어짐과 연출 검사(자6, 자7, 자8, 차5, 차6, 차7): 기준표의 틀린 예는 걸리고 맞는 예는 통과한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dressed, drawSpear, motion, puppetRig, thrust, walk, Dressed } from './helpers/rigged.js';
import { packCharacter } from '../src/motion/pack.js';
import { Character } from '../src/player/actor.js';
import { RigClip } from '../src/player/clip.js';
import { checkClip, checkContext, checkMotions, CheckContext, MotionReport } from '../src/motion/check.js';
import { FlipAnswer, Motion, swapArms, swapLegs, validateMotion } from '../src/motion/format.js';
import { FitResult } from '../src/motion/fit.js';
import { judge, looksOf } from '../src/motion/look.js';
import { ACT2_LIMITS as L, ACT2_RULES } from '../src/motion/rules-later-act.js';
import { ALLOWS, CheckLine, MotionLimit, RuleId } from '../src/motion/rules.js';
import { STYLES } from '../src/motion/library.js';
import { validateSetup } from '../src/motion/setup.js';
import { styleMotions } from '../src/cli/animate.js';
import { main } from '../src/cli/main.js';
import { writePng } from '../src/io/image.js';

let ready: Promise<{ d: Dressed; cx: CheckContext }> | null = null;
const context = (d: Dressed): CheckContext => checkContext(d.rig, new Character(packCharacter('puppet', d.rig, [], d.images, 320, 'puppet.webp').data), d.solids, d.images, d.fitter.ground);
const setup = (): Promise<{ d: Dressed; cx: CheckContext }> => (ready ??= dressed().then(d => ({ d, cx: context(d) })));
const lines = (r: MotionReport, id: RuleId): CheckLine[] => r.checks.filter(q => q.id === id);
const line = (r: MotionReport, id: RuleId): CheckLine => { const c = lines(r, id)[0]; assert.ok(c, `${id} 검사가 있어야 한다`); return c; };
const fit = async (m: Motion): Promise<FitResult> => { assert.deepEqual(validateMotion(m), []); return (await setup()).d.fitter.fit(m); };
const check = async (m: Motion): Promise<MotionReport> => { const r = await fit(m); return checkClip((await setup()).cx, r.clip, r); };
const idle = (over: Parameters<typeof motion>[2] = {}, name = 'idle'): Motion => motion(name, 30, over, { loop: true });
/** 맞는 동작을 서기와 함께 넣고 차5를 본다. */
const react = async (m: Motion, base: Motion | null = idle()): Promise<CheckLine> => { const { cx } = await setup(), fits = await Promise.all([...(base ? [base] : []), m].map(fit)); return line(checkMotions(cx, fits).motions.find(q => q.name === m.name)!, '차5'); };

test('맞는 예: 제대로 된 서기, 걷기, 공격은 새 검사에서 벗어나는 것이 없다', async () => {
  for (const m of [idle(), walk(), thrust()]) { const r = await check(m); assert.deepEqual(r.checks.filter(c => c.id in ACT2_RULES && !c.pass).map(c => `${c.id} ${c.text}`), [], m.name); assert.equal(lines(r, '자6').length, 1); assert.ok(!r.checks.some(c => c.id in ACT2_RULES && /^재지 못함/.test(c.text)), '볼 것이 없는 것을 묻지 않는다'); }
});

test('자6 앞뒤 그림 겹침: 한 장에 반 바퀴 도는 창은 숫자를 적고, 천천히 도는 창과 조금 움직인 손은 적지 않는다', async () => {
  const spin = (per: number, more: Partial<Motion> = {}): Promise<MotionReport> => check(motion('spin', 12, { arm_R_up: 10, arm_R_lo: 0, weapon_R: f => -90 + Math.min(4, Math.max(0, f - 4)) * per }, more));
  const fast = line(await spin(170), '자6'); assert.equal(fast.grade, 'info'); assert.match(fast.text, /전혀 안 겹치는 곳이 \d+번/); assert.match(fast.where!, /^spear \d+프레임/); assert.ok(fast.value > 100, fast.text); assert.equal(fast.skipped, undefined);
  const slow = line(await spin(2), '자6'); assert.match(slow.text, /겹치거나 가까움/); assert.equal(slow.where, undefined); assert.ok(slow.value < L.tipMove.value, slow.text);
  // 손잡이 쪽은 늘 겹치므로 끝만 본다: 가는 창은 조금만 돌아도 끝이 떨어진다. 움직인 거리가 기준 안이면 적지 않는다.
  const hand = line(await check(motion('tap', 12, { hand_L: f => f * 2 })), '자6'); assert.match(hand.text, /겹치거나 가까움/);
  // 되풀이하는 동작은 끝에서 처음으로 넘어가는 두 장도 본다.
  const turn = line(await check(motion('seam', 20, { arm_R_up: 10, arm_R_lo: 0, weapon_R: f => -90 + f * 3 }, { loop: true })), '자6'); assert.match(turn.where ?? '', /^spear (0|19)프레임/, turn.text);
  // 잔상을 그려 넣었다고 적은 동작은 봐준 것으로 남는다.
  const smear = line(await spin(170, { allow: [{ rule: 'smear', why: '잔상을 그려 넣은 베기' }] }), '자6'); assert.equal(smear.allowed, '잔상을 그려 넣은 베기');
});

test('자7 배속: 두 배로 트는 걷기는 경고, 20%를 넘으면 알림, 10%는 통과. 느린 장면이라고 적은 것은 봐준다', async () => {
  const at = async (m: Motion, rate: number, more: Partial<Motion> = {}): Promise<[boolean, string]> => { const c = line(await check({ ...m, rate, ...more }), '자7'); return [c.pass, c.grade]; };
  for (const r of [2, 1.5, 0.5]) assert.deepEqual(await at(walk(), r), [false, 'warn'], `${r}배 걷기`); assert.deepEqual(await at(walk(), 1.49), [false, 'info']); assert.deepEqual(await at(walk(), 1.21), [false, 'info']); assert.deepEqual(await at(walk(), 0.79), [false, 'info']);
  for (const r of [1.1, 1.2, 0.8, 1]) assert.equal((await at(walk(), r))[0], true, `${r}배`); assert.deepEqual(await at(thrust(), 2), [false, 'info'], '공격은 알림까지만');
  const r = await check({ ...walk(), rate: 2 }); assert.equal(r.result, 'look'); const slow = line(await check({ ...thrust(), rate: 0.4, allow: [{ rule: 'tempo', why: '느린 장면의 필살기' }] }), '자7'); assert.equal(slow.allowed, '느린 장면의 필살기');
  assert.match(line(await check(walk()), '자7').text, /^재지 않음/);
});

test('자8 멈춘 팔다리: 몸통에 딸려 도는 굳은 빈 팔과, 움직인다고 적었는데 멈춘 팔을 알린다. 고정이라고 적은 팔은 재지 않는다', async () => {
  // 몸통이 흔들려 화면에서는 팔도 움직이지만 어깨는 굳어 있다.
  const sway = (f: number): number => 8 * Math.sin(2 * Math.PI * f / 24), stiff = (more: Partial<Motion> = {}): Motion => { const w = walk(); return { ...w, ch: { ...w.ch, chest: Array.from({ length: 24 }, (_, f) => sway(f)), arm_L_up: Array.from({ length: 24 }, (_, f) => 95 + sway(f)), arm_L_lo: Array.from({ length: 24 }, (_, f) => 75 + sway(f)) }, ...more }; };
  const bad = line(await check(stiff()), '자8'); assert.equal(bad.pass, false, bad.text); assert.equal(bad.grade, 'info'); assert.equal(bad.where, 'arm_L_up'); assert.ok(bad.value < 1, bad.text);
  assert.match(line(await check(stiff({ limbs: { arm_L: 'still' } })), '자8').text, /^재지 않음/); assert.equal(line(await check(walk()), '자8').pass, true);
  const swing = async (deg: number): Promise<boolean> => { const w = walk(); return line(await check({ ...w, ch: { ...w.ch, arm_L_up: Array.from({ length: 24 }, (_, f) => 95 + deg / 2 * Math.sin(2 * Math.PI * f / 24)) } }), '자8').pass; }; assert.equal(await swing(L.armStill.value + 1), true); assert.equal(await swing(L.armStill.value - 1), false);
  // 적어 둔 팔다리만 1도로 본다. 1.5도만 움직이는 팔은 통과.
  const said = async (deg: number, limbs: Motion['limbs']): Promise<CheckLine> => line(await check({ ...idle({ arm_L_up: f => 100 + deg / 2 * Math.sin(2 * Math.PI * f / 30), arm_L_lo: f => 80 + deg / 2 * Math.sin(2 * Math.PI * f / 30) }), limbs }), '자8');
  const none = await said(0, { arm_L: 'move' }); assert.equal(none.pass, false); assert.equal(none.where, 'arm_L'); assert.equal((await said(1.5, { arm_L: 'move' })).pass, true); assert.equal((await said(0.6, { arm_L: 'move' })).pass, false); assert.match((await said(0, undefined)).text, /^재지 않음/);
});

/** wait 프레임 동안 숨만 쉬며 서 있다가 몸을 젖히는 맞는 동작. */
const flinch = (wait: number, more: Partial<Motion> = {}): Motion => { const go = (f: number): number => Math.min(1, Math.max(0, f - wait) / 2); return motion('hit', 24, { chest: f => breath(f) - 14 * go(f), head: f => breath(f) - 10 * go(f) }, more); };
const breath = (f: number): number => 1.5 * Math.sin(2 * Math.PI * f / 30);

test('차5 맞는 순간과 반응: 0.3초 숨만 쉬다가 휘청이면 경고, 0.1초 뒤에 휘청이면 통과', async () => {
  const calm = idle({ chest: breath, head: breath });
  const late = await react(flinch(9), calm); assert.equal(late.pass, false, late.text); assert.equal(late.grade, 'warn'); assert.ok(late.value > 0.28 && late.value < 0.34, late.text); assert.match(late.where!, /(9|10)프레임/);
  const ok = await react(flinch(3), calm); assert.equal(ok.pass, true, ok.text); assert.ok(ok.value >= 0.09); assert.equal((await react(flinch(0), calm)).pass, true);
  // 끝까지 서 있기만 하는 동작과, 이름이 달라도 react를 적은 동작.
  const never = await react(flinch(99), calm); assert.equal(never.pass, false); assert.match(never.text, /달라지지 않음/); assert.equal((await react({ ...flinch(9), name: 'stagger', react: {} }, calm)).pass, false);
  // 서기 동작이 없으면 시작한 자세와 견준다.
  assert.equal((await react(motion('hit', 24, { chest: f => (f > 9 ? -14 : 0) }), null)).pass, false);
  // 때리는 쪽과 서기는 재지 않는다.
  const { cx } = await setup(), set = checkMotions(cx, [await fit(idle()), await fit(thrust())]); assert.ok(!set.motions.some(m => m.checks.some(c => c.id === '차5')));
});

test('차5 히트스톱: 적어 둔 길이는 빼고 재고, 길이를 모르면 재지 못했다고 묻는다. 맞기 전에 움직이면 이른 것으로 센다', async () => {
  const calm = idle({ chest: breath, head: breath }), go = (wait: number, r: Motion['react']): Promise<CheckLine> => react(flinch(wait, { react: r }), calm);
  // 서 있던 자세로 0.3초 멈췄다가 움찔하는 게임도, 움찔한 자세로 멈추는 게임도 맞다.
  assert.equal((await go(9, { stop: 0.25 })).pass, true); assert.equal((await go(0, { stop: 0.25 })).pass, true); assert.equal((await go(15, { stop: 0.25 })).pass, false);
  const open = await go(9, { stop: true }); assert.equal(open.skipped, true); assert.match(open.text, /^재지 못함/); const { cx } = await setup(), fits = [await fit(idle()), await fit(flinch(9, { react: { stop: true } }))], looks = looksOf(checkMotions(cx, fits), fits.map(f => f.clip), 's'); assert.ok(looks.find(l => l.motion === 'hit')!.lines.some(t => t.startsWith('차5')));
  const early = await go(3, { at: 12 }); assert.equal(early.pass, false); assert.ok(early.value < -L.react.value, early.text); assert.match(early.text, /이름/); assert.equal((await go(10, { at: 12 })).pass, true);
});

test('차5: 함께 넣어 둔 기본 맞기와 쓰러짐은 어느 묶음에서도 걸리지 않는다', async () => {
  const { cx } = await setup(); for (const s of Object.keys(STYLES)) { const fits = await Promise.all((await styleMotions(s)).filter(m => ['idle', 'hit', 'knockdown'].includes(m.name)).map(fit)); const got = checkMotions(cx, fits).motions.flatMap(m => lines(m, '차5')); assert.equal(got.length, 2, s); assert.deepEqual(got.filter(c => !c.pass).map(c => c.text), [], s); }
});

test('차6 그림자: 주먹이 끝까지 몸통 안에 있으면 알리고, 몸 밖으로 뻗으면 통과. 공격이 아니면 재지 않는다', async () => {
  const e = await dressed({ weapons: [], drop: ['spear'], place: { cape: { at: [75, 10], on: 'neck', layer: 'back' } } }), cx = context(e), run = (m: Motion): MotionReport => { const r = e.fitter.fit(m, { raw: true }); return checkClip(cx, r.clip, r); };
  const hit = { events: [{ f: 9, name: 'hit' }] }, by = (a: number, b: number) => (f: number): number => (f < 6 ? a : f >= 9 ? b : a + (b - a) * (f - 6) / 3);
  // 팔꿈치를 접어 주먹을 가슴 앞에 댄 채 끝나는 주먹질과, 앞으로 뻗은 주먹질.
  const inside = line(run(motion('punch', 18, { arm_R_up: by(135, 120), arm_R_lo: by(40, -20) }, hit)), '차6'); assert.equal(inside.pass, false, inside.text); assert.equal(inside.grade, 'info'); assert.equal(inside.value, 0); assert.match(inside.where!, /hand_R 9프레임/);
  const out = line(run(motion('punch', 18, { arm_R_up: by(140, 0), arm_R_lo: by(40, 0) }, hit)), '차6'); assert.equal(out.pass, true); assert.ok(out.value > 0.3, out.text);
  assert.equal(lines(run(motion('block', 18, { arm_R_up: by(135, 120), arm_R_lo: by(40, -20) })), '차6').length, 0, '막기는 공격이 아니다');
  // 발차기는 찬 발을 본다. 디디고 있는 발은 때리는 곳으로 치지 않는다.
  const kick = line(run(motion('kick', 18, { 'ankle_R.x': by(0, 0.8), 'ankle_R.y': by(-0.1, -0.5) }, hit)), '차6'); assert.match(kick.text, /foot_R/); assert.equal(kick.pass, true); assert.ok(kick.value > 0.3, kick.text);
  // 머리로 들이받는 공격은 때리는 곳이 곧 몸이다.
  assert.match(line(run(motion('headbutt', 18, { chest: by(-15, 25), head: by(-20, 25), arm_R_up: 100, arm_L_up: 100 }, hit)), '차6').text, /^재지 않음/); assert.match(line(run(motion('still', 18, {}, hit)), '차6').text, /^재지 않음/);
});

test('차7 왼쪽 보기: 답이 없으면 전체에 한 번만 묻고, 그대로여야 한다고 적은 칼과 글자가 뒤집히면 경고, 뒤집어도 된다고 답하면 통과', async () => {
  const { d, cx } = await setup(), fits = [idle(), thrust()].map(m => d.fitter.fit(m)), clips = fits.map(f => f.clip), pk = packCharacter('p', d.rig, clips, d.images, 320, 'p.webp'), go = (flip?: FlipAnswer) => checkMotions(cx, fits, { data: pk.data, atlas: pk.atlas, flip }), seven = (flip?: FlipAnswer): CheckLine[] => [go(flip)].flatMap(s => [...s.whole, ...s.motions.flatMap(m => m.checks)]).filter(c => c.id === '차7');
  const open = seven(); assert.equal(open.length, 1); assert.equal(open[0].grade, 'ask'); assert.equal(open[0].pass, false); assert.match(open[0].text, /오른손의 spear.*왼손/); assert.match(open[0].text, /글자/); assert.match(open[0].text, /흉터/);
  const sword = seven({ keep: ['spear'] }); assert.equal(sword.length, 1); assert.equal(sword[0].grade, 'warn'); assert.equal(sword[0].pass, false); assert.match(sword[0].text, /spear\(오른손에서 왼손으로\)/); const both = seven({ keep: ['spear', 'torso'] })[0]; assert.equal(both.value, 2); assert.equal(both.where, 'spear, torso');
  assert.equal(seven('ok')[0].pass, true); assert.match(seven('never')[0].text, /^재지 않음/); assert.match(seven({ keep: ['없는것'] })[0].text, /^재지 못함/);
  // 답은 동작마다가 아니라 하나이고, 내보낸 파일에 대한 질문과 섞이지 않는다.
  const set = go(), looks = looksOf(set, clips, 's'), left = looks.filter(l => l.motion === null); assert.equal(left.length, 1); assert.match(left[0].id, /^motion_flip_/); assert.match(left[0].ask, /왼쪽/); assert.equal(judge(set, looks, Object.fromEntries(looks.map(l => [l.id, 'ok']))).verdict, 'pass'); assert.equal(judge(set, looks, Object.fromEntries(looks.map(l => [l.id, l === left[0] ? 'unsure' : 'ok']))).verdict, 'review');
  assert.equal(looksOf(go('ok'), clips, 's').filter(l => l.motion === null).length, 0);
});

test('새 항목: rate, react, limbs, flip에 이상한 값을 적으면 까닭을 말하고, 입힌 동작까지 이어지며 팔다리를 바꾸면 함께 바뀐다', async () => {
  const bad = (more: object): string => validateMotion({ ...idle(), ...more }).join(' '); for (const r of [0, -1, '2', NaN, 100]) assert.match(bad({ rate: r }), /rate/); assert.equal(bad({ rate: 1.5, react: { at: 3, stop: 0.2 }, limbs: { arm_L: 'move', leg_R: 'still' } }), ''); assert.equal(bad({ react: {} }), '');
  for (const r of [null, [], 'x', { stopp: 1 }, { at: 31 }, { at: -1 }, { stop: -0.1 }, { stop: false }]) assert.match(bad({ react: r }), /react/, JSON.stringify(r)); for (const l of [null, [], { arm: 'move' }, { arm_L: 'yes' }]) assert.match(bad({ limbs: l }), /limbs/, JSON.stringify(l));
  const m: Motion = { ...idle(), rate: 1.1, react: { at: 2, stop: true }, limbs: { arm_L: 'still', leg_R: 'move' } }, c: RigClip = (await fit(m)).clip; assert.equal(c.rate, 1.1); assert.deepEqual(c.react, m.react); assert.deepEqual(c.limbs, m.limbs); assert.deepEqual(swapArms(m).limbs, { arm_R: 'still', leg_R: 'move' }); assert.deepEqual(swapLegs(m).limbs, { arm_L: 'still', leg_L: 'move' });
  const flip = (v: unknown): string => validateSetup({ flip: v }, new Map([['spear', [40, 420] as [number, number]]]), []).join(' '); for (const v of ['ok', 'never', { keep: ['spear'] }]) assert.equal(flip(v), ''); for (const v of ['yes', true, null, {}, { keep: [] }, { keep: 'spear' }, { keep: ['spear'], x: 1 }]) assert.match(flip(v), /flip은 "ok"/, JSON.stringify(v)); assert.match(flip({ keep: ['sper'] }), /혹시 spear인가요/);
});

test('animate: setup.json에 적은 flip을 검사에 넘기고, 다음에 쓸 setup.json에도 남긴다', async () => {
  const at = join(await mkdtemp(join(tmpdir(), 'madirig-flip-')), 'run'), out = join(at, '..', 'out'), file = join(at, 's.json'); await cp((await puppetRig()).dir, at, { recursive: true }); await writePng(join(at, 'parts', 'spear.png'), drawSpear());
  const go = async (flip?: FlipAnswer): Promise<string[]> => { await writeFile(file, JSON.stringify({ weapons: [{ part: 'spear', hand: 'R', grip: [20, 250], tip: [20, 14] }], style: 'spear', ...(flip ? { flip } : {}) })); let text = ''; const w = process.stdout.write.bind(process.stdout), e = process.stderr.write.bind(process.stderr); process.stdout.write = ((t: unknown, ...a: unknown[]) => { if (typeof t === 'string' && t.startsWith('{')) { text += t; return true; } return (w as (...q: unknown[]) => boolean)(t, ...a); }) as typeof process.stdout.write; process.stderr.write = (() => true) as typeof process.stderr.write; try { await main(['animate', at, '--setup', file, '--only', 'idle', '--no-preview', '--height', '128', '--out', out]); } finally { process.stdout.write = w; process.stderr.write = e; } return (JSON.parse(text) as { look: Array<{ motion: string | null; checks: string[] }> }).look.filter(l => l.motion === null).flatMap(l => l.checks); };
  const saved = async (): Promise<unknown> => (JSON.parse(await readFile(join(out, 'setup.json'), 'utf8')) as { flip?: unknown }).flip;
  assert.match((await go()).join(), /차7.*묻기/); assert.equal(await saved(), undefined, '답하지 않은 것을 답한 것으로 적지 않는다'); assert.match((await go({ keep: ['spear'] })).join(), /차7.*경고.*spear/); assert.deepEqual(await saved(), { keep: ['spear'] }); assert.deepEqual(await go('ok'), []); assert.equal(await saved(), 'ok');
});

test('기준: 값을 못 박고, 출처 없는 것은 임시로 두며, 어느 검사도 오류를 내지 않는다', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(L).map(([k, v]) => [k, +v.value.toFixed(4)])), { tipMove: 12, tipShare: 0.3333, screenRate: 60, tempo: 0.2, tempoGait: 0.5, frozen: 1, armStill: 5, react: 0.15, reactMove: 1, shadow: 0, shadowEdge: 1, mirrored: 0 });
  assert.deepEqual(Object.entries(L).filter(([, v]) => !(v as MotionLimit).source).map(([k]) => k), ['tipMove', 'tipShare', 'screenRate', 'armStill', 'reactMove', 'shadow', 'shadowEdge']); for (const v of Object.values(L) as MotionLimit[]) assert.ok(v.about && v.unit && v.rule! in ACT2_RULES);
  assert.deepEqual(Object.fromEntries(Object.entries(ACT2_RULES).map(([k, v]) => [k, v.grade])), { 자6: 'info', 자7: 'warn', 자8: 'info', 차5: 'warn', 차6: 'info', 차7: 'warn' }); for (const r of Object.values(ACT2_RULES)) if ('allow' in r) assert.ok(r.allow in ALLOWS);
});
