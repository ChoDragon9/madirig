// 브라우저에서 그리는 부분: WebGL과 2D 캔버스가 같은 정점을 쓰는지, 못 쓰면 바꿔 쓰는지. 브라우저 없이, 부른 일을 적는 가짜 캔버스로 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { dressed, motion, thrust } from './helpers/rigged.js';
import { packCharacter } from '../src/motion/pack.js';
import { Character } from '../src/player/actor.js';
import { Camera, WebGLPainter } from '../src/player/webgl.js';
import { affineOf, CanvasPainter } from '../src/player/canvas.js';
import { createStage } from '../src/player/stage.js';
import { bundlePlayer, flatten } from '../src/io/bundle.js';
import { demoPage } from '../src/io/demo.js';

const near = (a: number, b: number, e: number, what = ''): void => assert.ok(Math.abs(a - b) <= e, `${what} ${a}와 ${b}가 ${e}보다 더 다르다`);
const character = async (): Promise<Character> => { const d = await dressed(), pk = packCharacter('puppet', d.rig, [motion('idle', 30, {}, { loop: true }), thrust()].map(m => d.fitter.fit(m).clip), d.images, 320, 'p.webp'), ch = new Character(pk.data); ch.image = { fake: true }; return ch; };
const cam: Camera = { x: 10, y: 20, zoom: 2, originX: 5, originY: 7 };

interface Call { fn: string; args: unknown[] }
/** 부른 일을 적는 WebGL. 상수는 이름 그대로 돌려준다. */
function fakeGL(): { gl: WebGLRenderingContext; calls: Call[] } {
  const calls: Call[] = []; let id = 0;
  const gl = new Proxy({}, { get: (_t, k: string) => {
    if (/^[A-Z][A-Z0-9_]+$/.test(k)) return k;
    return (...args: unknown[]) => { calls.push({ fn: k, args: args.map(a => (ArrayBuffer.isView(a) ? (a as Float32Array).slice() : a)) }); if (k.startsWith('create')) return { id: ++id, k }; if (k === 'getShaderParameter' || k === 'getProgramParameter') return true; if (k === 'getAttribLocation') return ['aPos', 'aUv', 'aAlpha'].indexOf(args[1] as string); if (k === 'getUniformLocation') return args[1]; if (k === 'isContextLost') return false; return undefined; };
  } });
  return { gl: gl as WebGLRenderingContext, calls };
}
type Fake2D = CanvasRenderingContext2D & { log: Array<{ m: number[]; clip: number[][] | null; alpha: number; box: number[] }> };
function fake2D(): Fake2D {
  let m = [1, 0, 0, 1, 0, 0], path: number[][] = [], clip: number[][] | null = null; const stack: Array<number[][] | null> = [], log: Fake2D['log'] = [];
  const to = (x: number, y: number): number[] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  return { log, globalAlpha: 1, setTransform: (...a: number[]) => { m = a; }, beginPath: () => { path = []; }, moveTo: (x: number, y: number) => path.push(to(x, y)), lineTo: (x: number, y: number) => path.push(to(x, y)), closePath() {}, clip: () => { clip = path; }, save: () => stack.push(clip), restore: () => { clip = stack.pop()!; }, clearRect() {}, fillRect() {}, drawImage(_i: unknown, ...a: number[]) { log.push({ m: m.slice(), clip, alpha: (this as unknown as { globalAlpha: number }).globalAlpha, box: a }); } } as unknown as Fake2D;
}
function fakeCanvas(o: { gl?: WebGLRenderingContext | null; ctx?: CanvasRenderingContext2D }): HTMLCanvasElement & { fire(n: string): void } {
  const on = new Map<string, (e: unknown) => void>();
  return { width: 300, height: 200, clientWidth: 300, clientHeight: 200, getContext: (k: string) => (k === 'webgl' ? o.gl ?? null : k === '2d' ? o.ctx ?? null : null), addEventListener: (n: string, f: (e: unknown) => void) => on.set(n, f), removeEventListener: (n: string) => on.delete(n), fire: (n: string) => on.get(n)?.({ preventDefault() {} }) } as unknown as HTMLCanvasElement & { fire(n: string): void };
}

