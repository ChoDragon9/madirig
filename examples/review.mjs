// 검수에서 기계가 할 몫을 돌린다. 커밋한 것만 본다.
// 쓰는 법: npm run review -- [base]   base는 견줄 가지나 커밋 (기본 main). 결과는 out/review.md
//          npm run review:coverage -- [base]   앞서 npm test -- --coverage=out/lcov.info가 남긴 결과로 지나가지 않은 줄만 본다. 결과는 out/review-coverage.md
// 종료 코드: 0 막을 것 없음, 2 막음이 있음, 1 돌리지 못함.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), t0 = Date.now();
try {
  // 타입 오류가 있어도 검수 도구는 만들어진다. 오류는 검수가 막음으로 알린다.
  spawnSync(process.execPath, [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', root], { stdio: 'ignore' });
  const { parseArgs, checkArgs, str } = await import('../dist/src/cli/args.js'), { review, summary, toMarkdown } = await import('../dist/tools/review.js');
  const a = parseArgs(['review', ...process.argv.slice(2)]); checkArgs(a, ['coverage']);
  if (a.positional.length > 1) throw new Error('견줄 가지나 커밋은 하나만 주세요: npm run review -- main');
  const lcov = str(a.options.coverage), base = a.positional[0] ?? 'main', r = await review(root, base, { lcov }), path = join(root, 'out', lcov ? 'review-coverage.md' : 'review.md');
  mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, toMarkdown(r, base, !!lcov));
  process.stdout.write(`${summary(r, path, root, (Date.now() - t0) / 1000)}\n`);
  process.exitCode = r.code;
} catch (e) {
  process.stderr.write(`검수를 돌리지 못했어요: ${e.message}\n`);
  process.exitCode = 1;
}
