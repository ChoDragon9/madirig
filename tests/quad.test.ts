// 네발 동물(옆모습) 동작 검사 네1~네16: 검사마다 일부러 틀린 자료는 잡고 맞는 자료는 통과시키는지. 걸음은 여기서 계산으로 만든다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli/main.js';
import { CheckLine, Verdict, judge, lookId } from '../src/core/verdict.js';
import { LEGS, LegName, Point, QuadLeg, QuadMotion, Species, isFore, validateQuad } from '../src/quad/format.js';
import { QUAD_IDS, QUAD_LIMITS } from '../src/quad/rules.js';
import { apart, checkQuad, jointAngle, swapsIn } from '../src/quad/check.js';
import { contactsOf, strides } from '../src/quad/timing.js';

type Phases = Record<LegName, number>;
interface Opt { species?: Species; gait?: string; P?: number; at?: Phases; duty?: number | Partial<Phases>; cycles?: number; loop?: boolean; guess?: boolean; left?: boolean }
const ph = (near_hind: number, near_fore: number, far_hind: number, far_fore: number): Phases => ({ near_hind, near_fore, far_hind, far_fore });
const WALK = ph(0, 0.25, 0.5, 0.75), TROT = ph(0, 0.5, 0.5, 0), PACE = ph(0, 0, 0.5, 0.5), CANTER = ph(0, 0.25, 0.25, 0.5), GALLOP = ph(0, 0.35, 0.125, 0.475);
const rad = Math.PI / 180, H = 100, REACH = 24, HIP: Record<'fore' | 'hind', Point> = { fore: [30, -56], hind: [-30, -52] };
const add = (p: Point, len: number, deg: number): Point => [p[0] + len * Math.sin(deg * rad), p[1] + len * Math.cos(deg * rad)];
const turn = (p: Point, o: Point, a: number): Point => [o[0] + (p[0] - o[0]) * Math.cos(a) - (p[1] - o[1]) * Math.sin(a), o[1] + (p[0] - o[0]) * Math.sin(a) + (p[1] - o[1]) * Math.cos(a)];
/** 고정된 위 관절에서 발까지 닿게 다리를 접는다. 뒷다리의 무릎과 비절은 늘 같은 만큼 굽는다. bent[i]는 i번째 관절이 앞(1)이나 뒤(-1)로 꺾이는 몫. */
function legTo(hip: Point, foot: Point, lens: [number, number, number], bent: [number, number]): Point[] {
  const shape = (t: number): Point[] => { const a = add(hip, lens[0], 0), b = add(a, lens[1], -bent[0] * t), c = add(b, lens[2], -bent[0] * t - bent[1] * t); return [hip, a, b, c]; };
  const want = Math.hypot(foot[0] - hip[0], foot[1] - hip[1]); let lo = 0, hi = 120;
  for (let i = 0; i < 60; i++) { const t = (lo + hi) / 2, c = shape(t)[3]; if (Math.hypot(c[0] - hip[0], c[1] - hip[1]) > want) lo = t; else hi = t; }
  const s = shape(lo), a = Math.atan2(foot[1] - hip[1], foot[0] - hip[0]) - Math.atan2(s[3][1] - hip[1], s[3][0] - hip[0]);
  return s.map(p => turn(p, hip, a));
}
/** 걸음 하나를 만든다. 디딘 발은 몸이 나아가는 만큼 뒤로 가고, 든 발은 떠서 앞으로 간다. */
function motion(o: Opt = {}): QuadMotion {
  const { species = 'dog', gait = 'walk', P = 24, at = WALK, duty = 0.625, cycles = 1, loop = true, guess = false, left = false } = o, N = P * cycles;
  const base = typeof duty === 'number' ? duty : 0.625, step = REACH / (base * P);
  const legs = Object.fromEntries(LEGS.map(l => {
    const d = typeof duty === 'number' ? duty : duty[l] ?? base, kind = isFore(l) ? 'fore' : 'hind', hip = HIP[kind], long = d * P * step, foot: Point[] = [], contact: boolean[] = [], js: Point[][] = [];
    for (let f = 0; f < N; f++) {
      const u = (((f - Math.round(at[l] * P)) % P) + P) % P, on = u < d * P - 1e-9, last = Math.ceil(d * P - 1e-9) - 1, w = (u - last) / (P - last);
      const x = on ? long / 2 - u * step : (long / 2 - last * step) + last * step * (1 - Math.cos(Math.PI * w)) / 2, y = on ? 0 : -3 - 6 * Math.sin(Math.PI * w), p: Point = [hip[0] + x, y];
      foot.push(p); contact.push(on);
      js.push(isFore(l) ? legTo(hip, p, [23, 22, 16], [-1, 0]) : legTo(hip, p, [22, 22, 18], [1, -1]));
    }
    const col = (i: number): Point[] => js.map(q => q[i]), near = l.startsWith('near');
    const joints = isFore(l) ? { scapula: js.map((): Point => [hip[0] - 12, hip[1] - 20]), shoulder: col(0), elbow: col(1), carpus: col(2) } : { pelvis: js.map((): Point => [hip[0] + 14, hip[1] - 12]), hip: col(0), knee: col(1), hock: col(2) };
    return [l, { joints, foot, ...(guess ? {} : { contact }), parts: [`${l}_up`, `${l}_mid`, `${l}_foot`], layer: near ? 'front' : 'behind' } as QuadLeg];
  })) as Record<LegName, QuadLeg>;
  const line = (x: number, y: number): Point[] => Array.from({ length: N }, () => [x, y]);
  const m: QuadMotion = { format: 'madirig-quad-1', name: '시험', species, gait, fps: 24, frames: N, loop, facing: 'right', ground: 0, body_height: H, legs, speed: step * 24, metres: { speed: 1.0, hip_height: 0.5 }, head: line(50, -90).map((p, i) => [p[0], p[1] - 2 * Math.sin(4 * Math.PI * i / P)]), back: { withers: line(30, -76), mid: line(0, -74), croup: line(-30, -72) } };
  return left ? mirror(m) : m;
}
function mirror(m: QuadMotion): QuadMotion {
  const s = JSON.stringify(m), q = JSON.parse(s) as QuadMotion, flip = (t?: Point[]): void => t?.forEach(p => { p[0] = -p[0]; });
  q.facing = 'left'; flip(q.head); for (const t of Object.values(q.back!)) flip(t); for (const l of LEGS) { flip(q.legs[l]!.foot); for (const t of Object.values(q.legs[l]!.joints)) flip(t); }
  return q;
}
const lines = (m: QuadMotion, id: string): CheckLine[] => { assert.deepEqual(validateQuad(m), []); return checkQuad(m).lines.filter(l => l.id === id); };
/** 그 검사의 결과: 'pass', 'none'(판정 못 함) 또는 걸린 등급 가운데 가장 무거운 것. */
function got(m: QuadMotion, id: string): string {
  const all = lines(m, id); assert.ok(all.length, `${id} 줄이 없음`);
  for (const g of ['error', 'warn', 'ask']) if (all.some(l => !l.pass && !l.unjudged && l.grade === g)) return g;
  return all.some(l => l.unjudged) ? 'none' : all.every(l => l.grade === 'info') ? 'info' : 'pass';
}
const verdict = (m: QuadMotion): Verdict => judge(checkQuad(m).lines, {}, QUAD_IDS).verdict;
const edit = (m: QuadMotion, f: (m: QuadMotion) => void): QuadMotion => { f(m); return m; };

