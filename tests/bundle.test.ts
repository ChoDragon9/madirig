// 눈으로 보는 묶음: bundle(한 캐릭터를 그림이 든 HTML 한 파일로)과 overview(여러 캐릭터를 한 장에).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawPuppetSheet, drawPuppetReference, PuppetOptions, SEEN } from './helpers/puppet.js';
import { LOOKS_OK, eyeNames, lookNames } from './helpers/looks.js';
import { EXIT } from '../src/cli/main.js';
import { imageInfo, readRaster, writePng } from '../src/io/image.js';
import { markdownHtml } from '../src/io/markdown.js';
import { TILE, WEBP_MAX, overviewColumns, overviewSheet, overviewTile } from '../src/render/overview.js';
import { newRaster } from '../src/core/raster.js';
import { countLines } from '../src/cli/resultdir.js';
import { beforeRig } from '../src/cli/run.js';
import type { Question, RunReport } from '../src/cli/report.js';

const exists = async (p: string): Promise<boolean> => { try { await stat(p); return true; } catch { return false; } };
interface Out { status: string; error?: string; out?: string; missing?: string[]; bytes?: number; pictures?: string[]; count?: number; not_rigged?: number; characters?: Array<{ n: number; name: string; status: string; why?: string; errors: number; open: number; unjudged: number; missing?: string[] }>; skipped?: string[]; left?: string[] }
/** 명령을 따로 띄운 프로세스로 돌리고, 표준 출력의 JSON과 종료 코드를 돌려준다. 이 프로세스의 표준 출력을 가로채면 테스트 결과까지 사라진다. */
function cli(...argv: string[]): Promise<{ code: number; out: Out }> {
  return new Promise((done, fail) => { execFile(process.execPath, [join(process.cwd(), 'bin', 'madirig.js'), ...argv], { maxBuffer: 1 << 26 }, (e, stdout) => { try { done({ code: e ? Number(e.code) : 0, out: JSON.parse(stdout) as Out }); } catch { fail(new Error(`${argv.join(' ')}: ${stdout.slice(0, 200)}`)); } }); });
}
/** 가짜 시트로 run을 돌린다. seen이면 눈 확인에 모두 답한다. 여러 명을 함께 돌려도 된다. */
async function rig(base: string, name: string, opts: PuppetOptions, o: { preview?: boolean; seen?: boolean } = {}): Promise<string> {
  const sheet = join(base, 'in', `${name}_parts.png`), ref = join(base, 'in', `${name}_ref.png`), dir = join(base, 'out', name), ans = join(base, 'in', `${name}.json`);
  await writePng(sheet, drawPuppetSheet(opts)); await writePng(ref, drawPuppetReference(opts, {}));
  await writeFile(ans, JSON.stringify({ checks: { ...(await lookNames(LOOKS_OK, sheet, ref)), ...(o.seen ? await eyeNames(SEEN, sheet, ref) : {}) } }));
await cli('run', sheet, '--ref', ref, '--answers', ans, '--out', dir, '--name', name, '--no-ask', '--no-vision', '--max-refine', '10', '--body', 'teen', '--hand-kind', 'bare', ...(o.preview ? [] : ['--no-preview']));
  assert.ok(await exists(join(dir, 'report.json')), `${name}: run이 결과를 내야 한다`);
  return dir;
}

let base = '', full = '', bare = '', bareSeen = '', blocked = '';
before(async () => {
  base = await mkdtemp(join(tmpdir(), 'madirig-bundle-'));
  [full, bare, bareSeen, blocked] = await Promise.all([rig(base, 'full', {}, { preview: true }), rig(base, 'bare', {}), rig(base, 'bareseen', {}, { seen: true }), rig(base, 'blocked', { bentArm: 'backward' })]);
});
/** 결과 폴더를 베껴 망가뜨릴 사본을 만든다. */
const copy = async (from: string, name: string): Promise<string> => { const to = join(base, 'copies', name); await cp(from, to, { recursive: true }); await rm(join(to, 'bundle.html'), { force: true }); return to; };

