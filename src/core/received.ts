// 받은 그림이 도구가 다룰 수 있는 그림인지 본다 (검사 기준표 '가'). 파일 입출력 없음.
//
// 시트만 보면 아는 것(가1, 가2, 가3), 이름과 앞뒤 순서(가5, 가7), 리그마다 달라지는 배율(가8, 가9)을 결과 줄로 만든다.
// 출처 없는 값(임시)은 혼자서 불합격을 내지 않는다. 경고와 묻기는 그림을 보고 답해야 합격이다.
import { CheckLine, Limit, checkLine } from './verdict.js';
import { MAX_SCREEN_HEIGHT } from './screen.js';
import type { ReceivedAs } from './split.js';

export const RECEIVED_LIMITS = {
  bgUniform: { value: 0.9, unit: '몫', about: '테두리 픽셀 가운데 배경색과 색 거리 60 안인 몫' },
  edgeGap: { value: 2, unit: 'px', about: '파츠에서 시트 끝까지의 빈칸', source: 'Spine이 파츠를 묶을 때 그림 사이에 두는 기본 여백 2px (기준표 [4])' },
  pieceArea: { value: 0.35, unit: '몫', about: '시트 넓이에 견준 조각의 넓이' },
  nameSure: { value: 0.6, unit: '확신', about: '파츠 이름의 확신' },
  layerMix: { value: 0.25, unit: '몫', about: '앞뒤가 뒤섞인 곳 가운데 적은 쪽의 몫' },
  enlarge: { value: 1, unit: '배', about: '캐릭터가 가장 크게 보일 때 파츠 그림을 늘리는 배율', source: '정의: 그림의 점보다 화면의 점이 많으면 없는 점을 지어내야 해서 흐려진다' },
  partScale: { value: 1.11, unit: '배', about: '가장 크게 쓴 파츠와 가장 작게 쓴 파츠의 배율 비', source: '선 두께가 11%쯤 달라지면 사람이 알아챈다 (기준표 [7])' },
} satisfies Record<string, Limit>;

/** 시트 전체를 두고 한 말은 번호 그림을 보고 답한다. */
const NUMBERED = 'debug/numbered.webp';
const pct = (v: number): string => `${Math.round(v * 100)}%`;
const x2 = (v: number): string => `${v.toFixed(2)}배`;

export interface SheetPiece { name: string; box: { x: number; y: number; w: number; h: number }; mask: Uint8Array; area: number; /** 파츠 폴더에서만 본다: 그 파츠를 받은 그림에서 잰 것. */ received?: ReceivedAs }
export interface SheetInput {
  /** 시트 한 장인지. 파츠 폴더에는 시트 끝도 시트 넓이도 없다. */
  sheet: boolean;
  size: { w: number; h: number };
  /** 테두리 픽셀 가운데 배경색에 가까운 몫. 투명 배경이면 null. */
  uniform: number | null;
  parts: SheetPiece[];
}

/** 조각의 마스크에서 시트 끝까지 비어 있는 칸 수. 끝에 닿으면 0. */
export function edgeGap(p: SheetPiece, size: { w: number; h: number }): number {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < p.box.h; y++) for (let x = 0; x < p.box.w; x++) if (p.mask[y * p.box.w + x]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return Math.min(p.box.x + x0, p.box.y + y0, size.w - 1 - (p.box.x + x1), size.h - 1 - (p.box.y + y1));
}

