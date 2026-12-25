// 천과 머리카락 검사(천1~천12): 검사마다 일부러 망가뜨린 입력은 걸리고, 맞는 입력은 통과한다. 재생기의 흔들림 계산도 함께 지킨다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dressed, motion, thrust, walk, Dressed } from './helpers/rigged.js';
import { packCharacter } from '../src/motion/pack.js';
import { Actor, Character } from '../src/player/actor.js';
import { RigClip } from '../src/player/clip.js';
import { Rig, RigSpring } from '../src/player/rig.js';
import { checkClip, checkContext, CheckContext, MotionReport, resultOf } from '../src/motion/check.js';
import { calmDown, growth, lagOf, springFaults, stiffness } from '../src/motion/check-cloth.js';
import { CLOTH_LIMITS as L, CLOTH_MEASURES, CLOTH_RULES } from '../src/motion/rules-cloth.js';
import { CheckLine, MOTION_MEASURES, MotionLimit, RuleId } from '../src/motion/rules.js';
import { unmeasured } from '../src/motion/look.js';
import type { Motion } from '../src/motion/format.js';
import type { Setup } from '../src/motion/extras.js';

type ClothId = keyof typeof CLOTH_RULES;
const CLOTHS: Record<string, Setup> = {
  cape: {}, hair: { soft: { cape: 'hair' } }, ribbon: { soft: { cape: 'ribbon' } },
  skirt: { soft: { cape: 'skirt' }, place: { cape: { at: [75, 10], on: 'hip', layer: 'back', scale: 0.5 } } }, hang: { soft: { cape: 'hang' }, place: { cape: { at: [75, 10], on: 'hip', layer: 'back', scale: 0.4 } } },
};
const made = new Map<string, Promise<Dressed>>();
const wear = (kind = 'cape'): Promise<Dressed> => { if (!made.has(kind)) made.set(kind, dressed(CLOTHS[kind])); return made.get(kind)!; };
/** 리그를 고친 뒤 검사 준비물을 만든다. actor를 주면 재생기를 망가뜨린 것으로 바꾼다. */
async function context(edit: (r: Rig) => void = () => {}, kind = 'cape', spoil?: (a: Actor) => void): Promise<{ cx: CheckContext; d: Dressed; rig: Rig }> {
  const d = await wear(kind), rig = JSON.parse(JSON.stringify(d.rig)) as Rig; edit(rig);
  const ch = new Character(packCharacter('p', rig, [], d.images, 256, 'p.webp').data); if (spoil) ch.actor = function (this: Character): Actor { const a = new Actor(this); spoil(a); return a; };
  return { cx: checkContext(rig, ch, d.solids, d.images, d.fitter.ground), d, rig };
}
const springs = (over: Partial<RigSpring>) => (r: Rig): void => { for (const s of r.springs!) Object.assign(s, over); };
const idle = (n = 30, loop = true): Motion => motion('idle', n, {}, { loop });
async function check(m: Motion, o: { rig?: (r: Rig) => void; kind?: string; spoil?: (a: Actor) => void; clip?: (c: RigClip, r: Rig) => void } = {}): Promise<MotionReport> {
  const { cx, d, rig } = await context(o.rig, o.kind, o.spoil), r = d.fitter.fit(m), c = JSON.parse(JSON.stringify(r.clip)) as RigClip; o.clip?.(c, rig); return checkClip(cx, c, r);
}
const lines = (r: MotionReport, id: ClothId): CheckLine[] => r.checks.filter(c => c.id === id);
const line = (r: MotionReport, id: ClothId): CheckLine => { const c = lines(r, id)[0]; assert.ok(c, `${id} 검사가 있어야 한다`); return c; };
const caught = (r: MotionReport, id: ClothId, grade: string, where?: RegExp): void => { const c = line(r, id); assert.equal(c.pass, false, `${id} 걸려야 한다: ${c.text}`); assert.equal(c.grade, grade, c.text); if (where) assert.match(c.where ?? '', where); };
const fine = (r: MotionReport, id: ClothId): void => { const c = line(r, id); assert.ok(c.pass && !c.skipped, `${id} 재고 통과해야 한다: ${c.text} ${c.where ?? ''}`); };
const skipped = (r: MotionReport, id: ClothId, text: RegExp): void => { const c = line(r, id); assert.equal(c.skipped, true, c.text); assert.match(c.text, text); };
const sway = (n = 30, deg = 14): Motion => motion('sway', n, { chest: f => deg * Math.sin(2 * Math.PI * f / n) }, { loop: true });
const inside = (a: Actor): { theta: Float64Array; omega: Float64Array } => a as unknown as { theta: Float64Array; omega: Float64Array };

