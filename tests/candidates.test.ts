// 계속 시도하기와 안 고르기: 굽는 관절 옮기기, 점수, 서로 다른 안, 모자란 까닭, 다음에 할 일. 대부분 값만 넣어 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEND_REACH, BendCost, Shape, bendMoves, costLess, nextSteps, pickDistinct, searchBend, separationPx, shortage, shownScore } from '../src/solve/candidates.js';
import { CheckLine, Judged, Verdict, checkLine, judge, lookId } from '../src/core/verdict.js';
import { MAX_SCREEN_HEIGHT } from '../src/core/screen.js';
import { PROBLEMS } from '../src/core/problems.js';
import { Solver, SolvedRig, describeDiff, rigSeparation } from '../src/solve/solve.js';
import { analyze } from '../src/core/assemble.js';
import { splitSheet } from '../src/core/split.js';
import { findSkinReference, measurePart, profilePoint } from '../src/core/measure.js';
import { nameParts } from '../src/core/naming.js';
import { drawPuppetSheet } from './helpers/puppet.js';

const line = (o: Partial<CheckLine> = {}): CheckLine => checkLine({ id: '라3', label: '굽힐 때 가늘어짐', where: '앞쪽 팔꿈치', grade: 'error', pass: false, text: '', code: 'BEND_THIN', ...o });
type Fake = { verdict: Verdict; judged: Judged; x: number };
const fake = (x: number, ...lines: CheckLine[]): Fake => { const judged = judge(lines.length ? lines : [line({ pass: true })]); return { x, judged, verdict: judged.verdict }; };
const apart = (a: Fake, b: Fake): number => Math.abs(a.x - b.x);

test('점수: 불합격인 안은 원래 점수가 아무리 높아도 합격이나 확인 필요인 안보다 높지 않다', () => {
  for (const good of ['pass', 'review', 'unjudged'] as Verdict[]) for (const lo of [0, 30, 91.2, 100]) for (const hi of [0, 50, 98.8, 100]) assert.ok(shownScore(hi, 'fail') < shownScore(lo, good), `불합격 ${hi} → ${shownScore(hi, 'fail')}, ${good} ${lo} → ${shownScore(lo, good)}`);
  assert.equal(shownScore(91.2, 'pass'), 91.2, '합격한 안의 점수는 그대로');
  assert.ok(shownScore(98.8, 'fail') > shownScore(60, 'fail'), '불합격끼리의 차례는 남는다');
  assert.ok(Number.isFinite(shownScore(NaN, 'fail')));
  assert.equal(shownScore(98.8, 'pass', true), 94.9, '사람 확인 손으로 통과하면 점수 상한');
  assert.equal(shownScore(90, 'pass', true), 90, '상한 아래는 그대로');
});

const shape = (joints: Shape['joints'], hand = 1, height = MAX_SCREEN_HEIGHT * 2): Shape => ({ height, joints, parts: { hand_R: { scale: hand, size: 100 } } });
test('안끼리 다른 정도: 관절 자리와 파츠 크기를 화면 px로 재고, 그림을 두 배로 크게 그려도 같은 값이다', () => {
  const a = shape({ elbow_R: [0, 0] });
  assert.equal(separationPx(a, shape({ elbow_R: [0, 6] })), 3);
  assert.equal(separationPx(a, shape({ elbow_R: [0, 0] }, 1.1)).toFixed(3), '5.000');
  assert.equal(separationPx(a, a), 0);
  const big = (y: number): Shape => ({ height: MAX_SCREEN_HEIGHT * 4, joints: { elbow_R: [0, y] }, parts: { hand_R: { scale: 1, size: 200 } } });
  assert.equal(separationPx(big(0), big(12)), 3);
});

test('안 고르기: 화면에서 1px 넘게 다르지 않은 안은 자리가 남아도 고르지 않는다', () => {
  assert.deepEqual(pickDistinct([fake(0), fake(0.4), fake(1)], apart).map(r => r.x), [0], '거의 같은 안과 딱 1px 다른 안');
  assert.deepEqual(pickDistinct([fake(0), fake(0.4), fake(1.1), fake(2.3)], apart).map(r => r.x), [0, 2.3, 1.1]);
});

