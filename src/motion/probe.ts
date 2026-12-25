// 재생기가 실제로 그린 자세에서 검사에 쓸 값을 뽑는다. 판정은 하지 않는다. 파일 입출력 없음.
import { Raster } from '../core/raster.js';
import { Rig, RigPart, RigPlayer, Mat, rigHeight, normDeg } from '../player/rig.js';
import { RigClip, clipPath } from '../player/clip.js';
import { Character, Actor, DrawPart } from '../player/actor.js';
import { SIDES, Side } from './format.js';
import { Solids, SolidPoints, bindPoints, footFloors, footPoints, solidAt, moveWith } from './solid.js';
import { limbDirections, turnsOf, Turns } from './human.js';
import { MOTION_MEASURES } from './rules.js';

export interface CheckContext {
  rig: Rig;
  player: RigPlayer;
  character: Character;
  solids: Solids;
  images: Map<string, Raster>;
  ground: Record<Side, number>;
  H: number;
  /** 캐릭터의 키 (m). setup.json의 heightM에 적었을 때만 있다. 빠르기와 중력은 이것 없이는 판정하지 않는다. */
  heightM?: number;
  /** 두 다리 길이의 평균. */
  leg: number;
  /** 얼굴 살갗 점. */
  face: SolidPoints | null;
  /** 파츠마다 그림이 있는 삼각형 번호와 기본 자세 넓이. */
  /** 그림이 있는 삼각형. away는 관절에서 떨어진 것: 관절 안쪽은 바르게 굽혀도 겹치므로, 몸의 뒤집힘은 관절 밖에서만 하나도 없어야 한다. */
  drawn: Map<string, { tris: number[]; area: number; signs: Int8Array; away: Uint8Array }>;
  /** 기본 자세에서 팔다리 마디의 방향. */
  dirs: Record<string, number>;
  partAt: Map<string, DrawPart>;
  /** 천과 머리카락처럼 스스로 흔들리는 파츠, 무기와 거기 매달린 파츠. */
  soft: Set<string>; held: Set<string>;
  /** 얼굴을 가릴 수 있는 파츠 (얼굴보다 앞에 그리는 팔과 무기). */
  covers: RigPart[];
  /** 앞에 있든 뒤에 있든 팔, 손, 무기 전부와, 겹치는지 볼 머리와 몸통의 점. */
  limbs: RigPart[]; trunk: Array<{ part: string; points: SolidPoints }>;
  /** 무게중심을 재는 점: 몸의 파츠마다 고르게 뽑은 점과 그 점이 맡은 넓이. */
  mass: Array<{ part: string; points: SolidPoints; each: number }>;
  /** 다리 파츠의 윤곽 점 가운데 발목 아래(발)인 것. */
  footPoint: Record<Side, boolean[]>;
  /** 그려진 발의 가장 낮은 점이 디뎌야 하는 높이. 발바닥의 가운데가 뒤꿈치와 발끝보다 낮게 그려진 만큼 ground보다 낮다. */
  floor: Record<Side, number>;
}

export const alphaAt = (im: Raster, u: number, v: number): number => { const x = Math.floor(u), y = Math.floor(v); return x < 0 || y < 0 || x >= im.w || y >= im.h ? 0 : im.data[(y * im.w + x) * 4 + 3]; };
export const triCross = (v: ArrayLike<number>, a: number, b: number, c: number): number => (v[b * 2] - v[a * 2]) * (v[c * 2 + 1] - v[a * 2 + 1]) - (v[c * 2] - v[a * 2]) * (v[b * 2 + 1] - v[a * 2 + 1]);
const isSkin = (r: number, g: number, b: number): boolean => r > 150 && r > g && g > b && r - b > 18 && r - b < 130 && g > r * 0.62;

