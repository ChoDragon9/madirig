// 있어야 할 부위가 하나씩 있는지 세는 검사 (검사 기준표 가4). 값만 넣어 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roster, REQUIRED_PARTS, NamedPart, Role, nameParts } from '../src/core/naming.js';
import { rosterItems, anatomyGate, anatomyLines } from '../src/core/anatomy.js';
import { judge } from '../src/core/verdict.js';
import { explain } from '../src/core/problems.js';
import { drawPuppetSheet } from './helpers/puppet.js';
import { splitSheet } from '../src/core/split.js';
import { findSkinReference, measurePart } from '../src/core/measure.js';
import { analyze } from '../src/core/assemble.js';

const part = (id: number, name: string): NamedPart => {
  const m = /^(arm|hand|leg)_(R|L)$/.exec(name);
  return { id, name, role: (m ? m[1] : ['head', 'torso', 'hair_front', 'hair_back'].includes(name) ? name : 'prop') as Role, side: m ? m[2] as 'R' | 'L' : undefined, confidence: 1, why: '' };
};
const full = (): NamedPart[] => REQUIRED_PARTS.map((n, i) => part(i + 1, n));
const without = (...names: string[]): NamedPart[] => full().filter(p => !names.includes(p.name));
const stateOf = (r: ReturnType<typeof roster>, name: string): string | undefined => r.find(e => e.name === name)?.state;

test('가4 있어야 할 부위: 머리, 몸통, 두 팔, 두 손, 두 다리가 하나씩 있으면 모두 통과한다', () => {
  const r = roster(full());
  assert.deepEqual(r.map(e => e.name), [...REQUIRED_PARTS]);
  assert.ok(r.every(e => e.state === 'present' && e.ids.length === 1));
  assert.ok(rosterItems(r).every(i => i.verdict === 'pass' && i.table === '가4'));
  // 머리카락과 소품은 없어도 되고, 있어도 세지 않는다.
  assert.ok(roster([...full(), part(20, 'hair_front'), part(21, 'hat')]).every(e => e.state === 'present'));
});

test('가4 있어야 할 부위: 한쪽 손이 없으면 반대쪽 손이 있어도 불합격이다 (종류가 아니라 좌우를 따로 센다)', () => {
  // 틀린 예: 손이 한 장뿐인 시트. 전에는 그 손을 양쪽에 말없이 썼다.
  const r = roster(without('hand_L'));
  assert.equal(stateOf(r, 'hand_L'), 'missing');
  assert.equal(stateOf(r, 'hand_R'), 'present');
  const items = rosterItems(r), bad = items.filter(i => i.verdict === 'fail');
  assert.deepEqual(bad.map(i => `${i.part}:${i.code}:${i.grade}`), ['hand_L:PART_MISSING:error']);
  assert.ok(bad[0].blocking);
  // 사전 검수에 넣으면 불합격이고, 공통 틀의 판정도 불합격이다 (출처: 정의).
  const gate = anatomyGate([], [], [], undefined, { roster: r });
  assert.equal(gate.verdict, 'fail');
  assert.equal(judge(anatomyLines(gate)).verdict, 'fail');
  assert.equal(bad[0].line!.provisional, undefined);
  // 머리, 몸통, 다리, 팔도 마찬가지다.
  for (const n of ['head', 'torso', 'leg_R', 'arm_L']) assert.equal(stateOf(roster(without(n)), n), 'missing', n);
});

test('가4 있어야 할 부위: 없는 부위는 답 파일에 까닭을 적어 둔 것만 지나간다', () => {
  // 맞는 예: 먼 팔과 손이 망토에 가려 없다고 적어 둔 캐릭터.
  const r = roster(without('arm_L', 'hand_L'), { absent: { arm_L: '망토에 가림', hand_L: '망토에 가림' } });
  assert.equal(stateOf(r, 'arm_L'), 'absent');
  assert.equal(stateOf(r, 'hand_L'), 'absent');
  const items = rosterItems(r);
  assert.ok(items.every(i => i.verdict === 'pass'));
  assert.match(items.find(i => i.part === 'arm_L')!.why, /망토에 가림/, '적어 둔 까닭이 보고서에 나온다');
  // 까닭이 비어 있거나 한 글자면 적지 않은 것이다.
  assert.equal(stateOf(roster(without('arm_L'), { absent: { arm_L: '' } }), 'arm_L'), 'missing');
  assert.equal(stateOf(roster(without('arm_L'), { absent: { arm_L: ' x ' } }), 'arm_L'), 'missing');
  assert.equal(stateOf(roster(without('arm_L'), { absent: { arm_L: '없음' } }), 'arm_L'), 'absent');
  // 다른 부위에 적은 까닭은 이 부위에 쓰이지 않는다.
  assert.equal(stateOf(roster(without('arm_L'), { absent: { hand_L: '망토에 가림' } }), 'arm_L'), 'missing');
  // 몸통은 리그의 뿌리라, 까닭을 적어도 없으면 안 된다.
  assert.equal(stateOf(roster(without('torso'), { absent: { torso: '없어도 됨' } }), 'torso'), 'missing');
  // 있는 부위를 없다고 적어도 있는 것으로 친다.
  assert.equal(stateOf(roster(full(), { absent: { arm_L: '망토에 가림' } }), 'arm_L'), 'present');
});

