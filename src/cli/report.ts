// report.json과 REPORT.md를 만든다. 파일 입출력 없음 (문자열과 객체만 돌려준다).
import { NamingResult } from '../core/naming.js';
import { SplitResult } from '../core/split.js';
import { PROBLEMS } from '../core/problems.js';
import { PlaceResult } from '../solve/place.js';
import { SolveResult, SolvedRig, jointKo, partKo } from '../solve/solve.js';
import { Shortage, nextSteps } from '../solve/candidates.js';
import { CheckLine, GRADE_KO, VERDICT_KO, Verdict, countLines, lookId, verdictRank } from '../core/verdict.js';
import { MAX_SCREEN_HEIGHT } from '../core/screen.js';
import type { AnatomyItem } from '../core/anatomy.js';
import type { HeadTorsoInfo } from '../core/headtorso.js';
import type { StructureLockInfo } from '../core/structure.js';
import type { SegmentsInfo } from '../core/segments.js';

export interface Question {
  id: string;
  type: 'name_parts' | 'choice' | 'attach';
  /** true면 답이 없을 때 run이 멈춘다 (--no-ask가 아니면). */
  blocking: boolean;
  ask: string;
  /** 답하기 전에 볼 그림 (결과 폴더 기준 상대 경로). */
  show: string;
  options?: string[];
  guess?: Record<string, string>;
  detail?: unknown;
  allowed?: string[];
  answered: boolean;
  answer?: string;
  /** 자리를 묻는 질문(place_...)이 어느 파츠의 것인지. */
  part?: string;
}

export interface Answers {
  /** 파츠 번호 → 이름. */
  parts?: Record<string, string>;
  /** 파츠 폴더 입력에서 parts로 이름을 바꿀 때: parts의 번호가 가리키는 파일들의 지문 (answers.template.json에 적혀 있다). */
  parts_about?: string;
  /** 소품 이름 → 붙는 곳 (head, hand_R, hand_L, torso, 다른 소품 이름). */
  attach?: Record<string, string>;
  /** 눈 확인 질문 id → 답. */
  checks?: Record<string, string>;
  /** 시트에 없는 부위 이름 → 없는 까닭 (예: { "arm_L": "망토에 가림" }). 리그에서 뺀다. 적지 않은 채 부위가 없으면 리깅하지 않는다. */
  absent?: Record<string, string>;
  /** 시트에 없는 부위 이름 → 그림을 같이 쓸 반대쪽 부위 (예: { "hand_L": "hand_R" }). */
  same_as?: Record<string, string>;
  /** 파츠 이름 → 자리 미세 이동 (기준 파츠 그림의 px). */
  nudge?: Record<string, { dx?: number; dy?: number; scale?: number }>;
  /** 머리+몸통 합본(head_torso) 선언의 목 경계. neck은 턱 아래 목이 시작하는 높이 비율 (파츠 상자 위쪽 0, 아래쪽 1). */
  head_torso?: { neck?: number };
  /** 구조 잠금 선언 (말랑 템플릿 기대값 파일 형식): template, canvas, boxes(파츠별 [x0,y0,x1,y1], 캔버스 대비 비율로 환산해 대조), joints(neck_ratio·shoulder_y_ratio·hip_y_ratio), ratios(hand_to_head_height, leg_percent·arm_percent 범위), reference{id, hash}. tolerance는 허용 오차(임시 값, 실측으로 확정). 참조 그림 선언이 비율·손 검사를 대신하지 않는다. */
  structure?: { template?: string; canvas?: [number, number]; boxes?: Record<string, [number, number, number, number]>; joints?: { neck_ratio?: number; shoulder_y_ratio?: number; hip_y_ratio?: number }; ratios?: { hand_to_head_height?: number; leg_percent?: [number, number]; arm_percent?: [number, number] }; reference?: { id?: string | null; hash?: string | null }; lora?: { id?: string | null; version?: string | null }; tolerance?: number };
}

export interface GuideResult { file: string; zip: string; items: Array<{ part: string; joint?: string; code: string; title: string }> }

export interface ReportProblem {
  code: string;
  title: string;
  kind: string;
  where: string;
  detail: string;
  fix: string;
  /** 몇 안에 해당하는지. 0이면 입력 전체. */
  candidate: number;
}

export interface AnatomyReport { verdict: 'pass' | 'fail' | 'unknown'; hands_swapped: boolean; items: AnatomyItem[] }

export type RunStatus = 'ok' | 'review' | 'unjudged' | 'below';
const STATUS: Record<Verdict, RunStatus> = { pass: 'ok', review: 'review', unjudged: 'unjudged', fail: 'below' };
/** 가장 좋은 안의 판정이 실행 전체의 결과다. */
export const bestStatus = (rigs: SolvedRig[]): RunStatus => STATUS[rigs.map(r => r.verdict).sort((a, b) => verdictRank(a) - verdictRank(b))[0] ?? 'fail'];

