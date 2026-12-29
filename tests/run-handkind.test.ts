// 손 종류 게이트: 장갑·기계 손은 증거 두 가지와 검수자 확인 기록이 있어야 리깅한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { anatomyGate } from '../src/core/anatomy.js';
import { evidenceVerdict, type HandReview } from '../src/core/handkind.js';
import { handSizeCheck, type BodySize } from '../src/solve/bodysize.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';

/** 맞는 장갑 증거: 가까운 손 오른손 손등, 먼 손 왼손 손바닥, 엄지 둘 다 화면 오른쪽, 손가락 아래. */
const evidence = (hands: Array<{ id: number; name: string }>, flip = false): Record<string, string> => Object.fromEntries(hands.flatMap(h => {
  const r = h.name === 'hand_R';
  return [
    [`hand_${h.id}_surface`, r ? 'back' : 'palm'],
    [`hand_${h.id}_thumb_drawn`, flip ? 'left' : 'right'],
    [`hand_${h.id}_fingers`, 'down'],
    [`hand_${h.id}_mark`, r ? 'back' : 'palm'],
    [`hand_${h.id}_is`, (r !== flip) ? 'right' : 'left'],
  ];
}));
const reviewOf = (hands: Array<{ id: number; name: string }>, sha: string, flip = false, by = '또렷'): HandReview => ({
  by, at: '2026-12-28T22:50:00+09:00', input_sha256: sha, hand_kind: 'glove',
  hands: Object.fromEntries(hands.map(h => [h.id, {
    side: (h.name === 'hand_R') !== flip ? 'right' as const : 'left' as const,
    surface: h.name === 'hand_R' ? 'back' : 'palm', thumb: flip ? 'left' : 'right', fingers: 'down', mark: h.name === 'hand_R' ? 'back' : 'palm',
  }])),
});

test('손 종류 증거: 엄지·면·표식이 같은 쪽을 가리켜야 하고, 뒤집으면 판정도 뒤집힌다', () => {
  const right = { hand_5_surface: 'back', hand_5_thumb_drawn: 'right', hand_5_fingers: 'down', hand_5_mark: 'back', hand_5_is: 'right' };
  assert.deepEqual(evidenceVerdict(5, right), { side: 'right', agreeing: 3, conflict: false, missing: [], invalid: [] });
  // 그림을 좌우로 뒤집으면 엄지 쪽이 뒤집혀 반대쪽 손으로 판정된다.
  const flipped = { ...right, hand_5_thumb_drawn: 'left', hand_5_is: 'left' };
  assert.equal(evidenceVerdict(5, flipped).side, 'left');
  // 면을 모르고 표식만 알아도 엄지와 표식, 증거 두 가지로 가린다.
  assert.equal(evidenceVerdict(5, { ...right, hand_5_surface: 'unsure' }).agreeing, 2);
  // 표식이 면과 다르면 어긋남, 엄지가 안 보이면 모자람이다.
  assert.equal(evidenceVerdict(5, { ...right, hand_5_mark: 'palm' }).conflict, true);
  const hidden = evidenceVerdict(5, { ...right, hand_5_thumb_drawn: 'hidden' });
  assert.equal(hidden.side, null); assert.ok(hidden.missing.some(m => m.includes('엄지')));
  assert.equal(evidenceVerdict(5, { ...right, hand_5_fingers: 'sideways' }).side, null);
});

