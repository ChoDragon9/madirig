// 파츠 시트의 손이나 머리가 몸과 다른 배율로 그려졌는지 기준 그림에서 잰다. 파일 입출력 없음.
//
// 몸통 하나를 틀에 맞춰 찾는 방법은 몸통을 잘못 찾으면 모든 배율이 틀린다. 그래서 여기서는
// 1) 기준 그림의 얼굴과 손 살색 덩어리에 파츠의 살색 덩어리를 고정해 놓고 배율만 찾고,
// 2) 몸(목에서 바닥까지)의 배율은 기준 그림의 키에서 구한다.
import { Raster } from '../core/raster.js';
import { PartPiece } from '../core/split.js';
import { RefImage, matchPart } from '../core/refmatch.js';
import { Lab, rgbToLab } from '../core/color.js';
import { isSkin } from '../core/measure.js';
import { Analysis, Placement, assemble, defaultChoice, xfApply } from '../core/assemble.js';

/** 배율 차이가 이 값을 넘어야 고친다. 검사 기준표 가9 (선 두께가 11%쯤 달라지면 사람이 알아챔). */
export const SCALE_GAP = 0.11;
/** 고정해 찾은 점수가 이보다 낮으면 재지 못한 것으로 본다 (잠정). */
export const MIN_SCORE = 0.5;
/** 몸에 견준 배율이 이보다 작으면 잘못 잰 것으로 보고 쓰지 않는다 (잠정). */
export const SCALE_MIN = 0.15;
/** 얼굴의 넓이, 높이, 실루엣 폭으로 따로 잰 머리 배율이 이 배수 넘게 벌어지면 머리는 고치지 않는다 (잠정). */
export const HEAD_AGREE = 1.2;
/** 몸의 배율을 얼굴 자리로 잰 값과 키로 잰 값이 이만큼 넘게 다르면 아무것도 고치지 않는다 (잠정). */
export const BODY_AGREE = 0.15;

export interface Blob { n: number; x0: number; y0: number; x1: number; y1: number; cx: number; cy: number }

/** 살색인 픽셀이 이어진 덩어리들. 넓은 것부터. */
export function skinBlobs(img: Raster, mask: (i: number) => boolean, skin: Lab): Blob[] {
  const { w, h, data } = img, N = w * h;
  const on = new Uint8Array(N), seen = new Uint8Array(N), stack = new Int32Array(N);
  for (let i = 0; i < N; i++) on[i] = mask(i) && isSkin(rgbToLab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]), skin) ? 1 : 0;
  const out: Blob[] = [];
  for (let s = 0; s < N; s++) {
    if (!on[s] || seen[s]) continue;
    let sp = 0, n = 0, x0 = w, y0 = h, x1 = 0, y1 = 0, sx = 0, sy = 0;
    stack[sp++] = s; seen[s] = 1;
    while (sp) {
      const p = stack[--sp], x = p % w, y = (p / w) | 0;
      n++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < N && on[q] && !seen[q]) { seen[q] = 1; stack[sp++] = q; }
    }
    out.push({ n, x0, y0, x1, y1, cx: sx / n, cy: sy / n });
  }
  return out.sort((a, b) => b.n - a.n);
}

/** 살색 덩어리 높이의 30~60% 줄에서, 덩어리 가운데를 지나는 실루엣 폭의 가운데 값. */
function widthAt(mask: (i: number) => boolean, w: number, cx: number, y0: number, y1: number): number {
  const out: number[] = [], x = Math.round(cx);
  for (const t of [0.3, 0.4, 0.5, 0.6]) {
    const y = Math.round(y0 + (y1 - y0) * t);
    if (!mask(y * w + x)) continue;
    let a = x, b = x;
    while (a > 0 && mask(y * w + a - 1)) a--;
    while (b < w - 1 && mask(y * w + b + 1)) b++;
    out.push(b - a + 1);
  }
  return out.sort((a, b) => a - b)[out.length >> 1] ?? 0;
}