test('맞는 개의 평보는 걸리는 검사 없이 합격하고, 왼쪽을 보게 뒤집어도 같다', () => {
  for (const m of [motion(), motion({ left: true }), motion({ P: 32 }), motion({ cycles: 2 }), motion({ cycles: 3, loop: false }), motion({ P: 16 })]) {
    assert.deepEqual(checkQuad(m).lines.filter(l => !l.pass).map(l => `${l.id} ${l.text}`), []); assert.equal(verdict(m), 'pass');
  }
});
test('모든 검사가 결과에 줄을 남긴다', () => {
  for (const gait of ['walk', 'trot', 'pace', 'canter', 'gallop', 'bound', 'half_bound', 'backward_walk', 'tolt']) assert.deepEqual([...new Set(checkQuad(motion({ gait })).lines.map(l => l.id))], QUAD_IDS, gait);
});
test('말의 평보는 걸리는 것이 없지만 관절 각도의 자료가 없어 판정 못 함이다', () => {
  const m = motion({ species: 'horse' }); assert.deepEqual(checkQuad(m).lines.filter(l => !l.pass).map(l => l.id), ['네12']); assert.equal(verdict(m), 'unjudged');
});

test('네1 다리: 다리가 모자라거나 한 파츠를 두 다리가 쓰면 오류, 세 발이라고 적으면 묻는다', () => {
  assert.equal(got(motion(), '네1'), 'pass');
  assert.equal(got(edit(motion(), m => { delete m.legs.far_fore; }), '네1'), 'error');
  assert.equal(got(edit(motion(), m => { m.legs.far_fore!.parts = m.legs.near_fore!.parts; }), '네1'), 'error');
  assert.equal(got(edit(motion(), m => { delete m.legs.far_fore; m.three_legged = true; }), '네1'), 'ask');
  assert.equal(got(edit(motion(), m => { delete m.legs.far_fore; delete m.legs.far_hind; m.three_legged = true; }), '네1'), 'error');
});
test('네1 다리: 비절이 없거나, 앞뒤가 바뀌었거나, 두 발이 늘 겹치면 묻고, 통짜 다리라고 적거나 폴짝 뛰면 묻지 않는다', () => {
  const noHock = (): QuadMotion => edit(motion(), m => { delete m.legs.near_hind!.joints.hock; });
  assert.equal(got(noHock(), '네1'), 'ask'); assert.equal(got(edit(noHock(), m => { m.jointless = true; }), '네1'), 'pass');
  assert.equal(got(edit(motion(), m => { m.legs.far_fore!.layer = 'front'; }), '네1'), 'ask');
  assert.equal(got(edit(motion(), m => { delete m.legs.far_fore!.layer; }), '네1'), 'none');
  const over = ph(0, 0.5, 0, 0.5); assert.equal(got(motion({ at: over }), '네1'), 'ask'); assert.equal(got(motion({ at: over, gait: 'bound', duty: 0.3 }), '네1'), 'pass');
});
test('네2 발 딛는 법: 비절까지 땅에 대면 경고, 종류를 모르면 묻고, 발바닥이라고 적으면 통과한다', () => {
  const flat = (species: Species): QuadMotion => edit(motion({ species }), m => { m.legs.near_hind!.joints.hock = m.legs.near_hind!.foot.map(p => [p[0] - 18, p[1]]); });
  assert.equal(got(motion({ species: 'horse' }), '네2'), 'pass'); assert.equal(got(flat('horse'), '네2'), 'warn'); assert.equal(got(flat('dog'), '네2'), 'warn');
  assert.equal(got(edit(flat('dog'), m => { m.stance = 'sole'; }), '네2'), 'pass');
  assert.equal(got(motion({ species: 'other' }), '네2'), 'ask'); assert.equal(got(edit(motion({ species: 'other' }), m => { m.stance = 'toe'; }), '네2'), 'pass');
  assert.equal(got(edit(motion({ species: 'horse' }), m => { m.stance = 'toe'; }), '네2'), 'warn');
});

/** 관절을 위아래 관절을 잇는 선의 반대쪽으로 옮긴다. */
const flipJoint = (m: QuadMotion, l: LegName, a: 'hip' | 'knee' | 'shoulder', j: 'knee' | 'hock' | 'elbow', b: 'hock' | 'foot' | 'carpus', when: (f: number) => boolean = () => true): QuadMotion => edit(m, () => {
  const leg = m.legs[l]!, A = leg.joints[a]!, C = b === 'foot' ? leg.foot : leg.joints[b]!;
  leg.joints[j] = leg.joints[j]!.map((p, f) => { if (!when(f)) return p; const dx = C[f][0] - A[f][0], dy = C[f][1] - A[f][1], t = ((p[0] - A[f][0]) * dx + (p[1] - A[f][1]) * dy) / (dx * dx + dy * dy); return [2 * (A[f][0] + t * dx) - p[0], 2 * (A[f][1] + t * dy) - p[1]]; });
});
test('네3 관절 방향: 비절, 무릎, 팔꿈치가 디딤 내내 반대로 꺾이면 오류, 잠깐이면 경고, 맞게 꺾이면 통과한다', () => {
  assert.equal(got(motion(), '네3'), 'pass');
  for (const left of [false, true]) {
    assert.equal(got(flipJoint(motion({ left }), 'near_hind', 'knee', 'hock', 'foot'), '네3'), 'error');
    assert.equal(got(flipJoint(motion({ left }), 'far_hind', 'hip', 'knee', 'hock'), '네3'), 'error');
    assert.equal(got(flipJoint(motion({ left }), 'near_fore', 'shoulder', 'elbow', 'carpus'), '네3'), 'error');
  }
  assert.equal(got(flipJoint(motion(), 'near_hind', 'knee', 'hock', 'foot', f => f === 6), '네3'), 'warn');
  assert.equal(verdict(flipJoint(motion(), 'near_hind', 'knee', 'hock', 'foot')), 'fail');
});
test('네3 관절 방향: 곧은 선을 조금 넘게 편 비절은 정상이라 막지 않고, 출처 없는 배수로는 오류를 내지 않는다', () => {
  // 비절을 거의 곧게: 무릎과 발 사이의 선에서 앞으로 조금 (약 190도).
  const nearly = (deg: number): QuadMotion => edit(motion(), m => { const g = m.legs.near_hind!; g.joints.hock = g.joints.knee!.map((k, f) => { const c = g.foot[f], h = Math.hypot(c[0] - k[0], c[1] - k[1]) / 2 * Math.tan(deg / 2 * rad), L = Math.hypot(c[0] - k[0], c[1] - k[1]); return [(k[0] + c[0]) / 2 + h * (c[1] - k[1]) / L, (k[1] + c[1]) / 2 - h * (c[0] - k[0]) / L]; }); });
  assert.equal(got(nearly(10), '네3'), 'pass'); assert.equal(got(nearly(30), '네3'), 'error');
  const elbow = jointAngle([0, 0], [1, 10], [0, 20], -1, 'right'); assert.ok(elbow > 180); assert.ok(jointAngle([0, 0], [1, 10], [0, 20], -1, 'left') < 180);
});
test('네3, 네12, 네13: 통짜 다리라고 적으면 판정 못 함이다', () => {
  const m = edit(motion({ species: 'horse' }), q => { q.jointless = true; for (const l of LEGS) q.legs[l]!.joints = {}; });
  for (const id of ['네3', '네12', '네13']) assert.equal(got(m, id), 'none', id);
});

