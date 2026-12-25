// 해부학 사전 검수: 리깅하기 전에, 손과 팔이 몸에 맞는 방향으로 그려졌는지 본다.
// 여기서 정상이 아니라고 나오면 리깅을 하지 않는다. 틀린 그림에 뼈를 심어 봐야 고칠 수 없기 때문이다.
//
// 규칙 (캐릭터는 화면 오른쪽을 보고, 화면 앞쪽 팔다리가 캐릭터의 오른쪽이다):
// - 손: 앞쪽 팔(R)에는 오른손, 뒤쪽 팔(L)에는 왼손. 손등과 손바닥은 윤곽이 같아 계산으로 가릴 수 없어서,
//   윤곽이 좌우 대칭이 아닌 손은 눈 확인 답이 있어야만 통과한다.
// - 팔: 팔꿈치는 아래팔이 앞으로(보는 쪽으로) 접히는 방향으로만 굽는다. 거꾸로 꺾여 그려진 팔은 통과하지 못한다.
// - 다리: 무릎은 정강이가 뒤로 접히는 방향으로만 굽는다. 발끝은 보는 쪽을 향한다.
// - 방향: 기준 그림과 견줘 좌우가 뒤집혔거나 위아래가 뒤바뀐 파츠는 통과하지 못한다 (견주는 일은 direction.ts가 한다).
// - 보는 쪽: 두 발끝이 모두 화면 왼쪽을 향하면 왼쪽을 보는 캐릭터다. 이 도구는 오른쪽을 보는 그림만 리깅한다.
import { Profile } from './measure.js';
import { LimbLandmarks, HandLandmarks } from './landmarks.js';
import { iGa } from './ko.js';

export type Verdict = 'pass' | 'fail' | 'unknown';
export type HandSide = 'right' | 'left';

