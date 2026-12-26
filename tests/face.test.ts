// 표1~표14 얼굴 검사: 검사마다 일부러 틀리게 만든 얼굴은 걸리고, 맞게 만든 얼굴은 통과한다. 그림은 모두 여기서 그린 도형이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dressed, Dressed, motion, puppetRig, quiet, thrust, walk } from './helpers/rigged.js';
import { cloneRaster, fillCircle, newRaster, Raster, RGBA, strokeLine } from '../src/core/raster.js';
import { addExtras, Setup, simOfPart } from '../src/motion/extras.js';
import { buildSolids } from '../src/motion/solid.js';
import { packCharacter } from '../src/motion/pack.js';
import { Fitter } from '../src/motion/fit.js';
import { Character } from '../src/player/actor.js';
import { RigPlayer } from '../src/player/rig.js';
import { checkClip, checkContext, checkMotions, CheckContext, MotionReport } from '../src/motion/check.js';
import { blinksOf, pairUp } from '../src/motion/check-face.js';
import { FACE_LIMITS, FACE_RULES } from '../src/motion/rules-face.js';
import { looksOf } from '../src/motion/look.js';
import { CheckLine, RuleId } from '../src/motion/rules.js';
import { Motion, validateMotion } from '../src/motion/format.js';
import { validateSetup } from '../src/motion/setup.js';
import { readRaster, writePng } from '../src/io/image.js';
import { main } from '../src/cli/main.js';

const INK: RGBA = [60, 40, 30, 255], WHITE: RGBA = [250, 250, 250, 255], BLUE: RGBA = [40, 90, 200, 255], RED: RGBA = [190, 40, 50, 255], IDS = Object.keys(FACE_RULES) as RuleId[];
type Draw = (r: Raster, p: Pen) => void;
/** 얼굴 한가운데를 (0, 0)으로 두고 화면 px로 그리는 붓. */
interface Pen { x: (v: number) => number; y: (v: number) => number; k: number }
interface Face { /** 머리에 겹칠 얼굴 파츠. */ parts?: Record<string, Draw>; faces?: Record<string, Record<string, Draw | null> | Draw>; mouths?: Setup['mouths']; /** 눈을 지우지 않은 머리에 더 그릴 것. */ head?: Draw }
interface Kit { cx: CheckContext; fitter: Fitter; notes: string[] }

let base: Promise<Dressed> | null = null; const puppet = (): Promise<Dressed> => (base ??= dressed());
const penOf = (d: Dressed): Pen => { const head = d.images.get('head')!, m = simOfPart(d.rig.parts.find(p => p.name === 'head')!), k = d.rig.height! / 520 / Math.hypot(m.a, m.b); return { k, x: v => head.w / 2 + v * k, y: v => head.w / 2 + v * k }; };
/** 인형의 머리에서 눈과 입을 지우고, 주어진 얼굴 파츠와 표정을 얹는다. */
async function kit(f: Face): Promise<Kit> {
  const d = await puppet(), pen = penOf(d), images = new Map(d.images), blank = cloneRaster(images.get('head')!), size = { w: blank.w, h: blank.h }, mid = (Math.floor(size.w / 2) * size.w + Math.floor(size.w / 2)) * 4, skin = [...blank.data.slice(mid, mid + 4)] as RGBA;
  fillCircle(blank, size.w / 2, size.w / 2, size.w * 0.42, skin); f.head?.(blank, pen); images.set('head', blank);
  const draw = (g: Draw | null, on = newRaster(size.w, size.h)): Raster => { g?.(on, pen); return on; }, faces = new Map<string, Raster | Map<string, Raster>>();
  for (const [n, g] of Object.entries(f.parts ?? {})) images.set(n, draw(g));
  for (const [n, g] of Object.entries(f.faces ?? {})) faces.set(n, typeof g === 'function' ? draw(g, cloneRaster(blank)) : new Map(Object.entries(g).map(([s, q]) => [s, draw(q)])));
  const x = addExtras({ rig: d.rig, images, setup: { ...(f.mouths ? { mouths: f.mouths } : {}), soft: { cape: 'none' } }, faces });
  for (const [n, g] of faces) if (g instanceof Map) for (const [s, im] of g) images.set(`face_${n}_${s}`, im); else images.set(`face_${n}`, g);
  // 다시 꾸미면 생기는 두 번째 무기 뼈는 얼굴과 상관이 없다.
  const player = new RigPlayer(x.rig), solids = buildSolids(x.rig, player, images), fitter = new Fitter(x.rig, solids);
  return { cx: checkContext(x.rig, new Character(packCharacter('p', x.rig, [], images, 320, 'p.webp').data), solids, images, fitter.ground), fitter, notes: x.notes.map(n => n.message) };
}
const say = (face: Motion['face'], more: Partial<Motion> = {}, frames = 60): Motion => motion('say', frames, {}, { face, ...more });
const run = (k: Kit, m: Motion): MotionReport => { assert.deepEqual(validateMotion(m), []); const r = k.fitter.fit(m); return checkClip(k.cx, r.clip, r); };
const lines = (r: MotionReport, id: RuleId): CheckLine[] => r.checks.filter(c => c.id === id);
const caught = (r: MotionReport, id: RuleId, grade: string, text?: RegExp): CheckLine => { const c = lines(r, id).find(q => !q.pass); assert.ok(c, `${id} 걸려야 한다: ${lines(r, id).map(q => q.text)}`); assert.equal(c.grade, grade, c.text); if (text) assert.match(c.text, text); return c; };
const fine = (r: MotionReport, id: RuleId): void => { const c = lines(r, id); assert.ok(c.length); for (const q of c) { assert.equal(q.pass, true, `${id} 통과해야 한다: ${q.text} ${q.where ?? ''}`); assert.ok(!q.skipped, `${id} 재어야 한다: ${q.text}`); } };
const skipped = (r: MotionReport, id: RuleId, why: RegExp): void => { const c = lines(r, id); assert.equal(c.length, 1, c.map(q => q.text).join()); assert.equal(c[0].skipped, true, c[0].text); assert.match(c[0].text, /^재지 않음/); assert.match(c[0].text, why); };

