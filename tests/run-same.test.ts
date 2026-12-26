// run 명령: 같은 입력이면 같은 결과.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { run } from './helpers/run.js';
import { clearMatchCache } from '../src/core/refmatch.js';

test('같은 입력이면 같은 rig.json이 나온다', async () => {
  // 두 번째 실행이 첫 실행의 찾기 결과를 가져다 쓰면 계산이 흔들리는 것을 못 잡으니, 사이에서 기억을 비운다.
  clearMatchCache();
  const a = await run({});
  clearMatchCache();
  const b = await run({});
  for (const c of a.report!.candidates) {
    const x = JSON.parse(await readFile(join(a.dir, c.files.rig), 'utf8')), y = JSON.parse(await readFile(join(b.dir, c.files.rig), 'utf8'));
    delete x.source; delete y.source; // 경로만 다르다
    assert.deepEqual(x, y);
  }
});
