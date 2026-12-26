// run 명령: 손목이 반대쪽 끝이라는 답.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LOOKS_OK } from './helpers/looks.js';
import { EXIT } from '../src/cli/main.js';
import { run } from './helpers/run.js';

test('나15 손목: 그림을 보고 손목이 반대쪽 끝이라고 답하면 반대쪽 끝을 손목으로 바꿔 붙이고, 그 답이 보고서에 남는다', async () => {
  // 두 손 모두 "도구가 손목을 반대쪽 끝에서 찾았다"고 답한다 (problem). 인형의 손은 번호를 몰라 있을 만한 번호에 모두 답한다.
  const flip = { ...LOOKS_OK, ...Object.fromEntries(Object.keys(LOOKS_OK).filter(k => k.startsWith('나15:')).map(k => [k, 'problem'])) };
  const r = await run({}, {}, 'puppet', {}, undefined, flip);
  assert.notEqual(r.code, EXIT.NEEDS_INPUT, '답했으니 다시 묻지 않는다');
  assert.notEqual(r.code, EXIT.BLOCKED, '그림이 잘못된 것이 아니라 도구가 찾은 손목을 바로잡은 것이라 막지 않는다');
  const items = r.report!.anatomy.items.filter(i => i.check === 'hand_angle') as Array<{ part: string; verdict: string; why: string; measured?: { answer?: string; wrist_end?: string } }>;
  assert.equal(items.length, 2);
  assert.ok(items.every(i => i.verdict === 'pass' && i.measured?.answer === 'problem' && i.measured?.wrist_end === 'flipped' && /반대쪽 끝을 손목으로/.test(i.why)));
  // 바꿔 붙였으니 손의 관절 자리가 답하지 않았을 때와 다르다 (손목이 주먹 쪽으로 간다).
  const normal = await run({});
  const wristOf = async (dir: string): Promise<number[]> => (JSON.parse(await readFile(join(dir, 'candidates', '1', 'rig.json'), 'utf8')) as { meta: { sheet_joints: Record<string, Record<string, number[]>> } }).meta.sheet_joints.hand_R.wrist;
  const a = await wristOf(normal.dir), b = await wristOf(r.dir);
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 20, `손목 자리 ${a} → ${b}`);
});
