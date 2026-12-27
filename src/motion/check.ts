// 리그에 입힌 동작을 기준표(rules.ts)의 검사로 잰다. 게임 재생기가 실제로 내는 정점을 본다. 파일 입출력 없음.
import { Raster } from '../core/raster.js';
import { CharacterData } from '../player/actor.js';
import { RigClip } from '../player/clip.js';
import { normDeg } from '../player/rig.js';
import { checkAct } from './check-act.js';
import { checkBalance, checkFlow } from './check-flow.js';
import { checkGait, checkGround } from './check-gait.js';
import { checkGaitLater } from './check-later-gait.js';
import { checkActLater, checkActSet } from './check-later-act.js';
import { checkFace } from './check-face.js';
import { checkCloth } from './check-cloth.js';
import { checkPose } from './check-pose.js';
import { atlasMismatch, checkJoining, exportShift, standings } from './check-set.js';
import type { FitResult } from './fit.js';
import type { FlipAnswer } from './format.js';
import { Lines, pct } from './lines.js';
import { CheckContext, probeClip } from './probe.js';
import { CheckLine, MOTION_LIMITS, MOTION_MEASURES } from './rules.js';
import { MotionScore, scoreOf, setScoreOf } from './score.js';

/** pass 합격, look 확인 필요(경고나 묻기가 남음), fail 불합격(오류가 있음). */
export type MotionResult = 'pass' | 'look' | 'fail';
export interface MotionReport { name: string; title?: string; result: MotionResult; /** 동작 검수 점수 0~100 (score.ts). 잰 검사가 없으면 null. */ score: number | null; /** 재지 못한 검사 수. 감점하지 않는다. */ unmeasured: number; deductions: MotionScore['deductions']; checks: CheckLine[] }
/** 기준을 벗어났고 봐주지 않은 줄. */
export const openLines = (checks: CheckLine[]): CheckLine[] => checks.filter(c => !c.pass && c.allowed === undefined);
export const resultOf = (checks: CheckLine[]): MotionResult => { const o = openLines(checks); return o.some(c => c.grade === 'error') ? 'fail' : o.some(c => c.grade !== 'info') ? 'look' : 'pass'; };

/** 동작 하나를 끝까지 재생하면서 잰다. fit은 맞추기가 남긴 것(자르기 전의 동작). 없으면 받은 동작에 대한 검사는 재지 못했다고 적는다. */
export function checkClip(cx: CheckContext, clip: RigClip, fit?: Pick<FitResult, 'asked' | 'stats' | 'knee'>): MotionReport {
  const p = probeClip(cx, clip), out = new Lines(clip.allow);
  checkPose(cx, p, out, fit); checkGait(cx, p, out); checkGround(cx, p, out); checkBalance(cx, p, out); checkFlow(cx, p, out); checkAct(cx, p, out);
  checkGaitLater(cx, p, out); checkActLater(cx, p, out); checkFace(cx, p, out); checkCloth(cx, p, out);
  // 맞추기가 바로잡은 것 가운데 받은 동작의 잘못일 수 있는 것을 알린다. 각도가 180도를 넘어가며 적힌 것은 흔한 적는 법이라 숫자만 적는다.
  const got = fit?.stats;
  if (got?.leaps) out.note('마3', `받은 동작의 ${got.leaps.channel}이 한 프레임에 ${got.leaps.deg.toFixed(0)}도 건너뛰어, 가까운 길 ${Math.abs(normDeg(got.leaps.deg)).toFixed(0)}도로 이음`, got.leaps.deg, false, `${got.leaps.channel} ${got.leaps.f}프레임`);
  if (clip.loop && !clip.speed && got?.fixed && got.fixed.slide > MOTION_LIMITS.slideTotal.value) out.put('사13', false, 'warn', got.fixed.slide, `제자리 동작인데 받은 동작의 디딘 발이 키의 ${pct(got.fixed.slide)} 밀려서 붙들었음`, ['slideTotal'], got.fixed.at);
  return { name: clip.name, ...(clip.title ? { title: clip.title } : {}), result: resultOf(out.list), ...scoreOf(out.list), checks: out.list };
}

export interface Fitted extends Pick<FitResult, 'clip' | 'asked' | 'stats' | 'knee'> {}
export interface SetReport { motions: MotionReport[]; /** 동작 하나가 아니라 전체에 대한 줄. */ whole: CheckLine[]; result: MotionResult; /** 전체 동작 점수: 가장 낮은 클립 점수 (score.ts). */ score: number | null }

