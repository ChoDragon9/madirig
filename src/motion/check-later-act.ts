// 자6, 자7, 자8, 차5, 차6, 차7: "나중"이던 이어짐과 연출 검사. 파일 입출력 없음.
import { Actor } from '../player/actor.js';
import { clipPath, RigClip } from '../player/clip.js';
import { normDeg, RigPart } from '../player/rig.js';
import { FlipAnswer, LIMBS, SIDES, Side } from './format.js';
import { jointTrack } from './human.js';
import { Lines, pct } from './lines.js';
import { alphaAt, CheckContext, innerPoints, insidePart, Probe } from './probe.js';
import { MOTION_LIMITS as L, MOTION_MEASURES as Q } from './rules.js';
import { bindPoints, moveWith, solidAt, SolidPoints } from './solid.js';

export function checkActLater(cx: CheckContext, p: Probe, out: Lines): void {
  tipOverlap(cx, p.clip, out); tempo(p.clip, out); frozenLimbs(cx, p, out); shadow(cx, p, out);
}
const frameCount = (c: RigClip): number => (c.loop ? c.frames : c.frames + 1);
const vertsOf = (cx: CheckContext, part: string, pos: Float32Array): Float32Array => { const d = cx.partAt.get(part)!; return pos.subarray(d.vertexStart * 2, (d.vertexStart + d.vertexCount) * 2); };

