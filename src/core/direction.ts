// 방향 검수: 파츠가 기준 그림과 같은 방향으로 그려졌는지 본다. 파일 입출력 없음.
//
// 기준 그림(조립된 전신 그림)에 파츠를 그린 그대로 맞춘 것과 좌우로 뒤집어 맞춘 것을 견준다.
// 뒤집은 쪽이 또렷이 더 잘 맞으면 그 파츠는 좌우가 뒤집혀 그려진 것이고, 그런 그림은 리깅하지 않는다.
// 어디에 달려 있어야 하는지 아는 파츠(머리는 목, 팔은 어깨, 다리는 골반)는 그 자리 둘레에서만 찾는다.
// 그러지 않으면 검은 옷 같은 단색 파츠가 엉뚱한 자리의 같은 색 위에 얹혀 점수만 높게 나온다.
import { Analysis, SIDES, xfApply } from './assemble.js';
import { PartPiece } from './split.js';
import { RefContext, RefMatch, MatchOptions, matchPart, mirrorPiece, mirrorX } from './refmatch.js';
import { profileCoords } from './measure.js';
import { eunNeun } from './ko.js';

/** 맞춤 점수가 이만큼은 되어야 "기준 그림에서 이 파츠를 찾았다"고 본다. */
export const DIR_MIN_SCORE = 0.6;
/** 그대로 맞춘 점수와 뒤집어 맞춘 점수의 차가 이만큼은 나야 방향을 가렸다고 본다. 이보다 작으면 "가릴 수 없음". */
export const DIR_MARGIN = 0.08;

/** 파츠를 제 폭의 가운데에서 좌우로 뒤집었을 때 원래 그림과 같은 픽셀의 몫 (0..1). 한 칸 어긋남은 봐준다. */
export function selfSymmetry(piece: PartPiece): number {
  const { w, h } = piece.box, m = piece.mask, d = piece.image.data;
  let x0 = w, x1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
  if (x1 < 0) return 0;
  let best = 0;
  for (const shift of [-1, 0, 1]) {
    let n = 0, same = 0;
    for (let y = 0; y < h; y++) for (let x = x0; x <= x1; x++) {
      if (!m[y * w + x]) continue;
      n++;
      const mx = x0 + x1 - x + shift;
      if (mx < 0 || mx >= w || !m[y * w + mx]) continue;
      const a = (y * w + x) * 4, b = (y * w + mx) * 4;
      if (Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2]) <= 48) same++;
    }
    if (n && same / n > best) best = same / n;
  }
  return best;
}

export type DirectionVerdict = 'pass' | 'fail' | 'unknown';

/**
 * 머리 위쪽(목 제외)에서 살색 픽셀 무게중심이 머리 폭의 어디에 있는지 (0=왼쪽 끝, 1=오른쪽 끝).
 * 옆모습 머리는 얼굴이 보는 쪽에, 머리카락이 반대쪽에 있어 살색이 보는 쪽으로 몰린다.
 * 실제 머리 8종 잰 값: 옆모습 0.607~0.708(잔저스 0.633), 정면 0.497. 살색이 너무 적으면(투구·로봇) 재지 못한다.
 * 맞춤 점수와 이 값이 서로 다른 말을 하면(맞춤은 뒤집힘, 얼굴은 오른쪽) 불합격 대신 묻는 데 쓴다: 검은 머리카락·검은 코트처럼
 * 단색 덩어리가 큰 그림은 뒤집어 얹어도 단색끼리 겹쳐 점수가 높게 나올 수 있다 (잔저스: 그대로 0.62, 뒤집어서 0.73인데 얼굴은 오른쪽).
 */
export function headFaceSide(piece: PartPiece): number | undefined {
  const { w, h } = piece.box, m = piece.mask, d = piece.image.data;
  let x0 = w, x1 = -1, y0 = h, y1 = -1, area = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 <= x0 || !area) return undefined;
  const yMax = y0 + 0.65 * (y1 - y0);
  let n = 0, sx = 0;
  for (let y = y0; y <= yMax; y++) for (let x = x0; x <= x1; x++) {
    if (!m[y * w + x]) continue;
    const o = (y * w + x) * 4, r = d[o], g = d[o + 1], b = d[o + 2];
    if (r > 90 && r >= g && g >= b && r - b > 25) { n++; sx += x; }
  }
  if (n < area * 0.03) return undefined;
  return (sx / n - x0) / (x1 - x0);
}
/** 얼굴 살색이 이만큼 오른쪽으로 몰리면 오른쪽을 보는 머리로 본다 (위 잰 값 사이, 출처 없는 임시 값이라 묻기만 정한다). */
export const FACE_RIGHT_CLEAR = 0.58;