/** 얼굴 살갗 점들을 머리 그림에서 고른다. 살색을 못 찾으면 머리 아래쪽 절반을 얼굴로 본다. */
function facePoints(head: RigPart, img: Raster): SolidPoints {
  const step = Math.max(2, Math.round(Math.min(img.w, img.h) / 22)), skin: Array<[number, number]> = [], low: Array<[number, number]> = [];
  for (let y = step >> 1; y < img.h; y += step) for (let x = step >> 1; x < img.w; x += step) {
    const o = (y * img.w + x) * 4; if (img.data[o + 3] < 128) continue;
    // 정수리 쪽 민머리는 머리카락에 가려지니 뺀다.
    if (y < img.h * 0.42 || y > img.h * 0.86) continue;
    low.push([x + 0.5, y + 0.5]);
    if (isSkin(img.data[o], img.data[o + 1], img.data[o + 2])) skin.push([x + 0.5, y + 0.5]);
  }
  return bindPoints(head, skin.length >= 12 ? skin : low);
}
/** 그림의 불투명한 곳에서 고르게 뽑은 점. */
export function innerPoints(img: Raster, want = 70): Array<[number, number]> {
  let on = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] >= 128) on++;
  const step = Math.max(1, Math.round(Math.sqrt(on / want))), out: Array<[number, number]> = [];
  for (let y = step >> 1; y < img.h; y += step) for (let x = step >> 1; x < img.w; x += step) if (img.data[(y * img.w + x) * 4 + 3] >= 128) out.push([x + 0.5, y + 0.5]);
  return out;
}

/** 파츠 안에서 두 뼈가 섞이는 관절과 그 둘레. 둘레는 섞인 점 열에 아홉이 드는 거리라, 엉뚱한 곳에 섞인 점 몇 개가 넓히지 못한다. */
export function jointZones(p: RigPart, player: RigPlayer): Array<{ x: number; y: number; r: number }> {
  const near = new Map<string, number[]>(), at = new Map<string, [number, number]>();
  p.weights.forEach((w, i) => {
    if (w.length < 4 || w.filter((_, k) => k % 2 === 1).some(v => v > 0.99)) return;
    let best = Infinity, name = ''; for (let k = 0; k < w.length; k += 2) { const b = player.rig.bones[w[k]].name; if (!at.has(b)) at.set(b, player.bonePoint(b, player.restWorld)); const q = at.get(b)!, d = Math.hypot(p.vertices[i * 2] - q[0], p.vertices[i * 2 + 1] - q[1]); if (d < best) { best = d; name = b; } }
    near.set(name, [...(near.get(name) ?? []), best]);
  });
  return [...near].filter(([, d]) => d.length >= 4).map(([b, d]) => { d.sort((x, y) => x - y); return { x: at.get(b)![0], y: at.get(b)![1], r: d[Math.floor((d.length - 1) * 0.9)] * 1.15 }; });
}

