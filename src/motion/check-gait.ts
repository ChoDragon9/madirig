// 사. 걷기와 달리기. 디딘 발은 맞추기가 정한 것이 아니라 그려진 발바닥의 높이로 가린다. 파일 입출력 없음.
import { normDeg } from '../player/rig.js';
import { RigClip } from '../player/clip.js';
import { SIDES, Side } from './format.js';
import { Lines, pct } from './lines.js';
import { CheckContext, Probe } from './probe.js';
import { MOTION_LIMITS as L, MOTION_MEASURES as Q } from './rules.js';

const D = Math.PI / 180;
export interface Contact {
  /** 촘촘히 잰 순서마다 발이 바닥에서 뜬 높이 (키의 배). */
  high: Record<Side, number[]>;
  /** 발이 바닥에 닿았는지. 두 발이 뜬 채 오르지도 않고 미끄러지는 때는 낮은 발을 디딘 것으로 본다. */
  on: Record<Side, boolean[]>;
  /** 다음 순간까지 디딘 발이 세상에서 앞으로 옮겨간 거리 (리그 px). 디딘 동안이 아니면 null. */
  slip: Record<Side, Array<number | null>>;
}
/** 두 때 사이에 몸이 나아간 거리. 도는 동작은 이음매를 넘어간다. */
const advance = (p: Probe, i: number): number => { const g = p.fine.gone, m = g.length; return i + 1 < m ? g[i + 1] - g[i] : p.clip.loop ? (p.clip.speed ?? 0) / p.fine.rate : 0; };

export function contacts(cx: CheckContext, p: Probe): Contact {
  const { fine, H, clip } = p, m = fine.soles.length, T = Q.touch.value, at = (i: number, s: Side, k: 'heel' | 'toe'): number => { const q = fine.soles[i][s]; return q ? (cx.ground[s] - q[k][1]) / H : 1e9; };
  const high = Object.fromEntries(SIDES.map(s => [s, fine.soles.map((_, i) => Math.min(at(i, s, 'heel'), at(i, s, 'toe')))])) as Contact['high'], lower = high.R.map((v, i) => Math.min(v, high.L[i])), glide = new Array(m).fill(false) as boolean[];
  for (let i0 = 0; i0 < m; i0++) {
    // 두 발이 다 떠 있는 동안. 앞뒤로 디딘 때가 있는 것만 본다.
    if (lower[i0] < T || (clip.loop ? lower[(i0 - 1 + m) % m] >= T : i0 === 0 || lower[i0 - 1] >= T)) continue;
    let k = 1, top = lower[i0]; while (k < m && (clip.loop || i0 + k < m) && lower[(i0 + k) % m] >= T) { top = Math.max(top, lower[(i0 + k) % m]); k++; }
    if (!clip.loop && i0 + k >= m) continue;
    if (top < Q.gravity.value * ((k + 1) / fine.rate) ** 2 / 8 * Q.glide.value) for (let i = 0; i < k; i++) glide[(i0 + i) % m] = true;
  }
  // 누웠거나 주저앉은 자세에서는 발이 끌리는 것이 자연스러우니 재지 않는다.
  const restHip = cx.player.bonePoint('hip', cx.player.restWorld)[1], stands = fine.joints.map((j, i) => Math.abs(normDeg(fine.turns[i].hip ?? 0)) < Q.standLean.value && j.hip[1] < restHip * Q.standHip.value), pairs = clip.loop ? m : m - 1;
  const on = { R: [], L: [] } as Contact['on'], slip = { R: [], L: [] } as Contact['slip'];
  for (const s of SIDES) {
    const o: Side = s === 'R' ? 'L' : 'R', touch = (i: number, k: 'heel' | 'toe'): boolean => at(i, s, k) < Q.plant.value || (glide[i] && high[s][i] <= high[o][i]);
    on[s] = fine.soles.map((_, i) => touch(i, 'heel') || touch(i, 'toe'));
    slip[s] = Array.from({ length: pairs }, (_, i) => {
      const g = (i + 1) % m, a = fine.soles[i][s], b = fine.soles[g][s]; if (!a || !b || !stands[i] || !stands[g]) return null;
      let best: number | null = null; for (const k of ['heel', 'toe'] as const) if (touch(i, k) && touch(g, k)) { const d = b[k][0] - a[k][0] + advance(p, i); if (best === null || Math.abs(d) < Math.abs(best)) best = d; }
      return best;
    });
  }
  return { high, on, slip };
}