/** 다리의 방향을 볼 때 발의 무게 (임시). */
const FOOT_WEIGHT = 8;
/** 두 방향을 견줄 때 배율이 이 안에서 같으면 같은 배율로 본다 (배율을 찾는 거친 걸음의 절반쯤. 출처 없는 임시 값). */
const SAME_SCALE = 0.04;

export interface DirectionItem {
  part: string;
  id: number;
  verdict: DirectionVerdict;
  code?: 'PART_MIRRORED' | 'REF_FACING_MISMATCH';
  /** 그린 그대로 맞춘 점수, 좌우로 뒤집어 맞춘 점수. */
  asDrawn: number;
  mirrored: number;
  why: string;
  /** 좌우로 뒤집었을 때 원래 그림과 같은 픽셀의 몫 (selfSymmetry). 가리지 못한 파츠를 물을 때 질문 글에 쓴다. 판정에는 쓰지 않는다. */
  symmetry?: number;
  /** 머리만: 얼굴 살색 무게중심의 가로 자리 (headFaceSide). 맞춤이 뒤집힘이라 해도 얼굴이 오른쪽이면 묻기로 바꾸는 증거다. */
  face?: number;
}

const KO: Record<string, string> = { head: '머리', torso: '몸통', hair_front: '앞머리', arm_R: '앞쪽 팔', arm_L: '뒤쪽 팔', leg_R: '앞쪽 다리', leg_L: '뒤쪽 다리' };
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** 두 점수로 판정한다. 점수 차가 DIR_MARGIN 이상이고 이긴 쪽이 DIR_MIN_SCORE 이상이어야 가린 것으로 친다. */
export function directionVerdict(asDrawn: number, mirrored: number): DirectionVerdict {
  const EPS = 1e-9; // 0.70 - 0.62가 0.07999...로 계산되어 경계에서 갈리지 않게.
  if (asDrawn >= DIR_MIN_SCORE - EPS && asDrawn - mirrored >= DIR_MARGIN - EPS) return 'pass';
  if (mirrored >= DIR_MIN_SCORE - EPS && mirrored - asDrawn >= DIR_MARGIN - EPS) return 'fail';
  return 'unknown';
}

/** 다리의 골반 쪽 끝이 몸통의 골반에서 인물 키의 이 몫 안에 온다 (잠정, 출처 없음). 기준 그림에서 다리를 찾을 때도 같은 값을 쓴다. */
export const HIP_NEAR = 0.07;

type Pin = { sheet: [number, number]; ref: [number, number]; radius: number };

