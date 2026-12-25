// run 명령: 파츠 이름과 두 손의 크기를 묻는 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SEEN } from './helpers/puppet.js';
import { EXIT } from '../src/cli/main.js';
import { run } from './helpers/run.js';

test('가5 이름: 답하지 않은 이름이 있으면 --no-ask로 끝까지 가도 합격이 아니고, 빈 parts는 답이 아니다. 답하면 풀린다', async () => {
  const named = async (parts: Record<string, string>): ReturnType<typeof run> => {
    const answers = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
    await writeFile(answers, JSON.stringify({ parts, checks: { ...SEEN, place_prop_11: 'ok' } }));
    return run({ prop: true }, { answers });
  };
  // 틀린 예: 소품 이름을 하나도 답하지 않았다 (빈 parts, 빈 칸).
  const unanswered: Array<Record<string, string>> = [{}, { '11': '' }];
  for (const parts of unanswered) {
    const r = await named(parts);
    assert.equal(r.code, EXIT.REVIEW);
    assert.ok(r.report!.candidates.every(c => !c.pass));
    assert.ok(r.report!.problems.some(p => p.code === 'NAMES_UNSURE'));
  }
  const ok = await named({ '11': 'stick' });
  assert.ok(!ok.report!.problems.some(p => p.code === 'NAMES_UNSURE'));
  assert.ok(ok.report!.candidates[0].global.every(g => g.key !== 'names'));
});

test('가5 몸통 이름: 몸통과 뒷머리의 이름이 서로 바뀌어 기준 그림과 아주 다르면, 다른 답이 다 있어도 보고 답하기 전에는 합격이 아니다', async () => {
  const answers = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
  // 틀린 예: 3번(뒷머리)을 몸통, 4번(몸통)을 뒷머리라고 답했다. 고치기 전에는 합격(종료 0)이 나왔다.
  await writeFile(answers, JSON.stringify({ parts: { '3': 'torso', '4': 'hair_back' }, checks: SEEN }));
  // 몸통이 머리보다 위에서 찾아지므로, 이제 리깅하기 전에 "기준 그림에서 못 찾았다"고 먼저 멈춘다.
  const first = await run({}, { answers });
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

test('가9 두 손의 크기: 소매라서 손을 그려진 그대로 둘 때, 앞쪽 손만 1.3배이거나 0.77배면 묻고, 같으면 묻지 않는다', async () => {
  const hands = (r: Awaited<ReturnType<typeof run>>) => r.report!.candidates[0].global.find(g => g.key === 'hands');
  // 틀린 예: 한 손만 크게, 한 손만 작게 그린 시트. 앞머리가 따로라 기준 그림으로 배율을 재지 않는다.
  for (const sheetFrontHandScale of [1.3, 0.77]) {
    const bad = await run({ sleeves: true, sheetFrontHandScale });
    assert.ok(hands(bad) && !hands(bad)!.pass, `${sheetFrontHandScale}: ${JSON.stringify(bad.report!.candidates[0].global)}`);
    assert.ok(bad.report!.candidates.every(c => !c.pass));
  }
  assert.equal(hands(await run({ sleeves: true })), undefined);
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

