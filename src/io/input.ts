// 입력 읽기: 단색 배경 파츠 시트 한 장, 또는 투명 PNG가 든 폴더.
import { readdir, stat, access } from 'node:fs/promises';
import { join, basename, extname, dirname, resolve } from 'node:path';
import { Raster, newRaster, blit } from '../core/raster.js';
import { SplitResult, PartPiece, ReceivedAs, Resize, splitSheet, SplitOptions } from '../core/split.js';
import { readRaster, resizeRaster, rasterHash } from './image.js';
import { fingerprint } from '../core/verdict.js';
import { measurePart } from '../core/measure.js';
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
  /** 폴더 입력에서 번호마다 읽은 파일과, 손대기 전 그림의 지문. */
  files?: Record<string, { path: string; hash: string }>;
  /** 앞선 실행에서 사용자가 --human-hand로 확인한 손 (그림의 지문 → 쪽). 확인을 대신하지 않고, 어긋난 말을 잡는 데만 쓴다. */
  confirmed?: Map<string, 'right' | 'left'>;
  /** 앞선 실행이 답 파일의 parts를 파일 이름에 옮겨 적은 기록. */
  applied?: AppliedNames;
}

/** from은 그 답의 parts_about, to는 옮겨 적은 뒤의 폴더, parts는 그때 적었던 답. */
export interface AppliedNames { from: string; to: string; parts: Record<string, string> }

/** 파츠 폴더의 지문: 파일 이름과 그림의 짝. 번호는 이름 차례라, 이 지문이 다르면 같은 번호가 다른 그림일 수 있다. */
export const partsAbout = (pairs: Array<[name: string, hash: string]>): string => fingerprint(pairs.map(([n, h]) => `${n}:${h}`).sort().join(','));

/**
 * parts.json에 적는, 받은 그림에서 잰 것. parts 폴더의 그림은 배경을 지우고 다시 적은 것이라, 적어 두지 않으면 다시 돌릴 때 배경과 잘린 끝이 통과로 바뀐다.
 * 그 그림의 지문(hash)에 묶는다: 파일을 다른 그림으로 덮어쓰면 옛 값은 쓰지 않고 새로 잰다.
 */
export const receivedRecord = (p: PartPiece): { received?: ReceivedAs & { hash: string } } => (p.received ? { received: { ...p.received, hash: rasterHash(p.image) } } : {});

