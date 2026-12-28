// 나18: 다리와 옷, 어깨와 팔이 기준 그림과 같은 자리에 같은 길이로 있는지. 틀린 예와 맞는 예, 그리고 그 자리를 따라 조립하는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Built, SIDES, assemble, defaultChoice, xfApply } from '../src/core/assemble.js';
import { checkLine, judge } from '../src/core/verdict.js';
import { notAsked } from '../src/guide/guide.js';
import { PROBLEMS } from '../src/core/problems.js';
import { SPOT_LIMITS, type RefView, type SpotGaps, limbSpots, nearSpot, spotChecks, spotFor, spotGaps, sureTorso, withSpot, wristSpots } from '../src/solve/refplace.js';
import { type GlobalItem, Solver } from '../src/solve/solve.js';
import type { PuppetOptions, PuppetRefOptions } from './helpers/puppet.js';
import { LEGS, puppetParts, puppetView } from './helpers/refview.js';

const verdict = (gs: GlobalItem[]): string => judge(gs.map(g => ({ ...checkLine({ id: g.id!, label: g.label, grade: g.grade!, pass: g.pass, text: g.value, where: g.where!, about: '', ...(g.limits ? { limits: g.limits } : {}) }), ...(g.provisional ? { provisional: true as const } : {}) }))).verdict;
const gaps = (o: Partial<SpotGaps> = {}): SpotGaps => ({ leg: { v: 0.004, side: 'R', lift: 0, times: 1 }, hem: { v: -0.005, side: 'R', by: 'torso', px: -5 }, arms: [{ side: 'R', v: -0.01, sure: true, times: 1 }], shoulders: [{ side: 'R', v: 0.005 }], ...o });
const of = (gs: GlobalItem[], where: string): GlobalItem => gs.find(g => g.where === where)!;

test('나18 맞는 예: 기준 안의 차이는 묻지 않고, 가려져서 재지 못한 팔은 못 쟀다고 적기만 한다', () => {
  assert.equal(verdict(spotChecks(gaps())), 'pass');
  const hidden = spotChecks(gaps({ arms: [], shoulders: [] })), arm = of(hidden, '어깨와 팔'); assert.equal(verdict(hidden), 'pass'); assert.equal(arm.value, '재지 못함'); assert.match(arm.detail, /앞쪽과 뒤쪽 팔 길이는 .* 재지 못했어요/); assert.equal(arm.share, undefined, '재지 못한 것은 점수에 넣지 않는다');
  const blur = spotChecks(gaps({ hem: undefined, blur: true })); assert.equal(verdict(blur), 'pass'); assert.match(of(blur, '다리와 옷').detail, /밑단의 자리는 재지 못했어요/);
  assert.equal(verdict(spotChecks(gaps({ arms: [{ side: 'R', v: 0.045, sure: false, times: 0.9 }] }))), 'pass', '끝을 확인하지 못한 조금 긴 팔');
});

