// 검수 도구가 git에서 읽는 것: 바뀐 줄, 어느 때의 파일, 고치기 전 코드로 만든 임시 작업 폴더.
import { execFile } from 'node:child_process';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Out { code: number | null; out: string; err: string }
export const exec = (cmd: string, args: string[], cwd: string, more: { timeout?: number; env?: NodeJS.ProcessEnv } = {}): Promise<Out> => new Promise(done => {
  execFile(cmd, args, { cwd, maxBuffer: 1 << 28, ...more }, (e, out, err) => done({ code: e ? (typeof e.code === 'number' ? e.code : null) : 0, out, err: err || (e && typeof e.code !== 'number' ? e.message : '') }));
});
/** 저장소에 설치된 도구를 Node로 바로 부른다 (Windows에서는 npx를 execFile로 부를 수 없다). */
export const tool = (root: string, bin: string, args: string[], cwd = root): Promise<Out> => exec(process.execPath, [join(root, 'node_modules', bin), ...args], cwd);

export async function git(root: string, ...args: string[]): Promise<string> {
  const r = await exec('git', ['-c', 'core.quotePath=false', ...args], root);
  if (r.code !== 0) throw new Error(`git ${args[0]}: ${r.err.trim()}`);
  return r.out;
}

/** 파일 하나의 바뀜. added는 새 줄 번호와 글, cuts는 지운 줄이 있던 자리(그 앞 줄의 번호). from은 이름이 바뀌기 전의 이름. */
export interface FileDiff { path: string; from: string; added: Map<number, string>; removed: number; cuts: number[]; binary: boolean; isNew: boolean; gone: boolean }
export interface Diff { base: string; head: string; files: FileDiff[] }

/** base와 갈라진 곳부터 HEAD까지 바뀐 것. */
export async function readDiff(root: string, base: string): Promise<Diff> {
  const from = (await git(root, 'merge-base', base, 'HEAD')).trim(), head = (await git(root, 'rev-parse', 'HEAD')).trim();
  const names = (await git(root, 'diff', '--name-status', '-M', '-z', from, head)).split('\0'), files: FileDiff[] = [];
  for (let i = 0; i + 1 < names.length;) {
    const kind = names[i++], old = names[i++], path = kind.startsWith('R') ? names[i++] : old;
    files.push({ path, from: old, added: new Map(), removed: 0, cuts: [], binary: false, isNew: kind === 'A', gone: kind === 'D' });
  }
  // 파일마다 한 덩이씩, --name-status와 같은 차례로 나온다. 덩이 안에서는 줄 수를 세어 읽어, 내용이 `+++`로 시작해도 헷갈리지 않는다.
  const lines = (await git(root, 'diff', '-M', '-U0', '--no-color', '--no-ext-diff', from, head)).split('\n');
  let file = -1, at = 0, plus = 0, minus = 0;
  for (const line of lines) {
    if (minus > 0 && line.startsWith('-')) { minus--; continue; }
    if (plus > 0 && line.startsWith('+')) { plus--; files[file].added.set(at++, line.slice(1)); continue; }
    if (line.startsWith('diff --git ')) { file++; continue; }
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

/** rev의 코드를 임시 폴더에 꺼내 쓰고 지운다. 설치된 도구는 지금 저장소의 것을 같이 쓴다. */
export async function withWorktree<T>(root: string, rev: string, use: (dir: string) => Promise<T>): Promise<T> {
  const dir = join(await mkdtemp(join(tmpdir(), 'madirig-base-')), 'repo'), modules = join(dir, 'node_modules');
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
