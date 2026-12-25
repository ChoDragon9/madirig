// 리그에 입힌 동작을 숫자로 검사한다. 게임 재생기가 실제로 내는 정점을 잰다. 파일 입출력 없음.
import { Raster } from '../core/raster.js';
import { Rig, RigPart, RigPlayer, rigHeight, normDeg } from '../player/rig.js';
import { RigClip } from '../player/clip.js';
import { Character, Actor } from '../player/actor.js';
import { SIDES, Side } from './format.js';
import { Solids, SolidPoints, bindPoints, solidAt, moveWith } from './solid.js';
import type { FitStats } from './fit.js';

/** 기준 하나. source가 없으면 임시 기준이다: 재서 알려 주기만 하고 합격을 가르지 않는다. basis는 참고한 글이지만 합격선의 출처는 아닌 것. */
export interface MotionLimit { value: number; unit: string; about: string; source?: string; basis?: string }
/**
 * 합격과 알림을 가르는 기준은 모두 이 표에 있다. 고치면 여기 숫자와 출처, tests/motion-check.test.ts의 경계를 함께 고친다.
 * 근거를 찾지 못한 값은 source를 비워 둔다. 그런 값은 우리가 눈으로 보고 정한 임시 값이라 합격과 불합격을 가르지 않는다.
 */
export const MOTION_LIMITS = {
  wrist: { value: 54, unit: '도', about: '손목이 아래팔에서 꺾인 각도', source: 'Ryu 외 1991, Functional ranges of motion of the wrist joint (J Hand Surg 16(3)): 일상 동작을 모두 하는 데 굽힘 54도, 폄 60도' },
  slideTotal: { value: 0.0124, unit: '키', about: '한 번 디디는 동안 발이 밀려난 거리. 넘으면 보이는 것이 분명하다는 뜻이고, 안 넘는다고 안 보인다는 뜻은 아니다', source: 'Pražák, Hoyet, O\'Sullivan 2011, Perceptual evaluation of footskate cleanup (SCA): 대부분의 조건에서 21mm보다 작은 미끄러짐도 알아챘다. 키 1.7m로 나눔' },
  slideSpeed: { value: 0.118, unit: '키/초', about: '디딘 발이 미끄러지는 빠르기의 최댓값', basis: 'NVIDIA Kimodo benchmark의 foot_skate_ratio가 미끄러진 프레임을 세는 문턱 0.2m/s를 키 1.7m로 나눔. 세는 문턱일 뿐 합격선이 아니라서 임시로 둔다' },
  floor: { value: 0.02, unit: '키', about: '몸과 무기가 바닥 아래로 내려간 깊이' },
  floorSoft: { value: 0.12, unit: '키', about: '천과 머리카락이 바닥 아래로 내려간 깊이' },
  face: { value: 0.3, unit: '초', about: '팔이나 무기가 얼굴을 가린 채 이어진 시간' },
  fold: { value: 0.02, unit: '파츠 넓이의 몫', about: '뒤집힌 삼각형의 넓이', basis: '뒤집힘이 없는 변형이 되려면 0이어야 한다 (Schüller 외 2013, Locally Injective Mappings). 눈에 띄는 넓이의 근거는 찾지 못했다' },
  jump: { value: 30, unit: '도', about: '한 프레임 만에 튀었다 돌아온 각도, 도는 동작의 이음매' },
  jumpFast: { value: 45, unit: '도', about: '같은 것을 무기, 손, 아래팔, 정강이, 발에서' },
  snap: { value: 60, unit: '도', about: '골반, 몸통, 머리, 넓적다리가 1/30초 만에 돈 각도' },
  snapArm: { value: 120, unit: '도', about: '위팔이 1/30초 만에 돈 각도' },
  snapMove: { value: 0.2, unit: '키', about: '골반이 1/30초 만에 옮겨진 거리' },
  cut: { value: 45, unit: '도', about: '원래 동작이 관절 범위를 넘어 잘라낸 각도. 크면 원래 동작과 다른 자세가 된다' },
  knee: { value: 0.3, unit: '넓적다리 길이', about: '걸을 때 무릎이 고관절에서 내려온 정도' },
  kneeRun: { value: 0, unit: '넓적다리 길이', about: '달릴 때 무릎이 고관절에서 내려온 정도' },
  windup: { value: 0.03, unit: '키', about: '때리기 전에 반대쪽으로 물러난 거리' },
} as const satisfies Record<string, MotionLimit>;
export type MotionLimitKey = keyof typeof MOTION_LIMITS;
/** 합격선이 아니라 재는 방법을 정하는 값. 이 값이 바뀌면 같은 동작도 다르게 재진다. */
export const MOTION_MEASURES = {
  touch: { value: 0.0076, unit: '키', about: '발이 이보다 바닥에 가까우면 닿은 것으로 본다', source: 'Winter 1992, Foot Trajectory in Human Gait (Phys Ther 72(1)): 걸을 때 발끝이 지나가는 높이가 평균 1.29cm. 그보다 낮으면 옮기는 발이 아니다. 키 1.7m로 나눔' },
  gravity: { value: Math.round(9.81 / 1.7 * 100) / 100, unit: '키/초²', about: '두 발이 다 떠 있는 시간이면 올라야 하는 높이(중력 × 시간² ÷ 8)를 구하는 값', source: '던져진 물체의 높이 식. 중력 9.81m/s²를 키 1.7m로 나눔' },
  glide: { value: 0.5, unit: '올라야 하는 높이의 몫', about: '두 발이 이만큼도 오르지 않으면 뛴 것이 아니라 떠서 미끄러지는 것으로 보고 낮은 발을 디딘 발로 잰다' },
  standLean: { value: 35, unit: '도', about: '골반이 이보다 기울면 누웠거나 구르는 것으로 보고 발 미끄러짐을 재지 않는다' },
  standHip: { value: 0.6, unit: '선 자세의 골반 높이', about: '골반이 이보다 낮으면 주저앉은 것으로 보고 발 미끄러짐을 재지 않는다' },
  faceShare: { value: 0.5, unit: '얼굴의 몫', about: '얼굴이 이만큼 가려지면 가린 것으로 센다' },
  runSplit: { value: 2.6, unit: '다리 길이/초', about: '이보다 빠르면 달리기로 보고 무릎 기준을 바꾼다' },
  strikeMove: { value: 0.04, unit: '키', about: '때리는 순간 세 프레임 동안 이만큼 움직인 손과 무기만 준비 동작을 잰다' },
} as const satisfies Record<string, MotionLimit>;

