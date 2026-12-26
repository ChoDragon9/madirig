import { join, basename, extname } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { readRaster, writePng, writeWebp } from '../io/image.js';
import { receivedRecord } from '../io/input.js';
import { PARTS_NOTE, splitSheet } from '../core/split.js';
import { readParts } from '../core/naming.js';
import { numberedSheet } from '../io/debug.js';
import { out, log, EXIT } from './main.js';

export async function cmdSplit(input: string | undefined, outDir?: string): Promise<number> {
  if (!input) { out({ status: 'error', error: '파츠 이미지 경로를 주세요: madirig split <이미지> [--out 폴더]' }); return EXIT.ERROR; }
  const dir = outDir ?? join('out', basename(input, extname(input)).replace(/_parts$/, ''));
  log(`[split] ${input} 읽는 중`);
  const sheet = await readRaster(input);
  const split = splitSheet(sheet);
  const { feats, names } = readParts(split.parts);
  await mkdir(join(dir, 'parts'), { recursive: true });
  const labels = new Map(names.parts.map(n => [n.id, n.name]));
  for (const p of split.parts) await writePng(join(dir, 'parts', `${labels.get(p.id)}.png`), p.image);
  await writeWebp(join(dir, 'debug', 'numbered.webp'), numberedSheet(sheet, split, labels));
  const partsJson = {
    note: PARTS_NOTE,
    sheet: split.sheet, mode: split.mode, key: split.key,
    parts: split.parts.map(p => {
      const f = feats.find(q => q.id === p.id)!, n = names.parts.find(q => q.id === p.id)!;
      return { id: p.id, name: n.name, image: `${n.name}.png`, confidence: +n.confidence.toFixed(2), why: n.why, box: p.box, area: p.area, length: f.length, width: +f.maxWidth.toFixed(1), skin: +f.skin.toFixed(3), ...receivedRecord(p) };
    }),
    dropped: split.dropped, warnings: split.warnings,
  };
  await writeFile(join(dir, 'parts', 'parts.json'), JSON.stringify(partsJson, null, 1));
  log(`[split] 파츠 ${split.parts.length}개 → ${dir}`);
  out({ status: 'ok', out: dir, parts: partsJson.parts.map(p => ({ id: p.id, name: p.name, confidence: p.confidence })), missing: names.missing, warnings: split.warnings, show: [join(dir, 'debug', 'numbered.webp')] });
  return EXIT.OK;
}