const dot = (x: number, y: number, r: number, c: RGBA): Draw => (g, p) => fillCircle(g, p.x(x), p.y(y), r * p.k, c), bar = (x0: number, y0: number, x1: number, y1: number, w: number, c: RGBA = INK): Draw => (g, p) => strokeLine(g, p.x(x0), p.y(y0), p.x(x1), p.y(y1), w * p.k, c), all = (...d: Draw[]): Draw => (g, p) => d.forEach(q => q(g, p));
/** 눈 선, 흰자, 눈동자를 한 장에 그린 눈과, 감은 눈의 속눈썹 선. */
const EYE = all(dot(15, 0, 10, INK), dot(15, 0, 8, WHITE), dot(15, 0, 4, BLUE)), LID = bar(6, 3, 24, 3, 2);
const simple = (more: Face = {}): Promise<Kit> => kit({ parts: { eye_open: EYE }, faces: { blink: { eye_open: LID } }, ...more });
const nap: Motion['face'] = [[0, 'neutral'], [20, 'blink'], [27, 'neutral']];

test('얼굴 파츠가 없는 캐릭터: 서기, 걷기, 찌르기에서 표1~표14는 모두 "재지 않음"이고 아무것도 묻지 않는다', async () => {
  const d = await puppet(), cx = checkContext(d.rig, new Character(packCharacter('p', d.rig, [], d.images, 320, 'p.webp').data), d.solids, d.images, d.fitter.ground), face: Motion['face'] = [[0, 'serious'], [4, 'blink'], [7, 'neutral']];
  const fits = [motion('idle', 40, {}, { loop: true, face }), { ...walk(), face }, { ...thrust(), face: [[0, 'neutral'], [6, 'angry']] as Motion['face'] }, { ...thrust('attack_2'), voice: [[3, 'ㅁ']] as Motion['voice'] }].map(m => d.fitter.fit(m)), set = checkMotions(cx, fits);
  for (const m of set.motions) for (const id of IDS) skipped(m, id, /./);
  assert.ok(!looksOf(set, fits.map(f => f.clip), 's').some(l => l.lines.some(t => t.startsWith('표'))));
});
test('눈만 나눈 캐릭터: 서기, 걷기, 찌르기에서 오류도 새 질문도 없다', async () => {
  const k = await simple();
  for (const m of [motion('idle', 40, {}, { loop: true, face: [[0, 'neutral'], [25, 'blink'], [28, 'neutral']] }), walk(), thrust()]) assert.deepEqual(run(k, m).checks.filter(c => c.id.startsWith('표') && (!c.pass && c.grade !== 'info' || /재지 못함/.test(c.text))).map(c => c.text), [], m.name);
});

test('표1 얼굴 그림: 감은 눈이 없는데 깜빡임을 부르거나 빈 그림이면 오류, 모두 있으면 통과, 기본 동작의 분위기 표정이 없으면 보고 답한다', async () => {
  const open = await kit({ parts: { eye_open: EYE } }), r = run(open, say(nap)); caught(r, '표1', 'error', /blink/); assert.equal(r.result, 'fail'); assert.match(lines(r, '표1')[0].where!, /20프레임/);
  const k = await simple(); fine(run(k, say(nap)), '표1'); caught(run(k, say([[0, 'sleepy']])), '표1', 'error', /sleepy/); caught(run(k, say([[0, 'blink_half']])), '표1', 'error', /blink_half/); caught(run(k, say([[0, 'angry']])), '표1', 'warn', /기본 얼굴이 나옴/); fine(run(k, say([[0, 'neutral'], [3, 'blink'], [9, 'neutral']])), '표1');
  caught(run(await kit({ parts: { eye_open: EYE }, faces: { blink: { eye_open: null } } }), say(nap)), '표1', 'error', /비어/); skipped(run(k, say([])), '표1', /부르지 않는/);
});