export interface RunReport {
  tool: 'madirig';
  version: string;
  /** ok 합격, review 보고 답해야 합격, unjudged 재지 못한 검사가 있음, below 불합격. */
  status: RunStatus;
  name: string;
  verdict: string;
  input: { image: string; sha256: string; size: [number, number]; reference: string | null; mode: string };
  parts: Array<{ id: number; name: string; role: string; confidence: number; why: string }>;
  placements: Array<{ part: string; on: string; source: string; confidence: number }>;
  reference: null | { scales: Record<string, number> | null; matches: Record<string, { score: number; scale: number; rot: number; x: number; y: number }> };
  candidates: Array<{
    id: number; score: number; /** 눈 확인 답이 남아 있으면 true. 답이 오면 점수가 바뀔 수 있다. */ score_provisional: boolean; pass: boolean; verdict: Verdict; summary: string; diff: string;
    files: { rig: string; score: string; preview?: string; poses?: string; seams?: string; bends?: string };
    /** 모든 검사의 결과 줄. look은 보고 답할 질문의 이름과 지금 상태. */
    checks: Array<CheckLine & { look?: { id: string; state: 'open' | 'cleared' | 'rejected' } }>;
    joints: Array<{ joint: string; kind: string; score: number; pass: boolean; fails: string[]; cue: string }>;
    global: Array<{ key: string; label: string; value: string; pass: boolean; kind: string }>;
  }>;
  best: number;
  /** 눈 확인 답이 남아 1안 점수가 임시인지. 답이 다 오면 false(확정). */
  score_provisional: boolean;
  /** 남은 눈 확인 질문 수 (pending + 1안에서 보고 답할 것). */
  pending_questions: number;
  /** 서로 다른 합격 안이 셋보다 적으면 그 까닭. */
  shortage: Shortage | null;
  /** 고치거나 답해야 하는 것만. */
  problems: ReportProblem[];
  /** 할 일이 없는 알림과, 보고 괜찮다고 이미 답한 것. 잰 값은 그대로 남긴다. */
  notices: ReportProblem[];
  parts_limits: SolveResult['partsLimits'];
  fix_guide: GuideResult | null;
  /** 리깅 전에 한 해부학 사전 검수 (손 좌우, 팔꿈치 방향, 발끝 방향). */
  anatomy: AnatomyReport;
  eye: { pending: string[]; failed: string[]; no_ask: boolean; hands_swapped: boolean };
  search: { combinations: number; attempts: number; refine_limit_note: string };
  show: string[];
  timings_ms: Record<string, number>;
  next: string[];
  /** 비율 게이트에 쓴 체형 종류 (--body). */
  body: string | null;
  /** 손 종류 (--hand-kind): bare|glove|mech. */
  hand_kind: string | null;
  /** 만든 쪽 이름 (--made-by). 장갑·기계 손이면 필수, 아니면 null일 수 있다. 검수자 이름과 대조한다. */
  made_by: string | null;
  /** 검수자 확인 기록 (--hand-review)으로 통과했으면 그 기록, 아니면 null. */
  hand_review: { by: string; at: string; input_sha256: string; hand_kind: string; hands: Record<string, unknown> } | null;
  /** 머리+몸통 합본(head_torso)이면 선언과 잰 값 (목 경계, 머리 높이, 표정본 대조), 아니면 null. 머리만 따로 흔드는 모션은 없다. */
  head_torso: HeadTorsoInfo | null;
  /** 구조 잠금 선언과 대조 결과, 선언이 없으면 null. 참조 그림 정체성 일관성 자체는 판정하지 않고 선언만 기록한다. */
  structure_lock: StructureLockInfo | null;
  /** 구간 파츠(위팔·아래팔·허벅지·정강이·발) 선언이면 합본 사실과 구간 길이·비율, 아니면 null. */
  segments: SegmentsInfo | null;
}

interface BuildArgs {
  dir: string; name: string; version: string; input: string; sha: string; sheet: { w: number; h: number }; refPath?: string;
  names: NamingResult; split: SplitResult; place: PlaceResult; solved: SolveResult; questions: Question[]; pending: string[]; eyeFailed: string[];
  guide: GuideResult | null; timings: Record<string, number>; preview: boolean; noAsk: boolean; handsSwapped: boolean; anatomy: AnatomyReport;
  humanConfirm?: { by: string; at: string; input_sha256: string; hands: Record<string, string> };
  body?: string;
  handKind?: string;
  handReview?: { by: string; at: string; input_sha256: string; hand_kind: string; hands: Record<string, unknown> };
  madeBy?: string;
  headTorso?: HeadTorsoInfo | null;
  structureLock?: StructureLockInfo | null;
  segments?: SegmentsInfo | null;
}

const doc = (code: string) => PROBLEMS[code] ?? { title: code, meaning: '', fix: '', kind: 'info' };

const lookState = (r: Pick<SolvedRig, 'judged'>, l: CheckLine): 'open' | 'cleared' | 'rejected' | undefined => (r.judged.open.includes(l) ? 'open' : r.judged.cleared.includes(l) ? 'cleared' : r.judged.rejected.includes(l) ? 'rejected' : undefined);

/**
 * 기준을 넘은 줄과 재지 못한 줄을 문제와 알림으로 나눈다. 모든 시도에서 걸린 이음매는 그림 문제다.
 * 알림 등급이거나 보고 괜찮다고 답한 것만 알림이다: 오류, 답하지 않은 경고와 묻기, 재지 못한 것은 할 일이 남아 있어 문제다.
 */
