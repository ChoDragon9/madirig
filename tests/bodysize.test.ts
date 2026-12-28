// 나16: 손, 팔, 다리, 발의 크기를 그 캐릭터의 몸에 견주는 검사와 비율의 점수 몫. 틀린 예와 맞는 예, 경계를 값만 넣어 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type BodySize, type HandSize, HAND_CAP, HAND_LOOK, HUMAN, LIMB_LOOK, PROPORTION_WEIGHT, UNMEASURED_SHARE, bodySizeChecks, handSizeCheck, handTimes, limbSizeChecks, withProportion } from '../src/solve/bodysize.js';
import { type GlobalItem, RUN_NEEDS } from '../src/solve/solve.js';
import { checkLine, judge, lookId } from '../src/core/verdict.js';

const verdict = (gs: GlobalItem[]): string => judge(gs.map(g => ({ ...checkLine({ id: g.id!, label: g.label, grade: g.grade!, pass: g.pass, text: g.value, about: '', ...(g.where ? { where: g.where } : {}), ...(g.limits ? { limits: g.limits } : {}) }), ...(g.provisional ? { provisional: true as const } : {}) }))).verdict;

/** 키 1000인 몸. heads등신이고, 팔다리는 머리를 뺀 키에 어른의 비율로 붙는다. hand는 어른 손의 몇 배인지(키와 팔에 고르게 견준 값). */
function body(o: { heads?: number; hand?: number; hands?: Array<Partial<HandSize>>; model?: boolean; arm?: number; leg?: number; foot?: number } = {}): BodySize {
  const height = 1000, head = height / (o.heads ?? 7), rest = (height - head) / (1 - HUMAN.head), arm = rest * HUMAN.arm, forearm = rest * HUMAN.forearm;
  const unit = HUMAN.hand * height / handTimes(HUMAN.hand * height, { arm }, height)!, len = unit * (o.hand ?? 1), one = (side: 'R' | 'L', p: Partial<HandSize> = {}): HandSize => ({ side, ...(o.model === false ? {} : { length: len }), outline: len, width: len * HUMAN.handWidth / HUMAN.hand, arm, forearm, ...p });
  return { height, head, hands: [one('R', o.hands?.[0]), one('L', o.hands?.[1])], arms: [{ side: 'R', len: arm * (o.arm ?? 1) }, { side: 'L', len: arm }], legs: [{ side: 'R', len: rest * HUMAN.leg * (o.leg ?? 1) }, { side: 'L', len: rest * HUMAN.leg }], feet: [{ side: 'R', len: height * HUMAN.foot * (o.foot ?? 1) }, { side: 'L', len: 60 }] };
}
const joints = 97;

test('나16 맞는 예: 어른 몸, 2등신과 4등신 몸, 주먹과 비스듬한 손은 모두 통과하고 점수가 깎이지 않는다', () => {
  for (const heads of [2, 2.9, 4, 6, 7.5]) {
    const gs = bodySizeChecks(body({ heads })); assert.ok(gs.every(g => g.pass), `${heads}등신: ${JSON.stringify(gs.filter(g => !g.pass))}`); assert.equal(verdict(gs), 'pass'); assert.ok(gs.every(g => g.share === 100)); assert.ok(withProportion(joints, gs) >= joints);
  }
  const h = body().hands[0];
  // 주먹: 모델은 마디를 이어 재서 그대로이고 윤곽만 짧다. 비스듬한 손: 모델은 짧게 재고 윤곽은 그대로다.
  assert.equal(handSizeCheck(body({ hands: [{ outline: h.outline * 0.6 }] }))!.pass, true);
  assert.equal(handSizeCheck(body({ hands: [{ length: h.length! * 0.5 }] }))!.pass, true);
});

