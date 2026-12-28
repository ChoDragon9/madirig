// 이음매 검사 (기준표 다): 일부러 틀리게 그린 관절은 잡고, 맞게 그린 관절은 막지 않는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joint, JointDraw, piece, CLOTH, SKIN } from './helpers/joint.js';
import { CHECKS, JointReport, RefAt, checkRigidJoint, inspectRigid, seamItem } from '../src/solve/checks.js';
import { holeMeter, measureHoles, measureStep, SEAM_LIMITS } from '../src/solve/seam.js';
import { COLOR_LIMIT, refSkinDelta } from '../src/solve/seamcolor.js';
import { KEEP_RANGE, rangeLine, sideShift, endSkin, widthSkin } from '../src/solve/solve.js';
import { limbLandmarks } from '../src/core/landmarks.js';
import { sweep } from '../src/solve/meshcheck.js';
import { newRaster, fillRect, RGBA } from '../src/core/raster.js';
import { rgbToLab } from '../src/core/color.js';
import { judge } from '../src/core/verdict.js';

const look = (o: JointDraw = {}, ref: RefAt = {}, step = 15): JointReport => {
  const { inp, height } = joint(o), kind = inp.name.split('_')[0];
  return inspectRigid(checkRigidJoint(inp), inp, height, sweep(inp.range[0], inp.range[1], step), KEEP_RANGE[kind], ref);
};

test('표의 등급: 구멍과 계단만 오류이고, 출처 없는 기준은 경고나 알림이다', () => {
  assert.deepEqual(Object.fromEntries(Object.values(CHECKS).map(c => [c.id, c.grade])), { 다1: 'error', 다2: 'warn', 다3: 'warn', 다4: 'error', 다5: 'info', 다6: 'warn', 다7: 'warn' });
  for (const c of Object.values(CHECKS)) if (c.grade === 'error') assert.ok('source' in c.limit && c.limit.source, `${c.id}는 출처가 있어야 오류를 낼 수 있다`);
  assert.equal(SEAM_LIMITS.hole.value, 1); assert.equal(SEAM_LIMITS.step.value, 1);
});

test('맞는 관절: 원으로 겹친 두 파츠는 어느 검사에도 걸리지 않는다', () => {
  const r = look();
  assert.ok(r.pass && r.clean, JSON.stringify(Object.values(r.items).filter(i => !i.pass)));
  assert.deepEqual(r.fine!.range, [-45, 45]);
});

test('다1 구멍: 폭 100px 관절에 지름 8px 구멍은 불합격 (예전에는 합격하던 틀린 예)', () => {
  for (const at of [{ x: 0, y: 0 }, { x: 20, y: -10 }, { x: -30, y: 15 }]) {
    const r = look({ hole: { ...at, d: 8 } });
    assert.equal(r.pass, false, JSON.stringify(at)); assert.ok(r.fails.includes('SEAM_GAP')); assert.equal(r.items.gap.grade, 'error');
    assert.ok(Math.abs(r.fine!.hole.px - 8 / 2.9) < 0.6, `8px 구멍을 ${r.fine!.hole.px}화면 px로 쟀다`);
  }
});

test('다1 구멍: 화면에서 1px이 안 되는 점은 막지 않고, 재는 오차 안이면 보고 정하게 한다', () => {
  assert.ok(look({ hole: { x: 0, y: 0, d: 2 } }).items.gap.pass, '화면에서 0.7px');
  const near = look({ hole: { x: 0, y: 0, d: 4 } }).items.gap;
  assert.equal(near.pass, false); assert.equal(near.grade, 'warn');
});

test('다1 구멍: 파츠 안에 일부러 뚫어 그린 구멍(갑옷)은 막지 않고 크기만 적는다', () => {
  const r = look({ armour: { x: 0, y: -90, d: 24 } });
  assert.ok(r.items.gap.pass, r.items.gap.text);
  // 관절 가까이(폭의 절반 안)에 뚫린 것도 둘레가 한 파츠뿐이면 그려진 것이다.
  const { inp, height } = joint({ armour: { x: 0, y: -55, d: 16 }, overlap: 10 });
  const h = measureHoles(inp, [0], height);
  assert.ok(h.px < 0.75, `그려진 구멍을 이음매 구멍으로 셌다 (${h.px})`); assert.ok(h.drawnPx > 3, `${h.drawnPx}`);
});

