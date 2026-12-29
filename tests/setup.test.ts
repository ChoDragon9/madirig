// 사람이나 비서가 고친 값(setup.json, 명령 옵션)과, 검수 뒤에 바뀐 그림을 말없이 넘기지 않는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawSpear, puppetRig } from './helpers/rigged.js';
import { nearName, validateSetup } from '../src/motion/setup.js';
import { rasterHash, readRaster, writePng } from '../src/io/image.js';
import { newRaster } from '../src/core/raster.js';
import { main } from '../src/cli/main.js';
import { checkHumanConfirm, humanHands, parseArgs } from '../src/cli/args.js';

const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false);
async function cli(...args: string[]): Promise<{ code: number; json: Record<string, any> }> {
  let text = ''; const w = process.stdout.write.bind(process.stdout), e = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((t: unknown, ...a: unknown[]) => { if (typeof t === 'string' && t.startsWith('{')) { text += t; return true; } return (w as (...q: unknown[]) => boolean)(t, ...a); }) as typeof process.stdout.write; process.stderr.write = (() => true) as typeof process.stderr.write;
  let code: number; try { code = await main(args); } finally { process.stdout.write = w; process.stderr.write = e; }
  return { code, json: JSON.parse(text) as Record<string, any> };
}
const ready = async (): Promise<string> => { const at = join(await mkdtemp(join(tmpdir(), 'madirig-setup-')), 'run'); await cp((await puppetRig()).dir, at, { recursive: true }); await writePng(join(at, 'parts', 'spear.png'), drawSpear()); return at; };

test('animate: 검수를 통과한 뒤에 손 그림을 뒤집어 바꿔치기하면 동작을 입히지 않는다', async () => {
  const at = await ready(), hand = join(at, 'parts', 'hand_R.png'), r = await readRaster(hand), flip = newRaster(r.w, r.h, [0, 0, 0, 0]);
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) for (let c = 0; c < 4; c++) flip.data[(y * r.w + x) * 4 + c] = r.data[(y * r.w + r.w - 1 - x) * 4 + c];
  flip.data[3] = 255; await writePng(hand, flip); // 좌우 대칭인 가짜 손이라도 그림이 달라지게 점 하나를 더 찍는다
  const q = await cli('animate', at, '--out', join(at, '..', 'x'), '--only', 'idle'); assert.equal(q.code, 4); assert.equal(q.json.status, 'blocked'); assert.equal(q.json.reason, 'PARTS_CHANGED'); assert.deepEqual(q.json.changed, ['hand_R']); assert.match(q.json.message, /run을 다시/); assert.ok(!await exists(join(at, '..', 'x')), '아무것도 남기지 않는다');
});

test('animate: 어느 그림을 검수했는지 적히지 않은 옛 리그에는 입히지 않고, 그림을 다시 저장만 한 것은 막지 않는다', async () => {
  const at = await ready(), f = join(at, 'candidates/1/rig.json'), head = join(at, 'parts', 'head.png'); await writePng(head, await readRaster(head));
  const same = await cli('animate', at, '--out', join(at, '..', 'ok'), '--only', 'idle', '--no-preview', '--height', '128'); assert.notEqual(same.code, 4); assert.ok(await exists(join(at, '..', 'ok', 'game')));
  const rig = JSON.parse(await readFile(f, 'utf8')) as { meta: Record<string, unknown> }; delete rig.meta.parts; await writeFile(f, JSON.stringify(rig));
  const q = await cli('animate', f, '--out', join(at, '..', 'x')); assert.equal(q.code, 4); assert.equal(q.json.reason, 'ANATOMY_NOT_CHECKED');
  const a = newRaster(2, 1, [10, 20, 30, 0]), b = newRaster(2, 1, [0, 0, 0, 0]); assert.equal(rasterHash(a), rasterHash(b), '투명한 px의 색은 보지 않는다'); b.data[3] = 1; assert.notEqual(rasterHash(a), rasterHash(b));
});

