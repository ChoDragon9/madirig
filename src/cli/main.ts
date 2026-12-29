// madirig 명령줄. 결과는 표준 출력에 JSON 한 덩어리, 진행 글은 표준 오류로.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseArgs, str, need, checkArgs, humanHands, checkHumanConfirm, checkHandReview } from './args.js';
import { explain, PROBLEMS } from '../core/problems.js';
import { doctor } from './doctor.js';
import { cmdSplit } from './split.js';
import { cmdRun } from './run.js';
import { cmdCheck, cmdPreview, cmdExport } from './rigfile.js';
import { cmdHandside } from './handside.js';
import { cmdAnimate } from './animate.js';
import { cmdMotionImport, cmdMotionList } from './motion.js';
import { SCHEMAS } from './schema.js';
import { cmdBundle } from './bundle.js';
import { cmdOverview } from './overview.js';
import { cmdQuad } from './quad.js';
import { cmdTemplate } from './template.js';

export const EXIT = { OK: 0, ERROR: 1, BELOW: 2, NEEDS_INPUT: 3, BLOCKED: 4, REVIEW: 5, UNJUDGED: 6 } as const;

export async function version(): Promise<string> {
  const here = dirname(fileURLToPath(import.meta.url));
  const pkg = JSON.parse(await readFile(join(here, '..', '..', '..', 'package.json'), 'utf8')) as { version: string };
  try { const head = (await readFile(join(here, '..', '..', '..', '.git', 'HEAD'), 'utf8')).trim();
    const ref = head.startsWith('ref: ') ? (await readFile(join(here, '..', '..', '..', '.git', head.slice(5)), 'utf8')).trim() : head;
    return `${pkg.version}+${ref.slice(0, 7)}`; } catch { return pkg.version; }
}

export function out(obj: unknown): void {
  process.stdout.write(JSON.stringify(obj) + '\n');
}
export function log(msg: string): void {
  process.stderr.write(msg + '\n');
}

