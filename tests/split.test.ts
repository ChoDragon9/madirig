import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawPuppetSheet } from './helpers/puppet.js';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cmdSplit } from '../src/cli/split.js';
import { readRaster, writePng } from '../src/io/image.js';
import { newRaster } from '../src/core/raster.js';
import { quiet } from './helpers/rigged.js';
import { splitSheet, estimateKey, softMatches } from '../src/core/split.js';
import { findSkinReference, measurePart, SKIN_MIN_REDNESS } from '../src/core/measure.js';
import { nameParts, readParts, applyNameAnswers, BODY_NAMES, HAND_SLENDER } from '../src/core/naming.js';
import { rgbToLab, deltaE } from '../src/core/color.js';

test('배경색을 테두리에서 찾는다', () => {
  const { key, uniform } = estimateKey(drawPuppetSheet());
  assert.deepEqual(key, [255, 0, 255]);
  assert.ok(uniform > 0.99);
});

test('가짜 시트에서 파츠 10개를 나눈다', () => {
  const split = splitSheet(drawPuppetSheet());
  assert.equal(split.mode, 'key');
  assert.equal(split.parts.length, 10);
  assert.equal(split.warnings.length, 0);
  // 번호는 윗줄부터, 왼쪽부터.
  assert.ok(split.parts[0].cy < split.parts[split.parts.length - 1].cy);
  for (const p of split.parts) assert.ok(p.area > 500);
});

test('잘라낸 파츠의 가장자리에 배경색이 남지 않는다', () => {
  const split = splitSheet(drawPuppetSheet());
  for (const p of split.parts) {
    const d = p.image.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 200) continue;
      const magenta = d[i] > 200 && d[i + 1] < 90 && d[i + 2] > 200;
      assert.ok(!magenta, `파츠 ${p.id}에 배경색이 남았어요`);
    }
  }
});

test('몸 파츠 이름을 모두 붙인다', () => {
  const split = splitSheet(drawPuppetSheet());
  const skin = findSkinReference(split.parts);
  assert.ok(skin, '살색 기준을 찾아야 해요');
  const names = nameParts(split.parts.map(p => measurePart(p, skin)));
  assert.deepEqual(names.missing, []);
  const got = new Set(names.parts.map(p => p.name));
  for (const n of BODY_NAMES) assert.ok(got.has(n), `${n}이 없어요`);
  assert.ok(names.minConfidence >= 0.5);
});

test('살색 기준: 크림색 옷이 살보다 여러 파츠에 있어도 살색으로 읽지 않고 머리와 손을 찾는다', () => {
  const split = splitSheet(drawPuppetSheet({ creamClothes: true }));
  const skin = findSkinReference(split.parts);
  assert.ok(skin && skin[1] >= SKIN_MIN_REDNESS, `살색 기준의 붉은 기가 ${skin?.[1]}이에요`);
  const names = nameParts(split.parts.map(p => measurePart(p, skin)));
  assert.deepEqual(names.missing, []);
  const got = new Set(names.parts.map(p => p.name));
  for (const n of ['head', 'torso', 'arm_R', 'arm_L', 'hand_R', 'hand_L', 'leg_R', 'leg_L']) assert.ok(got.has(n), `${n}이 없어요`);
});

test('손 이름: 손목 그루터기가 긴 가는 손(폭의 3배쯤)도 손으로 찾는다', () => {
  const split = splitSheet(drawPuppetSheet({ slimHands: true }));
  const skin = findSkinReference(split.parts);
  const feats = split.parts.map(p => measurePart(p, skin)), names = nameParts(feats);
  const hands = names.parts.filter(p => p.role === 'hand');
  assert.equal(hands.length, 2, JSON.stringify(names.parts.map(p => [p.name, +feats.find(f => f.id === p.id)!.slender.toFixed(2)])));
  for (const h of hands) { const sl = feats.find(f => f.id === h.id)!.slender; assert.ok(sl >= 2.8 && sl < HAND_SLENDER, `${sl}`); }
});

test('소품은 prop_번호로 남고, 답 파일로 이름을 바꿀 수 있다', () => {
  const split = splitSheet(drawPuppetSheet({ prop: true }));
  const skin = findSkinReference(split.parts);
  const names = nameParts(split.parts.map(p => measurePart(p, skin)));
  const prop = names.parts.find(p => p.role === 'prop');
  assert.ok(prop && prop.name === `prop_${prop.id}`);
  const fixed = applyNameAnswers(names, { [String(prop.id)]: 'staff' });
  assert.equal(fixed.parts.find(p => p.id === prop.id)!.name, 'staff');
});

/** 가짜 시트의 색을 바꿔 칠한다 (창백한 살, 가죽옷 같은 다른 배색). */
const repaint = (img: ReturnType<typeof drawPuppetSheet>, map: Array<[number[], number[]]>): void => {
  for (let i = 0; i < img.data.length; i += 4) for (const [from, to] of map)
    if (img.data[i] === from[0] && img.data[i + 1] === from[1] && img.data[i + 2] === from[2]) { [img.data[i], img.data[i + 1], img.data[i + 2]] = to; break; }
};

