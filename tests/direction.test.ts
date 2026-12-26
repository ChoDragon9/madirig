// 기준 그림과 견주는 검수: 파츠의 방향(좌우 뒤집힘)과 소품을 붙일 곳. 가짜 시트와 가짜 기준 그림을 쓴다.
// 리깅(풀기, 미리보기)은 하지 않고, 기준 그림에서 찾기와 방향 검수까지만 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawPuppetSheet, drawPuppetReference, PuppetOptions, PuppetRefOptions, SHIRT, SKIN } from './helpers/puppet.js';
import { Raster } from '../src/core/raster.js';
import { splitSheet, PartPiece } from '../src/core/split.js';
import { findSkinReference, measurePart } from '../src/core/measure.js';
import { nameParts } from '../src/core/naming.js';
import { analyze, Analysis, xfApply } from '../src/core/assemble.js';
import { prepareRef, mirrorPiece, mirrorX } from '../src/core/refmatch.js';
import { placeWithReference, PlaceResult, chooseAnchor, AnchorCandidate, nearestPixel, WORN_SHARE, TOUCH, BRUSH, NEAR_GAP, BIG_PROP } from '../src/solve/place.js';
import { directionGate, directionVerdict, referenceFacesOtherWay, needsFacingCheck, selfSymmetry, DirectionItem, DIR_MARGIN, DIR_MIN_SCORE } from '../src/core/direction.js';

function load(opts: PuppetOptions, ref: PuppetRefOptions = {}, attach: Record<string, string> = {}): { analysis: Analysis; place: PlaceResult } {
  const split = splitSheet(drawPuppetSheet(opts));
  const skin = findSkinReference(split.parts);
  const feats = split.parts.map(p => measurePart(p, skin));
  const names = nameParts(feats);
  const analysis = analyze(names.parts.map(n => ({ piece: split.parts.find(p => p.id === n.id)!, named: n, feats: feats.find(f => f.id === n.id)! })));
  const place = placeWithReference(analysis, prepareRef(drawPuppetReference(opts, ref)), attach);
  return { analysis, place };
}
const direction = (opts: PuppetOptions): Map<string, DirectionItem> => {
  const { analysis, place } = load(opts);
  return new Map(directionGate(analysis, place.ctx!).map(i => [i.part, i]));
};
/** 시트의 소품 이름. 모자는 가로로 넓고 막대는 세로로 길다. */
const propNames = (analysis: Analysis): { hat?: string; stick?: string } => {
  const out: { hat?: string; stick?: string } = {};
  for (const [n, info] of analysis.parts) if (info.named.role === 'prop') { if (info.piece.box.w > info.piece.box.h) out.hat = n; else out.stick = n; }
  return out;
};
/** 소품이 붙은 곳을 모은다 (소품 이름은 prop_번호라, 붙은 곳으로 본다). */
const propsOn = (place: PlaceResult): string[] => place.placements.filter(p => /^prop_/.test(p.part)).map(p => p.anchor).sort();

test('방향 판정: 점수 차가 0.08 이상이고 이긴 쪽이 0.6 이상일 때만 가린 것으로 친다', () => {
  assert.equal(DIR_MARGIN, 0.08);
  assert.equal(DIR_MIN_SCORE, 0.6);
  assert.equal(directionVerdict(0.70, 0.62), 'pass');
  assert.equal(directionVerdict(0.70, 0.63), 'unknown', '차가 0.07이면 가리지 못한 것');
  assert.equal(directionVerdict(0.62, 0.70), 'fail');
  assert.equal(directionVerdict(0.63, 0.70), 'unknown');
  assert.equal(directionVerdict(0.59, 0.30), 'unknown', '그대로 맞춘 점수가 0.6이 안 되면 찾지 못한 것');
  assert.equal(directionVerdict(0.30, 0.59), 'unknown', '뒤집어 맞춘 점수가 0.6이 안 되면 뒤집혔다고 하지 않는다');
  assert.equal(directionVerdict(0.60, 0.52), 'pass');
});

test('파츠 뒤집기: 좌우로 뒤집은 파츠는 상자는 그대로이고 그림과 무게중심만 뒤집힌다', () => {
  const split = splitSheet(drawPuppetSheet({ marks: true }));
  const p = split.parts[0], m = mirrorPiece(p);
  assert.deepEqual(m.box, p.box);
  assert.equal(m.area, p.area);
  assert.equal(m.cx, mirrorX(p, p.cx));
  assert.equal(m.cy, p.cy);
  // 두 번 뒤집으면 원래대로.
  const back = mirrorPiece(m);
  assert.deepEqual(Array.from(back.mask), Array.from(p.mask));
  assert.equal(back.cx, p.cx);
  // 한 번 뒤집은 것은 원래와 다르다 (좌우가 다른 그림이므로).
  assert.notDeepEqual(Array.from(m.image.data), Array.from(p.image.data));
});