test('다1 구멍: 부모 그림을 한 번만 만들고 각도마다 다시 재도 새로 잰 값과 같다. 앞에 잰 각도의 구멍이 남지 않고, 벌어진 틈은 몇 번째에 재도 잡는다', () => {
  // 관절에서 뚝 잘린 팔: 가만히 두면 구멍이 없고, 많이 돌리면 틈이 벌어진다.
  const { inp, height } = joint({ name: 'shoulder_R', overlap: 0, range: [-170, 60] });
  const cut = { ...inp.parent, image: { ...inp.parent.image, data: inp.parent.image.data.slice() }, mask: inp.parent.mask.slice() };
  for (let y = 260; y < 400; y++) for (let x = 0; x < 400; x++) { cut.image.data[(y * 400 + x) * 4 + 3] = 0; cut.mask[y * 400 + x] = 0; }
  const bad = { ...inp, parent: cut }, meter = holeMeter(bad, height), seen: number[] = [];
  for (const a of [0, -90, 0, -45, -90, 60, 0]) {
    const h = meter([a]);
    assert.deepEqual(h, measureHoles(bad, [a], height), `${a}도`);
    seen.push(h.px);
  }
  assert.ok(seen[1] > 3 && seen[4] > 3, `벌어진 틈을 놓쳤다 (${seen})`);
  assert.ok(seen[0] < seen[1] && seen[2] === seen[0] && seen[6] === seen[0], `앞에 잰 구멍이 남았다 (${seen})`);
  assert.deepEqual(meter([0, -90]), measureHoles(bad, [0, -90], height));
});

/**
 * 창(관절 폭의 2.2배)을 다 덮는 부모에 관절에서 한쪽으로 뻗은 폭 30px 틈을 내고, 반지름 r인 둥근 자식을 관절에 얹는다. end가 200px(시트의 끝)을 넘으면 정말 바깥으로 트인 틈이고, 창의 반(110px)보다 짧으면 막힌 구멍이다.
 * mouth를 주면 창 끝 가까이에서 틈이 그 1px 줄로 좁아진다. at은 관절을 재는 칸에서 조금씩 민 거리.
 */
const slot = (dir: [number, number], end: number, o: { r?: number; mouth?: [number, number]; at?: number } = {}): { inp: ReturnType<typeof joint>['inp']; height: number } => {
  const b = joint(), [dx, dy] = dir, C = 200, r = o.r ?? 47, at: [number, number] = [C + (dy ? o.at ?? 0 : 0), C + (dx ? o.at ?? 0 : 0)];
  const gap = (x: number, y: number): boolean => { const t = x * dx + y * dy, s = x * Math.abs(dy) + y * Math.abs(dx); return t > 0 && t < end && (o.mouth && t >= 106 ? s >= o.mouth[0] && s < o.mouth[1] : Math.abs(s) < 15); };
  return { height: b.height, inp: { ...b.inp, parent: piece(400, 400, (x, y) => !gap(x - C, y - C)), child: piece(400, 400, (x, y) => (x - C) ** 2 + (y - C) ** 2 <= r * r), pick: { ...b.inp.pick, parent: at, child: at } } };
};
const WAYS: Array<[string, [number, number]]> = [['위쪽', [0, -1]], ['아래쪽', [0, 1]], ['왼쪽', [-1, 0]], ['오른쪽', [1, 0]]];

