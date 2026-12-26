// 검수에서 기계가 할 몫 (npm run review -- [base]). base와 갈라진 곳부터 HEAD까지의 차이만 본다.
// 막음은 고쳐야 하는 것(종료 코드 2), 알림은 볼 것, "AI가 볼 것"은 기계가 가리지 못해 사람이나 비서가 읽을 것이다.
import { appendFile, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join, posix, relative } from 'node:path';
import { behaviour, imports, korean, readLimits, readTests, runnable, type TestBlock } from './code.js';
import { exec, fileAt, git, history, readDiff, tool, withWorktree, type Diff, type FileDiff } from './git.js';

export interface Finding { check: string; where: string; text: string }
export interface Part { block?: Finding[]; note?: Finding[]; proof?: Proof[]; codes?: string[] }
export interface Proof { file: string; name: string; before: 'fails' | 'passes' | 'cannot_load' | 'not_run'; why?: string }
export interface Review { diff: Diff; block: Finding[]; note: Finding[]; proof: Proof[]; codes: string[]; calls: Map<string, string[]>; said: Array<{ path: string; lines: number[] }>; seconds: Record<string, number>; code: number }
interface Cx { root: string; diff: Diff; head: (path: string) => Promise<string>; base: (path: string) => Promise<string | null> }

const CODE = /^(src|bin|examples|tools)\/.*\.(ts|mjs|js)$/, TEST = /^tests\/.*\.ts$/;
/** 실행기(examples/test.mjs)가 돌리는 파일. */
const RUNS = /^tests\/.*\.test\.ts$/;
const live = (cx: Cx, at: RegExp): FileDiff[] => cx.diff.files.filter(f => !f.gone && !f.binary && at.test(f.path));
const has = (f: FileDiff, start: number, end: number): boolean => [...f.added.keys()].some(l => l >= start && l <= end) || f.cuts.some(l => l >= start && l < end);

// ── 도구를 부르는 검사

export async function types(cx: Cx): Promise<Part> {
  const { root } = cx, block: Finding[] = [], note: Finding[] = [];
  const r = await tool(root, 'typescript/bin/tsc', ['-p', '.', '--noEmit']);
  if (r.code !== 0) {
    block.push(...[...r.out.matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+: .+)$/gm)].map(m => ({ check: '타입 오류', where: `${m[1]}:${m[2]}`, text: m[3] })));
    if (!block.length) throw new Error(`tsc: ${r.out || r.err}`);
  }
  // tsc가 보지 않는 js와 mjs는 읽히는지만 본다.
  for (const f of live(cx, /\.(m|c)?js$/)) { const c = await exec(process.execPath, ['--check', f.path], root); if (c.code !== 0) block.push({ check: '문법 오류', where: f.path, text: /SyntaxError.*/.exec(c.err)?.[0] ?? c.err.slice(0, 200) }); }
  for (const f of live(cx, /\.(ts|mjs|js)$/)) for (const [line, text] of f.added) { const m = /(?:\/\/|\/\*)\s*(@ts-(?:nocheck|ignore|expect-error)|eslint-disable[\w-]*)/.exec(text); if (m) note.push({ check: '검사를 끈 곳', where: `${f.path}:${line}`, text: `${m[1]}을 새로 넣었어요. 까닭이 있는지 보세요.` }); }
  return { block, note };
}

export async function lint(cx: Cx): Promise<Part> {
  const files = live(cx, /\.ts$/); if (!files.length) return {};
  const r = await tool(cx.root, 'eslint/bin/eslint.js', ['--no-warn-ignored', '-f', 'json', ...files.map(f => f.path)]); if (r.code !== 0 && r.code !== 1) throw new Error(`eslint: ${r.err}`);
  const rows = JSON.parse(r.out) as Array<{ filePath: string; messages: Array<{ line: number; ruleId: string | null; message: string }> }>;
  const of = (path: string) => { const row = rows.find(x => x.filePath === join(cx.root, path)); if (!row) throw new Error(`eslint가 ${path}의 결과를 내지 않았어요.`); return row.messages; };
  return { note: files.flatMap(f => of(f.path).filter(m => !m.ruleId || f.added.has(m.line)).map(m => ({ check: '흔한 실수', where: `${f.path}:${m.line}`, text: `${m.message} (${m.ruleId ?? '읽지 못함'})` }))) };
}

