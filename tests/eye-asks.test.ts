// 그림을 보고 답하는 네 검사: 가6 기준 그림에서 파츠 찾기, 가11 손 그림, 가12 섞인 부위, 가13 기준 그림 자체.
// 규칙은 값만 넣어 시험하고, 기준 그림을 재는 것은 가짜 인형으로, 끝까지 돌리는 것은 하나만 둔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { drawPuppetSheet, drawPuppetReference, PuppetOptions, PuppetRefOptions } from './helpers/puppet.js';
import { run, exists, stopped } from './helpers/run.js';
import { LOOKS_OK } from './helpers/looks.js';
import { splitSheet } from '../src/core/split.js';
import { findSkinReference, measurePart } from '../src/core/measure.js';
import { nameParts } from '../src/core/naming.js';
import { analyze } from '../src/core/assemble.js';
import { prepareRef } from '../src/core/refmatch.js';
import { newRaster } from '../src/core/raster.js';
import { placeWithReference } from '../src/solve/place.js';
import { anatomyGate, anatomyLines, weakMatches, whichKey, whichPieces, GATE_LIMITS, AnatomyItem, AnatomyResult, GateOptions, PartMatch } from '../src/core/anatomy.js';
import { checkReference, cropReference, cutPiece, refBend, HandClassifier, RefFinding } from '../src/core/refcheck.js';
import { isProvisional, judge } from '../src/core/verdict.js';
import { PROBLEMS } from '../src/core/problems.js';
import { EXIT } from '../src/cli/main.js';

const gate = (o: GateOptions, checks: Record<string, string> = {}): AnatomyResult => anatomyGate([], [], [], checks, { about: 'pic1', ...o });
const only = (r: AnatomyResult): AnatomyItem => { assert.equal(r.items.length, 1, r.items.map(i => `${i.check}:${i.part}`).join()); return r.items[0]; };
/** 답이 없으면 막고(묻기), ok면 통과, problem이면 불합격이고, 그림이 바뀌면 옛 답을 쓰지 않는다. */
const asks = (o: GateOptions, open: string, bad: string): AnatomyItem => {
  const r = gate(o), i = only(r), key = i.look!;
  assert.equal(r.verdict, 'unknown'); assert.equal(i.blocking, true); assert.equal(i.grade, 'ask'); assert.equal(i.code, open); assert.ok(PROBLEMS[open] && PROBLEMS[bad]);
  assert.equal(judge(anatomyLines(r)).verdict, 'review');
  assert.equal(gate(o, { [key]: 'unsure' }).verdict, 'unknown', '모르겠다는 답은 답이 아니다');
  const ok = gate(o, { [key]: 'ok' }); assert.equal(ok.verdict, 'pass'); assert.equal(judge(anatomyLines(ok), { [key]: 'ok' }).verdict, 'pass');
  const no = gate(o, { [key]: 'problem' }); assert.equal(no.verdict, 'fail'); assert.ok(no.items.every(x => x.code === bad)); assert.equal(judge(anatomyLines(no), { [key]: 'problem' }).verdict, 'fail');
  assert.equal(gate({ ...o, about: 'pic2' }, { [key]: 'ok' }).verdict, 'unknown', '그림이 바뀌면 옛 답으로 통과하지 못한다');
  return i;
};

const M = (name: string, id: number, score: number): PartMatch => ({ name, id, score });
const ALL = [M('head', 1, 0.8), M('torso', 2, 0.8), M('leg_R', 3, 0.7), M('leg_L', 4, 0.65), M('hand_R', 5, 0.7), M('hand_L', 6, 0.7), M('hair_back', 7, 0.7)];

