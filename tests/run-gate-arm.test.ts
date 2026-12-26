// run 명령: 리깅하기 전의 팔꿈치 검수.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LOOKS_OK } from './helpers/looks.js';
import { EXIT } from '../src/cli/main.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';

test('해부학 사전 검수: 팔꿈치가 거꾸로 꺾인 팔은 리깅하지 않고, 앞으로 굽은 팔은 통과한다', async () => {
  const bad = await run({ bentArm: 'backward' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(stopped(bad).anatomy.items.some(i => i.code === 'ARM_BENT_BACKWARD' && i.verdict === 'fail'));
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.code === 'ARM_BENT_BACKWARD'));
  const good = await run({ bentArm: 'forward' });
  assert.notEqual(good.code, EXIT.BLOCKED);
  assert.ok(good.report!.anatomy.items.filter(i => i.check === 'arm_bend').every(i => i.verdict === 'pass'));
});

test('나2 팔꿈치 경고: 10도에서 22도 사이로 젖혀진 팔은 리깅은 하되, 그림을 보고 답하기 전에는 어떤 안도 합격하지 못한다', async () => {
  const open = await run({ bentArm: 'slight_backward' });
  const item = open.report!.anatomy.items.find(i => i.check === 'arm_bend' && i.part === 'arm_R')!;
  assert.equal(item.code, 'ARM_BEND_REVIEW');
  assert.equal(item.verdict, 'unknown');
  assert.equal(open.code, EXIT.REVIEW, '안은 내지만 합격은 아니다');
  assert.ok(open.report!.candidates[0].checks.some(l => l.id === '나2' && l.grade === 'warn' && !l.pass), '판정 줄로도 남는다');
  assert.ok(await exists(join(open.dir, 'candidates', '1', 'rig.json')));
  assert.ok(open.report!.candidates.every(c => !c.pass));
  const metaOf = async (dir: string): Promise<{ anatomy?: string }> => (JSON.parse(await readFile(join(dir, 'candidates', '1', 'rig.json'), 'utf8')) as { meta: { anatomy?: string } }).meta;
  assert.notEqual((await metaOf(open.dir)).anatomy, 'pass', '경고가 열려 있는 리그에는 검수를 통과했다고 적지 않는다 (animate가 동작을 입히지 않는다)');
  assert.ok(open.report!.problems.some(p => p.code === 'REVIEW_NEEDED'));
  const qs = JSON.parse(await readFile(join(open.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; answered: boolean }> };
  const q = qs.questions.find(x => x.id.startsWith('look_나2_arm_R_'))!;
  assert.ok(q && !q.blocking && !q.answered, '경고는 리깅을 막지 않는 질문으로 나온다');
  // 그림을 보고 문제없다고 답하면 합격할 수 있다.
  const fine = await runSeen({ bentArm: 'slight_backward' }, {}, {}, undefined, {}, { ...LOOKS_OK, '나2:arm_R': 'ok' });
  assert.equal(fine.code, EXIT.OK);
  assert.ok(!fine.report!.problems.some(p => p.code === 'REVIEW_NEEDED'));
  assert.equal((await metaOf(fine.dir)).anatomy, 'pass');
  const fineQs = JSON.parse(await readFile(join(fine.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered: boolean; answer?: string }> };
  assert.ok(fineQs.questions.some(x => x.id.startsWith('look_나2_arm_R_') && x.answered && x.answer === 'ok'), '답한 질문도 결과에 남는다');
  // 거꾸로 꺾인 것이 맞다고 답하면 리깅하지 않고 그 팔을 다시 받으라고 한다.
  const bad = await run({ bentArm: 'slight_backward' }, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '나2:arm_R': 'problem' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.part === 'arm_R' && i.code === 'ARM_BENT_BACKWARD'));
});
