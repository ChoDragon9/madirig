// 공통 틀: 오류, 경고, 묻기, 알림을 모아 합격, 확인 필요, 불합격, 판정 못 함으로 정하는 곳.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CheckLine, EXCUSABLE, Limit, checkLine, judge, lookId, verdictRank } from '../src/core/verdict.js';
import { MOTION_RULES, RULE_IDS } from '../src/motion/rules.js';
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

test('옛 답으로 새 리그를 통과시키지 못한다: 묻는 뜻, 자리, 본 그림이 바뀌면 질문 이름이 바뀐다', () => {
  const w = line({ grade: 'warn', about: '그림1' }), ok = { [lookId(w)]: 'ok' };
  assert.equal(judge([{ ...w }], ok).verdict, 'pass');
  for (const over of [{ text: '구멍이 보여요' }, { where: '뒤쪽 어깨' }, { about: '그림2' }, { id: '다2' }]) assert.equal(judge([{ ...w, ...over }], ok).verdict, 'review', JSON.stringify(over));
  assert.match(lookId(w), /^look_다1_앞쪽-어깨_[0-9a-z]{8}$/);
});

test('후보마다 같은 경고는 한 번만 묻는다: 글의 잰 숫자만 다르면 같은 질문이고 답을 나눠 쓴다', () => {
  const a = line({ id: '다8', grade: 'warn', where: '앞쪽 무릎', text: '기준 그림에 없는 선이 관절 폭의 63%를 가로질러요 (임시 기준 50%)', about: '그림1' });
  const b = { ...a, text: '기준 그림에 없는 선이 관절 폭의 83%를 가로질러요 (임시 기준 50%)' };
  assert.equal(lookId(a), lookId(b));
  assert.equal(judge([b], { [lookId(a)]: 'ok' }).verdict, 'pass');
  // 뜻이 다른 경고(원래 있던 선인지 모름)는 같은 부위라도 따로 묻는다.
  const c = { ...a, text: '관절 폭의 83%를 가로지르는 선이 있는데 원래 있던 선인지 판정 못 함' };
  assert.notEqual(lookId(a), lookId(c));
  // 숫자가 달라지면 다시 물어야 하는 검사는 about에 값을 적어 이름을 가른다.
  assert.notEqual(lookId({ ...a, about: '63' }), lookId({ ...a, about: '83' }));
});

test('줄이 하나도 없거나 꼭 있어야 하는 검사의 줄이 빠지면 합격이 아니라 판정 못 함이다', () => {
  assert.equal(judge([]).verdict, 'unjudged');
  const ok = line({ pass: true }); assert.equal(judge([ok], {}, ['다1']).verdict, 'pass');
  const j = judge([ok], {}, ['다1', '라2']); assert.equal(j.verdict, 'unjudged'); assert.deepEqual(j.unjudged.map(l => l.id), ['라2']);
  assert.equal(judge([line()], {}, ['라2']).verdict, 'fail', '오류가 있으면 불합격이 먼저다');
});

test('푸는 곳이 따로 있는 줄(소품 붙일 곳, 눈 확인)은 그 줄에 ok라고 적어도 풀리지 않는다', () => {
  const l = line({ id: '차9', grade: 'ask', settledAt: 'checks' }); assert.equal(judge([l], { [lookId(l)]: 'ok' }).verdict, 'review');
});

test('적어 둔 까닭으로 봐준 것은 막지 않지만 목록에 남는다', () => {
  const j = judge([line({ id: '아3', allowed: '마법으로 떠 있음' })]);
  assert.equal(j.verdict, 'pass'); assert.equal(j.allowed.length, 1);
});

test('봐줄 수 있는 번호가 아니면 까닭을 달아도 봐주지 않는다', () => {
  for (const id of ['사4', '다1', '라2']) { const j = judge([line({ id, allowed: '일부러 그랬음' })]); assert.equal(j.verdict, 'fail', id); assert.equal(j.allowed.length, 0); }
  // 규칙표에 봐주는 이름이 없는 번호는 하나도 빠짐없이 막고, 있는 번호는 까닭이 있을 때만 봐준다.
  for (const id of RULE_IDS) {
    const may = 'allow' in MOTION_RULES[id], why = judge([line({ id, allowed: '일부러 그랬음' })]);
    assert.equal(why.verdict, may ? 'pass' : 'fail', id); assert.equal(why.allowed.length, may ? 1 : 0, id);
    assert.equal(judge([line({ id })]).verdict, 'fail', `${id}: 까닭이 없으면 봐주지 않는다`);
  }
  // 동작 쪽 규칙표에서 봐주는 이름이 있는 번호와 같은 목록이어야 한다.
  assert.deepEqual(RULE_IDS.filter(id => 'allow' in MOTION_RULES[id]).sort(), [...EXCUSABLE].sort());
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
