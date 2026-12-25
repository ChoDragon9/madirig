// 바. 자세와 관절 각도. 자르기 전에 받은 동작과 그려진 자세를 함께 본다. 파일 입출력 없음.
import { normDeg } from '../player/rig.js';
import { contacts } from './check-gait.js';
import type { FitResult } from './fit.js';
import { SIDES } from './format.js';
import { JointAngles, jointLabel, jointTrack } from './human.js';
import { Lines, pct } from './lines.js';
import { CheckContext, Probe } from './probe.js';
import { MOTION_LIMITS as L, MOTION_MEASURES as Q, MotionLimitKey } from './rules.js';

type Fitted = Pick<FitResult, 'asked' | 'stats' | 'knee'>;
/** 관절마다 [넘으면 경고하는 기준, 어느 쪽]. */
const RANGE: Array<[string, MotionLimitKey, 1 | -1]> = [['elbow', 'elbowFlex', 1], ['knee', 'kneeFlex', 1], ['hip', 'hipFlex', 1], ['hip', 'hipBack', -1], ['shoulder', 'shoulderUp', 1], ['ankle', 'ankleUp', 1], ['ankle', 'ankleLoaded', 1], ['ankle', 'ankleDown', -1], ['neck', 'neck', 1], ['neck', 'neck', -1], ['trunk', 'trunkFront', 1], ['trunk', 'trunkBack', -1]];

/** 때리거나 던지는 동작인지. 이벤트에 적힌 것만 본다. */
export const strikes = (p: Probe): boolean => !!p.clip.events?.some(e => e.name === 'hit' || e.name === 'throw');

