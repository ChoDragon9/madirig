// 여러 캐릭터를 한 장에 모아 그린다: 칸마다 조립한 모습과 기준 그림을 나란히. 파일 입출력 없음.
import { Raster, RGBA, newRaster, blit, fillRect, drawText, textWidth, strokeLine } from '../core/raster.js';

export type TileTone = 'pass' | 'review' | 'fail' | 'none';
export interface OverviewTile {
  /** 칸 위에 적을 이름 (영문과 숫자만 그려진다). */
  title: string;
  /** 판정 한 낱말 (영문). */
  state: string; tone: TileTone;
  /** 조립한 모습. 없으면 큰 글자로 까닭을 적는다. */
  rig: Raster | null; reason: string[];
  reference: Raster | null;
  /** 아래에 적을 수. */
  counts: string;
}

export const TILE = { w: 300, h: 316, head: 24, foot: 24 } as const;
export const HALF = { w: TILE.w / 2, h: TILE.h - TILE.head - TILE.foot } as const;
export const FIELD: RGBA = [60, 64, 84, 255];
const BG: RGBA = [24, 26, 36, 255], INK: RGBA = [255, 255, 255, 255], SOFT: RGBA = [176, 182, 204, 255];
const TONE: Record<TileTone, RGBA> = { pass: [44, 110, 70, 255], review: [150, 110, 30, 255], fail: [160, 46, 46, 255], none: [92, 60, 132, 255] };

const clip = (s: string, room: number, scale: number): string => { let t = s; while (t && textWidth(t, scale) > room) t = t.slice(0, -1); return t; };
const centred = (r: Raster, s: string, cx: number, y: number, scale: number, c: RGBA): void => drawText(r, s, Math.round(cx - textWidth(s, scale) / 2), y, scale, c);

/** 칸 하나. */
export function overviewTile(t: OverviewTile): Raster {
  const o = newRaster(TILE.w, TILE.h, FIELD), word = textWidth(t.state, 1), top = TILE.head;
  if (t.rig) blit(o, t.rig, 0, top);
  else { fillRect(o, 0, top, HALF.w, HALF.h, [44, 34, 62, 255]); t.reason.forEach((s, i) => centred(o, s, HALF.w / 2, top + HALF.h / 2 - t.reason.length * 11 + i * 22, 2, INK)); }
  if (t.reference) blit(o, t.reference, HALF.w + Math.round((HALF.w - t.reference.w) / 2), top + Math.max(0, Math.round((HALF.h - t.reference.h) * (t.reference.h < HALF.h * 0.9 ? 0.5 : 0.96))));
  else centred(o, 'NO REF', HALF.w * 1.5, top + HALF.h / 2, 2, SOFT);
  strokeLine(o, HALF.w, top, HALF.w, top + HALF.h, 1, BG);
  fillRect(o, 0, 0, TILE.w, TILE.head, TONE[t.tone]);
  drawText(o, clip(t.title, TILE.w - word - 20, 2), 6, 5, 2, INK); drawText(o, t.state, TILE.w - word - 6, 9, 1, INK);
  fillRect(o, 0, TILE.h - TILE.foot, TILE.w, TILE.foot, BG); drawText(o, t.counts, 6, TILE.h - TILE.foot + 5, 2, INK);
  return o;
}

/** WebP 한 장이 담을 수 있는 가장 긴 변 (px). 형식이 크기를 14비트로 적는다. */
export const WEBP_MAX = 16383;
/** 칸 수에 맞춰 화면 비율(16:10)에 가깝게 줄을 나눈다. */
export function overviewColumns(n: number): number {
  return Math.max(1, Math.min(n, Math.ceil(Math.sqrt(n * 1.6 * TILE.h / TILE.w))));
}
export function overviewSheet(tiles: Raster[]): Raster {
  const gap = 6, cols = overviewColumns(tiles.length), rows = Math.ceil(tiles.length / cols), w = cols * (TILE.w + gap) + gap, h = rows * (TILE.h + gap) + gap;
  if (w > WEBP_MAX || h > WEBP_MAX) throw new Error(`한 장에 그리기에는 너무 많아요 (${tiles.length}칸, ${w}×${h}px). 폴더를 나눠서 여러 장으로 그려 주세요.`);
  const out = newRaster(w, h, BG);
  tiles.forEach((t, i) => blit(out, t, gap + (i % cols) * (TILE.w + gap), gap + Math.floor(i / cols) * (TILE.h + gap)));
  return out;
}
