// 파츠 요청 템플릿: 경계 상자와 관절 점이 전신 키 기준 같은 배율로 찍히는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATE_PARTS, TEMPLATE_NOTE, templateLayout, renderTemplate } from '../src/guide/template.js';
import { HUMAN } from '../src/solve/bodysize.js';

test('템플릿: 필수 파츠가 다 있고 상자 크기가 전신 키 배율과 맞는다', () => {
  const H = 1248, layout = templateLayout(H);
  const names = layout.parts.map(p => p.name);
  for (const n of ['head', 'torso', 'arm_R', 'arm_L', 'hand_R', 'hand_L', 'leg_R', 'leg_L']) assert.ok(names.includes(n), n);
  const hand = layout.parts.find(p => p.name === 'hand_R')!;
  assert.equal(hand.box.h, Math.round(HUMAN.hand * H), '손 길이는 키의 10.8%');
  const leg = layout.parts.find(p => p.name === 'leg_R')!;
  assert.ok(leg.box.h > hand.box.h * 4, '다리가 손보다 훨씬 길다');
  for (const p of layout.parts) {
    assert.ok(p.box.x + p.box.w <= layout.width && p.box.y + p.box.h <= layout.height, `${p.name} 상자가 그림 안에 있다`);
    assert.ok(p.jointPx.length >= 1, `${p.name} 관절 점이 있다`);
    for (const j of p.jointPx) assert.ok(j.x >= p.box.x && j.x <= p.box.x + p.box.w && j.y >= p.box.y && j.y <= p.box.y + p.box.h, `${p.name} ${j.name} 점이 상자 안에 있다`);
  }
});

test('템플릿: 관절 점 자리가 해부학과 맞는다 (어깨 위, 팔꿈치 가운데, 손목 아래)', () => {
  const layout = templateLayout(1000);
  const arm = layout.parts.find(p => p.name === 'arm_R')!;
  const at = (n: string) => arm.jointPx.find(j => j.name === n)!;
  assert.ok(at('shoulder').y < at('elbow').y && at('elbow').y < at('wrist').y);
  const leg = layout.parts.find(p => p.name === 'leg_L')!;
  const lat = (n: string) => leg.jointPx.find(j => j.name === n)!;
  assert.ok(lat('hip').y < lat('knee').y && lat('knee').y < lat('ankle').y);
  const torso = layout.parts.find(p => p.name === 'torso')!;
  assert.ok(torso.jointPx.some(j => j.name === 'neck') && torso.jointPx.some(j => j.name === 'shoulder_R') && torso.jointPx.some(j => j.name === 'hip_R'));
});

test('템플릿: 그림에 상자와 점이 실제로 그려지고, 안내 문구에 선을 남기지 말라고 적혀 있다', () => {
  const layout = templateLayout(800), img = renderTemplate(layout);
  assert.equal(img.w, layout.width); assert.equal(img.h, layout.height);
  const px = (x: number, y: number) => { const i = (y * img.w + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
  const arm = layout.parts.find(p => p.name === 'arm_R')!;
  const elbow = arm.jointPx.find(j => j.name === 'elbow')!;
  assert.ok(px(elbow.x, elbow.y)[0] > 200, '관절 점이 빨갛게 찍혀 있다');
  assert.match(TEMPLATE_NOTE, /남기지 마세요/);
  assert.equal(TEMPLATE_PARTS.length, 10);
});

test('템플릿 체형: 아기는 머리 크고 다리 짧게, 비율 숫자가 나온다', async () => {
  const { templatePartsFor, BODY_RATIO } = await import('../src/guide/template.js');
  const baby = templateLayout(1000, templatePartsFor('arcobaleno_baby')), adult = templateLayout(1000, templatePartsFor('adult'));
  const h = (l: typeof baby, n: string): number => l.parts.find(p => p.name === n)!.box.h;
  assert.ok(h(baby, 'head') > h(adult, 'head') * 2); assert.ok(h(baby, 'leg_R') < h(adult, 'leg_R'));
  assert.equal(BODY_RATIO.arcobaleno_baby.head, 0.40); assert.ok(BODY_RATIO.teen.leg < BODY_RATIO.adult.leg);
  const large = templateLayout(1000, templatePartsFor('large'));
  assert.ok(large.parts.find(p => p.name === 'torso')!.box.w > adult.parts.find(p => p.name === 'torso')!.box.w);
});
