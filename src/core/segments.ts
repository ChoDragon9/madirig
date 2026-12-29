// 구간 파츠(위팔·아래팔·허벅지·정강이·발) 선언 게이트와 합본 만들기. 파일 입출력 없음.
//
// 사용자 파츠 기준 13개: head_torso, upper_arm_R/L, forearm_R/L, hand_R/L,
// thigh_R/L, shin_R/L, foot_R/L. 구간 이름은 답 파일 parts나 파츠 폴더 파일 이름으로 선언한다.
// - 구간이 선언되면 짝이 다 있어야 팔다리로 인정한다 (위팔+아래팔, 허벅지+정강이+발).
//   일부만 있으면 없는 구간을 어림으로 만들지 않고 막는다.
// - 통째 팔·다리(arm_R, leg_R)와 구간이 같이 있으면 중복이라 막는다.
// - 리깅 파이프라인은 arm_R/leg_R 단위라, 구간을 세로로 이어 붙인 합본 조각을 만들어 넣는다.
//   합본 사실과 구간 길이·비율은 보고서 segments와 리그 메타에 남긴다.
import type { NamedPart } from './naming.js';
import type { PartPiece } from './split.js';
import { newRaster } from './raster.js';

/** 구간 이름 10종. R은 화면 앞쪽(가까운 쪽), L은 뒤쪽(먼 쪽). */
export const SEGMENT_NAMES = [
  'upper_arm_R', 'upper_arm_L', 'forearm_R', 'forearm_L',
  'thigh_R', 'thigh_L', 'shin_R', 'shin_L', 'foot_R', 'foot_L',
] as const;
export type SegmentName = typeof SEGMENT_NAMES[number];
export const isSegmentName = (name: string): name is SegmentName => (SEGMENT_NAMES as readonly string[]).includes(name);

/** 팔다리 하나를 이루는 구간 (위에서 아래 순서). */
export const SEGMENT_LIMBS: Array<{ limb: string; kind: 'arm' | 'leg'; side: 'R' | 'L'; segments: SegmentName[]; ko: string }> = [
  { limb: 'arm_R', kind: 'arm', side: 'R', segments: ['upper_arm_R', 'forearm_R'], ko: '앞쪽 팔' },
  { limb: 'arm_L', kind: 'arm', side: 'L', segments: ['upper_arm_L', 'forearm_L'], ko: '뒤쪽 팔' },
  { limb: 'leg_R', kind: 'leg', side: 'R', segments: ['thigh_R', 'shin_R', 'foot_R'], ko: '앞쪽 다리' },
  { limb: 'leg_L', kind: 'leg', side: 'L', segments: ['thigh_L', 'shin_L', 'foot_L'], ko: '뒤쪽 다리' },
];

const SEGMENT_KO: Record<string, string> = {
  upper_arm: '위팔(어깨~팔꿈치)', forearm: '아래팔(팔꿈치~손목)',
  thigh: '허벅지(골반~무릎)', shin: '정강이(무릎~발목)', foot: '발',
};
export const segmentKo = (name: string): string => SEGMENT_KO[name.replace(/_[RL]$/, '')] ?? name;

/**
 * 구간 길이 비율(위 구간 ÷ 아래 구간) 허용 범위 (출처 없는 임시 값).
 * 해부학으로는 위팔≈아래팔, 허벅지≈정강이라 1 가까이가 정상이고, 치비처럼 줄인 그림도
 * 구간끼리는 비슷하게 줄인다. 절반~두 배를 벗어나면 구간을 잘못 나눈 것으로 보고 막는다.
 * 실측한 맞는 그림과 틀린 그림으로 확정해야 한다.
 */
export const SEGMENT_RATIO_MIN = 0.5;
export const SEGMENT_RATIO_MAX = 2;
/** 합본으로 이을 때 겹치는 몫: 짧은 구간 길이 대비 (임시 값). 둥근 마감끼리 겹쳐 굽힐 때 틈이 안 나게 한다. */
export const SEGMENT_OVERLAP = 0.12;

export interface SegmentInfo {
  name: string;
  id: number;
  /** 마스크 세로 길이 (px). 발은 세로 길이다. */
  length: number;
  width: number;
}

