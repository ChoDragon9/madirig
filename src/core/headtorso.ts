// 머리+몸통 합본 파츠(head_torso) 선언과 목 경계, 표정본 대조 게이트. 파일 입출력 없음.
//
// 합본은 목 이음매 결함(목 구멍, 목 늘어남, 머리 두 개)을 구조적으로 없애지만,
// 선언만으로 머리·몸통 검사를 건너뛰는 우회가 되면 안 된다. 그래서:
// - 합본 선언이 있을 때만 head/torso 따로 없는 것을 허용한다 (absent로 빼는 길은 막는다).
// - head나 torso가 따로 있는데 합본도 있으면 머리 두 개 결함으로 막는다.
// - 목 경계(턱 아래 목이 시작하는 높이, 파츠 상자 위쪽부터의 비율)를 꼭 받아
//   머리 높이(정수리부터 경계까지)와 목 폭을 재고, 경계가 그림 윤곽과 맞는지 대조한다.
// - 표정본(head_torso_<표정>)은 기준본과 몸통 영역이 같고 얼굴만 달라야 한다.
import type { NamedPart } from './naming.js';
import type { PartPiece } from './split.js';

/** 합본 기본본 이름. */
export const HEAD_TORSO = 'head_torso';
/** 표정본 이름: head_torso_smile처럼 뒤에 표정 이름을 붙인다. */
export const variantExpression = (name: string): string | null => {
  const m = /^head_torso_([a-z][a-z0-9]*)$/.exec(name);
  return m ? m[1] : null;
};
export const isHeadTorso = (name: string): boolean => name === HEAD_TORSO || variantExpression(name) !== null;

/** 답 파일의 합본 선언. neck은 목 경계 높이 비율 (파츠 상자 위쪽 0, 아래쪽 1). */
export interface HeadTorsoAnswers {
  head_torso?: { neck?: unknown };
  absent?: Record<string, string>;
}

export interface HeadTorsoVariantInfo {
  id: number;
  name: string;
  expression: string;
  /** 몸통 영역(경계 아래)에서 기준본과 다른 픽셀의 몫. */
  torsoDiff: number;
  /** 어깨 자리(팔 붙는 높이) 차이 (파츠 높이 대비). */
  shoulderDiff: number;
  /** 골반 자리(다리 붙는 몸통 아래 높이) 차이 (파츠 높이 대비). */
  hipDiff: number;
}

export interface HeadTorsoInfo {
  id: number;
  /** 목 경계 비율 (상자 위쪽부터). */
  neck: number;
  /** 목 경계 높이 (시트 px). */
  neckY: number;
  /** 머리 높이: 정수리부터 목 경계까지 (px). 등신 계산에 쓴다. */
  headHeight: number;
  /** 경계 자리 폭 (목 폭, px). */
  neckWidth: number;
  /** 경계 위 가장 넓은 폭 (머리 폭, px). */
  headWidth: number;
  /** 경계 아래 가장 넓은 폭 (몸통 폭, px). */
  torsoWidth: number;
  /** 경계 폭 ÷ 머리 폭. 옆모습 종은 머리 깊이가 좁아 맞는 경계도 0.9 가까이 나온다. 검수 근거로 남긴다. */
  neckHeadRatio: number;
  /** 경계 폭 ÷ 몸통 폭. 검수 근거로 남긴다. */
  neckTorsoRatio: number;
  /** 어깨 자리 높이 (시트 px): 경계 아래에서 폭이 몸통 폭의 80%에 닿는 첫 높이. */
  shoulderY: number;
  /** 골반 자리 높이 (시트 px): 파츠 아래 끝. */
  hipY: number;
  variants: HeadTorsoVariantInfo[];
}

export interface HeadTorsoProblem {
  code: 'HEAD_TORSO_CONFLICT' | 'HEAD_TORSO_BOUNDARY_MISSING' | 'HEAD_TORSO_BOUNDARY_FALSE' | 'HEAD_TORSO_VARIANT_MISMATCH';
  part: string;
  id: number;
  why: string;
}

/**
 * 경계 폭이 머리·몸통 폭의 이 몫을 넘으면 넓은 경계로 본다 (출처 없는 임시 값).
 * 이것만으로는 막지 않는다: 옆모습 종은 머리·몸통 깊이 자체가 좁아 맞는 목 경계도
 * 87~98%가 나왔다 (자쿠로 시범, 경계 폭 90px·머리 폭 104px·몸통 폭 92px).
 * 가장 좁은 줄이 경계에서 멀리 떨어졌을 때만 이 비율로 막는다.
 */
