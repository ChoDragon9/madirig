// template 명령: 파츠 요청 템플릿 그림(경계 상자 + 관절 점)을 뽑는다.
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { writePng } from '../io/image.js';
import { TEMPLATE_PARTS, TEMPLATE_NOTE, templateLayout, renderTemplate } from '../guide/template.js';
import { out, log, EXIT } from './main.js';

export async function cmdTemplate(opts: { out?: string; height?: number; parts?: string[] }): Promise<number> {
  const height = Math.round(opts.height ?? 1248);
  if (!(height >= 200 && height <= 4000)) { out({ status: 'error', error: `--height는 전신 키 px로 200에서 4000 사이여야 해요 (${height}).` }); return EXIT.ERROR; }
  let parts = TEMPLATE_PARTS;
  if (opts.parts?.length) {
    const known = new Set(TEMPLATE_PARTS.map(p => p.name));
    const bad = opts.parts.filter(n => !known.has(n));
    if (bad.length) { out({ status: 'error', error: `모르는 파츠 이름이에요: ${bad.join(', ')}. 쓸 수 있는 이름: ${[...known].join(', ')}` }); return EXIT.ERROR; }
    parts = TEMPLATE_PARTS.filter(p => opts.parts!.includes(p.name));
  }
  const file = opts.out ?? 'out/parts-template.png';
  const layout = templateLayout(height, parts);
  await mkdir(dirname(file), { recursive: true });
  await writePng(file, renderTemplate(layout));
  log(`[template] 파츠 ${layout.parts.length}개 템플릿 → ${file} (${layout.width}x${layout.height}, 전신 키 ${height}px 기준)`);
  out({
    status: 'ok', template: file, width: layout.width, height: layout.height, fullbody_height: height,
    note: TEMPLATE_NOTE,
    parts: layout.parts.map(p => ({ name: p.name, ko: p.ko, box: p.box, joints: p.jointPx })),
    show: [file],
  });
  return EXIT.OK;
}
