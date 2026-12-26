// 게임 재생기: 동작 이어 하기, 이벤트, 뒤집기, 흔들림, 표정, 그림 한 장으로 모으기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dressed, motion, thrust, walk, Dressed } from './helpers/rigged.js';
import { packCharacter, PackResult } from '../src/motion/pack.js';
import { Actor, Character } from '../src/player/actor.js';
import { clipFace, clipFrame, clipLength } from '../src/player/clip.js';
import { addExtras } from '../src/motion/extras.js';
import { clipExtent, drawActor, motionGrid, motionStrips } from '../src/render/motion.js';
import { newRaster } from '../src/core/raster.js';

const near = (a: number, b: number, e: number, what = ''): void => assert.ok(Math.abs(a - b) <= e, `${what} ${a}와 ${b}가 ${e}보다 더 다르다`);
let made: Promise<{ d: Dressed; pk: PackResult; ch: Character }> | null = null;
const setup = () => (made ??= (async () => {
  const d = await dressed(), clips = [motion('idle', 30, { chest: f => 2 * Math.sin(f / 30 * 2 * Math.PI) }, { loop: true }), walk(), thrust(), motion('defeat', 10, { hip: f => -9 * f }, { hold: true }), motion('beat', 10, {}, { loop: true, events: [{ f: 0, name: 'start' }, { f: 5, name: 'half' }] })].map(m => d.fitter.fit(m).clip);
  const pk = packCharacter('puppet', d.rig, clips, d.images, 320, 'puppet.webp');
  return { d, pk, ch: new Character(pk.data) };
})());
const spread = (a: Actor, b: Actor): number => { let m = 0; for (let i = 0; i < a.positions.length; i++) m = Math.max(m, Math.abs(a.positions[i] - b.positions[i])); return m; };

test('클립: 도는 동작은 처음으로 이어지고, 아닌 동작은 끝에서 멈추고, 표정은 적힌 프레임부터 바뀐다', () => {
  const c = { name: 'x', fps: 30, frames: 10, loop: true, rot: {}, face: [[0, 'calm'], [6, 'angry']] as Array<[number, string]> };
  assert.deepEqual(clipFrame(c, 9.5), [9, 0, 0.5]); assert.deepEqual(clipFrame({ ...c, loop: false }, 12), [10, 10, 0]);
  assert.equal(clipFace(c, 5.9), 'calm'); assert.equal(clipFace(c, 6), 'angry'); near(clipLength(c), 1 / 3, 1e-9);
});

test('재생기: 정점은 리그 재생기가 낸 자리와 같고, 자리와 크기와 방향을 따른다', async () => {
  const { ch, pk } = await setup(), a = ch.actor(); a.seek('idle', 0);
  // 흔들리지 않는 파츠를 RigPlayer로 다시 계산해 견준다.
  const clip = pk.data.clips.idle, pose = { rot: Object.fromEntries(Object.entries(clip.rot).map(([b, v]) => [b, v[0]])), move: { hip: [clip.move!.hip[0][0], clip.move!.hip[1][0]] as [number, number] } }, w = ch.player.world(pose);
  for (const n of ['torso', 'arm_R', 'leg_L', 'head']) { const p = ch.rig.parts.find(q => q.name === n)!, q = ch.parts.find(x => x.name === n)!, v = ch.player.skin(p, w); for (let i = 0; i < v.length; i++) near(a.positions[q.vertexStart * 2 + i], v[i], 0.02, n); }
  const b = ch.actor(); b.x = 100; b.y = 50; b.height = ch.height * 2; b.flip = true; b.seek('idle', 0);
  for (let i = 0; i < 40; i += 2) { near(b.positions[i], 100 - a.positions[i] * 2, 0.02); near(b.positions[i + 1], 50 + a.positions[i + 1] * 2, 0.02); }
  const t = a.weaponTip()!, u = b.weaponTip()!; near(u.x, 100 - t.x * 2, 0.01); near(u.y, 50 + t.y * 2, 0.01);
  assert.equal(a.weaponTip('L'), null); assert.throws(() => a.bone('없는뼈'), /없는뼈/);
});

test('재생기: 이벤트는 건너뛰거나 두 번 오지 않는다 (프레임이 느려도, 여러 바퀴를 돌아도)', async () => {
  const { ch } = await setup();
  for (const dt of [1 / 240, 1 / 60, 1 / 7, 0.9]) {
    const a = ch.actor(), log: string[] = []; a.onEvent = n => log.push(n); a.play('beat');
    const seconds = 1.8, n = Math.round(seconds / dt); for (let i = 0; i < n; i++) a.update(seconds / n);
    // 한 바퀴 1/3초: 1.8초에 5바퀴와 0.4바퀴. start는 6번(처음 포함), half는 5번.
    assert.equal(log.filter(x => x === 'start').length, 6, `dt ${dt}`); assert.equal(log.filter(x => x === 'half').length, 5, `dt ${dt}`);
    for (let i = 1; i < log.length; i++) assert.notEqual(log[i], log[i - 1], '번갈아 온다');
  }
  const hits: string[] = [], b = ch.actor(); b.onEvent = (n, c) => hits.push(`${c}:${n}`); b.play('idle').play('attack_1'); b.update(2); assert.deepEqual(hits, ['attack_1:hit']);
});

