// run 명령: 두 손의 크기를 묻는 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from './helpers/run.js';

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
