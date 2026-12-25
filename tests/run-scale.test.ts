// run 명령: 파츠를 다른 배율로 그린 시트.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PuppetOptions } from './helpers/puppet.js';
import type { RunReport } from '../src/cli/report.js';
import { run, near } from './helpers/run.js';

/** 1안의 배율. */
async function scales(r: { dir: string; report: RunReport | null }): Promise<Record<string, number>> {
  return JSON.parse(await readFile(join(r.dir, r.report!.candidates[0].files.rig), 'utf8')).meta.scale as Record<string, number>;
}

// 앞머리가 따로인 시트는 얼굴이 가려 재지 않는다. 긴 옷을 입혀 살은 얼굴과 손에만 남긴다.
const BARE: PuppetOptions = { sleeves: true, creamClothes: true, omit: ['hair_front', 'hair_back'] };

test('가9 파츠 배율: 손을 몸의 1.3배로 그린 시트는 손을 기준 그림의 크기로 줄인다', async () => {
  const r = await run({ ...BARE, sheetHandScale: 1.3 }), m = await scales(r);
  // 이 가짜 손은 둥글어서 폭으로 재면 11%쯤 크게 재진다 (몸의 배율 오차 5% 포함).
  assert.ok(near(m.hand_R, 1 / 1.3, 0.12) && m.hand_R === m.hand_L, `손 배율 ${m.hand_R}, ${m.hand_L}`);
  // 잰 값이 솔버의 손목 맞춤을 거치지 않고 리그에 그대로 들어간다.
  const said = Number(/손 ([0-9.]+)배/.exec(r.report!.problems.find(p => p.code === 'PART_SCALE')!.detail)![1]);
  assert.ok(Math.abs(m.hand_R - said) < 0.006, `알린 배율 ${said}, 리그 ${m.hand_R}`);
});

test('가9 파츠 배율: 앞쪽 손만 크게 그린 시트는 뒤쪽 손을 줄이지 않는다', async () => {
  const r = await run({ ...BARE, sheetFrontHandScale: 1.3 }), m = await scales(r);
  assert.ok(near(m.hand_R, 1 / 1.3, 0.12), `앞쪽 손 배율 ${m.hand_R}`);
  assert.equal(m.hand_L ?? 1, 1);
});

test('가9 파츠 배율: 맨팔에 손을 몸과 같은 배율로 그린 시트는 손을 줄이지 않는다', async () => {
  const r = await run({ omit: ['hair_front', 'hair_back'] });
  assert.ok(!r.report!.problems.some(p => p.code === 'PART_SCALE' && /비율에 맞췄어요/.test(p.detail)));
});

test('가9 파츠 배율: 머리를 몸의 1.3배로 그린 시트는 머리를 기준 그림의 크기로 줄인다', async () => {
  const r = await run({ ...BARE, sheetHeadScale: 1.3 }), m = await scales(r);
  assert.ok(near(m.head, 1 / 1.3, 0.1), `머리 배율 ${m.head}`);
  assert.ok(r.report!.problems.some(p => p.code === 'PART_SCALE'));
});

test('가9 파츠 배율: 머리를 몸의 0.75배로 그린 시트는 키우지 않고 알려 주기만 한다', async () => {
  const r = await run({ ...BARE, sheetHeadScale: 0.75 }), m = await scales(r);
  assert.equal(m.head ?? 1, 1);
  assert.ok(r.report!.problems.some(p => p.code === 'PART_SCALE'));
});

test('가9 파츠 배율: 모두 같은 배율로 그린 시트와, 앞머리가 얼굴을 가린 시트는 건드리지 않는다', async () => {
  // 하나씩 돌린다 (run은 표준 출력을 가로챈다).
  const same = await run(BARE), hidden = await run({ sleeves: true, sheetHeadScale: 0.75 });
  for (const r of [same, hidden]) {
    assert.ok(!r.report!.problems.some(p => p.code === 'PART_SCALE'));
    assert.equal((await scales(r)).head ?? 1, 1);
  }
  assert.ok(hidden.report!.problems.some(p => p.code === 'PART_SCALE_UNKNOWN'), '재지 않았으면 그렇게 알린다');
});