test('재생기: 끝나면 이어서 할 동작으로 넘어가고, 멈추는 동작은 끝난 자세로 남는다', async () => {
  const { ch } = await setup(), a = ch.actor(), done: string[] = [];
  a.play('attack_1', { then: 'idle', onEnd: c => done.push(c) }); for (let i = 0; i < 60; i++) a.update(1 / 60);
  assert.equal(a.clip, 'idle'); assert.deepEqual(done, ['attack_1']);
  a.play('defeat'); for (let i = 0; i < 120; i++) a.update(1 / 60);
  assert.equal(a.clip, 'defeat'); assert.equal(a.ended, true); near(a.frame, 10, 1e-9);
  assert.throws(() => a.play('춤'), /춤이 없어요.*idle/);
});

test('재생기: 동작을 바꿀 때 한 번에 튀지 않고 이어진다', async () => {
  const { ch } = await setup(), move = (fade: number): number => { const a = ch.actor(), b = ch.actor(); for (const q of [a, b]) { q.play('defeat'); for (let i = 0; i < 60; i++) q.update(1 / 60); } a.play('idle', { fade }); a.update(1 / 60); b.update(1 / 60); return spread(a, b); };
  const cut = move(0), soft = move(0.25); assert.ok(cut > ch.height * 0.3, `바로 바꾸면 크게 움직인다 ${cut}`); assert.ok(soft < cut * 0.1, `이어 바꾸면 조금씩 움직인다 ${soft}`);
});

test('재생기: 걷기는 알려 준 빠르기로 옮기면 발이 제자리에 머물고, rootMotion이 대신 옮겨 준다', async () => {
  const { ch } = await setup(), a = ch.actor(); a.rootMotion = true; a.play('move'); const v = a.speed; assert.ok(v > 0);
  const x0 = a.x; for (let i = 0; i < 60; i++) a.update(1 / 60); near(a.x - x0, v, 0.01);
  a.flip = true; const x1 = a.x; for (let i = 0; i < 30; i++) a.update(1 / 60); near(a.x - x1, -v / 2, 0.01, '뒤집으면 왼쪽으로');
});

test('재생기: 돌진처럼 한 번에 나아가는 동작은 rootMotion이 끝까지 옮기고, 그동안 디딘 발은 제자리에 있다', async () => {
  const d = await dressed(), up = (f: number): number => (f > 3 && f < 11 ? -0.12 : 0), m = motion('dash', 16, { 'ankle_R.y': up, 'ankle_L.y': up }, { travel: 1.5 }), clip = d.fitter.fit(m).clip, ch = new Character(packCharacter('p', d.rig, [clip, d.fitter.fit(motion('idle', 30, {}, { loop: true })).clip], d.images, 256, 'p.webp').data);
  near(clip.travel!, 1.5 * d.leg, 0.02); assert.equal(clip.path!.length, 17); assert.equal(clip.path![0], 0);
  const a = ch.actor(); a.rootMotion = true; a.play('dash', { fade: 0, then: 'idle' }); assert.equal(a.speed, 0, '발을 떼기 전에는 나아가지 않는다'); a.update(7 / 30); assert.ok(a.speed > 0); for (let i = 0; i < 60; i++) a.update(1 / 60); near(a.x, clip.travel!, 0.5); assert.equal(a.clip, 'idle'); assert.equal(a.speed, 0);
  const b = ch.actor(); b.play('dash', { fade: 0 }); b.flip = true; b.rootMotion = true; for (let i = 0; i < 60; i++) b.update(1 / 60); near(b.x, -clip.travel!, 0.5, '뒤집으면 왼쪽으로'); const c = ch.actor(); c.play('dash'); c.update(1); assert.equal(c.x, 0, 'rootMotion을 켜지 않으면 옮기지 않는다');
  assert.throws(() => c.play('dash', { then: 'nope' }), /이어서 할 동작 nope이 없어요.*idle/);
});