/** 가1 배경, 가2 시트 끝, 가3 큰 조각. */
export function sheetLines(i: SheetInput, about = ''): CheckLine[] {
  const L = RECEIVED_LIMITS, out: CheckLine[] = [], base = { about, show: NUMBERED };

  // 파츠 폴더에는 시트가 없지만, 파츠마다 받은 그림이 있다. 그 그림의 배경과 끝을 본다.
  // 파츠 폴더의 번호 그림은 배경을 지우고 다시 여백을 둔 뒤라, 받은 그림의 배경과 끝이 보이지 않는다.
  const asReceived = i.sheet ? '' : ' 처음 받은 파일도 함께 봐 주세요';
  const from = i.sheet ? [] : i.parts.flatMap(p => (p.received ? [{ name: p.name, ...p.received }] : []));
  const mixed = from.filter(p => p.uniform !== null && p.uniform < L.bgUniform.value);
  const u = from.reduce((v, p) => (p.uniform === null ? v : v === null ? p.uniform : Math.min(v, p.uniform)), i.uniform);
  out.push(checkLine({
    ...base, id: '가1', label: '배경이 한 가지 색인가', grade: 'warn', limits: L.bgUniform, pass: u === null || u >= L.bgUniform.value, ...(u === null ? {} : { value: u }), ...(mixed.length ? { where: mixed.map(p => p.name).join(', ') } : {}),
    text: u === null ? '투명 배경이에요' : u >= L.bgUniform.value ? `테두리의 ${pct(u)}가 같은 색이에요` : `테두리의 ${pct(1 - u)}가 배경색과 달라요. 파츠가 뜯기거나 배경 조각이 붙었는지 번호 그림을 봐 주세요.${asReceived}`,
  }));

  const gaps = i.sheet ? i.parts.map(p => ({ name: p.name, gap: edgeGap(p, i.size) })) : from.flatMap(p => (p.gap === null ? [] : [{ name: p.name, gap: p.gap }]));
  const edge = i.sheet ? '시트 끝' : '받은 그림의 끝';
  const near = gaps.filter(g => g.gap < L.edgeGap.value), least = gaps.length ? Math.min(...gaps.map(g => g.gap)) : null;
  out.push(checkLine({
    ...base, id: '가2', label: '파츠가 시트 끝에 닿지 않는가', grade: 'warn', limits: L.edgeGap, pass: !near.length, ...(least === null ? {} : { value: least }),
    ...(near.length ? { where: near.map(g => g.name).join(', ') } : {}),
    text: !gaps.length ? '파츠 폴더라 시트 끝이 없어요' : near.length ? `${edge}까지 빈칸이 ${L.edgeGap.value}px보다 좁아요 (${near.map(g => `${g.name} ${g.gap}px`).join(', ')}). 잘린 그림인지 봐 주세요.${asReceived}` : `${edge}까지 가장 좁은 빈칸이 ${least}px이에요`,
  }));

  const total = i.size.w * i.size.h, big = i.sheet ? i.parts.map(p => ({ name: p.name, share: p.area / total })).sort((a, b) => b.share - a.share)[0] : undefined;
  out.push(checkLine({
    ...base, id: '가3', label: '조각이 너무 크지 않은가', grade: 'info', limits: L.pieceArea, pass: !big || big.share <= L.pieceArea.value, ...(big ? { value: big.share } : {}),
    text: !big ? '파츠 폴더라 시트 넓이에 견주지 않아요' : `가장 큰 조각(${big.name})이 시트의 ${pct(big.share)}예요`,
  }));
  return out;
}

/**
 * 가5: 이름을 모두 확인했으면 통과 줄을 적는다. open은 답을 받지 못한 이름의 수다.
 * 남아 있으면 솔버의 '파츠 이름' 묻기가 같은 번호로 막는다 (답은 parts에 적는다).
 */
export function nameLines(open: number, lowest: number, about = ''): CheckLine[] {
  if (open) return [];
  const L = RECEIVED_LIMITS.nameSure;
  return [checkLine({ id: '가5', label: '파츠 이름이 확실한가', grade: 'ask', limits: L, pass: true, value: lowest, about, show: NUMBERED, text: lowest >= L.value ? `몸 파츠 이름의 가장 낮은 확신이 ${lowest.toFixed(2)}예요` : '확신이 낮은 이름은 그림을 보고 답해서 확인했어요' })];
}