test('가4 있어야 할 부위: 반대쪽 그림을 같이 쓰려면 그렇게 적어야 한다', () => {
  const r = roster(without('hand_L'), { same_as: { hand_L: 'hand_R' } });
  assert.equal(stateOf(r, 'hand_L'), 'shared');
  assert.match(rosterItems(r).find(i => i.part === 'hand_L')!.why, /hand_R의 그림을 같이 쓴다/);
  // 반대쪽이 아닌 이름, 없는 파츠를 가리키면 쓰이지 않는다.
  assert.equal(stateOf(roster(without('hand_L'), { same_as: { hand_L: 'arm_R' } }), 'hand_L'), 'missing');
  assert.equal(stateOf(roster(without('hand_L', 'hand_R'), { same_as: { hand_L: 'hand_R' } }), 'hand_L'), 'missing');
  assert.equal(stateOf(roster(without('head'), { same_as: { head: 'torso' } }), 'head'), 'missing', '머리는 같이 쓸 반대쪽이 없다');
});

test('가4 있어야 할 부위: 같은 이름이 두 조각에 붙어 있으면 불합격이다', () => {
  // 틀린 예: 두 조각에 모두 hand_L이라고 답한 시트 (왼손만 두 장).
  const r = roster([...without('hand_R'), part(30, 'hand_L')]);
  assert.equal(stateOf(r, 'hand_L'), 'duplicate');
  assert.deepEqual(r.find(e => e.name === 'hand_L')!.ids.length, 2);
  assert.equal(stateOf(r, 'hand_R'), 'missing');
  const bad = rosterItems(r).filter(i => i.verdict === 'fail').map(i => `${i.part}:${i.code}`).sort();
  assert.deepEqual(bad, ['hand_L:PART_DUPLICATE', 'hand_R:PART_MISSING']);
  // 머리카락도 같은 이름이 둘이면 잘못이다.
  assert.equal(stateOf(roster([...full(), part(40, 'hair_back'), part(41, 'hair_back')]), 'hair_back'), 'duplicate');
});

test('가4 문제 코드: 뜻과 고치는 법이 있고, 다시 그릴 일이 아니라 입력을 채울 일로 적혀 있다', () => {
  for (const code of ['PART_MISSING', 'PART_DUPLICATE']) { const d = explain(code)!; assert.ok(d.title && d.meaning && d.fix, code); assert.equal(d.kind, 'input'); }
  assert.match(explain('PART_MISSING')!.fix, /absent/);
  assert.match(explain('PART_MISSING')!.fix, /same_as/);
});

test('가4 조립: 적어 둔 부위만 반대쪽 그림을 같이 쓰고, 적지 않으면 채우지 않는다', () => {
  // 뒤쪽 손을 그리지 않은 인형. 이름 붙이기는 하나뿐인 손을 앞쪽 손으로 본다.
  const split = splitSheet(drawPuppetSheet({ omit: ['hand_L'] }));
  const skin = findSkinReference(split.parts);
  const feats = split.parts.map(p => measurePart(p, skin));
  const names = nameParts(feats);
  assert.ok(names.parts.some(p => p.name === 'hand_R') && !names.parts.some(p => p.name === 'hand_L'));
  assert.equal(stateOf(roster(names.parts), 'hand_L'), 'missing');
  const infos = names.parts.map(n => ({ piece: split.parts.find(p => p.id === n.id)!, named: n, feats: feats.find(f => f.id === n.id)! }));
  // 적지 않았으면 뒤쪽 손은 없는 채로 둔다.
  const bare = analyze(infos, { share: new Set() });
  assert.equal(bare.hand.L, undefined);
  assert.equal(bare.shared.size, 0);
  assert.ok(!bare.parts.has('hand_L'));
  // 같이 쓴다고 적었으면 앞쪽 손의 그림을 쓴다.
  const shared = analyze(infos, { share: new Set(['hand_L']) });
  assert.equal(shared.shared.get('hand_L'), 'hand_R');
  assert.ok(shared.hand.L);
});
