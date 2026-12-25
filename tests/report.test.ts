// 보고서: 고치거나 답할 것(문제)과 할 일이 없는 것(알림)을 나눈다. 알림으로 옮기면서 진짜 오류를 숨기지 않는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSummary, lineProblems } from '../src/cli/report.js';
import { CheckLine, judge, lookId } from '../src/core/verdict.js';
import { PROBLEMS } from '../src/core/problems.js';
import { countLines } from '../src/cli/resultdir.js';

const line = (x: Partial<CheckLine>): CheckLine => ({ id: '다4', label: '윤곽선 계단', grade: 'error', pass: false, text: '옆으로 6.0px 밀림', where: '앞쪽 손목', code: 'CONTOUR_STEP', ...x });
const width = line({ id: '다5', label: '폭 차이', grade: 'info', text: '23.0% 다름', code: 'WIDTH_MISMATCH' });
const split = (lines: CheckLine[], answers: Record<string, string> = {}): ReturnType<typeof lineProblems> => lineProblems({ lines, judged: judge(lines, answers) }, 1, []);

test('보고서: 알림만 있는 결과는 문제가 0건이고, 잰 값은 알림에 남는다', () => {
  const r = split([width, line({ grade: 'info', where: '목', text: '턱이나 옷깃이 목을 덮어요' }), line({ pass: true })]);
  assert.deepEqual(r.problems, []); assert.deepEqual(r.notices.map(p => p.code), ['WIDTH_MISMATCH', 'CONTOUR_STEP']); assert.match(r.notices[0].detail, /23\.0% 다름/); assert.ok(r.notices.every(p => !p.fix), '할 일이 없는 것에 고치는 법을 붙이지 않는다');
});

test('보고서: 옆으로 6px 밀린 손목, 답하지 않은 경고와 묻기, 재지 못한 것, 문제라고 답한 것은 문제에 남는다', () => {
  const warn = line({ grade: 'warn', where: '목', text: '경고' }), said = line({ grade: 'warn', where: '뒤쪽 손목', text: '문제라고 답함' });
  const all = [line({}), warn, said, line({ grade: 'ask', id: '나17', where: 'hat', code: 'PROP_FLOATING' }), line({ id: '다6', code: 'PIVOT_OFF', unjudged: '폭을 재지 못했어요' })];
  const r = split(all, { [lookId(said)]: 'problem' }); assert.equal(r.problems.length, all.length); assert.deepEqual(r.notices, []); assert.ok(r.problems.every(p => p.fix));
  assert.match(r.problems[2].detail, /보고 문제가 있다고 답했어요/); assert.match(r.problems[4].detail, /재지 못했어요/);
});

test('보고서: 보고 괜찮다고 답한 경고만 알림으로 옮기고, 답한 것을 적는다', () => {
  const l = line({ grade: 'warn', where: '목' }), r = split([l], { [lookId(l)]: 'ok' }); assert.deepEqual(r.problems, []); assert.match(r.notices[0].detail, /보고 괜찮다고 답했어요/);
  assert.equal(split([l], { [lookId(l)]: 'unsure' }).problems.length, 1); assert.equal(split([line({})], { [lookId(line({}))]: 'ok' }).problems.length, 1, '오류는 괜찮다고 답해도 문제다');
});

test('보고서: 폭 차이는 같은 관절에 계단이 정말 있을 때만 그 까닭으로 붙는다', () => {
  const r = split([line({}), width]); assert.match(r.problems[0].detail, /두 파츠의 폭도 달라요: 23\.0% 다름/); assert.equal(r.problems.length, 1); assert.equal(r.notices.length, 1);
  assert.doesNotMatch(split([line({ where: '뒤쪽 손목' }), width]).problems[0].detail, /폭도 달라요/);
  // 목이 가려 안 보이는 것은 계단을 찾은 것이 아니다. 폭 차이를 까닭으로 붙이지도, 다시 그리라고 하지도 않는다.
  const hid = split([line({ grade: 'warn', where: '목', unseen: true }), { ...width, where: '목' }]).problems[0]; assert.doesNotMatch(hid.detail, /폭도 달라요/); assert.match(hid.fix, /그림을 고치지 마세요/);
  assert.match(PROBLEMS.WIDTH_MISMATCH.meaning, /이것만으로는 문제가 아니에요/);
});

test('보고서: 검사 줄 요약의 수는 한눈에 보기와 같고, 보고 문제라고 답한 것은 오류로 센다', () => {
  const l = (x: object) => ({ ...line({}), ...x });
  const lines = [l({}), l({ grade: 'ask', look: { id: 'b', state: 'rejected' } }), l({ grade: 'warn', look: { id: 'a', state: 'open' } }), l({ grade: 'warn', look: { id: 'c', state: 'cleared' } }), l({ unjudged: '못 잼' }), l({ grade: 'info' }), l({ pass: true })] as Parameters<typeof checkSummary>[0];
  assert.equal(checkSummary(lines), '검사 7줄: 오류 2건, 보고 답할 것 1건, 보고 괜찮다고 답한 것 1건, 판정 못 한 것 1건');
  const c = countLines(lines); assert.deepEqual(c, { errors: 2, open: 1, unjudged: 1 });
});