test('나18 틀린 예: 옷이 낮거나 높고, 다리가 짧고, 팔이 짧거나 길고, 어깨가 높으면 불합격이 아니라 묻고, 무엇을 다시 그릴지 적는다', () => {
  const leg = SPOT_LIMITS.leg.value + 0.005, arm = SPOT_LIMITS.arm.value + 0.005, hem = (v: number): Partial<SpotGaps> => ({ hem: { v, side: 'R', by: 'torso', px: v * 1000 } });
  const cases: Array<[Partial<SpotGaps>, string, RegExp, object[]]> = [
    [hem(leg), '다리와 옷', /아래로 내려와 다리를 더 가려요. 밑단을 약 35px 올려서/, [{ part: 'torso', what: 'hem', px: 35 }]],
    [hem(-leg), '다리와 옷', /위에 있어 다리가 더 드러나요. 밑단을 약 35px 내려서/, [{ part: 'torso', what: 'hem', px: -35 }]],
    [{ leg: { v: -leg, side: 'R', lift: 40, times: 1.1 } }, '다리와 옷', /짧게 붙었어요.*위쪽.*약 40px 더 그려서/, [{ part: 'leg_R', what: 'length', times: 1.1, top: 40 }, { part: 'leg_L', what: 'length', times: 1.1, top: 40 }]],
    [{ arms: [{ side: 'L', v: -arm, sure: true, times: 1.2 }] }, '어깨와 팔', /뒤쪽 팔이 .*짧아요.*약 1.20배/, [{ part: 'arm_L', what: 'length', times: 1.2 }]],
    [{ arms: [{ side: 'R', v: arm, sure: true, times: 0.8 }] }, '어깨와 팔', /앞쪽 팔이 .*길어요.*약 0.80배/, [{ part: 'arm_R', what: 'length', times: 0.8 }]],
    [{ arms: [{ side: 'R', v: 0.065, sure: false, times: 0.8 }] }, '어깨와 팔', /앞쪽 팔이 .*길어요/, [{ part: 'arm_R', what: 'length', times: 0.8 }]],
    [{ shoulders: [{ side: 'R', v: -arm }] }, '어깨와 팔', /앞쪽 어깨가 .*높아요/, []],
  ];
  for (const [o, where, say, redraw] of cases) {
    const gs = spotChecks(gaps(o)), g = of(gs, where); assert.equal(g.pass, false, JSON.stringify(o)); assert.equal(verdict(gs), 'review', JSON.stringify(o)); assert.match(g.detail, say); assert.deepEqual(g.redraw, redraw); assert.ok(g.share! < 100, `${g.share}`); assert.ok(PROBLEMS[g.code as keyof typeof PROBLEMS]);
  }
  // 경계 바로 밖(0.5%포인트)은 조금만 깎이고, 경계 안은 깎이지 않는다.
  assert.ok(of(spotChecks(gaps({ leg: { v: -leg, side: 'R', lift: 40, times: 1.1 } })), '다리와 옷').share! > 80);
  assert.equal(of(spotChecks(gaps()), '다리와 옷').share, 100);
  // 다리가 짧게 붙어 옷이 다리를 더 가린 것은 다리만 고치면 된다. 그러고도 남는 만큼만 옷을 고치라고 한다.
  const short = { v: -0.05, side: 'R' as const, lift: 40, times: 1.1 }, parts = (v: number): string[] => of(spotChecks(gaps({ leg: short, ...hem(v) })), '다리와 옷').redraw!.map(r => r.part);
  assert.deepEqual(parts(0.06), ['leg_R', 'leg_L']); assert.deepEqual(parts(0.12), ['leg_R', 'leg_L', 'torso']);
});

test('나18: 키의 절반 넘게 어긋난 팔은 그림 길이가 아니라 붙인 자리가 틀린 것이라, 다시 그리라고 하지 않는다', () => {
  const g = of(spotChecks(gaps({ arms: [{ side: 'R', v: -1.123, sure: true, times: 4.27 }] })), '어깨와 팔');
  assert.equal(g.pass, false); assert.deepEqual(g.redraw, []); assert.match(g.detail, /몸에서 떨어져 붙은 것/); assert.doesNotMatch(g.detail, /4\.27배/);
});

test('나18: 기준 그림에서 몸통이나 다리를 찾지 못하면 합격으로 넘기지 않고 묻는다', () => {
  for (const g of [null, gaps({ leg: undefined, hem: undefined })]) { const gs = spotChecks(g); assert.equal(verdict(gs), 'review'); assert.equal(gs[0].code, 'REF_PLACE_UNMEASURED'); assert.match(gs[0].value, /측정 실패, 감점 없음/); assert.equal(gs[0].share, undefined, '재지 못한 것은 점수에 넣지 않는다'); }
});

