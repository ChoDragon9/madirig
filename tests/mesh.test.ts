// 굽히는 관절의 메시 검사 (기준표 라)와 가만히 세운 그림 (다10): 틀린 메시는 잡고 맞는 메시는 막지 않는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strip, StripOptions } from './helpers/strip.js';
import { drawPuppetSheet } from './helpers/puppet.js';
import { Rig, RigPlayer } from '../src/player/rig.js';
import { BendResult, MESH_LIMITS, bendLines, drawnShare, flippedAt, measureBend, pivotLine, pivotOffset, safeRange, sweep, thinTheory } from '../src/solve/meshcheck.js';
import { cutRange } from '../src/solve/solve.js';
import { restDifference, restLine } from '../src/solve/restcheck.js';
import { CheckLine, judge } from '../src/core/verdict.js';
import { splitSheet } from '../src/core/split.js';
import { findSkinReference, measurePart } from '../src/core/measure.js';
import { nameParts } from '../src/core/naming.js';
import { analyze, assemble, defaultChoice, JOINT_RANGE } from '../src/core/assemble.js';

const PX = 1508 / 520;
const measure = (o: StripOptions = {}, range?: [number, number]): { b: BendResult; line: (id: string) => CheckLine; rig: Rig } => {
  const { rig, image } = strip(o), j = rig.joints[0], r = range ?? rig.limits.lo, part = rig.parts[0];
  const b = measureBend(rig, new RigPlayer(rig), j, r, drawnShare(part, image), PX, image)!, lines = bendLines(j.name.split('_')[0], b, r, '앞쪽 팔꿈치', '');
  return { b, rig, line: id => lines.find(l => l.id === id)! };
};

test('각도 훑기: 양 끝과 0을 꼭 넣고, 간격보다 성글지 않다', () => {
  const a = sweep(-140, 5, 5);
  assert.equal(a[0], -140); assert.equal(a.at(-1), 5); assert.ok(a.includes(0)); for (let i = 1; i < a.length; i++) assert.ok(a[i] - a[i - 1] <= 5 + 1e-9);
});

test('라2 뒤집힌 삼각형: 넉넉히 섞은 메시는 -140도까지 접히지 않고, 좁게 섞은 메시는 접혀서 불합격', () => {
  const ok = measure(), bad = measure({ blend: 0.25 });
  assert.equal(ok.b.folded, 0); assert.ok(ok.line('라2').pass);
  assert.ok(bad.b.folded > 0); assert.equal(bad.line('라2').pass, false); assert.equal(bad.line('라2').grade, 'error'); assert.equal(judge([bad.line('라2')]).verdict, 'fail');
  // 접히는 각도 앞까지만 쓰게 하면 통과한다.
  const cut = safeRange([-140, 5], bad.b, 5); assert.ok(cut[0] > -140 && cut[0] < 0, `${cut}`); assert.equal(measure({ blend: 0.25 }, cut).b.folded, 0);
  assert.deepEqual(safeRange([-140, 5], ok.b, 5), [-140, 5], '접히지 않으면 줄이지 않는다');
});

test('다9 쓰는 각도: 접히면 허리도 접히기 전까지로 줄이고, 거의 굽히지 못할 만큼 줄어야 하면 줄이지 않고 오류로 남긴다', () => {
  const fold = (lo: number | null, hi: number | null): BendResult => ({ foldLo: lo, foldHi: hi, folded: 3, foldAngle: hi ?? lo ?? 0, thin: 0, thinLimit: 0, thinAngle: 0, stretch: 1, squash: 1, cells: 5, overlapAt: null });
  assert.deepEqual(cutRange('waist', [-15, 25], fold(null, 20))!.range, [-15, 15]); assert.match(cutRange('waist', [-15, 25], fold(null, 20))!.note, /줄였어요/);
  assert.equal(cutRange('waist', [-15, 25], fold(null, 10)), null); assert.equal(cutRange('elbow', [-140, 5], fold(-60, null)), null);
  assert.equal(cutRange('waist', [-15, 25], { ...fold(null, null), folded: 0 }), null, '접히지 않으면 건드리지 않는다');
});

test('라2 뒤집힌 삼각형: 하나만 뒤집혀 있어도 잡고, 그림이 없는 투명한 칸은 세지 않는다', () => {
  const { rig, image } = strip(), p = rig.parts[0], share = drawnShare(p, image);
  p.weights[p.weights.length - 14] = [rig.bones.findIndex(b => b.name === 'root'), 1]; // 꼭짓점 하나가 엉뚱한 뼈에 붙음
  const b = measureBend(rig, new RigPlayer(rig), rig.joints[0], rig.limits.lo, share, PX, image)!; assert.ok(b.folded >= 1);
  const flat = strip(), q = flat.rig.parts[0], v = q.vertices.slice(); // 자세를 손으로 접는다
  v[2] = v[0] - 5; assert.ok(flippedAt(q, v, new Float32Array(q.triangles.length / 3).fill(1)).length > 0); assert.equal(flippedAt(q, v, new Float32Array(q.triangles.length / 3)).length, 0);
});