test('네4 평보의 순서: 반대쪽 앞발이 먼저 닿으면 오류, 어느 쪽 뒷발에서 시작해도 맞는 순서는 통과한다', () => {
  for (const at of [WALK, ph(0.5, 0.75, 0, 0.25), ph(0, 0.2, 0.5, 0.7), ph(0.3, 0.55, 0.8, 0.05)]) assert.equal(got(motion({ at }), '네4'), 'pass');
  assert.equal(got(motion({ at: ph(0, 0.75, 0.5, 0.25) }), '네4'), 'error'); assert.equal(got(motion({ species: 'horse', at: ph(0, 0.75, 0.5, 0.25) }), '네4'), 'error');
  assert.equal(got(motion({ species: 'other', at: ph(0, 0.75, 0.5, 0.25) }), '네4'), 'ask');
});
test('네4 평보의 순서: 한 프레임 안의 차이와 절반 가까이 늦는 개는 오류가 아니라 묻고, 뒤로 걷기에는 쓰지 않는다', () => {
  assert.equal(got(motion({ species: 'horse', at: ph(0, 0, 0.5, 0.5) }), '네4'), 'ask'); assert.equal(got(motion({ species: 'horse', at: ph(0, 13 / 24, 0.5, 1 / 24) }), '네4'), 'ask');
  assert.equal(got(motion({ P: 8, at: ph(0, 0.125, 0.5, 0.625) }), '네4'), 'ask');
  const late = ph(0, 0.55, 0.5, 0.05); assert.equal(got(motion({ P: 100, at: late }), '네4'), 'ask'); assert.equal(got(motion({ species: 'horse', P: 100, at: late }), '네4'), 'error');
  assert.equal(got(motion({ gait: 'backward_walk', at: TROT }), '네4'), 'info');
});
test('네5 속보와 측대보의 짝: 말에서 짝이 뒤바뀌면 오류, 개는 경고, 짝이 맞으면 통과한다', () => {
  assert.equal(got(motion({ species: 'horse', gait: 'trot', at: TROT, duty: 0.45 }), '네5'), 'pass'); assert.equal(got(motion({ species: 'horse', gait: 'pace', at: PACE, duty: 0.45 }), '네5'), 'pass');
  assert.equal(got(motion({ species: 'horse', gait: 'trot', at: PACE, duty: 0.45 }), '네5'), 'error'); assert.equal(got(motion({ species: 'horse', gait: 'pace', at: TROT, duty: 0.45 }), '네5'), 'error');
  assert.equal(got(motion({ gait: 'trot', at: PACE, duty: 0.45 }), '네5'), 'warn');
  assert.equal(got(motion({ species: 'horse', gait: 'trot', at: WALK, duty: 0.45 }), '네5'), 'warn');
  assert.equal(got(motion({ species: 'horse', gait: 'trot', P: 8, at: ph(0, 0.375, 0.5, 0.875), duty: 0.5 }), '네5'), 'ask');
});
test('네6 습보: 네 발이 고르게 번갈아 닿으면 오류, 뒷발끼리 앞발끼리 이어서 닿으면 통과, 공중이 없으면 경고', () => {
  const g = (o: Opt): QuadMotion => motion({ gait: 'gallop', at: GALLOP, duty: 0.25, P: 40, ...o });
  for (const species of ['dog', 'cat', 'horse'] as const) assert.equal(got(g({ species }), '네6'), 'pass', species);
  assert.equal(got(g({ at: WALK }), '네6'), 'error'); assert.equal(got(g({ at: WALK, P: 8 }), '네6'), 'error');
  assert.equal(got(g({ at: TROT }), '네6'), 'ask');
  assert.equal(got(g({ duty: 0.7 }), '네6'), 'warn');
  assert.equal(got(g({ at: ph(0, 0.15, 0.3, 0.45) }), '네6'), 'warn');
});
test('네6 습보: 회전형은 말이면 경고, 개와 고양이는 통과하고, 앞발로 시작해도 공중이 두 번이어도 통과한다', () => {
  const g = (species: Species, at: Phases, duty = 0.2): string => got(motion({ species, gait: 'gallop', at, duty, P: 40 }), '네6'), rotary = ph(0, 0.475, 0.125, 0.35);
  assert.equal(g('horse', rotary), 'warn'); assert.equal(g('dog', rotary), 'pass'); assert.equal(g('cat', rotary), 'pass');
  assert.equal(g('dog', ph(0.5, 0, 0.625, 0.125)), 'pass'); assert.equal(g('cat', ph(0, 0.5, 0.1, 0.6), 0.15), 'pass');
});
test('네6 구보: 3박은 통과, 대각선 앞발이 살짝 먼저 닿는 말도 통과, 순서가 다르거나 공중이 없으면 경고', () => {
  const c = (at: Phases, o: Opt = {}): string => got(motion({ species: 'horse', gait: 'canter', at, duty: 0.35, P: 40, ...o }), '네6');
  assert.equal(c(CANTER), 'pass'); assert.equal(c(ph(0.25, 0.5, 0, 0.25)), 'pass'); assert.equal(c(ph(0, 0.225, 0.275, 0.5)), 'pass');
  assert.equal(c(WALK), 'warn'); assert.equal(c(CANTER, { duty: 0.6 }), 'warn');
  const turned = ph(0, 0.5, 0.25, 0.25); assert.equal(c(turned), 'warn'); assert.equal(c(turned, { species: 'dog' }), 'ask');
});
test('네6 폴짝 뛰기: 두 뒷발과 두 앞발을 모으면 통과하고, 고르게 걷는 것을 폴짝 뛰기라고 적으면 경고', () => {
  const b = (gait: string, at: Phases): string => got(motion({ gait, at, duty: 0.3 }), '네6');
  assert.equal(b('bound', ph(0, 0.5, 0, 0.5)), 'pass'); assert.equal(b('half_bound', ph(0, 0.4, 0, 0.55)), 'pass'); assert.equal(b('bound', ph(0, 0.4, 0, 0.55)), 'warn'); assert.equal(b('bound', WALK), 'warn');
});
test('네7 좌우 번갈아: 오른쪽 뒷발이 35%에 닿는 평보는 경고, 50%는 통과, 구보에는 쓰지 않는다', () => {
  assert.equal(got(motion(), '네7'), 'pass'); assert.equal(got(motion({ P: 40, at: ph(0, 0.2, 0.35, 0.7) }), '네7'), 'warn');
  assert.equal(got(motion({ P: 8, at: ph(0, 0.25, 0.375, 0.75) }), '네7'), 'ask'); assert.equal(got(motion({ gait: 'canter', at: CANTER, duty: 0.35 }), '네7'), 'info');
});
test('네8 디딤 비율: 평보가 40%면 오류, 54%면 경고, 58%와 80%는 알림, 62%는 통과, 느린 속보는 막지 않는다', () => {
  const d = (duty: number, P = 100): string => got(motion({ duty, P }), '네8');
  assert.equal(d(0.4), 'error'); assert.equal(d(0.54), 'warn'); assert.equal(d(0.58), 'info'); assert.equal(d(0.8), 'info'); assert.equal(d(0.62), 'pass');
  assert.equal(d(0.5, 8), 'warn', '오차를 빼면 50%보다 클 수도 있는 짧은 걷기는 오류가 아니다');
  assert.equal(got(motion({ gait: 'trot', at: TROT, duty: 0.68, P: 100 }), '네8'), 'info');
});
test('네9 땅에 있는 발: 평보에서 네 발이 다 뜨면 오류, 하나만 닿으면 경고, 두세 발이면 통과, 습보에는 쓰지 않는다', () => {
  assert.equal(got(motion(), '네9'), 'pass'); assert.equal(got(motion({ duty: 0.2 }), '네9'), 'error');
  assert.equal(got(motion({ duty: 0.4 }), '네9'), 'warn'); assert.equal(got(motion({ gait: 'gallop', at: GALLOP, duty: 0.25 }), '네9'), 'info');
});
test('네10 발 미끄러짐: 뒷발만 15% 더 밀리면 경고, 1% 안이면 통과, 빠르기가 없으면 판정 못 함', () => {
  const slip = (l: LegName, k: number, left = false): QuadMotion => edit(motion({ left }), m => { m.legs[l]!.foot = m.legs[l]!.foot.map(p => [p[0] * k, p[1]]); });
  assert.equal(got(slip('far_hind', 1.15), '네10'), 'warn'); assert.match(lines(slip('far_hind', 1.15), '네10')[0].where!, /먼 쪽 뒷다리/); assert.equal(got(slip('near_fore', 0.9), '네10'), 'warn'); assert.equal(got(slip('near_hind', 1.15, true), '네10'), 'warn');
  assert.equal(got(slip('near_hind', 1.008), '네10'), 'pass'); assert.equal(got(edit(motion(), m => { delete m.speed; }), '네10'), 'none');
  assert.equal(got(motion({ gait: 'backward_walk', at: TROT }), '네10'), 'warn', '뒤로 걷는데 발이 앞으로 걷듯 뒤로 가면 미끄러진다');
});
test('네11 빠르기: 말의 초속 5m 평보는 경고, 2.5m는 알림, 1.6m는 통과, 실제 크기가 없으면 판정 못 함', () => {
  const v = (speed: number): string => got(edit(motion({ species: 'horse' }), m => { m.metres = { speed, hip_height: 1.4 }; }), '네11');
  assert.equal(v(5), 'warn'); assert.equal(v(2.5), 'info'); assert.equal(v(1.6), 'pass');
  assert.equal(got(edit(motion(), m => { delete m.metres; }), '네11'), 'none'); assert.equal(got(motion({ gait: 'trot', at: TROT }), '네11'), 'info');
});
test('네12 관절 각도: 개의 비절이 20도까지 접히면 경고, 걷는 범위는 통과, 고양이와 말은 판정 못 함', () => {
  const fold = (species: Species): QuadMotion => edit(motion({ species }), m => { const g = m.legs.near_hind!, k = g.joints.knee![10], h = g.joints.hock![10]; const L = Math.hypot(k[0] - h[0], k[1] - h[1]); g.foot[10] = turn([h[0] + (k[0] - h[0]) / L * 18, h[1] + (k[1] - h[1]) / L * 18], h, 20 * rad); });
  assert.equal(got(motion(), '네12'), 'pass'); const l = lines(fold('dog'), '네12')[0]; assert.equal(l.grade, 'warn'); assert.equal(l.pass, false); assert.equal(l.provisional, true); assert.match(l.text, /비절이 20도/);
  assert.equal(got(motion({ species: 'cat' }), '네12'), 'none'); assert.equal(got(motion({ species: 'horse' }), '네12'), 'none');
  assert.equal(got(edit(motion(), m => { delete m.legs.near_hind!.joints.pelvis; }), '네12'), 'none');
});
test('네13 말의 무릎과 비절: 무릎은 굽는데 비절이 펴지거나 그대로면 경고, 함께 굽으면 통과, 개에는 쓰지 않는다', () => {
  const away = (species: Species): QuadMotion => edit(motion({ species }), m => { const g = m.legs.near_hind!; g.foot = g.foot.map((_, f) => { const k = g.joints.knee![f], h = g.joints.hock![f], a = jointAngle(g.joints.hip![f], k, h, 1, 'right'), L = Math.hypot(k[0] - h[0], k[1] - h[1]), want = 290 - a; return turn([h[0] + (k[0] - h[0]) / L * 18, h[1] + (k[1] - h[1]) / L * 18], h, want * rad); }); });
  assert.equal(got(motion({ species: 'horse' }), '네13'), 'pass'); assert.equal(got(away('horse'), '네13'), 'warn'); assert.equal(got(away('dog'), '네13'), 'info');
  assert.equal(apart([160, 120, 160], [100, 140, 100]), 40); assert.equal(apart([160, 120], [150, 130]), 0); assert.equal(apart([160, 120], [150, 150]), 40);
});
/** 말의 앞쪽 뒷다리에서 한 관절이 다른 관절이 움직인 만큼의 share만 움직이게 한다. 각도만 바꾸고 뼈 길이는 그대로다. */
const lazy = (still: 'knee' | 'hock', share: number): QuadMotion => edit(motion({ species: 'horse' }), m => {
  const g = m.legs.near_hind!, hip = g.joints.hip!, ks: Point[] = [], hs: Point[] = [], fs: Point[] = [];
  for (let f = 0; f < m.frames; f++) { const t = 25 + 15 * (1 - Math.cos(2 * Math.PI * f / m.frames)), a = still === 'knee' ? 40 + (t - 40) * share : t, b = still === 'hock' ? 40 + (t - 40) * share : t, k = add(hip[f], 22, 0), h = add(k, 22, -a); ks.push(k); hs.push(h); fs.push(add(h, 18, -a + b)); }
  g.joints.knee = ks; g.joints.hock = hs; g.foot = fs;
});
test('네13 말의 무릎과 비절: 하나가 거의 움직이지 않는데 다른 하나만 굽으면 경고, 덜 움직여도 함께 굽으면 통과한다', () => {
  for (const still of ['knee', 'hock'] as const) {
    assert.equal(got(lazy(still, 0), '네13'), 'warn', `${still} 그대로`); assert.equal(got(lazy(still, 0.03), '네13'), 'warn', `${still} 1도쯤`);
    assert.equal(got(lazy(still, 0.15), '네13'), 'warn', still); assert.equal(got(lazy(still, 0.46), '네13'), 'pass', still); assert.equal(got(lazy(still, 1), '네13'), 'pass', still);
  }
  const l = lines(lazy('knee', 0.03), '네13')[0]; assert.equal(l.provisional, true); assert.equal(l.grade, 'warn');
  assert.equal(apart([0, 100], [0, 19]), 100); assert.equal(apart([0, 100], [0, 21]), 0);
});
test('네14 머리와 등: 크게 휘어도 숫자만 알리고, 자리가 없으면 재지 못했다고 적되 막지 않는다', () => {
  const m = edit(motion(), q => { q.back!.mid = q.back!.mid.map((p, i) => [p[0], p[1] - (i % 2) * 15]); }), l = lines(m, '네14')[0];
  assert.equal(l.grade, 'info'); assert.equal(l.pass, true); assert.match(l.text, /머리가 위아래로 .*%.*등이 \d+\.\d도/); assert.equal(verdict(m), 'pass');
  const none = edit(motion(), q => { delete q.head; delete q.back; }); assert.ok(lines(none, '네14')[0].unjudged); assert.equal(verdict(none), 'pass');
});

