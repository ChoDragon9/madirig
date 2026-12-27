// 검수에서 기계가 할 몫 (npm run review -- [base]). base와 갈라진 곳부터 HEAD까지의 차이만 본다.
// 막음은 고쳐야 하는 것(종료 코드 2), 알림은 볼 것, "AI가 볼 것"은 기계가 가리지 못해 사람이나 비서가 읽을 것이다.
import { appendFile, readFile, realpath, stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { DECIDES, behaviour, blocks, comments, parse, readAsserts, readLimits, readTests, runnable, sameKind, type Block, type Limit, type TestBlock } from './code.js';
import { changed, changes, type Compared } from './compare.js';
import { startCover } from './cover.js';
import { exec, fileAt, git, history, readDiff, tool, withWorktree, type Diff, type FileDiff, type Out } from './git.js';
import { brief, faults, pointsAt, readMessages, usedCodes } from './messages.js';

export interface Finding { check: string; where: string; text: string }
/** 바뀐 안내 글. was가 있으면 고친 글이다. */
export interface Said { where: string; was?: string; now: string }
/** 새로 넣거나 바꾼 기준값. */
export interface NewLimit { where: string; text: string; was?: number; source: Limit['source'] }
/** 합격을 가르는 코드 가운데 바뀐 함수와, 그것이 내는 문제 코드. */
export interface Judge { where: string; name: string; codes: string[]; /** decides: 스스로 합격을 정함, helps: 합격을 정하는 파일의 도움 함수, gone: 없앤 함수, calls: 합격 검사를 부르던 줄을 뺌. */ kind: 'decides' | 'helps' | 'gone' | 'calls'; /** 없어진 문제 코드나, 이제 부르지 않는 검사. */ lost: string[] }
/** AI에게 보일 것. 모두 이번에 바뀐 것만이다. */
export interface Seen { said: Said[]; limits: NewLimit[]; judges: Judge[]; expects: Array<{ file: string; name: string }>; asks: string[]; /** 증명한 테스트가 지나가지 않는, 바뀐 함수. 함수로 빼기만 한 정리도 여기에 들어서 알림이 아니라 AI가 볼 것에 적는다. */ unproved: Array<{ where: string; names: string[] }> }
export interface Part extends Partial<Seen> { block?: Finding[]; note?: Finding[]; proof?: Proof[] }
export interface Proof { file: string; name: string; before: 'fails' | 'passes' | 'cannot_load' | 'not_run'; why?: string }
export interface Review extends Seen { diff: Diff; block: Finding[]; note: Finding[]; proof: Proof[]; drawn?: Compared | 'same_code'; /** src/와 bin/의 동작이 그대로인가. */ quiet: boolean; seconds: Record<string, number>; code: number }
interface Cx { root: string; diff: Diff; /** 테스트를 돌리는 일마다의 한도 (밀리초). */ limit: number; head: (path: string) => Promise<string>; base: (path: string) => Promise<string | null> }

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
  for (const f of live(cx, /\.(ts|mjs|js)$/)) for (const [line, text] of comments(parse(await cx.head(f.path)))) {
    if (!f.added.has(line)) continue;
    const m = /(?:\/\/|\/\*)\s*(@ts-(?:nocheck|ignore|expect-error)|eslint-disable[\w-]*)/.exec(text); if (m) note.push({ check: '검사를 끈 곳', where: `${f.path}:${line}`, text: `${m[1]}을 새로 넣었어요. 까닭이 있는지 보세요.` }); }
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

/** 고른 테스트를 파일마다 따로, 코어 수만큼 동시에 돌린다. 한도를 넘기면 그때까지 끝난 파일의 결과만 쓴다 (한 파일이 오래 걸려도 나머지의 결과를 잃지 않는다). */
async function runTests(dir: string, runs: Array<{ file: string; tests: TestBlock[] }>, limit: number, args: string[], env: NodeJS.ProcessEnv): Promise<Array<Out & { file: string; ms: number }>> {
  const until = Date.now() + limit, left = [...runs], got: Array<Out & { file: string; ms: number }> = [];
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), runs.length) }, async () => {
    for (let r = left.shift(); r; r = left.shift()) {
      const t0 = Date.now(), rest = until - t0, out = rest > 0 ? await exec(process.execPath, ['--test', ...args, ...r.tests.map(t => `--test-name-pattern=/^${t.name}$/`), join(dir, 'dist', r.file.replace(/\.ts$/, '.js'))], dir, { timeout: rest, env }) : { code: null, out: '', err: '' };
      got.push({ file: r.file, ...out, ms: Date.now() - t0 });
    }
  }));
  return got;
}
const minutes = (cx: Cx): number => Math.round(cx.limit / 6e3) / 10;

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
  const reporter = 'data:text/javascript,' + encodeURIComponent('export default async function*(s){for await(const e of s)if(e.type==="test:pass"||e.type==="test:fail")yield JSON.stringify({ok:e.type==="test:pass",name:e.data.name,file:e.data.file,nesting:e.data.nesting,kind:String(e.data.details?.error?.failureType??""),why:String(e.data.details?.error?.cause?.message??e.data.details?.error?.message??"").split("\\n")[0]})+"\\n"}');
  const js = (f: string): string => join(dir, 'dist', f.replace(/\.ts$/, '.js')), env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  // 테스트마다 한도의 9할을 제 한도로 준다. 끝나지 않는 약속을 기다리는 테스트는 Node가 스스로 끝내지 않지만, 제 한도에 걸리면 파일이 스스로 끝나 떨어진 것으로 남는다.
  // 타이머로 오래 기다리는 테스트는 제 한도에 걸려도 타이머가 남아 파일이 끝나지 않으므로, 검수 한도에 끊겨 돌리지 못한 것으로 남는다.
  const ran = await runTests(dir, named, cx.limit, [`--test-timeout=${Math.floor(cx.limit * 0.9)}`, `--test-reporter=${reporter}`, '--test-reporter-destination=stdout'], env);
  // 검수의 한도로 끊은 파일에서 끊겨 떨어진 것은 고침의 증명이 아니다. 스스로 끝난 파일이면, 고치기 전 코드가 끝나지 않아 떨어진 것이라 증명이다 (멈추던 버그).
  const rows = ran.flatMap(r => r.out.split('\n').filter(l => l.startsWith('{') && l.endsWith('}')).map(l => JSON.parse(l) as { ok: boolean; name: string; file?: string; nesting: number; kind: string; why: string })
    .filter(x => x.ok || r.code !== null || !/cancel|abort|timeout/i.test(x.kind)));
  if (!rows.length && ran.every(r => r.code !== null)) throw new Error(`고치기 전 코드에서 테스트를 돌리지 못했어요: ${ran.map(r => r.err).join('').slice(-500) || built.out.slice(-500)}`);
  return [...unnamed, ...named.flatMap(p => p.tests.map((t): Proof => {
    const is = (name: string | null, got: string): boolean => new RegExp(`^${name}$`).test(got);
    const own = rows.filter(x => x.nesting === 0 && x.file === js(p.file)), hit = own.filter(x => is(t.name, x.name)), broken = own.find(x => !x.ok && !p.tests.some(q => is(q.name, x.name)));
    const base = { file: p.file, name: t.label };
    if (hit.length) { const bad = hit.find(x => !x.ok); return bad ? { ...base, before: bad.why.includes(NEW_NAME) ? 'cannot_load' : 'fails', why: bad.why } : { ...base, before: 'passes' }; }
    return broken ? { ...base, before: 'cannot_load' } : { ...base, before: 'not_run', why: '고치기 전 코드에서 끝까지 돌지 못했어요 (시간 초과나 이름을 못 찾음)' };
  }))];
}