test('표2 감은 눈: 뜬 눈이나 눈동자가 켜진 채면 오류, 흰자가 두껍게 남으면 경고, 뜬 눈을 숨기면 통과', async () => {
  const closed = async (f: Face): Promise<MotionReport> => run(await kit(f), say(nap)); fine(await closed({ parts: { eye_open: EYE }, faces: { blink: { eye_open: LID } } }), '표2');
  // 엉뚱한 파츠를 갈아 끼워 뜬 눈이 그대로 켜져 있다.
  const on = await closed({ parts: { eye_open: EYE, mouth: bar(8, 22, 20, 22, 2) }, faces: { blink: { mouth: bar(8, 24, 20, 24, 2) } } }); caught(on, '표2', 'error', /eye_open/); assert.equal(on.result, 'fail');
  caught(await closed({ parts: { eye_open: EYE }, faces: { blink: { eye_open: EYE } } }), '표2', 'error', /똑같음/);
  // 흰자와 눈동자를 나눈 눈: 눈동자를 끄지 않으면 걸린다.
  const split = { eye_white: dot(15, 0, 10, WHITE), pupil: dot(15, -4, 4, BLUE) }, low = bar(6, 6, 24, 6, 2); caught(await closed({ parts: split, faces: { blink: { eye_white: low } } }), '표2', 'error', /pupil/); fine(await closed({ parts: split, faces: { blink: { eye_white: low, pupil: null } } }), '표2');
  // 살색 눈꺼풀을 앞에 덮는 방식: 눈꺼풀이 좁아 흰자가 초승달로 남으면 경고, 다 덮으면 통과.
  const skin: RGBA = await (async () => { const h = (await puppet()).images.get('head')!, i = (Math.floor(h.w / 2) * h.w + Math.floor(h.w / 2)) * 4; return [...h.data.slice(i, i + 4)] as RGBA; })(), lid = (r: number, dx = 0): Face => ({ parts: { eye_white: split.eye_white, pupil: dot(15, 0, 4, BLUE) }, faces: { blink: { pupil: all(dot(15 + dx, 0, r, skin), LID) } } });
  caught(await closed(lid(10, 4)), '표2', 'warn', /임시/); fine(await closed(lid(11)), '표2');
  // 머리 그림에 눈이 박혀 있어 감은 눈 밑으로 비친다.
  caught(await closed({ head: EYE, parts: { eye_open: EYE }, faces: { blink: { eye_open: LID } } }), '표2', 'warn');
  // 머리를 통째로 그린 표정은 똑같은 그림만 가려낸다.
  caught(await closed({ head: EYE, faces: { blink: () => undefined } }), '표2', 'error', /똑같아/); caught(await closed({ head: EYE, faces: { blink: LID } }), '표2', 'ask', /함께 그려져/);
  skipped(run(await simple(), say([])), '표2', /감지 않는/); assert.equal(FACE_LIMITS.eyeLeft.value, 1); assert.ok(!('source' in FACE_LIMITS.eyeLeft));
});

test('표2 감은 눈: 색만 조금 다른 뜬 눈은 말없이 통과시키지 않고 묻고, 살색으로 덮은 눈꺼풀과 굵은 속눈썹은 통과한다', async () => {
  const near = (c: RGBA, d: number): RGBA => [c[0] - d, c[1] - d, c[2] - d, 255], off = (d: number): Draw => all(dot(15, 0, 10, near(INK, d)), dot(15, 0, 8, near(WHITE, d)), dot(15, 0, 4, near(BLUE, d))), closed = async (f: Face): Promise<MotionReport> => run(await kit(f), say(nap));
  for (const d of [2, 10, 30]) { const r = await closed({ parts: { eye_open: EYE }, faces: { blink: { eye_open: off(d) } } }); caught(r, '표2', 'ask', /뜬 눈.*임시/); assert.notEqual(r.result, 'fail'); }
  // 흰자와 눈동자를 나눈 눈: 눈동자는 껐지만 흰자가 색만 바뀐 채 떠 있다.
  const split = { eye_white: dot(15, 0, 10, WHITE), pupil: dot(15, 0, 4, BLUE) }; caught(await closed({ parts: split, faces: { blink: { eye_white: dot(15, 0, 10, near(WHITE, 10)), pupil: null } } }), '표2', 'ask');
  // 한쪽 눈만 덜 감겼다.
  const left = (d: Draw): Draw => (g, p) => d(g, { ...p, x: v => p.x(v - 30) }); assert.equal(caught(await closed({ parts: { eye_open_R: left(EYE), eye_open_L: EYE }, faces: { blink: { eye_open_R: left(off(10)), eye_open_L: LID } } }), '표2', 'ask').where, 'blink R 눈');
  // 머리를 통째로 그린 표정도 색만 조금 다르면 묻는다.
  const tint: Draw = g => { for (let i = 0; i < g.data.length; i += 4) g.data[i] = Math.max(0, g.data[i] - 6); }; caught(await closed({ head: EYE, faces: { blink: tint } }), '표2', 'ask', /머리 그림/);
  const h = (await puppet()).images.get('head')!, i = (Math.floor(h.w / 2) * h.w + Math.floor(h.w / 2)) * 4, skin = [...h.data.slice(i, i + 4)] as RGBA;
  fine(await closed({ parts: { eye_open: EYE }, faces: { blink: { eye_open: all(dot(15, 0, 10, skin), LID) } } }), '표2'); fine(await closed({ parts: { eye_open: EYE }, faces: { blink: { eye_open: bar(6, 3, 24, 3, 5) } } }), '표2');
});