export function directionGate(a: Analysis, ctx: RefContext, progress?: (m: string) => void): DirectionItem[] {
  const items: DirectionItem[] = [];
  const { ref, K } = ctx;
  const torso = a.parts.get('torso'), tl = a.torso;
  if (!torso || !tl) return items;
  const refH = ref.bbox.y1 - ref.bbox.y0;
  const toRef = (x: number, y: number): [number, number] => xfApply(ctx.torso.xf, x, y);
  const idOf = (n: string): number => a.parts.get(n)!.named.id;
  const SCALE = { scaleMin: K * 0.8, scaleMax: K * 1.22 };

  const both = (piece: PartPiece, base: MatchOptions, pin: Pin | null): { A: RefMatch; M: RefMatch } => {
    const withPin = (sx: number): MatchOptions => pin ? { ...base, pin: { sx, sy: pin.sheet[1], rx: pin.ref[0], ry: pin.ref[1], radius: pin.radius } } : { ...base };
    const flip = mirrorPiece(piece), a = withPin(pin ? pin.sheet[0] : 0), m = withPin(pin ? mirrorX(piece, pin.sheet[0]) : 0), h = base.heavy;
    if (h) m.heavy = (x, y) => h(mirrorX(piece, x), y);
    const A = matchPart(piece, ref, a), M = matchPart(flip, ref, m);
    // 진 쪽은 이긴 쪽과 같은 배율에서 다시 견준다. 한 파츠의 배율은 하나인데, 틀린 방향은 크기를 줄여 발끝처럼 어긋나는 곳을 숨겨서 점수를 올린다.
    if (Math.abs(A.scale / M.scale - 1) <= SAME_SCALE) return { A, M };
    const s = A.score >= M.score ? A.scale : M.scale, tight = { scaleMin: s * (1 - SAME_SCALE), scaleMax: s * (1 + SAME_SCALE) };
    return A.score >= M.score ? { A, M: matchPart(flip, ref, { ...m, ...tight }) } : { A: matchPart(piece, ref, { ...a, ...tight }), M };
  };
  const push = (part: string, A: number, M: number, extra: Partial<DirectionItem> = {}): DirectionItem => {
    const verdict = extra.verdict ?? directionVerdict(A, M);
    const ko = KO[part] ?? part;
    const why = extra.why ?? (
      verdict === 'pass' ? `${eunNeun(ko)} 기준 그림과 같은 방향이에요 (그대로 맞춘 점수 ${A.toFixed(2)}, 좌우로 뒤집어 맞춘 점수 ${M.toFixed(2)}).`
        : verdict === 'fail' ? `${eunNeun(ko)} 좌우가 뒤집혀 그려져 있어요. 기준 그림에 그대로 맞추면 ${A.toFixed(2)}점인데, 좌우로 뒤집어 맞추면 ${M.toFixed(2)}점으로 또렷이 더 잘 맞아요.`
          : `${eunNeun(ko)} 기준 그림으로는 방향을 가릴 수 없었어요 (그대로 ${A.toFixed(2)}, 뒤집어서 ${M.toFixed(2)}). 기준 그림에서 많이 가려졌거나, 좌우가 거의 같은 모양이에요.`);
    const sym = selfSymmetry(a.parts.get(part)!.piece);
    const it: DirectionItem = { part, id: idOf(part), verdict, asDrawn: r3(A), mirrored: r3(M), symmetry: r3(sym), ...extra, why };
    if (verdict === 'fail' && !it.code) it.code = 'PART_MIRRORED';
    items.push(it);
    return it;
  };

  // 몸통: 기준이 되는 파츠라 자리를 묶지 않고 찾는다.
  progress?.('몸통의 방향을 기준 그림과 견주는 중');
  const t = both(torso.piece, { scaleMin: K * 0.9, scaleMax: K * 1.1, rotations: [-8, 0, 8], claimed: ctx.before.get('torso') }, null);
  const torsoItem = push('torso', t.A.score, t.M.score);
  // 몸통을 찾지 못했거나 몸통이 뒤집혀 있으면, 다른 파츠가 달릴 자리(목, 어깨, 골반)를 알 수 없다.
  const frame = torsoItem.verdict === 'pass' || ctx.torso.score >= DIR_MIN_SCORE && torsoItem.verdict !== 'fail';
  const skip = (part: string): void => {
    if (!a.parts.has(part) || a.shared.has(part)) return;
    push(part, 0, 0, { verdict: 'unknown', why: torsoItem.verdict === 'fail' ? `몸통이 뒤집혀 있어 ${KO[part] ?? part}의 방향은 아직 견주지 못했어요. 몸통부터 고친 뒤 다시 검수해요.` : `기준 그림에서 몸통을 또렷이 찾지 못해 ${KO[part] ?? part}의 방향을 견주지 못했어요.` });
  };

  // 머리: 목이 몸통의 목 가까이에 온다.
  const head = a.parts.get('head');
  if (head && a.head) {
    if (!frame) skip('head');
    else {
      progress?.('머리의 방향을 기준 그림과 견주는 중');
      const n = a.head.neck[0], tn = tl.neck[0];
      const r = both(head.piece, { ...SCALE, rotations: [-10, 0, 10], claimed: ctx.before.get('head') }, { sheet: [n.x, n.y], ref: toRef(tn.x, tn.y), radius: refH * 0.06 });
      const face = headFaceSide(head.piece);
      push('head', r.A.score, r.M.score, face === undefined ? {} : { face: r3(face) });
    }
  }
  // 앞머리: 몸통의 목 위쪽, 머리가 놓이는 둘레.
  const hair = a.parts.get('hair_front');
  if (hair && head) {
    if (!frame) skip('hair_front');
    else {
      progress?.('앞머리의 방향을 기준 그림과 견주는 중');
      const tn = tl.neck[0];
      const [nx, ny] = toRef(tn.x, tn.y);
      const up = head.feats.length * K * 0.55, R = refH * 0.14;
      const r = both(hair.piece, { ...SCALE, rotations: [-8, 0, 8], claimed: ctx.before.get('hair_front'), window: { x0: nx - R, y0: ny - up - R, x1: nx + R, y1: ny - up + R } }, null);
      push('hair_front', r.A.score, r.M.score);
    }
  }
  // 다리: 골반 쪽 끝이 몸통의 다리 구멍 가까이에 온다.
  for (const s of SIDES) {
    const name = `leg_${s}`, ll = a.leg[s], info = a.parts.get(name);
    if (!ll || !info || a.shared.has(name)) continue;
    if (!frame) { skip(name); continue; }
    progress?.(`${KO[name]}의 방향을 기준 그림과 견주는 중`);
    // 정강이는 좌우가 거의 같다. 다리의 방향을 가르는 것은 발이므로 발목 아래를 더 무겁게 본다.
    const ankle = ll.dist[0].t ?? Infinity, heavy = (x: number, y: number): number => (profileCoords(ll.profile, x, y)[0] > ankle ? FOOT_WEIGHT : 1);
    const p = ll.prox[0], h = tl.hip(s, ll.capRadius)[0];
    const r = both(info.piece, { ...SCALE, rotations: [-24, -16, -8, 0, 8, 16, 24], claimed: ctx.before.get(name), heavy }, { sheet: [p.x, p.y], ref: toRef(h.x, h.y), radius: refH * HIP_NEAR });
    push(name, r.A.score, r.M.score);
  }
  // 팔: 어깨 쪽 끝이 몸통의 어깨 가까이에 온다. 기준 그림에서는 자세가 달라 넓게 돌려 가며 찾는다.
  // 앞쪽 팔은 몸통보다 앞에, 뒤쪽 팔은 몸통과 다리보다 뒤에 그려진다.
  const rots: number[] = [];
  for (let r = -100; r <= 100; r += 12.5) rots.push(r);
  for (const s of SIDES) {
    const name = `arm_${s}`, al = a.arm[s], info = a.parts.get(name);
    if (!al || !info || a.shared.has(name)) continue;
    if (!frame) { skip(name); continue; }
    progress?.(`${KO[name]}의 방향을 기준 그림과 견주는 중`);
    const p = al.prox[0], sh = tl.shoulder(s, al.capRadius)[0];
    const claimed = s === 'R' ? (ctx.before.get('head') ?? ctx.before.get('torso') ?? ctx.after) : ctx.after;
    const r = both(info.piece, { ...SCALE, rotations: rots, claimed }, { sheet: [p.x, p.y], ref: toRef(sh.x, sh.y), radius: refH * 0.07 });
    (ctx.arms ??= new Map()).set(name, r.A);
    const v = directionVerdict(r.A.score, r.M.score);
    // 뒤쪽 팔은 기준 그림에서 몸통에 거의 가려진다. 보이는 조각만으로 "뒤집혔다"고 하면 틀릴 때가 많아서
    // (실제 그림 50장에서 3장), 뒤쪽 팔은 같은 방향이라고 확인해 주는 데만 쓰고 불합격은 내지 않는다.
    if (s === 'L' && v === 'fail') push(name, r.A.score, r.M.score, { verdict: 'unknown', why: `${eunNeun(KO[name])} 기준 그림에서 몸통에 가려져 보이는 곳이 적어, 방향을 가릴 수 없었어요 (그대로 ${r.A.score.toFixed(2)}, 뒤집어서 ${r.M.score.toFixed(2)}).` });
    else push(name, r.A.score, r.M.score);
  }
  return items;
}

