// 해부학 사전 검수의 규칙을 값으로 시험한다 (그림 없이, 잰 값만 넣어서).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anatomyGate, LimbInput, HandInput, DirectionFinding, ARM_END_RATIO, ARM_TOP_WRIST, ARM_STRAIGHT, BEND_LIMIT, FOOT_CLEAR } from '../src/core/anatomy.js';
import type { LimbLandmarks, HandLandmarks } from '../src/core/landmarks.js';
import { explain } from '../src/core/problems.js';

interface LimbSpec { bend?: number; top?: number; bottom?: number; foot?: 1 | -1; lean?: number }
/** 잰 값만으로 팔다리 하나를 만든다. bend는 굽은 각도(도, 팔은 양수가 거꾸로), top과 bottom은 두 끝의 폭. */
function limb(name: string, spec: LimbSpec = {}): LimbInput {
  const L = 200, tb = 100;
  const mid = new Float32Array(L), wid = new Float32Array(L);
  const k = Math.tan((spec.bend ?? 0) * Math.PI / 180);
  for (let t = 0; t < L; t++) { mid[t] = t > tb ? (t - tb) * k : 0; wid[t] = t < L / 2 ? (spec.top ?? 50) : (spec.bottom ?? 40); }
  const landmarks = {
    kind: name.startsWith('arm') ? 'arm' : 'leg', profile: { L, mid, wid }, capRadius: 12, topWidth: spec.top ?? 50, distalWidth: spec.bottom ?? 40,
    prox: [], bend: [{ x: 0, y: 0, cue: '', prior: 1, t: tb }], dist: [{ x: 0, y: 0, cue: '', prior: 1, t: 190 }], bendWidth: 45, notes: [],
    ...(spec.foot ? { foot: { heel: [0, 0], toe: [0, 0], soleY: 0, length: 40, forward: spec.foot, lean: spec.lean ?? 0.4 } } : {}),
  } as unknown as LimbLandmarks;
  return { name, id: name.endsWith('_R') ? 1 : 2, side: name.endsWith('_R') ? 'R' : 'L', landmarks };
}
const hand = (side: 'R' | 'L', wristWidth: number): HandInput => ({ name: `hand_${side}`, id: side === 'R' ? 5 : 6, side, landmarks: { wristWidth, profile: { L: 4, hi: new Float32Array(4), lo: new Float32Array(4) } } as unknown as HandLandmarks });
const finding = (part: string, verdict: 'pass' | 'fail' | 'unknown', code?: string): DirectionFinding => ({ part, id: 9, verdict, code, asDrawn: 0.7, mirrored: verdict === 'pass' ? 0.5 : verdict === 'fail' ? 0.85 : 0.69, why: '' });
const codes = (r: ReturnType<typeof anatomyGate>): string[] => r.items.filter(i => i.code).map(i => `${i.part}:${i.code}`);

test('팔의 위아래: 아래쪽 끝이 1.4배 이상 넓고 위쪽 끝이 손목만큼 가늘면 뒤바뀐 팔로 보고 리깅을 막는다', () => {
  assert.equal(ARM_END_RATIO, 1.4);
  assert.equal(ARM_TOP_WRIST, 1.25);
  // 바른 팔: 어깨 쪽(위)이 넓다.
  const ok = anatomyGate([hand('R', 40)], [limb('arm_R', { top: 70, bottom: 42 })], [], undefined);
  assert.equal(ok.verdict, 'pass');
  assert.ok(ok.items.some(i => i.check === 'arm_ends' && i.verdict === 'pass'));
  // 뒤바뀐 팔: 위가 손목(40)만큼 가늘고 아래가 1.67배 넓다.
  const bad = anatomyGate([hand('R', 40)], [limb('arm_R', { top: 42, bottom: 70 })], [], undefined);
  assert.equal(bad.verdict, 'fail');
  const it = bad.items.find(i => i.code === 'ARM_UPSIDE_DOWN')!;
  assert.equal(it.blocking, true);
  assert.equal(it.part, 'arm_R');
  assert.ok(!bad.items.some(i => i.check === 'arm_bend' && i.part === 'arm_R'), '뒤바뀐 팔은 굽은 방향을 따로 재지 않는다');
});

test('팔의 위아래: 경계값. 폭 비가 1.4에 못 미치거나, 위쪽 끝이 손목보다 1.25배 넘게 넓으면 막지 않는다', () => {
  // 폭 비 1.39: 통과. 1.40: 불합격.
  assert.equal(anatomyGate([hand('R', 100)], [limb('arm_R', { top: 100, bottom: 139 })], [], undefined).verdict, 'pass');
  assert.equal(anatomyGate([hand('R', 100)], [limb('arm_R', { top: 100, bottom: 140 })], [], undefined).verdict, 'fail');
  // 소매 끝이 넓은 옷(아래가 1.5배)이라도 위쪽 끝이 손목(60)보다 1.25배 넘게(76) 넓으면 어깨로 본다.
  assert.equal(anatomyGate([hand('R', 60)], [limb('arm_R', { top: 76, bottom: 114 })], [], undefined).verdict, 'pass');
  assert.equal(anatomyGate([hand('R', 60)], [limb('arm_R', { top: 75, bottom: 113 })], [], undefined).verdict, 'fail');
});