test('방향 검수: 무늬가 있는 바른 시트는 몸통, 머리, 앞쪽 팔이 기준 그림과 같은 방향이라고 나온다', () => {
  const d = direction({ marks: true });
  for (const part of ['torso', 'head', 'arm_R']) {
    const it = d.get(part)!;
    assert.equal(it.verdict, 'pass', `${part}: 그대로 ${it.asDrawn}, 뒤집어서 ${it.mirrored}`);
    assert.ok(it.asDrawn - it.mirrored >= DIR_MARGIN);
  }
  assert.ok([...d.values()].every(i => i.verdict !== 'fail'), '바른 시트에서 불합격이 나오면 안 된다');
});

test('방향 검수: 머리를 좌우로 뒤집어 그린 시트는 머리가 뒤집혔다고 나온다', () => {
  const d = direction({ marks: true, mirror: ['head'] });
  const it = d.get('head')!;
  assert.equal(it.verdict, 'fail', `그대로 ${it.asDrawn}, 뒤집어서 ${it.mirrored}`);
  assert.equal(it.code, 'PART_MIRRORED');
  assert.match(it.why, /좌우가 뒤집혀/);
  assert.equal(d.get('torso')!.verdict, 'pass', '뒤집지 않은 몸통은 통과해야 한다');
});

test('방향 검수: 앞쪽 팔을 좌우로 뒤집어 그린 시트는 그 팔이 뒤집혔다고 나온다', () => {
  const d = direction({ marks: true, mirror: ['arm_R'] });
  const it = d.get('arm_R')!;
  assert.equal(it.verdict, 'fail', `그대로 ${it.asDrawn}, 뒤집어서 ${it.mirrored}`);
  assert.equal(it.code, 'PART_MIRRORED');
});

test('방향 검수: 뒤쪽 팔은 기준 그림에서 가려져 있어, 뒤집혀 보여도 불합격을 내지 않는다', () => {
  const d = direction({ marks: true, mirror: ['arm_L'] });
  assert.notEqual(d.get('arm_L')!.verdict, 'fail');
  assert.equal(d.get('arm_L')!.code, undefined);
});

test('방향 검수: 몸통이 뒤집혀 있으면 다른 파츠는 견주지 않고 몸통부터 고치라고 한다', () => {
  const d = direction({ marks: true, mirror: ['torso'] });
  assert.equal(d.get('torso')!.verdict, 'fail');
  assert.equal(d.get('torso')!.code, 'PART_MIRRORED');
  for (const part of ['head', 'arm_R', 'leg_R']) {
    assert.equal(d.get(part)!.verdict, 'unknown', part);
    assert.match(d.get(part)!.why, /몸통부터/);
  }
});

test('방향 검수: 좌우가 같은 모양의 파츠는 뒤집혀 있어도 가릴 수 없다고 나온다 (불합격이 아니라 물음으로 넘어간다)', () => {
  // 무늬가 없는 인형의 몸통은 좌우가 같아서, 뒤집어 그려도 같은 그림이다.
  const d = direction({ mirror: ['torso'] });
  const it = d.get('torso')!;
  assert.equal(it.verdict, 'unknown', `그대로 ${it.asDrawn}, 뒤집어서 ${it.mirrored}`);
  assert.ok(Math.abs(it.asDrawn - it.mirrored) < DIR_MARGIN);
  // 가리지 못한 까닭을 질문에 적어 줄 수 있게, 좌우가 얼마나 같은 모양인지 같이 낸다.
  assert.ok(it.symmetry !== undefined && it.symmetry > 0.95, `몸통의 좌우 같음 ${it.symmetry}`);
});

test('좌우가 같은 정도: 좌우가 같은 그림은 1에 가깝고, 한쪽에만 무늬나 발이 있는 그림은 낮다', () => {
  const { analysis } = load({});
  const sym = (name: string): number => selfSymmetry(analysis.parts.get(name)!.piece);
  // 맞는 예 (물음으로만 넘어가야 하는 파츠): 무늬 없는 인형의 몸통과 머리.
  assert.ok(sym('torso') > 0.95, `몸통 ${sym('torso')}`);
  assert.ok(sym('head') > 0.9, `머리 ${sym('head')}`);
  // 발이 한쪽으로 나온 다리는 좌우가 같지 않다.
  assert.ok(sym('leg_R') < 0.7, `다리 ${sym('leg_R')}`);
  // 한쪽에만 무늬를 그리면 같은 몸통도 값이 내려간다.
  const marked = load({ marks: true }).analysis;
  assert.ok(selfSymmetry(marked.parts.get('torso')!.piece) < sym('torso'));
  // 뒤집어도 값은 같다 (뒤집힘을 가리는 값이 아니라, 가릴 수 있는 그림인지 보는 값이다).
  const piece = analysis.parts.get('leg_R')!.piece;
  assert.ok(Math.abs(selfSymmetry(mirrorPiece(piece)) - sym('leg_R')) < 0.02);
});