test('표3 눈동자: 흰자 밖으로 나가면 경고, 눈 선에 겹치거나 앞 파츠에 가리면 통과', async () => {
  const eye = (x: number, more: Record<string, Draw> = {}): Face => ({ parts: { eye_white: dot(15, 0, 10, WHITE), pupil: dot(15, 0, 4, BLUE), ...more }, faces: { look: { pupil: dot(x, 0, 4, BLUE) } } }), go = async (f: Face): Promise<MotionReport> => run(await kit(f), say([[0, 'neutral'], [10, 'look']]));
  const r = await go(eye(25)); assert.ok(Math.abs(caught(r, '표3', 'warn', /임시/).value - 4) < 1, String(lines(r, '표3')[0].value)); assert.equal(lines(r, '표3')[0].where, 'look'); fine(await go(eye(20)), '표3');
  fine(await go(eye(22.5, { eye_open: all(bar(4, -10, 27, -10, 2), bar(26, -8, 26, 8, 3)) })), '표3');
  skipped(run(await simple(), say([])), '표3', /나뉘어/);
});

test('표4 깜빡임 길이: 1초는 알리고 233ms와 300ms는 통과한다. 감은 채 끝나는 것은 깜빡임이 아니다', async () => {
  const k = await simple(), blink = (n: number): MotionReport => run(k, say([[0, 'neutral'], [10, 'blink'], [10 + n, 'neutral']])); caught(blink(30), '표4', 'info'); caught(blink(11), '표4', 'info'); for (const n of [3, 7, 9, 10]) fine(blink(n), '표4');
  assert.notEqual(caught(blink(30), '표4', 'info').value, 0); assert.ok(!blink(30).checks.some(c => c.id.startsWith('표') && !c.pass && c.grade !== 'info'), '묻지 않는다'); skipped(run(k, say([[0, 'neutral'], [40, 'blink']])), '표4', /깜빡이지/);
  // 되풀이하는 동작의 끝과 처음에 걸친 깜빡임도 하나로 센다.
  const c = k.fitter.fit(motion('i', 30, {}, { loop: true, face: [[0, 'blink'], [3, 'neutral'], [26, 'blink']] })).clip, b = blinksOf(c, new Set(['blink'])); assert.equal(b.length, 1); assert.equal(b[0].to - b[0].from, 7);
});

test('표5 감기와 뜨기: 6프레임에 감고 1프레임에 뜨면 알리고, 2와 4, 2와 2는 통과한다', async () => {
  const k = await kit({ parts: { eye_open: EYE }, faces: { blink: { eye_open: LID }, blink_half: { eye_open: all(dot(15, 0, 10, INK), bar(8, 4, 22, 4, 4, WHITE)) } } }), go = (a: number, b: number): MotionReport => run(k, say([[0, 'neutral'], [10, 'blink_half'], [10 + a, 'blink'], [11 + a, 'blink_half'], [11 + a + b, 'neutral']]));
  const c = caught(go(6, 1), '표5', 'info'); assert.match(c.text, /200ms.*33ms/); fine(go(2, 4), '표5'); fine(go(2, 2), '표5'); skipped(run(await simple(), say(nap)), '표5', /blink_half/);
});

test('표6 깜빡임 횟수: 1초마다 깜빡이면 알리고, 3.3초마다면 통과, 걷기와 짧은 공격은 재지 않는다', async () => {
  const k = await simple(), idle = (n: number, loop = true): MotionReport => run(k, say([[0, 'neutral'], [10, 'blink'], [17, 'neutral']], { loop }, n)); assert.equal(caught(idle(30), '표6', 'info').value, 60); caught(idle(50), '표6', 'info'); fine(idle(100), '표6'); fine(idle(51), '표6'); skipped(idle(30, false), '표6', /되풀이/); skipped(run(k, { ...walk(), face: [[0, 'neutral'], [5, 'blink'], [12, 'neutral']] }), '표6', /되풀이/);
});

test('표7 깜빡임 간격: 모두 똑같으면 알리고, 섞여 있으면 통과한다', async () => {
  const k = await simple(), at = (list: number[], frames: number, loop = true): MotionReport => run(k, say([[0, 'neutral'], ...list.flatMap(f => [[f, 'blink'], [f + 7, 'neutral']] as Array<[number, string]>)], { loop }, frames)); caught(at([10, 100, 190], 270), '표7', 'info', /3\.00초로 똑같음/); caught(at([10], 90), '표7', 'info', /따로 돌리는/);
  fine(at([10, 64, 187], 264), '표7'); caught(at([10, 40, 70], 100, false), '표7', 'info'); skipped(at([10, 40], 100, false), '표7', /간격/);
});

const LINE = bar(8, 22, 20, 22, 2), mouth = (h: number): Draw => (h < 1 ? LINE : all((g, p) => { for (let y = 21; y < 23 + h; y += 0.25) strokeLine(g, p.x(8), p.y(y), p.x(20), p.y(y), 0.8 * p.k, RED); }, bar(8, 21, 20, 21, 2), bar(8, 21 + h + 2, 20, 21 + h + 2, 2)));
const SET: Record<string, number> = { A: 0, B: 2, C: 6, D: 12, E: 5, F: 3 };
const speaker = (h: Record<string, number> = SET, mouths: Setup['mouths'] | null = 'rhubarb'): Promise<Kit> => kit({ parts: { mouth: LINE }, ...(mouths ? { mouths } : {}), faces: Object.fromEntries(Object.entries(h).map(([k, v]) => [`mouth_${k}`, { mouth: mouth(v) }])) });
const talk = (k: Kit, s: Array<[number, string]>, more: Partial<Motion> = {}, frames = 60): MotionReport => run(k, say(s.map(([f, q]) => [f, `mouth_${q}`]), more, frames));

