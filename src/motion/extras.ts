// 리그에 무기 뼈, 흔들리는 뼈(머리카락, 망토, 치마, 리본, 매달린 등불), 표정 자리를 더한다. 파일 입출력 없음.
// run이 만든 리그의 뼈와 관절은 바꾸지 않고, 끝에 뼈를 더하고 그 파츠의 메시만 새로 얹는다.
import { Raster } from '../core/raster.js';
import { PartPiece } from '../core/split.js';
import { gridMesh, MeshFrame } from '../core/mesh.js';
import { Rig, RigBone, RigPart, RigPlayer, RigSpring, RigWeapon, rigHeight, apply, invert, normDeg } from '../player/rig.js';
import { FlipAnswer, Side } from './format.js';
import { FACE_ORDER, roleOf } from './face-parts.js';

export type SoftKind = 'hair' | 'cape' | 'skirt' | 'ribbon' | 'hang' | 'none';
export type Pt = [number, number];

export interface WeaponSetup {
  part: string;
  hand: Side;
  /** 쥐는 자리와 끝 (파츠 그림의 px). 없으면 윤곽에서 어림한다. */
  grip?: Pt; tip?: Pt;
  scale?: number;
}
export interface PlaceSetup {
  /** 파츠 그림에서 붙는 자리 (px). */
  at: Pt;
  /** 몸의 어디에: 관절 이름(neck, hip, shoulder_R ...)이나 뼈 이름. */
  on: string;
  /** 어느 뼈를 따라 움직일지. 없으면 관절에 맞게 정한다. */
  bone?: string;
  scale?: number; rot?: number;
  /** 그리는 순서: 맨 뒤, 맨 앞, 또는 어느 파츠의 바로 앞이나 뒤. */
  layer?: 'back' | 'front' | { over?: string; under?: string };
}

/** 비서가 고칠 수 있는 꾸밈 설정 (setup.json). */
export interface Setup {
  weapons?: WeaponSetup[];
  /** 파츠 이름 → 흔들리는 종류. none이면 흔들지 않는다. */
  soft?: Record<string, SoftKind>;
  /** 리그에서 빠진 파츠를 놓을 자리. */
  place?: Record<string, PlaceSetup>;
  /** 게임에서 쓰지 않을 파츠 (다른 모습의 무기처럼 겹쳐 붙은 것). */
  drop?: string[];
  /** 표정 이름 → 그림 파일 (head.png와 같은 크기로 그린 머리 그림). 얼굴 파츠만 갈아 끼우려면 {파츠 이름: 그림 파일}, 끌 파츠는 null. */
  faces?: Record<string, string | Record<string, string | null>>;
  /** 대사에 쓰는 입 그림이 따르는 입 모양 표. */
  mouths?: Rig['mouths'];
  /** 동작 묶음 이름. */
  style?: string;
  /** 주로 쓰는 무기를 쥔 손. */
  main?: Side;
  /** 캐릭터의 키 (m). 걷는 빠르기(사11)와 점프 중력(아5)을 잴 때만 쓴다. */
  heightM?: number;
  /** 왼쪽을 볼 때 그림을 뒤집어도 되는지에 대한 답. 없으면 묻는다. */
  flip?: FlipAnswer;
}

export interface ExtrasNote { code: string; part?: string; message: string }
export interface ExtrasResult { rig: Rig; notes: ExtrasNote[]; setup: Setup; guessed: string[] }

/** 파츠 그림 한 장을 조각으로. */
export function pieceOf(img: Raster, id = 0): PartPiece {
  const mask = new Uint8Array(img.w * img.h);
  let area = 0, sx = 0, sy = 0;
  for (let p = 0; p < mask.length; p++) if (img.data[p * 4 + 3] >= 128) { mask[p] = 1; area++; sx += p % img.w; sy += (p / img.w) | 0; }
  return { id, box: { x: 0, y: 0, w: img.w, h: img.h }, image: img, mask, area, cx: area ? sx / area : 0, cy: area ? sy / area : 0 };
}

/** 그림 px → 리그 좌표의 닮음 변환 x' = a u - b v + tx, y' = b u + a v + ty */
export interface Sim { a: number; b: number; tx: number; ty: number }
export const simApply = (m: Sim, u: number, v: number): Pt => [m.a * u - m.b * v + m.tx, m.b * u + m.a * v + m.ty];
export const simInvert = (m: Sim, x: number, y: number): Pt => { const d = m.a * m.a + m.b * m.b, dx = x - m.tx, dy = y - m.ty; return [(m.a * dx + m.b * dy) / d, (-m.b * dx + m.a * dy) / d]; };
export const simAt = (from: Pt, to: Pt, scale: number, deg: number): Sim => { const r = deg * Math.PI / 180, a = scale * Math.cos(r), b = scale * Math.sin(r); return { a, b, tx: to[0] - (a * from[0] - b * from[1]), ty: to[1] - (b * from[0] + a * from[1]) }; };