test('손 종류 게이트: 증거만으로는 막고, 검수 기록이 맞으면 지나고, 뒤집힌 증거는 떨어진다', () => {
  const hands = [{ name: 'hand_R', id: 5, side: 'R' as const }, { name: 'hand_L', id: 6, side: 'L' as const }];
  const checks = evidence(hands);
  const noReview = anatomyGate(hands, [], [], checks, { handKind: 'glove' });
  assert.equal(noReview.verdict, 'unknown');
  assert.deepEqual(noReview.items.filter(i => i.check === 'hand_side').map(i => i.code), ['HAND_REVIEW_NEEDED', 'HAND_REVIEW_NEEDED']);
  const reviewed = anatomyGate(hands, [], [], checks, { handKind: 'mech', handReview: { 5: 'right', 6: 'left' } });
  assert.ok(reviewed.items.filter(i => i.check === 'hand_side').every(i => i.verdict === 'pass' && i.measured.source === 'review'));
  // 뒤집은 그림의 증거와 그에 맞는 기록을 줘도 반대쪽 손이라 떨어진다.
  const flipped = anatomyGate(hands, [], [], evidence(hands, true), { handKind: 'glove', handReview: { 5: 'left', 6: 'right' } });
  assert.deepEqual(flipped.items.filter(i => i.check === 'hand_side').map(i => i.code), ['HAND_WRONG_SIDE', 'HAND_WRONG_SIDE']);
  // 맨손이라고 선언하고 장갑 증거를 적어도 우회되지 않는다: 모델 판정 없이는 사람 확인이 필요하다.
  const bare = anatomyGate(hands, [], [], checks, { handKind: 'bare' });
  assert.deepEqual(bare.items.filter(i => i.check === 'hand_side').map(i => i.code), ['HAND_HUMAN_NEEDED', 'HAND_HUMAN_NEEDED']);
  // 증거가 모자라면 종류를 선언했어도 막는다.
  const thin = anatomyGate(hands, [], [], { hand_5_is: 'right', hand_6_is: 'left' }, { handKind: 'glove', handReview: { 5: 'right', 6: 'left' } });
  assert.deepEqual(thin.items.filter(i => i.check === 'hand_side').map(i => i.code), ['HAND_EVIDENCE_NEEDED', 'HAND_EVIDENCE_NEEDED']);
  // 사용자 확인 경로로 가도 증거 검사는 건너뛰지 않는다: 증거가 없으면 막고, 증거와 반대면 막고, 증거가 맞으면 지난다.
  const humanThin = anatomyGate(hands, [], [], { hand_5_is: 'right', hand_6_is: 'left' }, { handKind: 'glove', human: { 5: 'right', 6: 'left' } });
  assert.deepEqual(humanThin.items.filter(i => i.check === 'hand_side').map(i => i.code), ['HAND_EVIDENCE_NEEDED', 'HAND_EVIDENCE_NEEDED']);
  const humanAgainst = anatomyGate(hands, [], [], checks, { handKind: 'mech', human: { 5: 'left', 6: 'right' } });
  assert.deepEqual(humanAgainst.items.filter(i => i.check === 'hand_side').map(i => i.code), ['HAND_EVIDENCE_CONFLICT', 'HAND_EVIDENCE_CONFLICT']);
  const humanOk = anatomyGate(hands, [], [], checks, { handKind: 'glove', human: { 5: 'right', 6: 'left' } });
  assert.ok(humanOk.items.filter(i => i.check === 'hand_side').every(i => i.verdict === 'pass' && i.measured.source === 'human'));
});

test('손 종류 크기: 머리만큼 큰 장갑은 걸리고 템플릿대로 줄인 장갑과 기계 손은 지난다', () => {
  const body = (handKind: BodySize['handKind'], head: number, outline: number, width: number): BodySize => ({
    height: 1000, head, handKind,
    hands: [{ side: 'R', outline, width, arm: 332 }, { side: 'L', outline, width, arm: 332 }],
    arms: [{ side: 'R', len: 332 }], legs: [{ side: 'R', len: 491 }], feet: [{ side: 'R', len: 152 }],
  });
  // 료헤이 1차 장갑: 머리 높이의 0.84배 (248/295px를 키 1000·머리 160으로 옮긴 값).
  assert.equal(handSizeCheck(body('glove', 160, 134, 90))!.pass, false);
  // 템플릿 목표: 머리 높이의 0.75배 이하.
  assert.equal(handSizeCheck(body('glove', 160, 120, 80))!.pass, true);
  // 같은 크기를 맨손으로 선언하면 맨손 한계(어른의 1.2배)에 걸린다.
  assert.equal(handSizeCheck(body('bare', 200, 130, 87))!.pass, false);
  assert.equal(handSizeCheck(body('glove', 200, 130, 87))!.pass, true);
  // 모스카 1차 기계 손: 머리 높이의 1.15배 (225/196px를 머리 120으로 옮긴 값)는 걸리고 1.1배 이하는 지난다.
  assert.equal(handSizeCheck(body('mech', 120, 138, 77))!.pass, false);
  assert.equal(handSizeCheck(body('mech', 120, 132, 74))!.pass, true);
});