test('WebGL: 배우마다 한 번에 그리고, 정점은 매번, 삼각형은 표정이 바뀔 때만 올린다', async () => {
  const ch = await character(), { gl, calls } = fakeGL(), p = WebGLPainter.create(fakeCanvas({ gl }))!, a = ch.actor(), b = ch.actor(); a.seek('attack_1', 9); b.seek('idle', 0); b.alpha = 0.5;
  const frame = (): Call[] => { calls.length = 0; p.begin(300, 200, 2, cam, [0, 0, 0, 0]); p.draw(a); p.draw(b); p.end(); return calls.slice(); };
  let c = frame(); const n = (fn: string, f: (x: Call) => boolean = () => true): number => c.filter(x => x.fn === fn && f(x)).length;
  assert.equal(n('drawElements'), 2); assert.equal(n('texImage2D'), 1, '그림은 한 번만 올린다'); assert.equal(n('generateMipmap'), 1);
  assert.ok(c.some(x => x.fn === 'pixelStorei' && x.args[0] === 'UNPACK_PREMULTIPLY_ALPHA_WEBGL' && x.args[1] === true)); assert.ok(c.some(x => x.fn === 'blendFunc' && x.args[0] === 'ONE'));
  assert.deepEqual(c.find(x => x.fn === 'viewport')!.args, [0, 0, 600, 400]);
  assert.deepEqual(c.filter(x => x.fn === 'uniform1f').map(x => x.args[1]), [1, 0.5]);
  assert.ok(c.some(x => x.fn === 'bufferData' && x.args[2] === 'DYNAMIC_DRAW' && (x.args[1] as Float32Array).every((v, i) => v === a.positions[i])));
  // 화면 변환: 세상 점 (10, 20)은 (5, 7)에 온다.
  const [sx, sy, tx, ty] = c.find(x => x.fn === 'uniform4f')!.args.slice(1) as number[]; near((10 * sx + tx + 1) / 2 * 300, 5, 1e-6); near((1 - (20 * sy + ty)) / 2 * 200, 7, 1e-6);
  a.update(1 / 60); c = frame(); assert.equal(n('texImage2D'), 0); assert.equal(n('bufferData'), 2, '두 배우의 정점만'); a.alpha = 0; c = frame(); assert.equal(n('drawElements'), 1, '안 보이면 그리지 않는다');
});

test('WebGL: 그래픽 장치가 끊기면 멈췄다가, 돌아오면 그림을 다시 올린다', async () => {
  const ch = await character(), { gl, calls } = fakeGL(), cv = fakeCanvas({ gl }), p = WebGLPainter.create(cv)!, a = ch.actor(); const draw = (): number => { calls.length = 0; p.begin(300, 200, 1, cam, null); p.draw(a); return calls.filter(x => x.fn === 'drawElements').length; };
  assert.equal(draw(), 1); cv.fire('webglcontextlost'); assert.equal(draw(), 0); cv.fire('webglcontextrestored'); assert.equal(draw(), 1); assert.ok(calls.some(x => x.fn === 'texImage2D'));
  const bare = await character(); bare.image = null; assert.throws(() => p.draw(bare.actor()), /그림을 아직 읽지 않았어요/); p.dispose();
});

test('2D 캔버스: 그림 조각마다 놓인 자리가 재생기의 정점과 맞고, 보이는 삼각형을 빠짐없이 그린다', async () => {
  const ch = await character(), ctx = fake2D(), p = new CanvasPainter(ctx), a = ch.actor(); a.x = 100; a.y = 300; a.height = 260; a.seek('attack_1', 9); a.alpha = 0.8;
  p.begin(400, 400, 1, { x: 0, y: 0, zoom: 1, originX: 0, originY: 0 }, null); p.draw(a);
  const [w, h] = ch.data.imageSize; let seen = 0;
  // 모든 삼각형의 꼭짓점은, 그 꼭짓점을 담은 어느 그림 조각을 통해 제자리(1px 안)에 그려져야 한다.
  for (let i = 0; i < a.indices.length; i += 3) {
    const t = [a.indices[i], a.indices[i + 1], a.indices[i + 2]];
    const ok = ctx.log.some(d => t.every(v => { const u = ch.uvs[v * 2] * w, q = ch.uvs[v * 2 + 1] * h, X = d.m[0] * u + d.m[2] * q + d.m[4], Y = d.m[1] * u + d.m[3] * q + d.m[5]; return u >= d.box[4] - 1 && u <= d.box[4] + d.box[6] + 1 && q >= d.box[5] - 1 && q <= d.box[5] + d.box[7] + 1 && Math.hypot(X - a.positions[v * 2], Y - a.positions[v * 2 + 1]) < 1 && (!d.clip || d.clip.some(c => Math.hypot(c[0] - a.positions[v * 2], c[1] - a.positions[v * 2 + 1]) < 1)); }));
    assert.ok(ok, `삼각형 ${i / 3}이 제자리에 그려지지 않았다`); seen++;
  }
  assert.ok(ctx.log.length < seen * 0.7, `한 뼈에만 붙은 삼각형은 모아 그린다 (${ctx.log.length}번, 삼각형 ${seen}개)`); assert.ok(ctx.log.every(d => d.alpha === 0.8));
  assert.equal(affineOf([0, 0, 1, 1, 0.5, 0.5], [0, 0, 1, 1, 2, 2], 0, 1, 2, 10, 10), null, '납작한 삼각형');
});

