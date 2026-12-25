// 천1~천12: 천과 머리카락. 게임 재생기의 흔들림 계산을 그대로 다시 돌려 잰다 (그림은 그리지 않아 가볍다). 파일 입출력 없음.
import { apply, Mat, mul, normDeg, Rig, RigBody, RigBone, RigSpring } from '../player/rig.js';
import type { RigClip } from '../player/clip.js';
import type { Actor, Character } from '../player/actor.js';
import type { Lines } from './lines.js';
import { CheckContext, JOINTS, Probe } from './probe.js';
import { CLOTH_LIMITS as L, CLOTH_MEASURES as Q } from './rules-cloth.js';
import { MOTION_MEASURES } from './rules.js';

type P2 = [number, number];
type World = Mat[];
const dist = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const few = (v: string[], n = 3): string => (v.length > n ? `${v.slice(0, n).join(', ')} 외 ${v.length - n}건` : v.join(', '));

// ---------------------------------------------------------------- 천11: 구조

/** 흔들리는 뼈 줄의 잘못들. 뼈가 돌고 도는 리그도 끝까지 본다. 한 뼈에서 여러 줄이 갈라져 나오는 것은 잘못이 아니다. */
export function springFaults(rig: Pick<Rig, 'bones' | 'springs'>): string[] {
  const out: string[] = [], by = new Map(rig.bones.map(b => [b.name, b])), owner = new Map<string, string>();
  for (const s of rig.springs ?? []) {
    if (!s.bones?.length) { out.push(`${s.name}에 뼈가 없음`); continue; }
    const mine = new Set<string>();
    s.bones.forEach((n, k) => {
      const b = by.get(n);
      if (mine.has(n)) { out.push(`${s.name}의 줄이 ${n}으로 되돌아옴`); return; }
      mine.add(n);
      if (owner.has(n)) out.push(`${n}을 ${owner.get(n)}과 ${s.name}이 함께 움직임`); else owner.set(n, s.name);
      if (!b) { out.push(`${s.name}의 뼈 ${n}이 없음`); return; }
      if (!(b.len > 0) || !Number.isFinite(b.len)) out.push(`${n}의 길이가 ${String(b.len)}`);
      // 부모를 따라 올라가며 앞 마디를 찾는다. 돌고 도는 뼈에서도 멈춘다.
      const seen = new Set<string>([n]), want = k > 0 ? s.bones[k - 1] : null; let q: string | null = b.parent, hit = want === null;
      while (q !== null) { if (seen.has(q)) { out.push(`${n}의 부모가 돌고 돎`); hit = true; break; } seen.add(q); if (q === want) { hit = true; break; } const up: RigBone | undefined = by.get(q); if (!up) { out.push(`${n}의 부모 ${q}가 없음`); hit = true; break; } q = up.parent; }
      if (!hit && by.has(want!)) out.push(`${n}이 앞 마디 ${want}에 이어져 있지 않음`);
    });
  }
  return [...new Set(out)];
}

// ---------------------------------------------------------------- 다시 돌리기

interface Strand { s: RigSpring; bones: number[]; parent: number; len: number }
/** 재생기가 실제로 흔드는 줄들. 재생기도 없는 뼈가 든 줄은 버린다. */
const strandsOf = (cx: CheckContext): Strand[] => (cx.rig.springs ?? []).filter(s => s.bones?.length && s.bones.every(b => cx.player.index.has(b))).map(s => {
  const bones = s.bones.map(b => cx.player.index.get(b)!), p = cx.rig.bones[bones[0]].parent;
  return { s, bones, parent: p === null ? -1 : cx.player.index.get(p)!, len: bones.reduce((q, i) => q + cx.rig.bones[i].len, 0) };
});
/** 그릴 파츠가 없는 같은 캐릭터. 뼈의 계산은 똑같고 정점은 계산하지 않는다. 동작 목록은 따로 둬서 원래 캐릭터를 건드리지 않는다. */
function bonesOnly(ch: Character, clips: RigClip[]): Character {
  return Object.assign(Object.create(Object.getPrototypeOf(ch) as object) as Character, ch, { parts: [], vertexCount: 0, faces: [], data: { ...ch.data, clips: Object.fromEntries(clips.map(c => [c.name, c])) } });
}
function begin(ch: Character, name: string): { a: Actor; seen: World[]; go: (dt: number, n: number) => void } {
  const a = ch.actor(); a.play(name, { fade: 0 });
  const seen = [a.worldMatrices()]; return { a, seen, go: (dt, n) => { for (let i = 0; i < n; i++) seen.push(a.update(dt).worldMatrices()); } };
}
/** 줄의 관절들: 붙은 자리, 마디마다의 시작, 맨 끝. */
const jointsOf = (cx: CheckContext, t: Strand, w: World): P2[] => [...t.bones.map(i => [w[i][4], w[i][5]] as P2), apply(w[t.bones[t.bones.length - 1]], cx.rig.bones[t.bones[t.bones.length - 1]].len, 0)];
const broken = (t: Strand, w: World): number => { let n = 0; for (const i of t.bones) for (const v of w[i]) if (!Number.isFinite(v)) n++; return n; };