/** true가 이어진 구간 [시작, 길이]. 도는 동작은 이음매를 넘겨 잇는다. */
export function runs(v: boolean[], loop: boolean): Array<[number, number]> {
  const m = v.length, out: Array<[number, number]> = []; if (loop && v.every(Boolean)) return [[0, m]];
  for (let i = 0; i < m; i++) { if (!v[i] || (loop ? v[(i - 1 + m) % m] : i > 0 && v[i - 1])) continue; let k = 1; while (k < m && (loop || i + k < m) && v[(i + k) % m]) k++; out.push([i, k]); }
  return out;
}
export const isRun = (cx: CheckContext, clip: RigClip): boolean => (clip.speed ?? 0) / cx.leg > Q.runSplit.value;

/** 값의 h번째 떨림의 크기와 때 (도). */
function wave(v: number[], h: number): { size: number; at: number } { let c = 0, s = 0; v.forEach((x, i) => { const a = 2 * Math.PI * h * i / v.length; c += x * Math.cos(a); s += x * Math.sin(a); }); return { size: 2 * Math.hypot(c, s) / v.length, at: Math.atan2(s, c) / D }; }
const wrap = (d: number): number => { let v = d % 360; if (v > 180) v -= 360; if (v <= -180) v += 360; return v; };

export function checkGait(cx: CheckContext, p: Probe, out: Lines): void {
  const { clip, fine, H } = p, c = contacts(cx, p), m = fine.soles.length, sec = (i: number): string => `${Math.round((i % m) / fine.sub)}프레임`, moving = !!clip.speed && clip.loop, run = moving && isRun(cx, clip), measured = SIDES.some(s => c.slip[s].some(v => v !== null));
  if (!moving) { standSlide(p, c, out, H, measured, cx); return; }
  // 사1: 걷는 동안 두 발이 함께 뜬 시간.
  if (!run) { const air = runs(c.high.R.map((v, i) => Math.min(v, c.high.L[i]) >= Q.touch.value), true).reduce((a, b) => (b[1] > a[1] ? b : a), [0, 0]), t = air[1] / fine.rate; out.put('사1', t <= L.flight.value + 1e-9, 'warn', t, `두 발이 함께 뜬 가장 긴 시간 ${t.toFixed(2)}초`, ['flight'], t > L.flight.value ? `${sec(air[0])}부터` : ''); }
  // 사3: 빈 팔이 같은 쪽 다리와 엇갈리는지.
  const free = SIDES.filter(s => !cx.rig.weapons?.some(w => w.hand === s) && fine.turns[0][`arm_${s}_up`] !== undefined), series = (b: string): number[] => { const v = fine.turns.map(t => t[b] ?? 0); for (let i = 1; i < v.length; i++) v[i] = v[i - 1] + wrap(v[i] - v[i - 1]); return v; };
  if (!free.length) out.note('사3', '재지 않음: 두 손에 무기를 들어 팔을 흔들지 않음');
  else {
    const legs = Object.fromEntries(SIDES.map(s => [s, series(`leg_${s}_up`)])) as Record<Side, number[]>, h = [1, 2, 3, 4].reduce((a, b) => (wave(legs.R, b).size + wave(legs.L, b).size > wave(legs.R, a).size + wave(legs.L, a).size ? b : a));
    const seen = free.map(s => { const v = series(`arm_${s}_up`), a = wave(v, h), twice = wave(v, h * 2), l = wave(legs[s], h); return { s, size: a.size, slow: twice.size > a.size, diff: Math.abs(wrap(a.at - l.at)) }; }), judged = seen.filter(q => q.size >= Q.armSwing.value && !q.slow);
    if (!judged.length) out.note('사3', seen.some(q => q.slow && q.size >= Q.armSwing.value) ? '재지 않음: 팔이 다리보다 두 배 자주 흔들리는 느린 걸음' : '재지 못함: 빈 팔이 거의 흔들리지 않음');
    else { const w = judged.reduce((a, b) => (b.diff < a.diff ? b : a)); out.put('사3', w.diff >= L.armPhase.value, 'warn', w.diff, `${w.s === 'R' ? '오른쪽' : '왼쪽'} 팔과 다리의 박자 차이 ${w.diff.toFixed(0)}도 (0도면 함께 나감)`, ['armPhase'], w.diff < L.armPhase.value ? `arm_${w.s}_up` : ''); }
  }
  // 사4: 몸이 나아가는 빠르기와 디딘 발이 뒤로 가는 빠르기의 비.
  if (!measured) out.put('사4', false, 'error', 1, '나아가는 동작인데 발이 바닥을 한 번도 딛지 않음 (디딘 발이 없어 잴 수 없음)', []);
  else {
    let fast = 0, slow = 0, fastAt = '', slowAt = '';
    for (const s of SIDES) {
      const list = runs(c.slip[s].map(v => v !== null), true).map(([i0, k]) => { let sum = 0, go = 0, lo = 0, hi = 0, up = 0, down = 0; for (let i = 0; i < k; i++) { const i1 = (i0 + i) % c.slip[s].length; sum += c.slip[s][i1]!; go += advance(p, i1); up = Math.max(up, sum - lo); down = Math.max(down, hi - sum); lo = Math.min(lo, sum); hi = Math.max(hi, sum); } return { i0, up, down, foot: go - sum }; });
      // 스치듯 잠깐 닿은 때의 작은 어긋남이 크게 보이지 않게, 그 발이 가장 길게 디딘 동안 움직인 거리로 나눈다.
      const full = Math.max(1e-6, ...list.map(q => q.foot)); for (const q of list) { if (q.up / full > fast) { fast = q.up / full; fastAt = `foot_${s} ${sec(q.i0)}부터`; } if (q.down / full > slow) { slow = q.down / full; slowAt = `foot_${s} ${sec(q.i0)}부터`; } }
    }
    const bad = fast > L.fastBad.value || slow > L.slowBad.value, warn = fast > L.fastWarn.value || slow > L.slowWarn.value, f = fast / L.fastBad.value >= slow / L.slowBad.value;
    out.put('사4', !bad && !warn, bad ? 'error' : 'warn', Math.max(fast, slow), `몸이 디딘 발보다 가장 많이 빠를 때 ${pct(fast)}, 느릴 때 ${pct(slow)}`, ['fastWarn', 'slowWarn', 'fastBad', 'slowBad'], bad || warn ? (f ? fastAt : slowAt) : '');
  }
  // 사7: 허벅지가 들린 각도 (아래를 0도로).
  let lift = -1e9, liftAt = ''; for (const s of SIDES) fine.joints.forEach((j, i) => { const a = j[`leg_${s}_up`], b = j[`leg_${s}_lo`], v = Math.atan2(b[0] - a[0], b[1] - a[1]) / D; if (v > lift) { lift = v; liftAt = `leg_${s} ${sec(i)}`; } });
  const key = run ? 'thighRun' : 'thighWalk'; out.put('사7', lift <= L[key].value, 'warn', Math.max(0, lift), `허벅지가 가장 높이 들린 각도 ${lift.toFixed(0)}도, ${run ? '달리기' : '걷기'}`, [key], lift > L[key].value ? liftAt : '');
  // 두 발목이 벌어진 거리. 3/4 옆모습에서는 두 다리가 옆으로 벌어져 그려지므로 저마다의 고관절에서 잰다.
  const x = (s: Side, i: number): number => fine.joints[i][`foot_${s}`][0] - fine.joints[i][`leg_${s}_up`][0], gap = fine.joints.map((_, i) => x('R', i) - x('L', i)), mid = gap.reduce((a, b) => a + b, 0) / m;
  if (!run) {
    // 사9: 한 발로 지날 때 몸이 가장 높은지.
    const y = fine.joints.map(j => -j.hip[1]), move = Math.max(...y) - Math.min(...y), pass: number[] = [], reach: number[] = [];
    for (let i = 0; i < m; i++) { const a = gap[i] - mid, b = gap[(i + 1) % m] - mid, z = gap[(i - 1 + m) % m] - mid; if (a * b <= 0 && a !== b) pass.push(y[i]); if (Math.abs(a) >= Math.abs(b) && Math.abs(a) > Math.abs(z)) reach.push(y[i]); }
    const avg = (v: number[]): number => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
    if (move < cx.leg * L.bob.value || !pass.length || !reach.length) out.note('사9', `판정하지 않음: 몸 높이가 다리 길이의 ${pct(move / cx.leg)}만 변함`);
    else { const d = (avg(pass) - avg(reach)) / cx.leg; out.put('사9', d >= 0, 'warn', d, `한 발로 지날 때 두 발을 벌렸을 때보다 다리 길이의 ${pct(Math.abs(d))} ${d >= 0 ? '높음' : '낮음'}`, [], d < 0 ? 'hip' : ''); }
  }
  // 사10: 두 발의 걸음 폭과 뜬 시간. 걸음 폭은 디딘 자리에서 다음 발이 디딘 자리까지의 거리다. 3/4 옆모습이라 저마다의 고관절에서 잰다. 발끝으로 구르는 동안 발목이 앞으로 가므로 가운뎃값을 쓴다.
  const total = clip.speed! * clip.frames / clip.fps, longest = Math.max(0, ...SIDES.flatMap(s => runs(c.on[s], true).map(q => q[1]))), spots = SIDES.flatMap(s => runs(c.on[s], true).filter(q => q[1] < m && q[1] >= longest / 2).map(([i0, k]) => { const v = Array.from({ length: k }, (_, i) => fine.joints[(i0 + i) % m][`foot_${s}`][0] - cx.player.bonePoint(`leg_${s}_up`, cx.player.restWorld)[0] + (i0 + i) / m * total).sort((a, b) => a - b), t = i0 + k / 2, w = t >= m ? 1 : 0; return { s, t: t - w * m, x: v[k >> 1] - w * total, k }; })).sort((a, b) => a.t - b.t);
  const count = (s: Side): number => spots.filter(q => q.s === s).length, turns = spots.every((q, i) => q.s !== spots[(i + 1) % spots.length].s);
  if (!count('R') || !turns) { out.note('사10', '재지 못함: 두 발이 번갈아 디디는 것이 또렷하지 않음'); return; }
  const step = SIDES.map(s => { const mine = spots.map((q, i) => ({ q, n: spots[(i + 1) % spots.length], last: i === spots.length - 1 })).filter(e => e.q.s === s); return { len: mine.reduce((a, e) => a + e.n.x + (e.last ? total : 0) - e.q.x, 0) / mine.length, air: (m - c.on[s].filter(Boolean).length) / count(s) / fine.rate }; });
  const diff = (a: number, b: number): number => Math.abs(a - b) / Math.max(1e-6, (Math.abs(a) + Math.abs(b)) / 2), a = diff(step[0].len, step[1].len), b = diff(step[0].air, step[1].air), v = Math.max(a, b);
  out.put('사10', v <= L.uneven.value, 'warn', v, `걸음 폭 차이 ${pct(a)}, 뜬 시간 차이 ${pct(b)}`, ['uneven'], v > L.uneven.value ? (b >= a ? step[0].air > step[1].air : step[0].len > step[1].len) ? 'foot_R' : 'foot_L' : '');
}

