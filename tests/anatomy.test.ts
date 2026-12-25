// 해부학 사전 검수의 규칙을 값으로 시험한다 (그림 없이, 잰 값만 넣어서).
// 테스트 이름 앞의 나2, 나3 ...은 검사 기준표의 번호다. 검사마다 표의 "잡아야 할 틀린 예"와 "막으면 안 되는 맞는 예"를 넣는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anatomyGate, lookAnswer, gateLookId, anatomyLines, GATE_LIMITS, SELF_SYMMETRIC, LimbInput, HandInput, DirectionFinding, ARM_END_RATIO, ARM_TOP_WRIST, BEND_LIMIT, ELBOW_WARN, ELBOW_ERROR, KNEE_WARN, KNEE_ERROR, FOOT_CLEAR } from '../src/core/anatomy.js';
import type { LimbLandmarks, HandLandmarks } from '../src/core/landmarks.js';
import { explain } from '../src/core/problems.js';
import { judge, lookId, isProvisional } from '../src/core/verdict.js';

/** 질문 이름. 표 번호와 어디(파츠 이름, 두 발끝은 feet, 시트는 sheet)로 정해진다. */
const L = gateLookId;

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


const ans = (r: ReturnType<typeof anatomyGate>, check: string, part?: string) => r.items.find(i => i.check === check && (!part || i.part === part))!;

test('눈으로 본 답: ok와 problem만 답으로 치고, unsure와 빈칸은 답하지 않은 것으로 친다', () => {
  assert.equal(lookAnswer({ a: 'ok' }, 'a'), 'ok');
  assert.equal(lookAnswer({ a: 'problem' }, 'a'), 'problem');
  assert.equal(lookAnswer({ a: 'unsure' }, 'a'), null);
  assert.equal(lookAnswer({ a: 'yes' }, 'a'), null);
  assert.equal(lookAnswer({}, 'a'), null);
  assert.equal(lookAnswer(undefined, 'a'), null);
});

test('나2 팔꿈치: 22도 넘게 거꾸로 꺾인 팔은 리깅을 막고, 10도에서 22도는 그림을 보고 답해야 합격이다', () => {
  assert.equal(ELBOW_WARN, 10);
  assert.equal(ELBOW_ERROR, 22);
  assert.equal(BEND_LIMIT, 10);
  const gate = (bend: number, checks?: Record<string, string>) => anatomyGate([], [limb('arm_R', { bend })], [], checks);
  // 틀린 예: 아래팔이 등 쪽으로 30도 꺾인 팔. 불합격.
  const broken = gate(30);
  assert.equal(broken.verdict, 'fail');
  const b = ans(broken, 'arm_bend');
  assert.equal(b.code, 'ARM_BENT_BACKWARD');
  assert.equal(b.grade, 'error');
  assert.equal(b.blocking, true);
  assert.equal(b.table, '나2');
  // 맞는 예: 7도쯤 젖혀 보이는 곧은 팔. 통과하고 묻지 않는다.
  const fine = gate(7);
  assert.equal(fine.verdict, 'pass');
  assert.equal(ans(fine, 'arm_bend').verdict, 'pass');
  assert.equal(ans(fine, 'arm_bend').look, undefined);
  // 경계: 10도까지 통과, 10도를 넘으면 경고, 22도까지 경고, 22도를 넘으면 오류.
  assert.equal(ans(gate(9.4), 'arm_bend').verdict, 'pass');
  assert.equal(ans(gate(10.6), 'arm_bend').grade, 'warn');
  assert.equal(ans(gate(21.9), 'arm_bend').grade, 'warn');
  assert.equal(ans(gate(22.6), 'arm_bend').grade, 'error');
  // 경고: 리깅은 막지 않지만(verdict pass, blocking false) 답할 질문이 남는다.
  const warned = gate(15);
  assert.equal(warned.verdict, 'pass');
  const w = ans(warned, 'arm_bend');
  assert.equal(w.verdict, 'unknown');
  assert.equal(w.blocking, false);
  assert.equal(w.code, 'ARM_BEND_REVIEW');
  assert.equal(w.look, L('나2', 'arm_R'));
  assert.match(w.ask!, /거꾸로 젖혀져/);
  // 그림을 보고 ok라고 답하면 통과, problem이라고 답하면 불합격.
  assert.equal(ans(gate(15, { [L('나2', 'arm_R')]: 'ok' }), 'arm_bend').verdict, 'pass');
  const said = gate(15, { [L('나2', 'arm_R')]: 'problem' });
  assert.equal(said.verdict, 'fail');
  assert.equal(ans(said, 'arm_bend').code, 'ARM_BENT_BACKWARD');
  // unsure는 답이 아니다.
  assert.equal(ans(gate(15, { [L('나2', 'arm_R')]: 'unsure' }), 'arm_bend').verdict, 'unknown');
  // 앞으로 굽은 팔(정상 방향)은 얼마든지 통과.
  assert.equal(ans(gate(-40), 'arm_bend').verdict, 'pass');
});

