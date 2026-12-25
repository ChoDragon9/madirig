// 파츠 가장자리에 남은 배경색 테(기준표 가10)와, 기준 그림에 없는데 관절을 가로지르는 선(다8)을 잰다. 파일 입출력 없음.
//
// 둘 다 캐릭터가 가장 크게 보일 때(키 520px)의 화면 px로 줄여서 잰다. 화면에서 안 보이는 테와 선은 문제로 치지 않는다.
// 둘 다 합격선이 임시라서 오류를 내지 않는다. 넘으면 경고이고, 그림을 보고 답해야 풀린다.
import { Lab, RGB, rgbToLab, deltaE } from '../core/color.js';
import { Raster, newRaster } from '../core/raster.js';
import { insideDistance } from '../core/split.js';
import type { PartPiece } from '../core/split.js';
import { Built, BuiltJoint, Xf, xfApply, xfInvert } from '../core/assemble.js';
import { CheckLine, Limit, checkLine } from '../core/verdict.js';
import { toScreenPx } from '../core/screen.js';

const SZAFIR = 'Szafir 2018 표 2 (0.05도, 약 2px 두께): 떨어진 두 선의 색 차이를 절반이 알아채는 값을 옮겨 씀. https://par.nsf.gov/servlets/purl/10074616';
/** 가는 선의 색 차이가 보이는 값 (L*, a*, b*). 떨어진 두 선에서 잰 것이라, 맞붙은 테에는 옮겨 쓴 값이다. */
export const VISIBLE_L: Limit = { value: 15.35, unit: 'L*', about: '가는 선의 밝기 차이가 보이는 값', source: SZAFIR };
export const VISIBLE_A: Limit = { value: 13.92, unit: 'a*', about: '가는 선의 붉음과 초록 차이가 보이는 값', source: SZAFIR };
export const VISIBLE_B: Limit = { value: 19.47, unit: 'b*', about: '가는 선의 노랑과 파랑 차이가 보이는 값', source: SZAFIR };
/** 세 축을 합치는 식의 합격선. 출처가 없다. */
export const FRINGE_MIX: Limit = { value: 1, unit: '배', about: '√((ΔL/15.35)² + (Δa/13.92)² + (Δb/19.47)²)', basis: '축마다의 값은 Szafir 2018, 합치는 식은 만든 것이라 임시' };
/** 테가 이만큼 이어져야 센다. 출처가 없다. */
export const FRINGE_RUN: Limit = { value: 4, unit: '화면 px', about: '배경색 테가 이어진 길이' };
/** 새로 생긴 선이 관절 폭의 이만큼을 넘게 가로지르면 본다. 출처가 없다. */
export const LINE_ACROSS: Limit = { value: 0.5, unit: '폭의 몫', about: '기준 그림에 없는 선이 관절을 가로지른 길이', basis: '관절의 선을 덮어 없애는 방식만 Toon Boom Patch Articulation에 있다' };

/** 두 색의 차이가 보이는 값의 몇 배인지. */
export const visibleTimes = (a: Lab, b: Lab): number => Math.hypot((a[0] - b[0]) / VISIBLE_L.value, (a[1] - b[1]) / VISIBLE_A.value, (a[2] - b[2]) / VISIBLE_B.value);

// ---------------------------------------------------------------- 가10

/** 테로 보는 깊이 (화면 px). 출처의 두께 2.3px에서. */
const BAND = 2;
/** 1px 두께의 테는 출처의 실험에 없어서 판정하지 않는다: 이어진 테의 평균 두께가 이보다 얇으면 숫자만 적는다 (임시). */
const THICK = 1.5;
/** 안쪽 색으로 쓰는 점의 깊이와, 찾는 거리 (화면 px, 임시). */
const INNER = 4, REACH = 5;
/** 안쪽 색과 배경색의 차이가 보이는 값의 이 배수보다 작으면, 배경색이 절반 섞여도 보이는 값을 못 넘어서 가릴 수 없다. */
const ALIKE = 2;
/** 배경이 이보다 어두우면(L*) 외곽선이나 그늘과 가릴 수 없다 (임시). */
const DARK_KEY = 30;
/** 안쪽 색, 검은 외곽선, 배경색을 섞어 설명되지 않는 몫이 이보다 크면 배경색이 섞인 것이 아니라 다른 색이다 (임시). */
const MISFIT = 0.25;
/**
 * 배경색이 섞인 점은 제 색상도 배경색 쪽을 향한다: Lab의 (a*, b*) 방향이 배경색과 이만큼은 같아야 센다 (코사인, 임시).
 * 붉은 갈색 외곽선은 검정에 자홍이 조금 섞인 색으로도 풀려서, 이 조건이 없으면 자홍 배경의 멀쩡한 실제 그림이 걸렸다.
 */