test('소품 붙일 곳: 모자는 머리에, 막대는 쥔 손에 붙는다', () => {
  const { place } = load({ hat: true, prop: true });
  assert.deepEqual(propsOn(place), ['hand_R', 'head']);
  assert.deepEqual(place.attachIssues, []);
  const hat = place.placements.find(p => p.anchor === 'head' && /^prop_/.test(p.part))!;
  assert.equal(hat.mode, 'relative');
  assert.equal(place.placements.find(p => p.anchor === 'hand_R')!.mode, 'held');
});

const cand = (name: string, overlap: number, share = overlap, gap = 0, score = 0.8): AnchorCandidate => ({ name, kind: /^hand_/.test(name) ? 'hand' : name === 'head' ? 'head' : name === 'torso' ? 'torso' : 'prop', overlap, share, gap, score });

test('소품 붙일 곳 고르기: 겹친 넓이가 5% 이상이어야 묻지 않고 붙인다. 살짝 닿았거나 가까이만 있으면 어림으로 돌려준다', () => {
  assert.equal(TOUCH, 0.05);
  assert.equal(BRUSH, 0.01);
  assert.equal(NEAR_GAP, 0.05);
  // 손에 5% 겹침: 쥔 것으로 본다.
  assert.deepEqual(chooseAnchor([cand('hand_R', 0.05)], 900), { anchor: 'hand_R', how: 'held', unsure: '' });
  // 4.9%: 살짝 닿은 것. 어림은 그 손이지만 답이 필요하다.
  const brush = chooseAnchor([cand('hand_R', 0.049), cand('head', 0, 0, 42)], 900, 'hat');
  assert.equal(brush.anchor, 'hand_R');
  assert.equal(brush.how, 'brushing');
  assert.match(brush.unsure, /살짝만 닿아/);
  assert.equal(chooseAnchor([cand('hand_R', 0.01)], 900).how, 'brushing');
  // 1%에 못 미치면 닿은 것이 아니다. 키의 5% 안에 있으면 가장 가까운 곳을 어림으로 삼는다.
  const near = chooseAnchor([cand('hand_R', 0.009, 0, 45), cand('torso', 0, 0, 30)], 900);
  assert.equal(near.how, 'near');
  assert.equal(near.anchor, 'torso');
  assert.ok(near.unsure.length > 0);
  assert.equal(chooseAnchor([cand('torso', 0, 0, 45)], 900).how, 'near', '키 900의 5%는 45px');
  // 그보다 멀면 어림도 없다.
  assert.deepEqual(chooseAnchor([cand('torso', 0, 0, 45.1)], 900), { anchor: '', how: 'none', unsure: '' });
  assert.deepEqual(chooseAnchor([], 900), { anchor: '', how: 'none', unsure: '' });
});

test('소품 붙일 곳 고르기: 소품 넓이의 20% 이상이 머리 위에 있으면 손이 닿아 있어도 머리에 쓴 것으로 본다', () => {
  assert.equal(WORN_SHARE, 0.2);
  // 20%: 머리. 손은 점수가 낮아(0.58) 따로 묻지 않는다.
  assert.deepEqual(chooseAnchor([cand('head', 0.3, 0.2), cand('hand_R', 0.2, 0.1, 0, 0.58)], 900), { anchor: 'head', how: 'worn', unsure: '' });
  // 19%: 머리에 쓴 것으로 치지 않는다. 손이 닿아 있으면 손에 쥔 것.
  assert.equal(chooseAnchor([cand('head', 0.3, 0.19), cand('hand_R', 0.2, 0.1)], 900).anchor, 'hand_R');
  // 19%이고 손이 없으면 닿아 있는 머리에 붙는다.
  assert.deepEqual(chooseAnchor([cand('head', 0.3, 0.19)], 900), { anchor: 'head', how: 'touching', unsure: '' });
  // 머리에 쓴 것인데 또렷이 찾은 손(0.6 이상)도 닿아 있으면, 머리에 붙이되 답을 구한다.
  const both = chooseAnchor([cand('head', 0.3, 0.5), cand('hand_R', 0.2, 0.1, 0, 0.6)], 900, 'hat');
  assert.equal(both.anchor, 'head');
  assert.match(both.unsure, /hand_R에도 닿아/);
  // 머리가 살짝만 닿았으면(4%) 머리에 쓴 것으로 치지 않는다.
  assert.equal(chooseAnchor([cand('head', 0.04, 0.5)], 900).how, 'brushing');
});

test('소품 붙일 곳 고르기: 몸통만큼 큰 소품이 몸통에도 걸쳐 있으면(망토) 손이나 머리에 말없이 붙이지 않고 묻는다', () => {
  assert.equal(BIG_PROP, 0.6);
  for (const cands of [[cand('torso', 0.7), cand('hand_R', 0.3, 0.1)], [cand('torso', 0.7), cand('head', 0.4, 0.3)]]) {
    const got = chooseAnchor(cands, 900, 'cape', 0.6);
    assert.equal(got.anchor, 'torso');
    assert.match(got.unsure, /몸통만큼 큰 소품/);
    assert.equal(chooseAnchor(cands, 900, 'cape', 0.59).unsure, '', '작은 소품은 그대로');
    assert.notEqual(chooseAnchor(cands, 900, 'cape', 0.59).anchor, 'torso');
  }
  // 몸통에 걸치지 않은 큰 소품(든 방패, 큰 모자)은 그대로다.
  assert.deepEqual(chooseAnchor([cand('torso', 0.01), cand('hand_R', 0.3, 0.1)], 900, 'shield', 2), { anchor: 'hand_R', how: 'held', unsure: '' });
});

