// run 명령: 손 크기, 옷 입은 캐릭터.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunReport } from '../src/cli/report.js';
import { run, runSeen, near } from './helpers/run.js';
import { LOOKS_OK } from './helpers/looks.js';

/** 1안에 쓴 손의 배율과, 그 까닭이 적힌 한 줄. */
async function handScale(r: { dir: string; report: RunReport | null }): Promise<{ R: number; L: number; summary: string; notes: string }> {
  const c = r.report!.candidates[0], m = JSON.parse(await readFile(join(r.dir, c.files.rig), 'utf8')).meta.scale as Record<string, number>;
  return { R: m.hand_R ?? 1, L: m.hand_L ?? 1, summary: c.summary, notes: await readFile(join(r.dir, 'attempts.jsonl'), 'utf8') };
}

test('손 크기: 살갗끼리 만나는 손목이면 손목 폭에 맞춘다', async () => {
  const r = await run({}), s = await handScale(r);
  assert.ok(s.R > 1.08 && s.R <= 1.3 * 1.06 && s.R === s.L, `${s.R}, ${s.L}`); assert.match(s.summary, /손목 폭에 맞춰/);
  assert.ok(!r.report!.candidates[0].joints.some(j => j.joint.startsWith('wrist') && j.fails.includes('WIDTH_MISMATCH')));
});

test('옷 입은 캐릭터: 긴 소매와 긴 바지의 맞는 그림에는 손이나 팔다리를 다시 그리라는 요청이 나오지 않는다', async () => {
  const r = await runSeen({ sleeves: true, trousers: true }, {}, {}, undefined, {}, { ...LOOKS_OK, '나4:feet': 'ok', '나7:sheet': 'ok' });
  assert.ok(r.report?.candidates?.length, JSON.stringify(r.out));
  const c = r.report!.candidates[0], bones = JSON.parse(await readFile(join(r.dir, c.files.rig), 'utf8')) as { meta: { sheet_joints: Record<string, Record<string, [number, number]>> } };
  assert.ok(!c.joints.some(j => j.joint.startsWith('wrist') && j.fails.length), JSON.stringify(c.joints.filter(j => j.joint.startsWith('wrist')).map(j => j.fails)));
  assert.ok(c.checks.filter(l => l.id === '다2' && /손목/.test(l.where ?? '')).every(l => l.grade === 'info'));
  // 두 발목이 바닥에서 같은 높이에 있다 (다리의 길이가 같은 그림이다).
  const J = bones.meta.sheet_joints, shin = (s: string): number => J[`leg_${s}`].ankle[1] - J[`leg_${s}`].hip[1];
  assert.ok(near(shin('R'), shin('L'), 0.04), `${shin('R')}, ${shin('L')}`);
  assert.ok(c.checks.some(l => l.id === '나11' && l.pass), c.checks.find(l => l.id === '나11')?.text);
  assert.deepEqual((r.report!.fix_guide?.items ?? []).filter(i => /^(hand|arm|leg)_/.test(i.part)), []);
});
