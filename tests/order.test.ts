// 앞뒤 검수(나9): 가까운(R) 팔다리의 그림이 기준 그림에서도 앞쪽 팔다리인지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { splitSheet } from '../src/core/split.js';
import { readParts } from '../src/core/naming.js';
import { analyze } from '../src/core/assemble.js';
import { prepareRef } from '../src/core/refmatch.js';
import { placeWithReference } from '../src/solve/place.js';
import { limbOrder, pairOrder, sameImage, OrderPair, OrderVerdict, PairEvidence, ORDER_MARGIN, ORDER_MIN_SCORE, ORDER_SAME } from '../src/core/order.js';
import { anatomyGate, gateLookId, limbsWhere, GATE_LIMITS } from '../src/core/anatomy.js';
import { isProvisional } from '../src/core/verdict.js';
import { explain } from '../src/core/problems.js';
import { drawPuppetSheet, drawPuppetReference, puppetAt, PuppetOptions, PuppetRefOptions } from './helpers/puppet.js';
import { run } from './helpers/run.js';
import { LOOKS_OK } from './helpers/looks.js';

const ev = (e: Partial<PairEvidence> = {}): PairEvidence => ({ same: 0.2, scoreR: 0.8, scoreL: 0.8, shared: false, torsoR: 0, torsoL: 0, between: 0, ...e });

test('나9 앞뒤 판정: 가까운 팔만 몸통 앞이면 맞고, 먼 팔만 몸통 앞이거나 먼 팔이 가까운 팔을 덮으면 바뀐 것이다', () => {
  assert.equal(pairOrder('arm', ev({ torsoR: 1, torsoL: -1 })), 'ok');
  assert.equal(pairOrder('arm', ev({ torsoR: -1, torsoL: 1 })), 'swapped');
  assert.equal(pairOrder('arm', ev({ torsoR: 1, torsoL: 1, between: 1 })), 'ok');
  assert.equal(pairOrder('arm', ev({ torsoR: 1, torsoL: 1, between: -1 })), 'swapped');
  assert.equal(pairOrder('leg', ev({ between: 1 })), 'ok');
  assert.equal(pairOrder('leg', ev({ between: -1 })), 'swapped');
});

test('나9 앞뒤 판정: 두 팔이 모두 앞이면 따로 알리고, 겹치지 않거나 찾지 못했으면 통과로 치지 않는다', () => {
  assert.equal(pairOrder('arm', ev({ torsoR: 1, torsoL: 1 })), 'both_front');
  for (const kind of ['arm', 'leg'] as const) {
    assert.equal(pairOrder(kind, ev()), 'unknown');
    assert.equal(pairOrder(kind, ev({ scoreR: ORDER_MIN_SCORE - 0.01, scoreL: ORDER_MIN_SCORE - 0.01, torsoR: 1, between: 1 })), 'unknown');
  }
  assert.equal(pairOrder('arm', ev({ torsoR: -1, torsoL: -1 })), 'unknown', '둘 다 뒤로 읽히면 정하지 않고 묻는다');
});

test('나9 앞뒤 판정: 한 자리에 두 그림이 다 맞으면 점수 차가 0.08 이상일 때만 정하고, 같은 그림이면 따지지 않는다', () => {
  const near = { shared: true, torsoR: 1, torsoL: 1 } as const;
  assert.equal(pairOrder('arm', ev({ ...near, scoreR: 0.7 + ORDER_MARGIN, scoreL: 0.7 })), 'ok');
  assert.equal(pairOrder('arm', ev({ ...near, scoreR: 0.7, scoreL: 0.7 + ORDER_MARGIN })), 'swapped');
  assert.equal(pairOrder('arm', ev({ ...near, scoreR: 0.7, scoreL: 0.7 + ORDER_MARGIN - 0.01 })), 'unknown');
  assert.equal(pairOrder('leg', ev({ shared: true, scoreR: 0.9, scoreL: 0.7 })), 'unknown', '이긴 그림이 앞인지 읽지 못했다');
  assert.equal(pairOrder('leg', ev({ shared: true, scoreR: 0.9, scoreL: 0.7, between: 1 })), 'ok');
  assert.equal(pairOrder('leg', ev({ shared: true, scoreR: 0.7, scoreL: 0.9, between: -1 })), 'swapped');
  assert.equal(pairOrder('arm', ev({ same: ORDER_SAME, torsoL: 1 })), 'same');
  assert.equal(pairOrder('arm', ev({ same: ORDER_SAME - 0.01, torsoL: 1 })), 'swapped');
});

const pair = (kind: 'arm' | 'leg', verdict: OrderVerdict): OrderPair => ({ kind, verdict, idR: kind === 'arm' ? 5 : 9, idL: kind === 'arm' ? 6 : 10, evidence: ev() });