test('맞는 예: 서기, 걷기, 찌르기에서는 어떤 천도 새 검사에 걸리지 않는다', async () => {
  for (const kind of Object.keys(CLOTHS)) for (const m of [idle(), walk(), thrust()]) {
    const r = await check(m, { kind }), mine = r.checks.filter(c => c.id in CLOTH_RULES);
    assert.deepEqual(mine.filter(c => !c.pass || unmeasured(c)).map(c => `${kind} ${m.name} ${c.id} ${c.text} ${c.where}`), []); assert.deepEqual(Object.keys(CLOTH_RULES).filter(id => !mine.some(c => c.id === id)), [], '검사마다 한 줄은 남긴다');
    assert.deepEqual(r.checks.filter(c => c.grade === 'error' && !c.pass), []);
  }
});

test('흔들리는 뼈가 없는 리그는 재지 않는다고 적고, 사용자에게 묻지 않는다', async () => {
  const r = await check(walk(), { rig: q => { q.springs = []; } }); for (const id of Object.keys(CLOTH_RULES) as ClothId[]) { skipped(r, id, /^재지 않음/); assert.equal(unmeasured(line(r, id)), false); }
});

test('천1 계산이 터짐: 감쇠를 빠뜨려 숫자가 아닌 값이 나오면 불합격이고 다른 천 검사가 합격이라고 하지 않는다', async () => {
  const r = await check(walk(), { rig: q => { delete (q.springs![0] as Partial<RigSpring>).damp; } }); caught(r, '천1', 'error', /cape_F/); assert.equal(r.result, 'fail'); for (const id of ['천2', '천3', '천4', '천6', '천7', '천9'] as ClothId[]) skipped(r, id, /판정 못 함/);
  fine(await check(walk()), '천1');
});

test('천1 안정 한계: 되돌리는 힘이 이 계산법의 한계를 넘으면 경고, 바로 아래는 통과. 한계식은 실제 재생기와 맞는다', async () => {
  const damp = 0.5, edge = 2 * (Math.sqrt(1 + damp * damp) - damp) * 120 / (2 * Math.PI); assert.ok(edge > 23 && edge < 24); assert.ok(Math.abs(stiffness({ freq: edge, damp }) - 1) < 1e-9); assert.ok(growth({ freq: edge * 1.01, damp }) > 1 && growth({ freq: edge * 0.99, damp }) < 1);
  caught(await check(idle(), { rig: springs({ freq: edge * 1.05, damp }) }), '천1', 'warn', /cape/); fine(await check(idle(), { rig: springs({ freq: edge * 0.95, damp }) }), '천1');
  // 감쇠가 다르면 한계도 다르다 (감쇠 없는 Verlet의 2를 그대로 쓰지 않는다).
  for (const z of [0, 0.15, 1]) { const f = 2 * (Math.sqrt(1 + z * z) - z) * 120 / (2 * Math.PI); for (const k of [0.97, 1.03]) { const { cx } = await context(springs({ freq: f * k, damp: z, limit: 1e6, drag: 0 }), 'hair'), c = calmDown(cx)[0]; if (z > 0 || k > 1) assert.equal(c.blown || c.left >= L.clothCalm.value, k > 1, `감쇠 ${z}, 한계의 ${k}배: ${JSON.stringify(c)}`); } }
});

