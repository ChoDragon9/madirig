// overview 명령: 여러 캐릭터의 결과 폴더를 한 장에 모아 그린다. 막혔거나 결과가 없는 캐릭터도 빠뜨리지 않고 칸을 준다.
import { readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { Raster, cropRaster } from '../core/raster.js';
import { VERDICT_KO } from '../core/verdict.js';
import { readRaster, resizeRaster, writeWebp } from '../io/image.js';
import { restPicture } from '../render/preview.js';
import { FIELD, HALF, OverviewTile, TileTone, overviewSheet, overviewTile } from '../render/overview.js';
import { ResultDir, countLines, isDir, isFile, missingFiles, readResult, referenceOf } from './resultdir.js';
import { loadSource } from './rigfile.js';
import { EXIT, log, out } from './main.js';

export interface OverviewRow { n: number; name: string; dir: string; status: string; why?: string; errors: number; open: number; unjudged: number; missing?: string[] }

/** 상자 안에 들어가게 크기를 맞춘다. 키우지는 않는다. */
export async function contain(r: Raster, w: number, h: number): Promise<Raster> {
  const k = Math.min(w / r.w, h / r.h, 1);
  return k === 1 ? r : resizeRaster(r, Math.max(1, Math.round(r.w * k)), Math.max(1, Math.round(r.h * k)));
}
export async function referencePicture(r: ResultDir): Promise<Raster | null> {
  const ref = await referenceOf(r); if (!ref) return null;
  const im = await readRaster(ref.path);
  return ref.half ? cropRaster(im, 0, 0, Math.floor(im.w / 2), im.h) : im;
}

/** run이 손댄 폴더인지. report.json 없이 멈춘 폴더(이름을 묻고 멈춤, 도중에 죽음)도 한 캐릭터로 센다. */
const touched = async (d: string): Promise<boolean> => await isFile(join(d, 'report.json')) || await isFile(join(d, 'questions.json')) || await isDir(join(d, 'parts')) || await isDir(join(d, 'debug'));

/** 넘겨받은 폴더들을 캐릭터 폴더의 목록으로 편다. 캐릭터 폴더들이 든 폴더를 주면 그 안을 모두 넣는다. */
export async function characterDirs(given: string[]): Promise<{ dirs: string[]; skipped: string[] }> {
  const dirs: string[] = [], skipped: string[] = [];
  const add = (d: string): void => { if (!dirs.some(x => resolve(x) === resolve(d))) dirs.push(d); };
  for (const g of given) {
    if (!await isDir(g)) throw new Error(`폴더가 없어요: ${g}`);
    if (await touched(g)) { add(g); continue; }
    const kids = (await readdir(g, { withFileTypes: true })).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => join(g, e.name)).sort();
    if (!kids.length) { add(g); continue; }
    // animate가 낸 폴더는 리깅 결과가 아니라 게임에 넣는 묶음이다.
    for (const k of kids) if (!await touched(k) && await isDir(join(k, 'game'))) skipped.push(k); else add(k);
  }
  return { dirs, skipped };
}

const TONES: Record<string, TileTone> = { pass: 'pass', review: 'review', unjudged: 'review', fail: 'fail' };
const WORD: Record<string, string> = { pass: 'PASS', review: 'REVIEW', unjudged: 'NOT MEASURED', fail: 'FAIL' };
const ascii = (s: string): string => (/^[\x20-\x7e]+$/.test(s) ? s : '');