/** 정점과 그림 좌표에서 닮음 변환을 되찾는다 (최소 제곱). */
export function simOfPart(p: RigPart): Sim {
  const n = p.vertices.length / 2;
  let mu = 0, mv = 0, mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mu += p.uvs[i * 2]; mv += p.uvs[i * 2 + 1]; mx += p.vertices[i * 2]; my += p.vertices[i * 2 + 1]; }
  mu /= n; mv /= n; mx /= n; my /= n;
  let s = 0, a = 0, b = 0;
  for (let i = 0; i < n; i++) { const u = p.uvs[i * 2] - mu, v = p.uvs[i * 2 + 1] - mv, x = p.vertices[i * 2] - mx, y = p.vertices[i * 2 + 1] - my; s += u * u + v * v; a += u * x + v * y; b += u * y - v * x; }
  a /= s || 1; b /= s || 1;
  return { a, b, tx: mx - (a * mu - b * mv), ty: my - (b * mu + a * mv) };
}

const smooth = (v: number): number => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };
const deg = (dx: number, dy: number): number => Math.atan2(dy, dx) * 180 / Math.PI;
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** 이름으로 흔들리는 종류를 어림한다. */
export function guessSoft(name: string): SoftKind {
  const n = name.toLowerCase();
  if (/^hair/.test(n)) return 'hair';
  if (/hat|cap$|hood|모자/.test(n)) return 'hair';
  if (/cape|cloak|mantle|망토/.test(n)) return 'cape';
  if (/skirt|coat|치마/.test(n)) return 'skirt';
  if (/ribbon|scarf|sash|cloth|tassel|braid|band|tail|리본|스카프/.test(n)) return 'ribbon';
  if (/lantern|lamp|bell|charm|등불|방울/.test(n)) return 'hang';
  return 'none';
}

/** 가늘고 긴 파츠의 축과 양 끝, 가장 넓은 자리. */
export function weaponAxis(piece: PartPiece): { ends: [Pt, Pt]; length: number; wideAt: number; width: number } {
  const { w } = piece.box, m = piece.mask;
  let sxx = 0, sxy = 0, syy = 0, n = 0;
  for (let p = 0; p < m.length; p++) if (m[p]) { const x = p % w - piece.cx, y = ((p / w) | 0) - piece.cy; sxx += x * x; sxy += x * y; syy += y * y; n++; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th);
  let t0 = 1e9, t1 = -1e9;
  for (let p = 0; p < m.length; p++) if (m[p]) { const t = (p % w - piece.cx) * ux + (((p / w) | 0) - piece.cy) * uy; if (t < t0) t0 = t; if (t > t1) t1 = t; }
  const L = t1 - t0, B = 24, wid = new Array(B).fill(0), mid = new Array(B).fill(0);
  for (let p = 0; p < m.length; p++) if (m[p]) { const x = p % w - piece.cx, y = ((p / w) | 0) - piece.cy, k = Math.min(B - 1, Math.floor((x * ux + y * uy - t0) / L * B)); wid[k]++; mid[k] += -x * uy + y * ux; }
  const at = (k: number, t: number): Pt => { const s = wid[k] ? mid[k] / wid[k] : 0; return [piece.cx + t * ux - s * uy, piece.cy + t * uy + s * ux]; };
  let wk = 0; for (let k = 1; k < B; k++) if (wid[k] > wid[wk]) wk = k;
  return { ends: [at(0, t0), at(B - 1, t1)], length: L, wideAt: (wk + 0.5) / B, width: wid[wk] / (L / B) };
}

interface Build { rig: Rig; player: RigPlayer; notes: ExtrasNote[]; H: number }

/** 부모 뼈의 기본 자세에서 (x, y)에 각도 angle인 뼈를 더한다. */
function addBone(b: Build, name: string, parent: string, x: number, y: number, angle: number, len: number): number {
  const pi = b.rig.bones.findIndex(q => q.name === parent);
  if (pi < 0) throw new Error(`뼈 ${name}를 붙일 ${parent}가 없어요.`);
  const pm = b.player.restWorld[pi], [lx, ly] = apply(invert(pm), x, y);
  const bone: RigBone = { name, parent, x: r3(lx), y: r3(ly), rot: r3(normDeg(angle - deg(pm[0], pm[1]))), len: r3(len) };
  b.rig.bones.push(bone);
  b.player = new RigPlayer(b.rig);
  return b.rig.bones.length - 1;
}

const jointPoint = (rig: Rig, player: RigPlayer, on: string): Pt | null => {
  const j = rig.joints.find(q => q.name === on);
  if (j) return [j.x, j.y];
  return player.index.has(on) ? player.bonePoint(on, player.restWorld) : null;
};