test('다1 구멍: 바깥으로 트인 틈은 위, 아래, 왼쪽, 오른쪽 어디로 트여도 구멍이 아니고, 같은 틈의 끝이 막혀 있으면 어느 쪽이든 구멍이라 불합격', () => {
  for (const [name, dir] of WAYS) {
    const open = slot(dir, 210), shut = slot(dir, 100), gap = (s: typeof open): JointReport['items'][string] => inspectRigid(checkRigidJoint(s.inp), s.inp, s.height, [0], [0, 0]).items.gap;
    assert.equal(measureHoles(open.inp, [0], open.height).px, 0, `${name}으로 트인 틈`);
    assert.ok(gap(open).pass, `${name}: ${gap(open).text}`);
    const h = measureHoles(shut.inp, [0], shut.height);
    assert.ok(Math.abs(h.px - 30 / 2.9) < 0.6, `${name}이 막힌 30px 구멍을 ${h.px}화면 px로 쟀다`);
    assert.equal(gap(shut).pass, false, name); assert.equal(gap(shut).grade, 'error', name);
  }
});

test('다1 구멍: 트인 틈의 어귀가 재는 칸 하나만큼 좁아도 트인 것으로 본다. 틈의 맨 윗줄에 난 어귀도 같다', () => {
  // 왼쪽은 어귀가 틈의 맨 윗줄 한 칸일 때만 막힌 구멍으로 셌다. 칸이 어귀에 걸리는 자리는 관절을 조금씩 밀어 찾는다.
  for (const [name, dir] of WAYS) for (const mouth of [[-15, -14], [14, 15]] as Array<[number, number]>) for (const at of [0, 0.2, 0.4, 0.6]) {
    const s = slot(dir, 210, { mouth, at });
    assert.equal(measureHoles(s.inp, [0], s.height).px, 0, `${name}, 어귀 ${mouth[0]}, 민 거리 ${at}`);
  }
});

test('다1 구멍: 바깥으로 트인 틈이라도 관절 원 안까지 파고들어 뒤가 비치면 어느 쪽이든 불합격', () => {
  for (const [name, dir] of WAYS) {
    const s = slot(dir, 210, { r: 25 }), h = measureHoles(s.inp, [0], s.height);
    assert.ok(h.px > 1, `${name}: ${h.px}`);
  }
});

test('다1 구멍: 관절에서 뚝 잘린 팔은 돌리면 틈이 벌어져 불합격', () => {
  const r = look({ name: 'shoulder_R', body: false, overlap: 0, range: [-170, 60] });
  // 부모도 관절에서 뚝 잘리게 만든다.
  const { inp, height } = joint({ name: 'shoulder_R', overlap: 0, range: [-170, 60] });
  const cut = { ...inp.parent, image: { ...inp.parent.image, data: inp.parent.image.data.slice() }, mask: inp.parent.mask.slice() };
  for (let y = 260; y < 400; y++) for (let x = 0; x < 400; x++) { cut.image.data[(y * 400 + x) * 4 + 3] = 0; cut.mask[y * 400 + x] = 0; }
  const bad = { ...inp, parent: cut }, q = inspectRigid(checkRigidJoint(bad), bad, height, sweep(-170, 60, 15), KEEP_RANGE.shoulder);
  assert.equal(q.pass, false); assert.ok(q.fails.includes('SEAM_GAP'));
  assert.ok(r.items.gap.pass, '받는 파츠가 둥글게 덮고 있으면 틈이 없다');
});

test('다1과 다9: 많이 돌릴 때만 구멍이 나면, 구멍이 나기 전까지로 범위를 줄이고 그렇게 했다고 적는다', () => {
  // 자식이 옆으로 긴 구멍을 갖고 있어 40도쯤부터 비친다: 부모의 구멍과 자식의 구멍이 겹칠 때만 뒤가 보인다.
  const { inp, height } = joint({ name: 'neck', range: [-45, 45] }), dig = (p: typeof inp.parent, cx: number, cy: number): typeof inp.parent => {
    const q = { ...p, image: { ...p.image, data: p.image.data.slice() }, mask: p.mask.slice() };
    for (let y = 0; y < 400; y++) for (let x = 0; x < 400; x++) if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 < 25) { q.image.data[(y * 400 + x) * 4 + 3] = 0; q.mask[y * 400 + x] = 0; }
    return q;
  };
  // 부모 구멍은 관절에서 오른쪽 30, 자식 구멍은 40도 돌렸을 때 그 자리에 오는 곳.
  const a = -40 * Math.PI / 180, two = { ...inp, parent: dig(inp.parent, 230, 260), child: dig(inp.child, 200 + 30 * Math.cos(a), 140 + 30 * Math.sin(a)) };
  const r = inspectRigid(checkRigidJoint(two), two, height, sweep(-45, 45, 5), KEEP_RANGE.neck);
  assert.ok(r.items.gap.pass, r.items.gap.text); assert.equal(r.fine!.range[0], -45); assert.ok(r.fine!.range[1] >= 18 && r.fine!.range[1] < 40, `${r.fine!.range}`);
  assert.match(r.items.gap.text!, /범위를 줄였어요/);
  // 꼭 필요한 각도보다 앞에서 비치면 줄이지 않고 오류로 남긴다.
  const tight = inspectRigid(checkRigidJoint(two), two, height, sweep(-45, 45, 5), [-45, 45]);
  assert.equal(tight.pass, false); assert.ok(tight.fails.includes('SEAM_GAP'));
});