/** 증명이 된 테스트만 고친 코드에서 다시 돌려, 통과하는지와 바뀐 함수를 정말 지나가는지 본다. 상관없는 테스트 하나가 떨어졌다고 모든 고침이 증명된 것으로 치지 않는다. */
async function reach(cx: Cx, changed: string[], picked: Array<{ file: string; tests: TestBlock[] }>, proof: Proof[]): Promise<Part> {
  const proved = (file: string, t: TestBlock): boolean => proof.some(p => p.file === file && p.name === t.label && (p.before === 'fails' || p.before === 'cannot_load'));
  const runs = picked.map(p => ({ file: p.file, tests: p.tests.filter(t => t.name !== null && proved(p.file, t)) })).filter(p => p.tests.length), mine = changed.filter(p => p.startsWith('src/'));
  if (!runs.length) return {};
  return withWorktree(cx.root, cx.diff.head, async dir => {
    await tool(cx.root, 'typescript/bin/tsc', ['-p', dir], dir); // 타입 오류는 types가 알린다
    const cover = startCover(dir), { NODE_TEST_CONTEXT: _, ...env } = { ...process.env, ...cover.env } as NodeJS.ProcessEnv;
    const ran = await runTests(dir, runs, cx.limit, ['--test-reporter=tap'], env), hits = readLcov(cover.finish(true)), check = '재지 못한 테스트 범위';
 const unproved: Seen['unproved'] = [], cut = ran.filter(r => r.code === null);
    // 한도의 절반이 넘게 돌고도 안 끝난 파일은 멈춘 것으로 본다 (임시: GitHub에서 가장 오래 걸리는 몫도 5분을 넘지 않는다). 차례가 늦어 끊긴 것은 재지 못한 것이다.
    const stuck = cut.filter(r => r.ms > cx.limit / 2).map(r => ({ check: '고친 뒤에 끝나지 않는 테스트', where: r.file, text: `고친 코드에서 ${Math.round(r.ms / 1000)}초를 돌고도 끝나지 않아 끊었어요. 멈춘 곳이 있는지 보세요.` }));
    const block: Finding[] = ran.flatMap(r => [...r.out.matchAll(/^not ok \d+ - (.+)$/gm)].map(m => ({ r, m }))).map(({ r, m }) => ({ check: '고친 뒤에도 떨어지는 테스트', where: r.file, text: `"${m[1]}"이 고친 코드에서 떨어져요.` })).concat(stuck);
    if (cut.length) return { block, note: [{ check, where: cut.map(r => r.file).join(', '), text: `${minutes(cx)}분 안에 다 돌지 못해, 새 테스트가 바뀐 곳을 지나가는지 재지 못했어요.` }] };
    for (const f of cx.diff.files.filter(x => !x.gone && mine.includes(x.path))) {
      const text = await cx.head(f.path), code = runnable(text), hit = hits.get(f.path);
      const lost = blocks(text).filter(b => {
        const mine = [...f.added.keys()].filter(l => l >= b.start && l <= b.end), lines = mine.filter(l => l >= b.body && code.has(l));
        // 기본값이 적힌 머리의 줄은 그 함수가 한 번이라도 돌았으면 지나간 것으로 친다.
        if (!lines.length) return mine.some(l => b.defaults.includes(l)) && ![...hit ?? []].some(([l, n]) => n && l >= b.start && l <= b.end);
        return !lines.some(l => hit?.get(l));
      });
      if (lost.length) unproved.push({ where: `${f.path}:${lost[0].start}`, names: lost.map(b => b.name) });
    }
    return { block, unproved };
  });
}