test('나16 틀린 예: 손이 1.3배, 1.5배, 1.7배로 크면 기준 그림의 손도 같은 크기여도 보고 답해야 하고, 크게 벗어날수록 점수가 깎인다', () => {
  for (const hand of [1.3, 1.5, 1.7]) for (const ref of [undefined, 1]) {
    const gs = bodySizeChecks(body({ hand, hands: [{ ref }, { ref }] })), g = gs.find(x => x.where === '손')!;
    assert.equal(g.pass, false); assert.equal(g.code, 'PROPORTION_ODD'); assert.equal(g.id, '나16'); assert.equal(verdict(gs), 'review', `${hand}배`);
    assert.ok(withProportion(100, gs) < 100, `${hand}배: ${withProportion(100, gs)}`); if (hand >= 1.5) assert.ok(withProportion(100, gs) <= 80, `${hand}배: ${withProportion(100, gs)}`); assert.match(g.detail, /너무 커요/); assert.equal(/일부러 이렇게/.test(g.detail), ref === 1);
    assert.deepEqual(g.redraw!.map(r => [r.part, +(r.times! * hand).toFixed(2)]), [['hand_R', 1], ['hand_L', 1]]);
  }
  // 클수록 점수가 낮다.
  const s = [1, 1.3, 1.5, 1.7].map(hand => withProportion(100, bodySizeChecks(body({ hand })))); assert.deepEqual(s, s.slice().sort((a, b) => b - a)); assert.ok(s[3] < s[1]);
});

test('나16 틀린 예: 한 손만 크거나, 두 손이 아주 작으면 그 손을 짚는다', () => {
  const one = body({ hand: 1.5 }), g = handSizeCheck({ ...one, hands: [body().hands[0], one.hands[1]] })!;
  assert.equal(g.pass, false); assert.deepEqual(g.redraw!.map(r => r.part), ['hand_L']);
  const tiny = handSizeCheck(body({ hand: 0.5 }))!; assert.equal(tiny.pass, false); assert.match(tiny.detail, /너무 작아요/); assert.ok(tiny.redraw![0].times! > 1.9);
});

test('나16 고칠 것: 도구가 키운 손은 작게 다시 받으라고 하지 않고, 키운 까닭(가는 손목, 큰 기준 그림)을 고치라고 한다', () => {
  const two = (p: Partial<HandSize>): GlobalItem => handSizeCheck(body({ hand: 1.4, hands: [p, p] }))!;
  // 그려진 그대로 쓴 큰 손과, 그려진 것부터 큰 손: 그림의 몇 배로 받을지 적는다.
  for (const p of [{}, { scale: 1, by: 'wrist' as const }]) { const g = two(p); assert.deepEqual(g.redraw!.map(r => [r.what, r.times!.toFixed(2)]), [['size', '0.71'], ['size', '0.71']]); }
  // 맞게 그린 손을 가는 손목에 맞춰 1.35배로 키웠다.
  const wrist = two({ scale: 1.35, by: 'wrist' }); assert.deepEqual(wrist.redraw!.map(r => [r.what, r.times]), [['wrist', 1.35], ['wrist', 1.35]]); assert.match(wrist.detail, /손목의 폭만 약 1\.35배로/);
  // 도구가 키우는 배율에는 한도가 있어서, 손목이 훨씬 가늘면 넓힐 배는 키운 배율이 아니라 팔 끝과 손목의 폭으로 적는다.
  assert.equal(two({ scale: 1.35, by: 'wrist', wrist: 2 }).redraw![0].times, 2);
  // 모델이 못 알아본 뭉툭한 손도, 받을 길이는 윤곽이 아니라 어른의 비율로 적는다 (키 1000이면 108px).
  const mitt = handSizeCheck(body({ hands: [{ length: undefined, outline: 85, width: 85 }, { length: undefined, outline: 85, width: 85 }], heads: 7.69 }))!; assert.equal(mitt.code, 'PROPORTION_UNMEASURED'); assert.ok(Math.abs(mitt.redraw![0].px! - 108) <= 1, `${mitt.redraw![0].px}`);
  // 기준 그림의 손을 따른 것이면 기준 그림도 고치라고 한다. 파츠 그림의 손이 맞으면 파츠는 다시 받지 않는다.
  const both = two({ scale: 1, by: 'ref' }); assert.equal(both.redraw![0].ref!.toFixed(2), '0.71'); assert.match(both.detail, /기준 그림의 손도 약 0\.71배로/);
  const only = two({ scale: 1.4, by: 'ref' }); assert.deepEqual(only.redraw, []); assert.equal(only.pass, false); assert.match(only.detail, /파츠는 그대로 두고 기준 그림의 손을 약 0\.71배로/);
});