const HELP = `madirig <명령> [옵션]

  run <파츠 이미지|폴더> --ref 기준그림 --body 체형 --hand-kind 손종류 [--out 폴더] [--answers 답.json] [--no-ask] [--no-preview] [--no-vision] [--no-cache] [--human-hand 번호=right|left|none,... --human-confirm 기록.json] [--made-by 만든쪽 --hand-review 기록.json] [--require-structure]
      분리 → 이름 → 사전 검수 → 관절 후보 → 조립 → 검수 → 재시도 → 3안 → 미리보기 → 수정 가이드까지 한 번에
      기준 그림(조립된 전신 그림)은 꼭 있어야 한다. <이름>_ref.png가 입력 옆에 있으면 --ref 없이도 자동으로 쓴다
      리깅 전에 손 좌우(손 인식 모델), 팔꿈치 방향, 팔의 위아래, 발끝 방향, 보는 쪽, 파츠의 좌우(기준 그림과 견줌)를
      검수하고 정상이 아니면 리깅하지 않는다. 소품을 붙일 곳을 가리지 못하면 어림으로 붙이지 않고 묻는다
      --no-vision을 주면 손 인식 모델을 쓰지 않는다. 그러면 좌우가 있는 손은 모두 --human-hand가 있어야 리깅한다
      --human-hand는 모델이 가리지 못한 손을 사용자가 debug/hands.webp로 직접 보고 확인한 쪽이다 (예: --human-hand 8=left,9=right). 손처럼 보이는데
      손이 아닌 이름이 붙은 조각은 사용자가 손이 아니라고 확인하면 none (예: --human-hand 11=none)
      답 파일(--answers)에 적은 손 좌우만으로는 통과하지 않는다. 비서는 사용자가 정해 준 쪽만 이 옵션에 옮긴다
      입력·답·체형·옵션·버전이 안 바뀌면 이전 결과를 재사용한다 (출력 cached: true). 다시 계산하려면 --no-cache를 준다
      --body는 필수다: arcobaleno_baby(아르코발레노 아기), child(어린이), teen(청소년), adult(성인), large(거구·로봇), special(특수) 가운데 하나로, 비율 게이트 범위를 정한다. 없으면 실행을 거부한다
      --hand-kind도 필수다: bare(맨손), glove(장갑·권투장갑·붕대), mech(로봇·금속·갑옷 손) 가운데 하나로, 손 좌우·크기 기준을 정한다. 없으면 실행을 거부한다
      장갑·기계 손은 손 인식 모델이 못 알아보는 것이 정상이라, 엄지 쪽·보이는 면·표식(장갑 솔기·패드, 기계 손 판) 증거 두 가지 이상이 같은 쪽을 가리켜야 하고,
      검수자가 debug/hands.webp를 보고 남긴 확인 기록(--hand-review)이 있어야 리깅한다 (모델 판정이 증거와 맞으면 기록 없이도 된다). 이 길로 지나간 손은 점수 상한 94.9
      장갑·기계 손은 만든 쪽 이름(--made-by, 예: --made-by 말랑)이 필수다. 검수자 이름과 같으면 기록을 거부하고, 두 이름은 보고서에 남는다.
      이름이 다르다는 것만으로 기록을 검수자가 썼다고 증명되지는 않는다. 장갑·기계 손은 사용자 확인(--human-hand) 경로에서도 증거 두 가지 검사를 건너뛰지 않는다
      머리+몸통 합본은 답 파일 parts에 head_torso라고 선언하고 {"head_torso":{"neck":비율}}로 목 경계(턱 아래 목이 시작하는 높이, 파츠 상자 위쪽부터의 비율)를 적는다.
      합본 선언이 있을 때만 head와 torso가 따로 없어도 되고, 따로 그린 머리·몸통과 같이 있으면 막는다. 표정본은 head_torso_<표정>으로 선언하며 몸통이 기본본과 같아야 한다. 머리만 따로 흔드는 모션은 없다
      구간 파츠는 답 파일 parts에 upper_arm_R/L, forearm_R/L, thigh_R/L, shin_R/L, foot_R/L로 선언한다. 팔은 위팔+아래팔, 다리는 허벅지+정강이+발이 다 있어야 팔다리로 인정하고,
      일부만 있으면 막으며, 통째 arm_R/leg_R와 같이 있어도 막는다. 위팔÷아래팔·허벅지÷정강이 비율이 0.5~2배(임시 값)를 벗어나면 막는다. 통과한 구간은 겹침을 두고 이어 붙여 합본 arm_R/leg_R로 리깅하고 보고서 segments에 구간 길이·비율을 남긴다
      구조 잠금은 답 파일 structure로 선언한다 (말랑 템플릿 기대값 형식: template, canvas, boxes, joints, ratios, reference{id, hash}).
      --require-structure를 주면 structure 선언과 reference.id(또는 reference.hash)가 없을 때 막고, 선언이 있으면 boxes를 캔버스 대비 비율로 환산해 실제 상자·경계·관절 자리와 대조해 허용 오차(임시 값, 실측으로 확정)를 넘으면 막는다.
      참조 그림 고정은 그림체·정체성 고정용이라 비율·손 크기 검사는 그대로 유지되며, 구조 잠금 선언이 그 검사를 대체하거나 우회하지 않는다
  animate <파츠 이미지|run 결과 폴더|rig.json> [--style 묶음] [--setup 설정.json] [--motions 파일,...] [--only 동작,...] [--out 폴더] [--height 640] [--candidate 1]
      리그에 동작을 입히고 검사해서 게임에 넣는 폴더(game/)와 확인용 페이지(demo.html)를 만든다. 이미지를 주면 run부터 한다
      손과 팔의 방향 검수를 통과하지 못한 그림에는 동작을 입히지 않는다. run의 옵션(--ref, --answers 등)도 쓸 수 있다
  bundle <run 결과 폴더> [--out 파일.html] [--candidate 1] [--motion]
      한 캐릭터의 보고서와 그림을 HTML 한 파일로 묶는다. 보고서가 가리키는 파일이 없으면 묶지 않고 이름을 말한다
      움직이는 미리보기는 용량이 커서 빼고, --motion을 주면 고른 안의 것만 넣는다
  overview <run 결과 폴더들|그 폴더들이 든 폴더> [--out 파일.webp]
      여러 캐릭터를 한 장에 그린다. 조립한 모습과 기준 그림을 나란히 놓고 오류, 답할 것, 재지 못한 것의 수를 적는다
      리깅하지 못한 캐릭터도 까닭과 함께 칸을 차지한다
  motion list [묶음]                    기본 동작 묶음과 그 안의 동작을 본다
  motion import <파일.bvh|.glb|.gltf> [--out 파일] [--clip 이름] [--name 이름] [--from 초] [--to 초] [--loop|--no-loop] [--hit 초|auto] [--turn fixed|follow] [--map 관절.json]
      밖에서 받은 사람 동작을 옆모습 동작으로 바꾼다
  handside <손 그림> [--axis 도]        손 그림 한 장이 오른손인지 왼손인지 손 인식 모델로 가린다
      --axis는 손목에서 손끝으로 가는 방향 (0 오른쪽, 90 아래, 270 위). 없으면 윤곽에서 찾는다
  split <파츠 이미지> [--out 폴더]      파츠만 나누고 번호 그림을 낸다
  template [--out 파일.png] [--height 1248] [--parts 이름,...] [--body 체형]
      파츠 요청 템플릿 그림을 뽑는다. 파츠마다 경계 상자(점선)와 관절 위치 점(빨간 점)을 전신 키 기준 같은 배율로 찍는다.
      생성기에 파츠 시트를 요청할 때 같이 주면 배율·손 크기·관절 자리 문제를 줄인다. 최종 그림에는 선·점·글자를 남기지 말라고 함께 안내한다
  check <rig.json> [--answers 답.json]  리그 파일의 뼈, 숫자, 웨이트, 굽힌 메시, 검사한 각도, 가만히 세운 그림을 검사한다
  quad <네발동작.json> [--answers 답.json]  네발 동물(개, 고양이, 말, 옆모습) 동작을 검사한다. 리깅은 하지 않는다 (형식은 docs/QUAD.md)
  preview <rig.json> [--out 파일.webp] [--poses 파일.webp]  리그의 동작 미리보기를 만든다
  export <rig.json> --format joints|bones  관절 자리(입력 그림 px)나 뼈 위치를 내보낸다
  doctor                                실행 환경을 점검한다
  schema [rig|parts|report|answers|motion|setup|character|exit_codes]  파일 형식을 출력한다
  explain <문제 코드>                   문제 코드의 뜻과 고치는 법
  --version

종료 코드: 0 합격한 안이 있음, 2 안은 냈지만 불합격 (animate는 리그나 동작이 기준 아래),
           5 오류는 없지만 그림을 보고 답해야 합격 (확인 필요), 6 재지 못한 검사가 있음 (판정 못 함),
           3 비서의 답이나 기준 그림이 필요함 (리깅 안 함),
           4 해부학 사전 검수 불합격 (손, 팔, 머리, 몸통, 다리가 몸에 맞지 않는 방향이라 리깅 안 함), 1 오류
`;