/** 조립한 리그에서 그 파츠의 맨 윗점. */
function topOf(built: ReturnType<typeof assemble>, part: string): number | null {
  const p = built.rig.parts.find(q => q.name === part);
  if (!p) return null;
  let y = Infinity;
  for (let i = 1; i < p.vertices.length; i += 2) y = Math.min(y, p.vertices[i]);
  return y;
}

export interface PartScale { part: 'head' | 'hand'; /** 몸에 견준 배율 (1 = 몸과 같은 배율로 그림). */ scale: number; score: number }
export interface Proportion {
  /** 시트의 몸이 기준 그림에서 몇 배인지. */
  body: number | null;
  measured: PartScale[];
  /** 고칠 배율: 몸보다 11% 넘게 크게 그려 줄여야 하는 것만. 좌우를 따로 적는다.
   *  키우는 쪽은 고치지 않는다. 조립에서 머리가 뜨면 몸의 배율이 작게 재져 다른 파츠가 커 보인다. */
  fix: Record<string, number>;
}

const none: Proportion = { body: null, measured: [], fix: {} };

export function measureProportions(a: Analysis, placements: Placement[], ref: RefImage, skin: Lab | null, name: string): Proportion {
  const head = a.parts.get('head');
  if (!skin || !head || !a.head || !a.torso) return none;
  const lv = ref.levels[0], f = lv.factor, figH = ref.bbox.y1 - ref.bbox.y0;
  const refBlobs = skinBlobs(lv.img, i => lv.mask[i] === 1, skin)
    .map(b => ({ n: b.n * f * f, x0: b.x0 * f, y0: b.y0 * f, x1: (b.x1 + 1) * f, y1: (b.y1 + 1) * f, cx: (b.cx + 0.5) * f, cy: (b.cy + 0.5) * f }))
    .filter(b => b.n > figH * figH * 0.0002);
  const partBlob = (p: PartPiece): Blob | null => {
    const b = skinBlobs(p.image, i => p.mask[i] === 1, skin)[0];
    return b ? { ...b, x0: b.x0 + p.box.x, x1: b.x1 + p.box.x, y0: b.y0 + p.box.y, y1: b.y1 + p.box.y, cx: b.cx + p.box.x, cy: b.cy + p.box.y } : null;
  };
  /** 살색 덩어리의 가운데를 맞춰 놓고 배율과 기울기만 찾는다. */
  const pinned = (p: PartPiece, pb: Blob, rb: Blob, rotations: number[]): { scale: number; score: number } => {
    // 기준 그림에서는 목과 손목 그루터기가 옷 속에 숨어 살색이 더 좁게 보이므로, 위쪽을 더 넓게 찾는다.
    const k = Math.sqrt(rb.n / pb.n);
    const m = matchPart(p, ref, { scaleMin: k * 0.85, scaleMax: k * 1.9, rotations, pin: { sx: pb.cx, sy: pb.cy, rx: rb.cx, ry: rb.cy, radius: figH * 0.025 } });
    return { scale: m.scale, score: m.score };
  };

  // 앞머리나 모자가 따로인 시트는 머리 파츠의 얼굴이 기준 그림에서는 가려져, 살색으로 견주면 머리가 작게 재진다. 재지 않는다.
  if (a.parts.has('hair_front') || a.parts.has('hat')) return none;
  const face = refBlobs.find(b => b.y0 < ref.bbox.y0 + figH * 0.45);
  const headSkin = partBlob(head.piece);
  if (!face || !headSkin) return none;
  const hm = pinned(head.piece, headSkin, face, [-8, 0, 8]);
  // 살색 자리만으로는 잘못 잡기 쉬워서, 얼굴 높이의 실루엣 폭으로도 잰다 (머리카락까지 보므로 가려짐에 덜 흔들린다).
  const inRef = (i: number): boolean => lv.mask[i] === 1, inHead = (i: number): boolean => head.piece.mask[i] === 1;
  const refW = widthAt(inRef, lv.img.w, face.cx / f, face.y0 / f, face.y1 / f) * f;
  const hb = head.piece.box, headW = widthAt(inHead, head.piece.image.w, headSkin.cx - hb.x, headSkin.y0 - hb.y, headSkin.y1 - hb.y);
  if (!refW || !headW) return none;
  const by = [Math.sqrt(face.n / headSkin.n), (face.y1 - face.y0) / (headSkin.y1 - headSkin.y0 + 1), refW / headW].sort((x, y) => x - y);
  const est = by[1];
  const agree = by[2] / by[0] <= HEAD_AGREE && hm.score >= MIN_SCORE && Math.abs(hm.scale / est - 1) <= BODY_AGREE;

  // 몸의 배율: 시트에서 (목 → 바닥) 길이와 기준 그림에서 그 길이를 견준다.
  // 기준 그림의 목 자리는 얼굴 살색의 윗변에서 머리 배율만큼 내려간 곳이다.
  const built = assemble(a, defaultChoice(a), placements, name);
  const xf = built.xf.get('head'), neck = built.joints.find(j => j.name === 'neck');
  if (!xf || !neck) return none;
  const faceTop = xfApply(xf, headSkin.cx, headSkin.y0)[1];
  const faceToNeck = neck.y - faceTop, neckToFloor = -neck.y;
  if (neckToFloor <= 0) return none;
  const headScale = agree ? hm.scale : est;
  const body = (ref.bbox.y1 - face.y0 - headScale * faceToNeck) / neckToFloor;
  if (!(body > 0)) return none;
  // 얼굴이 아닌 살색(손, 귀)을 얼굴로 잡았으면 키로 잰 배율과 어긋난다. 소품은 빼려고, 키는 얼굴이 있는 세로줄 안에서만 잰다.
  let top = -1;
  for (let y = 0; y < lv.img.h && top < 0; y++) for (let x = Math.floor(face.x0 / f); x < Math.ceil(face.x1 / f); x++) if (lv.mask[y * lv.img.w + x]) { top = y * f; break; }
  const headTop = topOf(built, 'head');
  if (top < 0 || headTop === null) return none;
  const byHeight = (ref.bbox.y1 - top) / (neckToFloor + headScale * (neck.y - headTop));
  if (Math.abs(body / byHeight - 1) > BODY_AGREE) return none;

  const measured: PartScale[] = agree ? [{ part: 'head', scale: hm.scale / body, score: hm.score }] : [];

  // 손: 얼굴 아래, 가운데가 키의 38~78% 높이에 있는 가장 넓은 살색 덩어리.
  // 키의 80%보다 아래까지 이어지는 덩어리는 손이 맨다리에 붙어 보이는 것이라 쓰지 않는다.
  const hands = (['R', 'L'] as const).flatMap(side => {
    const p = a.parts.get(`hand_${side}`); if (!p) return [];
    const b = partBlob(p.piece); return b ? [{ p, b }] : [];
  });
  const refHand = refBlobs.find(b => b !== face && b.y0 > face.y1 && b.cy > ref.bbox.y0 + figH * 0.38 && b.cy < ref.bbox.y0 + figH * 0.78 && b.y1 < ref.bbox.y0 + figH * 0.8);
  if (hands.length && refHand) {
    // 앞쪽 손(R)이 기준 그림에 온전히 보인다.
    const hand = hands[0];
    const m = pinned(hand.p.piece, hand.b, refHand, [-60, -30, -15, 0, 15, 30, 60]);
    if (m.score >= MIN_SCORE) measured.push({ part: 'hand', scale: m.scale / body, score: m.score });
  }

  const fix: Record<string, number> = {};
  for (const m of measured) {
    if (m.scale >= 1 - SCALE_GAP || m.scale < SCALE_MIN) continue;
    const v = Math.round(m.scale * 1000) / 1000;
    if (m.part === 'head') fix.head = v;
    else for (const side of ['R', 'L']) if (a.parts.has(`hand_${side}`)) fix[`hand_${side}`] = v;
  }
  return { body, measured, fix };
}
