// run 명령: 시트가 보는 쪽과 팔의 위아래.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PuppetOptions } from './helpers/puppet.js';
import { LOOKS_OK } from './helpers/looks.js';
import { EXIT } from '../src/cli/main.js';
import { exists, run, stopped } from './helpers/run.js';

test('나7 보는 쪽: 두 발끝이 왼쪽이면 멈춰서 묻고, 왼쪽을 보는 시트라고 답하면 리깅하지 않고 시트와 기준 그림을 뒤집으라고 한다', async () => {
  // 왼쪽을 보는 시트와 왼쪽을 보는 기준 그림 (이 인형은 몸통과 팔의 좌우가 같아서, 다리와 머리와 기준 그림을 뒤집으면 통째로 뒤집은 것과 같다. 머리는 눈이 앞쪽으로 치우쳐 있다).
  const left: PuppetOptions = { mirror: ['leg_R', 'leg_L', 'head'] };
  const ask = await run(left, {}, 'puppet', { mirrored: true });
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.ok(stopped(ask).anatomy.items.some(i => i.code === 'FACING_UNSURE' && i.verdict === 'unknown'));
  assert.ok(!(await exists(join(ask.dir, 'candidates'))));
  const qs = JSON.parse(await readFile(join(ask.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean }> };
  assert.ok(qs.questions.some(x => x.id.startsWith('look_나7_sheet_') && x.blocking));
  const r = await run(left, {}, 'puppet', { mirrored: true }, undefined, { ...LOOKS_OK, '나7:sheet': 'problem' });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.ok(stopped(r).anatomy.items.some(i => i.code === 'FACING_LEFT' && i.verdict === 'fail'));
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
  assert.equal(stopped(r).fix_guide, null, '다시 그릴 파츠가 아니라 입력을 뒤집을 일이라 요청서는 없다');
  assert.ok(stopped(r).next.some(n => /둘 다 좌우로 뒤집/.test(n)));
  // 기준 그림은 오른쪽을 보는데 시트의 다리만 왼쪽을 보면: 기준 그림과 반대로 맞는 다리가 나온다.
  // 시트가 통째로 뒤집힌 것일 수 있으니, 보는 쪽을 답하기 전에는 다리를 다시 그리라는 요청서를 내지 않는다.
  const mixed = await run(left);
  assert.equal(mixed.code, EXIT.BLOCKED);
  assert.ok(stopped(mixed).anatomy.items.some(i => /^leg_/.test(i.part) && i.code === 'PART_MIRRORED'));
  assert.equal(stopped(mixed).fix_guide, null);
  assert.ok(stopped(mixed).next.some(n => /시트가 왼쪽을 보는 그림이면/.test(n)) && stopped(mixed).next.some(n => /look_나7_sheet_[0-9a-z]{8}/.test(n)));
});

test('나6 팔의 위아래: 위아래가 뒤바뀌어 보이는 팔은 멈춰서 묻고, 뒤바뀌었다고 답하면 리깅하지 않는다. 바르게 놓인 가는 팔은 묻지 않는다', async () => {
  const ask = await run({ upsideDownArm: true });
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.ok(stopped(ask).anatomy.items.some(i => i.code === 'ARM_ENDS_UNSURE' && i.part === 'arm_R' && i.verdict === 'unknown'));
  assert.ok(!(await exists(join(ask.dir, 'candidates'))));
  const bad = await run({ upsideDownArm: true }, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '나6:arm_R': 'problem' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(stopped(bad).anatomy.items.some(i => i.code === 'ARM_UPSIDE_DOWN' && i.part === 'arm_R' && i.verdict === 'fail'));
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.part === 'arm_R' && i.code === 'ARM_UPSIDE_DOWN'));
  assert.match(await readFile(join(bad.dir, stopped(bad).fix_guide!.file), 'utf8'), /위아래 방향/);
  const good = await run({ taperedArm: true });
  assert.notEqual(good.code, EXIT.BLOCKED);
  assert.notEqual(good.code, EXIT.NEEDS_INPUT);
  assert.ok(good.report!.anatomy.items.filter(i => i.check === 'arm_ends').every(i => i.verdict === 'pass'));
});