const UNUSED: Record<string, string> = { files: '아무도 쓰지 않는 파일', dependencies: '쓰지 않는 의존성', devDependencies: '쓰지 않는 의존성', unlisted: 'package.json에 없는 의존성', unresolved: '찾을 수 없는 import', exports: '다른 파일이 쓰지 않는 export', types: '다른 파일이 쓰지 않는 export 타입', duplicates: '같은 것을 두 이름으로 내보냄' };
async function knip(root: string, cwd: string): Promise<Map<string, Finding>> {
  const r = await tool(root, 'knip/bin/knip.js', ['--reporter', 'json', '--no-progress', '--config', join(root, 'knip.json')], cwd); if (r.code !== 0 && r.code !== 1) throw new Error(`knip: ${r.err || r.out}`);
  type Item = { name: string; line?: number };
  const got = new Map<string, Finding>();
  for (const i of (JSON.parse(r.out) as { issues: Array<Record<string, Array<Item | Item[]>> & { file: string }> }).issues) for (const [kind, label] of Object.entries(UNUSED)) for (const x of i[kind] ?? []) {
    const all = Array.isArray(x) ? x : [x], name = all.map(a => a.name).join(', ');
    got.set(`${kind} ${i.file} ${name}`, { check: '안 쓰는 코드', where: `${i.file}${all[0].line ? `:${all[0].line}` : ''}`, text: `${label}: ${name}` });
  }
  return got;
}

const NEW_NAME = '고치기 전에는 없던 이름';
/** 새로 쓰거나 고친 테스트를 고치기 전 코드에서 돌린다. 하나도 떨어지지 않으면 그 테스트들은 고침을 증명하지 못한다. */
async function prove(cx: Cx, dir: string, picked: Array<{ file: string; tests: TestBlock[] }>): Promise<Proof[]> {
  const named = picked.map(p => ({ file: p.file, tests: p.tests.filter(t => t.name !== null) })).filter(p => p.tests.length);
  const unnamed = picked.flatMap(p => p.tests.filter(t => t.name === null).map((t): Proof => ({ file: p.file, name: t.label, before: 'not_run', why: '이름이 글자로 적혀 있지 않아 가려낼 수 없어요' })));
  if (!named.length) return unnamed;
  await git(dir, 'rm', '-rq', '--ignore-unmatch', 'tests'); await git(dir, 'checkout', cx.diff.head, '--', 'tests');
  // 고치기 전 코드에 없는 것을 부르는 테스트는 타입 오류가 나지만, tsc는 그래도 파일을 만든다.
  const built = await tool(cx.root, 'typescript/bin/tsc', ['-p', dir], dir);
  // 없는 이름 하나 때문에 파일의 테스트가 모두 읽히지 않는 일을 막는다. 그 이름을 부르면 떨어지는 빈 함수로 채워서, 그 이름을 쓰는 테스트만 가려낸다.
  const missing = new Set([...built.out.matchAll(/^(.+?)\(\d+,\d+\): error TS(?:2305|2724|2459): .*?"(\.[^"]+\.js)"' (?:has no exported member(?: named)?|declares) '(\w+)'/gm)].map(m => `${join(dir, 'dist', dirname(m[1]), m[2])}\0${m[3]}`));
  for (const [path, name] of [...missing].map(m => m.split('\0'))) {
    const own = new RegExp(`^(?:async )?(?:const|let|function|class) ${name}\\b`, 'm').test(await readFile(path, 'utf8').catch(() => ''));
    await appendFile(path, own ? `\nexport { ${name} };\n` : `\nexport function ${name}() { throw new Error('${NEW_NAME} ${name}'); }\n`);
  }
  const reporter = 'data:text/javascript,' + encodeURIComponent('export default async function*(s){for await(const e of s)if(e.type==="test:pass"||e.type==="test:fail")yield JSON.stringify({ok:e.type==="test:pass",name:e.data.name,file:e.data.file,nesting:e.data.nesting,why:String(e.data.details?.error?.cause?.message??e.data.details?.error?.message??"").split("\\n")[0]})+"\\n"}');
  const js = (f: string): string => join(dir, 'dist', f.replace(/\.ts$/, '.js')), env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  // 4분: 검수 전체를 5분 안에 마치려는 임시 한도. 넘긴 테스트는 막지 않고 돌리지 못했다고 적는다.
  const r = await exec(process.execPath, ['--test', `--test-reporter=${reporter}`, '--test-reporter-destination=stdout', ...named.flatMap(p => p.tests.map(t => `--test-name-pattern=/^${t.name}$/`)), ...named.map(p => js(p.file))], dir, { timeout: 240_000, env });
  const rows = r.out.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l) as { ok: boolean; name: string; file?: string; nesting: number; why: string });
  if (!rows.length && r.code !== null) throw new Error(`고치기 전 코드에서 테스트를 돌리지 못했어요: ${r.err.slice(-500) || built.out.slice(-500)}`);
  return [...unnamed, ...named.flatMap(p => p.tests.map((t): Proof => {
    const is = (name: string | null, got: string): boolean => new RegExp(`^${name}$`).test(got);
    const own = rows.filter(x => x.nesting === 0 && x.file === js(p.file)), hit = own.filter(x => is(t.name, x.name)), broken = own.find(x => !x.ok && !p.tests.some(q => is(q.name, x.name)));
    const base = { file: p.file, name: t.label };
    if (hit.length) { const bad = hit.find(x => !x.ok); return bad ? { ...base, before: bad.why.includes(NEW_NAME) ? 'cannot_load' : 'fails', why: bad.why } : { ...base, before: 'passes' }; }
    return broken ? { ...base, before: 'cannot_load' } : { ...base, before: 'not_run', why: '고치기 전 코드에서 끝까지 돌지 못했어요 (시간 초과나 이름을 못 찾음)' };
  }))];
}

