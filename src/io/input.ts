// 입력 읽기: 단색 배경 파츠 시트 한 장, 또는 투명 PNG가 든 폴더.
import { readdir, stat, access } from 'node:fs/promises';
import { join, basename, extname, dirname, resolve } from 'node:path';
import { Raster, newRaster, blit } from '../core/raster.js';
import { SplitResult, PartPiece, splitSheet, SplitOptions } from '../core/split.js';
import { readRaster, resizeRaster } from './image.js';
import { readFile } from 'node:fs/promises';

export interface LoadedInput {
  kind: 'sheet' | 'folder';
  /** 번호 그림을 그릴 바탕. 폴더 입력이면 파츠를 늘어놓아 만든 가짜 시트. */
  sheet: Raster;
  split: SplitResult;
  /** 폴더 입력에서 파일 이름으로 받은 이름 (번호 → 이름). */
  nameHints: Record<string, string>;
  /** 캐릭터 이름 (파일 이름에서). */
  name: string;
  /** 자동으로 찾은 기준 그림 경로. */
  autoRef?: string;
  /** 해시를 낼 파일. */
  hashPath: string;
  /** 폴더 입력에서 단색 배경을 지워 넣은(다시 받은) 파츠 이름. */
  replaced?: string[];
  /** 그 파츠마다 지운 배경색 (가10). */
  replacedKeys?: Record<string, [number, number, number]>;
}

async function exists(p: string): Promise<boolean> { try { await access(p); return true; } catch { return false; } }

export async function loadInput(path: string, opts: SplitOptions = {}): Promise<LoadedInput> {
  const st = await stat(path).catch(() => null);
  if (!st) throw new Error(`입력을 찾을 수 없어요: ${path}`);
  if (st.isDirectory()) return loadFolder(path);
  const sheet = await readRaster(path);
  const split = splitSheet(sheet, opts);
  const base = basename(path, extname(path));
  const name = base.replace(/[_-]parts$/i, '');
  let autoRef: string | undefined;
  for (const ext of ['.png', '.webp', '.jpg', '.jpeg']) {
    const cand = join(dirname(path), `${name}_ref${ext}`);
    if (cand !== path && await exists(cand)) { autoRef = cand; break; }
  }
  return { kind: 'sheet', sheet, split, nameHints: {}, name, autoRef, hashPath: path };
}