const SAME_HUE = 0.8;
/** 흰색, 회색 배경은 색상이 없어 섞인 몫으로 본다 (임시). 색상이 있다고 보는 색의 진하기도 임시. */
const SHARE = 0.25, COLORED = 20;
/** 재지 못한 가장자리가 이보다 많으면 그 파츠는 판정하지 않는다 (임시). */
const LOST = 0.5;

/** 그림을 k배(1 이하)로 줄인다. 알파를 곱한 평균이라 투명한 점의 색은 섞이지 않는다. */
function shrink(r: Raster, k: number): Raster {
  if (k >= 1) return r;
  const w = Math.ceil(r.w * k), h = Math.ceil(r.h * k), sum = new Float64Array(w * h * 5), out = newRaster(w, h);
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    const s = (y * r.w + x) * 4, d = (Math.floor(y * k) * w + Math.floor(x * k)) * 5, a = r.data[s + 3];
    sum[d] += r.data[s] * a; sum[d + 1] += r.data[s + 1] * a; sum[d + 2] += r.data[s + 2] * a; sum[d + 3] += a; sum[d + 4]++;
  }
  for (let p = 0; p < w * h; p++) {
    const a = sum[p * 5 + 3]; if (!a) continue;
    for (let c = 0; c < 3; c++) out.data[p * 4 + c] = sum[p * 5 + c] / a;
    out.data[p * 4 + 3] = a / sum[p * 5 + 4];
  }
  return out;
}

/**
 * 가장자리 색 p에 배경색 key가 얼마나 보이게 섞였는지 (보이는 값의 배수). inner는 바로 안쪽 색, alpha는 0..1.
 * p를 "안쪽 색 + 검은 외곽선 + 배경색"이 섞인 것으로 풀고, 배경색을 뺀 색과 견준다. 그래서 검은 외곽선은 배경색으로 세지 않는다.
 * 검은 바탕과 흰 바탕에 올려 보고 더 잘 보이는 쪽을 낸다. 이 안쪽 색으로는 p를 설명할 수 없으면 NaN (깨끗하다는 뜻이 아니다).
 */
export function keyShift(p: RGB, inner: RGB, key: RGB, alpha = 1): number {
  const dot = (a: RGB, b: RGB): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const ii = dot(inner, inner), kk = dot(key, key), ik = dot(inner, key), pi = dot(p, inner), pk = dot(p, key), det = ii * kk - ik * ik;
  if (kk < 1) return 0;
  let a = det > 1 ? (pi * kk - pk * ik) / det : 0, c = det > 1 ? (pk * ii - pi * ik) / det : pk / kk;
  if (a < 0) { a = 0; c = pk / kk; }
  // 섞은 몫의 합은 1을 넘지 못한다. 안쪽보다 밝은 색(검은 옷의 금테)은 여기서 맞지 않게 되어 빠진다.
  if (a + c > 1) { const d = inner.map((v, n) => v - key[n]) as RGB, dd = dot(d, d); a = dd > 1 ? Math.max(0, Math.min(1, dot(p.map((v, n) => v - key[n]) as RGB, d) / dd)) : 1; c = 1 - a; }
  if (c <= 0) return 0;
  const K = rgbToLab(...key), P = rgbToLab(...p), kc = Math.hypot(K[1], K[2]);
  if (kc < COLORED ? c < SHARE : K[1] * P[1] + K[2] * P[2] < SAME_HUE * kc * Math.hypot(P[1], P[2])) return 0;
  c = Math.min(1, c);
  const miss = Math.hypot(...p.map((v, n) => v - a * inner[n] - c * key[n]));
  if (miss > MISFIT * Math.sqrt(dot(p, p))) return NaN;
  const lit = c > 0.8 ? 1 : Math.min(1, a / (1 - c)), clean = inner.map(v => v * lit) as RGB;
  const on = (q: RGB, bg: number): Lab => { const v = q.map(x => x * alpha + bg * (1 - alpha)); return rgbToLab(v[0], v[1], v[2]); };
  return Math.max(...[0, 255].map(bg => visibleTimes(on(p, bg), on(clean, bg))));
}