export const NECK_WIDTH_MAX = 0.75;
/** 경계 둘레 이만큼(파츠 높이 대비) 안에서 가장 좁은 폭과 견준 경계 폭의 허용 배수 (임시 값). */
export const NECK_LOCAL_MAX = 1.6;
/** 가장 좁은 줄이 경계에서 이만큼(파츠 높이 대비) 넘게 떨어지면 경계가 잘록한 자리에 없다고 본다 (임시 값). */
export const NECK_MIN_ROW_MAX = 0.03;
/** 표정본 몸통 영역에서 달라져도 되는 픽셀 몫 (임시 값). 얼굴만 바꾸면 몸통은 그대로여야 한다. */
export const VARIANT_TORSO_DIFF_MAX = 0.03;
/** 표정본 상자 크기와 어깨·골반 자리 차이 허용 몫 (임시 값). */
export const VARIANT_PLACE_DIFF_MAX = 0.02;

interface RowShape { widths: number[]; left: number[]; right: number[] }

/** 파츠 마스크의 줄마다 폭과 좌우 끝 (상자 좌표). */
function rowShape(piece: PartPiece): RowShape {
  const { w, h } = piece.box;
  const widths = new Array<number>(h).fill(0), left = new Array<number>(h).fill(-1), right = new Array<number>(h).fill(-1);
  for (let y = 0; y < h; y++) {
    let n = 0, lo = -1, hi = -1;
    for (let x = 0; x < w; x++) if (piece.mask[y * w + x]) { n++; if (lo < 0) lo = x; hi = x; }
    widths[y] = n; left[y] = lo; right[y] = hi;
  }
  return { widths, left, right };
}

const maxOf = (a: number[], from: number, to: number): number => Math.max(0, ...a.slice(Math.max(0, from), Math.min(a.length, to + 1)));

/** 어깨 자리: 경계 아래에서 폭이 몸통 폭의 80%에 처음 닿는 줄 (상자 좌표). 없으면 경계 줄. */
function shoulderRow(shape: RowShape, neckRow: number, torsoWidth: number): number {
  for (let y = neckRow; y < shape.widths.length; y++) if (shape.widths[y] >= torsoWidth * 0.8) return y;
  return neckRow;
}

/**
 * 합본 선언을 검사한다. 합본이 없으면 문제도 정보도 없다 (기존 분리 파츠 동작 그대로).
 * pieces는 파츠 번호 → 조각. 경계와 표정본 대조에 마스크와 그림을 쓴다.
 */