/** 한 점을 축으로 함께 도는 파츠들과 그 끝부분. */
interface Tip { name: string; pivot: [number, number]; cut: number; parts: Array<{ part: RigPart; points: SolidPoints }> }
/** 무기, 팔(손까지), 다리, 머리의 회전점에서 먼 쪽 끝부분. 손잡이 쪽은 늘 겹치므로 끝만 본다. */
function tipsOf(cx: CheckContext): Tip[] {
  const P = cx.player, groups: Array<[string, string, string[]]> = [...(cx.rig.weapons ?? []).map(w => [w.part, w.bone, [w.part]] as [string, string, string[]]), ...SIDES.flatMap(s => [[`arm_${s}`, `arm_${s}_up`, [`arm_${s}`, `hand_${s}`]], [`leg_${s}`, `leg_${s}_up`, [`leg_${s}`]]] as Array<[string, string, string[]]>), ['head', 'head', ['head']]];
  return groups.flatMap(([name, bone, names]) => {
    if (!P.index.has(bone)) return [];
    const pivot = P.bonePoint(bone, P.restWorld), all = names.flatMap(n => { const part = cx.rig.parts.find(q => q.name === n && !q.face), im = cx.images.get(n); return part && im && cx.partAt.has(n) ? [{ part, pts: innerPoints(im, 240) }] : []; }).map(({ part, pts }) => { const b = bindPoints(part, pts); return { part, b, far: Array.from({ length: b.n }, (_, i) => { const q = solidAt(b, i, part.vertices); return Math.hypot(q[0] - pivot[0], q[1] - pivot[1]); }) }; });
    const cut = Math.max(0, ...all.flatMap(q => q.far)) * (1 - L.tipShare.value);
    const parts = all.map(({ part, b, far }) => { const keep = far.flatMap((d, i) => (d >= cut ? [i] : [])); return { part, points: { part: part.name, n: keep.length, tri: Uint32Array.from(keep.flatMap(i => [...b.tri.subarray(i * 3, i * 3 + 3)])), w: Float32Array.from(keep.flatMap(i => [...b.w.subarray(i * 3, i * 3 + 3)])) } }; }).filter(q => q.points.n);
    return parts.length ? [{ name, pivot, cut, parts }] : [];
  });
}
/** 점 (x, y)가 그 자세에서 끝부분의 그려진 곳에 덮이는지. */
function onTip(cx: CheckContext, t: Tip, pos: Float32Array, x: number, y: number): boolean {
  return t.parts.some(({ part }) => {
    const v = vertsOf(cx, part.name, pos), T = part.triangles, im = cx.images.get(part.name)!, R = part.vertices, U = part.uvs;
    for (let i = 0; i < T.length; i += 3) {
      const a = T[i] * 2, b = T[i + 1] * 2, c = T[i + 2] * 2, q = (v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (v[b + 1] - v[a + 1]); if (Math.abs(q) < 1e-9) continue;
      const w1 = ((x - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (y - v[a + 1])) / q, w2 = ((v[b] - v[a]) * (y - v[a + 1]) - (x - v[a]) * (v[b + 1] - v[a + 1])) / q, w0 = 1 - w1 - w2; if (w1 < 0 || w2 < 0 || w0 < 0) continue;
      const at = (m: number[], k: number): number => m[a + k] * w0 + m[b + k] * w1 + m[c + k] * w2;
      if (Math.hypot(at(R, 0) - t.pivot[0], at(R, 1) - t.pivot[1]) >= t.cut && alphaAt(im, at(U, 0), at(U, 1)) >= 128) return true;
    }
    return false;
  });
}
const tipPlaces = (cx: CheckContext, t: Tip, pos: Float32Array): Array<[number, number]> => t.parts.flatMap(({ part, points }) => { const v = vertsOf(cx, part.name, pos); return Array.from({ length: points.n }, (_, i) => solidAt(points, i, v)); });

const tipCache = new WeakMap<CheckContext, Tip[]>();
/** 자6: 화면의 앞뒤 두 장에서 끝부분이 전혀 안 겹치고 멀리 옮겨간 곳. 몸이 앞으로 나아가는 거리는 카메라가 따라간다고 보고 뺀다. */
function tipOverlap(cx: CheckContext, clip: RigClip, out: Lines): void {
  let tips = tipCache.get(cx); if (!tips) tipCache.set(cx, tips = tipsOf(cx));
  const a = cx.character.actor(), px = cx.H / Q.view.value, step = clip.fps / L.screenRate.value, n = Math.max(1, Math.round(clip.frames / step)), at = (k: number): Float32Array => { const f = clip.loop ? (k * step) % clip.frames : Math.min(clip.frames, k * step); return a.seek(clip.name, f).positions.slice(); };
  let far = 0, gap = 0, where = '', count = 0, prev = at(0), was = tips.map(t => tipPlaces(cx, t, prev)); const first = prev, first0 = was;
  for (let k = 1; k <= n; k++) {
    const end = clip.loop && k === n, pos = end ? first : at(k), now = end ? first0 : tips.map(t => tipPlaces(cx, t, pos)); let bad = false;
    tips.forEach((t, i) => {
      const A = was[i], B = now[i], d = A.reduce((s, q, j) => s + Math.hypot(B[j][0] - q[0], B[j][1] - q[1]), 0) / A.length / px; far = Math.max(far, d);
      if (d <= L.tipMove.value || A.some(q => onTip(cx, t, pos, q[0], q[1])) || B.some(q => onTip(cx, t, prev, q[0], q[1]))) return;
      bad = true; if (d > gap) { gap = d; where = `${t.name} ${Math.round(k * step) % frameCount(clip)}프레임`; }
    });
    if (bad) count++; prev = pos; was = now;
  }
  if (!count) { out.put('자6', true, 'info', far, `끝부분이 앞뒤 장에서 겹치거나 가까움. 가장 멀리 옮겨간 거리 ${far.toFixed(0)}px`, ['tipMove', 'screenRate']); return; }
  // 맞는 공격도 많이 걸리므로 벗어났다고 하지 않고 숫자만 적는다. 잔상을 그려 넣었다고 적은 동작은 봐준 것으로 남긴다.
  const said = `앞뒤 장에서 끝부분이 전혀 안 겹치는 곳이 ${count}번, 가장 멀 때 ${gap.toFixed(0)}px 옮겨감`;
  if (clip.allow?.some(q => q.rule === 'smear')) out.put('자6', false, 'info', gap, said, ['tipMove', 'screenRate'], where); else out.note('자6', `${said} (임시 기준 ${L.tipMove.value}px, 초당 ${L.screenRate.value}장으로 가정). 빠른 공격은 흔히 이러니, 끊겨 보일 때만 잔상을 그려 넣어 주세요`, gap, false, where);
}

/** 자7: 게임에서 트는 배속이 만든 빠르기에서 얼마나 벗어나는지. 동작 파일의 rate를 본다. */
function tempo(clip: RigClip, out: Lines): void {
  if (clip.rate === undefined) { out.note('자7', '재지 않음: 게임에서 트는 배속(rate)이 적혀 있지 않음. 만든 빠르기 그대로 트는 것으로 봄'); return; }
  const d = Math.abs(clip.rate - 1), gait = clip.loop && !!clip.speed, hard = gait && d >= L.tempoGait.value - 1e-9;
  out.put('자7', d <= L.tempo.value + 1e-9, hard ? 'warn' : 'info', d, `만든 빠르기의 ${+clip.rate.toFixed(3)}배로 틂 (${pct(d, 0)} ${clip.rate < 1 ? '느림' : '빠름'})${gait ? '. 나아가는 빠르기도 같은 배로 바꿔야 발이 미끄러지지 않음' : ''}`, gait ? ['tempo', 'tempoGait'] : ['tempo']);
}

const LIMB_KO = { arm_R: '오른팔', arm_L: '왼팔', leg_R: '오른다리', leg_L: '왼다리' } as const;
/** 자8: 움직인다고 적어 둔 팔다리와, 걷고 달릴 때의 빈 팔이 멈춰 있지 않은지. 화면이 아니라 윗뼈를 기준으로 재서, 몸통에 딸려 도는 굳은 팔도 잡는다. */
function frozenLimbs(cx: CheckContext, p: Probe, out: Lines): void {
  const { clip } = p, said = clip.limbs ?? {}, track = jointTrack(cx.dirs, p.fine.turns);
  const span = (k: string): number | null => { let lo = 0, hi = 0, v = 0; for (let i = 0; i < track.length; i++) { const x = track[i][k]; if (x === undefined) return null; if (i) v += normDeg(x - track[i - 1][k]); lo = Math.min(lo, v); hi = Math.max(hi, v); } return hi - lo; };
  let any = false;
  for (const l of LIMBS) if (said[l] === 'move') {
    const s = l.slice(-1), v = (l.startsWith('arm') ? ['shoulder', 'elbow', 'wrist'] : ['hip', 'knee', 'ankle']).map(j => span(`${j}_${s}`)).filter(q => q !== null); if (!v.length) continue;
    any = true; const w = Math.max(...v); out.put('자8', w > L.frozen.value, 'info', w, `움직인다고 적어 둔 ${LIMB_KO[l]}의 관절이 가장 많이 돈 폭 ${w.toFixed(1)}도`, ['frozen'], w > L.frozen.value ? '' : l);
  }
  if (clip.loop && clip.speed) for (const s of SIDES) {
    if (said[`arm_${s}`] === 'still' || cx.rig.weapons?.some(w => w.hand === s)) continue;
    const w = span(`shoulder_${s}`); if (w === null) continue;
    any = true; out.put('자8', w >= L.armStill.value, 'info', w, `나아가는 동안 빈 ${LIMB_KO[`arm_${s}`]}의 어깨가 흔들린 폭 ${w.toFixed(1)}도`, ['armStill'], w >= L.armStill.value ? '' : `arm_${s}_up`);
  }
  if (!any) out.note('자8', '재지 않음: 움직인다고 적어 둔 팔다리(limbs)가 없고, 흔들 빈 팔로 나아가는 동작도 아님');
}

/** 차6: 맞는 순간을 검게 칠했을 때, 때리는 손이나 발, 무기가 나머지 몸 밖으로 나온 몫. */
function shadow(cx: CheckContext, p: Probe, out: Lines): void {
  const { clip, frames, H, n } = p, P = cx.player, hits = (clip.events ?? []).filter(e => e.name === 'hit' || e.name === 'throw'); if (!hits.length) return;
  type Striker = { name: string; part: string; at: (f: number) => [number, number] };
  const all: Striker[] = [...(cx.rig.weapons ?? []).map(w => ({ name: w.part, part: w.part, at: (f: number) => P.bonePoint(w.bone, frames.world[f], w.reach) })), ...SIDES.flatMap(s => [`hand_${s}`, `foot_${s}`].filter(b => P.index.has(b)).map(b => ({ name: b, part: b.startsWith('hand') ? b : `leg_${s}`, at: (f: number) => P.bonePoint(b, frames.world[f]) }))), ...(P.index.has('head') ? [{ name: 'head', part: 'head', at: (f: number) => P.bonePoint('head', frames.world[f], cx.rig.bones[P.index.get('head')!].len) }] : [])];
  const px = H / Q.view.value, edge = L.shadowEdge.value * px, a = cx.character.actor(), body = cx.rig.parts.filter(q => !q.face && cx.partAt.has(q.name) && cx.images.has(q.name)), near = [[0, 0], ...Array.from({ length: 8 }, (_, k) => [Math.cos(k * Math.PI / 4) * edge, Math.sin(k * Math.PI / 4) * edge])];
  let worst: { share: number; who: string; f: number } | null = null;
  for (const e of hits) {
    const h = Math.min(n - 1, Math.round(e.f)), h0 = Math.max(0, h - 3); let who: Striker | null = null, best = H * Q.strikeMove.value;
    for (const s of all) {
      // 디디고 있는 발은 골반이 나아간 만큼 뒤로 간 것이지 찬 것이 아니다.
      const foot = /^foot_([RL])$/.exec(s.name)?.[1] as Side | undefined, sole = foot && cx.solids.sole[foot]; if (foot && sole && [sole.heel, sole.toe].some(q => (cx.ground[foot] - moveWith(P, frames.world[h], s.name, q)[1]) / H < Q.touch.value)) continue;
      const q = [h, h0].map(f => { const b = s.at(f), c = P.bonePoint('hip', frames.world[f]); return [b[0] - c[0], b[1] - c[1]]; }), d = Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]); if (d >= best) { best = d; who = s; }
    }
    // 머리나 몸으로 들이받는 공격은 때리는 곳이 곧 몸이라 몸 밖으로 나온 몫을 말할 수 없다.
    if (!who || who.name === 'head') continue;
    const part = body.find(q => q.name === who!.part); if (!part) continue; const b = bindPoints(part, innerPoints(cx.images.get(part.name)!, 160)), ankle = who.name.startsWith('foot') ? P.bonePoint(who.name, P.restWorld)[1] : -1e9, use = Array.from({ length: b.n }, (_, i) => i).filter(i => solidAt(b, i, part.vertices)[1] > ankle), rest = body.filter(q => q !== part); if (!use.length) continue;
    // 한 장만 보면 머리가 큰 캐릭터의 손이 잠깐 가린 것을 잡는다. 맞는 순간과 그 앞뒤 가운데 가장 많이 나온 장을 본다.
    let share = 0; for (const f of [h - 1, h, h + 1]) if (f >= 0 && f < n) { a.seek(clip.name, f, 0.3); const v = vertsOf(cx, part.name, a.positions), pos = a.positions; share = Math.max(share, use.filter(i => { const [x, y] = solidAt(b, i, v); return !near.some(([dx, dy]) => rest.some(r => insidePart(r, cx.partAt.get(r.name)!, pos, cx.images.get(r.name), x + dx, y + dy))); }).length / use.length); }
    if (!worst || share < worst.share) worst = { share, who: who.name, f: h };
  }
  if (!worst) { out.note('차6', '재지 않음: 맞는 순간에 크게 움직이는 손, 발, 무기가 없음 (머리나 몸으로 들이받는 공격일 수 있음)'); return; }
  const ok = worst.share > L.shadow.value; out.put('차6', ok, 'info', worst.share, `맞는 순간 앞뒤에 ${worst.who}의 ${pct(worst.share, 0)}가 나머지 몸의 윤곽 밖으로 나옴`, ['shadow', 'shadowEdge'], ok ? '' : `${worst.who} ${worst.f}프레임`);
}