test('나3 무릎: 19도 넘게 앞으로 꺾인 다리는 리깅을 막고, 10도에서 19도는 그림을 보고 답해야 합격이다', () => {
  assert.equal(KNEE_WARN, 10);
  assert.equal(KNEE_ERROR, 19);
  // 다리는 정강이가 뒤로(양수) 굽는 것이 정상이라, 앞으로 꺾인 각도는 음수로 넣는다.
  const gate = (forward: number, checks?: Record<string, string>) => anatomyGate([], [], [limb('leg_R', { bend: -forward })], checks);
  // 틀린 예: 정강이가 앞으로 30도 꺾인 다리.
  const broken = gate(30);
  assert.equal(broken.verdict, 'fail');
  assert.equal(ans(broken, 'leg_bend').code, 'LEG_BENT_FORWARD');
  assert.equal(ans(broken, 'leg_bend').grade, 'error');
  assert.equal(ans(broken, 'leg_bend').table, '나3');
  // 맞는 예: 살짝 젖혀 선 다리 5도.
  assert.equal(ans(gate(5), 'leg_bend').verdict, 'pass');
  // 경계.
  assert.equal(ans(gate(9.4), 'leg_bend').verdict, 'pass');
  assert.equal(ans(gate(10.6), 'leg_bend').grade, 'warn');
  assert.equal(ans(gate(18.9), 'leg_bend').grade, 'warn');
  assert.equal(ans(gate(19.6), 'leg_bend').grade, 'error');
  const w = ans(gate(14), 'leg_bend');
  assert.equal(w.blocking, false);
  assert.equal(w.code, 'LEG_BEND_REVIEW');
  assert.equal(w.look, L('나3', 'leg_R'));
  assert.equal(gate(14).verdict, 'pass', '경고는 리깅을 막지 않는다');
  assert.equal(gate(14, { [L('나3', 'leg_R')]: 'problem' }).verdict, 'fail');
  assert.equal(ans(gate(14, { [L('나3', 'leg_R')]: 'ok' }), 'leg_bend').verdict, 'pass');
});

