// 해부학 사전 검수: 리깅하기 전에, 손과 팔이 몸에 맞는 방향으로 그려졌는지 본다.
// 여기서 정상이 아니라고 나오면 리깅을 하지 않는다. 틀린 그림에 뼈를 심어 봐야 고칠 수 없기 때문이다.
//
// 규칙 (캐릭터는 화면 오른쪽을 보고, 화면 앞쪽 팔다리가 캐릭터의 오른쪽이다):
// - 손: 앞쪽 팔(R)에는 오른손, 뒤쪽 팔(L)에는 왼손. 손등과 손바닥은 윤곽이 같아 계산으로 가릴 수 없어서,
//   윤곽이 좌우 대칭이 아닌 손은 눈 확인 답이 있어야만 통과한다.
// - 팔: 팔꿈치는 아래팔이 앞으로(보는 쪽으로) 접히는 방향으로만 굽는다. 거꾸로 꺾여 그려진 팔은 통과하지 못한다.
// - 다리: 무릎은 정강이가 뒤로 접히는 방향으로만 굽는다. 발끝은 보는 쪽을 향한다.
import { Profile } from './measure.js';
import { LimbLandmarks, HandLandmarks } from './landmarks.js';
import { iGa } from './ko.js';

export type Verdict = 'pass' | 'fail' | 'unknown';
export type HandSide = 'right' | 'left';

export interface AnatomyItem {
  /** 검사 이름: hand_side, arm_bend, leg_bend, foot_dir. */
  check: 'hand_side' | 'arm_bend' | 'leg_bend' | 'foot_dir';
  part: string;
  id: number;
  verdict: Verdict;
  /** false면 알려만 주고 리깅을 막지는 않는다. */
  blocking: boolean;
  code?: string;
  /** 잰 값 (도, 비율) 또는 답한 값. */
  measured: Record<string, number | string>;
  /** 한 줄 설명. */
  why: string;
}

export interface AnatomyResult {
  verdict: Verdict;
  items: AnatomyItem[];
  /** 손 이름을 서로 바꿔 붙였는지 (이름이 틀렸던 것이지 그림 문제가 아니다). */
  handsSwapped: boolean;
}

/** 굽은 정도를 이 각도(도)보다 크게 거꾸로 꺾여 있으면 불합격. 그림의 흔들림은 넘어가게 넉넉히 둔다. */
export const BEND_LIMIT = 10;
/** 손 윤곽의 좌우 비대칭이 이 값보다 작으면 좌우가 없는 손 모양으로 본다. */
export const HAND_SYMMETRIC = 0.02;

const deg = (r: number): number => r * 180 / Math.PI;

/** 가운데선의 한 구간에 직선을 맞춰 기울기(s/t)를 낸다. */
function slope(p: Profile, from: number, to: number): number | null {
  const a = Math.max(0, Math.round(from)), b = Math.min(p.L - 1, Math.round(to));
  if (b - a < 6) return null;
  let n = 0, st = 0, ss = 0, stt = 0, sts = 0;
  for (let t = a; t <= b; t++) { const s = p.mid[t]; n++; st += t; ss += s; stt += t * t; sts += t * s; }
  const d = n * stt - st * st;
  return Math.abs(d) < 1e-9 ? null : (n * sts - st * ss) / d;
}

/**
 * 팔다리 파츠 안에서 굽은 각도. 화면에서 시계 방향이 양수.
 * 위쪽 마디(몸에 붙는 쪽)의 방향에서 아래쪽 마디의 방향으로 얼마나 돌았는지를 잰다.
 * 오른쪽을 보는 캐릭터라면 팔은 음수(아래팔이 앞으로), 다리는 양수(정강이가 뒤로)가 정상이다.
 */
export function limbBendDeg(l: LimbLandmarks): number | null {
  const p = l.profile, L = p.L;
  const tb = l.bend[0]?.t, td = l.dist[0]?.t ?? L * 0.95;
  if (tb === undefined) return null;
  const top = Math.max(l.capRadius, L * 0.06), pad = L * 0.07;
  const b1 = slope(p, top, tb - pad), b2 = slope(p, tb + pad, td - L * 0.03);
  if (b1 === null || b2 === null) return null;
  return deg(Math.atan(b2) - Math.atan(b1));
}

