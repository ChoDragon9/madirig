// 바5, 사2, 사8, 사11, 사12, 사14, 사15, 사16, 아5, 아6: "나중"이던 걷기와 점프 검사. 파일 입출력 없음.
import { normDeg } from '../player/rig.js';
import type { RigClip } from '../player/clip.js';
import { contacts, isRun, runs } from './check-gait.js';
import { SIDES, Side } from './format.js';
import { jointTrack } from './human.js';
import { Lines, pct } from './lines.js';
import type { CheckContext, Probe } from './probe.js';
import { MOTION_LIMITS as L, MOTION_MEASURES as Q } from './rules.js';

const D = Math.PI / 180, G = 9.8;
const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);

/** 걷기인지 달리기인지. 이름이나 제목에 적힌 것이 먼저고, 없으면 빠르기로 가른다. 너무 빠른 걷기와 뜨지 않는 달리기를 잡으려면 적힌 말을 믿어야 한다. */
export function gaitOf(cx: CheckContext, clip: RigClip): 'walk' | 'run' | null {
  if (!clip.loop || !clip.speed) return null;
  const says = `${clip.name} ${clip.title ?? ''}`, walk = /걷|걸음|walk/i.test(says), run = /달리|(^|[\s_-])run/i.test(says);
  return walk !== run ? (walk ? 'walk' : 'run') : isRun(cx, clip) ? 'run' : 'walk';
}

export function checkGaitLater(cx: CheckContext, p: Probe, out: Lines): void {
  const angles = jointTrack(cx.dirs, p.fine.turns), c = contacts(cx, p), kind = gaitOf(cx, p.clip), frame = (i: number): string => `${Math.floor(i / p.fine.sub)}프레임`;
  // 발이 바닥에 닿은 때. 걸음은 디딘 높이로 가린다: 뜬 높이로 가리면 발을 떼고 내리는 순간까지 닿은 것으로 세어 달리기의 몫이 5~8% 부푼다.
  const under = (t: number): Record<Side, boolean[]> => Object.fromEntries(SIDES.map(s => [s, c.high[s].map(v => v < t)])) as Record<Side, boolean[]>;

  // 바5: 무릎을 거의 편 동안의 발목. 무릎이 더 굽으면 바1의 한계만 쓴다. 두 한계는 무릎 20도에서 뚝 바뀐다.
  let worst = { over: -1e9, deg: 0, on: false, where: '' };
  angles.forEach((a, i) => { for (const s of SIDES) { const k = a[`knee_${s}`], v = a[`ankle_${s}`]; if (k === undefined || v === undefined || Math.abs(k) >= Q.straightKnee.value) continue; const on = c.on[s][i], over = v - L[on ? 'ankleStraightLoaded' : 'ankleStraightUp'].value; if (over > worst.over) worst = { over, deg: v, on, where: `foot_${s} ${frame(i)}` }; } });
  if (worst.where) out.put('바5', worst.over <= 0.05, 'info', Math.max(0, worst.deg), worst.deg > 0 ? `무릎을 편 채 ${worst.on ? '디딘' : '뗀'} 발의 발목이 발등 쪽으로 ${worst.deg.toFixed(0)}도 굽음` : '무릎을 편 동안 발목이 발등 쪽으로 굽지 않음', [worst.on ? 'ankleStraightLoaded' : 'ankleStraightUp'], worst.over > 0.05 ? worst.where : '');
  else out.note('바5', '재지 않음: 무릎을 편 때가 없음');

  if (kind) checkCycle(cx, p, out, kind, under(Q.plant.value), angles);
  if (!p.clip.speed) checkJump(cx, p, out, under(Q.touch.value), angles);
}