test('손 종류: 적지 않거나 잘못 적으면 실행을 거부한다', async () => {
  const missing = await run({ thumbs: true }, { handKind: undefined });
  assert.equal(missing.code, EXIT.ERROR); assert.equal(missing.out.reason, 'HAND_KIND_REQUIRED');
  const wrong = await run({ thumbs: true }, { handKind: 'boxing' as never });
  assert.equal(wrong.code, EXIT.ERROR); assert.equal(wrong.out.reason, 'HAND_KIND_REQUIRED');
  // 장갑·기계 손은 만든 쪽 이름이 없으면 거부한다 (검수자와 대조할 수 없어서).
  const noMaker = await run({ thumbs: true }, { handKind: 'glove', madeBy: undefined });
  assert.equal(noMaker.code, EXIT.ERROR); assert.equal(noMaker.out.reason, 'HAND_MAKER_REQUIRED');
  const blankMaker = await run({ thumbs: true }, { handKind: 'mech', madeBy: '  ' });
  assert.equal(blankMaker.code, EXIT.ERROR); assert.equal(blankMaker.out.reason, 'HAND_MAKER_REQUIRED');
});

test('손 종류 끝까지: 장갑 증거만으로는 막고, 검수 기록이 맞으면 점수 상한과 함께 리깅한다', async () => {
  const first = await run({ thumbs: true }, { handKind: 'glove' });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks = evidence(hands);
  const noReview = await runSeen({ thumbs: true }, { handKind: 'glove' }, {}, undefined, checks);
  assert.equal(noReview.code, EXIT.NEEDS_INPUT, JSON.stringify(noReview.out));
  assert.ok(!(await exists(join(noReview.dir, 'candidates'))));
  assert.deepEqual(stopped(noReview).anatomy.items.filter(i => i.code === 'HAND_REVIEW_NEEDED').map(i => i.id), hands.map(h => h.id));
  assert.ok(stopped(noReview).next.some(n => n.includes('--hand-review')), JSON.stringify(stopped(noReview).next));
  // 다른 그림의 기록은 재사용할 수 없다.
  const sha = createHash('sha256').update(await readFile(first.sheet)).digest('hex');
  await assert.rejects(runSeen({ thumbs: true }, { handKind: 'glove', handReview: reviewOf(hands, '0'.repeat(64)) }, {}, undefined, checks), /입력 해시가 지금 입력과 달라요/);
  const ok = await runSeen({ thumbs: true }, { handKind: 'glove', handReview: reviewOf(hands, sha) }, {}, undefined, checks);
  // 인형 손 비율 때문에 확인 필요(5)로 끝날 수 있지만, 사전 검수를 지나 리깅까지 가야 한다.
  assert.ok(ok.code === EXIT.OK || ok.code === EXIT.REVIEW, JSON.stringify(ok.out));
  assert.ok(await exists(join(ok.dir, 'candidates', '1', 'rig.json')));
  assert.equal(ok.report!.hand_kind, 'glove');
  assert.equal(ok.report!.made_by, '말랑');
  assert.equal(ok.report!.hand_review!.by, '또렷');
  // 만든 쪽이 검수자로 적어 낸 기록은 거부한다 (공백·대소문자만 바꿔도 같다).
  await assert.rejects(runSeen({ thumbs: true }, { handKind: 'glove', handReview: reviewOf(hands, sha, false, ' 말랑 ') }, {}, undefined, checks), /검수자.*만든 쪽.*같아요/);
  assert.ok(ok.report!.anatomy.items.filter(i => i.check === 'hand_side').every(i => i.verdict === 'pass' && i.measured.source === 'review'));
  assert.ok(ok.report!.candidates[0].score <= 94.9, `검수 기록으로 지나간 손은 점수 상한: ${ok.report!.candidates[0].score}`);
  assert.ok(ok.report!.notices.some(n => n.code === 'HAND_REVIEW_NEEDED'), '보고서에 검수 기록으로 통과했다고 남는다');
});