test('setup.json: 오타와 이상한 값을 모두 짚고, 가까운 이름을 알려 준다', () => {
  const sizes = new Map<string, [number, number]>([['spear', [40, 420]], ['hair_back', [100, 100]], ['cape', [150, 300]]]), bad = (x: unknown): string => validateSetup(x, sizes, ['neck', 'hip', 'chest']).join('\n');
  assert.equal(bad({}), ''); assert.equal(bad({ weapons: [{ part: 'spear', hand: 'R', grip: [20, 250], tip: [20, 14], scale: 1 }], soft: { hair_back: 'hair', cape: 'none' }, place: { cape: { at: [75, 10], on: 'neck', layer: { under: 'spear' } } }, drop: ['cape'], style: 'spear', main: 'R', faces: { smile: 'a.png' } }), '');
  assert.match(bad({ soft: { hair_back: 'capee' } }), /capee.*혹시 cape인가요/); assert.match(bad({ softt: {} }), /모르는 항목이에요: softt\. 혹시 soft인가요/); assert.match(bad({ weapon: [] }), /혹시 weapons인가요/);
  assert.match(bad({ weapons: [{ part: 'spear', hand: 'R', grip: ['a', 2] }] }), /두 숫자여야/); assert.match(bad({ weapons: [{ part: 'spear', hand: 'R', grip: [99999, 2] }] }), /spear\.png\(40x420\) 밖/); assert.match(bad({ weapons: [{ part: 'sper', hand: 'X' }] }), /"R"이나 "L"[\s\S]*혹시 spear인가요/);
  assert.match(bad({ main: 'X' }), /main/); assert.match(bad({ drop: ['nothing'] }), /nothing/); assert.match(bad({ style: 'speer' }), /혹시 spear인가요/); assert.match(bad({ place: { cape: { at: [1, 1], on: 'nek' } } }), /혹시 neck인가요/); assert.match(bad([]), /객체여야/); assert.match(bad({ weapons: [{ part: 'spear', hand: 'R', scale: 0 }] }), /0보다 큰/);
  assert.equal(bad({ soft: { x: 'y' }, main: 3 }).split('\n').length, 3, '한 번에 모두 알려 준다'); assert.equal(nearName('zzzzzz', ['spear']), null);
});

test('animate와 motion: 모르는 옵션, 숫자가 아닌 값, 폴더를 벗어나는 이름을 넘겨짚지 않는다', async () => {
  const at = await ready(), e = async (...a: string[]): Promise<string> => { const q = await cli(...a); assert.equal(q.code, 1, a.join(' ')); return String(q.json.error); };
  assert.match(await e('animate', at, '--stlye', 'spear'), /--stlye \(혹시 --style\?\)/); assert.match(await e('animate', at, '--height', 'big'), /--height에는 숫자/); assert.match(await e('animate', at, '--height', '9'), /64에서 2048/); assert.match(await e('animate', at, '--name', '../../x'), /이름은/); assert.match(await e('animate', at, '--style'), /값을 주세요/);
  await writeFile(join(at, 's.json'), '{"soft":{"hair_back":"capee"}}'); assert.match(await e('animate', at, '--setup', join(at, 's.json')), /s\.json에 잘못된 곳/);
  assert.match(await e('motion', 'import', 'a.bvh', '--fps', '-5'), /1에서 240/); assert.match(await e('motion', 'import', 'a.bvh', '--from', 'abc'), /숫자를 주세요/); assert.match(await e('motion', 'import', 'a.bvh', '--name', 'x y/z'), /이름은/); assert.match(await e('motion', 'import', 'a.bvh', '--loop', '--hit', 'auto'), /--hit은 도는 동작/); assert.match(await e('motion', 'import', 'a.bvh', '--from', '3', '--to', '1'), /구간/); assert.match(await e('motion', 'list', 'spear', '--x'), /모르는 옵션/);
});

test('--human-hand: 번호와 쪽을 읽고, 잘못 쓰면 넘겨짚지 않는다', async () => {
  const got = (...v: string[]): unknown => humanHands(parseArgs(['run', 'a.png', ...v]).options);
  assert.deepEqual(got('--human-hand', '8=left,9=right'), { 8: 'left', 9: 'right' }); assert.deepEqual(got('--human-hand=8=left'), { 8: 'left' }); assert.equal(got(), undefined);
  assert.deepEqual(got('--human-hand', '8=left,11=none'), { 8: 'left', 11: 'none' }); assert.throws(() => got('--human-hand', '8=left,8=none'), /두 번/);
  // 손마다 따로 적어 반복해도 마지막 것만 남지 않고 모두 읽는다.
  assert.deepEqual(got('--human-hand', '8=left', '--human-hand', '9=right', '--human-hand=11=none'), { 8: 'left', 9: 'right', 11: 'none' });
  assert.throws(() => got('--human-hand', '8=left', '--human-hand', '8=right'), /두 번/); assert.throws(() => got('--human-hand', '--human-hand', '8=left'), /--human-hand에는/);
  for (const bad of ['8', '8=no', '8=rigth', 'hand_R=right', '8=left,', '8:left']) assert.throws(() => got('--human-hand', bad), /--human-hand에는/, bad);
  assert.throws(() => got('--human-hand'), /--human-hand에는/); assert.throws(() => got('--human-hand', '8=left,8=right'), /두 번/);
  for (const c of ['run', 'animate']) { const q = await cli(c, 'a.png', '--human-hand', '8=up'); assert.equal(q.code, 1); assert.match(String(q.json.error), /--human-hand에는/, c); }
});

