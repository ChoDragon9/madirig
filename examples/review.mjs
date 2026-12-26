// 검수에서 기계가 할 몫을 돌린다. 커밋한 것만 본다.
// 쓰는 법: npm run review -- [base]   base는 견줄 가지나 커밋 (기본 main). 결과는 out/review.md
//          node examples/review.mjs --ci   GitHub에서 견줄 곳을 스스로 고른다 (main은 마지막으로 통과한 커밋부터)
//          npm run review -- [base] --drawn   기계가 그린 그림의 앞뒤도 견준다 (3분쯤 더 걸린다. --ci에서는 늘 한다)
//          npm run review:coverage -- [base]   앞서 npm test -- --coverage=out/lcov.info가 남긴 결과로 지나가지 않은 줄만 본다. 결과는 out/review-coverage.md
// 종료 코드: 0 막을 것 없음, 2 막음이 있음, 1 돌리지 못함.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), t0 = Date.now();
/** 검수를 넣기 전의 main. main에서 통과한 커밋이 아직 없으면 여기부터 본다. */
const START = '4ab4b30173c98c6857367a8c57b516c4ef25aaa6';
/** GitHub에서 테스트를 돌리는 일마다의 한도: 8분. 작업 한도 20분 안에 두 번(고치기 전과 뒤)과 그림 견주기가 들어가게 정한 임시 값이다. */
const CI_LIMIT = 480_000;
async function ci() {
  const { ciBase } = await import('../dist/tools/git.js'), env = process.env;
  const passed = async sha => {
    const res = await fetch(`${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/commits/${sha}/check-runs?check_name=review&per_page=100`, { headers: { authorization: `Bearer ${env.GH_TOKEN}`, accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error(`앞선 검수 결과를 읽지 못했어요 (GitHub ${res.status})`);
    return (await res.json()).check_runs.some(c => c.conclusion === 'success');
  };
  return ciBase(root, { prBase: env.GITHUB_BASE_REF, branch: env.GITHUB_REF_NAME, start: START, passed });
}
try {
  // 타입 오류가 있어도 검수 도구는 만들어진다. 오류는 검수가 막음으로 알린다.
  spawnSync(process.execPath, [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', root], { stdio: 'ignore' });
  const { parseArgs, checkArgs, str } = await import('../dist/src/cli/args.js'), { review, summary, toMarkdown } = await import('../dist/tools/review.js'), { compareDrawn } = await import('../dist/tools/compare.js');
  const a = parseArgs(['review', ...process.argv.slice(2)]);
  // 켜고 끄는 옵션 뒤에 온 말은 견줄 곳이다 (--drawn main).
  for (const k of ['ci', 'drawn']) if (typeof a.options[k] === 'string') { a.positional.push(a.options[k]); a.options[k] = true; }
  checkArgs(a, ['coverage', 'ci', 'drawn'], ['ci', 'drawn']);
  if (a.positional.length > 1) throw new Error('견줄 가지나 커밋은 하나만 주세요: npm run review -- main');
  const lcov = str(a.options.coverage), base = a.options.ci === true ? await ci() : a.positional[0] ?? 'main', drawn = a.options.ci === true || a.options.drawn === true
    ? () => compareDrawn(root, base, {}, m => process.stderr.write(`${m}\n`)) : undefined;
  const r = await review(root, base, { lcov, drawn, limit: a.options.ci === true ? CI_LIMIT : undefined }), path = join(root, 'out', lcov ? 'review-coverage.md' : 'review.md');
  mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, toMarkdown(r, base, !!lcov));
  process.stdout.write(`${summary(r, path, root, (Date.now() - t0) / 1000)}\n`);
  process.exitCode = r.code;
} catch (e) {
  process.stderr.write(`검수를 돌리지 못했어요: ${e.message}\n`);
  process.exitCode = 1;
}