test('나4 발끝: 두 발끝이 서로 반대면 리깅을 막고, 둥근 발이라 알 수 없으면 묻는다', () => {
  const legs = (r: 1 | -1, l: 1 | -1, lean = 0.4, lean2 = lean) => [limb('leg_R', { foot: r, lean }), limb('leg_L', { foot: l, lean: lean2 })];
  // 틀린 예: 한 다리만 좌우로 뒤집힌 시트 (발끝이 또렷이 서로 반대).
  const flipped = anatomyGate([], [], legs(-1, 1), undefined);
  assert.equal(flipped.verdict, 'fail');
  assert.deepEqual(codes(flipped), ['leg_R:FOOT_BACKWARD']);
  assert.equal(ans(flipped, 'foot_dir').grade, 'error');
  assert.equal(ans(flipped, 'foot_dir').table, '나4');
  // 맞는 예: 두 발이 모두 오른쪽을 보는 시트.
  const fine = anatomyGate([], [], legs(1, 1), undefined);
  assert.equal(fine.verdict, 'pass');
  assert.ok(fine.items.filter(i => i.check === 'foot_dir').every(i => i.verdict === 'pass'));
  // 둥근 발(또렷한 정도가 0.15에 못 미침): 같은 쪽으로 재졌든 반대로 재졌든 계산으로 정하지 않고 묻는다.
  assert.equal(FOOT_CLEAR, 0.15);
  for (const g of [anatomyGate([], [], legs(1, 1, 0.14), undefined), anatomyGate([], [], legs(-1, 1, 0.4, 0.03), undefined)]) {
    assert.equal(g.verdict, 'unknown');
    const it = ans(g, 'foot_dir');
    assert.equal(it.grade, 'ask');
    assert.equal(it.blocking, true);
    assert.equal(it.code, 'FOOT_DIR_UNSURE');
    assert.equal(it.look, L('나4', 'feet'));
  }
  // 0.15부터는 계산으로 판정한다.
  assert.ok(anatomyGate([], [], legs(1, 1, 0.15), undefined).items.filter(i => i.check === 'foot_dir').every(i => i.verdict === 'pass'));
  // 답: 같은 쪽이면 통과, 반대쪽이면 불합격.
  assert.equal(ans(anatomyGate([], [], legs(-1, 1, 0.05), { [L('나4', 'feet')]: 'ok', [L('나7', 'sheet')]: 'ok' }), 'foot_dir').verdict, 'pass');
  const said = anatomyGate([], [], legs(-1, 1, 0.05), { [L('나4', 'feet')]: 'problem' });
  assert.equal(said.verdict, 'fail');
  assert.equal(ans(said, 'foot_dir').code, 'FOOT_BACKWARD');
  // 다리가 하나뿐이면 견줄 발이 없어 따지지 않는다.
  assert.ok(!anatomyGate([], [], [limb('leg_R', { foot: -1 })], undefined).items.some(i => i.check === 'foot_dir' || i.check === 'facing'));
});

test('나7 보는 쪽: 두 발끝이 모두 왼쪽이면 묻고, 왼쪽을 보는 시트라고 답하면 리깅을 막는다', () => {
  const legs = (r: 1 | -1, l: 1 | -1, lean = 0.4) => [limb('leg_R', { foot: r, lean }), limb('leg_L', { foot: l, lean })];
  // 틀린 예: 시트를 통째로 좌우로 뒤집음 (두 발끝이 또렷이 왼쪽). 숫자만으로 불합격을 내지 않고, 멈추고 묻는다.
  const left = anatomyGate([], [], legs(-1, -1), undefined);
  assert.equal(left.verdict, 'unknown');
  const it = ans(left, 'facing');
  assert.equal(it.grade, 'ask');
  assert.equal(it.blocking, true);
  assert.equal(it.code, 'FACING_UNSURE');
  assert.equal(it.look, L('나7', 'sheet'));
  assert.equal(it.table, '나7');
  assert.match(it.ask!, /왼쪽을 향해 보여요/);
  // 왼쪽을 보는 시트라고 답하면 불합격 (시트와 기준 그림을 뒤집어야 한다).
  const said = anatomyGate([], [], legs(-1, -1), { [L('나7', 'sheet')]: 'problem' });
  assert.equal(said.verdict, 'fail');
  assert.deepEqual(codes(said), ['leg_R:FACING_LEFT']);
  // 도구가 잘못 본 것이고 오른쪽을 보는 시트가 맞다고 답하면 통과.
  assert.equal(anatomyGate([], [], legs(-1, -1), { [L('나7', 'sheet')]: 'ok' }).verdict, 'pass');
  // 맞는 예: 오른쪽을 보는 시트. 묻지 않는다.
  const right = anatomyGate([], [], legs(1, 1), undefined);
  assert.equal(right.verdict, 'pass');
  assert.equal(ans(right, 'facing').verdict, 'pass');
  assert.equal(ans(right, 'facing').look, undefined);
  // 둥근 발: 어느 쪽으로 재졌든 묻는다.
  assert.equal(ans(anatomyGate([], [], legs(1, 1, 0.1), undefined), 'facing').code, 'FACING_UNSURE');
  assert.equal(ans(anatomyGate([], [], legs(-1, -1, 0.1), undefined), 'facing').code, 'FACING_UNSURE');
  // 두 발끝이 서로 다르면 보는 쪽은 나4가 먼저 가린다.
  assert.equal(ans(anatomyGate([], [], legs(-1, 1), undefined), 'facing').verdict, 'pass');
});

