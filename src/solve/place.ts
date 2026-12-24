// 소켓이 없는 파츠(머리카락, 모자, 소품)의 자리와, 파츠별 배율을 정한다. 기준 그림이 있으면 거기서 찾는다. 파일 입출력 없음.
import { Analysis, Placement, Xf, xfApply, xfInvert, SIDES } from '../core/assemble.js';
import { PartPiece } from '../core/split.js';
import { iGa, eulReul, eunNeun } from '../core/ko.js';
import { RefImage, RefMatch, matchPart, claim, newClaim, frontOf, layerVotes } from '../core/refmatch.js';

export interface PlaceResult {
  placements: Placement[];
  /** 기준 그림에서 잰 파츠별 배율 (몸통 = 1). 기준 그림이 없으면 null. */
  scaleHints: Record<string, number> | null;
  /** 닮음 검사용: 기준 그림에서 찾은 파츠 중심 (몸통 시트 좌표). */
  refCentres: Record<string, [number, number]>;
  /** 파츠별 맞춤 결과. */
  matches: Record<string, { score: number; scale: number; rot: number }>;
  /** 파츠 시트 좌표 → 기준 그림 좌표 (확인용 그림에 쓴다). */
  found: Record<string, Xf>;
  /** 한 장으로는 그리는 순서를 맞출 수 없는 파츠: 일부는 기준 파츠 앞, 일부는 뒤. */
  layerConflicts: Array<{ part: string; anchor: string; front: number; behind: number; chosen: 'front' | 'behind'; behindMask: Uint8Array }>;
  notes: Array<{ code: string; message: string; part?: string }>;
}

const GOOD = 0.6;

/** 기준 그림 좌표에서의 두 변환으로, b 파츠 좌표 → a 파츠 좌표의 변환을 만든다 (a⁻¹ ∘ b). */
function relative(a: Xf, b: Xf): { scale: number; rot: number; tx: number; ty: number } {
  const s = b.s / a.s;
  const cos = a.cos * b.cos + a.sin * b.sin, sin = a.cos * b.sin - a.sin * b.cos; // R(b - a)
  const [tx, ty] = xfInvert(a, b.tx, b.ty);
  return { scale: s, rot: Math.atan2(sin, cos) * 180 / Math.PI, tx, ty };
}

/** 기준 그림에서 두 파츠가 차지하는 자리가 겹치는 정도 (작은 쪽 넓이 대비)와 가장 가까운 거리. */
function footprintOverlap(a: PartPiece, ma: RefMatch, b: PartPiece, mb: RefMatch): { overlap: number; gap: number } {
  // b의 마스크 픽셀을 띄엄띄엄 기준 그림으로 보내고, 그 자리가 a 안인지 본다.
  const step = Math.max(2, Math.round(Math.sqrt(b.area) / 40));
  let n = 0, hit = 0, gap = 1e9;
  const inA = (rx: number, ry: number): boolean => {
    const [sx, sy] = xfInvert(ma.xf, rx, ry);
    const px = Math.floor(sx - a.box.x), py = Math.floor(sy - a.box.y);
    return px >= 0 && py >= 0 && px < a.box.w && py < a.box.h && a.mask[py * a.box.w + px] === 1;
  };
  // a의 테두리 상자 (기준 그림 좌표)
  const corners = [[a.box.x, a.box.y], [a.box.x + a.box.w, a.box.y], [a.box.x, a.box.y + a.box.h], [a.box.x + a.box.w, a.box.y + a.box.h]].map(([x, y]) => xfApply(ma.xf, x, y));
  const ax0 = Math.min(...corners.map(c => c[0])), ax1 = Math.max(...corners.map(c => c[0])), ay0 = Math.min(...corners.map(c => c[1])), ay1 = Math.max(...corners.map(c => c[1]));
  for (let y = 0; y < b.box.h; y += step) for (let x = 0; x < b.box.w; x += step) {
    if (!b.mask[y * b.box.w + x]) continue;
    n++;
    const [rx, ry] = xfApply(mb.xf, x + b.box.x, y + b.box.y);
    if (inA(rx, ry)) hit++;
    const dx = Math.max(ax0 - rx, 0, rx - ax1), dy = Math.max(ay0 - ry, 0, ry - ay1);
    gap = Math.min(gap, Math.hypot(dx, dy));
  }
  const areaA = a.area * ma.xf.s * ma.xf.s, areaB = b.area * mb.xf.s * mb.xf.s;
  return { overlap: n ? (hit / n) * areaB / Math.min(areaA, areaB) : 0, gap };
}