// ---------------------------------------------------------------- 천2: 놓아두기

export interface Calm { spring: string; /** 주기마다 가장 큰 운동에너지 (도/초)². */ peaks: number[]; /** 끝없이 커지는지. */ blown: boolean; /** 마지막 주기에 남은 몫. 움직이지 않으면 0. */ left: number; /** 거의 멈출 때까지 걸린 시간. 지켜본 동안 멈추지 않으면 null. */ time: number | null; /** 지켜볼 시간이 모자랐거나 흔들 수 없어서 판정하지 못함. */ unknown?: string }
/** 몸을 기울이고 앞으로 민 뒤 가만히 세워, 흔들림이 주기마다 줄어드는지 본다. 동작과 상관없으므로 리그마다 한 번만 잰다. */
export function calmDown(cx: CheckContext, strands = strandsOf(cx)): Calm[] {
  const root = cx.rig.bones.find(b => b.parent === null)!.name, clip = (name: string, deg: number): RigClip => ({ name, fps: 30, frames: 1, loop: true, rot: { [root]: [deg] } });
  const a = bonesOnly(cx.character, [clip('tilt', 8), clip('still', 0)]).actor(), dt = 1 / 120;
  a.play('tilt', { fade: 0 }); for (let i = 0; i < 24; i++) { a.x += cx.H * a.scale * dt; a.update(dt); }
  a.play('still', { fade: 0 });
  const wait = (t: Strand): number => (t.bones.length + 5) / t.s.freq, end = Math.min(Q.clothCalmTime.value, Math.max(...strands.map(t => (Number.isFinite(wait(t)) ? wait(t) : 0)), 0.5)), n = Math.ceil(end / dt), e = strands.map(() => new Float64Array(n));
  for (let i = 0; i < n; i++) { a.update(dt); strands.forEach((t, k) => { let s = 0; for (const b of t.s.bones) s += a.swing(b).speed ** 2; e[k][i] = s; }); }
  return strands.map((t, k) => {
    const per = Math.max(1, Math.round(1 / t.s.freq / dt)), peaks: number[] = []; let blown = e[k].some(v => !Number.isFinite(v));
    for (let i = 0; i + per <= n && peaks.length < t.bones.length + 5; i += per) { let m = 0; for (let j = i; j < i + per; j++) m = Math.max(m, e[k][j]); peaks.push(m); }
    const calm = 0.25 /* 초당 0.5도 */, last = peaks[peaks.length - 1] ?? 0, before = peaks[peaks.length - 2] ?? 0;
    // 바로 앞 주기와도 견주고, 힘을 주고받기가 끝난 때부터의 평균과도 견준다. 들쭉날쭉한 떨림이 어쩌다 작아진 것을 줄었다고 하지 않게.
    const from = Math.max(0, Math.min(t.bones.length, peaks.length - 2)), start = peaks[from] ?? 0;
    let stop = -1; for (let i = n - 1; i >= 0 && e[k][i] <= calm; i--) stop = i;
    // 여러 마디가 힘을 주고받는 처음 몇 주기는 커질 수 있다. 한 번도 줄지 않고 끝까지 커지고, 계산법으로도 커질 수밖에 없는 것만 끝없이 커진다고 한다.
    if (peaks.length > 2 && peaks.every((v, i) => i === 0 || v > peaks[i - 1]) && growth(t.s) > 1) blown = true;
    const unknown = blown ? undefined : Math.max(...peaks, 0) <= calm ? '흔들리지 않음' : peaks.length < t.bones.length + 2 && stop < 0 ? '너무 느려 다 지켜보지 못함' : undefined;
    return { spring: t.s.name, peaks, blown, left: stop >= 0 ? 0 : before > 0 ? Math.max(/* 각도가 한 바퀴를 넘어 뒤섞이면 숫자가 어쩌다 작아지기도 한다. 계산법으로 줄 수 없는 것은 줄었다고 하지 않는다 */ growth(t.s) > 1 ? 1 : 0, last / before, start > 0 ? (last / start) ** (1 / (peaks.length - 1 - from)) : 0) : 0, time: stop >= 0 ? stop * dt : null, ...(unknown ? { unknown } : {}) };
  });
}
/** 재생기의 계산 간격은 길어야 1/120초다 (actor.ts). */
const STEP = 1 / 120;
/** 떨림 빠르기 × 간격이 이 계산법의 한계의 몇 배인지. 1을 넘으면 계산이 떨린다. */
export const stiffness = (s: Pick<RigSpring, 'freq' | 'damp'>): number => 2 * Math.PI * s.freq * STEP / (2 * (Math.sqrt(1 + s.damp ** 2) - s.damp));
/** 한 간격마다 흔들림이 몇 배가 되는지 (특성식 z² - (2 - 2ζa - a²)z + (1 - 2ζa) = 0의 가장 큰 근). */
export function growth(s: Pick<RigSpring, 'freq' | 'damp'>): number {
  const a = 2 * Math.PI * s.freq * STEP, b = 2 - 2 * s.damp * a - a * a, c = 1 - 2 * s.damp * a, d = b * b - 4 * c;
  return d < 0 ? Math.sqrt(c) : Math.max(Math.abs(b + Math.sqrt(d)), Math.abs(b - Math.sqrt(d))) / 2;
}
const calmOf = new WeakMap<CheckContext, Calm[]>();