test('나18: 같은 쪽으로 비슷하게 어긋난 안들은 한 번만 묻고, 다른 쪽이거나 훨씬 크게 어긋난 안은 따로 묻는다', () => {
  const same = (v: number, h = 0): string | undefined => of(spotChecks(gaps({ leg: { v, side: 'R', lift: 40, times: 1.1 }, hem: { v: h, side: 'R', by: 'torso', px: 0 } })), '다리와 옷').same;
  assert.equal(same(-0.035), same(-0.07, 0.05)); assert.notEqual(same(-0.05), same(0.05)); assert.notEqual(same(-0.05), same(-0.13)); assert.notEqual(same(0, 0.05), same(0, -0.05)); assert.notEqual(same(-0.05), same(0, 0.05));
});

/** 어깨와 고관절을 기준 그림의 자리에 둔 조립. move만큼 다리나 팔을 옮긴다. */
function seated(opts: PuppetOptions, view: RefView, move: Partial<Record<'hip' | 'shoulder', number>> = {}): { built: Built; g: SpotGaps | null } {
  const { a } = puppetParts(opts), c = defaultChoice(a), spots = limbSpots(a, view, LEGS);
  for (const k of ['hip', 'shoulder'] as const) for (const s of SIDES) { const own = c[k][s]!, [x, y] = spotFor(spots[`${k}_${s}`]!, own.child, 1); c[k][s] = { ...own, parent: [x, y + (move[k] ?? 0)] }; }
  const built = assemble(a, c, [], 't'); return { built, g: spotGaps(a, built, view, LEGS) };
}
const run = (sheet: PuppetOptions = {}, ref: PuppetRefOptions = {}, move = {}): GlobalItem[] => spotChecks(seated(sheet, puppetView(sheet, ref), move).g);

test('나18 그림으로: 기준 그림과 같은 자리에 놓은 인형은 통과한다. 원래 바지가 긴 인형과 팔을 굽힌 기준 그림도 통과한다', () => {
  for (const [sheet, ref] of [[{}, {}], [{ pants: 80 }, {}], [{ sleeves: true }, {}], [{}, { bentArm: 'forward' }]] as Array<[PuppetOptions, PuppetRefOptions]>) {
    const g = run(sheet, ref); assert.ok(of(g, '다리와 옷').pass, `${JSON.stringify(sheet)} ${of(g, '다리와 옷').value}`); assert.match(of(g, '다리와 옷').value, /옷 밑단 \d/, '밑단을 재기는 해야 한다');
    // 기준 그림에서 굽힌 팔은 짧게 보일 뿐이라, 조립한 곧은 팔이 길다고 하지 않는다.
    const view = puppetView(sheet, ref); if (ref.bentArm) { view.score.arm_R = 0.4; view.found.hand_R.tx += 46; view.found.hand_R.ty -= 40; }
    const arm = of(spotChecks(seated(sheet, view).g), '어깨와 팔'); assert.doesNotMatch(arm.detail, /길어요/, arm.detail);
  }
});

test('나18 그림으로: 시트의 바지만 길거나 짧으면 옷 밑단으로, 다리를 위로 붙이면 다리 길이로, 어깨를 올리면 어깨로 걸린다', () => {
  const at = (sheet: PuppetOptions, move = {}): GlobalItem[] => run(sheet, {}, move), low = of(at({ sheetPants: 60 }), '다리와 옷'), high = of(at({ pants: 80, sheetPants: -60 }), '다리와 옷');
  assert.equal(low.pass, false); assert.match(low.value, /옷 밑단 \d+\.\d% 낮음/); assert.equal(low.redraw![0].part, 'torso'); assert.ok(Math.abs(low.redraw![0].px! - 60) < 12, `${low.redraw![0].px}`);
  assert.equal(high.pass, false); assert.match(high.value, /옷 밑단 \d+\.\d% 높음/); assert.ok(Math.abs(high.redraw![0].px! + 60) < 12, `${high.redraw![0].px}`);
  const leg = of(at({}, { hip: -60 }), '다리와 옷'); assert.equal(leg.pass, false); assert.match(leg.value, /다리 \d+\.\d% 짧음/); assert.ok(Math.abs(leg.redraw![0].top! - 60) < 6, `${leg.redraw![0].top}`);
  const up = of(at({}, { shoulder: -40 }), '어깨와 팔'); assert.equal(up.pass, false); assert.match(up.detail, /어깨가 기준 그림보다 .* 높아요/);
});