export function checkContext(rig: Rig, character: Character, solids: Solids, images: Map<string, Raster>, ground: Record<Side, number>): CheckContext {
  const player = new RigPlayer(rig), head = rig.parts.find(p => p.name === 'head'), him = images.get('head'), at = (b: string): [number, number] => player.bonePoint(b, player.restWorld);
  const drawn: CheckContext['drawn'] = new Map();
  for (const p of rig.parts) {
    const im = images.get(p.name); if (!im) continue;
    const tris: number[] = []; let area = 0; const signs = new Int8Array(p.triangles.length / 3);
    for (let i = 0; i < p.triangles.length; i += 3) {
      const [a, b, c] = [p.triangles[i], p.triangles[i + 1], p.triangles[i + 2]], s = triCross(p.vertices, a, b, c); signs[i / 3] = Math.sign(s);
      let n = 0; for (const [w1, w2] of [[1 / 3, 1 / 3], [0.6, 0.2], [0.2, 0.6], [0.2, 0.2]]) { const w0 = 1 - w1 - w2; if (alphaAt(im, p.uvs[a * 2] * w0 + p.uvs[b * 2] * w1 + p.uvs[c * 2] * w2, p.uvs[a * 2 + 1] * w0 + p.uvs[b * 2 + 1] * w1 + p.uvs[c * 2 + 1] * w2) >= 128) n++; }
      if (n >= 2) { tris.push(i / 3); area += Math.abs(s) / 2; }
    }
    const pts = jointZones(p, player), away = Uint8Array.from(tris, t => { const [a, b, c] = [0, 1, 2].map(k => p.triangles[t * 3 + k]), x = (p.vertices[a * 2] + p.vertices[b * 2] + p.vertices[c * 2]) / 3, y = (p.vertices[a * 2 + 1] + p.vertices[b * 2 + 1] + p.vertices[c * 2 + 1]) / 3; return pts.some(z => Math.hypot(x - z.x, y - z.y) <= z.r) ? 0 : 1; });
    drawn.set(p.name, { tris, area, signs, away });
  }
  const slot = new Map(rig.slots.map((s, i) => [s, i])), springBones = new Set((rig.springs ?? []).flatMap(s => s.bones));
  const under = (b: string, top: string): boolean => { for (let q: string | null = b; q; q = rig.bones[player.index.get(q)!].parent) if (q === top) return true; return false; };
  const soft = new Set(rig.parts.filter(p => p.weights.some(w => { for (let k = 0; k < w.length; k += 2) if (springBones.has(rig.bones[w[k]].name)) return true; return false; }) && !(rig.springs ?? []).some(s => s.hang && s.bones.includes(p.bone))).map(p => p.name));
  const held = new Set(rig.parts.filter(p => rig.weapons?.some(w => p.name === w.part || under(p.bone, w.bone))).map(p => p.name));
  const covers = rig.parts.filter(p => !p.face && (/^(arm_|hand_)/.test(p.name) || held.has(p.name))).filter(p => (slot.get(p.name) ?? 0) > (slot.get('head') ?? 0));
  const mass: CheckContext['mass'] = [];
  for (const p of rig.parts) { const im = images.get(p.name), d = drawn.get(p.name); if (p.face || soft.has(p.name) || held.has(p.name) || !im || !d?.area) continue; const points = bindPoints(p, innerPoints(im)); if (points.n) mass.push({ part: p.name, points, each: d.area / points.n }); }
  const footPoint = footPoints(rig, player, solids);
  const floor = footFloors(rig, solids, ground, footPoint);
  const d = (a: [number, number], b: [number, number]): number => Math.hypot(a[0] - b[0], a[1] - b[1]), leg = SIDES.reduce((q, s) => q + d(at(`leg_${s}_up`), at(`leg_${s}_lo`)) + d(at(`leg_${s}_lo`), at(`foot_${s}`)), 0) / 2;
  const limbs = rig.parts.filter(p => !p.face && (/^(arm_|hand_)/.test(p.name) || held.has(p.name)));
  const trunk = ['head', 'torso'].flatMap(n => { const p = rig.parts.find(q => q.name === n), im = images.get(n); return p && im ? [{ part: n, points: bindPoints(p, innerPoints(im, 60)) }] : []; });
  return { rig, player, character, solids, images, ground, limbs, trunk, H: rigHeight(rig), leg, face: head && him ? facePoints(head, him) : null, drawn, dirs: limbDirections(player), partAt: new Map(character.parts.map(p => [p.name, p])), soft, held, covers, mass, footPoint, floor };
}

/** 뼈마디: [이름, 시작 뼈, 끝 뼈]. */
export const SEGMENTS: Array<[string, string, string]> = [['hip', 'hip', 'chest'], ['chest', 'chest', 'head'], ...SIDES.flatMap(s => [[`arm_${s}_up`, `arm_${s}_up`, `arm_${s}_lo`], [`arm_${s}_lo`, `arm_${s}_lo`, `hand_${s}`], [`leg_${s}_up`, `leg_${s}_up`, `leg_${s}_lo`], [`leg_${s}_lo`, `leg_${s}_lo`, `foot_${s}`]] as Array<[string, string, string]>)];
export const JOINTS = [...new Set(SEGMENTS.flatMap(s => [s[1], s[2]]))];

type P2 = [number, number];
/** 촘촘히 잰 뼈의 자리. 화면에는 프레임 사이의 자세도 나오므로 초당 120번쯤 잰다. */
export interface Fine {
  /** 한 프레임을 몇 번에 나눠 쟀는지, 초당 몇 번 쟀는지. */
  sub: number; rate: number;
  joints: Array<Record<string, P2>>;
  soles: Array<Record<Side, { heel: P2; toe: P2 } | null>>;
  turns: Turns[];
  /** 거기까지 몸이 나아간 거리 (리그 px). */
  gone: number[];
}
/** 프레임마다 잰 그림의 자리. */
export interface Frames {
  world: Mat[][];
  /** 가장 낮은 곳 (키의 배, 바닥 아래가 +)과 그 파츠: 발, 몸(발과 팔을 뺀 곳), 팔과 무기, 천. */
  low: Array<Record<'foot' | 'body' | 'arm' | 'soft', { d: number; part: string }>>;
  /** 바닥에 닿은 곳의 왼쪽 끝과 오른쪽 끝 (닿은 곳이 없으면 null), 무게중심의 x. */
  touch: Array<P2 | null>; com: number[];
  /** 무게중심의 y (아래가 +). */
  comY: number[];
  /** 뒤집힌 삼각형: 몸과 천에서 넓이의 몫이 가장 큰 파츠, 관절 밖에서 뒤집힌 몸의 삼각형. */
  fold: Array<{ body: { share: number; part: string }; soft: { share: number; part: string }; away: { count: number; part: string } }>;
  face: number[];
  /** 머리와 몸통에서 팔이나 무기와 겹친 몫. */
  cross: number[];
}
export interface Probe { clip: RigClip; /** 서로 다른 프레임 수. */ n: number; H: number; fine: Fine; frames: Frames }