async function tileOf(dir: string, n: number): Promise<{ tile: OverviewTile; row: OverviewRow }> {
  const base = basename(resolve(dir)), row: OverviewRow = { n, name: base, dir, status: 'no_result', errors: 0, open: 0, unjudged: 0 };
  const tile: OverviewTile = { title: `${n} ${ascii(base)}`.trim(), state: 'NO RESULT', tone: 'none', rig: null, reason: ['NO', 'RESULT'], reference: null, counts: 'NOT RIGGED' };
  if (!await isFile(join(dir, 'report.json'))) {
    const asked = await isFile(join(dir, 'questions.json'));
    row.why = asked ? '이름이나 답이 필요해서 리깅 전에 멈췄어요' : 'run의 결과가 없어요 (돌리지 않았거나 도중에 멈췄어요)';
    if (asked) { row.status = 'needs_input'; tile.state = 'NEEDS ANSWER'; tile.reason = ['NEEDS', 'ANSWER']; }
    return { tile, row };
  }
  const r = await readResult(dir), c = r.report.candidates?.[0];
  row.name = r.report.name || base; tile.title = `${n} ${ascii(row.name) || ascii(base)}`.trim();
  const ref = await referencePicture(r).catch(() => null);
  if (ref) tile.reference = await contain(ref, HALF.w - 8, HALF.h - 8);
  if (!c) {
    row.status = r.report.status; row.why = r.report.verdict;
    const blocked = r.report.status === 'blocked';
    tile.tone = blocked ? 'fail' : 'none'; tile.state = blocked ? 'BLOCKED' : 'NEEDS ANSWER'; tile.reason = blocked ? ['BLOCKED', 'NO RIG'] : ['NEEDS', 'ANSWER'];
    return { tile, row };
  }
  Object.assign(row, countLines(c.checks), { status: c.verdict });
  tile.tone = TONES[c.verdict] ?? 'none'; tile.state = WORD[c.verdict] ?? '?'; tile.counts = `ERR ${row.errors}  ASK ${row.open}  N/A ${row.unjudged}`;
  const lost = await missingFiles(r);
  try { tile.rig = restPicture(await loadSource(join(dir, c.files.rig)), HALF.w, HALF.h, FIELD); } catch (e) { row.why = `리그를 그리지 못했어요: ${(e as Error).message}`; if (!lost.length) lost.push(c.files.rig); tile.reason = ['CANNOT', 'DRAW']; }
  if (lost.length) { row.missing = lost; row.why ??= `보고서가 가리키는 파일이 없어요: ${lost.join(', ')}`; tile.state = 'FILE MISSING'; tile.tone = 'fail'; }
  return { tile, row };
}

/** 결과를 읽지 못한 캐릭터. 한 명 때문에 나머지를 못 보게 하지도, 말없이 빼지도 않는다. */
function unreadable(dir: string, n: number, e: Error): { tile: OverviewTile; row: OverviewRow } {
  const name = basename(resolve(dir));
  return { tile: { title: `${n} ${ascii(name)}`.trim(), state: 'CANNOT READ', tone: 'fail', rig: null, reason: ['CANNOT', 'READ'], reference: null, counts: 'NOT RIGGED' }, row: { n, name, dir, status: 'unreadable', why: e.message, errors: 0, open: 0, unjudged: 0, missing: ['report.json'] } };
}

export async function cmdOverview(given: string[], outPath?: string): Promise<number> {
  if (!given.length) { out({ status: 'error', error: 'run의 결과 폴더들이나, 그 폴더들이 든 폴더를 주세요. 예: madirig overview out/' }); return EXIT.ERROR; }
  const { dirs, skipped } = await characterDirs(given), rows: OverviewRow[] = [], tiles: Raster[] = [];
  for (const [i, d] of dirs.entries()) { const { tile, row } = await tileOf(d, i + 1).catch(e => unreadable(d, i + 1, e as Error)); rows.push(row); tiles.push(overviewTile(tile)); }
  const file = outPath ?? (given.length === 1 && dirs.length > 1 ? join(given[0], 'overview.webp') : 'overview.webp');
  await writeWebp(file, overviewSheet(tiles), 82);
  const bad = rows.filter(r => r.missing), rigged = rows.filter(r => r.status in VERDICT_KO);
  log(`[overview] ${rows.length}명을 한 장에 그렸어요. 리깅한 것 ${rigged.length}명, 리깅하지 못한 것 ${rows.length - rigged.length}명${bad.length ? `, 파일이 빠진 것 ${bad.length}명` : ''}`);
  out({
    status: bad.length ? 'error' : 'ok', out: file, count: rows.length, not_rigged: rows.length - rigged.length,
    ...(bad.length ? { error: `파일이 없거나 읽지 못한 결과가 ${bad.length}개 있어요: ${bad.map(r => `${r.dir} (${r.missing!.join(', ')})`).join(', ')}. 그 칸에는 FILE MISSING이나 CANNOT READ라고 적었어요.` } : {}),
    characters: rows, skipped, legend: 'ERR 오류, ASK 그림을 보고 답할 것, N/A 재지 못한 것. 왼쪽이 조립한 모습(1안), 오른쪽이 기준 그림이에요.',
  });
  return bad.length ? EXIT.ERROR : EXIT.OK;
}
