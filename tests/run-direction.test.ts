// run 명령: 파츠와 기준 그림이 보는 방향.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PuppetOptions } from './helpers/puppet.js';
import { EXIT } from '../src/cli/main.js';
import { exists, run, stopped } from './helpers/run.js';

test('방향 검수: 기준 그림이 시트와 반대쪽을 보면 파츠를 다시 그리라고 하지 않고, 그림을 뒤집으라고 한다', async () => {
  const r = await run({ marks: true }, {}, 'puppet', { mirrored: true });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
  const bad = stopped(r).anatomy.items.filter(i => i.verdict === 'fail');
  assert.deepEqual(bad.map(i => i.code), ['REF_FACING_MISMATCH']);
  assert.ok(!stopped(r).anatomy.items.some(i => i.code === 'PART_MIRRORED'), '파츠가 뒤집혔다고 하면 안 된다');
  assert.equal(stopped(r).fix_guide, null, '다시 그릴 파츠가 없으니 요청서도 없다');
  assert.ok(!(await exists(join(r.dir, 'fix-guide'))));
  assert.ok(stopped(r).next.some(n => /서로 반대쪽/.test(n) && /좌우로 뒤집어/.test(n)));
});

test('방향 검수: 몸통을 좌우로 뒤집어 그린 시트는 리깅하지 않고 그 파츠를 다시 받으라고 한다', async () => {
  const r = await run({ marks: true, mirror: ['torso'] });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.equal(stopped(r).status, 'blocked');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '뒤집힌 파츠로 리깅하면 안 된다');
  const it = stopped(r).anatomy.items.find(i => i.code === 'PART_MIRRORED')!;
  assert.equal(it.part, 'torso');
  assert.equal(it.check, 'direction');
  assert.equal(it.verdict, 'fail');
  const items = stopped(r).fix_guide?.items ?? [];
  assert.ok(items.some(i => i.part === 'torso' && i.code === 'PART_MIRRORED'));
  const md = await readFile(join(r.dir, stopped(r).fix_guide!.file), 'utf8');
  assert.match(md, /좌우 방향/);
  assert.match(md, /저장 이름: `torso\.png`/);
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'torso.png')));
  assert.ok(await exists(join(r.dir, 'debug', 'reference.webp')), '기준 그림에서 찾은 자리를 보는 그림이 있어야 한다');
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /리깅하지 않음/);
});

test('나9 발끝 예외: 맞춤만 뒤집혔다고 나온 다리를 그림을 보고 답해도, 팔다리의 앞뒤(나9)는 그대로 묻는다', async () => {
  // 틀린 예: 두 팔의 자리를 바꾼 시트. 기준 그림은 뒤쪽 다리만 뒤집어, 발끝과 맞춤이 어긋나게 해요.
  const opts: PuppetOptions = { redFarArm: true, swapArms: true };
  const first = await run(opts, {}, 'puppet', { mirror: ['leg_L'] }, undefined, false);
  const items = (r: typeof first) => stopped(r).anatomy.items;
  assert.equal(items(first).find(i => i.check === 'direction' && i.part === 'leg_L')!.code, 'DIRECTION_UNSURE');
  assert.ok(items(first).some(i => i.check === 'limb_order'), '첫 멈춤에서 나9도 잰다');
  const q = JSON.parse(await readFile(join(first.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string }> };
  const answers = join(first.dir, 'leg.json');
  await writeFile(answers, JSON.stringify({ checks: { [q.questions.find(x => x.id.startsWith('look_나5_leg_L_'))!.id]: 'ok' } }));
  const again = await run(opts, { answers }, 'puppet', { mirror: ['leg_L'] }, undefined, false);
  const report = JSON.parse(await readFile(join(again.dir, 'anatomy.json'), 'utf8')) as { items: Array<{ check: string; code?: string; verdict: string }> };
  assert.ok(report.items.some(i => i.check === 'limb_order' && i.verdict !== 'pass'), '다리에 답해도 나9는 남는다');
});