/** 고치기 전 코드가 필요한 두 검사와, 증명한 테스트가 바뀐 곳을 지나가는지. 작업 폴더 하나를 차례로 쓴다. */
export async function against(cx: Cx): Promise<Part> {
  const changed = await codeChanged(cx), picked: Array<{ file: string; tests: TestBlock[] }> = [];
  // 다른 파일로 옮기기만 한 테스트는 새 테스트가 아니다.
  const cut = (text: string, t: TestBlock): string => text.split('\n').slice(t.start - 1, t.end).join('\n').trim(), was = new Set<string>();
  for (const f of cx.diff.files.filter(x => !x.isNew && RUNS.test(x.from))) { const text = await cx.base(f.from) ?? ''; for (const t of readTests(text).tests) was.add(cut(text, t)); }
  for (const f of live(cx, RUNS)) { const text = await cx.head(f.path), tests = readTests(text).tests.filter(t => has(f, t.start, t.end) && !was.has(cut(text, t))); if (tests.length) picked.push({ file: f.path, tests }); }
  const now = knip(cx.root, cx.root); now.catch(() => {}); // 아래에서 기다린다
  const old = await withWorktree(cx.root, cx.diff.base, async dir => {
    const before = await knip(cx.root, dir), note = [...await now].filter(([k]) => !before.has(k)).map(([, v]) => v);
    const proof = changed.length ? await prove(cx, dir, picked) : [], block: Finding[] = [], check = '고침을 증명하는 테스트';
    const lost = proof.filter(p => p.before === 'not_run');
    // 까닭이 같은 것은 파일마다 한 줄로 모은다. 이름은 아래 표에 모두 있다.
    for (const k of new Set(lost.map(p => `${p.file}\0${p.why}`))) { const all = lost.filter(p => `${p.file}\0${p.why}` === k); note.push({ check: '돌리지 못한 테스트', where: all[0].file, text: `"${all[0].name}"${all.length > 1 ? ` 등 ${all.length}개` : ''}: ${all[0].why}` }); }
    // 돌지 못한 테스트는 증명으로 치지 않는다.
    if (changed.length && await testsChanged(cx) && !proof.some(p => p.before === 'fails' || p.before === 'cannot_load')) block.push({ check, where: 'tests/', text: lost.length ? `돌리지 못해 증명이 안 돼요: ${lost.length}개를 고치기 전 코드에서 돌리지 못했고, 떨어진 테스트는 없어요. ${minutes(cx)}분 안에 끝나고 이름을 글자로 적은 테스트로 고침을 확인하세요.` : proof.length ? `새로 쓰거나 고친 테스트 ${proof.length}개가 고치기 전 코드에서도 모두 통과해요. 고치기 전에 떨어지는 테스트를 하나는 넣으세요 (동작을 안 바꾸는 정리라면 커밋 글에 적고 사람이 넘기세요).` : '바뀐 줄에 걸친 test()가 하나도 없어요. 이 고침을 확인하는 테스트를 넣으세요.' });
    return { block, note, proof };
  }), after = await reach(cx, changed, picked, old.proof);
  return { ...old, unproved: after.unproved, block: [...old.block, ...after.block ?? []], note: [...old.note, ...after.note ?? []] };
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
  const deps = (text: string | null): string => JSON.stringify(text ? (JSON.parse(text) as { dependencies?: object }).dependencies ?? {} : {});
  if (cx.diff.files.some(f => f.path === 'package.json') && deps(await cx.base('package.json')) !== deps(await cx.head('package.json') || null)) data.push('package.json의 dependencies');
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

const PICTURE = /\.(png|jpe?g|webp|gif|bmp|tiff?|ico|heic|psd|pdf|zip|mp4|mov|webm|svg|hidden)$/i, MAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi;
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
  const block: Finding[] = [], note: Finding[] = [], check = '공개되면 안 되는 것', seen = new Set<string>();
  // key는 같은 것을 두 번 알리지 않으려고 둔다: 끝 상태에서 알린 것은 이력에서 다시 알리지 않는다.
  const read = (where: string, path: string, text: string, tail = ''): void => {
    const add = (what: string, say: string): void => { const k = `${path}\0${what}`; if (tail && seen.has(k)) return; seen.add(k); block.push({ check, where, text: `${say}${tail}` }); };
    for (const m of text.match(MAIL) ?? []) if (!MAIL_OK.test(m)) add(m, `이메일 주소 ${m}. 빼거나 noreply 주소로 바꾸세요.`);
    for (const [at, say] of SECRETS) for (const m of text.match(at) ?? []) add(m, say.replace('$', () => m));
  };
  const bytes = '그림이나 바이너리 파일이에요. 저장소는 공개라 넣지 않아요. 저장소 밖에 두세요.';
  // 깨뜨려 둔 테스트 그림(npm run hide-image)은 넣어도 된다. 이름만 바꾼 진짜 그림이 지나가지 않게 첫 글자들까지 본다 (tests/helpers/hidden.ts의 HEAD).
  const hidden = async (rev: string, path: string): Promise<boolean> => /^tests\/images\/[^/]+\.hidden$/.test(path) && !!(await fileAt(cx.root, rev, path))?.startsWith('madirig-hidden-1\n');
  for (const f of cx.diff.files) {
    if (!f.gone && await hidden(cx.diff.head, f.path)) { if (f.isNew) note.push({ check: '깨뜨린 실제 그림', where: f.path, text: '실제 그림이 새로 올라가요. 테스트에 꼭 필요한지 보세요.' }); continue; }
    if (!f.gone && (f.binary || (PICTURE.test(f.path) && f.isNew))) { seen.add(`${f.path}\0binary`); block.push({ check, where: f.path, text: bytes }); }
    if (!f.gone) read(f.path, f.path, f.path);
    for (const [line, text] of f.added) read(`${f.path}:${line}`, f.path, text);
  }
  const past = ' 뒤 커밋에서 지웠어도 올리면 이력에 남아요. 그 커밋을 고쳐 쓰세요.';
  for (const a of await history(cx.root, cx.diff.base, cx.diff.head)) {
    const where = `커밋 ${a.commit} ${a.path}${a.line ? `:${a.line}` : ''}`;
    if (await hidden(a.commit, a.path)) continue;
    if (a.text === null || (!a.line && PICTURE.test(a.path))) { if (!seen.has(`${a.path}\0binary`)) { seen.add(`${a.path}\0binary`); block.push({ check, where, text: `${bytes}${past}` }); } }
    else read(where, a.path, a.line ? a.text : a.path, past);
  }
  // 커밋 글과 지은이도 함께 공개된다 (GitHub에서 합친 커밋은 noreply@github.com이 적는다).
  for (const c of (await git(cx.root, 'log', '--format=%h%x00%ae %ce%n%B%x01', `${cx.diff.base}..${cx.diff.head}`)).split('\x01')) { const [hash, text] = c.trim().split('\0'); if (text) read(`커밋 ${hash}`, `커밋 ${hash}`, text); }
  return { block, note };
}