export function lineProblems(r: Pick<SolvedRig, 'lines' | 'judged'>, id: number, limits: SolveResult['partsLimits']): { problems: ReportProblem[]; notices: ReportProblem[] } {
  const out = { problems: [] as ReportProblem[], notices: [] as ReportProblem[] };
  for (const l of r.lines) {
    if (l.pass || !l.code) continue;
    const d = doc(l.code), lim = limits.find(q => q.code === l.code && jointKo(q.joint) === l.where), state = lookState(r, l), notice = l.grade === 'info' || state === 'cleared' || r.judged.allowed.includes(l);
    // 폭 차이는 그것만으로는 알림이고, 같은 관절에 계단이 정말 있을 때만 그 까닭으로 붙인다.
    const width = !notice && l.code === 'CONTOUR_STEP' && !l.unseen ? r.lines.find(q => q.code === 'WIDTH_MISMATCH' && q.where === l.where && !q.pass) : undefined;
    out[notice ? 'notices' : 'problems'].push({
      code: l.code, title: d.title, kind: l.grade === 'info' ? 'info' : lim ? 'parts' : d.kind, where: l.where ?? l.label, candidate: id,
      detail: `${l.where ? `${l.label}: ` : ''}${l.unjudged ? `재지 못했어요. ${l.unjudged}` : l.text.replace(/\.$/, '')}${state === 'cleared' ? '. 보고 괜찮다고 답했어요' : state === 'rejected' ? '. 보고 문제가 있다고 답했어요' : ''}${lim ? (lim.mixed ? `. 이 관절은 자리를 ${lim.attempts}번 바꿔 봤지만 걸린 것이 없는 자리가 없었어요. 그림을 고쳐야 해요` : `. 이 관절은 좋은 자리 ${lim.attempts}곳이 모두 이 항목에서 걸렸어요. 그림을 고쳐야 해요`) : ''}${width ? `. 두 파츠의 폭도 달라요: ${width.text}` : ''}.`,
      fix: notice ? '' : l.unseen && state !== 'rejected' ? `seams.webp에서 ${l.where ?? '이 관절'}이 이상해 보이는지 보고, questions.json의 질문에 ok나 problem으로 답하세요. 답하기 전에는 그림을 고치지 마세요.` : lim ? 'fix-guide 폴더의 수정 가이드를 보세요.' : d.fix,
    });
  }
  return out;
}

/** 한 안의 검사 줄 요약. 오류, 답할 것, 판정 못 한 것은 한눈에 보기(countLines)와 같은 수다. */
export function checkSummary(checks: RunReport['candidates'][number]['checks']): string {
  const c = countLines(checks), cleared = checks.filter(l => !l.pass && l.look?.state === 'cleared').length;
  return `검사 ${checks.length}줄: 오류 ${c.errors}건, 보고 답할 것 ${c.open}건, 보고 괜찮다고 답한 것 ${cleared}건, 판정 못 한 것 ${c.unjudged}건`;
}

/** 질문은 따로 없지만 그림을 보고 확인해 달라고 하는 것. 할 일이 있으므로 알림으로 보내지 않는다. */
const LOOK_AT = new Set(['PART_SCALE', 'PART_SCALE_UNKNOWN']);

