// 같은 시트를 절반이나 두 배 크기로 넣어도 run의 결과가 같아야 한다 (검사 기준표 3장 5번, 목적 검수 7번).
// 정답을 몰라도 되는 시험이다: 크기만 다른 두 입력의 결과를 서로 견준다. 값으로 보는 시험은 size.test.ts에 있다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from './helpers/run.js';

test('크기: 좌우가 뒤집힌 몸통은 크기와 상관없이 같은 까닭으로 리깅하지 않는다', async () => {
  const got: unknown[] = [];
  for (const size of [512, 2048]) {
    const r = await run({ marks: true, mirror: ['torso'], shrinkTo: size });
    got.push({ code: r.code, reason: r.out.reason, bad: r.out.anatomy?.map(i => `${i.part} ${i.code}`) });
  }
  assert.deepEqual(got[0], got[1]);
  assert.deepEqual(got[0], { code: 4, reason: 'ANATOMY_FAILED', bad: ['torso PART_MIRRORED'] });
});