test('묶음: 한 캐릭터의 보고서와 그림이 HTML 한 파일에 들어가고, 밖의 파일이나 주소를 부르지 않는다', async () => {
  const r = await cli('bundle', full); assert.equal(r.code, EXIT.OK); assert.equal(r.out.out, join(full, 'bundle.html'));
  const html = await readFile(join(full, 'bundle.html'), 'utf8'), src = [...html.matchAll(/<img src="([^"]*)"/g)].map(m => m[1]);
  assert.ok(src.length >= 8 && src.every(s => s.startsWith('data:image/')), '모든 그림이 안에 들어 있어야 한다'); assert.ok(!/(src|href)="(?!data:|#)/.test(html), '밖을 가리키는 주소가 없어야 한다');
  for (const f of ['candidates/1/poses.webp', 'candidates/1/seams.webp', 'candidates/1/bends.webp', 'candidates/3/poses.webp', 'debug/numbered.webp', 'debug/hands.webp', 'compare.webp']) assert.ok(r.out.pictures!.includes(f), f);
  assert.match(html, /1안을 조립한 모습/); assert.match(html, /기준 그림/); assert.match(html, /보고 답할 것 \d+건/); assert.match(html, /1안 검사/);
  // 정지 그림만 넣은 묶음은 움직이는 미리보기 하나보다 작아야 넘겨줄 때 빠지지 않는다.
  assert.match(html, /움직이는 미리보기: 용량이 커서 넣지 않았어요/); assert.ok(!r.out.pictures!.some(p => p.endsWith('preview.webp')));
});

test('옛 결과: 다시 돌리면 앞서 만든 묶음도 지워져서, 옛 그림이 든 묶음이 새 결과 옆에 남지 않는다', async () => {
  const d = await rig(base, 'again', { bentArm: 'backward' }); await cli('bundle', d); assert.ok(await exists(join(d, 'bundle.html')));
  await rig(base, 'again', { bentArm: 'backward' }); assert.equal(await exists(join(d, 'bundle.html')), false);
});

test('묶음: 넣은 그림은 결과 폴더의 그림과 같고, 움직이는 그림은 첫 장면만 들어간다', async () => {
  const file = join(base, 'same.html'); await cli('bundle', full, '--out', file);
  const html = await readFile(file, 'utf8'), poses = (await readFile(join(full, 'candidates', '1', 'poses.webp'))).toString('base64');
  assert.ok(html.includes(poses), '자세 표가 그대로 들어 있어야 한다'); assert.ok(!html.includes((await readFile(join(full, 'compare.webp'))).toString('base64'))); assert.match(html, /움직이는 그림의 첫 장면/);
  const again = join(base, 'again.html'); await cli('bundle', full, '--out', again); assert.equal(await readFile(again, 'utf8'), html, '같은 결과면 같은 묶음');
});

test('묶음: --motion을 주면 고른 안의 움직이는 미리보기만 넣는다', async () => {
  const file = join(base, 'motion.html'), r = await cli('bundle', full, '--out', file, '--motion', '--candidate', '2'); assert.equal(r.code, EXIT.OK);
  const html = await readFile(file, 'utf8'), of = async (n: number): Promise<boolean> => html.includes((await readFile(join(full, 'candidates', String(n), 'preview.webp'))).toString('base64'));
  assert.deepEqual([await of(1), await of(2), await of(3)], [false, true, false]); assert.match(html, /2안을 조립한 모습/);
});

test('망가뜨린 입력: 보고서가 가리키는 이음매 그림이 없으면 묶지 않고, 빠진 파일의 이름을 말한다', async () => {
  const d = await copy(full, 'noseams'); await rm(join(d, 'candidates', '1', 'seams.webp'));
  const r = await cli('bundle', d); assert.equal(r.code, EXIT.ERROR); assert.deepEqual(r.out.missing, ['candidates/1/seams.webp']); assert.match(r.out.error!, /candidates\/1\/seams\.webp/); assert.equal(await exists(join(d, 'bundle.html')), false);
  // 비어 있는 파일(복사하다 끊긴 것)도 없는 것이고, 깨진 그림도 묶지 않는다.
  await writeFile(join(d, 'candidates', '1', 'seams.webp'), ''); assert.deepEqual((await cli('bundle', d)).out.missing, ['candidates/1/seams.webp']);
  await writeFile(join(d, 'candidates', '1', 'seams.webp'), 'not a picture'); const broken = await cli('bundle', d); assert.equal(broken.code, EXIT.ERROR); assert.match(broken.out.error!, /읽지 못해 묶지 않았어요: candidates\/1\/seams\.webp/); assert.equal(await exists(join(d, 'bundle.html')), false);
});

test('묶음: 보고서 글에만 적힌 그림이나 답할 질문의 그림이 없어도 묶지 않는다', async () => {
  const d = await copy(bare, 'nomd'); await writeFile(join(d, 'REPORT.md'), (await readFile(join(d, 'REPORT.md'), 'utf8')) + '\n![새 그림](debug/new.webp)\n');
  assert.deepEqual((await cli('bundle', d)).out.missing, ['debug/new.webp']);
  const q = await copy(bare, 'noq'); await rm(join(q, 'candidates', '1', 'poses.webp'));
  const r = await cli('bundle', q); assert.equal(r.code, EXIT.ERROR); assert.ok(r.out.missing!.includes('candidates/1/poses.webp'), JSON.stringify(r.out));
});

test('미리보기 없이 돌린 결과: 질문이 가리키는 그림은 있어야 하고, 보고서가 가리키지 않는 그림은 없어도 묶인다', async () => {
  // 전에는 "자리가 맞나요?" 질문이 가리키는 poses.webp를 그리지 않아, 없는 그림을 보고 답하라고 했다.
  const seen = bareSeen, qs = (JSON.parse(await readFile(join(seen, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; show: string }> }).questions;
  assert.ok(qs.some(q => q.show === 'candidates/1/poses.webp'), '이 인형은 뒷머리 자리를 묻는다'); for (const q of qs) assert.ok(await exists(join(seen, q.show)), `${q.id}: ${q.show}`);
  assert.equal(await exists(join(seen, 'candidates', '1', 'bends.webp')), false); assert.equal(await exists(join(seen, 'compare.webp')), false);
  for (const d of [seen, bare]) assert.equal((await cli('bundle', d)).code, EXIT.OK);
  const m = await cli('bundle', bare, '--motion'); assert.equal(m.code, EXIT.ERROR); assert.match(m.out.error!, /--no-preview로 돌렸어요/);
});

test('묶음: 리깅하지 않고 멈춘 결과도 까닭과 기준 그림이 든 묶음이 된다', async () => {
  const r = await cli('bundle', blocked); assert.equal(r.code, EXIT.OK); const html = await readFile(join(blocked, 'bundle.html'), 'utf8');
  assert.match(html, /리깅하지 않음/); assert.match(html, /팔꿈치 방향/); assert.doesNotMatch(html, /조립한 모습</); assert.match(html, /수정 요청서: /);
});

test('묶음: 방향이나 소품에 답이 필요해 멈춘 결과도 묶이고, 질문은 아직 없는 조립 그림을 가리키지 않는다', async () => {
  // 방향에 답하지 않은 인형은 뒷머리 자리도 함께 묻는데, 아직 조립한 그림이 없다.
  const sheet = join(base, 'in', 'bare_parts.png'), ref = join(base, 'in', 'bare_ref.png'), d = join(base, 'out', 'asking');
  assert.equal((await cli('run', sheet, '--ref', ref, '--out', d, '--no-vision', '--no-preview', '--body', 'teen', '--hand-kind', 'bare')).code, EXIT.NEEDS_INPUT);
  for (const q of (JSON.parse(await readFile(join(d, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; show: string }> }).questions) assert.ok(await exists(join(d, q.show)), `${q.id}: ${q.show}`);
  assert.equal((await cli('bundle', d)).code, EXIT.OK);
  assert.deepEqual(beforeRig([{ show: 'candidates/1/poses.webp' }, { show: 'debug/hands.webp' }] as Question[]).map(q => q.show), ['debug/reference.webp', 'debug/hands.webp']);
});

test('묶음: 모르겠다(unsure)고 답한 질문도 답할 것에 남는다', async () => {
  const d = await copy(bareSeen, 'unsure'), f = join(d, 'questions.json'), q = JSON.parse(await readFile(f, 'utf8')) as { questions: Question[] };
  await writeFile(f, JSON.stringify({ questions: q.questions.map(x => (x.id.startsWith('view_') ? { ...x, answered: true, answer: 'unsure' } : { ...x, answered: true, answer: 'ok' })) }));
  await cli('bundle', d); const html = await readFile(join(d, 'bundle.html'), 'utf8'); assert.match(html, /보고 답할 것 1건/); assert.match(html, /<code>view_[0-9a-z]{8}<\/code>/);
});

test('묶음: 결과 폴더 밖을 가리키는 보고서, 결과가 아닌 폴더, 없는 안, 모르는 옵션은 받지 않는다', async () => {
  const d = await copy(bare, 'outside'), file = join(d, 'report.json'), rep = JSON.parse(await readFile(file, 'utf8')) as RunReport;
  await writeFile(file, JSON.stringify({ ...rep, show: ['../../in/full_ref.png'] })); const r = await cli('bundle', d); assert.equal(r.code, EXIT.ERROR); assert.match(r.out.error!, /결과 폴더 밖/);
  for (const [argv, why] of [[['bundle', join(base, 'in')], /run의 결과 폴더가 아니에요/], [['bundle', join(base, 'nowhere')], /결과 폴더가 없어요/], [['bundle', bare, '--candidate', '9'], /9안이 없어요/], [['bundle', bare, '--motoin'], /혹시 --motion/], [['bundle', bare, full], /하나만/], [['bundle'], /결과 폴더를 주세요/], [['overview'], /주세요/], [['overview', join(base, 'nowhere')], /폴더가 없어요/]] as Array<[string[], RegExp]>) {
    const x = await cli(...argv); assert.equal(x.code, EXIT.ERROR, argv.join(' ')); assert.match(x.out.error!, why);
  }
});

test('한눈에 보기: 막힌 캐릭터와 결과가 없는 캐릭터도 빠지지 않고 한 장에 칸을 차지한다', async () => {
  const all = join(base, 'roster'); await mkdir(all, { recursive: true });
  await cp(bare, join(all, 'a_ok'), { recursive: true }); await cp(blocked, join(all, 'b_blocked'), { recursive: true });
  await mkdir(join(all, 'c_crashed', 'parts'), { recursive: true }); await mkdir(join(all, 'd_empty')); await mkdir(join(all, 'e_game', 'game'), { recursive: true });
  await mkdir(join(all, 'f_asked')); await writeFile(join(all, 'f_asked', 'questions.json'), '{"questions":[]}');
  const r = await cli('overview', all); assert.equal(r.code, EXIT.OK); assert.equal(r.out.out, join(all, 'overview.webp'));
  assert.deepEqual(r.out.characters!.map(c => [c.n, c.status]), [[1, 'review'], [2, 'blocked'], [3, 'no_result'], [4, 'no_result'], [5, 'needs_input']]); assert.equal(r.out.count, 5); assert.equal(r.out.not_rigged, 4);
  assert.match(r.out.characters![1].why!, /팔/); assert.deepEqual(r.out.skipped, [join(all, 'e_game')]);
  const info = await imageInfo(r.out.out!), cols = overviewColumns(5); assert.equal(info.width, cols * (TILE.w + 6) + 6); assert.equal(info.height, Math.ceil(5 / cols) * (TILE.h + 6) + 6);
  // 1번 칸의 왼쪽에는 조립한 인형이, 오른쪽에는 기준 그림이 그려져 있다 (단색이 아니다).
  const im = await readRaster(r.out.out!), busy = (x0: number): number => { let n = 0; for (let y = 40; y < 280; y += 3) for (let x = x0; x < x0 + 130; x += 3) { const i = (y * im.w + x) * 4; if (Math.abs(im.data[i] - 60) + Math.abs(im.data[i + 1] - 64) + Math.abs(im.data[i + 2] - 84) > 60) n++; } return n; };
  assert.ok(busy(14) > 200 && busy(166) > 200, `${busy(14)}, ${busy(166)}`);
});

test('한눈에 보기: 보고서가 가리키는 그림이나 파츠 그림이 없는 결과가 있으면 종료 코드 1로 끝내고, 어느 폴더의 무엇인지 말한다', async () => {
  const d = await copy(full, 'noposes'), p = await copy(bare, 'noparts'); await rm(join(d, 'candidates', '2', 'poses.webp')); await rm(join(p, 'parts', 'torso.png'));
  const file = join(base, 'broken.webp'), r = await cli('overview', bare, d, p, '--out', file); assert.equal(r.code, EXIT.ERROR); assert.equal(r.out.status, 'error'); assert.match(r.out.error!, /noposes \(candidates\/2\/poses\.webp\)/); assert.match(r.out.error!, /noparts/);
  assert.deepEqual(r.out.characters!.map(c => !!c.missing), [false, true, true]); assert.ok(await exists(file), '그림은 남겨서 나머지를 볼 수 있게 한다');
});

test('한눈에 보기: 보고서가 깨진 캐릭터가 하나 있어도 나머지를 그리고, 그 칸에 읽지 못했다고 적는다', async () => {
  const d = await copy(bare, 'torn'); await writeFile(join(d, 'report.json'), '{"tool":"mad');
  const r = await cli('overview', bare, d, '--out', join(base, 'torn.webp')); assert.equal(r.code, EXIT.ERROR); assert.deepEqual(r.out.characters!.map(c => c.status), ['review', 'unreadable']); assert.ok(await exists(join(base, 'torn.webp')));
});

test('한눈에 보기: 오류, 답할 것, 재지 못한 것을 보고서와 같은 수로 세고, 알림과 이미 답한 것은 세지 않는다', async () => {
  const l = (x: object): RunReport['candidates'][number]['checks'][number] => ({ id: '다4', label: '', grade: 'error', pass: false, text: '', ...x });
  assert.deepEqual(countLines([l({}), l({ grade: 'warn', look: { id: 'a', state: 'open' } }), l({ grade: 'ask', look: { id: 'b', state: 'rejected' } }), l({ grade: 'warn', look: { id: 'c', state: 'cleared' } }), l({ grade: 'info' }), l({ pass: true }), l({ unjudged: '못 잼' }), l({ id: '마3', allowed: '일부러' })]), { errors: 2, open: 1, unjudged: 1 });
  assert.equal(countLines([l({ allowed: '일부러' })]).errors, 1, '봐줄 수 없는 번호에 달린 까닭은 판정처럼 오류로 센다');
  const rep = JSON.parse(await readFile(join(bare, 'report.json'), 'utf8')) as RunReport, r = await cli('overview', bare, '--out', join(base, 'one.webp')), c = countLines(rep.candidates[0].checks);
  assert.ok(c.open > 0); assert.deepEqual({ errors: r.out.characters![0].errors, open: r.out.characters![0].open, unjudged: r.out.characters![0].unjudged }, c);
  const md = await readFile(join(bare, 'REPORT.md'), 'utf8'); assert.match(md, new RegExp(`오류 ${c.errors}건, 보고 답할 것 ${c.open}건.*판정 못 한 것 ${c.unjudged}건`));
});

test('한눈에 보기: WebP 한 장에 담을 수 없을 만큼 많으면 잘라 내지 않고 나눠 달라고 한다', () => {
  const t = overviewTile({ title: '1 A', state: 'PASS', tone: 'pass', rig: null, reason: ['X'], reference: null, counts: '' }); assert.deepEqual([t.w, t.h], [TILE.w, TILE.h]);
  assert.ok(overviewSheet(Array.from({ length: 47 }, () => t)).w <= WEBP_MAX); assert.equal(overviewColumns(1), 1);
  const small = newRaster(1, 1); assert.throws(() => overviewSheet(Array.from({ length: 5000 }, () => small)), /너무 많아요/);
});

test('보고서를 HTML로: 표, 목록, 그림, 코드를 바꾸고, 글에 든 태그는 글자로 남긴다', () => {
  const html = markdownHtml('# 제목\n\n**굵게** `a<b` <script>x</script>\n\n| 가 | 나 |\n|---|---|\n| 1 | `p.webp` |\n\n- 하나\n- 둘\n\n![그림](p.webp)\n', { picture: (p, a) => `[${p}/${a}]`, anchor: p => (p === 'p.webp' ? 'pic-1' : undefined) });
  assert.match(html, /<h1>제목<\/h1>/); assert.match(html, /<strong>굵게<\/strong> <code>a&lt;b<\/code> &lt;script&gt;x&lt;\/script&gt;/); assert.match(html, /<th>가<\/th><th>나<\/th>/); assert.match(html, /<td>1<\/td><td><a href="#pic-1"><code>p\.webp<\/code><\/a><\/td>/); assert.match(html, /<ul><li>하나<\/li><li>둘<\/li><\/ul>/); assert.match(html, /\[p\.webp\/그림\]/);
});
