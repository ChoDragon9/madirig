// run: 분리 → 이름 → 관절 후보 → 조립 → 검수 → 재시도 → 3안 → 미리보기 → 보고서.
import { basename, dirname, extname, join, resolve } from 'node:path';
import { mkdir, writeFile, readFile, rm, rename, stat, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadInput, receivedRecord, partsAbout } from '../io/input.js';
import { readRaster, writePng, writeWebp, writeAnimatedWebp, sha256File, rasterHash } from '../io/image.js';
import { numberedSheet, referenceOverlay, handsSheet } from '../io/debug.js';
import { readParts, applyNameAnswers, NamingResult, roster, RosterEntry, extraParts, hiddenHands, mayHideHand, HiddenHand } from '../core/naming.js';
import { analyze, Analysis, PartInfo, SIDES } from '../core/assemble.js';
import { handLandmarks, HandLandmarks } from '../core/landmarks.js';
import { anatomyGate, gateShow, rosterItems, gateLookId, lookAnswer, torsoDoubt, HAND_SEEN, HAND_REVERSED, handAsymmetry, HAND_SYMMETRIC, HandInput, LimbInput, HandModelVerdict, AnatomyResult } from '../core/anatomy.js';
import type { AnatomyItem, HumanHand } from '../core/anatomy.js';
import { fingerprint } from '../core/verdict.js';
import { directionGate, referenceFacesOtherWay, needsFacingCheck, DIR_MARGIN } from '../core/direction.js';
import { limbOrder } from '../core/order.js';
import { mirrorRaster } from '../core/raster.js';
import { checkReference } from '../core/refcheck.js';
import { classifyHandBothWays, handDirection } from '../vision/handside.js';
import { isNeutralKey, PARTS_NOTE } from '../core/split.js';
import { prepareRef, dumpMatchCache, loadMatchCache } from '../core/refmatch.js';
import { placeWithReference, PlaceResult } from '../solve/place.js';
import { SCALE_GAP, measureProportions } from '../solve/proportion.js';
import { joinedInReference } from '../solve/contact.js';
import { Solver, SolveResult, SolvedRig, pickOf } from '../solve/solve.js';
import { BODY_TYPES, BODY_KO, type BodyType } from '../solve/bodysize.js';
import { HAND_KINDS, HAND_KO, evidenceVerdict, samePerson, type HandKind, type HandReview } from '../core/handkind.js';
import { checkHeadTorso, variantExpression, type HeadTorsoInfo } from '../core/headtorso.js';
import { checkStructureLock, type StructureLockInfo } from '../core/structure.js';
import { checkSegments, mergeSegments, SEGMENT_LIMBS, isSegmentName, type SegmentsInfo } from '../core/segments.js';
import { measurePart } from '../core/measure.js';
import { RigidInput } from '../solve/checks.js';
import { renderPreview, sideBySide, posesSheet, seamsSheet, bendsSheet, FrameSet } from '../render/preview.js';
import { GRADE_KO, LOOK_OPTIONS, lookId } from '../core/verdict.js';
import { MAX_SCREEN_HEIGHT } from '../core/screen.js';
import { sheetLines, nameLines, layerLines } from '../core/received.js';
import { buildReport, reportMarkdown, blockedMarkdown, bestStatus, Question, Answers, RunReport, itemPartKo } from './report.js';
import { keepResize, writeFixGuide, HandWrong } from '../guide/guide.js';
import { out, log, EXIT, version } from './main.js';

export interface RunOptions {
  input: string;
  ref?: string;
  out?: string;
  answers?: string;
  noAsk: boolean;
  name?: string;
  maxRefine: number;
  noPreview: boolean;
  /** 손 인식 모델을 쓰지 않는다 (그러면 좌우가 있는 손은 모두 humanHands의 확인이 있어야 리깅한다). */
  noVision?: boolean;
  /** 사용자가 직접 보고 확인한 손 (--human-hand). 파츠 번호 → 그려진 손의 쪽, 손이 아니면 none. 비서가 쓰는 답 파일로는 줄 수 없다. */
  humanHands?: Record<string, HumanHand>;
  /** 사용자 확인 기록 (--human-confirm). 입력 해시와 대조하고 보고서에 남긴다. */
  humanConfirm?: { by: 'user'; at: string; input_sha256: string; hands: Record<string, HumanHand> };
  keyTolerance?: number;
  /** 체형 종류 (--body). 없으면 등신으로 자동 판정한다. */
  body?: BodyType;
  /** 손 종류 (--hand-kind). 없으면 실행을 거부한다. glove·mech는 증거 두 가지와 검수자 확인 기록이 있어야 리깅한다. */
  handKind?: HandKind;
  /** 검수자 확인 기록 (--hand-review). 입력 지문·손 종류·증거 답과 대조하고 보고서에 남긴다. */
  handReview?: HandReview;
  /** 만든 쪽 이름 (--made-by). 장갑·기계 손이면 필수다. 검수자 이름과 같으면 검수 기록을 거부하고, 보고서에 남긴다. */
  madeBy?: string;
  /** 전체 결과 재사용 캐시를 쓰지 않는다 (--no-cache). */
  noCache?: boolean;
  /** 구조 잠금 모드 (--require-structure). structure 선언과 structure.reference.id(또는 reference.hash) 선언이 없으면 막는다. 비율·손 검사는 그대로 유지된다. */
  requireStructure?: boolean;
}

/**
 * 눈으로 보고 한 답을 그 그림에 묶는 지문. 입력 그림의 해시들과 기준 그림의 sha256으로 만든다.
 * 입력이 시트 한 장이면 그 파일의 sha256, 파츠 폴더면 파츠마다 '파일 이름:그림의 해시'다 (폴더는 다시 받은 파츠를 다듬어 고쳐 쓰므로 파일이 아니라 읽어 들인 그림으로 잰다).
 * 폴더에서는 파일 이름이 파츠 이름이라, 이름을 빼면 두 파일의 그림이 서로 바뀌어도 지문이 같아 옛 답이 쓰인다.
 * 파츠 그림이나 기준 그림을 하나라도 바꾸면 달라져서 질문 이름이 바뀌고, 옛 그림을 보고 한 답은 쓰이지 않는다.
 */
export function lookAbout(inputShas: string[], refSha: string): string {
  return fingerprint([...inputShas].sort().join(',') + '|' + refSha);
}

/**
 * 눈 확인 질문(앞뒤 머리, 시점, 자리)의 이름. look_ 질문처럼 본 그림의 지문을 붙여, 그림이 바뀌면 옛 답이 쓰이지 않는다.
 * hair는 어느 조각이 앞머리이고 뒷머리인지, place는 그 파츠와 붙는 파츠의 조각, 그리고 옮긴 값(nudge)에도 묶는다.
 */
const eyeId = (name: string, about: string): string => `${name}_${fingerprint(`${name}|${about}`).slice(0, 8)}`;
export const viewId = (about: string): string => eyeId('view', about);
export const hairId = (about: string, front: number, back: number): string => eyeId('hair', `${about}#${front}-${back}`);
export const placeId = (about: string, part: string, piece: number, anchor: number, moved?: Nudge): string => eyeId(`place_${part}`, `${about}#${piece}-${anchor}${moved ? `@${moved.dx},${moved.dy},${moved.scale}` : ''}`);
interface Nudge { dx: number; dy: number; scale: number }
/** 답 파일의 nudge를 살핀다. 글자로 적은 숫자("120")는 더할 때 이어 붙어 엉뚱한 자리가 되므로, 숫자가 아니면 멈추고 알린다. 빈 칸은 옮기지 않는 값이다. */
function checkNudge(nudge: unknown): void {
  if (nudge === undefined || nudge === null) return;
  const how = '{ "hair_back": { "dx": 0, "dy": -10, "scale": 1 } }처럼 적어 주세요.', object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!object(nudge)) throw new Error(`answers.json의 nudge를 읽을 수 없어요 (${JSON.stringify(nudge)}). ${how}`);
  for (const [part, n] of Object.entries(nudge)) {
    if (!object(n)) throw new Error(`answers.json의 nudge에서 ${part}의 값을 읽을 수 없어요 (${JSON.stringify(n)}). ${how} 옮기지 않으려면 ${part}를 지우세요.`);
    const other = Object.keys(n).filter(k => !['dx', 'dy', 'scale'].includes(k));
    if (other.length) throw new Error(`answers.json의 nudge에서 ${part}에 적은 ${other.join(', ')}는 쓸 수 없는 이름이에요. dx, dy, scale만 적을 수 있어요.`);
    for (const k of ['dx', 'dy', 'scale']) if (n[k] !== undefined && !(Number.isFinite(n[k]) && (k !== 'scale' || (n[k] as number) > 0))) throw new Error(`answers.json의 nudge에서 ${part}의 ${k}는 ${k === 'scale' ? '0보다 큰 ' : ''}숫자여야 해요 (지금 ${JSON.stringify(n[k])}).${typeof n[k] === 'string' ? ' 따옴표 없이 적어 주세요.' : ''}`);
  }
}
/** 지금 그림과 이름에 맞는 눈 확인 질문의 이름과, 답 파일의 값으로 옮긴 파츠. */
interface EyeKeys { about: string; hair: string; view: string; moved: Map<string, Nudge>; /** parts 답이 지금 파일들을 보고 적은 것이 아니라 쓰지 않았다. */ stale?: boolean }

const STALE_NAMES = 'answers.json의 parts를 쓰지 않았어요: 지금 파일들을 보고 적은 답인지 알 수 없어요 (앞 실행에서 파일 이름이 바뀌면 같은 번호가 다른 그림을 가리켜요). debug/numbered.webp를 보고 answers.template.json의 parts를 고치고 parts_about은 그대로 두세요. 바꿀 것이 없으면 parts를 {}로 비우세요.';

/**
 * 답을 받지 못한 이름: 확신이 낮게 붙인 몸 파츠와 이름 없는 소품. 답으로 적은 파츠는 확신이 1이 되어 빠진다.
 * 답 틀의 빈 parts({})는 답이 아니다. 남아 있으면 --no-ask로 끝까지 가도 합격으로 치지 않는다.
 */
function openNames(names: NamingResult, answers: Answers, eye: EyeKeys): number[] {
  // 앞머리와 뒷머리는 제 질문(hair)에 답하면 확인한 것이다.
  const hairSeen = answers.checks?.[eye.hair] === 'ok' || answers.checks?.[eye.hair] === 'swapped';
  return names.parts.filter(p => (p.role !== 'prop' && p.confidence < 0.6 && !(hairSeen && /^hair_/.test(p.name))) || (/^prop_\d+$/.test(p.name) && !String(answers.parts?.[String(p.id)] ?? '').trim())).map(p => p.id);
}

