// run 명령: 리깅하기 전의 검수에서 그림을 보고 한 답 (묻지 않는 시트, 좌우 방향, 이름 바꾸기).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LOOKS_OK } from './helpers/looks.js';
import { EXIT } from '../src/cli/main.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';

test('해부학 사전 검수: 윤곽이 대칭인 손과 곧은 팔은 묻지 않고 통과한다', async () => {
  const r = await runSeen({});
  assert.equal(r.code, EXIT.OK);
  assert.equal(r.report!.anatomy.verdict, 'pass');
  assert.ok(r.report!.anatomy.items.some(i => i.check === 'hand_side' && i.verdict === 'pass'));
  assert.ok(r.report!.anatomy.items.some(i => i.check === 'arm_bend' && i.verdict === 'pass'));
  assert.ok(await exists(join(r.dir, 'anatomy.json')));
});

test('나5 좌우 방향 묻기: 기준 그림으로 가리지 못한 파츠는 답 없이는 리깅하지 않고 (--no-ask로도 못 건너뛴다), 뒤집혔다고 답하면 그 파츠를 다시 받으라고 한다', async () => {
  const ask = await run({}, {}, 'puppet', {}, undefined, false);
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.equal(ask.out.reason, 'ANATOMY_CHECK_NEEDED');
  assert.ok(!(await exists(join(ask.dir, 'candidates'))));
  const open = stopped(ask).anatomy.items.filter(i => i.code === 'DIRECTION_UNSURE');
  assert.deepEqual(open.map(i => i.part).sort(), ['arm_L', 'arm_R', 'hair_front', 'torso'], '무늬 없는 곧은 팔과, 좌우가 거의 같은 몸통과 앞머리를 묻는다');
  // 나15: 손 인식 모델을 끄고 돌리면 손목을 맞는 끝에서 찾았는지 견줄 것이 없어, 두 손 모두 묻는다 (재지 못한 것을 통과로 치지 않는다).
  assert.deepEqual(stopped(ask).anatomy.items.filter(i => i.code === 'HAND_WRIST_UNSURE').map(i => i.part).sort(), ['hand_L', 'hand_R']);
  const askQs = JSON.parse(await readFile(join(ask.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; show?: string }> };
  const wristQs = askQs.questions.filter(x => /^look_나15_hand_\d+_[0-9a-z]{8}$/.test(x.id));
  assert.ok(wristQs.length === 2 && wristQs.every(x => x.blocking && x.show === 'debug/hands.webp'));
  // 좌우가 거의 같은 그림(이 인형의 몸통, 앞머리)도 말없이 통과시키지 않고 묻는다.
  // 머리는 눈과 입이 앞쪽으로 조금 치우쳐 있어서, 기준 그림과 견줘 바른 방향이라고 가려진다.
  assert.equal(stopped(ask).anatomy.items.find(i => i.check === 'direction' && i.part === 'head')?.verdict, 'pass');
  for (const part of ['torso', 'hair_front']) assert.equal(stopped(ask).anatomy.items.find(i => i.check === 'direction' && i.part === part)?.code, 'DIRECTION_UNSURE', part);
  assert.ok(!stopped(ask).anatomy.items.some(i => i.check === 'direction' && /^leg_/.test(i.part) && i.verdict !== 'pass'), '발끝이 또렷이 오른쪽인 다리는 묻지 않는다');
  assert.ok(stopped(ask).next.some(n => /ok\(문제없음\), problem\(문제 있음\), unsure\(모름\)/.test(n)));
  assert.match(await readFile(join(ask.dir, 'REPORT.md'), 'utf8'), /look_나5_arm_R_[0-9a-z]{8}/);
  const bad = await run({}, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '나5:arm_R': 'problem' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(stopped(bad).anatomy.items.some(i => i.part === 'arm_R' && i.code === 'PART_MIRRORED' && i.verdict === 'fail'));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.part === 'arm_R' && i.code === 'PART_MIRRORED'));
});

test('눈으로 본 답과 이름 바꾸기: 답한 뒤 parts에서 두 팔의 이름을 서로 바꾸면, 보지 않은 조각이 옛 답으로 통과하지 않고 다시 묻는다', async () => {
  // 답 없이 돌려 질문을 받는다.
  const a = await run({}, {}, 'puppet', {}, undefined, false);
  assert.equal(a.code, EXIT.NEEDS_INPUT);
  const tpl = JSON.parse(await readFile(join(a.dir, 'answers.template.json'), 'utf8')) as { checks: Record<string, string> };
  const pj = JSON.parse(await readFile(join(a.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> };
  const armKeys = Object.keys(tpl.checks).filter(k => /^look_나5_arm_[RL]_/.test(k));
  assert.equal(armKeys.length, 2);
  // 틀린 예: 모든 질문에 ok라고 답한 뒤, 두 팔의 이름만 서로 바꿔 다시 돌린다. 이제 arm_R은 본 적 없는 조각이다.
  const checks = Object.fromEntries(Object.keys(tpl.checks).filter(k => k.startsWith('look_')).map(k => [k, 'ok']));
  const swapped = Object.fromEntries(pj.parts.map(p => [String(p.id), p.name === 'arm_R' ? 'arm_L' : p.name === 'arm_L' ? 'arm_R' : p.name]));
  const answers = join(a.dir, 'swapped.json');
  await writeFile(answers, JSON.stringify({ parts: swapped, checks: { ...checks, hair: 'ok', view: 'ok' } }));
  const c = await run({}, { answers }, 'puppet', {}, undefined, false);
  assert.equal(c.code, EXIT.NEEDS_INPUT, '옛 답으로 지나가면 안 된다');
  const q = JSON.parse(await readFile(join(c.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered?: boolean; blocking: boolean }> };
  const again = q.questions.filter(x => /^look_나5_arm_[RL]_/.test(x.id));
  assert.equal(again.length, 2);
  assert.ok(again.every(x => !armKeys.includes(x.id) && !x.answered && x.blocking), '두 팔의 질문 이름이 달라져 다시 묻는다');
  // 손목 질문은 처음부터 조각 번호로 물어서, 이름을 바꾸지 않은 손의 답은 그대로 쓰인다.
  assert.deepEqual((c.out.anatomy ?? []).map(i => i.code), ['DIRECTION_UNSURE', 'DIRECTION_UNSURE']);
});