test('나16 두 손이 서로 다르게 틀리면 저마다 적고, 한 손이 크고 한 손은 재지 못했으면 재지 못한 손도 봐 달라고 한다', () => {
  const big = body({ hand: 1.5 }).hands[0], small = { ...body({ hand: 0.5 }).hands[0], side: 'L' as const };
  const g = handSizeCheck({ ...body(), hands: [big, small] })!; assert.match(g.detail, /앞쪽 손이 몸에 견줘 너무 커요\. 뒤쪽 손이 몸에 견줘 너무 작아요/); assert.ok(g.redraw![0].times! < 1 && g.redraw![1].times! > 1);
  const blind = { ...body({ model: false, hand: 1.05 }).hands[1] }, v = handSizeCheck({ ...body(), hands: [big, blind] })!; assert.equal(v.code, 'PROPORTION_ODD'); assert.match(v.detail, /손 인식 모델이 뒤쪽 손을 알아보지 못했/);
});

test('나16 손 파츠가 없는 팔: 손이 팔 그림에 붙어 있을 수 있으므로 통과시키지 않고 묻는다', () => {
  for (const b of [{ ...body(), hands: [], bare: ['R' as const, 'L' as const] }, { ...body(), hands: [body().hands[0]], bare: ['L' as const] }]) {
    const g = handSizeCheck(b)!; assert.equal(g.pass, false); assert.equal(g.grade, 'ask'); assert.equal(g.code, 'PROPORTION_UNMEASURED'); assert.match(g.detail, /뒤쪽 손은 파츠가 없어서/); assert.equal(verdict([g]), 'review');
  }
});

test('나16 손 크기의 경계: 0.65배와 1.2배까지, 3등신보다 작은 몸은 1.3배까지 통과한다', () => {
  assert.deepEqual([HAND_LOOK.min.value, HAND_LOOK.max.value, HAND_LOOK.chibiMax.value], [0.65, 1.2, 1.3]);
  const at = (heads: number, hand: number): boolean => handSizeCheck(body({ heads, hand }))!.pass;
  assert.deepEqual([0.64, 0.66, 1.19, 1.21].map(v => at(6, v)), [false, true, true, false]);
  assert.deepEqual([1.29, 1.31].map(v => at(2.5, v)), [true, false]); assert.equal(at(3.05, 1.25), false);
  // 두 기준 모두 출처가 없어 임시다: 그것만으로 불합격을 내지 않는다.
  assert.equal(HAND_LOOK.max.source, undefined); assert.equal(HAND_LOOK.chibiMax.source, undefined);
});

test('나16 손 길이의 위 한계: 키의 19.6%(3등신보다 작으면 21.4%)를 넘으면 불합격이고, 바로 아래는 불합격이 아니다', () => {
  assert.ok(HAND_CAP.other.source && HAND_CAP.chibi.source);
  const at = (heads: number, len: number): string => { const h = { length: len, outline: len, width: len * 0.57 }; return verdict([handSizeCheck(body({ heads, hands: [h, h] }))!]); };
  assert.equal(at(6, 195), 'review'); assert.equal(at(6, 197), 'fail'); assert.equal(at(2.5, 213), 'review'); assert.equal(at(2.5, 215), 'fail');
});