test('다4 계단: 폭 100px 관절에서 6px 옆으로 밀린 손은 불합격 (예전에는 합격하던 틀린 예), 어느 쪽으로 밀려도', () => {
  for (const shift of [6, -6]) {
    const r = look({ shift });
    assert.equal(r.pass, false, `${shift}`); assert.ok(r.fails.includes('CONTOUR_STEP')); assert.equal(r.items.step.grade, 'error');
    assert.ok(Math.abs(r.fine!.step.px! - 6 / 2.9) < 0.6, `${r.fine!.step.px}`);
  }
  assert.ok(look({ shift: 1 }).items.step.pass, '화면에서 0.3px 밀린 것은 막지 않는다');
  // 기준은 화면 1px. 3.5px(화면 1.2px)은 오류이고, 2.6px(화면 0.9px)은 재는 오차 안이라 보고 답하게 한다.
  assert.equal(look({ shift: 3.5 }).items.step.grade, 'error'); assert.equal(look({ shift: 3.5 }).pass, false);
  const near = look({ shift: 2.6 }); assert.equal(near.items.step.grade, 'warn'); assert.equal(near.items.step.pass, false); assert.ok(near.pass);
});

test('다4 계단: 옆으로 밀린 거리는 폭이 달라도 그대로 재진다', () => {
  for (const childW of [84, 100, 116]) for (const shift of [0, 3, 6, 9]) {
    const { inp, height } = joint({ shift, childW }), v = measureStep(inp, height).shift!;
    assert.ok(Math.abs(v - shift / 2.9) < 0.3, `폭 ${childW}, ${shift}px 밀림: ${v}`);
  }
});

test('다4 계단: 턱이 목을 덮어 두 목이 이어지는 곳이 안 보이면, 가운데선이 달라도 막지 않고 보고 답하게 한다', () => {
  const o: JointDraw = { name: 'neck', capped: true, shift: 9, range: [-25, 25] }, r = look(o);
  assert.ok(r.fine!.step.shift! > 2, `가운데선은 3px쯤 다르다: ${r.fine!.step.shift}`); assert.equal(r.items.step.grade, 'warn', r.items.step.text); assert.equal(r.items.step.pass, false); assert.ok(r.pass, '불합격은 아니다');
  assert.equal(look({ ...o, shift: 0 }).items.step.grade, 'info'); assert.ok(look({ ...o, shift: 0 }).items.step.pass, '어긋나지 않았으면 묻지도 않는다');
  assert.equal(look({ ...o, capped: false }).items.step.grade, 'error', '덮이지 않았으면 그대로 보이므로 오류다'); assert.equal(look({ ...o, capped: false }).pass, false);
});