/** 되풀이하는 걷기와 달리기: 사2, 사8, 사11, 사12, 사14, 사15, 사16. */
function checkCycle(cx: CheckContext, p: Probe, out: Lines, kind: 'walk' | 'run', down: Record<Side, boolean[]>, angles: ReturnType<typeof jointTrack>): void {
  const { clip, fine } = p, m = fine.joints.length;
  // 사2: 프레임 사이까지 이어서 잰 자세로 센다. 그래도 발이 언제 닿았는지는 한 장까지 틀릴 수 있어, 기준을 한 장 안쪽으로 넘으면 말하지 않는다 (임시).
  if (kind === 'run') {
    const share = SIDES.map(s => down[s].filter(Boolean).length / m), v = Math.max(...share), s = SIDES[share.indexOf(v)];
    if (!Math.min(...share)) out.note('사2', '재지 않음: 땅에 닿지 않는 발이 있음'); // 발을 딛지 않는 것은 사4가 잡는다.
    else if (v > L.duty.value + 1e-9 && v <= L.duty.value + 1 / clip.frames + 1e-9) out.note('사2', `판정하지 않음: 한 발이 땅에 닿아 있는 시간 ${pct(v, 0)}가 기준 ${pct(L.duty.value, 0)}와 한 장 안쪽으로 가까움`, v);
    else out.put('사2', v <= L.duty.value + 1e-9, 'info', v, `달리는 동안 한 발이 땅에 닿아 있는 시간 ${pct(v, 0)}${v > L.duty.value ? '. 두 발이 뜨는 때가 거의 없음' : ''}`, ['duty'], v > L.duty.value ? `foot_${s}` : '');
  } else {
    // 사8: 디딘 동안 가장 펴진 순간의 무릎. 두 다리 가운데 더 굽은 쪽을 적는다.
    let bent = { deg: -1e9, where: '' };
    for (const s of SIDES) { let low = { deg: 1e9, i: 0 }; angles.forEach((a, i) => { const k = a[`knee_${s}`]; if (down[s][i] && k !== undefined && k < low.deg) low = { deg: k, i }; }); if (low.deg < 1e9 && low.deg > bent.deg) bent = { deg: low.deg, where: `knee_${s} ${Math.floor(low.i / fine.sub)}프레임` }; }
    if (!bent.where) out.note('사8', '재지 않음: 디딘 발이 없음');
    else out.put('사8', bent.deg <= L.stanceKnee.value, 'info', Math.max(0, bent.deg), `디딘 다리가 가장 펴진 순간에도 무릎이 ${Math.max(0, bent.deg).toFixed(0)}도 굽음`, ['stanceKnee'], bent.deg > L.stanceKnee.value ? bent.where : '');
    // 사11: 키가 몇 m인지 모르면 짐작하지 않는다. 다리 길이는 바닥에서 고관절까지.
    if (!cx.heightM) out.note('사11', '판정하지 않음: 캐릭터의 키를 모름. setup.json의 heightM에 키(m)를 적으면 잴 수 있음');
    else {
      const per = cx.heightM / p.H, leg = mean(SIDES.map(s => cx.ground[s] - cx.player.bonePoint(`leg_${s}_up`, cx.player.restWorld)[1])) * per, v = clip.speed! * per, fr = v * v / (G * leg);
      out.put('사11', fr <= L.froude.value, 'info', fr, `다리 ${leg.toFixed(2)}m로 초당 ${v.toFixed(2)}m 걸음, 프루드 수 ${fr.toFixed(2)}${fr > L.froudeBig.value ? '. 크게 넘음: 달려야 할 빠르기' : fr > L.froude.value ? '. 사람이면 달리기 시작하는 빠르기' : ''}`, fr > L.froudeBig.value ? ['froude', 'froudeBig'] : ['froude'], fr > L.froude.value ? 'speed' : '');
    }
  }
  if (kind === 'walk') {
    // 사14: 보폭 자체가 다리 길이에 견줘 가능한 범위인지. 좌우 차이(사10)와 빠르기(사11)는 따로 본다.
    const stride = clip.speed! * clip.frames / clip.fps / cx.leg;
    out.put('사14', stride <= L.strideWalk.value, 'info', stride, `걷기 한 바퀴에 다리 길이의 ${stride.toFixed(2)}배 나아감 (한 걸음 약 ${(stride / 2).toFixed(2)}배)`, ['strideWalk'], stride > L.strideWalk.value ? 'speed' : '');
    // 사15: 골반이 높아지는 때(사9)가 아니라 오르내리는 폭 자체.
    if (!fine.joints[0].hip) out.note('사15', '재지 못함: 골반 자리가 없음');
    else { const y = fine.joints.map(j => j.hip[1]), bob = (Math.max(...y) - Math.min(...y)) / cx.leg; out.put('사15', bob <= L.pelvisBob.value, 'info', bob, `골반 높이가 다리 길이의 ${pct(bob)} 오르내림`, ['pelvisBob'], bob > L.pelvisBob.value ? 'hip' : ''); }
    // 사16: 빈 팔의 엇갈림(사3)이 아니라 흔들림 폭. 무기 든 팔은 자세 연출이라 보지 않는다.
    const free = SIDES.filter(side => !cx.rig.weapons?.some(w => w.hand === side) && fine.turns[0][`arm_${side}_up`] !== undefined);
    if (!free.length) out.note('사16', '재지 않음: 두 손에 무기를 들어 빈 팔이 없음');
    else {
      const swing = free.map(side => { const v = fine.turns.map(t => t[`arm_${side}_up`] ?? 0); for (let i = 1; i < v.length; i++) v[i] = v[i - 1] + normDeg(v[i] - v[i - 1]); return { side, deg: Math.max(...v) - Math.min(...v) }; }).reduce((a, b) => b.deg > a.deg ? b : a);
      out.put('사16', swing.deg <= L.armSwingWalk.value, 'info', swing.deg, `${swing.side === 'R' ? '오른쪽' : '왼쪽'} 빈 팔이 ${swing.deg.toFixed(0)}도 흔들림`, ['armSwingWalk'], swing.deg > L.armSwingWalk.value ? `arm_${swing.side}_up` : '');
    }
  }
  // 사12: 골반에서 목 밑까지 이은 선이 기본 자세보다 앞으로 기운 각도의 평균과, 화면 기준 머리 각도의 폭. 목 관절의 각도가 아니다.
  const tilt = (a: [number, number], b: [number, number]): number => Math.atan2(b[0] - a[0], a[1] - b[1]) / D, at = (b: string): [number, number] => cx.player.bonePoint(b, cx.player.restWorld);
  if (!fine.joints[0].hip || !fine.joints[0].head) return;
  const rest = tilt(at('hip'), at('head')), lean = mean(fine.joints.map(j => normDeg(tilt(j.hip, j.head) - rest))), first = fine.turns[0].head ?? 0, head = fine.turns.map(t => normDeg((t.head ?? 0) - first)), swing = Math.max(...head) - Math.min(...head), key = kind === 'run' ? 'trunkRun' : 'trunkWalk';
  const far = lean > L[key].value, nod = swing > L.headSwing.value;
  out.put('사12', !far && !nod, 'info', far || !nod ? lean : swing, `몸통이 평균 ${Math.abs(lean).toFixed(0)}도 ${lean < 0 ? '뒤로' : '앞으로'} 기울고 머리가 ${swing.toFixed(0)}도 흔들림, ${kind === 'run' ? '달리기' : '걷기'}`, [key, 'headSwing'], [far ? 'chest' : '', nod ? 'head' : ''].filter(Boolean).join(', '));
}

