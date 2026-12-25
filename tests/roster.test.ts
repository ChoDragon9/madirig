// 있어야 할 부위가 하나씩 있는지 세는 검사 (검사 기준표 가4). 값만 넣어 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roster, REQUIRED_PARTS, NamedPart, Role, nameParts, extraParts, EXTRA_LIKE } from '../src/core/naming.js';
import { rosterItems, anatomyGate, anatomyLines, gateLookId } from '../src/core/anatomy.js';
import type { PartFeatures } from '../src/core/measure.js';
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

test('가4 더 있는 부위: 이름 없는 조각이 이미 찾은 팔, 다리, 손과 닮았으면 리깅하지 않고 묻는다 (팔이 셋인 시트)', () => {
  const feat = (id: number, length: number, area: number, medianWidth: number, skin = 0.1): PartFeatures => ({ id, length, area, medianWidth, skin } as unknown as PartFeatures);
  const named = [part(1, 'head'), part(2, 'torso'), part(3, 'arm_R'), part(4, 'arm_L'), part(5, 'hand_R'), part(6, 'hand_L'), part(7, 'leg_R'), part(8, 'leg_L')];
  const body = [feat(1, 180, 33000, 170, 0.6), feat(2, 260, 50000, 190), feat(3, 200, 15000, 75), feat(4, 200, 15000, 75), feat(5, 90, 5900, 60, 0.8), feat(6, 90, 5900, 60, 0.8), feat(7, 300, 23000, 80), feat(8, 300, 23000, 80)];
  assert.deepEqual(EXTRA_LIKE, { length: 0.15, area: 0.28, width: 0.25, handLength: 0.2, handSkin: 0.2 });
  // 틀린 예: 팔이 셋인 시트. 세 번째 팔은 이름 붙일 자리가 없어 prop_11이 된다.
  const three = extraParts([...body, feat(11, 205, 15500, 76)], [...named, part(11, 'prop_11')]);
  assert.deepEqual(three, [{ id: 11, name: 'prop_11', like: 'arm_R', likeId: 3 }]);
  // 맞는 예: 팔과 크기가 다른 소품(긴 지팡이), 그리고 사람이 이름을 붙인 소품(보고 정한 것)은 따지지 않는다.
  assert.deepEqual(extraParts([...body, feat(11, 400, 9000, 22)], [...named, part(11, 'prop_11')]), []);
  assert.deepEqual(extraParts([...body, feat(11, 205, 15500, 76)], [...named, part(11, 'staff')]), []);
  // 경계: 길이는 15%까지 닮은 것으로 본다 (200과 235는 14.9%, 236은 15.3%).
  assert.equal(extraParts([...body, feat(11, 235, 15500, 76)], [...named, part(11, 'prop_11')]).length, 1);
  assert.equal(extraParts([...body, feat(11, 236, 15500, 76)], [...named, part(11, 'prop_11')]).length, 0);
  // 넓이 28%, 폭 25%도 같다.
  assert.equal(extraParts([...body, feat(11, 205, 20800, 76)], [...named, part(11, 'prop_11')]).length, 1);
  assert.equal(extraParts([...body, feat(11, 205, 20900, 76)], [...named, part(11, 'prop_11')]).length, 0);
  assert.equal(extraParts([...body, feat(11, 205, 15500, 100)], [...named, part(11, 'prop_11')]).length, 1);
  assert.equal(extraParts([...body, feat(11, 205, 15500, 101)], [...named, part(11, 'prop_11')]).length, 0);
  // 손: 넓이와 길이가 닮고 살색 비율이 0.2 안이면 손이 더 있는 것으로 의심한다. 살색이 아닌 비슷한 크기의 소품은 아니다.
  assert.deepEqual(extraParts([...body, feat(12, 92, 6000, 61, 0.75)], [...named, part(12, 'prop_12')]), [{ id: 12, name: 'prop_12', like: 'hand_R', likeId: 5 }]);
  assert.deepEqual(extraParts([...body, feat(12, 92, 6000, 61, 0.5)], [...named, part(12, 'prop_12')]), []);
  // 사전 검수: 답 없이는 리깅하지 않는다 (묻기). 소품이라고 답하면 지나가고, 하나 더 그려진 팔이라고 답하면 막는다.
  const key = gateLookId('가4', 'extra_11', '');
  const g = anatomyGate([], [], [], undefined, { extras: three });
  const it = g.items.find(i => i.check === 'extra_part')!;
  assert.deepEqual([g.verdict, it.grade, it.blocking, it.code, it.look, it.table, it.part], ['unknown', 'ask', true, 'PART_EXTRA_UNSURE', key, '가4', 'prop_11']);
  assert.match(it.ask ?? '', /11번 조각이 3번 arm_R와 모양과 크기가 닮았어요.*팔이 하나 더 그려진 시트/);
  assert.equal(anatomyLines(g).find(l => l.where === 'extra_11')?.provisional, true, '출처 없는 범위라 임시로 적힌다 (묻기만 정한다)');
  assert.equal(anatomyGate([], [], [], { [key]: 'ok' }, { extras: three }).verdict, 'pass');
  const bad = anatomyGate([], [], [], { [key]: 'problem' }, { extras: three });
  assert.deepEqual([bad.verdict, bad.items.find(i => i.check === 'extra_part')!.code], ['fail', 'PART_EXTRA']);
  for (const code of ['PART_EXTRA_UNSURE', 'PART_EXTRA']) { const d = explain(code); assert.ok(d && d.title && d.meaning && d.fix, code); }
  // 닮은 조각이 없으면 항목도 없다 (보통의 시트).
  assert.ok(!anatomyGate([], [], [], undefined, { extras: [] }).items.some(i => i.check === 'extra_part'));
});
