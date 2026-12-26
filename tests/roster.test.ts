// 있어야 할 부위가 하나씩 있는지 세는 검사 (검사 기준표 가4). 값만 넣어 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roster, REQUIRED_PARTS, NamedPart, Role, nameParts, extraParts, hiddenHands, applyNameAnswers, EXTRA_LIKE } from '../src/core/naming.js';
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

test('나1 이름을 바꾼 손: 도구나 모델이 손으로 본 조각, 손 자리가 비었을 때 손만 한 조각은 손이 아닌 이름으로 지나가지 못한다. 진짜 소품은 묻지 않는다', () => {
  const feat = (id: number, area: number, slender: number): PartFeatures => ({ id, area, slender } as unknown as PartFeatures);
  const body = [part(1, 'head'), part(2, 'torso'), part(3, 'arm_R'), part(4, 'arm_L'), part(7, 'leg_R'), part(8, 'leg_L')];
  const feats = [feat(1, 33000, 1), feat(2, 50000, 1.5), feat(3, 10000, 4), feat(4, 10000, 4), feat(5, 5900, 1.5), feat(6, 5900, 1.5), feat(7, 23000, 4), feat(8, 23000, 4), feat(11, 7000, 26), feat(12, 9000, 1.2), feat(13, 5000, 1.2)];
  const raw = [...body, part(5, 'hand_R'), part(6, 'hand_L'), part(11, 'prop_11'), part(12, 'prop_12'), part(13, 'prop_13')];
  const none = new Set<number>(), both = new Set([5, 6]);
  const names = (o: Record<string, string>): NamedPart[] => applyNameAnswers({ parts: raw, missing: [], minConfidence: 1 }, o).parts;
  const got = (o: Record<string, string>, checked = none, seen = none, r = raw): string[] => hiddenHands(feats, names(o), r, checked, seen).map(h => `${h.id}:${h.name}:${h.why}`);
  // 맞는 예: 도구가 읽은 손이 손 이름 그대로다. 이름을 붙인 소품은 묻지 않는다.
  assert.deepEqual(got({ '11': 'staff', '12': 'hat', '13': 'pouch' }), []);
  // 틀린 예: 어떤 이름으로 바꿔도 잡는다 (소품, 머리카락, 다른 몸 부위, 잘못 쓴 손 이름).
  for (const n of ['glove', 'hair_front', 'arm_L', 'hand_r']) assert.ok(got({ '6': n }).includes(`6:${n}:read`), n);
  // 틀린 예: 진짜 손을 소품으로 돌리고, 좌우 구별이 없는 다른 조각을 손이라고 불러 자리를 채웠다.
  assert.deepEqual(got({ '5': 'glove_a', '6': 'glove_b', '12': 'hand_R', '13': 'hand_L' }), ['5:glove_a:read', '6:glove_b:read']);
  // 도구가 손으로 읽지 못한 손(장갑)도, 모델이 알아보거나 손 자리가 비었으면 잡는다. 길쭉한 막대와 큰 모자는 묻지 않는다.
  assert.deepEqual(got({ '13': 'mitten' }, none, new Set([13])), ['13:mitten:model']);
  const gloved = raw.map(p => (p.role === 'hand' ? part(p.id, `prop_${p.id}`) : p));
  const g = applyNameAnswers({ parts: gloved, missing: [], minConfidence: 1 }, { '5': 'mitten_a', '6': 'mitten_b', '11': 'staff', '12': 'hat' }).parts.filter(p => p.id !== 13);
  assert.deepEqual(hiddenHands(feats, g, gloved, none, none).map(h => `${h.id}:${h.why}`), ['5:size', '6:size']);
  // 틀린 예: 손이 하나도 없다고 읽힌 시트에서, 도구가 머리카락이라고 부른 조각이 장갑일 수 있다.
  const mitt = [...body, part(5, 'hair_back'), part(6, 'hair_front')];
  assert.deepEqual(hiddenHands(feats, mitt, mitt, none, none).map(h => `${h.id}:${h.why}`), ['5:size', '6:size']);
  // 모델이 손으로 알아본 머리카락도 잡는다.
  const oneHand = [...body, part(5, 'hand_R'), part(13, 'hair_back')];
  assert.deepEqual(hiddenHands(feats, oneHand, oneHand, none, new Set([13])).map(h => `${h.id}:${h.why}`), ['13:model']);
  // 맞는 예: 손 조각이 있으면 도구가 머리카락이라고 읽은 작은 조각은 크기만으로 묻지 않는다 (뒤쪽 손이 가려진 캐릭터).
  assert.deepEqual(hiddenHands(feats, oneHand, oneHand, none, none), []);
  // 맞는 예: 파일 이름이 머리카락인 조각(다시 받은 parts 폴더)은 시트와 같이 다룬다. 답 파일이 머리카락이라고 부른 조각은 묻는다.
  const named = applyNameAnswers({ parts: [...body, part(5, 'hand_R'), part(13, 'prop_13')], missing: [], minConfidence: 1 }, { '13': 'hair_back' }).parts;
  const rawNamed = [...body, part(5, 'hand_R'), part(13, 'prop_13')];
  assert.deepEqual(hiddenHands(feats, named, rawNamed, none, none).map(h => `${h.id}:${h.why}`), ['13:size']);
  assert.deepEqual(hiddenHands(feats, named, rawNamed, none, none, new Set([13])), []);
  // 넓이의 경계는 작은 쪽 팔의 0.75배 (nameParts가 손을 고르는 값과 같다). 길쭉함은 3.5 미만.
  const only = (f: PartFeatures): number => hiddenHands([...feats.filter(x => x.id < 5), f], [...body, part(13, 'x')], [...body, part(13, 'prop_13')], none, none).length;
  assert.deepEqual([only(feat(13, 7500, 3.4)), only(feat(13, 7501, 3.4)), only(feat(13, 7500, 3.5))], [1, 0, 0]);
  // 두 손 자리가 모두 좌우를 확인하는 손이면, 남는 조각은 손처럼 보여도 묻지 않는다 (잘못 읽은 이름을 고친 것).
  assert.deepEqual(got({ '13': 'pouch' }, both, new Set([13])), []);

  // 사전 검수: 답이 없으면 묻고, 사용자가 손이라고 하면 막고, 아니라고 하면 지나간다. 답 파일의 checks로는 지나가지 못한다.
  const hidden = [{ id: 6, name: 'glove', why: 'read' as const }];
  const gate = (human?: Record<string, 'right' | 'left' | 'none'>, checks?: Record<string, string>) => { const r = anatomyGate([], [], [], checks, { hiddenHands: hidden, human }); return [r.verdict, r.items[0].code]; };
  assert.deepEqual(gate(), ['unknown', 'HAND_RENAMED']);
  assert.deepEqual(gate(undefined, { hand_6_is: 'none', hand_6_by: 'human', '6': 'none' }), ['unknown', 'HAND_RENAMED']);
  assert.deepEqual(gate({ 6: 'left' }), ['fail', 'HAND_MISNAMED']);
  assert.deepEqual(gate({ 6: 'none' }), ['pass', undefined]);
  // 같이 쓰는 손: 좌우가 있으면(윤곽을 재지 못한 것도) 모델이 맞는 쪽이라고 해도 불합격.
  const shared = anatomyGate([{ name: 'hand_R', id: 5, side: 'R', sharedAs: 'hand_L', model: { side: 'right', score: 0.45, presence: 0.95, why: '' } }], [], [], undefined);
  assert.deepEqual([shared.verdict, shared.items.find(i => i.verdict === 'fail')!.part, shared.items.find(i => i.verdict === 'fail')!.code], ['fail', 'hand_L', 'HAND_SHARED_TWO_SIDES']);
  for (const code of ['HAND_RENAMED', 'HAND_MISNAMED', 'HAND_SHARED_TWO_SIDES']) { const d = explain(code); assert.ok(d && d.title && d.meaning && d.fix, code); }
});