/** 가7: 앞뒤가 뒤섞여 한 장으로 그릴 순서를 맞출 수 없는 파츠. 자리 찾기가 적은 쪽이 25% 넘는 것만 넘긴다. */
export function layerLines(conflicts: ReadonlyArray<{ part: string; anchor: string; front: number; behind: number }>, about = ''): CheckLine[] {
  const L = RECEIVED_LIMITS.layerMix, base = { id: '가7', label: '앞뒤 순서를 한 장으로 풀 수 있는가', grade: 'warn' as const, limits: L, about, show: NUMBERED };
  if (!conflicts.length) return [checkLine({ ...base, pass: true, text: `앞뒤가 ${pct(L.value)} 넘게 뒤섞인 파츠가 없어요` })];
  return conflicts.map(c => {
    const least = Math.min(c.front, c.behind) / Math.max(1, c.front + c.behind);
    return checkLine({ ...base, pass: false, value: least, where: c.part, text: `${c.anchor}의 앞에 ${pct(c.front / Math.max(1, c.front + c.behind))}, 뒤에 ${pct(c.behind / Math.max(1, c.front + c.behind))}가 있어요. 파츠 한 장으로는 순서를 맞출 수 없으니 그림을 보고 답해 주세요` });
  });
}

export interface UsedScale { name: string; /** 파츠 그림의 1px이 리그 좌표에서 몇 px인지. */ scale: number }

/** 가8 억지로 키우지 않았는가, 가9 파츠끼리 배율이 같은가. 리그마다 잰다. */
export function scaleLines(parts: readonly UsedScale[], rigHeight: number, about = '', screenHeight = MAX_SCREEN_HEIGHT): CheckLine[] {
  const L = RECEIVED_LIMITS, names = (v: UsedScale[], k = 1): string => v.slice(0, 4).map(p => `${p.name} ${x2(p.scale * k)}`).join(', ') + (v.length > 4 ? ` 외 ${v.length - 4}개` : '');
  if (!parts.length || !(rigHeight > 0)) return ['가8', '가9'].map(id => checkLine({ id, label: id === '가8' ? '파츠를 억지로 키우지 않았는가' : '파츠끼리 배율이 같은가', grade: 'warn', pass: false, unjudged: '잴 파츠가 없어요', text: '재지 못함', about }));
  const toScreen = screenHeight / rigHeight, sorted = [...parts].sort((a, b) => b.scale - a.scale);
  const max = sorted[0].scale, min = sorted[sorted.length - 1].scale, shown = max * toScreen, spread = max / Math.max(1e-9, min);
  const enlarged = sorted.filter(p => Math.round(p.scale * toScreen * 100) > L.enlarge.value * 100);
  const mixed = Math.round(spread * 1000) > L.partScale.value * 1000;
  return [
    checkLine({
      id: '가8', label: '파츠를 억지로 키우지 않았는가', grade: 'warn', limits: L.enlarge, pass: !enlarged.length, value: shown, about, show: 'poses.webp',
      ...(enlarged.length ? { code: 'PART_ENLARGED' } : {}),
      text: enlarged.length ? `캐릭터를 키 ${screenHeight}px로 보이면 파츠 그림이 늘어나요 (${names(enlarged, toScreen)}). 흐려 보이는지 봐 주세요` : `캐릭터를 키 ${screenHeight}px로 보여도 파츠 그림을 가장 많이 쓴 것이 ${x2(shown)}예요`,
    }),
    checkLine({
      id: '가9', label: '파츠끼리 배율이 같은가', grade: 'warn', limits: L.partScale, pass: !mixed, value: spread, about, show: 'poses.webp',
      ...(mixed ? { code: 'PART_SCALE_MIXED' } : {}),
      text: mixed ? `파츠를 쓴 배율이 ${x2(spread)} 차이예요 (가장 크게 ${names(sorted.filter(p => max / p.scale <= L.partScale.value))}, 가장 작게 ${names(sorted.filter(p => p.scale / min <= L.partScale.value))}). 선 굵기가 달라 보이는지, 크기가 어색한지 봐 주세요` : `파츠를 쓴 배율의 차이가 ${x2(spread)}예요`,
    }),
  ];
}