test('표8 입 위치: 크게 벌린 입이 턱선을 넘으면 경고, 얼굴 안이거나 턱 파츠까지 합쳐 안이면 통과', async () => {
  const r = (await puppet()).images.get('head')!.w / 2 / penOf(await puppet()).k, side = (over: number): Face => ({ parts: { mouth: LINE }, faces: { shout: { mouth: bar(r - 20, 0, r + over, 0, 6, RED) } } }), go = async (f: Face): Promise<MotionReport> => run(await kit(f), say([[0, 'neutral'], [9, 'shout']]));
  const c = caught(await go(side(8)), '표8', 'warn', /임시/); assert.equal(c.where, 'shout'); assert.ok(c.value > 3, String(c.value)); fine(await go(side(-14)), '표8'); fine(await go({ ...side(8), parts: { mouth: LINE, jaw: dot(r, 0, 16, [230, 180, 150, 255]) } }), '표8'); skipped(run(await simple(), say([])), '표8', /나뉜 입/);
});

test('표9 입 모양: 모자란 벌수, 벌어진 A, 뒤바뀐 C와 D는 경고, 어느 표인지 모르면 묻고, 맞는 여섯 장은 통과', async () => {
  const s: Array<[number, string]> = [[0, 'A'], [10, 'D'], [20, 'A']]; fine(talk(await speaker(), s), '표9'); fine(talk(await speaker({ ...SET, H: 9, X: 0 }), s), '표9');
  caught(talk(await speaker({ ...SET, C: 12, D: 6 }), s), '표9', 'warn', /C가 D만큼 벌어짐/); caught(talk(await speaker({ ...SET, A: 5 }), s), '표9', 'warn', /A가 벌어져/); caught(talk(await speaker({ ...SET, E: 9 }), s), '표9', 'warn', /E가 C보다/); caught(talk(await speaker({ ...SET, H: 3 }), s), '표9', 'warn', /H가 C보다/); caught(talk(await speaker({ A: 0, B: 2, C: 6, D: 12 }), s), '표9', 'warn', /모자람: E, F/);
  caught(talk(await speaker(SET, null), s), '표9', 'ask', /mouths에/); skipped(talk(await speaker({ ...SET, A: 9 }, 'toonboom'), s), '표9', /Toon Boom/);
  fine(talk(await speaker({ A: 0, D: 12 }, 'two'), s), '표9'); caught(talk(await speaker({ A: 12, D: 2 }, 'two'), s), '표9', 'warn', /D가 A보다/);
  // 테두리와 안쪽을 한 색으로 그린 입도 선보다 두꺼우면 벌어진 것으로 본다.
  const solid = await kit({ parts: { mouth: LINE }, mouths: 'rhubarb', faces: Object.fromEntries(Object.entries({ ...SET, A: 8 }).map(([k, v]) => [`mouth_${k}`, { mouth: bar(8, 24, 20, 24, 2 + v, INK) }])) }); caught(talk(solid, s), '표9', 'warn', /A가 벌어져/);
  skipped(run(await speaker(), say([])), '표9', /말하지 않는/); skipped(run(await simple(), say([])), '표9', /입 그림/);
});

test('표10 ㅁ, ㅂ, ㅍ: 닫힌 입이 없거나 한 프레임이면 경고, 두 프레임이면 통과하고 짧은 시간은 숫자만 적는다', async () => {
  const k = await speaker(), voice: Motion['voice'] = [[0, 'C'], [10, 'ㅁ'], [14, 'D'], [30, 'ㅂ'], [34, 'C']], go = (n: number, m = 3): MotionReport => talk(k, [[0, 'C'], [10, 'A'], [10 + n, 'D'], [30, 'A'], [30 + m, 'C']], { voice });
  caught(talk(k, [[0, 'C'], [14, 'D'], [34, 'C']], { voice }), '표10', 'warn', /2개에서 입을 닫지 않음/); caught(go(1), '표10', 'warn', /1프레임뿐/); fine(go(3), '표10'); fine(go(2), '표10'); assert.ok(lines(go(2), '표10').some(c => c.grade === 'info' && /67ms/.test(c.text))); assert.equal(lines(go(3), '표10').length, 1);
  skipped(talk(k, [[0, 'C']], { voice: [[0, 'C']] }), '표10', /소리가 없는/); skipped(talk(k, [[0, 'C']]), '표10', /voice/);
});

