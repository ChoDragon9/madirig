// npm test의 실행기(examples/test.mjs): 빠뜨리는 파일이 없고, 떨어진 테스트를 통과로 끝내지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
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

test('실행기: 오래 걸리는 파일과 같은 몫에 다른 파일을 몰지 않고, 시간을 적은 파일은 모두 tests/에 있다', async () => {
  const times = JSON.parse(await readFile(join(dirname(RUNNER), 'test-times.json'), 'utf8')) as Record<string, number>, slow = Object.entries(times).sort((a, b) => b[1] - a[1])[0][0];
  const dir = await mkdtemp(join(tmpdir(), 'madirig-runner-')), rest = ['a', 'b', 'c', 'd'];
  for (const n of [slow, ...rest]) await writeFile(join(dir, `${n}.test.js`), file(`이름-${n}`));
  const [one, two] = await Promise.all([1, 2].map(i => runner([dir, `--shard=${i}/2`])));
  // 차례대로 하나씩 나누면 오래 걸리는 파일의 몫에 b와 d가 함께 들어간다.
  assert.deepEqual([slow, ...rest].filter(n => one.out.includes(`✔ 이름-${n} `)), [slow], one.out);
  assert.deepEqual(rest.filter(n => two.out.includes(`✔ 이름-${n} `)), rest, two.out);
  // 파일 이름을 바꾸고 시간을 옮기지 않으면 그 파일은 가벼운 것으로 여겨진다.
  const have = new Set((await readdir(join(dirname(RUNNER), '..', 'tests'))).map(f => f.replace(/\.test\.ts$/, '')));
  assert.deepEqual(Object.keys(times).filter(n => !have.has(n)), []);
});

// 끝나지 않는 경우는 실행기의 5분 한도에 걸려야 끝나므로, 이 시험의 한도는 그보다 길게 둔다.
test('실행기: 떨어진 테스트, 읽히지 않는 파일, 빈 폴더, 틀린 몫은 실패로 끝난다', { timeout: 600_000 }, async () => {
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

test('실행기: --coverage는 테스트를 한 번만 돌리면서 지나간 줄을 .ts의 줄로 남기고, 떨어진 테스트는 그대로 실패로 끝난다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-runner-')), lcov = join(dir, 'out', 'lcov.info');
  const source = "interface A { x: number }\nexport const big = (a: A): string =>\n  a.x > 1\n    ? 'big'\n    : 'small';\nexport function pick(a: A): number {\n  if (a.x > 1)\n    return 1;\n  switch (a.x) {\n    case 1:\n      return 3;\n    default: return 2;\n  }\n}\n";
  // 아무것도 하지 않는 dist/의 파일 대신 표시를 넣은 사본을 읽는지도 함께 본다.
  await mkdir(join(dir, 'src')); await mkdir(join(dir, 'dist', 'src'), { recursive: true }); await writeFile(join(dir, 'package.json'), '{"type":"commonjs"}'); await writeFile(join(dir, 'src', 'pick.ts'), source); await writeFile(join(dir, 'src', 'never.ts'), 'export const x = 1;\n'); await writeFile(join(dir, 'dist', 'src', 'pick.js'), 'export const pick = 0, big = 0;\n');
  await writeFile(join(dir, 'a.test.js'), "const { test } = require('node:test'); test('줄', async () => { const m = await import('./dist/src/pick.js'); require('node:assert').deepEqual([m.pick({ x: 0 }), m.big({ x: 2 })], [2, 'big']); });\n");
  const run = (...more: string[]): Promise<{ code: number; out: string }> => new Promise(done => { const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; execFile(process.execPath, [RUNNER, dir, ...more], { env, cwd: dir }, (e, stdout, stderr) => done({ code: e ? Number(e.code) : 0, out: stdout + stderr })); });
  const r = await run(`--coverage=${lcov}`); assert.equal(r.code, 0, r.out); assert.equal(r.out.match(/✔ 줄/g)?.length, 1, r.out);
  const got = Object.fromEntries([...(await readFile(lcov, 'utf8')).matchAll(/^DA:(\d+),(\d+)$/gm)].map(m => [m[1], m[2]]));
  assert.match(await readFile(lcov, 'utf8'), /^SF:src\/pick\.ts\n/); assert.doesNotMatch(await readFile(lcov, 'utf8'), /never/, '부르지 않은 파일은 적지 않는다');
  assert.deepEqual([4, 5, 7, 8, 9, 11, 12].map(l => got[l]), ['1', '0', '1', '0', '1', '0', '1'], JSON.stringify(got)); assert.equal(got[1], undefined, '타입 줄은 세지 않는다');
  await writeFile(join(dir, 'b.test.js'), file('떨어짐', "throw new Error('no')")); assert.equal((await run(`--coverage=${lcov}`)).code, 1);
  assert.equal((await run('--coverage')).code, 2);
});

test('GitHub 설정: 몫 목록이 --shard의 몫 수와 맞아 빠지는 파일이 없다', async () => {
  const flow = await readFile(join(process.cwd(), '.github', 'workflows', 'test.yml'), 'utf8');
  const check = (text: string): boolean => {
    const list = /shard: \[([\d, ]+)\]/.exec(text)?.[1].split(',').map(Number) ?? [], total = Number(/--shard=\$\{\{ matrix\.shard \}\}\/(\d+)/.exec(text)?.[1]);
    return list.length === total && list.every((n, i) => n === i + 1);
  };
  assert.ok(check(flow));
  // 틀린 예: 몫 하나를 목록에서 빼면 그 몫의 파일은 아무도 돌리지 않는다.
  assert.equal(check(flow.replace('[1, 2, ', '[1, ')), false);
});