test('나18 그림으로: 시트의 팔만 짧거나 길면 팔 길이로 걸린다', () => {
  // 기준 그림의 자리는 어깨 끝에 맞춘 것이라, 짧거나 긴 팔은 손목 쪽이 모자라거나 남는다.
  const g = (n: number): GlobalItem => { const o = { sleeves: true, sheetArm: n }, view = puppetView(o); if (n > 0) for (const s of ['R', 'L']) view.found[`arm_${s}`].ty += n; return of(spotChecks(seated(o, view).g), '어깨와 팔'); };
  const short = g(-50), long = g(35); assert.equal(short.pass, false, short.value); assert.match(short.detail, /팔이 .*짧아요/); assert.ok(short.redraw!.length && short.redraw!.every(r => r.what === 'length' && r.times! > 1));
  assert.equal(long.pass, false, long.value); assert.match(long.detail, /팔이 .*길어요/); assert.ok(long.redraw!.every(r => r.times! < 1));
});

test('나18: 무늬 없는 몸통이 줄거나 밀려서 엉뚱하게 맞았으면, 머리와 다리로 다시 놓는다. 머리와 다리도 맞지 않으면 재지 않는다', () => {
  const { a } = puppetParts(), v = puppetView(); assert.equal(sureTorso(a, v, LEGS), v.found.torso);
  const off = (m: Partial<(typeof v.found)['torso']>): RefView => ({ ...v, found: { ...v.found, torso: { ...v.found.torso, ...m } } });
  for (const bad of [off({ ty: 70 }), off({ s: 0.75 }), { ...v, score: { ...v.score, torso: 0.3 } }]) {
    const t = sureTorso(a, bad, LEGS)!; assert.notEqual(t, bad.found.torso); assert.ok(Math.abs(t.s - 1) < 0.01 && Math.abs(t.ty) < 20 && Math.abs(t.tx - 100) < 12, JSON.stringify(t));
    if (bad.found.torso.ty !== 70) assert.equal(sureTorso(a, { ...bad, score: { ...bad.score, head: 0.4 } }, LEGS), null, '머리를 못 찾았으면 다시 놓을 데가 없다');
    assert.equal(sureTorso(a, { ...bad, found: { ...bad.found, leg_R: { ...v.found.leg_R, s: 1.3 }, leg_L: { ...v.found.leg_L, s: 1.3 } } }, LEGS), null);
  }
});

