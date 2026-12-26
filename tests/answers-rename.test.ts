// 답이 지금 그림에 묶이는지: parts에서 이름을 바꾼 파츠.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import type { Answers } from '../src/cli/report.js';
import { runSeen } from './helpers/run.js';
import { json, questions, seen, again, reused, hashIn, raw } from './helpers/answers.js';

test('답과 이름: 앞뒤 머리가 바뀌었다고 답한 뒤 parts에서 이름까지 바로잡으면, 두 번 뒤집히지 않고 다시 묻는다', async () => {
  const ok = await seen(), base = await json<Answers>(ok.answers!), id = (await questions(ok.dir)).find(q => /^hair_/.test(q.id))!.id;
  // 도우미가 넣어 둔 다른 번호의 답은 빼고, 실제로 물은 이름에만 답한다.
  const checks = { ...Object.fromEntries(Object.entries(base.checks!).filter(([k]) => !/^hair_/.test(k))), [id]: 'swapped' };
  const swapped = await again(ok.sheet, ok.refPath!, { ...base, checks });
  const names = (await json<{ parts: Array<{ id: number; name: string }> }>(join(swapped.dir, 'parts', 'parts.json'))).parts, before = ok.report!.parts.find(p => p.name === 'hair_front')!.id;
  assert.equal(names.find(p => p.name === 'hair_back')!.id, before, '바뀌었다고 답하면 이름이 바뀐다');
  const both = await again(ok.sheet, ok.refPath!, { ...base, parts: Object.fromEntries(names.map(p => [String(p.id), p.name])), checks });
  const now = (await json<{ parts: Array<{ id: number; name: string }> }>(join(both.dir, 'parts', 'parts.json'))).parts;
  assert.equal(now.find(p => p.name === 'hair_back')!.id, before, '두 번 뒤집혀 제자리로 돌아오면 안 된다');
  assert.ok(both.open.some(q => /^hair_/.test(q) && q !== id));
});

test('파츠 폴더의 이름 답: 그 파일들을 보고 적은 답(parts_about)만 이름을 바꾸고, 같은 답으로 또 돌려도 도로 뒤집지 않는다', async () => {
  const ok = await seen(), { parts, out } = await reused(), L = await hashIn(parts, 'arm_L'), R = await hashIn(parts, 'arm_R'), swap = { '1': 'arm_R', '2': 'arm_L' };
  const arms = async (): Promise<string[]> => [await hashIn(parts, 'arm_L'), await hashIn(parts, 'arm_R')];
  // 틀린 예: 어느 파일들을 보고 적었는지 없는 답. 파일은 그대로 두고 멈춰서 다시 묻는다 (--no-ask여도).
  const stale = await raw(parts, ok.refPath!, { parts: swap }, out);
  assert.equal(stale.code, EXIT.NEEDS_INPUT); assert.deepEqual(await arms(), [L, R]);
  assert.ok(stale.template.parts_about); assert.equal(stale.template.parts!['1'], 'arm_L');
  assert.match((await questions(out)).find(q => q.id === 'parts')!.ask, /parts_about/);
  // 맞는 예: 답 틀의 parts_about과 함께 적으면 바꾼다. 같은 답을 또 써도 그대로다.
  const good: Answers = { parts: { ...stale.template.parts, ...swap }, parts_about: stale.template.parts_about };
  for (let i = 0; i < 3; i++) { await raw(parts, ok.refPath!, good, out); assert.deepEqual(await arms(), [R, L], `${i + 1}번째 실행`); }
  // 손댄 폴더(그림 하나를 바꿈)에 옛 답을 쓰면 다시 묻는다.
  await cp(join(parts, 'torso.png'), join(parts, 'head.png'));
  assert.equal((await raw(parts, ok.refPath!, good, out)).code, EXIT.NEEDS_INPUT); assert.deepEqual(await arms(), [R, L]);
});

test('소품 이름과 파츠 폴더: 시트의 답을 parts 폴더에 다시 써도 그림을 덮어쓰지 않고, 폴더에서 이름을 바꾸면 옛 파일은 debug/renamed로 옮긴다', async () => {
  const first = await runSeen({ prop: true }), parts = join(first.dir, 'parts'), a = await json<Answers>(first.answers!), stick = await hashIn(parts, 'stick'), torso = await hashIn(parts, 'torso');
  const files = async (): Promise<string[]> => (await readdir(parts)).filter(f => f.endsWith('.png')).sort();
  const before = await files();
  await raw(parts, first.refPath!, a, first.dir);
  assert.deepEqual(await files(), before); assert.equal(await hashIn(parts, 'stick'), stick); assert.equal(await hashIn(parts, 'torso'), torso);
  // 직접 만든 폴더: 이름 없는 소품에 답으로 이름을 붙인다.
  const out = await mkdtemp(join(tmpdir(), 'madirig-prop-')), own = join(out, 'parts');
  await mkdir(own); for (const f of before) await cp(join(parts, f), join(own, f === 'stick.png' ? 'prop_11.png' : f));
  const asked = await raw(own, first.refPath!, {}, out);
  const id = Object.entries(asked.template.parts!).find(([, n]) => n === 'prop_11')![0];
  const named: Answers = { parts: { ...asked.template.parts, [id]: 'stick' }, parts_about: asked.template.parts_about };
  for (let i = 0; i < 2; i++) {
    const r = await raw(own, first.refPath!, named, out);
    assert.equal((await readdir(own)).filter(f => f.endsWith('.png')).length, before.length, `${i + 1}번째 실행`); assert.equal(await hashIn(own, 'stick'), stick);
    assert.notEqual(r.code, EXIT.BLOCKED, `${i + 1}번째 실행`);
  }
  assert.equal((await readdir(join(out, 'debug', 'renamed'))).length, 1);
});