test('네15 접지: 적어 준 접지 프레임이 먼저이고, 없으면 키의 0.76% 안에서만 닿은 것으로 본다', () => {
  const lift = (h: number): QuadMotion => edit(motion({ guess: true }), m => { m.legs.near_hind!.foot = m.legs.near_hind!.foot.map(p => [p[0], p[1] - h]); });
  assert.ok(contactsOf(lift(0.75)).on.near_hind!.some(Boolean)); assert.ok(!contactsOf(lift(0.77)).on.near_hind!.some(Boolean));
  assert.equal(got(motion(), '네15'), 'pass'); assert.equal(got(motion({ guess: true }), '네15'), 'pass'); assert.equal(lines(motion({ guess: true }), '네15')[0].provisional, true);
  assert.equal(got(lift(3), '네15'), 'ask'); assert.equal(got(edit(motion({ guess: true }), m => { m.ground = -5; }), '네15'), 'ask');
  assert.equal(got(edit(motion(), m => { for (const l of LEGS) m.legs[l]!.foot = m.legs[l]!.foot.map(p => [p[0], p[1] - 3]); }), '네4'), 'pass', '떠 있어도 적어 준 접지를 쓴다');
  assert.equal(checkQuad(motion()).contacts, 'declared'); assert.equal(checkQuad(motion({ guess: true })).contacts, 'estimated'); assert.equal(checkQuad(edit(motion(), m => { delete m.legs.near_fore!.contact; })).contacts, 'mixed');
});
test('네15 접지: 닿은 때를 어림하면 오류나 경고였을 것도 묻기까지만 내고, 맞는 걸음은 그대로 통과한다', () => {
  const bad: Array<[string, Opt]> = [['네4', { at: ph(0, 0.75, 0.5, 0.25) }], ['네5', { species: 'horse', gait: 'trot', at: PACE, duty: 0.45 }], ['네6', { gait: 'gallop', at: WALK, duty: 0.25 }], ['네7', { P: 40, at: ph(0, 0.2, 0.35, 0.7) }], ['네8', { duty: 0.4 }], ['네9', { duty: 0.2 }]];
  for (const [id, o] of bad) { assert.match(got(motion(o), id), /error|warn/, id); assert.equal(got(motion({ ...o, guess: true }), id), 'ask', id); }
  assert.equal(got(edit(motion({ guess: true }), m => { m.speed! *= 1.2; }), '네10'), 'ask');
  assert.equal(got(flipJoint(motion({ guess: true }), 'near_hind', 'knee', 'hock', 'foot'), '네3'), 'ask');
  assert.equal(verdict(motion({ guess: true })), 'pass');
});
test('네16 앞쪽과 먼 쪽: 도중에 두 다리가 바뀌면 묻고, 엇갈려 걷는 맞는 걸음은 프레임이 적어도 통과한다', () => {
  const swap = (a: LegName, b: LegName, from: number, to: number, o: Opt = {}): QuadMotion => edit(motion(o), m => { for (let f = from; f < to; f++) [m.legs[a]!.foot[f], m.legs[b]!.foot[f]] = [m.legs[b]!.foot[f], m.legs[a]!.foot[f]]; });
  for (const [a, b, word] of [['near_fore', 'far_fore', '앞다리'], ['near_hind', 'far_hind', '뒷다리']] as const) for (const to of [11, 24]) {
    const bad = lines(swap(a, b, 10, to), '네16').filter(l => !l.pass); assert.equal(bad.length, 1); assert.equal(bad[0].grade, 'ask'); assert.equal(bad[0].provisional, true); assert.match(bad[0].where!, new RegExp(`^${word} 10`));
  }
  const wrong: string[] = [];
  for (const P of [8, 10, 12, 16, 24, 40]) for (const [gait, at, duty] of [['walk', WALK, 0.625], ['walk', ph(0, 0.2, 0.5, 0.7), 0.7], ['trot', TROT, 0.45], ['pace', PACE, 0.45], ['canter', CANTER, 0.35], ['gallop', GALLOP, 0.25]] as const) if (got(motion({ gait, at, duty, P }), '네16') !== 'pass') wrong.push(`${gait} ${P}프레임`);
  assert.deepEqual(wrong, []);
});
test('네16 앞쪽과 먼 쪽: 처음 두 프레임과 거의 움직이지 않는 발은 판정하지 않는다', () => {
  const still: Point[] = Array.from({ length: 6 }, () => [0, 0]), near: Point[] = Array.from({ length: 6 }, (_, i) => [10 + i * 0.1, 0]); assert.equal(swapsIn(still, near, 0.76).judged, 0);
  const a: Point[] = [[0, 0], [30, 0], [2, 0]], b: Point[] = [[30, 0], [0, 0], [32, 0]]; assert.ok(swapsIn(a, b, 0.76).hits.every(h => h.frame >= 2));
  const stood = edit(motion(), m => { for (const l of LEGS) { const p = m.legs[l]!.foot[0]; m.legs[l]!.foot = m.legs[l]!.foot.map((_, i) => [p[0] + (i % 2) * 0.01, p[1]]); } }); assert.equal(got(stood, '네16'), 'none');
});

