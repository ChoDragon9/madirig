// 나10~나14: 몸 비율 검사. 기준표의 틀린 예와 맞는 예, 그리고 경계를 값만 넣어 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEET_LIMIT, HEADS_LIMITS, LIKE_LIMIT, RATIO_LIMITS, SYMMETRY_LIMIT, feetCheck, headsCheck, ratioCheck, similarity, symmetryCheck } from '../src/solve/bodycheck.js';
import { LIKE_ASK, type GlobalItem } from '../src/solve/solve.js';
import { checkLine, isProvisional, judge } from '../src/core/verdict.js';

/** 오류로 올려 적어도 임시 기준이면 불합격이 되지 않는지 본다. */
const worst = (g: GlobalItem): string => judge([checkLine({ id: g.id!, label: g.label, grade: 'error', pass: g.pass, text: g.value, limits: g.limits })]).verdict;

test('나10 위아래 뼈 비율: 팔꿈치가 손목 바로 위에 잡힌 팔은 경고하고, 불합격은 내지 않는다', () => {
  const bad = ratioCheck([{ label: '팔 R', up: 260, lo: 40 }, { label: '팔 L', up: 150, lo: 140 }])!;
  assert.equal(bad.pass, false); assert.equal(bad.grade, 'warn'); assert.equal(bad.code, 'LENGTH_RATIO');
  assert.equal(worst(bad), 'review');
  // 무릎이 고관절 바로 아래에 잡힌 다리
  assert.equal(ratioCheck([{ label: '다리 R', up: 60, lo: 240 }])!.pass, false);
});

test('나10 위아래 뼈 비율: 정강이가 허벅지보다 조금 긴 다리(0.74)는 통과한다', () => {
  assert.equal(ratioCheck([{ label: '다리 R', up: 148, lo: 200 }, { label: '다리 L', up: 150, lo: 200 }])!.pass, true);
});

test('나10 위아래 뼈 비율: 팔과 다리가 같은 0.7~1.4를 쓴다', () => {
  for (const label of ['팔 R', '다리 R']) {
    const at = (r: number): boolean => ratioCheck([{ label, up: r * 100, lo: 100 }])!.pass;
    assert.deepEqual([0.69, 0.7, 1.4, 1.41].map(at), [false, true, true, false], label);
  }
  assert.equal(ratioCheck([]), null);
});

test('나11 좌우 뼈 길이: 왼쪽 무릎이 20px 아래 잡힌 리그는 경고하고, 불합격은 내지 않는다', () => {
  const bad = symmetryCheck([{ label: '허벅지', r: 150, l: 170 }, { label: '정강이', r: 150, l: 130 }])!;
  assert.equal(bad.pass, false); assert.equal(bad.grade, 'warn'); assert.equal(bad.code, 'ASYMMETRY');
  assert.equal(worst(bad), 'review');
});

test('나11 좌우 뼈 길이: 먼 팔이 7% 짧게 그려진 옆모습은 통과하고, 10%를 넘어야 경고한다', () => {
  assert.equal(symmetryCheck([{ label: '위팔', r: 150, l: 139.5, drawn: 0.07 }, { label: '아래팔', r: 140, l: 130.2, drawn: 0.07 }])!.pass, true);
  assert.equal(symmetryCheck([{ label: '위팔', r: 100, l: 90 }])!.pass, true);
  assert.equal(symmetryCheck([{ label: '위팔', r: 89, l: 100 }])!.pass, false);
  assert.equal(symmetryCheck([]), null);
});

test('나11 좌우 뼈 길이: 그림 자체가 10% 넘게 다르면 넘기지 않고, 그림 탓이라고 적는다', () => {
  const art = symmetryCheck([{ label: '위팔', r: 150, l: 110, drawn: 0.27 }])!;
  assert.equal(art.pass, false); assert.match(art.detail, /위팔의 차이는 파츠 그림/);
  assert.doesNotMatch(symmetryCheck([{ label: '위팔', r: 150, l: 110, drawn: 0 }])!.detail, /파츠 그림/);
});

test('나12 두 발 높이: 한 발이 다리 길이의 10% 위에 있으면 알리고, 조금 높은 먼 발은 넘긴다', () => {
  const bad = feetCheck(0, -30, 300);
  assert.equal(bad.pass, false); assert.equal(bad.kind, 'info'); assert.equal(bad.code, 'FEET_NOT_LEVEL');
  assert.equal(feetCheck(0, -5, 300).pass, true);
  assert.equal(feetCheck(-6, 0, 300).pass, true); assert.equal(feetCheck(-7, 0, 300).pass, false);
});

test('나13 등신: 머리카락까지 머리로 재서 1.2등신이 된 것은 알리고, 1.6등신 마스코트는 넘긴다', () => {
  const bad = headsCheck(480, 400);
  assert.equal(bad.pass, false); assert.equal(bad.kind, 'info'); assert.equal(bad.value, '1.2등신');
  assert.equal(headsCheck(480, 300).pass, true);
  assert.deepEqual([149, 150, 900, 901].map(h => headsCheck(h, 100).pass), [false, true, true, false]);
});

test('나14 닮음: 팔이 골반에 붙은 리그는 기준 아래, 팔 자세만 다른 기준 그림은 기준 위다', () => {
  // 머리, 앞머리, 다리 둘, 반대쪽 팔과 손은 제자리. 한쪽 팔과 손만 몸통 길이의 0.9배 아래에 있다.
  const rest = [0.03, 0.04, 0.05, 0.05, 0.06, 0.06];
  const wrong = similarity([...rest, 0.9, 0.9]);
  assert.ok(wrong < LIKE_LIMIT.value && wrong > LIKE_ASK, `${wrong}`);
  const pose = similarity([...rest, 0.12, 0.25]);
  assert.ok(pose >= LIKE_LIMIT.value, `${pose}`);
  assert.equal(similarity([0, 0]), 1); assert.equal(similarity([5, 5]), 0);
});

test('나10~나14 기준값: 출처가 있는 것은 등신의 아래 한계 하나뿐이고 나머지는 임시다', () => {
  assert.deepEqual([RATIO_LIMITS.min, RATIO_LIMITS.max, SYMMETRY_LIMIT, FEET_LIMIT, HEADS_LIMITS.min, HEADS_LIMITS.max, LIKE_LIMIT].map(l => l.value), [0.7, 1.4, 0.1, 0.02, 1.5, 9, 0.8]);
  assert.equal(isProvisional(HEADS_LIMITS.min), false);
  for (const l of [RATIO_LIMITS.min, RATIO_LIMITS.max, SYMMETRY_LIMIT, FEET_LIMIT, HEADS_LIMITS.max, LIKE_LIMIT]) assert.ok(isProvisional(l), l.about);
  for (const g of [ratioCheck([{ label: '팔 R', up: 1, lo: 1 }])!, symmetryCheck([{ label: '위팔', r: 1, l: 1 }])!, feetCheck(0, 0, 1), headsCheck(5, 1)]) assert.ok(g.limits!.some(isProvisional), g.id);
});