test('천2 놓아두면 멈추는지: 감쇠가 거꾸로면 불합격, 감쇠가 없으면 경고, 약해도 감쇠가 있으면 통과', async () => {
  const wild = await check(idle(), { rig: springs({ damp: -0.05, limit: 1e6 }) }); caught(wild, '천2', 'error', /cape/); assert.match(line(wild, '천2').text, /끝없이/); assert.equal(wild.result, 'fail');
  caught(await check(idle(), { rig: springs({ damp: 0 }) }), '천2', 'warn', /cape/); caught(await check(idle(), { rig: springs({ damp: -0.05 }) }), '천2', 'warn'); // 폭이 막혀 있으면 끝없이 커지지는 않고 계속 떤다
  for (const damp of [0.1, 0.5, 1]) fine(await check(idle(), { rig: springs({ damp }) }), '천2'); assert.match(line(await check(idle()), '천2').text, /초 뒤에 멈춤/); fine(await check(idle(), { kind: 'hang' }), '천2');
  // 너무 느려 끝까지 못 본 것은 통과라고 하지 않는다.
  const slow = line(await check(idle(), { rig: springs({ freq: 0.05, damp: 0.05 }) }), '천2'); assert.ok(unmeasured(slow), slow.text);
});

test('천3 두 번 돌린 결과: 난수가 섞인 재생기는 불합격, 그대로인 재생기는 통과', async () => {
  let seed = 1; const r = await check(walk(), { spoil: a => { const up = a.update.bind(a); a.update = dt => { up(dt); seed = seed * 16807 % 2147483647; inside(a).omega.forEach((v, i) => { if (v) inside(a).omega[i] = v + seed / 2147483647 - 0.5; }); return a; }; } });
  caught(r, '천3', 'error', /cape/); assert.match(line(r, '천3').text, /두 번 돌린/); assert.equal(r.result, 'fail'); fine(await check(walk()), '천3');
});

test('천3 화면 빠르기: 화면마다 간격의 제곱만큼 미는 재생기는 경고, 고르게 나눠 계산하는 재생기는 통과', async () => {
  const push = (k: number) => (a: Actor): void => { const up = a.update.bind(a); a.update = dt => { up(dt); a.character.rig.springs!.forEach(s => s.bones.forEach(b => { inside(a).omega[a.character.player.index.get(b)!] += k * dt * dt; })); return a; }; };
  const r = await check(walk(), { spoil: push(40000) }); caught(r, '천3', 'warn', /cape/); assert.ok(line(r, '천3').value > L.clothRate.value); fine(await check(walk(), { spoil: push(100) }), '천3');
});

test('재생기: 빠르게 도는 몸과 앞으로 나아가는 몸에서도 초당 30장과 60장의 천이 1px 안에서 같다', async () => {
  // 고치기 전에는 한 장마다 몸의 각도를 한 번에 넘겨서, 몸을 급히 돌리는 동작에서 3px까지 벌어졌다.
  const spin = motion('spin', 20, { chest: f => (f < 4 ? 0 : f < 8 ? (f - 4) * 12 : 48), 'hip.x': 0 }), dash = motion('dash', 12, { 'ankle_R.y': f => (f > 2 && f < 9 ? -0.12 : 0), 'ankle_L.y': f => (f > 2 && f < 9 ? -0.12 : 0) }, { travel: 1.6 });
  for (const kind of ['cape', 'hair']) for (const m of [spin, dash]) { const r = await check(m, { kind }); fine(r, '천3'); }
});

test('천4 되풀이할 때의 이음매: 감쇠가 거의 없어 바퀴를 거듭해도 맞지 않으면 경고, 보통 천은 통과', async () => {
  const r = await check(walk(), { rig: springs({ damp: 0.004, drag: 0.6 }) }); caught(r, '천4', 'warn', /cape/); assert.match(line(r, '천4').text, new RegExp(`${CLOTH_MEASURES.clothLaps.value}바퀴째`)); fine(await check(walk()), '천4'); fine(await check(sway()), '천4');
  skipped(await check(thrust()), '천4', /되풀이하지 않는/);
});

