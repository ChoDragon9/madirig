// 기준 그림 자체의 해부학 검사 (검사 기준표 가13). 파일 입출력 없음.
//
// 여러 검사가 기준 그림을 정답으로 쓴다. 기준 그림의 손이나 팔꿈치가 틀렸으면 틀린 것을 정답으로 삼게 된다.
// 그래서 파츠에 하는 검사(손 좌우 나1, 팔꿈치 나2, 무릎 나3, 발끝 나4)를 기준 그림에도 한다:
// - 손: 기준 그림에서 찾은 손 자리의 "기준 그림 픽셀"을 오려 손 인식 모델에 넣는다 (파츠 그림이 아니라).
// - 팔꿈치와 무릎: 파츠를 굽는 자리에서 둘로 잘라 따로 맞추고, 아래 마디가 위 마디보다 더 돌아가야 잘 맞으면 그만큼 더 굽은 것이다.
// - 발끝: 정강이 아래쪽과 발만 잘라 그대로 맞춘 것과 좌우로 뒤집어 맞춘 것을 견준다.
// 가려졌거나 또렷이 찾지 못한 것은 재지 못했다고 적는다. 재지 못한 것을 통과로 치지 않는다 (그림을 보고 답하게 한다).
import { Analysis, SIDES, Side, xfApply } from './assemble.js';
import { limbBendDeg, ELBOW_ERROR, KNEE_ERROR, FOOT_CLEAR, HAND_MATCH, PART_MATCH } from './anatomy.js';
import type { HandSide } from './anatomy.js';
import { directionVerdict, DIR_MARGIN } from './direction.js';
import type { LimbLandmarks } from './landmarks.js';
import { profileCoords } from './measure.js';
import { iGa, eunNeun } from './ko.js';
import { Raster, newRaster } from './raster.js';
import { RefContext, RefMatch, matchPart, mirrorPiece, mirrorX } from './refmatch.js';
import type { PartPiece } from './split.js';
import type { Xf } from './assemble.js';

export interface RefFinding {
  what: 'hand' | 'elbow' | 'knee' | 'foot';
  part: string; id: number;
  state: 'ok' | 'wrong' | 'unmeasured';
  /** 잰 값: 거꾸로 굽은 각도(도), 손은 right나 left, 발끝은 right나 left. */
  value?: number | string;
  why: string;
}

/** 손 그림 한 장이 오른손인지 왼손인지 가리는 함수 (src/vision/handside.ts의 classifyHandBothWays). */
export type HandClassifier = (img: Raster, dir: [number, number]) => { side: HandSide | null; why: string };

const KO: Record<string, string> = { arm_R: '앞쪽 팔', arm_L: '뒤쪽 팔', hand_R: '앞쪽 손', hand_L: '뒤쪽 손', leg_R: '앞쪽 다리', leg_L: '뒤쪽 다리' };

/** 파츠에서 keep이 참인 픽셀만 남긴 조각. 상자와 좌표는 그대로다. 남은 것이 거의 없으면 null. */
export function cutPiece(piece: PartPiece, keep: (x: number, y: number) => boolean): PartPiece | null {
  const { x: bx, y: by, w, h } = piece.box, mask = new Uint8Array(piece.mask.length);
  const image: Raster = { w: piece.image.w, h: piece.image.h, data: new Uint8ClampedArray(piece.image.data) };
  let n = 0, sx = 0, sy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (piece.mask[i] && keep(bx + x + 0.5, by + y + 0.5)) { mask[i] = 1; n++; sx += bx + x; sy += by + y; } else image.data[i * 4 + 3] = 0;
  }
  return n < 40 ? null : { ...piece, image, mask, area: n, cx: sx / n, cy: sy / n };
}