test('안 고르기: 뚜렷이 다른 불합격 안보다 조금 다른 합격 안을 먼저 고르고, 모자랄 때만 불합격으로 채운다', () => {
  const bad = fake(100, line());
  assert.deepEqual(pickDistinct([fake(0), fake(1.5), fake(3), bad], apart).map(r => r.x).sort((a, b) => a - b), [0, 1.5, 3]);
  const ask = fake(50, line({ grade: 'ask' })); assert.deepEqual(pickDistinct([fake(0), fake(1.5), ask, bad], apart).map(r => r.x), [0, 1.5, 50], '확인 필요는 합격 다음, 불합격 앞');
  const two = pickDistinct([fake(0), fake(1.5), bad], apart); assert.equal(two.length, 3); assert.equal(two[2], bad);
});

test('모자란 까닭: 합격한 다른 안이 셋이면 없고, 모자라면 같은 안과 불합격과 답할 것의 수와 가장 많이 걸린 것을 적는다', () => {
  const ok = [fake(0), fake(5), fake(10)]; assert.equal(shortage(ok, ok, apart), null);
  const ask = fake(30, line({ grade: 'ask', label: '눈 확인', where: undefined })), bad = fake(20, line());
  const all = [fake(0), fake(0.5), bad, fake(25, line()), ask], s = shortage(all, [all[0], ask, bad], apart)!;
  assert.deepEqual([s.passing, s.same, s.failed, s.waiting, s.considered], [1, 1, 2, 1, 5]);
  assert.match(s.why, /앞쪽 팔꿈치 굽힐 때 가늘어짐 2개/); assert.match(s.why, /눈 확인 1개/); assert.match(s.why, /1개는 고른 안과 화면에서 1px/);
  const bads = [fake(0, line()), fake(9, line()), fake(18, line())]; assert.equal(shortage(bads, bads, apart)!.passing, 0, '불합격 셋은 셋이 아니다');
});

const cost = (errors: number, warns: number, lost = 0): BendCost => ({ errors, warns, lost });
test('굽는 관절 옮기기: 가까운 곳부터 옮겨 보다가 걸린 것이 없는 자리에서 멈춘다', () => {
  const asked: number[] = [], r = searchBend(cost(0, 1), m => { asked.push(m); return m <= -0.04 ? cost(0, 0) : cost(0, 1); }, 40);
  assert.equal(r.move, -0.04); assert.deepEqual(asked, [0.02, -0.02, 0.04, -0.04]);
  assert.equal(searchBend(cost(0, 0), () => assert.fail('걸린 것이 없으면 다시 재지 않는다'), 40).tried, 0);
});
test('굽는 관절 옮기기: 나아지지 않거나 더 나쁘면 옮기지 않고, 끝까지 걸리면 가장 덜 걸린 자리를 주고, 재시도 한도를 지킨다', () => {
  assert.equal(searchBend(cost(0, 1), () => cost(1, 0), 40).move, 0, '경고를 없애려고 오류를 만들지 않는다');
  assert.equal(searchBend(cost(1, 0), () => cost(1, 0), 40).move, 0); assert.equal(searchBend(cost(1, 0), () => null, 40).move, 0);
  assert.equal(searchBend(cost(0, 2, 30), m => cost(0, 2, m === 0.06 ? 5 : 30), 40).move, 0.06);
  assert.equal(searchBend(cost(1, 0), () => cost(1, 0), 3).tried, 3);
  assert.ok(costLess(cost(0, 9, 200), cost(1, 0, 0))); assert.ok(bendMoves().every(m => Math.abs(m) <= BEND_REACH + 1e-9));
});

test('다음에 할 일: 합격이 아니면 가이드가 있든지 할 일이 한 줄은 있든지 한다', () => {
  assert.deepEqual(nextSteps('pass', judge([line({ pass: true })]), false), []);
  for (const l of [line(), line({ code: undefined }), line({ code: '없는 코드' }), line({ unjudged: '재지 못함' }), line({ grade: 'ask' })]) {
    const j = judge([l]), n = nextSteps(j.verdict, j, false, () => true); assert.ok(n.length && n.every(t => t.trim().length > 10), JSON.stringify(l));
  }
  const j = judge([line()]); assert.ok(nextSteps('fail', j, false)[0].includes(PROBLEMS.BEND_THIN.fix)); assert.match(nextSteps('fail', j, false)[0], /앞쪽 팔꿈치/);
  assert.deepEqual(nextSteps('fail', j, true, () => true), [], '가이드로 보낸 것은 두 번 적지 않는다');
  assert.ok(nextSteps('fail', { errors: [], rejected: [], open: [], unjudged: [] }, false).length, '까닭을 모르는 불합격도 빈손으로 끝나지 않는다');
});

