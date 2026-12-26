// 저장소 밖의 실제 그림으로 고치기 전후를 견준다. 폴더의 모양은 npm run smoke와 같다.
// 쓰는 법: npm run compare -- <폴더> [--base main] [--out 폴더] [--refs 기준그림폴더] [--only 이름,...] [--jobs 4] [--no-vision]
// 종료 코드: 0 달라진 것 없음, 2 달라진 것, 멎은 캐릭터, 견주지 못한 캐릭터(기준 그림 없음)가 있음, 1 돌리지 못함.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, checkArgs, need, str } from '../dist/src/cli/args.js';
import { compare } from '../dist/tools/compare.js';

try {
  const a = parseArgs(['compare', ...process.argv.slice(2)]);
  checkArgs(a, ['base', 'out', 'refs', 'only', 'jobs', 'no-vision']);
  if (a.positional.length !== 1) throw new Error('그림 폴더 하나를 주세요: npm run compare -- <폴더>');
  const base = str(a.options.base) ?? 'main', root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const r = await compare(root, base, { dir: a.positional[0], refs: str(a.options.refs), out: str(a.options.out), only: str(a.options.only)?.split(','), jobs: need(a.options, 'jobs'), noVision: a.options['no-vision'] === true }, m => process.stderr.write(`${m}\n`));
  const say = [`${r.checked}개를 ${base}와 견줌. 판정이 달라진 캐릭터 ${r.status.length}, 파츠 그림이 달라진 캐릭터 ${r.parts.length}, 뼈대(rig.json)가 달라진 캐릭터 ${r.rigs.length}, 멎은 캐릭터 ${r.crashed.length}, 기준 그림이 없어 견주지 못한 캐릭터 ${r.unchecked.length}`,
    ...r.rigs.map(g => `- ${g.name}: ${g.files.join(', ')} 다름`), ...r.unchecked.map(n => `- ${n}: 견주지 못함 (기준 그림 없음)`),
    ...r.status.map(s => `- ${s.name}: ${s.before} → ${s.after}`), ...r.parts.flatMap(p => p.changes.map(c => `- ${p.name}/parts/${c.part}: ${c.how}`)), `결과: ${r.out} (달라진 그림은 diff/에 앞, 뒤, 달라진 점의 차례)`];
  process.stdout.write(`${say.join('\n')}\n`);
  process.exitCode = r.code;
} catch (e) {
  process.stderr.write(`견주지 못했어요: ${e.message}\n`);
  process.exitCode = 1;
}