test('가6 기준 그림에서 파츠 찾기: 0.6(손은 0.66) 미만이 하나라도 있으면 한 질문으로 묻고, 모두 찾았으면 묻지 않는다. 기준값은 임시라 묻기만 정한다', () => {
  assert.deepEqual(weakMatches([M('head', 1, 0.6), M('hand_R', 2, 0.66)]), []);
  assert.deepEqual(weakMatches([M('head', 1, 0.599), M('hand_R', 2, 0.659)]).map(m => m.id), [1, 2]);
  assert.ok(isProvisional(GATE_LIMITS.partMatch) && isProvisional(GATE_LIMITS.handMatch));
  const fine = gate({ matches: ALL }); assert.equal(fine.verdict, 'pass'); assert.equal(only(fine).look, undefined);
  // 틀린 예: 다른 캐릭터의 그림. 못 찾은 파츠가 여럿이어도 질문은 하나고, 글에 모두 적힌다.
  const other = asks({ matches: ALL.map(m => ({ ...m, score: m.score - 0.3 })) }, 'REF_MATCH_UNSURE', 'REF_OTHER_CHARACTER');
  for (const m of ALL) assert.ok(other.ask!.includes(`${m.id}번 ${m.name}`)); assert.match(other.ask!, /reference\.webp/);
  // 맞는 예: 망토에 반쯤 가린 뒷머리. 묻고, 괜찮다고 답하면 지나간다.
  const hair = ALL.map(m => (m.name === 'hair_back' ? { ...m, score: 0.35 } : m)), i = asks({ matches: hair }, 'REF_MATCH_UNSURE', 'REF_OTHER_CHARACTER');
  // 답은 못 찾은 조각 목록이 아니라 그림 전체에 묶인다: 다른 답을 넣어 다시 돌려 못 찾은 파츠가 늘어도 같은 그림을 다시 묻지 않는다.
  // (그림이 바뀌면 asks가 본 대로 옛 답을 쓰지 않는다.)
  const more = gate({ matches: hair.map(m => (m.name === 'head' ? { ...m, score: 0.2 } : m)) }, { [i.look!]: 'ok' });
  assert.equal(more.verdict, 'pass'); assert.equal(only(more).look, i.look);
  // 몸통 이름을 따로 묻는 중이면(가5) 몸통을 두 번 묻지 않는다.
  const twice = gate({ matches: ALL.map(m => (m.name === 'torso' ? { ...m, score: 0.2 } : m)), torsoDoubt: { id: 2, score: 0.2, bigger: [{ id: 9, name: 'prop_9', times: 2 }] } });
  assert.deepEqual(twice.items.filter(x => x.verdict === 'unknown').map(x => x.table), ['가5']);
});

test('가11 손 그림: 두 손을 한 질문으로 늘 묻고, 망가진 손의 번호를 적으면 그 손만, 적지 않으면 두 손을 불합격으로 낸다', () => {
  const o: GateOptions = { handPieces: [{ id: 5, name: 'hand_R' }, { id: 6, name: 'hand_L' }] };
  const i = asks(o, 'HAND_DRAWING_UNSEEN', 'HAND_BROKEN'), key = i.look!;
  assert.match(i.ask!, /5번 hand_R, 6번 hand_L/); assert.match(i.ask!, /여섯/); assert.match(i.ask!, /네 손가락으로 그린 그림체.*ok/); assert.equal(i.line!.show, 'debug/hands.webp');
  assert.deepEqual(gate(o, { [key]: 'problem', [whichKey(key)]: '6' }).items.map(x => `${x.part}:${x.id}`), ['hand_L:6']);
  const both = gate(o, { [key]: 'problem' }); assert.deepEqual(both.items.map(x => x.part), ['hand_R', 'hand_L']); assert.equal(both.items.filter(x => x.look).length, 1, '질문은 하나로 남는다');
  assert.equal(gate({ handPieces: [{ id: 5, name: 'hand_R' }, { id: 8, name: 'hand_L' }] }, { [key]: 'ok' }).verdict, 'unknown', '다른 조각을 손이라고 하면 다시 묻는다');
  assert.equal(gate(o, { [whichKey(key)]: '6' }).verdict, 'unknown', '번호만 적은 것은 답이 아니다');
  assert.equal(gate({ handPieces: [] }).items.length, 0, '손이 없으면 묻지 않는다');
});

test('가12 섞인 부위: 시트 전체를 한 질문으로 묻고, 적은 번호의 조각만 불합격으로 낸다. 없는 번호는 버린다', () => {
  const pieces = [{ id: 2, name: 'torso' }, { id: 5, name: 'arm_R' }, { id: 12, name: 'prop_12' }], i = asks({ pieces }, 'PART_MIXED_UNSEEN', 'PART_MIXED'), key = i.look!;
  assert.match(i.ask!, /numbered\.webp의 조각 3개/); assert.match(i.ask!, /몸통에 팔/); assert.match(i.ask!, /빈틈없이 그린 옆구리.*괜찮/);
  assert.deepEqual(gate({ pieces }, { [key]: 'problem', [whichKey(key)]: '2, 12' }).items.map(x => x.part), ['torso', 'prop_12']);
  assert.deepEqual(whichPieces({ [whichKey(key)]: '1 99' }, key, pieces), []);
  const none = gate({ pieces }, { [key]: 'problem', [whichKey(key)]: '99' }); assert.equal(none.verdict, 'fail'); assert.match(only(none).why, /_which/);
});

