// 기준 그림과 견주는 검수: 소품을 붙일 곳.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawPuppetReference } from './helpers/puppet.js';
import { prepareRef } from '../src/core/refmatch.js';
import { placeWithReference, chooseAnchor, nearestPixel, keepHand, WORN_SHARE, TOUCH, BRUSH, NEAR_GAP, BIG_PROP } from '../src/solve/place.js';
import { load, propNames, propsOn, cand } from './helpers/place.js';

test('소품 붙일 곳: 모자는 머리에, 막대는 쥔 손에 붙는다', () => {
  const { place } = load({ hat: true, prop: true });
  assert.deepEqual(propsOn(place), ['hand_R', 'head']);
  assert.deepEqual(place.attachIssues, []);
  const hat = place.placements.find(p => p.anchor === 'head' && /^prop_/.test(p.part))!;
  assert.equal(hat.mode, 'relative');
  assert.equal(place.placements.find(p => p.anchor === 'hand_R')!.mode, 'held');
});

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

test('두 손 같은 자리: 어깨 거리 차이가 근소하면 앞쪽 손을 남겨 실행마다 뒤집히지 않는다', () => {
  assert.equal(keepHand(100, 103), 'hand_R');
  assert.equal(keepHand(103, 100), 'hand_R', '5% 안이면 앞쪽 손');
  assert.equal(keepHand(120, 100), 'hand_L', '또렷이 가까우면 그 손');
  assert.equal(keepHand(100, 120), 'hand_R');
});