export function checkPose(cx: CheckContext, p: Probe, out: Lines, fit?: Fitted): void {
  const sub = p.fine.sub, drawn = jointTrack(cx.dirs, p.fine.turns), asked = fit ? jointTrack(cx.dirs, fit.asked) : null;
  // 가져온 동작은 원래 무릎을 본다. 입힐 때는 발목 자리로 무릎을 다시 풀어서, 거꾸로 꺾인 것이 사라지기 때문이다.
  if (asked && fit?.knee) for (const s of SIDES) fit.knee[s]?.forEach((v, f) => { if (asked[f]) asked[f][`knee_${s}`] = v; });
  // 받은 동작은 프레임마다, 그려진 자세는 프레임 사이까지 본다.
  const views: Array<{ who: string; track: JointAngles[]; per: number }> = [...(asked ? [{ who: '받은 동작', track: asked, per: 1 }] : []), { who: '그려진 자세', track: drawn, per: sub }];
  const on = contacts(cx, p).on;
  /** 그때 그 다리의 발이 바닥을 딛고 있는지. i는 프레임 사이까지 센 때. */
  const planted = (joint: string, i: number): boolean => { const s = joint.endsWith('_L') ? 'L' : 'R'; return !!on[s][Math.min(on[s].length - 1, i)]; };
  const scan = (pick: (a: JointAngles, joint: string, i: number) => number | null, joints: (k: string) => boolean): { v: number; where: string; who: string; k: string } => {
    let best = { v: -1e9, where: '', who: '', k: '' };
    for (const w of views) w.track.forEach((a, i) => { for (const k of Object.keys(a)) if (joints(k)) { const v = pick(a, k, i * (sub / w.per)); if (v !== null && v > best.v + 0.05) best = { v, where: `${jointLabel(k)} ${Math.round(i / w.per)}프레임`, who: w.who, k }; } });
    return best;
  };
  // 바1: 사람이 움직일 수 있는 범위. 넘은 것이 여럿이면 가장 많이 넘은 것을 앞에 적는다.
  const over = RANGE.map(([j, key, dir]) => ({ key, // 발목은 디딘 때와 뗀 때의 한계가 다르다. 체중이 실리면 더 굽는다.
    ...scan((a, k, i) => (j === 'ankle' && dir > 0 && planted(k, i) !== (key === 'ankleLoaded') ? null : a[k] * dir - L[key].value), k => k.split('_')[0] === j) })).filter(q => q.v > 0.05).sort((a, b) => b.v - a.v);
  if (over.length) out.put('바1', false, 'warn', over[0].v, over.slice(0, 3).map(q => `${q.who}의 ${q.where.split(' ').slice(0, -1).join(' ')} ${(L[q.key].value + q.v).toFixed(0)}도 (${L[q.key].about}, 기준 ${L[q.key].value}도)`).join(', '), [], over.map(q => q.where).slice(0, 3).join(', '));
  else out.put('바1', true, 'warn', 0, '모든 관절이 사람을 잰 범위 안', []);
  if (!asked) out.note('바1', '받은 동작을 몰라 그려진 자세만 봄');
  // 바2: 잘라 낸 각도. 맞추기가 관절 범위로 자른 만큼.
  if (fit) { const cut = Object.entries(fit.stats.over).filter(([, v]) => v > L.cut.value).sort((a, b) => b[1] - a[1]); out.put('바2', !cut.length, 'warn', cut[0]?.[1] ?? 0, cut.length ? `리그의 범위에 맞추느라 자른 각도: ${cut.slice(0, 4).map(([b, v]) => `${b} ${v}도${fit.stats.overAt?.[b] !== undefined ? ` (${fit.stats.overAt[b]}프레임)` : ''}`).join(', ')}` : '잘라 낸 곳 없음', ['cut'], cut[0] ? `${cut[0][0]} ${fit.stats.overAt?.[cut[0][0]] ?? '?'}프레임` : ''); }
  else out.note('바2', '재지 못함: 받은 동작을 몰라 무엇이 잘렸는지 알 수 없음');
  // 바2: 발과 누운 몸을 옮긴 만큼. 맞추기가 바로잡은 잘못은 그려진 동작에서 보이지 않으니, 고친 양을 적는다.
  if (fit?.stats.fixed) {
    const q = fit.stats.fixed, laid = fit.stats.laid ?? 0, high = Math.max(q.up, q.down, laid, Math.abs(q.body)), odd = q.ratio !== undefined && (q.ratio < L.fixSlow.value || q.ratio > L.fixFast.value), bad = q.slide > L.fixSlide.value || high > L.fixHeight.value || odd;
    const say = [q.slide > 0.003 ? `디딘 발이 밀리던 키의 ${pct(q.slide)}를 붙듦` : '', q.up > 0.003 ? `묻힌 발을 ${pct(q.up)} 올림` : '', q.down > 0.003 ? `뜬 발을 ${pct(q.down)} 내림` : '', laid > 0.003 ? `누운 몸을 ${pct(laid)} 내림` : '', Math.abs(q.body) > 0.01 && !(laid > 0.003) ? `골반을 ${pct(Math.abs(q.body))} ${q.body > 0 ? '내림' : '올림'}` : '', q.ratio !== undefined && Math.abs(q.ratio - 1) > 0.01 ? `걷는 빠르기가 받은 발의 ${q.ratio.toFixed(2)}배라 발을 다시 맞춤` : ''].filter(Boolean);
    if (say.length) out.put('바2', !bad, bad ? 'warn' : 'info', high, `맞추면서 고친 양: ${say.join(', ')}`, bad ? ['fixSlide', 'fixHeight', 'fixSlow', 'fixFast'] : [], bad ? q.at : '');
  }
  // 다9: 리그가 이음매와 굽힘을 확인한 범위 안에서만 그렸는지. 발목처럼 조금만 더 쓰자고 봐주면, 아무도 본 적 없는 모양이 게임에 나간다.
  // 골반은 몸 전체를 돌리는 것이라 이음매가 벌어지지 않는다. 누운 몸과 공중제비를 막지 않게 뺀다.
  let far = { v: 0, where: '' }; for (const [b, l] of Object.entries(cx.rig.limits)) if (b !== 'hip') p.clip.rot[b]?.forEach((q, f) => { const d = normDeg(q), v = Math.max(l[0] - d, d - l[1]); if (v > far.v) far = { v, where: `${b} ${f}프레임` }; });
  out.put('다9', far.v <= L.range.value, 'error', far.v, far.v <= L.range.value ? '모두 리그가 확인한 관절 범위 안' : `리그가 확인한 범위보다 ${far.v.toFixed(0)}도 더 돌아감`, ['range'], far.v > L.range.value ? far.where : '');
  // 바3: 거꾸로 꺾인 팔꿈치와 무릎. 때리는 동작의 팔꿈치는 옆으로 벌린 것일 수 있어 묻는다.
  const hit = strikes(p), back = (j: 'elbow' | 'knee') => scan((a, k) => -a[k], k => k.startsWith(j)), e = back('elbow'), k = back('knee');
  const eBad = e.v > L.elbowBack.value, kBad = k.v > L.kneeBack.value, eWarn = e.v > L.backWarn.value, kWarn = k.v > L.backWarn.value, w = (kBad || kWarn) && !(eBad && !hit) ? k : e, which = w === k ? '무릎' : '팔꿈치';
  out.put('바3', !eWarn && !kWarn, kBad || (eBad && !hit) ? 'error' : eBad || (eWarn && hit) ? 'ask' : 'warn', Math.max(0, e.v, k.v), !eWarn && !kWarn ? '거꾸로 꺾인 곳 없음' : `${w.who}에서 ${which}${which === '무릎' ? '이' : '가'} 거꾸로 ${w.v.toFixed(0)}도 꺾임${which === '팔꿈치' && hit ? '. 때리는 동작이라 팔꿈치를 옆으로 벌린 것인지 그림을 봐 주세요' : ''}`, ['backWarn', 'elbowBack', 'kneeBack'], !eWarn && !kWarn ? '' : w.where);
  // 바4: 무릎을 편 채 든 다리.
  const s = scan((a, q) => { const kn = a[q.replace('hip', 'knee')]; return kn !== undefined && Math.abs(kn) <= Q.straightKnee.value ? a[q] : null; }, q => q.startsWith('hip_'));
  out.put('바4', s.v <= L.straightLeg.value, 'warn', Math.max(0, s.v), s.v < 0 ? '무릎을 편 채 앞으로 든 때가 없음' : `무릎을 편 채 가장 높이 든 다리 ${s.v.toFixed(0)}도`, ['straightLeg'], s.v > L.straightLeg.value ? s.where : '');
  // 바6: 손목. 옆모습에서는 아래로 굽히면 굽힘, 위로 젖히면 폄으로 본다.
  const f = scan((a, q) => a[q] / L.wristFlex.value, q => q.startsWith('wrist')), x = scan((a, q) => -a[q] / L.wristExt.value, q => q.startsWith('wrist')), m = f.v >= x.v ? f : x, deg = m.v * (m === f ? L.wristFlex.value : L.wristExt.value);
  if (m.k) out.put('바6', m.v <= 1, 'warn', Math.max(0, deg), `${m.who}에서 손목이 가장 크게 ${Math.max(0, deg).toFixed(0)}도 ${m === f ? '굽음' : '젖혀짐'}`, ['wristFlex', 'wristExt'], m.v > 1 ? m.where : '');
}
export { normDeg };