// ---------------------------------------------------------------- 천9: 늦은 시간

/** b가 a보다 몇 장 늦게 움직이는지. 음수면 먼저 움직인다. 닮지 않았으면 null. 도는 동작은 되풀이하는 한 박자의 절반까지만 본다. */
export function lagOf(a: number[], b: number[], loop: boolean, most: number): number | null {
  const diff = (v: number[]): number[] => (loop ? v.map((x, i) => normDeg(v[(i + 1) % v.length] - x)) : v.slice(1).map((x, i) => normDeg(x - v[i])));
  const u = diff(a), v = diff(b), n = u.length; let half = Math.min(most, Math.floor(n / 2));
  // 한 바퀴에 여러 번 흔들리면, 반 박자가 넘는 늦음과 앞섬을 가를 수 없다.
  if (loop) { let top = 0, beat = 1; for (let h = 1; h <= Math.min(12, n / 4); h++) { let c = 0, s = 0; for (let i = 0; i < n; i++) { c += u[i] * Math.cos(2 * Math.PI * h * i / n); s += u[i] * Math.sin(2 * Math.PI * h * i / n); } const p = c * c + s * s; if (p > top) { top = p; beat = h; } } half = Math.min(half, Math.floor(n / beat / 2)); }
  const at = (j: number): number => { let s = 0, p = 0, q = 0; for (let i = 0; i < n; i++) { const k = loop ? ((i + j) % n + n) % n : i + j; if (k < 0 || k >= n) continue; s += u[i] * v[k]; p += u[i] ** 2; q += v[k] ** 2; } return p > 0 && q > 0 ? s / Math.sqrt(p * q) : 0; };
  let best = -2, lag = 0; for (let j = -half; j <= half; j++) { const c = at(j); if (c > best + 1e-9) { best = c; lag = j; } }
  if (best < Q.clothAlike.value) return null;
  // 뒤따라온 것으로도 거의 똑같이 설명되면 앞섰다고 하지 않는다.
  if (lag < 0) for (let j = 0; j <= half; j++) if (at(j) >= best - 0.03) return j;
  return lag;
}

// ---------------------------------------------------------------- 천8: 몸 모양

const bodyFaults = (cx: CheckContext, b: RigBody): string | null => (!cx.player.index.has(b.bone) ? `몸 모양의 뼈 ${String(b.bone)}가 없음` : ![...(b.from ?? [NaN]), ...(b.to ?? []), b.r].every(Number.isFinite) || !(b.r > 0) ? `${b.bone}의 몸 모양에 숫자가 아닌 값이 있음` : (b.springs ?? []).find(n => !cx.rig.springs?.some(s => s.name === n)) !== undefined ? `${b.bone}의 몸 모양이 막는 줄 ${few((b.springs ?? []).filter(n => !cx.rig.springs?.some(s => s.name === n)))}이 없음` : null);
/** 점이 몸 모양 안으로 들어간 깊이 (밖이면 음수). */
function depth(b: RigBody, m: Mat, p: P2): number {
  const a = apply(m, b.from[0], b.from[1]), c = b.to ? apply(m, b.to[0], b.to[1]) : a, dx = c[0] - a[0], dy = c[1] - a[1], l = dx * dx + dy * dy, t = l > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return b.r - Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}