test('모르는 걸음 이름은 넘겨짚지 않고 묻고, 박자를 정하지 못하면 판정 못 함이다', () => {
  const m = motion({ gait: 'tolt' }); assert.equal(got(m, '네4'), 'ask'); for (const id of ['네5', '네6', '네7', '네8', '네9', '네11']) assert.equal(got(m, id), 'none', id);
  assert.equal(got(motion({ loop: false }), '네4'), 'none'); assert.equal(got(edit(motion(), q => { delete q.legs.far_fore; }), '네4'), 'none'); assert.equal(got(edit(motion(), q => { delete q.legs.far_fore; }), '네9'), 'none');
  assert.equal(got(edit(motion(), q => { q.legs.far_fore!.contact = q.legs.far_fore!.contact!.map(() => true); }), '네4'), 'none');
  const t = strides(motion({ cycles: 2 }), contactsOf(motion({ cycles: 2 }))); assert.ok(typeof t !== 'string'); assert.equal(t.length, 2); assert.equal(t[1].period, 24); assert.equal(t[1].at.far_hind, 12);
});
test('출처 없는 기준에 걸린 줄은 오류가 되지 않는다', () => {
  const lims = QUAD_LIMITS as Record<string, { source?: string }>; for (const k of ['touch', 'backSd', 'canterWidth', 'dutyWarn', 'apart', 'still', 'swap']) assert.equal(lims[k].source, undefined, k);
  for (const o of [{ at: TROT }, { duty: 0.2 }, { gait: 'gallop' }, { gait: 'trot', species: 'horse' as const, at: PACE }, { gait: 'canter' }, { guess: true, duty: 0.3 }]) for (const l of checkQuad(motion(o)).lines) assert.ok(!(l.provisional && l.grade === 'error' && !l.pass), `${l.id} ${l.text}`);
});