test('나6 팔의 위아래: 아래쪽 끝이 1.4배 넘게 넓고 위쪽 끝이 손목만큼 가늘면 묻고, 뒤바뀌었다고 답하면 리깅을 막는다', () => {
  assert.equal(ARM_END_RATIO, 1.4);
  assert.equal(ARM_TOP_WRIST, 1.25);
  const gate = (top: number, bottom: number, wrist: number | null, checks?: Record<string, string>) => anatomyGate(wrist ? [hand('R', wrist)] : [], [limb('arm_R', { top, bottom })], [], checks);
  // 틀린 예: 180도 돌아간 팔 (위가 손목 40만큼 가늘고 아래가 1.67배 넓다). 기준값이 잠정이라 숫자만으로 막지 않고 묻는다.
  const turned = gate(42, 70, 40);
  assert.equal(turned.verdict, 'unknown');
  const it = ans(turned, 'arm_ends');
  assert.equal(it.grade, 'ask');
  assert.equal(it.blocking, true);
  assert.equal(it.code, 'ARM_ENDS_UNSURE');
  assert.equal(it.look, L('나6', 'arm_R'));
  assert.equal(it.table, '나6');
  assert.ok(!turned.items.some(i => i.check === 'arm_bend'), '위아래를 모르는 팔은 굽은 방향을 재지 않는다');
  // 그림을 보고 뒤바뀌었다고 답하면 불합격.
  const said = gate(42, 70, 40, { [L('나6', 'arm_R')]: 'problem' });
  assert.equal(said.verdict, 'fail');
  assert.equal(ans(said, 'arm_ends').code, 'ARM_UPSIDE_DOWN');
  // 맞는 예: 소매 끝이 넓은 도포. 같은 값으로 재지지만, 그림을 보고 어깨가 위라고 답하면 통과하고 굽은 방향도 잰다.
  const sleeve = gate(42, 70, 40, { [L('나6', 'arm_R')]: 'ok' });
  assert.equal(sleeve.verdict, 'pass');
  assert.ok(sleeve.items.some(i => i.check === 'arm_bend'));
  // 바른 팔: 어깨 쪽(위)이 넓다. 묻지 않는다.
  assert.equal(ans(gate(70, 42, 40), 'arm_ends').verdict, 'pass');
  // 경계: 폭 비 1.39는 통과, 1.40부터 묻는다. 위쪽 끝이 손목의 1.25배보다 넓으면(76/60) 어깨로 보고 묻지 않는다.
  assert.equal(ans(gate(100, 139, 100), 'arm_ends').verdict, 'pass');
  assert.equal(ans(gate(100, 140, 100), 'arm_ends').verdict, 'unknown');
  assert.equal(ans(gate(76, 114, 60), 'arm_ends').verdict, 'pass');
  assert.equal(ans(gate(75, 113, 60), 'arm_ends').verdict, 'unknown');
  // 견줄 손 파츠가 없으면 폭 비만으로 묻는다 (다른 쪽 손은 견줄 손이 아니다).
  assert.equal(ans(gate(50, 80, null), 'arm_ends').code, 'ARM_ENDS_UNSURE');
  assert.equal(ans(anatomyGate([hand('L', 48)], [limb('arm_R', { top: 50, bottom: 80 })], [], undefined), 'arm_ends').code, 'ARM_ENDS_UNSURE');
});