/** 동작 하나를 끝까지 재생하면서 잰다. */
export function probeClip(cx: CheckContext, clip: RigClip): Probe {
  const { rig, player, character, solids, images, H, partAt } = cx;
  if (character.data.clips[clip.name] !== clip) character.data.clips[clip.name] = clip;
  const n = clip.loop ? clip.frames : clip.frames + 1, sub = Math.max(1, Math.round(120 / clip.fps)), dt = 1 / clip.fps / sub, total = clip.loop ? n * sub : (n - 1) * sub + 1, a: Actor = character.actor();
  a.play(clip.name, { fade: 0 });
  if (clip.loop) for (let f = 0; f < n * 2; f++) a.update(1 / clip.fps); // 흔들림이 자리 잡게 두 바퀴 돌린다.
  const fine: Fine = { sub, rate: clip.fps * sub, joints: [], soles: [], turns: [], gone: [] }, fr: Frames = { world: [], low: [], touch: [], com: [], comY: [], fold: [], face: [], cross: [] };
  const names = JOINTS.filter(j => player.index.has(j)), T = MOTION_MEASURES.touch.value * H, near = Math.max(cx.floor.R, cx.floor.L);
  for (let i = 0; i < total; i++) {
    if (i > 0) a.update(dt);
    const w = a.worldMatrices(), f = i / sub;
    fine.joints.push(Object.fromEntries(names.map(j => [j, player.bonePoint(j, w)]))); fine.turns.push(turnsOf(player, w));
    fine.gone.push(clip.path ? clipPath(clip, f) : (clip.speed ?? 0) * f / clip.fps);
    const soles = Object.fromEntries(SIDES.map(s => { const o = solids.sole[s]; return [s, o ? { heel: moveWith(player, w, `foot_${s}`, o.heel), toe: moveWith(player, w, `foot_${s}`, o.toe) } : null]; })) as Fine['soles'][number]; fine.soles.push(soles);
    if (i % sub) continue;
    fr.world.push(w.map(m => [...m] as Mat));
    const low: Frames['low'][number] = { foot: { d: -1e9, part: '' }, body: { d: -1e9, part: '' }, arm: { d: -1e9, part: '' }, soft: { d: -1e9, part: '' } }; let x0 = 1e9, x1 = -1e9, fold: Frames['fold'][number] = { body: { share: 0, part: '' }, soft: { share: 0, part: '' }, away: { count: 0, part: '' } };
    for (const [name, o] of solids.outline) {
      const p = partAt.get(name); if (!p) continue;
      const v = a.positions.subarray(p.vertexStart * 2, (p.vertexStart + p.vertexCount) * 2), leg = /^leg_([RL])$/.exec(name)?.[1] as Side | undefined, arm = /^(arm_|hand_)/.test(name) || cx.held.has(name);
      for (let k = 0; k < o.n; k++) {
        const [x, y] = solidAt(o, k, v), foot = leg !== undefined && cx.footPoint[leg][k], g = foot ? cx.floor[leg] : near, kind = cx.soft.has(name) ? 'soft' : arm ? 'arm' : foot ? 'foot' : 'body', d = (y - g) / H;
        if (d > low[kind].d) low[kind] = { d, part: name };
        if (kind !== 'soft' && !cx.held.has(name) && y > g - T) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
      }
      const d = cx.drawn.get(name), part = rig.parts.find(q => q.name === name)!; if (!d || !d.area) continue;
      const kind = /^(head|torso|arm_[RL]|hand_[RL]|leg_[RL])$/.test(name) ? 'body' : 'soft';
      let bad = 0, out = 0; d.tris.forEach((t, i) => { const s = triCross(v, part.triangles[t * 3], part.triangles[t * 3 + 1], part.triangles[t * 3 + 2]); if (s * d.signs[t] < 0) { if (d.away[i]) out++; bad += Math.abs(triCross(part.vertices, part.triangles[t * 3], part.triangles[t * 3 + 1], part.triangles[t * 3 + 2])) / 2; } });
      if (bad / d.area > fold[kind].share) fold[kind] = { share: bad / d.area, part: name };
      if (kind === 'body' && out > fold.away.count) fold.away = { count: out, part: name };
    }
    // 발바닥 점은 윤곽에서 고른 점보다 정확하므로 디딘 곳에 넣는다.
    for (const s of SIDES) for (const k of ['heel', 'toe'] as const) { const q = soles[s]?.[k]; if (q && q[1] > cx.ground[s] - T) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); } }
    let sx = 0, sy = 0, sw = 0; for (const m of cx.mass) { const p = partAt.get(m.part); if (!p) continue; const v = a.positions.subarray(p.vertexStart * 2, (p.vertexStart + p.vertexCount) * 2); for (let k = 0; k < m.points.n; k++) { const q = solidAt(m.points, k, v); sx += q[0] * m.each; sy += q[1] * m.each; sw += m.each; } }
    let hit = 0; if (cx.face?.n) { const hp = partAt.get('head')!, hv = a.positions.subarray(hp.vertexStart * 2, (hp.vertexStart + hp.vertexCount) * 2); for (let k = 0; k < cx.face.n; k++) { const [x, y] = solidAt(cx.face, k, hv); if (cx.covers.some(c => insidePart(c, partAt.get(c.name)!, a.positions, images.get(c.name), x, y))) hit++; } }
    let over = 0, all = 0; for (const t of cx.trunk) { const p = partAt.get(t.part); if (!p) continue; const v = a.positions.subarray(p.vertexStart * 2, (p.vertexStart + p.vertexCount) * 2); for (let k = 0; k < t.points.n; k++) { const [x, y] = solidAt(t.points, k, v); all++; if (cx.limbs.some(c => insidePart(c, partAt.get(c.name)!, a.positions, images.get(c.name), x, y))) over++; } }
    fr.cross.push(all ? over / all : 0);
    fr.low.push(low); fr.touch.push(x1 >= x0 ? [x0, x1] : null); fr.com.push(sw ? sx / sw : 0); fr.comY.push(sw ? sy / sw : 0); fr.fold.push(fold); fr.face.push(cx.face?.n ? hit / cx.face.n : 0);
  }
  return { clip, n, H, fine, frames: fr };
}