/** 다시 그린 팔다리의 길이 ÷ 폭이 이 배를 넘으면 일부러 길게 그린 것으로 본다. 출처 없는 임시 값이고, 맞추는 배율만 정한다 (합격을 정하지 않는다). */
const LONGER = 1.08;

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
  const known = new Map<string, { w: number; h: number; length?: number; width?: number; resize?: Resize }>();
  const measured: Array<ReceivedAs & { name: string; hash: string }> = [];
  let ours = false, sheetKey: [number, number, number] | null = null, applied: AppliedNames | undefined;
  const confirmed = new Map<string, 'right' | 'left'>(), both = new Set<string>(), read: Record<string, { path: string; hash: string }> = {};
  try {
    const meta = JSON.parse(await readFile(join(dir, 'parts.json'), 'utf8')) as { key?: [number, number, number] | null; applied?: AppliedNames; parts?: Array<{ name: string; box: { w: number; h: number }; length?: number; width?: number; resize?: Resize; received?: ReceivedAs & { hash: string }; confirmed?: { side: string; hash: string } }> } | null;
    // 다른 도구의 parts.json일 수 있다: 파츠마다 이름과 box가 적힌 것만 madirig가 적은 것으로 본다.
    ours = Array.isArray(meta?.parts) && meta.parts.length > 0 && meta.parts.every(p => typeof p?.name === 'string' && Number.isFinite(p.box?.w) && Number.isFinite(p.box?.h));
    if (ours) {
      for (const p of meta!.parts!) {
        if (p.received) measured.push({ ...p.received, name: p.name });
        const c = p.confirmed; if (c && (c.side === 'right' || c.side === 'left')) { if ((confirmed.get(c.hash) ?? c.side) !== c.side) both.add(c.hash); confirmed.set(c.hash, c.side); }
        known.set(p.name, { w: p.box.w - pad * 2, h: p.box.h - pad * 2, length: p.length, width: p.width, ...(p.resize && Number.isFinite(p.resize.times) && p.resize.times > 0.1 && p.resize.times < 10 ? { resize: p.resize } : {}) });
      }
      for (const h of both) confirmed.delete(h); // 두 손이 똑같은 그림이면 어느 쪽이든 같아서 가릴 것이 없다.
      const a = meta!.applied; if (a && typeof a.from === 'string' && typeof a.to === 'string' && a.parts) applied = a;
      sheetKey = meta!.key ?? null;
    }
  } catch { /* 없으면 그대로 */ }
  const replaced: string[] = [], replacedKeys: Record<string, [number, number, number]> = {}, warnings: SplitResult['warnings'] = [];
  for (const f of files) {
    let r = await readRaster(join(dir, f));
    const asRead = rasterHash(r);
    // 투명한 곳이 없는 그림은 단색 배경으로 보고 배경을 지운 뒤 가장 큰 조각을 쓴다.
    let opaque = true, received: ReceivedAs | undefined, resize: Resize | undefined;
    for (let p = 3; p < r.data.length; p += 4 * 97) if (r.data[p] < 250) { opaque = false; break; }
    if (opaque) {
      const sp = splitSheet(r, { minAreaRatio: 0.002 });
      for (const w of sp.warnings) if (/^BG_/.test(w.code)) warnings.push({ code: w.code, message: `${basename(f, extname(f))}: ${w.message}` });
      const big = sp.parts.slice().sort((x, y) => y.area - x.area)[0];
      if (!big) continue;
      received = big.received;
      r = big.image;
      const want = known.get(basename(f, extname(f)));
      if (want) {
        // 테두리 상자의 대각선 길이가 같아지게 맞춘다 (AI가 그린 그림은 크기가 제각각이다).
        let k = Math.hypot(want.w, want.h) / Math.hypot(big.box.w - pad * 2, big.box.h - pad * 2);
        // 팔다리를 요청서대로 같은 폭에 더 길게 그려 오면, 대각선을 맞추면 옛 길이로 도로 줄어든다. 더 길쭉해졌으면 폭을 맞춘다.
        if (/^(arm|leg)_[RL]$/.test(basename(f, extname(f))) && want.length && want.width) {
          const now = measurePart(big, null);
          // 길이만 고쳐 달라고 한 요청서대로 받은 그림도 폭을 맞춘다. 대각선을 맞추면 고친 길이가 옛 길이로 돌아간다.
          if (want.resize?.what === 'foot') k = want.h / Math.max(1, big.box.h - pad * 2); // 발만 고친 다리는 높이를 맞춘다: 발이 다리의 가장 넓은 곳이라 폭을 맞추면 다리가 커진다.
          else if (want.resize?.what === 'length' || now.length / Math.max(1, now.maxWidth) > (want.length / want.width) * LONGER) k = want.width / Math.max(1, now.maxWidth);
        }
        // 크기를 고쳐 달라고 한 파츠는 고친 크기에 맞춘다.
        if (want.resize?.what === 'size') k *= want.resize.times;
        if (Math.abs(k - 1) > 0.03) r = await resizeRaster(r, Math.max(8, Math.round(r.w * k)), Math.max(8, Math.round(r.h * k)));
      }
      replaced.push(basename(f, extname(f)));
      if (sp.key) replacedKeys[basename(f, extname(f))] = sp.key;
    } else {
      // 아직 다시 받지 않은 파츠의 크기 요청은 그대로 가져간다 (한 손만 먼저 받아 돌려도 다른 손의 요청이 남게).
      const asked = known.get(basename(f, extname(f)))?.resize; if (asked?.hash === asRead) resize = asked;
      // 그림의 지문으로 찾는다: 파일 이름을 바꿔도 같은 그림이면 잰 값이 따라온다. 같은 그림이 여럿이면 이름이 같은 것, 없으면 가장 나쁜 값.
      const hash = rasterHash(r), same = measured.filter(m => m.hash === hash), named = same.find(m => m.name === basename(f, extname(f)));
      const worst = (v: Array<number | null>): number | null => { const n = v.filter((x): x is number => x !== null); return n.length ? Math.min(...n) : null; };
      if (named) received = { uniform: named.uniform, gap: named.gap };
      else if (same.length) received = { uniform: worst(same.map(m => m.uniform)), gap: worst(same.map(m => m.gap)) };
    }
    let x0 = r.w, y0 = r.h, x1 = -1, y1 = -1, area = 0, sx = 0, sy = 0;
    for (let yy = 0; yy < r.h; yy++) for (let xx = 0; xx < r.w; xx++) if (r.data[(yy * r.w + xx) * 4 + 3] >= 128) {
      area++; sx += xx; sy += yy;
      if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy;
    }
    if (area < 40) continue;
    // 앞선 실행의 parts 폴더에 덮어쓴 투명 그림: 도구가 적은 파츠에는 여백이 있으므로, 끝에 닿아 있으면 잘린 것일 수 있다. 사용자가 만든 폴더의 바싹 자른 PNG는 가릴 수 없어 재지 않는다.
    if (!received && ours) received = { uniform: null, gap: Math.min(x0, y0, r.w - 1 - x1, r.h - 1 - y1) };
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
    parts.push({ id, box: { x, y, w, h }, image: img, mask, area, cx: x + pad + sx / area - x0, cy: y + pad + sy / area - y0, ...(received ? { received } : {}), ...(resize ? { resize: { ...resize, hash: rasterHash(img) } } : {}) }); // 여백을 다시 잡으면 지문이 달라진다. 다시 적히는 그림의 지문으로 바꿔야 다음에 또 돌려도 요청이 남는다.
    nameHints[String(id)] = basename(f, extname(f));
    read[String(id)] = { path: join(dir, f), hash: asRead };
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
  return { kind: 'folder', sheet, split, nameHints, name, autoRef, hashPath: join(dir, files[0]), replaced, replacedKeys, files: read, confirmed, applied };
}