function buildQuestions(names: NamingResult, answers: Answers, eye: EyeKeys, place: PlaceResult | null, askHands: Set<number>, looks: AnatomyItem[] = [], rosterBad: RosterEntry[] = [], handKind: HandKind = 'bare'): Question[] {
  const qs: Question[] = [];
  const has = (n: string): boolean => names.parts.some(p => p.name === n);
  const open = openNames(names, answers, eye);
  const unsure = eye.stale || names.missing.length > 0 || names.minConfidence < 0.6 || names.parts.some(p => p.role === 'prop' && /^prop_\d+$/.test(p.name)) || rosterBad.length > 0;
  const lost = rosterBad.filter(r => r.state === 'missing').map(r => r.name), twice = rosterBad.filter(r => r.state === 'duplicate').map(r => r.name);
  if (unsure) {
    const guess: Record<string, string> = {};
    for (const p of names.parts) guess[String(p.id)] = p.name;
    qs.push({
      id: 'parts', type: 'name_parts', blocking: true, show: 'debug/numbered.webp',
      ask: '번호 붙인 그림을 보고 파츠 이름을 확인해 주세요. 틀린 이름은 고치고, prop_번호로 남은 소품에는 이름(영문, 예: hat, staff)을 붙여 주세요. 소품이 어디에 붙는지 알면 attach에 적어 주세요 (head, hand_R, hand_L, torso, 다른 소품 이름). 비워 두면 기준 그림에서 찾아요.'
        + (lost.length ? ` 있어야 할 부위 가운데 보이지 않는 것이 있어요: ${lost.join(', ')}. 다른 이름이 붙은 조각이 그 부위면 parts에서 이름을 고치고, 가려서 그리지 않은 부위면 absent에 { "${lost[0]}": "까닭" }처럼 적어 주세요 (리그에서 빠져요). 반대쪽 그림을 같이 쓰려면 same_as에 적어요. 빠뜨린 그림이면 그려 넣어야 해요.` : '')
        + (twice.length ? ` ${twice.join(', ')}라는 이름이 둘 이상의 조각에 붙어 있어요. 하나만 남기고 고쳐 주세요.` : '')
        + (eye.stale ? ` ${STALE_NAMES}` : ''),
      guess,
      detail: names.parts.map(p => ({ id: p.id, name: p.name, confidence: Math.round(p.confidence * 100) / 100, why: p.why })),
      allowed: ['head', 'torso', 'head_torso', 'head_torso_<표정>', 'arm_R', 'arm_L', 'hand_R', 'hand_L', 'leg_R', 'leg_L', 'hair_front', 'hair_back', '그 밖의 이름은 소품'],
      answered: !open.length && !eye.stale,
    });
  }
  const check = (id: string, was: string, ask: string, options: string[], show: string, part?: string): void => {
    // 지문이 없던 옛 이름의 답은 어느 그림의 것인지 알 수 없다. 말없이 버리지 않고 왜 다시 묻는지 적는다.
    if (answers.checks?.[was] !== undefined && answers.checks[id] === undefined) ask += ` 답 파일의 ${was}는 어느 그림을 보고 한 답인지 알 수 없어 쓰지 않았어요. 그림을 보고 ${id}에 답해 주세요.`;
    const v = answers.checks?.[id], known = v !== undefined && options.includes(v);
    if (v !== undefined && !known) ask += ` 답 파일의 "${v}"는 쓸 수 없는 답이라 답하지 않은 것으로 쳐요. ${options.join(', ')} 가운데 하나를 적어 주세요.`;
    qs.push({ id, type: 'choice', ...(part ? { part } : {}), blocking: false, ask, options, show, answered: known, answer: v });
  };
  // 손: 윤곽이 좌우 대칭이 아닌 손 파츠마다 네 가지를 묻는다. 손등과 손바닥은 윤곽이 같아서 계산으로는 가릴 수 없다.
  // 이 답이 없으면 리깅을 시작하지 않는다 (--no-ask로도 건너뛸 수 없다).
  for (const h of names.parts.filter(p => p.role === 'hand' && p.side && askHands.has(p.id))) {
    const arm = h.side === 'R' ? '화면 앞쪽 팔(캐릭터의 오른팔)' : '화면 뒤쪽 팔(캐릭터의 왼팔)';
    const want = h.side === 'R' ? '오른손' : '왼손';
    const m = place?.matches[h.name];
    const weak = m && m.score < 0.6 ? ` 기준 그림에서 이 손과 같은 모습을 찾지 못했어요 (맞춤 점수 ${m.score.toFixed(2)}). 기준 그림과 다르게 그려졌을 수 있으니 특히 잘 봐 주세요.` : '';
    const blk = (id: string, ask: string, options: string[]): void => {
      const v = answers.checks?.[id];
      qs.push({ id, type: 'choice', blocking: true, ask, options, show: 'debug/hands.webp', answered: v !== undefined && v !== 'unsure' && options.includes(v), answer: v });
    };
    blk(`hand_${h.id}_surface`, `${h.id}번 파츠(${h.name}): 손바닥이 보이는 그림인가요, 손등이 보이는 그림인가요? debug/hands.webp에서 이 파츠를 크게 보고 답해 주세요. 손금이나 안으로 말린 손가락 끝, 엄지 두덩이 보이면 palm, 손톱이나 손마디(주먹 쥔 손등의 마디)가 보이면 back이에요. 가릴 수 없으면 unsure.`, ['palm', 'back', 'unsure']);
    blk(`hand_${h.id}_thumb_drawn`, `${h.id}번 파츠(${h.name}): debug/hands.webp의 왼쪽 그림(시트에 그려진 그대로, 돌리지 않은 그림)에서 엄지는 왼쪽에 있나요, 오른쪽에 있나요? 가운데 돌린 그림이 아니에요. 엄지가 그려지지 않았거나 가려졌으면 hidden.`, ['left', 'right', 'hidden', 'unsure']);
    blk(`hand_${h.id}_fingers`, `${h.id}번 파츠(${h.name}): debug/hands.webp의 왼쪽 그림(그려진 그대로)에서 손가락은 위를 향하나요, 아래를 향하나요? 옆을 향하면 sideways, 가릴 수 없으면 unsure.`, ['up', 'down', 'sideways', 'unsure']);
    if (handKind !== 'bare') blk(`hand_${h.id}_mark`, `${h.id}번 파츠(${h.name}): ${handKind === 'glove' ? '장갑 표식이 어느 쪽 면인가요? 주먹 마디 솔기가 보이면 back(손등 쪽), 손바닥 패드 솔기가 보이면 palm(손바닥 쪽)' : '기계 손 표식이 어느 쪽 면인가요? 손등 판이 보이면 back(손등 쪽), 손바닥 판이나 나사가 보이면 palm(손바닥 쪽)'}이에요. debug/hands.webp를 크게 보고 답해 주세요. 가릴 수 없으면 unsure. 이 표식과 엄지 쪽, 보이는 면 가운데 두 가지 이상이 같은 쪽을 가리켜야 해요.`, ['back', 'palm', 'unsure']);
    blk(`hand_${h.id}_is`, `${h.id}번 파츠(${h.name})는 오른손인가요, 왼손인가요? 가리는 법: 그려진 그대로 손가락이 아래를 향하면 손바닥·엄지 오른쪽이 왼손, 손등·엄지 오른쪽이 오른손이에요. 손가락이 위를 향하면 반대예요. 지금은 이 파츠를 ${arm}에 붙이려고 하고, 그 자리에는 ${want}이 와야 해요. 위 두 답과 맞지 않으면 다시 묻게 돼요. 어림으로 답하지 마세요. 이 답만으로는 리깅하지 않아요: ${handKind === 'bare' ? `사용자에게 그림을 보여 주고, 사용자가 정한 쪽을 --human-hand ${h.id}=right|left로 주어 다시 실행하세요` : '검수자가 그림을 보고 남긴 확인 기록을 --hand-review로 주어 다시 실행하세요 (증거 두 가지 이상이 같은 쪽을 가리켜야 해요)'}.${weak}`, ['right', 'left', 'unsure']);
  }
  // 사전 검수가 계산으로 가리지 못해 눈으로 보고 답해야 하는 것. ask 등급은 답이 있어야 리깅하고, warn 등급은 답이 있어야 합격한다.
  for (const i of looks) if (i.look && i.ask) {
    const v = answers.checks?.[i.look];
    qs.push({ id: i.look, type: 'choice', blocking: i.line?.grade === 'ask', ask: i.ask, options: ['ok', 'problem', 'unsure'], show: gateShow(i.check), answered: v === 'ok' || v === 'problem', answer: v });
  }
  if (has('hair_front') && has('hair_back')) check(eye.hair, 'hair', '앞머리(hair_front)와 뒷머리(hair_back)가 바뀌지 않았나요?', ['ok', 'swapped', 'unsure'], 'debug/numbered.webp');
  check(eye.view, 'view', '모든 파츠가 같은 시점(오른쪽을 보는 3/4 옆모습)으로 그려졌나요? 정면에서 본 파츠가 섞여 있으면 mixed라고 답해 주세요.', ['ok', 'mixed', 'unsure'], 'debug/numbered.webp');
  // 소품을 붙일 곳: 기준 그림으로 믿을 만큼 가리지 못한 것은 답이 있어야 합격할 수 있다.
  if (place) for (const is of place.attachIssues) {
    const onlyNone = is.options.length === 1;
    qs.push({
      id: `attach_${is.part}`, type: 'attach', blocking: true, show: 'debug/reference.webp', options: is.options, guess: is.guess ? { [is.part]: is.guess } : undefined, answered: false,
      ask: `${is.part}: ${is.why} debug/reference.webp와 기준 그림을 보고, answers.json의 attach에 { "${is.part}": "붙는 곳" } 꼴로 적어 주세요. ${onlyNone ? '이 소품 없이 리깅하려면 none이라고 적어 주세요. 꼭 있어야 하는 소품이면 이 소품이 또렷이 보이는 다른 기준 그림으로 바꿔 다시 실행하세요.' : `고를 수 있는 곳: ${is.options.join(', ')}. none은 이 소품을 리그에서 빼라는 뜻이에요.`}${is.guess ? ` 도구의 어림은 ${is.guess}예요. 그림을 보지 않고 어림을 그대로 적지 마세요.` : ''}`,
    });
  }
  if (place) for (const pl of place.placements) if (eye.moved.has(pl.part) || pl.source === 'heuristic' || pl.confidence < 0.62) {
    const m = eye.moved.get(pl.part), piece = (n: string): number => names.parts.find(p => p.name === n)?.id ?? 0;
    check(placeId(eye.about, pl.part, piece(pl.part), piece(pl.anchor), m), `place_${pl.part}`, `${pl.part}의 자리가 맞나요? ${m ? `answers.json의 nudge대로 옮겨 놓았어요 (dx ${m.dx}, dy ${m.dy}, scale ${m.scale}). 옮긴 자리를 보고 답해 주세요.` : '기준 그림에서 또렷이 찾지 못해 어림으로 놓았어요.'} 틀리면 answers.json의 nudge에 { "${pl.part}": { "dx": 0, "dy": 0, "scale": 1 } } 꼴로 옮길 값을 적어 주세요 (머리 파츠 그림의 px 단위).${m ? ' 값을 바꾸면 다시 물어요.' : ''}`, ['ok', 'wrong', 'unsure'], 'candidates/1/poses.webp', pl.part);
  }
  return qs;
}

/** 보고 답할 그림. 시트를 두고 한 말은 안마다의 그림이 아니라 debug 폴더의 그림을 본다. */
const lookShow = (l: { show?: string }, candidate: number): string => l.show?.startsWith('debug/') ? l.show : `candidates/${candidate}/${l.show ?? 'poses.webp'}`;

/** 경고와 묻기마다, 그림을 보고 답할 질문. 잰 값이나 그림이 바뀌면 이름이 바뀌어 옛 답은 쓰이지 않는다. */
function lookQuestions(rigs: SolvedRig[], answers: Answers): Question[] {
  const out = new Map<string, Question>();
  rigs.forEach((r, i) => {
    for (const l of [...r.judged.open, ...r.judged.cleared, ...r.judged.rejected]) {
      // 소품 붙일 곳과 눈 확인은 저마다 제 질문이 따로 있다.
      if (l.settledAt) continue;
      const id = lookId(l), answer = answers.checks?.[id];
      if (!out.has(id)) out.set(id, {
        id, type: 'choice', blocking: false, options: [...LOOK_OPTIONS], show: lookShow(l, i + 1), answered: answer === 'ok' || answer === 'problem', answer,
        ask: `[${l.id} ${GRADE_KO[l.grade]}] ${l.where ? `${l.where}: ` : ''}${l.label}. ${l.text.replace(/\.$/, '')}. 그림을 크게 보고, 이상해 보이지 않으면 ok, 이상하면 problem이라고 답해 주세요. 보지 않고 답하지 말고, 모르겠으면 unsure로 두세요. problem이면 불합격이 돼요.`,
      });
    }
  });
  return [...out.values()];
}

/** 조각 하나를 두고 한 말이면 번호와 이름, 여러 조각이나 기준 그림을 두고 한 말이면 무엇인지. */
const itemName = (i: AnatomyItem): string => (i.id ? `${i.id}번 ${i.part}` : itemPartKo(i.part));

/** 리깅하지 않고 멈출 때는 조립한 그림이 없다. 그 그림을 보라는 질문은 기준 그림에서 찾은 자리를 보게 바꾼다. */
export function beforeRig(qs: Question[]): Question[] {
  for (const q of qs) if (q.show.startsWith('candidates/')) q.show = 'debug/reference.webp';
  return qs;
}

function answerTemplate(qs: Question[], answers: Answers): Answers {
  const t: Answers = { parts: { ...(answers.parts ?? {}) }, attach: { ...(answers.attach ?? {}) }, checks: { ...(answers.checks ?? {}) }, nudge: { ...(answers.nudge ?? {}) }, ...(answers.absent ? { absent: { ...answers.absent } } : {}), ...(answers.same_as ? { same_as: { ...answers.same_as } } : {}), ...(answers.head_torso ? { head_torso: { ...answers.head_torso } } : {}), ...(answers.structure ? { structure: answers.structure } : {}), };
  for (const q of qs) {
    if (q.type === 'name_parts' && q.guess) for (const [id, name] of Object.entries(q.guess)) if (t.parts![id] === undefined) t.parts![id] = name;
    if (q.type === 'choice' && t.checks![q.id] === undefined) t.checks![q.id] = 'unsure';
    if (q.type === 'attach' && t.attach![q.id.slice(7)] === undefined) t.attach![q.id.slice(7)] = 'unsure';
  }
  return t;
}

/** 파츠별 관절 자리를 입력 그림 좌표로 모은다 (다른 파이프라인이 읽거나 정답지와 견주는 데 쓴다). */
function sheetJoints(r: SolvedRig, a: Analysis): Record<string, Record<string, [number, number]>> {
  const o: Record<string, Record<string, [number, number]>> = {};
  const put = (part: string, joint: string, p: [number, number] | undefined): void => { if (p && a.parts.has(part)) (o[part] ??= {})[joint] = [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]; };
  const c = r.choice;
  put('head', 'neck', c.neck?.child); put('torso', 'neck', c.neck?.parent);
  for (const s of SIDES) {
    put(`arm_${s}`, 'shoulder', c.shoulder[s]?.child); put('torso', `shoulder_${s}`, c.shoulder[s]?.parent);
    const e = c.elbow[s]; put(`arm_${s}`, 'elbow', e ? [e.x, e.y] : undefined);
    put(`arm_${s}`, 'wrist', c.wrist[s]?.parent); put(`hand_${s}`, 'wrist', c.wrist[s]?.child);
    put(`leg_${s}`, 'hip', c.hip[s]?.child); put('torso', `hip_${s}`, c.hip[s]?.parent);
    const k = c.knee[s], an = c.ankle[s];
    put(`leg_${s}`, 'knee', k ? [k.x, k.y] : undefined); put(`leg_${s}`, 'ankle', an ? [an.x, an.y] : undefined);
    const foot = a.leg[s]?.foot;
    put(`leg_${s}`, 'heel', foot?.heel); put(`leg_${s}`, 'toe', foot?.toe);
  }
  return o;
}

/**
 * 배경 때문에 파츠를 잃었을 수 있을 때 할 말. 리깅까지 못 가고 멈추면 보고서의 문제 목록이 없으므로 여기서 알린다.
 * lost는 찾지 못한 부위가 있는지. 무채색 배경은 외곽선이 끊긴 흰 옷을 말없이 지울 수 있어, 부위를 잃었을 때 함께 의심한다.
 */
export function backgroundHints(split: { key: [number, number, number] | null; mode: 'key' | 'alpha'; warnings: Array<{ code: string; message: string }> }, lost: boolean): string[] {
  const hints = split.warnings.filter(w => w.code === 'BG_NOT_UNIFORM').map(w => w.message);
  if (lost && split.mode === 'key' && split.key && isNeutralKey(split.key)) hints.push('배경이 흰색이나 회색, 검정이라, 배경과 같은 색인 옷이 배경과 함께 지워져 부위를 잃었을 수 있어요. debug/numbered.webp를 보고, 그림에는 있는데 번호가 없는 부위가 있으면 #00FF00이나 #FF00FF 배경으로 다시 받아 주세요.');
  return hints;
}

/** 확인 안 된 소품을 어떻게 풀지. 기준 그림에서 찾지 못한 소품은 붙는 곳을 적어도 놓을 자리를 알 수 없어서 none만 받는다. */
const attachHow = (options: string[]): string => options.length === 1 && options[0] === 'none'
  ? '붙는 곳을 적어도 놓을 자리를 알 수 없어요. 지금 준 기준 그림에는 이 소품이 또렷이 보이지 않아요. 이 소품이 보이는 다른 기준 그림으로 바꾸거나, answers.json의 attach에 none이라고 적어 빼 주세요.'
  : 'answers.json의 attach에 붙는 곳을 적으면 확인됨으로 바뀌어요.';

/**
 * 전체 결과 재사용 지문: 입력 파일들 + 기준 그림 + 답 파일 + 체형·옵션 + madirig 버전(커밋 해시 포함).
 * 하나라도 바뀌면 지문이 달라져 다시 계산한다. 버전을 넣는 까닭은, 게이트가 바뀌었는데 옛 결과를 쓰면 안 되기 때문이다.
 */
async function runFingerprint(o: RunOptions): Promise<{ dir: string; print: string } | null> {
  try {
    const st = await stat(o.input);
    let name = o.name, ref = o.ref;
    const inputs: string[] = [];
    if (st.isDirectory()) {
      const full = resolve(o.input);
      name ??= basename(full) === 'parts' ? basename(dirname(full)) : basename(full);
      const files = (await readdir(o.input)).sort();
      for (const f of files) if (/\.(png|webp)$/i.test(f) && !/_ref\./i.test(f)) inputs.push(`${f}:${await sha256File(join(o.input, f))}`);
      if (!ref) { const r = files.find(f => /_ref\.(png|webp|jpe?g)$/i.test(f)); if (r) ref = join(o.input, r); }
    } else {
      const base = basename(o.input, extname(o.input));
      name ??= base.replace(/[_-]parts$/i, '');
      inputs.push(await sha256File(o.input));
      if (!ref) for (const ext of ['.png', '.webp', '.jpg', '.jpeg']) {
        const cand = join(dirname(o.input), `${name}_ref${ext}`);
        if (cand !== o.input && await stat(cand).catch(() => null)) { ref = cand; break; }
      }
    }
    const dir = o.out ?? join('out', name);
    const print = createHash('sha256').update(JSON.stringify({
      version: await version(), inputs, ref: ref ? await sha256File(ref).catch(() => 'missing') : null,
      answers: o.answers ? await sha256File(o.answers).catch(() => 'missing') : null, // 답 파일 해시에 합본 선언, 목 경계, 구조 잠금·참조 그림 선언이 함께 들어간다 (참조 그림이 바뀌면 옛 결과를 재사용하지 않는다)
      requireStructure: !!o.requireStructure,
      body: o.body, noAsk: o.noAsk, noPreview: o.noPreview, noVision: !!o.noVision,
      humanHands: o.humanHands ?? null, humanConfirm: o.humanConfirm ?? null, handKind: o.handKind ?? null, handReview: o.handReview ?? null, madeBy: o.madeBy?.trim() || null,
      maxRefine: o.maxRefine, keyTolerance: o.keyTolerance ?? null, name: o.name ?? null,
    })).digest('hex');
    return { dir, print };
  } catch { return null; }
}