test('가13 기준 그림 자체: 모두 재서 맞으면 묻지 않고, 틀려 보이거나 가려서 재지 못했으면 한 질문으로 묻는다', () => {
  const f = (what: RefFinding['what'], part: string, id: number, state: RefFinding['state'], why = `${part} ${state}`): RefFinding => ({ what, part, id, state, why });
  const good = [f('hand', 'hand_R', 5, 'ok'), f('hand', 'hand_L', 6, 'ok'), f('knee', 'leg_R', 3, 'ok')];
  assert.equal(gate({ refCheck: good }).verdict, 'pass');
  // 틀린 예: 왼손이 둘. 틀려 보인다고 질문에 적힌다.
  const bad = asks({ refCheck: [f('hand', 'hand_R', 5, 'wrong', '앞쪽 손 자리에 왼손'), ...good.slice(1)] }, 'REF_UNSURE', 'REF_WRONG'); assert.match(bad.ask!, /틀려 보이는 곳이 있어요: 앞쪽 손 자리에 왼손/);
  // 맞는 예: 손이 망토에 가림. 막지 않고 사람에게 묻고, 가린 것은 틀린 것이 아니라고 알려 준다.
  const hidden = asks({ refCheck: [f('hand', 'hand_R', 5, 'unmeasured'), ...good.slice(1)] }, 'REF_UNSURE', 'REF_WRONG'); assert.match(hidden.ask!, /가려 보이지 않는 것은 틀린 것이 아니에요/);
  // 답은 틀려 보이는 곳 목록이 아니라 기준 그림 전체에 묶인다: 재지 못한 것만 있던 실행에서 답한 뒤
  // 틀려 보이는 곳이 새로 재져도 같은 그림을 다시 묻지 않는다. (그림이 바뀌면 asks가 본 대로 옛 답을 쓰지 않는다.)
  assert.equal(bad.look, hidden.look);
  assert.equal(gate({ refCheck: [f('hand', 'hand_R', 5, 'wrong', '앞쪽 손 자리에 왼손'), ...good.slice(1)] }, { [hidden.look!]: 'ok' }).verdict, 'pass');
  assert.equal(gate({ refCheck: [] }).verdict, 'unknown', '아무것도 재지 못한 것은 통과가 아니다');
});

test('가13 굽은 각도: 팔은 22도, 다리는 19도를 넘게 거꾸로면 틀린 것이고, 더 굽혀도 점수가 또렷이 오르지 않으면 파츠의 각도로 본다', () => {
  assert.equal(refBend('arm', 0, 22, 0.2).state, 'ok'); assert.equal(refBend('arm', 0, 23, 0.2).state, 'wrong'); assert.equal(refBend('arm', 0, -40, 0.2).state, 'ok');
  assert.equal(refBend('leg', 0, -19, 0.2).state, 'ok'); assert.equal(refBend('leg', 0, -20, 0.2).state, 'wrong'); assert.equal(refBend('leg', 0, 40, 0.2).state, 'ok');
  assert.equal(refBend('arm', 0, 40, 0.079).state, 'ok'); assert.equal(refBend('arm', 12, 12, 0.08).state, 'wrong', '파츠의 각도에 더한다');
});

function measure(opts: PuppetOptions, ref: PuppetRefOptions, classify: HandClassifier | null): Map<string, RefFinding> {
  const split = splitSheet(drawPuppetSheet(opts)), skin = findSkinReference(split.parts), feats = split.parts.map(p => measurePart(p, skin)), names = nameParts(feats);
  const a = analyze(names.parts.map(n => ({ piece: split.parts.find(p => p.id === n.id)!, named: n, feats: feats.find(f => f.id === n.id)! })));
  const pic = drawPuppetReference(opts, ref), place = placeWithReference(a, prepareRef(pic), {});
  return new Map(checkReference(a, place.ctx!, pic, place.matches, classify).map(f => [`${f.part}:${f.what}`, f]));
}

