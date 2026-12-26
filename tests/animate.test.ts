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
const setup = { weapons: [{ part: 'spear', hand: 'R', grip: [20, 250], tip: [20, 14] }], style: 'spear', flip: 'ok' };

test('animate: 리그 폴더에서 게임 폴더, 확인용 페이지, 보고서를 만들고, 게임 자료가 바로 재생된다', async () => {
  const at = await ready(), out = join(at, '..', 'out'); await writeFile(join(at, 'setup.json'), JSON.stringify(setup));
  const r = await cli('animate', at, '--setup', join(at, 'setup.json'), '--out', out, '--height', '256', '--only', 'idle,move,attack_1');
  assert.equal(r.lines, 1, '표준 출력에는 JSON 한 줄만'); assert.equal(r.code, 5, JSON.stringify(r.json)); assert.equal(r.json.status, 'review'); assert.deepEqual(r.json.motions, ['idle', 'move', 'attack_1']); assert.deepEqual(r.json.look.map((l: { motion: string }) => l.motion), ['idle', 'move', 'attack_1'], '동작마다 그림을 보고 답할 것이 하나씩'); assert.deepEqual(r.json.failed, []);
  for (const f of ['game/puppet.json', 'game/puppet.webp', 'game/madirig-player.mjs', 'game/madirig-player.js', 'demo.html', 'MOTION.md', 'motion-report.json', 'setup.json', 'setup.webp', 'motions.webp', 'strips.webp', 'overlaps.webp']) assert.ok(await exists(join(out, f)), f);
  const data = JSON.parse(await readFile(join(out, 'game/puppet.json'), 'utf8')) as CharacterData, a = new Character(data).actor(), hits: string[] = []; a.onEvent = n => hits.push(n); a.play('attack_1', { then: 'idle' }); for (let i = 0; i < 90; i++) a.update(1 / 60); assert.deepEqual(hits, ['hit']); assert.equal(a.clip, 'idle');
  assert.equal(data.rig.weapons![0].part, 'spear'); assert.ok(data.rig.springs!.some(s => s.name.startsWith('cape')), '이름으로 알 수 있는 망토는 알아서 단다'); assert.ok(r.json.guessed.includes('cape'));
  const md = await readFile(join(out, 'MOTION.md'), 'utf8'); assert.match(md, /임시 기준/); assert.match(md, /검사하지 않는 것/); assert.match(md, /아직 합격이 아니에요/); assert.match(md, /Beighton/); assert.match(md, /차4/); assert.ok(!/undefined|NaN/.test(md));
  assert.ok(!(await readFile(join(out, 'game/puppet.json'), 'utf8')).includes(tmpdir()), '게임 자료에 내 컴퓨터의 경로가 없다');
  // 남긴 설정으로 다시 돌리면 같은 결과가 나온다.
  const again = join(at, '..', 'again'), s = await cli('animate', at, '--setup', join(out, 'setup.json'), '--out', again, '--height', '256', '--only', 'idle,move,attack_1', '--no-preview'); assert.equal(s.code, 5); assert.ok(!s.json.guessed.includes('style'));
  assert.equal(await readFile(join(again, 'game/puppet.json'), 'utf8'), await readFile(join(out, 'game/puppet.json'), 'utf8')); assert.ok(!await exists(join(again, 'motions.webp')));
});

test('animate: 그림에서 바로 시작하면 리깅부터 하고, 손 검수에서 멈추면 동작을 입히지 않는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-animate-')), good = join(dir, 'doll_parts.png'), bad = join(dir, 'bent_parts.png'), thumb = join(dir, 'thumb_parts.png');
  await writePng(good, drawPuppetSheet({})); await writePng(bad, drawPuppetSheet({ bentArm: 'backward' })); await writePng(thumb, drawPuppetSheet({ thumbs: true })); for (const n of ['doll', 'bent', 'thumb']) await writePng(join(dir, `${n}_ref.png`), drawPuppetReference());
  // 무늬 없는 팔의 좌우 방향은 그림을 보고 답해야 리깅한다 (검사 기준표 나5). 답 없이 주면 멈추고, 답을 주면 끝까지 간다.
  const unasked = await cli('animate', good, '--no-ask', '--no-preview', '--no-vision', '--only', 'idle', '--out', join(dir, 'unasked')); assert.equal(unasked.code, 3, '좌우 방향을 확인하지 않음'); assert.ok(!await exists(join(dir, 'unasked/game')));
  const r = await cli('animate', good, '--answers', await writeLookAnswers(dir, good, join(dir, 'doll_ref.png')), '--no-ask', '--no-preview', '--no-vision', '--only', 'idle', '--out', join(dir, 'good')); assert.equal(r.code, 5, '눈 확인에 답하지 않은 리그라 확인 필요다. 동작은 입혀 본다'); assert.equal(r.json.status, 'review'); assert.equal(r.json.rig.verdict, 'review'); assert.equal(r.lines, 1); assert.ok(await exists(join(dir, 'good/game/doll.json'))); assert.ok(await exists(join(dir, 'good/rig/REPORT.md')));
  const b = await cli('animate', bad, '--no-ask', '--no-preview', '--no-vision', '--out', join(dir, 'bad')); assert.equal(b.code, 4, '거꾸로 꺾인 팔'); assert.equal(b.json.status, 'blocked'); assert.ok(!await exists(join(dir, 'bad/game')));
  const t = await cli('animate', thumb, '--no-ask', '--no-preview', '--no-vision', '--out', join(dir, 'thumb')); assert.equal(t.code, 3, '손을 확인하지 않음'); assert.ok(!await exists(join(dir, 'thumb/game')));
  // 멈춘 결과 폴더를 그대로 주어도 넘어가지 않는다.
  assert.equal((await cli('animate', join(dir, 'bad/rig'))).code, 4); assert.equal((await cli('animate', join(dir, 'thumb/rig'))).code, 3);
});