/** 떠 있는 동안의 높이에서 오르다 멈추거나 내려왔다가 다시 오른 곳. 높이는 위가 +, 단위는 키. 없으면 null. */
export function riseAgain(h: number[], fps: number, noise: number = L.arcNoise.value, window: number = L.arcWindow.value): { at: number; up: number } | null {
  const w = Math.max(1, Math.round(window * fps)), n = h.length;
  // 내려왔다가 다시 오름.
  let top = h[0], low = h[0], lowAt = 0;
  for (let i = 1; i < n; i++) {
    if (h[i] > top && top - low < noise) { top = low = h[i]; lowAt = i; continue; }
    if (h[i] < low) { low = h[i]; lowAt = i; }
    if (top - low >= noise && h[i] - low >= noise) return { at: lowAt, up: Math.max(...h.slice(lowAt)) - low };
  }
  // 오르다 멈췄다가 다시 오름: 멈춘 동안보다 그 앞과 뒤에 같은 시간 동안 더 많이 오른다. 던져진 물체는 갈수록 느려지기만 해서 걸리지 않는다.
  for (let i = 1; i + w < n; i++) {
    const still = h[i + w] - h[i]; if (Math.abs(still) >= noise || h[i] - h[Math.max(0, i - w)] < Math.max(0, still) + noise) continue;
    for (let k = i + w; k + 1 < n; k++) if (h[Math.min(n - 1, k + w)] - h[k] >= Math.max(0, still) + noise) return { at: i, up: Math.max(...h.slice(i + w)) - h[i + w] };
  }
  return null;
}