test('살색: 살이 창백하고 옷이 붉은 기 있는 가죽색이어도 머리와 두 손을 찾고, 살색을 옷 색으로 삼지 않는다', () => {
  const SKIN = [248, 216, 184], SHIRT = [70, 110, 200], PALE_SKIN = [250, 236, 222], LEATHER = [176, 124, 86];
  const img = drawPuppetSheet({ sleeves: true });
  repaint(img, [[SKIN, PALE_SKIN], [SHIRT, LEATHER]]);
  const split = splitSheet(img);
  // 틀린 예가 되는지부터: 먼저 고르는 색은 붉은 기가 있는 가죽색이고, 그 색으로는 손을 못 찾는다.
  const first = findSkinReference(split.parts)!;
  assert.ok(first[1] >= SKIN_MIN_REDNESS, `${first}`);
  assert.ok(nameParts(split.parts.map(p => measurePart(p, first))).missing.includes('hand'));
  const pale = rgbToLab(PALE_SKIN[0], PALE_SKIN[1], PALE_SKIN[2]), leather = rgbToLab(LEATHER[0], LEATHER[1], LEATHER[2]);
  const auto = readParts(split.parts);
  assert.ok(deltaE(auto.skin!, pale) < 3, `${auto.skin}`);
  assert.equal(auto.names.parts.filter(p => p.role === 'hand').length, 2);
  // 이름을 모두 답으로 받아도 살색은 얼굴의 색이다. 가죽색을 살색으로 두면 손목에서 살을 옷으로 보고 밀린 손을 지나친다.
  const answered = readParts(split.parts, Object.fromEntries(auto.names.parts.map(p => [String(p.id), p.name])));
  assert.ok(deltaE(answered.skin!, pale) < 3, `${answered.skin}`);
  assert.ok(deltaE(answered.skin!, leather) > 20);
});

test('살색: 보통 살색 인형은 먼저 고른 색을 그대로 쓴다', () => {
  const split = splitSheet(drawPuppetSheet({ creamClothes: true }));
  assert.deepEqual(readParts(split.parts).skin, findSkinReference(split.parts));
});

test('parts.json: 비스듬히 나란한 파츠는 상자로 다시 오리면 이웃이 섞이고(틀린 방법), 적힌 PNG는 그 파츠만 담는다', async () => {
  // 비스듬한 막대 넷. 색이 서로 달라서 어느 막대의 픽셀인지 알 수 있다.
  const COLORS = [[200, 40, 40], [60, 180, 160], [40, 60, 200], [230, 190, 40]], sheet = newRaster(400, 400, [255, 0, 255, 255]);
  for (let y = 20; y < 380; y++) for (let x = 20; x < 380; x++) { const at = x - y + 140, n = Math.floor(at / 70); if (n >= 0 && n < 4 && at % 70 < 40) sheet.data.set(COLORS[n], (y * 400 + x) * 4); }
  const dir = await mkdtemp(join(tmpdir(), 'madirig-split-')); await writePng(join(dir, 'bars_parts.png'), sheet);
  assert.equal(await quiet(() => cmdSplit(join(dir, 'bars_parts.png'), join(dir, 'out'))), 0);
  const pj = JSON.parse(await readFile(join(dir, 'out', 'parts', 'parts.json'), 'utf8')) as { note: string; parts: Array<{ image: string; area: number; box: { x: number; y: number; w: number; h: number } }> };
  assert.match(pj.note, /box로 다시 오리지 말고/); assert.match(pj.note, /알파 128 이상/); assert.equal(pj.parts.length, 4);
  const nearest = (d: ArrayLike<number>, i: number): number => { let k = -1, best = 1e9; COLORS.forEach((c, n) => { const e = Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]); if (e < best) { best = e; k = n; } }); return k; };
  for (const p of pj.parts) {
    const img = await readRaster(join(dir, 'out', 'parts', p.image)), own = new Set<number>(), cropped = new Set<number>(); let area = 0;
    assert.deepEqual([img.w, img.h], [p.box.w, p.box.h]);
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
      const i = (y * img.w + x) * 4, s = ((p.box.y + y) * 400 + p.box.x + x) * 4;
      if (img.data[i + 3] > 0) { area++; own.add(nearest(img.data, i)); }
      if (!(sheet.data[s] === 255 && sheet.data[s + 1] === 0 && sheet.data[s + 2] === 255)) cropped.add(nearest(sheet.data, s));
    }
    assert.ok(cropped.size > 1, '상자로 오리면 이웃이 섞이는 입력이어야 한다'); assert.equal(own.size, 1, p.image); assert.equal(area, p.area, '알파가 마스크와 같다');
  }
});

test('투명 배경의 반투명 가장자리는 내보내는 그림에만 살리고, 재는 그림은 그대로다', () => {
  const sheet = newRaster(120, 120);
  const put = (x: number, y: number, a: number): void => { sheet.data.set([200, 100, 50, a], (y * 120 + x) * 4); };
  for (let y = 40; y < 80; y++) for (let x = 40; x < 80; x++) put(x, y, x === 40 ? 180 : 255);
  for (let y = 40; y < 80; y++) put(80, y, 60);
  const [p] = splitSheet(sheet).parts;
  assert.ok(p.soft, '반투명 가장자리를 살린 그림이 있어야 해요');
  assert.deepEqual([...new Set(p.image.data.filter((_, i) => i % 4 === 3))].sort((a, b) => a - b), [0, 255]);
  const alpha = new Set(p.soft.data.filter((_, i) => i % 4 === 3));
  assert.ok(alpha.has(180) && alpha.has(60));
  assert.ok(softMatches(p.image, p.soft));
  // 파츠 그림을 고치면 옛 가장자리 그림은 쓰지 않는다.
  const edited = { ...p.image, data: p.image.data.slice() };
  edited.data[(Math.floor(edited.h / 2) * edited.w + Math.floor(edited.w / 2)) * 4] ^= 255;
  assert.ok(!softMatches(edited, p.soft));
});

test('가장자리가 또렷한 투명 시트에는 따로 만들 그림이 없다', () => {
  const sheet = newRaster(120, 120);
  for (let y = 40; y < 80; y++) for (let x = 40; x < 80; x++) sheet.data.set([200, 100, 50, 255], (y * 120 + x) * 4);
  assert.equal(splitSheet(sheet).parts[0].soft, undefined);
});