export function checkHeadTorso(parts: NamedPart[], answers: HeadTorsoAnswers, pieces: Map<number, PartPiece>): { info: HeadTorsoInfo | null; problems: HeadTorsoProblem[] } {
  const problems: HeadTorsoProblem[] = [];
  const bases = parts.filter(p => p.name === HEAD_TORSO);
  const variants = parts.filter(p => variantExpression(p.name) !== null);
  const head = parts.find(p => p.name === 'head'), torso = parts.find(p => p.name === 'torso');
  const absentHead = String(answers.absent?.head ?? '').trim().length >= 2;
  const absentTorso = String(answers.absent?.torso ?? '').trim().length >= 2;
  if (!bases.length && !variants.length) {
    // 합본 선언 없이 머리가 없는데 absent로 빼려 하면 우회다. roster도 머리를 빠진 것으로 세지만, 까닭을 여기서 분명히 한다.
    if (absentHead || absentTorso) problems.push({ code: 'HEAD_TORSO_CONFLICT', part: absentHead ? 'head' : 'torso', id: 0, why: '머리나 몸통이 없다고 absent에 까닭을 적어 빼려 했어요. 머리+몸통 합본(head_torso) 선언이 있을 때만 머리와 몸통이 따로 없어도 되고, 없다고 적어 머리·몸통 검사를 건너뛸 수는 없어요.' });
    return { info: null, problems };
  }
  if (bases.length > 1) problems.push({ code: 'HEAD_TORSO_CONFLICT', part: HEAD_TORSO, id: bases[1].id, why: `머리+몸통 합본(head_torso)이 ${bases.length}개예요 (${bases.map(p => `${p.id}번`).join(', ')}). 기본본은 하나만 있어야 해요. 표정본은 head_torso_smile처럼 표정 이름을 붙여 주세요.` });
  if (variants.length && !bases.length) problems.push({ code: 'HEAD_TORSO_CONFLICT', part: variants[0].name, id: variants[0].id, why: `표정본(${variants.map(p => p.name).join(', ')})은 있는데 기본본 head_torso가 없어요. 표정본은 기본본 몸통과 대조해야 하므로 기본본이 꼭 있어야 해요.` });
  if (head && bases.length) problems.push({ code: 'HEAD_TORSO_CONFLICT', part: 'head', id: head.id, why: `머리 파츠(${head.id}번 head)와 머리+몸통 합본(${bases[0].id}번 head_torso)이 같이 있어요. 조립하면 머리가 두 개가 되는 결함이에요. 합본을 쓸 거면 따로 그린 머리를 빼고, 분리 파츠를 쓸 거면 합본 선언을 빼 주세요.` });
  if (torso && bases.length) problems.push({ code: 'HEAD_TORSO_CONFLICT', part: 'torso', id: torso.id, why: `몸통 파츠(${torso.id}번 torso)와 머리+몸통 합본(${bases[0].id}번 head_torso)이 같이 있어요. 몸통이 둘이라 어느 것을 쓸지 알 수 없어요. 합본을 쓸 거면 따로 그린 몸통을 빼 주세요.` });
  if (bases.length && (absentHead || absentTorso)) problems.push({ code: 'HEAD_TORSO_CONFLICT', part: HEAD_TORSO, id: bases[0].id, why: '머리+몸통 합본을 선언했는데 absent에 머리나 몸통이 없다고도 적혀 있어요. 합본이 머리와 몸통을 대신하므로 absent 줄을 지워 주세요.' });
  if (problems.length || !bases.length) return { info: null, problems };

  const base = bases[0], piece = pieces.get(base.id);
  if (!piece) return { info: null, problems: [{ code: 'HEAD_TORSO_CONFLICT', part: HEAD_TORSO, id: base.id, why: '머리+몸통 합본 조각을 찾지 못했어요.' }] };
  const neckRaw = answers.head_torso?.neck;
  if (typeof neckRaw !== 'number' || !Number.isFinite(neckRaw)) {
    return { info: null, problems: [{ code: 'HEAD_TORSO_BOUNDARY_MISSING', part: HEAD_TORSO, id: base.id, why: '머리+몸통 합본인데 목 경계 선언이 없어요. answers.json에 { "head_torso": { "neck": 0.3 } }처럼, 턱 아래 목이 시작하는 높이를 파츠 상자 위쪽부터의 비율(0~1)로 적어 주세요. 경계가 있어야 머리 높이와 목 길이를 재서 비율 검사를 건너뛰지 않아요.' }] };
  }
  const neck = neckRaw, { box } = piece;
  if (neck <= 0.05 || neck >= 0.75) {
    return { info: null, problems: [{ code: 'HEAD_TORSO_BOUNDARY_FALSE', part: HEAD_TORSO, id: base.id, why: `목 경계 비율 ${neck}은 파츠 위쪽 5%~75% 밖이에요. 머리 높이(정수리부터 경계까지)가 파츠의 대부분이거나 거의 없어서 목 자리로 볼 수 없어요.` }] };
  }
  const shape = rowShape(piece);
  const neckRow = Math.round(neck * box.h);
  // 경계 줄 폭은 둘레 몇 줄의 가운데값으로 잰다 (한 줄만 튀는 윤곽에 흔들리지 않게).
  const around = shape.widths.slice(Math.max(0, neckRow - 2), Math.min(box.h, neckRow + 3)).sort((a, b) => a - b);
  const neckWidth = around[around.length >> 1] ?? 0;
  const headWidth = maxOf(shape.widths, 0, neckRow), torsoWidth = maxOf(shape.widths, neckRow, box.h - 1);
  const localFrom = Math.max(0, Math.round(neckRow - box.h * 0.1)), localTo = Math.min(box.h - 1, Math.round(neckRow + box.h * 0.1));
  let localMin = Infinity, localMinRow = neckRow;
  for (let y = localFrom; y <= localTo; y++) {
    const w = shape.widths[y];
    if (w > 0 && (w < localMin || (w === localMin && Math.abs(y - neckRow) < Math.abs(localMinRow - neckRow)))) { localMin = w; localMinRow = y; }
  }
  const neckHeadRatio = headWidth > 0 ? neckWidth / headWidth : 0;
  const neckTorsoRatio = torsoWidth > 0 ? neckWidth / torsoWidth : 0;
  const minRowGap = Math.abs(localMinRow - neckRow) / box.h;
  const falseWhy: string[] = [];
  if (neckWidth <= 0) falseWhy.push('경계 높이에 그림이 없어요');
  // 폭 비율만으로는 막지 않는다 (옆모습 종의 맞는 경계가 87~98%였다). 잘록한 자리에서
  // 떨어져 있으면서 폭까지 넓을 때만 머리·몸통 한가운데로 본다.
  if (minRowGap > NECK_MIN_ROW_MAX && (neckHeadRatio > NECK_WIDTH_MAX || neckTorsoRatio > NECK_WIDTH_MAX)) {
    falseWhy.push(`경계 폭 ${neckWidth}px이 머리 폭 ${headWidth}px의 ${Math.round(neckHeadRatio * 100)}%, 몸통 폭 ${torsoWidth}px의 ${Math.round(neckTorsoRatio * 100)}%로 넓은데, 둘레에서 가장 좁은 줄은 경계에서 파츠 높이의 ${Math.round(minRowGap * 100)}% 떨어져 있어 목 잘록한 자리가 아니에요`);
  }
  if (Number.isFinite(localMin) && localMin > 0 && neckWidth > localMin * NECK_LOCAL_MAX) falseWhy.push(`경계 둘레에서 가장 좁은 폭은 ${localMin}px인데 경계 폭은 ${neckWidth}px이라, 실제 목 잘록한 곳과 어긋나요`);
  if (falseWhy.length) {
    return { info: null, problems: [{ code: 'HEAD_TORSO_BOUNDARY_FALSE', part: HEAD_TORSO, id: base.id, why: `적어 준 목 경계(비율 ${neck})가 그림 윤곽과 맞지 않아요: ${falseWhy.join('; ')}. 경계를 거짓으로 적으면 머리 크기를 속일 수 있어 막아요. 템플릿의 목 경계(턱 아래 목이 시작하는 높이)를 다시 재어 적어 주세요.` }] };
  }
  const shoulder = shoulderRow(shape, neckRow, torsoWidth);
  const info: HeadTorsoInfo = {
    id: base.id, neck, neckY: box.y + neckRow, headHeight: neckRow, neckWidth, headWidth, torsoWidth, neckHeadRatio, neckTorsoRatio,
    shoulderY: box.y + shoulder, hipY: box.y + box.h, variants: [],
  };
  // 표정본 대조: 상자 크기가 같고, 경계 아래 몸통 영역이 같고, 어깨·골반 자리가 같아야 한다.
  for (const v of variants) {
    const vp = pieces.get(v.id), expr = variantExpression(v.name)!;
    if (!vp) { problems.push({ code: 'HEAD_TORSO_VARIANT_MISMATCH', part: v.name, id: v.id, why: `표정본 ${v.name} 조각을 찾지 못했어요.` }); continue; }
    const sizeDiff = Math.max(Math.abs(vp.box.w - box.w) / box.w, Math.abs(vp.box.h - box.h) / box.h);
    const vShape = rowShape(vp);
    const vTorsoWidth = maxOf(vShape.widths, neckRow, vp.box.h - 1);
    const vShoulder = shoulderRow(vShape, Math.min(neckRow, vp.box.h - 1), vTorsoWidth);
    // 몸통 영역 픽셀 대조: 두 상자가 같은 크기일 때만 자리끼리 견준다.
    let torsoDiff = 1;
    if (vp.box.w === box.w && vp.box.h === box.h) {
      let diff = 0, total = 0;
      for (let y = neckRow; y < box.h; y++) for (let x = 0; x < box.w; x++) {
        const i = y * box.w + x, a = piece.mask[i], b = vp.mask[i];
        if (!a && !b) continue;
        total++;
        if (a !== b) { diff++; continue; }
        const pa = i * 4, pb = i * 4;
        if (Math.abs(piece.image.data[pa] - vp.image.data[pb]) > 30 || Math.abs(piece.image.data[pa + 1] - vp.image.data[pb + 1]) > 30 || Math.abs(piece.image.data[pa + 2] - vp.image.data[pb + 2]) > 30) diff++;
      }
      torsoDiff = total ? diff / total : 0;
    }
    const shoulderDiff = Math.abs(vShoulder - shoulder) / box.h;
    const hipDiff = Math.abs(vp.box.h - box.h) / box.h;
    info.variants.push({ id: v.id, name: v.name, expression: expr, torsoDiff, shoulderDiff, hipDiff });
    const bad: string[] = [];
    if (sizeDiff > VARIANT_PLACE_DIFF_MAX) bad.push(`상자 크기가 기본본과 ${Math.round(sizeDiff * 100)}% 달라요`);
    if (torsoDiff > VARIANT_TORSO_DIFF_MAX) bad.push(`몸통 영역이 기본본과 ${Math.round(torsoDiff * 100)}% 달라요 (허용 ${Math.round(VARIANT_TORSO_DIFF_MAX * 100)}%)`);
    if (shoulderDiff > VARIANT_PLACE_DIFF_MAX) bad.push(`어깨 자리(팔 붙는 높이)가 기본본과 파츠 높이의 ${Math.round(shoulderDiff * 100)}% 어긋나요`);
    if (hipDiff > VARIANT_PLACE_DIFF_MAX) bad.push(`골반 자리(다리 붙는 몸통 아래 높이)가 기본본과 파츠 높이의 ${Math.round(hipDiff * 100)}% 어긋나요`);
    if (bad.length) problems.push({ code: 'HEAD_TORSO_VARIANT_MISMATCH', part: v.name, id: v.id, why: `표정본 ${v.name}(${expr})의 몸통이 기본본과 달라요: ${bad.join('; ')}. 표정본은 몸통 그림을 잠그고 얼굴만 바꿔야 갈아 끼울 때 몸이 튀지 않아요.` });
  }
  return { info: problems.length ? null : info, problems };
}