/** 투명 PNG 폴더: 파일 하나가 파츠 하나. 파일 이름이 파츠 이름이 된다. */
async function loadFolder(dir: string): Promise<LoadedInput> {
  const files = (await readdir(dir)).filter(f => /\.(png|webp)$/i.test(f) && !/_ref\./i.test(f)).sort();
  if (!files.length) throw new Error(`폴더에 PNG가 없어요: ${dir}`);
  const pad = 6, gap = 40;
  const parts: PartPiece[] = [];
  const nameHints: Record<string, string> = {};
  const placed: Array<{ img: Raster; x: number; y: number }> = [];
  let x = gap, y = gap, rowH = 0, sheetW = 0;
  const maxRow = 2400;
  // 앞선 실행이 남긴 parts.json이 있으면, 다시 받은 그림(단색 배경)을 원래 파츠 크기에 맞춘다.
  const known = new Map<string, { w: number; h: number }>();
  let sheetKey: [number, number, number] | null = null;
  try {
    const meta = JSON.parse(await readFile(join(dir, 'parts.json'), 'utf8')) as { key?: [number, number, number] | null; parts?: Array<{ name: string; box: { w: number; h: number } }> };
    for (const p of meta.parts ?? []) known.set(p.name, { w: p.box.w - pad * 2, h: p.box.h - pad * 2 });
    sheetKey = meta.key ?? null;
  } catch { /* 없으면 그대로 */ }
  const replaced: string[] = [], replacedKeys: Record<string, [number, number, number]> = {}, warnings: SplitResult['warnings'] = [];
  for (const f of files) {
    let r = await readRaster(join(dir, f));
    // 투명한 곳이 없는 그림은 단색 배경으로 보고 배경을 지운 뒤 가장 큰 조각을 쓴다.
    let opaque = true;
    for (let p = 3; p < r.data.length; p += 4 * 97) if (r.data[p] < 250) { opaque = false; break; }
    if (opaque) {
      const sp = splitSheet(r, { minAreaRatio: 0.002 });
      for (const w of sp.warnings) if (/^BG_/.test(w.code)) warnings.push({ code: w.code, message: `${basename(f, extname(f))}: ${w.message}` });
      const big = sp.parts.slice().sort((x, y) => y.area - x.area)[0];
      if (!big) continue;
      r = big.image;
      const want = known.get(basename(f, extname(f)));
      if (want) {
        // 테두리 상자의 대각선 길이가 같아지게 맞춘다 (AI가 그린 그림은 크기가 제각각이다).
        const k = Math.hypot(want.w, want.h) / Math.hypot(big.box.w - pad * 2, big.box.h - pad * 2);
        if (Math.abs(k - 1) > 0.03) r = await resizeRaster(r, Math.max(8, Math.round(r.w * k)), Math.max(8, Math.round(r.h * k)));
      }
      replaced.push(basename(f, extname(f)));
      if (sp.key) replacedKeys[basename(f, extname(f))] = sp.key;
    }
    let x0 = r.w, y0 = r.h, x1 = -1, y1 = -1, area = 0, sx = 0, sy = 0;
    for (let yy = 0; yy < r.h; yy++) for (let xx = 0; xx < r.w; xx++) if (r.data[(yy * r.w + xx) * 4 + 3] >= 128) {
      area++; sx += xx; sy += yy;
      if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy;
    }
    if (area < 40) continue;
    const w = x1 - x0 + 1 + pad * 2, h = y1 - y0 + 1 + pad * 2;
    if (x + w + gap > maxRow && x > gap) { x = gap; y += rowH + gap; rowH = 0; }
    const img = newRaster(w, h), mask = new Uint8Array(w * h);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const sxp = x0 - pad + xx, syp = y0 - pad + yy;
      if (sxp < 0 || syp < 0 || sxp >= r.w || syp >= r.h) continue;
      const s = (syp * r.w + sxp) * 4, d = (yy * w + xx) * 4;
      img.data[d] = r.data[s]; img.data[d + 1] = r.data[s + 1]; img.data[d + 2] = r.data[s + 2]; img.data[d + 3] = r.data[s + 3];
      if (r.data[s + 3] >= 128) mask[yy * w + xx] = 1;
    }
    const id = parts.length + 1;
    parts.push({ id, box: { x, y, w, h }, image: img, mask, area, cx: x + pad + sx / area - x0, cy: y + pad + sy / area - y0 });
    nameHints[String(id)] = basename(f, extname(f));
    placed.push({ img, x, y });
    x += w + gap; rowH = Math.max(rowH, h); sheetW = Math.max(sheetW, x);
  }
  const sheet = newRaster(sheetW, y + rowH + gap, [70, 74, 90, 255]);
  for (const p of placed) blit(sheet, p.img, p.x, p.y);
  const split: SplitResult = { mode: 'alpha', key: sheetKey, sheet: { w: sheet.w, h: sheet.h }, parts, dropped: [], warnings };
  let autoRef: string | undefined;
  for (const f of await readdir(dir)) if (/_ref\.(png|webp|jpe?g)$/i.test(f)) { autoRef = join(dir, f); break; }
  // 결과 폴더의 parts 폴더를 그대로 넣었으면 캐릭터 이름은 그 위 폴더 이름.
  const full = resolve(dir);
  const name = basename(full) === 'parts' ? basename(dirname(full)) : basename(full);
  return { kind: 'folder', sheet, split, nameHints, name, autoRef, hashPath: join(dir, files[0]), replaced, replacedKeys };
}