/** 머리카락을 기준 그림 없이 놓는다: 머리 꼭대기와 가운데에 맞춘다. */
function hairHeuristic(a: Analysis, part: string, shiftX: number, lift: number, confidence: number): Placement | null {
  const head = a.parts.get('head'), hair = a.parts.get(part);
  if (!head || !hair) return null;
  const hb = head.feats.bbox, pb = hair.feats.bbox;
  const headW = hb.x1 - hb.x0, headH = hb.y1 - hb.y0;
  // 머리카락의 가는 삐침은 빼고, 폭이 충분해지는 높이를 정수리로 본다.
  const p = hair.feats.profile;
  let crownY = pb.y0;
  if (Math.abs(p.uy) > 0.8) { for (let t = 0; t < p.L; t++) if (p.wid[t] > hair.feats.maxWidth * 0.35) { crownY = pb.y0 + t * p.uy; break; } }
  const tx = (hb.x0 + hb.x1) / 2 + shiftX * headW - (pb.x0 + pb.x1) / 2;
  const ty = hb.y0 - lift * headH - crownY;
  return { part, bone: 'head', anchor: 'head', mode: 'relative', scale: 1, rot: 0, tx, ty, orderAnchor: 'head', layer: 'front', source: 'heuristic', confidence };
}

export function placeWithoutReference(a: Analysis): PlaceResult {
  const placements: Placement[] = [];
  const notes: PlaceResult['notes'] = [];
  for (const [part, shift, lift] of [['hair_front', 0, 0.06], ['hair_back', -0.03, 0.05]] as Array<[string, number, number]>) {
    const pl = hairHeuristic(a, part, shift, lift, 0.3);
    if (pl) { placements.push(pl); notes.push({ code: 'REF_MATCH_WEAK', part, message: `${eunNeun(part)} 기준 그림 없이 머리 꼭대기에 맞춰 놓았어요. 자리가 어긋날 수 있어요.` }); }
  }
  for (const [name, info] of a.parts) if (info.named.role === 'prop' && info.named.name === name) notes.push({ code: 'PROP_UNPLACED', part: name, message: `${eunNeun(name)} 기준 그림이 없어 자리를 찾지 못해 리그에서 뺐어요.` });
  return { placements, scaleHints: null, refCentres: {}, matches: {}, found: {}, layerConflicts: [], notes };
}

/** 소품을 놓는 순서: 답 파일이 다른 소품에 붙이라고 한 소품은 그 소품 뒤로 보낸다. 먼저 놓으면 붙을 뼈를 몰라 가슴에 붙는다. */
export function propOrder(props: string[], attach: Record<string, string>): string[] {
  const depth = (n: string, seen: string[] = []): number => (props.includes(attach[n]) && !seen.includes(n) ? 1 + depth(attach[n], [...seen, n]) : 0);
  return props.map((n, i) => ({ n, i, d: depth(n) })).sort((x, y) => x.d - y.d || x.i - y.i).map(q => q.n);
}