/** 그 검사에서 답을 기다리는 줄. */
const open = (m: QuadMotion, id: string, answers: Record<string, string> = {}): CheckLine[] => judge(checkQuad(m).lines, answers, QUAD_IDS).open.filter(l => l.id === id);
const all = (m: QuadMotion, id: string): string => open(m, id).map(l => `${l.where ?? ''} ${l.text}`).join(' | ');
test('걸린 것 모두 보이기: 한 검사에 걸린 것이 여럿이면 저마다 답해야 풀리고, 하나에만 답하면 남는다', () => {
  const slip = edit(motion(), m => { for (const [l, k] of [['far_hind', 1.15], ['near_fore', 1.3]] as const) m.legs[l]!.foot = m.legs[l]!.foot.map(p => [p[0] * k, p[1]]); });
  const two = open(slip, '네10'); assert.equal(two.length, 2); assert.equal(new Set(two.map(lookId)).size, 2);
  assert.match(all(slip, '네10'), /먼 쪽 뒷다리/); assert.match(all(slip, '네10'), /앞쪽 앞다리/);
  const one = open(slip, '네10', { [lookId(two[0])]: 'ok' }); assert.deepEqual(one.map(lookId), [lookId(two[1])]);
  const both = Object.fromEntries(two.map(l => [lookId(l), 'ok'])); assert.equal(open(slip, '네10', both).length, 0);
  assert.equal(judge(checkQuad(slip).lines, { ...both, [lookId(two[1])]: 'problem' }, QUAD_IDS).verdict, 'fail');
});
test('걸린 것 모두 보이기: 네1, 네2, 네3, 네12, 네13은 다리와 관절마다 따로 보인다', () => {
  const n1 = edit(motion(), m => { m.legs.far_fore!.layer = 'front'; delete m.legs.near_hind!.joints.hock; }); assert.equal(open(n1, '네1').length, 2);
  const n2 = edit(motion(), m => { for (const l of ['near_hind', 'far_hind'] as const) m.legs[l]!.joints.hock = m.legs[l]!.foot.map(p => [p[0] - 18, p[1]]); }); assert.match(all(n2, '네2'), /앞쪽 뒷다리/); assert.match(all(n2, '네2'), /먼 쪽 뒷다리/); assert.equal(open(n2, '네2').length, 2);
  const n3 = flipJoint(flipJoint(motion(), 'near_hind', 'knee', 'hock', 'foot', f => f === 6), 'near_fore', 'shoulder', 'elbow', 'carpus', f => f === 9); assert.match(all(n3, '네3'), /비절/); assert.match(all(n3, '네3'), /팔꿈치/); assert.equal(open(n3, '네3').length, 2);
  const n12 = edit(motion(), m => { for (const l of ['near_fore', 'far_fore'] as const) m.legs[l]!.joints.scapula = m.legs[l]!.joints.shoulder!.map(p => [p[0] + 1, p[1] + 20]); }); assert.match(all(n12, '네12'), /앞쪽 앞다리/); assert.match(all(n12, '네12'), /먼 쪽 앞다리/);
  const n13 = edit(lazy('knee', 0), m => { m.legs.far_hind = { ...m.legs.near_hind!, layer: 'behind', parts: ['x'] }; }); assert.equal(open(n13, '네13').length, 2);
});
test('걸린 것 모두 보이기: 같은 다리의 다른 프레임이 더 걸리면 글에 나오고, 앞서 한 답은 쓰이지 않는다', () => {
  const one = flipJoint(motion(), 'near_hind', 'knee', 'hock', 'foot', f => f === 6), two = flipJoint(motion(), 'near_hind', 'knee', 'hock', 'foot', f => f === 6 || f === 12);
  const ok = Object.fromEntries(open(one, '네3').map(l => [lookId(l), 'ok'])); assert.equal(open(one, '네3', ok).length, 0); assert.match(all(two, '네3'), /6, 12프레임/); assert.equal(open(two, '네3', ok).length, 1);
  const stand = (n: number): QuadMotion => edit(motion(), m => { for (const f of [3, 15].slice(0, n)) for (const l of LEGS) m.legs[l]!.contact![f] = l === 'near_hind'; }); assert.match(all(stand(1), '네9'), /3프레임/); assert.match(all(stand(2), '네9'), /3, 15프레임/);
  const air = edit(stand(2), m => { m.legs.near_hind!.contact![3] = false; }); assert.deepEqual(lines(air, '네9').map(l => l.grade), ['error', 'warn']);
  const swaps = edit(motion({ P: 40 }), m => { const a = m.legs.near_fore!.foot, b = m.legs.far_fore!.foot; for (let f = 4; f < 40; f += 4) [a[f], b[f]] = [b[f], a[f]]; }), hits = swapsIn(swaps.legs.near_fore!.foot, swaps.legs.far_fore!.foot, 0.76).hits.map(h => h.frame);
  assert.ok(hits.length > 5); assert.ok(all(swaps, '네16').includes(String(hits.at(-1))));
});
test('걸린 것 모두 보이기: 걸음마다 다르게 틀리면 저마다 묻고, 똑같이 되풀이되면 걸린 곳을 모두 적어 한 번만 묻는다', () => {
  const lame = motion({ P: 40, cycles: 3, at: ph(0, 0.2, 0.35, 0.7) }), same = open(lame, '네7'); assert.equal(same.length, 1); for (const f of [0, 40, 80]) assert.match(same[0].text, new RegExp(`\\b${f}프레임부터`));
  const mixed = edit(motion({ P: 40, cycles: 2, at: ph(0, 0.2, 0.35, 0.7) }), m => { const c = m.legs.far_hind!.contact!; c[54] = c[55] = false; }); assert.equal(open(mixed, '네7').length, 2);
});
test('걸린 것 모두 보이기: 닿은 때를 어림한 발은 저마다 묻는다', () => {
  const m = edit(motion({ guess: true }), q => { q.legs.near_hind!.foot = q.legs.near_hind!.foot.map(p => [p[0], p[1] - 3]); q.legs.near_fore!.foot = q.legs.near_fore!.foot.map(p => [p[0], p[1] + 2]); q.legs.far_fore!.foot = q.legs.far_fore!.foot.map(p => [p[0], p[1] + 4]); });
  assert.equal(open(m, '네15').length, 3); assert.equal(new Set(open(m, '네15').map(lookId)).size, 3);
});