/**
 * 기준 그림을 좌우로 뒤집어 다시 견준 결과(items)로, "그림은 멀쩡하고 시트와 기준 그림이 보는 쪽만 반대"인지 가린다.
 * 뒤집은 기준 그림에서 몸통이 그대로 맞고, 몸통 말고도 맞는 파츠가 하나 이상 있고, 뒤집혔다고 나온 파츠가 하나도 없어야 한다.
 * 몸통만 뒤집혀 그려진 시트라면 뒤집은 기준 그림에서는 머리나 팔이 뒤집혔다고 나오므로 여기에 걸리지 않는다.
 */
export function referenceFacesOtherWay(items: DirectionItem[]): boolean {
  const torso = items.find(i => i.part === 'torso');
  if (!torso || torso.verdict !== 'pass') return false;
  if (items.some(i => i.verdict === 'fail')) return false;
  return items.filter(i => i.part !== 'torso' && i.verdict === 'pass').length >= 1;
}

/**
 * 기준 그림이 반대쪽을 보고 있는지 따로 확인해 볼 만한 몸통 결과인지: 몸통이 뒤집혀 보이거나, 그대로도 뒤집어서도 찾지 못했을 때.
 * 좌우가 같은 모양이라 두 점수가 모두 높고 비슷한 몸통은 해당하지 않는다 (그때는 뒤집어 봐도 알 수 있는 것이 없다).
 */
export function needsFacingCheck(torso: DirectionItem): boolean {
  return torso.verdict === 'fail' || Math.max(torso.asDrawn, torso.mirrored) < DIR_MIN_SCORE;
}
