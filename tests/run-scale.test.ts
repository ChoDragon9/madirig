// run 명령: 파츠 배율을 건드리지 않아야 하는 시트.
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

test('가9 파츠 배율: 앞쪽 손만 크게 그린 시트는 뒤쪽 손을 줄이지 않는다', async () => {
  const r = await run({ ...BARE, sheetFrontHandScale: 1.3 }), m = await scales(r);
  assert.ok(near(m.hand_R, 1 / 1.3, 0.12), `앞쪽 손 배율 ${m.hand_R}`);
  assert.equal(m.hand_L ?? 1, 1);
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
