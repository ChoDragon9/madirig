// 공통 틀: 오류, 경고, 묻기, 알림을 모아 합격, 확인 필요, 불합격, 판정 못 함으로 정하는 곳.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CheckLine, Limit, checkLine, judge, lookId, verdictRank } from '../src/core/verdict.js';
import { MAX_SCREEN_HEIGHT, VISIBLE_PX, toScreenPx, unitsPerScreenPx } from '../src/core/screen.js';

const sourced: Limit = { value: 1, unit: 'px', about: '테스트', source: '정의' };
const loose: Limit = { value: 5, unit: '%', about: '테스트' };
const line = (over: Partial<CheckLine> = {}): CheckLine => ({ id: '다1', label: '구멍', grade: 'error', pass: false, value: 8, text: '8px', where: '앞쪽 어깨', ...over });

test('네 등급: 오류는 불합격, 경고와 묻기는 확인 필요, 알림은 넘어도 막지 않는다', () => {
  assert.equal(judge([line()]).verdict, 'fail');
  assert.equal(judge([line({ grade: 'warn' })]).verdict, 'review');
  assert.equal(judge([line({ grade: 'ask' })]).verdict, 'review');
  assert.equal(judge([line({ grade: 'info' })]).verdict, 'pass');
  assert.equal(judge([line({ pass: true }), line({ grade: 'warn', pass: true })]).verdict, 'pass');
});

test('재지 못한 검사는 합격으로 치지 않는다: 판정 못 함. 오류가 같이 있으면 불합격이 먼저다', () => {
  const blind = line({ grade: 'warn', unjudged: '기준 그림에 손이 없어요' });
  assert.equal(judge([blind]).verdict, 'unjudged');
  // 잰 줄처럼 pass가 참으로 적혀 와도 까닭이 있으면 재지 못한 것이다.
  assert.equal(judge([line({ pass: true, unjudged: '재지 못함' })]).verdict, 'unjudged');
  assert.equal(judge([blind, line({ grade: 'ask' })]).verdict, 'unjudged');
  assert.equal(judge([blind, line()]).verdict, 'fail');
});

test('출처 없는 기준은 혼자서 불합격을 내지 못한다: 오류로 적어도 경고가 되고, 임시라고 적힌다', () => {
  const l = checkLine({ id: '다7', label: '색', grade: 'error', pass: false, value: 9, text: '9', limits: loose });
  assert.equal(l.grade, 'warn'); assert.equal(l.provisional, true); assert.equal(l.limit, 5);
  assert.equal(judge([l]).verdict, 'review');
  // 출처가 있는 기준과 없는 기준을 같이 쓰면 없는 쪽을 따른다.
  assert.equal(checkLine({ id: '가', label: '', grade: 'error', pass: false, text: '', limits: [sourced, loose] }).grade, 'warn');
  const s = checkLine({ id: '다1', label: '구멍', grade: 'error', pass: false, text: '8px', limits: sourced });
  assert.equal(s.grade, 'error'); assert.equal(s.provisional, undefined);
  // checkLine을 거치지 않고 손으로 만든 줄도 마찬가지다.
  assert.equal(judge([line({ provisional: true })]).verdict, 'review');
});

test('보고 답하는 자리: 괜찮다고 해야 합격, 문제가 있다고 하면 불합격, 모르겠음과 빈 답은 그대로 확인 필요', () => {
  const w = line({ grade: 'warn' }), id = lookId(w);
  assert.equal(judge([w], { [id]: 'ok' }).verdict, 'pass');
  assert.equal(judge([w], { [id]: 'ok' }).cleared.length, 1);
  assert.equal(judge([w], { [id]: 'problem' }).verdict, 'fail');
  assert.equal(judge([w], { [id]: 'unsure' }).verdict, 'review');
  assert.equal(judge([w], { [id]: 'yes' }).verdict, 'review');
  // 오류는 답으로 풀지 못한다.
  const e = line();
  assert.equal(judge([e], { [lookId(e)]: 'ok' }).verdict, 'fail');
  // 둘 가운데 하나만 답하면 아직 확인 필요다.
  assert.equal(judge([w, line({ grade: 'warn', where: '목' })], { [id]: 'ok' }).verdict, 'review');
});

test('옛 답으로 새 리그를 통과시키지 못한다: 잰 값, 자리, 본 그림이 바뀌면 질문 이름이 바뀐다', () => {
  const w = line({ grade: 'warn', about: '그림1' }), ok = { [lookId(w)]: 'ok' };
  assert.equal(judge([{ ...w }], ok).verdict, 'pass');
  for (const over of [{ text: '12px' }, { where: '뒤쪽 어깨' }, { about: '그림2' }, { id: '다2' }]) assert.equal(judge([{ ...w, ...over }], ok).verdict, 'review', JSON.stringify(over));
  assert.match(lookId(w), /^look_다1_앞쪽-어깨_[0-9a-z]{8}$/);
});

test('적어 둔 까닭으로 봐준 것은 막지 않지만 목록에 남는다', () => {
  const j = judge([line({ allowed: '마법으로 떠 있음' })]);
  assert.equal(j.verdict, 'pass'); assert.equal(j.allowed.length, 1);
});

test('좋은 결과가 앞에 온다', () => {
  assert.deepEqual((['fail', 'unjudged', 'pass', 'review'] as const).slice().sort((a, b) => verdictRank(a) - verdictRank(b)), ['pass', 'review', 'unjudged', 'fail']);
});

test('화면 크기: 520px 한곳에서 정하고, 리그를 두 배로 그려도 화면 px은 같다', () => {
  assert.equal(MAX_SCREEN_HEIGHT, 520); assert.equal(VISIBLE_PX.value, 1);
  assert.equal(toScreenPx(15, 1500), 15 / (1500 / 520));
  assert.equal(toScreenPx(30, 3000), toScreenPx(15, 1500));
  assert.equal(unitsPerScreenPx(1040), 2);
  assert.ok(Number.isFinite(toScreenPx(1, 0)));
});