test('손의 자리: 소매 끝이 보이는 기준 그림에서는 손목 끝을 소매 끝까지 내린다. 맨팔이거나 팔을 찾지 못했으면 정하지 않는다', () => {
  // 기준 그림의 손은 소매 끝에 살짝 물려 있다. 손을 소매 속으로 깊이 넣은 조립은 이음매가 깨끗해도 팔이 짧아 보인다.
  const o = { sleeves: true }, at = { hand_R: [-637, 235] as [number, number], hand_L: [-607, 235] as [number, number] }, v = puppetView(o, {}, at), { a } = puppetParts(o), spot = wristSpots(a, v, LEGS).wrist_R!;
  assert.ok(spot, '소매 끝이 보이면 자리가 있다'); const end = a.arm.R!.profile; assert.ok(spot.parent[1] > a.arm.R!.dist[0].y + 10, `${spot.parent[1]} ${a.arm.R!.dist[0].y} ${end.L}`);
  assert.deepEqual(wristSpots(puppetParts().a, puppetView({}, {}, at), LEGS), {}, '맨팔'); assert.deepEqual(wristSpots(a, { ...v, score: { ...v.score, arm_R: 0.3, arm_L: 0.3 } }, LEGS), {});
  // 손을 찾지 못해도, 손이 소매 끝을 덮은 만큼 팔이 짧다고 묻고 손목을 길게 그려 달라고 한다.
  const blind = { ...v, score: { ...v.score, hand_R: 0.3, hand_L: 0.3 } }, c = defaultChoice(a), deep = (y: number): GlobalItem => { const k = structuredClone(c); for (const s of SIDES) k.wrist[s] = { ...k.wrist[s]!, child: spotFor({ child: [0, 0], parent: k.wrist[s]!.child, by: 'seen' }, [0, y], 1) }; return of(spotChecks(spotGaps(a, assemble(a, k, [], 't'), blind, LEGS)), '어깨와 팔'); };
  const bad = deep(30); assert.equal(bad.pass, false, bad.value); assert.match(bad.detail, /손이 소매 끝을 덮어서/); assert.equal(bad.redraw![0].what, 'stub'); assert.ok(bad.redraw![0].px! > 20);
});

test('기준 그림의 자리: 좌우 높이가 크게 다르면 믿지 않고, 한쪽만 찾았으면 다른 쪽은 높이를 따른다', () => {
  const { a } = puppetParts(), v = puppetView(), both = limbSpots(a, v, LEGS); assert.equal(both.hip_R!.by, 'seen'); assert.equal(both.hip_L!.by, 'seen');
  const one = limbSpots(a, v, ['leg_R']); assert.equal(one.hip_L!.by, 'pair'); assert.equal(one.hip_L!.parent[1], one.hip_R!.parent[1]);
  const apart = limbSpots(a, { ...v, found: { ...v.found, leg_L: { ...v.found.leg_L, ty: v.found.leg_L.ty + 80 } } }, LEGS); assert.equal(apart.hip_R, undefined); assert.equal(apart.hip_L, undefined);
  assert.deepEqual(limbSpots(a, undefined, LEGS), {});
  // 팔을 엉뚱한 곳에서 찾아 소켓이 몸통에서 한참 떨어지면 그 자리는 버린다. 그대로 쓰면 팔이 몸에서 떨어져 조립된다.
  const far = limbSpots(a, puppetView({}, {}, { arm_R: [900, 15], arm_L: [900, 15] }), LEGS); assert.equal(far.shoulder_R, undefined); assert.equal(far.shoulder_L, undefined); assert.ok(far.hip_R, '다리 자리는 그대로 쓴다');
});

test('기준 그림의 자리: 이음매가 깨끗한 후보 가운데 가장 가까운 것만 남기고, 촘촘히 재서 오류가 난 후보는 건너뛰고, 없으면 null이다', () => {
  const spot = { child: [0, 0] as [number, number], parent: [0, 100] as [number, number], by: 'seen' as const }, own = { child: [0, 0] as [number, number], parent: [0, 0] as [number, number], cue: '윤곽', prior: 0.5 };
  const list = withSpot([own], spot, 1); assert.equal(list.length, 7); assert.deepEqual(list[0].parent, [0, 100]); assert.equal(list.at(-1), own);
  const cand = (clean: (y: number) => boolean) => list.map(pick => ({ pick, report: { clean: clean(pick.parent[1]) } })), ys = (l: Array<{ pick: { parent: [number, number] } }> | null): number[] | null => l && l.map(e => Math.round(e.pick.parent[1]));
  assert.deepEqual(ys(nearSpot(cand(() => true), spot, 1, 1000)), [100]);
  assert.deepEqual(ys(nearSpot(cand(y => y < 90), spot, 1, 1000)), [85]);
  assert.deepEqual(ys(nearSpot(cand(() => true), spot, 1, 1000, e => e.pick.parent[1] < 60)), [55]);
  assert.equal(nearSpot(cand(() => false), spot, 1, 1000), null); assert.equal(nearSpot(cand(() => true), spot, 1, 1000, () => false), null);
});

