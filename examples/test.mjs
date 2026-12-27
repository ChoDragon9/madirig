// npm test가 부르는 실행기. node --test와 같은 테스트를 모두 돌리되, 코어 수만큼 한꺼번에 돌리고 오래 걸리는 파일을 먼저 시작한다.
//   node examples/test.mjs [테스트 폴더] [--shard=1/10] [--coverage=<파일>]
// --shard는 파일을 몇 몫으로 나눠 한 몫만 돌린다 (GitHub에서 몫마다 다른 기계가 돌린다). 모든 몫을 합치면 모든 파일이다.
// 몫마다 걸리는 시간이 비슷하도록, 오래 걸리는 파일부터 지금까지 가장 가벼운 몫에 넣는다. 시간은 test-times.json에 있다 (GitHub에서 잰 초).
// --coverage는 같은 한 번의 실행에서, 지나간 줄을 lcov 파일로 남긴다 (npm run review:coverage가 읽는다).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';

/** 파일마다 걸리는 초. 늦게 시작하면 마지막에 혼자 돌아서 전체가 늘어난다. 목록에 없는 파일은 5초로 치고, 빠지지 않는다. */
const TIMES = JSON.parse(readFileSync(new URL('./test-times.json', import.meta.url), 'utf8'));

const args = process.argv.slice(2);
const fail = why => { console.error(why); process.exit(2); };
let shard = { index: 1, total: 1 }, folder, coverage;
// 테스트 안에서 부르면 node:test가 아무것도 돌리지 않고 0으로 끝나니, 통과로 보이지 않게 막는다.
if (process.env.NODE_TEST_CONTEXT) fail('테스트 안에서는 돌릴 수 없어요 (NODE_TEST_CONTEXT가 있어요).');
for (const a of args) {
  const m = /^--shard=(\d+)\/(\d+)$/.exec(a);
  if (m) { shard = { index: Number(m[1]), total: Number(m[2]) }; if (!(shard.index >= 1 && shard.index <= shard.total)) fail(`--shard의 몫이 범위를 벗어났어요: ${a}`); }
  else if (/^--coverage=./.test(a)) coverage = resolve(a.slice('--coverage='.length));
  else if (a.startsWith('-')) fail(`모르는 옵션이에요: ${a}`);
  else if (folder) fail(`테스트 폴더는 하나만 받아요: ${folder}, ${a}`);
  else folder = a;
}
const dir = resolve(folder ?? 'dist/tests');
const seconds = f => TIMES[basename(f, '.test.js')] ?? 5;
const all = readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.test.js')).map(f => join(dir, f)).sort((a, b) => seconds(b) - seconds(a) || (a < b ? -1 : 1));
const loads = Array.from({ length: shard.total }, () => ({ sum: 0, files: [] }));
for (const f of all) { const l = loads.reduce((a, b) => (b.sum < a.sum ? b : a)); l.sum += seconds(f); l.files.push(f); }
const { files } = loads[shard.index - 1];
if (!files.length) fail(`${dir}에 돌릴 테스트 파일이 없어요.`);
// 표시를 넣은 사본으로 돌린다. 테스트가 띄우는 명령들도 이 환경 값을 물려받는다.
const cover = coverage && (await import('../dist/tools/cover.js')).startCover(process.cwd());
if (cover) Object.assign(process.env, cover.env);
// 테스트마다 5분 한도를 둔다. 끝나지 않는 약속을 기다리는 테스트는 Node 판에 따라 스스로 끝나지 않고 매달릴 수 있어, 한도에 걸려 떨어지게 한다. 가장 오래 걸리는 테스트도 2분 남짓이다.
const stream = run({ files, concurrency: availableParallelism(), timeout: 300_000 });
stream.on('test:fail', d => { if (!d.todo) process.exitCode = 1; });
stream.compose(spec).pipe(process.stdout);
if (cover) stream.on('end', () => { mkdirSync(dirname(coverage), { recursive: true }); writeFileSync(coverage, cover.finish()); });
