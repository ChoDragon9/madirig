// npm test의 실행기(examples/test.mjs): 빠뜨리는 파일이 없고, 떨어진 테스트를 통과로 끝내지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUNNER = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'examples', 'test.mjs');
const runner = (args: string[]): Promise<{ code: number; out: string }> => new Promise(done => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // 테스트 안에서 다시 테스트를 돌리면 이 값 때문에 결과가 바깥으로 섞인다.
  execFile(process.execPath, [RUNNER, ...args], { env }, (err, stdout, stderr) => done({ code: err ? Number(err.code) : 0, out: stdout + stderr }));
});
const file = (name: string, body = ''): string => `const { test } = require('node:test'); test('${name}', () => { ${body} });\n`;

test('실행기: 아래 폴더까지 모든 테스트 파일을 돌리고, 몫으로 나눠도 파일마다 한 번만 돈다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-runner-'));
  await mkdir(join(dir, 'deep'));
  const names = ['run', 'run-gate', 'alpha', 'beta', 'gamma'];
  for (const n of names) await writeFile(join(dir, n === 'gamma' ? 'deep' : '.', `${n}.test.js`), file(`이름-${n}`));
  const ran = (out: string): string[] => names.filter(n => new RegExp(`✔ 이름-${n}(?![-a-z])`).test(out));
  const all = await runner([dir]);
  assert.equal(all.code, 0, all.out);
  assert.deepEqual(ran(all.out), names);
  const shards = await Promise.all([1, 2, 3].map(i => runner([dir, `--shard=${i}/3`])));
  assert.deepEqual(shards.flatMap(s => ran(s.out)).sort(), [...names].sort());
});

test('실행기: 떨어진 테스트, 읽히지 않는 파일, 빈 폴더, 틀린 몫은 실패로 끝난다', async () => {
  const bad = async (body: string): Promise<number> => { const dir = await mkdtemp(join(tmpdir(), 'madirig-runner-')); await writeFile(join(dir, 'a.test.js'), body); return (await runner([dir])).code; };
  assert.equal(await bad(file('떨어짐', "throw new Error('no')")), 1);
  assert.equal(await bad('this is not javascript ('), 1);
  assert.equal(await bad(file('중간에 끝남', 'process.exit(3)')), 1);
  assert.equal(await bad("require('node:test').test('끝나지 않음', () => new Promise(() => {}));\n"), 1);
  const inside = await new Promise<number>(done => execFile(process.execPath, [RUNNER], { env: { ...process.env, NODE_TEST_CONTEXT: 'child-v8' } }, err => done(err ? Number(err.code) : 0)));
  assert.equal(inside, 2);
  const empty = await mkdtemp(join(tmpdir(), 'madirig-runner-'));
  assert.equal((await runner([empty])).code, 2);
  assert.equal((await runner([empty, empty])).code, 2);
  for (const a of ['--shard=0/3', '--shard=4/3', '--only']) assert.equal((await runner([empty, a])).code, 2, a);
});
