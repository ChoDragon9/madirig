// 검수 도구(npm run review, npm run compare). 검사마다 틀린 변경은 잡고 맞는 변경은 지나가는지, 임시 git 저장소를 만들어 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { changes, compareRows, pictureDiff, rigDiff, type Compared } from '../tools/compare.js';
import { behaviour, readAsserts, readLimits, readTests } from '../tools/code.js';
import { faults, readMessages } from '../tools/messages.js';
import { instrument, lineHits } from '../tools/cover.js';
import { ciBase, exec, git, tool } from '../tools/git.js';
import { forAi, ranges, review, toMarkdown, type Finding, type Review } from '../tools/review.js';
import { hide } from './helpers/hidden.js';
import { smoke, type SmokeRow } from '../src/cli/smoke.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
type Files = Record<string, string | Buffer | null>;
const BASE: Files = {
  'package.json': JSON.stringify({ name: 'x', type: 'module', private: true }),
  '.gitignore': 'node_modules/\ndist/\nout/\n',
  'README.md': '# x\n\n`--ref`는 기준 그림이에요.\n',
  'src/cli/main.ts': `import { grade } from '../core/grade.js';\nconst OPTIONS = { run: ['ref'] };\nlet old = 1;\nconsole.log(OPTIONS, old, grade(Number(process.argv[2])));\n`,
  // 진짜 madirig 대신, 받은 그림의 크기와 grade.ts의 판정만 내는 가짜 도구.
  'bin/madirig.js': "import { mkdirSync, statSync, writeFileSync } from 'node:fs';\nimport { grade } from '../dist/src/core/grade.js';\nconst a = process.argv, out = a[a.indexOf('--out') + 1]; mkdirSync(out, { recursive: true }); writeFileSync(out + '/report.json', '{}');\nconsole.log(JSON.stringify({ status: grade(15) ? 'pass' : 'review', problems: [String(statSync(a[3]).size)] }));\n",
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
  for (const body of ['export const a = (x: number): object => ({ pass: x >= 0.62 });', 'export const LIMIT = 0.62;', 'export const TABLE = { arm: { value: 22 } } as const;']) {
    const r = await run(['limits'], grade(body)); assert.equal(r.code, 0); assert.equal(r.note.length, 1, body); assert.match(said(r.note)[0], /0\.62|22/);
  }
  const fine = ['export const spin = (x: number): object => ({ pass: x > 180 || x < 1e-9 });', 'export const step = (x: number): number => x > 0.62 ? 1 : 0;', '// 임시: 여섯 장을 재어 정함\nexport const LIMIT = 0.62;', "export const TABLE = { arm: { value: 22, source: '교과서' } } as const;", 'export const a = (x: number[]): boolean => x.length > 1;', 'export function a(): void { for (let i = 0; i < 3; i++) console.log(i); }'];
  for (const body of fine) assert.deepEqual(said((await run(['limits'], grade(body))).note), [], body);
  assert.deepEqual((await run(['limits'], { 'src/core/grade.ts': 'export function grade(score: number): boolean {\n  if (!(score <= 10)) return true;\n  return false;\n}\n' })).note, []);
});

test('검수 도구: 설명서에 없는 새 옵션은 알리고, 배열의 함수를 옵션으로 읽지 않는다', async () => {
  const code = swap('src/cli/main.ts', "['ref']", "['ref', 'deep']");
  const bad = await run(['documented'], code); assert.match(said(bad.note).join(), /--deep/); assert.equal(bad.note.length, 1);
  assert.deepEqual((await run(['documented'], { ...code, 'docs/more.md': '`--deep`은 깊이 봐요.\n' })).note, []);
  assert.equal((await run(['documented'], { ...code, 'docs/more.md': '--deeper\n' })).note.length, 1, '더 긴 이름은 그 옵션의 설명이 아니다');
  assert.deepEqual((await run(['documented'], { 'src/cli/more.ts': "const options = ['a'];\nconsole.log(options.includes('a'), options.map(x => x));\n" })).note, []);
});