test('무대: WebGL이 안 되면 2D로 바꾸고, 둘 다 안 되면 까닭을 말한다', async () => {
  const ch = await character(), g = fakeGL();
  assert.equal(createStage(fakeCanvas({ gl: g.gl })).renderer, 'webgl'); assert.equal(createStage(fakeCanvas({ gl: null, ctx: fake2D() })).renderer, 'canvas'); assert.equal(createStage(fakeCanvas({ gl: g.gl, ctx: fake2D() }), { renderer: 'canvas' }).renderer, 'canvas');
  assert.throws(() => createStage(fakeCanvas({})), /그릴 수 없어요/); assert.throws(() => createStage(fakeCanvas({ ctx: fake2D() }), { renderer: 'webgl' }), /WebGL을 쓸 수 없어요/);
  const ctx = fake2D(), cv = fakeCanvas({ ctx }), s = createStage(cv, { pixelRatio: 2 }), a = s.add(ch); a.play('idle'); s.update(0.1); near(a.frame, 3, 1e-6); s.render(); assert.equal(cv.width, 600); assert.ok(ctx.log.length > 5); s.remove(a); ctx.log.length = 0; s.render(); assert.equal(ctx.log.length, 0);
});

test('무대: WebGL은 있는데 셰이더가 안 되는 기기에서도 2D로 바꿔 그린다', () => {
  const g = globalThis as { document?: unknown }, had = g.document, W = WebGLPainter as unknown as { works: boolean | null }; const { gl } = fakeGL(), noShader = new Proxy(gl, { get: (t, k: string) => (k === 'getShaderParameter' ? () => false : (t as unknown as Record<string, unknown>)[k]) });
  try {
    W.works = null; g.document = { createElement: () => fakeCanvas({ gl: noShader }) }; assert.equal(createStage(fakeCanvas({ gl: noShader, ctx: fake2D() })).renderer, 'canvas'); assert.throws(() => createStage(fakeCanvas({ gl: noShader, ctx: fake2D() }), { renderer: 'webgl' }), /WebGL을 쓸 수 없어요/);
    W.works = null; g.document = { createElement: () => fakeCanvas({ gl }) }; assert.equal(createStage(fakeCanvas({ gl, ctx: fake2D() })).renderer, 'webgl');
  } finally { W.works = null; if (had === undefined) delete g.document; else g.document = had; }
});

test('재생기 한 파일: 외부를 부르지 않고, import와 <script> 두 가지로 쓸 수 있고, 정점이 같다', async () => {
  const ch = await character(), b = await bundlePlayer('9.9'), dir = await mkdtemp(join(tmpdir(), 'madirig-player-'));
  assert.ok(!/\bimport\s*[({'"]|\brequire\(|https?:\/\//.test(b.esm)); assert.match(b.esm, /^\/\/ madirig 재생기 9\.9/);
  await writeFile(join(dir, 'p.mjs'), b.esm); const M = await import(pathToFileURL(join(dir, 'p.mjs')).href) as { Character: typeof Character };
  const a = ch.actor().seek('attack_1', 8), c = new M.Character(ch.data).actor().seek('attack_1', 8); assert.deepEqual(Array.from(c.positions), Array.from(a.positions));
  const box = vm.createContext({ Float32Array, Float64Array, Uint32Array, Uint16Array, Int16Array, console }); vm.runInContext(b.classic, box); assert.deepEqual(Object.keys((box as { Madirig: object }).Madirig).sort(), Object.keys(M).sort());
  assert.deepEqual(flatten("import { a } from './b.js';\n// 주석\nexport const x = 1;\nexport function y() {}\n").names, ['x', 'y']);
});

test('확인용 페이지: 자료 안의 글자가 태그를 닫지 못하고, 밖의 주소를 부르지 않는다', async () => {
  const ch = await character(), data = structuredClone(ch.data); data.clips.idle.title = '</script><b>x';
  const html = demoPage({ title: '<인형>', player: (await bundlePlayer('1')).classic, data, image: 'data:image/webp;base64,AAAA' });
  assert.equal(html.match(/<\/script>/g)!.length, 2); assert.ok(html.includes('&lt;인형&gt;')); assert.ok(!/(src|href)="https?:/.test(html));
});
