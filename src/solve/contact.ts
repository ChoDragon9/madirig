// 붙인 소품이 붙는 곳에 실제로 닿아 있는지 잰다 (기준표 나17). 파일 입출력 없음.
//
// 붙일 곳(나8)이 맞아도 놓은 자리가 틀리면 소품이 허공에 뜬다. 기준 그림에서 손이나 머리의 자리를 잘못 찾으면 그렇게 된다.
// 그래서 "기준 그림에서도 떨어져 있는가"는 찾은 손과 머리의 자리로 정하지 않고, 기준 그림의 색칠된 덩어리로 정한다:
// 소품이 몸과 한 덩어리로 이어져 있으면 닿아 있는 소품이다.
import { Built, Placement, Xf, xfApply, xfInvert } from '../core/assemble.js';
import { eunNeun } from '../core/ko.js';
import type { RefImage } from '../core/refmatch.js';
import type { PartPiece } from '../core/split.js';
import { CheckLine, checkLine } from '../core/verdict.js';
import { VISIBLE_PX, toScreenPx, unitsPerScreenPx } from '../core/screen.js';

/** 그림을 이루는 덩어리마다 번호를 매긴다 (여덟 방향으로 이어진 것). 0은 배경. */
function components(on: (p: number) => boolean, w: number, h: number): Int32Array {
  const label = new Int32Array(w * h), stack: number[] = []; let id = 0;
  for (let s = 0; s < w * h; s++) {
    if (label[s] || !on(s)) continue;
    label[s] = ++id; stack.push(s);
    while (stack.length) {
      const p = stack.pop()!, x = p % w, y = (p / w) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const u = x + dx, v = y + dy, q = v * w + u; if (u >= 0 && v >= 0 && u < w && v < h && !label[q] && on(q)) { label[q] = id; stack.push(q); } }
    }
  }
  return label;
}
/** 기준 그림에서 파츠가 놓인 자리에 가장 많이 걸린 덩어리의 번호. 색칠된 곳에 걸리지 않으면 0. */
function landsOn(label: Int32Array, w: number, h: number, piece: PartPiece, xf: Xf): number {
  const n = new Map<number, number>(), step = Math.max(1, Math.round(Math.sqrt(piece.area) / 80));
  for (let y = 0; y < piece.box.h; y += step) for (let x = 0; x < piece.box.w; x += step) {
    if (!piece.mask[y * piece.box.w + x]) continue;
    const [rx, ry] = xfApply(xf, x + piece.box.x + 0.5, y + piece.box.y + 0.5), u = Math.floor(rx), v = Math.floor(ry);
    if (u < 0 || v < 0 || u >= w || v >= h) continue;
    const l = label[v * w + u]; if (l) n.set(l, (n.get(l) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
}

/**
 * 소품마다, 기준 그림에서 몸과 이어져 있는지. xf는 파츠 시트 좌표 → 기준 그림 좌표.
 * 흰 옷깃이 배경과 함께 지워지면 몸이 여러 덩어리로 갈라지므로, 몸 파츠가 놓인 덩어리를 모두 몸으로 친다.
 * 몸이나 소품이 색칠된 곳에 놓이지 않으면 적지 않는다: 모르는 것을 "떠 있는 소품"으로 봐주지 않는다.
 */
export function joinedInReference(ref: RefImage, bodyParts: Array<{ piece: PartPiece; xf: Xf }>, props: Array<{ name: string; piece: PartPiece; xf: Xf }>): Record<string, boolean> {
  const { img: { w, h }, mask, factor } = ref.levels.reduce((a, b) => (b.factor < a.factor ? b : a)), label = components(p => mask[p] > 0, w, h);
  const small = (xf: Xf): Xf => ({ ...xf, s: xf.s / factor, tx: xf.tx / factor, ty: xf.ty / factor }), body = new Set(bodyParts.map(b => landsOn(label, w, h, b.piece, small(b.xf))).filter(l => l > 0));
  return Object.fromEntries(props.map(p => [p.name, landsOn(label, w, h, p.piece, small(p.xf))] as const).filter(([, l]) => body.size && l).map(([n, l]) => [n, body.has(l)]));
}

/** 파츠의 윤곽 점 (조립한 좌표). */
function rim(piece: PartPiece, xf: Xf): Float64Array {
  const { w, h, x: bx, y: by } = piece.box, m = piece.mask, v: number[] = [], on = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && !!m[y * w + x];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x] && !(on(x - 1, y) && on(x + 1, y) && on(x, y - 1) && on(x, y + 1))) v.push(...xfApply(xf, x + bx + 0.5, y + by + 0.5));
  return Float64Array.from(v);
}
/** 두 파츠 사이의 가장 가까운 거리 (조립한 좌표의 단위). 겹치거나 맞닿으면 0. */
export function pieceGap(a: PartPiece, xa: Xf, b: PartPiece, xb: Xf): number {
  const ra = rim(a, xa), rb = rim(b, xb); if (!ra.length || !rb.length) return Infinity;
  const within = (r: Float64Array, p: PartPiece, xf: Xf): boolean => { for (let i = 0; i < r.length; i += 2) { const [x, y] = xfInvert(xf, r[i], r[i + 1]), u = Math.floor(x - p.box.x), v = Math.floor(y - p.box.y); if (u >= 0 && v >= 0 && u < p.box.w && v < p.box.h && p.mask[v * p.box.w + u]) return true; } return false; };
  if (within(ra, b, xb) || within(rb, a, xa)) return 0;
  let d = Infinity;
  for (let i = 0; i < ra.length; i += 2) for (let j = 0; j < rb.length; j += 2) { const x = ra[i] - rb[j], y = ra[i + 1] - rb[j + 1], q = x * x + y * y; if (q < d) d = q; }
  // 점은 칸의 가운데라서, 맞닿은 두 칸도 가운데끼리는 한 칸 떨어져 있다.
  return Math.max(0, Math.sqrt(d) - (xa.s + xb.s) / 2);
}

/** 소품 둘레 가운데 붙는 곳에 닿은 몫. 모서리에 살짝 걸친 것만으로는 닿았다고 보지 않기 위해 잰다. */
export function contactShare(piece: PartPiece, xf: Xf, targets: Array<{ piece: PartPiece; xf: Xf }>, tol: number): number {
  const r = rim(piece, xf); if (!r.length) return 0;
  const rims = targets.map(t => rim(t.piece, t.xf));
  let near = 0;
  for (let i = 0; i < r.length; i += 2) {
    const x = r[i], y = r[i + 1];
    const hit = targets.some((t, k) => {
      const [u, v] = xfInvert(t.xf, x, y), a = Math.floor(u - t.piece.box.x), b = Math.floor(v - t.piece.box.y);
      if (a >= 0 && b >= 0 && a < t.piece.box.w && b < t.piece.box.h && t.piece.mask[b * t.piece.box.w + a]) return true;
      const rb = rims[k];
      for (let j = 0; j < rb.length; j += 2) { const dx = x - rb[j], dy = y - rb[j + 1]; if (dx * dx + dy * dy <= tol * tol) return true; }
      return false;
    });
    if (hit) near++;
  }
  return near / (r.length / 2);
}

/** 파츠 시트의 점에서 파츠 그림까지의 거리 (시트 px). 그림 안이면 0. */
export function pointGap(p: PartPiece, at: [number, number]): number {
  let d = Infinity;
  for (let y = 0; y < p.box.h; y++) for (let x = 0; x < p.box.w; x++) if (p.mask[y * p.box.w + x]) { const u = Math.max(0, Math.abs(x + 0.5 + p.box.x - at[0]) - 0.5), v = Math.max(0, Math.abs(y + 0.5 + p.box.y - at[1]) - 0.5), q = u * u + v * v; if (q < d) d = q; }
  return Math.sqrt(d);
}

/** 소품이 닿아야 하는 파츠. 머리에 쓴 것은 머리카락 위에 얹혀도 닿은 것이고, 손에 든 것은 그 손에 닿아야 한다. */
export const touchTargets = (anchor: string): string[] => (anchor === 'head' ? ['head', 'hair_front', 'hair_back'] : [anchor]);

const KO: Record<string, string> = { head: '머리', torso: '몸통', hand_R: '앞쪽 손', hand_L: '뒤쪽 손' };
/** 몸의 키 (소품을 뺀 파츠의 위에서 바닥까지). 떠 있는 소품까지 키로 세면 떨어진 거리가 작아 보인다. */
function bodyHeight(built: Built, props: Set<string>): number {
  let top = 0; for (const p of built.rig.parts) if (!props.has(p.name)) for (let i = 1; i < p.vertices.length; i += 2) top = Math.min(top, p.vertices[i]);
  return Math.max(1, -top);
}

/**
 * 나17: 붙인 소품마다 붙는 곳까지의 거리. 기준 그림에서 몸과 이어져 있던 소품이 화면 1px 넘게 떨어지면 묻는다.
 * joined는 joinedInReference의 결과. 거기 없는 소품은 이어져 있던 것으로 본다 (봐줄 까닭이 없으면 봐주지 않는다).
 */
export function contactLines(built: Built, placements: Placement[], isProp: (name: string) => boolean, joined: Record<string, boolean>, about = ''): CheckLine[] {
  const props = placements.filter(p => isProp(p.part) && built.xf.has(p.part) && built.xf.has(p.anchor)), H = bodyHeight(built, new Set(props.map(p => p.part)));
  return props.map(pl => {
    const piece = built.pieces.get(pl.part)!, xf = built.xf.get(pl.part)!, on = touchTargets(pl.anchor).filter(n => built.xf.has(n) && built.pieces.has(n));
    const gap = Math.min(...on.map(n => pieceGap(piece, xf, built.pieces.get(n)!, built.xf.get(n)!))), px = Math.round(toScreenPx(gap, -built.rig.bounds.y0) * 10) / 10;
    // 쥐는 점이 그림에서 얼마나 벗어났는지는 까닭을 찾게 적어만 둔다: 손바닥 가운데로 어림한 점이라, 가는 자루를 바르게 쥔 그림에서도 조금 벗어난다.
    const off = pl.mode === 'held' && pl.grip ? toScreenPx(pointGap(piece, pl.grip) * xf.s, -built.rig.bounds.y0) : 0, grip = off >= VISIBLE_PX.value ? `. 손의 쥐는 점은 소품 그림에서 화면 ${off.toFixed(1)}px 벗어나 있어요 (어림한 점이라 판정에는 쓰지 않아요)` : '';
    const to = KO[pl.anchor] ?? pl.anchor, away = `${to}에서 화면 ${px.toFixed(1)}px (키의 ${(gap / H * 100).toFixed(1)}%) 떨어져 있어요`, floats = joined[pl.part] === false, touching = px < VISIBLE_PX.value;
    // 모서리에 살짝 걸치면 거리는 0이어도 떨어진 조각이다 (마몬 치마: 몸통과 겹친 몫 0.5%, 닿은 둘레 6%).
    // 손에 든 것은 쥔 자리만 닿는 것이 자연스러워 둘레 몫을 보지 않는다.
    const share = touching && pl.mode !== 'held' ? contactShare(piece, xf, on.map(n => ({ piece: built.pieces.get(n)!, xf: built.xf.get(n)! })), (xf.s + Math.max(...on.map(n => built.xf.get(n)!.s))) / 2 + VISIBLE_PX.value * unitsPerScreenPx(-built.rig.bounds.y0)) : 1;
    const barely = touching && share < 0.1;
    return checkLine({
      id: '나17', label: '소품이 몸에 닿는가', grade: 'ask', pass: (touching && !barely) || floats, value: px, limits: VISIBLE_PX, code: 'PROP_FLOATING', where: pl.part, show: 'poses.webp', about: `${about}|${pl.anchor}`,
      text: (barely && !floats ? `${to} 모서리에 살짝 걸쳤을 뿐이에요. 닿은 둘레는 소품 둘레의 ${(share * 100).toFixed(1)}%예요. 떨어진 조각이 아닌지 보고 답해 주세요` : touching ? `${to}에 닿아 있어요` : floats ? `${away}. 기준 그림에서도 ${eunNeun(pl.part)} 몸과 떨어져 있어요` : `${away}. 기준 그림에서는 몸에 닿아 있어요`) + grip,
    });
  });
}
