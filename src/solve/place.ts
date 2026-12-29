// 소켓이 없는 파츠(머리카락, 모자, 소품)의 자리와, 파츠별 배율을 정한다. 기준 그림이 있으면 거기서 찾는다. 파일 입출력 없음.
import { Analysis, Placement, Xf, xfApply, xfInvert, SIDES, assemble, defaultChoice } from '../core/assemble.js';
import { PartPiece } from '../core/split.js';
import { iGa, eulReul, eunNeun } from '../core/ko.js';
import { RefImage, RefMatch, RefContext, matchPart, MatchOptions, SCALE_STEP, claim, newClaim, frontOf, layerVotes } from '../core/refmatch.js';
import { RECEIVED_LIMITS } from '../core/received.js';
import { HIP_NEAR } from '../core/direction.js';

export interface PlaceResult {
  placements: Placement[];
  /** 기준 그림에서 잰 파츠별 배율 (몸통 = 1). 기준 그림이 없으면 null. */
  scaleHints: Record<string, number> | null;
  /** 닮음 검사용: 기준 그림에서 찾은 파츠 중심 (몸통 시트 좌표). */
  refCentres: Record<string, [number, number]>;
  /** 기준 그림에서 이름을 견줄 근거를 하나도 얻지 못했다 (나14를 물어야 한다). */
  unseen?: boolean;
  /** 파츠별 맞춤 결과. */
  matches: Record<string, { score: number; scale: number; rot: number; x: number; y: number }>;
  /** 파츠 시트 좌표 → 기준 그림 좌표 (확인용 그림에 쓴다). */
  found: Record<string, Xf>;
  /** 한 장으로는 그리는 순서를 맞출 수 없는 파츠: 일부는 기준 파츠 앞, 일부는 뒤. */
  layerConflicts: Array<{ part: string; anchor: string; front: number; behind: number; chosen: 'front' | 'behind'; behindMask: Uint8Array }>;
  notes: Array<{ code: string; message: string; part?: string }>;
  /** 붙일 곳을 믿을 만큼 가리지 못한 소품. 답(answers.json의 attach)이 있어야 합격할 수 있다. */
  attachIssues: AttachIssue[];
  /** 방향 검수에 쓰는 것: 기준 그림에서 찾은 자리와, 파츠마다 그 파츠를 찾기 직전의 "가려진 곳". 기준 그림이 없으면 없다. */
  ctx?: RefContext;
}

export interface AttachIssue {
  part: string;
  /** ATTACH_UNSURE: 붙일 곳을 어림으로 골랐다. ATTACH_NOT_FOUND: 기준 그림에서 찾지 못했거나 붙일 곳이 없다. */
  code: 'ATTACH_UNSURE' | 'ATTACH_NOT_FOUND';
  /** 어림으로 고른 곳. 고르지 못했으면 null. */
  guess: string | null;
  /** 답으로 고를 수 있는 곳. */
  options: string[];
  why: string;
}

/** 조립한 키에서 구한 배율의 아래 끝에 두는 여유 (잠정, 출처 없음). 찾는 범위를 정할 뿐 판정하지 않는다. */
const SIZE_SLACK = 0.8;
/** 자유롭게 찾은 다리의 골반 끝이 위 반지름의 이 배수 넘게 벗어나면 남의 자리에 얹힌 것으로 보고 묶어서 다시 찾는다 (잠정). */
const FAR = 2;
/** 크기의 아래 끝을 걸어 찾은 자리의 색 점수가 자유롭게 찾은 것보다 이만큼 넘게 낮으면 자유롭게 찾은 것을 둔다 (잠정). */
const HELD_DROP = 0.1;
/** 골반에 묶어 찾을 때의 기울기. 방향 검수(direction.ts)와 같다. */
const LEG_PINNED_ROTS = [-24, -16, -8, 0, 8, 16, 24];
const GOOD = 0.6;
/** 두 손이나 두 다리의 자리를 바꿨을 때 점수의 합이 이만큼까지 줄어도 같은 것으로 본다 (잠정 값). */
const ALIKE = 0.05;
/** 이 점수 위로 맞은 파츠의 배율만 몸통의 배율을 의심하는 데 쓴다 (잠정 값). */
const SURE = 0.75;
/** 머리와 두 다리의 배율을 따라 몸통을 다시 맞췄을 때 받아들이는 점수 차 (잠정 값). 두 팔이 몸통의 양옆을 덮은 그림에서 0.1쯤 떨어진다. */
const TORSO_SLACK = 0.12;
/** 소품이 붙을 수 있는 곳의 종류. */
export type AnchorKind = 'hand' | 'head' | 'torso' | 'prop';
/** 붙일 곳 후보 하나: 기준 그림에서 소품과 겹친 정도(overlap, 둘 중 작은 쪽 넓이 대비), 소품 넓이 가운데 그 위에 놓인 몫(share), 떨어진 거리(gap, px), 그 후보를 찾은 점수. */
export interface AnchorCandidate { name: string; kind: AnchorKind; overlap: number; share: number; gap: number; score: number }
/** 겹침이 이만큼이면 닿아 있다고 본다 (잠정 값). */
export const TOUCH = 0.05;
/** 겹침이 이만큼이면 살짝 닿은 것이다. 닿았다고 치지는 않고, 어림으로 삼아 묻는다 (잠정 값). */
export const BRUSH = 0.01;
/** 닿지 않았어도 이 거리(기준 그림 키 대비) 안에 있으면 어림으로 삼아 묻는다 (잠정 값). */
export const NEAR_GAP = 0.05;
/** 머리 바로 곁에 있는 소품이 손에는 이만큼도 겹치지 않았으면, 쓴 것인지 쥔 것인지 묻는다 (잠정 값, 묻기만 정한다). */
export const FIRM_GRIP = 0.5;
/** 소품이 몸통 넓이의 이만큼은 되고 몸통에도 걸쳐 있으면 망토처럼 몸통에 붙는 것일 수 있어, 손이나 머리에 말없이 붙이지 않고 묻는다 (임시 값, 묻기만 정한다). */
export const BIG_PROP = 0.6;
/** 소품 넓이의 이만큼이 몸통 위에 놓여 있으면 몸통에 붙은 장식으로 본다 (잠정 값, 묻기만 정한다). */
export const MOSTLY_ON = 0.8;
/**
 * 두 손이 같은 자리에서 찾아졌을 때 남길 손. 그 자리에서 제 어깨까지의 거리로 정하되,
 * 거리가 5% 안으로 비슷하면 앞쪽 손(hand_R)을 남긴다. 근소한 거리 차이는 어느 손인지의 근거가 되지 못하고,
 * 실행마다 미세한 계산 차이로 남길 손이 뒤집히면 점수가 크게 갈린다 (A06: ok 53.4와 below 22.8).
 */
