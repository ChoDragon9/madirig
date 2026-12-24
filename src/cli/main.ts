// madirig 명령줄. 결과는 표준 출력에 JSON 한 덩어리, 진행 글은 표준 오류로.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseArgs, str } from './args.js';
import { explain, PROBLEMS } from '../core/problems.js';
import { doctor } from './doctor.js';
import { cmdSplit } from './split.js';

export const EXIT = { OK: 0, ERROR: 1, BELOW: 2, NEEDS_INPUT: 3 } as const;

export async function version(): Promise<string> {
  const here = dirname(fileURLToPath(import.meta.url));
  const pkg = JSON.parse(await readFile(join(here, '..', '..', '..', 'package.json'), 'utf8')) as { version: string };
  return pkg.version;
}

export function out(obj: unknown): void {
  process.stdout.write(JSON.stringify(obj) + '\n');
}
export function log(msg: string): void {
  process.stderr.write(msg + '\n');
}

const HELP = `madirig <명령> [옵션]

  run <파츠 이미지|폴더> [--ref 기준그림] [--out 폴더] [--answers 답.json] [--no-ask]
      분리 → 이름 → 관절 후보 → 조립 → 검수 → 재시도 → 3안 → 미리보기까지 한 번에
  split <파츠 이미지> [--out 폴더]      파츠만 나누고 번호 그림을 낸다
  check <rig.json>                      이미 있는 리그를 검수만 한다
  preview <rig.json> [--out 파일.webp]  리그의 동작 미리보기를 만든다
  export <rig.json> --format <형식>     다른 형식으로 내보낸다
  doctor                                실행 환경을 점검한다
  schema [rig|report|answers]           파일 형식을 출력한다
  explain <문제 코드>                   문제 코드의 뜻과 고치는 법
  --version

종료 코드: 0 합격한 안이 있음, 2 안은 냈지만 합격선 미달, 3 비서의 답이 필요함, 1 오류
`;

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  try {
    switch (args.command) {
      case 'version':
        process.stdout.write((await version()) + '\n');
        return EXIT.OK;
      case 'help':
        process.stdout.write(HELP);
        return EXIT.OK;
      case 'doctor': {
        const r = await doctor();
        out(r);
        return r.ok ? EXIT.OK : EXIT.ERROR;
      }
      case 'explain': {
        const code = args.positional[0];
        if (!code) { out({ status: 'ok', codes: Object.keys(PROBLEMS) }); return EXIT.OK; }
        const doc = explain(code);
        if (!doc) { out({ status: 'error', error: `모르는 문제 코드예요: ${code}`, codes: Object.keys(PROBLEMS) }); return EXIT.ERROR; }
        out({ status: 'ok', code: code.toUpperCase(), ...doc });
        return EXIT.OK;
      }
      case 'split':
        return await cmdSplit(args.positional[0], str(args.options.out));
      default:
        out({ status: 'error', error: `모르는 명령이에요: ${args.command}. madirig help를 보세요.` });
        return EXIT.ERROR;
    }
  } catch (e) {
    const err = e as Error;
    out({ status: 'error', error: err.message });
    if (process.env.MADIRIG_DEBUG) log(err.stack ?? '');
    return EXIT.ERROR;
  }
}
