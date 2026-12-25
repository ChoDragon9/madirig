// animate 명령: 리그에서 게임 폴더까지. 검수를 건너뛰지 못하는지, 설정과 동작 파일이 먹는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, copyFile, cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawCape, drawSpear, puppetRig, thrust } from './helpers/rigged.js';
import { drawPuppetReference, drawPuppetSheet } from './helpers/puppet.js';
import { writeLookAnswers } from './helpers/looks.js';
import { writePng } from '../src/io/image.js';
import { main } from '../src/cli/main.js';
import { Character, CharacterData } from '../src/player/actor.js';
import { guessStyle } from '../src/motion/library.js';
import { SCHEMAS } from '../src/cli/schema.js';

const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false);
/** 명령을 돌리고 표준 출력의 JSON을 돌려준다. */
async function cli(...args: string[]): Promise<{ code: number; json: Record<string, any>; lines: number }> {
  let text = ''; const w = process.stdout.write.bind(process.stdout), e = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((t: unknown, ...a: unknown[]) => { if (typeof t === 'string' && t.startsWith('{')) { text += t; return true; } return (w as (...q: unknown[]) => boolean)(t, ...a); }) as typeof process.stdout.write; process.stderr.write = (() => true) as typeof process.stderr.write;
  let code: number; try { code = await main(args); } finally { process.stdout.write = w; process.stderr.write = e; }
  return { code, json: JSON.parse(text.split('\n')[0]) as Record<string, any>, lines: text.trim().split('\n').length };
}
/** 가짜 리그의 결과 폴더를 베껴 창과 망토 그림을 더한다. */
async function ready(): Promise<string> {
  const { dir } = await puppetRig(), at = join(await mkdtemp(join(tmpdir(), 'madirig-animate-')), 'run'); await cp(dir, at, { recursive: true });
  await writePng(join(at, 'parts', 'spear.png'), drawSpear()); await writePng(join(at, 'parts', 'cape.png'), drawCape()); return at;
}
const setup = { weapons: [{ part: 'spear', hand: 'R', grip: [20, 250], tip: [20, 14] }], style: 'spear' };

test('animate: 리그 폴더에서 게임 폴더, 확인용 페이지, 보고서를 만들고, 게임 자료가 바로 재생된다', async () => {
  const at = await ready(), out = join(at, '..', 'out'); await writeFile(join(at, 'setup.json'), JSON.stringify(setup));
  const r = await cli('animate', at, '--setup', join(at, 'setup.json'), '--out', out, '--height', '256', '--only', 'idle,move,attack_1');
  assert.equal(r.lines, 1, '표준 출력에는 JSON 한 줄만'); assert.equal(r.code, 0, JSON.stringify(r.json)); assert.equal(r.json.status, 'ok'); assert.deepEqual(r.json.motions, ['idle', 'move', 'attack_1']); assert.deepEqual(r.json.failed, []);
  for (const f of ['game/puppet.json', 'game/puppet.webp', 'game/madirig-player.mjs', 'game/madirig-player.js', 'demo.html', 'MOTION.md', 'motion-report.json', 'setup.json', 'setup.webp', 'motions.webp', 'strips.webp']) assert.ok(await exists(join(out, f)), f);
  const data = JSON.parse(await readFile(join(out, 'game/puppet.json'), 'utf8')) as CharacterData, a = new Character(data).actor(), hits: string[] = []; a.onEvent = n => hits.push(n); a.play('attack_1', { then: 'idle' }); for (let i = 0; i < 90; i++) a.update(1 / 60); assert.deepEqual(hits, ['hit']); assert.equal(a.clip, 'idle');
  assert.equal(data.rig.weapons![0].part, 'spear'); assert.ok(data.rig.springs!.some(s => s.name.startsWith('cape')), '이름으로 알 수 있는 망토는 알아서 단다'); assert.ok(r.json.guessed.includes('cape'));
  const md = await readFile(join(out, 'MOTION.md'), 'utf8'); assert.match(md, /임시 기준/); assert.match(md, /재지 않는 것/); assert.match(md, /Ryu/); assert.ok(!/undefined|NaN/.test(md));
  assert.ok(!(await readFile(join(out, 'game/puppet.json'), 'utf8')).includes(tmpdir()), '게임 자료에 내 컴퓨터의 경로가 없다');
  // 남긴 설정으로 다시 돌리면 같은 결과가 나온다.
  const again = join(at, '..', 'again'), s = await cli('animate', at, '--setup', join(out, 'setup.json'), '--out', again, '--height', '256', '--only', 'idle,move,attack_1', '--no-preview'); assert.equal(s.code, 0); assert.ok(!s.json.guessed.includes('style'));
  assert.equal(await readFile(join(again, 'game/puppet.json'), 'utf8'), await readFile(join(out, 'game/puppet.json'), 'utf8')); assert.ok(!await exists(join(again, 'motions.webp')));
});