/** 사13: 걷지 않는 동작에서 디딘 발이 미끄러지는지. */
function standSlide(p: Probe, c: Contact, out: Lines, H: number, measured: boolean, cx: CheckContext): void {
  const { fine, clip } = p, m = fine.soles.length;
  if (!measured) { out.note('사13', p.fine.joints.some((j, i) => Math.abs(normDeg(fine.turns[i].hip ?? 0)) < Q.standLean.value && j.hip[1] < cx.player.bonePoint('hip', cx.player.restWorld)[1] * Q.standHip.value) ? '재지 못함: 발이 바닥에 닿지 않는 동작' : '재지 못함: 몸이 눕거나 크게 기운 동작'); return; }
  let speed = 0, speedAt = '', total = 0, totalAt = '';
  for (const s of SIDES) for (const [i0, k] of runs(c.slip[s].map(v => v !== null), clip.loop)) {
    let lo = 0, hi = 0, sum = 0; const w = c.slip[s], win: number[] = [];
    for (let i = 0; i < k; i++) {
      const at = (i0 + i) % w.length; sum += w[at]!; lo = Math.min(lo, sum); hi = Math.max(hi, sum); if (hi - lo > total) { total = hi - lo; totalAt = `foot_${s} ${Math.round(at / fine.sub)}프레임`; }
      // 빠르기는 이어진 두 프레임에서 디딘 발만 본다 (Kimodo가 세는 법). 그보다 짧게 스친 것은 밀려난 거리로만 센다.
      win.push(w[at]!); if (win.length > fine.sub) win.shift(); if (win.length === fine.sub) { const v = Math.abs(win.reduce((a, b) => a + b, 0)) / win.length * fine.rate; if (v > speed) { speed = v; speedAt = `foot_${s} ${Math.round((at % m) / fine.sub)}프레임`; } }
    }
  }
  const ok = speed / H <= L.slideSpeed.value && total / H <= L.slideTotal.value;
  out.put('사13', ok, 'warn', speed / H, `디딘 발이 가장 빠를 때 초당 키의 ${pct(speed / H)}, 한 번 디디는 동안 키의 ${pct(total / H, 2)} 밀려남`, ['slideSpeed', 'slideTotal'], ok ? '' : speed / H > L.slideSpeed.value ? speedAt : totalAt);
}

