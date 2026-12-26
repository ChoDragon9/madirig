// run 명령: 시트의 바지가 기준 그림보다 긴 캐릭터 (나18). 이음매는 모두 깨끗해서, 기준 그림과 견주지 않으면 합격한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { LOOKS_OK, type Looks } from './helpers/looks.js';
import { RIGHT } from './helpers/refview.js';
import { runSeen } from './helpers/run.js';

/** 나18에는 답하지 않는다. */
const OPEN: Looks = Object.fromEntries(Object.entries(LOOKS_OK).filter(([k]) => k !== '나18')), at = { ...RIGHT, leg_R: [-305, -95] as [number, number], leg_L: [-385, -95] as [number, number] };

test('나18: 옷이 기준 그림보다 낮으면 첫 실행에서 묻고 합격하지 않으며, 다르다고 답하면 밑단을 몇 px 올려 다시 받으라는 요청서가 나온다', async () => {
  const long = { sheetPants: 60 }, r = await runSeen(long, {}, { at }, undefined, {}, OPEN), cs = r.report!.candidates; assert.equal(r.code, EXIT.REVIEW);
  const asks = cs.map(c => c.checks.find(l => l.id === '나18' && l.where === '다리와 옷')!);
  for (const [i, c] of cs.entries()) { assert.equal(c.verdict, 'review'); assert.equal(asks[i].pass, false); assert.equal(asks[i].look?.state, 'open'); }
  const p = r.report!.problems.find(q => q.code === 'REF_PLACE_OFF')!; assert.match(p.detail, /옷 밑단이 기준 그림보다 .*아래로 내려와/);
  const bad = await runSeen(long, {}, { at }, undefined, Object.fromEntries(asks.map(l => [l.look!.id, 'problem'])), OPEN); assert.equal(bad.code, EXIT.BELOW);
  const items = bad.report!.fix_guide!.items.filter(i => i.code === 'REF_PLACE_OFF'); assert.deepEqual(items.map(i => i.part), ['torso']);
  assert.match(await readFile(join(bad.dir, bad.report!.fix_guide!.file), 'utf8'), /옷 밑단을 약 \d+px 올려서 짧게 그려 주세요/);
});

test('나18: 기준 그림과 같은 인형은 나18을 묻지 않고 합격한다', async () => {
  const r = await runSeen({}, {}, { at }, undefined, {}, OPEN); assert.equal(r.code, EXIT.OK); assert.ok(r.report!.candidates[0].checks.filter(l => l.id === '나18').every(l => l.pass));
});