test('천5 시작할 때 튐: 몸이 멈춰 있는데 천이 혼자 흔들리며 시작하면 경고, 가라앉은 자세에서 시작하면 통과', async () => {
  const kick = (v: number) => (a: Actor): void => { const go = a.play.bind(a); a.play = (n, o) => { go(n, o); a.character.rig.springs!.forEach(s => s.bones.forEach(b => { inside(a).omega[a.character.player.index.get(b)!] = v; })); return a; }; };
  const still = motion('wait', 24, { chest: f => (f < 12 ? 0 : (f - 12) * 2) }); caught(await check(still, { spoil: kick(300) }), '천5', 'warn', /cape/); fine(await check(still, { spoil: kick(1) }), '천5'); fine(await check(still), '천5'); skipped(await check(walk()), '천5', /몸이 움직임/);
});

test('재생기: 처음 시작하는 천은 그 동작의 첫 자세에 매달려 있고, 바닥까지 닿는 천은 처음부터 누워 있다', async () => {
  // 고치기 전에는 기본 자세의 천에서 시작해, 숙이고 멈춰 있기만 해도 망토가 저절로 흔들렸다.
  const bow = motion('bow', 20, { chest: 20 }); fine(await check(bow), '천5'); assert.ok(line(await check(bow), '천5').value < 0.01);
  const d = await dressed({ place: { cape: { at: [75, 10], on: 'hip', layer: 'back', scale: 2.6 } } }), ch = new Character(packCharacter('p', d.rig, [d.fitter.fit(idle()).clip], d.images, 256, 'p.webp').data), a = ch.actor(); a.play('idle', { fade: 0 });
  const tips = (): number[] => d.rig.springs!.flatMap(s => { const b = s.bones[s.bones.length - 1], q = a.bone(b, d.rig.bones.find(w => w.name === b)!.len); return [q.x, q.y]; }), before = tips(); for (let i = 0; i < 5; i++) a.update(1 / 60); tips().forEach((v, i) => assert.ok(Math.abs(v - before[i]) < 0.01, `저절로 ${v - before[i]}px 움직임`));
  // 다른 동작에서 넘어올 때는 흔들리던 천이 이어진다.
  const c = new Character(packCharacter('p', d.rig, [d.fitter.fit(sway()).clip, d.fitter.fit(idle()).clip], d.images, 256, 'p.webp').data).actor(); c.play('sway'); for (let i = 0; i < 20; i++) c.update(1 / 60); const was = c.swing('cape_B1'); c.play('idle'); assert.deepEqual(c.swing('cape_B1'), was); assert.throws(() => c.swing('none'), /none/);
});

const nudge = (bone: string, x: (l: number) => number, y = 0) => (c: RigClip, r: Rig): void => { const n = c.loop ? c.frames : c.frames + 1, l = r.bones.find(b => b.name === bone)!.len; c.move = { ...c.move, [bone]: [new Array(n).fill(0).map((_, f) => (f === 5 ? x(l) : 0)), new Array(n).fill(y)] }; };
test('천6 붙은 자리: 몸에서 6px 떨어진 망토는 경고, 몸이 숙여져 함께 돈 망토는 통과', async () => {
  const px = (await wear()).H / MOTION_MEASURES.view.value; const r = await check(walk(), { clip: nudge('cape_B1', () => 6 * px) }); caught(r, '천6', 'warn', /cape_B 5프레임/); assert.ok(Math.abs(line(r, '천6').value - 6) < 0.1, line(r, '천6').text);
  fine(await check(walk(), { clip: nudge('cape_B1', () => 0.6 * px) }), '천6'); fine(await check(sway(30, 20)), '천6');
});

