// template 명령: 파츠 요청 템플릿 그림(경계 상자 + 관절 점)을 뽑는다.
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { writePng } from '../io/image.js';
import { TEMPLATE_PARTS, TEMPLATE_NOTE, BODY_RATIO, templatePartsFor, templateLayout, renderTemplate } from '../guide/template.js';
import { BODY_TYPES, BODY_KO, type BodyType } from '../solve/bodysize.js';
import { out, log, EXIT } from './main.js';

export async function cmdTemplate(opts: { out?: string; height?: number; parts?: string[]; body?: BodyType }): Promise<number> {
  // template의 --body는 선택이다 (기존 사용 유지). 안 주면 adult 비율로 뽑고, 준 체형은 출력에 남긴다. run은 필수다.
  const body = opts.body ?? 'adult';
  if (!BODY_TYPES.includes(body)) { out({ status: 'error', error: `--body에는 ${BODY_TYPES.map(t => `${t}(${BODY_KO[t]})`).join(', ')} 가운데 하나를 주세요.` }); return EXIT.ERROR; }
  const height = Math.round(opts.height ?? 1248);
  if (!(height >= 200 && height <= 4000)) { out({ status: 'error', error: `--height는 전신 키 px로 200에서 4000 사이여야 해요 (${height}).` }); return EXIT.ERROR; }
  let parts = templatePartsFor(body);
  if (opts.parts?.length) {
    const known = new Set(TEMPLATE_PARTS.map(p => p.name));
    const bad = opts.parts.filter(n => !known.has(n));
    if (bad.length) { out({ status: 'error', error: `모르는 파츠 이름이에요: ${bad.join(', ')}. 쓸 수 있는 이름: ${[...known].join(', ')}` }); return EXIT.ERROR; }
    parts = parts.filter(p => opts.parts!.includes(p.name));
  }
  const file = opts.out ?? 'out/parts-template.png';
  const layout = templateLayout(height, parts);
  await mkdir(dirname(file), { recursive: true });
  await writePng(file, renderTemplate(layout));
  log(`[template] 파츠 ${layout.parts.length}개 템플릿 → ${file} (${layout.width}x${layout.height}, 전신 키 ${height}px 기준)`);
  out({
    status: 'ok', template: file, width: layout.width, height: layout.height, fullbody_height: height, body, body_ko: BODY_KO[body], proportions: { ...BODY_RATIO[body], heads: Math.round(1 / BODY_RATIO[body].head * 10) / 10 },
    note: TEMPLATE_NOTE,
    parts: layout.parts.map(p => ({ name: p.name, ko: p.ko, box: p.box, joints: p.jointPx })),
    show: [file],
  });
  return EXIT.OK;
}