test('소품 붙일 곳 고르기: 여러 곳에 닿아 있으면 손, 머리, 다른 소품, 몸통 순서로 고르고, 두 손이면 더 많이 겹친 손을 고른다', () => {
  assert.equal(chooseAnchor([cand('torso', 0.5), cand('prop_3', 0.3), cand('head', 0.1, 0.05)], 900).anchor, 'head');
  assert.equal(chooseAnchor([cand('torso', 0.5), cand('prop_3', 0.3)], 900).anchor, 'prop_3');
  assert.equal(chooseAnchor([cand('torso', 0.5)], 900).anchor, 'torso');
  assert.equal(chooseAnchor([cand('hand_R', 0.1), cand('hand_L', 0.3)], 900).anchor, 'hand_L');
  // 또렷이 닿은 곳이 있으면 살짝 닿은 손은 보지 않는다.
  assert.equal(chooseAnchor([cand('torso', 0.06), cand('hand_R', 0.04)], 900).anchor, 'torso');
});

test('소품 붙일 곳 고르기: 머리 바로 곁에서 손에 절반도 겹치지 않은 소품은 쥔 것인지 쓴 것인지 묻는다', () => {
  assert.match(chooseAnchor([cand('hand_R', 0.49, 0.1), cand('head', 0, 0, 40)], 900).unsure, /머리 바로 곁/);
  // 절반 넘게 겹쳤거나, 머리가 키의 5%보다 멀면 쥔 것이다.
  assert.equal(chooseAnchor([cand('hand_R', 0.5, 0.1), cand('head', 0, 0, 40)], 900).unsure, '');
  assert.equal(chooseAnchor([cand('hand_R', 0.49, 0.1), cand('head', 0, 0, 46)], 900).unsure, '');
});

test('소품 붙일 곳: 손을 찾지 못한 그림에서 몸통에 걸친 소품은 몸통에 붙인 채 넘어가지 않고 묻는다', () => {
  // 두 손이 가려졌고, 막대가 몸통 아래쪽에 걸쳐 있다. 맨팔이면 팔 끝의 살색이 손으로 찾아지므로 소매가 있는 옷으로 한다.
  const { place } = load({ prop: true, sleeves: true, creamClothes: true }, { hideHands: true, at: { prop: [-700, -130] } });
  const issue = place.attachIssues.find(i => /^prop_/.test(i.part));
  assert.ok(issue, `묻지 않고 ${propsOn(place).join()}에 붙임`);
});

test('기준 그림에서 찾기: 거의 같게 생긴 두 다리와 두 손이 서로의 자리에 얹히지 않는다', () => {
  // 앞쪽(R) 다리와 손은 화면 왼쪽에 있다. 전에는 앞다리가 뒷다리 자리에 얹혀, 발끝을 견줄 때 골반이 엇갈렸다.
  const { analysis, place } = load({});
  const x = (n: string): number => { const f = place.found[n], p = analysis.parts.get(n)!.piece; return f.s * (f.cos * p.cx - f.sin * p.cy) + f.tx; };
  assert.ok(x('leg_R') < x('leg_L') - 60, `다리 ${x('leg_R').toFixed(0)}, ${x('leg_L').toFixed(0)}`);
  assert.ok(x('hand_R') < x('hand_L') - 100, `손 ${x('hand_R').toFixed(0)}, ${x('hand_L').toFixed(0)}`);
});

test('소품 붙일 곳: 머리를 작게 찾아 모자가 옆에 든 손에만 닿아 보여도, 묻지 않고 손에 붙이지는 않는다', () => {
  // 기준 그림에서 모자를 높이 쓰고 앞쪽 손을 모자 옆으로 들었다. 따로 맡긴 검수에서 이 그림이 "모자가 손에 붙은 채 합격"으로 나왔다.
  const { place } = load({ hat: true }, { at: { hat: [-20, -680], hand_R: [-640, -350] } });
  const hat = place.placements.find(p => /^prop_/.test(p.part));
  const issue = place.attachIssues.find(i => /^prop_/.test(i.part));
  assert.ok(hat?.anchor === 'head' || issue, `모자가 ${hat?.anchor}에 붙었는데 답을 구하지 않았다`);
  if (hat && hat.anchor !== 'head') {
    assert.equal(issue!.code, 'ATTACH_UNSURE');
    assert.equal(issue!.guess, hat.anchor);
    assert.ok(issue!.options.includes('head') && issue!.options.includes('none'));
  }
});