/** 손 윤곽이 긴 축을 기준으로 얼마나 비대칭인지. 0이면 완전 대칭 (엄지가 따로 나오지 않은 손 모양). */
export function handAsymmetry(h: HandLandmarks): number {
  const p = h.profile;
  let diff = 0, width = 0;
  for (let t = 0; t < p.L; t++) {
    if (p.hi[t] < p.lo[t]) continue;
    diff += Math.abs(p.hi[t] + p.lo[t]); width += p.hi[t] - p.lo[t];
  }
  return width > 0 ? diff / width : 0;
}

/** 손가락을 위로 세운 그림에서, 보이는 면과 엄지의 쪽으로 오른손인지 왼손인지를 낸다. */
export function sideFromEvidence(surface?: string, thumb?: string): HandSide | null {
  if ((surface !== 'palm' && surface !== 'back') || (thumb !== 'left' && thumb !== 'right')) return null;
  // 손바닥이 보이면 엄지가 오른쪽에 있는 것이 오른손, 손등이 보이면 엄지가 왼쪽에 있는 것이 오른손.
  return (surface === 'palm') === (thumb === 'right') ? 'right' : 'left';
}

/** 손 인식 모델의 판정 (src/vision/handside.ts의 결과에서 필요한 것만). */
export interface HandModelVerdict { side: HandSide | null; score: number; presence: number; why: string }
export interface HandInput { name: string; id: number; side: 'R' | 'L'; landmarks?: HandLandmarks; model?: HandModelVerdict }
export interface LimbInput { name: string; id: number; side: 'R' | 'L'; landmarks: LimbLandmarks }

const needOf = (side: 'R' | 'L'): HandSide => (side === 'R' ? 'right' : 'left');
const ko = (s: HandSide): string => (s === 'right' ? '오른손' : '왼손');
const armKo = (side: 'R' | 'L'): string => (side === 'R' ? '화면 앞쪽 팔(캐릭터의 오른팔)' : '화면 뒤쪽 팔(캐릭터의 왼팔)');
const SOURCE_KO: Record<string, string> = { model: '손 인식 모델', 'model+answer': '손 인식 모델과 눈 확인 답', answer: '눈 확인 답', human: '사람이 직접 확인한 답' };

/** 손 하나에 대한 답을 읽는다. */
export function readHandAnswer(id: number, checks: Record<string, string> | undefined): { side: HandSide | null; conflict: boolean; evidence: 'full' | 'weak' | 'none'; surface?: string; thumb?: string; direct?: string } {
  const direct = checks?.[`hand_${id}_is`], surface = checks?.[`hand_${id}_surface`], thumb = checks?.[`hand_${id}_thumb`];
  const derived = sideFromEvidence(surface, thumb);
  const d = direct === 'right' || direct === 'left' ? direct : null;
  if (d && derived && d !== derived) return { side: null, conflict: true, evidence: 'full', surface, thumb, direct };
  return { side: d ?? derived, conflict: false, evidence: derived ? 'full' : d ? 'weak' : 'none', surface, thumb, direct };
}

/**
 * 사전 검수. 가릴 수 없는 것은 unknown, 정상이 아닌 것은 fail.
 * 손 좌우는 이 순서로 정한다:
 *  1. 사람이 직접 확인했다고 적은 답 (hand_<id>_by가 human).
 *  2. 손 인식 모델의 판정. 눈 확인 답이 있는데 모델과 다르면 정하지 않고 사람에게 넘긴다.
 *  3. 모델이 판정하지 못했으면 눈 확인 답.
 * 손 두 개가 서로 반대로만 붙어 있으면(둘 다 반대쪽) 이름을 바꿔 붙이라고 handsSwapped로 알린다.
 */