test('검수 도구: 바뀐 줄 가운데 테스트가 지나가지 않은 줄만 알리고, 오래된 결과로는 재지 않는다', async () => {
  const dir = await repo({ 'src/core/grade.ts': 'interface Extra { x: number }\nexport function grade(score: number, e?: Extra): boolean {\n  if (e) {\n    return e.x > 1;\n  }\n  return score > 10;\n}\n' }), lcov = join(dir, 'out', 'lcov.info'); await mkdir(dirname(lcov));
  const see = async (hits: number[]): Promise<Review> => { await writeFile(lcov, `SF:src/core/grade.ts\n${hits.map((n, i) => `DA:${i + 1},${n}`).join('\n')}\nend_of_record\n`); return review(dir, 'main', { lcov }); };
  const miss = await see([0, 5, 5, 0, 0, 5, 5]); assert.equal(miss.code, 0); assert.deepEqual(miss.note.map(f => f.where), ['src/core/grade.ts:4'], '타입 줄과 괄호 줄은 세지 않는다');
  assert.deepEqual((await see([0, 5, 5, 1, 0, 5, 5])).note, []);
  await utimes(lcov, 1, 1); const stale = await review(dir, 'main', { lcov }); assert.equal(stale.code, 2); assert.match(said(stale.block)[0], /마지막 커밋보다 먼저/);
  assert.equal(ranges([5, 1, 2, 3, 9]), '1-3, 5, 9');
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

/** 임시 폴더가 링크인 컴퓨터(macOS)처럼 만들고 돌린다. */
async function linkedTmp<T>(use: () => Promise<T>): Promise<T> {
  const at = await mkdtemp(join(tmpdir(), 'madirig-link-')), real = join(at, 'real'), link = join(at, 'link'); await mkdir(real); await symlink(real, link, 'junction');
  const old = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP }; Object.assign(process.env, { TMPDIR: link, TEMP: link, TMP: link });
  try { return await use(); } finally { for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}

test('검수 도구: 임시 폴더나 저장소가 링크를 거쳐도 고침 증명과 흔한 실수를 그대로 본다', async () => {
  await linkedTmp(async () => {
    const fix = swap('src/core/grade.ts', '> 10', '> 20');
    const weak = await run(['against'], { ...fix, ...swap('tests/grade.test.ts', 'grade(0)', 'grade(1)') });
    assert.deepEqual([weak.code, weak.proof.map(p => p.before)], [2, ['passes']], said(weak.block).join());
    const lint = await run(['lint'], { 'src/core/grade.ts': `${base('src/core/grade.ts')}const late = async (): Promise<void> => {};\nlate();\n` });
    assert.match(said(lint.note).join(), /no-floating-promises/);
  });
});

const head = "import { test, suite } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { grade } from '../src/core/grade.js';\n";
test('검수 도구: 돌리지 못한 테스트는 고침의 증명으로 치지 않고, suite와 여러 줄 이름과 이어 붙인 이름은 돌린다', async () => {
  const fix = swap('src/core/grade.ts', '> 10', '> 20'), at = (body: string): Files => ({ ...fix, 'tests/more.test.ts': `${head}${body}\n` });
  const hidden = await run(['against'], at("const NAME = '숨은 이름';\ntest(NAME, () => { assert.equal(grade(15), false); });"));
  assert.equal(hidden.code, 2); assert.match(said(hidden.block)[0], /돌리지 못해 증명이 안 돼요/); assert.match(said(hidden.note).join(), /돌리지 못한 테스트 .*글자로 적혀 있지 않아/);
  for (const [body, before] of [
    ["suite('묶음', () => { test('속', () => { assert.equal(grade(50), true); }); });", 'passes'],
    ["suite('묶음', () => { test('속', () => { assert.equal(grade(15), false); }); });", 'fails'],
    ["test(`두\n줄`, () => { assert.equal(grade(15), false); });", 'fails'],
    ["const n = 15;\ntest(`${n}\\n점 (한계)`, () => { assert.equal(grade(n), false); });", 'fails'],
    ["const n = 15;\ntest('값 ' + n, () => { assert.equal(grade(n), false); });", 'fails'],
  ]) {
    const r = await run(['against'], at(body));
    assert.deepEqual([r.proof.map(p => p.before), r.code], [[before], before === 'passes' ? 2 : 0], body);
  }
});

test('검수 도구: 뒤 커밋에서 지운 그림과 이메일 주소도 막고, 한글 이름의 경로, 열쇠, 전화번호, 글자로 넣은 그림도 막는다', async () => {
  const mail = ['kim', 'example.com'].join('@'), png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).png().toBuffer();
  const dir = await repo({ 'docs/a.md': `${mail}\n`, 'docs/a.png': png, 'docs/b.svg': '<svg/>\n' });
  await put(dir, { 'docs/a.md': '지움\n', 'docs/a.png': null, 'docs/b.svg': null }); await commit(dir, '지움');
  const r = await review(dir, 'main', { only: ['personal'] });
  assert.equal(r.code, 2); assert.deepEqual(r.block.map(f => f.where.replace(/^커밋 \w+ /, '과거 ')).sort(), ['과거 docs/a.md:1', '과거 docs/a.png', '과거 docs/b.svg']);
  assert.match(r.block[0].text, /이력에 남아요/);

  for (const bad of [['', 'home', '김철수', 'x'].join('/'), ['C:', 'Users', '김철수'].join('\\'), ['', 'root', 'work'].join('/'), ['ghp', 'a'.repeat(36)].join('_'), ['010', '1234', '5678'].join('-'), `data:image/png;base64,${'A'.repeat(60)}`])
    assert.equal((await run(['personal'], { 'docs/a.md': `${bad}\n` })).code, 2, bad);
  assert.equal((await run(['personal'], { [`docs/${mail}.md`]: '글\n' })).code, 2, '파일 이름에 든 주소');
  const fine = await run(['personal'], { 'docs/a.md': `git@github.com:a/b.git\n${['', 'home', '<이름>', 'x'].join('/')}\n${['', 'Users', '…'].join('/')}\n2026-12-26 10-20-30\n` });
  assert.deepEqual(said(fine.block), []);
});

test('검수 도구: GitHub의 main은 검수를 마지막으로 통과한 커밋부터 봐서, 막힌 뒤에 다른 것을 올려도 빠지지 않는다', async () => {
  const dir = await repo({ 'src/core/a.ts': 'export {};\n' }); await git(dir, 'checkout', '-q', 'main');
  const sha = async (): Promise<string> => (await git(dir, 'rev-parse', 'HEAD')).trim(), start = await sha();
  await put(dir, { 'src/core/b.ts': 'export {};\n' }); await commit(dir, '통과'); const green = await sha();
  await put(dir, { 'src/core/c.ts': 'export {};\n' }); await commit(dir, '막힘');
  await put(dir, { 'README.md': '# y\n' }); await commit(dir, '글');
  const o = { branch: 'main', start, passed: async (s: string): Promise<boolean> => s === green };
  assert.equal(await ciBase(dir, o), green);
  assert.equal(await ciBase(dir, { ...o, passed: async () => false }), start);
  assert.equal(await ciBase(dir, { ...o, passed: async () => true }), (await git(dir, 'rev-parse', 'HEAD~1')).trim(), '자기 자신의 결과는 보지 않는다');
  assert.equal(await ciBase(dir, { ...o, branch: 'work' }), 'origin/main'); assert.equal(await ciBase(dir, { ...o, prBase: 'next' }), 'origin/next');
  await assert.rejects(ciBase(dir, { ...o, start: '0'.repeat(40), passed: async () => false }));
  const flow = await readFile(join(ROOT, '.github', 'workflows', 'test.yml'), 'utf8'); assert.match(flow, /npm run review -- --ci/); assert.doesNotMatch(flow, /github\.event\.before/);
});

test('검수 도구: 실행기가 돌리지 않는 이름으로 옮긴 테스트는 막고, 견줄 차이가 없으면 돌리지 못했다고 한다', async () => {
  const moved = await run(['skipped'], { 'tests/grade.test.ts': null, 'tests/grade.ts': base('tests/grade.test.ts') });
  assert.equal(moved.code, 2); assert.deepEqual(moved.block.map(f => [f.check, f.where]), [['돌지 않게 된 테스트', 'tests/grade.ts']]); assert.equal(moved.note.length, 2);
  const dir = await repo({ 'src/core/a.ts': 'export {};\n' }); await git(dir, 'checkout', '-q', 'main');
  await assert.rejects(review(dir, 'main'), /견줄 차이가 없어요/);
});

test('검수 도구: 다른 모양으로 건너뛴 테스트도 새로 넣으면 막는다', async () => {
  const path = 'tests/grade.test.ts', more = (body: string): Files => ({ [path]: `${base(path)}${body}\n` });
  for (const body of [
    "test('a', ctx => { ctx.skip(); });",
    "import { test as T2 } from 'node:test';\nT2.skip('b', () => {});",
    "import { skip } from 'node:test';\nskip('b', () => {});",
    "suite.skip('b', () => {});",
    "test['skip']('b', () => {});",
    "const s = test.skip;",
    "const opts = { skip: true };\ntest('b', opts, () => {});",
    "const opts = { todo: '아직' };\ntest('b', { ...opts }, () => {});",
  ]) { const r = await run(['skipped'], more(body)); assert.equal(r.code, 2, body); assert.equal(r.block[0].check, '건너뛴 테스트'); }
  assert.deepEqual(said((await run(['skipped'], more("const data = { skip: 3 };\nconst opts = { skip: false };\ntest('b', opts, () => { assert.ok(data.skip); });"))).block), []);
});

test('검수 도구: 사람이 넘긴 테스트 검사는 까닭과 함께 알림으로 남고, 다른 막음은 넘길 수 없다', async () => {
  const fix = swap('src/core/grade.ts', '> 10', '> 20');
  const over = await run(['untested'], fix, '정리\n\n검수-넘김: 테스트 없는 변경: 사용자가 넘기라고 함');
  assert.equal(over.code, 0); assert.match(said(over.note)[0], /^넘긴 테스트 없는 변경 .*사용자가 넘기라고 함/);
  assert.equal((await run(['untested'], fix, '정리\n\n검수-넘김: 테스트 없는 변경:')).code, 2, '까닭이 없으면 넘기지 않는다');
  assert.equal((await run(['personal'], { 'docs/a.md': ['', 'mnt', 'files'].join('/') }, '글\n\n검수-넘김: 공개되면 안 되는 것: 그냥')).code, 2);
});

test('검수 도구: js와 mjs의 문법 오류를 막고, 검사를 끈 주석을 알리고, 데이터만 바뀐 것과 여러 줄 글 안의 공백도 본다', async () => {
  const bad = await run(['types'], { 'examples/x.mjs': 'export const x = ;\n', 'bin/y.js': "import a from 'node:fs';\nfoo bar(\n", ...swap('tests/grade.test.ts', "test('0점", "// eslint-disable-next-line\ntest('0점") });
  assert.deepEqual(bad.block.map(f => [f.check, f.where]).sort(), [['문법 오류', 'bin/y.js'], ['문법 오류', 'examples/x.mjs']]); assert.match(said(bad.note).join(), /검사를 끈 곳 tests\/grade\.test\.ts:9/);
  assert.deepEqual(said((await run(['types'], { 'examples/x.mjs': "import a from 'node:fs';\nawait a.promises.stat('.');\n" })).block), []);
  const data = await run(['untested'], { 'motions/walk.json': '{}\n', 'package.json': JSON.stringify({ name: 'x', type: 'module', private: true, dependencies: { a: '1' } }) });
  assert.deepEqual([data.code, data.note.map(f => f.where)], [0, ['motions/walk.json, package.json의 dependencies']]);
  assert.notEqual(behaviour('export const a = `x\n  y`;'), behaviour('export const a = `x\ny`;'));
  assert.equal(behaviour('export const a = 1 + 2;'), behaviour('// 설명\nexport const a: number = 1 +\n  2;'));
});

test('검수 도구: source라는 이름의 값이 있다고 출처로 치지 않고, 링크로 바뀐 파일에도 멎지 않는다', async () => {
  const sourced = (code: string): boolean[] => readLimits(code).map(l => l.source !== 'none');
  assert.deepEqual(sourced('const source = 1;\nexport const a = (x: number): boolean => x > 0.62 && !!source;'), [false]);
  assert.deepEqual(sourced("const url = 'x';\n// 출처: 교과서\nexport const LIMIT = 0.62;"), [true]);
  assert.deepEqual(sourced("export const TABLE = { arm: {\n  value: 22,\n\n\n\n\n  source: '교과서' } };"), [true]);
assert.deepEqual(readTests('for (const c of cases) test(c.name, () => {});').tests.map(t => t.name), [null]);
  const dir = await repo({ 'src/core/a.ts': 'export {};\n' }); await git(dir, 'checkout', '-q', 'main'); await put(dir, { 'docs/l.md': '글\n', 'docs/z.md': '글\n' }); await commit(dir, '글');
  await git(dir, 'checkout', '-qb', 'link'); await rm(join(dir, 'docs', 'l.md'));
  const blob = (await git(dir, 'hash-object', '-w', 'README.md')).trim(); await git(dir, 'update-index', '--add', '--cacheinfo', `120000,${blob},docs/l.md`);
  await writeFile(join(dir, 'docs', 'z.md'), '글\n더\n'); await git(dir, 'add', 'docs/z.md'); await git(dir, '-c', 'user.name=t', '-c', 'user.email=t@users.noreply.github.com', 'commit', '-qm', '링크');
  await git(dir, 'checkout', '-q', '--', 'docs/l.md').catch(() => {});
  const r = await review(dir, 'main', { only: ['personal'] }); assert.deepEqual([...r.diff.files.find(f => f.path === 'docs/z.md')!.added.values()], ['더']);
});

test('테스트가 지나간 줄: 한 줄에 적은 갈래가 하나라도 안 돌면 그 줄은 지나가지 않은 것이다', async () => {
  const { code, marks } = instrument('export function f(x: number): number {\n  if (x > 5) return 1;\n  return x > 1 ? 2\n    : 3;\n}\n', 0);
  const run = new Function('__cover0', `${code.replace('export ', '')}\nreturn f;`) as (hit: number[]) => (x: number) => number;
  const hit: number[] = []; run(hit)(3);
  assert.deepEqual(lineHits(marks, new Set(hit.flatMap((v, i) => v ? [i] : []))).filter(([l]) => l >= 2 && l <= 4), [[2, 0], [3, 1], [4, 0]]);
  assert.deepEqual(lineHits(marks, new Set(hit.flatMap((v, i) => v ? [i] : [])), true).filter(([l]) => l >= 2 && l <= 4), [[2, 1], [3, 1], [4, 0]], '한 갈래라도 돌았는지 볼 때');
});

test('앞뒤 비교: 뼈대가 달라진 캐릭터와 견주지 못한 캐릭터를 알린다', async () => {
  const at = await mkdtemp(join(tmpdir(), 'madirig-compare-rig-')), out = join(at, 'out'); await mkdir(out);
  const row = (side: string, name: string, more: Partial<SmokeRow> = {}): SmokeRow => ({ name, code: 5, status: 'review', codes: [], unseen: 0, seconds: 1, out: join(at, side, name), ...more });
  const rig = async (side: string, name: string, x: number): Promise<void> => put(join(at, side, name), { 'candidates/1/rig.json': JSON.stringify({ x, dir: join(at, side, name) }) });
  await rig('a', 'moved', 1); await rig('b', 'moved', 2); await rig('a', 'still', 1); await rig('b', 'still', 1);
  const r = await compareRows([row('a', 'moved'), row('a', 'still')], [row('b', 'moved'), row('b', 'still')], out);
  assert.deepEqual([r.code, r.rigs, r.checked], [2, [{ name: 'moved', files: ['candidates/1/rig.json'], how: '숫자 1곳, 가장 큰 차이 1 (x)' }], 2]);
  const none = await compareRows([row('a', 'x', { status: 'no_reference' })], [row('b', 'x', { status: 'no_reference' })], out);
  assert.deepEqual([none.code, none.unchecked, none.checked], [2, ['x'], 0]);
});

/** 저장소에 examples/의 명령과 만들어 둔 도구를 넣고, 사람이나 GitHub이 부르는 그대로 돌린다. */
async function command(dir: string, args: string[], env: Record<string, string> = {}, name = 'review'): Promise<{ code: number | null; out: string; err: string; md: string }> {
  await mkdir(join(dir, 'examples'), { recursive: true }); await copyFile(join(ROOT, 'examples', `${name}.mjs`), join(dir, 'examples', `${name}.mjs`));
  for (const d of ['src', 'tools', 'tests/helpers']) await cp(join(ROOT, 'dist', d), join(dir, 'dist', d), { recursive: true });
  if (name === 'compare') await tool(dir, 'typescript/bin/tsc', ['-p', dir]); // npm run compare가 먼저 하는 빌드
  const r = await exec(process.execPath, [join(dir, 'examples', `${name}.mjs`), ...args], dir, { env: { ...process.env, ...env } });
  return { ...r, md: await readFile(join(dir, 'out', 'review.md'), 'utf8').catch(() => '') };
}

test('검수 도구: GitHub이 부르는 --ci는 값 없이 돌아서, 가지는 main과, main은 마지막으로 통과한 커밋과 견준다', async () => {
  const dir = await repo({ ...swap('src/core/grade.ts', '> 10', '> 20'), ...swap('tests/grade.test.ts', 'grade(0)', 'grade(15)') });
  await git(dir, 'update-ref', 'refs/remotes/origin/main', 'main');
  const branch = await command(dir, ['--ci'], { GITHUB_REF_NAME: 'work', GITHUB_BASE_REF: '' });
  assert.equal(branch.code, 0, branch.err || branch.out); assert.match(branch.md, /^# 검수 결과: origin\/main와 견줌/); assert.match(branch.md, /달라진 결과[\s\S]*bent_back: 판정 pass/, '--ci는 기계가 그린 그림도 견준다');

  const green = (await git(dir, 'rev-parse', 'main')).trim(), asked: string[] = [];
  const api = createServer((q, a) => { asked.push(q.url ?? ''); a.end(JSON.stringify({ check_runs: [{ conclusion: q.url?.includes(green) ? 'success' : 'failure' }] })); });
  await new Promise<void>(done => { api.listen(0, '127.0.0.1', done); });
  try {
    const main = await command(dir, ['--ci'], { GITHUB_REF_NAME: 'main', GITHUB_BASE_REF: '', GITHUB_REPOSITORY: 'a/b', GH_TOKEN: 'x', GITHUB_API_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}` });
    assert.equal(main.code, 0, main.err || main.out); assert.ok(main.md.startsWith(`# 검수 결과: ${green}와 견줌`)); assert.equal(asked.length, 1);
  } finally { api.close(); }
});

const PROBLEM = (code: string, fix = '다시 받으세요.'): string => `  ${code}: { kind: 'input', title: '제목', meaning: '뜻이에요.', fix: '${fix}' },\n`;
const problems = (...rows: string[]): Files => ({ 'src/core/problems.ts': `export const PROBLEMS = {\n${rows.join('')}};\n` });
test('안내 글: 빈 글, 덜 쓴 글, 값이 안 들어간 글, 설명 없는 새 문제 코드, 쓰지 않기로 한 말은 막고, 온전한 글은 지나간다', async () => {
  const at = (body: string): Files => ({ 'src/core/say.ts': `export function f(x: string): unknown {\n  ${body}\n}\n` }), human = ['_by: "hu', 'man"'].join('');
  for (const [body, check] of [
    ["throw new Error('');", '빈 안내'], ['throw new Error();', '빈 안내'], ["return { status: 'error', error: '' };", '빈 안내'],
    ["throw new Error('TODO: 글 쓰기' + x);", '덜 쓴 안내'], ["throw new Error('폴더가 없어요: ${x}. 만드세요.');", '덜 쓴 안내'],
    [`return '답 파일에 hand_3${human}이라고 적으세요.' + x;`, '쓰지 않기로 한 말'], ["return { code: 'NEW_CODE', text: x };", '설명 없는 문제 코드'],
  ]) { const r = await run(['messages'], { ...at(body), ...problems(PROBLEM('OLD_CODE')) }); assert.deepEqual([r.code, r.block.map(b => b.check)], [2, [check]], body); assert.match(r.block[0].where, /^src\/core\/say\.ts:2$/); }
  assert.deepEqual((await run(['messages'], problems(PROBLEM('A_B', '')))).block.map(b => b.check), ['빈 안내']);
  for (const body of ["throw new Error(`폴더가 없어요: ${x}`);", "throw new Error('그림 폴더 하나를 주세요.');", 'throw new Error(x);', "return { code: 'NEW_CODE', text: x };", "return { code: 'FACE_ODD', message: `${x}를 다시 그려 주세요.` };", "return ['TODO', x];"]) {
    const r = await run(['messages'], { ...at(body), ...problems(PROBLEM('NEW_CODE')) }); assert.deepEqual([said(r.block), said(r.note)], [[], []], body);
  }
});

test('안내 글: 고치는 법이 없는 오류, 우리말이 아닌 오류, 없는 옵션을 가리키는 안내는 알린다', async () => {
  const at = (body: string): Files => ({ 'src/core/say.ts': `export function f(x: string): void {\n  throw new Error(${body});\n}\n` });
  for (const [body, check] of [["'이 그림에는 동작이 없어요.'", '고치는 법이 없는 오류'], ["'File not found'", '우리말이 아닌 안내'], ["`${x}가 없어요. --reff로 주세요.`", '없는 것을 가리키는 안내'], ["`${x}가 없어요. npm run nothing을 돌리세요.`", '없는 것을 가리키는 안내']]) {
    const r = await run(['messages'], at(body)); assert.deepEqual([r.code, r.note.map(n => n.check)], [0, [check]], body);
  }
  for (const body of ["`${x}가 없어요. --ref로 주세요.`", "'<style>:root{--ink:#111} b{color:var(--ink)}</style> 글을 보세요.'", "'glTF 2만 읽어요.'"]) assert.deepEqual(said((await run(['messages'], at(body))).note), [], body);
  // 옵션을 없애면, 고치지 않은 파일의 안내도 틀리게 된다.
  const dir = await repo({ 'README.md': '# y\n' }); await git(dir, 'checkout', '-q', 'main'); await put(dir, { 'src/core/old.ts': "export const how = (): string => '--ref로 그림을 주세요.';\n" }); await commit(dir, '안내');
  await git(dir, 'checkout', '-qb', 'gone'); await put(dir, swap('src/cli/main.ts', "['ref']", "['picture']")); await commit(dir, '이름 바꿈');
  assert.match(said((await review(dir, 'main', { only: ['messages'] })).note).join(), /^없는 것을 가리키는 안내 src\/core\/old\.ts:1 --ref/);
  assert.deepEqual(readMessages("const e = new Error(a ? '가' : `나 ${b}` + '다');").map(m => m.text), ['가', '나 ${…}다']);
  assert.deepEqual(faults({ kind: 'error', name: 'Error', text: 'eslint failed badly', start: 1, end: 1, mixed: false, plain: true }, true), [], '도구 안쪽의 글은 우리말을 따지지 않는다');
});

test('고친 내용: 떨어지던 테스트가 지나가지 않는 고침은 AI가 볼 것에 적고, 지나가면 적지 않는다. 고친 뒤에도 떨어지면 막는다', async () => {
  const two = { 'src/core/grade.ts': `${base('src/core/grade.ts').replace('> 10', '> 20')}export function rank(n: number): string {\n  return n > 7 ? '위' : '아래';\n}\n` };
  const proof = swap('tests/grade.test.ts', 'grade(0)', 'grade(15)')['tests/grade.test.ts'] as string;
  const half = await run(['against'], { ...two, 'tests/grade.test.ts': proof });
  assert.deepEqual([half.code, half.unproved], [0, [{ where: 'src/core/grade.ts:5', names: ['rank'] }]]); assert.match(forAi(half)[0], /rank: 바뀌었는데 .*지나가지 않는 함수/);
  const whole = await run(['against'], { ...two, 'tests/grade.test.ts': `${proof.replace('{ grade }', '{ grade, rank }')}\ntest('등급', () => { assert.equal(rank(9), '위'); });\n` });
  assert.deepEqual(whole.unproved, []);
  // 있던 코드를 새 함수로 빼면, 새로 생긴 것은 함수의 머리뿐이다.
  const long = 'export function far(n: number): string {\n  if (n > 90) {\n    return "먼 곳";\n  }\n  return "가까운 곳";\n}\n', dir = await repo({ 'README.md': '# y\n' }); await git(dir, 'checkout', '-q', 'main'); await put(dir, { 'src/core/far.ts': long }); await commit(dir, '거리');
  await git(dir, 'checkout', '-qb', 'cut'); await put(dir, { 'src/core/far.ts': long.replace('n: number)', 'n: number, _why?: string)'), ...swap('src/core/grade.ts', '> 10', '> 20'), 'tests/grade.test.ts': proof }); await commit(dir, '빼냄');
  assert.deepEqual((await review(dir, 'main', { only: ['against'] })).unproved, []);
  const wrong = await run(['against'], { ...swap('src/core/grade.ts', '> 10', '> 20'), ...swap('tests/grade.test.ts', 'grade(0), false', 'grade(15), null') });
  assert.equal(wrong.code, 2); assert.match(said(wrong.block).join(), /고친 뒤에도 떨어지는 테스트 .*0점은 떨어진다/);
});

test('고친 내용: 확인하는 것이 없거나 줄어든 테스트를 알리고, 기대값을 고친 테스트는 AI가 볼 것에 적는다', async () => {
  const path = 'tests/grade.test.ts', more = (body: string): Files => ({ [path]: `${base(path)}\n${body}\n` });
  assert.deepEqual((await run(['asserts'], more("test('빈 것', () => { grade(3); });"))).note.map(n => n.check), ['확인하는 것이 없는 테스트']);
  for (const body of ["test('확인', () => { assert.ok(grade(30)); });", "const ok = (n: number): void => assert.ok(grade(n));\ntest('도우미', () => { ok(30); });", "import { seen } from './helpers/seen.js';\ntest('밖의 도우미', () => { seen(grade(30)); });"]) assert.deepEqual((await run(['asserts'], more(body))).note, [], body);
  const less = await run(['asserts'], swap(path, "assert.equal(grade(0), false)", 'grade(0)')); assert.ok(less.note.some(n => n.check === '확인이 줄어든 테스트' && n.where === `${path}:9`));
  const moved = await run(['asserts'], swap(path, 'grade(0), false', 'grade(0), true')); assert.deepEqual([moved.note, moved.expects], [[], [{ file: path, name: '0점은 떨어진다' }]]);
  assert.match(forAi(moved)[0], /0점은 떨어진다 \(\*\*있던 테스트의 기대값을 고침/);
  assert.deepEqual(readAsserts("import assert from 'node:assert/strict';\ntest('a', () => { assert.ok(1); assert.ok(2); });").map(t => t.asserts), [['assert.ok(1)', 'assert.ok(2)']]);
});

test('합격 기준: 새 값과 바꾼 값을 앞의 값과 출처 표시와 함께 적고, 바뀐 검사 함수와 문제 코드를 적는다', async () => {
  const main = { 'src/core/rule.ts': "/** 출처: 교과서 */\nexport const ARM_LIMIT = 22;\nexport function arm(d: number): object { return { pass: d < ARM_LIMIT, code: 'ARM_BENT' }; }\nexport function leg(d: number): object { return { pass: d < 1, code: 'LEG_BENT' }; }\nexport const half = (d: number): number => d / 2;\n" };
  const dir = await repo({ 'README.md': '# y\n' }); await git(dir, 'checkout', '-q', 'main'); await put(dir, main); await commit(dir, '검사'); await git(dir, 'checkout', '-qb', 'rule');
  await put(dir, { 'src/core/rule.ts': `${main['src/core/rule.ts'].replace('= 22', '= 25').replace('pass: d < ARM', 'pass: Math.abs(d) < ARM').replace('d / 2', 'd / 3')}// 임시: 열 장으로 정함\nexport const TOE_LIMIT = 0.7;\n\n\n\n\nexport const HIP_LIMIT = 0.9;\n` }); await commit(dir, '팔 기준을 넓힘');
  const r = await review(dir, 'main', { only: ['limits', 'judges'] });
  assert.deepEqual(r.limits.map(l => [l.where, l.was, l.source]), [['src/core/rule.ts:2', 22, 'cited'], ['src/core/rule.ts:7', undefined, 'provisional'], ['src/core/rule.ts:12', undefined, 'none']]);
  assert.deepEqual(r.note.map(n => n.where), ['src/core/rule.ts:12']); assert.deepEqual(r.judges.filter(j => j.kind === 'decides'), [{ where: 'src/core/rule.ts:3', name: 'arm', codes: ['ARM_BENT'], kind: 'decides', lost: [] }], '바꾸지 않은 다리 검사와 합격을 정하지 않는 함수는 적지 않는다');
  const ai = forAi(r); assert.equal(ai.length, 1); assert.match(ai[0], /arm: ARM_BENT[\s\S]*\(전에는 22\): 출처 적음[\s\S]*\(새 값\): 임시라고 적음/);
});

test('검수 도구: AI가 볼 것은 바뀐 것만 적고, 바뀐 것이 없으면 없다고 한다', async () => {
  const quiet = await run(['skipped', 'messages', 'limits', 'judges', 'asserts'], { 'src/core/grade.ts': `// 설명\n${base('src/core/grade.ts')}` });
  assert.deepEqual(forAi(quiet), []); assert.match(toMarkdown(quiet, 'main'), /## AI가 볼 것\n\n없어요\./);
  const say = { 'src/core/say.ts': "export const a = '점수가 모자라요. 그림을 다시 그리세요.';\nexport const b = '그대로인 글이에요.';\n" };
  const dir = await repo({ 'README.md': '# y\n' }); await git(dir, 'checkout', '-q', 'main'); await put(dir, say); await commit(dir, '글'); await git(dir, 'checkout', '-qb', 'say');
  await put(dir, { 'src/core/say.ts': say['src/core/say.ts'].replace('점수가 모자라요.', '점수가 조금 모자라요.') }); await commit(dir, '글을 고침');
  const r = await review(dir, 'main', { only: ['messages'] }), text = toMarkdown(r, 'main');
  assert.deepEqual(forAi(r), ['1. **바뀐 안내 글이 뜻이 통하는가.**\n   - `src/core/say.ts:1` 앞: "점수가 모자라요. 그림을 다시 그리세요." → "점수가 조금 모자라요. 그림을 다시 그리세요."']);
  assert.ok(text.indexOf('## 막음') < text.indexOf('## 알림') && text.indexOf('## 알림') < text.indexOf('## AI가 볼 것')); assert.match(text, /도구가 찾은 합격 검사의 변경은 없어요/); assert.doesNotMatch(text, /그대로인 글/);
});

const nothing: Compared = { out: '', checked: 6, status: [], asks: [], parts: [], rigs: [], poses: [], unchecked: [], crashed: [], code: 0 };
test('결과 변화: 코드가 그대로면 견주지 않고, 달라진 것이 없으면 없다고 하고, 있으면 그것만 AI에게 보이고, 멎으면 막는다', async () => {
  let calls = 0; const see = async (change: Files, r: Compared): Promise<Review> => review(await repo(change), 'main', { only: ['skipped'], drawn: () => { calls++; return Promise.resolve(r); } }), fix = swap('src/core/grade.ts', '> 10', '> 20');
  const doc = await see({ 'README.md': '# y\n', 'src/core/grade.ts': `// 설명\n${base('src/core/grade.ts')}` }, nothing); assert.deepEqual([calls, doc.drawn, doc.code], [0, 'same_code', 0]); assert.match(toMarkdown(doc, 'main'), /그대로라 견줄 것이 없어요/);
  const same = await see(fix, nothing); assert.equal(calls, 1); assert.match(toMarkdown(same, 'main'), /run의 결과는 같아요[\s\S]*animate, quad, export의 결과는 견주지 않았어요/); assert.deepEqual(forAi(same), []);
  const moved = await see(fix, { ...nothing, code: 2, status: [{ name: 'props', before: 'review', after: 'blocked' }], asks: [{ name: 'props', gone: ['view'], fresh: ['look_나9'] }] });
  assert.equal(moved.code, 0); assert.match(forAi(moved)[0], /달라진 결과[\s\S]*props: 판정 review → blocked\. 묻는 것 -view, \+look_나9/);
  const down = await see(fix, { ...nothing, code: 2, crashed: ['white'] }); assert.deepEqual([down.code, down.block.map(b => b.check)], [2, ['멎은 캐릭터']]);
  const broken = await review(await repo(fix), 'main', { only: ['skipped'], drawn: () => Promise.reject(new Error('빌드 실패')) }); assert.deepEqual([broken.code, broken.block[0].check], [2, '돌리지 못한 검사']);
});

test('앞뒤 비교: 묻는 것이 달라진 것과 조립 그림이 달라진 것도 알리고, 뼈대는 얼마나 달라졌는지 적는다', async () => {
  const at = await mkdtemp(join(tmpdir(), 'madirig-compare-more-')), out = join(at, 'out'); await mkdir(out);
  const row = (side: string, name: string): SmokeRow => ({ name, code: 5, status: 'review', codes: [], unseen: 0, seconds: 1, out: join(at, side, name) });
  const make = async (side: string, name: string, asks: string[], color: string): Promise<void> => {
    await put(join(at, side, name), { 'questions.json': JSON.stringify({ questions: asks.map(id => ({ id })) }), 'candidates/1/rig.json': '{"x":1}' });
    await sharp({ create: { width: 8, height: 8, channels: 4, background: color } }).webp({ lossless: true }).toFile(join(at, side, name, 'candidates/1/poses.webp'));
  };
  await make('a', 'asks', ['view_0a1b2c3d', 'hair_0a1b2c3d'], '#ff0000'); await make('b', 'asks', ['view_9z8y7x6w', 'look_나9_0a1b2c3d'], '#ff0000');
  await make('a', 'pose', [], '#ff0000'); await make('b', 'pose', [], '#0000ff');
  const r = await compareRows(['asks', 'pose'].map(n => row('a', n)), ['asks', 'pose'].map(n => row('b', n)), out);
  assert.deepEqual([r.code, r.asks, r.rigs], [2, [{ name: 'asks', gone: ['hair'], fresh: ['look_나9'] }], []], '그림의 지문만 달라진 질문은 같은 질문이다');
  assert.deepEqual(r.poses.map(p => [p.name, p.changes[0].part]), [['pose', 'candidates/1/poses.webp']]); assert.equal(changes(r).length, 2);
  assert.equal(rigDiff('{"b":[{"x":1,"n":"a"}]}', '{"b":[{"x":1.25,"n":"c"}]}'), '숫자 1곳, 가장 큰 차이 0.25 (b.0.x), 숫자가 아닌 값 1곳'); assert.equal(rigDiff(undefined, '{}'), '새로 생김');
});

test('앞뒤 비교: --drawn은 기계가 그린 그림을 두 코드에 똑같이 주고, 달라진 것이 있으면 2, 없으면 0으로 끝난다', async () => {
  const main = await repo({ 'README.md': '# y\n' });
  const same = await command(main, ['--drawn'], {}, 'compare'); assert.equal(same.code, 0, same.err || same.out); assert.match(same.out, /^달라진 것 없음 \(견준 곳: main\)\. 캐릭터 6개/);
  await put(main, swap('src/core/grade.ts', '> 10', '> 20')); await commit(main, '기준');
  const moved = await command(main, ['--drawn', '--base', 'main'], {}, 'compare'); assert.equal(moved.code, 2, moved.err); assert.match(moved.out, /달라진 캐릭터 6[\s\S]*- props: 판정 pass \d+ → review \d+/);
  assert.equal((await command(main, [], {}, 'compare')).code, 1, '폴더도 --drawn도 없으면 돌리지 못한 것이다');
});

test('고친 내용: 다른 파일로 옮기기만 한 테스트는 새 테스트로 치지 않고, 오래 걸리는 테스트가 있어도 끝난 테스트의 결과는 쓴다', async () => {
  const fix = swap('src/core/grade.ts', '> 10', '> 20'), old = base('tests/grade.test.ts'), cut = old.indexOf("test('0점"), start = old.slice(0, old.indexOf("test('큰"));
  const moved = await run(['against', 'asserts'], { ...fix, 'tests/grade.test.ts': old.slice(0, cut), 'tests/zero.test.ts': `${start}${old.slice(cut)}` });
  assert.deepEqual([moved.proof, moved.code], [[], 2]); assert.match(said(moved.block)[0], /test\(\)가 하나도 없어요/); assert.deepEqual(moved.note.filter(n => n.check.startsWith('확인')), []);
  const slow = "import { test } from 'node:test';\ntest('느린 것', async () => { await new Promise(done => { setTimeout(done, 60_000); }); });\n";
  const r = await review(await repo({ ...fix, ...swap('tests/grade.test.ts', 'grade(0)', 'grade(15)'), 'tests/slow.test.ts': slow }), 'main', { only: ['against'], limit: 6000 });
  assert.deepEqual(Object.fromEntries(r.proof.map(p => [p.name, p.before])), { '0점은 떨어진다': 'fails', '느린 것': 'not_run' }); assert.equal(r.code, 0, said(r.block).join());
});

test('검수 도구: 깨뜨려 둔 테스트 그림은 지나가고, 이름만 .hidden으로 바꾼 그림이나 다른 폴더의 것은 막는다', async () => {
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).png().toBuffer(), broken = hide(png);
  const fine = await run(['personal'], { 'tests/images/a.png.hidden': broken }); assert.deepEqual([said(fine.block), fine.note.map(n => n.check)], [[], ['깨뜨린 실제 그림']]);
  const wrong: Files[] = [{ 'tests/images/a.png.hidden': png }, { 'docs/a.png.hidden': broken }];
  for (const files of wrong) assert.equal((await run(['personal'], files)).code, 2, Object.keys(files)[0]);
});

/** before를 main에, after를 가지에 두고 견준다. */
async function change(before: Files, after: Files, only: string[], limit?: number): Promise<Review> {
  const dir = await repo({ 'README.md': '# y\n' }); await git(dir, 'checkout', '-q', 'main'); await put(dir, before); await commit(dir, '앞'); await git(dir, 'checkout', '-qb', 'after'); await put(dir, after); await commit(dir, '뒤');
  return review(dir, 'main', { only, limit });
}
test('합격 기준: 바꾼 값은 이름, 크기, 자리를 따지지 않고 모두 보이고, 각도를 펴는 값과 반올림 값끼리 바꾼 것만 뺀다', async () => {
  const at = (body: string): Files => ({ 'src/core/rule.ts': `${body}\n` }), STEP = 'export const STEP = 25;\n';
  for (const [from, to, was] of [
    ['export const ARM_LIMIT = 22;', 'export const ARM_LIMIT = 180;', 22], ['export const ARM_LIMIT = 22;', 'export const ARM_LIMIT = 99999;', 22], ['export const MAX_BEND = 40;', 'export const MAX_BEND = 90;', 40],
    ['export const MISFIT = 0.25;', 'export const MISFIT = 0.9;', 0.25], ['export const MISFIT = 0.25;', 'export const MISFIT = 1;', 0.25], [`${STEP}export const ARM_LIMIT = 22;`, `${STEP}export const ARM_LIMIT = 25;`, 22],
    ['export const ok = (n: number): object => ({ pass: n < 22.5 });', 'export const ok = (n: number): object => ({ pass: n < 4 });', 22.5], ['export const near = (n: number): boolean => n < 0.11;', 'export const near = (n: number): boolean => n < 0.6;', 0.11],
    ['export function many(n: number, min = 7): boolean { return n > min; }', 'export function many(n: number, min = 3): boolean { return n > min; }', 7], ["export const TABLE = { arm: { value: 5 }, leg: { value: 5 } };", "export const TABLE = { arm: { value: 5 }, leg: { value: 9 } };", 5],
  ] as const) { const r = await change(at(from), at(to), ['limits']); assert.deepEqual(r.limits.map(l => l.was), [was], to); }
  assert.match((await change(at('export const TABLE = { arm: { value: 5 }, leg: { value: 5 } };'), at('export const TABLE = { arm: { value: 5 }, leg: { value: 9 } };'), ['limits'])).limits[0].text, /^TABLE\.leg: value: 9/);
  for (const [from, to] of [['n > 180', 'n > 360'], ['n > 1e-9', 'n > 1e-6']]) assert.deepEqual((await change(at(`export const f = (n: number): boolean => ${from};`), at(`export const f = (n: number): boolean => ${to};`), ['limits'])).limits, [], to);
});

test('합격 검사: 없앤 검사와 문제 코드, 검사를 부르던 줄을 뺀 곳, 검사를 돕는 함수의 변경을 적고, 옮긴 것은 적지 않는다', async () => {
  const rule = "const wide = (n: number): number => n * 2;\nexport function arm(n: number): object { return n > 1 ? { pass: false, code: 'ARM_BENT' } : { pass: wide(n) < 5, code: 'ARM_THIN' }; }\nexport function leg(n: number): object { return { pass: n < 5 }; }\n", all = "import { arm, leg } from './rule.js';\nexport const every = (n: number): object[] => [arm(n), leg(n)];\n";
  const before = { 'src/core/rule.ts': rule, 'src/core/all.ts': all }, see = async (after: Files): Promise<string[]> => (await change(before, after, ['judges'])).judges.map(j => `${j.name} ${j.kind} ${j.lost.join()}`);
  assert.deepEqual(await see({ 'src/core/all.ts': all.replace(', leg(n)', '') }), ['every calls leg']);
  assert.deepEqual(await see({ 'src/core/rule.ts': rule.replace("n > 1 ? { pass: false, code: 'ARM_BENT' } : ", '') }), ['arm decides ARM_BENT']);
  assert.deepEqual(await see({ 'src/core/rule.ts': rule.replace('n * 2', 'n / 2') }), ['wide helps ']);
  assert.deepEqual(await see({ 'src/core/rule.ts': rule.replace(/export function leg.*\n/, ''), 'src/core/all.ts': all.replace(', leg }', ' }').replace(', leg(n)', '') }), ['every calls leg', 'leg gone ']);
  assert.deepEqual((await see({ 'src/core/rule.ts': null })).sort(), ['arm gone ARM_BENT,ARM_THIN', 'leg gone ']);
  assert.deepEqual(await see({ 'src/core/rule.ts': rule.replace(/export function leg.*\n/, ''), 'src/core/leg.ts': "export function leg(n: number): object { return { pass: n < 5 }; }\n" }), ['leg decides '], '옮긴 자리만 적는다');
  const quiet = await change(before, { 'README.md': '# z\n' }, ['judges']); assert.equal(quiet.quiet, true);
});

test('고친 내용: 두 파일에 같은 이름의 테스트가 있어도 제 파일의 앞과 견주고, 고친 코드에서 멈추는 테스트는 막는다', async () => {
  const one = (n: string): string => `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('같은 이름', () => { ${n} });\n`;
  const r = await change({ 'tests/a.test.ts': one('assert.ok(1); assert.ok(2);'), 'tests/b.test.ts': one('assert.ok(3);') }, { 'tests/a.test.ts': one('assert.ok(1);'), 'tests/b.test.ts': one('assert.ok(4);') }, ['asserts']);
  assert.deepEqual(r.note.map(n => [n.check, n.where]), [['확인이 줄어든 테스트', 'tests/a.test.ts:3']]);
  const hang = `${base('src/core/grade.ts').replace('return score > 10;', "if (score === 15) for (;;);\n  return score > 10;")}`;
  const stuck = await change({ 'README.md': '# w\n' }, { 'src/core/grade.ts': hang, 'tests/grade.test.ts': base('tests/grade.test.ts').replace('grade(0), false', 'grade(15), false') }, ['against'], 5000);
  assert.equal(stuck.code, 2); assert.deepEqual(stuck.block.map(b => [b.check, b.where]), [['고친 뒤에 끝나지 않는 테스트', 'tests/grade.test.ts']]);
});

test('고친 내용: 고치기 전 코드가 끝나지 않아 떨어진 테스트는 멈추던 버그를 고쳤다는 증명이다', async () => {
  const wait = (body: string): Files => ({ 'src/core/wait.ts': `export async function wait(): Promise<number> {\n  ${body}\n  return 1;\n}\n` });
  const proof = (more: string): Files => ({ 'tests/wait.test.ts': `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { wait } from '../src/core/wait.js';\ntest('기다리지 않는다', ${more}async () => { assert.equal(await wait(), 1); });\n` });
  // 끝나지 않는 약속은 검수가 준 테스트 한도에 걸려 떨어지고, 오래 멈춘 것은 테스트에 적은 제 한도에 걸린다.
  for (const [stuck, more] of [['await new Promise(() => {});', ''], ['await new Promise(done => { setTimeout(done, 3000); });', '{ timeout: 500 }, ']]) {
    const r = await change(wait(stuck), { ...wait('await Promise.resolve();'), ...proof(more) }, ['against'], 60_000);
    assert.deepEqual(r.proof.map(p => p.before), ['fails'], more); assert.equal(r.code, 0, said(r.block).join());
  }
});

test('고친 내용: 받는 값의 기본값만 바꾼 함수도 증명하는 테스트가 부르지 않으면 적는다', async () => {
  const before = { 'src/core/many.ts': 'export function many(n: number, min = 7): boolean {\n  return n > min;\n}\n' }, after = { 'src/core/many.ts': before['src/core/many.ts'].replace('min = 7', 'min = 3') }, fix = { ...swap('src/core/grade.ts', '> 10', '> 20') };
  const proof = swap('tests/grade.test.ts', 'grade(0)', 'grade(15)')['tests/grade.test.ts'] as string;
  assert.deepEqual((await change(before, { ...after, ...fix, 'tests/grade.test.ts': proof }, ['against'])).unproved.map(u => u.names), [['many']]);
  const called = `${proof.replace("import { grade }", "import { many } from '../src/core/many.js';\nimport { grade }")}\ntest('다섯은 많다', () => { assert.equal(many(5), true); });\n`;
  assert.deepEqual((await change(before, { ...after, ...fix, 'tests/grade.test.ts': called }, ['against'])).unproved, []);
});

test('앞뒤 비교: 조립 그림이 없어지거나 상하면 같다고 하지 않는다', async () => {
  const at = await mkdtemp(join(tmpdir(), 'madirig-compare-lost-')), out = join(at, 'out'); await mkdir(out);
  const row = (side: string, name: string): SmokeRow => ({ name, code: 5, status: 'review', codes: [], unseen: 0, seconds: 1, out: join(at, side, name) }), pic = await sharp({ create: { width: 8, height: 8, channels: 4, background: 'red' } }).webp().toBuffer();
  await put(at, { 'a/lost/candidates/1/poses.webp': pic, 'b/lost/x': '', 'a/bad/candidates/1/poses.webp': pic, 'b/bad/candidates/1/poses.webp': '상함', 'a/none/x': '', 'b/none/x': '' });
  const r = await compareRows(['lost', 'bad', 'none'].map(n => row('a', n)), ['lost', 'bad', 'none'].map(n => row('b', n)), out);
  assert.equal(r.code, 2); assert.deepEqual(r.poses.map(p => [p.name, p.changes[0].how.replace(/\(.*/, '')]), [['lost', '없어짐'], ['bad', '견주지 못함 ']]);
});

test('안내 글: todo라는 낱말이 든 온전한 글과, 오류가 없다는 뜻으로 비운 error는 막지 않는다', async () => {
  for (const body of ["throw new Error('todo 목록이 비어 있어요. 할 일을 하나 적으세요.')", "throw new Error('TODO 파일을 찾지 못했어요. --ref로 주세요.'.slice(1))", "console.log({ status: 'ok', error: '' })", "console.log({ status: String(1), error: '' })"]) assert.deepEqual(said((await run(['messages'], { 'src/core/say.ts': `export function f(): void { ${body}; }\n` })).block), [], body);
  for (const text of ['TODO', 'TODO: 쓰기', '여기 FIXME: 고치기', '???']) assert.equal(faults({ kind: 'error', name: 'Error', text, start: 1, end: 1, mixed: false, plain: true })[0].check, '덜 쓴 안내', text);
});