test('나16 장갑: 손 인식 모델이 못 알아본 손은 주먹인지 편 손인지에 따라 달라지면 통과시키지 않고 묻는다', () => {
  const ask = handSizeCheck(body({ model: false, hand: 1.05 }))!;
  assert.equal(ask.pass, false); assert.equal(ask.grade, 'ask'); assert.equal(ask.code, 'PROPORTION_UNMEASURED'); assert.equal(verdict([ask]), 'review'); assert.ok(withProportion(100, [ask]) <= 90);
  // 주먹이어도 편 손이어도 기준 안이면 묻지 않는다. 그래도 모르는 만큼 만점은 아니다.
  const ok = handSizeCheck(body({ model: false, hand: 0.85 }))!; assert.equal(ok.pass, true); assert.equal(ok.share, UNMEASURED_SHARE);
  // 윤곽만으로도 큰 손은 큰 손이라고 말한다.
  assert.equal(handSizeCheck(body({ model: false, hand: 1.4 }))!.code, 'PROPORTION_ODD');
});

test('나16 큰 손을 모델이 짧게 재면 통과시키지 않고 묻는다', () => {
  const h = body({ hand: 1.5 }).hands[0];
  const g = handSizeCheck(body({ hand: 1.5, hands: [{ length: h.length! * 0.6 }, { length: h.length! * 0.6 }] }))!;
  assert.equal(g.pass, false); assert.equal(g.grade, 'ask'); assert.equal(g.code, 'PROPORTION_UNMEASURED');
});

test('나16 재지 못함: 키도 팔 길이도 모르면 묻고, 손이 없는 캐릭터에는 손을 묻지 않는다', () => {
  const h = { side: 'R' as const, length: 100, outline: 100, width: 57 };
  const g = handSizeCheck({ hands: [h], arms: [], legs: [], feet: [] })!; assert.equal(g.grade, 'ask'); assert.equal(verdict([g]), 'review');
  const limbs = limbSizeChecks({ hands: [], arms: [{ side: 'R', len: 300 }], legs: [], feet: [] }); assert.equal(limbs.length, 1); assert.equal(limbs[0].code, 'PROPORTION_UNMEASURED');
  assert.equal(handSizeCheck({ ...body(), hands: [] }), null);
  // 키를 몰라도 팔이 있으면 팔에 견준다.
  const { arm, forearm } = body().hands[0]; assert.equal(handSizeCheck({ hands: [{ ...h, length: 200, outline: 200, width: 114, arm, forearm }], arms: [], legs: [], feet: [] })!.code, 'PROPORTION_ODD');
});

test('나16 팔, 다리, 발: 한쪽 팔만 길거나 다리가 짧거나 발이 크면 그 부위를 짚고, 앞을 보는 짧은 발은 넘긴다', () => {
  const odd = (o: Parameters<typeof body>[0]): string[] => { const gs = limbSizeChecks(body(o)).filter(g => !g.pass); if (gs.length) { assert.equal(verdict(gs), 'review'); assert.ok(withProportion(100, gs) <= 80); } return gs.flatMap(g => g.redraw!.map(r => `${r.part} ${r.times! < 1 ? '작게' : '크게'}`)); };
  assert.deepEqual(odd({}), []); assert.deepEqual(odd({ arm: 1.6 }), ['arm_R 작게']); assert.deepEqual(odd({ arm: 0.5 }), ['arm_R 크게']);
  assert.deepEqual(odd({ leg: 0.5 }), ['leg_R 크게']); assert.deepEqual(odd({ leg: 1.5 }), ['leg_R 작게']); assert.deepEqual(odd({ foot: 1.6 }), ['leg_R 작게']);
  // 발만 고친다. 두 발이 다 크면 둘 다 받는다.
  const feet = limbSizeChecks({ ...body(), feet: [{ side: 'R', len: 250 }, { side: 'L', len: 240 }] }).find(g => g.where === '발')!; assert.deepEqual(feet.redraw!.map(r => [r.part, r.what]), [['leg_R', 'foot'], ['leg_L', 'foot']]);
  // 머리가 커서 키에 견주면 짧아 보이는 2등신의 팔다리도 넘긴다.
  assert.deepEqual(odd({ heads: 2 }), []);
});

