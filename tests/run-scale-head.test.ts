// run 명령: 머리의 배율.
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