const SOURCE = { cited: '출처 적음', provisional: '임시라고 적음', none: '출처 없음' };
export async function limits(cx: Cx): Promise<Part> {
  const note: Finding[] = [], got: NewLimit[] = [], shape = (l: Limit): string => l.text.replace(/(?<![\w.])-?\d[\d._]*(?:e[-+]?\d+)?/gi, '#');
  for (const f of live(cx, /^src\/.*\.ts$/)) {
    const old = f.isNew ? [] : readLimits(await cx.base(f.from) ?? ''), left: Limit[] = [], fresh: Limit[] = [], take = (is: (o: Limit) => boolean): Limit | undefined => { const at = old.findIndex(is); return at < 0 ? undefined : old.splice(at, 1)[0]; };
    // 같은 자리의 같은 수부터 지우고, 같은 자리에서 수만 다르면 바뀐 것이다. 바뀐 것은 이름이나 크기를 따지지 않고 모두 보인다.
    for (const l of readLimits(await cx.head(f.path))) if (!take(o => o.value === l.value && shape(o) === shape(l))) left.push(l);
    for (const l of left) {
      const o = take(x => shape(x) === shape(l)), where = `${f.path}:${l.line}`; if (!o) { fresh.push(l); continue; }
      if (!sameKind(o.value, l.value)) got.push({ where, text: brief(l.text, 100), was: o.value, source: l.source });
      if (l.judging && l.source === 'none') note.push({ check: '출처 없는 기준값', where, text: `${l.text} (전에는 ${o.value}. 가까운 주석에 출처나 "임시"를 적으세요)` });
    }
    // 입력 값의 범위를 살피는 파일(format, setup, args)에 새로 생긴 수는 그림의 합격선이 아니다.
    if (/(?:format|setup|args)\.ts$/.test(f.path)) continue;
    for (const l of fresh.filter(x => x.judging && f.added.has(x.line))) {
      // 식을 고쳐 쓰거나 옮긴 수: 다른 자리에서 없어진 같은 수가 있다.
      if (take(o => o.value === l.value)) continue;
      const where = `${f.path}:${l.line}`; got.push({ where, text: brief(l.text, 100), source: l.source });
      if (l.source === 'none') note.push({ check: '출처 없는 기준값', where, text: `${l.text} (가까운 주석에 출처나 "임시"를 적으세요. 판정을 정하는 값이 아니면 넘기세요)` });
    }
  }
  return { note, limits: got };
}

/** 합격을 가르는 코드에서 바뀐 것과 없어진 것. 다른 파일에 있는 도움 함수의 식이 바뀐 것은 보지 못한다. */
export async function judges(cx: Cx): Promise<Part> {
  const got: Judge[] = [], src = /^src\/.*\.ts$/, files = cx.diff.files.filter(f => src.test(f.path) || src.test(f.from));
  const read = async (f: FileDiff, now: boolean): Promise<Array<Block & { path: string; codes: string[]; decides: boolean }>> => {
    const text = now ? (f.gone ? '' : await cx.head(f.path)) : (f.isNew ? '' : await cx.base(f.from) ?? ''), codes = usedCodes(text);
    return blocks(text).map(b => { const mine = [...new Set(codes.filter(c => c.line >= b.start && c.line <= b.end).map(c => c.code))]; return { ...b, path: now ? f.path : f.from, codes: mine, decides: mine.length > 0 || DECIDES.test(b.text) }; });
  };
  const before = await Promise.all(files.map(f => read(f, false))), after = await Promise.all(files.map(f => read(f, true))), all = after.flat();
  // 이름으로 부르는 검사들. 안 바뀐 파일의 검사를 부르던 줄을 뺀 것도 찾으려고 저장소 전체에서 모은다.
  const rest = (await git(cx.root, 'ls-tree', '-r', '--name-only', '-z', cx.diff.head, '--', 'src')).split('\0').filter(p => src.test(p) && !files.some(f => f.path === p));
  const checks = new Set([...before.flat(), ...(await Promise.all(rest.map(async p => blocks(await readFile(join(cx.root, p), 'utf8'))))).flat().map(b => ({ ...b, decides: DECIDES.test(b.text) }))].filter(b => b.decides && /^\w+$/.test(b.name)).map(b => b.name));
  const calls = (b: Block): Set<string> => new Set((b.text.match(/[A-Za-z_]\w*/g) ?? []).filter(w => checks.has(w) && w !== b.name));
  files.forEach((f, i) => {
    const file = after[i].some(b => b.decides) || before[i].some(b => b.decides);
    for (const b of after[i]) {
      const o = before[i].find(x => x.name === b.name); if (o && behaviour(`(${o.text})`) === behaviour(`(${b.text})`)) continue;
      const where = `${b.path}:${b.start}`, now = calls(b), dropped = o ? [...calls(o)].filter(c => !now.has(c)) : [], lost = [...(o?.codes ?? []).filter(c => !b.codes.includes(c)), ...dropped];
      if (b.decides || o?.decides) got.push({ where, name: b.name, codes: b.codes, kind: 'decides', lost });
      else if (dropped.length) got.push({ where, name: b.name, codes: [], kind: 'calls', lost });
      else if (file && o) got.push({ where, name: b.name, codes: [], kind: 'helps', lost: [] });
    }
    // 다른 파일로 옮긴 것은 없어진 것이 아니다.
    for (const o of before[i]) if ((o.decides || calls(o).size) && !after[i].some(b => b.name === o.name) && !all.some(b => behaviour(`(${b.text})`) === behaviour(`(${o.text})`))) got.push({ where: `${o.path} (고치기 전 ${o.start}번째 줄)`, name: o.name, codes: [], kind: 'gone', lost: [...o.codes, ...calls(o)] });
  });
  return { judges: got };
}

