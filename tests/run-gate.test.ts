// run 명령: 리깅하기 전의 손 검수 (엄지가 있는 손의 답).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { exists, run, stopped } from './helpers/run.js';

test('해부학 사전 검수: 엄지가 있는 손은 답이 없으면 리깅하지 않고 멈춘다 (--no-ask로도 못 건너뛴다)', async () => {
  const r = await run({ thumbs: true });
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.equal(stopped(r).status, 'needs_input');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '리깅 결과가 있으면 안 된다');
  const hands = stopped(r).parts.filter(p => p.role === 'hand');
  assert.equal(hands.length, 2);
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; show: string; blocking: boolean; options?: string[] }> };
  for (const h of hands) for (const k of ['surface', 'thumb_drawn', 'fingers', 'is']) {
    const hq = q.questions.find(x => x.id === `hand_${h.id}_${k}`);
    assert.ok(hq, `hand_${h.id}_${k}`);
    assert.equal(hq!.show, 'debug/hands.webp');
    assert.equal(hq!.blocking, true);
  }
  assert.ok(await exists(join(r.dir, 'debug', 'hands.webp')));
  assert.ok(stopped(r).anatomy.items.filter(i => i.code === 'HAND_SIDE_UNKNOWN').length === 2);
});

test('해부학 사전 검수: 두 손이 모두 왼손이면 리깅하지 않고 앞쪽 팔의 손을 다시 받으라고 한다', async () => {
  const first = await run({ thumbs: true });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks: Record<string, string> = { hair: 'ok', view: 'ok' };
  for (const h of hands) { checks[`hand_${h.id}_surface`] = 'palm'; checks[`hand_${h.id}_thumb_drawn`] = 'right'; checks[`hand_${h.id}_fingers`] = 'down'; checks[`hand_${h.id}_is`] = 'left'; }
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.equal(stopped(r).status, 'blocked');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '손이 틀린 채로 리깅하면 안 된다');
  const items = stopped(r).fix_guide?.items ?? [];
  assert.equal(items.filter(i => i.code === 'HAND_WRONG_SIDE').length, 1);
  assert.equal(items.find(i => i.code === 'HAND_WRONG_SIDE')!.part, 'hand_R');
  const md = await readFile(join(r.dir, stopped(r).fix_guide!.file), 'utf8');
  assert.match(md, /오른손으로 다시 그려/);
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'hand_R.png')));
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'hand_R_표시.png')));
  assert.match(md, /첨부 그림: [^\n]*hand_R_표시\.png/); assert.match(md, /!\[hand_R 표시\]/); assert.match(md, /빨간 곳은 지금 한쪽에만 튀어나온 곳/);
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /리깅하지 않음/);
});

test('해부학 사전 검수: 손 답이 서로 맞지 않으면 다시 묻는다', async () => {
  const first = await run({ thumbs: true });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks: Record<string, string> = {};
  // 손바닥·엄지 왼쪽·손가락 아래면 오른손인데, 왼손이라고 답한 경우.
  for (const h of hands) { checks[`hand_${h.id}_surface`] = 'palm'; checks[`hand_${h.id}_thumb_drawn`] = 'left'; checks[`hand_${h.id}_fingers`] = 'down'; checks[`hand_${h.id}_is`] = 'left'; }
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  const conflict = stopped(r).anatomy.items.find(i => i.code === 'HAND_ANSWER_CONFLICT');
  assert.ok(conflict);
  assert.doesNotMatch(conflict!.why, /맞바꿔/, '맞바꿈 대안을 안내하지 않는다');
});

test('해부학 사전 검수: 손 답에 ok 같은 쓸 수 없는 값이 있으면 유효한 값을 알려준다', async () => {
  const first = await run({ thumbs: true });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks: Record<string, string> = {};
  for (const h of hands) checks[`hand_${h.id}_is`] = 'ok';
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  const item = stopped(r).anatomy.items.find(i => i.code === 'HAND_SIDE_UNKNOWN');
  assert.ok(item);
  assert.match(item!.why, /right\|left\|unsure/, '유효한 값을 알려준다');
});

test('해부학 사전 검수: 두 손이 서로 반대쪽 손이면 맞바꾸지 않고 불합격이다', async () => {
  const first = await run({ thumbs: true });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks: Record<string, string> = { hair: 'ok', view: 'ok' };
  for (const h of hands) checks[`hand_${h.id}_is`] = h.name === 'hand_R' ? 'left' : 'right';
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers, humanHands: Object.fromEntries(hands.map(h => [h.id, h.name === 'hand_R' ? 'left' as const : 'right' as const])) });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.equal(stopped(r).anatomy.hands_swapped, false);
  assert.equal(stopped(r).anatomy.items.filter(i => i.code === 'HAND_WRONG_SIDE').length, 2);
});