export function buildReport(a: BuildArgs): RunReport {
  const best = a.solved.rigs[0];
  const status = bestStatus(a.solved.rigs), anyPass = status === 'ok';
  const problems: ReportProblem[] = [], notices: ReportProblem[] = [];
  /** 입력 쪽에서 나온 것. 문제 코드의 종류가 알림이고 답할 질문도 없는 것만 알림으로 보낸다. */
  const put = (code: string, where: string, detail: string, ask = false): void => { const d = doc(code), notice = d.kind === 'info' && !ask; (notice ? notices : problems).push({ code, title: d.title, kind: d.kind, where, candidate: 0, detail, fix: d.fix }); };
  for (const w of a.split.warnings) put(w.code, '시트', w.message);
  for (const m of a.names.missing) { const d = doc('ROLE_MISSING'); problems.push({ code: 'ROLE_MISSING', title: d.title, kind: d.kind, where: m, candidate: 0, detail: `${m} 역할의 파츠를 찾지 못했어요.`, fix: d.fix }); }
  // 사전 검수에서 가리지 못해 알리기만 한 것 (방향을 가리지 못한 파츠).
  for (const i of a.anatomy.items) if (!i.blocking && i.verdict === 'unknown' && i.code) put(i.code, partKo(i.part), i.why, i.grade === 'warn');
  for (const n of a.place.notes) put(n.code, n.part ? partKo(n.part) : '자리 찾기', n.message, !!n.part && (a.questions.some(q => q.part === n.part && a.pending.includes(q.id)) || a.eyeFailed.some(f => f.startsWith(`${n.part}의 자리`))) || LOOK_AT.has(n.code));
  for (const n of best.built.notes) put(n.code, '조립', n.message);
  const droppedProps = new Set(a.place.notes.filter(n => n.code === 'PROP_DROPPED').map(n => n.part));
  const lost = best.built.unplaced.filter(u => !droppedProps.has(u));
  for (const u of lost) { const d = doc('PROP_UNPLACED'); if (!problems.some(p => p.code === 'PROP_UNPLACED' && p.detail.includes(u))) problems.push({ code: 'PROP_UNPLACED', title: d.title, kind: d.kind, where: u, candidate: 0, detail: `${u} 파츠는 붙일 자리를 몰라 리그에서 뺐어요.`, fix: d.fix }); }
  a.solved.rigs.forEach((r, i) => { const v = lineProblems(r, i + 1, a.solved.partsLimits); problems.push(...v.problems); notices.push(...v.notices); });

  const files = (id: number) => ({
    rig: `candidates/${id}/rig.json`, score: `candidates/${id}/score.json`,
    ...(a.preview ? { preview: `candidates/${id}/preview.webp`, poses: `candidates/${id}/poses.webp`, seams: `candidates/${id}/seams.webp`, bends: `candidates/${id}/bends.webp` } : {}),
  });
  const show = a.preview ? ['compare.webp', 'candidates/1/poses.webp', 'candidates/1/seams.webp', 'debug/numbered.webp'] : ['debug/numbered.webp'];
  if (a.names.parts.some(p => p.role === 'hand')) show.push('debug/hands.webp');
  if (a.guide) show.push(a.guide.file);

  const j = best.judged;
  const pendingQuestions = new Set([...a.pending, ...j.open.filter(l => !l.settledAt).map(l => lookId(l))]).size;
  const scoreProvisional = pendingQuestions > 0;
  const name = (l: CheckLine): string => `${l.where ? `${l.where} ` : ''}${l.label}`, list = (v: CheckLine[]): string => v.slice(0, 4).map(name).join(', ') + (v.length > 4 ? ` 외 ${v.length - 4}건` : '');
  const verdict = status === 'ok'
    ? `합격한 안이 ${a.solved.rigs.filter(r => r.pass).length}개 있어요. 1안은 ${best.score.toFixed(1)}점이에요.${j.cleared.length ? ` 경고 ${j.cleared.length}건은 그림을 보고 괜찮다고 답했어요.` : ''}`
    : status === 'review' ? `아직 합격이 아니에요. 오류는 없지만 그림을 보고 답할 것이 ${j.open.length}건 남았어요: ${list(j.open)}. 1안은 ${best.score.toFixed(1)}점이에요.`
      : status === 'unjudged' ? `합격인지 판정하지 못했어요. 재지 못한 검사가 ${j.unjudged.length}건 있어요: ${list(j.unjudged)}.`
        : `합격한 안이 없어요. 1안은 ${best.score.toFixed(1)}점이고 ${list([...j.errors, ...j.rejected])}에서 떨어졌어요.${a.guide ? ' 그림을 고쳐야 하는 곳은 수정 가이드에 있어요.' : ''}`;
  const verdictText = scoreProvisional ? `${verdict} 점수는 임시예요 (눈 확인 ${pendingQuestions}건 남음). 답이 오면 점수가 바뀔 수 있어요.` : verdict;

  const next: string[] = [];
  const looks = j.open.filter(l => l.code !== 'ATTACH_UNSURE' && l.code !== 'EYE_CHECK_PENDING').length;
  if (looks) next.push(`1안의 경고 ${looks}건은 그림을 보고 답해야 합격이에요. questions.json에서 이름이 look_으로 시작하는 질문의 그림을 크게 보고, 괜찮으면 ok, 이상하면 problem이라고 answers.json의 checks에 적어 --answers로 다시 실행하세요.`);
  if (a.pending.length) next.push(`questions.json의 눈 확인 ${a.pending.length}건에 답해 answers.json으로 저장하고 --answers로 다시 실행하면 "확인됨"으로 바뀌어요.`);
  if (a.guide) next.push(`${a.guide.file}의 요청서와 ${a.guide.zip}을 그림 만드는 쪽에 넘기고, 새 파츠를 받으면 다시 실행하세요.`);
  if (lost.length) next.push(`리그에서 빠진 파츠가 있어요 (${lost.join(', ')}). answers.json의 parts와 attach에 이름과 붙는 곳을 적어 주세요.`);
  // 합격하지 못했으면 가이드로 보내지 않은 것마다 다음에 바꿔 볼 것을 적는다. 할 일이 하나도 없이 끝나지 않게 한다.
  if (!anyPass && (status !== 'review' || !next.length)) next.push(...nextSteps(best.verdict, j, !!a.guide, l => a.solved.partsLimits.some(q => q.code === l.code && jointKo(q.joint) === l.where)));
  if (anyPass) next.push('compare.webp에서 안들을 견줘 보고, 고른 안의 candidates/N/rig.json을 쓰세요.', '걷기·달리기 클립(contact_R/contact_L 이벤트, speed, plant)은 animate를 돌려야 나옵니다. run만으로는 클립을 확인할 수 없어요.');
  // --human-hand로 통과한 손은 점수만 보고 통합 기준으로 삼지 않게 보고서 맨 앞에 표시한다.
  const humanHands = a.anatomy.items.filter(i => i.measured.source === 'human');
  const reviewHands = a.anatomy.items.filter(i => i.measured.source === 'review');
  if (reviewHands.length) notices.unshift({ code: 'HAND_REVIEW_NEEDED', title: '장갑·기계 손 좌우를 검수자 확인 기록으로 통과함', kind: 'input', where: reviewHands.map(i => i.part).join(', '), candidate: 0, detail: `증거 답과 검수자 확인 기록(--hand-review)이 맞아 통과했어요. 만든 쪽: ${a.madeBy ?? '없음'}, 검수자: ${a.handReview?.by ?? '없음'} (둘이 같으면 거부해요. 다만 이름이 다르다는 것만으로 기록을 검수자가 썼다고 증명되지는 않으니 검수에서 대조하세요). 확인 기록: ${a.handReview ? `by=${a.handReview.by}, at=${a.handReview.at}, input_sha256=${a.handReview.input_sha256}, hand_kind=${a.handReview.hand_kind}, hands=${JSON.stringify(a.handReview.hands)}` : '없음'}. 점수는 94.9점에서 막혀 있어요. 점수만 보고 통합 기준으로 삼지 마세요.`, fix: '검수자가 직접 보고 남긴 기록이 아니면 손 좌우 틀림으로 보고 그림을 다시 받으세요.' });
  if (humanHands.length) notices.unshift({ code: 'HAND_HUMAN_NEEDED', title: '손 좌우를 사람이 직접 확인해 준 값으로 통과함', kind: 'input', where: humanHands.map(i => i.part).join(', '), candidate: 0, detail: `--human-hand로 준 값으로 통과했어요. 확인 기록: ${a.humanConfirm ? `by=${a.humanConfirm.by}, at=${a.humanConfirm.at}, input_sha256=${a.humanConfirm.input_sha256}, hands=${JSON.stringify(a.humanConfirm.hands)}` : '없음'}. 점수만 보고 통합 기준으로 삼지 마세요.`, fix: '사용자가 확인하지 않았다면 손 좌우 틀림으로 보고 그림을 다시 받으세요.' });

  return {
    tool: 'madirig', version: a.version, status, name: a.name, verdict: verdictText, score_provisional: scoreProvisional, pending_questions: pendingQuestions, body: a.body ?? null, hand_kind: a.handKind ?? null, made_by: a.madeBy ?? null, hand_review: a.handReview ?? null, head_torso: a.headTorso ?? null, structure_lock: a.structureLock ?? null, segments: a.segments ?? null,
    input: { image: a.input, sha256: a.sha, size: [a.sheet.w, a.sheet.h], reference: a.refPath ?? null, mode: a.split.mode },
    parts: a.names.parts.map(p => ({ id: p.id, name: p.name, role: p.role, confidence: Math.round(p.confidence * 100) / 100, why: p.why })),
    placements: a.place.placements.map(p => ({ part: p.part, on: p.anchor, source: p.source, confidence: Math.round(p.confidence * 100) / 100 })),
    reference: a.refPath ? { scales: a.place.scaleHints, matches: a.place.matches } : null,
    candidates: a.solved.rigs.map((r, i) => ({
      id: i + 1, score: r.score, score_provisional: a.pending.length > 0 || r.judged.open.some(l => !l.settledAt), pass: r.pass, verdict: r.verdict, summary: r.summary, diff: r.diff, files: files(i + 1),
      checks: r.lines.map(l => { const state = lookState(r, l); return state ? { ...l, look: { id: lookId(l), state } } : l; }),
      joints: r.joints.map(j => ({ joint: j.joint, kind: j.kind, score: j.score, pass: j.pass, fails: j.fails, cue: j.cue })),
      global: r.global.map(g => ({ key: g.key, label: g.label, value: g.value, pass: g.pass, kind: g.kind })),
    })),
    best: 1, shortage: a.solved.shortage, problems, notices, parts_limits: a.solved.partsLimits, fix_guide: a.guide,
    anatomy: a.anatomy,
    eye: { pending: a.pending, failed: a.eyeFailed, no_ask: a.noAsk, hands_swapped: a.handsSwapped },
    search: { combinations: a.solved.considered, attempts: a.solved.attempts.length, refine_limit_note: '관절마다 후보를 모두 검수하고, 합격한 후보가 없으면 가장 나은 후보 둘레를 옮겨 가며 다시 검수해요. 팔꿈치와 무릎은 웨이트 폭을 바꿔 보고, 그래도 걸리면 자리를 옮겨 다시 재요. 기록은 attempts.jsonl에 있어요.' },
    show, timings_ms: a.timings, next,
  };
}

