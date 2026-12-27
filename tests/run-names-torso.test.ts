// run 명령: 몸통의 이름이 다른 파츠와 서로 바뀐 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SEEN } from './helpers/puppet.js';
import { EXIT } from '../src/cli/main.js';
import { run } from './helpers/run.js';
import { LOOKS_OK } from './helpers/looks.js';

test('가5 몸통 이름: 몸통과 뒷머리의 이름이 서로 바뀌어 기준 그림과 아주 다르면, 다른 답이 다 있어도 보고 답하기 전에는 합격이 아니다', async () => {
  const answers = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
  // 틀린 예: 3번(뒷머리)을 몸통, 4번(몸통)을 뒷머리라고 답했다. 고치기 전에는 합격(종료 0)이 나왔다.
  await writeFile(answers, JSON.stringify({ parts: { '3': 'torso', '4': 'hair_back' }, checks: SEEN }));
  // 몸통이 머리보다 위에서 찾아지므로, 이제 리깅하기 전에 "기준 그림에서 못 찾았다"고 먼저 멈춘다.
  // 가6 답은 그림 전체에 묶여 미리 넣어 둔 답(LOOKS_OK)이 그대로 맞으므로, 이 질문만 빼고 돌려 묻는 길을 본다.
  const { '가6:match': _match, ...looks } = LOOKS_OK;
  const first = await run({}, { answers }, 'puppet', {}, undefined, looks);
  assert.equal(first.code, EXIT.NEEDS_INPUT, JSON.stringify(first.out));
  assert.ok(first.out.anatomy!.some(i => i.code === 'REF_MATCH_UNSURE' && /3번 torso/.test(i.why)), JSON.stringify(first.out.anatomy));
  // 그 질문에 잘못 ok라고 답해도 합격은 아니다.
  const asked = (JSON.parse(await readFile(join(first.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered?: boolean }> }).questions.filter(q => !q.answered);
  assert.deepEqual(asked.map(q => q.id.split('_')[1]), ['가6']);
  await writeFile(answers, JSON.stringify({ parts: { '3': 'torso', '4': 'hair_back' }, checks: { ...SEEN, [asked[0].id]: 'ok' } }));
  const r = await run({}, { answers });
  assert.equal(r.code, EXIT.REVIEW);
  assert.ok(r.report!.candidates.every(c => !c.pass));
  assert.ok(r.report!.candidates[0].global.some(g => g.key === 'reference' && !g.pass && g.kind === 'fail'), JSON.stringify(r.report!.candidates[0].global));
  // 바르게 붙은 인형에는 묻지 않는다.
  const good = await run({});
  assert.ok(good.report!.candidates[0].global.every(g => g.key !== 'reference' || g.kind === 'info'));
});

test('가5 몸통 이름: 몸통과 팔의 이름이 서로 바뀌어도, 다리를 골반에 묶어 찾은 것에 가려지지 않고 보고 답하기 전에는 합격이 아니다', async () => {
  // 틀린 예: 4번(몸통)과 5번, 6번(팔)의 이름을 서로 바꿨다. 다리를 골반에 묶어 찾은 자리를 근거로 치면 닮음이 올라가 묻지 않는다.
  for (const arm of [{ id: '5', name: 'arm_R' }, { id: '6', name: 'arm_L' }]) {
    const answers = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
    await writeFile(answers, JSON.stringify({ parts: { '4': arm.name, [arm.id]: 'torso' }, checks: SEEN }));
    const r = await run({}, { answers });
    assert.notEqual(r.code, EXIT.OK, `몸통과 ${arm.name}을 바꿨는데 합격이 나왔다`);
    if (r.report?.candidates?.length) assert.ok(r.report.candidates[0].global.some(g => g.key === 'reference' && !g.pass && g.kind === 'fail'), JSON.stringify(r.report.candidates[0].global.filter(g => g.key === 'reference')));
  }
});