/** 기준 그림에서, 찾은 파츠가 덮는 자리의 픽셀만 오려 낸다. 파츠 테두리에서 grow(시트 px)만큼 더 넓게 오린다. */
export function cropReference(ref: Raster, piece: PartPiece, xf: Xf, grow = 3): Raster | null {
  const b = piece.box, c = [[b.x - grow, b.y - grow], [b.x + b.w + grow, b.y - grow], [b.x - grow, b.y + b.h + grow], [b.x + b.w + grow, b.y + b.h + grow]].map(([x, y]) => xfApply(xf, x, y));
  const x0 = Math.max(0, Math.floor(Math.min(...c.map(p => p[0])))), x1 = Math.min(ref.w - 1, Math.ceil(Math.max(...c.map(p => p[0]))));
  const y0 = Math.max(0, Math.floor(Math.min(...c.map(p => p[1])))), y1 = Math.min(ref.h - 1, Math.ceil(Math.max(...c.map(p => p[1]))));
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  const on = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < b.w && y < b.h && piece.mask[y * b.w + x] === 1;
  const out = newRaster(x1 - x0 + 1, y1 - y0 + 1, [0, 0, 0, 0]);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const dx = (x + 0.5 - xf.tx) / xf.s, dy = (y + 0.5 - xf.ty) / xf.s;
    const px = Math.floor(xf.cos * dx + xf.sin * dy - b.x), py = Math.floor(-xf.sin * dx + xf.cos * dy - b.y);
    if (!(on(px, py) || on(px - grow, py) || on(px + grow, py) || on(px, py - grow) || on(px, py + grow))) continue;
    const s = (y * ref.w + x) * 4, d = ((y - y0) * out.w + x - x0) * 4;
    out.data[d] = ref.data[s]; out.data[d + 1] = ref.data[s + 1]; out.data[d + 2] = ref.data[s + 2]; out.data[d + 3] = 255;
  }
  return out;
}

/**
 * 기준 그림에서의 굽은 각도로 판정한다. sheet는 파츠 안에서 잰 각도(limbBendDeg), turn은 아래 마디가 위 마디보다 더 돌아간 각도,
 * gain은 더 돌렸을 때 오른 맞춤 점수다. 오른 점수가 또렷하지 않으면(DIR_MARGIN 미만) 더 굽었다고 보지 않는다.
 */
export function refBend(kind: 'arm' | 'leg', sheet: number, turn: number, gain: number): { wrong: number; state: 'ok' | 'wrong' } {
  const b = sheet + (gain >= DIR_MARGIN ? turn : 0), wrong = kind === 'arm' ? b : -b;
  return { wrong: Math.round(wrong), state: wrong > (kind === 'arm' ? ELBOW_ERROR : KNEE_ERROR) ? 'wrong' : 'ok' };
}

