// 기준 그림과 견주는 테스트들(tests/direction*.test.ts)이 같이 쓰는 것.
import { drawPuppetSheet, drawPuppetReference, PuppetOptions, PuppetRefOptions } from './puppet.js';
import { Raster } from '../../src/core/raster.js';
import { splitSheet, PartPiece } from '../../src/core/split.js';
import { findSkinReference, measurePart } from '../../src/core/measure.js';
import { nameParts } from '../../src/core/naming.js';
import { analyze, Analysis, xfApply } from '../../src/core/assemble.js';
import { prepareRef } from '../../src/core/refmatch.js';
import { placeWithReference, PlaceResult, AnchorCandidate } from '../../src/solve/place.js';
import { directionGate, DirectionItem } from '../../src/core/direction.js';

export function load(opts: PuppetOptions, ref: PuppetRefOptions = {}, attach: Record<string, string> = {}): { analysis: Analysis; place: PlaceResult } {
  const split = splitSheet(drawPuppetSheet(opts));
  const skin = findSkinReference(split.parts);
  const feats = split.parts.map(p => measurePart(p, skin));
  const names = nameParts(feats);
  const analysis = analyze(names.parts.map(n => ({ piece: split.parts.find(p => p.id === n.id)!, named: n, feats: feats.find(f => f.id === n.id)! })));
  const place = placeWithReference(analysis, prepareRef(drawPuppetReference(opts, ref)), attach);
  return { analysis, place };
}

export const direction = (opts: PuppetOptions): Map<string, DirectionItem> => {
  const { analysis, place } = load(opts);
  return new Map(directionGate(analysis, place.ctx!).map(i => [i.part, i]));
};

/** 시트의 소품 이름. 모자는 가로로 넓고 막대는 세로로 길다. */
export const propNames = (analysis: Analysis): { hat?: string; stick?: string } => {
  const out: { hat?: string; stick?: string } = {};
  for (const [n, info] of analysis.parts) if (info.named.role === 'prop') { if (info.piece.box.w > info.piece.box.h) out.hat = n; else out.stick = n; }
  return out;
};

/** 소품이 붙은 곳을 모은다 (소품 이름은 prop_번호라, 붙은 곳으로 본다). */
export const propsOn = (place: PlaceResult): string[] => place.placements.filter(p => /^prop_/.test(p.part)).map(p => p.anchor).sort();

export const cand = (name: string, overlap: number, share = overlap, gap = 0, score = 0.8): AnchorCandidate => ({ name, kind: /^hand_/.test(name) ? 'hand' : name === 'head' ? 'head' : name === 'torso' ? 'torso' : 'prop', overlap, share, gap, score });

/** 기준 그림에서 color와 같은 색인 곳을 조금 어둡게 한다 (진짜 파츠 자리의 색이 시트와 조금 다른 그림). area 안만.
 *  실제 그림에서 잰 색 점수 차이(0.08 안쪽)만큼만 흐리게 한다. */
const DIM = 0.97;

export function shade(img: Raster, color: readonly number[], area: (x: number, y: number) => boolean, dim = DIM): void {
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const i = (y * img.w + x) * 4;
    if (area(x, y) && img.data[i] === color[0] && img.data[i + 1] === color[1] && img.data[i + 2] === color[2]) for (let c = 0; c < 3; c++) img.data[i + c] = Math.round(img.data[i + c] * dim);
  }
}

/** 시트에서 잘라낸 파츠를 k배로 줄여 기준 그림의 (x0, y0)에 덧그린다. 색이 시트와 똑같은 닮은꼴이다. */
export function copyOf(img: Raster, piece: PartPiece, k: number, x0: number, y0: number, dim = 1): void {
  for (let y = 0; y < Math.floor(piece.box.h * k); y++) for (let x = 0; x < Math.floor(piece.box.w * k); x++) {
    const s = Math.floor(y / k) * piece.box.w + Math.floor(x / k);
    if (!piece.mask[s]) continue;
    const d = ((y0 + y) * img.w + x0 + x) * 4;
    for (let c = 0; c < 4; c++) img.data[d + c] = c < 3 ? Math.round(piece.image.data[s * 4 + c] * dim) : piece.image.data[s * 4 + c];
  }
}

/** 시트의 파츠를 분석하고, 손댄 기준 그림에서 자리를 찾는다. */
export function placeOn(change: (ref: Raster, a: Analysis) => void): { analysis: Analysis; place: PlaceResult } {
  const { analysis } = load({});
  const ref = drawPuppetReference({});
  change(ref, analysis);
  return { analysis, place: placeWithReference(analysis, prepareRef(ref), {}) };
}

/** 찾은 파츠의 가운데가 바른 자리(시트 자리에서 dx, dy만큼 옮긴 곳)에서 얼마나 떨어졌는지. */
export function off(a: Analysis, place: PlaceResult, name: string, dx: number, dy: number): number {
  const piece = a.parts.get(name)!.piece, [x, y] = xfApply(place.found[name], piece.cx, piece.cy);
  return Math.hypot(x - (piece.cx + dx), y - (piece.cy + dy));
}
