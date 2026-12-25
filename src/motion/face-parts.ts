// 얼굴 파츠를 이름으로 알아보고, 기본 자세에서 겹쳐 그려 크기와 자리를 잰다. 판정은 하지 않는다. 파일 입출력 없음.
//
// 파츠 이름 규칙 (README의 "얼굴 파츠"): eye_open, eye_white, pupil, mouth, brow, jaw. 두 눈이 보이면 눈과 눈썹 이름 뒤에 _R, _L.
// 갈아 끼우는 그림은 face(표정 이름)와 slot(대신할 파츠)이 적힌 파츠다. 표정 이름: blink, blink_half, mouth_A ~ mouth_H, mouth_X, smile ...
import { Raster } from '../core/raster.js';
import { unitsPerScreenPx } from '../core/screen.js';
import { Mat, invert, Rig, RigPart } from '../player/rig.js';
import { RigClip, clipFace } from '../player/clip.js';

export type FaceRole = 'eye' | 'white' | 'pupil' | 'mouth' | 'brow' | 'jaw' | 'head';
const ROLES: Record<string, FaceRole> = { eye_open: 'eye', eye_white: 'white', pupil: 'pupil', mouth: 'mouth', brow: 'brow', jaw: 'jaw', head: 'head' };
/** 얼굴 파츠를 쌓는 순서 (뒤에서 앞으로). */
export const FACE_ORDER: FaceRole[] = ['head', 'jaw', 'white', 'pupil', 'eye', 'brow', 'mouth'];
export const roleOf = (slot: string): { role: FaceRole; side: string } | null => { const m = /^(?:(eye_open|eye_white|pupil|brow)(_[RL])?|(mouth|jaw|head))$/.exec(slot); return m ? { role: ROLES[m[1] ?? m[3]], side: m[2] ?? '' } : null; };

export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface Layer { name: string; slot: string; face?: string; role: FaceRole; side: string; img: Raster; /** 그림 → 기본 자세, 기본 자세 → 그림. */ at: Mat; inv: Mat; /** 그려진 곳의 테두리 (기본 자세). 빈 그림이면 null. */ box: Box | null }
export interface FaceModel { layers: Layer[]; /** 화면 1px이 리그에서 얼마인지. */ px: number; faces: Set<string>; /** 머리를 따라 움직이지 않아 기본 자세로 잴 수 없는 얼굴 파츠. */ loose: string[] }

/** 정점과 그림 좌표에서 아핀 변환을 되찾는다 (최소 제곱). 뒤집힌 파츠도 된다. 되찾을 수 없으면 null. */
export function placeOf(p: RigPart): Mat | null {
  if (p.place) return p.place;
  const n = p.vertices.length / 2; let mu = 0, mv = 0, mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mu += p.uvs[i * 2] / n; mv += p.uvs[i * 2 + 1] / n; mx += p.vertices[i * 2] / n; my += p.vertices[i * 2 + 1] / n; }
  let uu = 0, uv = 0, vv = 0, ux = 0, vx = 0, uy = 0, vy = 0;
  for (let i = 0; i < n; i++) { const u = p.uvs[i * 2] - mu, v = p.uvs[i * 2 + 1] - mv, x = p.vertices[i * 2] - mx, y = p.vertices[i * 2 + 1] - my; uu += u * u; uv += u * v; vv += v * v; ux += u * x; vx += v * x; uy += u * y; vy += v * y; }
  const d = uu * vv - uv * uv; if (!(Math.abs(d) > 1e-6)) return null;
  const a = (ux * vv - vx * uv) / d, c = (vx * uu - ux * uv) / d, b = (uy * vv - vy * uv) / d, e = (vy * uu - uy * uv) / d;
  return Math.abs(a * e - b * c) < 1e-9 ? null : [a, b, c, e, mx - a * mu - c * mv, my - b * mu - e * mv];
}
function inkBox(img: Raster, m: Mat): Box | null {
  const b: Box = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 }; let any = false;
  for (let v = 0; v < img.h; v++) for (let u = 0; u < img.w; u++) if (img.data[(v * img.w + u) * 4 + 3] >= 128) for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { any = true; const x = m[0] * (u + i) + m[2] * (v + j) + m[4], y = m[1] * (u + i) + m[3] * (v + j) + m[5]; b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); }
  return any ? b : null;
}
export function faceModel(rig: Rig, images: Map<string, Raster>, height: number): FaceModel {
  const layers: Layer[] = [], loose: string[] = [], add = (p: RigPart, slot: string): void => {
    const r = roleOf(slot), img = images.get(p.name), at = r && img ? placeOf(p) : null; if (!r || !img || !at) return;
    if (r.role !== 'head' && (p.bone !== 'head' || p.weights.some(w => w.length !== 2 || rig.bones[w[0]].name !== 'head'))) { loose.push(p.name); return; }
    layers.push({ name: p.name, slot, ...(p.face ? { face: p.face } : {}), ...r, img, at, inv: invert(at), box: (p.opacity ?? 1) > 0 ? inkBox(img, at) : null });
  };
  // 재생기(Character)와 같은 순서로 쌓는다.
  for (const s of rig.slots) { const base = rig.parts.find(p => p.name === s && !p.face); if (base) add(base, s); for (const p of rig.parts) if (p.face && (p.slot ?? p.name) === s) add(p, s); }
  return { layers, px: unitsPerScreenPx(height), faces: new Set(rig.parts.flatMap(p => (p.face ? [p.face] : []))), loose };
}
/** 그 표정일 때 보이는 얼굴 파츠 (뒤에서 앞으로). 재생기의 showFace와 같은 규칙. */
export function shownLayers(m: FaceModel, face: string): Layer[] { const swap = new Set(m.layers.filter(l => l.face && l.face === face).map(l => l.slot)); return m.layers.filter(l => (l.face ? l.face === face : !swap.has(l.slot)) && l.box); }