// ---------------------------------------------------------------- 검사

const IDS = ['천1', '천2', '천3', '천4', '천5', '천6', '천7', '천8', '천9', '천10', '천12'] as const;

export function checkCloth(cx: CheckContext, p: Probe, out: Lines): void {
  const { rig, player } = cx, { clip } = p, px = MOTION_MEASURES.view.value / cx.H, fps = clip.fps;
  if (!rig.springs?.length) { for (const id of [...IDS, '천11'] as const) out.note(id, '재지 않음: 흔들리는 뼈가 없음'); return; }
  const faults = springFaults(rig); out.put('천11', !faults.length, 'error', faults.length, faults.length ? few(faults) : `흔들리는 줄 ${rig.springs.length}개가 끊기거나 겹치지 않음`, [], faults.length ? rig.springs.find(s => faults.some(f => f.includes(s.name)))?.name ?? '' : '');
  const strands = strandsOf(cx); if (!strands.length) { for (const id of IDS) out.note(id, '판정 못 함: 줄이 끊겨 있어 흔들리지 않음 (천11)'); return; }

  // 초당 60장으로 돌린다. 도는 동작은 처음과 끝이 맞을 때까지 돌리고, 마지막 한 바퀴를 잰다.
  const light = bonesOnly(cx.character, [clip]), T = clip.frames / fps, half = Math.max(1, Math.round(T * 30)), one = half * 2, dt = T / one, sixty = begin(light, clip.name), S = sixty.seen;
  const rel = (t: Strand, w: World): P2[] => { const j = jointsOf(cx, t, w); return j.slice(1).map(q => [q[0] - j[0][0], q[1] - j[0][1]]); };
  const gap = (a: World, b: World): { d: number; name: string } => { let d = 0, name = ''; for (const t of strands) { const x = rel(t, a), y = rel(t, b); x.forEach((q, i) => { const v = dist(q, y[i]) * px; if (v > d) { d = v; name = t.s.name; } }); } return { d, name }; };
  let laps = 1, seam = { d: 0, name: '' }; sixty.go(dt, one);
  if (clip.loop) do { sixty.go(dt, one); laps++; seam = gap(S[S.length - 1 - one], S[S.length - 1]); } while (seam.d > L.clothSeam.value && laps < Q.clothLaps.value);
  const from = S.length - 1 - one, run = S.slice(from), frame = (i: number): string => `${Math.round(i * dt * fps) % Math.max(1, clip.loop ? clip.frames : clip.frames + 1)}프레임`;

  // 천1: 숫자가 아닌 값, 계산법의 안정 한계.
  const bad = [...p.frames.world, ...S].reduce((n, w) => n + strands.reduce((m, t) => m + broken(t, w), 0), 0);
  if (bad) {
    const t = strands.find(q => S.some(w => broken(q, w)) || p.frames.world.some(w => broken(q, w)))!, i = S.findIndex(w => broken(t, w));
    out.put('천1', false, 'error', bad, `흔들림을 계산한 값에 숫자가 아닌 것이 ${bad}개`, ['clothFinite'], `${t.s.name}${i >= 0 ? ` ${frame(i)}` : ''}`);
    for (const id of IDS) if (id !== '천1') out.note(id, '판정 못 함: 흔들림 계산이 터짐 (천1)'); return;
  }
  const stiff = strands.map(t => ({ n: t.s.name, v: stiffness(t.s) })).reduce((a, b) => (b.v > a.v ? b : a));
  out.put('천1', stiff.v < L.clothStable.value, 'warn', stiff.v, `숫자가 아닌 값 없음. 되돌리는 힘이 계산법의 한계의 ${stiff.v.toFixed(2)}배`, ['clothStable'], stiff.v < L.clothStable.value ? '' : stiff.n);

  // 천2: 놓아두면 멈추는지.
  let calm = calmOf.get(cx); if (!calm) { calm = calmDown(cx, strands); calmOf.set(cx, calm); }
  const wild = calm.find(c => c.blown), judged = calm.filter(c => !c.unknown);
  if (wild) out.put('천2', false, 'error', wild.peaks.length, '놓아두어도 흔들림이 끝없이 커짐', [], wild.spring);
  else if (!judged.length) out.note('천2', `${calm.some(c => /모자|못함/.test(c.unknown!)) ? '재지 못함' : '재지 않음'}: ${calm[0].spring}이 ${calm[0].unknown}`);
  else {
    const w = judged.reduce((a, b) => (b.left > a.left ? b : a)), late = judged.reduce((a, b) => ((b.time ?? 1e9) > (a.time ?? 1e9) ? b : a)), ok = w.left < L.clothCalm.value, miss = calm.filter(c => c.unknown);
    out.put('천2', ok, 'warn', w.left, ok ? `놓아두면 흔들림이 줄어듦${late.time !== null ? `. ${late.time.toFixed(1)}초 뒤에 멈춤` : `. ${Math.round(w.left * 100)}%씩 남음`}${miss.length ? `. ${few(miss.map(c => `${c.spring}: ${c.unknown}`))}` : ''}` : `놓아둔 뒤 한 번 흔들릴 때마다 에너지가 ${Math.round(w.left * 100)}% 남아 멈추지 않음`, ['clothCalm'], ok ? '' : w.spring);
  }

  // 천3: 검사할 때와 똑같은 간격으로 한 번 더 돌려 견주고, 초당 30장으로 돌려 견준다.
  const again = begin(light, clip.name); if (clip.loop) for (let f = 0; f < p.n * 2; f++) again.a.update(1 / fps);
  let differ = 0, differAt = ''; for (let f = 0; f < p.n; f++) {
    if (f > 0) for (let k = 0; k < p.fine.sub; k++) again.a.update(1 / fps / p.fine.sub);
    const w = again.a.worldMatrices(); for (const t of strands) for (const i of t.bones) if (w[i].some((v, k) => v !== p.frames.world[f][i][k])) { const d = Math.max(dist([w[i][4], w[i][5]], [p.frames.world[f][i][4], p.frames.world[f][i][5]]), dist(apply(w[i], rig.bones[i].len, 0), apply(p.frames.world[f][i], rig.bones[i].len, 0))) * px; if (d >= differ) { differ = d; differAt = `${t.s.name} ${f}프레임`; } }
  }
  if (differAt) out.put('천3', false, 'error', differ, `같은 동작을 두 번 돌린 결과가 ${differ.toFixed(3)}px 다름`, ['clothSame'], differAt);
  else {
    const slow = begin(light, clip.name); slow.go(dt * 2, half * laps);
    let d = 0, at = ''; for (let i = from / 2; i < slow.seen.length; i++) for (const t of strands) { const x = jointsOf(cx, t, slow.seen[i]), y = jointsOf(cx, t, S[i * 2]); x.forEach((q, k) => { const v = dist(q, y[k]) * px; if (v > d) { d = v; at = `${t.s.name} ${frame(i * 2 - from)}`; } }); }
    out.put('천3', d <= L.clothRate.value, 'warn', d, `두 번 돌린 결과는 같음. 초당 30장과 60장의 차이는 가장 많이 ${d.toFixed(2)}px`, ['clothRate'], d > L.clothRate.value ? at : '');
  }

  // 천4: 되풀이하는 동작의 이음매.
  if (!clip.loop) out.note('천4', '재지 않음: 되풀이하지 않는 동작');
  else out.put('천4', seam.d <= L.clothSeam.value, 'warn', seam.d, `${laps}바퀴째의 처음과 끝이 ${seam.d.toFixed(2)}px 다름${seam.d > L.clothSeam.value ? '. 바퀴를 더 돌려도 맞지 않으니 멈추는 정도(damp)를 올려야 함' : ''}`, ['clothSeam'], seam.d > L.clothSeam.value ? seam.name : '');

  // 천5: 몸이 아직 움직이지 않은 첫 구간.
  const names = JOINTS.filter(j => player.index.has(j)).map(j => player.index.get(j)!), hold = [...new Set([...names, ...strands.map(t => t.parent).filter(i => i >= 0)])].map(i => [i, cx.rig.bones[i].len] as P2);
  let still = 0; if (!clip.speed) for (let i = 1; i <= one; i++) { const moved = hold.some(([b, l]) => dist(apply(S[i][b], l, 0), apply(S[0][b], l, 0)) * px > Q.clothStill.value || dist([S[i][b][4], S[i][b][5]], [S[0][b][4], S[0][b][5]]) * px > Q.clothStill.value) || (clip.path && Math.abs((clip.path[Math.min(clip.path.length - 1, Math.ceil(i * dt * fps - 1e-6))] ?? 0) - clip.path[0]) * px > Q.clothStill.value); if (moved) break; still = i; }
  if (still < 1) out.note('천5', '재지 않음: 시작하자마자 몸이 움직임');
  else { let d = 0, at = ''; for (let i = 1; i <= still; i++) { const g = gap(S[0], S[i]); if (g.d > d) { d = g.d; at = `${g.name} ${frame(i)}`; } } out.put('천5', d <= L.clothStart.value, 'warn', d, `몸이 멈춰 있는 처음 ${(still * dt).toFixed(2)}초 동안 천이 저절로 ${d.toFixed(2)}px 움직임`, ['clothStart'], d > L.clothStart.value ? at : ''); }

  // 천6: 붙은 자리를 부모 뼈에서 본 자리로 잰다. 거리만 재면 둘레를 돌아간 것을 놓친다. 천7: 마디의 길이.
  let off = 0, offAt = '', long = 1, longAt = ''; const local = (w: World, t: Strand): P2 => { const b = w[t.bones[0]]; if (t.parent < 0) return [b[4], b[5]]; const m = w[t.parent], x = b[4] - m[4], y = b[5] - m[5]; return [m[0] * x + m[1] * y, m[2] * x + m[3] * y]; };
  for (const t of strands) {
    const root = local(player.restWorld, t), rest = jointsOf(cx, t, player.restWorld);
    run.forEach((w, i) => {
      const d = dist(local(w, t), root) * px; if (d > off) { off = d; offAt = `${t.s.name} ${frame(i)}`; }
      const j = jointsOf(cx, t, w); for (let k = 1; k < j.length; k++) { const l0 = dist(rest[k], rest[k - 1]); if (l0 < 1e-6) continue; const v = dist(j[k], j[k - 1]) / l0; if (v > long) { long = v; longAt = `${t.s.bones[k - 1]} ${frame(i)}`; } }
    });
  }
  out.put('천6', off <= L.clothRoot.value, 'warn', off, `붙은 자리가 몸에서 가장 많이 ${off.toFixed(2)}px 벗어남`, ['clothRoot'], off > L.clothRoot.value ? offAt : '');
  out.put('천7', long <= L.clothStretch.value, 'warn', long, `마디가 가장 길 때 원래의 ${long.toFixed(2)}배`, ['clothStretch'], long > L.clothStretch.value ? longAt : '');
  if (long > L.clothStretchNote.value && long <= L.clothStretch.value) out.note('천7', `기준 안이지만 마디가 원래의 ${long.toFixed(3)}배로 늘어남`, long, false, longAt);
  const skin = widest(cx, p, strands); if (skin.v > L.clothStretchNote.value) out.note('천7', `꺾인 곳의 그림은 바깥쪽이 원래의 ${skin.v.toFixed(2)}배까지 늘어남. 넓은 천을 뼈로 굽히면 생기는 것이라 숫자만 적음`, skin.v, false, skin.at);

  // 천8: 막아 둔 몸 모양. 옆모습에서는 천이 몸과 겹쳐 그려지는 것이 보통이라, 정해 준 모양만 본다.
  const wrong = (rig.bodies ?? []).map(b => bodyFaults(cx, b)).filter((s): s is string => s !== null);
  if (!rig.bodies?.length) out.note('천8', '판정 못 함: 리그에 몸 모양(bodies)을 정해 두지 않음');
  else if (wrong.length) out.note('천8', `재지 못함: ${few(wrong)}`);
  else {
    let deep = 0, deepAt = '', used = 0; const mids = (t: Strand, w: World): P2[] => { const j = jointsOf(cx, t, w); return j.slice(1).flatMap((q, k) => [[(q[0] + j[k][0]) / 2, (q[1] + j[k][1]) / 2] as P2, q]); };
    for (const b of rig.bodies) for (const t of strands) { if (b.springs && !b.springs.includes(t.s.name)) continue; const i = player.index.get(b.bone)!, free = mids(t, player.restWorld).map(q => depth(b, [1, 0, 0, 1, 0, 0], q) <= 0); used += free.filter(Boolean).length;
      run.forEach((w, f) => { const m = mul(w[i], player.restInv[i]); mids(t, w).forEach((q, k) => { if (!free[k]) return; const d = depth(b, m, q) * px; if (d > deep) { deep = d; deepAt = `${t.s.name}이 ${b.bone}에 ${frame(f)}`; } }); }); }
    if (!used) out.note('천8', '판정 못 함: 기본 자세에서 이미 모두 겹쳐 있어 뚫었는지 가를 수 없음');
    else out.put('천8', deep <= L.clothInside.value, 'warn', deep, `정해 둔 몸 모양 안으로 가장 깊이 ${deep.toFixed(2)}px 들어감`, ['clothInside'], deep > L.clothInside.value ? deepAt : '');
  }

  // 천9: 뿌리에서 끝으로 가며 이웃한 마디끼리 늦은 시간을 재서 더한다.
  const per = 1 / dt / fps, most = Math.round(0.5 / dt), found: Array<{ n: string; lag: number }> = []; let why = '한 마디뿐이거나 거의 돌지 않음';
  for (const t of strands) {
    const turn = (i: number): number[] => run.slice(0, clip.loop ? one : undefined).map(w => Math.atan2(w[i][1], w[i][0]) * 180 / Math.PI), wide = (v: number[]): number => { let x = 0, lo = 0, hi = 0; for (let i = 1; i < v.length; i++) { x += normDeg(v[i] - v[i - 1]); lo = Math.min(lo, x); hi = Math.max(hi, x); } return hi - lo; };
    const line = [...(t.parent >= 0 && !t.s.hang && !t.s.push ? [t.parent] : []), ...t.bones].map(turn).filter(v => wide(v) >= Q.clothSwing.value); if (line.length < 2) continue;
    let sum = 0, ok = true; for (let k = 1; k < line.length && ok; k++) { const v = lagOf(line[k - 1], line[k], clip.loop, most); if (v === null) ok = false; else sum += v; }
    // 계산으로 흔들린 천은 원인보다 앞설 수 없다. 그런데도 앞서 보이면 몸이 도는 것이 아니라 바람이나 바닥이 민 것이다. 키를 손으로 적은 줄만 앞섰다고 한다.
    const keyed = t.s.bones.some(b => clip.rot[b]?.some(v => Math.abs(v - clip.rot[b][0]) > 0.01));
    if (!ok) why = '이웃한 마디의 움직임이 닮지 않아 늦은 시간을 정할 수 없음'; else if (sum < 0 && !keyed) why = '몸이 돌아서가 아니라 바람이나 바닥에 밀려 움직여 견줄 뿌리가 없음'; else found.push({ n: t.s.name, lag: sum / per });
  }
  if (!found.length) out.note('천9', `재지 않음: ${why}`);
  else {
    const w = found.reduce((a, b) => (b.lag < a.lag ? b : a)), ok = w.lag >= -L.clothLead.value;
    if (ok && w.lag < L.clothLead.value) out.note('천9', `판정 못 함: ${w.n}의 끝이 늦는 시간이 ${w.lag.toFixed(1)}프레임이라 뻣뻣한 것인지 가를 수 없음`, w.lag);
    else out.put('천9', ok, 'warn', w.lag, ok ? `끝이 뿌리보다 ${w.lag.toFixed(1)}프레임 늦게 움직임` : `끝이 뿌리보다 ${(-w.lag).toFixed(1)}프레임 먼저 움직임`, ['clothLead'], ok ? '' : w.n);
  }

  // 천10: 이 재생기에서는 줄의 모든 마디가 freq와 damp로 정해진 같은 빠르기로 떨린다. 합격을 가르지 않는다.
  const beat = strands.filter(t => t.s.damp < 1).map(t => { const s = 1 / t.s.freq / Math.sqrt(1 - t.s.damp ** 2), rod = 2 * Math.PI * Math.sqrt(2 * t.len / cx.H / 3 / MOTION_MEASURES.gravity.value); return { n: t.s.name, len: t.len, s, k: s / rod, rod }; });
  if (!beat.length) out.note('천10', '재지 않음: 흔들리지 않고 바로 멈추는 줄뿐임');
  else {
    const far = beat.reduce((a, b) => (Math.abs(Math.log(b.k)) > Math.abs(Math.log(a.k)) ? b : a)), miss = far.k > L.clothSlow.value || far.k < L.clothFast.value, odd = beat.flatMap(a => beat.filter(b => a.len > b.len * 1.05 && a.s < b.s * 0.95).map(b => `${a.n}이 더 짧은 ${b.n}보다 빠름`));
    out.note('천10', `${far.n}이 한 번 흔들리는 데 ${far.s.toFixed(2)}초로, 같은 길이 진자(${far.rod.toFixed(2)}초)의 ${far.k.toFixed(2)}배. 임시 범위 ${L.clothFast.value}~${L.clothSlow.value}배${miss ? '를 벗어남' : ' 안'}${odd.length ? `. ${few(odd)}` : ''}`, far.k, false, miss ? far.n : '');
  }

  // 천12: 한 장의 천을 나눠 드는 줄들의 앞뒤 순서.
  const pairs = sheetPairs(cx, strands); if (!pairs.length) { out.note('천12', '재지 않음: 한 장을 여러 줄로 나눠 흔드는 천이 없음'); return; }
  let turned = 0, first = ''; const side = (t: Strand, w: World, k: number): P2 => { const j = jointsOf(cx, t, w); return j[Math.min(k, j.length - 1)]; };
  run.slice(0, clip.loop ? one : undefined).forEach((w, i) => {
    if (i % 2) return; // 초당 30장이면 넉넉하다.
    if (pairs.some(([a, b]) => { const n = Math.min(a.bones.length, b.bones.length); for (let k = 1; k <= n; k++) { const p0 = side(a, player.restWorld, k), q0 = side(b, player.restWorld, k), p1 = side(a, w, k), q1 = side(b, w, k), h = a.parent; const m: Mat = h < 0 ? [1, 0, 0, 1, 0, 0] : mul(w[h], player.restInv[h]), dx = q0[0] - p0[0], dy = q0[1] - p0[1]; if ((q1[0] - p1[0]) * (m[0] * dx + m[2] * dy) + (q1[1] - p1[1]) * (m[1] * dx + m[3] * dy) < 0) { if (!first) first = `${a.s.name}과 ${b.s.name} ${frame(i)}`; return true; } } return false; })) turned++;
  });
  out.put('천12', !turned, 'ask', turned, turned ? `이웃한 줄의 앞뒤가 뒤집힌 장이 ${turned}장. 천이 꼬여 보이는지 봐 주세요` : '이웃한 줄의 앞뒤 순서가 그대로임', ['clothCross'], first);
}