/** 파츠의 메시를 새로 얹는다. weight는 정점마다 [뼈 번호, 무게, ...]를 낸다. */
function remesh(b: Build, name: string, image: string, piece: PartPiece, m: Sim, frame: MeshFrame, cell: number, main: string, weight: (x: number, y: number) => number[]): RigPart {
  const g = gridMesh(piece, frame, cell);
  const vertices: number[] = [], weights: number[][] = [];
  for (let i = 0; i < g.vertices.length; i += 2) {
    const [x, y] = simApply(m, g.vertices[i], g.vertices[i + 1]);
    vertices.push(Math.round(x * 100) / 100, Math.round(y * 100) / 100);
    const w = weight(x, y); let s = 0;
    for (let k = 1; k < w.length; k += 2) { w[k] = Math.round(w[k] * 10000) / 10000; s += w[k]; }
    const keep: number[] = []; for (let k = 0; k < w.length; k += 2) if (w[k + 1] > 0.002) keep.push(w[k], w[k + 1]); else s -= w[k + 1];
    keep[1] = Math.round((keep[1] + 1 - s) * 10000) / 10000;
    weights.push(keep);
  }
  return { name, image, size: [piece.box.w, piece.box.h], bone: main, vertices, uvs: g.uvs.map(v => Math.round(v * 100) / 100), triangles: g.triangles, weights };
}

const SPRING: Record<Exclude<SoftKind, 'none'>, Omit<RigSpring, 'name' | 'bones'>> = {
  hair: { freq: 2.6, damp: 0.42, drag: 0.22, limit: 24 },
  ribbon: { freq: 1.7, damp: 0.32, drag: 0.4, limit: 70 },
  cape: { freq: 1.5, damp: 0.5, drag: 0.4, limit: 34 },
  skirt: { freq: 2.4, damp: 0.5, drag: 0.16, limit: 45 },
  hang: { freq: 1.4, damp: 0.16, drag: 0.12, limit: 75, hang: true },
};