test('팔의 위아래: 견줄 손 파츠가 없으면 폭만으로는 막지 않고 알리기만 한다', () => {
  // 손이 팔과 한 장으로 그려졌거나 소매 끝이 넓은 옷이면 아래쪽 끝이 넓을 수 있다.
  const r = anatomyGate([], [limb('arm_R', { top: 50, bottom: 80 })], [], undefined);
  assert.equal(r.verdict, 'pass');
  const it = r.items.find(i => i.check === 'arm_ends')!;
  assert.equal(it.verdict, 'unknown');
  assert.equal(it.blocking, false);
  assert.equal(it.code, 'ARM_DIRECTION_UNVERIFIED');
  // 같은 팔이라도 손이 있고 위쪽 끝이 손목만큼 가늘면 막는다.
  assert.equal(anatomyGate([hand('R', 48)], [limb('arm_R', { top: 50, bottom: 80 })], [], undefined).verdict, 'fail');
  // 다른 쪽 손만 있으면 견줄 손이 없는 것이다.
  assert.equal(anatomyGate([hand('L', 48)], [limb('arm_R', { top: 50, bottom: 80 })], [], undefined).verdict, 'pass');
});

test('보는 쪽: 두 발끝이 모두 왼쪽이면 왼쪽을 보는 시트로 보고 리깅을 막는다', () => {
  const left = anatomyGate([], [], [limb('leg_R', { foot: -1 }), limb('leg_L', { foot: -1 })], undefined);
  assert.equal(left.verdict, 'fail');
  assert.deepEqual(codes(left), ['leg_R:FACING_LEFT']);
  assert.ok(left.items.find(i => i.code === 'FACING_LEFT')!.blocking);
  const right = anatomyGate([], [], [limb('leg_R', { foot: 1 }), limb('leg_L', { foot: 1 })], undefined);
  assert.equal(right.verdict, 'pass');
  assert.ok(right.items.some(i => i.check === 'facing' && i.verdict === 'pass'));
});

test('보는 쪽: 발끝 쪽이 또렷할 때만 막는다. 좌우가 같은 발은 왼쪽으로 재져도 알리기만 한다', () => {
  assert.equal(FOOT_CLEAR, 0.15);
  const feet = (lean: number, lean2 = lean) => [limb('leg_R', { foot: -1, lean }), limb('leg_L', { foot: -1, lean: lean2 })];
  // 두 발 모두 0.15 이상: 불합격.
  assert.equal(anatomyGate([], [], feet(0.15), undefined).verdict, 'fail');
  assert.ok(anatomyGate([], [], feet(0.15), undefined).items.some(i => i.code === 'FACING_LEFT' && i.measured.foot_lean === 0.15));
  // 한 발이라도 0.15에 못 미치면 (둥근 발): 알리기만 하고 막지 않는다.
  for (const r of [anatomyGate([], [], feet(0.14), undefined), anatomyGate([], [], feet(0.4, 0.0), undefined)]) {
    assert.equal(r.verdict, 'pass');
    const it = r.items.find(i => i.check === 'facing')!;
    assert.equal(it.verdict, 'unknown');
    assert.equal(it.blocking, false);
    assert.equal(it.code, 'FACING_UNVERIFIED');
  }
  // 오른쪽으로 재진 발은 또렷하지 않아도 알리지 않는다 (실제 그림의 다리 다섯에 하나는 0.15에 못 미친다).
  const right = anatomyGate([], [], [limb('leg_R', { foot: 1, lean: 0.03 }), limb('leg_L', { foot: 1, lean: 0.03 })], undefined);
  assert.ok(right.items.some(i => i.check === 'facing' && i.verdict === 'pass'));
  assert.ok(!right.items.some(i => i.code === 'FACING_UNVERIFIED'));
});

test('보는 쪽: 사람이 직접 확인했다고 적은 답이 있으면 왼쪽으로 재져도 막지 않는다', () => {
  const feet = [limb('leg_R', { foot: -1 }), limb('leg_L', { foot: -1 })];
  assert.equal(anatomyGate([], [], feet, { facing: 'right', facing_by: 'human' }).verdict, 'pass');
  // 비서의 답만으로는 넘기지 못한다.
  assert.equal(anatomyGate([], [], feet, { facing: 'right' }).verdict, 'fail');
  assert.equal(anatomyGate([], [], feet, { facing_by: 'human' }).verdict, 'fail');
});

test('보는 쪽: 한 발만 왼쪽이면 뒤집힌 다리로 잡고, 다리가 하나뿐이면 보는 쪽을 따지지 않는다', () => {
  const mixed = anatomyGate([], [], [limb('leg_R', { foot: -1 }), limb('leg_L', { foot: 1 })], undefined);
  assert.equal(mixed.verdict, 'fail');
  assert.deepEqual(codes(mixed), ['leg_R:FOOT_BACKWARD']);
  const single = anatomyGate([], [], [limb('leg_R', { foot: -1 })], undefined);
  assert.equal(single.verdict, 'pass');
  assert.ok(!single.items.some(i => i.check === 'facing'));
});