test('나5 좌우 뒤집힘: 뒤집힌 파츠는 리깅을 막고, 가리지 못한 파츠는 묻는다', () => {
  // 틀린 예: 얼굴을 좌우로 뒤집은 시트 (기준 그림에 뒤집어 맞춘 쪽이 또렷이 높다).
  const blocked = anatomyGate([], [], [], undefined, { direction: [finding('head', 'fail', 'PART_MIRRORED'), finding('torso', 'pass')], directionMargin: 0.08 });
  assert.equal(blocked.verdict, 'fail');
  const head = ans(blocked, 'direction', 'head');
  assert.equal(head.code, 'PART_MIRRORED');
  assert.equal(head.grade, 'error');
  assert.equal(head.blocking, true);
  assert.equal(head.table, '나5');
  assert.equal(head.measured.margin_needed, 0.08);
  assert.equal(ans(blocked, 'direction', 'torso').verdict, 'pass');
  // 맞는 예: 좌우가 같은 뒷머리. 뒤집어 그려도 같은 그림이라 묻지 않고 지나간다.
  const alike: DirectionFinding = { ...finding('hair_back', 'unknown'), symmetry: 0.97 };
  const same = anatomyGate([], [], [], undefined, { direction: [alike] });
  assert.equal(same.verdict, 'pass');
  assert.equal(ans(same, 'direction', 'hair_back').measured.confirmed_by, 'symmetry');
  assert.equal(ans(same, 'direction', 'hair_back').look, undefined);
  // 경계: 제 거울상과 95%가 같아야 좌우가 같은 그림이다. 94%면 묻는다.
  assert.equal(SELF_SYMMETRIC, 0.95);
  assert.equal(anatomyGate([], [], [], undefined, { direction: [{ ...alike, symmetry: 0.95 }] }).verdict, 'pass');
  const asked = anatomyGate([], [], [], undefined, { direction: [{ ...alike, symmetry: 0.94 }] });
  assert.equal(asked.verdict, 'unknown');
  const it = ans(asked, 'direction', 'hair_back');
  assert.equal(it.grade, 'ask');
  assert.equal(it.blocking, true);
  assert.equal(it.code, 'DIRECTION_UNSURE');
  assert.equal(it.look, L('나5', 'hair_back'));
  assert.equal(anatomyGate([], [], [], { [L('나5', 'hair_back')]: 'ok' }, { direction: [{ ...alike, symmetry: 0.94 }] }).verdict, 'pass');
  // 좌우가 같아 보여도, 뒤집어 맞춘 쪽이 또렷이 높으면 불합격이 먼저다.
  assert.equal(anatomyGate([], [], [], undefined, { direction: [{ ...finding('head', 'fail', 'PART_MIRRORED'), symmetry: 0.99 }] }).verdict, 'fail');
  // 무늬 없는 곧은 팔: 점수로는 가릴 수 없어 묻는다. 그림을 보고 뒤집혔다고 답하면 불합격.
  const arm = anatomyGate([], [], [], { [L('나5', 'arm_R')]: 'problem' }, { direction: [finding('arm_R', 'unknown')] });
  assert.equal(arm.verdict, 'fail');
  assert.equal(ans(arm, 'direction', 'arm_R').code, 'PART_MIRRORED');
  // 그 팔이 굽어 재졌으면, 같은 팔을 두 번 묻지 않게 굽은 각도를 이 질문에 같이 적는다.
  const bentArm = anatomyGate([], [limb('arm_R', { bend: 6 })], [], undefined, { direction: [finding('arm_R', 'unknown')] });
  assert.match(ans(bentArm, 'direction', 'arm_R').ask!, /6도 거꾸로 굽어 재졌어요/);
  assert.equal(bentArm.items.filter(i => i.look).length, 1, '질문은 하나');
});

test('나5 좌우 뒤집힘: 발끝이 또렷이 오른쪽을 향한 다리는 기준 그림으로 가리지 못해도 묻지 않는다', () => {
  const legs = (lean: number) => [limb('leg_R', { foot: 1, lean }), limb('leg_L', { foot: 1, lean })];
  const dir = { direction: [finding('leg_R', 'unknown'), finding('leg_L', 'unknown')] };
  const clear = anatomyGate([], [], legs(0.3), undefined, dir);
  assert.equal(clear.verdict, 'pass');
  for (const part of ['leg_R', 'leg_L']) { assert.equal(ans(clear, 'direction', part).verdict, 'pass'); assert.equal(ans(clear, 'direction', part).measured.confirmed_by, 'foot'); }
  // 둥근 발이면 발끝으로 확인한 것이 아니라서, 다리의 방향도 묻는다.
  const round = anatomyGate([], [], legs(0.05), { [L('나4', 'feet')]: 'ok' }, dir);
  assert.equal(ans(round, 'direction', 'leg_R').code, 'DIRECTION_UNSURE');
  // 보는 쪽과 발끝을 그림으로 확인해 줬으면 다리는 다시 묻지 않는다.
  const told = anatomyGate([], [], legs(0.05), { [L('나4', 'feet')]: 'ok', [L('나7', 'sheet')]: 'ok' }, dir);
  assert.equal(told.verdict, 'pass');
  // 발끝이 왼쪽이면(왼쪽을 보는 시트일 수 있으면) 다리를 발끝으로 넘기지 않는다.
  const left = anatomyGate([], [], [limb('leg_R', { foot: -1 }), limb('leg_L', { foot: -1 })], undefined, dir);
  assert.equal(ans(left, 'direction', 'leg_R').code, 'DIRECTION_UNSURE');
});

