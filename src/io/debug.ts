// 사람이나 비서가 보는 확인용 그림.
import { Raster, cloneRaster, downscale, drawBadge, strokeLine, newRaster, blit, drawText, RGBA } from '../core/raster.js';
import { resizeRaster } from './image.js';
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

/**
 * 기준 그림에서 찾은 파츠 자리를 확인하는 그림: 왼쪽은 기준 그림, 오른쪽은 흐리게 한 기준 그림 위에 찾은 파츠를 올린 것.
 * xfs는 파츠 시트 좌표 → 기준 그림 좌표의 닮음 변환.
 */
export function referenceOverlay(ref: Raster, parts: Array<{ piece: SplitResult['parts'][number]; xf: { s: number; cos: number; sin: number; tx: number; ty: number }; label: string }>, maxWidth = 720): Raster {
  const over = cloneRaster(ref);
  for (let i = 0; i < over.data.length; i += 4) { over.data[i] = over.data[i] * 0.35 + 40; over.data[i + 1] = over.data[i + 1] * 0.35 + 40; over.data[i + 2] = over.data[i + 2] * 0.35 + 46; over.data[i + 3] = 255; }
  for (const { piece, xf, label } of parts) {
    const b = piece.box;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [px, py] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) {
      const rx = xf.s * (xf.cos * px - xf.sin * py) + xf.tx, ry = xf.s * (xf.sin * px + xf.cos * py) + xf.ty;
      x0 = Math.min(x0, rx); x1 = Math.max(x1, rx); y0 = Math.min(y0, ry); y1 = Math.max(y1, ry);
    }
    let sx = 0, sy = 0, n = 0;
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(ref.h - 1, Math.ceil(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(ref.w - 1, Math.ceil(x1)); x++) {
      const dx = (x + 0.5 - xf.tx) / xf.s, dy = (y + 0.5 - xf.ty) / xf.s;
      const px = Math.floor(xf.cos * dx + xf.sin * dy - b.x), py = Math.floor(-xf.sin * dx + xf.cos * dy - b.y);
      if (px < 0 || py < 0 || px >= b.w || py >= b.h || !piece.mask[py * b.w + px]) continue;
      const s = (py * b.w + px) * 4, d = (y * ref.w + x) * 4;
      over.data[d] = piece.image.data[s]; over.data[d + 1] = piece.image.data[s + 1]; over.data[d + 2] = piece.image.data[s + 2];
      sx += x; sy += y; n++;
    }
    if (n) drawBadge(over, label, sx / n, sy / n, Math.max(1, Math.round(ref.w / 500)));
  }
  const out: Raster = { w: ref.w * 2, h: ref.h, data: new Uint8ClampedArray(ref.w * 2 * ref.h * 4) };
  for (let y = 0; y < ref.h; y++) {
    out.data.set(ref.data.subarray(y * ref.w * 4, (y + 1) * ref.w * 4), y * out.w * 4);
    out.data.set(over.data.subarray(y * ref.w * 4, (y + 1) * ref.w * 4), (y * out.w + ref.w) * 4);
  }
  return downscale(out, Math.max(1, Math.ceil(out.w / (maxWidth * 2))));
}

/**
 * 손을 크게 보는 그림: 왼쪽에 손 파츠를 하나씩 크게, 오른쪽에 기준 그림.
 * 손이 오른손인지 왼손인지, 손등인지 손바닥인지는 작은 미리보기로는 안 보여서 따로 만든다.
 */
export async function handsSheet(hands: Array<{ piece: SplitResult['parts'][number]; label: string }>, ref?: Raster): Promise<Raster> {
  const cellW = 560, cellH = 440, H = cellH * hands.length;
  let refBig: Raster | null = null;
  if (ref) { const k = H / ref.h; refBig = await resizeRaster(ref, Math.max(8, Math.round(ref.w * k)), H); }
  const out = newRaster(cellW + (refBig ? refBig.w + 8 : 0), H, [52, 55, 70, 255]);
  for (let i = 0; i < hands.length; i++) {
    const img = hands[i].piece.image;
    const k = Math.min((cellW - 40) / img.w, (cellH - 80) / img.h);
    const big = await resizeRaster(img, Math.max(8, Math.round(img.w * k)), Math.max(8, Math.round(img.h * k)));
    blit(out, big, Math.round((cellW - big.w) / 2), Math.round(i * cellH + 56 + (cellH - 80 - big.h) / 2));
    drawText(out, hands[i].label, 16, i * cellH + 16, 3, [255, 255, 255, 255]);
    if (i > 0) strokeLine(out, 0, i * cellH, cellW, i * cellH, 2, [90, 94, 112, 255]);
  }
  if (refBig) blit(out, refBig, cellW + 8, 0);
  return out;
}
