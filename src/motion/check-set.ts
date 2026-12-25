// 동작 여러 개를 함께 봐야 보이는 것: 섞이는 동안의 자세(자4), 동작끼리의 바닥과 자리(자5), 내보낸 파일(마4). 파일 입출력 없음.
import { Raster } from '../core/raster.js';
import { RigPlayer, Rig, Pose, Mat, rigHeight } from '../player/rig.js';
import { RigClip, clipFrame } from '../player/clip.js';
import { Character, CharacterData } from '../player/actor.js';
import { SIDES } from './format.js';
import { jointAngles, jointLabel, turnsOf } from './human.js';
import { pct } from './lines.js';
import { CheckContext, triCross } from './probe.js';
import { MOTION_LIMITS as L, MOTION_MEASURES as Q } from './rules.js';
import { moveWith, solidAt } from './solid.js';

/** 프레임 f의 자세 (흔들리는 뼈는 빼고). 재생기와 따로 계산해서 견준다. */
export function poseAt(clip: RigClip, f: number): Pose {
  const [a, b, k] = clipFrame(clip, f), mix = (v: number[], turn: boolean): number => { let d = v[b] - v[a]; if (turn && Math.abs(d) > 180) d -= 360 * Math.round(d / 360); return v[a] + d * k; };
  return { rot: Object.fromEntries(Object.entries(clip.rot).map(([n, v]) => [n, mix(v, true)])), move: Object.fromEntries(Object.entries(clip.move ?? {}).map(([n, [x, y]]) => [n, [mix(x, false), mix(y, false)] as [number, number]])) };
}

/** 게임이 잇는 동작들: 도는 동작에서 다른 동작으로, 끝난 동작에서 도는 동작으로. */
export interface Joining { from: string; to: string; bad: { what: string; value: number; where: string } | null }
/** 자4. 섞이는 동안에도 거꾸로 꺾이거나, 바닥을 뚫거나, 그림이 접히지 않는지. 섞기 전 두 동작에 이미 있던 잘못은 빼고, 섞여서 더 나빠진 것만 센다. */
export function checkJoining(cx: CheckContext, clips: RigClip[], fade = 0.12): Joining[] {
  const loops = clips.filter(c => c.loop), out: Joining[] = [], rate = 60, rest = loops.find(c => !c.speed) ?? loops[0];
  const pairs = clips.flatMap(c => [...loops.filter(l => l !== c).map(l => [l, c] as [RigClip, RigClip]), ...(!c.loop && rest ? [[c, rest] as [RigClip, RigClip]] : [])]);
  const measure = (w: Mat[], pos: Float32Array): { back: number; backAt: string; sink: number; sinkAt: string; fold: number; foldAt: string } => {
    const a = jointAngles(cx.dirs, turnsOf(cx.player, w)), r = { back: 0, backAt: '', sink: 0, sinkAt: '', fold: 0, foldAt: '' };
    for (const s of SIDES) for (const j of ['elbow', 'knee']) { const v = -(a[`${j}_${s}`] ?? 0); if (v > r.back) { r.back = v; r.backAt = jointLabel(`${j}_${s}`); } }
    const near = Math.max(cx.floor.R, cx.floor.L);
    for (const [name, o] of cx.solids.outline) {
      const p = cx.partAt.get(name); if (!p || cx.soft.has(name)) continue; const v = pos.subarray(p.vertexStart * 2, (p.vertexStart + p.vertexCount) * 2), leg = /^leg_([RL])$/.exec(name)?.[1] as 'R' | 'L' | undefined;
      for (let i = 0; i < o.n; i++) { const d = (solidAt(o, i, v)[1] - (leg && cx.footPoint[leg][i] ? cx.floor[leg] : near)) / cx.H; if (d > r.sink) { r.sink = d; r.sinkAt = name; } }
      const d = cx.drawn.get(name), part = cx.rig.parts.find(q => q.name === name)!; if (!d?.area) continue; let bad = 0; for (const t of d.tris) if (triCross(v, part.triangles[t * 3], part.triangles[t * 3 + 1], part.triangles[t * 3 + 2]) * d.signs[t] < 0) bad += Math.abs(triCross(part.vertices, part.triangles[t * 3], part.triangles[t * 3 + 1], part.triangles[t * 3 + 2])) / 2;
      if (bad / d.area > r.fold) { r.fold = bad / d.area; r.foldAt = name; }
    }
    return r;
  };
  for (const c of clips) if (cx.character.data.clips[c.name] !== c) cx.character.data.clips[c.name] = c;
  // 동작 하나를 혼자 틀 때의 가장 나쁜 값. 섞인 자세가 이보다 나빠졌는지 견준다.
  const alone = new Map<string, ReturnType<typeof measure>>(), actor = cx.character.actor();
  for (const c of clips) { const n = c.loop ? c.frames : c.frames + 1, worst = { back: 0, backAt: '', sink: 0, sinkAt: '', fold: 0, foldAt: '' }; for (let f = 0; f < n; f += 1) { actor.seek(c.name, f); const m = measure(actor.worldMatrices(), actor.positions); worst.back = Math.max(worst.back, m.back); worst.sink = Math.max(worst.sink, m.sink); worst.fold = Math.max(worst.fold, m.fold); } alone.set(c.name, worst); }
  for (const [a, b] of pairs) {
    const A = alone.get(a.name)!, B = alone.get(b.name)!; let bad: Joining['bad'] = null, over = 1;
    // 도는 동작은 한 바퀴의 네 때에서, 끝난 동작은 끝난 자세에서 넘어간다.
    for (const from of a.loop ? [0, 0.25, 0.5, 0.75].map(k => k * a.frames) : [a.frames]) {
      const x = cx.character.actor(); x.play(a.name, { fade: 0, from }); x.update(0); x.play(b.name, { fade });
      for (let t = 0; t <= fade + 1e-9; t += 1 / rate) {
        const m = measure(x.worldMatrices(), x.positions), at = `${a.name} ${Math.round(from)}프레임에서 ${b.name}로 ${t.toFixed(2)}초`;
        const see = (what: string, v: number, was: number, lim: number, part: string): void => { const top = Math.max(lim, was * 1.1 + lim * 0.1); if (v / top > over) { over = v / top; bad = { what, value: v, where: `${at} (${part})` }; } };
        see(`${m.backAt}가 거꾸로 ${m.back.toFixed(0)}도 꺾임`, m.back, Math.max(A.back, B.back), L.backWarn.value, m.backAt); see(`바닥 아래로 키의 ${pct(m.sink)} 내려감`, m.sink, Math.max(A.sink, B.sink), L.floor.value, m.sinkAt); see(`그림이 파츠 넓이의 ${pct(m.fold)} 접힘`, m.fold, Math.max(A.fold, B.fold), L.fold.value, m.foldAt);
        x.update(1 / rate);
      }
    }
    out.push({ from: a.name, to: b.name, bad });
  }
  return out;
}