export type MotionCheckKey = 'wrist' | 'grip' | 'cut' | 'slide' | 'skate' | 'snap' | 'floor' | 'face' | 'fold' | 'jump' | 'knee' | 'windup';
export interface MotionCheckLine { key: MotionCheckKey; label: string; value: number; text: string; /** 기준 안에 있는지. */ pass: boolean; /** 임시 기준이라 합격을 가르지 않는다. */ provisional?: true; /** 기준 없이 잰 값만 적는다. */ info?: true; /** 어느 파츠나 뼈, 몇 번째 프레임인지. */ where?: string }
/** pass는 근거가 있는 기준만으로 정한다. watch는 임시 기준을 넘은 항목이다. */
export interface MotionReport { name: string; title?: string; pass: boolean; watch: MotionCheckKey[]; checks: MotionCheckLine[]; clamped?: number; over?: Record<string, number> }

export interface CheckContext {
  rig: Rig;
  player: RigPlayer;
  character: Character;
  solids: Solids;
  images: Map<string, Raster>;
  ground: Record<Side, number>;
  H: number;
  /** 얼굴 살갗 점. */
  face: SolidPoints | null;
  /** 파츠마다 그림이 있는 삼각형 번호와 기본 자세 넓이. */
  drawn: Map<string, { tris: number[]; area: number; signs: Int8Array }>;
}

const alphaAt = (im: Raster, u: number, v: number): number => { const x = Math.floor(u), y = Math.floor(v); return x < 0 || y < 0 || x >= im.w || y >= im.h ? 0 : im.data[(y * im.w + x) * 4 + 3]; };
const cross = (v: ArrayLike<number>, a: number, b: number, c: number): number => (v[b * 2] - v[a * 2]) * (v[c * 2 + 1] - v[a * 2 + 1]) - (v[c * 2] - v[a * 2]) * (v[b * 2 + 1] - v[a * 2 + 1]);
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