test('animate: 리그의 판정이 합격이 아니면 동작이 다 맞아도 합격이라고 하지 않는다', async () => {
  const at = await ready(), f = join(at, 'candidates/1/rig.json'), ans = join(at, 'answers.json'), go = async (v?: string): Promise<{ code: number; json: Record<string, any> }> => {
    const rig = JSON.parse(await readFile(f, 'utf8')) as { meta: Record<string, unknown> }; if (v) rig.meta.verdict = v; else delete rig.meta.verdict; await writeFile(f, JSON.stringify(rig));
    return cli('animate', f, '--answers', ans, '--out', join(at, '..', 'v'), '--only', 'idle', '--no-preview', '--height', '200');
  };
  // 동작 쪽 질문에는 모두 괜찮다고 답해 두고, 리그의 판정만 바꿔 본다.
  await writeFile(ans, '{}'); const first = await go('pass'); await writeFile(ans, JSON.stringify({ checks: Object.fromEntries(first.json.look.map((l: { id: string }) => [l.id, 'ok'])) }));
  for (const [v, code, status] of [['pass', 0, 'ok'], ['review', 5, 'review'], ['unjudged', 6, 'unjudged'], [undefined, 6, 'unjudged'], ['fail', 2, 'below']] as Array<[string | undefined, number, string]>) { const r = await go(v); assert.equal(r.code, code, `${v}: ${JSON.stringify(r.json)}`); assert.equal(r.json.status, status); }
});

test('animate와 preview: 손으로 고쳐 어긋난 리그는 합격이라고 적혀 있어도 불합격이고, 깨진 리그는 무엇이 틀렸는지 말하고 멈춘다', async () => {
  const at = await ready(), f = join(at, 'candidates/1/rig.json'), whole = await readFile(f, 'utf8');
  type Loose = { meta: Record<string, unknown>; bones: Array<{ name: string; parent: string | null; x: number | null }>; parts: Array<{ name: string; vertices: number[] }> };
  const go = async (cmd: string[], hurt: (r: Loose) => void): Promise<{ code: number; json: Record<string, any> }> => { const r = JSON.parse(whole) as Loose; r.meta.verdict = 'pass'; hurt(r); await writeFile(f, JSON.stringify(r)); return cli(...cmd); };
  const anim = ['animate', f, '--out', join(at, '..', 'h'), '--only', 'idle', '--no-preview', '--height', '200'];
  const moved = await go(anim, r => { const p = r.parts.find(q => q.name === 'head')!; p.vertices = p.vertices.map((v, i) => (i % 2 ? v : v + 6)); });
  assert.equal(moved.code, 2, JSON.stringify(moved.json)); assert.equal(moved.json.rig.verdict, 'fail'); assert.deepEqual(moved.json.rig.faults.map((l: { id: string }) => l.id), ['다10']);
  assert.equal((await go(anim, () => {})).json.rig.verdict, 'pass');
  for (const cmd of [anim, ['preview', f, '--out', join(at, 'p.webp')], ['export', f, '--format', 'bones']]) {
    const ring = await go(cmd, r => { r.bones.find(b => b.name === 'arm_R_up')!.parent = 'arm_R_lo'; }); assert.equal(ring.code, 1, cmd[0]); assert.match(String(ring.json.error), /마1/); assert.match(String(ring.json.error), /arm_R/);
    const hole = await go(cmd, r => { r.bones[1].x = null; }); assert.equal(hole.code, 1); assert.match(String(hole.json.error), /마2/);
  }
});

test('animate: 검수 기록이 없는 리그에는 동작을 입히지 않는다', async () => {
  const at = await ready(), f = join(at, 'candidates/1/rig.json'), rig = JSON.parse(await readFile(f, 'utf8')) as { meta: Record<string, unknown> }; assert.equal(rig.meta.anatomy, 'pass', 'run이 검수 결과를 적는다');
  delete rig.meta.anatomy; await writeFile(f, JSON.stringify(rig)); const r = await cli('animate', f, '--out', join(at, '..', 'x')); assert.equal(r.code, 4); assert.equal(r.json.reason, 'ANATOMY_NOT_CHECKED'); assert.ok(!await exists(join(at, '..', 'x', 'game')));
});