function solver(bendAt?: number, scaleSets: Record<string, Record<string, number>> = { sheet: {} }): Solver {
  const s = splitSheet(drawPuppetSheet({})), skin = findSkinReference(s.parts), feats = s.parts.map(p => measurePart(p, skin));
  const a = analyze(nameParts(feats).parts.map(n => ({ piece: s.parts.find(p => p.id === n.id)!, named: n, feats: feats.find(f => f.id === n.id)! })));
  // 두 팔의 팔꿈치 후보를 한 자리만 남긴다.
  if (bendAt !== undefined) for (const side of ['R', 'L'] as const) { const l = a.arm[side]!, t = l.profile.L * bendAt, [x, y] = profilePoint(l.profile, t); l.bend = [{ x, y, t, cue: '시험', prior: 0.5 }]; }
  return new Solver({ analysis: a, skin, placements: [], scaleSets, scaleNotes: { sheet: '그려진 배율' }, name: 't', maxRefine: 40, eye: { pending: 0, failed: [] } });
}
const near1 = (r: SolvedRig): number => { const len = (n: string): number => r.built.rig.bones.find(b => b.name === n)!.len; return len('arm_R_up') / len('arm_R_lo'); };

test('팔꿈치 다시 시도: 잘못된 자리의 팔꿈치는 폭만 바꾸지 않고 자리를 옮겨 다시 재서 합격선 안으로 들어온다', () => {
  const r = solver(0.68).solve(), top = r.rigs[0], moves = r.attempts.filter(a => a.joint === 'elbow' && a.cue === '굽는 자리 옮김');
  assert.ok(moves.length > 0, '옮겨 본 기록이 있어야 한다');
  assert.match(moves[0].note!, /옮기기 전 오류 0건, 경고 [1-9]/, '처음 자리는 걸린 자리였다');
  assert.match(top.choice.elbow.R!.cue, /재시도로 옮김/); assert.match(top.choice.elbow.L!.cue, /재시도로 옮김/);
  assert.ok(top.global.find(g => g.key === 'ratio')!.pass, `${near1(top)}`);
});

test('나16 손 크기의 질문: 머리의 배율만 다른 안에서는 같은 손을 또 묻지 않는다', () => {
  // 고른 안 셋에 두 배율이 다 들어간다고 보지 않는다. 배율마다 따로 풀어 질문 이름이 같은지 본다.
  const ids = (scaleSets: Record<string, Record<string, number>>): string[] => solver(undefined, scaleSets).solve().rigs.flatMap(q => q.lines.filter(l => l.id === '나16' && l.where === '손').map(l => lookId(l)));
  const sheet = ids({ sheet: {} }), reference = ids({ reference: { head: 0.9 } });
  assert.ok(sheet.length && reference.length, '두 배율 모두 손 크기 질문이 있어야 한다');
  assert.equal(new Set([...sheet, ...reference]).size, 1);
});

test('세 안: 기본 시트에서도 화면에서 1px 넘게 다른 안 셋이 나오고, 1안과 다른 점을 말로 적는다', () => {
  const r = solver().solve(); assert.equal(r.rigs.length, 3);
  for (const a of r.rigs) for (const b of r.rigs) if (a !== b) assert.ok(rigSeparation(a, b) > 1, `${rigSeparation(a, b)}`);
  for (const o of r.rigs.slice(1)) assert.match(describeDiff(r.rigs[0], o), /1안보다 .*(px|%)/);
  assert.equal(describeDiff(r.rigs[0], r.rigs[0]), '관절 자리와 파츠 크기가 같아요.');
  if (r.rigs.filter(q => q.pass).length < 3) assert.ok(r.shortage!.why.length > 10); else assert.equal(r.shortage, null);
});