test('나16 팔, 다리, 발의 경계', () => {
  assert.deepEqual(Object.values(LIMB_LOOK).map(l => [l.min.value, l.max.value]), [[0.29, 0.47], [0.44, 0.68], [0.05, 0.21]]);
  const b = body({ heads: 5 }), at = (kind: 'arms' | 'legs' | 'feet', v: number): boolean => limbSizeChecks({ ...b, arms: [], legs: [], feet: [], [kind]: [{ side: 'R', len: v * (kind === 'feet' ? 1000 : 800) }] })[0].pass;
  assert.deepEqual([0.289, 0.291, 0.469, 0.471].map(v => at('arms', v)), [false, true, true, false]);
  assert.deepEqual([0.439, 0.441, 0.679, 0.681].map(v => at('legs', v)), [false, true, true, false]);
  // 상체가 길고 하체가 짧은 몸(다리 0.40)은 옛 범위(0.33~0.79)에서는 통과했지만 이제는 묻는다. 불합격은 아니다.
  const short = limbSizeChecks({ ...b, arms: [], feet: [], legs: [{ side: 'R', len: 0.40 * 800 }] })[0];
  assert.equal(short.pass, false); assert.equal(short.grade, 'warn'); assert.equal(verdict([short]), 'review');
  // 4등신보다 작은 몸(아이·치비)은 다리가 짧아도 옛 넓은 범위로 본다.
  const kid = body({ heads: 3 }), kat = (v: number): boolean => limbSizeChecks({ ...kid, arms: [], feet: [], legs: [{ side: 'R', len: v * (1000 - 1000 / 3) }] })[0].pass;
  assert.deepEqual([0.329, 0.40, 0.75, 0.791].map(kat), [false, true, true, false]);
  assert.deepEqual([0.049, 0.051, 0.209, 0.211].map(v => at('feet', v)), [false, true, true, false]);
});

test('비율의 점수 몫: 40%이고, 여러 부위의 평균이 아니라 가장 어긋난 부위 하나로 매긴다', () => {
  assert.equal(PROPORTION_WEIGHT, 0.4);
  assert.equal(withProportion(100, [{ share: 100 }, { share: 100 }, { share: 0 }]), 60); assert.equal(withProportion(100, [{ share: 100 }]), 100); assert.equal(withProportion(80, [{}]), 80);
});

test('나16 손 크기의 답: 관절 자리만 다른 안에서는 같은 질문이고, 손의 배율이나 판정이 달라지면 다시 묻는다', () => {
  const id = (o: Parameters<typeof body>[0], drawn: string): string => { const g = handSizeCheck({ ...body(o), drawn })!; return lookId(checkLine({ id: g.id!, label: g.label, grade: g.grade!, pass: g.pass, text: g.value, where: g.where, same: g.same, about: '그림' })); };
  assert.equal(id({ hand: 1.4 }, '1.00'), id({ hand: 1.45 }, '1.00'));
  assert.notEqual(id({ hand: 1.4 }, '1.00'), id({ hand: 1.4 }, '1.10')); assert.notEqual(id({ hand: 1.4 }, '1.00'), id({ hand: 0.5 }, '1.00'));
});

test('나16은 run의 판정에 꼭 있어야 하는 검사다', () => { assert.ok((RUN_NEEDS as readonly string[]).includes('나16')); });