test('소품 붙일 곳: 답 파일의 붙일 곳 이름이 틀렸으면 어림으로 바꾸지 않고 다시 묻는다', () => {
  const first = load({ hat: true, prop: true });
  const { hat } = propNames(first.analysis);
  const { place } = load({ hat: true, prop: true }, {}, { [hat!]: 'hand_r' });
  assert.ok(!place.placements.some(p => p.part === hat), '이름이 틀린 답으로는 붙이지 않는다');
  const issue = place.attachIssues.find(i => i.part === hat)!;
  assert.equal(issue.code, 'ATTACH_NOT_FOUND');
  assert.match(issue.why, /hand_r/);
  assert.ok(issue.options.includes('hand_R'));
});

test('소품 붙일 곳: 다른 소품에 붙이라고 답하면 그 소품을 먼저 놓고 같은 뼈에 붙인다. 그 소품이 빠졌으면 다시 묻는다', () => {
  const first = load({ hat: true, prop: true });
  const { hat, stick } = propNames(first.analysis);
  // 모자의 번호가 막대보다 앞이라, 차례대로만 놓으면 막대가 아직 없을 때 모자를 놓게 된다.
  assert.ok(first.analysis.parts.get(hat!)!.named.id < first.analysis.parts.get(stick!)!.named.id);
  const { place } = load({ hat: true, prop: true }, {}, { [hat!]: stick! });
  const ph = place.placements.find(p => p.part === hat)!, ps = place.placements.find(p => p.part === stick)!;
  assert.equal(ps.anchor, 'hand_R');
  assert.equal(ph.anchor, stick);
  assert.equal(ph.bone, ps.bone, '막대에 붙은 모자는 막대와 같은 뼈를 따라가야 한다');
  assert.equal(ph.source, 'answer');
  assert.deepEqual(place.attachIssues, []);
  // 막대는 빼라고 하고 모자는 막대에 붙이라고 하면, 모자를 붙일 곳이 없다.
  const gone = load({ hat: true, prop: true }, {}, { [hat!]: stick!, [stick!]: 'none' });
  assert.ok(!gone.place.placements.some(p => p.part === hat || p.part === stick));
  const issue = gone.place.attachIssues.find(i => i.part === hat)!;
  assert.equal(issue.code, 'ATTACH_NOT_FOUND');
  assert.ok(!issue.options.includes(stick!), '빠진 소품은 선택지에 없어야 한다');
  assert.ok(!gone.place.attachIssues.some(i => i.part === stick), '일부러 뺀 소품은 묻지 않는다');
});

test('소품 붙일 곳: 기준 그림에서 찾지 못한 손에 붙이라고 답하면 어림으로 쥐여 주고, 자리를 보고 답하게 남긴다', () => {
  const opts = { prop: true };
  const { analysis } = load(opts);
  const { stick } = propNames(analysis);
  // 앞쪽 손 조각만 기준 그림에 없는 색으로 칠해, 어디서도 찾지 못하게 한다.
  const image = analysis.parts.get('hand_R')!.piece.image;
  for (let i = 0; i < image.data.length; i += 4) if (image.data[i + 3]) image.data.set([0, 90, 255], i);
  const place = placeWithReference(analysis, prepareRef(drawPuppetReference(opts, {})), { [stick!]: 'hand_R' });
  assert.equal(place.matches.hand_R.score, 0, '손을 찾지 못한 경우를 만들어야 한다');
  const pl = place.placements.find(p => p.part === stick)!;
  assert.equal(pl.anchor, 'hand_R');
  assert.equal(pl.mode, 'held');
  assert.equal(pl.source, 'heuristic', "'heuristic'이어야 run이 place_ 질문을 낸다");
  assert.ok(pl.grip && pl.confidence < 0.62);
  assert.ok(!place.attachIssues.some(i => i.part === stick), '맞는 답을 물리지 않는다');
  assert.ok(place.notes.some(n => n.part === stick && n.code === 'REF_MATCH_WEAK'));
});

test('어림한 쥔 자리: 파츠 픽셀 가운데 그 점에 가장 가까운 것', () => {
  const mask = new Uint8Array([1, 0, 0, 0, 0, 1]);
  const part = { box: { x: 10, y: 20, w: 3, h: 2 }, mask };
  const same = { s: 1, cos: 1, sin: 0, tx: 0, ty: 0 };
  assert.deepEqual(nearestPixel(part, same, 100, 100), [12, 21]);
  assert.deepEqual(nearestPixel(part, same, 0, 0), [10, 20]);
  assert.equal(nearestPixel({ box: part.box, mask: new Uint8Array(6) }, same, 0, 0), null);
});

