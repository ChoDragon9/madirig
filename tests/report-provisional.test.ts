// 임시 점수 표시: 눈 확인 답이 남으면 provisional, 다 오면 확정.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { run, runSeen } from './helpers/run.js';

test('답이 남으면 임시, 다 오면 확정으로 표시된다', async () => {
  const first = await runSeen({ prop: true });
  assert.ok(first.report && first.answers, '보고서와 답 파일이 있어야 한다');
  assert.equal(first.report!.score_provisional, true, '남은 눈 확인이 있으면 임시여야 한다');
  assert.ok(first.report!.pending_questions > 0, `남은 질문 수 ${first.report!.pending_questions}`);
  assert.match(first.report!.verdict, /점수는 임시예요/);
  assert.equal(first.report!.candidates[0].score_provisional, true);
  // 남은 눈 확인 질문에 모두 ok로 답하고 같은 폴더에 다시 돌린다.
  const qs = JSON.parse(await readFile(join(first.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered: boolean }> };
  const ans = JSON.parse(await readFile(first.answers!, 'utf8')) as { checks: Record<string, string> };
  for (const q of qs.questions) if (!q.answered && q.id.startsWith('look_')) ans.checks[q.id] = 'ok';
  await writeFile(first.answers!, JSON.stringify(ans));
  const r = await run({ prop: true }, { answers: first.answers }, 'puppet', {}, first.dir, false);
  assert.ok(r.report, '보고서가 있어야 한다');
  assert.equal(r.report!.pending_questions, 0, JSON.stringify(r.report!.eye));
  assert.equal(r.report!.score_provisional, false);
  assert.doesNotMatch(r.report!.verdict, /점수는 임시예요/);
});