test('체형 종류 6가지: 아기 기준에선 짧은 다리 통과, 청소년·성인 기준에선 같은 몸이 경고', async () => {
  const { BODY_TYPES, BODY_LIMB, bodyTypeOf } = await import('../src/solve/bodysize.js');
  assert.deepEqual(BODY_TYPES, ['arcobaleno_baby', 'child', 'teen', 'adult', 'large', 'special']);
  const b = body({ heads: 7 }), leg = (bodyType?: string): GlobalItem => limbSizeChecks({ ...b, arms: [], feet: [], legs: [{ side: 'R', len: 0.40 * (1000 - 1000 / 7) }], ...(bodyType ? { body: bodyType as never } : {}) })[0];
  assert.equal(leg('arcobaleno_baby').pass, true);
  assert.equal(leg('child').pass, true);
  for (const t of ['teen', 'adult', 'large', 'special']) { assert.equal(leg(t).pass, false, t); assert.equal(leg(t).grade, 'warn', t); }
  assert.match(leg('arcobaleno_baby').detail, /체형 기준은 아르코발레노 아기\(arcobaleno_baby\) \(--body 옵션\)/);
  // 성인·거구·특수는 다리 아래 한계가 청소년보다 높다 (다리 긴 편).
  assert.ok(BODY_LIMB.adult.leg.min.value > BODY_LIMB.teen.leg.min.value);
  assert.equal(BODY_LIMB.large.leg.min.value, BODY_LIMB.adult.leg.min.value);
  // 옵션 없으면 등신 자동 판정 (단위 검사 수준; run 실행은 --body 필수라 거부한다).
  assert.deepEqual(bodyTypeOf({ height: 1000, head: 500 }), { type: 'arcobaleno_baby', source: 'auto' });
  assert.deepEqual(bodyTypeOf({ height: 1000, head: 1000 / 3.5 }), { type: 'child', source: 'auto' });
  assert.deepEqual(bodyTypeOf({ height: 1000, head: 1000 / 7 }), { type: 'teen', source: 'auto' });
});

test('run은 체형(--body) 없이 실행을 거부하고 종류를 안내한다', async () => {
  const { cmdRun } = await import('../src/cli/run.js');
  const write = process.stdout.write.bind(process.stdout); let buf = '';
  process.stdout.write = ((s: string) => { buf += s; return true; }) as typeof process.stdout.write;
  try {
    assert.equal(await cmdRun({ input: '없는그림.png', noAsk: true, noPreview: true, maxRefine: 1 }), 1);
    assert.equal(await cmdRun({ input: '없는그림.png', noAsk: true, noPreview: true, maxRefine: 1, body: 'wrong' as never }), 1);
  } finally { process.stdout.write = write; }
  assert.match(buf, /BODY_TYPE_REQUIRED/); assert.match(buf, /arcobaleno_baby/); assert.match(buf, /special/);
});

test('나16 정상 범위 경계: 성인 팔 30.0%(뱌쿠란)·다리 47%처럼 경계 안이면 점수를 깎지 않고, 밖이면 벗어난 만큼 깎는다', () => {
  const b = body({ heads: 7 }), rest = 1000 - 1000 / 7;
  const at = (kind: 'arms' | 'legs', v: number) => limbSizeChecks({ ...b, arms: [], legs: [], feet: [], body: 'adult', [kind]: [{ side: 'R', len: v * rest }] })[0];
  for (const [kind, v] of [['arms', 0.30], ['arms', 0.47], ['legs', 0.47], ['legs', 0.70]] as const) { const g = at(kind, v); assert.equal(g.pass, true, `${kind} ${v}`); assert.equal(g.share, 100, `${kind} ${v}: ${g.share}`); }
  const just = at('arms', 0.29), far = at('arms', 0.20);
  assert.equal(just.pass, false); assert.ok(just.share! > 90 && just.share! < 100, `${just.share}`); assert.ok(far.share! < just.share!);
  const legJust = at('legs', 0.453), legFar = at('legs', 0.40);
  assert.ok(legJust.share! > 90, `${legJust.share}`); assert.ok(legFar.share! < legJust.share!);
});