test('기준 그림이 보는 쪽: 뒤집어 견준 결과에서 몸통과 다른 파츠가 맞고 뒤집힌 파츠가 없을 때만 보는 쪽이 반대라고 한다', () => {
  const it = (part: string, verdict: DirectionItem['verdict']): DirectionItem => ({ part, id: 1, verdict, asDrawn: 0.8, mirrored: 0.6, why: '' });
  assert.equal(referenceFacesOtherWay([it('torso', 'pass'), it('head', 'pass'), it('leg_R', 'unknown')]), true);
  assert.equal(referenceFacesOtherWay([it('torso', 'pass'), it('head', 'unknown')]), false, '몸통 하나만으로는 판정하지 않는다');
  assert.equal(referenceFacesOtherWay([it('torso', 'pass'), it('head', 'pass'), it('arm_R', 'fail')]), false, '뒤집힌 파츠가 있으면 그림 문제다');
  assert.equal(referenceFacesOtherWay([it('torso', 'unknown'), it('head', 'pass')]), false);
  assert.equal(referenceFacesOtherWay([it('torso', 'fail'), it('head', 'pass')]), false);
  assert.equal(referenceFacesOtherWay([]), false);
  // 뒤집어 견줘 볼 때: 몸통이 뒤집혀 보이거나, 그대로도 뒤집어서도 0.6에 못 미쳐 찾지 못했을 때만. 좌우가 같은 몸통(둘 다 높음)은 아니다.
  const torso = (verdict: DirectionItem['verdict'], asDrawn: number, mirrored: number): DirectionItem => ({ part: 'torso', id: 1, verdict, asDrawn, mirrored, why: '' });
  assert.equal(needsFacingCheck(torso('fail', 0.65, 0.81)), true);
  assert.equal(needsFacingCheck(torso('unknown', 0.496, 0.543)), true, '실제 그림(루미노)에 반대쪽을 보는 기준 그림을 넣었을 때의 값');
  assert.equal(needsFacingCheck(torso('unknown', 0.59, 0.599)), true);
  assert.equal(needsFacingCheck(torso('unknown', 0.59, 0.6)), false);
  assert.equal(needsFacingCheck(torso('unknown', 0.83, 0.83)), false);
  assert.equal(needsFacingCheck(torso('pass', 0.77, 0.49)), false);
});

test('기준 그림이 보는 쪽: 반대쪽을 보는 기준 그림은 몸통이 뒤집힌 시트와 구별된다', () => {
  // 1) 시트는 바르고 기준 그림만 반대쪽을 본다: 그대로 견주면 몸통이 뒤집혀 보이지만, 기준 그림을 뒤집어 견주면 다 맞는다.
  const asIs = load({ marks: true }, { mirrored: true });
  assert.equal(new Map(directionGate(asIs.analysis, asIs.place.ctx!).map(i => [i.part, i])).get('torso')!.verdict, 'fail');
  const flippedBack = load({ marks: true }, {});
  assert.equal(referenceFacesOtherWay(directionGate(flippedBack.analysis, flippedBack.place.ctx!)), true);
  // 2) 몸통만 뒤집혀 그려진 시트: 기준 그림을 뒤집어 견주면 머리나 팔이 뒤집혀 나오므로, 보는 쪽 문제로 치지 않는다.
  const torsoOnly = load({ marks: true, mirror: ['torso'] }, { mirrored: true });
  const items = directionGate(torsoOnly.analysis, torsoOnly.place.ctx!);
  assert.equal(referenceFacesOtherWay(items), false, items.map(i => `${i.part}:${i.verdict}`).join(' '));
});

test('소품 붙일 곳: 시트 크기가 달라도 모자가 손에 붙지 않는다', () => {
  for (const size of [1024, 768, 640]) {
    const { place } = load({ hat: true, prop: true, size });
    const on = propsOn(place);
    // 모자와 막대 가운데 머리에 붙은 것은 하나뿐이어야 하고(모자), 두 소품이 모두 손에 붙으면 안 된다.
    assert.ok(on.filter(a => a === 'head').length === 1, `${size}px: 소품이 붙은 곳 ${JSON.stringify(on)}, 문제 ${JSON.stringify(place.attachIssues.map(i => i.code))}`);
    assert.ok(on.filter(a => /^hand_/.test(a)).length <= 1, `${size}px: ${JSON.stringify(on)}`);
  }
});

test('소품 붙일 곳: 기준 그림에서 두 손이 같은 자리로 찾아지면 어깨가 가까운 손만 남기고 다른 손은 다시 찾는다', () => {
  // 이 인형의 두 손은 똑같이 생겨서, 따로 찾으면 둘 다 같은 자리로 간다.
  const { place } = load({ prop: true });
  const r = place.found.hand_R, l = place.found.hand_L;
  assert.ok(Math.abs(r.tx - l.tx) > 60, `두 손이 서로 다른 자리에 있어야 한다 (가로 ${r.tx.toFixed(0)}, ${l.tx.toFixed(0)})`);
  assert.ok(r.tx < l.tx, '앞쪽 손(R)이 화면 왼쪽에 있어야 한다');
  assert.deepEqual(propsOn(place), ['hand_R']);
});

test('소품 붙일 곳: 기준 그림에 없는 소품은 붙이지 않고, 답이 필요하다고 알린다', () => {
  const { place } = load({ prop: true }, { noProp: true });
  assert.deepEqual(propsOn(place), []);
  assert.equal(place.attachIssues.length, 1);
  assert.equal(place.attachIssues[0].code, 'ATTACH_NOT_FOUND');
  assert.equal(place.attachIssues[0].guess, null);
  assert.deepEqual(place.attachIssues[0].options, ['none'], '찾지 못한 소품은 빼는 것만 고를 수 있다');
});