test('형식 살피기: 맞는 파일은 받고, 잘못된 곳은 모두 어디인지 말한다', () => {
  assert.deepEqual(validateQuad(motion()), []); assert.deepEqual(validateQuad(edit(motion(), m => { delete m.legs.far_fore; delete m.speed; delete m.metres; delete m.head; delete m.back; })), []);
  const bad = (f: (m: any) => void, re: RegExp): void => { const m = motion(); f(m); assert.ok(validateQuad(m).some(e => re.test(e)), `${re}: ${validateQuad(m).join(' / ')}`); };
  for (const x of [null, [], 'x', 3]) assert.equal(validateQuad(x).length, 1);
  bad(m => { m.format = 'x'; }, /madirig-quad-1/); bad(m => { m.specis = 'dog'; }, /혹시 species/); bad(m => { m.species = 'cow'; }, /species에는/); bad(m => { delete m.gait; }, /gait/); bad(m => { m.fps = 0; }, /fps/); bad(m => { m.loop = 1; }, /loop/);
  bad(m => { m.facing = 'up'; }, /facing/); bad(m => { m.ground = null; }, /ground/); bad(m => { m.body_height = -1; }, /body_height/); bad(m => { m.frames = 23; }, /프레임 수/); bad(m => { m.frames = 2.5; }, /정수/); bad(m => { m.stance = 'tiptoe'; }, /stance/);
  bad(m => { m.legs = {}; }, /하나도 없어요/); bad(m => { m.legs.middle = {}; }, /모르는 칸/); bad(m => { m.legs.near_hind.joints.elbow = m.legs.near_hind.joints.knee; }, /legs\.near_hind\.joints에 모르는 칸/);
  bad(m => { m.legs.near_hind.foot[3] = [1, null]; }, /3프레임/); bad(m => { delete m.legs.near_hind.foot; }, /near_hind\.foot/); bad(m => { m.legs.near_hind.contact[2] = 1; }, /contact/); bad(m => { m.legs.near_hind.contact.pop(); }, /contact/);
  bad(m => { m.legs.near_hind.joints.knee[4] = [...m.legs.near_hind.joints.hip[4]]; }, /hip와 knee가 4프레임/); bad(m => { m.legs.near_hind.layer = 'top'; }, /layer/); bad(m => { m.legs.near_hind.parts = []; }, /parts/);
  bad(m => { m.metres = { speed: 1 }; }, /metres\.hip_height/); bad(m => { m.back = { withers: [] }; }, /back\.withers/);
  // 이음매에 첫 프레임을 한 번 더 넣은 파일.
  bad(m => { m.frames++; m.head.push(m.head[0]); for (const k of ['withers', 'mid', 'croup']) m.back[k].push(m.back[k][0]); for (const l of LEGS) { const g = m.legs[l]; g.foot.push(g.foot[0]); g.contact.push(g.contact[0]); for (const j of Object.values(g.joints) as Point[][]) j.push(j[0]); } }, /마지막 프레임이 첫 프레임과/);
});