test('다4 계단: 옷깃(살이 아닌 색)이 목을 덮고 가운데선이 어긋나 있으면, 옷이라고 알림으로 내리지 않고 "가려서 보고 정해야 함"으로 묻는다', () => {
  const o: JointDraw = { name: 'neck', capped: true, shift: 9, parentColor: CLOTH, range: [-25, 25] }, r = look(o);
  assert.equal(r.items.step.pass, false); assert.equal(r.items.step.grade, 'warn', r.items.step.text); assert.equal(r.items.step.label, '가려서 보고 정해야 함'); assert.equal(r.items.step.unseen, true); assert.ok(r.pass, '불합격은 아니다');
  // 맞는 예: 덮였지만 목이 곧게 이어졌다. 묻지 않는다.
  const fine = look({ ...o, shift: 0 }).items.step; assert.ok(fine.pass, fine.text); assert.equal(fine.unseen, undefined);
  // 덮이지 않아 그대로 보이는 어긋남은, 목폴라처럼 한쪽이 옷이어도 묻는다.
  const open = look({ ...o, capped: false }).items.step; assert.equal(open.pass, false); assert.equal(open.grade, 'warn', open.text);
  // 묻는 줄이 '알리기만 해요'라고 반대로 말하지 않는다.
  assert.doesNotMatch(open.text!, /알리기만/); assert.match(open.text!, /보고 정해야/);
});

test('다4 계단: 가늘어지는 팔에 이어지는 손목은 통과하고, 굵기만 다르면 막지 않고 보고 정하게 한다', () => {
  const ok = look({ taper: 0.08 });
  assert.ok(ok.items.step.pass, ok.items.step.text);
  for (const childW of [80, 120]) { const r = look({ childW }); assert.equal(r.items.step.pass, false); assert.equal(r.items.step.grade, 'warn'); assert.ok(r.pass, '경고만으로는 불합격이 아니다'); }
});

test('다4 계단: 소매 끝처럼 옷이 얹히는 곳은 원래 계단이 있어서 알리기만 한다', () => {
  const r = look({ childW: 70, parentColor: CLOTH, childInFront: false });
  assert.equal(r.items.step.grade, 'info'); assert.ok(r.pass, JSON.stringify(r.fails));
  // 어깨에는 계단 항목이 없다.
  assert.equal(look({ name: 'shoulder_R', body: true, range: [-90, 45] }).items.step, undefined);
});

test('다4 계단, 다7 색: 크림색이나 흰 소매는 불합격시키지 않고 보고 답하게 한다. 그늘진 살은 살로 본다', () => {
  const CREAM: RGBA = [240, 228, 208, 255], WHITE: RGBA = [236, 236, 240, 255], SHADE: RGBA = [222, 178, 146, 255];
  // 살색에 가까운 크림색은 옷인지 살인지 확신하지 못해 묻고, 살색에서 먼 흰 소매는 옷이라 알리기만 한다.
  for (const [parentColor, grade] of [[CREAM, 'warn'], [WHITE, 'info']] as const) { const r = look({ shift: 9, parentColor, childInFront: false }); assert.equal(r.items.step.grade, grade, r.items.step.text); assert.equal(r.parentSkin, false); assert.ok(r.pass, JSON.stringify(r.fails)); }
  assert.equal(look({ shift: 9, parentColor: SHADE }).items.step.grade, 'error');
});

test('다4 계단, 다7 색: 그늘진 크림색 소매와 금색 소매는 색이 진해도 붉은 기가 없으면 맨살로 치지 않아, 불합격이 아니라 보고 답하게 한다', () => {
  // 실제 그림에서 살로 읽혀 맞는 시트를 떨어뜨린 소매 끝과 같은 색: 진하기는 살색의 0.7배에서 1.5배, 붉은 기는 0.2배 아래.
  const SHADED_CREAM: RGBA = [205, 190, 165, 255], BEIGE: RGBA = [212, 196, 160, 255], GOLD: RGBA = [222, 196, 140, 255];
  for (const parentColor of [SHADED_CREAM, BEIGE, GOLD]) {
    const r = look({ shift: 9, parentColor, childInFront: false });
    assert.equal(r.items.step.grade, 'warn', `${parentColor}: ${r.items.step.text}`); assert.equal(r.parentSkin, false); assert.ok(r.pass, JSON.stringify(r.fails));
    // 어긋남이 없으면 묻지 않는다.
    assert.equal(look({ parentColor, childInFront: false }).items.step.pass, true);
  }
});

