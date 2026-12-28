// 해부학 사전 검수의 규칙을 값으로 시험한다 (그림 없이, 잰 값만 넣어서).
// 테스트 이름 앞의 나2, 나3 ...은 검사 기준표의 번호다. 검사마다 표의 "잡아야 할 틀린 예"와 "막으면 안 되는 맞는 예"를 넣는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anatomyGate, sideFromEvidence, lookAnswer, gateLookId, anatomyLines, GATE_LIMITS, HAND_SEEN, HAND_REVERSED, HAND_WRIST_WARN, TORSO_MATCH, torsoDoubt, LimbInput, HandInput, DirectionFinding, ARM_END_RATIO, ARM_TOP_WRIST, BEND_LIMIT, ELBOW_WARN, ELBOW_ERROR, KNEE_WARN, KNEE_ERROR, FOOT_CLEAR, FOOT_BACKWARD_CLEAR } from '../src/core/anatomy.js';
import type { LimbLandmarks, HandLandmarks } from '../src/core/landmarks.js';
import { explain } from '../src/core/problems.js';
import { judge, lookId, isProvisional } from '../src/core/verdict.js';

/** 질문 이름. 표 번호와 어디(파츠 이름, 두 발끝은 feet, 시트는 sheet)로 정해진다. */
/**
 * 이 파일에서 쓰는 질문 이름. 답은 조각 번호에 묶인다 (run이 만드는 이름과 같은 규칙).
 * 여기서 만드는 가짜 팔다리는 _R이 1번, _L이 2번이고, 기준 그림과 견준 결과(finding)는 모두 9번이다.
 * 두 발끝(feet)과 보는 쪽(sheet)은 두 다리(1, 2번)에 묶이고, 번호가 이름에 들어 있는 질문(hand_5 등)은 따로 묶지 않는다.
 */
const piecesOf = (table: string, where: string): number[] => where === 'feet' || where === 'sheet' ? [1, 2] : /_\d+$/.test(where) ? [] : table === '나5' ? [9] : [where.endsWith('_R') ? 1 : 2];
const L = (table: string, where: string, about = ''): string => gateLookId(table, where, about, piecesOf(table, where));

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
  // 앞으로 살짝 굽은 팔(정상 방향)은 통과. 크게 굽어 그려지면 휘어 보이는지 묻는다 (불합격은 아니다).
  assert.equal(ans(gate(-25), 'arm_bend').verdict, 'pass');
  const flex = ans(gate(-40), 'arm_bend');
  assert.equal(flex.verdict, 'unknown'); assert.equal(flex.grade, 'warn'); assert.equal(flex.code, 'ARM_BENT_REVIEW'); assert.match(flex.ask!, /굽어 그려져/);
  assert.equal(ans(gate(-40, { [L('나2', 'arm_R')]: 'ok' }), 'arm_bend').verdict, 'pass');
  assert.equal(ans(gate(-40, { [L('나2', 'arm_R')]: 'problem' }), 'arm_bend').code, 'ARM_BENT_TOO_MUCH');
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
  // 정상 방향(정강이가 뒤로)으로 크게 굽어 그려진 다리도 묻는다. 살짝 굽은 것은 통과.
  const flexGate = (flex: number, checks?: Record<string, string>) => anatomyGate([], [], [limb('leg_R', { bend: flex })], checks);
  assert.equal(ans(flexGate(15), 'leg_bend').verdict, 'pass');
  const flex = ans(flexGate(35), 'leg_bend');
  assert.equal(flex.verdict, 'unknown'); assert.equal(flex.grade, 'warn'); assert.equal(flex.code, 'LEG_BENT_REVIEW');
  assert.equal(ans(flexGate(35, { [L('나3', 'leg_R')]: 'ok' }), 'leg_bend').verdict, 'pass');
  assert.equal(ans(flexGate(35, { [L('나3', 'leg_R')]: 'problem' }), 'leg_bend').code, 'LEG_BENT_TOO_MUCH');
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
  // 다리가 하나뿐이면 견줄 발이 없어 따지지 않는다 (다리가 빠진 것은 있어야 할 부위 검사가 잡는다).
  assert.ok(!anatomyGate([], [], [limb('leg_R', { foot: -1 })], undefined).items.some(i => i.check === 'foot_dir' || i.check === 'facing'));
  // 두 다리가 있는데 한쪽에서 발을 찾지 못했으면: 재지 못한 것을 통과로 치지 않고, 발끝 방향과 보는 쪽을 묻는다.
  const noFoot = anatomyGate([], [], [limb('leg_R', { foot: 1 }), limb('leg_L', {})], undefined);
  assert.equal(noFoot.verdict, 'unknown');
  assert.deepEqual(noFoot.items.filter(i => i.check === 'foot_dir' || i.check === 'facing').map(i => [i.check, i.part, i.grade, i.blocking, i.code, i.look]), [['foot_dir', 'leg_L', 'ask', true, 'FOOT_DIR_UNSURE', L('나4', 'feet')], ['facing', 'leg_R', 'ask', true, 'FACING_UNSURE', L('나7', 'sheet')]]);
  assert.match(ans(noFoot, 'foot_dir').ask ?? '', /발을 찾지 못해/);
  assert.equal(anatomyGate([], [], [limb('leg_R', { foot: 1 }), limb('leg_L', {})], { [L('나4', 'feet')]: 'ok', [L('나7', 'sheet')]: 'ok' }).verdict, 'pass');
  assert.equal(ans(anatomyGate([], [], [limb('leg_R', { foot: 1 }), limb('leg_L', {})], { [L('나4', 'feet')]: 'problem' }), 'foot_dir').code, 'FOOT_BACKWARD');
});