/** 흔들리는 뼈 줄을 만들고 그 파츠의 메시를 바꾼다. 흔들 만큼 길지 않으면 null. */
function softPart(b: Build, part: RigPart, piece: PartPiece, m: Sim, kind: Exclude<SoftKind, 'none'>, parentBone: string): RigPart | null {
  const { rig, H } = b, w = piece.box.w, step = Math.max(1, Math.round(Math.sqrt(piece.area / 3000)));
  const pts: Pt[] = [];
  for (let y = 0; y < piece.box.h; y += step) for (let x = 0; x < w; x += step) if (piece.mask[y * w + x]) pts.push(simApply(m, x + 0.5, y + 0.5));
  if (pts.length < 20) return null;
  const pi = b.player.index.get(parentBone)!;
  const mean = (f: (p: Pt) => boolean): Pt | null => { let sx = 0, sy = 0, n = 0; for (const p of pts) if (f(p)) { sx += p[0]; sy += p[1]; n++; } return n ? [sx / n, sy / n] : null; };
  const sc = Math.hypot(m.a, m.b), ang0 = Math.atan2(m.b, m.a);
  const top = Math.min(...pts.map(p => p[1])), bottom = Math.max(...pts.map(p => p[1]));

  if (kind === 'hang') {
    // 매달린 것: 고리(맨 위) 둘레로 통째로 돈다.
    const hook = mean(p => p[1] < top + (bottom - top) * 0.06)!;
    const c = mean(() => true)!;
    const i = addBone(b, `${part.name}_1`, parentBone, hook[0], hook[1], 90, bottom - hook[1]);
    void c;
    (rig.springs ??= []).push({ name: part.name, bones: [`${part.name}_1`], ...SPRING.hang });
    return { ...part, bone: `${part.name}_1`, weights: part.weights.map(() => [i, 1]) };
  }

  if (kind === 'skirt' || kind === 'cape') {
    // 넓은 천: 앞자락과 뒷자락 두 줄로 나눠, 줄마다 제 뿌리에서 돈다. 한 줄로 돌리면 넓은 천의 안쪽이 접힌다.
    const y0 = top + (kind === 'cape' ? H * 0.07 : (bottom - top) * 0.08), D = bottom - y0;
    if (D < H * 0.04) return null;
    /** 높이 y에서 천의 왼쪽 끝과 오른쪽 끝. */
    const rows: Array<[number, number]> = [], R = 24;
    for (let k = 0; k <= R; k++) { const y = y0 + D * k / R, near = pts.filter(p => Math.abs(p[1] - y) < D / R * 0.8).map(p => p[0]); rows.push(near.length ? [Math.min(...near), Math.max(...near)] : rows[k - 1] ?? [pts[0][0], pts[0][0]]); }
    // 밑단 아래로 한쪽 자락만 내려온 곳에서는 폭이 갑자기 좁아진다. 뼈 줄이 반대쪽으로 건너가지 않게 바로 위의 폭을 지킨다.
    for (let k = Math.ceil(R / 2); k <= R; k++) if (rows[k][1] - rows[k][0] < (rows[k - 1][1] - rows[k - 1][0]) * 0.75) rows[k] = rows[k - 1];
    const span = (y: number): [number, number] => { const t = Math.max(0, Math.min(R - 1e-6, (y - y0) / D * R)), q = Math.floor(t), u = t - q; return [rows[q][0] + (rows[q + 1][0] - rows[q][0]) * u, rows[q][1] + (rows[q + 1][1] - rows[q][1]) * u]; };
    const n = kind === 'skirt' ? 1 : Math.max(1, Math.min(3, Math.round(D / (H * 0.13)))), idx: number[][] = [];
    const legs = ['leg_R_up', 'leg_L_up'].filter(q => b.player.index.has(q));
    for (const front of [true, false]) {
      const at = (k: number): Pt => { const y = y0 + D * k / n, [a, c] = span(y); return [a + (c - a) * (front ? 0.82 : 0.18), y]; }, col: number[] = [], names: string[] = [];
      for (let k = 0; k < n; k++) {
        const p = at(k), q = at(k + 1), nm = `${part.name}_${front ? 'F' : 'B'}${n > 1 ? k + 1 : ''}`;
        col.push(addBone(b, nm, k === 0 ? parentBone : names[k - 1], p[0], p[1], deg(q[0] - p[0], q[1] - p[1]), Math.hypot(q[0] - p[0], q[1] - p[1]))); names.push(nm);
      }
      idx.push(col);
      (rig.springs ??= []).push({ name: `${part.name}_${front ? 'F' : 'B'}`, bones: names, ...SPRING[kind], ...(kind === 'skirt' ? { push: { bones: legs, share: 0.62, dir: (front ? -1 : 1) as 1 | -1 } } : {}) });
    }
    return remesh(b, part.name, part.image, piece, m, { ox: piece.cx, oy: piece.cy, ux: Math.sin(ang0), uy: Math.cos(ang0) }, Math.max(8, D / sc / (n * 3 + 4)), parentBone, (x, y) => {
      const s = (y - y0) / D * n, st: number[] = [], [a, c] = span(y), f = smooth((x - a) / Math.max(1, c - a));
      for (let k = 0; k < n; k++) st.push(k === 0 ? smooth(s / (n === 1 ? 0.7 : 0.9)) : smooth((s - k + 0.5)));
      const out = [pi, 1 - st[0]];
      for (let k = 0; k < n; k++) { const w = st[k] - (st[k + 1] ?? 0); out.push(idx[0][k], w * f, idx[1][k], w * (1 - f)); }
      return out;
    });
  }

  // 줄로 늘어지는 것: 뿌리에서 떨어진 거리 d에 따라 뼈를 나눈다.
  let dist: (p: Pt) => number;
  if (kind === 'hair') {
    // 머리 가운데에서 머리통 크기만큼은 단단히 두고, 그 바깥만 흔든다.
    const hp = rig.parts.find(p => p.name === 'head');
    let c: Pt = [b.player.bonePoint('head', b.player.restWorld)[0], b.player.bonePoint('head', b.player.restWorld)[1] - H * 0.12], R = H * 0.1;
    if (hp) { let hx0 = 1e9, hx1 = -1e9, hy0 = 1e9, hy1 = -1e9; for (let i = 0; i < hp.vertices.length; i += 2) { hx0 = Math.min(hx0, hp.vertices[i]); hx1 = Math.max(hx1, hp.vertices[i]); hy0 = Math.min(hy0, hp.vertices[i + 1]); hy1 = Math.max(hy1, hp.vertices[i + 1]); } c = [(hx0 + hx1) / 2, hy0 + (hy1 - hy0) * 0.42]; R = (hx1 - hx0) * 0.5; }
    // 위로 솟은 머리카락은 흔들지 않는다 (아래와 옆으로 늘어진 것만).
    dist = p => { const dx = p[0] - c[0], dy = p[1] - c[1]; return dy < -R * 0.75 ? 0 : Math.max(0, Math.hypot(dx, dy) - R); };
  } else {
    // 리본: 붙은 쪽에서 가장 가까운 점이 뿌리.
    const pb = b.player.bonePoint(parentBone, b.player.restWorld), o: Pt = parentBone === 'head' ? [pb[0], pb[1] - H * 0.12] : pb;
    let a = pts[0], best = 1e18; for (const p of pts) { const q = (p[0] - o[0]) ** 2 + (p[1] - o[1]) ** 2 + (p[1] - top) ** 2 * 0.5; if (q < best) { best = q; a = p; } }
    const root = a; dist = p => Math.max(0, Math.hypot(p[0] - root[0], p[1] - root[1]) - H * 0.015);
  }
  const ds = pts.map(dist).sort((x, y) => x - y), D = ds[Math.floor(ds.length * 0.985)];
  if (D < H * (kind === 'hair' ? 0.035 : 0.05)) return null;
  const n = Math.max(1, Math.min(3, Math.round(D / (H * 0.1)))), node: Pt[] = [];
  for (let k = 0; k <= n; k++) { const at = D * k / n; node.push(mean(p => { const d = dist(p); return k === 0 ? d > 0 && d < D * 0.16 : Math.abs(d - at) < D / n * 0.28; }) ?? node[k - 1] ?? pts[0]); }
  const idx: number[] = [], names: string[] = [];
  for (let k = 0; k < n; k++) {
    const nm = `${part.name}_${k + 1}`, dx = node[k + 1][0] - node[k][0], dy = node[k + 1][1] - node[k][1];
    idx.push(addBone(b, nm, k === 0 ? parentBone : names[k - 1], node[k][0], node[k][1], deg(dx, dy), Math.max(H * 0.02, Math.hypot(dx, dy)))); names.push(nm);
  }
  (rig.springs ??= []).push({ name: part.name, bones: names, ...SPRING[kind] });
  const dirU: Pt = [node[n][0] - node[0][0], node[n][1] - node[0][1]], l = Math.hypot(...dirU) || 1;
  const ux = (Math.cos(-ang0) * dirU[0] - Math.sin(-ang0) * dirU[1]) / l, uy = (Math.sin(-ang0) * dirU[0] + Math.cos(-ang0) * dirU[1]) / l;
  return remesh(b, part.name, part.image, piece, m, { ox: piece.cx, oy: piece.cy, ux, uy }, Math.max(8, Math.min(D / n / sc / 2.2, Math.max(piece.box.w, piece.box.h) / 7)), parentBone, (x, y) => {
    const s = dist([x, y]) / D * n, st: number[] = [];
    for (let k = 0; k < n; k++) st.push(k === 0 ? smooth(s / 0.8) : smooth((s - k + 0.45) / 0.9));
    const out = [pi, 1 - st[0]];
    for (let k = 0; k < n; k++) out.push(idx[k], st[k] - (st[k + 1] ?? 0));
    return out;
  });
}