const GRADE_ORDER = { error: 0, warn: 1, ask: 2, info: 3 } as const;
/** 검사 한 줄의 결과를 한 낱말로. */
const resultKo = (l: RunReport['candidates'][number]['checks'][number]): string => (l.pass ? '통과' : l.allowed ? '봐줌' : l.grade === 'info' ? '알림' : l.unjudged ? '**판정 못 함**' : l.look?.state === 'cleared' ? '보고 괜찮다고 답함' : l.look?.state === 'rejected' ? '**보고 문제가 있다고 답함**' : l.look ? '**보고 답할 것**' : '**불합격**');
/** 검사 줄들을 표로. 걸린 것이 먼저, 그 안에서는 오류부터. */
export function checksMarkdown(lines: RunReport['candidates'][number]['checks']): string[] {
  const L = ['| 번호 | 검사 | 어디 | 판정 | 결과 | 잰 값 |', '|---|---|---|---|---|---|'];
  const bad = (l: CheckLine): number => (l.pass ? 1 : 0);
  for (const l of [...lines].sort((a, b) => bad(a) - bad(b) || GRADE_ORDER[a.grade] - GRADE_ORDER[b.grade])) L.push(`| ${l.id} | ${l.label} | ${l.where ?? ''} | ${GRADE_KO[l.grade]}${l.provisional ? ' (임시 기준)' : ''} | ${resultKo(l)} | ${(l.unjudged ?? l.text).replace(/\|/g, '/')} |`);
  return L;
}