test('--human-hand: 사용자 확인 기록 없이는 거부한다', async () => {
  const hands = { 8: 'left', 9: 'right' } as const;
  assert.throws(() => checkHumanConfirm(hands, undefined), /확인 기록 없이는/);
  assert.throws(() => checkHumanConfirm(hands, { by: 'assistant', at: '2026-12-27T11:00:00+09:00', input_sha256: 'a'.repeat(64), hands }), /형식이 맞지/);
  assert.throws(() => checkHumanConfirm(hands, { by: 'user', at: '2026-12-27T11:00:00+09:00', input_sha256: 'a'.repeat(64), hands: { 8: 'right', 9: 'left' } }), /값과 달라요/);
  assert.equal(checkHumanConfirm(hands, { by: 'user', at: '2026-12-27T11:00:00+09:00', input_sha256: 'a'.repeat(64), hands })!.input_sha256, 'a'.repeat(64));
  assert.throws(() => checkHumanConfirm(hands, { by: 'user', at: '아무거나', input_sha256: 'a'.repeat(64), hands }), /형식이 맞지/);
  assert.throws(() => checkHumanConfirm(hands, { by: 'user', at: '2026-12-27T11:00:00+09:00', hands }), /형식이 맞지/);
  checkHumanConfirm(undefined, undefined);
  const q = await cli('run', 'a.png', '--human-hand', '8=left'); assert.equal(q.code, 1); assert.match(String(q.json.error), /확인 기록 없이는/);
});

test('표정: 기본 동작이 부르는 이름을 보여 주고, 부르지 않는 이름으로 넣으면 알려 준다', async () => {
  const list = await cli('motion', 'list'); assert.ok('blink' in list.json.faces && 'smile' in list.json.faces); const one = await cli('motion', 'list', 'spear'); assert.ok(one.json.motions.find((m: { name: string }) => m.name === 'idle').faces.includes('blink')); for (const m of one.json.motions) for (const f of m.faces) assert.ok(f in list.json.faces, `${f}의 뜻을 적어야 한다`);
  const at = await ready(); await writePng(join(at, 'happy.png'), await readRaster(join(at, 'parts', 'head.png'))); await writeFile(join(at, 's.json'), '{"faces":{"happy":"happy.png","blink":"happy.png"}}');
  const r = await cli('animate', at, '--setup', join(at, 's.json'), '--only', 'idle', '--no-preview', '--height', '128', '--out', join(at, '..', 'f')); assert.match(r.json.notes.join(' '), /표정 happy은 고른 동작이 부르지 않아/); assert.ok(!/표정 .*blink은/.test(r.json.notes.join(' ')));
});

test('모든 명령: 틀리게 적은 옵션, 값이 빠진 옵션, 값을 준 켜고 끄기 옵션을 말없이 무시하지 않는다', async () => {
  const e = async (...a: string[]): Promise<string> => { const q = await cli(...a); assert.equal(q.code, 1, a.join(' ')); return String(q.json.error); };
  assert.match(await e('run', 'x.png', '--noask'), /--noask \(혹시 --no-ask\?\)/);
  assert.match(await e('run', '--noask', 'x.png'), /--noask \(혹시 --no-ask\?\)/, '틀린 옵션이 그림 경로를 삼켜도 옵션부터 말한다');
  assert.match(await e('run', 'x.png', '-no-ask'), /-no-ask.*혹시 --no-ask/);
  assert.match(await e('run', 'x.png', '--no-ask=true'), /--no-ask에는 값을 주지 않아요/);
  assert.match(await e('run', 'x.png', '--ref'), /--ref에 값을 주세요/); assert.match(await e('run', 'x.png', '--ref='), /--ref에 값을 주세요/);
  assert.match(await e('run', 'x.png', '--max-refine', 'many'), /--max-refine에는 숫자/); assert.match(await e('run', 'x.png', '--key-tolerance', 'big'), /--key-tolerance에는 숫자/);
  for (const c of ['split', 'check', 'preview', 'export', 'handside', 'bundle', 'overview', 'animate']) assert.match(await e(c, 'x', '--ouut', 'y'), /모르는 옵션이에요: --ouut/, c);
  for (const c of ['doctor', 'schema', 'explain']) assert.match(await e(c, '--out', 'y'), /이 명령에는 옵션이 없어요/, c);
  // 바르게 적은 옵션은 지나가서, 없는 파일이라는 말까지 간다.
  assert.match(await e('run', 'x.png', '--no-ask', '--no-preview', '--no-vision', '--ref', 'r.png', '--max-refine', '3', '--body', 'teen', '--hand-kind', 'bare'), /찾을 수 없어요: x\.png/);
});