test('animate: 동작 파일로 더하거나 갈아 끼우고, 틀린 입력은 무엇이 있는지 알려 준다', async () => {
  const at = await ready(), out = join(at, '..', 'o'), own = join(at, 'own.json'); await writeFile(own, JSON.stringify({ ...thrust('poke'), title: '콕 찌르기' }));
  const r = await cli('animate', at, '--motions', own, '--only', 'poke,idle', '--out', out, '--no-preview', '--height', '200'); assert.equal(r.code, 5); assert.deepEqual(r.json.motions, ['idle', 'poke']); assert.match(await readFile(join(out, 'MOTION.md'), 'utf8'), /콕 찌르기/);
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

test('animate: 경고와 묻기는 그림을 보고 답해야 합격이고, 문제가 있다고 답하거나 동작이 바뀌면 합격이 아니다', async () => {
  const at = await ready(), run = (...a: string[]) => cli('animate', at, '--setup', join(at, 'setup.json'), '--only', 'idle,attack_1', '--no-preview', '--height', '200', '--out', join(at, '..', 'q'), ...a); await writeFile(join(at, 'setup.json'), JSON.stringify(setup));
  const r = await run(); assert.equal(r.code, 5); const t = JSON.parse(await readFile(r.json.answer_template, 'utf8')) as { checks: Record<string, string> }, ids = Object.keys(t.checks); assert.equal(ids.length, 2); assert.ok(Object.values(t.checks).every(v => v === 'unsure'));
  const answer = async (v: Record<string, string>, ...a: string[]) => { await writeFile(join(at, 'answers.json'), JSON.stringify({ checks: v })); return run('--answers', join(at, 'answers.json'), ...a); }, ok = Object.fromEntries(ids.map(i => [i, 'ok']));
  assert.equal((await answer(t.checks)).code, 5, '모르겠다는 답은 답이 아니다'); const good = await answer(ok); assert.equal(good.code, 0, JSON.stringify(good.json)); assert.equal(good.json.status, 'ok'); assert.match(await readFile(join(at, '..', 'q', 'MOTION.md'), 'utf8'), /합격이에요/);
  const no = await answer({ ...ok, [ids[1]]: 'problem' }); assert.equal(no.code, 2); assert.equal(no.json.failed[0].motion, 'attack_1');
  // 같은 이름의 동작을 갈아 끼우면 그 동작의 옛 답은 쓰이지 않는다.
  await writeFile(join(at, 'own.json'), JSON.stringify(thrust('attack_1'))); const other = await answer(ok, '--motions', join(at, 'own.json')); assert.equal(other.code, 5); assert.deepEqual(other.json.look.map((l: { motion: string }) => l.motion), ['attack_1']);
});

test('animate: 일부러 한 과장은 동작 파일에 까닭과 함께 적은 것만 봐주고, 결과에 목록으로 남는다', async () => {
  const at = await ready(), jump = { ...thrust('hop'), allow: [{ rule: 'float', why: '점프 공격' }] }; for (const c of ['hip.y', 'ankle_R.y', 'ankle_L.y'] as const) jump.ch[c] = new Array(19).fill(-0.25);
  const go = async (m: object) => { await writeFile(join(at, 'hop.json'), JSON.stringify(m)); return cli('animate', at, '--motions', join(at, 'hop.json'), '--only', 'hop', '--no-preview', '--height', '200', '--out', join(at, '..', 'hop')); };
  const r = await go(jump); assert.equal(r.code, 5); assert.ok(r.json.allowed.some((a: { motion: string; why: string; check: string }) => a.motion === 'hop' && a.why === '점프 공격' && /아3/.test(a.check)), JSON.stringify(r.json.allowed)); assert.ok(!r.json.look[0].checks.some((c: string) => c.startsWith('아3'))); assert.match(await readFile(join(at, '..', 'hop', 'MOTION.md'), 'utf8'), /봐준 것[\s\S]*점프 공격/);
  const plain = await go({ ...jump, allow: undefined }); assert.equal(plain.code, 5); assert.ok(plain.json.look[0].checks.some((c: string) => c.startsWith('아3')), '적지 않으면 봐주지 않는다');
  const bad = await go({ ...jump, allow: [{ rule: 'float' }] }); assert.equal(bad.code, 1); assert.match(bad.json.error, /까닭/); const odd = await go({ ...jump, allow: [{ rule: 'all', why: '그냥' }] }); assert.equal(odd.code, 1); assert.match(odd.json.error, /모르는 이름/);
});

test('동작 묶음 어림: 무기 수와 길이로 고르고, 형식 설명이 있다', async () => {
  const { rig } = await puppetRig(); assert.equal(guessStyle(rig).style, 'blade');
  for (const k of ['setup', 'motion', 'character', 'parts']) assert.ok(k in SCHEMAS, k);
});
