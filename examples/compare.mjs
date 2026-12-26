// 저장소 밖의 실제 그림으로 고치기 전후를 견준다. 폴더의 모양은 npm run smoke와 같다.
// 쓰는 법: npm run compare -- <폴더> [--base main] [--out 폴더] [--refs 기준그림폴더] [--only 이름,...] [--jobs 4] [--no-vision]
//          npm run compare -- --drawn [--base main]   기계가 그린 그림으로 견준다 (실제 그림이 없는 GitHub에서도 돈다)
// 종료 코드: 0 달라진 것 없음, 2 달라진 것, 멎은 캐릭터, 견주지 못한 캐릭터(기준 그림 없음)가 있음, 1 돌리지 못함.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, checkArgs, need, str } from '../dist/src/cli/args.js';
import { changes, compare, compareDrawn } from '../dist/tools/compare.js';

try {
  const a = parseArgs(['compare', ...process.argv.slice(2)]), drawn = a.options.drawn !== undefined;
  if (typeof a.options.drawn === 'string') a.positional.push(a.options.drawn);
  checkArgs(a, drawn ? ['base', 'out', 'jobs', 'drawn'] : ['base', 'out', 'refs', 'only', 'jobs', 'no-vision'], ['drawn']);
  if (a.positional.length !== (drawn ? 0 : 1)) throw new Error('그림 폴더 하나를 주거나 --drawn을 주세요 (둘 다는 안 돼요): npm run compare -- <폴더>');
  const base = str(a.options.base) ?? 'main', root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), log = m => process.stderr.write(`${m}\n`), both = { out: str(a.options.out), jobs: need(a.options, 'jobs') };
  const r = drawn ? await compareDrawn(root, base, both, log) : await compare(root, base, { ...both, dir: a.positional[0], refs: str(a.options.refs), only: str(a.options.only)?.split(','), noVision: a.options['no-vision'] === true }, log);
  const say = r.code === 0 ? [`달라진 것 없음 (견준 곳: ${base}). 캐릭터 ${r.checked}개에서 run의 판정, 묻는 것, 파츠 그림, 뼈대, 조립 그림이 모두 같아요. animate, quad, export의 결과는 견주지 않았어요.`]
    : [`${r.checked}개를 ${base}와 견줌. 달라진 캐릭터 ${changes(r).length}, 멎은 캐릭터 ${r.crashed.length}, 기준 그림이 없어 견주지 못한 캐릭터 ${r.unchecked.length}. 아래 것만 맞는 변화인지 보면 돼요.`,
      ...changes(r).map(l => `- ${l}`), ...r.crashed.map(n => `- ${n}: 멎음`), ...r.unchecked.map(n => `- ${n}: 견주지 못함 (기준 그림 없음)`), `결과: ${r.out} (달라진 그림은 diff/에 앞, 뒤, 달라진 점의 차례)`];
  process.stdout.write(`${say.join('\n')}\n`);
  process.exitCode = r.code;
} catch (e) {
  process.stderr.write(`견주지 못했어요: ${e.message}\n`);
  process.exitCode = 1;
}