test('재생기: 빠르게 움직이면 망토가 뒤로 밀리고, 멈추면 가라앉고, 순간 이동에는 날리지 않는다', async () => {
  const { ch } = await setup(), a = ch.actor(); a.play('idle'); const tip = (): number => a.bone('cape_B1', 60).x - a.x;
  for (let i = 0; i < 60; i++) a.update(1 / 60); const still = tip();
  for (let i = 0; i < 30; i++) { a.x += ch.height * 0.05; a.update(1 / 60); } const fast = tip(); assert.ok(fast < still - 10, `뒤로 밀린다 ${still} → ${fast}`);
  for (let i = 0; i < 180; i++) a.update(1 / 60); near(tip(), still, 4, '가라앉는다');
  a.x += ch.height * 50; a.update(1 / 60); near(tip(), still, 4, '순간 이동');
  // 프레임이 아주 느려도 터지지 않는다.
  for (const dt of [0.5, 1, 3]) { a.x += 200; a.update(dt); } for (const p of a.positions) assert.ok(Number.isFinite(p));
});

test('재생기: 표정을 바꾸면 그 머리 그림만 그리고, 없는 표정이면 기본 얼굴을 그린다', async () => {
  const { d } = await setup(), head = d.images.get('head')!;
  const x = addExtras({ rig: d.rig, images: d.images, setup: {}, faces: new Map([['smile', { w: head.w, h: head.h, data: head.data.slice() }]]) });
  const images = new Map(d.images); images.set('face_smile', head);
  const ch = new Character(packCharacter('p', x.rig, [d.fitter.fit(motion('idle', 10, {}, { loop: true, face: [[0, 'neutral'], [5, 'smile']] })).clip], images, 200, 'p.webp').data), a = ch.actor(), names = () => a.visible.map(p => p.name);
  a.play('idle'); assert.ok(names().includes('head') && !names().includes('face_smile')); const v = a.indexVersion;
  a.update(6 / 30); assert.ok(names().includes('face_smile') && !names().includes('head')); assert.notEqual(a.indexVersion, v);
  a.face = 'nothing'; a.update(0); assert.ok(names().includes('head')); a.face = 'smile'; a.update(0); assert.ok(names().includes('face_smile'));
  assert.equal(a.indices.length, a.visible.reduce((s, p) => s + p.indexCount, 0));
});

test('그림 모으기: 파츠가 서로 겹치지 않고, 2의 거듭제곱 크기 한 장에 들어간다', async () => {
  const { pk, d } = await setup(), [w, h] = pk.data.imageSize; assert.equal(w & (w - 1), 0); assert.equal(h & (h - 1), 0); assert.equal(pk.atlas.w, w);
  const box = pk.data.rig.parts.map(p => { let a = 1e9, b = 1e9, c = -1e9, e = -1e9; for (let i = 0; i < p.uvs.length; i += 2) { a = Math.min(a, p.uvs[i]); c = Math.max(c, p.uvs[i]); b = Math.min(b, p.uvs[i + 1]); e = Math.max(e, p.uvs[i + 1]); } return { n: p.name, a, b, c, e }; });
  for (const p of box) { assert.ok(p.a >= 0 && p.b >= 0 && p.c <= w && p.e <= h, p.n); for (const q of box) if (p.n < q.n) assert.ok(p.c <= q.a || q.c <= p.a || p.e <= q.b || q.e <= p.b, `${p.n}과 ${q.n}이 겹친다`); }
  near(pk.data.height, d.rig.height!, 0.01); assert.ok(!('meta' in pk.data.rig), '게임 자료에 원본 경로를 남기지 않는다');
  assert.throws(() => packCharacter('x', d.rig, [], new Map(), 320, 'x.webp'), /파츠 그림이 없어요/);
  assert.throws(() => new Character({ format: 'other' } as never), /madirig 캐릭터 파일이 아니에요/);
});

