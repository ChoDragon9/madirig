// madirig 명령줄. 결과는 표준 출력에 JSON 한 덩어리, 진행 글은 표준 오류로.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseArgs, str, num } from './args.js';
import { explain, PROBLEMS } from '../core/problems.js';
import { doctor } from './doctor.js';
import { cmdSplit } from './split.js';
import { cmdRun } from './run.js';
import { cmdCheck, cmdPreview, cmdExport } from './rigfile.js';
import { cmdHandside } from './handside.js';
import { SCHEMAS } from './schema.js';

export const EXIT = { OK: 0, ERROR: 1, BELOW: 2, NEEDS_INPUT: 3, BLOCKED: 4 } as const;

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

  run <파츠 이미지|폴더> --ref 기준그림 [--out 폴더] [--answers 답.json] [--no-ask] [--no-preview] [--no-vision]
      분리 → 이름 → 사전 검수 → 관절 후보 → 조립 → 검수 → 재시도 → 3안 → 미리보기 → 수정 가이드까지 한 번에
      기준 그림(조립된 전신 그림)은 꼭 있어야 한다. <이름>_ref.png가 입력 옆에 있으면 --ref 없이도 자동으로 쓴다
      리깅 전에 손 좌우(손 인식 모델), 팔꿈치 방향, 팔의 위아래, 발끝 방향, 보는 쪽, 파츠의 좌우(기준 그림과 견줌)를
      검수하고 정상이 아니면 리깅하지 않는다. 소품을 붙일 곳을 가리지 못하면 어림으로 붙이지 않고 묻는다
      --no-vision을 주면 손 인식 모델을 쓰지 않고 눈 확인 답으로만 손 좌우를 정한다
  handside <손 그림> [--axis 도]        손 그림 한 장이 오른손인지 왼손인지 손 인식 모델로 가린다
      --axis는 손목에서 손끝으로 가는 방향 (0 오른쪽, 90 아래, 270 위). 없으면 윤곽에서 찾는다
  split <파츠 이미지> [--out 폴더]      파츠만 나누고 번호 그림을 낸다
  check <rig.json>                      리그 파일의 구조, 웨이트, 가동 범위, 굽힘 변형을 검사한다
  preview <rig.json> [--out 파일.webp] [--poses 파일.webp]  리그의 동작 미리보기를 만든다
  export <rig.json> --format joints|bones  관절 자리(입력 그림 px)나 뼈 위치를 내보낸다
  doctor                                실행 환경을 점검한다
  schema [rig|report|answers|exit_codes]  파일 형식을 출력한다
  explain <문제 코드>                   문제 코드의 뜻과 고치는 법
  --version

종료 코드: 0 합격한 안이 있음, 2 안은 냈지만 합격선 미달, 3 비서의 답이나 기준 그림이 필요함 (리깅 안 함),
           4 해부학 사전 검수 불합격 (손, 팔, 머리, 몸통, 다리가 몸에 맞지 않는 방향이라 리깅 안 함), 1 오류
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
      case 'run': {
        const input = args.positional[0];
        if (!input) { out({ status: 'error', error: '파츠 이미지나 폴더 경로를 주세요. 예: madirig run lumino_parts.png' }); return EXIT.ERROR; }
        return await cmdRun({
          input, ref: str(args.options.ref), out: str(args.options.out), answers: str(args.options.answers), name: str(args.options.name),
          noAsk: args.options['no-ask'] === true, noPreview: args.options['no-preview'] === true, noVision: args.options['no-vision'] === true,
          maxRefine: num(args.options['max-refine'], 40), keyTolerance: str(args.options['key-tolerance']) ? num(args.options['key-tolerance'], 110) : undefined,
        });
      }
      case 'handside':
        return await cmdHandside(args.positional[0], str(args.options.axis) !== undefined ? num(args.options.axis, 270) : undefined);
      case 'check':
        return await cmdCheck(args.positional[0]);
      case 'preview':
        return await cmdPreview(args.positional[0], str(args.options.out), str(args.options.poses), num(args.options.width, 340), num(args.options.height, 440));
      case 'export':
        return await cmdExport(args.positional[0], str(args.options.format));
      case 'schema': {
        const which = args.positional[0];
        if (!which) { out({ status: 'ok', schemas: Object.keys(SCHEMAS) }); return EXIT.OK; }
        if (!(which in SCHEMAS)) { out({ status: 'error', error: `모르는 형식 이름이에요: ${which}`, schemas: Object.keys(SCHEMAS) }); return EXIT.ERROR; }
        out({ status: 'ok', schema: which, ...(SCHEMAS[which] as object) });
        return EXIT.OK;
      }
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
