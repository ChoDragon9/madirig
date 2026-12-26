// 앞뒤 검수(나9): 가까운(R) 팔다리 그림이 정말 기준 그림의 앞쪽 팔다리인지 본다. 파일 입출력 없음.
//
// 그리는 순서는 이름으로 정한다 (R은 몸통 앞, L은 몸통 뒤). 그래서 두 팔의 그림이 서로 바뀐 시트면 먼 팔이 몸통 앞에 온다.
// 두 그림을 기준 그림에서 저마다 찾은 뒤, 겹친 곳의 색이 어느 파츠의 색인지로 앞뒤를 읽어 이름과 견준다.
// "어느 쪽이 앞"을 가르는 값에는 출처가 없다. 그래서 불합격은 내지 않는다: 어긋나 보이면 경고, 가리지 못하면 묻는다.
import { Analysis, xfApply, xfInvert } from './assemble.js';
import { PartPiece } from './split.js';
import { RefContext, RefMatch, MatchOptions, matchPart, claim, frontOf } from './refmatch.js';

/** 두 그림이 같은 자리에 맞을 때, 점수 차가 이만큼은 나야 어느 그림의 자리인지 가렸다고 본다. 출처 없는 임시 값. */
export const ORDER_MARGIN = 0.08;
/** 맞춤 점수가 이만큼은 되어야 그 그림을 기준 그림에서 찾았다고 본다. 출처 없는 임시 값 (방향 검수와 같다). */
export const ORDER_MIN_SCORE = 0.6;
/** 두 그림에서 같은 픽셀의 몫이 이 이상이면 같은 그림이다: 이름이 바뀌어도 리그가 같다. 출처 없는 임시 값. */
export const ORDER_SAME = 0.95;
/** 두 그림의 자리가 (작은 쪽 넓이의) 이만큼 넘게 겹치면 같은 자리로 본다. 출처 없는 임시 값. */
export const ORDER_SHARED = 0.5;

/** 앞뒤를 읽은 값: 1이면 앞, -1이면 뒤, 0이면 겹치지 않거나 색이 비슷해 알 수 없음. */
export type Layer = 1 | 0 | -1;

/** 한 쌍(두 팔 또는 두 다리)을 기준 그림에서 잰 것. */
export interface PairEvidence {
  /** 두 그림에서 같은 픽셀의 몫. */
  same: number;
  /** 온몸의 색으로는 같은데 속의 무늬가 달라 같다고 하지 않았다 (무늬가 고운 같은 그림도 시트 크기에 따라 이렇게 재진다). */
  alike?: boolean;
  /** 가려지지 않았다고 치고 저마다 찾은 점수. */
  scoreR: number; scoreL: number;
  /** 두 그림이 기준 그림의 같은 자리에 맞았는지. */
  shared: boolean;
  /** 저마다 찾은 자리에서 몸통보다 앞인지. 다리는 두 다리 모두 몸통 뒤라 재지 않는다(0). */
  torsoR: Layer; torsoL: Layer;
  /** R이 L보다 앞인지. 같은 자리에 맞았으면, 덜 맞은 그림을 다른 자리에서 다시 찾아 잰 값. */
  between: Layer;
}

/**
 * ok 기준 그림과 같음, same 두 그림이 같아 따질 것이 없음, swapped 앞뒤가 이름과 반대로 보임,
 * both_front 두 팔이 모두 몸통 앞에 있고 서로 겹치지 않아 어느 쪽이 가까운지 알 수 없음, unknown 알 수 없음.
 */
export type OrderVerdict = 'ok' | 'same' | 'swapped' | 'both_front' | 'unknown';

