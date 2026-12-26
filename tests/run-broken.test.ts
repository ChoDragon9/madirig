// run 명령: 망가뜨린 입력.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { exists, run, runSeen } from './helpers/run.js';

test('망가뜨린 입력: 손목 폭을 줄이면 윤곽선의 턱을 보고 답하게 하고, 문제라고 답하면 불합격과 수정 가이드를 낸다', async () => {
  const first = await runSeen({ thinWrist: true }), step = first.report!.candidates[0].checks.find(l => l.id === '다4' && l.where === '앞쪽 손목')!;
  // 폭 차이는 알림이고, 폭이 달라서 생긴 턱(다4)은 맞는 그림에도 있어서 보고 정하게 한다. 답하기 전에는 합격이 아니다.
  assert.equal(first.code, EXIT.REVIEW); assert.equal(step.grade, 'warn'); assert.equal(step.pass, false); assert.match(step.text, /폭이 달라서/);
  const r = await runSeen({ thinWrist: true }, {}, {}, undefined, Object.fromEntries(first.report!.candidates.flatMap(c => c.checks).filter(l => l.look).map(l => [l.look!.id, 'problem'])));
  assert.equal(r.code, EXIT.BELOW); assert.ok(r.report!.candidates.every(c => c.verdict !== 'fail' || c.score < 50), '불합격인 안의 점수는 50점 아래'); assert.ok(first.report!.candidates[0].score >= 50); assert.ok(r.report!.next.length > 0);
  assert.ok(r.report!.problems.some(p => p.code === 'CONTOUR_STEP' && p.kind === 'parts'));
  assert.ok(r.report!.candidates[0].checks.some(l => l.id === '다5' && l.where === '앞쪽 손목' && l.grade === 'info' && !l.pass), '까닭은 폭 차이로 적힌다');
  assert.ok(r.report!.fix_guide);
  assert.ok(r.report!.fix_guide.items.some(i => i.part === 'hand_R' && i.code.includes('CONTOUR_STEP')));
  const md = await readFile(join(r.dir, r.report!.fix_guide.file), 'utf8');
  assert.match(md, /```text/);
  assert.match(md, /저장 이름: `hand_R\.png`/);
  assert.ok(await exists(join(r.dir, r.report!.fix_guide.zip)));
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'hand_R.png')));
});

test('망가뜨린 입력: 팔 위쪽 끝을 자르면 합격하지 못하고 그 팔을 다시 받으라고 한다', async () => {
  // 짧아진 팔은 좌우 길이 차(나11)로 드러난다. 그 기준에는 출처가 없어 불합격이 아니라 경고다: 보고 답하기 전에는 합격이 아니다.
  const r = await runSeen({ cutArmTop: true });
  assert.equal(r.code, EXIT.REVIEW);
  assert.ok(r.report!.candidates[0].checks.some(l => l.id === '나11' && l.grade === 'warn' && !l.pass));
  // 몸 비율 검사(나10~나14)는 모두 임시 기준이라고 적혀 나온다.
  for (const [id, grade] of [['나10', 'warn'], ['나11', 'warn'], ['나12', 'info'], ['나13', 'warn'], ['나14', 'info']]) {
    const l = r.report!.candidates[0].checks.find(c => c.id === id);
    assert.ok(l && l.grade === grade && l.provisional, `${id}: ${JSON.stringify(l)}`);
  }
  assert.ok(r.report!.candidates.every(c => !c.pass));
  assert.ok(r.report!.fix_guide, '수정 가이드가 있어야 한다');
  assert.ok(r.report!.fix_guide.items.some(i => i.part === 'arm_R'));
});

test('망가뜨린 입력: 손 살색이 다르면 색 문제를 잡는다', async () => {
  // 톤이 다른 손은 계산만으로는 손인지 확신하지 못한다. 비서가 이름을 답해 준 상황을 만든다.
  const first = await run({ offColorHand: true });
  const guess = JSON.parse(await readFile(join(first.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string> };
  const answers = join(first.dir, 'answers.json');
  const parts: Record<string, string> = {};
  for (const [id, name] of Object.entries(guess.parts)) parts[id] = /^prop_/.test(name) ? 'hand_R' : name === 'hand_R' ? 'hand_L' : name;
  await writeFile(answers, JSON.stringify({ parts }));
  const r = await run({ offColorHand: true }, { answers });
  assert.ok(r.report!.problems.some(p => p.code === 'COLOR_MISMATCH'), JSON.stringify(r.report!.problems.map(p => p.code)));
  assert.ok(r.report!.fix_guide?.items.some(i => i.code.includes('COLOR_MISMATCH')));
});