export interface AnatomyItem {
  /** 검사 이름: hand_side, arm_ends(팔의 위아래), arm_bend, leg_bend, foot_dir, direction(기준 그림과 같은 방향인지), facing(보는 쪽). */
  check: 'hand_side' | 'arm_ends' | 'arm_bend' | 'leg_bend' | 'foot_dir' | 'direction' | 'facing';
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
/**
 * 팔이 이 각도(도)보다 크게 거꾸로 휘어 있는데 기준 그림으로도 맞는 방향인지 확인되지 않으면 알린다 (막지는 않는다).
 * 옆모습 시트에서 좌우가 뒤집힌 팔은 팔꿈치가 거꾸로 휘어 보인다. 하지만 정면에 가까운 시트는 두 팔을 양옆으로 벌려 그려서
 * 바르게 그린 앞쪽 팔도 바깥으로(거꾸로) 7도쯤 휘어 있다. 실제 그림 85장에서 두 경우가 겹쳐서 이 각도만으로는 막을 수 없다.
 */
export const ARM_STRAIGHT = 3.5;
/**
 * 팔의 아래쪽 끝이 위쪽 끝보다 이 배율 이상 넓고, 위쪽 끝이 손목만큼 가늘면 위아래가 뒤바뀐 팔로 본다.
 * 실제 그림 100개 남짓한 팔에서 (아래 끝 폭 / 위 끝 폭)은 0.47~1.25였고, 어깨가 넓은 팔을 거꾸로 놓으면 1.4를 넘는다 (루미노 1.81).
 */
export const ARM_END_RATIO = 1.4;
/** 위쪽 끝 폭이 손목 폭의 이 배율 이하면 "손목만큼 가늘다"고 본다. 바르게 놓인 팔은 1.47배 이상이었다. */
export const ARM_TOP_WRIST = 1.25;
/** 발끝이 향한 쪽을 또렷하다고 볼 기울기 (정강이 가운데선에서 발끝 쪽과 뒤꿈치 쪽 길이의 차 ÷ 발 길이). 이보다 작으면 좌우가 같은 발로 보고 보는 쪽을 판정하지 않는다 (잠정 값). */
export const FOOT_CLEAR = 0.15;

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

/** 기준 그림과 견준 방향 판정 하나 (direction.ts의 DirectionItem과 같은 꼴). */
export interface DirectionFinding { part: string; id: number; verdict: Verdict; code?: string; asDrawn: number; mirrored: number; why: string }

export interface GateOptions {
  /**
   * 기준 그림과 견준 방향 판정. 주면 결과에 direction 항목으로 들어간다 (뒤집힌 파츠는 불합격).
   * 기준 그림이 맞는 방향이라고 확인해 주지 않은 팔이 ARM_STRAIGHT도 넘게 거꾸로 휘어 있으면 알림 항목이 붙는다.
   */
  direction?: DirectionFinding[];
  /** direction의 점수 차 기준 (보고서에 같이 적는다). */
  directionMargin?: number;
}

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
export function anatomyGate(hands: HandInput[], arms: LimbInput[], legs: LimbInput[], checks: Record<string, string> | undefined, opts: GateOptions = {}): AnatomyResult {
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
    // 기준 그림과 견준 판정이 있으면, 기준 그림이 맞는 방향이라고 확인해 준 팔만 넉넉한 한도(BEND_LIMIT)를 쓴다.
    const dir = kind === 'arm' ? opts.direction?.find(d => d.part === l.name)?.verdict : undefined;
    const unconfirmed = kind === 'arm' && !!opts.direction && dir !== 'pass';
    if (wrong > BEND_LIMIT) items.push({ ...base, verdict: 'fail', code: kind === 'arm' ? 'ARM_BENT_BACKWARD' : 'LEG_BENT_FORWARD', measured, why: kind === 'arm' ? `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 꺾여 그려져 있어요 (아래팔이 캐릭터의 등 쪽으로 꺾임). 팔꿈치는 아래팔이 앞으로 접히는 쪽으로만 굽어요. 좌우가 뒤집힌 팔일 수 있어요.` : `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 꺾여 그려져 있어요 (정강이가 앞으로 꺾임). 무릎은 정강이가 뒤로 접히는 쪽으로만 굽어요.` });
    else if (unconfirmed && wrong > ARM_STRAIGHT) items.push({ ...base, blocking: false, verdict: 'unknown', code: 'ARM_DIRECTION_UNVERIFIED', measured: { ...measured, reference: dir ?? 'unknown' }, why: `${iGa(joint)} ${wrong.toFixed(1)}도 거꾸로 휘어 보이는데 (아래팔이 화면 왼쪽으로 휨), 기준 그림으로는 이 팔이 맞는 방향인지 가릴 수 없었어요. 정면에 가깝게 그린 팔이면 정상이고, 옆모습 팔이면 좌우가 뒤집힌 것일 수 있어요. 미리보기에서 이 팔을 확인해 주세요.` });
    else items.push({ ...base, verdict: 'pass', measured, why: Math.abs(b) <= 3 ? '곧게 그려졌어요.' : wrong > 0 ? `${iGa(joint)} ${wrong.toFixed(0)}도 거꾸로 휘어 보이지만 허용 범위(${BEND_LIMIT}도) 안이에요.` : `${iGa(joint)} 정상 방향으로 ${Math.abs(b).toFixed(0)}도 굽어 있어요.` });
  };
  // 팔의 위아래: 위쪽 끝이 어깨여야 한다. 아래쪽 끝이 훨씬 넓고 위쪽 끝이 손목만큼 가늘면 뒤바뀐 것.
  const median = (w: Float32Array, f0: number, f1: number): number => {
    const v = Array.from(w.slice(Math.round(w.length * f0), Math.max(Math.round(w.length * f0) + 1, Math.round(w.length * f1)))).sort((x, y) => x - y);
    return v[v.length >> 1] ?? 0;
  };
  const upsideDown = new Set<string>();
  for (const l of arms) {
    const p = l.landmarks.profile;
    const top = median(p.wid, 0.08, 0.25), bottom = median(p.wid, 0.75, 0.92);
    if (top <= 0) continue;
    const wrist = hands.find(h => h.side === l.side)?.landmarks?.wristWidth;
    const ratio = bottom / top;
    const measured: Record<string, number | string> = { top_width: +top.toFixed(1), bottom_width: +bottom.toFixed(1), end_ratio: +ratio.toFixed(2), ratio_limit: ARM_END_RATIO };
    if (wrist) measured.top_over_wrist = +(top / wrist).toFixed(2);
    const base = { check: 'arm_ends' as const, part: l.name, id: l.id, blocking: true, measured };
    if (ratio >= ARM_END_RATIO && wrist && top <= wrist * ARM_TOP_WRIST) {
      upsideDown.add(l.name);
      items.push({ ...base, verdict: 'fail', code: 'ARM_UPSIDE_DOWN', why: `위아래가 뒤바뀌어 그려져 있어요. 아래쪽 끝(폭 ${bottom.toFixed(0)}px)이 위쪽 끝(폭 ${top.toFixed(0)}px)보다 ${ratio.toFixed(1)}배 넓고, 위쪽 끝이 손목(폭 ${wrist.toFixed(0)}px)만큼 가늘어요. 팔 파츠는 어깨 쪽 끝이 위에 와야 해요.` });
    } else if (ratio >= ARM_END_RATIO && !wrist) {
      // 견줄 손 파츠가 없으면 (손이 팔과 한 장으로 그려졌거나 소매 끝이 넓은 옷일 수 있다) 폭만으로는 막지 않고 알리기만 한다.
      items.push({ ...base, blocking: false, verdict: 'unknown', code: 'ARM_DIRECTION_UNVERIFIED', why: `아래쪽 끝(폭 ${bottom.toFixed(0)}px)이 위쪽 끝(폭 ${top.toFixed(0)}px)보다 ${ratio.toFixed(1)}배 넓어요. 위아래가 뒤바뀐 팔일 수 있는데, 견줄 손 파츠가 없어 가리지 못했어요.` });
    } else items.push({ ...base, verdict: 'pass', why: '어깨 쪽 끝이 위에 있어요.' });
  }
  for (const a of arms) if (!upsideDown.has(a.name)) bend(a, 'arm');
  for (const l of legs) bend(l, 'leg');