test('다4 계단: 붉은 기가 없는 누런 살의 캐릭터도 맨살이라, 옆으로 밀린 손은 불합격이다', () => {
  const Y: RGBA = [234, 230, 180, 255], lab = rgbToLab(Y[0], Y[1], Y[2]);
  assert.ok(lab[1] < 0, `a* ${lab[1]}`);
  for (const [shift, pass] of [[0, true], [9, false]] as const) {
    const { inp, height } = joint({ shift, parentColor: Y, childColor: Y }); inp.skin = lab;
    const r = inspectRigid(checkRigidJoint(inp), inp, height, sweep(inp.range[0], inp.range[1], 15), KEEP_RANGE.wrist, {});
    assert.equal(r.parentSkin, true); assert.equal(r.items.step.pass, pass, r.items.step.text);
    if (!pass) assert.equal(r.items.step.grade, 'error');
  }
});

test('다4 계단, 다7 색: 아래팔의 살만 누렇게 칠한 것은 옷으로 넘기지 않는다. 밀렸거나 색이 다르면 보고 답하게 한다', () => {
  const YELLOWED: RGBA = [232, 208, 148, 255];
  const still = look({ parentColor: YELLOWED }, { color: 0 });
  assert.equal(still.items.color.pass, false, still.items.color.text); assert.equal(still.items.color.grade, 'warn');
  const moved = look({ shift: 9, parentColor: YELLOWED }, { color: 0 });
  assert.equal(moved.items.step.pass, false); assert.equal(moved.items.step.grade, 'warn', moved.items.step.text);
});

test('다4 계단: 옆으로 옮기면 이어지는 관절은 얼마나 옮길지 알아낸다', () => {
  const { inp, height } = joint({ shift: 6 }), s = sideShift(measureStep(inp, height), 100)!;
  assert.ok(Math.abs(Math.abs(s.shift) - 6) < 1.2, `${s.shift}`); assert.ok(s.left < 1);
});

test('다5 폭 차이는 알림이라 혼자서 막지 않는다', () => {
  const r = look({ childW: 88, childColor: CLOTH });
  assert.equal(r.items.width.pass, false); assert.equal(r.items.width.grade, 'info'); assert.ok(!r.fails.includes('WIDTH_MISMATCH'));
});

test('다6 관절점: 가운데에서 3px은 통과, 15px은 경고', () => {
  assert.ok(look({ shift: 3 }).items.pivot.pass);
  const far = look({ name: 'shoulder_R', body: true, shift: 15, range: [-90, 45] }, { apart: 0.01 }).items.pivot;
  assert.equal(far.pass, false); assert.equal(far.grade, 'warn');
});

test('다6 관절점: 골반의 몸통 쪽 점은 기준 그림에서 벌어진 거리를 적기만 한다 (맞는 그림도 크게 벌어져 나온다)', () => {
  const o: JointDraw = { name: 'hip_R', body: true, childInFront: false, range: [-60, 35] }, p = look(o, { apart: 0.35 }).items.pivot;
  assert.ok(p.pass); assert.match(p.text!, /35% 벌어지는데.*판정에는 쓰지 않아요/);
  assert.match(look(o, { apart: null }).items.pivot.text!, /견주지 못했어요/);
});

test('다7 색: 기준 그림의 같은 자리보다 1.8 넘게 다르면 경고, 그림자처럼 기준 그림에도 있는 차이는 통과', () => {
  const yellow: RGBA = [250, 214, 120, 255], shade: RGBA = [236, 203, 172, 255];
  assert.equal(COLOR_LIMIT.value, 1.8); assert.ok(!COLOR_LIMIT.source, '기준 그림과의 차이에 옮겨 쓴 값이라 임시다');
  const bad = look({ name: 'neck', childColor: yellow, range: [-25, 25] }, { color: 0.5 }).items.color;
  assert.equal(bad.pass, false); assert.equal(bad.grade, 'warn'); assert.equal(bad.provisional, true);
  const chin = look({ name: 'neck', childColor: shade, range: [-25, 25] }).items.color.value;
  assert.ok(chin > 3 && chin < 8, `${chin}`);
  assert.ok(look({ name: 'neck', childColor: shade, range: [-25, 25] }, { color: chin - 0.5 }).items.color.pass);
  // 살색에서 아주 먼 색(ΔE 22 넘게)도 기준 그림에서 살갗인 자리면 옷으로 보고 지나치지 않는다.
  const far = look({ name: 'neck', childColor: [255, 226, 40, 255], range: [-25, 25] }, { color: 0.5 }).items.color;
  assert.ok(far.value > 22, `${far.value}`); assert.equal(far.pass, false); assert.equal(far.grade, 'warn');
  const sleeve = look({ parentColor: CLOTH, childInFront: false }, { color: null }).items.color; assert.ok(sleeve.pass); assert.equal(sleeve.grade, 'info');
  // 기준 그림에서 못 재면 눈에 띄지 않을 만큼 같을 때만 통과하고, 아니면 보고 정한다.
  assert.equal(look({ name: 'neck', childColor: shade, range: [-25, 25] }, { color: null }).items.color.pass, false);
  assert.ok(look({ name: 'neck', range: [-25, 25] }, { color: null }).items.color.pass);
});

