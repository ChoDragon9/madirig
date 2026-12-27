// 검수 도구가 git에서 읽는 것: 바뀐 줄, 어느 때의 파일, 고치기 전 코드로 만든 임시 작업 폴더.
import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** code가 null이면 끝까지 돌지 못한 것이다 (한도를 넘겨 끊었거나 신호로 죽음). node --test는 끊겨도 스스로 1을 내서, 끊은 쪽이 가려야 한다. */
export interface Out { code: number | null; out: string; err: string }
export const exec = (cmd: string, args: string[], cwd: string, more: { timeout?: number; env?: NodeJS.ProcessEnv } = {}): Promise<Out> => new Promise(done => {
  // 한도를 넘겨 끊을 때 자식까지 같이 끊는다. 부모만 끊으면 멈춘 테스트가 남아 CPU를 계속 쓴다.
  const group = process.platform !== 'win32', child = spawn(cmd, args, { cwd, env: more.env, detached: group });
  let out = '', err = '', killed = false, settled = false;
  const finish = (code: number | null): void => { if (!settled) { settled = true; if (timer) clearTimeout(timer); done({ code: killed ? null : code, out, err }); } };
  const timer = more.timeout === undefined ? undefined : setTimeout(() => {
    killed = true;
    try { if (group && child.pid) process.kill(-child.pid, 'SIGTERM'); else child.kill('SIGTERM'); } catch { /* 이미 끝남 */ }
    setTimeout(() => { if (settled) return; try { if (group && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* 이미 끝남 */ } finish(null); }, 2000).unref();
  }, more.timeout);
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', (d: string) => { if (out.length < (1 << 28)) out += d; }); child.stderr.on('data', (d: string) => { if (err.length < (1 << 28)) err += d; });
  child.on('error', e => { err ||= e.message; finish(null); });
  child.on('close', code => finish(code));
});
/** 저장소에 설치된 도구를 Node로 바로 부른다 (Windows에서는 npx를 execFile로 부를 수 없다). */
export const tool = (root: string, bin: string, args: string[], cwd = root): Promise<Out> => exec(process.execPath, [join(root, 'node_modules', bin), ...args], cwd);

export async function git(root: string, ...args: string[]): Promise<string> {
  const r = await exec('git', ['-c', 'core.quotePath=false', ...args], root);
  if (r.code !== 0) throw new Error(`git ${args[0]}: ${r.err.trim()}`);
  return r.out;
}

/** 파일 하나의 바뀜. added는 새 줄 번호와 글, cuts는 지운 줄이 있던 자리(그 앞 줄의 번호). from은 이름이 바뀌기 전의 이름. */
export interface FileDiff { path: string; from: string; added: Map<number, string>; removed: number; cuts: number[]; binary: boolean; isNew: boolean; gone: boolean; retyped?: boolean }
export interface Diff { base: string; head: string; files: FileDiff[] }

/** base와 갈라진 곳부터 HEAD까지 바뀐 것. */
export async function readDiff(root: string, base: string): Promise<Diff> {
  const from = (await git(root, 'merge-base', base, 'HEAD')).trim(), head = (await git(root, 'rev-parse', 'HEAD')).trim();
  const names = (await git(root, 'diff', '--name-status', '-M', '-z', from, head)).split('\0'), files: FileDiff[] = [];
  for (let i = 0; i + 1 < names.length;) {
    const kind = names[i++], old = names[i++], path = kind.startsWith('R') ? names[i++] : old;
    files.push({ path, from: old, added: new Map(), removed: 0, cuts: [], binary: false, isNew: kind === 'A', gone: kind === 'D', ...(kind === 'T' ? { retyped: true } : {}) });
  }
  // 파일마다 한 덩이씩, --name-status와 같은 차례로 나온다. 덩이 안에서는 줄 수를 세어 읽어, 내용이 `+++`로 시작해도 헷갈리지 않는다.
  const lines = (await git(root, 'diff', '-M', '-U0', '--no-color', '--no-ext-diff', from, head)).split('\n');
  let file = -1, at = 0, plus = 0, minus = 0, second = false;
  for (const line of lines) {
    if (minus > 0 && line.startsWith('-')) { minus--; continue; }
    if (plus > 0 && line.startsWith('+')) { plus--; files[file].added.set(at++, line.slice(1)); continue; }
    // 링크로 바뀌는 것처럼 종류가 바뀐 파일은 지우고 새로 넣는 두 덩이로 나온다.
    if (line.startsWith('diff --git ')) { if (files[file]?.retyped && !second) second = true; else { file++; second = false; } continue; }
    if (line.startsWith('Binary files ')) files[file].binary = true;
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line); if (!h) continue;
    minus = Number(h[1] ?? 1); at = Number(h[2]); plus = Number(h[3] ?? 1);
    files[file].removed += minus; if (!plus) files[file].cuts.push(at);
  }
  return { base: from, head, files };
}