export const keepHand = (distR: number, distL: number): 'hand_R' | 'hand_L' => (distR <= distL * 1.05 ? 'hand_R' : 'hand_L');
export interface AnchorChoice {
  /** 고른 곳. 고르지 못했으면 빈 문자열. */
  anchor: string;
  /** worn 머리에 씀, held 손에 닿음, touching 다른 파츠에 닿음, brushing 살짝 닿음, near 가까이만 있음, none 후보 없음. */
  how: 'worn' | 'held' | 'touching' | 'brushing' | 'near' | 'none';
  /** 비어 있지 않으면 어림이라 답이 필요하다. */
  unsure: string;
}
/**
 * 소품을 붙일 곳을 고른다. 또렷이 닿아 있을 때만 묻지 않고 정하고, 살짝 닿았거나 가까이만 있으면 어림(unsure)으로 돌려준다.
 * 살짝 닿은 것을 묻지 않고 붙이면, 머리를 작게 찾은 그림에서 모자가 옆에 든 손에 붙은 채 합격이 나간다.
 */
export function chooseAnchor(cands: AnchorCandidate[], refH: number, n = '소품', size = 0): AnchorChoice {
  const choice = closest(cands, refH, n);
  const torso = cands.find(c => c.kind === 'torso' && c.overlap >= TOUCH);
  if (size >= BIG_PROP && torso && cands.some(c => c.name === choice.anchor && (c.kind === 'hand' || c.kind === 'head'))) {
    return { anchor: torso.name, how: 'touching', unsure: `${eunNeun(n)} 몸통만큼 큰 소품(몸통 넓이의 ${Math.round(size * 100)}%)이 몸통에도 걸쳐 있어요. ${choice.anchor}에도 닿아 있지만, 망토처럼 몸통에 붙는 것인지 확인이 필요해요.` };
  }
  return choice;
}
/** 겹친 정도와 거리만으로 고른 곳. */
function closest(cands: AnchorCandidate[], refH: number, n: string): AnchorChoice {
  const pct = (v: number): string => `${Math.round(v * 100)}%`;
  const touching = cands.filter(c => c.overlap >= TOUCH);
  const onHead = touching.find(c => c.kind === 'head');
  const inHand = touching.filter(c => c.kind === 'hand').sort((x, y) => y.overlap - x.overlap || y.score - x.score);
  if (onHead && onHead.share >= WORN_SHARE) {
    // 소품의 큰 몫이 머리 위에 놓여 있으면 머리에 쓴 것이다. 손이 그 둘레에 있어도 손에 쥔 것으로 보지 않는다.
    const h = inHand.find(c => c.score >= GOOD);
    return { anchor: 'head', how: 'worn', unsure: h ? `${eunNeun(n)} 기준 그림에서 ${pct(onHead.share)}가 머리 위에 놓여 있어 머리에 붙였는데, ${h.name}에도 닿아 있어요.` : '' };
  }
  if (inHand.length) {
    // 머리를 작게 찾으면 쓴 모자가 머리에서 떨어져 보이고, 옆에 든 손에만 스친다.
    const beside = !onHead && inHand[0].overlap < FIRM_GRIP && cands.some(c => c.kind === 'head' && c.gap > 0 && c.gap <= refH * NEAR_GAP);
    return { anchor: inHand[0].name, how: 'held', unsure: beside ? `${eunNeun(n)} 기준 그림에서 ${inHand[0].name}에 닿아 있지만 머리 바로 곁이라, 손에 쥔 것인지 머리에 쓴 것인지 확인이 필요해요.` : '' };
  }
  if (touching.length) {
    const pri: Record<AnchorKind, number> = { hand: 3, head: 2, prop: 1, torso: 0 };
    return { anchor: [...touching].sort((x, y) => pri[y.kind] - pri[x.kind] || y.overlap - x.overlap)[0].name, how: 'touching', unsure: '' };
  }
  const brushing = cands.filter(c => c.overlap >= BRUSH).sort((x, y) => y.overlap - x.overlap);
  if (brushing.length) return { anchor: brushing[0].name, how: 'brushing', unsure: `${eunNeun(n)} 기준 그림에서 ${brushing[0].name}에 살짝만 닿아 있어요 (겹친 넓이 ${(brushing[0].overlap * 100).toFixed(1)}%). 거기에 붙는 것이 맞는지 확인이 필요해요.` };
  const near = cands.filter(c => c.gap <= refH * NEAR_GAP).sort((x, y) => x.gap - y.gap);
  if (near.length) return { anchor: near[0].name, how: 'near', unsure: `${eunNeun(n)} 기준 그림에서 어느 파츠와도 닿아 있지 않아요. 가장 가까운 곳은 ${near[0].name}예요.` };
  return { anchor: '', how: 'none', unsure: '' };
}
/** 소품이 이만큼(소품 넓이 대비) 머리 위에 놓여 있으면 손에 쥔 것이 아니라 머리에 쓴 것으로 본다. */
export const WORN_SHARE = 0.2;

/** 기준 그림 좌표에서의 두 변환으로, b 파츠 좌표 → a 파츠 좌표의 변환을 만든다 (a⁻¹ ∘ b). */
function relative(a: Xf, b: Xf): { scale: number; rot: number; tx: number; ty: number } {
  const s = b.s / a.s;
  const cos = a.cos * b.cos + a.sin * b.sin, sin = a.cos * b.sin - a.sin * b.cos; // R(b - a)
  const [tx, ty] = xfInvert(a, b.tx, b.ty);
  return { scale: s, rot: Math.atan2(sin, cos) * 180 / Math.PI, tx, ty };
}

/** 기준 그림에서 두 파츠가 차지하는 자리가 겹치는 정도 (작은 쪽 넓이 대비)와 가장 가까운 거리. */
function footprintOverlap(a: PartPiece, ma: RefMatch, b: PartPiece, mb: RefMatch): { overlap: number; share: number; gap: number } {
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
  // share: b의 넓이 가운데 a 위에 놓인 몫.
  return { overlap: n ? (hit / n) * areaB / Math.min(areaA, areaB) : 0, share: n ? hit / n : 0, gap };
}