/** 맞는 쪽의 동작인지: react를 적었거나, 기본 동작의 이름(hit 맞기, knockdown 쓰러짐)을 그대로 쓴 것. */
const reacts = (c: RigClip): boolean => c.react !== undefined || (/^(hit|knockdown)$/.test(c.name) && !c.events?.some(e => e.name === 'hit' || e.name === 'throw'));
/** 동작 여러 개를 함께 봐야 하는 것: 차5는 서기와 견주고, 차7은 게임에 넘길 때(shipped) 전체에 한 번만 묻는다. */
export function checkActSet(cx: CheckContext, clips: RigClip[], add: (name: string, put: (l: Lines) => void) => void, whole: Lines, shipped?: { flip?: FlipAnswer }): void {
  for (const c of clips) if (cx.character.data.clips[c.name] !== c) cx.character.data.clips[c.name] = c;
  const base = clips.find(c => c.name === 'idle' && c.loop && !c.speed) ?? clips.find(c => c.loop && !c.speed && !reacts(c));
  for (const c of clips) if (reacts(c)) add(c.name, l => reaction(cx, c, base, l));
  if (shipped) facingLeft(cx, shipped.flip, whole);
}

/** 차5: 맞는 순간부터 자세가 처음 바뀔 때까지. 숨 쉬는 움직임을 반응으로 세지 않게, 서기 동작의 어느 순간과도 다른 때를 찾는다. */
function reaction(cx: CheckContext, clip: RigClip, base: RigClip | undefined, out: Lines): void {
  const { at = 0, stop = 0 } = clip.react ?? {}, when = at / clip.fps;
  if (stop === true) { out.note('차5', '재지 못함: 히트스톱이 있다고 적혀 있는데 길이가 없음. react.stop에 초로 적어 주세요'); return; }
  const a: Actor = cx.character.actor(), px = cx.H / Q.view.value, firm = [...cx.solids.outline].filter(([n]) => cx.partAt.has(n) && !cx.soft.has(n));
  const look = (c: RigClip, f: number): Float64Array => { const pos = a.seek(c.name, f).positions, v: number[] = []; for (const [n, o] of firm) { const w = vertsOf(cx, n, pos); for (let i = 0; i < o.n; i++) v.push(...solidAt(o, i, w)); } return Float64Array.from(v); };
  // 서기가 없으면 맞는 동작이 시작한 자세와 견준다.
  const calm = base ? Array.from({ length: frameCount(base) * 2 }, (_, i) => look(base, i / 2)) : [look(clip, 0)];
  const away = (v: Float64Array): number => Math.min(...calm.map(q => { let d = 0; for (let i = 0; i < v.length; i += 2) d = Math.max(d, Math.hypot(v[i] - q[i], v[i + 1] - q[i + 1])); return d; })) / px;
  const sub = Math.max(1, Math.round(120 / clip.fps)), last = (clip.loop ? clip.frames - 1 : clip.frames) * sub; let first: number | null = null;
  for (let i = 0; i <= last && first === null; i++) if (Math.max(away(look(clip, i / sub)), Math.abs(clipPath(clip, i / sub)) / px) > L.reactMove.value) first = i / sub / clip.fps;
  const from = base ? `서기(${base.name})` : '시작한 자세', lim = ['react', 'reactMove'] as const, halt = stop ? `, 적어 둔 히트스톱 ${stop.toFixed(2)}초는 뺌` : '';
  if (first === null) { out.put('차5', false, 'warn', clip.frames / clip.fps, `맞는 동작인데 끝까지 ${from}와 달라지지 않음`, [...lim], clip.name); return; }
  // 움찔한 자세로 멈추는 게임은 히트스톱 전에, 서 있던 자세로 멈추는 게임은 히트스톱 뒤에 바뀐다. 둘 다 맞다.
  const raw = first - when, late = raw > 0 ? Math.max(0, raw - stop) : raw, ok = Math.abs(late) <= L.react.value + 1e-6;
  out.put('차5', ok, 'warn', late, Math.abs(raw) < 1e-6 ? `맞는 순간 바로 ${from}와 달라짐` : `자세가 ${from}와 달라지는 때가 맞는 순간보다 ${Math.abs(raw).toFixed(2)}초 ${raw > 0 ? '늦음' : '이름'}${halt}`, [...lim], ok ? '' : `${Math.round(first * clip.fps)}프레임`);
}