/** 실제로 보이는 표정이 이어진 구간. 캐릭터에 없는 표정은 재생기처럼 기본 얼굴('')로 본다. laps만큼 되풀이해 잇는다. */
export interface Span { from: number; to: number; face: string }
export function faceSpans(clip: RigClip, faces: ReadonlySet<string>, laps = 1): Span[] {
  const out: Span[] = [], cut = [...new Set([0, ...(clip.face ?? []).map(q => q[0]).filter(f => f > 0 && (clip.loop ? f < clip.frames : f <= clip.frames))])].sort((a, b) => a - b);
  for (let lap = 0; lap < laps; lap++) cut.forEach((f, i) => {
    const said = clipFace(clip, f), face = said !== undefined && faces.has(said) ? said : '', from = lap * clip.frames + f, to = lap * clip.frames + (cut[i + 1] ?? clip.frames), last = out[out.length - 1];
    if (last && last.face === face) last.to = to; else out.push({ from, to, face });
  });
  return out;
}

/** 화면 반 px 칸으로 나눈 자리. */
export interface Grid { x0: number; y0: number; w: number; h: number; s: number }
export const CELLS = 2;
export function gridOver(boxes: Box[], px: number, pad = 3): Grid { const s = px / CELLS, x0 = Math.min(...boxes.map(b => b.x0)) - pad * px, y0 = Math.min(...boxes.map(b => b.y0)) - pad * px; return { x0, y0, s, w: Math.ceil((Math.max(...boxes.map(b => b.x1)) + pad * px - x0) / s), h: Math.ceil((Math.max(...boxes.map(b => b.y1)) + pad * px - y0) / s) }; }
/** 칸마다 그 파츠의 색 (0xRRGGBB). 그려지지 않은 칸은 -1. */
export function paint(l: Layer, g: Grid): Int32Array {
  const out = new Int32Array(g.w * g.h).fill(-1), m = l.inv, { w, h, data } = l.img;
  for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) { const x = g.x0 + (i + 0.5) * g.s, y = g.y0 + (j + 0.5) * g.s, u = Math.floor(m[0] * x + m[2] * y + m[4]), v = Math.floor(m[1] * x + m[3] * y + m[5]); if (u < 0 || v < 0 || u >= w || v >= h) continue; const o = (v * w + u) * 4; if (data[o + 3] >= 128) out[j * g.w + i] = (data[o] << 16) | (data[o + 1] << 8) | data[o + 2]; }
  return out;
}
/** 쌓아 그린 결과: 칸마다 맨 앞의 색과, 그 파츠가 몇 번째인지. */
export function stack(ls: Layer[], g: Grid): { color: Int32Array; top: Int16Array } { const color = new Int32Array(g.w * g.h).fill(-1), top = new Int16Array(g.w * g.h).fill(-1); ls.forEach((l, k) => { const c = paint(l, g); for (let i = 0; i < c.length; i++) if (c[i] >= 0) { color[i] = c[i]; top[i] = k; } }); return { color, top }; }
export const colorGap = (a: number, b: number): number => Math.hypot((a >> 16) - (b >> 16), ((a >> 8) & 255) - ((b >> 8) & 255), (a & 255) - (b & 255));

/** inside가 0인 칸 가운데 test가 참인 칸이 inside에서 가장 멀리 나간 거리 (화면 px). */
export function beyond(g: Grid, inside: Uint8Array, test: Uint8Array): number {
  const { w, h } = g, d = Float32Array.from(inside, v => (v ? 0 : 1e6)), see = (i: number, j: number, c: number): void => { if (d[j] + c < d[i]) d[i] = d[j] + c; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x) see(i, i - 1, 1); if (y) { see(i, i - w, 1); if (x) see(i, i - w - 1, Math.SQRT2); if (x < w - 1) see(i, i - w + 1, Math.SQRT2); } }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (x < w - 1) see(i, i + 1, 1); if (y < h - 1) { see(i, i + w, 1); if (x < w - 1) see(i, i + w + 1, Math.SQRT2); if (x) see(i, i + w - 1, Math.SQRT2); } }
  let far = 0; for (let i = 0; i < d.length; i++) if (test[i] && d[i] > far) far = d[i]; return far / CELLS;
}
/** 남은 칸들이 가로로도 세로로도 이만큼 두껍다 (화면 px). 가장자리에 번진 한 줄은 얇게 나온다. */
export function thickness(g: Grid, on: Uint8Array): number {
  const { w, h } = g, runs = (n: number, m: number, at: (a: number, b: number) => number): Int32Array => { const r = new Int32Array(w * h); for (let a = 0; a < n; a++) for (let b = 0; b < m;) { if (!on[at(a, b)]) { b++; continue; } let e = b; while (e < m && on[at(a, e)]) e++; for (let k = b; k < e; k++) r[at(a, k)] = e - b; b = e; } return r; };
  const across = runs(h, w, (y, x) => y * w + x), down = runs(w, h, (x, y) => y * w + x); let best = 0; for (let i = 0; i < on.length; i++) if (on[i]) best = Math.max(best, Math.min(across[i], down[i])); return best / CELLS;
}