test('소품 붙일 곳: 몸에서 떨어져 그려진 소품은 어림으로 붙이지 않고 묻는다. 답을 주면 그대로 붙인다', () => {
  const first = load({ prop: true }, { floatingProp: true });
  assert.deepEqual(propsOn(first.place), []);
  assert.equal(first.place.attachIssues.length, 1);
  const issue = first.place.attachIssues[0];
  assert.equal(issue.code, 'ATTACH_NOT_FOUND');
  assert.ok(issue.options.includes('hand_R') && issue.options.includes('none'));
  const second = load({ prop: true }, { floatingProp: true }, { [issue.part]: 'hand_R' });
  assert.deepEqual(propsOn(second.place), ['hand_R']);
  assert.equal(second.place.placements.find(p => p.part === issue.part)!.source, 'answer');
  assert.deepEqual(second.place.attachIssues, []);
  // none이라고 답하면 리그에서 빼고, 더 묻지 않는다.
  const third = load({ prop: true }, { floatingProp: true }, { [issue.part]: 'none' });
  assert.deepEqual(propsOn(third.place), []);
  assert.deepEqual(third.place.attachIssues, []);
  assert.ok(third.place.notes.some(n => n.code === 'PROP_DROPPED'));
});

test('소품 붙일 곳: 기준 그림에서 손이 가려져 있으면 그 손을 얼굴이나 다리의 살색 위에서 찾았다고 치지 않는다', () => {
  const { place } = load({ hat: true }, { hideNearHand: true });
  // 모자는 손이 아니라 머리에 붙어야 한다.
  assert.deepEqual(propsOn(place), ['head']);
  // 앞쪽 손은 기준 그림에 없다. 찾았다고 한 자리가 있다면 머리, 다리 위가 아니어야 한다 (점수 0은 버린 손).
  const m = place.matches.hand_R;
  if (m.score > 0) {
    const r = place.found.hand_R, l = place.found.hand_L;
    assert.ok(Math.abs(r.tx - l.tx) > 60 || place.matches.hand_L.score === 0, '두 손을 같은 자리에서 찾으면 안 된다');
  }
});

/** 기준 그림에서 color와 같은 색인 곳을 조금 어둡게 한다 (진짜 파츠 자리의 색이 시트와 조금 다른 그림). area 안만.
 *  실제 그림에서 잰 색 점수 차이(0.08 안쪽)만큼만 흐리게 한다. */
const DIM = 0.97;
function shade(img: Raster, color: readonly number[], area: (x: number, y: number) => boolean, dim = DIM): void {
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const i = (y * img.w + x) * 4;
    if (area(x, y) && img.data[i] === color[0] && img.data[i + 1] === color[1] && img.data[i + 2] === color[2]) for (let c = 0; c < 3; c++) img.data[i + c] = Math.round(img.data[i + c] * dim);
  }
}
/** 시트에서 잘라낸 파츠를 k배로 줄여 기준 그림의 (x0, y0)에 덧그린다. 색이 시트와 똑같은 닮은꼴이다. */
function copyOf(img: Raster, piece: PartPiece, k: number, x0: number, y0: number, dim = 1): void {
  for (let y = 0; y < Math.floor(piece.box.h * k); y++) for (let x = 0; x < Math.floor(piece.box.w * k); x++) {
    const s = Math.floor(y / k) * piece.box.w + Math.floor(x / k);
    if (!piece.mask[s]) continue;
    const d = ((y0 + y) * img.w + x0 + x) * 4;
    for (let c = 0; c < 4; c++) img.data[d + c] = c < 3 ? Math.round(piece.image.data[s * 4 + c] * dim) : piece.image.data[s * 4 + c];
  }
}
/** 시트의 파츠를 분석하고, 손댄 기준 그림에서 자리를 찾는다. */
function placeOn(change: (ref: Raster, a: Analysis) => void): { analysis: Analysis; place: PlaceResult } {
  const { analysis } = load({});
  const ref = drawPuppetReference({});
  change(ref, analysis);
  return { analysis, place: placeWithReference(analysis, prepareRef(ref), {}) };
}
/** 찾은 파츠의 가운데가 바른 자리(시트 자리에서 dx, dy만큼 옮긴 곳)에서 얼마나 떨어졌는지. */
function off(a: Analysis, place: PlaceResult, name: string, dx: number, dy: number): number {
  const piece = a.parts.get(name)!.piece, [x, y] = xfApply(place.found[name], piece.cx, piece.cy);
  return Math.hypot(x - (piece.cx + dx), y - (piece.cy + dy));
}