export function checkContext(rig: Rig, character: Character, solids: Solids, images: Map<string, Raster>, ground: Record<Side, number>): CheckContext {
  const player = new RigPlayer(rig), head = rig.parts.find(p => p.name === 'head'), him = images.get('head');
  const drawn: CheckContext['drawn'] = new Map();
  for (const p of rig.parts) {
    const im = images.get(p.name); if (!im) continue;
    const tris: number[] = []; let area = 0; const signs = new Int8Array(p.triangles.length / 3);
    for (let i = 0; i < p.triangles.length; i += 3) {
      const [a, b, c] = [p.triangles[i], p.triangles[i + 1], p.triangles[i + 2]], s = cross(p.vertices, a, b, c); signs[i / 3] = Math.sign(s);
      let n = 0; for (const [w1, w2] of [[1 / 3, 1 / 3], [0.6, 0.2], [0.2, 0.6], [0.2, 0.2]]) { const w0 = 1 - w1 - w2; if (alphaAt(im, p.uvs[a * 2] * w0 + p.uvs[b * 2] * w1 + p.uvs[c * 2] * w2, p.uvs[a * 2 + 1] * w0 + p.uvs[b * 2 + 1] * w1 + p.uvs[c * 2 + 1] * w2) >= 128) n++; }
      if (n >= 2) { tris.push(i / 3); area += Math.abs(s) / 2; }
    }
    drawn.set(p.name, { tris, area, signs });
  }
  return { rig, player, character, solids, images, ground, H: rigHeight(rig), face: head && him ? facePoints(head, him) : null, drawn };
}

const pct = (v: number, d = 1): string => `${(v * 100).toFixed(d)}%`;