/** 고치기 전 코드가 필요한 두 검사. 작업 폴더 하나를 차례로 쓴다. */
export async function against(cx: Cx): Promise<Part> {
  const changed = await codeChanged(cx), picked: Array<{ file: string; tests: TestBlock[] }> = [];
  for (const f of live(cx, /^tests\/.*\.test\.ts$/)) { const tests = readTests(await cx.head(f.path)).tests.filter(t => has(f, t.start, t.end)); if (tests.length) picked.push({ file: f.path, tests }); }
  const now = knip(cx.root, cx.root); now.catch(() => {}); // 아래에서 기다린다
  return withWorktree(cx.root, cx.diff.base, async dir => {
    const before = await knip(cx.root, dir), note = [...await now].filter(([k]) => !before.has(k)).map(([, v]) => v);
    const proof = changed.length ? await prove(cx, dir, picked) : [], block: Finding[] = [], check = '고침을 증명하는 테스트';
    const lost = proof.filter(p => p.before === 'not_run');
    for (const p of lost) note.push({ check: '돌리지 못한 테스트', where: p.file, text: `"${p.name}": ${p.why}` });
    // 돌지 못한 테스트는 증명으로 치지 않는다.
    if (changed.length && await testsChanged(cx) && !proof.some(p => p.before === 'fails' || p.before === 'cannot_load')) block.push({ check, where: 'tests/', text: lost.length ? `돌리지 못해 증명이 안 돼요: ${lost.length}개를 고치기 전 코드에서 돌리지 못했고, 떨어진 테스트는 없어요. 4분 안에 끝나고 이름을 글자로 적은 테스트로 고침을 확인하세요.` : proof.length ? `새로 쓰거나 고친 테스트 ${proof.length}개가 고치기 전 코드에서도 모두 통과해요. 고치기 전에 떨어지는 테스트를 하나는 넣으세요 (동작을 안 바꾸는 정리라면 커밋 글에 적고 사람이 넘기세요).` : '바뀐 줄에 걸친 test()가 하나도 없어요. 이 고침을 확인하는 테스트를 넣으세요.' });
    return { block, note, proof };
  });
}

// ── 차이만 읽는 검사

const codeFiles = async (cx: Cx, at: RegExp): Promise<string[]> => {
  const got: string[] = [];
  for (const f of cx.diff.files) if (at.test(f.path) && behaviour(f.isNew ? null : await cx.base(f.from)) !== behaviour(f.gone ? null : await cx.head(f.path))) got.push(f.path);
  return got;
};
const codeChanged = (cx: Cx): Promise<string[]> => codeFiles(cx, CODE);
const testsChanged = async (cx: Cx): Promise<boolean> => (await codeFiles(cx, TEST)).length > 0;