/** 잰 값으로 한 쌍의 앞뒤를 정한다. */
export function pairOrder(kind: 'arm' | 'leg', e: PairEvidence): OrderVerdict {
  const EPS = 1e-9;
  if (e.same >= ORDER_SAME - EPS) return 'same';
  const fR = e.scoreR >= ORDER_MIN_SCORE - EPS, fL = e.scoreL >= ORDER_MIN_SCORE - EPS;
  if (e.shared) {
    // 한 자리에 두 그림이 다 맞았다: 또렷이 더 잘 맞는 그림이 그 자리의 주인이다.
    const d = e.scoreR - e.scoreL;
    if (Math.abs(d) < ORDER_MARGIN - EPS) return 'unknown';
    const winR = d > 0;
    if (!(winR ? fR : fL)) return 'unknown';
    if (kind === 'arm' && (winR ? e.torsoR : e.torsoL) === 1) return winR ? 'ok' : 'swapped';
    // 이긴 그림이 다른 그림보다 앞이라고 읽혔을 때만 정한다.
    if (e.between === (winR ? 1 : -1)) return winR ? 'ok' : 'swapped';
    return 'unknown';
  }
  if (fR && fL && e.between) return e.between === 1 ? 'ok' : 'swapped';
  if (kind === 'leg') return 'unknown';
  const R = fR ? e.torsoR : 0, L = fL ? e.torsoL : 0;
  if (R === 1) return L === 1 ? 'both_front' : 'ok';
  // 먼 팔 그림만 몸통 앞에 있다. (R이 몸통 뒤로만 읽힌 것은 자리를 잘못 찾은 때가 많아 정하지 않고 묻는다.)
  return L === 1 ? 'swapped' : 'unknown';
}

export interface OrderPair { kind: 'arm' | 'leg'; verdict: OrderVerdict; idR: number; idL: number; evidence: PairEvidence }

/** 윤곽에서 이만큼(px) 안쪽만 "속"으로 본다. 외곽선과 배경을 지운 가장자리는 같은 그림도 시트 크기에 따라 색이 달라서 빼고 본다. 출처 없는 임시 값. */
const INNER = 3;
/** 속의 색을 견줄 때 봐주는 어긋남 (px). 반올림한 칸 맞춤에서 남는 어긋남은 반 칸이고, 여유를 더했다. 1px 줄무늬를 이웃 색으로 덮지 않게 1보다 작다. 출처 없는 임시 값. */
const DRIFT = 0.75;

/** 칸마다, 그 둘레 reach칸 안에서 나올 수 있는 색의 범위. 1이면 3x3 칸의 색 그대로이고, 1보다 작으면 이웃 색을 그만큼만 섞은 색. on인 칸만 잰다. */
function colourRange(p: PartPiece, on: Uint8Array, reach: number): { lo: Float32Array; hi: Float32Array } {
  const D = p.image.data, W = p.box.w, H = p.box.h, lo = new Float32Array(W * H * 3).fill(255), hi = new Float32Array(W * H * 3), near = 1 - reach;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = y * W + x; if (!on[q]) continue;
    for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) {
      if (!p.mask[v * W + u]) continue;
      for (let c = 0; c < 3; c++) {
        const k = (D[(y * W + x) * 4 + c] * near + D[(y * W + u) * 4 + c] * reach) * near + (D[(v * W + x) * 4 + c] * near + D[(v * W + u) * 4 + c] * reach) * reach, n = q * 3 + c;
        if (k < lo[n]) lo[n] = k; if (k > hi[n]) hi[n] = k;
      }
    }
  }
  return { lo, hi };
}

/** 윤곽에서 n칸 넘게 안쪽인 칸. */
function inner(p: PartPiece, n: number): Uint8Array {
  const W = p.box.w, H = p.box.h; let m = p.mask;
  for (let i = 0; i < n; i++) {
    const o = new Uint8Array(W * H);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const q = y * W + x;
      if (m[q] && m[q - 1] && m[q + 1] && m[q - W] && m[q + W] && m[q - W - 1] && m[q - W + 1] && m[q + W - 1] && m[q + W + 1]) o[q] = 1;
    }
    m = o;
  }
  return m;
}

