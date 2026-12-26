// run 명령: 소매가 있는 손의 크기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PuppetRefOptions } from './helpers/puppet.js';
import type { RunReport } from '../src/cli/report.js';
import { run, near } from './helpers/run.js';

/** 1안에 쓴 손의 배율과, 그 까닭이 적힌 한 줄. */
async function handScale(r: { dir: string; report: RunReport | null }): Promise<{ R: number; L: number; summary: string; notes: string }> {
  const c = r.report!.candidates[0], m = JSON.parse(await readFile(join(r.dir, c.files.rig), 'utf8')).meta.scale as Record<string, number>;
  return { R: m.hand_R ?? 1, L: m.hand_L ?? 1, summary: c.summary, notes: await readFile(join(r.dir, 'attempts.jsonl'), 'utf8') };
}

test('손 크기: 소매가 손목보다 넓어도 손을 키우지 않는다. 기준 그림의 손이 0.8배면 0.8배로 쓴다', async () => {
  // 하나씩 돌린다. run은 표준 출력을 잠시 가로채서, 함께 돌리면 뒤따르는 테스트의 결과가 사라진다.
  const go = async (ref: PuppetRefOptions): Promise<Awaited<ReturnType<typeof handScale>>> => handScale(await run({ sleeves: true }, {}, 'puppet', ref));
  const wide = await go({}), hidden = await go({ hideHands: true }), small = await go({ handScale: 0.8 });
  // 배율을 찾는 걸음보다 작은 차이는 잰 오차라서, 손을 바꾸지 않는다.
  assert.deepEqual([wide.R, wide.L], [1, 1]); assert.match(wide.summary, /기준 그림을 따라/);
  // 기준 그림에서 손을 못 찾아도 소매면 그려진 그대로다.
  assert.deepEqual([hidden.R, hidden.L], [1, 1]); assert.match(hidden.summary, /소매 끝이라/); assert.match(hidden.notes, /소매라서 손 크기를 바꾸지 않음/);
  assert.ok(near(small.R, 0.8) && near(small.L, 0.8), `기준 그림의 손 0.8배: ${small.R}, ${small.L}`); assert.equal(small.R, small.L);
  assert.match(small.notes, /기준 그림의 손이 몸에 견줘 0\.\d\d배라 손 크기를 1\.00배에서 0\.\d\d배로 바꿈/);
});

test('손 크기: 소매 끝에 살 그루터기가 조금 나온 팔에서 손을 소매 폭에 맞춰 키우지 않는다', async () => {
  const s = await handScale(await run({ sleeves: true, stub: true }));
  assert.ok(s.R <= 1.05 && s.L <= 1.05, `${s.R}, ${s.L}`); assert.doesNotMatch(s.summary, /손목 폭에 맞춰/);
});