/** 기준 그림에 놓았을 때 (x, y)에 가장 가까운 파츠 픽셀의 시트 좌표. 빈 파츠면 null. */
export function nearestPixel(p: Pick<PartPiece, 'box' | 'mask'>, xf: Xf, x: number, y: number): [number, number] | null {
  let best: [number, number] | null = null, near = Infinity;
  for (let j = 0; j < p.box.h; j++) for (let i = 0; i < p.box.w; i++) {
    if (!p.mask[j * p.box.w + i]) continue;
    const [rx, ry] = xfApply(xf, i + p.box.x, j + p.box.y), d = (rx - x) ** 2 + (ry - y) ** 2;
    if (d < near) { near = d; best = [i + p.box.x, j + p.box.y]; }
  }
  return best;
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
    if (pl) { placements.push(pl); notes.push({ code: 'REF_MATCH_WEAK', part, message: `${eunNeun(part)} 기준 그림과 견주지 못해 머리 꼭대기에 맞춰 놓았어요. 자리가 어긋날 수 있어요.` }); }
  }
  for (const [name, info] of a.parts) if (info.named.role === 'prop' && info.named.name === name) notes.push({ code: 'PROP_UNPLACED', part: name, message: `${eunNeun(name)} 몸통이 없어 기준 그림과 견주지 못해 자리를 찾지 못했고, 리그에서 뺐어요.` });
  return { placements, scaleHints: null, refCentres: {}, matches: {}, found: {}, layerConflicts: [], notes, attachIssues: [] };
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
  const names = [...a.parts.keys()].filter(n => !a.shared.has(n) && n !== 'head_torso'); // 합본은 torso 별칭으로 한 번만 찾는다
  const piece = (n: string): PartPiece => a.parts.get(n)!.piece;
  const matches = new Map<string, RefMatch>();

  // 1) 몸통으로 전체 배율을 잡는다.
  progress?.('기준 그림에서 몸통 찾는 중');
  const refH = ref.bbox.y1 - ref.bbox.y0;
  const guess = refH / Math.max(1, torso.feats.length * 2.4);
  // 파츠를 아무리 겹치지 않게 쌓아도 인물보다 작으면 그 배율은 틀린 것이다. 평평한 옷은 작게 줄일수록 색이 더 잘 맞아서,
  // 색만 보면 몸통을 반 크기로 줄여 옷자락에 얹는다. 조립한 키로 배율의 아래 끝을 정한다 (머리를 크게 그린 시트는 아래 끝이 낮아져 안전하다).
  const stack = -assemble(a, defaultChoice(a), [], 'size').rig.bounds.y0;
  const floor = stack > 0 ? refH / stack * SIZE_SLACK : 0;
  // 넓게 찾을 때도 머리, 몸통, 다리를 이은 길이로 어림한 배율에서 크게 벗어나지 않게 한다. 몸통 하나의 길이로만 어림하면, 뒷머리를 몸통이라고 부른 시트에서
  // 그 둥근 조각을 절반으로 줄여 머리카락 한 가닥에 얹고 "몸통을 찾았다"고 한다.
  const tall = ['head', 'torso', a.parts.has('leg_R') ? 'leg_R' : 'leg_L'].map(n => a.parts.get(n)?.feats.length), body = tall.every(v => v) ? refH / tall.reduce((s: number, v) => s + v!, 0) : null;
  const whole = { scaleMin: body ? body * 0.65 : guess * 0.5, scaleMax: body ? body * 1.6 : guess * 2.0, rotations: [-8, 0, 8] };
  /** 크기의 아래 끝을 걸어 다시 찾은 것은 색이 자유롭게 찾은 것에 가까울 때만 쓴다. 긴 깃발이나 지팡이로 인물 상자가 커지면 아래 끝이 틀린 것일 수 있다. */
  const sturdier = (free: RefMatch, held: RefMatch, n: string): RefMatch => {
    // 몸통을 다시 찾았는데 도로 아래 끝보다 작고 자유롭게 찾은 것과 눈금 한 칸 안이면, 바뀐 것이 없으니 그대로 둔다 (모자나 막대로 인물 상자만 커진 것).
    // 눈금 한 칸보다 크게 키워 찾았으면 아래 끝에 못 미쳐도 쓴다. 다리에는 걸지 않는다: 걸어 찾은 낮은 점수를 그대로 두어야 근거로 잘못 쓰지 않는다.
    const drifted = n === 'torso' && held.scale < floor / SCALE_STEP && held.scale <= free.scale * SCALE_STEP;
    if (!drifted && held.score >= free.score - HELD_DROP) {
      progress?.(`${n}: 자유롭게 찾은 자리(${free.score.toFixed(2)}, ${free.scale.toFixed(2)}배) 대신 몸의 크기에 맞는 자리(${held.score.toFixed(2)}, ${held.scale.toFixed(2)}배)를 써요`);
      return held;
    }
    return free;
  };
  let t0 = matchPart(torso.piece, ref, whole);
  // 아래 끝에서 찾기의 눈금 한 칸 안이면 작은 것인지 가릴 수 없으니 그대로 둔다.
  if (t0.scale < floor / SCALE_STEP) t0 = sturdier(t0, matchPart(torso.piece, ref, { ...whole, scaleMin: floor, scaleMax: Math.max(whole.scaleMax, floor * 1.6) }), 'torso');
  // 넓은 배율에서 찾으면 10%쯤 작거나 크게 놓고 멈출 때가 있다. 모든 파츠의 배율이 여기서 나오므로 둘레를 한 번 더 찾는다.
  const again = matchPart(torso.piece, ref, { ...whole, scaleMin: Math.max(whole.scaleMin, t0.scale * 0.82), scaleMax: Math.min(Math.max(whole.scaleMax, t0.scale), t0.scale * 1.22) });
  if (again.score > t0.score) t0 = again;
  let K = t0.scale;
  // 2) 앞에 그려지는 것부터 차례로 찾고, 찾은 자리는 "가려진 곳"으로 적어 둔다.
  //    손은 몸 파츠(머리, 몸통, 다리) 다음에 찾는다. 손은 작은 살색 덩어리라 가장 틀리기 쉬운데,
  //    손을 먼저 찾아 자리를 잡게 하면 얼굴 살색 위에 얹힌 손이 머리 찾기까지 망친다 (1024px 시트에서 실제로 그랬다).
  const claimed = newClaim(ref);
  const before = new Map<string, Uint8Array[]>();
  const props = names.filter(n => a.parts.get(n)!.named.role === 'prop');
  const rotsOf = (n: string): number[] => {
    const role = a.parts.get(n)!.named.role;
    return role === 'leg' ? [-12, -6, 0, 6, 12] : role === 'prop' ? [-30, -20, -10, 0, 10, 20, 30] : role === 'hand' ? [-90, -60, -30, 0, 30, 60, 90] : [-8, 0, 8];
  };
  /** 다리의 골반 쪽 끝이 와야 할 자리: 몸통의 골반. 몸통을 또렷이 찾지 못했으면 묶지 않는다. */
  const hipPin = (n: string): MatchOptions['pin'] => {
    const side = n === 'leg_R' ? 'R' : n === 'leg_L' ? 'L' : null, leg = side ? a.leg[side] : undefined;
    const tm = matches.get('torso') ?? t0;
    if (!side || !leg || !a.torso || tm.score < GOOD) return undefined;
    const p = leg.prox[0], h = a.torso.hip(side, leg.capRadius)[0];
    const [rx, ry] = xfApply(tm.xf, h.x, h.y);
    return { sx: p.x, sy: p.y, rx, ry, radius: refH * HIP_NEAR };
  };
  /** 골반에 묶어서 찾은 다리. 묶은 자리는 몸통에서 나온 것이라, 몸통 이름을 견주는 근거(나14)로 쓰지 않는다. */
  const moved = new Set<string>();
  /** 먼저 자유롭게 찾고, 몸의 크기나 달리는 자리가 말이 안 될 때만 그 조건을 걸어 다시 찾는다. */
  const find = (n: string, cl: Uint8Array[]): RefMatch => {
    const opt: MatchOptions = { scaleMin: K * 0.76, scaleMax: K * 1.36, prefer: a.parts.get(n)!.named.role === 'prop' ? K : undefined, rotations: rotsOf(n), claimed: cl };
    let m = matchPart(piece(n), ref, opt);
    if ((n === 'torso' || a.parts.get(n)!.named.role === 'leg') && m.scale < floor / SCALE_STEP) {
      const scaleMin = Math.max(opt.scaleMin, floor);
      m = sturdier(m, matchPart(piece(n), ref, { ...opt, scaleMin, scaleMax: Math.max(opt.scaleMax, scaleMin * 1.28) }), n);
    }
    const pin = hipPin(n);
    if (pin) {
      const [hx, hy] = xfApply(m.xf, pin.sx, pin.sy);
      if (Math.hypot(hx - pin.rx, hy - pin.ry) > pin.radius * FAR) {
        moved.add(n);
        const scaleMin = Math.max(opt.scaleMin, floor);
        // 다리는 골반에 달려 있어야 하므로 색 점수가 낮아져도 묶어 찾은 자리를 쓴다.
        progress?.(`${n}: 자유롭게 찾은 자리(${m.score.toFixed(2)})는 골반에서 멀어, 골반에 묶어 다시 찾아요`);
        m = matchPart(piece(n), ref, { ...opt, scaleMin, scaleMax: Math.max(opt.scaleMax, scaleMin * 1.28), rotations: LEG_PINNED_ROTS, pin });
      }
    }
    return m;
  };
  const stage = (list: string[]): void => {
    for (const n of list.filter(x => names.includes(x))) {
      progress?.(`기준 그림에서 ${n} 찾는 중`);
      before.set(n, claimed.map(c => c.slice()));
      const m = find(n, claimed);
      matches.set(n, m);
      if (m.score >= GOOD) claim(piece(n), m, ref, claimed);
    }
  };
  stage(['hair_front', ...props]);
  /** 손보다 앞에 올 수 있는 것(앞머리, 소품)만 자리 잡은 상태. 손은 이 상태에서 찾는다. */
  const frontClaims = claimed.map(c => c.slice());
  stage(['head', 'torso']);
  /** 두 다리는 거의 같게 생겨서, 먼저 찾은 앞다리가 뒷다리 자리에 얹힐 때가 있다. 두 자리를 바꿔 제 골반에 가까워지면 바꾼 자리에서 다시 찾는다. */
  const beforeLegs = claimed.map(c => c.slice());
  stage(['leg_R', 'leg_L']);
  const good = (n: string, min = GOOD): RefMatch | null => { const m = matches.get(n); return m && m.score >= min ? m : null; };
  // 몸통이 머리보다 위에서 찾아졌으면 몸통이 아니다 (뒷머리를 몸통이라고 부르면 머리카락 위에서 0.9점으로 찾아진다). 찾지 못한 것으로 쳐서 이름을 묻게 한다.
  {
    const m = matches.get('torso'), h = good('head');
    if (m && h && xfApply(m.xf, torso.piece.cx, torso.piece.cy)[1] < xfApply(h.xf, piece('head').cx, piece('head').cy)[1]) { matches.set('torso', { ...m, score: 0 }); t0 = { ...t0, score: 0 }; progress?.('몸통이 머리보다 위에서 찾아져, 찾지 못한 것으로 쳤어요'); }
  }
  // 팔에 가려진 몸통은 10%쯤 작게 놓아도 점수가 같을 때가 있다. 두 다리와 또 하나(머리나 손)의 배율이 서로 같은데 몸통만 다르면, 그 배율에서 몸통을 다시 맞춰 보고 점수가 크게 떨어지지 않으면 그쪽을 믿는다.
  // 머리만 다른 크기로 그린 시트가 있어서, 머리가 다리와 다르면 손에게 묻는다.
  const agree = (): void => {
    const legScales = ['leg_R', 'leg_L'].map(n => good(n, SURE)?.scale ?? 0), old = good('torso') ?? t0, near5 = (x: number, y: number): boolean => x > 0 && y > 0 && Math.abs(x / y - 1) <= 0.05;
    if (near5(legScales[0], legScales[1])) {
      const leg = (legScales[0] + legScales[1]) / 2, headVotes = near5(good('head', SURE)?.scale ?? 0, leg);
      const handVotes = (n: string): boolean => {
        if (!a.parts.has(n) || a.shared.has(n)) return false;
        const m = matchPart(piece(n), ref, { scaleMin: K * 0.76, scaleMax: K * 1.36, rotations: rotsOf(n), claimed: claimed.map(c => c.slice()) });
        return m.score >= SURE && near5(m.scale, leg);
      };
      if (!near5(leg, old.scale) && (headVotes || handVotes('hand_R') || handVotes('hand_L'))) {
        const m = matchPart(torso.piece, ref, { scaleMin: leg * 0.97, scaleMax: leg * 1.03, rotations: [-4, 0, 4] });
        if (m.score >= GOOD && m.score >= old.score - TORSO_SLACK) { matches.set('torso', m); K = m.scale; progress?.(`몸통의 배율을 다른 파츠들에 맞춰 다시 찾았어요 (${old.scale.toFixed(3)} → ${m.scale.toFixed(3)})`); }
      }
    }
  };
  agree();
  let mt = good('torso') ?? t0;
  if (good('leg_R') && good('leg_L') && a.torso && a.leg.R && a.leg.L) {
    const hipX = (sd: 'R' | 'L'): number => { const h = a.torso!.hip(sd, a.leg[sd]!.capRadius)[0]; return xfApply(mt.xf, h.x, h.y)[0]; };
    const topX = (sd: 'R' | 'L', of: 'R' | 'L' = sd): number => { const p = a.leg[sd]!.prox[0]; return xfApply(matches.get(`leg_${of}`)!.xf, p.x, p.y)[0]; };
    const [r, l, hr, hl] = [topX('R'), topX('L'), hipX('R'), hipX('L')];
    if (Math.abs(l - hr) + Math.abs(r - hl) < Math.abs(r - hr) + Math.abs(l - hl)) {
      const old = { R: matches.get('leg_R')!, L: matches.get('leg_L')! }, cl = beforeLegs.map(c => c.slice()), w = refH * 0.04;
      const near = (n: string, m: RefMatch, on: string): RefMatch => { const [x, y] = xfApply(m.xf, piece(on).cx, piece(on).cy); return matchPart(piece(n), ref, { scaleMin: K * 0.76, scaleMax: K * 1.28, rotations: rotsOf(n), claimed: cl, window: { x0: x - w, y0: y - w, x1: x + w, y1: y + w } }); };
      const r2 = near('leg_R', old.L, 'leg_L'), first = cl.map(c => c.slice());
      if (r2.score >= GOOD) claim(piece('leg_R'), r2, ref, cl);
      const l2 = near('leg_L', old.R, 'leg_R');
      if (r2.score >= GOOD && l2.score >= GOOD && r2.score + l2.score >= old.R.score + old.L.score - ALIKE) {
        claim(piece('leg_L'), l2, ref, cl);
        matches.set('leg_R', r2); matches.set('leg_L', l2); moved.delete('leg_R'); moved.delete('leg_L'); before.set('leg_R', first);
        before.set('leg_L', first.map(c => c.slice())); claim(piece('leg_R'), r2, ref, before.get('leg_L')!);
        cl.forEach((c, i) => claimed[i].set(c));
        progress?.('두 다리가 서로의 자리에서 찾아져 바꿨어요 (바꿔도 점수가 거의 같아요)');
        // 다리가 제자리를 찾으면 배율도 달라진다. 그 배율로 몸통을 한 번 더 견준다.
        agree();
        mt = good('torso') ?? t0;
      }
    }
  }
  /**
   * 손을 찾은 자리를 믿어도 되는지. 손은 살색 덩어리라, 또렷이 찾지 못하면 얼굴이나 다리의 살색 위에 얹히기 쉽다.
   * 잘 맞은 머리, 몸통, 다리 위에 절반 넘게 놓인 손은, 그 자리의 기준 그림 색이 뒤 파츠보다 손에 또렷이 더 가까울 때만 믿는다
   * (검은 바지 앞의 손은 가려지지만, 맨다리나 얼굴 위의 살색 덩어리는 그 파츠의 살색과 구별되지 않는다).
   */
  const handOk = (c: string, m: RefMatch): boolean => {
    for (const o of ['head', 'torso', 'leg_R', 'leg_L']) {
      const mo = o === 'torso' ? mt : good(o);
      if (!mo || !a.parts.has(o) || a.shared.has(o)) continue;
      if (footprintOverlap(piece(o), mo, piece(c), m).share >= 0.5 && frontOf(piece(c), m, piece(o), mo, ref) <= 0) return false;
    }
    return true;
  };
  const HAND_MIN = 0.55;
  const badHands = new Set<string>();
  const handNames = ['hand_R', 'hand_L'].filter(n => names.includes(n));
  for (const n of handNames) {
    progress?.(`기준 그림에서 ${n} 찾는 중`);
    before.set(n, frontClaims.map(c => c.slice()));
    let m = find(n, frontClaims);
    if (!(m.score >= HAND_MIN && handOk(n, m))) {
      // 몸의 살색 위에 얹혔다. 몸 파츠가 차지한 곳을 막고 한 번 더 찾는다 (지팡이를 쥔 손처럼 몸 밖에 있는 손을 찾으려고).
      const m2 = find(n, claimed);
      if (m2.score >= HAND_MIN) { progress?.(`${n}: 처음 찾은 자리(${m.score.toFixed(2)})는 몸의 살색 위라 버리고, 몸 밖에서 다시 찾았어요 (${m2.score.toFixed(2)})`); m = m2; }
      else { badHands.add(n); progress?.(`${n}: 기준 그림에서 믿을 만한 자리를 찾지 못했어요 (${m.score.toFixed(2)})`); }
    }
    matches.set(n, m);
  }
  // 두 손이 같은 자리에서 찾아졌으면 (두 손이 비슷하게 생겼으면 그렇게 된다) 한 손은 남의 자리에 얹힌 것이다.
  // 그 자리에서 제 어깨가 더 가까운 손을 그 자리에 두고, 다른 손은 그 자리를 막고 다시 찾는다.
  const side = (n: string): 'R' | 'L' => (n.endsWith('_R') ? 'R' : 'L');
  /** 파츠의 가운데가 기준 그림에서 놓인 자리와, 거기서 몸통의 어깨까지의 거리. */
  const at = (n: string, m: RefMatch): [number, number] => xfApply(m.xf, piece(n).cx, piece(n).cy);
  const far = (sd: 'R' | 'L', p: [number, number]): number => {
    const sh = a.torso?.shoulder(sd, a.arm[sd]?.capRadius ?? 0)[0];
    if (!sh) return sd === 'R' ? 0 : 1;
    const [sx, sy] = xfApply(mt.xf, sh.x, sh.y);
    return Math.hypot(p[0] - sx, p[1] - sy);
  };
  if (handNames.length === 2 && !badHands.has('hand_R') && !badHands.has('hand_L')) {
    const mr = matches.get('hand_R')!, ml = matches.get('hand_L')!;
    if (footprintOverlap(piece('hand_R'), mr, piece('hand_L'), ml).share >= 0.5 || footprintOverlap(piece('hand_L'), ml, piece('hand_R'), mr).share >= 0.5) {
      const p = at('hand_R', mr), dist = (sd: 'R' | 'L'): number => far(sd, p);
      const keep = keepHand(dist('R'), dist('L')), move = keep === 'hand_R' ? 'hand_L' : 'hand_R';
      progress?.(`두 손이 같은 자리에서 찾아졌어요. 어깨까지 거리 앞쪽 ${dist('R').toFixed(1)}, 뒤쪽 ${dist('L').toFixed(1)}이라 ${keep}를 남겨요`);
      const blocked = frontClaims.map(c => c.slice());
      claim(piece(keep), matches.get(keep)!, ref, blocked);
      let m2 = find(move, blocked);
      if (!(m2.score >= HAND_MIN && handOk(move, m2))) {
        const body = claimed.map(c => c.slice());
        claim(piece(keep), matches.get(keep)!, ref, body);
        m2 = find(move, body);
      }
      // 막아 둔 손 바로 곁에서, 제 어깨보다 다른 쪽 어깨에 더 가깝게 찾아졌으면 남은 살(손목, 팔)에 얹힌 것이다.
      const other = side(keep), beside = Math.hypot(at(move, m2)[0] - at(keep, matches.get(keep)!)[0], at(move, m2)[1] - at(keep, matches.get(keep)!)[1]) < a.parts.get(move)!.feats.length * m2.scale && far(other, at(move, m2)) < far(side(move), at(move, m2));
      if (m2.score >= HAND_MIN && !beside) { matches.set(move, m2); progress?.(`${move}: ${keep}와 같은 자리에서 찾아져, 그 자리를 막고 다시 찾았어요 (${m2.score.toFixed(2)})`); }
      else { badHands.add(move); progress?.(`${move}: ${keep}와 같은 자리에서 찾아졌고, 다른 자리는 찾지 못했어요`); }
    }
  }
  // 두 손이 서로의 자리에 있으면 (비슷하게 생긴 손은 어느 쪽에 먼저 얹힐지가 0.01 차이로 갈린다) 자리를 바꿔 본다. 바꿔도 맞는 점수가 거의 같을 때만 바꾼다.
  if (handNames.length === 2 && !badHands.has('hand_R') && !badHands.has('hand_L')) {
    const mr = matches.get('hand_R')!, ml = matches.get('hand_L')!, pr = at('hand_R', mr), pl = at('hand_L', ml);
    // 거리 합이 2% 안으로 비슷하면 바꾸지 않는다. 근소한 차이는 근거가 되지 못하고 실행마다 뒤집힐 수 있다.
    if (far('R', pl) + far('L', pr) < (far('R', pr) + far('L', pl)) * 0.98) {
      const near = (n: string, p: [number, number]): RefMatch => matchPart(piece(n), ref, { scaleMin: K * 0.76, scaleMax: K * 1.28, rotations: rotsOf(n), claimed: frontClaims, window: { x0: p[0] - refH * 0.03, y0: p[1] - refH * 0.03, x1: p[0] + refH * 0.03, y1: p[1] + refH * 0.03 } });
      const r2 = near('hand_R', pl), l2 = near('hand_L', pr);
      if (r2.score >= HAND_MIN && l2.score >= HAND_MIN && r2.score + l2.score >= mr.score + ml.score - ALIKE) { matches.set('hand_R', r2); matches.set('hand_L', l2); progress?.('두 손이 서로의 자리에서 찾아져 바꿨어요 (바꿔도 점수가 거의 같아요)'); }
    }
  }
  const handValid = (c: string, min: number): RefMatch | null => { const m = matches.get(c); return m && m.score >= min && !badHands.has(c) ? m : null; };
  for (const n of handNames) { const m = handValid(n, GOOD); if (m) claim(piece(n), m, ref, claimed); }
  stage(['hair_back']);

  // 3) 배율: 몸통을 1로 두고 파츠별 비율.
  const hints: Record<string, number> = {};
  const ok = (v: number): boolean => v >= 0.75 && v <= 1.3;
  const mh = good('head');
  if (mh && ok(mh.scale / mt.scale)) hints.head = mh.scale / mt.scale;
  const legs = SIDES.map(s => good(`leg_${s}`, 0.65)).filter((m): m is RefMatch => !!m).map(m => m.scale / mt.scale).filter(ok);
  if (legs.length) { const v = legs.reduce((s, x) => s + x, 0) / legs.length; for (const s of SIDES) if (a.parts.has(`leg_${s}`)) hints[`leg_${s}`] = v; }
  const hands = SIDES.map(s => handValid(`hand_${s}`, 0.6)).filter((m): m is RefMatch => !!m).map(m => m.scale / mt.scale).filter(ok);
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
  // 배율을 찾는 걸음이 1%라서, 2% 안의 차이는 잰 오차다. 그려진 그대로 둔다.
  for (const k of Object.keys(hints)) hints[k] = Math.abs(hints[k] - 1) <= 0.02 ? 1 : Math.round(hints[k] * 1000) / 1000;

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
  /** 손을 못 찾았을 때 쥔 자리의 어림: 어깨에서 팔 길이만큼 내려간 점에 가장 가까운 소품의 픽셀. 어깨나 팔을 모르면 null. */
  const heldByGuess = (n: string, hand: string, m: RefMatch): Placement | null => {
    const side = hand.endsWith('_L') ? 'L' : 'R', arm = a.parts.get(`arm_${side}`), sh = a.torso?.shoulder(side, a.arm[side]?.capRadius ?? 0)[0];
    if (!arm || !sh) return null;
    const [sx, sy] = xfApply(mt.xf, sh.x, sh.y);
    const grip = nearestPixel(piece(n), m.xf, sx, sy + arm.feats.length * mt.scale);
    return grip && { part: n, bone: hand, anchor: hand, mode: 'held', scale: m.scale / mt.scale, rot: m.rot, tx: 0, ty: 0, grip, orderAnchor: `arm_${side}`, layer: 'behind', source: 'heuristic', confidence: 0.3 };
  };
  // 손이나 머리에 붙는 것부터, 다른 소품에 붙는 것은 나중에.
  const attachIssues: AttachIssue[] = [];
  const optionsFor = (n: string): string[] => [...['head', 'hand_R', 'hand_L', 'torso', ...props.filter(q => q !== n)].filter(c => a.parts.has(c) && !a.shared.has(c)), 'none'];
  const pct = (v: number): string => `${Math.round(v * 100)}%`;
  const pending = propOrder(props, attach);
  let guard = 0;
  while (pending.length && guard++ < 20) {
    const n = pending.shift()!;
    if (attach[n] === 'none') { notes.push({ code: 'PROP_DROPPED', part: n, message: `답 파일에 따라 ${eulReul(n)} 리그에서 뺐어요.` }); continue; }
    const m = good(n, 0.55);
    if (!m) {
      const sc = (matches.get(n)?.score ?? 0).toFixed(2);
      notes.push({ code: 'PROP_UNPLACED', part: n, message: `${eulReul(n)} 기준 그림에서 찾지 못해 리그에서 뺐어요 (맞춤 점수 ${sc}).` });
      attachIssues.push({ part: n, code: 'ATTACH_NOT_FOUND', guess: null, options: ['none'], why: `${eulReul(n)} 기준 그림에서 찾지 못했어요 (맞춤 점수 ${sc}). 기준 그림에 이 소품이 보이지 않거나 다르게 그려져 있어요.` });
      continue;
    }
    let anchor = attach[n];
    let unsure = '';
    if (anchor) {
      // 답 파일이 붙일 곳을 정해 줬다. 없는 이름이거나, 리그에 들어가지 않는 소품이면 어림으로 바꾸지 않고 다시 묻는다.
      const isProp = props.includes(anchor);
      if (!a.parts.has(anchor) || a.shared.has(anchor) || anchor === n || !(['head', 'torso', 'hand_R', 'hand_L'].includes(anchor) || isProp)) {
        notes.push({ code: 'PROP_UNPLACED', part: n, message: `답 파일이 ${eulReul(n)} 붙이라고 한 ${anchor}라는 곳이 없어 리그에서 뺐어요.` });
        attachIssues.push({ part: n, code: 'ATTACH_NOT_FOUND', guess: null, options: optionsFor(n), why: `답 파일의 attach가 ${eulReul(n)} ${anchor}에 붙이라고 했는데, 그런 이름의 붙일 곳이 없어요. 이름을 확인해 주세요 (대소문자까지 같아야 해요).` });
        continue;
      }
      if (isProp && !placedProps.has(anchor)) {
        // 붙을 소품이 아직 자리를 잡지 않았으면 그 뒤로 미룬다. 그 소품이 리그에서 빠졌으면 붙일 곳이 없는 것이다.
        if (pending.includes(anchor) && guard < 15) { pending.push(n); continue; }
        notes.push({ code: 'PROP_UNPLACED', part: n, message: `${eulReul(n)} 붙일 ${iGa(anchor)} 리그에 없어 ${n}도 뺐어요.` });
        attachIssues.push({ part: n, code: 'ATTACH_NOT_FOUND', guess: null, options: optionsFor(n).filter(c => c !== anchor), why: `답 파일이 ${eulReul(n)} ${anchor}에 붙이라고 했는데, ${eunNeun(anchor)} 리그에서 빠졌어요. 다른 붙일 곳을 적거나 none이라고 적어 주세요.` });
        continue;
      }
    } else {
      const cands: AnchorCandidate[] = [];
      for (const c of ['hand_R', 'hand_L', 'head', 'torso', ...placedProps.keys()]) {
        if (!a.parts.has(c) || a.shared.has(c)) continue;
        const kind: AnchorKind = /^hand_/.test(c) ? 'hand' : c === 'head' ? 'head' : c === 'torso' ? 'torso' : 'prop';
        // 손은 자리를 믿을 수 있는 것만, 이미 붙인 소품은 붙일 때 쓴 자리 그대로 후보가 된다.
        const mc = c === 'torso' ? mt : kind === 'hand' ? handValid(c, 0.55) : kind === 'prop' ? (matches.get(c) ?? null) : good(c);
        if (!mc) continue;
        cands.push({ name: c, kind, ...footprintOverlap(piece(c), mc, piece(n), m), score: mc.score });
      }
      const size = piece(n).area * m.xf.s ** 2 / (torso.piece.area * mt.xf.s ** 2);
      const choice = chooseAnchor(cands, refH, n, size);
      // 또렷이 닿은 곳이 없으면, 아직 자리를 못 잡은 다른 소품에 붙을 수도 있으니 한 번은 미룬다.
      if (!['worn', 'held', 'touching'].includes(choice.how) && pending.length && guard < 10) { pending.push(n); continue; }
      anchor = choice.anchor; unsure = choice.unsure;
      // 손을 찾지 못했는데 소품이 몸통이나 다른 소품에 걸쳐 있으면, 안 보이는 그 손에 쥔 것일 수 있다. 몸통 위에 거의 다 놓인 것(장식)은 묻지 않는다.
      const on = cands.find(c => c.name === anchor), lost = handNames.filter(h => !cands.some(c => c.name === h));
      if (choice.how === 'touching' && !unsure && on && on.kind !== 'head' && on.share < MOSTLY_ON && lost.length) unsure = `${eunNeun(n)} 기준 그림에서 ${anchor}에 걸쳐 있는데, ${lost.join(', ')}의 자리를 또렷이 찾지 못했어요. 손에 쥔 것인지 확인이 필요해요.`;
      progress?.(`${n}: 닿은 곳 ${cands.filter(c => c.overlap >= TOUCH).map(c => `${c.name}(겹침 ${pct(c.overlap)}, 소품의 ${pct(c.share)})`).join(', ') || '없음'} → ${anchor ? `${anchor}${unsure ? ' (어림)' : ''}` : '정하지 못함'}`);
      if (process.env.MADIRIG_DEBUG) progress?.(`${n}: 후보 ${cands.map(c => `${c.name}(overlap ${c.overlap.toFixed(3)} share ${c.share.toFixed(3)} gap ${c.gap.toFixed(1)} score ${c.score.toFixed(3)})`).join(', ')}`);
    }
    if (!anchor) {
      notes.push({ code: 'PROP_UNPLACED', part: n, message: `${iGa(n)} 어디에 붙는지 알 수 없어 리그에서 뺐어요. answers.json의 attach에 적어 주세요.` });
      attachIssues.push({ part: n, code: 'ATTACH_NOT_FOUND', guess: null, options: optionsFor(n), why: `${iGa(n)} 기준 그림에서 어느 파츠와도 닿아 있지 않아, 어디에 붙는지 알 수 없어요.` });
      continue;
    }
    if (unsure) attachIssues.push({ part: n, code: 'ATTACH_UNSURE', guess: anchor, options: optionsFor(n), why: unsure });
    // 버린 손 자리(몸의 살색 위에서 찾은 손)는 답으로 손을 골랐어도 쓰지 않는다.
    const ma = anchor === 'torso' ? mt : /^hand_/.test(anchor) ? handValid(anchor, 0.5) : (good(anchor, 0.5) ?? null);
    const source: Placement['source'] = attach[n] ? 'answer' : 'reference';
    let pl: Placement | null;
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
        if (v && tot >= 200 && Math.min(v.front, v.behind) / tot >= RECEIVED_LIMITS.layerMix.value) {
          // 일부는 머리 앞, 일부는 머리 뒤: 한 장으로는 못 맞춘다. 많은 쪽을 따르고 그림 문제로 알린다.
          const chosen = v.behind >= v.front ? 'behind' : 'front';
          layer = chosen;
          layerConflicts.push({ part: n, anchor: 'head', front: v.front, behind: v.behind, chosen, behindMask: v.behindMask });
          notes.push({ code: 'LAYER_CONFLICT', part: n, message: `${eunNeun(n)} 기준 그림에서 ${Math.round(v.front / tot * 100)}%는 머리 앞에, ${Math.round(v.behind / tot * 100)}%는 머리 뒤에 있어요. 파츠 한 장으로는 순서를 맞출 수 없어 ${chosen === 'behind' ? '머리 뒤' : '머리 앞'}에 두었어요. 머리 뒤에 있어야 할 면(안쪽 면)이 같이 그려진 파츠예요.` });
        } else if (v && tot >= 40 && v.behind > v.front * 1.5) layer = 'behind';
        else if (hf && frontOf(piece(n), m, piece('hair_front'), hf, ref) > 0) orderAnchor = 'hair_front';
      }
      pl = { part: n, bone: boneOf(anchor), anchor, mode: 'relative', ...r, orderAnchor, layer, source, confidence: m.score };
    } else if (/^hand_/.test(anchor) && attach[n] && (pl = heldByGuess(n, anchor, m))) {
      // 답은 맞는데 기준 그림에서 손만 못 찾은 것이다. 답을 물리지 않고 어림으로 쥐여 주되, 'heuristic'이라 자리를 보고 답해야 합격한다.
      notes.push({ code: 'REF_MATCH_WEAK', part: n, message: `${eulReul(anchor)} 기준 그림에서 찾지 못해, ${eulReul(n)} 어깨에서 팔 길이만큼 내려간 곳 가까이를 쥔 것으로 어림했어요. 미리보기에서 확인해 주세요. 틀리면 그 손이 또렷이 보이는 기준 그림으로 다시 실행하세요 (손에 쥔 소품은 nudge로 옮겨지지 않아요).` });
    } else {
      notes.push({ code: 'PROP_UNPLACED', part: n, message: `${eulReul(n)} 붙일 ${eulReul(anchor)} 기준 그림에서 찾지 못했어요.` });
      const k = attachIssues.findIndex(i => i.part === n);
      if (k >= 0) attachIssues.splice(k, 1);
      attachIssues.push({ part: n, code: 'ATTACH_NOT_FOUND', guess: null, options: optionsFor(n).filter(c => c !== anchor), why: `${eulReul(n)} 붙일 ${eulReul(anchor)} 기준 그림에서 찾지 못해, 놓을 자리를 알 수 없어요.` });
      continue;
    }
    placements.push(pl); placedProps.set(n, pl);
  }

  // 리그에 들어가지 못한 소품은 빠짐없이 답이 필요한 것으로 남긴다 (일부러 뺀 것만 예외). 빠진 채 합격이 나가면 안 된다.
  for (const n of props) if (!placedProps.has(n) && attach[n] !== 'none' && !attachIssues.some(i => i.part === n)) {
    attachIssues.push({ part: n, code: 'ATTACH_NOT_FOUND', guess: null, options: optionsFor(n), why: `${eulReul(n)} 붙일 곳을 정하지 못해 리그에서 뺐어요.` });
  }

  // 5) 닮음 검사용 중심.
  const refCentres: Record<string, [number, number]> = {};
  for (const n of ['head', 'leg_R', 'leg_L']) {
    const m = good(n, 0.65);
    if (!m || moved.has(n)) continue;
    const [rx, ry] = xfApply(m.xf, piece(n).cx, piece(n).cy);
    refCentres[n] = xfInvert(mt.xf, rx, ry);
  }
  const out: PlaceResult['matches'] = {};
  for (const [n, m] of matches) { const [x, y] = xfApply(m.xf, piece(n).cx, piece(n).cy); out[n] = { score: Math.round(m.score * 1000) / 1000, scale: Math.round(m.scale / mt.scale * 1000) / 1000, rot: m.rot, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }; }
  // 버린 손은 확인용 그림에 그리지 않게 점수를 0으로 적는다 (원래 점수는 진행 기록에 남는다).
  for (const n of badHands) if (out[n]) out[n] = { ...out[n], score: 0 };
  const found: Record<string, Xf> = {};
  for (const [n, m] of matches) found[n] = m.xf;
  // 머리와 다리 어느 것도 견줄 만큼 또렷이 찾지 못했으면 이름이 맞는지 알 수 없다. 조용히 넘기면 바꿔 붙인 이름이 지나간다.
  const unseen = !Object.keys(refCentres).length && ['head', 'leg_R', 'leg_L'].some(n => names.includes(n));
  return { unseen, placements, scaleHints: Object.keys(hints).length ? hints : null, refCentres, matches: out, found, layerConflicts, notes, attachIssues, ctx: { ref, K, torso: mt, matches, before, after: claimed } };
}
