// 사람이나 비서가 보는 확인용 그림.
import { Raster, cloneRaster, downscale, drawBadge, strokeLine, RGBA } from '../core/raster.js';
import { SplitResult } from '../core/split.js';

/** 시트 위에 파츠 번호를 붙인 그림. labels가 있으면 번호 옆에 이름도 쓴다 (영문만). */
export function numberedSheet(sheet: Raster, split: SplitResult, labels?: Map<number, string>, maxWidth = 1280): Raster {
  const img = cloneRaster(sheet);
  const k = Math.max(1, Math.ceil(sheet.w / maxWidth));
  const s = Math.max(2, Math.round(sheet.w / 420));
  const line: RGBA = [255, 255, 255, 230];
  for (const p of split.parts) {
    const { x, y, w, h } = p.box;
    const d = s * 3;
    strokeLine(img, x, y, x + w, y, s, line, d); strokeLine(img, x, y + h, x + w, y + h, s, line, d);
    strokeLine(img, x, y, x, y + h, s, line, d); strokeLine(img, x + w, y, x + w, y + h, s, line, d);
    const text = labels?.get(p.id) ? `${p.id} ${labels.get(p.id)}` : String(p.id);
    const tw = text.length * 6 * s;
    drawBadge(img, text, Math.min(sheet.w - tw / 2 - s * 3, x + tw / 2 + s * 3), Math.max(s * 7, y + s * 6), s);
  }
  return downscale(img, k);
}