/** 입력이 안 바뀌었으면 계산을 건너뛰고 이전 결과를 그대로 낸다. 출력의 cached로 재사용인지 알린다. */
export async function cmdRun(o: RunOptions): Promise<number> {
  if (o.noCache || !o.body || !BODY_TYPES.includes(o.body) || !o.handKind || !HAND_KINDS.includes(o.handKind) || (o.handKind !== 'bare' && !o.madeBy?.trim())) return cmdRunInner(o);
  const fp = await runFingerprint(o);
  if (!fp) return cmdRunInner(o);
  const cacheFile = join(fp.dir, '.run-cache.json');
  const hit = await readFile(cacheFile, 'utf8').then(j => JSON.parse(j) as { print: string; exit: number; output: Record<string, unknown> }).catch(() => null);
  // 결과 파일(report.json)이 남아 있을 때만 재사용한다. 지워졌으면 다시 계산해 파일을 만든다.
  if (hit?.print === fp.print && await stat(join(fp.dir, 'report.json')).catch(() => null)) {
    log('[run] 입력이 안 바뀌어 이전 결과를 재사용해요 (cached). 다시 계산하려면 --no-cache를 주세요.');
    out({ ...hit.output, cached: true });
    return hit.exit;
  }
  let shown = '';
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((t: string) => { shown += t; return true; }) as typeof process.stdout.write;
  let exit: number;
  try { exit = await cmdRunInner(o); } catch (e) { process.stdout.write = write; process.stdout.write(shown); throw e; }
  process.stdout.write = write;
  const line = shown.trim().split('\n').filter(Boolean).pop();
  let output: Record<string, unknown> | null = null;
  try { output = JSON.parse(line ?? '') as Record<string, unknown>; } catch { /* JSON이 아니면 그대로 낸다 */ }
  if (!output) { process.stdout.write(shown); return exit; }
  await mkdir(fp.dir, { recursive: true }).catch(() => {});
  await writeFile(cacheFile, JSON.stringify({ print: fp.print, exit, output })).catch(() => {});
  out({ ...output, cached: false });
  return exit;
}

