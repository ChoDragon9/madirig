// run 명령: 기준 그림으로는 손 크기를 알 수 없을 때(손이 가려짐)와 손이 아주 작을 때, 그리고 맞는 손 (나16).
import { test } from 'node:test';
import assert from 'node:assert/strict';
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

test('나16 손 크기: 몸에 맞는 손은 묻지 않고 합격한다', async () => {
  const r = await go({ sheetHandScale: 0.8 }, { handScale: 0.8 });
  assert.equal(r.code, EXIT.OK); assert.ok(r.report!.candidates[0].checks.filter(l => l.id === '나16').every(l => l.pass)); assert.ok(r.report!.candidates[0].score > 80);
});