export async function untested(cx: Cx): Promise<Part> {
  const changed = await codeChanged(cx);
  if (await testsChanged(cx)) return {};
  const data = cx.diff.files.map(f => f.path).filter(p => /^(motions|models)\//.test(p));
  const deps = async (text: string | null): Promise<string> => JSON.stringify(text ? (JSON.parse(text) as { dependencies?: object }).dependencies ?? {} : {});
  if (cx.diff.files.some(f => f.path === 'package.json') && await deps(await cx.base('package.json')) !== await deps(await cx.head('package.json') || null)) data.push('package.json의 dependencies');
  return {
    block: changed.length ? [{ check: '테스트 없는 변경', where: changed.join(', '), text: '동작이 바뀌었는데 tests/는 그대로예요. 이 변경을 확인하는 테스트를 넣으세요 (주석과 타입만 바꾼 것은 세지 않아요).' }] : [],
    note: data.length ? [{ check: '테스트 없는 데이터 변경', where: data.join(', '), text: '동작 데이터나 의존성이 바뀌었는데 tests/는 그대로예요. 결과가 달라지는지 확인하는 테스트가 필요한지 보세요.' }] : [],
  };
}

export async function skipped(cx: Cx): Promise<Part> {
  const block: Finding[] = [], before = new Map<string, string>(), after = new Set<string>();
  for (const f of cx.diff.files.filter(x => TEST.test(x.path) || TEST.test(x.from))) {
    const old = !f.isNew && RUNS.test(f.from) ? readTests(await cx.base(f.from) ?? '').tests : [];
    for (const t of old) before.set(t.label, f.from);
    if (f.gone) continue;
    const { tests, off } = readTests(await cx.head(f.path));
    // 실행기는 *.test.ts만 돌린다. 다른 이름의 파일에 있는 테스트는 있는 것으로 치지 않는다.
    if (RUNS.test(f.path)) for (const t of tests) after.add(t.label);
    else if (old.length && tests.length) block.push({ check: '돌지 않게 된 테스트', where: f.path, text: `${f.from}의 테스트가 실행기가 돌리지 않는 이름(tests/…*.test.ts가 아님)으로 옮겨졌어요.` });
    for (const o of off) if (f.added.has(o.line)) block.push({ check: '건너뛴 테스트', where: `${f.path}:${o.line}`, text: `${o.how}을 새로 넣었어요. 빼고 테스트가 돌게 하세요.` });
  }
  return { block, note: [...before].filter(([name]) => !after.has(name)).map(([name, file]) => ({ check: '없어진 테스트', where: file, text: `"${name}" (이름만 바꿨는지, 확인하던 것이 없어졌는지 보세요)` })) };
}

const PICTURE = /\.(png|jpe?g|webp|gif|bmp|tiff?|ico|heic|psd|pdf|zip|mp4|mov|webm|svg)$/i, MAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi;
const MAIL_OK = /(@users\.noreply\.github\.com|^noreply@(?:anthropic|github)\.com|^git@(?:github|gitlab)\.com|^git@bitbucket\.org)$/i;
// 이름 자리에는 한글도 온다. <이름>, …, $USER 같은 자리 표시는 빼고 본다.
const NAME = '(?![<…$*{.])[^\\s/\\\\"\'`<>()\\[\\],:;|]+';
const SECRETS: Array<[RegExp, string]> = [
  [new RegExp(`(?<![\\w.])/(?:home|mnt|Users)/${NAME}|(?<![\\w./])/root/${NAME}|\\b[A-Z]:\\\\+Users\\\\+${NAME}`, 'g'), '내 컴퓨터의 경로 $. 빼거나 <폴더>처럼 적으세요.'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|sk-[A-Za-z0-9_-]{30,}|AKIA[0-9A-Z]{16})/g, '열쇠(토큰)로 보이는 글자가 있어요. 빼고 그 열쇠는 버리세요.'],
  [/(?<![\w-])01[016789][- ]\d{3,4}[- ]\d{4}(?![\w-])/g, '전화번호로 보이는 $. 빼세요.'],
  [/data:image\/[\w+.-]+;base64,[A-Za-z0-9+/]{40}/g, '그림을 글자로 넣었어요. 저장소는 공개라 넣지 않아요.'],
];
export async function personal(cx: Cx): Promise<Part> {
  const block: Finding[] = [], check = '공개되면 안 되는 것', seen = new Set<string>();
  // key는 같은 것을 두 번 알리지 않으려고 둔다: 끝 상태에서 알린 것은 이력에서 다시 알리지 않는다.
  const read = (where: string, path: string, text: string, tail = ''): void => {
    const add = (what: string, say: string): void => { const k = `${path}\0${what}`; if (tail && seen.has(k)) return; seen.add(k); block.push({ check, where, text: `${say}${tail}` }); };
    for (const m of text.match(MAIL) ?? []) if (!MAIL_OK.test(m)) add(m, `이메일 주소 ${m}. 빼거나 noreply 주소로 바꾸세요.`);
    for (const [at, say] of SECRETS) for (const m of text.match(at) ?? []) add(m, say.replace('$', () => m));
  };
  const bytes = '그림이나 바이너리 파일이에요. 저장소는 공개라 넣지 않아요. 저장소 밖에 두세요.';
  for (const f of cx.diff.files) {
    if (!f.gone && (f.binary || (PICTURE.test(f.path) && f.isNew))) { seen.add(`${f.path}\0binary`); block.push({ check, where: f.path, text: bytes }); }
    if (!f.gone) read(f.path, f.path, f.path);
    for (const [line, text] of f.added) read(`${f.path}:${line}`, f.path, text);
  }
  const past = ' 뒤 커밋에서 지웠어도 올리면 이력에 남아요. 그 커밋을 고쳐 쓰세요.';
  for (const a of await history(cx.root, cx.diff.base, cx.diff.head)) {
    const where = `커밋 ${a.commit} ${a.path}${a.line ? `:${a.line}` : ''}`;
    if (a.text === null || (!a.line && PICTURE.test(a.path))) { if (!seen.has(`${a.path}\0binary`)) { seen.add(`${a.path}\0binary`); block.push({ check, where, text: `${bytes}${past}` }); } }
    else read(where, a.path, a.line ? a.text : a.path, past);
  }
  // 커밋 글과 지은이도 함께 공개된다 (GitHub에서 합친 커밋은 noreply@github.com이 적는다).
  for (const c of (await git(cx.root, 'log', '--format=%h%x00%ae %ce%n%B%x01', `${cx.diff.base}..${cx.diff.head}`)).split('\x01')) { const [hash, text] = c.trim().split('\0'); if (text) read(`커밋 ${hash}`, `커밋 ${hash}`, text); }
  return { block };
}