async function cmdRunInner(o: RunOptions): Promise<number> {
  // 체형은 필수다: 아기 체형과 일반 사람을 같은 비율 범위로 재면 안 되므로, 없으면 자동 판정으로 넘어가지 않고 거부한다.
  if (!o.body || !BODY_TYPES.includes(o.body)) { out({ status: 'error', reason: 'BODY_TYPE_REQUIRED', error: `체형 종류(--body)가 꼭 필요해요. ${BODY_TYPES.map(t => `${t}(${BODY_KO[t]})`).join(', ')} 가운데 하나를 주세요. 예: --body teen` }); return EXIT.ERROR; }
  // 손 종류도 필수다: 장갑·기계 손을 맨손 기준으로 재거나, 맨손을 장갑 기준으로 풀어주면 안 되므로 추측하지 않는다.
  if (!o.handKind || !HAND_KINDS.includes(o.handKind)) { out({ status: 'error', reason: 'HAND_KIND_REQUIRED', error: `손 종류(--hand-kind)가 꼭 필요해요. ${HAND_KINDS.map(t => `${t}(${HAND_KO[t]})`).join(', ')} 가운데 하나를 주세요. 예: --hand-kind glove (권투장갑·붕대는 glove, 로봇·금속·갑옷 손은 mech)` }); return EXIT.ERROR; }
  const handKind = o.handKind, specialHand = handKind !== 'bare';
  // 장갑·기계 손은 만든 쪽을 적어야 검수자와 대조할 수 있다. 만든 쪽이 검수 기록을 스스로 쓰는 길을 이름 대조로 막고 보고서에 남긴다.
  // 이름이 다르다는 것만으로 기록을 검수자가 썼다고 증명되지는 않는다 (점수 상한과 보고서 표시로 드러나게 하고 검수에서 대조한다).
  const madeBy = o.madeBy?.trim() || null;
  if (specialHand && !madeBy) { out({ status: 'error', reason: 'HAND_MAKER_REQUIRED', error: `장갑·기계 손(--hand-kind ${handKind})은 만든 쪽 이름(--made-by)이 꼭 필요해요. 검수자 확인 기록의 검수자와 대조해 만든 쪽이 기록을 스스로 쓰지 못하게 하기 위해서예요. 예: --made-by 말랑` }); return EXIT.ERROR; }
  const t0 = Date.now();
  const timings: Record<string, number> = {};
  const lap = (k: string, from: number): void => { timings[k] = Date.now() - from; };
  log(`[run] ${o.input} 읽는 중`);
  let t = Date.now();
  const input = await loadInput(o.input, { keyTolerance: o.keyTolerance });
  const name = o.name ?? input.name;
  const dir = o.out ?? join('out', name);
  await mkdir(dir, { recursive: true });
  // 같은 폴더에 앞선 실행의 결과가 남아 있으면, 이번에 멈췄을 때 옛 합격 결과가 이번 것처럼 보인다. 시작할 때 모두 지운다.
  // (입력으로 쓰는 parts 폴더, 답 파일은 지우지 않는다.)
  const keep = new Set([o.answers, o.ref].filter((x): x is string => !!x).map(x => resolve(x)));
  /** 리깅 결과와 보고서를 지운다. 리깅하지 않고 멈출 때도 부른다. */
  const clearStale = async (): Promise<void> => {
    for (const stale of ['candidates', 'compare.webp', 'bundle.html', 'attempts.jsonl', 'fix-guide', 'report.json', 'REPORT.md', 'questions.json', 'answers.template.json', 'anatomy.json', 'debug/reference.webp', 'debug/hands.webp']) {
      if (!keep.has(resolve(join(dir, stale)))) await rm(join(dir, stale), { recursive: true, force: true });
    }
  };
  await clearStale();
  const matchCacheFile = join(dir, '.match-cache.json');
  try { loadMatchCache(await readFile(matchCacheFile, 'utf8')); } catch { /* 처음이면 없다 */ }
  const { split } = input;
  lap('split', t);
  log(`[run] 파츠 ${split.parts.length}개로 나눔`);

  // 이름 붙이기와 답 파일.
  t = Date.now();
  let answers: Answers = {};
  if (o.answers) answers = JSON.parse(await readFile(o.answers, 'utf8')) as Answers;
  checkNudge(answers.nudge);
  // 파츠 폴더의 번호는 파일 이름 차례라, 이름이 바뀌면 같은 번호가 다른 그림이 된다. 이름을 바꾸는 parts 답은 그 파일들을 보고 적은 것만 쓴다 (parts_about).
  // 쓰지 않으면, 두 파일 이름을 맞바꾸라는 답이 다시 돌릴 때마다 도로 뒤집는다.
  const folder = input.kind === 'folder', inPlace = resolve(o.input) === resolve(join(dir, 'parts'));
  const files = input.files ?? {}, was = folder ? partsAbout(Object.entries(files).map(([id, f]) => [input.nameHints[id], f.hash])) : '';
  const written = answers.parts, given = written ?? {};
  const renames = folder && Object.entries(given).some(([id, n]) => input.nameHints[id] !== undefined && !!String(n).trim() && String(n).trim() !== input.nameHints[id]);
  // 이미 파일 이름에 옮겨 적은 답(같은 답, 그 뒤로 그대로인 폴더)은 다시 옮기지 않고 넘어간다.
  const last = input.applied, sameNames = (a: Record<string, string>, b: Record<string, string>): boolean => Object.keys({ ...a, ...b }).every(k => a[k] === b[k]);
  const already = renames && !!last && last.to === was && last.from === (answers.parts_about ?? '') && sameNames(last.parts, given);
  const stale = renames && !already && answers.parts_about !== was;
  if (already || stale) answers = { ...answers, parts: {} };
  if (already) log('[run] parts의 이름 답은 앞 실행에서 파일 이름에 옮겨 적었어요. 다시 옮기지 않아요.');
  const hinted: Record<string, string> = { ...input.nameHints, ...(answers.parts ?? {}) };
  const reading = readParts(split.parts, hinted), { skin, feats } = reading;
  let names = reading.names;
  // 눈 확인 답에 따라 이름을 바꾼다 (이름이 틀렸던 것이지 그림 문제가 아니다).
  const swap = (a: string, b: string): void => {
    const pa = names.parts.find(p => p.name === a), pb = names.parts.find(p => p.name === b);
    if (pa && pb) names = applyNameAnswers(names, { [String(pa.id)]: b, [String(pb.id)]: a });
  };
  // 눈으로 본 답은 지금 넣은 그림들에 묶는다 (그림이 바뀌면 질문 이름이 달라져 옛 답은 쓰이지 않는다).
  const refEarlyPath = o.ref ?? input.autoRef;
  const about = lookAbout(input.kind === 'folder' ? split.parts.map(p => `${input.nameHints[p.id]}:${rasterHash(p.image)}`) : [await sha256File(input.hashPath)], refEarlyPath ? await sha256File(refEarlyPath).catch(() => '') : '');
  // 손목(나15): 그림을 보고 "도구가 손목을 반대쪽 끝에서 찾았다"고 답한 손은 반대쪽 끝을 손목으로 쓴다.
  // 답이 없는 손은, 손 인식 모델이 손끝을 또렷이 반대쪽으로 보면 모델을 따라 반대쪽 끝을 손목으로 쓴다 (도구가 잘못 읽은 것이라 그림을 다시 그려도 풀리지 않는다).
  const wristAnswer = (id: number): 'ok' | 'problem' | null => lookAnswer(answers.checks, gateLookId('나15', `hand_${id}`, about));
  const flipBy = new Map<number, 'answer' | 'model'>();
  for (const p of names.parts) if (p.role === 'hand' && wristAnswer(p.id) === 'problem') flipBy.set(p.id, 'answer');
  const wristFlipped = (id: number): boolean => flipBy.has(id);
  // 손 좌우: 두 손이 서로 반대로만 붙어 있으면 이름이 바뀐 것이라 바꿔 붙인다 (그림 문제가 아니다).
  const handLm = new Map<number, HandLandmarks>(names.parts.filter(p => p.role === 'hand').map(p => [p.id, handLandmarks(split.parts.find(q => q.id === p.id)!, { flip: wristFlipped(p.id) })]));
  /** 손 인식 모델이 찾은 손끝 방향 (나15). 모델을 돌리지 않은 손은 없다. */
  const handPoint = new Map<number, { dir: [number, number] | null; presence: number; length: number }>();
  // 손 인식 모델로 오른손인지 왼손인지 가린다 (윤곽이 좌우 대칭인 손은 건너뛴다).
  const handModel = new Map<number, HandModelVerdict>();
  // 같은 손 그림의 모델 판정은 그림 해시로 캐시한다 (다시 돌릴 때 모델을 또 돌리지 않는다).
  const handCacheFile = join(dir, '.hand-cache.json');
  let handCache: Record<string, { point: { dir: [number, number] | null; presence: number; length: number }; model?: HandModelVerdict }> = {};
  try { handCache = JSON.parse(await readFile(handCacheFile, 'utf8')); } catch { /* 처음이면 비어 있다 */ }
  // 판정 규칙이 바뀌면 옛 판정을 재사용하지 않게 버전을 지문에 넣는다.
  const handCacheVersion = o.noVision ? '' : await version();
  if (!o.noVision) for (const [id, lm0] of [...handLm]) {
    const cacheKey = `${handCacheVersion}:${rasterHash(split.parts.find(q => q.id === id)!.image)}:${wristFlipped(id) ? 'flip' : 'normal'}`;
    const cached = handCache[cacheKey];
    if (cached) { handPoint.set(id, cached.point); if (cached.model) handModel.set(id, cached.model); continue; }
    let lm = lm0;
    const img = split.parts.find(q => q.id === id)!.image;
    // 손끝이 향하는 쪽을 모델로 따로 잰다. 윤곽에서 찾은 손목이 반대쪽 끝이면 손이 팔에 거꾸로 붙는다.
    let dirForSide = lm.dir;
    try {
      const td = Date.now(), pt = handDirection(img);
      handPoint.set(id, { dir: pt.dir, presence: pt.presence, length: pt.length });
      const dot = pt.dir ? pt.dir[0] * lm.dir[0] + pt.dir[1] * lm.dir[1] : 1;
      const clash = !!pt.dir && pt.presence >= HAND_SEEN && Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI > HAND_REVERSED;
      // 둘이 반대면, 좌우를 가릴 때는 모델이 찾은 방향으로 세운다 (손목 방향을 반대로 넣으면 반대쪽 손으로 판정되는 손이 있다).
      if (clash && pt.dir) dirForSide = pt.dir;
      // 그림을 보고 한 답이 없으면 모델을 따른다: 반대쪽 끝을 손목으로 바꿔 다시 잰다.
      if (clash && !wristAnswer(id)) { flipBy.set(id, 'model'); lm = handLandmarks(split.parts.find(q => q.id === id)!, { flip: true }); handLm.set(id, lm); }
      log(`[vision] ${id}번 손의 손끝 방향: ${pt.presence >= HAND_SEEN ? (clash ? (flipBy.get(id) === 'model' ? '윤곽에서 찾은 손목과 반대라서, 반대쪽 끝을 손목으로 바꿔 썼어요' : '윤곽에서 찾은 손목과 반대예요') : '윤곽에서 찾은 손목과 맞아요') : '모델이 손으로 알아보지 못했어요'} (알아본 정도 ${pt.presence.toFixed(2)}, ${((Date.now() - td) / 1000).toFixed(1)}초)`);
    } catch (e) { log(`[vision] ${id}번 손의 손끝 방향: 모델을 돌리지 못했어요 (${(e as Error).message}).`); }
    if (handAsymmetry(lm) < HAND_SYMMETRIC) { const pt0 = handPoint.get(id); if (pt0) handCache[cacheKey] = { point: pt0 }; continue; }
    const tv = Date.now();
    try {
      const v = classifyHandBothWays(img, dirForSide);
      handModel.set(id, { side: v.side, score: v.score, presence: v.presence, why: v.why });
      log(`[vision] ${id}번 손: ${v.side === 'right' ? '오른손' : v.side === 'left' ? '왼손' : '판정 못함'} (점수 ${v.score.toFixed(2)}, 손으로 알아본 정도 ${v.presence.toFixed(2)}, ${((Date.now() - tv) / 1000).toFixed(1)}초)`);
    } catch (e) { log(`[vision] ${id}번 손: 모델을 돌리지 못했어요 (${(e as Error).message}). 사용자가 확인해야 해요.`); }
    const pt = handPoint.get(id); if (pt) handCache[cacheKey] = { point: pt, model: handModel.get(id) };
  }
  if (!o.noVision) await writeFile(handCacheFile, JSON.stringify(handCache)).catch(() => {});
  /** 손 한 장을 반대쪽에도 같이 쓴다고 적어 둔 자리 (답 파일의 same_as). */
  const sharedAs = (hand: string): HandInput['sharedAs'] => roster(names.parts, answers).find(r => r.state === 'shared' && r.note === hand)?.name as HandInput['sharedAs'];
  const handInputs = (): HandInput[] => names.parts.filter(p => p.role === 'hand' && p.side).map(p => ({ name: p.name, id: p.id, side: p.side as 'R' | 'L', landmarks: handLm.get(p.id), model: handModel.get(p.id), pointing: handPoint.get(p.id) ?? null, flipped: flipBy.get(p.id), sharedAs: sharedAs(p.name) }));
  const human = o.humanHands ?? {};
  if (Object.keys(human).length) {
    if (!o.humanConfirm) throw new Error('--human-hand는 사용자 확인 기록(--human-confirm) 없이는 쓸 수 없어요.');
    const inputSha = await sha256File(input.hashPath).catch(() => '');
    if (o.humanConfirm.input_sha256 !== inputSha && o.humanConfirm.input_sha256 !== about) throw new Error(`사용자 확인 기록의 입력 해시가 지금 입력과 달라요. 기록: ${o.humanConfirm.input_sha256}, 지금 입력: ${inputSha}. 다른 그림의 기록을 재사용할 수 없어요.`);
  }
  const notHand = Object.keys(human).filter(id => !names.parts.some(p => p.id === Number(id)));
  if (notHand.length) throw new Error(`--human-hand에 적은 ${notHand.join(', ')}번은 손 파츠가 아니에요. 손 파츠: ${names.parts.filter(p => p.role === 'hand').map(p => `${p.id}번(${p.name})`).join(', ') || '없음'}.`);
  const handNone = names.parts.filter(p => p.role === 'hand' && human[p.id] === 'none');
  if (handNone.length) throw new Error(`--human-hand에 손이 아니라고(none) 적은 ${handNone.map(p => `${p.id}번`).join(', ')}에 손 이름(${handNone.map(p => p.name).join(', ')})이 붙어 있어요. 손이 아니면 answers.json의 parts에서 이름부터 고쳐 주세요.`);
  // 앞 실행이 이름을 바로잡으면 파츠 폴더의 번호가 다른 손을 가리킨다. 같은 --human-hand를 또 주면 두 손이 도로 뒤바뀌므로, 앞서 확인한 그림과 어긋나면 멈춘다.
  const side = { right: '오른손', left: '왼손' } as const, confirmedBefore = (id: number): 'right' | 'left' | undefined => input.confirmed?.get(files[String(id)]?.hash ?? '');
  const against = names.parts.filter(p => (human[p.id] === 'right' || human[p.id] === 'left') && confirmedBefore(p.id) && confirmedBefore(p.id) !== human[p.id]);
  if (against.length) throw new Error(`--human-hand가 앞 실행의 확인과 달라요: ${against.map(p => `${p.id}번(${input.nameHints[p.id]}) 그림은 앞서 ${side[confirmedBefore(p.id)!]}으로 확인했는데 이번에는 ${side[human[p.id] as 'right' | 'left']}으로 적었어요`).join(', ')}. 앞 실행이 파일 이름을 바로잡아 번호가 가리키는 그림이 바뀌었을 수 있어요. 지금 파일들이면 --human-hand ${names.parts.filter(p => p.id in human).map(p => `${p.id}=${confirmedBefore(p.id) ?? human[p.id]}`).join(',')}예요 (사용자와 그림을 다시 확인해 주세요). 앞의 확인이 틀렸다면 parts/parts.json에서 그 파츠의 confirmed를 지우고 다시 실행하세요.`);
  // 검수자 확인 기록 대조: 지문·종류·증거가 지금 입력과 정확히 맞아야 쓴다. 그림이 바뀌면 옛 기록은 무효다.
  const handReviewSides: Record<string, 'right' | 'left'> = {};
  if (o.handReview) {
    const r = o.handReview;
    if (!specialHand) throw new Error(`--hand-review는 장갑·기계 손(--hand-kind glove|mech)에서만 써요. 지금 손 종류는 ${handKind}예요.`);
    if (madeBy && samePerson(madeBy, r.by)) throw new Error(`검수자 확인 기록의 검수자(${r.by})가 만든 쪽(--made-by ${madeBy})과 같아요. 만든 쪽이 검수 기록을 스스로 쓸 수 없어요. 만든 사람이 아닌 검수자에게 debug/hands.webp를 보여 주고 기록을 받아 주세요.`);
    if (r.hand_kind !== handKind) throw new Error(`검수자 확인 기록의 손 종류(${r.hand_kind})가 지금 손 종류(${handKind})와 달라요. 검수자에게 다시 확인받아 주세요.`);
    const inputSha = await sha256File(input.hashPath).catch(() => '');
    if (r.input_sha256 !== inputSha && r.input_sha256 !== about) throw new Error(`검수자 확인 기록의 입력 해시가 지금 입력과 달라요. 기록: ${r.input_sha256}, 지금 입력: ${inputSha}. 다른 그림의 기록을 재사용할 수 없어요.`);
    for (const [id, h] of Object.entries(r.hands)) {
      const part = names.parts.find(q => q.id === Number(id));
      if (!part || part.role !== 'hand') throw new Error(`검수자 확인 기록에 적은 ${id}번은 손 파츠가 아니에요. 손 파츠: ${names.parts.filter(q => q.role === 'hand').map(q => `${q.id}번(${q.name})`).join(', ') || '없음'}.`);
      const want = { surface: answers.checks?.[`hand_${id}_surface`], thumb: answers.checks?.[`hand_${id}_thumb_drawn`], fingers: answers.checks?.[`hand_${id}_fingers`], mark: answers.checks?.[`hand_${id}_mark`] };
      const diff = (Object.keys(want) as Array<keyof typeof want>).filter(k => want[k] !== h[k]);
      if (diff.length) throw new Error(`검수자 확인 기록의 ${id}번 손 증거(${diff.join(', ')})가 답 파일의 증거 답과 달라요. 기록: ${JSON.stringify(h)}, 답: ${JSON.stringify(want)}. 검수자가 본 증거 그대로 답하고 기록을 받아 주세요.`);
      const derived = evidenceVerdict(Number(id), { [`hand_${id}_surface`]: h.surface, [`hand_${id}_thumb_drawn`]: h.thumb, [`hand_${id}_fingers`]: h.fingers, [`hand_${id}_mark`]: h.mark, [`hand_${id}_is`]: h.side });
      if (derived.side !== h.side) throw new Error(`검수자 확인 기록의 ${id}번 손은 증거로 따지면 ${derived.side === 'right' ? '오른손' : derived.side === 'left' ? '왼손' : '가릴 수 없음'}인데 ${h.side === 'right' ? '오른손' : '왼손'}이라고 적혀 있어요. 검수자에게 다시 확인받아 주세요.`);
      handReviewSides[id] = h.side;
    }
  }
  const gateOpts = { handKind, handReview: handReviewSides };
  const handsSwapped = false; // 두 손이 반대여도 이름을 맞바꿔 통과시키지 않는다.
  /** 눈 확인이 꼭 필요한 손: 윤곽이 좌우 대칭이 아니고, 손 인식 모델이 판정하지 못한 손. */
  const askHands = new Set<number>([...handLm].filter(([id, lm]) => !human[id] && (specialHand || (handAsymmetry(lm) >= HAND_SYMMETRIC && !handModel.get(id)?.side))).map(([id]) => id));
  // 앞뒤 머리의 답은 바꿔 붙이기 전의 이름에 묶는다: 바뀌었다고 답한 뒤 parts에서 이름까지 고치면 두 번 뒤집히지 않고 다시 묻는다.
  const idOf = (n: string): number => names.parts.find(p => p.name === n)?.id ?? 0;
  const eye: EyeKeys = { about, hair: hairId(about, idOf('hair_front'), idOf('hair_back')), view: viewId(about), moved: new Map(), stale };
  if (answers.checks?.[eye.hair] === 'swapped') swap('hair_front', 'hair_back');
  // 머리+몸통 합본 게이트: 선언 겹침, 목 경계, 표정본 몸통 대조. 통과한 합본만 몸통 자리로 조립한다.
  const headTorsoGate = checkHeadTorso(names.parts, answers, new Map(split.parts.map(q => [q.id, q])));
  const headTorso: HeadTorsoInfo | null = headTorsoGate.info;
  // 구조 잠금 게이트: 템플릿 선언·참조 그림 선언과 실제 상자·경계·관절 자리 대조. 비율·손 검사는 그대로 유지되며 선언이 우회하지 않는다.
  const structureGate = checkStructureLock(names.parts, answers, new Map(split.parts.map(q => [q.id, q])), headTorso, !!o.requireStructure, split.sheet);
  const structureLock: StructureLockInfo | null = structureGate.info;
  // 구간 파츠 게이트: 구간 짝 완성, 통째 팔다리와 중복, 구간 길이 비율. 통과한 구간만 합본으로 이어 붙인다.
  const segmentGate = checkSegments(names.parts, new Map(split.parts.map(q => [q.id, q])));
  const segmentsInfo: SegmentsInfo | null = segmentGate.info;
  // 손일 수 있는데 다른 이름이 붙은 조각 (나1). 답 파일로 이름을 바꾸거나 손이 없다고 적어 손 검사를 빠져나가지 못하게 한다.
  const checkedHands = new Set([...handLm].filter(([id, lm]) => specialHand || handAsymmetry(lm) >= HAND_SYMMETRIC || human[id]).map(([id]) => id));
  const seenHands = new Set([...handPoint].filter(([, p]) => p.presence >= HAND_SEEN).map(([id]) => id));
  // 두 손의 좌우를 어차피 확인하는 시트에서는 소품에 모델을 돌리지 않는다.
  if (!o.noVision && !['hand_R', 'hand_L'].every(n => names.parts.some(p => p.name === n && checkedHands.has(p.id)))) {
    for (const p of names.parts) if (mayHideHand(p)) try {
      const seen = handDirection(split.parts.find(q => q.id === p.id)!.image).presence;
      if (seen >= HAND_SEEN) { seenHands.add(p.id); log(`[vision] ${p.id}번 ${p.name}: 손 인식 모델이 손으로 알아봤어요 (${seen.toFixed(2)})`); }
    } catch (e) { log(`[vision] ${p.id}번 ${p.name}: 모델을 돌리지 못했어요 (${(e as Error).message}).`); }
  }
  const fromFile = new Set(Object.keys(input.nameHints).filter(id => !(id in (answers.parts ?? {}))).map(Number));
  const hidden: HiddenHand[] = hiddenHands(feats, names.parts, reading.raw.parts, checkedHands, seenHands, fromFile);
  for (const p of names.parts) if (p.role !== 'hand' && (human[p.id] === 'right' || human[p.id] === 'left') && !hidden.some(h => h.id === p.id)) hidden.push({ id: p.id, name: p.name, why: 'human' });
  lap('naming', t);

  const labels = new Map(names.parts.map(n => [n.id, n.name]));
  // 입력이 바로 이 결과의 parts 폴더면 지우지 않는다 (다시 받은 파츠를 덮어쓴 뒤 다시 돌리는 경우).
  if (!inPlace) await rm(join(dir, 'parts'), { recursive: true, force: true });
  // 입력으로 받은 폴더에 다시 적을 때: 답을 쓰지 않고 멈추거나 두 조각의 이름이 같으면, 사용자의 그림을 덮어쓰지 않게 그대로 둔다.
  const kept = inPlace && (stale || new Set(labels.values()).size < labels.size);
  const target = (id: number): string => join(dir, 'parts', `${labels.get(id)}.png`);
  if (!kept) for (const p of split.parts) await writePng(target(p.id), p.image);
  // 구간 합본 그림도 parts 폴더에 둔다 (리그가 arm_R.png/leg_R.png를 가리킨다).
  // 이름이 바뀐 파츠의 옛 파일이 남으면 파츠가 하나 늘고 번호가 밀린다. 지우지 않고 debug/renamed로 옮긴다.
  if (!kept && inPlace) {
    const now = new Set(split.parts.map(p => resolve(target(p.id))));
    for (const f of Object.values(files)) if (!now.has(resolve(f.path))) {
      await mkdir(join(dir, 'debug', 'renamed'), { recursive: true });
      await rename(f.path, join(dir, 'debug', 'renamed', `${basename(f.path, extname(f.path))}_${f.hash.slice(0, 8)}${extname(f.path)}`));
    }
  }
  await writeWebp(join(dir, 'debug', 'numbered.webp'), numberedSheet(input.sheet, split, labels));
  // 손을 크게 보는 그림 (눈 확인용): 손 파츠와 기준 그림을 나란히.
  const handParts = names.parts.filter(p => p.role === 'hand' || hidden.some(h => h.id === p.id));
  if (handParts.length) {
    const refEarly = o.ref ?? input.autoRef;
    await writeWebp(join(dir, 'debug', 'hands.webp'), await handsSheet(handParts.map(h => ({ piece: split.parts.find(p => p.id === h.id)!, label: `${h.id} ${h.name.toUpperCase()}`, dir: handLm.get(h.id)?.dir })), refEarly ? await readRaster(refEarly) : undefined), 90);
  }
  // 다음에 이 폴더를 읽으면 나올 지문. 이번에 옮겨 적은 이름 답은 함께 적어 두어, 같은 답을 또 옮기지 않는다.
  const next = partsAbout(split.parts.map(p => [labels.get(p.id)!, rasterHash(p.image)]));
  const applied = !stale && !already && (folder ? renames : Object.keys(given).length > 0) ? { from: answers.parts_about ?? '', to: next, parts: given } : last && last.to === was ? { ...last, to: next } : undefined;
  const sideOf = (id: number): 'right' | 'left' | undefined => (human[id] === 'right' || human[id] === 'left' ? human[id] as 'right' | 'left' : human[id] ? undefined : confirmedBefore(id));
  if (!kept) await writeFile(join(dir, 'parts', 'parts.json'), JSON.stringify({
    note: PARTS_NOTE, sheet: split.sheet, mode: split.mode, key: split.key, ...(applied ? { applied } : {}),
    parts: split.parts.map(p => { const f = feats.find(q => q.id === p.id)!, n = names.parts.find(q => q.id === p.id)!; return { id: p.id, name: n.name, image: `${n.name}.png`, role: n.role, confidence: +n.confidence.toFixed(2), why: n.why, box: p.box, area: p.area, length: f.length, width: +f.maxWidth.toFixed(1), skin: +f.skin.toFixed(3), ...receivedRecord(p), ...(p.resize ? { resize: p.resize } : {}), ...(sideOf(p.id) ? { confirmed: { side: sideOf(p.id), hash: rasterHash(p.image) } } : {}) }; }),
    dropped: split.dropped, warnings: split.warnings,
  }, null, 1));
  // 파츠 폴더의 답 틀: 다음 실행에서 번호가 가리키는 그림이 바뀌면 parts와 parts_about을 적지 않는다 (옛 번호의 답이 다른 그림에 옮겨지지 않게).
  const moves = !kept && inPlace && split.parts.some(p => labels.get(p.id) !== input.nameHints[String(p.id)]);
  const template = (qs: Question[]): Answers => {
    if (!folder) return answerTemplate(qs, answers);
    if (stale) return { ...answerTemplate(qs, answers), parts: { ...input.nameHints }, parts_about: was };
    if (moves) { const { parts_about: _, ...t } = answerTemplate(qs, answers); return { ...t, parts: {} }; }
    // 결과가 다른 폴더면 입력은 그대로라, 적었던 이름 답이 다음에도 있어야 한다.
    return inPlace && !kept ? { ...answerTemplate(qs, answers), parts_about: next } : { ...answerTemplate(qs, already ? answers : { ...answers, parts: written }), parts_about: was };
  };


  const refPath = o.ref ?? input.autoRef;
  const partsOut = names.parts.map(p => ({ id: p.id, name: p.name, role: p.role, confidence: +p.confidence.toFixed(2), why: p.why }));
  const inputOut = { image: o.input, sha256: await sha256File(input.hashPath).catch(() => ''), size: [split.sheet.w, split.sheet.h], reference: refPath ?? null, mode: split.mode };
  const hasHands = handParts.length > 0;

  // 기준 그림이 없으면 리깅하지 않는다. 파츠가 좌우로 뒤집혔는지, 소품이 어디에 붙는지는 기준 그림과 견줘야 알 수 있다.
  // 다른 질문에 답하게 한 뒤에야 알려 주면 헛일이 되므로 가장 먼저 본다.
  if (!refPath) {
    const verdict = '기준 그림(조립된 전신 그림)이 없어서 리깅을 시작하지 않았어요. 파츠가 좌우로 뒤집혀 그려졌는지, 모자나 소품이 어디에 붙는지는 기준 그림과 견줘야 확인할 수 있어요.';
    const show = ['debug/numbered.webp'];
    const report = { tool: 'madirig', version: await version(), status: 'needs_input', headline: '리깅하지 않음: 기준 그림이 필요함', name, verdict, input: inputOut, parts: partsOut, anatomy: { verdict: 'unknown' as const, hands_swapped: handsSwapped, items: [] }, body: o.body, hand_kind: handKind, made_by: madeBy, hand_review: o.handReview ?? null, head_torso: headTorso, structure_lock: structureLock, segments: segmentsInfo, fix_guide: null, show, next: ['조립된 전신 그림을 --ref로 주고 다시 실행하세요. 파츠 그림 이름이 <이름>_parts.png이면 같은 폴더의 <이름>_ref.png를 알아서 찾아요.', '기준 그림은 파츠 시트와 같은 캐릭터, 같은 옷, 같은 방향(오른쪽을 보는 모습)이어야 해요.'] };
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 1));
    await writeFile(join(dir, 'REPORT.md'), blockedMarkdown(report));
    log('[run] 기준 그림이 없어서 리깅하지 않고 멈춰요');
    out({ status: 'needs_input', reason: 'REFERENCE_NEEDED', out: dir, message: verdict, show: show.map(x => join(dir, x)), report: join(dir, 'REPORT.md') });
    return EXIT.NEEDS_INPUT;
  }

  // 있어야 할 부위가 하나씩 있는지 (검사 기준표 가4). 없는 부위를 반대쪽 그림으로 말없이 채우지 않는다.
  const bodyRoster = roster(names.parts, answers);
  const rosterBad = bodyRoster.filter(r => r.state === 'missing' || r.state === 'duplicate');

  // 답이 꼭 필요한지.
  const firstQs = buildQuestions(names, answers, eye, null, askHands, [], rosterBad, handKind);
  const hints = backgroundHints(split, names.missing.length > 0 || rosterBad.some(r => r.state === 'missing')), warned = hints.length ? { warnings: hints } : {};
  if (hints.length) for (const q of firstQs) if (q.type === 'name_parts') q.ask += ` ${hints.join(' ')}`;
  /** 답 틀. 빠진 부위는 absent에 자리를 만들어 둔다. 까닭이 비어 있으면 여전히 빠진 것으로 친다. */
  const rosterTemplate = (): Answers => {
    const tpl = template(firstQs);
    if (rosterBad.some(r => r.state === 'missing')) tpl.absent = { ...Object.fromEntries(rosterBad.filter(r => r.state === 'missing').map(r => [r.name, ''])), ...(tpl.absent ?? {}) };
    return tpl;
  };
  // 머리+몸통 합본 게이트에서 걸리면 리깅하지 않는다 (선언 겹침, 목 경계 없음·거짓, 표정본 몸통 불일치, absent 우회).
  if (headTorsoGate.problems.length) {
    const items = headTorsoGate.problems.map(q => ({ check: 'head_torso' as const, part: q.part, id: q.id, verdict: 'fail' as const, blocking: true, code: q.code, measured: {}, why: q.why }));
    const verdict = `머리+몸통 합본 게이트에서 떨어져 리깅을 하지 않았어요. ${items.map(i => i.why).join(' ')}`;
    const show = ['debug/numbered.webp'];
    const next = [...hints, 'answers.json의 parts 선언과 head_torso 목 경계 비율을 고쳐 다시 실행하세요. 합본은 head_torso 하나만 두고 따로 그린 머리·몸통은 빼야 하며, 표정본은 head_torso_<표정>으로 적고 몸통이 기본본과 같아야 해요.'];
    const report = { tool: 'madirig', version: await version(), status: 'blocked', headline: '리깅하지 않음: 머리+몸통 합본 게이트', name, verdict, input: inputOut, parts: partsOut, anatomy: { verdict: 'fail' as const, hands_swapped: handsSwapped, items }, body: o.body, hand_kind: handKind, made_by: madeBy, hand_review: o.handReview ?? null, head_torso: null, structure_lock: structureLock, segments: segmentsInfo, fix_guide: null, show, next };
    await writeFile(join(dir, 'anatomy.json'), JSON.stringify({ version: 1, ...report.anatomy }, null, 1));
    await writeFile(join(dir, 'questions.json'), JSON.stringify({ version: 1, questions: firstQs, how: 'answers.template.json을 고쳐 answers.json으로 저장하고 --answers로 넘겨 다시 실행하세요.' }, null, 1));
    await writeFile(join(dir, 'answers.template.json'), JSON.stringify(rosterTemplate(), null, 1));
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 1));
    await writeFile(join(dir, 'REPORT.md'), blockedMarkdown(report));
    log('[run] 머리+몸통 합본 게이트에서 떨어져 리깅하지 않아요');
    out({ status: 'blocked', reason: 'HEAD_TORSO_GATE', out: dir, message: verdict, ...warned, questions: join(dir, 'questions.json'), answer_template: join(dir, 'answers.template.json'), anatomy: items.map(i => ({ part: i.part, id: i.id, code: i.code, why: i.why })), fix_guide: null, show: show.map(x => join(dir, x)), report: join(dir, 'REPORT.md') });
    return EXIT.BLOCKED;
  }
  // 구간 파츠 게이트에서 걸리면 리깅하지 않는다 (짝 미완성, 통째 팔다리와 중복, 구간 길이 비율).
  if (segmentGate.problems.length) {
    const items = segmentGate.problems.map(q => ({ check: 'segments' as const, part: q.part, id: q.id, verdict: 'fail' as const, blocking: true, code: q.code, measured: {}, why: q.why }));
    const verdict = `구간 파츠 게이트에서 떨어져 리깅을 하지 않았어요. ${items.map(i => i.why).join(' ')}`;
    const show = ['debug/numbered.webp'];
    const next = [...hints, 'answers.json의 parts 구간 선언을 고쳐 다시 실행하세요. 팔은 upper_arm+forearm, 다리는 thigh+shin+foot가 다 있어야 하고, 통째 arm_R/leg_R와 같이 있으면 안 돼요.'];
    const report = { tool: 'madirig', version: await version(), status: 'blocked', headline: '리깅하지 않음: 구간 파츠 게이트', name, verdict, input: inputOut, parts: partsOut, anatomy: { verdict: 'fail' as const, hands_swapped: handsSwapped, items }, body: o.body, hand_kind: handKind, made_by: madeBy, hand_review: o.handReview ?? null, head_torso: headTorso, structure_lock: structureLock, segments: null, fix_guide: null, show, next };
    await writeFile(join(dir, 'anatomy.json'), JSON.stringify({ version: 1, ...report.anatomy }, null, 1));
    await writeFile(join(dir, 'questions.json'), JSON.stringify({ version: 1, questions: firstQs, how: 'answers.template.json을 고쳐 answers.json으로 저장하고 --answers로 넘겨 다시 실행하세요.' }, null, 1));
    await writeFile(join(dir, 'answers.template.json'), JSON.stringify(rosterTemplate(), null, 1));
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 1));
    await writeFile(join(dir, 'REPORT.md'), blockedMarkdown(report));
    log('[run] 구간 파츠 게이트에서 떨어져 리깅하지 않아요');
    out({ status: 'blocked', reason: 'SEGMENT_GATE', out: dir, message: verdict, ...warned, questions: join(dir, 'questions.json'), answer_template: join(dir, 'answers.template.json'), anatomy: items.map(i => ({ part: i.part, id: i.id, code: i.code, why: i.why })), fix_guide: null, show: show.map(x => join(dir, x)), report: join(dir, 'REPORT.md') });
    return EXIT.BLOCKED;
  }
  // 구조 잠금 게이트에서 걸리면 리깅하지 않는다 (선언 누락, 참조 그림 선언 누락, 템플릿 불일치, 상자·경계·관절 자리 벗어남).
  if (structureGate.problems.length) {
    const items = structureGate.problems.map(q => ({ check: 'structure_lock' as const, part: q.part, id: q.id, verdict: 'fail' as const, blocking: true, code: q.code, measured: {}, why: q.why }));
    const verdict = `구조 잠금 게이트에서 떨어져 리깅을 하지 않았어요. ${items.map(i => i.why).join(' ')}`;
    const show = ['debug/numbered.webp'];
    const next = [...hints, 'answers.json의 structure 선언(template, canvas, boxes, joints, ratios, reference)을 고쳐 다시 실행하세요. 허용 오차는 임시 값이라 실측한 맞는 그림과 틀린 그림으로 확정해야 해요. 구조 잠금 선언이 비율·손 크기 검사를 대신하지는 않아요.'];
    const report = { tool: 'madirig', version: await version(), status: 'blocked', headline: '리깅하지 않음: 구조 잠금 게이트', name, verdict, input: inputOut, parts: partsOut, anatomy: { verdict: 'fail' as const, hands_swapped: handsSwapped, items }, body: o.body, hand_kind: handKind, made_by: madeBy, hand_review: o.handReview ?? null, head_torso: headTorso, structure_lock: null, segments: segmentsInfo, fix_guide: null, show, next };
    await writeFile(join(dir, 'anatomy.json'), JSON.stringify({ version: 1, ...report.anatomy }, null, 1));
    await writeFile(join(dir, 'questions.json'), JSON.stringify({ version: 1, questions: firstQs, how: 'answers.template.json을 고쳐 answers.json으로 저장하고 --answers로 넘겨 다시 실행하세요.' }, null, 1));
    await writeFile(join(dir, 'answers.template.json'), JSON.stringify(rosterTemplate(), null, 1));
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 1));
    await writeFile(join(dir, 'REPORT.md'), blockedMarkdown(report));
    log('[run] 구조 잠금 게이트에서 떨어져 리깅하지 않아요');
    out({ status: 'blocked', reason: 'STRUCTURE_GATE', out: dir, message: verdict, ...warned, questions: join(dir, 'questions.json'), answer_template: join(dir, 'answers.template.json'), anatomy: items.map(i => ({ part: i.part, id: i.id, code: i.code, why: i.why })), fix_guide: null, show: show.map(x => join(dir, x)), report: join(dir, 'REPORT.md') });
    return EXIT.BLOCKED;
  }
  const blocking = firstQs.filter(q => q.type === 'name_parts' && q.blocking && !q.answered);
  /** 파츠 그림에서 찾은 팔과 다리의 자리 (사전 검수에 넣는 꼴). */
  const limbsOf = (a: Analysis, kind: 'arm' | 'leg'): LimbInput[] => SIDES.flatMap(sd => {
    const lm = a[kind][sd], info = a.parts.get(`${kind}_${sd}`);
    return lm && info && !a.shared.has(`${kind}_${sd}`) ? [{ name: `${kind}_${sd}`, id: info.named.id, side: sd, landmarks: lm }] : [];
  });
  // 구간 파츠는 합본 조각 하나로 이어 붙여 기존 arm_R/leg_R 흐름에 넣는다.
  const mergedLimbs = new Map<string, PartInfo>();
  if (segmentsInfo) for (const limb of segmentsInfo.limbs) {
    const def = SEGMENT_LIMBS.find(d => d.limb === limb.limb)!;
    const pieces = limb.segments.map(seg => split.parts.find(p => p.id === seg.id)!);
    const piece = mergeSegments(limb.limb, pieces);
    mergedLimbs.set(limb.limb, {
      piece,
      named: { id: piece.id, role: def.kind, side: def.side, name: limb.limb, confidence: 1, why: `구간 합본 (${limb.segments.map(x => x.name).join('+')})` },
      feats: measurePart(piece, null),
    });
  }
  const analyzeParts = (): Analysis => analyze([
    ...names.parts.filter(n => variantExpression(n.name) === null && !isSegmentName(n.name)).map((n): PartInfo => ({ piece: split.parts.find(p => p.id === n.id)!, named: n, feats: feats.find(f => f.id === n.id)! })),
    ...mergedLimbs.values(),
  ], { share: new Set(bodyRoster.filter(r => r.state === 'shared').map(r => r.name)), flipHands: new Set(names.parts.filter(p => p.role === 'hand' && wristFlipped(p.id)).map(p => p.name)), headTorsoNeckT: headTorso?.headHeight });
  // parts 답을 쓰지 않았으면 --no-ask여도 멈춘다: 이름을 바꾸라는 말을 버리고 지금 이름으로 리깅하지 않는다.
  if (stale || (blocking.length && !o.noAsk)) {
    // 이름을 묻느라 멈춰도 파츠 그림만으로 볼 수 있는 사전 검수는 해서 같이 알린다.
    // 그림을 다시 받아야 하는 것을 이름에 답한 다음 실행에서야 알리면 한 번을 헛돈다. 기준 그림과 견주는 검사는 오래 걸리고 이름에 기대서, 이름을 정한 뒤에 한다.
    const a = analyzeParts(), early = anatomyGate(handInputs(), limbsOf(a, 'arm'), limbsOf(a, 'leg'), answers.checks, { human, about, hiddenHands: hidden, ...gateOpts });
    await writeFile(join(dir, 'anatomy.json'), JSON.stringify({ version: 1, stage: 'before_names', verdict: early.verdict, hands_swapped: handsSwapped, items: early.items }, null, 1));
    const bad = early.items.filter(i => i.blocking && i.verdict === 'fail'), hand = early.items.filter(i => i.check === 'hand_side' && i.blocking && i.verdict === 'unknown');
    const said = ['파츠 이름에 답이 필요해서 리깅을 시작하지 않았어요.', ...(stale ? [STALE_NAMES] : [])];
    if (bad.length) said.push(`파츠 그림만으로 먼저 본 사전 검수에서 불합격이 ${bad.length}건 있어요. ${bad.map(i => `${itemPartKo(i.part)}: ${i.why}`).join(' ')} 이름에 답해도 여기서 리깅이 막히고, 그림이 틀린 것이면 그 파츠를 다시 받아야 해요. 이름이 바뀌면 이 결과도 바뀔 수 있으니, 그 파츠의 이름이 맞는지 먼저 보세요. 다시 받는 요청서는 이름에 답한 다음 실행에서 나와요.`);
    const renamed = early.items.filter(i => i.check === 'hand_named' && i.blocking && i.verdict === 'unknown');
    if (renamed.length) said.push(`${renamed.map(i => `${i.id}번 ${i.part}`).join(', ')}: 손일 수 있는 조각에 손이 아닌 이름이 붙어 있어요. 이름에 답할 때 손이면 hand_R이나 hand_L로 적고, 아니면 사용자에게 확인해 주세요.`);
    if (hand.length) said.push(specialHand ? `${hand.map(i => `${i.id}번 ${i.part}`).join(', ')}: ${HAND_KO[handKind]} 증거 두 가지 이상이 같은 쪽을 가리키고 검수자 확인 기록(--hand-review)이 있어야 해요. debug/hands.webp를 검수자에게 보여 주세요.` : `${hand.map(i => `${i.id}번 ${i.part}`).join(', ')}: 오른손인지 왼손인지 사용자가 확인해야 해요. 사용자에게 debug/hands.webp를 보여 주고, 정해 준 쪽을 --human-hand ${hand.map(i => `${i.id}=<right|left>`).join(',')}로 주세요.`);
    said.push('그림을 보고 답할 나머지 질문은 이름을 정한 뒤에 물어요.');
    await writeFile(join(dir, 'questions.json'), JSON.stringify({ version: 1, questions: firstQs, how: 'answers.template.json을 고쳐 answers.json으로 저장하고 --answers로 넘겨 다시 실행하세요. --no-ask를 주면 지금 추정대로 끝까지 가요.' }, null, 1));
    await writeFile(join(dir, 'answers.template.json'), JSON.stringify(rosterTemplate(), null, 1));
    log('[run] 파츠 이름에 답이 필요해서 멈춰요');
    out({ status: 'needs_input', out: dir, questions: join(dir, 'questions.json'), answer_template: join(dir, 'answers.template.json'), message: said.join(' '), anatomy: [...bad, ...hand].map(i => ({ part: i.part, id: i.id, code: i.code, why: i.why })), show: [join(dir, 'debug', 'numbered.webp'), ...(hasHands && (bad.length || hand.length) ? [join(dir, 'debug', 'hands.webp')] : [])], ...warned, reason: stale ? 'PARTS_ANSWER_STALE' : names.missing.length ? 'ROLE_MISSING' : rosterBad.length ? 'PART_MISSING' : names.minConfidence < 0.6 ? 'NAMES_UNSURE' : 'PROP_UNNAMED' });
    return EXIT.NEEDS_INPUT;
  }
  // 이름을 다 정하고도(또는 --no-ask로 묻지 않고) 부위가 없거나 겹치면 리깅하지 않는다.
  if (rosterBad.length) {
    const items = rosterItems(bodyRoster, '');
    const bad = items.filter(i => i.verdict === 'fail');
    const verdict = `있어야 할 부위가 맞지 않아 리깅을 하지 않았어요. ${bad.map(i => i.why).join(' ')}`;
    const next: string[] = [...hints];
    if (bad.some(i => i.code === 'PART_MISSING')) next.push('빠뜨린 부위면 그려서 시트에 넣고 다시 실행하세요. 이름이 잘못 붙은 것이면 answers.json의 parts에서 고치세요. 가려서 그리지 않은 부위면 answers.json의 absent에 { "부위 이름": "까닭" }을 적으세요 (리그에서 빠져요). 반대쪽과 같은 그림을 쓰려면 same_as에 { "hand_L": "hand_R" }처럼 적으세요.');
    if (bad.some(i => i.code === 'PART_DUPLICATE')) next.push('같은 이름이 두 조각에 붙어 있어요. answers.json의 parts에서 하나만 남기고 고친 뒤 다시 실행하세요.');
    const show = ['debug/numbered.webp'];
    const report = { tool: 'madirig', version: await version(), status: 'blocked', headline: '리깅하지 않음: 있어야 할 부위가 맞지 않음', name, verdict, input: inputOut, parts: partsOut, anatomy: { verdict: 'fail' as const, hands_swapped: handsSwapped, items }, body: o.body, hand_kind: handKind, made_by: madeBy, hand_review: o.handReview ?? null, head_torso: headTorso, structure_lock: structureLock, segments: segmentsInfo, fix_guide: null, show, next };
    await writeFile(join(dir, 'anatomy.json'), JSON.stringify({ version: 1, ...report.anatomy }, null, 1));
    // 이름을 고치거나 없는 까닭을 적을 수 있게 질문과 답 틀도 남긴다.
    await writeFile(join(dir, 'questions.json'), JSON.stringify({ version: 1, questions: firstQs, how: 'answers.template.json을 고쳐 answers.json으로 저장하고 --answers로 넘겨 다시 실행하세요. 없는 부위는 absent에 까닭을 적어야 지나가요.' }, null, 1));
    await writeFile(join(dir, 'answers.template.json'), JSON.stringify(rosterTemplate(), null, 1));
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 1));
    await writeFile(join(dir, 'REPORT.md'), blockedMarkdown(report));
    log('[run] 있어야 할 부위가 없거나 겹쳐서 리깅하지 않아요');
    out({ status: 'blocked', reason: 'PARTS_INCOMPLETE', out: dir, message: verdict, ...warned, questions: join(dir, 'questions.json'), answer_template: join(dir, 'answers.template.json'), anatomy: bad.map(i => ({ part: i.part, id: i.id, code: i.code, why: i.why })), fix_guide: null, show: show.map(x => join(dir, x)), report: join(dir, 'REPORT.md') });
    return EXIT.BLOCKED;
  }

  // 분석과 자리 찾기.
  t = Date.now();
  const analysis = analyzeParts();
  if (!analysis.torso) { out({ status: 'error', error: '몸통 파츠를 찾지 못했어요. answers.json의 parts에서 몸통 번호에 torso를 지정해 주세요.', show: [join(dir, 'debug', 'numbered.webp')] }); return EXIT.ERROR; }

  // 해부학 사전 검수: 손과 팔이 몸에 맞는 방향으로 그려졌는지 먼저 본다. 통과하지 못하면 리깅하지 않는다.
  const limbIn = (kind: 'arm' | 'leg'): LimbInput[] => limbsOf(analysis, kind);
  /** 사전 검수를 통과하지 못했을 때: 답이 필요하면 needs_input으로, 정상이 아니면 blocked로 멈춘다. */
  const stopAtGate = async (gate: AnatomyResult, anatomy: { verdict: AnatomyResult['verdict']; hands_swapped: boolean; items: AnatomyResult['items'] }, extraShow: string[], placed: PlaceResult | null = null): Promise<number> => {
    // 모델과 답이 다르거나 다른 손을 기다리는 손도 물어본다.
    for (const i of gate.items) if (i.check === 'hand_side' && i.verdict === 'unknown') askHands.add(i.id);
    const firstQs = beforeRig(buildQuestions(names, answers, eye, placed, askHands, gate.items.filter(i => i.look), [], handKind));
    await writeFile(join(dir, 'questions.json'), JSON.stringify({ version: 1, questions: firstQs, how: 'answers.template.json을 고쳐 answers.json으로 저장하고 --answers로 넘겨 다시 실행하세요. 손 질문은 --no-ask로 건너뛸 수 없어요.' }, null, 1));
    await writeFile(join(dir, 'answers.template.json'), JSON.stringify(template(firstQs), null, 1));
    const show = [...(hasHands ? ['debug/hands.webp'] : []), 'debug/numbered.webp', ...extraShow];
    if (gate.verdict === 'unknown') {
      const need = gate.items.filter(i => i.blocking && i.verdict === 'unknown');
      const handNeed = need.filter(i => i.check === 'hand_side'), nameNeed = need.filter(i => i.check === 'hand_named'), lookNeed = need.filter(i => i.check !== 'hand_side' && i.check !== 'hand_named');
      const said: string[] = [];
      if (handNeed.length) said.push(specialHand ? `${handNeed.map(i => `${i.id}번 ${i.part}`).join(', ')}: ${HAND_KO[handKind]} 좌우 증거가 모자라거나 어긋나거나, 검수자 확인 기록이 필요해요.` : `${handNeed.map(i => `${i.id}번 ${i.part}`).join(', ')}: 오른손인지 왼손인지 ${o.noVision ? '' : '손 인식 모델이 가리지 못했거나 답과 달라서 '}사용자가 직접 확인해 주어야 해요.`);
      if (nameNeed.length) said.push(`${nameNeed.map(i => `${i.id}번 ${i.part}`).join(', ')}: 손일 수 있는 조각에 손이 아닌 이름이 붙어 있어요. 손이 아니라는 것은 사용자가 직접 확인해 주어야 해요.`);
      if (lookNeed.length) said.push(`계산으로 가리지 못해 그림을 보고 답해야 하는 것이 ${lookNeed.length}건 있어요: ${lookNeed.map(i => `${itemName(i)}(${i.table ?? i.check})`).join(', ')}.`);
      // 소품을 붙일 곳도 아직 모르면 같은 질문 파일에 함께 들어 있다: 한 번에 답하게 알린다 (멈추는 횟수를 줄인다).
      const attachAlso = placed?.attachIssues ?? [];
      if (attachAlso.length) said.push(`소품을 붙일 곳 ${attachAlso.length}건(${attachAlso.map(i => i.part).join(', ')})도 같은 questions.json에 있어요. 함께 답하면 다시 멈추지 않아요.`);
      const verdict = `해부학 사전 검수를 마치지 못해 리깅을 시작하지 않았어요. ${said.join(' ')}`;
      const next: string[] = [...hints];
      if (handNeed.length && specialHand) next.push('debug/hands.webp를 크게 보고 questions.json의 손 증거 질문(보이는 면, 엄지 쪽, 손가락 방향, 표식, 오른손인지 왼손인지)에 답하세요. 엄지·면·표식 가운데 두 가지 이상이 같은 쪽을 가리켜야 해요. 엄지가 안 보이면 엄지 돌출이 보이게 그림을 다시 받아야 해요.', '증거가 맞으면 만든 쪽(--made-by)과 다른 검수자에게 debug/hands.webp를 보여 주고 확인 기록을 받아 --hand-review <기록.json>으로 주어 다시 실행하세요. 만든 쪽과 검수자 이름이 같으면 거부해요. 기록은 이 그림과 증거 답에 묶여, 그림이 바뀌면 다시 받아야 해요.');
      else if (handNeed.length) next.push('debug/hands.webp를 크게 보고 questions.json의 손 질문(보이는 면, 엄지 쪽, 오른손인지 왼손인지)에 답하고, 사용자에게도 그 그림을 보여 주고 물어보세요. 비서의 답만으로는 통과하지 않아요.', `사용자가 정한 쪽을 --human-hand로 주어 다시 실행하세요: --human-hand ${handNeed.map(i => `${i.id}=<right|left>`).join(',')}. 사용자가 확인하지 않은 쪽을 비서가 적으면 안 돼요.`);
      if (nameNeed.length) next.push(`${nameNeed.map(i => `${i.id}번 ${i.part}`).join(', ')}: 손이 맞으면 answers.json의 parts에서 hand_R이나 hand_L로 이름을 고치세요. 아니면 사용자에게 debug/hands.webp를 보여 주고 물어, 손이 아니라고 한 조각만 --human-hand ${nameNeed.map(i => `${i.id}=none`).join(',')}으로 주세요. 답 파일에 적은 것과 비서의 판단만으로는 통과하지 않아요.`);
      if (lookNeed.length) next.push('questions.json의 질문마다 적힌 그림을 보고, answers.json의 checks에 ok(문제없음), problem(문제 있음), unsure(모름)로 답한 뒤 --answers로 다시 실행하세요. problem이라고 답하면 리깅하지 않고 그 파츠의 수정 요청서를 내요.');
      next.push('가릴 수 없으면 어림으로 답하지 말고 사람에게 물어보세요.');
      const report = { tool: 'madirig', version: await version(), status: 'needs_input', name, verdict, input: inputOut, parts: partsOut, anatomy, body: o.body, hand_kind: handKind, made_by: madeBy, hand_review: o.handReview ?? null, head_torso: headTorso, structure_lock: structureLock, segments: segmentsInfo, fix_guide: null, show, next };
      await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 1));
      await writeFile(join(dir, 'REPORT.md'), blockedMarkdown(report));
      log('[run] 사전 검수에 눈으로 보고 한 답이 필요해서 리깅하지 않고 멈춰요');
      out({ status: 'needs_input', reason: 'ANATOMY_CHECK_NEEDED', out: dir, message: verdict, questions: join(dir, 'questions.json'), answer_template: join(dir, 'answers.template.json'), anatomy: need.map(i => ({ part: i.part, id: i.id, code: i.code, why: i.why })), ...(attachAlso.length ? { attach: attachAlso.map(i => ({ part: i.part, code: i.code, guess: i.guess, options: i.options, why: i.why })) } : {}), show: show.map(x => join(dir, x)), report: join(dir, 'REPORT.md') });
      return EXIT.NEEDS_INPUT;
    }
    const bad = gate.items.filter(i => i.blocking && i.verdict === 'fail');
    const handWrong: HandWrong[] = bad.filter(i => i.code === 'HAND_WRONG_SIDE').map(i => ({ part: i.part, id: i.id, is: i.measured.side as 'right' | 'left', by: String(i.measured.source ?? 'answer') }));
    // 그림이 보는 쪽이 문제면 (시트가 왼쪽을 보거나, 시트와 기준 그림이 서로 반대쪽을 봄) 다시 그릴 일이 아니라 입력을 뒤집을 일이다.
    // 이때 나온 다른 불합격은 뒤집은 뒤에 다시 봐야 하므로, 요청서를 내지 않는다.
    const facing = bad.filter(i => i.code === 'FACING_LEFT' || i.code === 'REF_FACING_MISMATCH');
    // 두 발끝이 왼쪽을 향하는데(보는 쪽을 아직 답하지 않음) 기준 그림과 반대로 맞는 파츠가 있으면, 파츠가 아니라 시트가 통째로 뒤집힌 것일 수 있다.
    // 보는 쪽부터 답해야 하므로, 그 파츠를 다시 그리라는 요청서는 아직 내지 않는다.
    const leftOpen = gate.items.find(i => i.check === 'facing' && i.verdict === 'unknown' && i.measured.facing === 'left');
    const sheetFlipped = !facing.length && !!leftOpen && bad.some(i => i.code === 'PART_MIRRORED');
    // 몸통이나 팔다리의 이름이 다른 조각에 붙었다고 답한 것도 그림을 다시 그릴 일이 아니라 이름을 고칠 일이다.
    const misnamed = bad.filter(i => i.code === 'TORSO_MISNAMED' || i.code === 'LIMB_SWAPPED'), handNamed = bad.filter(i => i.code === 'HAND_MISNAMED'), handShared = bad.filter(i => i.code === 'HAND_SHARED_TWO_SIDES');
    // 기준 그림이 다른 캐릭터이거나 틀렸다고 답했으면, 그 그림과 견줘 나온 불합격은 믿을 수 없다. 기준 그림부터 바꾼다.
    const refBad = bad.filter(i => i.code === 'REF_OTHER_CHARACTER' || i.code === 'REF_WRONG');
    const guide = facing.length || sheetFlipped || misnamed.length || handNamed.length || refBad.length ? null : await writeFixGuide({ dir, name, analysis, refPath, eyeFailed: [], answers, key: split.key, layerConflicts: [], handWrong, anatomyFails: bad });
    const verdict = `해부학 사전 검수에서 떨어져 리깅을 하지 않았어요. ${(facing.length ? facing : bad).map(i => `${itemPartKo(i.part)}: ${i.why}`).join(' ')}`;
    const next: string[] = [...hints];
    if (facing.some(i => i.code === 'FACING_LEFT')) next.push('왼쪽을 보는 시트예요. 파츠 그림과 기준 그림을 둘 다 좌우로 뒤집은 뒤(한쪽만 뒤집으면 안 돼요) 다시 실행하세요. 그러면 오른쪽을 보는 캐릭터로 리깅돼요.');
    else if (facing.length) next.push('파츠 시트와 기준 그림이 서로 반대쪽을 보고 있어요. 오른쪽을 보는 그림은 그대로 두고, 왼쪽을 보는 그림만 좌우로 뒤집어 다시 실행하세요. 파츠를 다시 그릴 필요는 없어요.');
    if (facing.length && bad.length > facing.length) next.push('다른 불합격 항목은 그림을 뒤집은 뒤에 다시 검수해요.');
    if (handNamed.length) next.push(`answers.json의 parts에서 ${handNamed.map(i => `${i.id}번 ${i.part}`).join(', ')}의 이름을 hand_R이나 hand_L로 고치고, absent에 적은 손을 지운 뒤 다시 실행하세요. 그림을 다시 받을 일은 아니에요.`);
    if (handShared.length) next.push(`${handShared.map(i => i.part).join(', ')}를 따로 그려 시트에 넣으세요. 가려서 보이지 않는 손이면 answers.json의 same_as를 지우고 absent에 까닭을 적으세요 (그 손은 리그에서 빠져요).`);
    if (sheetFlipped) next.push(`두 발끝이 모두 화면 왼쪽을 향하고, 기준 그림과 좌우가 반대로 맞는 파츠가 있어요 (${bad.filter(i => i.code === 'PART_MIRRORED').map(i => i.part).join(', ')}). 시트가 왼쪽을 보는 그림이면 파츠를 다시 그릴 일이 아니에요: 파츠 그림(시트)을 좌우로 뒤집어 다시 실행하세요. 기준 그림도 왼쪽을 보고 있으면 둘 다 뒤집어요.`, `오른쪽을 보는 시트가 맞다면 answers.json의 checks에 "${leftOpen!.look}": "ok"를 적어 다시 실행하세요. 그러면 뒤집힌 파츠의 수정 요청서를 내요.`);
    else if (misnamed.length && misnamed.every(i => i.code === 'LIMB_SWAPPED')) next.push(`answers.json의 parts에서 서로 바뀐 팔(또는 다리)의 이름을 맞바꿔 다시 실행하세요.${folder ? ' 파츠 폴더면 answers.template.json의 parts_about도 함께 적어 주세요.' : ''} ${misnamed[0].why}`);
    else if (misnamed.length) next.push('answers.json의 parts에서 진짜 몸통 조각의 번호에 torso라고 적고, 몸통이라고 잘못 붙었던 조각에는 맞는 이름(예: hair_back, 소품이면 이름)을 적어 다시 실행하세요. debug/numbered.webp에 조각 번호가 있어요. 그림을 다시 받을 일은 아니에요.');
    else if (refBad.length) next.push('기준 그림부터 바꿔 주세요: 이 파츠들과 같은 캐릭터, 같은 옷이고 두 손과 팔다리가 바르게 그려진 전신 그림을 --ref로 주고 다시 실행하세요. 파츠를 다시 그리라는 요청서는 내지 않았어요. 기준 그림을 바꾸면 질문 이름이 달라져 다시 물어요.', ...(bad.length > refBad.length ? ['다른 불합격 항목은 기준 그림을 바꾼 뒤에 다시 검수해요.'] : []));
    else if (!facing.length && bad.length > handNamed.length + (guide ? 0 : handShared.length)) next.push(guide ? `${guide.file}의 요청서대로 그림을 다시 받아 parts 폴더에 덮어쓴 뒤 다시 실행하세요.` : '문제가 된 파츠의 그림을 다시 받아 parts 폴더에 덮어쓴 뒤 다시 실행하세요.');
    if (!facing.length && bad.some(i => i.check === 'hand_side' && i.code !== 'HAND_SHARED_TWO_SIDES')) next.push('눈 확인 답이 틀렸다면 answers.json을 고쳐 다시 실행하세요.');
    const report = { tool: 'madirig', version: await version(), status: 'blocked', name, verdict, input: inputOut, parts: partsOut, anatomy, body: o.body, hand_kind: handKind, made_by: madeBy, hand_review: o.handReview ?? null, head_torso: headTorso, structure_lock: structureLock, segments: segmentsInfo, fix_guide: guide, show: guide ? [...show, guide.file] : show, next };
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 1));
    await writeFile(join(dir, 'REPORT.md'), blockedMarkdown(report));
    log('[run] 해부학 사전 검수 불합격: 리깅하지 않아요');
    out({ status: 'blocked', reason: 'ANATOMY_FAILED', out: dir, message: verdict, anatomy: bad.map(i => ({ part: i.part, id: i.id, code: i.code, why: i.why })), fix_guide: guide ? join(dir, guide.file) : null, show: report.show.map(x => join(dir, x)), report: join(dir, 'REPORT.md') });
    return EXIT.BLOCKED;
  };

  // 1) 그림만으로 볼 수 있는 것: 손 좌우, 팔꿈치가 꺾인 방향, 발끝 방향, 보는 쪽.
  // 더 있는 부위(가4): 이름 없는 조각이 이미 찾은 팔, 다리, 손과 닮았으면 묻는다.
  const extras = extraParts(feats, names.parts);
  if (extras.length) log(`[run] 이미 찾은 부위와 닮은 이름 없는 조각이 있어요: ${extras.map(e => `${e.id}번(${e.like}와 닮음)`).join(', ')}`);
  // 눈으로만 볼 수 있는 것: 손 그림이 온전한지(가11), 한 조각에 다른 부위가 섞이지 않았는지(가12). 저마다 한 질문이다.
  const eyes = { handPieces: names.parts.filter(p => p.role === 'hand').map(p => ({ id: p.id, name: p.name })), pieces: names.parts.map(p => ({ id: p.id, name: p.name })) };
  let gate = anatomyGate(handInputs(), limbIn('arm'), limbIn('leg'), answers.checks, { human, about, roster: bodyRoster, extras, hiddenHands: hidden, ...eyes, ...gateOpts });
  let anatomy = { verdict: gate.verdict, hands_swapped: handsSwapped, items: gate.items };
  await writeFile(join(dir, 'anatomy.json'), JSON.stringify({ version: 1, ...anatomy }, null, 1));
  // 불합격이면 바로 멈춘다. 답이 필요한 것만 있으면 기준 그림과 견준 뒤에 한꺼번에 묻는다 (두 번 왕복하지 않게).
  if (gate.verdict === 'fail') return stopAtGate(gate, anatomy, []);

  // 2) 기준 그림에서 파츠 자리를 찾고, 파츠마다 기준 그림과 같은 방향인지 견준다.
  log(`[run] 기준 그림 ${refPath}에서 파츠 자리 찾는 중`);
  const refRaster = await readRaster(refPath);
  const ref = prepareRef(refRaster);
  // 답 파일의 attach에서 아직 답하지 않은 칸(unsure, 빈칸)은 뺀다.
  const attach: Record<string, string> = {};
  for (const [k, v] of Object.entries(answers.attach ?? {})) if (v && v !== 'unsure' && v !== '?') attach[k] = v;
  const place: PlaceResult = placeWithReference(analysis, ref, attach, m => log(`[ref] ${m}`));
  {
    // 기준 그림에서 찾은 자리를 눈으로 확인하는 그림. 앞에 그려지는 파츠가 위에 오게 그린다.
    const seen = Object.entries(place.found).filter(([n]) => (place.matches[n]?.score ?? 0) >= 0.6 && analysis.parts.has(n));
    const backToFront = ['hair_back', 'leg_L', 'leg_R', 'torso', 'head', 'hand_L', 'hand_R'];
    seen.sort((x, y) => (backToFront.indexOf(x[0]) < 0 ? 50 : backToFront.indexOf(x[0])) - (backToFront.indexOf(y[0]) < 0 ? 50 : backToFront.indexOf(y[0])));
    await writeWebp(join(dir, 'debug', 'reference.webp'), referenceOverlay(refRaster, seen.map(([n, xf]) => ({ piece: analysis.parts.get(n)!.piece, xf, label: String(analysis.parts.get(n)!.named.id) }))), 84);
  }
  if (place.ctx) {
    const tDir = Date.now();
    let direction = directionGate(analysis, place.ctx, m => log(`[dir] ${m}`));
    const torsoDir = direction.find(d => d.part === 'torso');
    const torsoBad = torsoDir && needsFacingCheck(torsoDir) ? torsoDir : undefined;
    if (torsoBad) {
      // 몸통이 뒤집혀 보이거나, 기준 그림에서 몸통을 찾지 못했다. 몸통만 뒤집혀 그려진 것인지, 기준 그림이 시트와 반대쪽을 보고 있는 것인지 가린다:
      // 기준 그림을 좌우로 뒤집어 다시 견줬을 때 몸통이 맞고 뒤집힌 파츠가 하나도 없으면, 그림은 멀쩡하고 보는 쪽만 반대다.
      // (실제 그림에서는 반대쪽을 보는 기준 그림에서 몸통을 아예 찾지 못해 "뒤집힘"이 아니라 "가릴 수 없음"으로 나오기도 한다.)
      log('[dir] 몸통이 기준 그림과 맞지 않아, 기준 그림이 반대쪽을 보고 있는 것은 아닌지 확인하는 중');
      const place2 = placeWithReference(analysis, prepareRef(mirrorRaster(refRaster)), attach);
      const dir2 = place2.ctx ? directionGate(analysis, place2.ctx) : [];
      if (referenceFacesOtherWay(dir2)) {
        direction = [{ part: 'torso', id: torsoBad.id, verdict: 'fail', code: 'REF_FACING_MISMATCH', asDrawn: torsoBad.asDrawn, mirrored: torsoBad.mirrored, why: `파츠 시트와 기준 그림이 서로 반대쪽을 보고 있어요. 기준 그림을 좌우로 뒤집어 견주면 ${dir2.filter(d => d.verdict === 'pass').map(d => d.part).join(', ')} 파츠가 그대로 맞아요. 파츠가 잘못 그려진 것이 아니에요.` }];
      }
    }
    // 팔다리의 앞뒤(나9). 방향이 틀린 파츠가 있으면 자리도 믿을 수 없으니, 고친 뒤에 견준다.
    // 맞춤은 뒤집혔다고 해도 사전 검수가 발끝을 보고 묻기로 바꾼 다리는 리깅까지 갈 수 있으니, 그때도 앞뒤를 견준다.
    const mirrored = anatomyGate(handInputs(), limbIn('arm'), limbIn('leg'), answers.checks, { human, direction, directionMargin: DIR_MARGIN, ...gateOpts }).items.some(i => i.check === 'direction' && i.verdict === 'fail');
    const order = mirrored ? undefined : limbOrder(analysis, place.ctx, m => log(`[order] ${m}`));
    lap('direction', tDir);
    // 몸통 이름(가5): 몸통이 기준 그림에서 맞지 않고 이름 없는 더 넓은 조각이 있으면 묻는다.
    const torsoNamed = names.parts.find(p => p.name === 'torso');
    const areaOf = (id: number): number => split.parts.find(q => q.id === id)?.area ?? 0;
    const doubt = torsoDoubt(torsoNamed ? { id: torsoNamed.id, area: areaOf(torsoNamed.id), score: place.matches.torso?.score ?? 0 } : undefined, names.parts.filter(p => p.role === 'prop').map(p => ({ id: p.id, name: p.name, area: areaOf(p.id) })));
    if (doubt) log(`[run] 몸통 이름이 의심스러워요: ${doubt.id}번(맞춤 점수 ${doubt.score})보다 넓은 이름 없는 조각 ${doubt.bigger.map(b => `${b.id}번`).join(', ')}`);
    // 기준 그림에서 파츠를 찾았는지(가6). 팔은 자리를 어깨에서 잡고 좌우 방향(나5)에서 따로 물어서 여기서는 세지 않는다.
    const matches = names.parts.filter(p => p.role !== 'prop' && place.matches[p.name]).map(p => ({ id: p.id, name: p.name, score: place.matches[p.name].score }));
    // 기준 그림 자체가 맞는지(가13): 파츠에 하는 손 좌우, 팔꿈치, 무릎, 발끝 검사를 기준 그림에도 한다.
    const tRef = Date.now();
    const refCheck = checkReference(analysis, place.ctx, refRaster, place.matches, o.noVision ? null : (img, d) => { try { return classifyHandBothWays(img, d); } catch (e) { return { side: null, why: (e as Error).message }; } }, m => log(`[ref] ${m}`));
    lap('ref_check', tRef);
    for (const f of refCheck) if (f.state === 'wrong') log(`[ref] 기준 그림에 틀려 보이는 곳: ${f.why}`);
    gate = anatomyGate(handInputs(), limbIn('arm'), limbIn('leg'), answers.checks, { human, direction, directionMargin: DIR_MARGIN, order, about, roster: bodyRoster, torsoDoubt: doubt, extras, hiddenHands: hidden, ...eyes, matches, refCheck, ...gateOpts });
    anatomy = { verdict: gate.verdict, hands_swapped: handsSwapped, items: gate.items };
    await writeFile(join(dir, 'anatomy.json'), JSON.stringify({ version: 1, ...anatomy }, null, 1));
    if (gate.verdict !== 'pass') return stopAtGate(gate, anatomy, ['debug/reference.webp'], place);
  } else if (gate.verdict !== 'pass') return stopAtGate(gate, anatomy, [], place);
  lap('reference', t);
  await writeFile(matchCacheFile, dumpMatchCache()).catch(() => {});

  // 눈 확인 상태.
  // 경고로 남은 것(리깅은 하되 답이 있어야 합격)은 질문으로 같이 낸다.
  const reviewOpen = gate.items.filter(i => i.grade === 'warn' && i.verdict === 'unknown');
  let qs = buildQuestions(names, answers, eye, place, askHands, gate.items.filter(i => i.look), [], handKind);
  // 3) 소품을 붙일 곳을 믿을 만큼 가리지 못했으면 묻는다. 엉뚱한 데 붙은 채로 합격이 나가면 안 된다.
  //    --no-ask면 어림대로 끝까지 가되, 합격으로 치지 않는다.
  const attachOpen = place.attachIssues;
  if (attachOpen.length && !o.noAsk) {
    beforeRig(qs);
    await writeFile(join(dir, 'questions.json'), JSON.stringify({ version: 1, questions: qs, how: 'answers.template.json을 고쳐 answers.json으로 저장하고 --answers로 넘겨 다시 실행하세요. attach의 unsure를 붙는 곳 이름으로 바꿔 주세요.' }, null, 1));
    await writeFile(join(dir, 'answers.template.json'), JSON.stringify(template(qs), null, 1));
    const verdict = `소품을 어디에 붙일지 기준 그림으로 가리지 못해 리깅을 시작하지 않았어요. ${attachOpen.map(i => `${i.part}: ${i.why}`).join(' ')}`;
    const show = ['debug/reference.webp', 'debug/numbered.webp'];
    const report = { tool: 'madirig', version: await version(), status: 'needs_input', headline: '리깅하지 않음: 소품을 붙일 곳에 답이 필요함', name, verdict, input: inputOut, parts: partsOut, anatomy, body: o.body, hand_kind: handKind, made_by: madeBy, hand_review: o.handReview ?? null, head_torso: headTorso, structure_lock: structureLock, segments: segmentsInfo, fix_guide: null, show, attach: attachOpen, next: ['debug/reference.webp(기준 그림에서 찾은 파츠 자리)와 기준 그림을 보고, questions.json의 attach 질문에 답해 answers.json으로 저장한 뒤 --answers로 다시 실행하세요.', '소품 없이 리깅하려면 그 소품에 none이라고 적어 주세요.'] };
    await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 1));
    await writeFile(join(dir, 'REPORT.md'), blockedMarkdown(report));
    log('[run] 소품을 붙일 곳에 답이 필요해서 멈춰요');
    out({ status: 'needs_input', reason: 'ATTACH_UNSURE', out: dir, message: verdict, questions: join(dir, 'questions.json'), answer_template: join(dir, 'answers.template.json'), attach: attachOpen.map(i => ({ part: i.part, code: i.code, guess: i.guess, options: i.options, why: i.why })), show: show.map(x => join(dir, x)), report: join(dir, 'REPORT.md') });
    return EXIT.NEEDS_INPUT;
  }
  // 답 파일의 미세 이동. 옮긴 자리는 아직 아무도 보지 않았으니, 옮긴 값에 묶어 다시 묻는다. 제자리(0, 0, 1배)인 값은 옮긴 것이 아니다.
  // 조립한 그림이 있어야 볼 수 있어서, 리깅하지 않고 멈추는 길에서는 묻지 않는다.
  const unused: string[] = [];
  for (const [part, n] of Object.entries(answers.nudge ?? {})) {
    const pl = place.placements.find(p => p.part === part), m: Nudge = { dx: n.dx ?? 0, dy: n.dy ?? 0, scale: n.scale ?? 1 };
    if (m.dx === 0 && m.dy === 0 && m.scale === 1) continue;
    if (!pl || pl.mode !== 'relative') { unused.push(`${part}(${analysis.parts.has(part) ? '관절이나 쥔 손에 붙어 있거나 리그에서 빠진 파츠' : '그런 이름의 파츠가 없음'})`); continue; }
    pl.tx += m.dx; pl.ty += m.dy; pl.scale *= m.scale; pl.source = 'answer'; pl.confidence = 1;
    eye.moved.set(part, m);
  }
  const movable = place.placements.filter(p => p.mode === 'relative').map(p => p.part);
  if (unused.length) place.notes.push({ code: 'NUDGE_UNUSED', message: `answers.json의 nudge에 적었지만 쓰이지 않았어요: ${unused.join(', ')}. ${movable.length ? `옮길 수 있는 파츠는 ${movable.join(', ')}예요.` : '이 캐릭터에는 옮길 수 있는 파츠가 없어요.'}` });
  if (eye.moved.size) qs = buildQuestions(names, answers, eye, place, askHands, gate.items.filter(i => i.look), [], handKind);
  const choice = qs.filter(q => q.type === 'choice');
  const eyeFailed: string[] = [];
  if (answers.checks?.[eye.view] === 'mixed') eyeFailed.push('시점이 다른 파츠가 섞여 있다고 답함');
  for (const q of choice) if (q.part && q.answer === 'wrong') eyeFailed.push(`${q.part}의 자리가 틀렸다고 답함 (${eye.moved.has(q.part) ? 'nudge 값을 고쳐야 해요' : 'nudge 값이 필요해요'})`);
  const pending = choice.filter(q => !q.blocking && (!q.answered || q.answer === 'unsure')).map(q => q.id);

  // 풀기.
  t = Date.now();
  const scaleSets: Record<string, Record<string, number>> = { sheet: {} };
  const scaleNotes: Record<string, string> = { sheet: '시트에 그려진 크기 그대로' };
  if (place.scaleHints) {
    scaleSets.reference = place.scaleHints;
    scaleNotes.reference = `기준 그림의 비율로 (${Object.entries(place.scaleHints).filter(([k]) => !k.endsWith('_L')).map(([k, v]) => `${k.replace('_R', '')} ${v.toFixed(2)}배`).join(', ')})`;
  }
  // 가9: 손이나 머리가 몸보다 크게 그려졌으면 기준 그림의 비율로 줄인다.
  const proportion = measureProportions(analysis, place.placements, ref, skin, name);
  if (proportion.measured.length) log(`[run] 배율 재기 (몸 = 1): ${proportion.measured.map(m => `${m.part} ${m.scale.toFixed(2)} (점수 ${m.score.toFixed(2)})`).join(', ')}`);
  if (proportion.skipped.length) {
    const why = [...new Set(proportion.skipped)].join('. ');
    place.notes.push({ code: 'PART_SCALE_UNKNOWN', message: `손이나 머리가 몸과 같은 배율로 그려졌는지 다 확인하지 못했어요: ${why}. 그 파츠는 그려진 크기 그대로예요. 미리보기에서 크기를 확인해 주세요.` });
    log(`[run] 배율을 다 재지 못함: ${why}`);
  }
  const bigger = proportion.measured.filter(m => m.scale > 1 + SCALE_GAP);
  if (bigger.length) {
    const what = bigger.map(m => `${m.part === 'head' ? '머리' : '손'} ${m.scale.toFixed(2)}배`).join(', ');
    place.notes.push({ code: 'PART_SCALE', message: `기준 그림과 견주면 몸보다 작게 그려진 것으로 재졌어요: ${what} (가9, 차이 11% 넘음). 키우는 쪽은 잘못 재기 쉬워 고치지 않았어요. 미리보기에서 크기를 확인해 주세요.` });
    log(`[run] 몸보다 작게 그려진 것으로 재짐, 고치지 않음: ${what}`);
  }
  if (Object.keys(proportion.fix).length) {
    const what = Object.entries(proportion.fix).filter(([k]) => k !== 'hand_L' || proportion.fix.hand_R === undefined).map(([k, v]) => `${k === 'head' ? '머리' : '손'} ${v.toFixed(2)}배`).join(', ');
    for (const set of Object.values(scaleSets)) {
      // 손을 기준 그림에서 쟀으면, 틀에 맞춰 찾은 손에서 어림한 팔 배율도 버린다.
      if (proportion.fix.hand_R !== undefined || proportion.fix.hand_L !== undefined) { delete set.arm_R; delete set.arm_L; }
      Object.assign(set, proportion.fix);
    }
    for (const k of Object.keys(scaleNotes)) scaleNotes[k] = `${scaleNotes[k]}, 몸과 다른 배율로 그린 파츠를 기준 그림에 맞춤 (${what})`;
    place.notes.push({ code: 'PART_SCALE', message: `파츠 시트에서 몸과 다른 배율로 그려진 것이 있어 기준 그림의 비율에 맞췄어요: ${what} (가9, 차이 11% 넘음). 미리보기에서 크기를 확인해 주세요.` });
    log(`[run] 몸과 다른 배율로 그린 파츠를 기준 그림에 맞춤: ${what}`);
  }
  const joinedProps = place.found.torso ? joinedInReference(ref, Object.entries(place.found).filter(([n]) => analysis.parts.has(n) && analysis.parts.get(n)!.named.role !== 'prop').map(([n, xf]) => ({ piece: analysis.parts.get(n)!.piece, xf })), place.placements.filter(p => analysis.parts.get(p.part)?.named.role === 'prop' && place.found[p.part]).map(p => ({ name: p.part, piece: analysis.parts.get(p.part)!.piece, xf: place.found[p.part] }))) : {};
  // 받은 그림 검사 (가1, 2, 3, 5, 7). 배율(가8, 가9)은 리그마다 솔버가 잰다.
  const sure = names.parts.filter(p => p.role !== 'prop').map(p => p.confidence);
  const received = [
    ...sheetLines({ sheet: input.kind === 'sheet', size: split.sheet, uniform: split.uniform ?? null, parts: split.parts.map(p => ({ name: labels.get(p.id)!, box: p.box, mask: p.mask, area: p.area, received: p.received })) }, about),
    ...nameLines(openNames(names, answers, eye).length, Math.min(1, ...sure), about),
    ...layerLines(place.layerConflicts, about),
  ];
  const solver = new Solver({
    received, handLengths: Object.fromEntries(names.parts.flatMap(p => { const m = handPoint.get(p.id); return m && m.presence >= HAND_SEEN && m.length > 0 ? [[p.name, m.length]] : []; })),
    analysis, skin, placements: place.placements, scaleSets, scaleNotes, name, maxRefine: o.maxRefine,
    answers: answers.checks, seal: input.kind === 'folder' ? about : await sha256File(input.hashPath).catch(() => ''), // 폴더의 hashPath는 첫 파일 하나뿐이다
    namesOpen: openNames(names, answers, eye).map(id => `${id}번(${names.parts.find(p => p.id === id)!.name})`), eye: { pending: pending.length, failed: eyeFailed }, attachOpen: attachOpen.map(i => `${i.part}: ${i.why} ${attachHow(i.options)}`), reviewOpen: reviewOpen.map(i => ({ id: i.table ?? '나2', why: `${i.part}: ${i.why}` })), joinedProps, dropped: place.notes.filter(n => n.code === 'PROP_DROPPED' && n.part).map(n => n.part!), refScales: place.matches, fixedScales: Object.keys(proportion.fix), refCentres: Object.keys(place.refCentres).length ? place.refCentres : undefined, refUnseen: place.unseen, humanHand: gate.items.some(i => i.measured.source === 'human' || i.measured.source === 'review'), body: o.body, handKind,
    // 팔은 방향을 견주며 찾은 자리를 쓴다. 이것이 없으면 어깨에 걸친 소매 끝의 외곽선이 원래 있던 선인지 견줄 수 없다.
    refView: { ref: refRaster, found: { ...Object.fromEntries([...(place.ctx?.arms ?? [])].map(([n, m]) => [n, m.xf])), ...place.found }, score: Object.fromEntries([...(place.ctx?.arms ?? []), ...Object.entries(place.matches)].map(([n, m]) => [n, m.score])) },
    sheetKey: { key: split.key, own: input.replacedKeys },
    cacheSeed: about, jointCache: await readFile(join(dir, '.joint-cache.json'), 'utf8').then(j => JSON.parse(j)).catch(() => undefined),
    progress: m => log(`[solve] ${m}`),
  });
  const solved: SolveResult = solver.solve();
  lap('solve', t);
  await writeFile(join(dir, '.joint-cache.json'), solver.dumpJointCache()).catch(() => {});
  if (!solved.rigs.length) { out({ status: 'error', error: '리그를 하나도 만들지 못했어요.' }); return EXIT.ERROR; }
  log(`[run] ${solved.considered}개 조합을 검수했고 (시도 ${solved.attempts.length}번) ${solved.rigs.length}안을 골랐어요`);

  // 출력.
  t = Date.now();
  const sha = await sha256File(input.hashPath);
  // 검수를 통과한 그림의 지문. 나중에 파츠를 바꿔치기하면 animate가 알아채고 멈춘다.
  const partHashes = Object.fromEntries(split.parts.map(p => [labels.get(p.id)!, rasterHash(p.image)]));
  for (const [limb, info] of mergedLimbs) { await writePng(join(dir, 'parts', `${limb}.png`), info.piece.image); partHashes[limb] = rasterHash(info.piece.image); }
  const ver = await version();
  await rm(join(dir, 'candidates'), { recursive: true, force: true });
  const sets: FrameSet[] = [];
  const PW = 340, PH = 440;
  for (let i = 0; i < solved.rigs.length; i++) {
    const r: SolvedRig = solved.rigs[i], id = i + 1, cdir = join(dir, 'candidates', String(id));
    await mkdir(cdir, { recursive: true });
    r.built.rig.source = { image: o.input, sha256: sha, size: [split.sheet.w, split.sheet.h], ...(refPath ? { reference: refPath } : {}) };
    r.built.rig.meta = { tool: 'madirig', version: ver, candidate: id, score: r.score, score_provisional: pending.length > 0 || r.judged.open.some(l => !l.settledAt), pass: r.pass, verdict: r.verdict, checked: r.checked, screen_height: MAX_SCREEN_HEIGHT, variant: r.variant, scale: r.choice.scale, blend: r.choice.blend, summary: r.summary, sheet_joints: sheetJoints(r, analysis), anatomy: reviewOpen.length ? 'unknown' : gate.verdict, body: o.body, hand_kind: handKind, made_by: madeBy, ...(headTorso ? { head_torso: headTorso } : {}), ...(structureLock ? { structure_lock: structureLock } : {}), ...(segmentsInfo ? { segments: segmentsInfo } : {}), ...(o.handReview ? { hand_review: { by: o.handReview.by, at: o.handReview.at } } : {}), parts: partHashes, attach };
    await writeFile(join(cdir, 'rig.json'), JSON.stringify(r.built.rig));
    await writeFile(join(cdir, 'score.json'), JSON.stringify({ candidate: id, score: r.score, score_provisional: pending.length > 0 || r.judged.open.some(l => !l.settledAt), pending_questions: new Set([...pending, ...r.judged.open.filter(l => !l.settledAt).map(l => lookId(l))]).size, pass: r.pass, verdict: r.verdict, checks: r.lines, variant: r.variant, summary: r.summary, diff: r.diff, joints: r.joints, global: r.global, picks: { neck: r.choice.neck, shoulder: r.choice.shoulder, elbow: r.choice.elbow, wrist: r.choice.wrist, hip: r.choice.hip, knee: r.choice.knee, ankle: r.choice.ankle }, scale: r.choice.scale, blend: r.choice.blend }, null, 1));
    if (!o.noPreview) {
      log(`[run] ${id}안 미리보기 그리는 중`);
      const fs = renderPreview(r.built, PW, PH, `${id}  ${r.score.toFixed(1)}`);
      await writeAnimatedWebp(join(cdir, 'preview.webp'), fs.frames, fs.delays, 78);
      // 비교 그림용으로는 두 장에 한 장만 들고 있는다 (전부 들고 있으면 세 안 600MB 넘게 차지한다).
      sets.push(fs);
    }
    // 보고 답할 것이 남아 있으면, 미리보기를 끄고 돌려도 그 그림은 낸다.
    const looks = [...r.judged.open, ...r.judged.cleared, ...r.judged.rejected];
    if (!o.noPreview || looks.length || qs.some(q => q.show.startsWith(`candidates/${id}/`))) {
      const inputs = new Map<string, RigidInput>();
      for (const j of r.built.joints) {
        const pick = j.kind === 'rigid' ? pickOf(r.choice, j.name) : undefined, inp = pick ? solver.rigidInput(j.name, pick, r.choice.scale) : null;
        if (inp) inputs.set(j.name, inp);
      }
      if (!o.noPreview || looks.some(l => !l.settledAt && (l.show ?? 'poses.webp') === 'poses.webp') || qs.some(q => q.show === `candidates/${id}/poses.webp`)) await writeWebp(join(cdir, 'poses.webp'), posesSheet(r.built), 86);
      if (!o.noPreview || looks.some(l => l.show === 'seams.webp')) await writeWebp(join(cdir, 'seams.webp'), seamsSheet(r.built, r.joints, inputs), 88);
      if (!o.noPreview || looks.some(l => l.show === 'bends.webp')) await writeWebp(join(cdir, 'bends.webp'), bendsSheet(r.built, r.joints), 88);
    }
  }
  if (!o.noPreview && sets.length) {
    const cmp = sideBySide(sets);
    sets.length = 0; // 붙인 뒤에는 안마다의 프레임을 들고 있을 필요가 없다.
    await writeAnimatedWebp(join(dir, 'compare.webp'), cmp.frames, cmp.delays, 76);
  }
  qs.push(...lookQuestions(solved.rigs, answers));
  await writeFile(join(dir, 'attempts.jsonl'), solved.attempts.map(a => JSON.stringify(a)).join('\n') + '\n');
  await writeFile(join(dir, 'questions.json'), JSON.stringify({ version: 1, questions: qs, how: 'answers.template.json을 고쳐 answers.json으로 저장하고 --answers로 넘겨 다시 실행하세요.' }, null, 1));
  await writeFile(join(dir, 'answers.template.json'), JSON.stringify(template(qs), null, 1));
  lap('output', t);

  // 수정 가이드.
  t = Date.now();
  await rm(join(dir, 'fix-guide'), { recursive: true, force: true });
  await keepResize(join(dir, 'parts', 'parts.json'), solved.rigs[0]);
  const guide = await writeFixGuide({ dir, name, solved, solver, analysis, refPath, eyeFailed, answers, key: split.key, layerConflicts: place.layerConflicts, handWrong: [] });
  lap('guide', t);
  timings.total = Date.now() - t0;

  const report: RunReport = buildReport({ dir, name, version: ver, input: o.input, sha, sheet: split.sheet, refPath, names, split, place, solved, questions: qs, pending, eyeFailed, guide, timings, preview: !o.noPreview, noAsk: o.noAsk, handsSwapped, anatomy, humanConfirm: o.humanConfirm, body: o.body, handKind, handReview: o.handReview, madeBy: madeBy ?? undefined, headTorso, structureLock, segments: segmentsInfo });
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 1));
  await writeFile(join(dir, 'REPORT.md'), reportMarkdown(report, solved.rigs));
  const status = bestStatus(solved.rigs);
  out({
    status, out: dir, best: 1,
    score_provisional: report.score_provisional, pending_questions: report.pending_questions,
    candidates: solved.rigs.map((r, i) => ({ id: i + 1, score: r.score, score_provisional: report.candidates[i].score_provisional, pass: r.pass, verdict: r.verdict, rig: join(dir, 'candidates', String(i + 1), 'rig.json') })),
    // 1안을 합격시키려면 보고 답해야 하는 것.
    look: solved.rigs[0].judged.open.filter(l => !l.settledAt).map(l => ({ id: lookId(l), check: l.id, where: l.where ?? '', text: l.text, show: join(dir, lookShow(l, 1)) })),
    show: report.show.map(s => join(dir, s)), report: join(dir, 'REPORT.md'), questions: join(dir, 'questions.json'),
    fix_guide: guide ? join(dir, guide.file) : null,
    next: report.next, shortage: report.shortage?.why ?? null,
    pending_checks: pending, problems: report.problems.map(p => p.code).filter((c, i, a) => a.indexOf(c) === i),
  });
  return { ok: EXIT.OK, review: EXIT.REVIEW, unjudged: EXIT.UNJUDGED, below: EXIT.BELOW }[status];
}