export function anatomyGate(hands: HandInput[], arms: LimbInput[], legs: LimbInput[], checks: Record<string, string> | undefined): AnatomyResult {
  const items: AnatomyItem[] = [];
  let handsSwapped = false;

  // 손.
  const read = hands.map(h => {
    const asym = h.landmarks ? handAsymmetry(h.landmarks) : 1;
    const ans = readHandAnswer(h.id, checks), model = h.model;
    const human = checks?.[`hand_${h.id}_by`] === 'human';
    let side: HandSide | null = null, source = '', modelConflict = false;
    if (!ans.conflict) {
      if (human && ans.side) { side = ans.side; source = 'human'; }
      else if (model?.side) { if (ans.side && ans.side !== model.side) modelConflict = true; else { side = model.side; source = ans.side ? 'model+answer' : 'model'; } }
      else if (ans.side) { side = ans.side; source = 'answer'; }
    }
    return { h, asym, symmetric: asym < HAND_SYMMETRIC, ans, model, side, source, modelConflict };
  });
  const live = read.filter(r => !r.symmetric);
  const decided = live.filter(r => r.side);
  if (decided.length === 2 && read.length === 2 && decided.every(r => r.side !== needOf(r.h.side)) && decided[0].side !== decided[1].side) {
    // 둘 다 반대쪽: 파츠 이름이 서로 바뀌어 붙은 것.
    handsSwapped = true;
    const [a, b] = decided; const sa = a.h.side; a.h = { ...a.h, side: b.h.side, name: b.h.name }; b.h = { ...b.h, side: sa, name: `hand_${sa}` };
  }
  // 한 손만 정해졌으면, 다른 손에 따라 바꿔 붙이면 되는 경우일 수 있어서 불합격을 미룬다.
  const pairPending = read.length === 2 && live.length === 2 && decided.length === 1;
  for (const r of read) {
    const { h, asym, ans, model } = r;
    const measured: Record<string, number | string> = { asymmetry: +asym.toFixed(3) };
    if (model) { measured.model = model.side ?? 'undecided'; measured.model_score = model.score; measured.model_presence = model.presence; }
    if (ans.surface) measured.surface = ans.surface;
    if (ans.thumb) measured.thumb = ans.thumb;
    if (ans.direct) measured.is = ans.direct;
    const base = { check: 'hand_side' as const, part: h.name, id: h.id, blocking: true, measured };
    if (r.symmetric) { items.push({ ...base, verdict: 'pass', why: `윤곽이 좌우 대칭이라(비대칭 ${(asym * 100).toFixed(1)}%) 오른손과 왼손의 구별이 없는 손 모양이에요.` }); continue; }
    if (ans.conflict) { items.push({ ...base, verdict: 'unknown', code: 'HAND_ANSWER_CONFLICT', why: `답이 서로 맞지 않아요: ${ans.surface === 'palm' ? '손바닥' : '손등'}이 보이고 엄지가 ${ans.thumb === 'left' ? '왼쪽' : '오른쪽'}이면 ${ko(sideFromEvidence(ans.surface, ans.thumb)!)}인데, ${ko(ans.direct as HandSide)}이라고 답했어요. 큰 그림을 다시 보고 답해 주세요.` }); continue; }
    if (r.modelConflict) { items.push({ ...base, verdict: 'unknown', code: 'HAND_MODEL_CONFLICT', why: `손 인식 모델은 ${ko(model!.side!)}으로 판정했는데(점수 ${model!.score.toFixed(2)}) 눈 확인 답은 ${ko(ans.side!)}이에요. 둘이 달라서 리깅을 시작하지 않아요. 사람이 debug/hands.webp를 직접 보고 맞는 쪽을 hand_${h.id}_is에 적은 뒤 hand_${h.id}_by를 human으로 적어 주세요.` }); continue; }
    if (!r.side) { items.push({ ...base, verdict: 'unknown', code: 'HAND_SIDE_UNKNOWN', why: `오른손인지 왼손인지 아직 확인되지 않았어요.${model ? ` 손 인식 모델은 판정하지 못했어요: ${model.why}` : ''} debug/hands.webp를 보고 답해야 리깅을 시작해요.` }); continue; }
    measured.side = r.side; measured.source = r.source;
    if (r.source === 'answer' || r.source === 'human') measured.evidence = ans.evidence;
    const need = needOf(h.side), by = SOURCE_KO[r.source] ?? r.source;
    if (r.side === need) items.push({ ...base, verdict: 'pass', why: `${ko(r.side)}이고 ${armKo(h.side)}에 붙어요 (${by}).${r.source === 'answer' && ans.evidence === 'weak' ? ' 보이는 면과 엄지 쪽은 답하지 않아 근거가 약해요.' : ''}` });
    else if (pairPending) items.push({ ...base, verdict: 'unknown', code: 'HAND_PAIR_PENDING', why: `이 손은 ${ko(r.side)}으로 판정됐는데(${by}) ${armKo(h.side)}에는 ${ko(need)}이 붙어야 해요. 다만 다른 손이 아직 확인되지 않아, 두 손을 바꿔 붙이면 되는 경우인지 그림을 다시 받아야 하는 경우인지 알 수 없어요. 다른 손의 답이 필요해요.` });
    else items.push({ ...base, verdict: 'fail', code: 'HAND_WRONG_SIDE', why: `${ko(r.side)}으로 그려져 있는데 ${armKo(h.side)}에 붙는 손이라 ${ko(need)}이어야 해요 (${by}).` });
  }

  // 팔과 다리: 파츠 안에서 굽은 방향.
  const bend = (l: LimbInput, kind: 'arm' | 'leg'): void => {
    const b = limbBendDeg(l.landmarks);
    const base = { check: (kind === 'arm' ? 'arm_bend' : 'leg_bend') as 'arm_bend' | 'leg_bend', part: l.name, id: l.id, blocking: kind === 'arm' };
    const joint = kind === 'arm' ? '팔꿈치' : '무릎';
    if (b === null) { items.push({ ...base, verdict: 'pass', measured: {}, why: `굽은 자리를 잴 수 없을 만큼 곧은 파츠예요.` }); return; }
    // 팔은 음수(아래팔이 앞으로), 다리는 양수(정강이가 뒤로)가 정상.
    const wrong = kind === 'arm' ? b : -b;
    const measured = { bend_deg: +b.toFixed(1), limit_deg: BEND_LIMIT };
    if (wrong > BEND_LIMIT) items.push({ ...base, verdict: 'fail', code: kind === 'arm' ? 'ARM_BENT_BACKWARD' : 'LEG_BENT_FORWARD', measured, why: kind === 'arm' ? `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 꺾여 그려져 있어요 (아래팔이 캐릭터의 등 쪽으로 꺾임). 팔꿈치는 아래팔이 앞으로 접히는 쪽으로만 굽어요. 좌우가 뒤집힌 팔일 수 있어요.` : `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 꺾여 그려져 있어요 (정강이가 앞으로 꺾임). 무릎은 정강이가 뒤로 접히는 쪽으로만 굽어요.` });
    else items.push({ ...base, verdict: 'pass', measured, why: Math.abs(b) <= 3 ? '곧게 그려졌어요.' : wrong > 0 ? `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 휘어 보이지만 허용 범위(${BEND_LIMIT}도) 안이에요.` : `${iGa(joint)} 정상 방향으로 ${Math.abs(b).toFixed(0)}도 굽어 있어요.` });
  };
  for (const a of arms) bend(a, 'arm');
  for (const l of legs) bend(l, 'leg');

  // 발끝 방향: 두 발이 서로 다른 쪽을 보면 한쪽 다리가 뒤집힌 것.
  const feet = legs.filter(l => l.landmarks.foot);
  if (feet.length === 2) {
    const [a, b] = feet, fa = a.landmarks.foot!.forward, fb = b.landmarks.foot!.forward;
    if (fa !== fb) {
      const bad = fa === 1 ? b : a;
      items.push({ check: 'foot_dir', part: bad.name, id: bad.id, blocking: true, verdict: 'fail', code: 'FOOT_BACKWARD', measured: { forward_R: a.side === 'R' ? fa : fb, forward_L: a.side === 'R' ? fb : fa }, why: '두 발끝이 서로 반대쪽을 향해요. 이 다리는 발끝이 캐릭터의 등 쪽을 향해 그려져 있어요 (좌우가 뒤집힌 다리).' });
    } else for (const f of feet) items.push({ check: 'foot_dir', part: f.name, id: f.id, blocking: true, verdict: 'pass', measured: { forward: f.landmarks.foot!.forward }, why: f.landmarks.foot!.forward === 1 ? '발끝이 캐릭터가 보는 쪽(화면 오른쪽)을 향해요.' : '발끝이 화면 왼쪽을 향해요. 두 발이 같은 쪽이라 좌우 뒤집힘은 아니에요.' });
  }

  const blockers = items.filter(i => i.blocking);
  const verdict: Verdict = blockers.some(i => i.verdict === 'fail') ? 'fail' : blockers.some(i => i.verdict === 'unknown') ? 'unknown' : 'pass';
  return { verdict, items, handsSwapped };
}