test('표11 소리와 입: 입이 200ms 늦거나 233ms 앞서면 경고, 두 프레임 앞서면 통과', async () => {
  const k = await speaker(), sound: Array<[number, string]> = [[20, 'A'], [26, 'D'], [33, 'B'], [40, 'C'], [48, 'A']], go = (d: number): MotionReport => talk(k, sound.map(([f, s]) => [f + d, s]), { voice: sound });
  const c = caught(go(6), '표11', 'warn', /소리가 입보다 200ms 먼저/); assert.equal(c.where, '대사 전체'); caught(go(-7), '표11', 'warn', /입이 소리보다 233ms 먼저/); fine(go(-2), '표11'); fine(go(2), '표11'); fine(go(0), '표11'); fine(go(-5), '표11'); caught(go(3), '표11', 'warn');
  assert.deepEqual(pairUp(['A', 'B', 'C'], ['B', 'D', 'C']), [[1, 0], [2, 2]]); const lost = lines(talk(k, [[0, 'F']], { voice: [[0, 'D']] }), '표11')[0]; assert.match(lost.text, /재지 못함/);
});

test('표11 소리와 입: 일부 소리만 어긋나면 가운데 값이 맞아도 묻고, 모두 범위 안에서 들쭉날쭉하면 통과한다', async () => {
  const k = await speaker(), sound: Array<[number, string]> = [[10, 'A'], [20, 'D'], [30, 'B'], [40, 'C'], [50, 'A']], go = (...d: number[]): MotionReport => talk(k, sound.map(([f, s], i) => [f + d[i], s]), { voice: sound });
  const late = caught(go(0, 0, 0, 8, 8), '표11', 'ask', /5곳 가운데 2곳.*267ms/); assert.equal(late.where, 'C 40프레임'); assert.ok(Math.abs(late.value - 8 / 30) < 1e-3); caught(go(0, 6, 0, 0, 0), '표11', 'ask', /1곳/); caught(go(0, 0, -8, 0, 0), '표11', 'ask', /입이 소리보다 267ms/);
  // 앞서고 늦은 것이 서로 지워져 가운데 값이 0이 된다.
  caught(go(-7, -7, 0, 7, 7), '표11', 'ask', /4곳/); fine(go(2, -5, 0, 1, -2), '표11'); assert.equal(caught(go(6, 6, 6, 0, 6), '표11', 'warn').where, '대사 전체');
});

test('표12 입 떨림: 1초에 열 번 넘게 여닫으면 알리고, 네 번이면 통과', async () => {
  const k = await speaker(), flap = (every: number): MotionReport => talk(k, Array.from({ length: Math.floor(60 / every) }, (_, i) => [i * every, i % 2 ? 'D' : 'A'])); assert.ok(caught(flap(1), '표12', 'info').value > 12); fine(flap(4), '표12'); skipped(run(k, say([])), '표12', /바꾸지 않는/);
});

/** 입꼬리가 up만큼 올라간 입, 안쪽(오른쪽) 끝이 in만큼, 바깥쪽이 out만큼 올라간 눈썹. */
const smile = (up: number): Draw => all(bar(6, 22 - up, 14, 22, 2), bar(14, 22, 22, 22 - up, 2)), brow = (inner: number, outer = 0): Draw => bar(4, -16 - outer, 26, -16 - inner, 3);
test('표13 표정 이름: 입이 그대로인 기쁨, 뒤바뀐 기쁨과 슬픔, 올라간 화난 눈썹은 경고, 맞는 방향은 통과, 눈썹이 없는 슬픔은 묻는다', async () => {
  const parts = { mouth: smile(0), brow: brow(0) }, go = async (name: string, pics: Record<string, Draw>, p: Record<string, Draw> = parts, more: Partial<Motion> = {}): Promise<MotionReport> => run(await kit({ parts: p, faces: { [name]: pics } }), say([[0, 'neutral'], [9, name]], more));
  caught(await go('happy', { brow: brow(3, 3) }), '표13', 'warn', /그대로/); caught(await go('smile', { mouth: smile(-5) }), '표13', 'warn', /올라가지 않음/); fine(await go('smile', { mouth: smile(5) }), '표13');
  caught(await go('sad', { mouth: smile(5) }), '표13', 'warn', /슬픈/); fine(await go('sad', { brow: brow(5) }), '표13'); fine(await go('sad', { mouth: smile(-5) }), '표13'); caught(await go('sad', { mouth: smile(5) }, { mouth: smile(0) }), '표13', 'ask', /눈썹\(brow\) 파츠가 없어/);
  caught(await go('angry', { brow: brow(5) }), '표13', 'warn', /내려가지/); fine(await go('angry', { brow: brow(-5) }), '표13');
  const wry = await go('smile', { mouth: smile(-5) }, parts, { allow: [{ rule: 'mixed', why: '쓴웃음' }] }); assert.equal(lines(wry, '표13')[0].allowed, '쓴웃음');
  // 두 눈썹이 보이면 서로 마주 보는 끝이 안쪽이다.
  const two = (d: number): Record<string, Draw> => ({ brow_R: bar(-26, -16, -6, -16 - d, 3), brow_L: bar(6, -16 - d, 26, -16, 3) }); fine(await go('sad', two(5), two(0)), '표13'); caught(await go('angry', two(5), two(0)), '표13', 'warn');
  skipped(run(await kit({ faces: { smile: EYE } }), say([[0, 'smile']])), '표13', /함께 그린/);
});