/** 입 그림 하나: 선 안쪽이 벌어진 높이와 그림의 두께 (화면 px). inner가 null이면 선과 안쪽을 색으로 가를 수 없는 한 색 그림. */
function mouthHeights(l: Layer, px: number): { inner: number | null; tall: number } {
  const g = gridOver([l.box!], px), c = paint(l, g), { w, h } = g, on = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && c[y * w + x] >= 0, rim: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y) && !(on(x - 1, y) && on(x + 1, y) && on(x, y - 1) && on(x, y + 1))) rim.push(c[y * w + x]);
  const mid = (sh: number): number => { const v = rim.map(q => (q >> sh) & 255).sort((a, b) => a - b); return v[v.length >> 1]; }, line = (mid(16) << 16) | (mid(8) << 8) | mid(0);
  // 선과 안쪽이 번져 섞인 칸은 가까운 쪽으로 친다.
  let inner = 0, tall = 0, most = 0; for (const q of c) if (q >= 0) most = Math.max(most, colorGap(q, line)); const cut = most > 60 ? most / 2 : 60;
  // 입꼬리 쪽은 휜 선이 두껍게 재지므로 가운데 절반만 본다.
  const a = (l.box!.x0 - g.x0) / g.s, b = (l.box!.x1 - g.x0) / g.s;
  for (let x = Math.floor(a + (b - a) / 4); x <= Math.ceil(b - (b - a) / 4); x++) {
    let y0 = -1, y1 = -1, i0 = -1, i1 = -1; for (let y = 0; y < h; y++) if (on(x, y)) { if (y0 < 0) y0 = y; y1 = y; if (colorGap(c[y * w + x], line) > cut) { if (i0 < 0) i0 = y; i1 = y; } }
    if (y0 < 0) continue;
    // 안이 비어 있는(투명한) 입도 벌어진 것으로 센다.
    for (let y = y0; y <= y1; y++) if (!on(x, y)) { if (i0 < 0 || y < i0) i0 = y; if (y > i1) i1 = y; }
    tall = Math.max(tall, y1 - y0 + 1); if (i0 >= 0) inner = Math.max(inner, i1 - i0 + 1);
  }
  return { inner: inner > 0 ? inner / CELLS : null, tall: tall / CELLS };
}
/** 입 그림마다 벌어진 높이 (화면 px). 한 색으로 그린 입은 입술 선의 두께를 다른 입에서 어림해 뺀다. */
export function openings(mouths: Array<{ key: string; layer: Layer }>, px: number): Map<string, number> {
  const got = mouths.map(m => ({ key: m.key, ...mouthHeights(m.layer, px) })), lines = got.map(q => (q.inner === null ? q.tall : Math.max(0.5, (q.tall - q.inner) / 2))), line = Math.min(...lines);
  return new Map(got.map(q => [q.key, q.inner ?? Math.max(0, q.tall - line)]));
}

/** 그림의 왼쪽 끝, 가운데, 오른쪽 끝의 높이 (기본 자세의 y). */
export function ends(l: Layer, px: number): { left: number; mid: number; right: number } {
  const g = gridOver([l.box!], px, 0), c = paint(l, g), at = (a: number, b: number): number => { let s = 0, n = 0; for (let x = Math.floor(a * g.w); x < Math.max(Math.floor(a * g.w) + 1, Math.ceil(b * g.w)); x++) for (let y = 0; y < g.h; y++) if (c[y * g.w + x] >= 0) { s += y + 0.5; n++; } return n ? g.y0 + s / n * g.s : (l.box!.y0 + l.box!.y1) / 2; };
  return { left: at(0, 0.12), mid: at(0.4, 0.6), right: at(0.88, 1) };
}
/** 두 그림의 테두리에서, 커지거나 줄어든 것이 아니라 통째로 옮겨간 거리 (화면 px). 한쪽 끝이 제자리이거나 양 끝이 반대로 움직이면 0. */
export function shiftOf(a: Box, b: Box, px: number): number {
  const one = (p: number, q: number): number => (p * q > 0 ? Math.min(Math.abs(p), Math.abs(q)) : 0); return Math.hypot(one(b.x0 - a.x0, b.x1 - a.x1), one(b.y0 - a.y0, b.y1 - a.y1)) / px;
}