test('나9 사전 검수: 바뀌어 보이면 경고, 알 수 없으면 묻기이고, 두 쌍이 다 걸려도 질문은 하나다', () => {
  const gate = (arm: OrderVerdict, leg: OrderVerdict, checks?: Record<string, string>) => {
    const g = anatomyGate([], [], [], checks, { about: 'x', order: [pair('arm', arm), pair('leg', leg)] });
    assert.equal(g.items.length, 1);
    return { g, it: g.items[0] };
  };
  for (const [a, l] of [['ok', 'ok'], ['same', 'same'], ['ok', 'same']] as const) { const { g, it } = gate(a, l); assert.deepEqual([g.verdict, it.look, it.table], ['pass', undefined, '나9']); }
  // 바뀌어 보임: 임시 기준이라 불합격이 아니라 경고. 리깅은 막지 않지만 답이 있어야 합격한다.
  const sw = gate('swapped', 'same');
  assert.deepEqual([sw.g.verdict, sw.it.verdict, sw.it.grade, sw.it.blocking, sw.it.code], ['pass', 'unknown', 'warn', false, 'LIMB_ORDER_REVIEW']);
  assert.equal(sw.it.line!.provisional, true);
  // 두 팔이 다 앞인 맞는 자세도 막지 않는다. 말없이 통과시키지도 않는다.
  const both = gate('both_front', 'ok');
  assert.deepEqual([both.g.verdict, both.it.verdict, both.it.grade, both.it.code], ['pass', 'unknown', 'warn', 'LIMB_ORDER_UNSURE']);
  // 알 수 없으면 멈추고 묻는다.
  const un = gate('swapped', 'unknown');
  assert.deepEqual([un.g.verdict, un.it.grade, un.it.blocking], ['unknown', 'ask', true]);
  assert.match(un.it.ask!, /5번 arm_R.*9번 leg_R/s);
  // 답.
  const key = gateLookId('나9', limbsWhere([pair('arm', 'ok'), pair('leg', 'ok')]), 'x');
  assert.equal(un.it.look, key);
  assert.equal(gate('swapped', 'unknown', { [key]: 'ok' }).g.verdict, 'pass');
  const no = gate('swapped', 'unknown', { [key]: 'problem' });
  assert.deepEqual([no.g.verdict, no.it.code], ['fail', 'LIMB_SWAPPED']);
  assert.match(no.it.why, /"5": "arm_L", "6": "arm_R"/);
  // 이름을 서로 바꾸면 옛 답은 쓰이지 않는다. 그림이 바뀌어도 마찬가지다.
  assert.notEqual(gateLookId('나9', limbsWhere([{ idR: 6, idL: 5 }, { idR: 9, idL: 10 }]), 'x'), key);
  assert.notEqual(gateLookId('나9', limbsWhere([pair('arm', 'ok'), pair('leg', 'ok')]), 'y'), key);
});

test('나9 기준값은 모두 임시 기준이고, 문제 코드마다 설명이 있다', () => {
  for (const l of [GATE_LIMITS.orderMargin, GATE_LIMITS.orderScore, GATE_LIMITS.orderShared, GATE_LIMITS.orderSame]) assert.ok(isProvisional(l), l.about);
  for (const c of ['LIMB_ORDER_REVIEW', 'LIMB_ORDER_UNSURE', 'LIMB_SWAPPED']) assert.ok(explain(c)?.fix, c);
});

test('나9 같은 그림: 시트를 어떤 크기로 줄여도 같은 두 팔다리는 같은 그림이고, 소매 끝 색이나 줄무늬가 다른 팔은 아니다', () => {
  const limbs = (opts: PuppetOptions, size: number) => {
    const { parts } = splitSheet(puppetAt(opts, size).sheet), names = readParts(parts).names.parts;
    return (n: string) => parts.find(p => p.id === names.find(q => q.name === n)!.id)!;
  };
  // 전에는 700px 시트에서 같은 두 다리가 0.91이라 "앞뒤를 알 수 없음"으로 멈췄고, 1024px에서는 1이라 지나갔다.
  for (const size of [600, 700, 1024, 1400]) {
    const at = limbs({ marks: true }, size), R = at('arm_R'), L = at('arm_L');
    for (const kind of ['arm', 'leg']) { const v = sameImage(at(`${kind}_R`), at(`${kind}_L`)); assert.ok(v >= ORDER_SAME, `${size} ${kind}: ${v.toFixed(3)}`); }
    // 넓이의 8%에 다른 색 띠를 두른 팔. 어느 쪽을 먼저 넣어도 다른 그림이다.
    const cuff = { ...L, image: { ...L.image, data: L.image.data.slice() } };
    for (let p = L.mask.length - 1, left = L.area * 0.08; left > 0; p--) if (L.mask[p]) { cuff.image.data.set([200, 60, 50], p * 4); left--; }
    for (const v of [sameImage(R, cuff), sameImage(cuff, R)]) assert.ok(v < ORDER_SAME, `${size} 띠: ${v.toFixed(3)}`);
    const turned = limbs({ marks: true, mirror: ['arm_L'] }, size), t = sameImage(turned('arm_R'), turned('arm_L'));
    assert.ok(t < ORDER_SAME, `${size} 줄무늬가 반대쪽인 팔: ${t.toFixed(3)}`);
  }
});