export function placeWithReference(a: Analysis, ref: RefImage, attach: Record<string, string>, progress?: (m: string) => void): PlaceResult {
  const notes: PlaceResult['notes'] = [];
  const torso = a.parts.get('torso');
  if (!torso) return placeWithoutReference(a);
  const names = [...a.parts.keys()].filter(n => !a.shared.has(n));
  const piece = (n: string): PartPiece => a.parts.get(n)!.piece;
  const matches = new Map<string, RefMatch>();

  // 1) 몸통으로 전체 배율을 잡는다.
  progress?.('기준 그림에서 몸통 찾는 중');
  const refH = ref.bbox.y1 - ref.bbox.y0;
  const guess = refH / Math.max(1, torso.feats.length * 2.4);
  const t0 = matchPart(torso.piece, ref, { scaleMin: guess * 0.5, scaleMax: guess * 2.0, rotations: [-8, 0, 8] });
  const K = t0.scale;
  // 2) 앞에 그려지는 것부터 차례로 찾고, 찾은 자리는 "가려진 곳"으로 적어 둔다.
  const claimed = newClaim(ref);
  const props = names.filter(n => a.parts.get(n)!.named.role === 'prop');
  const order = ['hair_front', ...props, 'hand_R', 'hand_L', 'head', 'torso', 'leg_R', 'leg_L', 'hair_back'].filter(n => names.includes(n));
  for (const n of order) {
    const role = a.parts.get(n)!.named.role;
    const rots = role === 'leg' ? [-12, -6, 0, 6, 12] : role === 'prop' ? [-30, -20, -10, 0, 10, 20, 30] : role === 'hand' ? [-90, -60, -30, 0, 30, 60, 90] : [-8, 0, 8];
    progress?.(`기준 그림에서 ${n} 찾는 중`);
    const m = matchPart(piece(n), ref, { scaleMin: K * 0.76, scaleMax: K * 1.28, rotations: rots, claimed });
    matches.set(n, m);
    if (m.score >= (role === 'hand' ? 0.66 : GOOD)) claim(piece(n), m, ref, claimed);
  }
  const good = (n: string, min = GOOD): RefMatch | null => { const m = matches.get(n); return m && m.score >= min ? m : null; };
  const mt = good('torso') ?? t0;

  // 3) 배율: 몸통을 1로 두고 파츠별 비율.
  const hints: Record<string, number> = {};
  const ok = (v: number): boolean => v >= 0.75 && v <= 1.3;
  const mh = good('head');
  if (mh && ok(mh.scale / mt.scale)) hints.head = mh.scale / mt.scale;
  const legs = SIDES.map(s => good(`leg_${s}`, 0.65)).filter((m): m is RefMatch => !!m).map(m => m.scale / mt.scale).filter(ok);
  if (legs.length) { const v = legs.reduce((s, x) => s + x, 0) / legs.length; for (const s of SIDES) if (a.parts.has(`leg_${s}`)) hints[`leg_${s}`] = v; }
  const hands = SIDES.map(s => good(`hand_${s}`, 0.6)).filter((m): m is RefMatch => !!m).map(m => m.scale / mt.scale).filter(ok);
  if (hands.length) {
    const v = hands.reduce((s, x) => s + x, 0) / hands.length;
    for (const s of SIDES) {
      if (!a.parts.has(`hand_${s}`)) continue;
      hints[`hand_${s}`] = v;
      // 팔은 기준 그림에서 자세가 달라 직접 재기 어렵다. 손목 폭이 손과 이어지는 배율로 잡는다.
      const al = a.arm[s], hd = a.hand[s];
      if (al && hd) { const sa = v * hd.wristWidth / Math.max(1, al.distalWidth); if (sa >= 0.8 && sa <= 1.15) hints[`arm_${s}`] = sa; }
    }
    // 좌우 팔은 같은 배율로.
    const arms = SIDES.map(s => hints[`arm_${s}`]).filter((x): x is number => x !== undefined);
    if (arms.length) { const v2 = arms.reduce((s, x) => s + x, 0) / arms.length; for (const s of SIDES) if (a.parts.has(`arm_${s}`)) hints[`arm_${s}`] = v2; }
  }
  for (const k of Object.keys(hints)) hints[k] = Math.round(hints[k] * 1000) / 1000;

  // 4) 자리.
  const placements: Placement[] = [];
  const hf = good('hair_front'), hb = good('hair_back');
  if (mh && hf) {
    const r = relative(mh.xf, hf.xf);
    placements.push({ part: 'hair_front', bone: 'head', anchor: 'head', mode: 'relative', ...r, orderAnchor: 'head', layer: 'front', source: 'reference', confidence: hf.score });
  } else if (a.parts.has('hair_front')) {
    const pl = hairHeuristic(a, 'hair_front', 0, 0.06, 0.3);
    if (pl) { placements.push(pl); notes.push({ code: 'REF_MATCH_WEAK', part: 'hair_front', message: '앞머리를 기준 그림에서 또렷이 찾지 못해 머리 꼭대기에 맞춰 놓았어요.' }); }
  }
  if (a.parts.has('hair_back')) {
    if (mh && hb) {
      const r = relative(mh.xf, hb.xf);
      placements.push({ part: 'hair_back', bone: 'head', anchor: 'head', mode: 'relative', ...r, orderAnchor: 'head', layer: 'behind', source: 'reference', confidence: hb.score });
    } else {
      // 뒷머리는 기준 그림에서 거의 가려져 있다. 앞머리와 같은 배율로, 정수리를 맞춰 놓는다.
      const front = placements.find(p => p.part === 'hair_front');
      const pl = hairHeuristic(a, 'hair_back', -0.03, 0.05, 0.35);
      if (pl) {
        if (front && front.source === 'reference') {
          const fp = a.parts.get('hair_front')!.feats.bbox, bp = a.parts.get('hair_back')!.feats.bbox;
          pl.scale = front.scale;
          // 앞머리의 윗변 가운데가 놓인 자리 (머리 시트 좌표)
          const fx = front.scale * (fp.x0 + fp.x1) / 2 + front.tx, fy = front.scale * fp.y0 + front.ty;
          pl.tx = fx - pl.scale * (bp.x0 + bp.x1) / 2 - 0.03 * (bp.x1 - bp.x0) * pl.scale;
          pl.ty = fy - pl.scale * bp.y0;
        }
        placements.push(pl);
        notes.push({ code: 'REF_MATCH_WEAK', part: 'hair_back', message: '뒷머리는 기준 그림에서 거의 가려져 있어, 앞머리와 같은 배율로 정수리를 맞춰 놓았어요. 미리보기에서 자리를 확인해 주세요.' });
      }
    }
  }
  // 소품: 붙는 곳을 정한다.
  const placedProps = new Map<string, Placement>();
  const layerConflicts: PlaceResult['layerConflicts'] = [];
  const boneOf = (anchor: string): string => anchor === 'head' ? 'head' : /^hand_/.test(anchor) ? anchor : anchor === 'torso' ? 'chest' : (placedProps.get(anchor)?.bone ?? 'chest');
  // 손이나 머리에 붙는 것부터, 다른 소품에 붙는 것은 나중에.
  const pending = propOrder(props, attach);
  let guard = 0;
  while (pending.length && guard++ < 20) {
    const n = pending.shift()!;
    const m = good(n, 0.55);
    if (!m) { notes.push({ code: 'PROP_UNPLACED', part: n, message: `${eulReul(n)} 기준 그림에서 찾지 못해 리그에서 뺐어요 (맞춤 점수 ${(matches.get(n)?.score ?? 0).toFixed(2)}).` }); continue; }
    let anchor = attach[n];
    if (anchor && !a.parts.has(anchor)) { notes.push({ code: 'PROP_UNPLACED', part: n, message: `답 파일이 ${eulReul(n)} 붙이라고 한 ${iGa(anchor)} 없어요.` }); anchor = ''; }
    if (!anchor) {
      const cands: Array<{ name: string; overlap: number; gap: number; pri: number }> = [];
      for (const c of ['hand_R', 'hand_L', 'head', 'torso', ...placedProps.keys()]) {
        const mc = c === 'torso' ? mt : good(c, /^hand_/.test(c) ? 0.6 : GOOD);
        if (!mc || !a.parts.has(c) || a.shared.has(c)) continue;
        const o = footprintOverlap(piece(c), mc, piece(n), m);
        cands.push({ name: c, ...o, pri: /^hand_/.test(c) ? 3 : c === 'head' ? 2 : c === 'torso' ? 0 : 1 });
      }
      const touching = cands.filter(c => c.overlap >= 0.05).sort((x, y) => y.pri - x.pri || y.overlap - x.overlap);
      const near = cands.filter(c => c.gap <= refH * 0.05).sort((x, y) => x.gap - y.gap || y.pri - x.pri);
      anchor = (touching[0] ?? near[0])?.name ?? '';
      // 아직 자리를 못 잡은 다른 소품에 붙을 수도 있으니 한 번은 미룬다.
      if (!anchor && pending.length && guard < 10) { pending.push(n); continue; }
    }
    if (!anchor) { notes.push({ code: 'PROP_UNPLACED', part: n, message: `${iGa(n)} 어디에 붙는지 알 수 없어 리그에서 뺐어요. answers.json의 attach에 적어 주세요.` }); continue; }
    const ma = anchor === 'torso' ? mt : (good(anchor, 0.5) ?? null);
    const source: Placement['source'] = attach[n] ? 'answer' : 'reference';
    let pl: Placement;
    if (/^hand_/.test(anchor) && ma) {
      const side = anchor.endsWith('_L') ? 'L' : 'R';
      const hd = a.hand[side];
      // 손이 쥔 자리: 기준 그림에서 손의 쥐는 점이 소품의 어디에 있는지.
      const g = hd ? xfApply(ma.xf, hd.grip[0], hd.grip[1]) : xfApply(ma.xf, piece(anchor).cx, piece(anchor).cy);
      const grip = xfInvert(m.xf, g[0], g[1]);
      pl = { part: n, bone: anchor, anchor, mode: 'held', scale: m.scale / mt.scale, rot: m.rot, tx: 0, ty: 0, grip, orderAnchor: `arm_${side}`, layer: 'behind', source, confidence: m.score };
    } else if (ma) {
      const r = relative(ma.xf, m.xf);
      let orderAnchor = anchor, layer: Placement['layer'] = 'front';
      if (anchor === 'head') {
        // 머리에 쓴 것: 기준 그림에서 겹치는 곳의 색으로 앞뒤를 가린다. 머리보다 뒤면 머리 뒤로, 앞머리보다 앞이면 앞머리 앞으로.
        const v = mh ? layerVotes(piece(n), m, piece('head'), mh, ref) : null;
        const tot = v ? v.front + v.behind : 0;
        if (v && tot >= 200 && Math.min(v.front, v.behind) / tot >= 0.25) {
          // 일부는 머리 앞, 일부는 머리 뒤: 한 장으로는 못 맞춘다. 많은 쪽을 따르고 그림 문제로 알린다.
          const chosen = v.behind >= v.front ? 'behind' : 'front';
          layer = chosen;
          layerConflicts.push({ part: n, anchor: 'head', front: v.front, behind: v.behind, chosen, behindMask: v.behindMask });
          notes.push({ code: 'LAYER_CONFLICT', part: n, message: `${eunNeun(n)} 기준 그림에서 ${Math.round(v.front / tot * 100)}%는 머리 앞에, ${Math.round(v.behind / tot * 100)}%는 머리 뒤에 있어요. 파츠 한 장으로는 순서를 맞출 수 없어 ${chosen === 'behind' ? '머리 뒤' : '머리 앞'}에 두었어요. 머리 뒤에 있어야 할 면(안쪽 면)이 같이 그려진 파츠예요.` });
        } else if (v && tot >= 40 && v.behind > v.front * 1.5) layer = 'behind';
        else if (hf && frontOf(piece(n), m, piece('hair_front'), hf, ref) > 0) orderAnchor = 'hair_front';
      }
      pl = { part: n, bone: boneOf(anchor), anchor, mode: 'relative', ...r, orderAnchor, layer, source, confidence: m.score };
    } else { notes.push({ code: 'PROP_UNPLACED', part: n, message: `${eulReul(n)} 붙일 ${eulReul(anchor)} 기준 그림에서 찾지 못했어요.` }); continue; }
    placements.push(pl); placedProps.set(n, pl);
  }

  // 5) 닮음 검사용 중심.
  const refCentres: Record<string, [number, number]> = {};
  for (const n of ['head', 'leg_R', 'leg_L']) {
    const m = good(n, 0.65);
    if (!m) continue;
    const [rx, ry] = xfApply(m.xf, piece(n).cx, piece(n).cy);
    refCentres[n] = xfInvert(mt.xf, rx, ry);
  }
  const out: PlaceResult['matches'] = {};
  for (const [n, m] of matches) out[n] = { score: Math.round(m.score * 1000) / 1000, scale: Math.round(m.scale / mt.scale * 1000) / 1000, rot: m.rot };
  const found: Record<string, Xf> = {};
  for (const [n, m] of matches) found[n] = m.xf;
  return { placements, scaleHints: Object.keys(hints).length ? hints : null, refCentres, matches: out, found, layerConflicts, notes };
}