const RUN = ['out', 'name', 'ref', 'answers', 'no-ask', 'no-preview', 'no-vision', 'human-hand', 'human-confirm', 'hand-kind', 'hand-review', 'made-by', 'max-refine', 'key-tolerance', 'body', 'no-cache', 'require-structure'];
/** 명령마다 쓸 수 있는 옵션. motion은 하위 명령마다 달라서 따로 본다. */
const OPTIONS: Record<string, string[]> = {
  run: RUN, animate: [...RUN, 'style', 'setup', 'motions', 'only', 'candidate', 'height'], split: ['out'], check: ['answers'], quad: ['answers'], preview: ['out', 'poses', 'width', 'height'], export: ['format'],
  handside: ['axis'], template: ['out', 'height', 'parts', 'body'], bundle: ['out', 'candidate', 'motion'], overview: ['out'], doctor: [], explain: [], schema: [],
};

/** --human-hand 값과 사용자 확인 기록 파일을 대조한다. 기록이 없으면 거부한다. */
async function checkedHumanHands(options: Record<string, string | boolean>): Promise<{ hands: ReturnType<typeof humanHands>; confirm: ReturnType<typeof checkHumanConfirm> }> {
  const hands = humanHands(options);
  if (!hands || !Object.keys(hands).length) return { hands, confirm: undefined };
  const file = str(options['human-confirm']);
  if (!file) { checkHumanConfirm(hands, undefined); return { hands, confirm: undefined }; }
  let record: unknown;
  try { record = JSON.parse(await readFile(file, 'utf8')); } catch { throw new Error(`사용자 확인 기록 파일을 읽을 수 없어요: ${file}`); }
  return { hands, confirm: checkHumanConfirm(hands, record) };
}