test('천7 늘어난 길이: 1.35배로 늘어난 마디는 경고, 5%는 숫자만 적고, 늘린다고 적은 동작은 봐준다', async () => {
  // 둘째 마디를 첫 마디의 방향으로 옮기면 첫 마디가 그만큼 길어진다.
  const pull = (k: number) => nudge('cape_B2', l => l * k), r = await check(walk(), { clip: pull(0.35) }); caught(r, '천7', 'warn', /cape_B1 5프레임/); assert.ok(Math.abs(line(r, '천7').value - 1.35) < 0.02, line(r, '천7').text);
  const some = lines(await check(walk(), { clip: pull(0.05) }), '천7'); assert.ok(some[0].pass); assert.ok(some.some(c => c.grade === 'info' && /기준 안이지만/.test(c.text))); const none = lines(await check(walk()), '천7'); assert.equal(none[0].value, 1); assert.ok(!none.some(c => /기준 안이지만/.test(c.text)));
  assert.equal(line(await check({ ...walk(), allow: [{ rule: 'stretch', why: '망토를 늘리는 연출' }] }, { clip: pull(0.35) }), '천7').allowed, '망토를 늘리는 연출');
  // 뼈의 길이가 그대로여도 꺾인 그림은 늘어난다. 합격을 가르지 않고 적어 둔다.
  assert.ok(lines(await check(thrust()), '천7').some(c => c.grade === 'info' && /꺾인 곳/.test(c.text)));
});

test('천8 몸 뚫기: 막아 둔 모양으로 넘어온 천은 경고, 닿지 않으면 통과. 모양이 없거나 처음부터 겹쳤으면 합격이라 하지 않는다', async () => {
  const { d } = await context(), P = d.player, tip = P.bonePoint('cape_B2', P.restWorld, d.rig.bones.find(b => b.name === 'cape_B2')!.len), wall = (gap: number, more: object = {}) => (r: Rig): void => { r.bodies = [{ bone: 'hip', from: [tip[0] - 40 - gap, tip[1] - 80], to: [tip[0] - 40 - gap, tip[1] + 40], r: 40, ...more }]; };
  // 걸으면 망토가 뒤로 밀린다. 바로 뒤에 둔 몸 모양에는 들어가고, 멀리 둔 것에는 들어가지 않는다.
  const windy = (f: (r: Rig) => void) => (r: Rig): void => { f(r); springs({ drag: 1.2 })(r); }, r = await check(walk(), { rig: windy(wall(5)) }); caught(r, '천8', 'warn', /cape_B이 hip에/); fine(await check(walk(), { rig: windy(wall(400)) }), '천8'); fine(await check(walk(), { rig: windy(wall(5, { springs: ['cape_F'], r: 20 })) }), '천8');
  const none = await check(walk()); skipped(none, '천8', /판정 못 함/); assert.equal(unmeasured(line(none, '천8')), false); skipped(await check(walk(), { rig: r => { r.bodies = [{ bone: 'hip', from: [0, -300], r: 5000 }]; } }), '천8', /모두 겹쳐/);
  for (const bad of [{ bone: 'nothing' }, { r: Number.NaN }, { springs: ['capee'] }]) { const c = line(await check(walk(), { rig: wall(5, bad) }), '천8'); assert.ok(unmeasured(c), `잘못 적은 모양은 묻는다: ${c.text}`); }
});

test('천9 끝이 늦게 따라옴: 키를 거꾸로 밀어 끝이 먼저 움직이면 경고, 몸을 따라 흔들린 천은 통과', async () => {
  const n = 30, wave = (f: number, lead: number): number => 14 * Math.sin(2 * Math.PI * (f + lead) / n), stiff = springs({ freq: 9, damp: 0.7, drag: 0 }), keyed = (a: number, b: number) => (c: RigClip): void => { for (const s of ['F', 'B']) { c.rot[`cape_${s}1`] = Array.from({ length: n }, (_, f) => wave(f, a) - wave(f, 0)); c.rot[`cape_${s}2`] = Array.from({ length: n }, (_, f) => wave(f, b) - wave(f, a)); } };
  const r = await check(sway(), { rig: stiff, clip: keyed(4, 8) }); caught(r, '천9', 'warn', /cape/); assert.ok(line(r, '천9').value < -4, line(r, '천9').text); fine(await check(sway(), { rig: stiff, clip: keyed(-3, -6) }), '천9');
  const soft = await check(sway()); fine(soft, '천9'); assert.ok(line(soft, '천9').value > 2, line(soft, '천9').text); skipped(await check(idle()), '천9', /재지 않음/);
  // 뼈가 뻣뻣해 거의 함께 도는 천은 합격도 불합격도 아니다.
  skipped(await check(sway(60, 8), { rig: springs({ freq: 20, damp: 0.5, drag: 0 }) }), '천9', /판정 못 함.*뻣뻣/);
});