test('라2 뒤집힌 삼각형: 굽히기 전부터 접혀 있거나 꼭짓점이 거꾸로 적힌 삼각형 하나도 잡는다', () => {
  const count = (hurt: (p: ReturnType<typeof strip>['rig']['parts'][0], t: number) => void): number => {
    const { rig, image } = strip(), p = rig.parts[0], share = drawnShare(p, image); hurt(p, share.findIndex(v => v >= 0.99) * 3);
    return measureBend(rig, new RigPlayer(rig), rig.joints[0], [-5, 5], share, PX, image)!.folded;
  };
  assert.equal(count(() => {}), 0);
  assert.equal(count((p, t) => { const v = p.triangles[t]; p.triangles[t] = p.triangles[t + 1]; p.triangles[t + 1] = v; }), 1);
  assert.ok(count((p, t) => { const [a, b, c] = p.triangles.slice(t, t + 3), v = p.vertices; for (const k of [0, 1]) v[a * 2 + k] = v[b * 2 + k] + v[c * 2 + k] - v[a * 2 + k] * 1.01; }) >= 1, '맞은편 변을 넘어간 점');
  // 좌우를 통째로 뒤집은 메시는 접힌 것이 아니다.
  assert.equal(count(p => { for (let i = 0; i < p.triangles.length; i += 3) { const v = p.triangles[i]; p.triangles[i] = p.triangles[i + 1]; p.triangles[i + 1] = v; } }), 0);
});

test('라2 뒤집힌 삼각형: 조립이 만드는 팔과 다리는 쓰게 하는 각도 전체에서 접히지 않는다', () => {
  const split = splitSheet(drawPuppetSheet({})), skin = findSkinReference(split.parts), feats = split.parts.map(p => measurePart(p, skin)), names = nameParts(feats);
  const a = analyze(names.parts.map(n => ({ piece: split.parts.find(p => p.id === n.id)!, named: n, feats: feats.find(f => f.id === n.id)! })));
  const c = defaultChoice(a), look = (blend: number): number => {
    const built = assemble(a, { ...c, blend: { ...c.blend, elbow: blend, knee: blend } }, [], 't'), pl = new RigPlayer(built.rig); let n = 0;
    for (const j of built.rig.joints.filter(q => /elbow|knee/.test(q.name))) { const part = built.rig.parts.find(p => p.name === j.childPart)!, im = built.pieces.get(part.name)!.image; n += measureBend(built.rig, pl, j, [...JOINT_RANGE[j.name.split('_')[0] as 'elbow']], drawnShare(part, im), PX, im)!.folded; }
    return n;
  };
  assert.equal(look(1.3), 0); assert.ok(look(0.2) > 0);
});

test('라3 가늘어짐: 이론값은 1 - cos(각도/4)이고, 도움 뼈가 없는 팔꿈치는 90도에서 29% 가늘어져 경고', () => {
  assert.ok(Math.abs(thinTheory(90) - 0.0761) < 1e-3); assert.ok(Math.abs(thinTheory(120) - 0.134) < 1e-3); assert.ok(Math.abs(thinTheory(140) - 0.1808) < 1e-3);
  const two = measure({ helpers: 0, cell: 10 }, [-90, 0]); assert.ok(Math.abs(two.b.thin - 0.293) < 0.01, `${two.b.thin}`); assert.equal(two.line('라3').pass, false); assert.equal(two.line('라3').grade, 'warn');
  const one = measure({ helpers: 1, cell: 10 }, [-90, 0]); assert.ok(one.line('라3').pass, one.line('라3').text); assert.ok(one.b.thin > 0.06);
  assert.ok(measure().line('라3').pass);
});

test('라4 찌그러짐: 얼마나 늘었는지 적기만 하고 합격을 가르지 않는다', () => {
  const l = measure({ blend: 0.4 }).line('라4'); assert.equal(l.grade, 'info'); assert.ok(l.value! > 1.2); assert.equal(judge([l]).verdict, 'pass');
  assert.ok(measure({ blend: 0.4 }).b.stretch > measure({ blend: 1.2 }).b.stretch);
});