test('기준 그림에서 찾기: 색이 더 잘 맞는 반 크기 닮은꼴이 있어도, 몸통을 인물보다 작게 줄여 그곳에 얹지 않는다', () => {
  // 틀린 예: 진짜 몸통 자리는 색이 어둡고, 옆에 시트 색 그대로인 0.45배 몸통이 있다.
  const { analysis, place } = placeOn((ref, a) => {
    shade(ref, SHIRT, () => true);
    copyOf(ref, a.parts.get('torso')!.piece, 0.45, 420, 640);
  });
  assert.ok(place.found.torso.s > 0.85, `몸통 배율 ${place.found.torso.s}`);
  assert.ok(off(analysis, place, 'torso', 100, 0) < 40, `몸통이 ${off(analysis, place, 'torso', 100, 0)}px 벗어남`);
});

test('기준 그림에서 찾기: 깃대 때문에 인물 상자가 커져 아래 끝이 조금 높아도, 작은 닮은꼴에 남지 않고 제 크기 몸통을 찾는다', () => {
  // 틀린 예: 0.65배 몸통 닮은꼴이 있고, 머리 위로 솟은 막대 때문에 상자 키로 정한 아래 끝이 실제 크기보다 높다.
  const { analysis } = load({});
  const plain = drawPuppetReference({});
  shade(plain, SHIRT, () => true, 0.99);
  copyOf(plain, analysis.parts.get('torso')!.piece, 0.65, 420, 640, 0.975);
  const tall: Raster = { w: plain.w, h: plain.h + 200, data: new Uint8ClampedArray(plain.w * (plain.h + 200) * 4) };
  for (let i = 0; i < tall.w * tall.h; i++) tall.data.set(plain.data.subarray(0, 4), i * 4);
  tall.data.set(plain.data, 200 * plain.w * 4);
  for (let y = 10; y < 350; y++) for (let x = 300; x < 306; x++) tall.data.set([20, 20, 20, 255], (y * tall.w + x) * 4);
  const place = placeWithReference(analysis, prepareRef(tall), {});
  assert.ok(place.found.torso.s > 0.9, `몸통 배율 ${place.found.torso.s}`);
  assert.ok(off(analysis, place, 'torso', 100, 200) < 40, `몸통이 ${off(analysis, place, 'torso', 100, 200)}px 벗어남`);
});

test('기준 그림에서 찾기: 골반에서 먼 곳에 색이 더 잘 맞는 다리 닮은꼴이 있어도, 다리는 골반 가까이에서 찾는다', () => {
  // 틀린 예: 진짜 다리는 색이 어둡고, 머리 옆에 시트 색 그대로인 다리가 하나 더 있다.
  const { analysis, place } = placeOn((ref, a) => {
    shade(ref, SKIN, (_x, y) => y > 560);
    copyOf(ref, a.parts.get('leg_R')!.piece, 1, 430, 40);
  });
  assert.ok(off(analysis, place, 'leg_R', 100 - 305, -95) < 40, `앞쪽 다리가 ${off(analysis, place, 'leg_R', 100 - 305, -95)}px 벗어남`);
});

test('기준 그림에서 찾기: 긴 깃대처럼 가는 것이 머리 위로 솟아 인물 상자가 커져도, 몸통을 억지로 키우지 않는다', () => {
  // 틀린 예: 인물보다 훨씬 높이 솟은 가는 막대. 상자 키로 정한 아래 끝을 그대로 믿으면 몸통이 1.2배 넘게 커진다.
  const { analysis } = load({});
  const plain = drawPuppetReference({});
  const tall: Raster = { w: plain.w, h: plain.h + 550, data: new Uint8ClampedArray(plain.w * (plain.h + 550) * 4) };
  for (let i = 0; i < tall.w * tall.h; i++) tall.data.set(plain.data.subarray(0, 4), i * 4);
  tall.data.set(plain.data, 550 * plain.w * 4);
  for (let y = 10; y < 700; y++) for (let x = 300; x < 306; x++) tall.data.set([20, 20, 20, 255], (y * tall.w + x) * 4);
  const place = placeWithReference(analysis, prepareRef(tall), {});
  assert.ok(Math.abs(place.found.torso.s - 1) < 0.15, `몸통 배율 ${place.found.torso.s}`);
  assert.ok(off(analysis, place, 'torso', 100, 550) < 40);
});

test('기준 그림에서 찾기: 머리와 다리를 하나도 또렷이 찾지 못하면 견주지 못했다고 알리고, 찾으면 알리지 않는다', () => {
  // 틀린 예: 머리와 다리의 색이 시트와 아주 다른 기준 그림. 견줄 것이 없는데 조용히 넘어가면 바꿔 붙인 이름이 지나간다.
  const { place } = placeOn(ref => {
    for (let i = 0; i < ref.w * ref.h; i++) {
      const p = i * 4, y = Math.floor(i / ref.w);
      if ((y < 340 || y > 560) && !(ref.data[p] === 255 && ref.data[p + 1] === 0 && ref.data[p + 2] === 255)) ref.data.set([(i * 37) % 256, (i * 91) % 256, (i * 53) % 256, 255], p);
    }
  });
  assert.equal(Object.keys(place.refCentres).length, 0, JSON.stringify(place.matches));
  assert.equal(place.unseen, true);
  assert.equal(load({}).place.unseen, false);
});