/** 동작 하나를 끝까지 재생하면서 잰다. */
export function checkClip(cx: CheckContext, clip: RigClip, stats?: FitStats): MotionReport {
  const { rig, player, character, solids, images, H } = cx;
  if (character.data.clips[clip.name] !== clip) character.data.clips[clip.name] = clip;
  const n = clip.loop ? clip.frames : clip.frames + 1, dt = 1 / clip.fps;
  const a: Actor = character.actor();
  a.play(clip.name, { fade: 0 });
  if (clip.loop) for (let f = 0; f < n * 2; f++) a.update(dt); // 흔들림이 자리 잡게 두 바퀴 돌린다.
  const L = MOTION_LIMITS, Q = MOTION_MEASURES, slot = new Map(rig.slots.map((s, i) => [s, i]));
  const partAt = new Map(character.parts.map(p => [p.name, p]));
  const springBones = new Set((rig.springs ?? []).flatMap(s => s.bones));
  const soft = new Set(rig.parts.filter(p => p.weights.some(w => { for (let k = 0; k < w.length; k += 2) if (springBones.has(rig.bones[w[k]].name)) return true; return false; }) && !(rig.springs ?? []).some(s => s.hang && s.bones.includes(p.bone))).map(p => p.name));
  const under = (b: string, top: string): boolean => { for (let q: string | null = b; q; q = rig.bones[player.index.get(q)!].parent) if (q === top) return true; return false; };
  const covers = rig.parts.filter(p => !p.face && /^(arm_|hand_)/.test(p.name) || rig.weapons?.some(w => under(p.bone, w.bone))).filter(p => (slot.get(p.name) ?? 0) > (slot.get('head') ?? 0));

  let wrist = 0, wristAt = '', grip = 0, gripAt = '', slideN = 0, slideMax = 0, slideTotal = 0, slideAt = '', totalAt = '', floor = 0, floorAt = '', floorSoft = 0, softAt = '', fold = 0, foldAt = '', foldCount = 0, faceRun = 0, faceBest = 0, faceAt = '';
  const faceCover: number[] = [], angles: number[][] = [], soles: Array<Record<Side, { heel: [number, number]; toe: [number, number] } | null>> = [], strike: Array<Array<[number, number]>> = [], knees: number[] = [];
  const animated = rig.bones.map((b, i) => [b.name, i] as [string, number]).filter(([b]) => !springBones.has(b) && !/_(el|kn)$/.test(b));
  const stands: boolean[] = [], restHip = player.bonePoint('hip', player.restWorld)[1];

  for (let f = 0; f < n; f++) {
    if (f > 0) a.update(dt);
    const w = a.worldMatrices();
    angles.push(animated.map(([, i]) => Math.atan2(w[i][1], w[i][0]) * 180 / Math.PI));
    for (const s of SIDES) { const v = Math.abs(clip.rot[`hand_${s}`]?.[f] ?? 0); if (v > wrist) { wrist = v; wristAt = `hand_${s} ${f}프레임`; } const g = Math.abs(normDeg(clip.rot[`weapon_${s}`]?.[f] ?? 0)); if (g > grip) { grip = g; gripAt = `weapon_${s} ${f}프레임`; } }
    soles.push(Object.fromEntries(SIDES.map(s => { const o = solids.sole[s]; return [s, o ? { heel: moveWith(player, w, `foot_${s}`, o.heel), toe: moveWith(player, w, `foot_${s}`, o.toe) } : null]; })) as Record<Side, { heel: [number, number]; toe: [number, number] } | null>);
    const hip = player.bonePoint('hip', w);
    strike.push([...(rig.weapons ?? []).map(q => player.bonePoint(q.bone, w, q.reach)), ...SIDES.filter(s => player.index.has(`hand_${s}`)).map(s => player.bonePoint(`hand_${s}`, w))].map(p => [p[0] - hip[0], p[1] - hip[1]]));
    // 누웠거나 주저앉은 자세에서는 발이 끌리는 것이 자연스러우니 재지 않는다.
    stands.push(Math.abs(clip.rot.hip?.[f] ?? 0) < Q.standLean.value && hip[1] < restHip * Q.standHip.value);
    knees.push(Math.min(...SIDES.map(s => { const h = player.bonePoint(`leg_${s}_up`, w), k = player.bonePoint(`leg_${s}_lo`, w); return (k[1] - h[1]) / Math.max(1, Math.hypot(k[0] - h[0], k[1] - h[1])); })));
    // 바닥 아래로 내려간 곳, 접힌 삼각형.
    for (const [name, o] of solids.outline) {
      const p = partAt.get(name); if (!p) continue;
      const v = a.positions.subarray(p.vertexStart * 2, (p.vertexStart + p.vertexCount) * 2);
      for (let i = 0; i < o.n; i++) {
        const d = solidAt(o, i, v)[1] / H;
        if (soft.has(name)) { if (d > floorSoft) { floorSoft = d; softAt = `${name} ${f}프레임`; } } else if (d > floor) { floor = d; floorAt = `${name} ${f}프레임`; }
      }
      const d = cx.drawn.get(name), part = rig.parts.find(q => q.name === name)!;
      if (!d || !d.area) continue;
      let bad = 0, cnt = 0;
      for (const t of d.tris) { const s = cross(v, part.triangles[t * 3], part.triangles[t * 3 + 1], part.triangles[t * 3 + 2]); if (s * d.signs[t] < 0) { cnt++; bad += Math.abs(cross(part.vertices, part.triangles[t * 3], part.triangles[t * 3 + 1], part.triangles[t * 3 + 2])) / 2; } }
      if (bad / d.area > fold) { fold = bad / d.area; foldAt = `${name} ${f}프레임`; } foldCount = Math.max(foldCount, cnt);
    }
    // 얼굴을 가린 몫.
    if (cx.face && cx.face.n) {
      const hp = partAt.get('head')!, hv = a.positions.subarray(hp.vertexStart * 2, (hp.vertexStart + hp.vertexCount) * 2);
      let hit = 0;
      for (let i = 0; i < cx.face.n; i++) { const [x, y] = solidAt(cx.face, i, hv); if (covers.some(c => insidePart(c, partAt.get(c.name)!, a.positions, images.get(c.name), x, y))) hit++; }
      const share = hit / cx.face.n; faceCover.push(share);
    }
  }
  // 얼굴: 이어서 가린 시간. 도는 동작은 두 바퀴를 이어 본다.
  const fc = clip.loop ? [...faceCover, ...faceCover] : faceCover;
  fc.forEach((s, f) => { if (s >= Q.faceShare.value) { faceRun++; if (faceRun > faceBest) { faceBest = faceRun; faceAt = `${(f - faceRun + 1) % Math.max(1, n)}프레임부터`; } } else faceRun = 0; });
  const faceSec = Math.min(faceBest, n) / clip.fps;
  // 발: 바닥에 닿은 발과, 두 발 가운데 더 낮은 발은 디딘 발이다. 닿은 점이 세상에서 움직인 만큼이 미끄러짐이다.
  // 맞추기가 어느 발을 디딘 것으로 보았는지는 묻지 않는다. 검사는 그려진 자리만 본다. 두 발을 살짝 띄워 놓고 미끄러지는 것도 잡는다.
  const pairs = clip.loop ? n : n - 1, go = (f: number): number => (clip.path ? clip.path[f + 1] - clip.path[f] : (clip.speed ?? 0) / clip.fps);
  const up = (f: number, s: Side, k: 'heel' | 'toe'): number => { const p = soles[f][s]; return p ? (cx.ground[s] - p[k][1]) / H : 1e9; }, high = (f: number, s: Side): number => Math.min(up(f, s, 'heel'), up(f, s, 'toe'));
  const lower = (f: number): number => Math.min(high(f, 'R'), high(f, 'L')), glide = new Array(n).fill(false) as boolean[];
  for (let f0 = 0; f0 < n; f0++) {
    // 두 발이 다 떠 있는 동안 [f0, e]. 앞뒤로 디딘 때가 있는 것만 본다.
    if (lower(f0) < Q.touch.value || (clip.loop ? lower((f0 - 1 + n) % n) >= Q.touch.value : f0 === 0 || lower(f0 - 1) >= Q.touch.value)) continue;
    let k = 1, top = lower(f0); while (k < n && (clip.loop || f0 + k < n) && lower((f0 + k) % n) >= Q.touch.value) { top = Math.max(top, lower((f0 + k) % n)); k++; }
    if (!clip.loop && f0 + k >= n) continue;
    // 꼭대기가 프레임 사이에 올 수 있어, 프레임에서 보이는 가장 높은 자리로 견준다.
    if (top < Q.gravity.value * ((k + 1) / clip.fps) ** 2 / 8 * (1 - 1 / (k + 1) ** 2) * Q.glide.value) for (let i = 0; i < k; i++) glide[(f0 + i) % n] = true;
  }
  for (const s of SIDES) {
    const o: Side = s === 'R' ? 'L' : 'R'; let run = 0, len = 0; // 한 번 디디는 동안 밀려난 거리. 도는 동작은 이음매를 넘겨 이어 잰다.
    for (let i = 0; i < (clip.loop ? pairs * 2 : pairs); i++) {
      const f = i % n, g = (f + 1) % n, p = soles[f][s], q = soles[g][s];
      let best: number | null = null;
      if (p && q && stands[f] && stands[g]) {
        const on = (i: number, k: 'heel' | 'toe'): boolean => up(i, s, k) < Q.touch.value || (glide[i] && high(i, s) <= high(i, o));
        for (const k of ['heel', 'toe'] as const) if (on(f, k) && on(g, k)) { const d = q[k][0] - p[k][0] + go(f); if (best === null || Math.abs(d) < Math.abs(best)) best = d; }
      }
      if (best === null) { run = 0; len = 0; continue; }
      if (i < pairs) { slideN++; const v = Math.abs(best) / H * clip.fps; if (v > slideMax) { slideMax = v; slideAt = `foot_${s} ${f}프레임`; } }
      run += best; if (++len <= n && Math.abs(run) / H > slideTotal) { slideTotal = Math.abs(run) / H; totalAt = `foot_${s} ${f}프레임`; }
    }
  }
  // 튐: 한 프레임 만에 갔다가 바로 돌아온 각도, 도는 동작의 이음매.
  let jump = 0, jumpAt = '', snap = 0, snapAt = '', snapMove = 0, moveAt = '';
  const d = (i: number, k: number): number => normDeg(angles[(i + 1) % n][k] - angles[i % n][k]);
  for (let k = 0; k < animated.length; k++) for (let f = 0; f < pairs; f++) {
    const x = d(f, k), y = clip.loop || f + 1 < pairs ? d(f + 1, k) : 0;
    // 한쪽으로만 뚝 돌아간 각도. 휘두르는 손과 무기는 본래 빨라서 큰 뼈만 본다.
    if (/^(hip|chest|head|arm_._up|leg_._up)$/.test(animated[k][0]) ) { const q = Math.abs(x) * clip.fps / 30 * (/^arm/.test(animated[k][0]) ? L.snap.value / L.snapArm.value : 1); if (q > snap) { snap = q; snapAt = `${animated[k][0]} ${(f + 1) % n}프레임`; } }
    const v = x * y < 0 ? Math.min(Math.abs(x), Math.abs(y)) : 0;
    // 봐 주는 폭이 다른 뼈를 한 값으로 견주게, 합격선에 대한 비로 바꿔 적는다.
    const scale = L.jump.value / (/^(weapon_|arm_._lo|hand_|leg_._lo|foot_)/.test(animated[k][0]) ? L.jumpFast.value : L.jump.value);
    if (v * scale > jump) { jump = v * scale; jumpAt = `${animated[k][0]} ${(f + 1) % n}프레임`; }
    if (clip.loop && f === n - 1) { const e = Math.abs(x - (d(f - 1 + n, k) + d(0, k)) / 2) * scale; if (e > jump) { jump = e; jumpAt = `${animated[k][0]} 이음매`; } }
  }

  for (let f = 0; f < pairs; f++) { const m = clip.move?.hip; if (!m) break; const g = (f + 1) % n, v = Math.hypot(m[0][g] - m[0][f], m[1][g] - m[1][f]) / H * clip.fps / 30; if (v > snapMove) { snapMove = v; moveAt = `hip ${g}프레임`; } }

  const checks: MotionCheckLine[] = [];
  const put = (key: MotionCheckKey, label: string, value: number, text: string, pass: boolean, limits: MotionLimitKey[], where = ''): void => {
    const loose = limits.some(k => !('source' in L[k])), line = limits.map(k => { const q = L[k] as MotionLimit; return `${q.value}${q.unit}`; }).join(', ');
    checks.push({ key, label, value: Math.round(value * 10000) / 10000, text: `${text} (${loose ? '임시 기준' : '기준'} ${line})`, pass, ...(loose ? { provisional: true as const } : {}), ...(where ? { where } : {}) });
  };
  put('wrist', '손목 꺾임', wrist, `가장 큰 각도 ${wrist.toFixed(0)}도`, wrist <= L.wrist.value, ['wrist'], wristAt);
  if (grip > 0.5) checks.push({ key: 'grip', label: '쥔 손 안에서 무기가 돈 각도', value: Math.round(grip), text: `기본 자세에서 가장 크게 ${grip.toFixed(0)}도 (기준 없음, 잰 값만)`, pass: true, info: true, where: gripAt });
  if (stats) { const [b, v] = Object.entries(stats.over).reduce((m, e) => (e[1] > m[1] ? e : m), ['', 0]); put('cut', '관절 범위를 넘어 잘라낸 각도', v, `가장 크게 ${v}도`, v <= L.cut.value, ['cut'], b); }
  if (slideN) {
    put('slide', '발 미끄러짐', slideTotal, `한 번 디디는 동안 키의 ${pct(slideTotal, 2)} 밀려남`, slideTotal <= L.slideTotal.value, ['slideTotal'], totalAt);
    put('skate', '디딘 발의 빠르기', slideMax, `디딘 발이 가장 빠를 때 초당 키의 ${pct(slideMax)}`, slideMax <= L.slideSpeed.value, ['slideSpeed'], slideAt);
  }
  // 나아가는 동작인데 디딘 발이 한 번도 없으면 미끄러짐을 잴 수 없다. 잴 수 없는 것을 합격으로 치지 않는다.
  else if (clip.speed) checks.push({ key: 'slide', label: '발 미끄러짐', value: 1, text: '나아가는 동작인데 발이 바닥을 한 번도 딛지 않음 (디딘 발이 없어 잴 수 없음)', pass: false });
  // 재지 못한 것은 재지 못했다고 적는다.
  else checks.push({ key: 'slide', label: '발 미끄러짐', value: 0, text: stands.some(Boolean) ? '재지 못함: 발이 바닥에 닿지 않는 동작' : '재지 못함: 몸이 눕거나 크게 기운 동작', pass: true, info: true });
  put('floor', '바닥 아래로 내려감', floor, `몸과 무기는 가장 깊이 키의 ${pct(floor)}, 천과 머리카락은 ${pct(floorSoft)}`, floor <= L.floor.value && floorSoft <= L.floorSoft.value, ['floor', 'floorSoft'], floor <= L.floor.value ? softAt : floorAt);
  if (cx.face?.n) put('face', '얼굴 가림', faceSec, `얼굴의 절반 넘게 가린 채 이어진 시간 ${faceSec.toFixed(2)}초`, faceSec <= L.face.value + 1e-6, ['face'], faceAt);
  put('fold', '접힌 그림', fold, `뒤집힌 삼각형이 파츠 넓이의 ${pct(fold)}, 가장 많을 때 ${foldCount}개`, fold <= L.fold.value, ['fold'], foldAt);
  put('jump', '갑자기 튐', jump, `한 프레임 만에 튀었다 돌아온 각도 ${jump.toFixed(0)}도`, jump <= L.jump.value, ['jump'], jumpAt);
  put('snap', '한 번에 뚝 돌거나 옮겨감', snap, `1/30초 만에 가장 크게 ${(snap * (snapAt.startsWith('arm') ? L.snapArm.value / L.snap.value : 1)).toFixed(0)}도 돌고 키의 ${pct(snapMove)} 옮겨감`, snap <= L.snap.value && snapMove <= L.snapMove.value, ['snap', 'snapArm', 'snapMove'], snap > L.snap.value ? snapAt : moveAt);
  if (clip.speed) {
    const leg = SIDES.reduce((s, q) => s + rig.bones[player.index.get(`leg_${q}_up`)!].len + rig.bones[player.index.get(`leg_${q}_lo`)!].len, 0) / 2;
    const run = clip.speed / leg > Q.runSplit.value, key: MotionLimitKey = run ? 'kneeRun' : 'knee', lim = L[key].value, k = Math.min(...knees);
    put('knee', '무릎 높이', k, `무릎이 고관절보다 넓적다리의 ${pct(k, 0)}만큼 아래까지만 올라옴, ${run ? '달리기' : '걷기'}`, k >= lim, [key], `${knees.indexOf(k)}프레임`);
  }
  // 던지는 동작은 날아가 맞는 때가 아니라 손을 떠나는 때를 본다.
  const hit = clip.events?.find(e => e.name === 'throw') ?? clip.events?.find(e => e.name === 'hit');
  if (hit && !clip.loop && hit.f >= 2) {
    // 때리는 순간 크게 움직이는 손이나 무기 끝마다, 때리는 쪽 반대로 물러났던 거리를 잰다.
    const h = Math.round(hit.f); let back = 0, at = 0;
    for (let q = 0; q < strike[0].length; q++) {
      const p1 = strike[h][q], p0 = strike[Math.max(0, h - 3)][q], vx2 = p1[0] - p0[0], vy2 = p1[1] - p0[1], l = Math.hypot(vx2, vy2);
      if (l < H * Q.strikeMove.value) continue;
      for (let f = 0; f < h; f++) { const b = ((strike[0][q][0] - strike[f][q][0]) * vx2 + (strike[0][q][1] - strike[f][q][1]) * vy2) / l / H; if (b > back) { back = b; at = f; } }
    }
    put('windup', '때리기 전 준비 동작', back, `때리는 쪽 반대로 키의 ${pct(back)} 물러남, 때리는 순간 ${(hit.f / clip.fps).toFixed(2)}초`, back >= L.windup.value, ['windup'], `${at}프레임`);
  }
  return { name: clip.name, ...(clip.title ? { title: clip.title } : {}), pass: checks.every(c => c.pass || c.provisional), watch: checks.filter(c => !c.pass && c.provisional).map(c => c.key), checks, ...(stats ? { clamped: Math.round(stats.clamped * 1000) / 1000, over: stats.over } : {}) };
}

/** 점 (x, y)가 파츠의 그려진 부분에 덮이는지. */
function insidePart(p: RigPart, d: { vertexStart: number }, pos: Float32Array, im: Raster | undefined, x: number, y: number): boolean {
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