/** 확인이 줄거나 없는 테스트를 알리고, 기대값을 고친 테스트를 AI가 볼 것에 넣는다. */
export async function asserts(cx: Cx): Promise<Part> {
  const note: Finding[] = [], expects: Seen['expects'] = [];
  // 테스트가 다른 파일로 옮겨졌어도 같은 이름이면 견준다.
  const old = new Map<string, ReturnType<typeof readAsserts>[number]>(); // 열쇠는 `파일\0이름`과, 다른 파일에서 찾을 때의 이름
  for (const f of cx.diff.files.filter(x => !x.isNew && RUNS.test(x.from))) for (const t of readAsserts(await cx.base(f.from) ?? '')) { old.set(`${f.from}\0${t.label}`, t); old.set(t.label, t); }
  for (const f of live(cx, RUNS)) {
    for (const t of readAsserts(await cx.head(f.path))) {
      if (!has(f, t.start, t.end)) continue;
      const was = old.get(`${f.from}\0${t.label}`) ?? old.get(t.label), where = `${f.path}:${t.start}`;
      if (!t.asserts.length && !t.unknown) note.push({ check: '확인하는 것이 없는 테스트', where, text: `"${t.label}"에 assert가 없어요. 무엇이 맞는지 확인하세요.` });
      if (!was) continue;
      if (was.asserts.some(a => !t.asserts.includes(a))) expects.push({ file: f.path, name: t.label });
      if (t.asserts.length < was.asserts.length && !t.unknown) note.push({ check: '확인이 줄어든 테스트', where, text: `"${t.label}"의 assert가 ${was.asserts.length}개에서 ${t.asserts.length}개로 줄었어요. 확인하던 것이 다른 곳에 남아 있는지 보세요.` });
    }
  }
  return { note, expects };
}

/** 안내 글: 기계가 가릴 수 있는 잘못은 알리고, 바뀐 글은 고치기 전의 글과 짝지어 모은다. */
export async function messages(cx: Cx): Promise<Part> {
  const block: Finding[] = [], note: Finding[] = [], said: Said[] = [], user = /^(src|bin)\//, words = (t: string): Set<string> => new Set(t.match(/[가-힣\w]+/g) ?? []);
  for (const f of live(cx, CODE)) {
    const all = readMessages(await cx.head(f.path)), old = f.isNew ? [] : readMessages(await cx.base(f.from) ?? '').map(m => m.text), fresh = [];
    for (const m of all) { const at = old.indexOf(m.text); if (at >= 0) old.splice(at, 1); else if (has(f, m.start, m.end)) fresh.push(m); }
    for (const m of fresh) {
      const where = `${f.path}:${m.start}`;
      // 손 모델을 읽는 곳(src/vision)의 오류는 저장소에 든 모델이 깨졌을 때만 난다.
      for (const x of faults(m, !user.test(f.path) || f.path.startsWith('src/vision/'))) (x.block ? block : note).push({ check: x.check, where, text: x.text });
      if (!user.test(f.path) || !m.text.trim()) continue;
      // 낱말이 가장 많이 겹치는 옛 글을 "앞"으로 보인다. 보여 주기만 하는 짝이라 틀려도 판정은 바뀌지 않는다.
      const mine = words(m.text), near = old.map((t, i) => { const w = words(t), both = [...w].filter(x => mine.has(x)).length; return { i, score: both / (w.size + mine.size - both || 1) }; }).sort((a, b) => b.score - a.score)[0];
      said.push({ where, ...(near && near.score >= 0.4 ? { was: old.splice(near.i, 1)[0] } : {}), now: m.text });
    }
  }
  // 저장소 전체를 본다. 커밋하지 않은 변경이 없으니, 이번에 안 바뀐 파일은 작업 폴더에서 바로 읽는다.
  const touched = new Set(cx.diff.files.flatMap(f => [f.path, f.from])), read = (path: string, at: (p: string) => Promise<string | null>): Promise<string | null> => touched.has(path) ? at(path) : readFile(join(cx.root, path), 'utf8');
  const lost = async (at: (path: string) => Promise<string | null>, rev: string): Promise<Map<string, Finding>> => {
    const paths = (await git(cx.root, 'ls-tree', '-r', '--name-only', '-z', rev)).split('\0').filter(p => CODE.test(p)), got = new Map<string, Finding>(), known = new Set<string>(), docs = new Set<string>();
    const texts = await Promise.all(paths.map(async p => [p, await read(p, at) ?? ''] as const));
    for (const [p, t] of texts) { for (const n of named(p, t)) known.add(n); if (p === 'src/core/problems.ts') for (const m of readMessages(t)) if (m.kind === 'doc') docs.add(m.name.split('.')[0]); }
    for (const s of Object.keys((JSON.parse(await read('package.json', at) ?? '{}') as { scripts?: object }).scripts ?? {})) known.add(`npm run ${s}`);
    for (const [p, t] of texts) {
      if (docs.size && p.startsWith('src/')) for (const c of usedCodes(t)) if (!c.told && !docs.has(c.code) && !got.has(c.code)) got.set(c.code, { check: '설명 없는 문제 코드', where: `${p}:${c.line}`, text: `${c.code}의 뜻과 고치는 법이 src/core/problems.ts에 없어서 madirig explain이 모른다고 해요. 적으세요.` });
      for (const m of readMessages(t)) for (const x of pointsAt(m)) if (!known.has(x) && !got.has(x)) got.set(x, { check: '없는 것을 가리키는 안내', where: `${p}:${m.start}`, text: `${x}: 받지 않는 옵션이나 스크립트예요. 이름을 바꾸거나 없앴으면 안내도 고치세요.` });
    }
    return got;
  };
  const now = await lost(p => cx.head(p), cx.diff.head);
  if (now.size) { const before = await lost(cx.base, cx.diff.base); for (const [k, v] of now) if (!before.has(k)) (v.check === '설명 없는 문제 코드' ? block : note).push(v); }
  return { block, note, said };
}

