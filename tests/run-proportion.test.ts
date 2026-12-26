// run 명령: 손이 몸에 견줘 큰 캐릭터 (나16). 시트와 기준 그림의 손이 함께 커서 기준 그림과 견줘서는 알 수 없는 경우.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { LOOKS_OK, Looks } from './helpers/looks.js';
import { runSeen } from './helpers/run.js';

/** 손 크기(나16)에는 답하지 않는다. */
const SIZE_OPEN: Looks = Object.fromEntries(Object.entries(LOOKS_OK).filter(([k]) => k !== '나16'));

test('나16 손 크기: 시트와 기준 그림의 손이 함께 큰 캐릭터는 답하기 전에는 합격이 아니고 90점대가 나오지 않으며, 이상하다고 답하면 작게 다시 받으라는 요청서가 나온다', async () => {
  const big = { sleeves: true, sheetHandScale: 1.3 }, ref = { handScale: 1.3 };
  const r = await runSeen(big, {}, ref, undefined, {}, SIZE_OPEN), cs = r.report!.candidates;
  assert.equal(r.code, EXIT.REVIEW); assert.ok(cs.length);
  const asks = cs.map(c => c.checks.find(l => l.id === '나16' && l.where === '손')!);
  for (const [i, c] of cs.entries()) { assert.equal(c.pass, false); assert.equal(c.verdict, 'review'); assert.ok(c.score <= 80, `${c.score}점`); assert.equal(asks[i].pass, false); assert.equal(asks[i].look?.state, 'open'); }
  assert.ok(r.report!.problems.some(p => p.code === 'PROPORTION_ODD' && /너무 커요/.test(p.detail)), JSON.stringify(r.report!.problems));
  // 다른 질문에는 모두 답했으므로, 남은 것은 손 크기뿐이다.
  assert.deepEqual([...new Set(cs[0].checks.filter(l => l.look?.state === 'open').map(l => l.id))], ['나16']);

  const said = (v: string): Record<string, string> => Object.fromEntries(asks.map(l => [l.look!.id, v]));
  const bad = await runSeen(big, {}, ref, undefined, said('problem'), SIZE_OPEN);
  assert.equal(bad.code, EXIT.BELOW);
  const items = bad.report!.fix_guide!.items.filter(i => i.code === 'PROPORTION_ODD'); assert.deepEqual(items.map(i => i.part).sort(), ['hand_L', 'hand_R']);
  const md = await readFile(join(bad.dir, bad.report!.fix_guide!.file), 'utf8'); assert.match(md, /전체 크기를 지금의 약 0\.\d\d배로 작게/);

  // 일부러 크게 그린 캐릭터면 답하고 합격한다. 점수는 그대로 낮다.
  const ok = await runSeen(big, {}, ref, undefined, said('ok'), SIZE_OPEN);
  assert.equal(ok.code, EXIT.OK); assert.ok(ok.report!.candidates[0].score <= 80);
});
