// 검수 도구(npm run review, npm run compare). 검사마다 틀린 변경은 잡고 맞는 변경은 지나가는지, 임시 git 저장소를 만들어 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { compareRows, pictureDiff } from '../tools/compare.js';
import { git } from '../tools/git.js';
import { ranges, review, split, toMarkdown, type Finding, type Review } from '../tools/review.js';
import { smoke, type SmokeRow } from '../src/cli/smoke.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
type Files = Record<string, string | Buffer | null>;
const BASE: Files = {
  'package.json': JSON.stringify({ name: 'x', type: 'module', private: true }),
  '.gitignore': 'node_modules/\ndist/\nout/\n',
  'README.md': '# x\n\n`--ref`는 기준 그림이에요.\n',
  'src/cli/main.ts': `import { grade } from '../core/grade.js';\nconst OPTIONS = { run: ['ref'] };\nlet old = 1;\nconsole.log(OPTIONS, old, grade(Number(process.argv[2])));\n`,
  'src/core/grade.ts': `/** 점수가 넉넉한가. */\nexport function grade(score: number): boolean {\n  return score > 10;\n}\n`,
  'tests/grade.test.ts': `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { grade } from '../src/core/grade.js';\n\ntest('큰 점수는 통과한다', () => {\n  assert.equal(grade(50), true);\n});\n\ntest('0점은 떨어진다', () => {\n  assert.equal(grade(0), false);\n});\n`,
};
const put = async (dir: string, files: Files): Promise<void> => { for (const [path, text] of Object.entries(files)) { const at = join(dir, path); if (text === null) { await rm(at); continue; } await mkdir(dirname(at), { recursive: true }); await writeFile(at, text); } };
const commit = async (dir: string, message: string): Promise<void> => { await git(dir, 'add', '-A'); await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@users.noreply.github.com', 'commit', '-qm', message); };

/** BASE를 main에 두고, change를 얹은 가지를 만든다. */
async function repo(change: Files, message = '고침'): Promise<string> {
  const dir = join(await mkdtemp(join(tmpdir(), 'madirig-review-')), 'r'); await mkdir(dir);
  await git(dir, 'init', '-q', '-b', 'main'); await git(dir, 'config', 'core.autocrlf', 'false');
  await put(dir, BASE); for (const f of ['tsconfig.json', 'eslint.config.mjs', 'knip.json']) await copyFile(join(ROOT, f), join(dir, f));
  await symlink(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
  // 이어 둔 node_modules는 폴더가 아니라 링크라 .gitignore의 `node_modules/`에 걸리지 않는다.
  await writeFile(join(dir, '.git', 'info', 'exclude'), 'node_modules\n');
  await commit(dir, '처음'); await git(dir, 'checkout', '-qb', 'work'); await put(dir, change); await commit(dir, message);
  return dir;
}
const run = async (only: string[], change: Files, message?: string): Promise<Review> => review(await repo(change, message), 'main', { only });
const said = (all: Finding[]): string[] => all.map(f => `${f.check} ${f.where} ${f.text}`);
const base = (path: string): string => BASE[path] as string;
const swap = (path: string, from: string, to: string): Files => { assert.ok(base(path).includes(from)); return { [path]: base(path).replace(from, to) }; };

test('검수 도구: 타입 오류와 돌리지 못한 검사는 막고, 흔한 실수와 안 쓰는 코드는 이번에 생긴 것만 알린다', async () => {
  const bad = await run(['types', 'lint', 'against'], {
    'src/core/grade.ts': `${base('src/core/grade.ts')}export const spare = 3;\nexport interface Used { x: number }\nexport const show = (u: Used): void => console.log(u.x);\nconst late = async (): Promise<void> => {};\nlate();\n`,
    ...swap('src/cli/main.ts', 'process.argv[2])', "process.argv[2], 'x')"), ...swap('tests/grade.test.ts', 'grade(50)', 'grade(51)'),
  });
  assert.equal(bad.code, 2);
  assert.ok(said(bad.block).some(s => /^타입 오류 src\/cli\/main\.ts:4 TS\d+/.test(s)), said(bad.block).join('\n'));
  const notes = said(bad.note);
  assert.ok(notes.some(s => /^흔한 실수 src\/core\/grade\.ts:9 .*no-floating-promises/.test(s)), notes.join('\n'));
  assert.ok(notes.some(s => /^안 쓰는 코드 src\/core\/grade\.ts:5 .*spare/.test(s)), notes.join('\n'));
  assert.ok(!notes.some(s => s.includes('main.ts:3') || s.includes('Used')), '전부터 있던 let old와, 같은 파일의 export가 쓰는 타입은 알리지 않는다');

  const good = await run(['types', 'lint', 'against'], { ...swap('src/core/grade.ts', '> 10', '> 20'), ...swap('tests/grade.test.ts', 'grade(0)', 'grade(15)') });
  assert.deepEqual([good.code, said(good.block), said(good.note)], [0, [], []]);

  const dir = await repo({ 'src/a.ts': 'export {};\n' }); await rm(join(dir, 'tsconfig.json')); await commit(dir, '설정 없음');
  const broken = await review(dir, 'main', { only: ['types'] }); assert.equal(broken.code, 2); assert.equal(broken.block[0].check, '돌리지 못한 검사');
  await writeFile(join(dir, 'README.md'), '아직'); await assert.rejects(review(dir, 'main'), /먼저 커밋/);
});

test('검수 도구: 고치기 전에도 모두 통과하는 테스트는 고침을 증명하지 못해 막고, 떨어지는 테스트가 있으면 지나간다', async () => {
  const fix = swap('src/core/grade.ts', '> 10', '> 20'), before = (r: Review): string[] => r.proof.map(p => `${p.name}: ${p.before}`);
  const good = await run(['against'], { ...fix, ...swap('tests/grade.test.ts', 'grade(0)', 'grade(15)') });
  assert.deepEqual([good.code, before(good)], [0, ['0점은 떨어진다: fails']], said(good.block).join());

  const weak = await run(['against'], { ...fix, ...swap('tests/grade.test.ts', 'grade(0)', 'grade(1)') });
  assert.deepEqual([weak.code, before(weak)], [2, ['0점은 떨어진다: passes']]); assert.match(said(weak.block)[0], /고치기 전 코드에서도 모두 통과/);

  const idle = await run(['against'], { ...fix, 'tests/grade.test.ts': `${base('tests/grade.test.ts')}export const extra = 1;\n` });
  assert.equal(idle.code, 2); assert.match(said(idle.block)[0], /test\(\)가 하나도 없어요/);
});

test('검수 도구: 새로 생긴 이름이나 파일을 부르는 테스트는 돌 수 없었다고 적고, 같은 파일의 다른 테스트는 따로 본다', async () => {
  const more = { 'src/core/grade.ts': `${base('src/core/grade.ts').replace('> 10', '> 20')}export const best = (all: number[]): number => Math.max(...all);\n` };
  const file = swap('tests/grade.test.ts', 'grade(0)', 'grade(15)')['tests/grade.test.ts'] as string;
  const r = await run(['against'], {
    ...more, 'tests/grade.test.ts': file.replace('{ grade }', '{ best, grade }') + "\ntest('가장 큰 점수', () => { assert.equal(best([1, 3]), 3); });\n",
    'src/core/fresh.ts': 'export const fresh = (): number => 7;\n', 'tests/fresh.test.ts': "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { fresh } from '../src/core/fresh.js';\ntest('새 파일', () => { assert.equal(fresh(), 7); });\n",
  });
  assert.deepEqual(Object.fromEntries(r.proof.map(p => [p.name, p.before])), { '0점은 떨어진다': 'fails', '가장 큰 점수': 'cannot_load', '새 파일': 'cannot_load' });
  assert.equal(r.code, 0, said(r.block).join());
  const only = await run(['against'], { 'src/core/fresh.ts': 'export const fresh = (): number => 7;\n', 'tests/fresh.test.ts': "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { fresh } from '../src/core/fresh.js';\ntest('새 파일', () => { assert.equal(fresh(), 7); });\n" });
  assert.equal(only.code, 0); assert.match(toMarkdown(only, 'main'), /고치기 전에 떨어진 테스트가 하나도 없어요/); assert.doesNotMatch(toMarkdown(r, 'main'), /떨어진 테스트가 하나도 없어요/);
});

test('검수 도구: 동작을 바꾸고 테스트를 안 바꾸면 막고, 주석과 타입만 바꾸면 지나간다', async () => {
  const fix = swap('src/core/grade.ts', '> 10', '> 20');
  const bad = await run(['untested'], fix); assert.equal(bad.code, 2); assert.equal(bad.block[0].where, 'src/core/grade.ts');
  const sly = await run(['untested'], { ...fix, 'tests/grade.test.ts': `// 주석만\n${base('tests/grade.test.ts')}` }); assert.equal(sly.code, 2, '테스트에 주석만 더한 것은 테스트를 바꾼 것이 아니다');
  assert.equal((await run(['untested'], { ...fix, ...swap('tests/grade.test.ts', 'grade(0)', 'grade(15)') })).code, 0);
  assert.equal((await run(['untested', 'against'], { 'src/core/grade.ts': `// 설명\ntype Score = number;\n${base('src/core/grade.ts').replace('score: number', 'score: Score')}` })).code, 0);
});

test('검수 도구: 새로 넣은 skip, only, todo는 막고, 없어진 테스트 이름은 알린다. 글 안에 든 같은 글자에는 속지 않는다', async () => {
  const path = 'tests/grade.test.ts';
  for (const [from, to] of [["test('0점", "test.skip('0점"], ["test('0점", "test.only('0점"], ["다', () => {\n  assert.equal(grade(0)", "다', { todo: true }, () => {\n  assert.equal(grade(0)"]]) {
    const r = await run(['skipped'], swap(path, from, to)); assert.equal(r.code, 2, to); assert.deepEqual(r.block.map(f => f.where), [`${path}:9`]); assert.deepEqual(r.note, []);
  }
  const gone = await run(['skipped'], swap(path, '0점은 떨어진다', '15점은 떨어진다')); assert.equal(gone.code, 0); assert.match(said(gone.note)[0], /없어진 테스트 .*"0점은 떨어진다"/);
  const fine = await run(['skipped'], { [path]: `${base(path)}\ntest('글', { skip: false }, () => { assert.ok("test.skip('x')"); });\n` }); assert.deepEqual([fine.code, fine.note], [0, []]);
});

test('검수 도구: 그림, 이메일 주소, 내 컴퓨터의 경로는 더한 줄과 커밋 글 어디에 있어도 막는다', async () => {
  // 이 파일도 검수를 받으니, 틀린 예를 그대로 적지 않고 이어 붙여 만든다.
  const mail = ['kim', 'example.com'].join('@'), home = ['', 'home', 'kim', 'x'].join('/'), png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).png().toBuffer();
  const bad = await run(['personal'], { 'docs/a.md': `${mail}\n${home}\n`, 'docs/a.png': png, 'src/data.bin': Buffer.from([0, 1, 2, 0]) }, `고침\n\n${mail}이 말함`);
  assert.equal(bad.code, 2); assert.deepEqual(bad.block.map(f => f.where.replace(/ \w+$/, '')).sort(), ['docs/a.md:1', 'docs/a.md:2', 'docs/a.png', 'src/data.bin', '커밋']);
  const good = await run(['personal'], { 'docs/a.md': '++ b/x 1+me@users.noreply.github.com\n-- a\nsharp@0.35.6 src/home/x https://a.b/home/c\n' }, '고침\n\nCo-Authored-By: C <noreply@anthropic.com>'); assert.deepEqual(said(good.block), []);
  assert.equal((await run(['personal'], { 'docs/a.md': ['', 'mnt', 'files'].join('/') })).code, 2);
});

test('검수 도구: 출처 없는 새 기준값만 알리고, 출처나 임시라고 적은 것, 옮긴 것, 세는 수는 알리지 않는다', async () => {
  const grade = (body: string): Files => ({ 'src/core/grade.ts': `${base('src/core/grade.ts')}\n\n\n${body}\n` });
  for (const body of ['export const a = (x: number): boolean => x >= 0.62;', 'export const LIMIT = 0.62;', 'export const TABLE = { arm: { value: 22 } } as const;']) {
    const r = await run(['limits'], grade(body)); assert.equal(r.code, 0); assert.equal(r.note.length, 1, body); assert.match(said(r.note)[0], /0\.62|22/);
  }
  const fine = ['// 임시: 여섯 장을 재어 정함\nexport const LIMIT = 0.62;', "export const TABLE = { arm: { value: 22, source: '교과서' } } as const;", 'export const a = (x: number[]): boolean => x.length > 1;', 'export function a(): void { for (let i = 0; i < 3; i++) console.log(i); }'];
  for (const body of fine) assert.deepEqual(said((await run(['limits'], grade(body))).note), [], body);
  assert.deepEqual((await run(['limits'], { 'src/core/grade.ts': 'export function grade(score: number): boolean {\n  if (!(score <= 10)) return true;\n  return false;\n}\n' })).note, []);
});

test('검수 도구: 설명서에 없는 새 옵션은 알리고, 새 문제 코드는 AI가 볼 것에 적는다', async () => {
  const code = { ...swap('src/cli/main.ts', "['ref']", "['ref', 'deep']"), 'src/core/problems.ts': 'export const PROBLEMS = {\n  NEW_CODE: { title: 1 },\n};\n' };
  const bad = await run(['documented'], code); assert.match(said(bad.note).join(), /--deep/); assert.equal(bad.note.length, 1); assert.deepEqual(bad.codes, ['NEW_CODE']); assert.match(toMarkdown(bad, 'main'), /새 문제 코드.*NEW_CODE/);
  const good = await run(['documented'], { ...code, 'docs/more.md': '`--deep`은 깊이 봐요. NEW_CODE는 새 코드예요.\n' }); assert.deepEqual([good.note, good.codes], [[], []]);
  assert.equal((await run(['documented'], { ...code, 'docs/more.md': '--deeper\n' })).note.length, 1, '더 긴 이름은 그 옵션의 설명이 아니다');
});

test('검수 도구: 바뀐 줄 가운데 테스트가 지나가지 않은 줄만 알리고, 오래된 결과로는 재지 않는다', async () => {
  const dir = await repo({ 'src/core/grade.ts': 'interface Extra { x: number }\nexport function grade(score: number, e?: Extra): boolean {\n  if (e) {\n    return e.x > 1;\n  }\n  return score > 10;\n}\n' }), lcov = join(dir, 'out', 'lcov.info'); await mkdir(dirname(lcov));
  const see = async (hits: number[]): Promise<Review> => { await writeFile(lcov, `SF:src/core/grade.ts\n${hits.map((n, i) => `DA:${i + 1},${n}`).join('\n')}\nend_of_record\n`); return review(dir, 'main', { lcov }); };
  const miss = await see([0, 5, 5, 0, 0, 5, 5]); assert.equal(miss.code, 0); assert.deepEqual(miss.note.map(f => f.where), ['src/core/grade.ts:4'], '타입 줄과 괄호 줄은 세지 않는다');
  assert.deepEqual((await see([0, 5, 5, 1, 0, 5, 5])).note, []);
  await utimes(lcov, 1, 1); const stale = await review(dir, 'main', { lcov }); assert.equal(stale.code, 2); assert.match(said(stale.block)[0], /마지막 커밋보다 먼저/);
  assert.equal(ranges([5, 1, 2, 3, 9]), '1-3, 5, 9');
});

test('검수 도구: 결과 글은 막음, 알림, AI가 볼 것을 나누고, 400줄을 넘을 때만 묶음으로 나눠 맡기라고 한다', async () => {
  const long = (n: number): Files => ({ 'src/core/long.ts': Array.from({ length: n }, (_, i) => `export const a${i} = '안내 ${i}';`).join('\n') + '\n', 'tests/x.test.ts': "import { a0 } from '../src/core/long.js';\nconsole.log(a0);\n" });
  const r = await run(['skipped'], long(401)), text = toMarkdown(r, 'main');
  assert.ok(text.indexOf('## 막음') < text.indexOf('## 알림') && text.indexOf('## 알림') < text.indexOf('## AI가 볼 것'));
  assert.match(text, /나눠 맡기세요/); assert.match(text, /`src\/core\/long\.ts:1-401`/);
  assert.deepEqual(split(r.diff.files, r.calls).map(g => [g.name, g.files.map(f => f.path)]), [['src/core', ['src/core/long.ts', 'tests/x.test.ts']]]);
  assert.doesNotMatch(toMarkdown(await run(['skipped'], long(100)), 'main'), /나눠 맡기세요/);
});

test('앞뒤 비교: 판정이나 파츠 그림이 달라진 캐릭터만 알리고, 달라진 그림을 나란히 남긴다', async () => {
  const at = await mkdtemp(join(tmpdir(), 'madirig-compare-')), out = join(at, 'out'); await mkdir(out);
  const draw = async (side: string, name: string, part: string, color: string, width = 8): Promise<void> => { const d = join(at, side, name, 'parts'); await mkdir(d, { recursive: true }); await sharp({ create: { width, height: 8, channels: 4, background: color } }).png().toFile(join(d, part)); };
  const row = (side: string, name: string, more: Partial<SmokeRow> = {}): SmokeRow => ({ name, code: 5, status: 'review', codes: [], unseen: 1, seconds: 1, out: join(at, side, name), ...more });
  for (const s of ['a', 'b']) { await draw(s, 'same', 'head.png', '#ff0000'); await draw(s, 'verdict', 'head.png', '#ff0000'); }
  await draw('a', 'color', 'head.png', '#ff0000'); await draw('b', 'color', 'head.png', '#fe0000'); await draw('a', 'color', 'arm.png', '#00ff00', 8); await draw('b', 'color', 'arm.png', '#00ff00', 9); await draw('a', 'color', 'leg.png', '#0000ff');
  await draw('a', 'same', 'clear.png', '#ff000000'); await draw('b', 'same', 'clear.png', '#00ff0000');
  const names = ['same', 'verdict', 'color'], a = names.map(n => row('a', n)), b = names.map(n => row('b', n, n === 'verdict' ? { status: 'blocked', codes: ['arm_R:ARM_BENT_BACKWARD'] } : { seconds: 9 }));
  const r = await compareRows(a, b, out);
  assert.equal(r.code, 2); assert.deepEqual(r.status, [{ name: 'verdict', before: 'review', after: 'blocked arm_R:ARM_BENT_BACKWARD' }]);
  assert.deepEqual(r.parts.map(p => [p.name, p.changes.map(c => c.part)]), [['color', ['arm.png', 'head.png', 'leg.png']]]); assert.match(r.parts[0].changes[0].how, /크기 8x8 → 9x8/); assert.match(r.parts[0].changes[1].how, /64개 \(100\.00%\)/); assert.equal(r.parts[0].changes[2].how, '없어짐');
  assert.deepEqual((await readdir(join(out, 'diff', 'color'))).sort(), ['arm.png', 'head.png']); assert.equal((await sharp(join(out, 'diff', 'color', 'head.png')).metadata()).width, 784);
  assert.equal((await compareRows([a[0]], [b[0]], out)).code, 0); assert.equal(await pictureDiff(join(at, 'a/same/parts/head.png'), join(at, 'b/same/parts/head.png'), join(out, 'x.png')), null);
  assert.equal((await compareRows([row('a', 'same', { status: 'crashed' })], [row('b', 'same', { status: 'crashed' })], out)).code, 2, '앞에서도 멎던 캐릭터라도 멎으면 알린다');
  assert.equal((JSON.parse(await readFile(join(out, 'compare.json'), 'utf8')) as { crashed: string[] }).crashed[0], 'same');
});

test('앞뒤 비교: 실제 그림 점검은 시킨 저장소 폴더의 madirig로 돈다', async () => {
  const at = await mkdtemp(join(tmpdir(), 'madirig-compare-root-')), dir = join(at, 'in'), root = join(at, 'old');
  await put(at, { 'in/a_parts.png': '', 'in/a_ref.png': '', 'old/bin/madirig.js': "const o = process.argv[process.argv.indexOf('--out') + 1]; require('node:fs').writeFileSync(o + '/report.json', '{}'); console.log(JSON.stringify({ status: 'from_old' }));\n" });
  assert.equal((await smoke({ dir, root, out: join(at, 'out') })).rows[0].status, 'from_old');
});