test('다7 색: 기준 그림에서 관절 양쪽의 색을 잰다. 옷에 가려진 자리는 재지 못했다고 한다', () => {
  const ref = newRaster(400, 400), id = { s: 1, cos: 1, sin: 0, tx: 0, ty: 0 }, skin = rgbToLab(SKIN[0], SKIN[1], SKIN[2]);
  fillRect(ref, 150, 0, 100, 200, SKIN); fillRect(ref, 150, 200, 100, 200, [236, 203, 172, 255]);
  const d = refSkinDelta({ ref, child: id }, [200, 200], [200, 200], 100, [0, 1], [0, -1], skin)!;
  assert.ok(d > 3 && d < 8, `${d}`);
  fillRect(ref, 150, 0, 100, 200, CLOTH);
  assert.equal(refSkinDelta({ ref, child: id }, [200, 200], [200, 200], 100, [0, 1], [0, -1], skin), null);
});

test('다9 검사한 각도: 110도까지 보고 140도까지 쓰게 하면 불합격, 적혀 있지 않으면 판정 못 함', () => {
  const rig = { limits: { forearm_R: [-140, 5] as [number, number], head: [-25, 25] as [number, number] }, joints: [] };
  assert.equal(judge([rangeLine(rig, { forearm_R: [-110, 5], head: [-25, 25] })]).verdict, 'fail');
  assert.equal(judge([rangeLine(rig, { forearm_R: [-140, 5] })]).verdict, 'fail', '아예 보지 않은 뼈');
  assert.equal(judge([rangeLine(rig, { forearm_R: [-140, 5], head: [-25, 25] })]).verdict, 'pass');
  assert.equal(judge([rangeLine(rig, undefined)]).verdict, 'unjudged');
});

test('크기: 그림과 키를 함께 두 배로 해도 판정과 화면 px이 같다', () => {
  for (const o of [{ hole: { x: 0, y: 0, d: 8 } }, { shift: 6 }, {}] as JointDraw[]) {
    const a = look(o), b = look({ ...o, k: 2 });
    assert.equal(a.pass, b.pass); assert.ok(Math.abs(a.fine!.hole.px - b.fine!.hole.px) < 0.5); assert.ok(Math.abs(a.fine!.step.px! - b.fine!.step.px!) < 0.5);
  }
});

test('합격선에 딱 맞는 값은 통과한다', () => {
  assert.ok(seamItem('cover', CHECKS.cover.limit.value).pass); assert.equal(seamItem('cover', CHECKS.cover.limit.value + 0.001).pass, false);
});

