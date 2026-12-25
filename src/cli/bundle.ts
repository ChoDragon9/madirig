// bundle 명령: 한 캐릭터의 결과를 그림이 든 HTML 한 파일로 묶는다. 보고서가 가리키는 파일이 하나라도 없으면 묶지 않는다.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { VERDICT_KO } from '../core/verdict.js';
import { encodeWebp, imageInfo, readRaster } from '../io/image.js';
import { PagePicture, reportPage } from '../io/reportpage.js';
import { restPicture } from '../render/preview.js';
import { FIELD } from '../render/overview.js';
import { contain, referencePicture } from './overview.js';
import { inside, isPicture, missingFiles, pointedFiles, readResult } from './resultdir.js';
import { loadSource } from './rigfile.js';
import { EXIT, log, out, version } from './main.js';

const STATE: Record<string, { ko: string; tone: 'pass' | 'review' | 'fail' }> = {
  ok: { ko: VERDICT_KO.pass, tone: 'pass' }, review: { ko: VERDICT_KO.review, tone: 'review' }, unjudged: { ko: VERDICT_KO.unjudged, tone: 'review' }, below: { ko: VERDICT_KO.fail, tone: 'fail' },
  needs_input: { ko: '리깅하지 않음: 답이 필요함', tone: 'review' }, blocked: { ko: '리깅하지 않음: 사전 검수 불합격', tone: 'fail' },
};
const ALT: Record<string, string> = { 'poses.webp': '자세 표', 'seams.webp': '이음매 확대', 'bends.webp': '굽힌 관절', 'preview.webp': '움직이는 미리보기', 'compare.webp': '세 안 비교', 'debug/numbered.webp': '번호를 붙인 파츠', 'debug/hands.webp': '손 크게 보기', 'debug/reference.webp': '기준 그림에서 찾은 자리' };
const altOf = (p: string): string => { const m = /^candidates\/(\d+)\/(.+)$/.exec(p); return m ? `${m[1]}안 ${ALT[m[2]] ?? m[2]}` : ALT[p] ?? p; };
const uri = (b: Buffer, type: string): string => `data:image/${type};base64,${b.toString('base64')}`;

/** 그림을 페이지에 넣을 꼴로. 움직이는 그림은 용량이 커서 첫 장면만 넣는다. */
async function picture(file: string, path: string): Promise<PagePicture> {
  let info: Awaited<ReturnType<typeof imageInfo>>;
  try { info = await imageInfo(file); } catch (e) { throw new Error(`그림을 읽지 못해 묶지 않았어요: ${path} (${(e as Error).message})`); }
  if (info.pages > 1) return { path, alt: altOf(path), data: uri(await encodeWebp(await readRaster(file), 84), 'webp'), still: true };
  return { path, alt: altOf(path), data: uri(await readFile(file), info.format === 'jpg' ? 'jpeg' : info.format) };
}

export async function cmdBundle(dir: string | undefined, o: { out?: string; candidate?: number; motion?: boolean } = {}): Promise<number> {
  if (!dir) { out({ status: 'error', error: 'run의 결과 폴더를 주세요. 예: madirig bundle out/lumino' }); return EXIT.ERROR; }
  const r = await readResult(dir), n = o.candidate ?? 1, cands = r.report.candidates ?? [], c = cands.find(x => x.id === n);
  if (cands.length && !c) throw new Error(`${n}안이 없어요. 있는 안: ${cands.map(x => x.id).join(', ')}`);
  const missing = await missingFiles(r);
  if (missing.length) {
    out({ status: 'error', error: `보고서가 가리키는 파일이 ${missing.length}개 없어서 묶지 않았어요: ${missing.join(', ')}. run을 다시 돌리거나 빠진 파일을 되돌려 놓으세요.`, missing });
    return EXIT.ERROR;
  }
  if (o.motion && !c?.files.preview) throw new Error(c ? '이 결과에는 움직이는 미리보기가 없어요 (--no-preview로 돌렸어요). --motion 없이 묶거나 run을 다시 돌리세요.' : '리깅하지 않은 결과라 움직이는 미리보기가 없어요.');

  const top: PagePicture[] = [];
  if (c) {
    const rest = restPicture(await loadSource(join(dir, c.files.rig)), 420, 560, FIELD);
    top.push({ path: '', alt: `${n}안을 조립한 모습`, data: uri(await encodeWebp(rest, 86), 'webp') });
  }
  const ref = await referencePicture(r);
  if (ref) top.push({ path: '', alt: '기준 그림', data: uri(await encodeWebp(await contain(ref, 420, 560), 86), 'webp') });
  if (o.motion) top.push({ path: '', alt: `${n}안 움직이는 미리보기`, data: uri(await readFile(inside(dir, c!.files.preview!)), 'webp') });

  const files = pointedFiles(r), pictures: PagePicture[] = [], left: string[] = [];
  for (const f of files.filter(isPicture)) {
    // 자리만 차지하는 것은 뺀다: 안마다의 움직이는 미리보기는 자세 표와 같은 리그이고, 고른 안의 것은 --motion으로 넣는다.
    if (/\/preview\.webp$/.test(f)) continue;
    pictures.push(await picture(inside(dir, f), f));
  }
  if (cands.some(x => x.files.preview)) left.push(o.motion ? `다른 안의 움직이는 미리보기: 용량이 커서 고른 ${n}안 것만 넣었어요.` : '움직이는 미리보기: 용량이 커서 넣지 않았어요. --motion을 붙이면 고른 안의 것을 넣어요.');
  if (cands.length) left.push('리그 파일(rig.json)과 파츠 그림: 게임에 넣을 때 쓰는 것이라 결과 폴더에 있어요.');
  if (r.report.fix_guide) left.push(`수정 요청서: ${r.report.fix_guide.zip}에 그림과 함께 따로 묶여 있어요.`);
  if (!ref) left.push('기준 그림: 결과 폴더에도, 넣었던 자리에도 없어요.');
  const state = STATE[r.report.status] ?? { ko: r.report.status, tone: 'review' as const };
  const open = r.questions.filter(q => !q.answered || q.answer === 'unsure').map(q => ({ id: q.id, ask: q.ask, show: q.show, options: q.options ?? [] }));
  // 결과가 같으면 묶음도 같다: 만든 시각은 넣지 않는다.
  const html = reportPage({ title: r.report.name, status: r.report.headline ?? state.ko, tone: state.tone, verdict: r.report.verdict, top, questions: open, markdown: r.markdown, pictures, left, version: r.report.version ?? await version() });
  const file = o.out ?? join(dir, 'bundle.html');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, html);
  const bytes = (await stat(file)).size;
  log(`[bundle] 그림 ${pictures.length + top.length}장을 담아 ${Math.round(bytes / 1024)}KB 한 파일로 묶었어요`);
  out({ status: 'ok', out: file, bytes, pictures: pictures.map(p => p.path), motion: !!o.motion, open_questions: open.length, left });
  return EXIT.OK;
}