test('표14 표정을 바꿀 때 튐: 감은 눈이나 머리가 옆으로 6px 옮겨 그려졌으면 경고, 뚜껑만 내려온 눈과 벌어진 입은 통과', async () => {
  const go = async (lid: Draw): Promise<MotionReport> => run(await kit({ parts: { eye_open: EYE }, faces: { blink: { eye_open: lid } } }), say(nap)), c = caught(await go(bar(14, 3, 32, 3, 2)), '표14', 'warn', /임시/); assert.match(c.where!, /eye_open 기본 얼굴에서 blink로 20프레임/); fine(await go(LID), '표14');
  const flat = async (dy: number): Promise<MotionReport> => run(await kit({ parts: { eye_open: bar(8, 0, 22, 0, 6) }, faces: { blink: { eye_open: bar(8, dy, 22, dy, 2) } } }), say(nap)); assert.ok(caught(await flat(9), '표14', 'warn').value > 5); fine(await flat(2), '표14');
  fine(talk(await speaker(), [[0, 'A'], [10, 'D'], [20, 'B']]), '표14'); skipped(run(await simple(), say([])), '표14', /바뀌지 않는/);
  // 머리를 통째로 그린 표정이 6px 옆에 그려졌다.
  const shifted = async (dx: number): Promise<MotionReport> => { const d = await puppet(), k = Math.round(dx * penOf(d).k), move: Draw = g => { const o = cloneRaster(g); for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) for (let c = 0; c < 4; c++) g.data[(y * g.w + x) * 4 + c] = x < k || x + 2 * k >= g.w + k ? 0 : o.data[(y * g.w + x - k) * 4 + c]; }; const small: Draw = (g, p) => { for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (x < 12 * p.k || x > g.w - 12 * p.k) g.data[(y * g.w + x) * 4 + 3] = 0; }; return run(await kit({ head: small, faces: { smile: move } }), say([[0, 'neutral'], [9, 'smile']])); };
  assert.ok(Math.abs(caught(await shifted(6), '표14', 'warn', /./).value - 6) < 1.2); fine(await shifted(0), '표14');
});

test('기준: 출처 없는 숫자는 임시로 남고 오류를 내지 않으며, 오류는 표1과 표2뿐이다', () => {
  assert.deepEqual(IDS.filter(id => FACE_RULES[id as keyof typeof FACE_RULES].grade === 'error'), ['표1', '표2']);
  assert.deepEqual(Object.entries(FACE_LIMITS).filter(([, l]) => !('source' in l)).map(([k]) => k), ['eyeLeft', 'eyeLike', 'eyeRest', 'pupilOut', 'blinkSame', 'mouthOut', 'mouthClosed', 'lipTime', 'mouthMissing', 'moodShift', 'faceJump']);
});

test('형식: 소리 시간표와 얼굴 파츠 설정의 잘못을 짚는다', async () => {
  const v = (voice: unknown): string => validateMotion({ ...say([]), voice } as Motion).join(); assert.equal(v([[0, 'A'], [2.5, 'ㅁ'], [3, 'X']]), ''); assert.match(v([[0, 'Z']]), /voice가 이상해요/); assert.match(v([[99, 'A']]), /voice가 이상해요/); assert.match(v([[5, 'A'], [2, 'B']]), /차례/); assert.match(v('A'), /목록/); assert.match(v([[0, 'ㄱㄴ']]), /voice/); assert.match(v([null]), /voice/);
  const s = (x: unknown): string => validateSetup(x, new Map([['eye_open', [10, 10]], ['pupil', [10, 10]]]), []).join(); assert.equal(s({ mouths: 'rhubarb', faces: { smile: 'a.png', blink: { eye_open: 'c.png', pupil: null } } }), ''); assert.match(s({ mouths: 'x' }), /rhubarb, toonboom, two/); assert.match(s({ faces: { blink: { eye_opn: 'c.png' } } }), /혹시 eye_open/); assert.match(s({ faces: { blink: { eye_open: 3 } } }), /null/); assert.match(s({ faces: { blink: {} } }), /갈아 끼울 파츠/);
  const k = await kit({ parts: { eye_open: EYE }, faces: { blink: { eye_shut: LID } } }); assert.match(k.notes.join(), /eye_shut가 리그에 없어요/);
});

test('재생기: 얼굴 파츠만 바꾸는 표정은 그 파츠만 갈아 끼우고, 벌린 입이 원래 입의 메시에 잘리지 않는다', async () => {
  const k = await speaker(), a = k.cx.character.actor(), seen = (): string[] => a.visible.map(p => p.name).filter(n => /^(head|mouth|face_)/.test(n)); a.face = 'mouth_D'; a.update(0); assert.deepEqual(seen(), ['head', 'face_mouth_D_mouth']); a.face = null; a.update(0); assert.deepEqual(seen(), ['head', 'mouth']);
  const tall = (n: string): number => { const v = k.cx.rig.parts.find(p => p.name === n)!.vertices.filter((_, i) => i % 2); return Math.max(...v) - Math.min(...v); }; assert.ok(tall('face_mouth_D_mouth') > tall('mouth') * 1.5);
});