export interface SegmentLimbInfo {
  /** 합본 이름 (arm_R, leg_R 등). */
  limb: string;
  segments: SegmentInfo[];
  /** 위 구간 ÷ 아래 구간 길이 비율 (팔: 위팔/아래팔, 다리: 허벅지/정강이). */
  ratio: number;
  /** 겹침을 빼고 이은 합본 세로 길이 (px). */
  mergedLength: number;
}

export interface SegmentsInfo {
  limbs: SegmentLimbInfo[];
}

export interface SegmentProblem {
  code: 'SEGMENT_INCOMPLETE' | 'SEGMENT_CONFLICT' | 'SEGMENT_RATIO';
  part: string;
  id: number;
  why: string;
}

/** 마스크가 차지하는 세로·가로 길이 (여백 제외). */
function maskSize(piece: PartPiece): { length: number; width: number } {
  const { w, h } = piece.box;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (piece.mask[y * w + x]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? { length: 0, width: 0 } : { length: y1 - y0 + 1, width: x1 - x0 + 1 };
}

/**
 * 구간 선언을 검사한다. 구간이 하나도 없으면 문제도 정보도 없다 (기존 통째 팔다리 동작 그대로).
 * 한쪽 팔다리만 구간으로 선언하는 것도 받는다 (반대쪽은 통째 arm_L 등).
 */
export function checkSegments(parts: NamedPart[], pieces: Map<number, PartPiece>): { info: SegmentsInfo | null; problems: SegmentProblem[] } {
  const problems: SegmentProblem[] = [];
  const byName = new Map<string, NamedPart[]>();
  for (const p of parts) if (isSegmentName(p.name)) byName.set(p.name, [...(byName.get(p.name) ?? []), p]);
  if (!byName.size) return { info: null, problems };

  for (const [name, list] of byName) {
    if (list.length > 1) problems.push({ code: 'SEGMENT_CONFLICT', part: name, id: list[1].id, why: `${segmentKo(name)} 구간(${name})이 ${list.length}개예요 (${list.map(p => `${p.id}번`).join(', ')}). 구간마다 하나만 있어야 해요.` });
  }

  const limbs: SegmentLimbInfo[] = [];
  for (const def of SEGMENT_LIMBS) {
    const present = def.segments.filter(n => byName.has(n));
    if (!present.length) continue;
    const whole = parts.find(p => p.name === def.limb);
    if (whole) {
      problems.push({ code: 'SEGMENT_CONFLICT', part: def.limb, id: whole.id, why: `${def.ko}가 통째 파츠(${whole.id}번 ${def.limb})와 구간 파츠(${present.join(', ')})로 같이 있어요. 조립하면 ${def.kind === 'arm' ? '팔' : '다리'}이 겹쳐요. 구간으로 나눌 거면 통째 파츠를 빼고, 통째로 쓸 거면 구간 선언을 빼 주세요.` });
      continue;
    }
    const missing = def.segments.filter(n => !byName.has(n));
    if (missing.length) {
      problems.push({ code: 'SEGMENT_INCOMPLETE', part: def.limb, id: byName.get(present[0])![0].id, why: `${def.ko} 구간이 다 있지 않아요: 있는 구간 ${present.join(', ')}, 없는 구간 ${missing.map(n => `${n}(${segmentKo(n)})`).join(', ')}. 구간 선언은 ${def.segments.join(' + ')}가 다 있어야 ${def.limb}로 인정해요. 없는 구간을 어림으로 만들지 않으니 그려서 넣거나, 통째 ${def.limb} 파츠로 바꿔 주세요.` });
      continue;
    }
    const segs: SegmentInfo[] = [];
    let bad = false;
    for (const n of def.segments) {
      const part = byName.get(n)![0], piece = pieces.get(part.id);
      if (!piece) { problems.push({ code: 'SEGMENT_INCOMPLETE', part: n, id: part.id, why: `${segmentKo(n)} 구간(${n}) 조각을 찾지 못했어요.` }); bad = true; continue; }
      segs.push({ name: n, id: part.id, ...maskSize(piece) });
    }
    if (bad) continue;
    const ratio = segs[1].length > 0 ? segs[0].length / segs[1].length : 0;
    if (ratio < SEGMENT_RATIO_MIN || ratio > SEGMENT_RATIO_MAX) {
      const [a, b] = [segmentKo(segs[0].name), segmentKo(segs[1].name)];
      problems.push({ code: 'SEGMENT_RATIO', part: def.limb, id: segs[0].id, why: `${def.ko} 구간 길이 비율이 이상해요: ${a} ${segs[0].length}px, ${b} ${segs[1].length}px로 ${ratio.toFixed(2)}배예요 (허용 ${SEGMENT_RATIO_MIN}~${SEGMENT_RATIO_MAX}배, 임시 값). 해부학으로는 두 구간 길이가 비슷해야 해요. 구간을 잘못 나눴거나 한 구간이 다른 배율로 그려졌을 수 있으니 다시 받아 주세요.` });
      continue;
    }
    const overlap = Math.round(Math.min(...segs.map(s => s.length)) * SEGMENT_OVERLAP);
    limbs.push({ limb: def.limb, segments: segs, ratio, mergedLength: segs.reduce((sum, s) => sum + s.length, 0) - overlap * (segs.length - 1) });
  }
  return { info: problems.length ? null : { limbs }, problems };
}

/**
 * 구간 조각들을 세로로 이어 붙인 합본 조각을 만든다. 구간마다 둥근 마감끼리
 * SEGMENT_OVERLAP만큼 겹치고, 가운데를 맞춘다. 발은 발목이 정강이 아래에 오게
 * 발 그림 왼쪽 30% 지점을 정강이 가운데에 맞춘다 (발끝은 그려진 앞 방향 그대로).
 * 합본 상자 자리는 첫 구간 상자 자리를 쓴다 (시트 좌표 어림).
 */
export function mergeSegments(limb: string, pieces: PartPiece[]): PartPiece {
  const def = SEGMENT_LIMBS.find(d => d.limb === limb)!;
  const overlapOf = (a: PartPiece, b: PartPiece): number => Math.round(Math.min(maskSize(a).length, maskSize(b).length) * SEGMENT_OVERLAP);
  const widths = pieces.map(p => maskSize(p).width);
  const footExtra = def.kind === 'leg' ? Math.round(widths[2] * 0.7) : 0;
  const w = Math.max(...widths) + footExtra + 8;
  let h = 0;
  pieces.forEach((p, i) => { h += maskSize(p).length - (i ? overlapOf(pieces[i - 1], p) : 0); });
  h += 8;
  const image = newRaster(w, h);
  const mask = new Uint8Array(w * h);
  const centerX = Math.max(...widths) / 2 + 4;
  let y = 4;
  pieces.forEach((p, i) => {
    const size = maskSize(p);
    // 마스크 여백을 뺀 실제 그림만 옮긴다.
    let x0 = p.box.w, y0 = p.box.h;
    for (let yy = 0; yy < p.box.h; yy++) for (let xx = 0; xx < p.box.w; xx++) if (p.mask[yy * p.box.w + xx]) { if (xx < x0) x0 = xx; if (yy < y0) y0 = yy; }
    const isFoot = def.kind === 'leg' && i === pieces.length - 1;
    const dx = Math.round(isFoot ? centerX - size.width * 0.3 : centerX - size.width / 2);
    for (let yy = 0; yy < size.length; yy++) for (let xx = 0; xx < size.width; xx++) {
      const sx = x0 + xx, sy = y0 + yy;
      if (!p.mask[sy * p.box.w + sx]) continue;
      const tx = dx + xx, ty = y + yy;
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
      const s = (sy * p.box.w + sx) * 4, d = (ty * w + tx) * 4;
      image.data[d] = p.image.data[s]; image.data[d + 1] = p.image.data[s + 1]; image.data[d + 2] = p.image.data[s + 2]; image.data[d + 3] = p.image.data[s + 3];
      mask[ty * w + tx] = 1;
    }
    y += size.length - (i + 1 < pieces.length ? overlapOf(p, pieces[i + 1]) : 0);
  });
  let area = 0, cx = 0, cy = 0;
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) if (mask[yy * w + xx]) { area++; cx += xx; cy += yy; }
  const first = pieces[0];
  return {
    id: first.id,
    box: { x: first.box.x, y: first.box.y, w, h },
    image, mask, area,
    cx: first.box.x + (area ? cx / area : w / 2),
    cy: first.box.y + (area ? cy / area : h / 2),
  };
}