test('나9 같은 그림: 1~2px 줄무늬가 한쪽에만 있거나 가로와 세로로 다르면 같은 그림이 아니고, 줄무늬까지 같으면 같은 그림이다', () => {
  for (const size of [600, 1024]) {
    const { parts } = splitSheet(puppetAt({}, size).sheet), names = readParts(parts).names.parts, at = (n: string) => parts.find(p => p.id === names.find(q => q.name === n)!.id)!;
    for (const kind of ['arm', 'leg']) {
      const R = at(`${kind}_R`), L = at(`${kind}_L`);
      /** 굵기 w의 줄을 every 칸마다 긋는다. */
      const striped = (p: typeof R, dir: 'h' | 'v', w: number, every: number): typeof R => {
        const data = p.image.data.slice();
        for (let y = 0; y < p.box.h; y++) for (let x = 0; x < p.box.w; x++) if (p.mask[y * p.box.w + x] && (dir === 'h' ? y : x) % every < w) data.set([250, 250, 250], (y * p.box.w + x) * 4);
        return { ...p, image: { ...p.image, data } };
      };
      for (const [w, every] of [[1, 2], [1, 4], [1, 6], [2, 4], [2, 6]]) {
        const say = `${size} ${kind} ${w}px/${every}px`;
        for (const dir of ['h', 'v'] as const) {
          const onR = sameImage(striped(R, dir, w, every), L), onL = sameImage(R, striped(L, dir, w, every));
          assert.ok(onR < ORDER_SAME, `${say} ${dir} R에만: ${onR.toFixed(3)}`); assert.ok(onL < ORDER_SAME, `${say} ${dir} L에만: ${onL.toFixed(3)}`);
          assert.ok(sameImage(striped(R, dir, w, every), striped(R, dir, w, every)) >= ORDER_SAME, `${say} ${dir} 둘 다`);
        }
        const cross = [sameImage(striped(R, 'h', w, every), striped(L, 'v', w, every)), sameImage(striped(R, 'v', w, every), striped(L, 'h', w, every))];
        assert.ok(Math.max(...cross) < ORDER_SAME, `${say} 가로와 세로: ${cross.map(v => v.toFixed(3)).join()}`);
      }
    }
  }
});

/** 가짜 시트와 기준 그림으로 두 쌍의 앞뒤를 잰다. */
const measure = (opts: PuppetOptions, ref: PuppetRefOptions = {}): Record<string, OrderVerdict> => {
  const split = splitSheet(drawPuppetSheet(opts)), { names, feats } = readParts(split.parts, {});
  const a = analyze(names.parts.map(n => ({ piece: split.parts.find(p => p.id === n.id)!, named: n, feats: feats.find(f => f.id === n.id)! })));
  const ctx = placeWithReference(a, prepareRef(drawPuppetReference(opts, ref)), {}).ctx!;
  return Object.fromEntries(limbOrder(a, ctx).map(p => { if (process.env.MADIRIG_DEBUG) console.log(p); return [p.kind, p.verdict]; }));
};

test('나9 그림: 바른 시트는 맞고, 두 팔의 그림이 서로 바뀐 시트는 바뀐 것으로 잡는다', () => {
  assert.deepEqual(measure({ redFarArm: true }), { arm: 'ok', leg: 'same' });
  assert.deepEqual(measure({ redFarArm: true, swapArms: true }), { arm: 'swapped', leg: 'same' });
});

test('나9 그림: 기준 그림에서 두 팔이 모두 앞에 있는 맞는 자세는 바뀌었다고 하지 않는다', () => {
  assert.equal(measure({ redFarArm: true }, { farArmInFront: true }).arm, 'both_front');
});

test('나9 끝까지: 두 팔이 바뀐 시트라고 답하면 리깅하지 않고, 그림이 아니라 이름을 바꾸라고 한다', async () => {
  const r = await run({ redFarArm: true, swapArms: true }, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '나9:limbs': 'problem' });
  assert.equal(r.code, 4);
  assert.deepEqual(r.out.anatomy?.map(i => i.code), ['LIMB_SWAPPED']);
  const rep = r.report as unknown as { fix_guide: unknown; next: string[] };
  assert.equal(rep.fix_guide, null, '그림을 다시 받을 일이 아니다');
  assert.match(rep.next[0], /이름을 맞바꿔/);
  await assert.rejects(access(join(r.dir, 'candidates')));
});

test('나9 질문: 온몸의 색은 같은데 속의 무늬만 다르게 재진 쌍은, 같은 그림이면 ok라고 답하라고 적는다', () => {
  const ask = (alike?: boolean): string => anatomyGate([], [], [], undefined, { about: 'x', order: [{ ...pair('leg', 'unknown'), evidence: ev({ same: 0.8, ...(alike ? { alike } : {}) }) }] }).items[0].ask!;
  assert.match(ask(true), /같은 그림이면.*ok/); assert.doesNotMatch(ask(), /같은 그림이면/);
});
