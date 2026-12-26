// run 명령: 파츠 이름을 묻는 것과 첫 실행의 알림.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SEEN } from './helpers/puppet.js';
import { EXIT } from '../src/cli/main.js';
import { run, exists } from './helpers/run.js';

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

test('첫 실행: 이름을 묻느라 멈춰도 그림만으로 본 사전 검수의 불합격을 같이 알린다. 맞는 그림에는 불합격이 없다', async () => {
  // 틀린 예: 소품 이름도 모르고, 앞쪽 팔이 등 쪽으로 꺾여 있다. 전에는 이름을 답한 두 번째 실행에서야 팔 문제를 알렸다.
  const bad = await run({ prop: true, bentArm: 'backward' }, { noAsk: false }, 'puppet', {}, undefined, false);
  assert.equal(bad.code, EXIT.NEEDS_INPUT); assert.equal(bad.out.reason, 'PROP_UNNAMED');
  assert.deepEqual(bad.out.anatomy?.map(i => `${i.part}:${i.code}`), ['arm_R:ARM_BENT_BACKWARD'], JSON.stringify(bad.out));
  assert.match(bad.out.message!, /arm_R|앞쪽 팔/); assert.match(bad.out.message!, /다시 받/);
  const saved = JSON.parse(await readFile(join(bad.dir, 'anatomy.json'), 'utf8')) as { verdict: string; stage: string };
  assert.equal(saved.verdict, 'fail'); assert.equal(saved.stage, 'before_names');
  // 맞는 예: 같은 소품, 곧은 팔. 이름만 묻는다.
  const good = await run({ prop: true }, { noAsk: false }, 'puppet', {}, undefined, false);
  assert.equal(good.out.reason, 'PROP_UNNAMED'); assert.deepEqual(good.out.anatomy, []);
});

test('첫 실행: 모델이 못 가린 손은 이름 질문과 함께 알려서, 사용자에게 한 번에 물을 수 있다', async () => {
  const r = await run({ prop: true, thumbs: true }, { noAsk: false }, 'puppet', {}, undefined, false);
  assert.equal(r.out.reason, 'PROP_UNNAMED');
  assert.deepEqual(r.out.anatomy?.map(i => i.code), ['HAND_SIDE_UNKNOWN', 'HAND_SIDE_UNKNOWN'], JSON.stringify(r.out.anatomy));
  assert.match(r.out.message!, /--human-hand/);
  assert.ok((r.out as { show?: string[] }).show!.some(f => /hands\.webp$/.test(f)));
});

test('첫 실행: 이름이 틀렸을 수 있는 파츠의 불합격은 이름부터 확인하라고 적는다', async () => {
  // 뒤쪽 손이 빠진 시트. 이름 질문(PART_MISSING)에서 멈추고, 빠진 손은 사전 검수 줄로 두 번 말하지 않는다.
  const r = await run({ omit: ['hand_L'], bentArm: 'backward' }, { noAsk: false }, 'puppet', {}, undefined, false);
  assert.equal(r.out.reason, 'PART_MISSING');
  assert.deepEqual(r.out.anatomy?.map(i => i.code), ['ARM_BENT_BACKWARD']);
  assert.match(r.out.message!, /이름이 바뀌면/);
});

test('가5 몸통 이름: 뒷머리를 몸통이라고 부르고 진짜 몸통을 소품으로 두면, 리깅하지 않고 몸통이 어느 조각인지 묻는다', async () => {
  // 조각 번호를 알아낸다 (기준 그림 없이 돌리면 이름만 붙이고 바로 멈춘다).
  const first = await run({}, {}, 'puppet', null);
  const pj = JSON.parse(await readFile(join(first.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> };
  const hairId = pj.parts.find(p => p.name === 'hair_back')!.id;
  // 틀린 이름: 뒷머리 조각에 torso, 진짜 몸통(더 넓은 조각)에는 소품 이름.
  const wrong = Object.fromEntries(pj.parts.map(p => [String(p.id), p.name === 'torso' ? 'cape' : p.name === 'hair_back' ? 'torso' : p.name]));
  const answers = join(first.dir, 'names.json');
  await writeFile(answers, JSON.stringify({ parts: wrong, checks: { hair: 'ok', view: 'ok' } }));
  const r = await run({}, { answers });
  assert.equal(r.code, EXIT.NEEDS_INPUT, '--no-ask로도 건너뛰지 못한다');
  assert.equal(r.out.reason, 'ANATOMY_CHECK_NEEDED');
  assert.deepEqual(r.out.anatomy?.map(i => [i.part, i.id, i.code]), [['torso', hairId, 'TORSO_NAME_UNSURE']]);
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '답을 받기 전에는 리깅하지 않는다');
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; show?: string }> };
  const tq = q.questions.find(x => x.id.startsWith(`look_가5_torso_${hairId}_`))!;
  assert.ok(tq.blocking && tq.show === 'debug/numbered.webp');
  // 몸통이 아니라고 답하면 막되, 그림을 다시 받으라는 요청서가 아니라 이름을 고치라는 안내가 나온다.
  await writeFile(answers, JSON.stringify({ parts: wrong, checks: { hair: 'ok', view: 'ok', [tq.id]: 'problem' } }));
  const no = await run({}, { answers });
  assert.equal(no.code, EXIT.BLOCKED);
  assert.equal(no.report!.fix_guide, null);
  assert.ok(no.report!.next.some(n => /parts에서 진짜 몸통 조각의 번호에 torso라고 적고/.test(n)));
});