test('그림 모으기: 파츠마다 적힌 칸과 배율로 원래 그림의 자리를 되찾고, 놓은 자리는 모은 그림의 px로 잰다', async () => {
  const { pk, d } = await setup(), src = new Map(d.rig.parts.map(p => [p.name, p]));
  type Atlas = NonNullable<typeof pk.data.rig.parts[number]['atlas']>;
  /** 적힌 칸으로 원래 그림의 px를 모은 그림으로 보낸 것과 실제 uvs의 가장 큰 차이 (px). */
  const off = (n: string, uvs: number[], a: Atlas): number => { let m = 0; src.get(n)!.uvs.forEach((v, i) => { m = Math.max(m, Math.abs((i % 2 ? a.y + (v - a.v0) * a.scale : a.x + (v - a.u0) * a.scale) - uvs[i])); }); return m; };
  const place = (p: typeof pk.data.rig.parts[number], m: number[]): number => { let e = 0; for (let i = 0; i < p.uvs.length; i += 2) e = Math.max(e, Math.hypot(m[0] * p.uvs[i] + m[2] * p.uvs[i + 1] + m[4] - p.vertices[i], m[1] * p.uvs[i] + m[3] * p.uvs[i + 1] + m[5] - p.vertices[i + 1])); return e; };
  assert.ok(new Set(pk.data.rig.parts.map(p => p.atlas!.scale)).size > 1, '파츠마다 배율이 다른 입력이어야 한다');
  let placed = 0;
  for (const p of pk.data.rig.parts) {
    const a = p.atlas!; assert.ok(off(p.name, p.uvs, a) <= 0.011, p.name);
    for (let i = 0; i < p.uvs.length; i += 2) assert.ok(p.uvs[i] >= a.x && p.uvs[i] <= a.x + a.w && p.uvs[i + 1] >= a.y && p.uvs[i + 1] <= a.y + a.h, `${p.name}이 칸 밖으로 나간다`);
    // 틀린 예: 가로로만 늘려 담았거나, 배율이나 칸을 잘못 적었으면 어긋난다.
    assert.ok(off(p.name, p.uvs.map((v, i) => (i % 2 ? v : a.x + (v - a.x) * 1.1)), a) > 1); assert.ok(off(p.name, p.uvs, { ...a, scale: a.scale * 1.1 }) > 1); assert.ok(off(p.name, p.uvs, { ...a, x: a.x + 2 }) > 1);
    for (const q of pk.data.rig.parts) { const b = q.atlas!; if (p.name < q.name && !(a.x === b.x && a.y === b.y)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${p.name}과 ${q.name}의 칸이 겹친다`); }
    if (!p.place) continue;
    placed++; assert.ok(place(p, p.place) < 0.1, `${p.name}: ${place(p, p.place)}`); assert.ok(place(p, src.get(p.name)!.place!) > 1, '원래 그림의 px로 적은 자리는 모은 그림에 맞지 않는다');
  }
  assert.ok(placed >= 8);
});

test('미리보기: 무기 끝과 넘어진 몸이 칸 밖으로 잘리지 않는다', async () => {
  const d = await dressed(), clips = [motion('high', 10, { arm_R_up: -80, arm_R_lo: -85, weapon_R: -90 }), motion('low', 10, { hip: -85, 'hip.y': 0.7 })].map(m => d.fitter.fit(m).clip), pk = packCharacter('p', d.rig, clips, d.images, 256, 'p.webp'), ch = new Character(pk.data);
  const edge = (r: { w: number; h: number; data: Uint8Array | Uint8ClampedArray }, cw: number, top: number, h: number): number => { let n = 0; for (let x = 0; x < cw; x++) for (const y of [top + 1, top + h - 2]) { const o = (y * r.w + x) * 4; if (r.data[o] !== 38 || r.data[o + 1] !== 40 || r.data[o + 2] !== 52) n++; } return n; };
  for (const c of clips) { const s = motionStrips(ch, pk.atlas, 256, [c.name], 1, 90), e = clipExtent(ch, c.name); assert.ok(s.h >= (e.y1 - e.y0) * 90 && s.w >= (e.x1 - e.x0) * 90); assert.equal(edge(s, s.w, 0, s.h), 0, c.name); }
  assert.ok(clipExtent(ch, 'high').y0 < -1.1, '들어 올린 창끝까지 잰다');
});

test('미리보기 그리기: 재생기 정점으로 그린 캐릭터가 화면에 나오고, 여러 동작을 한 장에 담는다', async () => {
  const { ch, pk } = await setup(), a = ch.actor(), img = newRaster(300, 360); a.x = 150; a.y = 350; a.height = 300; a.seek('idle', 0); drawActor(img, a, pk.atlas);
  let ink = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] > 128) ink++; assert.ok(ink > 300 * 360 * 0.08, `칠한 픽셀 ${ink}`);
  const s = motionStrips(ch, pk.atlas, 320, ['idle', 'attack_1'], 5, 90); assert.ok(s.w >= 300 && s.h >= 200);
  const g = motionGrid(ch, pk.atlas, 320, { charPx: 90, clips: ['idle', 'move'], seconds: 0.5, fps: 10 }); assert.equal(g.frames.length, 5);
});

test('재생기: 초당 30장 화면에서도 망토가 60장 화면과 같은 자리에 온다 (밖에서 옮기며 돌려도)', async () => {
  const { ch } = await setup(), a = ch.actor(), b = ch.actor();
  for (const q of [a, b]) q.play('idle');
  const step = ch.height * 0.01;
  for (let i = 0; i < 30; i++) { a.x += step * 2; a.update(1 / 30); b.x += step; b.update(1 / 60); b.x += step; b.update(1 / 60); assert.ok(spread(a, b) < 1e-2, `${i}번째 화면에서 ${spread(a, b)}px 다름`); }
  near(a.x, step * 60, 1e-6, '나눠 흘려도 옮긴 자리는 그대로');
});