test('가13 기준 그림 재기: 거꾸로 꺾인 팔, 왼쪽을 본 발, 왼손 둘을 기준 그림에서 찾아내고, 맞는 그림은 틀렸다고 하지 않는다', () => {
  const sides = (...s: Array<'right' | 'left'>): HandClassifier => () => ({ side: s.shift() ?? null, why: '' });
  const good = measure({}, {}, sides('right', 'left'));
  // 맞는 예: 모자를 쓴 인형의 뒤쪽 발은 가려져서 뒤집은 쪽이 더 잘 맞는다. 그래도 틀렸다고 하지 않는다.
  assert.ok([...measure({ marks: true, hat: true }, {}, null).values()].every(f => f.state !== 'wrong'));
  assert.ok([...good.values()].every(f => f.state !== 'wrong'), JSON.stringify([...good.values()])); assert.equal(good.get('hand_R:hand')!.state, 'ok'); assert.equal(good.get('hand_L:hand')!.state, 'ok'); assert.equal(good.get('arm_R:elbow')!.state, 'ok');
  const bent = measure({}, { bentArm: 'backward' }, sides('left', 'left'));
  assert.equal(bent.get('arm_R:elbow')!.state, 'wrong', JSON.stringify(bent.get('arm_R:elbow'))); assert.equal(bent.get('hand_R:hand')!.state, 'wrong'); assert.equal(bent.get('hand_L:hand')!.state, 'ok');
  const feet = measure({ size: 2048 }, { mirror: ['leg_R', 'leg_L'] }, null);
  assert.equal(feet.get('leg_R:foot')!.state, 'wrong'); assert.equal(feet.get('leg_L:foot')!.state, 'unmeasured', '가려진 뒤쪽 발은 뒤집혀 보여도 틀렸다고 하지 않고 묻는다'); assert.equal(feet.get('hand_R:hand')!.state, 'unmeasured', '모델을 끄면 손은 재지 못한 것이다');
});

test('가13 오려 내기: 모델에는 파츠 그림이 아니라 기준 그림의 픽셀을 넣고, 파츠를 둘로 자르면 남은 쪽만 남는다', () => {
  const piece = splitSheet(drawPuppetSheet({})).parts[0], ref = newRaster(1024, 1024, [10, 20, 30, 255]);
  const crop = cropReference(ref, piece, { s: 1, cos: 1, sin: 0, tx: 0, ty: 0 })!, on = crop.data.findIndex((v, i) => i % 4 === 3 && v === 255) - 3;
  assert.deepEqual([...crop.data.slice(on, on + 4)], [10, 20, 30, 255]); assert.equal(crop.data[3], 0, '파츠 바깥은 비운다');
  const half = cutPiece(piece, (_x, y) => y >= piece.cy)!; assert.ok(half.area < piece.area && half.cy > piece.cy); assert.equal(cutPiece(piece, () => false), null);
});

test('그림 보고 답하기 네 가지: --no-ask로도 못 건너뛰고 한 번에 하나씩만 묻는다. 다른 캐릭터라고 답하면 요청서 없이, 망가진 손이라고 답하면 그 손의 요청서를 내고 막는다', async () => {
  const ask = await run({}, {}, 'puppet', {}, undefined, false);
  assert.equal(ask.code, EXIT.NEEDS_INPUT); assert.ok(!(await exists(join(ask.dir, 'candidates'))));
  const qs = (JSON.parse(await readFile(join(ask.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; answered: boolean; show: string }> }).questions;
  const of = (t: string) => qs.filter(q => q.id.startsWith(`look_${t}_`));
  for (const [t, show] of [['가6', 'debug/reference.webp'], ['가11', 'debug/hands.webp'], ['가12', 'debug/numbered.webp'], ['가13', 'debug/reference.webp']]) { assert.equal(of(t).length, 1, t); assert.ok(of(t)[0].blocking && !of(t)[0].answered); assert.equal(of(t)[0].show, show); }
  assert.match(await readFile(join(ask.dir, 'REPORT.md'), 'utf8'), /기준 그림 자체 \(가13\) \| 기준 그림 \|/);
  const other = await run({}, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '가6:match': 'problem' });
  assert.equal(other.code, EXIT.BLOCKED); assert.equal(stopped(other).fix_guide, null); assert.ok(stopped(other).next.some(n => /기준 그림부터 바꿔/.test(n)));
  const id = (JSON.parse(await readFile(join(ask.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> }).parts.find(p => p.name === 'hand_L')!.id;
  const answers = join(ask.dir, 'hand.json'); await writeFile(answers, JSON.stringify({ checks: { [of('가11')[0].id]: 'problem', [whichKey(of('가11')[0].id)]: String(id) } }));
  const broken = await run({}, { answers }, 'puppet', {}, undefined, false);
  assert.equal(broken.code, EXIT.BLOCKED); assert.deepEqual(stopped(broken).fix_guide?.items.map(x => `${x.part}:${x.code}`), ['hand_L:HAND_BROKEN']);
  assert.match(await readFile(join(broken.dir, stopped(broken).fix_guide!.file), 'utf8'), /손가락/);
});
