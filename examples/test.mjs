// npm test가 부르는 실행기. node --test와 같은 테스트를 모두 돌리되, 코어 수만큼 한꺼번에 돌리고 오래 걸리는 파일을 먼저 시작한다.
//   node examples/test.mjs [테스트 폴더] [--shard=1/3]
// --shard는 파일을 몇 몫으로 나눠 한 몫만 돌린다 (GitHub에서 몫마다 다른 기계가 돌린다). 모든 몫을 합치면 모든 파일이다.
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';

/** 오래 걸리는 파일 (오래 걸리는 차례). 늦게 시작하면 마지막에 혼자 돌아서 전체가 늘어난다. 목록에 없어도 빠지지 않는다. */
const SLOW = ['run-gate', 'run', 'direction', 'run-direction', 'run-hands', 'run-names', 'run-scale', 'animate', 'run-size'];

const args = process.argv.slice(2);
const fail = why => { console.error(why); process.exit(2); };
let shard = { index: 1, total: 1 }, folder;
// 테스트 안에서 부르면 node:test가 아무것도 돌리지 않고 0으로 끝나니, 통과로 보이지 않게 막는다.
if (process.env.NODE_TEST_CONTEXT) fail('테스트 안에서는 돌릴 수 없어요 (NODE_TEST_CONTEXT가 있어요).');
for (const a of args) {
  const m = /^--shard=(\d+)\/(\d+)$/.exec(a);
  if (m) { shard = { index: Number(m[1]), total: Number(m[2]) }; if (!(shard.index >= 1 && shard.index <= shard.total)) fail(`--shard의 몫이 범위를 벗어났어요: ${a}`); }
  else if (a.startsWith('-')) fail(`모르는 옵션이에요: ${a}`);
  else if (folder) fail(`테스트 폴더는 하나만 받아요: ${folder}, ${a}`);
  else folder = a;
}
const dir = resolve(folder ?? 'dist/tests');
const rank = f => { const i = SLOW.indexOf(basename(f, '.test.js')); return i < 0 ? SLOW.length : i; };
const files = readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.test.js')).map(f => join(dir, f))
  .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))
  .filter((_, i) => i % shard.total === shard.index - 1);
if (!files.length) fail(`${dir}에 돌릴 테스트 파일이 없어요.`);
const stream = run({ files, concurrency: availableParallelism() });
stream.on('test:fail', d => { if (!d.todo) process.exitCode = 1; });
stream.compose(spec).pipe(process.stdout);