const median = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
export interface Standing { name: string; /** 디딘 발바닥이 디뎌야 하는 높이보다 내려간 거리 (화면 px). 디딘 때가 없으면 null. */ level: number | null; /** 끝난 자리가 서기에서 벗어난 거리 (키의 배). 나아간다고 적었거나 끝난 자세로 멈추는 동작은 null. */ away: number | null }
/** 자5. 동작마다 디딘 바닥의 높이와 끝난 자리를 잰다. */
export function standings(cx: CheckContext, clips: RigClip[]): Standing[] {
  const P = cx.player, px = cx.H / Q.view.value, sole = (c: RigClip, f: number, s: 'R' | 'L'): { y: number; x: number } | null => { const o = cx.solids.sole[s]; if (!o) return null; const w = P.world(poseAt(c, f)), a = moveWith(P, w, `foot_${s}`, o.heel), b = moveWith(P, w, `foot_${s}`, o.toe); return { y: Math.max(a[1], b[1]) - cx.ground[s], x: (a[0] + b[0]) / 2 }; };
  const base = clips.find(c => c.loop && !c.speed) ?? clips[0], mid = (c: RigClip, f: number): number => { const v = SIDES.flatMap(s => { const q = sole(c, f, s); return q ? [q.x] : []; }); return v.reduce((a, b) => a + b, 0) / Math.max(1, v.length); }, home = base ? mid(base, 0) : 0;
  return clips.map(c => {
    // 디딘 때가 적혀 있으면 그때만, 없으면 두 발 가운데 더 낮은 발을 본다.
    const seen: number[] = []; const n = c.loop ? c.frames : c.frames + 1;
    if (c.plant) for (const s of SIDES) for (const [a, b] of c.plant[s] ?? []) for (let f = a; f <= Math.min(b, n - 1); f++) { const q = sole(c, f, s); if (q) seen.push(q.y / px); }
    if (!c.plant) for (let f = 0; f < n; f++) seen.push(Math.max(...SIDES.map(s => sole(c, f, s)?.y ?? -1e9)) / px);
    return { name: c.name, level: seen.length ? median(seen) : null, away: c.loop || c.hold || c.path || c === base ? null : (mid(c, c.frames) - home) / cx.H };
  });
}

