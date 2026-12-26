// 답이 지금 그림에 묶이는지: 옮긴 자리(nudge).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXIT } from '../src/cli/main.js';
import type { Answers } from '../src/cli/report.js';
import { json, seen, Again, again } from './helpers/answers.js';

test('옮긴 자리: nudge로 머리카락을 엉뚱한 곳에 옮기면, 옮긴 자리를 보고 답하기 전에는 합격이 아니다', async () => {
  const ok = await seen(), base = await json<Answers>(ok.answers!); assert.equal(ok.code, EXIT.OK);
  const go = (nudge: Answers['nudge'], checks: Record<string, string> = {}): Promise<Again> => again(ok.sheet, ok.refPath!, { ...base, nudge, checks: { ...base.checks, ...checks } });
  {
    const part = 'hair_front', far = await go({ [part]: { dx: 120, dy: 90 } });
    assert.equal(far.code, EXIT.REVIEW, `${part}: 틀린 자리가 묻지 않고 합격했다`);
    const q = far.qs.filter(x => far.open.includes(x.id) && x.id.startsWith(`place_${part}`));
    assert.equal(q.length, 1, far.open.join()); assert.equal(q[0].show, 'candidates/1/poses.webp'); assert.match(q[0].ask, /120/);
    assert.ok(far.report.problems.some(p => p.code === 'EYE_CHECK_PENDING'));
    // 본 것은 그 자리다: 괜찮다고 하면 합격, 틀렸다고 하면 불합격, 답한 뒤 값을 또 바꾸면 다시 묻는다.
    assert.equal((await go({ [part]: { dx: 120, dy: 90 } }, { [q[0].id]: 'ok' })).code, EXIT.OK);
    assert.equal((await go({ [part]: { dx: 120, dy: 90 } }, { [q[0].id]: 'wrong' })).code, EXIT.BELOW);
    assert.equal((await go({ [part]: { dx: 121, dy: 90 } }, { [q[0].id]: 'ok' })).code, EXIT.REVIEW);
  }
  // 맞는 예: 옮기지 않는 값(0, 0, 1배)과 빈 칸은 아무것도 바꾸지 않는다. 이미 한 답이 그대로 쓰인다.
  assert.equal((await go({ hair_front: { dx: 0, dy: 0, scale: 1 }, hair_back: {} })).code, EXIT.OK);
});