test('천9 늦은 시간 재기: 밀린 만큼을 부호까지 되찾고, 닮지 않은 움직임은 정하지 않는다', () => {
  const s = (lag: number, h = 1, n = 60): number[] => Array.from({ length: n }, (_, i) => 10 * Math.sin(2 * Math.PI * h * (i - lag) / n)); for (const k of [-6, 0, 5, 20]) assert.equal(lagOf(s(0), s(k), true, 30), k); assert.equal(lagOf(s(0, 3), s(4, 3), true, 30), 4, '한 바퀴에 세 번 흔들려도');
  const hit = (at: number): number[] => Array.from({ length: 60 }, (_, i) => 20 / (1 + Math.exp(-(i - at)))); assert.equal(lagOf(hit(20), hit(26), false, 30), 6); assert.equal(lagOf(hit(26), hit(20), false, 30), -6); assert.equal(lagOf(s(0, 1), s(0, 4), true, 30), null);
});

test('천10 길이에 맞는 빠르기: 진자의 두 배 밖이면 숫자와 함께 벗어났다고 적지만 합격은 막지 않는다', async () => {
  const at = async (over: (r: Rig) => void) => { const r = await check(idle(), { rig: over }), c = line(r, '천10'); assert.equal(c.grade, 'info'); assert.ok(c.pass); assert.equal(resultOf([c]), 'pass'); return c; };
  const fast = await at(springs({ freq: 10 })); assert.match(fast.text, /벗어남/); assert.ok(fast.value < L.clothFast.value); const slow = await at(springs({ freq: 0.2 })); assert.match(slow.text, /벗어남/); assert.ok(slow.value > L.clothSlow.value); assert.doesNotMatch((await at(springs({}))).text, /벗어남/);
  assert.match((await at(r => { r.bones.find(b => b.name === 'cape_B2')!.len *= 1.5; r.springs!.find(s => s.name === 'cape_B')!.freq *= 1.6; })).text, /cape_B이 더 짧은 cape_F보다 빠름/);
  // 식으로 구한 주기가 재생기가 실제로 흔드는 주기와 같다.
  const { cx, rig } = await context(springs({ damp: 0.05, drag: 0, limit: 90 }), 'hair'), root = rig.bones.find(b => b.parent === null)!.name, still = (name: string, deg: number): RigClip => ({ name, fps: 30, frames: 1, loop: true, rot: { [root]: [deg] } }); Object.assign(cx.character.data.clips, { a: still('a', 5), b: still('b', 0) });
  const a = cx.character.actor(), bone = rig.springs![0].bones[0], ups: number[] = []; a.play('a', { fade: 0 }).play('b', { fade: 0 }); let was = a.swing(bone).speed; for (let i = 1; i < 400; i++) { a.update(1 / 120); const v = a.swing(bone).speed; if (was < 0 && v >= 0) ups.push(i / 120); was = v; } const T = (ups[3] - ups[0]) / 3, want = 1 / rig.springs![0].freq / Math.sqrt(1 - 0.05 ** 2); assert.ok(Math.abs(T / want - 1) < 0.03, `${T} ${want}`);
});

