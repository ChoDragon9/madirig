// run 명령: 있어야 할 부위와 더 있는 부위.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { exists, run, stopped } from './helpers/run.js';

test('가4 있어야 할 부위: 손이 하나 없는 시트는 반대쪽 그림을 베껴 쓰지 않고 리깅을 막는다. 묻게 하면 답 틀에 적을 자리가 나온다', async () => {
  // 틀린 예: 손을 한 장만 그린 시트. --no-ask로 돌려도 리깅하지 않는다.
  const bad = await run({ omit: ['hand_L'] });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.equal(bad.out.reason, 'PARTS_INCOMPLETE');
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.deepEqual(stopped(bad).anatomy.items.filter(i => i.verdict === 'fail').map(i => `${i.part}:${i.code}`), ['hand_L:PART_MISSING']);
  assert.ok(stopped(bad).next.some(n => /absent/.test(n) && /same_as/.test(n)));
  assert.match(await readFile(join(bad.dir, 'REPORT.md'), 'utf8'), /있어야 할 부위/);
  // 멈춰도 답 틀은 남긴다: 이름을 고치거나 없는 까닭을 적을 자리가 있어야 한다.
  assert.deepEqual((JSON.parse(await readFile(join(bad.dir, 'answers.template.json'), 'utf8')) as { absent?: Record<string, string> }).absent, { hand_L: '' });
  // 묻게 하면 이름 질문에서 멈추고, 답 틀에 없는 까닭을 적을 자리가 있다.
  const ask = await run({ omit: ['hand_L'] }, { noAsk: false });
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.equal(ask.out.reason, 'PART_MISSING');
  const tpl = JSON.parse(await readFile(join(ask.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string>; absent?: Record<string, string> };
  assert.deepEqual(tpl.absent, { hand_L: '' });
  // 이름만 확인해 주고 없는 까닭을 비워 두면 여전히 리깅하지 않는다.
  const answers = join(ask.dir, 'answers.json');
  await writeFile(answers, JSON.stringify(tpl));
  assert.equal((await run({ omit: ['hand_L'] }, { answers, noAsk: false })).code, EXIT.BLOCKED);
  // 같은 이름을 두 조각에 붙인 답도 막는다 (왼손만 두 장).
  const full = await run({}, { noAsk: false }, 'puppet', null);
  const parts = (JSON.parse(await readFile(join(full.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> }).parts;
  const twice = join(full.dir, 'twice.json');
  await writeFile(twice, JSON.stringify({ parts: Object.fromEntries(parts.map(p => [p.id, p.name === 'hand_R' ? 'hand_L' : p.name])) }));
  const dup = await run({}, { answers: twice });
  assert.equal(dup.code, EXIT.BLOCKED);
  assert.deepEqual(stopped(dup).anatomy.items.filter(i => i.verdict === 'fail').map(i => `${i.part}:${i.code}`).sort(), ['hand_L:PART_DUPLICATE', 'hand_R:PART_MISSING']);
});

test('가4 있어야 할 부위: 먼 팔과 손이 가려 없다고 까닭을 적어 두면 그 팔 없이 끝까지 가고, 까닭이 보고서에 나온다', async () => {
  const first = await run({ omit: ['arm_L', 'hand_L'] }, { noAsk: false });
  assert.equal(first.code, EXIT.NEEDS_INPUT);
  const tpl = JSON.parse(await readFile(join(first.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string>; absent: Record<string, string> };
  assert.deepEqual(Object.keys(tpl.absent).sort(), ['arm_L', 'hand_L']);
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ parts: tpl.parts, absent: { arm_L: '망토에 가림', hand_L: '망토에 가림' }, checks: { hair: 'ok', view: 'ok' } }));
  const r = await run({ omit: ['arm_L', 'hand_L'] }, { answers });
  assert.notEqual(r.code, EXIT.BLOCKED);
  assert.notEqual(r.code, EXIT.NEEDS_INPUT);
  assert.notEqual(r.code, EXIT.ERROR);
  const items = r.report!.anatomy.items.filter(i => i.check === 'roster');
  assert.ok(items.every(i => i.verdict === 'pass'));
  assert.match(items.find(i => i.part === 'arm_L')!.why, /망토에 가림/);
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /망토에 가림/);
  // 리그에 뒤쪽 팔과 손이 없다 (앞쪽 팔의 그림을 베껴 넣지 않았다).
  const rig = JSON.parse(await readFile(join(r.dir, 'candidates', '1', 'rig.json'), 'utf8')) as { parts: Array<{ name: string }> };
  assert.ok(rig.parts.some(p => p.name === 'arm_R') && !rig.parts.some(p => p.name === 'arm_L' || p.name === 'hand_L'), rig.parts.map(p => p.name).join());
});

test('가4 더 있는 부위: 팔이 셋인 시트는 아무 말 없이 리깅하지 않고, 남는 조각이 팔인지 묻는다 (--no-ask로도 못 건너뛴다)', async () => {
  const r = await run({ extraArm: true });
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.equal(r.out.reason, 'ANATOMY_CHECK_NEEDED');
  const extra = (r.out.anatomy ?? []).filter(i => i.code === 'PART_EXTRA_UNSURE');
  assert.equal(extra.length, 1);
  assert.match(extra[0].why, /arm_[RL]와 모양과 크기가 닮았어요/);
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '답을 받기 전에는 리깅하지 않는다');
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean }> };
  const eq = q.questions.find(x => x.id.startsWith(`look_가4_extra_${extra[0].id}_`))!;
  assert.ok(eq.blocking);
  // 하나 더 그려진 팔이라고 답하면 막는다 (종료 4).
  const answers = join(r.dir, 'extra.json');
  await writeFile(answers, JSON.stringify({ checks: { [eq.id]: 'problem' } }));
  const bad = await run({ extraArm: true }, { answers });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(bad.report!.anatomy.items.some(i => i.code === 'PART_EXTRA'));
});