async function cli(...args: string[]): Promise<{ code: number; json: Record<string, any> }> {
  let text = ''; const w = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((t: unknown, ...a: unknown[]) => { if (typeof t === 'string' && t.startsWith('{')) { text += t; return true; } return (w as (...q: unknown[]) => boolean)(t, ...a); }) as typeof process.stdout.write;
  let code: number; try { code = await main(args); } finally { process.stdout.write = w; }
  return { code, json: JSON.parse(text) as Record<string, any> };
}
test('quad 명령: 합격 0, 불합격 2, 확인 필요 5, 판정 못 함 6, 잘못된 입력 1로 끝나고, 답하면 풀린다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-quad-')), put = async (name: string, x: unknown): Promise<string> => { const f = join(dir, name); await writeFile(f, typeof x === 'string' ? x : JSON.stringify(x)); return f; };
  const ok = await cli('quad', await put('ok.json', motion())); assert.equal(ok.code, 0); assert.equal(ok.json.status, 'ok'); assert.deepEqual([...new Set(ok.json.checks.map((c: CheckLine) => c.id))], QUAD_IDS); assert.ok(ok.json.checks.every((c: { source: string }) => c.source)); assert.match(ok.json.note, /리깅하지 못하고/);
  const bad = await cli('quad', await put('bad.json', motion({ at: ph(0, 0.75, 0.5, 0.25) }))); assert.equal(bad.code, 2); assert.equal(bad.json.verdict, 'fail');
  const m = motion({ P: 100, duty: 0.54 }), look = await put('look.json', m), r = await cli('quad', look); assert.equal(r.code, 5); assert.ok(r.json.look.length); assert.equal(r.json.look[0].id, lookId(checkQuad(m).lines.find(l => l.id === '네8')!));
  const answer = async (a: string): Promise<number> => (await cli('quad', look, '--answers', await put('a.json', { checks: Object.fromEntries(r.json.look.map((l: { id: string }) => [l.id, a])) }))).code; assert.equal(await answer('ok'), 0); assert.equal(await answer('problem'), 2); assert.equal(await answer('unsure'), 5);
  const slid = await put('slid.json', edit(motion(), q => { for (const [l, k] of [['far_hind', 1.15], ['near_fore', 1.3]] as const) q.legs[l]!.foot = q.legs[l]!.foot.map(p => [p[0] * k, p[1]]); })), ids = ((await cli('quad', slid)).json.look as Array<{ id: string }>).map(l => l.id); assert.ok(ids.length >= 2);
  const some = async (list: string[]): Promise<number> => (await cli('quad', slid, '--answers', await put('s.json', { checks: Object.fromEntries(list.map(i => [i, 'ok'])) }))).code; assert.equal(await some(ids.slice(0, 1)), 5, '하나에만 답하면 합격이 아니다'); assert.equal(await some(ids), 0);
  const un = await cli('quad', await put('un.json', motion({ species: 'cat' }))); assert.equal(un.code, 6); assert.ok(un.json.checks.some((c: CheckLine) => /^판정 못 함/.test(c.text)));
  const broken = await cli('quad', await put('broken.json', { format: 'x' })); assert.equal(broken.code, 1); assert.ok(broken.json.problems.length > 3);
  for (const a of [['quad'], ['quad', join(dir, 'none.json')], ['quad', await put('text.json', '{')], ['quad', look, look], ['quad', look, '--answer', 'x'], ['quad', look, '--answers']]) assert.equal((await cli(...a)).code, 1, a.join(' '));
});

test('걸린 것 모두 보이기: 걸음마다 값만 조금씩 다른 미끄러짐은 다리마다 한 번 묻고, 곳마다의 값을 적는다', () => {
  const slip = edit(motion({ cycles: 4 }), m => { for (const l of LEGS) m.legs[l]!.foot = m.legs[l]!.foot.map((p, f) => [p[0] * (1.09 + 0.02 * Math.floor(f / 24)), p[1]]); }), got10 = open(slip, '네10');
  assert.equal(got10.length, 4, got10.map(l => l.text).join('\n')); for (const l of got10) assert.match(l.text, /걸린 곳 \d+: .*%.* \/ .*%/);
  const ok = Object.fromEntries(got10.map(l => [lookId(l), 'ok'])), worse = edit(slip, m => { m.legs.near_hind!.foot = m.legs.near_hind!.foot.map((p, f) => (f < 24 ? [p[0] * 1.01, p[1]] : p)); });
  assert.equal(open(worse, '네10', ok).length, 1, '글에 적힌 가장 나쁜 값이 그대로여도 다른 걸음이 달라지면 다시 묻는다');
});
test('걸린 것 모두 보이기: 적힌 가장 나쁜 값이 그대로여도 다른 걸린 프레임이 더 나빠지면 다시 묻는다', () => {
  const bend = (deg6: number, deg12: number): QuadMotion => edit(motion(), m => { const g = m.legs.near_hind!; for (const [f, d] of [[6, deg6], [12, deg12]] as const) { const h = g.joints.knee![f], c = g.joints.hock![f], old = g.foot[f], len = Math.hypot(old[0] - c[0], old[1] - c[1]), dir = Math.atan2(c[0] - h[0], c[1] - h[1]); g.foot[f] = [c[0] + len * Math.sin(dir - d * rad), c[1] + len * Math.cos(dir - d * rad)]; } });
  const a = bend(60, 30), b = bend(60, 55), first = open(a, '네3'); assert.ok(first.length, '비절이 뒤로 꺾여야 한다'); const ok = Object.fromEntries(first.map(l => [lookId(l), 'ok']));
  assert.equal(open(a, '네3', ok).length, 0); assert.equal(open(b, '네3', ok).length, first.length);
  const sink = (second: number): QuadMotion => edit(motion({ guess: true }), m => { m.legs.near_hind!.foot[3] = [m.legs.near_hind!.foot[3][0], 20]; m.legs.near_hind!.foot[6] = [m.legs.near_hind!.foot[6][0], second]; }), s = open(sink(2), '네15'); assert.ok(s.length);
  assert.equal(open(sink(19), '네15', Object.fromEntries(s.map(l => [lookId(l), 'ok']))).length, s.length);
});
test('네3 안내 글: 뒤를 가리켜야 한다고 바른 조사를 쓴다', () => {
  const t = all(flipJoint(motion(), 'near_fore', 'shoulder', 'elbow', 'carpus', f => f === 9), '네3'); assert.match(t, /뒤를 가리켜야/); assert.doesNotMatch(t, /뒤을/);
});
test('네13 말의 무릎과 비절: 여러 걸음 가운데 한 걸음에서만 한 관절이 멈춰도 경고한다', () => {
  const g = (share: (f: number) => number): QuadMotion => edit(motion({ species: 'horse', cycles: 3 }), m => {
    const leg = m.legs.near_hind!, hip = leg.joints.hip!, ks: Point[] = [], hs: Point[] = [], fs: Point[] = [];
    for (let f = 0; f < m.frames; f++) { const t = 25 + 10 * (1 - Math.cos(2 * Math.PI * f / 24)), a = 45 + (t - 45) * share(f), k = add(hip[f], 22, 0), h = add(k, 22, -a); ks.push(k); hs.push(h); fs.push(add(h, 18, -a + t)); }
    leg.joints.knee = ks; leg.joints.hock = hs; leg.foot = fs;
  });
  assert.equal(got(g(() => 1), '네13'), 'pass'); assert.equal(got(g(f => (f >= 24 && f < 48 ? 0.02 : 1)), '네13'), 'warn');
});