const boneOfJoint: Record<string, string> = { neck: 'chest', hip: 'hip', hip_R: 'hip', hip_L: 'hip', shoulder_R: 'chest', shoulder_L: 'chest', wrist_R: 'hand_R', wrist_L: 'hand_L' };

export interface ExtrasInput {
  rig: Rig;
  /** 파츠 이름 → 그림. 리그에서 빠진 파츠도 넣는다. */
  images: Map<string, Raster>;
  setup: Setup;
  /** 답 파일의 attach (파츠 → 붙는 곳). */
  attach?: Record<string, string>;
  /** 표정 이름 → 그림 (이미 읽은 것). 파츠만 바꾸는 표정은 파츠 이름 → 그림. */
  faces?: Map<string, Raster | Map<string, Raster>>;
}

/** 얼굴 파츠(눈, 입, 눈썹)만 갈아 끼우는 표정. 같은 크기로 그린 그림을 대신할 파츠와 같은 자리에 놓고, 벌린 입이 잘리지 않게 메시는 새로 얹는다. */
function faceSlots(b: Build, face: string, pics: Map<string, Raster>): void {
  let any = false;
  for (const [slot, im] of pics) {
    const old = b.rig.parts.find(p => p.name === slot); if (!old) { b.notes.push({ code: 'FACE_SLOT', part: face, message: `표정 ${face}가 갈아 끼울 파츠 ${slot}가 리그에 없어요. setup.json의 place로 먼저 얼굴에 놓아 주세요.` }); continue; }
    const k = im.w / old.size[0]; if (Math.abs(im.h / old.size[1] - k) > 0.02 * k) { b.notes.push({ code: 'FACE_SIZE', part: face, message: `표정 ${face}의 그림 비율이 ${slot}.png(${old.size.join('x')})와 달라요 (${im.w}x${im.h}). 같은 비율로 그려 주세요.` }); continue; }
    const name = `face_${face}_${slot}`, image = `faces/${face}_${slot}`, pc = pieceOf(im), rigid = old.weights.every(w => w.length === 2 && w[0] === old.weights[0][0]);
    let p: RigPart = { ...old, image, size: [im.w, im.h], uvs: old.uvs.map(v => Math.round(v * k * 100) / 100) };
    if (pc.area && rigid) { const m = simOfPart(old); p = remesh(b, name, image, pc, { ...m, a: m.a / k, b: m.b / k }, { ox: pc.cx, oy: pc.cy, ux: 0, uy: 1 }, Math.max(24, Math.max(im.w, im.h) / 6), old.bone, () => [old.weights[0][0], 1]); }
    delete p.place; b.rig.parts.push({ ...p, name, face, slot }); any = true;
  }
  if (any) (b.rig.faces ??= []).push(face);
}