test('손 종류 끝까지: 실제 손 그림을 좌우로 뒤집으면 옛 기록은 무효고, 증거를 다시 적어도 떨어진다', async () => {
  // 맞는 그림: 엄지가 화면 오른쪽에 그려진 손. 검수 기록이 맞으면 지난다 (위 시험에서 확인).
  const good = await run({ thumbs: true }, { handKind: 'glove' });
  const hands = stopped(good).parts.filter(p => p.role === 'hand');
  const goodSha = createHash('sha256').update(await readFile(good.sheet)).digest('hex');
  // 뒤집은 그림: 답이 아니라 손 파츠 그림의 픽셀 자체를 좌우로 뒤집는다 (엄지가 화면 왼쪽으로 간다).
  const flippedFirst = await run({ thumbs: true, mirror: ['hand_R', 'hand_L'] }, { handKind: 'glove' });
  const flippedHands = stopped(flippedFirst).parts.filter(p => p.role === 'hand');
  assert.deepEqual(flippedHands.map(h => h.name), hands.map(h => h.name), '뒤집어도 파츠 이름과 번호는 같다');
  const flippedSha = createHash('sha256').update(await readFile(flippedFirst.sheet)).digest('hex');
  assert.notEqual(flippedSha, goodSha, '실제로 뒤집은 그림이라 입력 지문이 다르다');
  // (가) 뒤집은 그림에 맞는 그림의 옛 검수 기록을 쓰면 지문이 달라 거부한다.
  await assert.rejects(
    runSeen({ thumbs: true, mirror: ['hand_R', 'hand_L'] }, { handKind: 'glove', handReview: reviewOf(flippedHands, goodSha) }, {}, undefined, evidence(flippedHands)),
    /입력 해시가 지금 입력과 달라요/);
  // (나) 뒤집은 그림에 맞춰 증거 답을 정직하게 다시 적고 검수 기록도 새로 써도, 쪽이 반대라 떨어진다.
  const r = await runSeen({ thumbs: true, mirror: ['hand_R', 'hand_L'] }, { handKind: 'glove', handReview: reviewOf(flippedHands, flippedSha, true) }, {}, undefined, evidence(flippedHands, true));
  assert.equal(r.code, EXIT.BLOCKED, JSON.stringify(r.out));
  assert.deepEqual(stopped(r).anatomy.items.filter(i => i.code === 'HAND_WRONG_SIDE').map(i => i.part), ['hand_R', 'hand_L']);
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '뒤집은 그림은 리깅하지 않는다');
});

test('손 종류 끝까지: 사용자 확인 경로로 가도 증거가 없으면 막는다', async () => {
  const first = await run({ thumbs: true }, { handKind: 'glove' });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const humanHands = Object.fromEntries(hands.map(h => [h.id, h.name === 'hand_R' ? 'right' as const : 'left' as const]));
  // 증거 답 없이 사용자 확인만 주면 막힌다.
  const thin = await runSeen({ thumbs: true }, { handKind: 'glove', humanHands }, {}, undefined, {});
  assert.equal(thin.code, EXIT.NEEDS_INPUT, JSON.stringify(thin.out));
  assert.deepEqual(stopped(thin).anatomy.items.filter(i => i.code === 'HAND_EVIDENCE_NEEDED').map(i => i.id), hands.map(h => h.id));
  // 증거가 맞으면 사용자 확인 경로로 지난다 (점수 상한은 그대로다).
  const ok = await runSeen({ thumbs: true }, { handKind: 'glove', humanHands }, {}, undefined, evidence(hands));
  assert.ok(ok.code === EXIT.OK || ok.code === EXIT.REVIEW, JSON.stringify(ok.out));
  assert.ok(ok.report!.anatomy.items.filter(i => i.check === 'hand_side').every(i => i.verdict === 'pass' && i.measured.source === 'human'));
  assert.ok(ok.report!.candidates[0].score <= 94.9, `사용자 확인으로 지나간 손은 점수 상한: ${ok.report!.candidates[0].score}`);
});