/** 동작 묶음 전체를 검사한다: 하나씩 재고, 이어질 때를 재고, 내보낸 파일을 다시 읽어 견준다. */
export function checkMotions(cx: CheckContext, fits: Fitted[], shipped?: { data: CharacterData; atlas: Raster; /** 왼쪽을 볼 때의 답 (setup.json의 flip). */ flip?: FlipAnswer }): SetReport {
  const clips = fits.map(f => f.clip), motions = fits.map(f => checkClip(cx, f.clip, f)), whole = new Lines(), of = (n: string): MotionReport => motions.find(m => m.name === n)!;
  const add = (n: string, put: (l: Lines) => void): void => { const l = new Lines(clips.find(c => c.name === n)!.allow); put(l); of(n).checks.push(...l.list); };
  // 자4: 어느 동작에서 넘어오든, 넘어온 동작의 줄에 적는다. 가장 나쁜 짝 하나와 모두 몇 짝인지.
  if (clips.length > 1) {
    const joins = checkJoining(cx, clips), bad = joins.filter(j => j.bad);
    for (const c of clips) { const mine = bad.filter(j => j.to === c.name), all = joins.filter(j => j.to === c.name).length; if (!all) continue; const w = mine.reduce<typeof mine[number] | null>((a, b) => (!a || b.bad!.value > a.bad!.value ? b : a), null); add(c.name, l => l.put('자4', !w, 'warn', w?.bad!.value ?? 0, w ? `${mine.length}짝에서 섞이는 동안 나빠짐. 가장 나쁜 것: ${w.bad!.what}` : `다른 동작에서 넘어오는 ${all}짝 모두 괜찮음`, [], w?.bad!.where ?? '')); }
  } else whole.note('자4', '재지 않음: 동작이 하나뿐이라 섞일 것이 없음');
  // 자5: 기준이 되는 서기와 견준 바닥의 높이와 끝난 자리.
  const st = standings(cx, clips), base = st.find(q => clips.some(c => c.name === q.name && c.loop && !c.speed)) ?? st[0];
  for (const q of st) {
    if (q.level === null && q.away === null) continue; const d = q.level === null || base?.level === null || base === undefined ? 0 : q.level - base.level, off = Math.abs(d) > MOTION_LIMITS.groundShift.value, gone = q.away !== null && Math.abs(q.away) > MOTION_LIMITS.comeBack.value;
    add(q.name, l => l.put('자5', !off && !gone, 'warn', gone && !off ? Math.abs(q.away!) : Math.abs(d), `디딘 바닥이 ${base.name}보다 ${Math.abs(d).toFixed(1)}px ${d < 0 ? '높음' : '낮음'}${q.away === null ? '' : `, 끝난 자리가 키의 ${(Math.abs(q.away) * 100).toFixed(1)}% 벗어남`}`, off ? ['groundShift'] : gone ? ['comeBack'] : ['groundShift', 'comeBack'], off ? '디딘 동안' : gone ? '끝난 자세' : ''));
  }
  checkActSet(cx, clips, add, whole, shipped);
  // 마4: 내보낸 파일.
  if (shipped) {
    const e = exportShift(cx.rig, clips, shipped.data), px = e.shift * MOTION_MEASURES.view.value, a = atlasMismatch(cx.rig, shipped.data, cx.images, shipped.atlas), bad = e.missing.length > 0 || px > MOTION_LIMITS.exportShift.value;
    whole.put('마4', !bad, 'error', px, e.missing.length ? `내보낸 파일에 없는 것: ${e.missing.join(', ')}` : `원래 리그로 계산한 자리와 가장 많이 ${px.toFixed(3)}px 다름`, ['exportShift'], bad ? e.where : '');
    if (!bad && e.shift > MOTION_LIMITS.exportFine.value) whole.note('마4', `눈에 보이지는 않지만 ${px.toFixed(3)}px 어긋남`, px, false, e.where);
    if (a.share > MOTION_LIMITS.atlas.value) whole.put('마4', false, 'warn', a.share, `${a.part}의 그림이 원래 그림과 다르게 보이는 곳이 ${Math.round(a.share * 100)}%`, ['atlas'], a.part);
  }
  for (const m of motions) { m.result = resultOf(m.checks); Object.assign(m, scoreOf(m.checks)); }
  const results = [resultOf(whole.list), ...motions.map(m => m.result)];
  return { motions, whole: whole.list, result: results.includes('fail') ? 'fail' : results.includes('look') ? 'look' : 'pass', score: setScoreOf(motions, whole.list) };
}

export { scoreOf, setScoreOf, MOTION_DEDUCT } from './score.js';
export type { MotionScore } from './score.js';
export { checkContext } from './probe.js';
export type { CheckContext } from './probe.js';
export { MOTION_LIMITS, MOTION_MEASURES, MOTION_RULES, GRADE_NAMES, ALLOWS } from './rules.js';
export type { CheckLine, MotionLimit, MotionLimitKey, RuleId, Grade } from './rules.js';