/** 기준 그림의 손, 팔꿈치, 무릎, 발끝을 잰다. matches는 손을 믿을 만하게 찾은 점수 (못 믿을 자리는 0). classify가 없으면 손은 재지 않는다. */
export function checkReference(a: Analysis, ctx: RefContext, refRaster: Raster, matches: Record<string, { score: number }>, classify: HandClassifier | null, progress?: (m: string) => void): RefFinding[] {
  const out: RefFinding[] = [], { ref, K } = ctx, tl = a.torso, refH = ref.bbox.y1 - ref.bbox.y0;
  const has = (n: string): boolean => a.parts.has(n) && !a.shared.has(n);
  const add = (what: RefFinding['what'], part: string, state: RefFinding['state'], why: string, value?: number | string): void => { out.push({ what, part, id: a.parts.get(part)!.named.id, state, why, ...(value !== undefined ? { value } : {}) }); };

  for (const s of SIDES) {
    const part = `hand_${s}`, lm = a.hand[s];
    if (!has(part) || !lm) continue;
    const m = ctx.matches.get(part), piece = a.parts.get(part)!.piece;
    if (!m || (matches[part]?.score ?? 0) < HAND_MATCH) { add('hand', part, 'unmeasured', `${KO[part]}을 기준 그림에서 또렷이 찾지 못함 (가려졌거나 다르게 그려짐)`); continue; }
    const crop = classify ? cropReference(refRaster, piece, m.xf) : null;
    if (!classify || !crop) { add('hand', part, 'unmeasured', `${KO[part]}의 좌우를 재지 않음 (손 인식 모델을 돌리지 않음)`); continue; }
    progress?.(`기준 그림의 ${KO[part]}이 어느 쪽 손인지 보는 중`);
    const dir: [number, number] = [m.xf.cos * lm.dir[0] - m.xf.sin * lm.dir[1], m.xf.sin * lm.dir[0] + m.xf.cos * lm.dir[1]];
    const v = classify(crop, dir), need: HandSide = s === 'R' ? 'right' : 'left';
    if (!v.side) add('hand', part, 'unmeasured', `${KO[part]}이 어느 쪽 손인지 모델이 가리지 못함`);
    else if (v.side === need) add('hand', part, 'ok', `${KO[part]}은 ${need === 'right' ? '오른손' : '왼손'}`, v.side);
    else add('hand', part, 'wrong', `${KO[part]} 자리에 ${v.side === 'right' ? '오른손' : '왼손'}이 그려져 보임 (${need === 'right' ? '오른손' : '왼손'}이어야 함)`, v.side);
  }

  const limb = (kind: 'arm' | 'leg', s: Side, l: LimbLandmarks): void => {
    const part = `${kind}_${s}`, what = kind === 'arm' ? 'elbow' as const : 'knee' as const, joint = kind === 'arm' ? '팔꿈치' : '무릎';
    const lost = (why: string): void => { add(what, part, 'unmeasured', `${KO[part]}의 ${joint}: ${why}`); if (kind === 'leg') add('foot', part, 'unmeasured', `${KO[part]}의 발끝: ${why}`); };
    if (!tl || ctx.torso.score < PART_MATCH) return lost('기준 그림에서 몸통을 또렷이 찾지 못해 재지 못함');
    const piece = a.parts.get(part)!.piece, p = l.prox[0], b = l.bend[0], bt = b?.t;
    if (!b || bt === undefined) return lost('굽는 자리를 찾지 못함');
    const tOf = (x: number, y: number): number => profileCoords(l.profile, x, y)[0];
    const upper = cutPiece(piece, (x, y) => tOf(x, y) < bt), lower = cutPiece(piece, (x, y) => tOf(x, y) >= bt);
    if (!upper || !lower) return lost('굽는 자리를 찾지 못함');
    progress?.(`기준 그림의 ${iGa(KO[part])} 바르게 굽었는지 보는 중`);
    const claimed = kind === 'leg' ? ctx.before.get(part) : s === 'R' ? ctx.before.get('head') ?? ctx.before.get('torso') : ctx.after;
    const socket = kind === 'arm' ? tl.shoulder(s, l.capRadius)[0] : tl.hip(s, l.capRadius)[0], at = xfApply(ctx.torso.xf, socket.x, socket.y);
    const rots: number[] = [];
    if (kind === 'arm') for (let r = -100; r <= 100; r += 12.5) rots.push(r); else rots.push(-24, -16, -8, 0, 8, 16, 24);
    // 파츠 전체를 이미 또렷이 찾았으면 그 배율 둘레에서만 찾는다. 반쪽은 밋밋한 막대라 작게 줄여 아무 데나 얹어도 점수가 높고, 그러면 무릎 자리가 틀려 곧은 다리도 꺾여 보인다.
    const found = ctx.matches.get(part), sure = found && found.score >= PART_MATCH ? found.scale : null;
    const u = matchPart(upper, ref, { scaleMin: sure ? sure * 0.95 : K * 0.8, scaleMax: sure ? sure * 1.05 : K * 1.22, rotations: rots, claimed, pin: { sx: p.x, sy: p.y, rx: at[0], ry: at[1], radius: refH * 0.07 } });
    if (u.score < PART_MATCH) return lost('기준 그림에서 가려졌거나 또렷하지 않아 재지 못함');
    const knee = xfApply(u.xf, b.x, b.y);
    const low = (rotations: number[]): RefMatch => matchPart(lower, ref, { scaleMin: u.scale * 0.93, scaleMax: u.scale * 1.07, rotations, claimed, pin: { sx: b.x, sy: b.y, rx: knee[0], ry: knee[1], radius: refH * 0.025 } });
    const same = low([u.rot - 5, u.rot, u.rot + 5]), turned = low([-45, -37.5, -30, -22.5, -15, 15, 22.5, 30, 37.5, 45].map(d => u.rot + d));
    const best = turned.score - same.score >= DIR_MARGIN ? turned : same;
    if (best.score < PART_MATCH) return lost('기준 그림에서 가려졌거나 또렷하지 않아 재지 못함');
    const r = refBend(kind, limbBendDeg(l) ?? 0, turned.rot - u.rot, turned.score - same.score);
    add(what, part, r.state, r.state === 'wrong' ? `${KO[part]}의 ${iGa(joint)} ${r.wrong}도 거꾸로 꺾여 보임 (${kind === 'arm' ? ELBOW_ERROR : KNEE_ERROR}도를 넘으면 사람의 관절이 아님)` : `${KO[part]}의 ${eunNeun(joint)} 바른 방향`, r.wrong);
    if (kind !== 'leg') return;
    const an = l.dist[0], foot = l.foot && an?.t !== undefined ? cutPiece(piece, (x, y) => tOf(x, y) >= (an.t! + bt) / 2) : null;
    if (!foot || !l.foot || l.foot.lean < FOOT_CLEAR) { add('foot', part, 'unmeasured', `${KO[part]}의 발끝: 발 모양이 둥글거나 발을 찾지 못해 재지 못함`); return; }
    const ankle = xfApply(best.xf, an.x, an.y), rotF = [-15, 0, 15].map(d => best.rot + d);
    const fit = (q: PartPiece, sx: number): number => matchPart(q, ref, { scaleMin: best.scale * 0.93, scaleMax: best.scale * 1.07, rotations: rotF, claimed, pin: { sx, sy: an.y, rx: ankle[0], ry: ankle[1], radius: refH * 0.012 } }).score;
    const drawn = fit(foot, an.x), flipped = fit(mirrorPiece(foot), mirrorX(foot, an.x)), v = directionVerdict(drawn, flipped);
    if (process.env.MADIRIG_DEBUG) progress?.(`${part}: 발끝 그대로 ${drawn.toFixed(2)}, 뒤집어 ${flipped.toFixed(2)}`);
    if (v === 'unknown') { add('foot', part, 'unmeasured', `${KO[part]}의 발끝이 어느 쪽인지 가리지 못함`); return; }
    const right = (l.foot.forward === 1) === (v === 'pass');
    // 뒤쪽 다리는 앞쪽 다리에 가려 보이는 조각이 적다. 맞는 인형 그림에서도 뒤집혀 보인 적이 있어, 틀렸다고 하지 않고 재지 못한 것으로 둔다 (방향 검수가 뒤쪽 팔에 하는 것과 같다).
    if (!right && s === 'L') { add('foot', part, 'unmeasured', `${KO[part]}의 발끝은 가려진 곳이 많아 가리지 못함`); return; }
    add('foot', part, right ? 'ok' : 'wrong', right ? `${KO[part]}의 발끝은 오른쪽` : `${KO[part]}의 발끝이 화면 왼쪽(등 쪽)을 향해 보임`, right ? 'right' : 'left');
  };
  for (const kind of ['arm', 'leg'] as const) for (const s of SIDES) { const l = a[kind][s]; if (l && has(`${kind}_${s}`)) limb(kind, s, l); }
  return out;
}