test('손 크기: 소매 끝에 살 그루터기가 조금 나온 팔은 폭을 잰 자리가 소매라서 살갗끼리 만나는 손목으로 치지 않는다', () => {
  const ref = rgbToLab(SKIN[0], SKIN[1], SKIN[2]), CREAM: RGBA = [224, 216, 200, 255];
  const round = (x: number, y: number, cy: number, r: number): boolean => (x - 100) ** 2 + (y - cy) ** 2 <= r * r;
  // 폭 40px 팔, 그 끝에 폭 56px 소맷부리, 그 아래로 폭 30px 살 그루터기.
  const cuffed = piece(200, 400, (x, y) => (y >= 40 && y <= 300 && Math.abs(x - 100) <= 20) || round(x, y, 40, 20) || (y > 290 && y <= 345 && Math.abs(x - 100) <= 28)
    || (y > 345 && y <= 350 && Math.abs(x - 100) <= 15) || round(x, y, 350, 15), (_x, y) => (y > 345 ? SKIN : CREAM));
  const bare = piece(200, 400, (x, y) => (y >= 40 && y <= 350 && Math.abs(x - 100) <= 20) || round(x, y, 40, 20) || round(x, y, 350, 20), SKIN);
  const at = (p: typeof bare): { end: number; width: number } => {
    const al = limbLandmarks(p, 'arm');
    return { end: endSkin(p, [al.profile.ux, al.profile.uy], al.distalWidth, ref), width: widthSkin(p, al.profile, al.distalWidth, ref) };
  };
  const c = at(cuffed), b = at(bare);
  assert.ok(c.end >= 0.5, `끝만 보면 살이다: ${c.end}`); assert.ok(c.width < 0.5, `폭을 잰 자리는 소매다: ${c.width}`);
  assert.ok(b.end >= 0.5 && b.width >= 0.5, `맨팔은 둘 다 살이다: ${b.end}, ${b.width}`);
});

test('다2 소맷부리: 손목보다 넓은 소매가 손 둘레로 보이는 것은 알리기만 하고, 살갗인 팔 끝이 보이면 여전히 보고 답하게 한다', () => {
  // 손목보다 두 배 넓은 팔 끝. 소매라면 맞는 그림이고, 맨살이면 팔 끝이 삐져나온 것이다.
  const wide = joint({ childW: 50, parentColor: CLOTH }).inp, bare = joint({ childW: 50 }).inp;
  const cuff = checkRigidJoint({ ...wide, cuff: true }), was = checkRigidJoint(wide), skin = checkRigidJoint(bare);
  assert.ok(was.fails.includes('END_EXPOSED'), '예전에는 소매도 걸렸다');
  assert.equal(cuff.items.exposed.grade, 'info'); assert.equal(cuff.items.exposed.value, was.items.exposed.value); assert.ok(!cuff.fails.includes('END_EXPOSED')); assert.match(cuff.items.exposed.text!, /소맷부리/);
  assert.equal(skin.items.exposed.grade, 'warn'); assert.ok(skin.fails.includes('END_EXPOSED'));
  assert.ok(cuff.score > was.score + 5, `알림 항목은 점수에서도 안 깎는다: 소매 ${cuff.score}, 맨살 ${was.score}`);
});

test('다7 소매일 수 있는 옅은 색: 색이 달라도 보고 문제라고 답하기 전에는 그림을 다시 그리라고 하지 않는다', () => {
  // 그늘진 크림색 소매 끝과 살갗인 손. 맨살이라고 하기에는 옅어서 도구가 옷인지 살인지 정하지 못한다.
  const at = (c: RGBA): JointReport => { const { inp, height } = joint({ parentColor: c }); return inspectRigid(checkRigidJoint(inp), inp, height, [-45, 0, 45], [-35, 35]); };
  const pale = at([226, 214, 196, 255]);
  assert.equal(pale.parentDoubt, true, '틀린 예가 정말 헷갈리는 색인지');
  assert.equal(pale.items.color.grade, 'warn'); assert.equal(pale.items.color.pass, false); assert.equal(pale.items.color.unseen, true);
  // 살갗끼리 색이 다른 것은 그대로 그림 문제다.
  const skin = at([236, 190, 160, 255]);
  assert.equal(skin.parentSkin, true); assert.equal(skin.items.color.pass, false); assert.equal(skin.items.color.unseen, undefined);
});

test('다3: 자식 끝이 부모에 가려진 관절(긴 옷자락 속 고관절)은 자식이 원까지 닿지 않아도 덮음으로 본다', () => {
  const r = look({ name: 'hip_R', body: true, overlap: 0, childInFront: false, range: [-30, 30] });
  assert.ok(r.items.cover.pass, `cover ${r.items.cover.value}`);
  assert.ok(r.items.gap.pass, '구멍 검사는 그대로');
});