/**
 * 두 그림을 가운데를 맞춰 포갰을 때 같은 픽셀의 몫 (0..1). 한 칸 어긋남은 봐준다. 두 가지로 재서 낮은 쪽을 쓴다.
 * 1) 온몸: 색 하나와 견주지 않고 상대 그림의 둘레 3x3 칸에 있는 색의 사이에 드는지 본다. 같은 그림도 시트를 줄이거나 키우면 두 조각이 칸에 반 칸쯤 다르게 걸려,
 *    외곽선처럼 색이 바뀌는 곳의 픽셀 색이 달라진다 (그림이 작을수록 몫이 커서 700px 시트에서 9%).
 * 2) 속: 3x3 칸의 범위는 1~2px 줄무늬의 두 색을 다 품어, 줄무늬가 한쪽에만 있거나 가로와 세로로 달라도 같다고 한다. 그래서 윤곽 안쪽은 한 칸보다 작은 어긋남만 봐주고,
 *    a의 색이 b의 범위에, b의 색이 a의 범위에 모두 들어야 같다고 친다. 견줄 속이 없는 가는 그림은 0 (같다고 하지 않는다).
 */
export function sameImage(a: PartPiece, b: PartPiece): number { return compareImages(a, b).same; }

/** sameImage의 값과, 온몸만 견준 값. */
function compareImages(a: PartPiece, b: PartPiece): { same: number; whole: number } {
  const A = a.image.data, B = b.image.data, W = b.box.w, H = b.box.h, w = a.box.w, h = a.box.h;
  const all = colourRange(b, b.mask, 1), inA = inner(a, INNER), inB = inner(b, INNER), ra = colourRange(a, inA, DRIFT), rb = colourRange(b, inB, DRIFT);
  const off = (D: PartPiece['image']['data'], p: number, r: { lo: Float32Array; hi: Float32Array }, q: number): number => { let s = 0; for (let c = 0; c < 3; c++) { const v = D[p * 4 + c]; s += Math.max(0, r.lo[q * 3 + c] - v, v - r.hi[q * 3 + c]); } return s; };
  let best = 0, wholeBest = 0;
  for (const sy of [-1, 0, 1]) for (const sx of [-1, 0, 1]) {
    const ox = Math.round((W - w) / 2) + sx, oy = Math.round((H - h) / 2) + sy;
    let same = 0, deep = 0, deepSame = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x, bx = x + ox, by = y + oy;
      if (!a.mask[p] || bx < 0 || by < 0 || bx >= W || by >= H) continue;
      const q = by * W + bx;
      if (!b.mask[q]) continue;
      if (off(A, p, all, q) <= 48) same++;
      if (inA[p] && inB[q]) { deep++; if (off(A, p, rb, q) <= 48 && off(B, q, ra, p) <= 48) deepSame++; }
    }
    const whole = same / Math.max(1, a.area, b.area);
    best = Math.max(best, Math.min(whole, deep ? deepSame / deep : 0)); wholeBest = Math.max(wholeBest, whole);
  }
  return { same: best, whole: wholeBest };
}

/** 기준 그림에서 두 자리가 겹친 넓이 ÷ 작은 쪽 넓이. */
function overlapOf(a: PartPiece, ma: RefMatch, b: PartPiece, mb: RefMatch): number {
  const step = Math.max(2, Math.round(Math.sqrt(b.area) / 40));
  let n = 0, hit = 0;
  for (let y = 0; y < b.box.h; y += step) for (let x = 0; x < b.box.w; x += step) {
    if (!b.mask[y * b.box.w + x]) continue;
    n++;
    const [rx, ry] = xfApply(mb.xf, x + b.box.x, y + b.box.y), [sx, sy] = xfInvert(ma.xf, rx, ry);
    const px = Math.floor(sx - a.box.x), py = Math.floor(sy - a.box.y);
    if (px >= 0 && py >= 0 && px < a.box.w && py < a.box.h && a.mask[py * a.box.w + px]) hit++;
  }
  const A = a.area * ma.scale ** 2, B = b.area * mb.scale ** 2;
  return n ? hit / n * B / Math.min(A, B) : 0;
}