/** 포물선을 맞춰 아래로 당기는 빠르기를 구한다 (높이의 단위/초²). 점이 넷보다 적으면 null. */
export function pullOf(h: number[], fps: number): number | null {
  const n = h.length; if (n < 4) return null;
  // 가운데를 0으로 놓은 이차식의 최소제곱: t와 t³의 합이 0이라 t²의 계수만 따로 풀린다.
  const t = h.map((_, i) => (i - (n - 1) / 2) / fps), s2 = mean(t.map(v => v * v)), q = t.map(v => v * v - s2), hm = mean(h);
  return -2 * h.reduce((a, v, i) => a + (v - hm) * q[i], 0) / q.reduce((a, v) => a + v * v, 0);
}

/** 제자리나 한 번짜리 동작에서 몸이 뜬 때: 아5, 아6. 뜬 때가 없으면 줄을 남기지 않는다. */
function checkJump(cx: CheckContext, p: Probe, out: Lines, down: Record<Side, boolean[]>, angles: ReturnType<typeof jointTrack>): void {
  const { clip, fine, frames, H, n } = p, sub = fine.sub, air = runs(frames.touch.map(t => t === null), clip.loop); if (!air.length) return;
  // 게임이 띄우는 동작이나 내내 떠 있는 동작은 바닥이 없어 점프 곡선이라고 할 수 없다.
  if (air.some(([, k]) => k === n)) { out.note('아5', '재지 않음: 바닥에 닿는 때가 없는 동작'); return; }
  // 던져진 물체의 규칙은 무게중심에만 맞다. 공중에서 다리를 접으면 골반은 다시 오를 수 있어서, 골반으로만 재면 알림에 그친다.
  const mass = cx.mass.length > 0, high = Array.from({ length: n }, (_, f) => -(mass ? frames.comY[f] : fine.joints[f * sub].hip[1]) / H), arcs = air.map(([f0, k]) => ({ f0, k, h: Array.from({ length: k }, (_, i) => high[(f0 + i) % n]) }));
  const again = arcs.map(a => ({ a, r: riseAgain(a.h, clip.fps) })).filter(q => q.r).sort((x, y) => y.r!.up - x.r!.up)[0], who = mass ? '무게중심' : '골반', move = (h: number[]): number => Math.max(...h) - Math.min(...h);
  if (again) out.put('아5', false, mass ? 'warn' : 'info', again.r!.up, `떠 있는 동안 ${who}이 오르다 멈추거나 내려온 뒤 다시 키의 ${pct(again.r!.up)} 오름`, ['arcNoise', 'arcWindow'], `${(again.a.f0 + again.r!.at) % n}프레임`);
  else if (arcs.every(a => move(a.h) < L.arcNoise.value)) out.note('아5', `재지 않음: 떠 있는 동안 높이가 거의 그대로임 (게임이 띄우는 동작이면 게임에서 봐야 함)`);
  else out.put('아5', true, mass ? 'warn' : 'info', 0, `떠 있는 동안 ${who}이 한 번 오르고 한 번 내려옴`, ['arcNoise', 'arcWindow']);
  // 중력은 숫자만 적는다. 잘 만든 게임 점프도 이 범위를 크게 벗어난다.
  const arc = arcs.reduce((a, b) => (b.k > a.k ? b : a)), g = again || move(arc.h) < L.arcNoise.value ? null : pullOf(arc.h, clip.fps);
  if (g !== null) {
    if (!cx.heightM) out.note('아5', '점프 중력은 판정하지 않음: 캐릭터의 키를 모름. setup.json의 heightM에 키(m)를 적으면 잴 수 있음');
    else { const v = g * cx.heightM, off = v < L.gravityLow.value || v > L.gravityHigh.value; out.note('아5', `점프 곡선의 중력 ${v.toFixed(1)}m/s². 참고 범위 ${L.gravityLow.value}~${L.gravityHigh.value}m/s² ${off ? '밖' : '안'} (합격과 상관없음)`, v, false, `${arc.f0}프레임부터`); }
  }
  checkLanding(cx, p, out, down, angles, arcs.map(a => ({ f: a.f0 + a.k, from: Math.max(...a.h) - a.h[a.k - 1] })), high);
}