test('라6 스스로 겹침: 굵은 다리를 한 점에서 꺾으면 104도보다 일찍 겹쳐 경고, 넉넉히 섞으면 통과', () => {
  assert.equal(MESH_LIMITS.overlap.value, 104);
  const bad = measure({ kind: 'knee', blend: 0.3, range: [-5, 140] }), ok = measure({ kind: 'knee', blend: 1.15, range: [-5, 140] });
  assert.ok(bad.b.overlapAt !== null && bad.b.overlapAt < 104, `${bad.b.overlapAt}`); assert.equal(bad.line('라6').pass, false); assert.equal(bad.line('라6').grade, 'warn'); assert.equal(bad.line('라6').provisional, undefined);
  assert.ok(ok.line('라6').pass, ok.line('라6').text);
  assert.equal(measure().line('라6').provisional, true, '팔꿈치의 각도는 출처를 찾지 못해 무릎 값을 임시로 쓴다');
});

test('라9 칸 수: 굽는 곳에 칸이 2개뿐이면 경고, 넉넉하면 통과', () => {
  const bad = measure({ cell: 100, blend: 0.6 }); assert.ok(bad.b.cells < 4, `${bad.b.cells}`); assert.equal(bad.line('라9').pass, false); assert.equal(bad.line('라9').grade, 'warn');
  assert.ok(measure().line('라9').pass);
});

test('다6 관절점: 팔의 가장자리에 잡힌 팔꿈치는 경고, 3px 벗어난 것은 통과', () => {
  const at = (off: number): CheckLine => { const { rig, image } = strip({ off }); return pivotLine(rig.parts[0], rig.joints[0], image, '앞쪽 팔꿈치', '')!; };
  assert.ok(at(0).pass); assert.ok(at(3).pass); assert.equal(at(40).pass, false); assert.equal(at(-40).pass, false); assert.equal(at(80).pass, false, '그림 밖'); assert.equal(at(40).grade, 'warn');
  const { rig, image } = strip({ off: 20 }); assert.ok(Math.abs(pivotOffset(rig.parts[0], rig.joints[0].x, rig.joints[0].y, image)!.off - 0.2) < 0.01);
  assert.equal(pivotOffset({ ...rig.parts[0], place: undefined }, 0, 0, image), null, '놓은 자리를 모르면 재지 못한다');
});

test('다10 가만히 세운 그림: 파츠를 3px 옮겨 저장한 리그는 불합격, 다시 저장해도 같은 리그는 통과', () => {
  const { rig, image } = strip(), line = (r: Rig): CheckLine => restLine(r, () => image);
  assert.ok(line(rig).pass, line(rig).text); assert.ok(line(JSON.parse(JSON.stringify(rig)) as Rig).pass);
  const moved = JSON.parse(JSON.stringify(rig)) as Rig; moved.parts[0].vertices = moved.parts[0].vertices.map((v, i) => (i % 2 ? v : v + 3));
  assert.equal(line(moved).pass, false); assert.equal(line(moved).grade, 'error'); assert.equal(line(moved).where, 'limb'); assert.equal(judge([line(moved)]).verdict, 'fail');
  // 뼈의 처음 회전이 달라도 기본 자세는 그대로다 (묶을 때의 자세가 같이 바뀌므로). 그림만 바뀌면 잡힌다.
  const holed = { w: image.w, h: image.h, data: image.data.slice() }; assert.ok(restDifference(rig, () => holed).diff <= 1);
});

test('다10 가만히 세운 그림: 그림 끝까지 칠해진(시트 끝에서 잘린) 파츠를 어긋났다고 하지 않는다', () => {
  const { rig, image } = strip(), p = rig.parts[0], up = rig.bones.findIndex(b => b.name === 'up'), [w, h] = p.size, dy = p.place![5];
  image.data.fill(255); // 투명한 테두리가 없다. 메시는 그림보다 6px 크다.
  p.uvs = [-6, -6, w + 6, -6, w + 6, h + 6, -6, h + 6]; p.vertices = p.uvs.map((v, i) => (i % 2 ? v + dy : v)); p.triangles = [0, 1, 2, 0, 2, 3]; p.weights = [0, 1, 2, 3].map(() => [up, 1]);
  assert.ok(restDifference(rig, () => image).diff <= 1);
  p.vertices = p.vertices.map((v, i) => (i % 2 ? v : v + 3)); assert.ok(restDifference(rig, () => image).diff > 1, '그래도 3px 밀린 것은 잡는다');
});

test('다10 가만히 세운 그림: 놓은 자리가 없는 옛 리그와 그림이 없는 파츠는 판정 못 함이다', () => {
  const { rig, image } = strip(), old = JSON.parse(JSON.stringify(rig)) as Rig; delete old.parts[0].place;
  assert.equal(judge([restLine(old, () => image)]).verdict, 'unjudged'); assert.equal(judge([restLine(rig, () => undefined)]).verdict, 'unjudged');
});