/** 같은 파츠를 함께 움직이고 같은 뼈에 붙은 줄의 짝. 기본 자세에서 나란히 있는 것만. */
function sheetPairs(cx: CheckContext, strands: Strand[]): Array<[Strand, Strand]> {
  const parts = strands.map(t => new Set(cx.rig.parts.filter(p => p.weights.some(w => { for (let k = 0; k < w.length; k += 2) if (t.bones.includes(w[k]) && w[k + 1] > 0) return true; return false; })).map(p => p.name)));
  return strands.flatMap((a, i) => strands.slice(i + 1).flatMap((b, j) => (a.parent === b.parent && [...parts[i]].some(n => parts[i + 1 + j].has(n)) ? [[a, b] as [Strand, Strand]] : [])));
}
/** 흔들리는 파츠의 그림에서 가장 늘어난 삼각형의 변. */
function widest(cx: CheckContext, p: Probe, strands: Strand[]): { v: number; at: string } {
  let v = 1, at = ''; const mine = new Set(strands.flatMap(t => t.bones));
  for (const part of cx.rig.parts) {
    if (part.face || !cx.soft.has(part.name)) continue; const V = part.vertices, T = part.triangles, edges = new Map<number, [number, number, number]>(), n = V.length / 2;
    const soft = part.weights.map(w => w.some((b, k) => k % 2 === 0 && mine.has(b)));
    for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) { const a = Math.min(T[i + k], T[i + (k + 1) % 3]), b = Math.max(T[i + k], T[i + (k + 1) % 3]), l = Math.hypot(V[b * 2] - V[a * 2], V[b * 2 + 1] - V[a * 2 + 1]); if ((soft[a] || soft[b]) && l > cx.H * 0.005) edges.set(a * n + b, [a, b, l]); }
    p.frames.world.forEach((w, f) => { const s = cx.player.skin(part, w); for (const [a, b, l] of edges.values()) { const q = Math.hypot(s[b * 2] - s[a * 2], s[b * 2 + 1] - s[a * 2 + 1]) / l; if (q > v) { v = q; at = `${part.name} ${f}프레임`; } } });
  }
  return { v, at };
}