/** 아6: 두 발로 내려선 뒤 무릎이 가장 깊이 굽은 각도. lands는 다시 닿은 프레임과 거기까지 내려온 높이. */
function checkLanding(cx: CheckContext, p: Probe, out: Lines, down: Record<Side, boolean[]>, angles: ReturnType<typeof jointTrack>, lands: Array<{ f: number; from: number }>, high: number[]): void {
  const { clip, fine, H, n } = p, sub = fine.sub, m = fine.joints.length, at = (i: number): number => (clip.loop ? i % m : Math.min(m - 1, i)), skip: string[] = [];
  let best: { deg: number; first: number; sink: number; f: number } | null = null;
  for (const { f, from } of lands) {
    if (!clip.loop && f >= n) { skip.push('공중에서 끝남'); continue; }
    // 마지막 뜬 프레임에서 닿은 프레임까지 내려온 것도 넣는다.
    const fall = from + Math.max(0, high[(f - 1 + n) % n] - high[f % n]); if (fall < L.landDrop.value) { skip.push(`키의 ${pct(fall)} 높이라 견줄 자료가 없음`); continue; }
    const span = Math.round(L.landTogether.value * fine.rate), i0 = f * sub, near = (s: Side): boolean => Array.from({ length: span + 1 }, (_, k) => k).some(k => down[s][at(i0 + k)]);
    if (Math.abs(normDeg(fine.turns[at(i0)].hip ?? 0)) >= Q.standLean.value || !SIDES.some(s => down[s][at(i0)])) { skip.push('발로 내려서지 않음'); continue; }
    if (!SIDES.every(near)) { skip.push('한 발씩 내려옴'); continue; }
    // 다시 뛰기 전까지, 정한 시간 안에서 본다.
    let deg = 0, sink = 0; const hip = fine.joints[at(i0)].hip[1], knee = (i: number): number => Math.max(0, ...SIDES.map(s => angles[at(i)][`knee_${s}`] ?? 0));
    const last = clip.loop ? i0 + Math.round(L.landTime.value * fine.rate) : Math.min(m - 1, i0 + Math.round(L.landTime.value * fine.rate));
    for (let i = i0; i <= last && (i - i0 <= span || SIDES.some(s => down[s][at(i)])); i++) { deg = Math.max(deg, knee(i)); sink = Math.max(sink, fine.joints[at(i)].hip[1] - hip); }
    if (!best || deg < best.deg) best = { deg, first: knee(i0), sink: sink / H, f: f % n };
  }
  if (!best) { out.note('아6', `재지 않음: ${[...new Set(skip)].join(', ')}`); return; }
  out.put('아6', best.deg >= L.landKnee.value, 'info', best.deg, `착지한 뒤 무릎이 가장 깊이 ${best.deg.toFixed(0)}도 굽음 (닿는 순간 ${best.first.toFixed(0)}도, 골반은 키의 ${pct(best.sink)} 내려감)`, ['landKnee'], best.deg < L.landKnee.value ? `${best.f}프레임부터` : '');
}