/** 무기, 흔들리는 뼈, 표정을 더한 새 리그를 만든다. 받은 리그는 바꾸지 않는다. */
export function addExtras(inp: ExtrasInput): ExtrasResult {
  const rig = JSON.parse(JSON.stringify(inp.rig)) as Rig;
  rig.height = rigHeight(rig);
  const b: Build = { rig, player: new RigPlayer(rig), notes: [], H: rig.bounds.y1 - rig.bounds.y0 };
  const attach = inp.attach ?? {}, guessed: string[] = [];
  const done: Setup = { weapons: [], soft: {}, place: {} };
  const partOf = (n: string): RigPart | undefined => rig.parts.find(p => p.name === n);
  const piece = (n: string): PartPiece | null => { const im = inp.images.get(n); return im ? pieceOf(im) : null; };
  const setPart = (p: RigPart): void => { const i = rig.parts.findIndex(q => q.name === p.name); if (i >= 0) rig.parts[i] = p; else rig.parts.push(p); };
  const insertSlot = (name: string, layer: PlaceSetup['layer'], fallback: 'back' | 'front'): void => {
    if (rig.slots.includes(name)) return;
    const L = layer ?? fallback;
    if (L === 'back') rig.slots.unshift(name); else if (L === 'front') rig.slots.push(name);
    else { const ref = L.over ?? L.under ?? '', i = rig.slots.indexOf(ref); rig.slots.splice(i < 0 ? 0 : L.over ? i + 1 : i, 0, name); }
  };

  // 0) 안 쓰는 파츠를 뺀다.
  const drop = new Set(inp.setup.drop ?? []);
  rig.parts = rig.parts.filter(p => !drop.has(p.name)); rig.slots = rig.slots.filter(n => !drop.has(n));
  if (drop.size) { inp = { ...inp, images: new Map([...inp.images].filter(([n]) => !drop.has(n))) }; done.drop = [...drop]; }

  // 1) 무기: 설정에 없으면 attach가 손을 가리키는 소품을 무기로 본다.
  const weapons: WeaponSetup[] = [...(inp.setup.weapons ?? [])];
  for (const [p, to] of Object.entries(attach)) {
    const m = /^hand_([RL])$/.exec(to);
    if (m && inp.images.has(p) && !weapons.some(w => w.part === p) && !weapons.some(w => w.hand === m[1])) { weapons.push({ part: p, hand: m[1] as Side }); guessed.push(p); }
  }
  for (const p of rig.parts) { const m = /^hand_([RL])$/.exec(p.bone); if (m && p.name !== p.bone && !weapons.some(w => w.part === p.name || w.hand === m[1]) && !attach[p.name]?.length) { weapons.push({ part: p.name, hand: m[1] as Side }); guessed.push(p.name); } }
  for (const w of weapons) {
    const pc = piece(w.part), hb = `hand_${w.hand}`, hi = b.player.index.get(hb);
    if (!pc || hi === undefined) { b.notes.push({ code: 'WEAPON_MISSING', part: w.part, message: `무기 ${w.part}의 그림이나 ${hb} 뼈가 없어 건너뛰었어요.` }); continue; }
    const grip = b.player.bonePoint(hb, b.player.restWorld, rig.bones[hi].len);
    const had = partOf(w.part), ax = weaponAxis(pc);
    let m: Sim, gp: Pt, tp: Pt;
    if (had && !w.grip) { m = simOfPart(had); gp = simInvert(m, grip[0], grip[1]); }
    else { gp = w.grip ?? [0, 0]; m = { a: 1, b: 0, tx: 0, ty: 0 }; }
    // 끝: 설정에 없으면, 길면 쥔 자리에서 먼 쪽, 비슷하면 위쪽.
    if (!had && !w.grip) {
      // 어림: 장대는 가운데 조금 아래, 짧은 무기는 가장 넓은 곳(날밑이나 자루 머리)에 가까운 끝에서 쥔다.
      const pole = ax.length > b.H * 0.62, far = ax.wideAt > 0.5 ? 1 : 0;
      const guardNear = Math.min(ax.wideAt, 1 - ax.wideAt);
      const head = pole || guardNear < 0.1 ? far : 1 - far; // 넓은 곳이 끝에 붙어 있으면 그쪽이 머리
      const h = ax.ends[head], t = ax.ends[1 - head], k = pole ? 0.42 : Math.max(0.1, Math.min(0.2, guardNear * 0.6));
      gp = [t[0] + (h[0] - t[0]) * k, t[1] + (h[1] - t[1]) * k]; tp = w.tip ?? h;
      if (!guessed.includes(w.part)) guessed.push(w.part);
    } else if (w.tip) tp = w.tip;
    else {
      const d = ax.ends.map(e => Math.hypot(e[0] - gp[0], e[1] - gp[1])), i = d[0] > d[1] ? 0 : 1;
      if (Math.min(...d) / Math.max(...d) > 0.8 && had) { const ys = ax.ends.map(e => simApply(m, e[0], e[1])[1]); tp = ax.ends[ys[0] < ys[1] ? 0 : 1]; } else tp = ax.ends[i];
    }
    if (!had || w.grip) {
      // 새로 쥐여 준다: 손목이 편할 때 무기가 아래팔과 직각이 되게.
      const lo = b.player.index.get(`arm_${w.hand}_lo`)!, want = b.player.restAngle[lo] - 90, now = deg(tp[0] - gp[0], tp[1] - gp[1]);
      m = simAt(gp, grip, w.scale ?? 1, want - now);
    }
    const tipR = simApply(m, tp[0], tp[1]), reach = Math.hypot(tipR[0] - grip[0], tipR[1] - grip[1]);
    const bn = `weapon_${w.hand}`, bi = addBone(b, bn, hb, grip[0], grip[1], deg(tipR[0] - grip[0], tipR[1] - grip[1]), reach);
    const image = had?.image ?? `../../parts/${w.part}.png`;
    const au = deg(ax.ends[1][0] - ax.ends[0][0], ax.ends[1][1] - ax.ends[0][1]) * Math.PI / 180;
    setPart(had && !w.grip ? { ...had, bone: bn, weights: had.weights.map(() => [bi, 1]) }
      : remesh(b, w.part, image, pc, m, { ox: pc.cx, oy: pc.cy, ux: Math.cos(au), uy: Math.sin(au) }, Math.max(24, ax.length / 6), bn, () => [bi, 1]));
    if (!rig.slots.includes(w.part)) insertSlot(w.part, { under: `arm_${w.hand}` }, 'front');
    (rig.weapons ??= []).push({ part: w.part, bone: bn, hand: w.hand, reach: r3(reach) } as RigWeapon);
    const rd = (p: Pt): Pt => [Math.round(p[0]), Math.round(p[1])];
    done.weapons!.push({ part: w.part, hand: w.hand, grip: rd(gp), tip: rd(tp), scale: r3(Math.hypot(m.a, m.b)) });
  }
  const weaponBone = (part: string): string | undefined => rig.weapons?.find(w => w.part === part)?.bone;

  // 2) 리그에서 빠진 파츠를 놓는다 (설정에 적은 것, 이름으로 알 수 있는 망토와 치마).
  const places: Record<string, PlaceSetup> = { ...(inp.setup.place ?? {}) };
  for (const [n] of inp.images) {
    if (partOf(n) || places[n] || rig.weapons?.some(w => w.part === n)) continue;
    const kind = inp.setup.soft?.[n] ?? guessSoft(n), pc = piece(n)!;
    if (kind !== 'cape' && kind !== 'skirt') continue;
    // 위쪽 가장자리의 가운데를 목이나 골반에 맞춘다.
    let sx = 0, c = 0, y0 = 1e9; for (let p = 0; p < pc.mask.length; p++) if (pc.mask[p]) { y0 = Math.floor(p / pc.box.w); break; }
    for (let p = 0; p < pc.mask.length; p++) if (pc.mask[p] && Math.floor(p / pc.box.w) < y0 + pc.box.h * 0.08) { sx += p % pc.box.w; c++; }
    places[n] = kind === 'cape' ? { at: [Math.round(sx / Math.max(1, c)), y0], on: 'neck', layer: 'back' } : { at: [Math.round(sx / Math.max(1, c)), y0], on: 'chest', bone: 'hip', layer: { over: 'torso' } };
    guessed.push(n);
  }
  for (const [n, pl] of Object.entries(places)) {
    const pc = piece(n), at = jointPoint(rig, b.player, pl.on);
    if (!pc || !at) { b.notes.push({ code: 'PLACE_FAILED', part: n, message: `${n}을 놓을 그림이나 자리(${pl.on})를 찾지 못했어요.` }); continue; }
    const m = simAt(pl.at, at, pl.scale ?? 1, pl.rot ?? 0), bone = pl.bone ?? boneOfJoint[pl.on] ?? pl.on, bi = b.player.index.get(bone);
    if (bi === undefined) { b.notes.push({ code: 'PLACE_FAILED', part: n, message: `${n}을 붙일 뼈 ${bone}가 없어요.` }); continue; }
    setPart(remesh(b, n, partOf(n)?.image ?? `../../parts/${n}.png`, pc, m, { ox: pc.cx, oy: pc.cy, ux: 0, uy: 1 }, Math.max(24, Math.max(pc.box.w, pc.box.h) / 6), bone, () => [bi, 1]));
    insertSlot(n, pl.layer, 'back');
    done.place![n] = pl;
  }

  // 2-1) 얼굴 파츠(눈, 입, 눈썹): head.png와 같은 크기의 그림에 제자리에 그린 것이면 머리에 겹쳐 놓는다. 크기가 다르면 place로 놓아야 한다.
  const face0 = partOf('head'), order = (n: string): number => FACE_ORDER.indexOf(roleOf(n)?.role ?? 'head');
  if (face0) for (const n of [...inp.images.keys()].filter(q => order(q) > 0 && !partOf(q)).sort((p, q) => order(q) - order(p) || (p < q ? 1 : -1))) {
    const pc = piece(n)!, k = pc.box.w / face0.size[0], hi = b.player.index.get('head'); if (!pc.area || hi === undefined) continue;
    if (Math.abs(pc.box.h / face0.size[1] - k) > 0.02 * k) { b.notes.push({ code: 'FACE_PART_SIZE', part: n, message: `얼굴 파츠 ${n}의 그림 비율이 head.png(${face0.size.join('x')})와 달라 자리를 알 수 없어요 (${pc.box.w}x${pc.box.h}). 같은 크기의 투명한 그림에 제자리에 그리거나 setup.json의 place로 놓아 주세요.` }); continue; }
    const m = simOfPart(face0); setPart(remesh(b, n, `../../parts/${n}.png`, pc, { ...m, a: m.a / k, b: m.b / k }, { ox: pc.cx, oy: pc.cy, ux: 0, uy: 1 }, Math.max(24, Math.max(pc.box.w, pc.box.h) / 6), 'head', () => [hi, 1])); insertSlot(n, { over: 'head' }, 'front');
  }

  // 3) 다른 소품에 붙은 소품은 그 소품의 뼈를 따라간다.
  for (const [p, to] of Object.entries(attach)) {
    const pt = partOf(p), wb = weaponBone(to) ?? (partOf(to) && !/^(head|torso|hand_[RL])$/.test(to) ? partOf(to)!.bone : undefined);
    if (pt && wb && !weaponBone(p)) { const i = b.player.index.get(wb)!; setPart({ ...pt, bone: wb, weights: pt.weights.map(() => [i, 1]) }); }
  }

  // 4) 흔들리는 파츠.
  for (const p of [...rig.parts]) {
    if (/^(head|torso|arm_|hand_|leg_)/.test(p.name) || weaponBone(p.name)) continue;
    const kind = inp.setup.soft?.[p.name] ?? guessSoft(p.name);
    done.soft![p.name] = kind;
    const pc = piece(p.name);
    if (kind === 'none' || !pc) continue;
    let parent = p.bone;
    if (kind === 'skirt' && parent === 'chest') parent = 'hip';
    const np = softPart(b, p, pc, simOfPart(p), kind, parent);
    if (np) setPart(np); else b.notes.push({ code: 'SOFT_TOO_SHORT', part: p.name, message: `${p.name}은 늘어진 부분이 짧아 흔들지 않아요.` });
  }

  // 5) 표정: 머리 그림을 통째로 갈아 끼운다. 메시는 머리 것을 그대로 쓴다.
  const head = partOf('head');
  for (const [face, im] of inp.faces ?? []) {
    if (im instanceof Map) { faceSlots(b, face, im); continue; }
    if (!head) break;
    const k = im.w / head.size[0];
    if (Math.abs(im.h / head.size[1] - k) > 0.02 * k) { b.notes.push({ code: 'FACE_SIZE', part: face, message: `표정 ${face}의 그림 비율이 head.png(${head.size.join('x')})와 달라요 (${im.w}x${im.h}). 같은 비율로 그려 주세요.` }); continue; }
    rig.parts.push({ ...head, name: `face_${face}`, face, slot: 'head', image: `faces/${face}`, size: [im.w, im.h], uvs: head.uvs.map(v => Math.round(v * k * 100) / 100) });
    (rig.faces ??= []).push(face);
  }
  if (inp.setup.mouths) rig.mouths = done.mouths = inp.setup.mouths;
  done.style = inp.setup.style; done.main = inp.setup.main; if (inp.setup.heightM !== undefined) done.heightM = inp.setup.heightM;
  // 테두리 상자를 새 파츠까지 넓힌다. 키(바닥에서 정수리)는 run이 잰 값을 그대로 쓴다.
  for (const p of rig.parts) for (let i = 0; i < p.vertices.length; i += 2) { rig.bounds.x0 = Math.min(rig.bounds.x0, Math.floor(p.vertices[i])); rig.bounds.x1 = Math.max(rig.bounds.x1, Math.ceil(p.vertices[i])); rig.bounds.y0 = Math.min(rig.bounds.y0, Math.floor(p.vertices[i + 1])); rig.bounds.y1 = Math.max(rig.bounds.y1, Math.ceil(p.vertices[i + 1])); }
  return { rig, notes: b.notes, setup: done, guessed };
}