/** 마4. 내보낸 파일로 다시 그린 점이, 원래 리그와 동작으로 따로 계산한 자리와 얼마나 다른지. 흔들리는 파츠는 재생할 때 계산하므로 기본 자세만 본다. */
export function exportShift(rig: Rig, clips: RigClip[], data: CharacterData): { shift: number; where: string; missing: string[] } {
  const ch = new Character(data), P = new RigPlayer(rig), a = ch.actor(), k = rigHeight(rig) / data.height, H = rigHeight(rig), out = { shift: 0, where: '', missing: [] as string[] };
  const spring = new Set((rig.springs ?? []).flatMap(s => s.bones)), at = new Map(ch.parts.map(p => [p.name, p])), stiff = rig.parts.filter(p => !p.weights.some(w => w.some((b, i) => i % 2 === 0 && spring.has(rig.bones[b].name))));
  const see = (part: Rig['parts'][number], want: ArrayLike<number>, got: ArrayLike<number>, off: number, where: string): void => { for (let i = 0; i < part.vertices.length; i += 2) { const d = Math.hypot(want[i] - got[off * 2 + i] * k, want[i + 1] - got[off * 2 + i + 1] * k) / H; if (!(d <= out.shift)) { out.shift = Number.isFinite(d) ? d : 1e9; out.where = where; } } };
  for (const p of rig.parts) { const d = at.get(p.name); if (!d || d.vertexCount !== p.vertices.length / 2) out.missing.push(p.name); else see(p, p.vertices, ch.rest, d.vertexStart, `${p.name} 기본 자세`); }
  for (const c of clips) {
    if (!ch.data.clips[c.name]) { out.missing.push(c.name); continue; }
    const n = c.loop ? c.frames : c.frames + 1;
    // 프레임과, 프레임 사이의 한가운데.
    for (let f = 0; f < n; f += 0.5) { a.seek(c.name, Math.min(f, c.frames)); const w = P.world(poseAt(c, f)); for (const p of stiff) { const d = at.get(p.name); if (d && d.vertexCount === p.vertices.length / 2) see(p, P.skin(p, w), a.positions, d.vertexStart, `${c.name} ${f}프레임 ${p.name}`); } }
  }
  return out;
}

/** 마4. 모은 그림에서 파츠마다 제 그림을 가리키는지. 다르게 보이는 점의 몫이 가장 큰 파츠를 돌려준다. */
export function atlasMismatch(rig: Rig, data: CharacterData, images: Map<string, Raster>, atlas: Raster): { share: number; part: string } {
  let best = { share: 0, part: '' };
  /** 가운데에서 r px 안의 평균 색 (투명한 곳은 검정으로 친다). */
  const around = (g: Raster, x: number, y: number, r: number): number[] => { const s = [0, 0, 0, 0]; let n = 0; for (let j = Math.floor(y - r + 0.5); j <= Math.ceil(y + r - 0.5) - 1; j++) for (let i = Math.floor(x - r + 0.5); i <= Math.ceil(x + r - 0.5) - 1; i++) { n++; if (i < 0 || j < 0 || i >= g.w || j >= g.h) continue; const o = (j * g.w + i) * 4, al = g.data[o + 3] / 255; s[0] += g.data[o] * al; s[1] += g.data[o + 1] * al; s[2] += g.data[o + 2] * al; s[3] += g.data[o + 3]; } return s.map(v => v / Math.max(1, n)); };
  for (const p of rig.parts) {
    const im = images.get(p.name), q = data.rig.parts.find(x => x.name === p.name); if (!im || !q) continue; let n = 0, bad = 0;
    // 줄여 담은 그림은 가는 선이 흐려진다. 두 그림에서 같은 넓이의 평균끼리 견준다.
    const wide = (uv: number[]): number => Math.max(...uv.filter((_, i) => i % 2 === 0)) - Math.min(...uv.filter((_, i) => i % 2 === 0)) + Math.max(...uv.filter((_, i) => i % 2)) - Math.min(...uv.filter((_, i) => i % 2)), k = wide(p.uvs) / Math.max(1, wide(q.uvs)), ra = 1.5 * Math.max(1, 1 / k), rs = ra * k;
    for (let i = 0; i < p.triangles.length; i += 3) for (const [w1, w2] of [[1 / 3, 1 / 3], [0.6, 0.2], [0.2, 0.6], [0.2, 0.2]]) {
      const [a, b, c] = [p.triangles[i], p.triangles[i + 1], p.triangles[i + 2]], w0 = 1 - w1 - w2, at = (g: Raster, uv: number[], r: number): number[] => around(g, uv[a * 2] * w0 + uv[b * 2] * w1 + uv[c * 2] * w2, uv[a * 2 + 1] * w0 + uv[b * 2 + 1] * w1 + uv[c * 2 + 1] * w2, r);
      const s = at(im, p.uvs, rs), t = at(atlas, q.uvs, ra); if (s[3] < 8 && t[3] < 8) continue; n++; if (Math.max(...s.map((v, j) => Math.abs(v - t[j]))) > 80) bad++;
    }
    if (n >= 8 && bad / n > best.share) best = { share: bad / n, part: p.name };
  }
  return best;
}