/** 차7: 왼쪽을 볼 때 그대로여야 한다고 적어 둔 것이 뒤집히는지. 답이 없으면 전체에 한 번 묻는다. */
function facingLeft(cx: CheckContext, flip: FlipAnswer | undefined, out: Lines): void {
  const hand = (s: Side): string => (s === 'R' ? '오른손' : '왼손'), arms = cx.rig.weapons ?? [], swap = arms.map(w => `${hand(w.hand)}의 ${w.part}은(는) ${hand(w.hand === 'R' ? 'L' : 'R')}에 든 것으로 보이고, `).join('');
  if (flip === undefined) { out.put('차7', false, 'ask', 0, `왼쪽을 볼 때는 그림을 통째로 뒤집음. ${swap}글자는 거꾸로 되고, 한쪽에만 있는 것(흉터, 안대, 머리핀)은 반대쪽으로 감. 그래도 되면 setup.json에 "flip": "ok", 그대로여야 하는 파츠가 있으면 "flip": {"keep": ["파츠 이름"]}, 왼쪽용 캐릭터를 따로 두고 뒤집지 않으면 "flip": "never"로 적어 주세요`, []); return; }
  if (flip === 'never') { out.note('차7', '재지 않음: 게임에서 이 캐릭터를 뒤집지 않는다고 적혀 있음'); return; }
  if (flip === 'ok') { out.put('차7', true, 'warn', 0, '그냥 뒤집어도 된다고 적혀 있음', []); return; }
  // 재생기가 왼쪽을 보게 그린 자리에서, 파츠가 거울에 비친 모양인지 본다.
  const a = cx.character.actor(); a.flip = true; a.update(0);
  const turned = flip.keep.filter(n => { const part = cx.rig.parts.find(q => q.name === n), i = part ? cx.player.index.get(part.bone) : undefined; if (i === undefined) return false; const m = a.boneTransform(i); return m[0] * m[3] - m[1] * m[2] < 0; }), lost = flip.keep.filter(n => !cx.rig.parts.some(q => q.name === n));
  if (lost.length) out.note('차7', `재지 못함: 그대로여야 한다고 적은 ${lost.join(', ')}이(가) 리그에 없음`);
  if (lost.length === flip.keep.length) return;
  out.put('차7', turned.length <= L.mirrored.value, 'warn', turned.length, turned.length ? `왼쪽을 볼 때 그대로여야 한다고 적었는데 뒤집히는 것: ${turned.map(n => { const w = arms.find(q => q.part === n); return w ? `${n}(${hand(w.hand)}에서 ${hand(w.hand === 'R' ? 'L' : 'R')}으로)` : n; }).join(', ')}. 왼쪽용 그림을 따로 두거나, 뒤집어도 괜찮은지 답해 주세요` : '적어 둔 것이 모두 그대로임', ['mirrored'], turned.join(', '));
}
