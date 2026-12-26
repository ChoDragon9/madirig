// run 명령: 손의 좌우는 사용자가 확인해야 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';

/** 답 파일을 새 폴더에 쓴다. */
const answerFile = async (a: Record<string, unknown>): Promise<string> => {
  const f = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
  await writeFile(f, JSON.stringify({ ...a, checks: { hair: 'ok', view: 'ok', place_hair_back: 'ok', ...(a.checks as Record<string, string> ?? {}) } }));
  return f;
};

test('사람 확인: 답 파일에 손 좌우를 어떻게 적어도 그것만으로는 리깅하지 않고, --human-hand로 확인해야 리깅한다', async () => {
  const first = await run({ thumbs: true }), hands = stopped(first).parts.filter(p => p.role === 'hand');
  const right = (h: { name: string }): 'right' | 'left' => (h.name === 'hand_R' ? 'right' : 'left');
  // 비서가 두 손이 다 맞다고 적고, 사람이라고도 적은 답. 그림이 뒤집힌 손이어도 똑같이 적을 수 있다.
  const checks: Record<string, string> = { hair: 'ok', view: 'ok' };
  for (const h of hands) { checks[`hand_${h.id}_is`] = right(h); checks[`hand_${h.id}_by`] = 'human'; }
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.equal(r.code, EXIT.NEEDS_INPUT); assert.ok(!(await exists(join(r.dir, 'candidates'))));
  assert.equal(stopped(r).anatomy.items.filter(i => i.code === 'HAND_HUMAN_NEEDED').length, 2);
  assert.ok(stopped(r).next.some(n => hands.every(h => n.includes(`${h.id}=<right|left>`))), '어떻게 확인해 주는지 적는다');
  // 사용자가 한 손이 반대쪽이라고 하면, 비서의 답과 상관없이 막는다.
  const bad = await run({ thumbs: true }, { answers, humanHands: Object.fromEntries(hands.map(h => [h.id, 'left' as const])) });
  assert.equal(bad.code, EXIT.BLOCKED); assert.ok(stopped(bad).anatomy.items.some(i => i.code === 'HAND_WRONG_SIDE' && i.part === 'hand_R'));
  // 사용자가 맞다고 확인하면 답 파일의 손 답이 없어도 리깅하고 합격한다.
  const ok = await runSeen({ thumbs: true }, { humanHands: Object.fromEntries(hands.map(h => [h.id, right(h)])) });
  assert.equal(ok.code, EXIT.OK); assert.ok(ok.report!.anatomy.items.filter(i => i.check === 'hand_side').every(i => i.verdict === 'pass' && i.measured.source === 'human'));
  // 손이 아닌 번호를 적으면 넘겨짚지 않는다.
  await assert.rejects(run({ thumbs: true }, { answers, humanHands: { 99: 'left' } }), /99번은 손 파츠가 아니에요/);
});

test('사람 확인: 손 조각을 소품이나 머리카락 이름으로 바꾸고 손이 없다고 적어도, 사용자가 손이 아니라고 확인하기 전에는 리깅하지 않는다', async () => {
  const hands = stopped(await run({ thumbs: true })).parts.filter(p => p.role === 'hand');
  const [a, b] = hands.map(h => h.id);
  const absent = { hand_R: '손이 없음', hand_L: '손이 없음' };
  const attach = { glove_a: 'none', glove_b: 'none' };
  // 틀린 예: 고치기 전에는 손 검사를 하나도 하지 않고 합격(0)이 나왔다.
  const renamed = await answerFile({ parts: { [a]: 'glove_a', [b]: 'glove_b' }, absent, attach });
  const r = await run({ thumbs: true }, { answers: renamed });
  assert.equal(r.code, EXIT.NEEDS_INPUT, JSON.stringify(r.out));
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
  assert.deepEqual(r.out.anatomy!.filter(i => i.code === 'HAND_RENAMED').map(i => i.id), [a, b]);
  assert.ok(stopped(r).next.some(n => n.includes(`--human-hand ${a}=`) && n.includes('none')), JSON.stringify(stopped(r).next));
  assert.ok(await exists(join(r.dir, 'debug', 'hands.webp')), '사용자에게 보여 줄 그림이 있다');
  // 답 파일에 사람의 확인을 흉내 내 적어도 소용없다.
  const faked = await answerFile({ parts: { [a]: 'glove_a', [b]: 'glove_b' }, absent, attach, checks: { [`hand_${a}_is`]: 'none', [`hand_${b}_is`]: 'none', [`hand_${a}_by`]: 'human' } });
  assert.equal((await run({ thumbs: true }, { answers: faked })).code, EXIT.NEEDS_INPUT);
  // 한 손만 숨겨도, 머리카락 이름을 붙여도 마찬가지다.
  const half = await run({ thumbs: true, omit: ['hair_front'] }, { answers: await answerFile({ parts: { [stopped(await run({ thumbs: true, omit: ['hair_front'] })).parts.find(p => p.name === 'hand_L')!.id]: 'hair_front' }, absent: { hand_L: '손이 없음' } }) });
  assert.equal(half.code, EXIT.NEEDS_INPUT);
  assert.ok(half.out.anatomy!.some(i => i.part === 'hair_front' && i.code === 'HAND_RENAMED'), JSON.stringify(half.out.anatomy));
  // 사용자가 손이라고 하면 막고, 이름을 고치라고 한다. 요청서는 내지 않는다.
  const said = await run({ thumbs: true }, { answers: renamed, humanHands: { [a]: 'right', [b]: 'none' } });
  assert.equal(said.code, EXIT.BLOCKED);
  assert.deepEqual(said.out.anatomy!.map(i => `${i.id}:${i.code}`), [`${a}:HAND_MISNAMED`]);
  assert.equal(stopped(said).fix_guide, null);
  assert.ok(stopped(said).next.some(n => /hand_R/.test(n)));
  // 맞는 예: 사용자가 둘 다 손이 아니라고 확인하면 리깅하고, 그 확인이 보고서에 남는다.
  const ok = await run({ thumbs: true }, { answers: renamed, humanHands: { [a]: 'none', [b]: 'none' } });
  assert.equal(ok.code, EXIT.OK, JSON.stringify(ok.out));
  assert.equal(ok.report!.anatomy.items.filter(i => i.check === 'hand_named' && i.verdict === 'pass' && i.measured.source === 'human').length, 2);
  // 손이라고 이름 붙인 조각에 손이 아니라고 적으면 넘겨짚지 않는다.
  await assert.rejects(run({ thumbs: true }, { humanHands: { [a]: 'none' } }), /손이 아니면/);
});