test('사전 검수의 결과: 불합격이 하나라도 있으면 불합격, 답이 필요한 것만 있으면 답 필요, 경고만 있으면 통과로 넘어간다', () => {
  const dir = (v: 'pass' | 'fail' | 'unknown', code?: string) => ({ direction: [finding('torso', v, code)] });
  assert.equal(anatomyGate([], [limb('arm_R', { bend: 30 })], [], undefined, dir('unknown')).verdict, 'fail');
  assert.equal(anatomyGate([], [limb('arm_R', { bend: 15 })], [], undefined, dir('unknown')).verdict, 'unknown');
  assert.equal(anatomyGate([], [limb('arm_R', { bend: 15 })], [], undefined, dir('pass')).verdict, 'pass');
  // 통과한 항목에는 등급과 질문이 없다.
  const ok = anatomyGate([], [limb('arm_R', { bend: 0 })], [], undefined, dir('pass'));
  assert.ok(ok.items.every(i => i.verdict === 'pass' && i.grade === undefined && i.look === undefined));
});

test('문제 코드 설명: 사전 검수가 내는 코드마다 뜻과 고치는 법이 있다', () => {
  for (const code of ['REFERENCE_NEEDED', 'ATTACH_UNSURE', 'ATTACH_NOT_FOUND', 'PART_MIRRORED', 'REF_FACING_MISMATCH', 'ARM_UPSIDE_DOWN', 'ARM_ENDS_UNSURE', 'FACING_LEFT', 'FACING_UNSURE', 'FOOT_BACKWARD', 'FOOT_DIR_UNSURE', 'DIRECTION_UNSURE', 'ARM_BENT_BACKWARD', 'ARM_BEND_REVIEW', 'LEG_BENT_FORWARD', 'LEG_BEND_REVIEW', 'REVIEW_NEEDED', 'PROP_DROPPED']) {
    const d = explain(code);
    assert.ok(d && d.title && d.meaning && d.fix, code);
  }
  assert.equal(explain('PART_MIRRORED')!.kind, 'parts');
  assert.equal(explain('LEG_BENT_FORWARD')!.kind, 'parts', '이제 리깅을 막는 불합격이다');
  assert.equal(explain('REFERENCE_NEEDED')!.kind, 'input');
  assert.equal(explain('REF_FACING_MISMATCH')!.kind, 'input', '보는 쪽이 반대인 것은 그림을 다시 그릴 일이 아니다');
  for (const gone of ['DIRECTION_UNVERIFIED', 'ARM_DIRECTION_UNVERIFIED', 'FACING_UNVERIFIED']) assert.equal(explain(gone), undefined, `${gone}는 묻기로 바뀌어 없어졌다`);
});