test('조립: 다리를 몸통의 윤곽이 아니라 기준 그림에서 보인 높이에 붙인다', () => {
  const { a, skin } = puppetParts(), y = (dy: number): { v: number; at: number } => {
    const view = puppetView({}, {}, { leg_R: [-305, dy], leg_L: [-385, dy] }), top = new Solver({ analysis: a, skin, placements: [], scaleSets: { sheet: {} }, scaleNotes: { sheet: '그려진 배율' }, name: 't', maxRefine: 40, eye: { pending: 0, failed: [] }, refView: view, refCentres: { leg_R: [0, 0], leg_L: [0, 0] } }).solve().rigs[0];
    return { v: spotGaps(a, top.built, view, LEGS)!.leg!.v, at: top.choice.hip.R!.parent[1] - top.choice.hip.R!.child[1] };
  };
  const mid = y(-115), up = y(-145); assert.ok(Math.abs(mid.v) < 0.015, `${mid.v}`); assert.ok(Math.abs(up.v) < 0.015, `${up.v}`); assert.ok(Math.abs(mid.at - up.at - 30) < 12, `${mid.at} ${up.at}`);
});

const solved = (o: PuppetOptions, view?: RefView): Built => { const { a, skin } = puppetParts(o); return new Solver({ analysis: a, skin, placements: [], scaleSets: { sheet: {} }, scaleNotes: { sheet: '그려진 배율' }, name: 't', maxRefine: 40, eye: { pending: 0, failed: [] }, ...(view ? { refView: view, refCentres: { leg_R: [0, 0], leg_L: [0, 0] } } : {}) }).solve().rigs[0].built; };
const joint = (b: Built, n: string): number => b.joints.find(j => j.name === n)!.y;

test('조립: 어깨도 기준 그림에서 보인 높이에 붙인다', () => {
  const b = (dy: number): number => { const o = {}, q = solved(o, puppetView(o, {}, { arm_R: [-325, dy], arm_L: [-315, dy] })), neck = joint(q, 'neck'); return joint(q, 'shoulder_R') - neck; }, high = b(5), low = b(35);
  // 윤곽만 보면 두 기준 그림에서 똑같이 붙는다. 이음매가 깨끗한 데까지만 따라가므로 30px을 다 옮기지는 않는다.
  assert.ok(low - high > 5, `${high} ${low}`);
});

test('조립: 기준 그림에서 소매 끝이 보이면 손을 거기까지 내려, 손이 소매 끝을 덮지 않는다', () => {
  const o = { sleeves: true, stub: true }, at = { hand_R: [-637, 235] as [number, number], hand_L: [-607, 235] as [number, number] }, reach = (q: Built): number => { const m = q.xf.get('hand_R')!, h = q.pieces.get('hand_R')!.box; return xfApply(m, h.x + h.w / 2, h.y + h.h)[1] - joint(q, 'shoulder_R'); };
  const free = reach(solved(o)), seen = reach(solved(o, puppetView(o, {}, at))); assert.ok(seen - free > 15, `${free} ${seen}`);
});

test('수정 요청서: 기준 그림에 맞춰 길이를 고쳐 달라고 한 다리에, 좌우를 맞추라며 다른 길이를 또 적지 않는다', () => {
  const uneven = [{ kind: 'leg' as const, short: 'L' as const }, { kind: 'arm' as const, short: 'R' as const }];
  assert.deepEqual(notAsked(uneven, [{ part: 'leg_L', what: 'length' }, { part: 'arm_R', what: 'size' }]), [uneven[1]]); assert.deepEqual(notAsked(uneven, []), uneven);
});