export interface Fringe {
  /** 이어진 배경색 테 가운데 가장 긴 것 (화면 px). 두께가 THICK에 못 미치는 것은 thin에 따로 센다. */
  run: number; thin: number;
  /** 그 테에서 가장 센 정도 (보이는 값의 배수). */
  times: number;
  /** 가장자리 가운데, 안쪽 색이 배경색과 비슷해서(alike) 또는 너무 가늘어서(narrow) 재지 못한 몫. */
  alike: number; narrow: number;
}

/** 파츠 그림 하나의 배경색 테를 잰다. k는 그림 1px이 화면에서 몇 px인지. */
export function measureFringe(image: Raster, key: RGB, k: number): Fringe {
  const im = shrink(image, k), { w, h, data } = im, unit = Math.max(1, k), mask = new Uint8Array(w * h), hit = new Float32Array(w * h), K = rgbToLab(...key);
  for (let p = 0; p < w * h; p++) mask[p] = data[p * 4 + 3] >= 128 ? 1 : 0;
  const depth = insideDistance(mask, w, h, 255), at = (p: number): RGB => [data[p * 4], data[p * 4 + 1], data[p * 4 + 2]];
  let edge = 0, alike = 0, narrow = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x; if (!mask[p] || depth[p] > BAND) continue;
    edge++;
    // 안쪽 색의 후보들. 하나라도 이 가장자리를 배경색 없이 설명하면 원래 그 색이다 (초록 옷의 초록 끝).
    const near: number[] = [], rim: number[] = [];
    for (let dy = -REACH; dy <= REACH; dy++) for (let dx = -REACH; dx <= REACH; dx++) {
      const u = x + dx, v = y + dy; if (u < 0 || v < 0 || u >= w || v >= h) continue;
      const q = v * w + u; if (depth[q] >= INNER) near.push(q); else if (depth[q] === BAND + 1) rim.push(q);
    }
    const inner = near.length ? near : rim;
    if (!inner.length) { narrow++; continue; }
    let low = Infinity, same = false;
    for (const q of inner) { const c = at(q); if (visibleTimes(rgbToLab(...c), K) < ALIKE) { same = true; break; } const v = keyShift(at(p), c, key, data[p * 4 + 3] / 255); if (v < low) low = v; if (!low) break; }
    if (same) { alike++; continue; }
    if (low < Infinity && low >= FRINGE_MIX.value) hit[p] = low;
  }
  // 이어진 것끼리 묶는다.
  const seen = new Uint8Array(w * h), out: Fringe = { run: 0, thin: 0, times: 0, alike: alike / Math.max(1, edge), narrow: narrow / Math.max(1, edge) };
  for (let s = 0; s < w * h; s++) {
    if (!hit[s] || seen[s]) continue;
    const stack = [s]; seen[s] = 1; let n = 0, top = 0, x0 = w, outer = 0, x1 = 0, y0 = h, y1 = 0;
    while (stack.length) {
      const p = stack.pop()!, x = p % w, y = (p / w) | 0; n++; if (depth[p] === 1) outer++; top = Math.max(top, hit[p]);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const u = x + dx, v = y + dy, q = v * w + u; if (u >= 0 && v >= 0 && u < w && v < h && hit[q] && !seen[q]) { seen[q] = 1; stack.push(q); } }
    }
    const len = Math.max(x1 - x0, y1 - y0) + 1, run = len * unit;
    // 두께: 띠의 두 겹(깊이 1, 2) 가운데 더 많이 물든 겹을 길이로 친다.
    if (n / Math.max(outer, n - outer) * unit < THICK) out.thin = Math.max(out.thin, run); else if (run > out.run) { out.run = run; out.times = top; }
  }
  return out;
}