test('천11 줄의 구조: 끊긴 줄, 되돌아오는 줄, 두 줄이 함께 움직이는 뼈, 길이 0은 불합격. 한 뿌리에서 갈라진 두 가닥은 통과', async () => {
  const bad = async (f: (r: Rig) => void, text: RegExp) => { const r = await check(idle(), { rig: f }); caught(r, '천11', 'error'); assert.match(line(r, '천11').text, text); assert.equal(r.result, 'fail'); }, of = (r: Rig, n: string): RigSpring => r.springs!.find(s => s.name === n)!, bone = (r: Rig, n: string) => r.bones.find(b => b.name === n)!;
  await bad(r => { of(r, 'cape_B').bones = ['cape_B1', 'gone']; }, /gone이 없음/); await bad(r => { of(r, 'cape_B').bones = ['cape_B2', 'cape_B1']; }, /이어져 있지 않음/); await bad(r => { of(r, 'cape_B').bones = ['cape_B1', 'cape_B2', 'cape_B1']; }, /되돌아옴/);
  await bad(r => { of(r, 'cape_B').bones = ['cape_F1']; }, /함께 움직임/); await bad(r => { bone(r, 'cape_B2').len = 0; }, /길이가 0/); await bad(r => { of(r, 'cape_B').bones = []; }, /뼈가 없음/);
  const ok = await check(idle()); fine(ok, '천11'); const { rig } = await context(); assert.equal(rig.bones.find(b => b.name === 'cape_B1')!.parent, rig.bones.find(b => b.name === 'cape_F1')!.parent, '맞는 예의 두 줄은 한 뼈에서 갈라진다');
  // 돌고 도는 뼈는 재생기를 만들 수도 없으므로 자료만 넣어 본다. 멈추지 않고 돌면 안 된다.
  const loop = JSON.parse(JSON.stringify(rig)) as Rig; bone(loop, 'cape_B1').parent = 'cape_B2'; assert.match(springFaults(loop).join(), /돌고 돎/); assert.deepEqual(springFaults(rig), []);
  // 줄이 모두 끊겨 있으면 나머지를 통과했다고 하지 않는다.
  const all = await check(idle(), { rig: r => { for (const s of r.springs!) s.bones = ['gone']; } }); caught(all, '천11', 'error'); skipped(all, '천3', /판정 못 함/);
});

test('천12 이웃한 줄의 엇갈림: 앞줄과 뒷줄이 X자로 꼬이면 묻고, 좁아지기만 하면 통과. 한 줄짜리 천은 재지 않는다', async () => {
  const twist = (deg: number) => (c: RigClip): void => { const n = c.loop ? c.frames : c.frames + 1; c.rot.cape_F1 = new Array(n).fill(0).map((_, f) => (f > 8 && f < 25 ? deg : 0)); c.rot.cape_B1 = c.rot.cape_F1.map(v => -v); };
  const r = await check(idle(), { clip: twist(35) }); caught(r, '천12', 'ask', /cape_F과 cape_B/); assert.notEqual(r.result, 'pass'); fine(await check(idle(), { clip: twist(4) }), '천12'); fine(await check(sway(30, 24)), '천12'); skipped(await check(idle(), { kind: 'hair' }), '천12', /여러 줄/);
  // 몸이 눕거나 뒤집혀도 몸에서 본 순서가 그대로면 꼬인 것이 아니다.
  fine(await check(motion('flip', 30, { hip: f => 12 * f, chest: f => 12 * f, head: f => 12 * f, 'hip.y': -0.6, 'ankle_R.y': -0.6, 'ankle_L.y': -0.6 })), '천12');
});

test('천의 기준표: 출처 없는 값은 임시로 남고, 오류는 출처가 있는 값으로만 낸다', () => {
  assert.deepEqual(Object.entries(CLOTH_RULES).filter(([, r]) => r.grade === 'error').map(([id]) => id), ['천1', '천2', '천3', '천11']); assert.deepEqual(Object.keys(CLOTH_RULES), Array.from({ length: 12 }, (_, i) => `천${i + 1}`));
  for (const [k, v] of Object.entries(L) as Array<[string, MotionLimit]>) { assert.ok(v.about && v.unit && (v.rule as RuleId) in CLOTH_RULES, k); }
  assert.deepEqual((Object.entries(L) as Array<[string, MotionLimit]>).filter(([, v]) => v.source).map(([k]) => k), ['clothFinite', 'clothStable', 'clothSame', 'clothChain'], '1px, 1.10배, 두 배는 빌려 오거나 정한 값이라 임시다');
  assert.ok(Object.values(CLOTH_MEASURES).every(v => v.about && v.unit));
});