const CHECK_KO: Record<string, string> = { roster: '있어야 할 부위', hand_side: '손 좌우', hand_named: '손 조각의 이름', arm_ends: '팔의 위아래', arm_bend: '팔꿈치 방향', leg_bend: '무릎 방향', foot_dir: '발끝 방향', direction: '기준 그림과 같은 방향', limb_order: '팔다리의 앞뒤', facing: '보는 쪽', extra_part: '더 있는 부위', torso_name: '몸통 이름', hand_angle: '손이 붙는 각도', ref_match: '기준 그림에서 파츠 찾기', hands_intact: '손 그림이 온전한지', part_pure: '한 조각에 한 부위만', ref_self: '기준 그림 자체' };
/** 조각 하나가 아니라 여러 조각이나 기준 그림을 두고 한 항목의 이름. */
export const itemPartKo = (part: string): string => ({ hands: '손 그림', parts: '시트 전체', reference: '기준 그림' } as Record<string, string>)[part] ?? part;

/** 해부학 사전 검수 표. */
export function anatomyMarkdown(an: AnatomyReport): string[] {
  const L: string[] = ['## 해부학 사전 검수 (리깅 전)', ''];
  L.push('리깅하기 전에 손과 팔이 몸에 맞는 방향으로 그려졌는지 먼저 봐요. 여기서 떨어지면 리깅을 하지 않아요. "답 필요"는 그림을 보고 답해야 리깅하고, "확인 필요"는 리깅은 하지만 그림을 보고 답해야 합격이에요. 괄호 안은 검사 기준표의 번호예요.', '');
  L.push('| 검사 | 파츠 | 결과 | 잰 값이나 답 | 설명 |', '|---|---|---|---|---|');
  const res = (i: AnatomyItem): string => (i.verdict === 'pass' ? '통과' : i.verdict === 'fail' ? (i.blocking ? '**불합격**' : '알림') : i.blocking ? '**답 필요**' : i.grade === 'warn' ? '**확인 필요**' : '가리지 못함');
  const KEY: Record<string, string> = { hands: '손 조각', pieces: '조각 수', found: '찾은 파츠', not_found: '못 찾은 파츠', ref_ok: '맞음', ref_wrong: '틀려 보임', ref_unmeasured: '재지 못함', arm_order: '두 팔의 앞뒤', leg_order: '두 다리의 앞뒤', arm_same: '두 팔이 같은 픽셀의 몫', leg_same: '두 다리가 같은 픽셀의 몫', arm_score_R: 'arm_R을 찾은 점수', arm_score_L: 'arm_L을 찾은 점수', leg_score_R: 'leg_R을 찾은 점수', leg_score_L: 'leg_L을 찾은 점수', asymmetry: '윤곽 비대칭', suspect: '의심한 까닭', model: '모델', model_score: '모델 점수', model_presence: '손으로 알아본 정도', source: '판정한 것', surface: '보이는 면', thumb: '엄지', is: '답', side: '판정', evidence: '근거', hand_kind: '손 종류', mark: '표식', evidence_count: '맞은 증거 수', bend_deg: '굽은 각도(도)', limit_deg: '허용(도)', forward: '발끝', forward_R: '앞쪽 발끝', forward_L: '뒤쪽 발끝', as_drawn: '그대로 맞춘 점수', mirrored: '뒤집어 맞춘 점수', top_width: '위쪽 끝 폭', bottom_width: '아래쪽 끝 폭', end_ratio: '아래/위 폭 비', ratio_limit: '한도', top_over_wrist: '위쪽 끝/손목 폭', margin_needed: '가리는 데 필요한 차', reference: '기준 그림 판정', facing: '보는 쪽' };
  const ORDER_KO = { ok: '기준 그림과 같음', same: '같은 그림', swapped: '바뀌어 보임', both_front: '둘 다 앞', unknown: '가리지 못함' };
  const VAL: Record<string, Record<string, string>> = {
    arm_order: ORDER_KO, leg_order: ORDER_KO,
    surface: { palm: '손바닥', back: '손등', unsure: '모름' }, thumb: { left: '왼쪽', right: '오른쪽', hidden: '안 보임', unsure: '모름' },
    is: { right: '오른손', left: '왼손', unsure: '모름' }, side: { right: '오른손', left: '왼손' }, evidence: { full: '면과 엄지로 확인', weak: '직접 답만 있음' }, hand_kind: { bare: '맨손', glove: '장갑 손', mech: '기계 손' }, mark: { palm: '손바닥 쪽', back: '손등 쪽', unsure: '모름' },
    model: { right: '오른손', left: '왼손', undecided: '판정 못함' }, source: { model: '손 인식 모델', 'model+answer': '모델과 눈 확인 답', answer: '눈 확인 답', human: '사람이 직접 확인', evidence: '손 종류 증거 답', 'model+evidence': '모델과 손 종류 증거', review: '증거와 검수자 확인 기록' },
    suspect: { read: '도구가 손으로 읽음', model: '모델이 손으로 알아봄', size: '손만 한 크기', human: '사용자가 손이라고 함' },
    reference: { pass: '같은 방향', fail: '뒤집힘', unknown: '가리지 못함' }, facing: { right: '오른쪽', left: '왼쪽', mixed: '두 발이 다름' },
    forward: { 1: '화면 오른쪽', '-1': '화면 왼쪽' }, forward_R: { 1: '화면 오른쪽', '-1': '화면 왼쪽' }, forward_L: { 1: '화면 오른쪽', '-1': '화면 왼쪽' },
  };
  const cellOf = (i: AnatomyItem): string => Object.entries(i.measured).map(([k, v]) => `${KEY[k] ?? k} ${VAL[k]?.[String(v)] ?? v}`).join(', ') || '없음';
  for (const i of an.items) L.push(`| ${CHECK_KO[i.check] ?? i.check}${i.table ? ` (${i.table})` : ''} | ${i.id ? `${i.id}번 ${i.part}` : itemPartKo(i.part)} | ${res(i)} | ${cellOf(i)} | ${i.why}${i.look ? ` 질문 이름: \`${i.look}\`` : ''} |`);
  L.push('');
  if (an.hands_swapped) L.push('두 손 파츠가 서로 반대쪽 손이라고 답해서, 이름을 바꿔 맞는 팔에 붙였어요.', '');
  if (an.items.some(i => i.check === 'hand_side')) L.push('손 좌우는 손 인식 모델(MediaPipe 손 랜드마크)이 먼저 가리고, 모델이 가리지 못한 손만 눈 확인 답으로 정해요. 모델 점수는 -0.5(왼손)에서 +0.5(오른손) 사이예요. 아래 그림으로 한 번 더 볼 수 있어요.', '', '![손 크게 보기](debug/hands.webp)', '');
  return L;
}

/** 사전 검수에서 멈춘 실행의 보고서. 리깅 결과가 없다. */
export function blockedMarkdown(r: { name: string; status: string; headline?: string; verdict: string; input: { image: string; size: number[]; reference: string | null }; anatomy: AnatomyReport; fix_guide: GuideResult | null; next: string[] }): string {
  const L: string[] = [`# madirig 결과: ${r.name}`, ''];
  L.push(`**${r.headline ?? (r.status === 'blocked' ? '리깅하지 않음: 해부학 사전 검수 불합격' : '리깅하지 않음: 해부학 사전 검수에 답이 필요함')}**`, '');
  L.push(r.verdict, '');
  L.push(`- 입력: \`${r.input.image}\` (${r.input.size[0]}×${r.input.size[1]})`, `- 기준 그림: ${r.input.reference ? `\`${r.input.reference}\`` : '없음'}`, '');
  L.push(...anatomyMarkdown(r.anatomy));
  if (r.fix_guide) {
    L.push('## 수정 가이드', '', `그림을 다시 받아야 하는 곳이 ${r.fix_guide.items.length}건 있어요.`, '');
    L.push(`- 요청서: \`${r.fix_guide.file}\``, `- 묶음: \`${r.fix_guide.zip}\``, '');
    for (const it of r.fix_guide.items) L.push(`- ${partKo(it.part)}: ${it.title}`);
    L.push('');
  }
  L.push('## 다음에 할 일', '');
  for (const n of r.next) L.push(`- ${n}`);
  L.push('', '리깅 결과(candidates, compare.webp)는 만들지 않았어요.', '');
  return L.join('\n');
}

