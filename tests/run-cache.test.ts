// 전체 결과 재사용 캐시: 입력이 안 바뀌면 계산을 건너뛰고, 바뀌거나 --no-cache면 다시 계산한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cmdRun, RunOptions } from '../src/cli/run.js';
import { runSeen } from './helpers/run.js';

async function again(o: RunOptions): Promise<{ code: number; out: { cached?: boolean; candidates?: Array<{ score: number }> } }> {
  const write = process.stdout.write.bind(process.stdout), err = process.stderr.write.bind(process.stderr);
  let buf = '';
  process.stdout.write = ((s: string) => { buf += s; return true; }) as typeof process.stdout.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try { return { code: await cmdRun(o), out: JSON.parse(buf.trim().split('\n').pop() ?? '{}') }; }
  finally { process.stdout.write = write; process.stderr.write = err; }
}

test('입력이 안 바뀌면 cached로 재사용하고, 체형이 바뀌거나 --no-cache면 다시 계산한다', async () => {
  const first = await runSeen({});
  assert.ok(first.report, '보고서가 있어야 한다');
  const base: RunOptions = { input: first.sheet, out: first.dir, answers: first.answers, noAsk: true, noPreview: true, noVision: true, maxRefine: 40, body: 'teen', handKind: 'bare' };
  const hit = await again(base);
  assert.equal(hit.code, first.code);
  assert.equal(hit.out.cached, true, '같은 입력이면 재사용해야 한다');
  assert.equal(hit.out.candidates?.[0].score, first.report!.candidates[0].score);
  const off = await again({ ...base, noCache: true });
  assert.notEqual(off.out.cached, true, '--no-cache면 다시 계산해야 한다');
  const changed = await again({ ...base, body: 'adult' });
  assert.equal(changed.out.cached, false, '체형이 바뀌면 다시 계산해야 한다');
});