/** 점 (x, y)가 파츠의 그려진 부분에 덮이는지. */
export function insidePart(p: RigPart, d: { vertexStart: number }, pos: ArrayLike<number>, im: Raster | undefined, x: number, y: number): boolean {
  if (!im) return false;
  const T = p.triangles, o = d.vertexStart;
  for (let i = 0; i < T.length; i += 3) {
    const a = (T[i] + o) * 2, b = (T[i + 1] + o) * 2, c = (T[i + 2] + o) * 2;
    const x0 = pos[a], y0 = pos[a + 1], x1 = pos[b], y1 = pos[b + 1], x2 = pos[c], y2 = pos[c + 1];
    if ((x < x0 && x < x1 && x < x2) || (x > x0 && x > x1 && x > x2) || (y < y0 && y < y1 && y < y2) || (y > y0 && y > y1 && y > y2)) continue;
    const q = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(q) < 1e-9) continue;
    const w1 = ((x - x0) * (y2 - y0) - (x2 - x0) * (y - y0)) / q, w2 = ((x1 - x0) * (y - y0) - (x - x0) * (y1 - y0)) / q;
    if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
    const A = T[i] * 2, B = T[i + 1] * 2, C = T[i + 2] * 2, w0 = 1 - w1 - w2;
    if (alphaAt(im, p.uvs[A] * w0 + p.uvs[B] * w1 + p.uvs[C] * w2, p.uvs[A + 1] * w0 + p.uvs[B + 1] * w1 + p.uvs[C + 1] * w2) >= 128) return true;
  }
  return false;
}
export { normDeg };