test('기준 그림과 견준 방향: 뒤집힌 파츠는 리깅을 막고, 가리지 못한 파츠는 알리기만 한다', () => {
  const blocked = anatomyGate([], [], [], undefined, { direction: [finding('torso', 'fail', 'PART_MIRRORED'), finding('head', 'unknown')], directionMargin: 0.08 });
  assert.equal(blocked.verdict, 'fail');
  const torso = blocked.items.find(i => i.part === 'torso')!;
  assert.equal(torso.check, 'direction');
  assert.equal(torso.code, 'PART_MIRRORED');
  assert.equal(torso.blocking, true);
  assert.equal(torso.measured.margin_needed, 0.08);
  const head = blocked.items.find(i => i.part === 'head')!;
  assert.equal(head.verdict, 'unknown');
  assert.equal(head.blocking, false);
  assert.equal(head.code, 'DIRECTION_UNVERIFIED');
  // 가리지 못한 파츠만 있으면 통과다 (가려졌거나 좌우가 같은 모양일 수 있다).
  const open = anatomyGate([], [], [], undefined, { direction: [finding('head', 'unknown'), finding('torso', 'pass')] });
  assert.equal(open.verdict, 'pass');
});

test('팔꿈치 방향: 기준 그림이 확인해 주지 않은 팔이 3.5도 넘게 거꾸로 휘어 있으면 알리되 막지는 않는다', () => {
  assert.equal(ARM_STRAIGHT, 3.5);
  assert.equal(BEND_LIMIT, 10);
  const arm = (bend: number) => [limb('arm_R', { bend })];
  // 5도 거꾸로 + 기준 그림이 가리지 못함: 알림 (막지 않음).
  const noted = anatomyGate([], arm(5), [], undefined, { direction: [finding('arm_R', 'unknown')] });
  assert.equal(noted.verdict, 'pass');
  const it = noted.items.find(i => i.code === 'ARM_DIRECTION_UNVERIFIED')!;
  assert.equal(it.verdict, 'unknown');
  assert.equal(it.blocking, false);
  // 5도 거꾸로 + 기준 그림이 같은 방향이라고 확인: 알림 없음.
  const confirmed = anatomyGate([], arm(5), [], undefined, { direction: [finding('arm_R', 'pass')] });
  assert.ok(!confirmed.items.some(i => i.code === 'ARM_DIRECTION_UNVERIFIED'));
  // 3도 거꾸로: 곧은 팔로 친다. 경계는 3.5도.
  const straight = anatomyGate([], arm(3), [], undefined, { direction: [finding('arm_R', 'unknown')] });
  assert.ok(!straight.items.some(i => i.code === 'ARM_DIRECTION_UNVERIFIED'));
  assert.ok(!anatomyGate([], arm(3.4), [], undefined, { direction: [finding('arm_R', 'unknown')] }).items.some(i => i.code === 'ARM_DIRECTION_UNVERIFIED'));
  assert.ok(anatomyGate([], arm(3.6), [], undefined, { direction: [finding('arm_R', 'unknown')] }).items.some(i => i.code === 'ARM_DIRECTION_UNVERIFIED'));
  // 기준 그림과 견준 판정이 없으면(그림만 본 첫 검수) 알림을 붙이지 않는다.
  assert.ok(!anatomyGate([], arm(5), [], undefined).items.some(i => i.code === 'ARM_DIRECTION_UNVERIFIED'));
  // 12도 거꾸로: 기준 그림이 뭐라 하든 불합격.
  const broken = anatomyGate([], arm(12), [], undefined, { direction: [finding('arm_R', 'pass')] });
  assert.equal(broken.verdict, 'fail');
  assert.deepEqual(codes(broken).filter(c => c.includes('ARM_BENT')), ['arm_R:ARM_BENT_BACKWARD']);
});

test('문제 코드 설명: 새로 생긴 코드마다 뜻과 고치는 법이 있다', () => {
  for (const code of ['REFERENCE_NEEDED', 'ATTACH_UNSURE', 'ATTACH_NOT_FOUND', 'PART_MIRRORED', 'REF_FACING_MISMATCH', 'ARM_UPSIDE_DOWN', 'FACING_LEFT', 'FACING_UNVERIFIED', 'DIRECTION_UNVERIFIED', 'ARM_DIRECTION_UNVERIFIED', 'PROP_DROPPED']) {
    const d = explain(code);
    assert.ok(d && d.title && d.meaning && d.fix, code);
  }
  assert.equal(explain('PART_MIRRORED')!.kind, 'parts');
  assert.equal(explain('REFERENCE_NEEDED')!.kind, 'input');
  assert.equal(explain('REF_FACING_MISMATCH')!.kind, 'input', '보는 쪽이 반대인 것은 그림을 다시 그릴 일이 아니다');
});