/** 어느 때의 파일 내용. 그때 없던 파일은 null. */
export async function fileAt(root: string, rev: string, path: string): Promise<string | null> {
  const r = await exec('git', ['show', `${rev}:${path}`], root); return r.code === 0 ? r.out : null;
}

/** 어느 커밋이 더한 줄이나 파일. line은 그 커밋에서의 줄 번호. text가 null이면 바이너리 파일이고, line이 0이면 새로 생긴 파일이다. */
export interface Added { commit: string; path: string; line: number; text: string | null }

/** from 뒤의 커밋이 저마다 더한 것. 뒤 커밋에서 지웠어도 올리면 이력에 남는다. 합친 커밋은 저절로 합친 결과에서 더 고친 것만 본다. */
export async function history(root: string, from: string, head: string): Promise<Added[]> {
  const out = await git(root, 'log', '-p', '-U0', '-M', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', '--diff-merges=remerge', '--format=%x00%h', `${from}..${head}`);
  const got: Added[] = [];
  let commit = '', path = '', isNew = false, at = 0, plus = 0, minus = 0;
  for (const line of out.split('\n')) {
    if (minus > 0 && line.startsWith('-')) { minus--; continue; }
    if (plus > 0 && line.startsWith('+')) { plus--; got.push({ commit, path, line: at++, text: line.slice(1) }); continue; }
    if (line.startsWith('\0')) { commit = line.slice(1); continue; }
    if (line.startsWith('diff --git ')) { isNew = false; continue; }
    if (line.startsWith('new file mode')) { isNew = true; continue; }
    const bin = /^Binary files .* and b\/(.+) differ$/.exec(line); if (bin) { got.push({ commit, path: bin[1], line: 0, text: null }); continue; }
    if (line.startsWith('+++ b/')) { path = line.slice(6).replace(/\t$/, ''); if (isNew) got.push({ commit, path, line: 0, text: '' }); continue; }
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line); if (!h) continue;
    minus = Number(h[1] ?? 1); at = Number(h[2]); plus = Number(h[3] ?? 1);
  }
  return got;
}

/** 검수할 때 견줄 곳 (GitHub에서). PR은 합칠 가지, main이 아닌 가지는 main이라 가지 전체를 다시 본다.
 * main은 검수를 마지막으로 통과한 커밋이다. 막힌 뒤에 다른 것을 올려도 막힌 커밋이 계속 견줌에 들어가, 빨강이 저절로 초록이 되지 않는다. */
export async function ciBase(root: string, o: { prBase?: string; branch: string; start: string; passed: (sha: string) => Promise<boolean> }): Promise<string> {
  if (o.prBase) return `origin/${o.prBase}`;
  if (o.branch !== 'main') return 'origin/main';
  const before = (await git(root, 'rev-list', '--first-parent', '--max-count=200', 'HEAD')).split('\n').filter(Boolean).slice(1);
  for (const sha of before) if (await o.passed(sha)) return sha;
  await git(root, 'cat-file', '-e', `${o.start}^{commit}`);
  return o.start;
}

/** rev의 코드를 임시 폴더에 꺼내 쓰고 지운다. 설치된 도구는 지금 저장소의 것을 같이 쓴다. */
export async function withWorktree<T>(root: string, rev: string, use: (dir: string) => Promise<T>): Promise<T> {
  // Node는 파일을 링크를 푼 경로로 알려 줘서 (macOS의 임시 폴더는 링크다), 같은 모양의 경로를 쓴다.
  const dir = join(await realpath(await mkdtemp(join(tmpdir(), 'madirig-base-'))), 'repo'), modules = join(dir, 'node_modules');
  await git(root, 'worktree', 'add', '--detach', dir, rev);
  try {
    await symlink(join(root, 'node_modules'), modules, 'junction');
    return await use(dir);
  } finally {
    await rm(modules, { force: true }); // 이어 둔 것만 지운다. 설치된 도구는 그대로 있다.
    await exec('git', ['worktree', 'remove', '--force', dir], root);
    await rm(join(dir, '..'), { recursive: true, force: true });
  }
}