/** 사5: 디뎠다고 적힌 발이 바닥에 붙어 있는지. 사6: 바닥을 뚫지 않는지. */
export function checkGround(cx: CheckContext, p: Probe, out: Lines): void {
  const { clip, fine } = p, c = contacts(cx, p), sub = fine.sub, walk = !!clip.speed && clip.loop && !isRun(cx, clip);
  let gap = 0, at = '', any = false;
  for (const s of SIDES) for (const [a, b] of clip.plant?.[s] ?? []) for (let i = a * sub; i <= b * sub && i < c.high[s].length; i++) { any = true; if (c.high[s][i] > gap) { gap = c.high[s][i]; at = `foot_${s} ${Math.round(i / sub)}프레임`; } }
  // 걷는 동안에는 적힌 것과 상관없이 두 발 가운데 낮은 발이 디딘 발이다.
  if (walk) { any = true; const low = c.high.R.map((v, i) => Math.min(v, c.high.L[i])), h = [...low].sort((x, y) => x - y)[Math.floor(low.length * 0.75)]; if (h > gap) { gap = h; at = '걷는 동안 내내'; } }
  if (any) out.put('사5', gap <= L.soleGap.value, 'warn', gap, `디딘 발바닥이 바닥에서 가장 많이 뜬 높이 키의 ${pct(gap, 2)}`, ['soleGap'], gap > L.soleGap.value ? at : ''); else out.note('사5', clip.plant ? '디딘 때가 없는 동작' : '재지 못함: 디딘 때가 적혀 있지 않음');
  // 서고 걷고 달리는 동작은 발을 엄하게, 그 밖에는 임시 기준으로.
  const L6 = p.frames.low, worst = (k: 'foot' | 'body' | 'arm' | 'soft'): { v: number; at: string } => L6.reduce((m, q, f) => (q[k].d > m.v ? { v: q[k].d, at: `${q[k].part} ${f}프레임` } : m), { v: 0, at: '' });
  const calm = clip.loop, foot = worst('foot'), body = [worst('body'), worst('arm')].reduce((x, y) => (y.v > x.v ? y : x)), soft = worst('soft'), footLimit = calm ? L.soleSink.value : L.floor.value;
  const bad = foot.v > footLimit ? foot : body.v > L.floor.value ? body : soft.v > L.floorSoft.value ? soft : null;
  out.put('사6', !bad, 'warn', Math.max(foot.v, body.v), `발은 가장 깊이 키의 ${pct(foot.v, 2)}, 몸과 무기는 ${pct(body.v)}, 천과 머리카락은 ${pct(soft.v)}`, calm ? ['soleSink', 'floor', 'floorSoft'] : ['floor', 'floorSoft'], bad?.at ?? '');
}
