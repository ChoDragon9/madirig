// run 명령: 기준 그림으로는 손 크기를 알 수 없을 때(손이 가려짐)와 손이 아주 작을 때, 그리고 맞는 손 (나16).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { LOOKS_OK, Looks } from './helpers/looks.js';
import { runSeen } from './helpers/run.js';
import type { PuppetOptions, PuppetRefOptions } from './helpers/puppet.js';

const SIZE_OPEN: Looks = Object.fromEntries(Object.entries(LOOKS_OK).filter(([k]) => k !== '나16'));
const go = (o: PuppetOptions, ref: PuppetRefOptions): ReturnType<typeof runSeen> => runSeen({ sleeves: true, ...o }, {}, ref, undefined, {}, SIZE_OPEN);

test('나16 손 크기: 기준 그림에서 손이 가려져도 큰 손은 답하기 전에는 합격이 아니다', async () => {
  const r = await go({ sheetHandScale: 1.3 }, { hideHands: true });
  assert.equal(r.code, EXIT.REVIEW); assert.ok(r.report!.candidates.every(c => !c.pass && c.score <= 80 && c.checks.some(l => l.id === '나16' && l.where === '손' && l.look?.state === 'open')));
});

test('나16 손 크기: 두 그림에서 함께 아주 작은 손도 묻는다', async () => {
  const r = await go({ sheetHandScale: 0.5 }, { handScale: 0.5 });
  assert.equal(r.code, EXIT.REVIEW); assert.ok(r.report!.candidates.every(c => !c.pass && c.checks.some(l => l.id === '나16' && l.where === '손' && l.look?.state === 'open')));
});

test('나16 손 크기: 도구가 재지 못한 손을 이상하다고 답하면, 몇 px로 받을지와 투명 배경으로 저장하라는 요청서가 나온다', async () => {
  const o: PuppetOptions = { sleeves: true, sheetHandScale: 0.95 }, ref = { handScale: 0.95 }, r = await runSeen(o, {}, ref, undefined, {}, SIZE_OPEN);
  const asks = r.report!.candidates.map(c => c.checks.find(l => l.id === '나16' && l.where === '손')!); assert.equal(r.code, EXIT.REVIEW); assert.ok(asks.every(l => l.grade === 'ask'));
  const bad = await runSeen(o, {}, ref, undefined, Object.fromEntries(asks.map(l => [l.look!.id, 'problem'])), SIZE_OPEN);
  assert.equal(bad.code, EXIT.BELOW); assert.deepEqual(bad.report!.fix_guide!.items.map(i => [i.part, i.code]), [['hand_R', 'PROPORTION_UNMEASURED'], ['hand_L', 'PROPORTION_UNMEASURED']]);
  const md = await readFile(join(bad.dir, bad.report!.fix_guide!.file), 'utf8'); assert.match(md, /약 \d+px이면 어른의 비율/); assert.match(md, /투명 PNG로 저장/);
});

test('나16 손 크기: 몸에 맞는 손은 묻지 않고 합격한다', async () => {
  const r = await go({ sheetHandScale: 0.8 }, { handScale: 0.8 });
  assert.equal(r.code, EXIT.OK); assert.ok(r.report!.candidates[0].checks.filter(l => l.id === '나16').every(l => l.pass)); assert.ok(r.report!.candidates[0].score > 80);
});