test('질문 이름: 그림에 묶인다. 파츠 그림이나 기준 그림이 바뀌면 이름이 달라져 옛 답이 쓰이지 않는다', () => {
  const gate = (about: string, checks?: Record<string, string>) => anatomyGate([], [limb('arm_R', { bend: 15 })], [], checks, { about });
  const before = ans(gate('그림A'), 'arm_bend').look!;
  assert.equal(before, gateLookId('나2', 'arm_R', '그림A'));
  assert.match(before, /^look_나2_arm_R_[0-9a-z]{8}$/);
  // 같은 그림이면 이름이 같고, 그 이름으로 한 답이 쓰인다.
  assert.equal(ans(gate('그림A', { [before]: 'ok' }), 'arm_bend').verdict, 'pass');
  // 그림이 바뀌면 이름이 달라지고, 옛 답은 쓰이지 않는다 (다시 묻는다).
  const after = gate('그림B', { [before]: 'ok' });
  assert.notEqual(ans(after, 'arm_bend').look, before);
  assert.equal(ans(after, 'arm_bend').verdict, 'unknown');
  // 다른 파츠, 다른 검사의 답도 쓰이지 않는다.
  assert.notEqual(gateLookId('나2', 'arm_R', '그림A'), gateLookId('나2', 'arm_L', '그림A'));
  assert.notEqual(gateLookId('나2', 'arm_R', '그림A'), gateLookId('나5', 'arm_R', '그림A'));
});

test('공통 판정 틀: 사전 검수의 줄을 judge에 넣으면 같은 판정이 나오고, 출처 없는 기준은 임시로 적힌다', () => {
  const dir = { direction: [finding('torso', 'unknown')] };
  const cases: Array<[ReturnType<typeof anatomyGate>, Record<string, string>, string]> = [];
  const add = (arms: LimbInput[], checks: Record<string, string>, want: string, opts = {}): void => { cases.push([anatomyGate([], arms, [], checks, opts), checks, want]); };
  add([limb('arm_R', { bend: 0 })], {}, 'pass');
  add([limb('arm_R', { bend: 30 })], {}, 'fail');
  add([limb('arm_R', { bend: 15 })], {}, 'review');
  add([limb('arm_R', { bend: 15 })], { [L('나2', 'arm_R')]: 'ok' }, 'pass');
  add([limb('arm_R', { bend: 15 })], { [L('나2', 'arm_R')]: 'problem' }, 'fail');
  add([limb('arm_R', { bend: 0 })], {}, 'review', dir);
  add([limb('arm_R', { bend: 0 })], { [L('나5', 'torso')]: 'ok' }, 'pass', dir);
  for (const [r, checks, want] of cases) {
    const lines = anatomyLines(r);
    assert.equal(lines.length, r.items.length, '항목마다 줄이 하나씩 있다');
    assert.equal(judge(lines, checks).verdict, want);
    // 사전 검수 자신의 판정과도 맞는다: 불합격은 불합격, 합격은 리깅을 막지 않음.
    if (want === 'fail') assert.equal(r.verdict, 'fail');
    if (want === 'pass') assert.equal(r.verdict, 'pass');
    // 질문 이름은 공통 틀의 lookId와 같다.
    for (const i of r.items) if (i.look) assert.equal(i.look, lookId(i.line!));
  }
  // 출처: 팔꿈치와 무릎의 기준에는 출처가 있고, 직접 재서 고른 값에는 없다 (임시).
  for (const k of ['elbowWarn', 'elbowError', 'kneeWarn', 'kneeError'] as const) assert.ok(!isProvisional(GATE_LIMITS[k]), k);
  for (const k of ['armEndRatio', 'armTopWrist', 'footClear', 'selfSymmetric'] as const) assert.ok(isProvisional(GATE_LIMITS[k]), k);
  // 임시 기준으로 묻는 줄에는 임시라고 적힌다. 출처가 있는 경고에는 적히지 않는다.
  const ends = anatomyGate([], [limb('arm_R', { top: 42, bottom: 70 })], [], undefined).items.find(i => i.check === 'arm_ends')!;
  assert.equal(ends.line!.provisional, true);
  assert.equal(ends.line!.grade, 'ask');
  const warned = anatomyGate([], [limb('arm_R', { bend: 15 })], [], undefined).items.find(i => i.check === 'arm_bend')!;
  assert.equal(warned.line!.provisional, undefined);
  assert.equal(warned.line!.grade, 'warn');
  assert.equal(warned.line!.limit, 10);
  const broken = anatomyGate([], [limb('arm_R', { bend: 30 })], [], undefined).items.find(i => i.check === 'arm_bend')!;
  assert.equal(broken.line!.grade, 'error');
  assert.equal(broken.line!.limit, 22);
});
