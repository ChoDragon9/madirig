// 그림 크기를 바꿔도 같은 결과가 나와야 한다 (검사 기준표 3장 5번). 단계마다 값으로 보는 시험. run을 끝까지 돌리는 것은 run-size.test.ts에 있다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Raster, newRaster, fillCircle, resample } from '../src/core/raster.js';
import { splitSheet } from '../src/core/split.js';
import { readParts } from '../src/core/naming.js';
import { Analysis, analyze, assemble, defaultChoice } from '../src/core/assemble.js';
import { prepareRef, WORK_HEIGHT } from '../src/core/refmatch.js';
import { placeWithReference } from '../src/solve/place.js';
import { KEY, PuppetOptions, puppetAt } from './helpers/puppet.js';

const SIZES = [512, 1024, 2048];

function analyzed(opts: PuppetOptions, size: number): { a: Analysis; ref: Raster } {
  const { sheet, ref } = puppetAt(opts, size), split = splitSheet(sheet), { names, feats } = readParts(split.parts);
  return { a: analyze(names.parts.map(named => ({ piece: split.parts.find(p => p.id === named.id)!, named, feats: feats.find(f => f.id === named.id)! }))), ref };
}

test('크기: 정수가 아닌 배율로 줄여도 덮는 넓이의 평균이 나오고, 투명한 곳의 색은 섞이지 않는다', () => {
  const r = newRaster(3, 3, [0, 0, 0, 255]);
  for (let y = 0; y < 3; y++) { r.data.set([200, 100, 0, 255], y * 12 + 4); r.data.set([255, 0, 255, 0], y * 12 + 8); }
  const o = resample(r, 1.5, 2, 2);
  // 첫 칸은 검정 1칸과 (200, 100, 0) 반 칸, 둘째 칸은 (200, 100, 0) 반 칸과 투명 1칸.
  assert.deepEqual([...o.data].slice(0, 8), [67, 33, 0, 255, 200, 100, 0, 85]);
  assert.deepEqual([...resample(r, 1, 3, 3).data].filter((_, i) => i % 12 < 8), [...r.data].filter((_, i) => i % 12 < 8));
});

test('크기: 기준 그림이 크든 작든 견주는 그림의 인물 키는 같다', () => {
  // 전에는 정수로만 줄여서 1024 그림은 450px, 700 그림은 610px, 512 그림은 446px에서 견줬다.
  for (const size of [512, 700, 1024, 1311]) {
    const lv = prepareRef(puppetAt({}, size).ref).levels[0], ys: number[] = [];
    for (let p = 0; p < lv.mask.length; p++) if (lv.mask[p]) ys.push(Math.floor(p / lv.img.w));
    const h = ys[ys.length - 1] - ys[0] + 1;
    assert.ok(Math.abs(h - WORK_HEIGHT) <= 3, `${size}: 인물 키 ${h}`);
  }
});

/** 자홍 배경에 외곽선을 두른 파란 원. */
function outlined(px: number): Raster {
  const big = newRaster(1024, 1024, KEY);
  for (const [x, y] of [[250, 250], [750, 250], [250, 750], [750, 750]]) { fillCircle(big, x, y, 160, [40, 30, 30, 255]); fillCircle(big, x, y, 160 - px, [70, 110, 200, 255]); }
  return big;
}

test('크기: 시트가 작아 외곽선이 2px뿐이어도, 번진 색을 지우면서 외곽선까지 안쪽 색으로 바꾸지 않는다', () => {
  // 8px 외곽선을 넷에 하나로 줄이면 2px이다. 깊은 이웃의 색을 무조건 가져오면 어두운 점이 거의 사라진다.
  for (const [k, want] of [[1, 8], [2, 4], [4, 2]]) {
    const piece = splitSheet(resample(outlined(8), k, 1024 / k, 1024 / k)).parts[0], { data, w, h } = piece.image;
    let dark = 0, tinted = 0;
    for (let i = 0; i < w * h * 4; i += 4) { if (data[i + 3] < 128) continue; if (data[i] + data[i + 1] + data[i + 2] < 190) dark++; if (Math.min(data[i], data[i + 2]) - data[i + 1] > 60) tinted++; }
    const ring = Math.PI * 2 * (160 / k - want / 2) * want;
    assert.ok(dark > ring * 0.55, `1/${k}: 외곽선 ${dark}px, 그린 것은 ${ring.toFixed(0)}px`);
    assert.ok(tinted < ring * 0.05, `1/${k}: 배경색이 남은 점 ${tinted}px`);
  }
});

test('크기: 작은 시트에서도 메시의 칸 수가 비슷하다 (성글어지면 팔꿈치가 다르게 변형된다)', () => {
  const count = SIZES.map(size => {
    const { a } = analyzed({}, size), b = assemble(a, defaultChoice(a), [], 'x');
    return Object.fromEntries(b.rig.parts.map(p => [p.name, p.triangles.length / 3]));
  });
  // 칸은 정수 줄로 나누므로 한 줄(폭 일곱 칸 가운데 하나) 차이는 봐준다. 전에는 팔이 180개와 370개로 절반이었다.
  for (const n of ['arm_R', 'leg_R', 'torso']) for (const c of count) assert.ok(Math.abs(c[n] / count[2][n] - 1) <= 0.25, `${n}: ${count.map(q => q[n]).join(', ')}`);
});

test('크기: 같은 그림을 줄여도 모자와 막대가 같은 곳에 같은 크기로 붙고, 어림으로 바뀌지 않는다', () => {
  for (const size of SIZES) {
    const { a, ref } = analyzed({ hat: true, prop: true, marks: true }, size), k = 1024 / size, r = placeWithReference(a, prepareRef(ref), {});
    // 512px에서 막대를 0.7배로 찾아 "닿은 곳을 모르겠다"가 되던 것.
    assert.deepEqual(r.attachIssues.map(i => `${i.part} ${i.code}`), [], `${size}`);
    const props = r.placements.filter(p => a.parts.get(p.part)!.named.role === 'prop');
    assert.deepEqual(props.map(p => p.anchor).sort(), ['hand_R', 'head'], `${size}`);
    for (const p of props) assert.ok(Math.abs(p.scale - 1) < 0.06, `${size}: ${p.part} 배율 ${p.scale.toFixed(3)}`);
    // 그린 자리: 모자는 머리에서 (0, -760) 옮긴 곳 (가로 -20). 돌아간 각도 때문에 원점의 자리는 조금 더 움직인다.
    const hat = props.find(p => p.anchor === 'head')!, h = a.parts.get(hat.part)!.piece, at = (x: number, y: number): number[] => { const q = hat.rot * Math.PI / 180; return [hat.scale * (Math.cos(q) * x - Math.sin(q) * y) + hat.tx, hat.scale * (Math.sin(q) * x + Math.cos(q) * y) + hat.ty]; };
    const [x, y] = at(h.cx, h.cy), off = Math.hypot(x * k - (h.cx * k - 20), y * k - (h.cy * k - 760));
    assert.ok(off < 8, `${size}: 모자 자리가 ${off.toFixed(1)}px 벗어남 (1024 기준)`);
  }
});