/** --hand-review 기록 파일을 읽어 모양을 살핀다. 지문·증거 대조는 run이 한다. */
async function checkedHandReview(options: Record<string, string | boolean>): Promise<ReturnType<typeof checkHandReview> | undefined> {
  const file = str(options['hand-review']);
  if (!file) return undefined;
  let record: unknown;
  try { record = JSON.parse(await readFile(file, 'utf8')); } catch { throw new Error(`검수자 확인 기록 파일을 읽을 수 없어요: ${file}`); }
  return checkHandReview(record);
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  try {
    // 도움말을 달라는 것은 어느 명령에서든 들어준다.
    if (args.options.help === true) { process.stdout.write(HELP); return EXIT.OK; }
    if (args.command in OPTIONS) checkArgs(args, OPTIONS[args.command], ['human-hand']); // --human-hand의 값은 humanHands()가 살핀다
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
      case 'template':
        return await cmdTemplate({ out: str(args.options.out), height: need(args.options, 'height'), parts: (str(args.options.parts) ?? '').split(',').map(q => q.trim()).filter(Boolean), body: str(args.options.body) as never });
      case 'split':
        return await cmdSplit(args.positional[0], str(args.options.out));
      case 'run': {
        const input = args.positional[0];
        if (!input) { out({ status: 'error', error: '파츠 이미지나 폴더 경로를 주세요. 예: madirig run lumino_parts.png' }); return EXIT.ERROR; }
        const checked = await checkedHumanHands(args.options);
        return await cmdRun({
          input, ref: str(args.options.ref), out: str(args.options.out), answers: str(args.options.answers), name: str(args.options.name),
          noAsk: args.options['no-ask'] === true, noPreview: args.options['no-preview'] === true, noVision: args.options['no-vision'] === true, humanHands: checked.hands, humanConfirm: checked.confirm,
          maxRefine: need(args.options, 'max-refine') ?? 40, keyTolerance: need(args.options, 'key-tolerance'), body: str(args.options.body) as never, handKind: str(args.options['hand-kind']) as never, handReview: await checkedHandReview(args.options), madeBy: str(args.options['made-by']), noCache: args.options['no-cache'] === true, requireStructure: args.options['require-structure'] === true,
        });
      }
      case 'animate': {
        const input = args.positional[0];
        if (!input) { out({ status: 'error', error: '파츠 이미지, run의 결과 폴더, rig.json 중 하나를 주세요. 예: madirig animate lumino_parts.png --style child_lantern' }); return EXIT.ERROR; }
        const height = need(args.options, 'height') ?? 640, candidate = need(args.options, 'candidate') ?? 1;
        if (!(height >= 64 && height <= 2048)) throw new Error(`--height는 64에서 2048 사이여야 해요 (${height}).`);
        const list = (v: string | boolean | undefined): string[] => (str(v) ?? '').split(',').map(q => q.trim()).filter(Boolean);
        const checked = await checkedHumanHands(args.options);
        return await cmdAnimate({
          input, out: str(args.options.out), name: str(args.options.name), style: str(args.options.style), setup: str(args.options.setup), motions: list(args.options.motions),
          only: list(args.options.only).length ? list(args.options.only) : undefined, candidate, height: Math.round(height), noPreview: args.options['no-preview'] === true,
          run: {
            ref: str(args.options.ref), answers: str(args.options.answers), noAsk: args.options['no-ask'] === true, noVision: args.options['no-vision'] === true, humanHands: checked.hands, humanConfirm: checked.confirm, maxRefine: need(args.options, 'max-refine') ?? 40,
            keyTolerance: need(args.options, 'key-tolerance'), body: str(args.options.body) as never, handKind: str(args.options['hand-kind']) as never, handReview: await checkedHandReview(args.options), madeBy: str(args.options['made-by']), noCache: args.options['no-cache'] === true, requireStructure: args.options['require-structure'] === true,
          },
        });
      }
      case 'motion': {
        const [sub, what] = args.positional, opt = (k: string): number | undefined => need(args.options, k);
        checkArgs(args, sub === 'import' ? ['out', 'clip', 'map', 'name', 'title', 'from', 'to', 'fps', 'loop', 'no-loop', 'turn', 'hit'] : [], ['hit']);
        if (sub === 'list') return await cmdMotionList(what);
        if (sub === 'import' && what) {
          const turn = str(args.options.turn); if (turn && turn !== 'fixed' && turn !== 'follow') { out({ status: 'error', error: '--turn에는 fixed나 follow를 주세요.' }); return EXIT.ERROR; }
          return await cmdMotionImport({
            file: what, out: str(args.options.out), clip: str(args.options.clip), map: str(args.options.map), name: str(args.options.name), title: str(args.options.title), from: opt('from'), to: opt('to'), fps: opt('fps'),
            loop: args.options.loop === true ? true : args.options['no-loop'] === true ? false : undefined, turn: turn as 'fixed' | 'follow' | undefined, hit: args.options.hit === 'auto' || args.options.hit === true ? 'auto' : opt('hit'),
          });
        }
        out({ status: 'error', error: 'madirig motion list [묶음] 또는 madirig motion import <파일.bvh|.glb|.gltf>로 써 주세요.' }); return EXIT.ERROR;
      }
      case 'bundle': {
        if (args.positional.length > 1) throw new Error('bundle은 한 번에 결과 폴더 하나만 묶어요. 여러 명을 한 장에 보려면 overview를 쓰세요.');
        return await cmdBundle(args.positional[0], { out: str(args.options.out), candidate: need(args.options, 'candidate'), motion: args.options.motion === true });
      }
      case 'overview':
        return await cmdOverview(args.positional, str(args.options.out));
      case 'handside':
        return await cmdHandside(args.positional[0], need(args.options, 'axis'));
      case 'check':
        return await cmdCheck(args.positional[0], str(args.options.answers));
      case 'quad':
        if (args.positional.length > 1) throw new Error('quad는 한 번에 파일 하나만 검사해요.');
        return await cmdQuad(args.positional[0], str(args.options.answers));
      case 'preview':
        return await cmdPreview(args.positional[0], str(args.options.out), str(args.options.poses), need(args.options, 'width') ?? 340, need(args.options, 'height') ?? 440);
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