test('animate: 얼굴 파츠와 감은 눈을 넣어 끝까지 돌리면 표2를 재고, 남긴 setup.json으로 다시 돌려도 같다. 눈을 끄지 않으면 불합격이다', async () => {
  const at = join(await mkdtemp(join(tmpdir(), 'madirig-face-')), 'run'); await cp((await puppetRig()).dir, at, { recursive: true });
  const h = await readRaster(join(at, 'parts/head.png')), pen = penOf(await puppet()), save = async (n: string, d: Draw): Promise<void> => { const r = newRaster(h.w, h.h); d(r, pen); await writePng(join(at, n), r); }; await save('parts/eye_white.png', dot(0, -10, 10, WHITE)); await save('parts/pupil.png', dot(0, -10, 4, BLUE)); await save('lid.png', bar(-9, -4, 9, -4, 2));
  const go = async (setup: string, out: string): Promise<{ code: number; line: CheckLine }> => { const code = await quiet(() => main(['animate', at, '--setup', setup, '--only', 'idle', '--no-preview', '--height', '128', '--out', out])); const r = JSON.parse(await readFile(join(out, 'motion-report.json'), 'utf8')) as { motions: MotionReport[] }; return { code, line: r.motions[0].checks.find(c => c.id === '표2')! }; };
  const f = join(at, 's.json'); await writeFile(f, JSON.stringify({ faces: { blink: { eye_white: 'lid.png', pupil: null } } })); const one = await go(f, join(at, '../a')); assert.equal(one.line.pass, true, one.line.text); assert.ok(!one.line.skipped); assert.deepEqual((await go(join(at, '../a/setup.json'), join(at, '../b'))).line, one.line);
  await writeFile(f, JSON.stringify({ faces: { blink: { eye_white: 'lid.png' } } })); const bad = await go(f, join(at, '../c')); assert.equal(bad.line.grade, 'error'); assert.equal(bad.code, 2);
});

test('표2 감은 눈: 옮기거나 줄여 그린 뜬 눈은 묻고, 감은 선과 눈꺼풀과 작은 점 눈은 통과한다', async () => {
  const near = (c: RGBA): RGBA => [c[0] - 5, c[1] - 5, c[2] - 5, 255], eye = (dy: number, s: number): Draw => all(dot(15, dy, 10 * s, near(INK)), dot(15, dy, 8 * s, near(WHITE)), dot(15, dy, 4 * s, near(BLUE)));
  const closed = async (blink: Draw, open: Draw = EYE): Promise<MotionReport> => run(await kit({ parts: { eye_open: open }, faces: { blink: { eye_open: blink } } }), say(nap));
  for (const b of [eye(4, 1), eye(8, 1), eye(0, 0.8), eye(0, 0.6)]) { const r = await closed(b); caught(r, '표2', 'ask', /안쪽의 색.*임시/); assert.notEqual(r.result, 'fail'); }
  const h = (await puppet()).images.get('head')!, i = (Math.floor(h.w / 2) * h.w + Math.floor(h.w / 2)) * 4, skin = [...h.data.slice(i, i + 4)] as RGBA;
  fine(await closed(LID), '표2'); fine(await closed(bar(6, 3, 24, 3, 5)), '표2'); fine(await closed(all(dot(15, 0, 10, [200, 130, 170, 255]), LID)), '표2'); fine(await closed(all(dot(15, 0, 10, skin), LID)), '표2');
  fine(await closed(bar(12, 0, 18, 0, 2), dot(15, 0, 3, INK)), '표2');
});

test('표2 감은 눈: 머리를 통째로 그린 표정은 점 하나만 달라도 재지 않고 넘기지 않고 묻는다', async () => {
  const tint: Draw = g => { for (let i = 0; i < g.data.length; i += 4) g.data[i] = Math.max(0, g.data[i] - 6); };
  caught(run(await kit({ head: EYE, faces: { blink: all(tint, dot(-20, 20, 1, INK)) } }), say(nap)), '표2', 'ask', /머리 그림/);
});

test('표11 소리와 입: 절반 넘는 소리에 맞는 입 모양이 없으면 묻고, 하나쯤 빠진 것은 통과한다', async () => {
  const k = await speaker(), sound: Array<[number, string]> = [[10, 'C'], [20, 'D'], [30, 'B'], [40, 'C'], [50, 'E']], go = (l: Array<[number, string]>): MotionReport => talk(k, l, { voice: sound });
  const wrong = go([[10, 'C'], [20, 'F'], [30, 'F'], [40, 'F'], [50, 'F']]), c = caught(wrong, '표11', 'ask', /5곳 가운데 4곳은 맞는 입 모양이 없음/); assert.equal(c.where, 'D 20프레임'); assert.ok(lines(wrong, '표11').every(q => !/함께 나옴/.test(q.text)));
  fine(go([[10, 'C'], [30, 'B'], [40, 'C'], [50, 'E']]), '표11');
});

test('표11 소리와 입: 같은 소리가 되풀이되면 시각이 가까운 것끼리 짝짓는다', async () => {
  assert.deepEqual(pairUp(['D', 'B', 'D'], ['D'], i => [10, 0, 0][i]), [[2, 0]]);
  const k = await speaker(); fine(talk(k, [[5, 'A'], [24, 'D'], [40, 'C'], [50, 'A']], { voice: [[5, 'A'], [14, 'D'], [20, 'B'], [24, 'D'], [40, 'C'], [50, 'A']] }), '표11');
});