test('나4 발끝: 뒤쪽을 본 발이 또렷하지 않으면(두 발을 벌리고 선 그림) 막지 않고 묻는다', () => {
  // leg_R은 또렷이 오른쪽, leg_L은 왼쪽으로 재졌는데 그 또렷한 정도가 lean.
  const legs = (lean: number) => [limb('leg_R', { foot: 1, lean: 0.45 }), limb('leg_L', { foot: -1, lean })];
  assert.equal(FOOT_BACKWARD_CLEAR, 0.25);
  // 맞는 예: 벌리고 선 그림 (실제 그림에서 0.01~0.17로 재진 발). 한계 바로 아래까지 묻는다.
  for (const lean of [0.17, 0.24]) {
    const g = anatomyGate([], [], legs(lean), undefined);
    assert.equal(g.verdict, 'unknown', `또렷한 정도 ${lean}`);
    const it = ans(g, 'foot_dir');
    assert.deepEqual([it.grade, it.blocking, it.code, it.look, it.part], ['ask', true, 'FOOT_DIR_UNSURE', L('나4', 'feet'), 'leg_L']);
    assert.match(it.ask ?? '', /벌리고 선/);
    assert.deepEqual([it.measured?.backward_lean, it.measured?.backward_needed], [lean, 0.25]);
    // 출처 없는 값이라 임시로 적힌다.
    assert.equal(anatomyLines(g).find(l => l.id === '나4' && l.where === 'feet')?.provisional, true);
  }
  // 틀린 예: 한 다리만 뒤집힌 그림 (뒤쪽을 본 발이 또렷함). 한계부터는 묻지 않고 막는다.
  for (const lean of [0.25, 0.45]) {
    const g = anatomyGate([], [], legs(lean), undefined);
    assert.equal(g.verdict, 'fail', `또렷한 정도 ${lean}`);
    assert.deepEqual(codes(g), ['leg_L:FOOT_BACKWARD']);
  }
  // 답: 벌리고 선 그림이라고 답하면 통과하고, 뒤집힌 다리라고 답하면 막는다.
  const ok = anatomyGate([], [], legs(0.17), { [L('나4', 'feet')]: 'ok' });
  assert.equal(ans(ok, 'foot_dir').verdict, 'pass');
  assert.match(ans(ok, 'foot_dir').why, /벌리고 선/);
  const bad = anatomyGate([], [], legs(0.17), { [L('나4', 'feet')]: 'problem' });
  assert.deepEqual([bad.verdict, ans(bad, 'foot_dir').code], ['fail', 'FOOT_BACKWARD']);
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
  // 좌우가 거의 같은 뒷머리도 묻는다 (사용자 결정 2026-12-26: 몫의 기준값에 출처가 없어 말없이 통과시키지 않는다).
  const alike: DirectionFinding = { ...finding('hair_back', 'unknown'), symmetry: 1 };
  const asked = anatomyGate([], [], [], undefined, { direction: [alike] });
  assert.equal(asked.verdict, 'unknown');
  const it = ans(asked, 'direction', 'hair_back');
  assert.equal(it.grade, 'ask');
  assert.equal(it.blocking, true);
  assert.equal(it.code, 'DIRECTION_UNSURE');
  assert.equal(it.look, L('나5', 'hair_back'));
  assert.equal(it.measured.self_symmetry, 1);
  assert.equal(it.measured.confirmed_by, undefined);
  // 그림을 보고 같은 방향이라고 답하면 통과한다.
  assert.equal(anatomyGate([], [], [], { [L('나5', 'hair_back')]: 'ok' }, { direction: [alike] }).verdict, 'pass');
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

test('나5 좌우 뒤집힘: 얼굴은 오른쪽을 보는데 맞춤만 뒤집혔다고 하는 머리는 불합격 대신 묻는다', () => {
  // 맞는 예: 잔저스처럼 검은 머리카락·코트 단색 덩어리가 커서 뒤집어 얹어도 점수가 높은 경우 (그대로 0.62, 뒤집어서 0.73, 얼굴 자리 0.633).
  const dir = { direction: [{ ...finding('head', 'fail', 'PART_MIRRORED'), asDrawn: 0.615, mirrored: 0.731, face: 0.633 }] };
  const open = anatomyGate([], [], [], undefined, dir);
  assert.equal(open.verdict, 'unknown');
  assert.equal(ans(open, 'direction', 'head').code, 'DIRECTION_UNSURE');
  assert.equal(ans(open, 'direction', 'head').measured.face_skin, 0.633);
  assert.match(ans(open, 'direction', 'head').ask!, /얼굴/);
  assert.equal(anatomyGate([], [], [], { [L('나5', 'head')]: 'ok' }, dir).verdict, 'pass');
  // 틀린 예: 그림을 보고 뒤집혔다고 답하면 그대로 불합격.
  const bad = anatomyGate([], [], [], { [L('나5', 'head')]: 'problem' }, dir);
  assert.equal(bad.verdict, 'fail');
  assert.equal(ans(bad, 'direction', 'head').code, 'PART_MIRRORED');
  // 얼굴이 왼쪽에 몰렸거나(정말 뒤집힌 머리) 살색을 재지 못했으면 불합격을 그대로 둔다.
  for (const face of [0.367, 0.497, undefined]) {
    const r = anatomyGate([], [], [], undefined, { direction: [{ ...finding('head', 'fail', 'PART_MIRRORED'), face }] });
    assert.equal(r.verdict, 'fail', `face=${face}`);
  }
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

test('나5 좌우 뒤집힘: 발끝은 오른쪽이 또렷한데 기준 그림 맞춤만 뒤집혔다고 하는 다리는 불합격 대신 묻는다', () => {
  const legs = (lean: number) => [limb('leg_R', { foot: 1, lean }), limb('leg_L', { foot: 1, lean })];
  const dir = { direction: [finding('leg_R', 'pass'), finding('leg_L', 'fail', 'PART_MIRRORED')] };
  // 맞는 예: 다리가 로브에 가려 맞춤 점수만 거꾸로 나온 경우. 그림을 보고 답하면 리깅해요.
  const open = anatomyGate([], [], legs(0.3), undefined, dir);
  assert.equal(open.verdict, 'unknown');
  assert.equal(ans(open, 'direction', 'leg_L').code, 'DIRECTION_UNSURE');
  assert.match(ans(open, 'direction', 'leg_L').ask!, /발끝/);
  const seen = anatomyGate([], [], legs(0.3), { [L('나5', 'leg_L')]: 'ok' }, dir);
  assert.equal(seen.verdict, 'pass');
  // 틀린 예: 그림을 보고 뒤집혔다고 답하면 그대로 불합격.
  const bad = anatomyGate([], [], legs(0.3), { [L('나5', 'leg_L')]: 'problem' }, dir);
  assert.equal(bad.verdict, 'fail');
  assert.equal(ans(bad, 'direction', 'leg_L').code, 'PART_MIRRORED');
  // 둥근 발은 발끝이 증거가 못 되니, 시트가 오른쪽을 본다고 답했어도 불합격을 그대로 둬요.
  const round = anatomyGate([], [], legs(0.05), { [L('나4', 'feet')]: 'ok', [L('나7', 'sheet')]: 'ok' }, dir);
  assert.equal(round.verdict, 'fail');
  // 두 발끝이 서로 반대면(다리 하나를 뒤집은 시트) 그대로 불합격.
  const flipped = anatomyGate([], [], [limb('leg_R', { foot: 1 }), limb('leg_L', { foot: -1 })], undefined, dir);
  assert.equal(ans(flipped, 'direction', 'leg_L').code, 'PART_MIRRORED');
  assert.equal(ans(flipped, 'direction', 'leg_L').verdict, 'fail');
  // 팔은 발끝과 상관없이 그대로 불합격.
  const arm = anatomyGate([], [limb('arm_R')], legs(0.3), undefined, { direction: [finding('arm_R', 'fail', 'PART_MIRRORED')] });
  assert.equal(arm.verdict, 'fail');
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
  for (const code of ['REFERENCE_NEEDED', 'ATTACH_UNSURE', 'ATTACH_NOT_FOUND', 'PART_MIRRORED', 'REF_FACING_MISMATCH', 'ARM_UPSIDE_DOWN', 'ARM_ENDS_UNSURE', 'FACING_LEFT', 'FACING_UNSURE', 'FOOT_BACKWARD', 'FOOT_DIR_UNSURE', 'DIRECTION_UNSURE', 'ARM_BENT_BACKWARD', 'ARM_BEND_REVIEW', 'LEG_BENT_FORWARD', 'LEG_BEND_REVIEW', 'REVIEW_NEEDED', 'PROP_DROPPED', 'HAND_WRIST_UNSURE', 'HAND_ANGLE_REVIEW', 'HAND_ANGLE_WRONG', 'TORSO_NAME_UNSURE', 'TORSO_MISNAMED']) {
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
  assert.equal(before, L('나2', 'arm_R', '그림A'));
  assert.match(before, /^look_나2_arm_R_[0-9a-z]{8}$/);
  // 같은 그림이면 이름이 같고, 그 이름으로 한 답이 쓰인다.
  assert.equal(ans(gate('그림A', { [before]: 'ok' }), 'arm_bend').verdict, 'pass');
  // 그림이 바뀌면 이름이 달라지고, 옛 답은 쓰이지 않는다 (다시 묻는다).
  const after = gate('그림B', { [before]: 'ok' });
  assert.notEqual(ans(after, 'arm_bend').look, before);
  assert.equal(ans(after, 'arm_bend').verdict, 'unknown');
  // 다른 파츠, 다른 검사의 답도 쓰이지 않는다.
  assert.notEqual(L('나2', 'arm_R', '그림A'), L('나2', 'arm_L', '그림A'));
  assert.notEqual(L('나2', 'arm_R', '그림A'), L('나5', 'arm_R', '그림A'));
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
  for (const k of ['armEndRatio', 'armTopWrist', 'footClear'] as const) assert.ok(isProvisional(GATE_LIMITS[k]), k);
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

test('나15 손이 붙는 각도: 모델이 찾은 손끝 방향과 윤곽에서 찾은 손목이 반대면 리깅하지 않고 묻는다', () => {
  assert.equal(HAND_REVERSED, 90);
  assert.equal(HAND_SEEN, 0.5);
  // 윤곽은 손끝이 위(0, -1)라고 본 손. pointing은 모델이 찾은 손끝 방향.
  const h = (pointing: HandInput['pointing'], flipped: HandInput['flipped'] = false): HandInput => ({ name: 'hand_R', id: 5, side: 'R', landmarks: { wristWidth: 40, dir: [0, -1], profile: { L: 4, hi: new Float32Array(4), lo: new Float32Array(4) } } as unknown as HandLandmarks, pointing, flipped });
  const gate = (pointing: HandInput['pointing'], checks?: Record<string, string>, flipped: HandInput['flipped'] = false) => anatomyGate([h(pointing, flipped)], [], [], { hand_5_is: 'right', ...checks });
  const at = (deg: number): [number, number] => [Math.sin(deg * Math.PI / 180), -Math.cos(deg * Math.PI / 180)];
  const K = L('나15', 'hand_5');
  // 틀린 예: 도구가 손목을 반대쪽 끝에서 찾은 손 (모델이 본 손끝은 180도 반대). 이대로면 손이 팔에 거꾸로 붙는다.
  const reversed = gate({ dir: at(180), presence: 0.95 });
  assert.equal(reversed.verdict, 'unknown');
  const it = ans(reversed, 'hand_angle');
  assert.equal(it.grade, 'ask');
  assert.equal(it.blocking, true);
  assert.equal(it.code, 'HAND_WRIST_UNSURE');
  assert.equal(it.look, K);
  assert.equal(it.table, '나15');
  assert.equal(it.measured.angle_deg, 180);
  assert.match(it.ask!, /손목이 아래에 있으면 ok, 손목이 위에 있으면/);
  // 맞는 예: 손목이 60도 꺾여 보이는 손. 아무 말 없이 지나간다.
  const bent = gate({ dir: at(60), presence: 0.95 });
  assert.equal(bent.verdict, 'pass');
  assert.equal(ans(bent, 'hand_angle').verdict, 'pass');
  assert.equal(ans(bent, 'hand_angle').look, undefined);
  // 경계: 90도까지는 같은 끝, 91도부터는 반대쪽 끝 (막고 묻는다).
  assert.equal(ans(gate({ dir: at(91), presence: 0.95 }), 'hand_angle').grade, 'ask');
  assert.equal(ans(gate({ dir: at(89), presence: 0.95 }), 'hand_angle').grade, 'warn');
  // 80도 [15]를 넘게 꺾여 붙으면: 만들기는 하되 그림을 보고 답해야 합격한다 (막지 않는 경고). 79도는 말없이 지나간다.
  assert.equal(HAND_WRIST_WARN, 80);
  const wide = gate({ dir: at(81), presence: 0.95 });
  const w = ans(wide, 'hand_angle');
  assert.deepEqual([wide.verdict, w.verdict, w.grade, w.blocking, w.code, w.look], ['pass', 'unknown', 'warn', false, 'HAND_ANGLE_REVIEW', L('나15', 'wrist_5')]);
  assert.equal(anatomyLines(wide).find(l => l.id === '나15')?.provisional, undefined, '출처가 있는 기준이라 임시가 아니다');
  assert.equal(ans(gate({ dir: at(79), presence: 0.95 }), 'hand_angle').verdict, 'pass');
  assert.equal(ans(gate({ dir: at(81), presence: 0.95 }, { [L('나15', 'wrist_5')]: 'ok' }), 'hand_angle').verdict, 'pass');
  const wrong = gate({ dir: at(81), presence: 0.95 }, { [L('나15', 'wrist_5')]: 'problem' });
  assert.deepEqual([wrong.verdict, ans(wrong, 'hand_angle').code], ['fail', 'HAND_ANGLE_WRONG']);
  // 모델이 또렷이 반대라고 봐서 run이 반대쪽 끝을 손목으로 바꿔 쓴 손: 바꾼 뒤의 방향으로 재니 지나가고, 바꿨다는 것이 적힌다.
  const fixed = ans(gate({ dir: at(20), presence: 0.95 }, undefined, 'model'), 'hand_angle');
  assert.deepEqual([fixed.verdict, fixed.measured.wrist_end], ['pass', 'flipped_by_model']);
  assert.match(fixed.why, /모델이 손끝을 또렷이 반대쪽으로 봐서 반대쪽 끝을 손목으로 바꿔 썼어요/);
  // 모델이 손으로 알아보지 못했거나(0.5 미만) 돌리지 않았으면 견줄 것이 없다. 재지 못한 것을 통과로 치지 않고 묻는다.
  assert.equal(ans(gate({ dir: at(0), presence: 0.49 }), 'hand_angle').verdict, 'unknown');
  assert.equal(ans(gate({ dir: at(0), presence: 0.5 }), 'hand_angle').verdict, 'pass');
  assert.equal(ans(gate({ dir: null, presence: 0.9 }), 'hand_angle').verdict, 'unknown');
  const off = ans(gate(null), 'hand_angle');
  assert.equal(off.verdict, 'unknown');
  assert.equal(off.measured.model, 'off');
  assert.match(off.why, /모델을 돌리지 않아서/);
  // 그림을 보고 답하면 지나간다. ok는 찾은 끝이 손목, problem은 반대쪽 끝이 손목(바꿔 붙임). 어느 쪽이든 손목은 정해진다.
  for (const a of ['ok', 'problem']) {
    const told = gate({ dir: at(180), presence: 0.95 }, { [K]: a }, a === 'problem');
    assert.equal(told.verdict, 'pass', a);
    assert.equal(ans(told, 'hand_angle').measured.answer, a);
    assert.equal(judge(anatomyLines(told), { [K]: a }).verdict, 'pass', '공통 틀의 판정도 합격');
  }
  assert.match(ans(gate(null, { [K]: 'problem' }, true), 'hand_angle').why, /반대쪽 끝을 손목으로 바꿔 붙여요/);
  assert.equal(ans(gate(null, { [K]: 'problem' }, true), 'hand_angle').measured.wrist_end, 'flipped');
  assert.equal(ans(gate({ dir: at(180), presence: 0.95 }, { [K]: 'unsure' }), 'hand_angle').verdict, 'unknown', 'unsure는 답이 아니다');
  // 묻는 줄은 공통 틀에서 확인 필요로 세고, 임시 기준(알아본 정도 0.5)을 썼다고 적힌다.
  assert.equal(judge(anatomyLines(reversed)).verdict, 'review');
  assert.equal(it.line!.provisional, true);
  // pointing을 주지 않으면(손 좌우만 시험하는 곳) 이 검사를 하지 않는다.
  assert.ok(!anatomyGate([{ name: 'hand_R', id: 5, side: 'R' }], [], [], { hand_5_is: 'right' }).items.some(i => i.check === 'hand_angle'));
  assert.ok(explain('HAND_WRIST_UNSURE')!.fix.includes('look_나15'));
});

test('가5 몸통 이름: 몸통이 기준 그림에서 맞지 않고 이름 없는 더 넓은 조각이 있으면 리깅하지 않고 묻는다', () => {
  assert.equal(TORSO_MATCH, 0.6);
  const props = [{ id: 5, name: 'prop_5', area: 50000 }, { id: 3, name: 'prop_3', area: 900 }];
  // 틀린 예: 뒷머리를 몸통이라고 부른 시트. 몸통(넓이 10000)은 기준 그림에서 안 맞고(0.0), 진짜 몸통은 다섯 배 넓은 prop_5다.
  const doubt = torsoDoubt({ id: 9, area: 10000, score: 0 }, props)!;
  assert.deepEqual(doubt, { id: 9, score: 0, bigger: [{ id: 5, name: 'prop_5', times: 5 }] });
  const g = anatomyGate([], [], [], undefined, { torsoDoubt: doubt });
  const it = ans(g, 'torso_name');
  assert.deepEqual([g.verdict, it.grade, it.blocking, it.code, it.look, it.table], ['unknown', 'ask', true, 'TORSO_NAME_UNSURE', L('가5', 'torso_9'), '가5']);
  assert.match(it.ask ?? '', /9번이 몸통이 맞으면 ok, 몸통이 다른 조각이면 problem/);
  assert.equal(anatomyLines(g).find(l => l.id === '가5')?.provisional, true, '출처 없는 값이라 임시로 적힌다 (묻기만 정한다)');
  // 맞는 예: 큰 망토가 있지만 몸통이 기준 그림과 맞는 시트. 의심하지 않는다.
  assert.equal(torsoDoubt({ id: 9, area: 10000, score: 0.85 }, props), undefined);
  // 경계: 점수 0.6부터는 찾은 것으로 본다. 넓이가 같으면 더 넓은 것이 아니다.
  assert.ok(torsoDoubt({ id: 9, area: 10000, score: 0.59 }, props));
  assert.equal(torsoDoubt({ id: 9, area: 10000, score: 0.6 }, props), undefined);
  assert.equal(torsoDoubt({ id: 9, area: 50000, score: 0.1 }, props), undefined);
  assert.ok(torsoDoubt({ id: 9, area: 49999, score: 0.1 }, props));
  // 몸통이 안 맞아도 더 넓은 이름 없는 조각이 없으면 이 검사는 묻지 않는다 (소품이 없는 시트).
  assert.equal(torsoDoubt({ id: 9, area: 10000, score: 0.1 }, []), undefined);
  assert.equal(torsoDoubt(undefined, props), undefined);
  // 답: 몸통이 맞다고 답하면 지나가고, 아니라고 답하면 막고 이름을 고치라고 한다 (그림을 다시 받으라고 하지 않는다).
  assert.equal(ans(anatomyGate([], [], [], { [L('가5', 'torso_9')]: 'ok' }, { torsoDoubt: doubt }), 'torso_name').verdict, 'pass');
  const no = anatomyGate([], [], [], { [L('가5', 'torso_9')]: 'problem' }, { torsoDoubt: doubt });
  assert.deepEqual([no.verdict, ans(no, 'torso_name').code], ['fail', 'TORSO_MISNAMED']);
  assert.match(ans(no, 'torso_name').why, /parts에서 진짜 몸통 조각에 torso라고 적고/);
  // 몸통 이름을 다른 조각으로 옮기면(번호가 바뀌면) 질문 이름도 바뀌어 옛 답이 쓰이지 않는다.
  assert.notEqual(L('가5', 'torso_9'), L('가5', 'torso_5'));
});

test('눈으로 본 답은 이름이 아니라 조각에 묶인다: 답한 뒤 이름을 다른 조각으로 옮기면 다시 묻는다', () => {
  // 8번 조각을 arm_R이라고 부를 때 "같은 방향"이라고 답했다.
  const unsure = (id: number): DirectionFinding => ({ ...finding('arm_R', 'unknown'), id });
  const key8 = gateLookId('나5', 'arm_R', '그림A', [8]);
  const asked = anatomyGate([], [], [], undefined, { direction: [unsure(8)], about: '그림A' });
  assert.equal(ans(asked, 'direction').look, key8);
  assert.equal(anatomyGate([], [], [], { [key8]: 'ok' }, { direction: [unsure(8)], about: '그림A' }).verdict, 'pass');
  // 틀린 예: parts에서 이름을 바꿔 10번 조각이 arm_R이 됐다. 10번은 본 적이 없으니 옛 답으로 지나가면 안 된다.
  const moved = anatomyGate([], [], [], { [key8]: 'ok' }, { direction: [unsure(10)], about: '그림A' });
  assert.equal(moved.verdict, 'unknown');
  assert.notEqual(ans(moved, 'direction').look, key8);
  assert.equal(ans(moved, 'direction').look, gateLookId('나5', 'arm_R', '그림A', [10]));
  // 팔꿈치 경고(나2)도 조각에 묶인다.
  const arm = (id: number): LimbInput => ({ ...limb('arm_R', { bend: 14 }), id });
  const k1 = ans(anatomyGate([], [arm(1)], [], undefined), 'arm_bend').look!;
  assert.equal(ans(anatomyGate([], [arm(1)], [], { [k1]: 'ok' }), 'arm_bend').verdict, 'pass');
  assert.equal(ans(anatomyGate([], [arm(4)], [], { [k1]: 'ok' }), 'arm_bend').verdict, 'unknown');
  // 두 발끝 질문은 두 다리 조각에 묶인다: 두 다리의 이름만 서로 바꾸면(같은 두 조각) 답이 그대로 쓰이고, 다른 조각이 다리가 되면 다시 묻는다.
  const legs = (r: number, l: number): LimbInput[] => [{ ...limb('leg_R', { foot: 1, lean: 0.05 }), id: r }, { ...limb('leg_L', { foot: 1, lean: 0.05 }), id: l }];
  const feetKey = ans(anatomyGate([], [], legs(1, 2), undefined), 'foot_dir').look!;
  assert.equal(feetKey, gateLookId('나4', 'feet', '', [1, 2]));
  assert.equal(ans(anatomyGate([], [], legs(2, 1), { [feetKey]: 'ok' }), 'foot_dir').verdict, 'pass');
  assert.equal(ans(anatomyGate([], [], legs(1, 7), { [feetKey]: 'ok' }), 'foot_dir').verdict, 'unknown');
  // 번호가 이름에 들어 있는 질문은 그대로다.
  assert.equal(gateLookId('나15', 'hand_5', '그림A'), gateLookId('나15', 'hand_5', '그림A', []));
});

test('손 답 쓸 수 없는 값: 모델이 가려 통과해도 유효한 값을 알려준다', () => {
  const h: HandInput = { ...hand('R', 10), model: { side: 'right', score: 0.9, presence: 0.99, why: '' } };
  const item = ans(anatomyGate([h], [], [], { hand_5_surface: 'ok', hand_5_thumb_drawn: 'ok', hand_5_fingers: 'ok' }), 'hand_side');
  assert.equal(item.verdict, 'pass');
  assert.match(item.why, /palm\|back\|unsure/);
  assert.match(item.why, /left\|right\|hidden\|unsure/);
});

test('나1 손 좌우: 그려진 그대로 손바닥·엄지 오른쪽·손가락 아래는 왼손, 반대 조합은 오른손이다', () => {
  assert.equal(sideFromEvidence('palm', 'right', 'down'), 'left');
  assert.equal(sideFromEvidence('palm', 'left', 'down'), 'right');
  assert.equal(sideFromEvidence('back', 'right', 'down'), 'right');
  assert.equal(sideFromEvidence('back', 'left', 'down'), 'left');
  assert.equal(sideFromEvidence('palm', 'right', 'up'), 'right');
  assert.equal(sideFromEvidence('palm', 'right', 'sideways'), null);
});