/** 배경색을 모르는 투명 그림에서 대신 찾아보는, 배경을 지울 때 흔히 쓰는 색 (이 도구가 권하는 두 색). */
const USUAL_KEYS: RGB[] = [[0, 255, 0], [255, 0, 255]];
const hex = (c: RGB): string => `#${c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** 배경색: 시트에서 지운 색과, 따로 다시 받아 지운 파츠의 색. */
export interface SheetKey { key: RGB | null; own?: Record<string, RGB> }

/** 가10: 파츠마다 가장자리에 배경색이 남았는지. 걸린 파츠와 재지 못한 파츠마다 한 줄, 다 괜찮으면 한 줄. */
export function fringeLines(built: Built, bg: SheetKey, about = ''): CheckLine[] {
  const H = -built.rig.bounds.y0, bad: CheckLine[] = [], base = { id: '가10', label: '가장자리에 남은 배경색', grade: 'warn' as const, limits: [FRINGE_MIX, FRINGE_RUN], code: 'KEY_FRINGE', about, show: 'poses.webp' };
  const blind: string[] = [], thin: string[] = []; let n = 0;
  for (const [name, piece] of built.pieces) {
    const k = toScreenPx(built.xf.get(name)!.s, H), known = bg.own?.[name] ?? bg.key, keys = known ? [known] : USUAL_KEYS;
    if (known && rgbToLab(...known)[0] < DARK_KEY) {
      bad.push(checkLine({ ...base, pass: false, where: name, text: '재지 못함', unjudged: `판정 못 함: 배경색(${hex(known)})이 어두워서 외곽선이나 그늘과 가릴 수 없어요. 밝은 단색 배경의 시트로 다시 받으면 잴 수 있어요` }));
      continue;
    }
    const all = keys.map(key => ({ key, f: measureFringe(piece.image, key, k) })), { key, f } = all.reduce((a, b) => (b.f.run > a.f.run ? b : a));
    if (f.run >= FRINGE_RUN.value) {
      bad.push(checkLine({ ...base, pass: false, where: name, value: Math.round(f.run * 10) / 10, text: `가장자리에 배경색(${hex(key)}) 쪽으로 물든 테가 화면 ${f.run.toFixed(0)}px 이어져요 (보이는 값의 ${f.times.toFixed(1)}배, 임시 기준: ${FRINGE_RUN.value}px부터)` }));
      continue;
    }
    if (!known) { blind.push(name); continue; }
    if (f.alike > LOST) {
      bad.push(checkLine({ ...base, pass: false, where: name, text: '재지 못함', unjudged: `판정 못 함: 가장자리의 ${(f.alike * 100).toFixed(0)}%에서 그림의 색이 배경색(${hex(key)})과 비슷해서 남은 배경색인지 원래 색인지 가릴 수 없어요. 그림에 없는 색을 배경으로 다시 받으면 잴 수 있어요` }));
      continue;
    }
    // 가는 줄은 배경을 바꿔도 잴 수 없다. 판정 못 함으로 막으면 풀 길이 없어서, 보고 답하게 한다.
    if (f.narrow > LOST) { bad.push(checkLine({ ...base, pass: false, where: name, text: `판정 못 함: 화면에서 너무 가늘어(${BAND * 2}px 안팎) 안쪽 색과 견줄 수 없어요. 가장자리에 배경색(${hex(key)})이 남았는지 보고 답해 주세요` })); continue; }
    n++; if (f.thin >= FRINGE_RUN.value) thin.push(`${name} ${f.thin.toFixed(0)}px`);
  }
  // 투명 그림은 어떤 배경에서 오렸는지 알 수 없다. 이 도구가 지운 배경이 아니라서 합격을 막지는 않고, 재지 못했다고 적는다.
  if (blind.length) bad.push(checkLine({ ...base, grade: 'info', pass: false, where: blind.join(', '), text: '재지 못함', unjudged: `판정 못 함: 투명한 그림으로 받아서 지운 배경색을 몰라요. 흔한 배경색 ${USUAL_KEYS.map(hex).join(', ')}만 찾아봤고 그 색의 테는 없었어요` }));
  if (n && !bad.some(l => l.grade !== 'info' && !l.unjudged)) bad.push(checkLine({ ...base, pass: true, text: `파츠 ${n}개의 가장자리에 배경색이 이어진 곳이 없어요${thin.length ? `. 1px쯤의 가는 테는 판정하지 않고 적기만 해요: ${thin.join(', ')}` : ''}` }));
  return bad;
}

// ---------------------------------------------------------------- 다8

/** 기준 그림의 선에서 이만큼 안이면 같은 선으로 본다 (화면 px, 임시). 조립이 1~2px 밀린 것을 새 선으로 세지 않는다. */
export const SAME_LINE = 3;
/** 선 옆의 밝은 곳을 찾는 거리 (화면 px, 임시). 이보다 두꺼운 어두운 띠는 선이 아니라 무늬다. */
const LINE_SIDE = [2, 3, 4, 5];
/** 기준 그림의 선은 이만큼 옅어도 있는 것으로 친다 (임시). */
const REF_FAINT = 0.5;
/** 기준 그림의 같은 자리로 믿는 조건: 색이 이만큼 안(ΔE)인 점이 이 몫은 되어야 한다 (임시). 못 미치면 다른 것에 가려진 자리다. */
const SAME_COLOR = 22, SAME_SHARE = 0.6;
/** 기준 그림에서 찾은 파츠를 믿는 맞춤 점수 (solve.ts의 REF_SURE와 같은 잠정값). */
const REF_SURE = 0.6;

/** 관절 둘레의 정사각형 그림: 칸마다 색(Lab)과, 그려진 곳인지. */
interface Patch { n: number; lab: Float32Array; on: Uint8Array }

/** 그림의 (x, y) 둘레 size px의 평균 색 (알파를 곱해서). */
function pick(r: Raster, x: number, y: number, size: number): [number, number, number, number] {
  const m = Math.max(1, Math.min(6, Math.ceil(size))), o: [number, number, number, number] = [0, 0, 0, 0];
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    const u = Math.floor(x + ((i + 0.5) / m - 0.5) * size), v = Math.floor(y + ((j + 0.5) / m - 0.5) * size);
    if (u < 0 || v < 0 || u >= r.w || v >= r.h) continue;
    const s = (v * r.w + u) * 4, a = r.data[s + 3]; o[0] += r.data[s] * a; o[1] += r.data[s + 1] * a; o[2] += r.data[s + 2] * a; o[3] += a;
  }
  return o[3] ? [o[0] / o[3], o[1] / o[3], o[2] / o[3], o[3] / (m * m * 255)] : [0, 0, 0, 0];
}

function patch(n: number, color: (x: number, y: number) => [number, number, number, number]): Patch {
  const p: Patch = { n, lab: new Float32Array(n * n * 3), on: new Uint8Array(n * n) }, c = (n - 1) / 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const v = color(x - c, y - c); if (v[3] < 0.5) continue; const i = y * n + x; p.on[i] = 1; p.lab.set(rgbToLab(v[0], v[1], v[2]), i * 3); }
  return p;
}

/** 양옆이 모두 그림이고 양옆보다 by만큼 어두운 점 (선). 그림의 바깥 윤곽선은 한쪽이 비어 있어 세지 않는다. */
function lines(p: Patch, by: number): Uint8Array {
  const { n, lab, on } = p, out = new Uint8Array(n * n);
  const side = (x: number, y: number, dx: number, dy: number): number => { let m = -1; for (const r of LINE_SIDE) { const q = dx && dy ? r * 0.7071 : r, u = Math.round(x + dx * q), v = Math.round(y + dy * q); if (u < 0 || v < 0 || u >= n || v >= n || !on[v * n + u]) break; m = Math.max(m, lab[(v * n + u) * 3]); } return m; };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x; if (!on[i]) continue;
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) if (Math.min(side(x, y, dx, dy), side(x, y, -dx, -dy)) >= lab[i * 3] + by) { out[i] = 1; break; }
  }
  return out;
}

/** 선 점들을 이어진 것끼리 묶어, 관절 폭 w를 가장 많이 가로지른 몫. dir은 팔이 뻗은 방향. */
function acrossShare(line: Uint8Array, n: number, w: number, reach: number, dir: [number, number]): number {
  const c = (n - 1) / 2, seen = new Uint8Array(n * n), bins = Math.max(1, Math.round(w)); let best = 0;
  const inside = (i: number): boolean => Math.hypot(i % n - c, ((i / n) | 0) - c) <= reach;
  for (let s = 0; s < n * n; s++) {
    if (!line[s] || seen[s] || !inside(s)) continue;
    const got = new Set<number>(), stack = [s]; seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!, x = i % n, y = (i / n) | 0, t = -(x - c) * dir[1] + (y - c) * dir[0], b = Math.floor((t / w + 0.5) * bins);
      if (b >= 0 && b < bins) got.add(b);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const u = x + dx, v = y + dy, q = v * n + u; if (u >= 0 && v >= 0 && u < n && v < n && line[q] && !seen[q] && inside(q)) { seen[q] = 1; stack.push(q); } }
    }
    best = Math.max(best, got.size / bins);
  }
  return best;
}

/** 기준 그림과, 거기서 찾은 파츠의 변환(시트 → 기준 그림)과 맞은 점수. */
export interface LineRef { ref: Raster; found: Record<string, Xf>; score: Record<string, number> }
export interface AcrossLine {
  /** 조립한 그림에서 가장 길게 가로지른 선 (폭의 몫). */
  drawn: number;
  /** 그 가운데 기준 그림에 없는 선. 기준 그림에서 이 자리를 잴 수 없으면 null. */
  added: number | null;
}

/** 관절 하나를 기본 자세로 놓고 가로지르는 선을 잰다. */
export function measureAcross(built: Built, j: BuiltJoint, view?: LineRef): AcrossLine {
  const k = toScreenPx(1, -built.rig.bounds.y0), w = Math.max(4, j.width * k), reach = w * 0.75, n = 2 * Math.ceil(reach + 8) + 1;
  // 두 파츠만 놓는다. 다른 파츠가 덮은 관절도 움직이면 드러난다.
  const names = [...new Set(j.childInFront ? [j.childPart, j.parentPart] : [j.parentPart, j.childPart])], sheet = (name: string, x: number, y: number): [number, number] => xfInvert(built.xf.get(name)!, j.x + x / k, j.y + y / k);
  const owner = new Int8Array(n * n), c = (n - 1) / 2;
  const mine = patch(n, (x, y) => {
    let r = 0, g = 0, b = 0, a = 0, top = 0;
    names.forEach((name, q) => {
      const pc: PartPiece = built.pieces.get(name)!, [u, v] = sheet(name, x, y), px = pick(pc.image, u - pc.box.x, v - pc.box.y, 1 / (k * built.xf.get(name)!.s)), t = px[3] * (1 - a);
      r += px[0] * t; g += px[1] * t; b += px[2] * t; a += t;
      if (t > top) { top = t; owner[(y + c) * n + x + c] = q; }
    });
    return a ? [r / a, g / a, b / a, a] : [0, 0, 0, 0];
  });
  const line = lines(mine, VISIBLE_L.value), drawn = acrossShare(line, n, w, reach, j.childDir);
  if (drawn <= LINE_ACROSS.value) return { drawn, added: 0 };
  // 기준 그림의 자세는 조금 다를 수 있어서 파츠마다 제 자리로 옮겨 본다.
  const refs = names.map(q => {
    const m = view && (view.score[q] ?? 0) >= REF_SURE ? view.found[q] : undefined; if (!m || !view) return null;
    const size = m.s / (k * built.xf.get(q)!.s); return patch(n, (x, y) => { const [u, v] = xfApply(m, ...sheet(q, x, y)); return pick(view.ref, u, v, size); });
  });
  // 어느 파츠의 자리로 보든 거기에 선이 있으면 원래 있던 선이다.
  const fresh = new Uint8Array(line);
  for (const r of refs) if (r) {
    const old = lines(r, VISIBLE_L.value * REF_FAINT);
    for (let i = 0; i < n * n; i++) if (old[i]) for (let dy = -SAME_LINE; dy <= SAME_LINE; dy++) for (let dx = -SAME_LINE; dx <= SAME_LINE; dx++) { const u = i % n + dx, v = ((i / n) | 0) + dy; if (u >= 0 && v >= 0 && u < n && v < n && dx * dx + dy * dy <= SAME_LINE * SAME_LINE + 1) fresh[v * n + u] = 0; }
  }
  const added = acrossShare(fresh, n, w, reach, j.childDir);
  if (added <= LINE_ACROSS.value) return { drawn, added };
  // 새 선이라고 하려면, 그 선이 그려진 파츠의 자리가 기준 그림에서 보여야 한다. 남은 선 둘레의 색이 기준 그림의 같은 자리와 맞는지 본다.
  let all = 0, same = 0; const lab = (p: Patch, i: number): Lab => [p.lab[i * 3], p.lab[i * 3 + 1], p.lab[i * 3 + 2]];
  for (const q of names.keys()) {
    const near = new Uint8Array(n * n), r = refs[q];
    for (let i = 0; i < n * n; i++) if (fresh[i] && owner[i] === q && Math.hypot(i % n - c, ((i / n) | 0) - c) <= reach) for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) { const u = i % n + dx, v = ((i / n) | 0) + dy; if (u >= 0 && v >= 0 && u < n && v < n) near[v * n + u] = 1; }
    for (let i = 0; i < n * n; i++) if (near[i] && owner[i] === q && mine.on[i] && !line[i]) { all++; if (r?.on[i] && deltaE(lab(r, i), lab(mine, i)) < SAME_COLOR) same++; }
  }
  return { drawn, added: all && same / all >= SAME_SHARE ? added : null };
}

/** 다8: 관절마다, 기준 그림에 없는 선이 폭의 절반 넘게 가로지르는지. 걸린 관절마다 한 줄, 다 괜찮으면 한 줄. */
export function acrossLines(built: Built, view: LineRef | undefined, ko: (joint: string) => string, about = ''): CheckLine[] {
  const base = { id: '다8', label: '관절을 가로지르는 선', grade: 'warn' as const, limits: [LINE_ACROSS, VISIBLE_L], code: 'LINE_ACROSS_JOINT', show: 'seams.webp' }, pct = (v: number): string => `${(v * 100).toFixed(0)}%`, pose = '기본 자세만 봐요. 굽혔을 때 드러나는 선은 보지 않아요';
  if (!view) return [checkLine({ ...base, pass: false, about, text: '재지 못함', unjudged: '판정 못 함: 기준 그림이 없어서, 관절의 선이 원래 있던 것인지 견줄 수 없어요' })];
  const out: CheckLine[] = []; let own = 0;
  for (const j of built.joints) {
    const m = measureAcross(built, j, view), at = { ...base, where: ko(j.name), about: `${about}|${j.x.toFixed(1)},${j.y.toFixed(1)}` };
    // 선은 있는데 기준 그림에서 그 자리가 가려졌으면 원래 있던 선인지 모른다. 통과시키지 않고 보고 답하게 한다.
    if (m.added === null) out.push(checkLine({ ...at, pass: false, value: Math.round(m.drawn * 100) / 100, text: `관절 폭의 ${pct(m.drawn)}를 가로지르는 선이 있는데, 기준 그림에서는 이 자리가 가려졌거나 찾지 못해 원래 있던 선인지 판정 못 함. 소매 끝처럼 원래 있는 선이면 괜찮아요` }));
    else if (m.added > LINE_ACROSS.value) out.push(checkLine({ ...at, pass: false, value: Math.round(m.added * 100) / 100, text: `기준 그림에 없는 선이 관절 폭의 ${pct(m.added)}를 가로질러요 (임시 기준 ${pct(LINE_ACROSS.value)}). ${pose}` }));
    else if (m.drawn > LINE_ACROSS.value) own++;
  }
  if (!out.length && built.joints.length) out.push(checkLine({ ...base, pass: true, about, text: `관절 ${built.joints.length}곳에 기준 그림에 없는 선이 가로지르지 않아요${own ? ` (기준 그림에도 있는 선 ${own}곳)` : ''}. ${pose}` }));
  return out;
}