/** 명령이 받는 옵션. */
function named(path: string, text: string): string[] {
  const got = new Set<string>();
  if (/^(src\/cli|examples)\//.test(path)) {
    for (const m of text.matchAll(/\boptions(?:\.(?!length\b)([a-z]\w*)|\['([a-z][\w-]*)'\]|, '([a-z][\w-]*)')(?!\w|\()/g)) got.add(`--${m[1] ?? m[2] ?? m[3]}`);
    for (const m of text.matchAll(/\b(?:checkArgs|onlyOptions)\([^;]*?\);|\b(?:RUN|OPTIONS)\b[^=;]*=[^;]*;/g)) for (const a of m[0].matchAll(/\[[^\]]*\]/g)) for (const n of a[0].matchAll(/'(?!options')([a-z][a-z-]+)'/g)) got.add(`--${n[1]}`);
    for (const m of text.matchAll(/\/\^--([a-z][a-z-]+)/g)) got.add(`--${m[1]}`);
  }
  return [...got];
}
export async function documented(cx: Cx): Promise<Part> {
  const old = new Set<string>(), fresh = new Map<string, string>();
  for (const f of cx.diff.files.filter(x => CODE.test(x.path))) {
    if (!f.isNew) for (const n of named(f.from, await cx.base(f.from) ?? '')) old.add(n);
    if (!f.gone) for (const n of named(f.path, await cx.head(f.path))) fresh.set(n, f.path);
  }
  const docs = (await git(cx.root, 'ls-tree', '-r', '--name-only', '-z', cx.diff.head, '--', 'README.md', 'CLAUDE.md', 'docs')).split('\0').filter(Boolean), text = (await Promise.all([...docs, 'src/cli/main.ts'].map(cx.head))).join('\n'); // main.ts에는 madirig help의 글이 있다
  // 저장소에서 일할 때 쓰는 명령(examples/)은 파일 머리의 주석이 설명서다.
  const own = async (path: string): Promise<string> => path.startsWith('examples/') ? [...comments(parse(await cx.head(path))).values()].join('\n') : '', lost: Array<[string, string]> = [];
  for (const [n, path] of fresh) if (!old.has(n) && !new RegExp(`${n}(?![\\w-])`).test(`${text}\n${await own(path)}`)) lost.push([n, path]);
  return { note: lost.map(([n, path]) => ({ check: '설명서에 없음', where: path, text: `새 옵션 ${n}의 쓰는 법이 madirig help, README.md, docs/ 어디에도 없어요. 적으세요.` })) };
}

/** 파일마다 지나간 줄 (lcov). 여러 결과를 한데 모을 수 있다. */
function readLcov(text: string, hits = new Map<string, Map<number, number>>()): Map<string, Map<number, number>> {
  let at = new Map<number, number>();
  for (const l of text.split('\n')) {
    const sf = /^SF:(.+)$/.exec(l), da = /^DA:(\d+),(\d+)/.exec(l);
    if (sf) { const path = sf[1].replaceAll('\\', '/'); at = hits.get(path) ?? new Map<number, number>(); hits.set(path, at); }
    if (da) at.set(Number(da[1]), (at.get(Number(da[1])) ?? 0) + Number(da[2]));
  }
  return hits;
}

/** 전체 테스트가 남긴 lcov에서, 바뀐 줄 가운데 한 번도 지나가지 않은 줄. 합격선은 없다. */
export async function uncovered(cx: Cx, lcov: string): Promise<Part> {
  const hits = new Map<string, Map<number, number>>(), note: Finding[] = [], check = '테스트가 지나가지 않은 줄';
  for (const file of lcov.split(',')) {
    // 고친 뒤에 다시 재지 않은 결과로 견주면 줄이 어긋난다.
    if ((await stat(file)).mtimeMs / 1000 < Number(await git(cx.root, 'log', '-1', '--format=%ct', cx.diff.head))) throw new Error(`${file}은 마지막 커밋보다 먼저 만든 결과예요. npm test -- --coverage=${file}로 다시 만드세요.`);
    readLcov(await readFile(file, 'utf8'), hits);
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

const CHECKS: Record<string, (cx: Cx) => Promise<Part>> = { types, lint, against, untested, skipped, asserts, personal, limits, judges, messages, documented };

/** drawn은 기계가 그린 그림으로 앞뒤를 견주는 일 (compare.ts). 판정에 드는 코드가 바뀌었을 때만, 나머지 검사가 끝난 뒤에 돌린다 (함께 돌리면 서로 느려져 시간 한도에 걸린다).
 * limit은 테스트를 돌리는 일마다의 한도(밀리초). lcov를 주면 지나가지 않은 줄만 본다 (전체 테스트는 나머지 검사와 검수를 마친 뒤 한 번만 돌린다). only는 볼 검사의 이름들. */
export async function review(at_: string, base: string, more: { lcov?: string; only?: string[]; drawn?: () => Promise<Compared>; limit?: number } = {}): Promise<Review> {
  const root = await realpath(at_);
  if ((await git(root, 'status', '--porcelain', '--untracked-files=no')).trim()) throw new Error('커밋하지 않은 변경이 있어요. 커밋한 것만 검수하니, 먼저 커밋하세요.');
  const diff = await readDiff(root, base), seen = new Map<string, Promise<string | null>>();
  if (!diff.files.length) throw new Error(`${base}와 견줄 차이가 없어요. 고친 것을 가지에 커밋했는지, 견줄 곳이 맞는지 보세요.`);
  const at = (rev: string, path: string): Promise<string | null> => { const k = `${rev}:${path}`; if (!seen.has(k)) seen.set(k, fileAt(root, rev, path)); return seen.get(k)!; };
  // 4분: 검수 전체를 5분쯤에 마치려는 임시 한도. 넘긴 테스트는 돌리지 못했다고 적고 증명으로 치지 않는다.
  const cx: Cx = { root, diff, limit: more.limit ?? 240_000, base: p => at(diff.base, p), head: async p => await at(diff.head, p) ?? '' };
const res: Review = { diff, block: [], note: [], proof: [], said: [], limits: [], judges: [], expects: [], asks: [], unproved: [], quiet: !(await codeFiles(cx, /^(src|bin)\//)).length, seconds: {}, code: 0 }, { lcov, only, drawn } = more;
  const checks = Object.entries(lcov ? { coverage: (c: Cx) => uncovered(c, lcov) } : CHECKS).filter(([n]) => !only || only.includes(n));
  const parts = await Promise.all(checks.map(async ([name, check]): Promise<Part> => {
    const t0 = Date.now();
    // 돌지 못한 검사를 통과로 치지 않는다.
    try { return await check(cx); } catch (e) { return { block: [{ check: '돌리지 못한 검사', where: name, text: (e as Error).message }] }; } finally { res.seconds[name] = Math.round((Date.now() - t0) / 100) / 10; }
  }));
  for (const p of parts) { res.block.push(...p.block ?? []); res.note.push(...p.note ?? []); res.proof.push(...p.proof ?? []); res.said.push(...p.said ?? []); res.limits.push(...p.limits ?? []); res.judges.push(...p.judges ?? []); res.expects.push(...p.expects ?? []); res.unproved.push(...p.unproved ?? []); }
  res.asks = (await git(root, 'log', '--no-merges', '--format=%s', `${diff.base}..${diff.head}`)).split('\n').filter(Boolean);
  if (drawn && !lcov) {
    const t0 = Date.now(), moves = !res.quiet || diff.files.some(f => /^((models|native)\/|package-lock\.json$)/.test(f.path));
    try { res.drawn = moves ? await drawn() : 'same_code'; } catch (e) { res.block.push({ check: '돌리지 못한 검사', where: 'drawn', text: (e as Error).message }); }
    if (typeof res.drawn === 'object') for (const n of res.drawn.crashed) res.block.push({ check: '멎은 캐릭터', where: n, text: '기계가 그린 이 그림에서 도구가 결과를 내지 못했어요. npm run compare -- --drawn으로 다시 볼 수 있어요.' });
    res.seconds.drawn = Math.round((Date.now() - t0) / 100) / 10;
  }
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

const list = (all: Finding[]): string => [...new Set(all.map(f => f.check))].map(c => `### ${c}\n\n${all.filter(f => f.check === c).map(f => `- \`${f.where}\` ${f.text}`).join('\n')}\n`).join('\n') || '없어요.\n';
const BEFORE = { fails: '고치기 전에 떨어짐 (좋음)', passes: '고치기 전에도 통과', cannot_load: '고치기 전에는 돌 수 없음 (새로 생긴 것을 부름)', not_run: '돌리지 못함 (증명으로 치지 않아요)' };

const KIND = { decides: '', helps: ' (합격 검사를 돕는 함수)', gone: ' (**없앤 합격 검사**)', calls: ' (합격 검사를 부르던 곳)' };
/** AI가 볼 것. 이번에 바뀐 것만, 바뀐 것이 있는 항목만 적는다. */
export function forAi(r: Review): string[] {
  const got: string[] = [], add = (title: string, lines: string[]): void => { if (lines.length) got.push(`${got.length + 1}. ${title}\n${lines.map(l => `   - ${l}`).join('\n')}`); };
  const news = r.proof.filter(p => !r.expects.some(e => e.file === p.file && e.name === p.name)), shown = news.filter(p => p.before !== 'passes'), idle = news.filter(p => p.before === 'passes');
  if (r.proof.length || r.expects.length || r.unproved.length) add('**새 테스트가 요구와 맞는가.** 요구는 커밋 글이에요. 테스트가 그 요구를 확인하는지, 기대값이 맞는지 봐요.', [
    ...r.asks.map(a => `요구: ${a}`), ...shown.map(p => `\`${p.file}\` ${p.name}${p.before === 'cannot_load' ? ' (전에는 없던 것을 부름)' : p.before === 'not_run' ? ' (돌리지 못함)' : ''}`),
    ...r.expects.map(e => `\`${e.file}\` ${e.name} (**있던 테스트의 기대값을 고침**: 느슨해지지 않았는지)`), ...idle.map(p => `\`${p.file}\` ${p.name} (고치기 전에도 통과: 맞는 입력을 지키는 테스트인지)`),
    ...r.unproved.map(u => `\`${u.where}\` ${u.names.join(', ')}: 바뀌었는데 고치기 전에 떨어지던 테스트가 지나가지 않는 함수. 동작을 안 바꾸는 정리인지, 테스트가 빠진 고침인지`)]);
  add('**바뀐 안내 글이 뜻이 통하는가.**', r.said.map(s => `\`${s.where}\` ${s.was === undefined ? '' : `앞: "${brief(s.was, 200)}" → `}"${brief(s.now, 200)}"`));
  if (typeof r.drawn === 'object') add('**달라진 결과가 맞는 변화인가** (기계가 그린 그림, 앞 → 뒤).', changes(r.drawn));
  add('**바뀐 합격 검사가 알맞은가.** 기준값이 맞는지, 이 고침 때문에 틀린 그림이 피해 합격하는 길이 새로 생겼는지. 여기 적은 함수와 값만 봐요.', [...r.judges.map(j => `\`${j.where}\` ${j.name}${KIND[j.kind]}${j.codes.length ? `: ${j.codes.join(', ')}` : ''}${j.lost.length ? ` (**없어짐**: ${j.lost.join(', ')})` : ''}`),
    ...r.limits.map(l => `기준값 \`${l.where}\` ${l.text}${l.was === undefined ? ' (새 값)' : ` (전에는 ${l.was})`}: ${SOURCE[l.source]}`)]);
  return got;
}

export function toMarkdown(r: Review, base: string, coverageOnly = false): string {
  const files = r.diff.files.filter(f => f.path !== 'package-lock.json'), total = files.reduce((n, f) => n + f.added.size, 0), ai = forAi(r);
  const head = `# 검수 결과: ${base}와 견줌\n\n\`${r.diff.base.slice(0, 7)}\`부터 \`${r.diff.head.slice(0, 7)}\`까지, 파일 ${files.length}개, 더한 줄 ${total}. 막음 ${r.block.length}, 알림 ${r.note.length}.\n\n## 막음\n\n${list(r.block)}\n## 알림\n\n${list(r.note)}`;
  if (coverageOnly) return head;
  const drawn = r.drawn === 'same_code' ? '결과를 만드는 코드가 그대로라 견줄 것이 없어요.' : !r.drawn ? '돌리지 않았어요 (`npm run review -- main --drawn`).' : r.drawn.code === 0 ? `**run의 결과는 같아요.** 그림 ${r.drawn.checked}장의 판정, 묻는 것, 파츠 그림, 뼈대, 조립 그림을 견줬어요. animate, quad, export의 결과는 견주지 않았어요.` : `그림 ${r.drawn.checked}장 가운데 ${changed(r.drawn).length}장이 달라졌어요. 아래 "AI가 볼 것"에 적었어요.`;
  return `${head}
## AI가 볼 것

${ai.length ? `아래에 적은 것만 봐요. 막음과 알림은 도구가 이미 봤어요. ${r.judges.length || r.limits.length ? '검사를 피해 합격하는 길은 바뀐 합격 검사에서만 찾아요.' : r.quiet ? 'src/의 동작이 그대로라서, 피해 합격하는 길은 찾지 않아요.' : '도구가 찾은 합격 검사의 변경은 없어요 (다른 파일에 있는 도움 함수의 식이 바뀐 것은 도구가 못 찾아요).'}${ai.some(a => a.includes('새 테스트가 요구와')) && r.proof.length && !r.proof.some(p => p.before === 'fails') ? ' **고치기 전에 떨어진 테스트가 하나도 없어요.** 새로 생긴 것을 부르거나 돌지 못한 것뿐이라, 테스트가 정말 고침을 보는지 읽어 보세요.' : ''}\n\n${ai.join('\n')}` : `없어요. 테스트, 안내 글, 결과, 합격 검사에서 도구가 찾은 변경이 없어요.${r.quiet ? '' : ' src/의 동작은 바뀌었으니, 고침이 요구와 맞는지는 읽어 보세요.'}`}

## 기계가 그린 그림의 앞뒤

${drawn}

## 새로 쓰거나 고친 테스트가 고치기 전에는 어땠나

${(Object.keys(BEFORE) as Array<keyof typeof BEFORE>).map(k => ({ k, all: r.proof.filter(p => p.before === k) })).filter(x => x.all.length).map(({ k, all }) => `### ${BEFORE[k]}: ${all.length}개\n\n${all.map(p => `- \`${p.file}\` ${p.name}${p.why ? `\n  - ${p.why}` : ''}`).join('\n')}\n`).join('\n') || '돌린 테스트가 없어요.\n'}
아직 보지 않은 것: 테스트가 지나가지 않은 줄 (전체 테스트 뒤에 \`npm run review:coverage\`), 실제 그림의 앞뒤 (\`npm run compare -- <폴더>\`).
`;
}

/** 화면에 보일 짧은 요약. */
export function summary(r: Review, path: string, root: string, seconds: number): string {
  const count = (all: Finding[]): string => [...new Set(all.map(f => f.check))].map(c => `${c} ${all.filter(f => f.check === c).length}`).join(', ') || '없음';
  const before = (Object.keys(BEFORE) as Array<keyof typeof BEFORE>).map(k => [BEFORE[k], r.proof.filter(p => p.before === k).length] as const).filter(([, n]) => n);
  return [`막음 ${r.block.length}: ${count(r.block)}`, ...r.block.slice(0, 10).map(f => `  - ${f.where} ${f.text}`), ...(r.block.length > 10 ? [`  - 그 밖에 ${r.block.length - 10}개`] : []), `알림 ${r.note.length}: ${count(r.note)}`,
    ...(before.length ? [`새 테스트 ${r.proof.length}개: ${before.map(([k, n]) => `${k} ${n}`).join(', ')}`] : []), `AI가 볼 것 ${forAi(r).length}가지. 걸린 시간 ${seconds.toFixed(0)}초. 자세히: ${relative(root, path)}`].join('\n');
}