export function reportMarkdown(r: RunReport & { _joints?: never }, rigs?: SolvedRig[]): string {
  const L: string[] = [];
  L.push(`# madirig 결과: ${r.name}`, '');
  L.push(r.verdict, '');
  L.push(`- 입력: \`${r.input.image}\` (${r.input.size[0]}×${r.input.size[1]}, ${r.input.mode === 'alpha' ? '투명 PNG 폴더' : '단색 배경 시트'})`);
  L.push(`- 기준 그림: ${r.input.reference ? `\`${r.input.reference}\`` : '없음'}`);
  L.push(`- 검수한 조합 ${r.search.combinations}개, 관절 시도 ${r.search.attempts}번, 걸린 시간 ${((r.timings_ms.total ?? 0) / 1000).toFixed(1)}초`, '');

  if (r.show.includes('compare.webp')) {
    L.push('## 바로 볼 그림', '');
    L.push('세 안이 같은 동작을 나란히 하는 그림이에요. 왼쪽부터 1안, 2안, 3안이에요.', '', '![세 안 비교](compare.webp)', '');
  }

  L.push(...anatomyMarkdown(r.anatomy));
  L.push('## 세 안', '', '| 안 | 점수 | 판정 | 어떤 안인가 | 1안과 다른 점 |', '|---|---|---|---|---|');
  for (const c of r.candidates) L.push(`| ${c.id} | ${c.score.toFixed(1)}${c.score_provisional ? ' (임시)' : ''} | ${VERDICT_KO[c.verdict]} | ${c.summary} | ${c.diff || '(기준)'} |`);
  L.push('');
  if (r.shortage) L.push(`서로 다른 합격 안이 ${r.shortage.passing}개예요 (${r.shortage.wanted}개를 내려고 해요). 까닭: ${r.shortage.why}`, '');
  for (const c of r.candidates) {
    L.push(`### ${c.id}안`, '');
    L.push(`- 리그: \`${c.files.rig}\``);
    if (c.files.preview) L.push(`- 동작: \`${c.files.preview}\`, 자세 표: \`${c.files.poses}\`, 이음매 확대: \`${c.files.seams}\`, 굽힌 관절: \`${c.files.bends}\``);
    L.push(`- ${checkSummary(c.checks)}`);
    L.push('');
  }

  if (r.candidates[0]) {
    L.push('## 1안 검사', '');
    L.push(`번호는 기준표의 번호예요. **오류**는 하나라도 있으면 불합격, **경고**와 **묻기**는 그림을 보고 답해야 합격, **알림**은 잰 값만 적은 것이에요. 임시 기준은 출처를 찾지 못한 값이라 혼자서 불합격을 내지 않아요. 화면 px은 캐릭터의 키가 ${MAX_SCREEN_HEIGHT}px로 가장 크게 보일 때의 크기예요.`, '');
    L.push(...checksMarkdown(r.candidates[0].checks), '');
    const cues = rigs?.[0]?.joints ?? [];
    if (cues.length) L.push('관절 자리를 고른 근거:', '', ...cues.map(j => `- ${jointKo(j.joint)}: ${j.cue} (${j.score.toFixed(0)}점)`), '');
  }

  L.push('## 문제와 고치는 법', '');
  const shown = r.problems.filter(p => p.candidate <= 1), told = r.notices.filter(p => p.candidate <= 1);
  if (told.length) L.push(`고치거나 답할 것만 적었어요. 할 일이 없는 알림 ${told.length}건은 맨 아래 "알림"에 잰 값과 함께 따로 모았어요.`, '');
  if (!shown.length) L.push('입력과 1안에서 나온 문제가 없어요.', '');
  else {
    L.push('| 코드 | 어디 | 무엇이 | 고치는 법 | 종류 |', '|---|---|---|---|---|');
    const kindKo: Record<string, string> = { rig: '리깅', parts: '그림', input: '입력', info: '확인' };
    for (const p of shown) L.push(`| ${p.code} | ${p.where} | ${p.detail} | ${p.fix} | ${kindKo[p.kind] ?? p.kind} |`);
    L.push('', '코드의 뜻은 `madirig explain <코드>`로 볼 수 있어요.', '');
  }
  if (r.fix_guide) {
    L.push('## 수정 가이드', '');
    L.push(`그림을 고쳐야 하는 곳이 ${r.fix_guide.items.length}건 있어요. 리그에서 때우지 않고 그림을 다시 받도록 요청서를 만들었어요.`, '');
    L.push(`- 요청서: \`${r.fix_guide.file}\``, `- 묶음: \`${r.fix_guide.zip}\``, '');
    for (const it of r.fix_guide.items) L.push(`- ${partKo(it.part)}: ${it.title}`);
    L.push('');
  }

  L.push('## 눈으로 확인할 것', '');
  if (r.eye.failed.length) { L.push('문제가 있다고 답한 것:', ''); for (const f of r.eye.failed) L.push(`- ${f}`); L.push(''); }
  if (r.eye.pending.length) L.push(`답이 없는 확인이 ${r.eye.pending.length}건 있어요 (${r.eye.pending.join(', ')}). \`questions.json\`의 질문과 그림을 보고 \`answers.template.json\`을 고쳐 \`--answers\`로 넘겨 주세요. 뜻 판단(손이 오른손인지 왼손인지, 앞뒤 머리, 시점)은 계산으로 하지 않아요. 손은 \`debug/hands.webp\`에서 크게 보고 답해 주세요.`, '');
  else if (!r.eye.failed.length) L.push('눈 확인 질문에 모두 답했고 문제가 없어요.', '');

  L.push('## 파츠', '', '| 번호 | 이름 | 확신도 | 근거 |', '|---|---|---|---|');
  for (const p of r.parts) L.push(`| ${p.id} | ${p.name} | ${p.confidence.toFixed(2)} | ${p.why} |`);
  L.push('');
  if (r.placements.length) {
    L.push('소켓이 없는 파츠(머리카락, 모자, 소품)의 자리:', '', '| 파츠 | 붙는 곳 | 자리를 정한 근거 | 확신도 |', '|---|---|---|---|');
    const srcKo: Record<string, string> = { reference: '기준 그림에서 찾음', heuristic: '어림 (기준 그림에서 못 찾음)', answer: '답 파일' };
    for (const p of r.placements) L.push(`| ${p.part} | ${p.on} | ${srcKo[p.source] ?? p.source} | ${p.confidence.toFixed(2)} |`);
    L.push('');
  }
  if (r.reference?.scales) {
    L.push(`기준 그림에서 잰 배율 (몸통 = 1): ${Object.entries(r.reference.scales).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ')}`, '');
  }

  if (r.next.length) { L.push('## 다음에 할 일', ''); for (const n of r.next) L.push(`- ${n}`); L.push(''); }
  if (told.length) {
    L.push('## 알림', '', '판정에 쓰지 않은 기록이라, 할 일은 없어요. 이미 보고 괜찮다고 답한 것도 여기 있어요. 소매와 손목처럼 옷이 얹혀 원래 폭이나 윤곽이 다른 곳이 많이 나와요.', '', '| 코드 | 어디 | 무엇이 |', '|---|---|---|');
    for (const p of told) L.push(`| ${p.code} | ${p.where} | ${p.detail} |`);
    L.push('');
  }
  L.push('## 파일', '');
  L.push('- `report.json`: 이 보고서의 기계용 원본', '- `candidates/N/rig.json`: N안의 리그 (형식 madirig-rig-1)', '- `candidates/N/score.json`: N안의 관절별 검수 값', '- `attempts.jsonl`: 관절마다 시도한 자리와 점수', '- `parts/`: 나눈 파츠 그림과 parts.json', '- `debug/numbered.webp`: 번호 붙인 시트', '- `questions.json`, `answers.template.json`: 비서에게 묻는 질문과 답 틀', '');
  return L.join('\n');
}