test('animate: 그림에서 바로 시작하면 리깅부터 하고, 손 검수에서 멈추면 동작을 입히지 않는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-animate-')), good = join(dir, 'doll_parts.png'), bad = join(dir, 'bent_parts.png'), thumb = join(dir, 'thumb_parts.png');
  await writePng(good, drawPuppetSheet({})); await writePng(bad, drawPuppetSheet({ bentArm: 'backward' })); await writePng(thumb, drawPuppetSheet({ thumbs: true })); for (const n of ['doll', 'bent', 'thumb']) await writePng(join(dir, `${n}_ref.png`), drawPuppetReference());
  // 무늬 없는 팔의 좌우 방향은 그림을 보고 답해야 리깅한다 (검사 기준표 나5). 답 없이 주면 멈추고, 답을 주면 끝까지 간다.
  const unasked = await cli('animate', good, '--no-ask', '--no-preview', '--no-vision', '--only', 'idle', '--out', join(dir, 'unasked')); assert.equal(unasked.code, 3, '좌우 방향을 확인하지 않음'); assert.ok(!await exists(join(dir, 'unasked/game')));
  const r = await cli('animate', good, '--answers', await writeLookAnswers(dir, good, join(dir, 'doll_ref.png')), '--no-ask', '--no-preview', '--no-vision', '--only', 'idle', '--out', join(dir, 'good')); assert.equal(r.code, 0); assert.equal(r.lines, 1); assert.ok(await exists(join(dir, 'good/game/doll.json'))); assert.ok(await exists(join(dir, 'good/rig/REPORT.md')));
  const b = await cli('animate', bad, '--no-ask', '--no-preview', '--no-vision', '--out', join(dir, 'bad')); assert.equal(b.code, 4, '거꾸로 꺾인 팔'); assert.equal(b.json.status, 'blocked'); assert.ok(!await exists(join(dir, 'bad/game')));
  const t = await cli('animate', thumb, '--no-ask', '--no-preview', '--no-vision', '--out', join(dir, 'thumb')); assert.equal(t.code, 3, '손을 확인하지 않음'); assert.ok(!await exists(join(dir, 'thumb/game')));
  // 멈춘 결과 폴더를 그대로 주어도 넘어가지 않는다.
  assert.equal((await cli('animate', join(dir, 'bad/rig'))).code, 4); assert.equal((await cli('animate', join(dir, 'thumb/rig'))).code, 3);
});

test('animate: 검수 기록이 없는 리그에는 동작을 입히지 않는다', async () => {
  const at = await ready(), f = join(at, 'candidates/1/rig.json'), rig = JSON.parse(await readFile(f, 'utf8')) as { meta: Record<string, unknown> }; assert.equal(rig.meta.anatomy, 'pass', 'run이 검수 결과를 적는다');
  delete rig.meta.anatomy; await writeFile(f, JSON.stringify(rig)); const r = await cli('animate', f, '--out', join(at, '..', 'x')); assert.equal(r.code, 4); assert.equal(r.json.reason, 'ANATOMY_NOT_CHECKED'); assert.ok(!await exists(join(at, '..', 'x', 'game')));
});

test('animate: 동작 파일로 더하거나 갈아 끼우고, 틀린 입력은 무엇이 있는지 알려 준다', async () => {
  const at = await ready(), out = join(at, '..', 'o'), own = join(at, 'own.json'); await writeFile(own, JSON.stringify({ ...thrust('poke'), title: '콕 찌르기' }));
  const r = await cli('animate', at, '--motions', own, '--only', 'poke,idle', '--out', out, '--no-preview', '--height', '200'); assert.equal(r.code, 0); assert.deepEqual(r.json.motions, ['idle', 'poke']); assert.match(await readFile(join(out, 'MOTION.md'), 'utf8'), /콕 찌르기/);
  const e = async (...a: string[]): Promise<string> => { const q = await cli('animate', ...a); assert.equal(q.code, 1); return String(q.json.error); };
  assert.match(await e(at, '--style', '없음'), /spear/); assert.match(await e(at, '--only', '춤'), /idle/); assert.match(await e(join(at, 'nope')), /찾지 못했어요/); assert.match(await e(at, '--candidate', '9'), /9번째 안이 없어요/); assert.match(await e(), /주세요/);
  await writeFile(own, '{"format":"madirig-motion-1"}'); assert.match(await e(at, '--motions', own), /쓸 수 없어요/); await copyFile(own, join(at, 'x.txt')); assert.match(await e(at, '--motions', join(at, 'x.txt')), /읽을 수 없는 동작 파일/);
});

test('animate: 출처 있는 기준을 어긴 동작이 있으면 종료 코드 2와 함께 어느 동작의 무엇인지 말한다', async () => {
  const at = await ready(), bad = thrust('drag_run'); bad.loop = true; bad.frames = 18; bad.stride = 1; delete bad.events; for (const v of Object.values(bad.ch)) v.length = 18; // 발은 가만히 있는데 나아간다고 적은 걷기
  await writeFile(join(at, 'bad.json'), JSON.stringify(bad)); const r = await cli('animate', at, '--motions', join(at, 'bad.json'), '--only', 'drag_run', '--out', join(at, '..', 'b'), '--no-preview', '--height', '200');
  // 디딘 발이 하나도 없거나 미끄러지거나: 둘 다 통과하면 안 된다.
  assert.equal(r.code, 2, JSON.stringify(r.json)); assert.equal(r.json.status, 'below'); assert.equal(r.json.failed[0].motion, 'drag_run'); assert.match(r.json.failed[0].checks.join(' '), /발 미끄러짐/);
});

test('동작 묶음 어림: 무기 수와 길이로 고르고, 형식 설명이 있다', async () => {
  const { rig } = await puppetRig(); assert.equal(guessStyle(rig).style, 'blade');
  for (const k of ['setup', 'motion', 'character']) assert.ok(k in SCHEMAS, k);
});