  // 발끝 방향: 두 발이 서로 다른 쪽을 보면 한쪽 다리가 뒤집힌 것.
  const feet = legs.filter(l => l.landmarks.foot);
  if (feet.length === 2) {
    const [a, b] = feet, fa = a.landmarks.foot!.forward, fb = b.landmarks.foot!.forward;
    if (fa !== fb) {
      const bad = fa === 1 ? b : a;
      items.push({ check: 'foot_dir', part: bad.name, id: bad.id, blocking: true, verdict: 'fail', code: 'FOOT_BACKWARD', measured: { forward_R: a.side === 'R' ? fa : fb, forward_L: a.side === 'R' ? fb : fa }, why: '두 발끝이 서로 반대쪽을 향해요. 이 다리는 발끝이 캐릭터의 등 쪽을 향해 그려져 있어요 (좌우가 뒤집힌 다리).' });
    } else for (const f of feet) items.push({ check: 'foot_dir', part: f.name, id: f.id, blocking: true, verdict: 'pass', measured: { forward: f.landmarks.foot!.forward }, why: f.landmarks.foot!.forward === 1 ? '발끝이 캐릭터가 보는 쪽(화면 오른쪽)을 향해요.' : '발끝이 화면 왼쪽을 향해요. 두 발이 같은 쪽이라 한쪽 다리만 뒤집힌 것은 아니에요.' });
  }
  // 보는 쪽: 발이 있는 다리가 모두 화면 왼쪽을 향하면 왼쪽을 보는 캐릭터다.
  // 발끝 쪽이 또렷할 때만(두 발 모두 FOOT_CLEAR 이상) 막는다. 둥근 발처럼 좌우가 같은 발은 어느 쪽인지 알 수 없어 알리기만 한다.
  if (feet.length === 2) {
    const f = feet[0];
    const lean = Math.min(...feet.map(x => x.landmarks.foot!.lean ?? 1));
    const measured: Record<string, number | string> = { foot_lean: +lean.toFixed(2), lean_needed: FOOT_CLEAR };
    const allLeft = feet.every(x => x.landmarks.foot!.forward === -1), allRight = feet.every(x => x.landmarks.foot!.forward === 1);
    const base = { check: 'facing' as const, part: f.name, id: f.id };
    if (checks?.facing === 'right' && checks?.facing_by === 'human') items.push({ ...base, blocking: true, verdict: 'pass', measured: { ...measured, facing: 'right', source: 'human' }, why: '사람이 직접 보고 오른쪽을 보는 시트라고 확인했어요.' });
    else if (allLeft && lean >= FOOT_CLEAR) items.push({ ...base, blocking: true, verdict: 'fail', code: 'FACING_LEFT', measured: { ...measured, facing: 'left' }, why: `두 발끝이 모두 화면 왼쪽을 향해요. 왼쪽을 보는 캐릭터로 그려진 시트예요. madirig는 오른쪽을 보는 그림만 리깅해요 (앞쪽 팔다리와 오른손, 왼손을 그 기준으로 정해요).` });
    else if (allLeft) items.push({ ...base, blocking: false, verdict: 'unknown', code: 'FACING_UNVERIFIED', measured: { ...measured, facing: 'unknown' }, why: '두 발끝이 화면 왼쪽을 향하는 것처럼 보이지만, 발 모양이 좌우로 거의 같아서 또렷하지 않아요. 오른쪽을 보는 시트인지 발로는 확인하지 못했어요.' });
    else items.push({ ...base, blocking: true, verdict: 'pass', measured: { ...measured, facing: allRight ? 'right' : 'mixed' }, why: allRight ? '발끝이 화면 오른쪽을 향해요. 오른쪽을 보는 캐릭터예요.' : '두 발끝의 방향이 달라 보는 쪽은 발끝 검사에서 따로 가려요.' });
  }

  // 기준 그림과 견준 방향: 뒤집힌 파츠는 불합격. 가리지 못한 파츠는 알리기만 한다 (가려졌거나 좌우가 같은 모양일 수 있다).
  for (const d of opts.direction ?? []) {
    const measured: Record<string, number | string> = { as_drawn: d.asDrawn, mirrored: d.mirrored };
    if (opts.directionMargin !== undefined) measured.margin_needed = opts.directionMargin;
    items.push({ check: 'direction', part: d.part, id: d.id, verdict: d.verdict, blocking: d.verdict === 'fail', ...(d.code ? { code: d.code } : d.verdict === 'unknown' ? { code: 'DIRECTION_UNVERIFIED' } : {}), measured, why: d.why });
  }

  const blockers = items.filter(i => i.blocking);
  const verdict: Verdict = blockers.some(i => i.verdict === 'fail') ? 'fail' : blockers.some(i => i.verdict === 'unknown') ? 'unknown' : 'pass';
  return { verdict, items, handsSwapped };
}
