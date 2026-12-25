// 발목 자리: 신발이 옆을 보는 다리에서 바짓단의 잘록한 곳을 발목으로 고르지 않는지 (검사 쪽이 찾은 F24).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRaster, fillRect, Raster, RGBA } from '../src/core/raster.js';
import { splitSheet } from '../src/core/split.js';
import { limbLandmarks, instepT, LimbLandmarks } from '../src/core/landmarks.js';
import { drawPuppetSheet } from './helpers/puppet.js';

const KEY: RGBA = [255, 0, 255, 255], PANTS: RGBA = [40, 60, 120, 255], SHOE: RGBA = [150, 96, 60, 255];
const H = 600, HEM = 0.86;

/**
 * 바지와 신발만 있는 다리 한 장. 길이 600px.
 * pinch: 종아리에서 바지가 잘록해지는 곳의 반폭. 아래로 갈수록 바짓단이 벌어진다.
 * toe: 신발 앞코가 발목 앞선보다 나간 길이. 0이면 앞을 보는 신발.
 */
function leg(o: { pinch?: number; toe?: number; dir?: 1 | -1 } = {}): LimbLandmarks {
  const pinch = o.pinch ?? 34, toe = o.toe ?? 85, dir = o.dir ?? 1;
  const img: Raster = newRaster(400, H + 80, KEY), cx = 200, mix = (a: number, b: number, k: number): number => a + (b - a) * Math.max(0, Math.min(1, k));
  for (let y = 0; y < H; y++) {
    const t = y / H; let back: number, front: number;
    if (t < 0.09) { const r = 54, d = r - y; back = front = Math.sqrt(Math.max(1, r * r - d * d)); }
    else if (t < HEM) { const w = t < 0.72 ? mix(54, pinch, (t - 0.09) / 0.63) : mix(pinch, pinch + 9, (t - 0.72) / (HEM - 0.72)); back = front = w; }
    else { const k = (t - HEM) / (0.95 - HEM); back = pinch + 3; front = pinch + 4 + toe * Math.min(1, k * k); } // 신발 목은 바짓단보다 조금 좁고, 발등은 처음에 완만하다
    const l = dir > 0 ? back : front, r = dir > 0 ? front : back;
    fillRect(img, Math.round(cx - l), 40 + y, Math.round(l + r), 1, t < HEM ? PANTS : SHOE);
  }
  const parts = splitSheet(img).parts;
  assert.equal(parts.length, 1);
  return limbLandmarks(parts[0], 'leg');
}
/** 발바닥에서 잰 높이를 다리 길이로 나눈 값. */
const up = (l: LimbLandmarks, t: number): number => (l.profile.L - 1 - t) / l.profile.L;

test('발목: 바짓단이 잘록하고 신발이 옆을 보면, 바지가 아니라 신발 위에서 찾는다', () => {
  const l = leg(), p = l.profile, fl = l.foot!.length;
  // 틀린 예가 정말 틀린 예인지: 예전에 보던 구간에서 가장 가는 곳은 신발이 아니라 종아리다.
  let narrow = 0, best = Infinity; for (let t = Math.round(p.L - 1 - fl * 1.15); t < p.L * 0.95; t++) if (p.wid[t] < best) { best = p.wid[t]; narrow = t; }
  assert.ok(up(l, narrow) > 0.2, `가장 가는 곳의 높이 ${up(l, narrow).toFixed(3)}`);
  assert.equal(l.dist[0].cue, '발등이 시작되는 높이'); assert.ok(up(l, l.dist[0].t!) > 0.08 && up(l, l.dist[0].t!) < 0.17, `발목 높이 ${up(l, l.dist[0].t!).toFixed(3)}`);
  // 버린 자리는 남기지 않는다. 남기면 다른 안이 다시 고른다.
  for (const c of l.dist) { assert.ok(up(l, c.t!) < 0.2, `${c.cue} ${up(l, c.t!).toFixed(3)}`); assert.doesNotMatch(c.cue, /잘록/); }
  assert.ok(l.notes.some(n => n.includes('발등이 시작되는 높이')));
  // 왼쪽을 보는 신발도 같다.
  assert.ok(Math.abs(up(leg({ dir: -1 }), leg({ dir: -1 }).dist[0].t!) - up(l, l.dist[0].t!)) < 0.01);
});

test('발목: 옆을 보는 다리와 앞을 보는 다리의 정강이 길이가 10% 안에서 같다', () => {
  const side = leg(), front = leg({ toe: 4 });
  assert.equal(instepT(front.profile, front.foot!.length, 1), null, '앞을 보는 신발에는 발등 자리가 없다');
  const shin = (l: LimbLandmarks): number => l.dist[0].t! - l.bend[0].t!, a = shin(side), b = shin(front);
  assert.ok(Math.abs(a - b) / Math.max(a, b) < 0.1, `${a.toFixed(0)}px, ${b.toFixed(0)}px`);
});

test('발목: 신발 바로 위가 가장 가는 다리와 장화를 신은 다리는 그대로 둔다', () => {
  // 맨다리처럼 아래로 갈수록 가늘어져서 신발 바로 위가 가장 가는 다리: 옆을 보는 신발이어도 고치지 않는다.
  const boots = splitSheet(drawPuppetSheet()).parts.filter(p => p.cy > 750).map(p => limbLandmarks(p, 'leg'));
  assert.equal(boots.length, 2);
  for (const l of boots) { assert.notEqual(l.dist[0].cue, '발등이 시작되는 높이'); assert.ok(up(l, l.dist[0].t!) < 0.25); }
});
