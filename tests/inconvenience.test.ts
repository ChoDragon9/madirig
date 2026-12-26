// 번거로움 줄이기: 안마다 다시 묻지 않기, 쓰지 않을 안이나 괜찮다고 답한 것으로 다시 그려 달라고 하지 않기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lookQuestions } from '../src/cli/run.js';
import { writeFixGuide, GuideArgs } from '../src/guide/guide.js';
import { CheckLine, checkLine, judge, lookId } from '../src/core/verdict.js';
import { SolvedRig, limitSources } from '../src/solve/solve.js';

const line = (id: string, where: string, text: string): CheckLine => checkLine({ id, label: id, where, grade: 'warn', pass: false, text });
const rig = (...lines: CheckLine[]): SolvedRig => ({ judged: judge(lines) }) as unknown as SolvedRig;

test('눈 확인 질문: 1안의 것만 묻고, 다른 안의 것은 이미 답한 것만 남긴다', () => {
  const one = line('다6', '앞쪽 고관절', '12.6% 벗어남'), two = line('다6', '앞쪽 고관절', '12.3% 벗어남'), three = line('다8', '뒤쪽 팔꿈치', '57%');
  const rigs = [rig(one), rig(two), rig(three)];
  assert.deepEqual(lookQuestions(rigs, {}).map(q => q.id), [lookId(one)]);
  assert.deepEqual(lookQuestions(rigs, { checks: { [lookId(three)]: 'ok' } }).map(q => q.id), [lookId(one), lookId(three)]);
});

test('다시 그려 달라는 거리: 1안이 합격이면 그 안만 본다', () => {
  const a = { pass: true }, b = { pass: false };
  assert.deepEqual(limitSources([a, b]), [a]);
  assert.deepEqual(limitSources([b, a]), [b, a]);
});

test('수정 요청서: 보고 괜찮다고 답한 앞뒤 순서(가7)와 좌우 길이(나11)로는 만들지 않는다', async () => {
  const layer = line('가7', 'hat', '뒤섞임'), length = line('나11', '', '12%'), cleared = judge([layer, length], { [lookId(layer)]: 'ok', [lookId(length)]: 'ok' });
  const dir = await mkdtemp(join(tmpdir(), 'madirig-guide-'));
  const solved = { rigs: [{ judged: cleared, global: [{ key: 'symmetry', id: '나11', pass: false }] }], partsLimits: [] };
  const args = { dir, name: 'x', solved, analysis: { parts: new Map() }, eyeFailed: [], answers: {}, key: null, layerConflicts: [{ part: 'hat', anchor: 'head', front: 1, behind: 1, chosen: 'front', behindMask: new Uint8Array() }], handWrong: [] } as unknown as GuideArgs;
  assert.equal(await writeFixGuide(args), null);
  assert.deepEqual(await readdir(dir), []);
});