export async function limits(cx: Cx): Promise<Part> {
  const note: Finding[] = [];
  for (const f of live(cx, /^src\/.*\.ts$/)) {
    // 식을 고쳐 쓰거나 옮긴 수는 새 기준값이 아니다. 같은 파일에 전에 있던 같은 수만큼 빼고 센다.
    const old = f.isNew ? [] : readLimits(await cx.base(f.from) ?? '').map(l => l.value), all = readLimits(await cx.head(f.path));
    for (const l of [...all.filter(x => !f.added.has(x.line)), ...all.filter(x => f.added.has(x.line))]) {
      const was = old.indexOf(l.value); if (was >= 0) { old.splice(was, 1); continue; }
      if (f.added.has(l.line) && !l.sourced) note.push({ check: '출처 없는 기준값', where: `${f.path}:${l.line}`, text: `${l.text} (가까운 주석에 출처나 "임시"를 적으세요. 판정을 정하는 값이 아니면 넘기세요)` });
    }
  }
  return { note };
}

/** 명령이 받는 옵션과, 문제 코드의 이름. */
function named(path: string, text: string): string[] {
  const got = new Set<string>();
  if (/^(src\/cli|examples)\//.test(path)) {
    for (const m of text.matchAll(/\boptions(?:\.([a-z]\w*)|\['([a-z][\w-]*)'\])/g)) got.add(`--${m[1] ?? m[2]}`);
    for (const m of text.matchAll(/\bcheckArgs\([^;]*?\);|\b(?:RUN|OPTIONS)\b[^=;]*=[^;]*;/g)) for (const n of m[0].matchAll(/'([a-z][a-z-]+)'/g)) got.add(`--${n[1]}`);
  }
  if (path === 'src/core/problems.ts') for (const m of text.matchAll(/^ {2}([A-Z][A-Z0-9_]+): \{/gm)) got.add(m[1]);
  return [...got];
}
export async function documented(cx: Cx): Promise<Part> {
  const old = new Set<string>(), fresh = new Map<string, string>();
  for (const f of cx.diff.files.filter(x => CODE.test(x.path))) {
    if (!f.isNew) for (const n of named(f.from, await cx.base(f.from) ?? '')) old.add(n);
    if (!f.gone) for (const n of named(f.path, await cx.head(f.path))) fresh.set(n, f.path);
  }
  const docs = (await git(cx.root, 'ls-tree', '-r', '--name-only', '-z', cx.diff.head, '--', 'README.md', 'docs')).split('\0').filter(Boolean), text = (await Promise.all(docs.map(cx.head))).join('\n');
  const lost = [...fresh].filter(([n]) => !old.has(n) && !new RegExp(`${n}(?![\\w-])`).test(text));
  // 문제 코드의 뜻과 고치는 법은 problems.ts에 꼭 적게 되어 있고 madirig explain이 보여 준다. 앞선 코드 90개 가운데 63개가 설명서에 없어서, 알림이 아니라 AI가 볼 것에 적는다.
  return { note: lost.filter(([n]) => n.startsWith('--')).map(([n, path]) => ({ check: '설명서에 없음', where: path, text: `새 옵션 ${n}의 쓰는 법이 README.md와 docs/에 없어요. 적으세요.` })), codes: lost.map(([n]) => n).filter(n => !n.startsWith('--')) };
}

/** 전체 테스트가 남긴 lcov에서, 바뀐 줄 가운데 한 번도 지나가지 않은 줄. 합격선은 없다. */
export async function uncovered(cx: Cx, lcov: string): Promise<Part> {
  const hits = new Map<string, Map<number, number>>(), note: Finding[] = [], check = '테스트가 지나가지 않은 줄';
  for (const file of lcov.split(',')) {
    // 고친 뒤에 다시 재지 않은 결과로 견주면 줄이 어긋난다.
    if ((await stat(file)).mtimeMs / 1000 < Number(await git(cx.root, 'log', '-1', '--format=%ct', cx.diff.head))) throw new Error(`${file}은 마지막 커밋보다 먼저 만든 결과예요. npm test -- --coverage=${file}로 다시 만드세요.`);
    let at = new Map<number, number>();
    for (const l of (await readFile(file, 'utf8')).split('\n')) {
      const sf = /^SF:(.+)$/.exec(l), da = /^DA:(\d+),(\d+)/.exec(l);
      if (sf) { const path = sf[1].replaceAll('\\', '/'); at = hits.get(path) ?? new Map<number, number>(); hits.set(path, at); }
      if (da) at.set(Number(da[1]), (at.get(Number(da[1])) ?? 0) + Number(da[2]));
    }
  }
  if (![...hits.keys()].some(k => k.startsWith('src/'))) throw new Error(`${lcov}에 src/의 줄이 없어요.`);
  for (const f of live(cx, /^src\/.*\.ts$/)) {
    const code = runnable(await cx.head(f.path)), mine = [...f.added.keys()].filter(l => code.has(l)), got = hits.get(f.path);
    if (!mine.length) continue;
    if (!got) { note.push({ check, where: f.path, text: '어느 테스트도 이 파일을 부르지 않아요.' }); continue; }
    const miss = mine.filter(l => got.get(l) === 0); if (miss.length) note.push({ check, where: `${f.path}:${ranges(miss)}`, text: `바뀐 ${mine.length}줄 가운데 ${miss.length}줄에 지나가지 않은 곳이 있어요. 이 길을 지나는 테스트가 필요한지 보세요.` });
  }
  return { note };
}
export function ranges(lines: number[]): string {
  const got: Array<[number, number]> = [];
  for (const l of [...lines].sort((a, b) => a - b)) { const last = got.at(-1); if (last && l === last[1] + 1) last[1] = l; else got.push([l, l]); }
  return got.map(([a, b]) => a === b ? `${a}` : `${a}-${b}`).join(', ');
}

// ── 모으기

const CHECKS: Record<string, (cx: Cx) => Promise<Part>> = { types, lint, against, untested, skipped, personal, limits, documented };

/** lcov를 주면 지나가지 않은 줄만 본다 (전체 테스트는 나머지 검사와 검수를 마친 뒤 한 번만 돌린다). only는 볼 검사의 이름들. */
export async function review(at_: string, base: string, more: { lcov?: string; only?: string[] } = {}): Promise<Review> {
  const root = await realpath(at_);
  if ((await git(root, 'status', '--porcelain', '--untracked-files=no')).trim()) throw new Error('커밋하지 않은 변경이 있어요. 커밋한 것만 검수하니, 먼저 커밋하세요.');
  const diff = await readDiff(root, base), seen = new Map<string, Promise<string | null>>();
  if (!diff.files.length) throw new Error(`${base}와 견줄 차이가 없어요. 고친 것을 가지에 커밋했는지, 견줄 곳이 맞는지 보세요.`);
  const at = (rev: string, path: string): Promise<string | null> => { const k = `${rev}:${path}`; if (!seen.has(k)) seen.set(k, fileAt(root, rev, path)); return seen.get(k)!; };
  const cx: Cx = { root, diff, base: p => at(diff.base, p), head: async p => await at(diff.head, p) ?? '' };
  const res: Review = { diff, block: [], note: [], proof: [], codes: [], calls: new Map(), said: [], seconds: {}, code: 0 }, { lcov, only } = more;
  const checks = Object.entries(lcov ? { coverage: (c: Cx) => uncovered(c, lcov) } : CHECKS).filter(([n]) => !only || only.includes(n));
  const parts = await Promise.all(checks.map(async ([name, check]): Promise<Part> => {
    const t0 = Date.now();
    // 돌지 못한 검사를 통과로 치지 않는다.
    try { return await check(cx); } catch (e) { return { block: [{ check: '돌리지 못한 검사', where: name, text: (e as Error).message }] }; } finally { res.seconds[name] = Math.round((Date.now() - t0) / 100) / 10; }
  }));
  for (const p of parts) { res.block.push(...p.block ?? []); res.note.push(...p.note ?? []); res.proof.push(...p.proof ?? []); res.codes.push(...p.codes ?? []); }
  for (const f of live(cx, TEST)) res.calls.set(f.path, imports(await cx.head(f.path)).map(i => posix.join(posix.dirname(f.path), i)));
  for (const f of live(cx, /^(src|bin)\//)) { const has = korean(await cx.head(f.path)), lines = [...f.added.keys()].filter(l => has.has(l)); if (lines.length) res.said.push({ path: f.path, lines }); }
  await passed(cx, res);
  res.code = res.block.length ? 2 : 0;
  return res;
}

/** 사람이 넘긴 것: 커밋 글의 `검수-넘김: <검사 이름>: <까닭>`. 테스트에 대한 검사만 넘길 수 있고, 넘긴 것은 알림에 까닭과 함께 남는다. */
async function passed(cx: Cx, res: Review): Promise<void> {
  const why = new Map<string, string>();
  for (const c of (await git(cx.root, 'log', '--format=%h%x00%B%x01', `${cx.diff.base}..${cx.diff.head}`)).split('\x01')) {
    const [hash, text] = c.trim().split('\0');
    for (const m of (text ?? '').matchAll(/^검수-넘김: *(고침을 증명하는 테스트|테스트 없는 변경|건너뛴 테스트) *: *(\S.*)$/gm)) why.set(m[1], `커밋 ${hash}: ${m[2]}`);
  }
  for (const f of res.block.filter(x => why.has(x.check))) res.note.push({ ...f, check: `넘긴 ${f.check}`, text: `사람이 넘김 (${why.get(f.check)}). ${f.text}` });
  res.block = res.block.filter(x => !why.has(x.check));
}

/** SmartBear: 200줄을 넘으면 결함을 찾는 밀도가 크게 떨어지고 400줄을 넘으면 거의 0 (한 번에 볼 양). */
const MANY = 400;
const area = (path: string): string => /^src\/[^/]+(?=\/)/.exec(path)?.[0] ?? (path.includes('/') ? path.split('/')[0] : '그 밖');
const size = (files: FileDiff[]): number => files.reduce((n, f) => n + f.added.size, 0);

/** 검수를 나눠 맡길 묶음: 코드는 영역끼리, 테스트는 이름이 같은 영역이나 가장 많이 부르는 바뀐 코드의 묶음에. calls는 테스트가 부르는 파일들. */
export function split(files: FileDiff[], calls: Map<string, string[]>): Array<{ name: string; files: FileDiff[] }> {
  const groups = new Map<string, FileDiff[]>(), codes = files.filter(f => !TEST.test(f.path)), put = (name: string, f: FileDiff): void => { groups.set(name, [...groups.get(name) ?? [], f]); };
  for (const f of codes) put(CODE.test(f.path) ? area(f.path) : '문서와 설정', f);
  for (const f of files.filter(x => TEST.test(x.path))) {
    const name = posix.basename(f.path).split('.')[0], score = new Map<string, number>();
    for (const c of codes) if (CODE.test(c.path)) {
      const stem = posix.basename(c.path).split('.')[0], near = name === stem || area(c.path).endsWith(`/${name}`) ? 10 : (calls.get(f.path) ?? []).includes(c.path.replace(/\.ts$/, '.js')) ? 1 : 0;
      if (near) score.set(area(c.path), (score.get(area(c.path)) ?? 0) + near);
    }
    put([...score].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '테스트', f);
  }
  return [...groups].map(([name, fs]) => ({ name, files: fs })).sort((a, b) => size(b.files) - size(a.files));
}

const list = (all: Finding[]): string => [...new Set(all.map(f => f.check))].map(c => `### ${c}\n\n${all.filter(f => f.check === c).map(f => `- \`${f.where}\` ${f.text}`).join('\n')}\n`).join('\n') || '없어요.\n';
const BEFORE = { fails: '고치기 전에 떨어짐 (좋음)', passes: '고치기 전에도 통과', cannot_load: '고치기 전에는 돌 수 없음 (새로 생긴 것을 부름)', not_run: '돌리지 못함 (증명으로 치지 않아요)' };

export function toMarkdown(r: Review, base: string, coverageOnly = false): string {
  const files = r.diff.files.filter(f => f.path !== 'package-lock.json'), total = size(files), said = r.said;
  const head = `# 검수 결과: ${base}와 견줌\n\n\`${r.diff.base.slice(0, 7)}\`부터 \`${r.diff.head.slice(0, 7)}\`까지, 파일 ${files.length}개, 더한 줄 ${total}. 막음 ${r.block.length}, 알림 ${r.note.length}.\n\n## 막음\n\n${list(r.block)}\n## 알림\n\n${list(r.note)}`;
  if (coverageOnly) return head;
  return `${head}
## 새로 쓰거나 고친 테스트가 고치기 전에는 어땠나

${(Object.keys(BEFORE) as Array<keyof typeof BEFORE>).map(k => ({ k, all: r.proof.filter(p => p.before === k) })).filter(x => x.all.length).map(({ k, all }) => `### ${BEFORE[k]}: ${all.length}개\n\n${all.map(p => `- \`${p.file}\` ${p.name}${p.why ? `\n  - ${p.why}` : ''}`).join('\n')}\n`).join('\n') || '돌린 테스트가 없어요.\n'}
## AI가 볼 것

위의 것은 다시 보지 않아요. 기계가 가리지 못한 것만 봐요.

1. 검사를 피해 가는 새 길이 있는가 (틀린 입력이 묻지 않고 통과하는 길).
2. 고침이 요구를 제대로 풀었는가, 기준값이 알맞은가.
3. 안내 글이 사용자에게 뜻이 통하는가.${said.length ? `\n${said.map(x => `   - \`${x.path}:${ranges(x.lines)}\``).join('\n')}` : ' (바뀐 안내 글이 없어요)'}
4. "고치기 전에 떨어짐"인 테스트가 이 고침을 보는 것인가 (상관없는 테스트 하나만 떨어져도 도구는 지나가요). "고치기 전에도 통과"한 테스트가 있으면, 맞는 입력을 지키는 테스트인가 아무것도 보지 않는 테스트인가.${r.proof.length && !r.proof.some(p => p.before === 'fails') ? ' **고치기 전에 떨어진 테스트가 하나도 없어요.** 새로 생긴 것을 부르거나 돌지 못한 것뿐이라, 테스트가 정말 고침을 보는지 읽어 보세요.' : ''}${r.codes.length ? `\n5. 새 문제 코드가 설명서에 없어도 되는가: ${r.codes.join(', ')}` : ''}

아직 보지 않은 것: 테스트가 지나가지 않은 줄 (전체 테스트 뒤에 \`npm run review:coverage\`), 실제 그림의 앞뒤 (\`npm run compare -- <폴더>\`).

${total > MANY ? `더한 줄이 ${total}줄이라 한 번에 보기에 많아요 (${MANY}줄 기준). 아래 묶음마다 한 명씩 나눠 맡기세요.\n\n` : ''}${split(files, r.calls).map(g => `- **${g.name}** (+${size(g.files)}${total > MANY && size(g.files) > MANY ? ', 이 묶음도 커요. 파일별로 나누세요' : ''}): ${g.files.map(f => `\`${f.path}\` +${f.added.size} -${f.removed}${f.isNew ? ' (새 파일)' : f.gone ? ' (지움)' : ''}`).join(', ')}`).join('\n')}
`;
}

/** 화면에 보일 짧은 요약. */
export function summary(r: Review, path: string, root: string, seconds: number): string {
  const count = (all: Finding[]): string => [...new Set(all.map(f => f.check))].map(c => `${c} ${all.filter(f => f.check === c).length}`).join(', ') || '없음';
  const before = (Object.keys(BEFORE) as Array<keyof typeof BEFORE>).map(k => [BEFORE[k], r.proof.filter(p => p.before === k).length] as const).filter(([, n]) => n);
  return [`막음 ${r.block.length}: ${count(r.block)}`, ...r.block.slice(0, 10).map(f => `  - ${f.where} ${f.text}`), ...(r.block.length > 10 ? [`  - 그 밖에 ${r.block.length - 10}개`] : []), `알림 ${r.note.length}: ${count(r.note)}`,
    ...(before.length ? [`새 테스트 ${r.proof.length}개: ${before.map(([k, n]) => `${k} ${n}`).join(', ')}`] : []), `걸린 시간 ${seconds.toFixed(0)}초. 자세히: ${relative(root, path)}`].join('\n');
}
