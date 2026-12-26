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

type Rgb = [number, number, number];
/** 받은 그림처럼 가장자리를 번지게 하고 넷에 하나로 줄인다 (1024 → 256). */
function softened(big: Raster, key: Rgb): Raster {
  // 가로와 세로로 11칸(줄인 그림에서 3px 남짓) 평균.
  let src = big;
  for (const step of [4, 1024 * 4]) {
    const out = newRaster(1024, 1024, [...key, 255]);
    for (let y = 5; y < 1019; y++) for (let x = 5; x < 1019; x++) for (let c = 0; c < 3; c++) { let sum = 0; const i = (y * 1024 + x) * 4 + c; for (let d = -5; d <= 5; d++) sum += src.data[i + d * step]; out.data[i] = sum / 11; }
    src = out;
  }
  return resample(src, 4, 256, 256);
}
/** 배경에 어두운 외곽선을 두른 원 넷을 그려 넷에 하나로 줄인 시트. 외곽선은 2px이고, 받은 그림처럼 배경색이 그 안쪽까지 번져 있다. */
function softOutlined(key: Rgb, line: Rgb, fill: Rgb): Raster {
  const big = newRaster(1024, 1024, [...key, 255]);
  for (const [x, y] of [[250, 250], [750, 250], [250, 750], [750, 750]]) { fillCircle(big, x, y, 160, [...line, 255]); fillCircle(big, x, y, 152, [...fill, 255]); }
  return softened(big, key);
}
/** 배경색에서 센 채널이 약한 채널보다 얼마나 더 센지. */
const toward = (key: Rgb, d: Uint8ClampedArray, i: number): number => key[1] > key[0] ? d[i + 1] - Math.max(d[i], d[i + 2]) : Math.min(d[i], d[i + 2]) - d[i + 1];
const GREEN: Rgb = [0, 255, 0], MAGENTA: Rgb = [255, 0, 255], INK: Rgb = [40, 30, 30];

test('크기: 배경색이 2px짜리 외곽선 안쪽까지 번진 시트에서도, 외곽선을 남기면서 배경색은 남기지 않는다', () => {
  // 외곽선을 제 색으로 두면 번진 초록이 테두리로 남고, 깊은 이웃의 색으로 바꾸면 외곽선이 사라진다. 둘 다 안 된다.
  const ring = Math.PI * 2 * 39 * 2;
  for (const key of [GREEN, MAGENTA]) for (const fill of [[200, 190, 225], [70, 110, 200], [245, 210, 185]] as Rgb[]) {
    const { parts } = splitSheet(softOutlined(key, INK, fill));
    assert.equal(parts.length, 4);
    for (const { image: { data } } of parts) {
      let dark = 0, tinted = 0;
      for (let i = 0; i < data.length; i += 4) { if (data[i + 3] < 128) continue; if (data[i] + data[i + 1] + data[i + 2] < 300) dark++; if (toward(key, data, i) > 30) tinted++; }
      assert.ok(tinted < ring * 0.05, `배경 ${key}, 옷 ${fill}: 배경색이 남은 점 ${tinted}px`);
      assert.ok(dark > ring * 0.55, `배경 ${key}, 옷 ${fill}: 외곽선 ${dark}px, 그린 것은 ${ring.toFixed(0)}px`);
    }
  }
});

test('크기: 배경색과 비슷한 색의 옷은 번진 배경색으로 보지 않아, 가장자리도 옷 색 그대로 남는다', () => {
  for (const [key, cloth] of [[GREEN, [110, 180, 90]], [MAGENTA, [200, 110, 190]]] as Array<[Rgb, Rgb]>) {
    const own = toward(key, Uint8ClampedArray.from(cloth), 0);
    for (const { image: { data } } of splitSheet(softOutlined(key, cloth, cloth)).parts) {
      let seen = 0, off = 0;
      for (let i = 0; i < data.length; i += 4) { if (data[i + 3] < 128) continue; seen++; if (Math.abs(toward(key, data, i) - own) > 12) off++; }
      assert.ok(seen > Math.PI * 39 * 39 * 0.95, `${seen}px`);
      assert.ok(off < seen * 0.01, `배경 ${key}: 옷 색이 달라진 점 ${off}px / ${seen}px`);
    }
  }
});

test('크기: 끝이 뾰족한 머리카락의 가는 끝에도, 번진 배경색이 불투명하게 남지 않는다', () => {
  for (const key of [GREEN, MAGENTA]) for (const fill of [[90, 60, 40], [235, 230, 225]] as Rgb[]) {
    const big = newRaster(1024, 1024, [...key, 255]);
    for (const cx of [130, 380, 630, 880]) for (let y = 100; y < 900; y++) {
      const w = (y - 100) / 800 * 70;
      for (let x = Math.ceil(cx - w - 6); x <= cx + w + 6; x++) big.data.set(Math.abs(x - cx) <= w - 6 ? fill : INK, (y * 1024 + x) * 4);
    }
    const { parts } = splitSheet(softened(big, key));
    assert.equal(parts.length, 4);
    for (const { image: { data, w, h }, mask } of parts) {
      let strong = 0, seen = 0, top = h;
      for (let p = 0; p < w * h; p++) { if (mask[p] && data[p * 4 + 3] >= 128) { seen++; top = Math.min(top, Math.floor(p / w)); if (toward(key, data, p * 4) > 60) strong++; } }
      // 전에는 끝마다 배경색이 80 넘게 센 불투명한 점이 셋에서 여섯 남았다. 지워서 없앤 것이 아니라 끝은 그대로 남아야 한다 (상자 여백 6px).
      assert.equal(strong, 0, `배경 ${key}, 색 ${fill}: 배경색이 센 점 ${strong}px`);
      assert.ok(seen > 4000 && top <= 8, `끝이 사라짐: ${seen}px, 첫 줄 ${top}`);
    }
  }
});

test('크기: 배경색과 비슷한 색의 가는 리본은, 흰 옷에 달려 있어도 제 색과 투명도 그대로 남는다', () => {
  for (const [key, cloth] of [[GREEN, [60, 170, 70]], [MAGENTA, [200, 70, 180]]] as Array<[Rgb, Rgb]>) for (const wide of [2, 4]) {
    const sheet = newRaster(256, 256, [...key, 255]);
    for (const [ox, oy] of [[20, 20], [140, 20], [20, 140], [140, 140]]) {
      for (let y = 0; y < 50; y++) for (let x = 0; x < 50; x++) sheet.data.set([240, 240, 235], ((oy + y) * 256 + ox + x) * 4);
      for (let y = 50; y < 90; y++) for (let x = 0; x < wide; x++) sheet.data.set(cloth, ((oy + y) * 256 + ox + 24 + x) * 4);
    }
    const { parts } = splitSheet(sheet);
    assert.equal(parts.length, 4);
    // 옷에 붙은 3px은 이웃 옷 색의 영향을 받을 수 있어 뺀다. (6, 6)은 상자 여백.
    for (const { image: { data, w } } of parts) for (let y = 54; y < 90; y++) for (let x = 0; x < wide; x++) {
      const i = ((6 + y) * w + 6 + 24 + x) * 4;
      assert.deepEqual([...data.slice(i, i + 3)], cloth, `배경 ${key}, 폭 ${wide}, (${x}, ${y})`);
      assert.ok(data[i + 3] >= 200, `투명도 ${data[i + 3]}`);
    }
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
