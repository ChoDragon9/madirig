// run 명령: 손 한 장을 같이 쓰거나 손을 따로 그리지 않은 시트의 사용자 확인.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';

/** 멈추지 않고 리깅까지 갔는지 (합격인지는 따지지 않는다). */
const rigged = (code: number): boolean => !([EXIT.NEEDS_INPUT, EXIT.BLOCKED, EXIT.ERROR] as number[]).includes(code);

/** 답 파일을 새 폴더에 쓴다. */
const answerFile = async (a: Record<string, unknown>): Promise<string> => {
  const f = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
  await writeFile(f, JSON.stringify({ ...a, checks: { hair: 'ok', view: 'ok', place_hair_back: 'ok', ...(a.checks as Record<string, string> ?? {}) } }));
  return f;
};

test('사람 확인: 좌우가 있는 손 한 장을 same_as로 양쪽 팔에 같이 쓰면, 사용자가 그 손을 확인했어도 리깅하지 않는다. 좌우 구별이 없는 손과 팔은 같이 쓸 수 있다', async () => {
  // 틀린 예: 오른손 한 장을 왼팔에도 붙이라고 답 파일에만 적었다. 고치기 전에는 아무것도 묻지 않고 리깅했다.
  const one = { thumbs: true, omit: ['hand_L' as const] }, same = await answerFile({ same_as: { hand_L: 'hand_R' } });
  const id = stopped(await run(one, { answers: same })).parts.find(p => p.role === 'hand')!.id;
  // 맞는 예: 엄지가 없어 좌우 구별이 없는 주먹은 같이 써도 된다. 팔도 전처럼 같이 쓴다.
  const fist = await run({ omit: ['hand_L'] }, { answers: await answerFile({ same_as: { hand_L: 'hand_R' } }) });
  assert.ok(rigged(fist.code), JSON.stringify(fist.out));
  assert.ok(await exists(join(fist.dir, 'candidates')));
  for (const [answer, code] of [['right', 'hand_L:HAND_SHARED_TWO_SIDES'], ['left', 'hand_R:HAND_WRONG_SIDE']] as const) {
    // 합격한 결과가 있는 폴더에 다시 돌려, 옛 결과가 남지 않는지도 본다.
    const bad = await run(one, { answers: same, humanHands: { [id]: answer } }, 'puppet', {}, fist.dir);
    assert.equal(bad.code, EXIT.BLOCKED, `${answer}: ${JSON.stringify(bad.out)}`);
    assert.ok(bad.out.anatomy!.some(i => `${i.part}:${i.code}` === code), JSON.stringify(bad.out.anatomy));
    assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  }
  const arm = await run({ omit: ['arm_L'] }, { answers: await answerFile({ same_as: { arm_L: 'arm_R' } }) });
  assert.ok(rigged(arm.code), JSON.stringify(arm.out));
});

test('사람 확인: 손을 따로 그리지 않은 시트와 진짜 소품은 손인지 묻지 않고 리깅한다', async () => {
  const none = await run({ prop: true, omit: ['hand_R', 'hand_L'] }, { answers: await answerFile({ parts: { '9': 'stick' }, absent: { hand_R: '망토에 가림', hand_L: '망토에 가림' }, attach: { stick: 'torso' } }) });
  assert.ok(rigged(none.code), JSON.stringify(none.out));
  assert.ok(none.report!.anatomy.items.every(i => i.check !== 'hand_named'));
  const both = await runSeen({ prop: true, hat: true });
  assert.ok(rigged(both.code), JSON.stringify(both.out));
  assert.ok(both.report!.anatomy.items.every(i => i.check !== 'hand_named'));
});
