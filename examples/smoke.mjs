// 저장소 밖의 실제 그림으로 돌려 본다. 그림과 결과는 저장소 안에 둘 수 없다.
// 쓰는 법: npm run smoke -- <폴더> [--refs 기준그림폴더] [--out 폴더] [--expect 앞선 smoke.json] [--only 이름,...] [--jobs 4] [--no-vision] --body 체형 [--hand-kind 손종류]
// 폴더에는 <이름>_parts.png와 <이름>_ref.png를 둔다 (하위 폴더도 본다).
// 종료 코드: 0 문제없음, 2 막히거나 떨어지거나 앞선 결과와 달라진 것이 있음, 1 돌리지 못함.
import { parseArgs, checkArgs, need, str } from '../dist/src/cli/args.js';
import { smoke } from '../dist/src/cli/smoke.js';

try {
  const a = parseArgs(['smoke', ...process.argv.slice(2)]);
  checkArgs(a, ['refs', 'out', 'expect', 'only', 'jobs', 'no-vision', 'body', 'hand-kind']);
  if (!str(a.options.body)) throw new Error('--body 체형이 꼭 필요해요: arcobaleno_baby, child, teen, adult, large, special 가운데 하나를 주세요.');
  if (a.positional.length !== 1) throw new Error('그림 폴더 하나를 주세요: npm run smoke -- <폴더>');
  const r = await smoke({ dir: a.positional[0], refs: str(a.options.refs), out: str(a.options.out), expect: str(a.options.expect), only: str(a.options.only)?.split(','), jobs: need(a.options, 'jobs'), noVision: a.options['no-vision'] === true, body: str(a.options.body), handKind: str(a.options['hand-kind']) }, m => process.stderr.write(`${m}\n`));
  process.stdout.write(`${JSON.stringify(r)}\n`);
  process.exitCode = r.status === 'ok' ? 0 : 2;
} catch (e) {
  process.stdout.write(`${JSON.stringify({ status: 'error', error: e.message })}\n`);
  process.exitCode = 1;
}