/** 두 팔과 두 다리의 앞뒤를 기준 그림에서 잰다. 한쪽 그림이 없거나 같이 쓰는 쌍은 견줄 것이 없어 뺀다. */
export function limbOrder(a: Analysis, ctx: RefContext, progress?: (m: string) => void): OrderPair[] {
  const out: OrderPair[] = [], torso = a.parts.get('torso'), tl = a.torso;
  if (!torso || !tl) return out;
  const { ref, K } = ctx, refH = ref.bbox.y1 - ref.bbox.y0;
  for (const kind of ['arm', 'leg'] as const) {
    const nR = `${kind}_R`, nL = `${kind}_L`, R = a.parts.get(nR), L = a.parts.get(nL), lR = a[kind].R, lL = a[kind].L;
    if (!R || !L || !lR || !lL || a.shared.has(nR) || a.shared.has(nL)) continue;
    const { same, whole } = compareImages(R.piece, L.piece);
    const e: PairEvidence = { same, ...(same < ORDER_SAME && whole >= ORDER_SAME ? { alike: true } : {}), scoreR: 0, scoreL: 0, shared: false, torsoR: 0, torsoL: 0, between: 0 };
    const pair: OrderPair = { kind, verdict: 'same', idR: R.named.id, idL: L.named.id, evidence: e };
    out.push(pair);
    if (e.same >= ORDER_SAME) continue;
    progress?.(`두 ${kind === 'arm' ? '팔' : '다리'}의 앞뒤를 기준 그림과 견주는 중`);
    // 두 그림을 같은 조건으로 찾는다: 어느 쪽 관절에 붙는 그림인지도 아직 모르니 두 관절의 가운데에 묶는다.
    const at = (s: 'R' | 'L', r: number): [number, number] => { const c = (kind === 'arm' ? tl.shoulder(s, r) : tl.hip(s, r))[0]; return xfApply(ctx.torso.xf, c.x, c.y); };
    const pR = at('R', lR.capRadius), pL = at('L', lL.capRadius);
    const mid: [number, number] = [(pR[0] + pL[0]) / 2, (pR[1] + pL[1]) / 2], radius = refH * 0.07 + Math.hypot(pR[0] - pL[0], pR[1] - pL[1]) / 2;
    const rotations: number[] = [];
    if (kind === 'arm') for (let r = -100; r <= 100; r += 12.5) rotations.push(r); else rotations.push(-24, -16, -8, 0, 8, 16, 24);
    // 팔은 앞머리와 소품만, 다리는 몸통까지 그 앞에 올 수 있다.
    const front = (kind === 'arm' ? ctx.before.get('head') ?? ctx.before.get('torso') : ctx.before.get('leg_R')) ?? ref.levels.map(l => new Uint8Array(l.img.w * l.img.h));
    const find = (piece: PartPiece, prox: { x: number; y: number }, claimed: Uint8Array[]): RefMatch => {
      const o: MatchOptions = { scaleMin: K * 0.8, scaleMax: K * 1.22, rotations, claimed, pin: { sx: prox.x, sy: prox.y, rx: mid[0], ry: mid[1], radius } };
      return matchPart(piece, ref, o);
    };
    let mR = find(R.piece, lR.prox[0], front), mL = find(L.piece, lL.prox[0], front);
    e.scoreR = mR.score; e.scoreL = mL.score;
    e.shared = overlapOf(R.piece, mR, L.piece, mL) >= ORDER_SHARED;
    // 몸통을 또렷이 찾지 못했으면 몸통 앞인지 읽은 값을 믿지 않는다.
    if (kind === 'arm' && ctx.torso.score >= ORDER_MIN_SCORE) {
      e.torsoR = frontOf(R.piece, mR, torso.piece, ctx.torso, ref) as Layer;
      e.torsoL = frontOf(L.piece, mL, torso.piece, ctx.torso, ref) as Layer;
    }
    if (e.shared) {
      const winR = e.scoreR >= e.scoreL, held = front.map(c => c.slice());
      claim(winR ? R.piece : L.piece, winR ? mR : mL, ref, held);
      if (winR) mL = find(L.piece, lL.prox[0], held); else mR = find(R.piece, lR.prox[0], held);
    }
    if (mR.score >= ORDER_MIN_SCORE && mL.score >= ORDER_MIN_SCORE) e.between = frontOf(R.piece, mR, L.piece, mL, ref) as Layer;
    pair.verdict = pairOrder(kind, e);
  }
  return out;
}
