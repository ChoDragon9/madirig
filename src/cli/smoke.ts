// 실제 그림으로 돌려 보는 점검. 그림은 저장소에 넣지 않고 밖의 폴더에 둔다 (npm run smoke -- <폴더>).
// 캐릭터마다 madirig를 따로 띄워 run을 돌린다. 도구가 멎거나 결과를 못 내는지, 앞서 남긴 결과와 달라졌는지를 본다.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsonPath } from '../io/paths.js';
import { isDir, isFile } from './resultdir.js';
import type { Question } from './report.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** crashed: 결과를 내지 못함. no_reference: 견줄 기준 그림이 없어 돌리지 않음. 나머지는 run의 상태 그대로. */
export interface SmokeRow { name: string; code: number | null; status: string; reason?: string; codes: string[]; unseen: number; seconds: number; out: string; error?: string }
export interface SmokeOptions { dir: string; refs?: string; out?: string; expect?: string; only?: string[]; jobs?: number; noVision?: boolean; maxRefine?: number; /** 체형 종류 (--body, 필수). */ body?: string; /** 손 종류 (--hand-kind). 없으면 bare로 돌린다 (점검용). */ handKind?: string; /** 이 저장소 폴더의 빌드로 돌린다 (고치기 전 코드와 견줄 때). 없으면 지금 코드. */ root?: string }
export interface SmokeResult { status: 'ok' | 'problem'; out: string; summary: string; checked: number; rows: SmokeRow[]; problems: string[]; changed: string[]; note: string }
type Sheet = { name: string; sheet: string; ref: string | null };

const inRepo = (path: string): boolean => { const r = relative(ROOT, path); return !r.startsWith('..') && !isAbsolute(r); };

/** <이름>_parts.png와 짝이 되는 <이름>_ref.png를 찾는다. 하위 폴더도 보고, refs를 주면 그 폴더의 같은 자리나 같은 이름에서 찾는다. */
export async function findSheets(dir: string, refs = dir): Promise<Sheet[]> {
  const list = async (d: string): Promise<string[]> => (await readdir(d, { recursive: true })).map(f => jsonPath(f)).sort();
  const files = await list(dir), refFiles = await list(refs);
  return files.filter(f => /_parts\.(png|webp)$/i.test(f)).map(f => {
    const name = f.replace(/_parts\.(png|webp)$/i, ''), isRef = (r: string, n: string): boolean => new RegExp('_ref\\.(png|webp|jpe?g)$', 'i').test(r) && r.replace(/_ref\.[a-z]+$/i, '') === n;
    const same = refFiles.find(r => isRef(r, name)), loose = refFiles.filter(r => isRef(basename(r), basename(name)));
    // 이름만 같은 기준 그림이 여럿이면 넘겨짚지 않는다.
    const ref = same ?? (loose.length === 1 ? loose[0] : undefined);
    return { name, sheet: join(dir, f), ref: ref ? join(refs, ref) : null };
  });
}

type Line = { status?: string; reason?: string; error?: string; anatomy?: Array<{ part: string; code?: string }>; problems?: string[] };
async function madirig(args: string[], root = ROOT): Promise<{ code: number | null; line: Line | null; err: string }> {
  return new Promise(done => {
    execFile(process.execPath, [join(root, 'bin', 'madirig.js'), ...args], { maxBuffer: 1 << 26 }, (e, stdout, stderr) => {
      let line: Line | null = null; try { line = JSON.parse(stdout.trim().split('\n').pop() ?? '') as Line; } catch { /* 결과 줄이 없다 */ }
      done({ code: e ? (typeof e.code === 'number' ? e.code : null) : 0, line, err: stderr.trim().split('\n').slice(-3).join(' ') });
    });
  });
}

async function one(s: Sheet, o: SmokeOptions, out: string): Promise<SmokeRow> {
  const t0 = Date.now(), dir = join(out, s.name), row: SmokeRow = { name: s.name, code: null, status: 'no_reference', codes: [], unseen: 0, seconds: 0, out: dir };
  if (!s.ref) return { ...row, error: `${basename(s.name)}_ref.png가 없거나 여럿이에요` };
  await mkdir(dir, { recursive: true });
  const ans = join(out, `${s.name}.answers.json`), args = ['run', s.sheet, '--ref', s.ref, '--out', dir, '--no-ask', '--no-preview', '--body', o.body ?? 'teen', '--hand-kind', o.handKind ?? 'bare', ...(o.noVision ? ['--no-vision'] : []), ...(o.maxRefine !== undefined ? ['--max-refine', String(o.maxRefine)] : [])];
  let r = await madirig(args, o.root);
  // 그림을 보고 답할 질문에서만 멈췄으면, 보지 않은 채 ok로 채워 리깅까지 돌려 본다. 도구가 도는지 보려는 것이라 이 결과는 합격이 아니다.
  if (r.code === 3 && r.line?.reason === 'ANATOMY_CHECK_NEEDED') {
    const qs = (JSON.parse(await readFile(join(dir, 'questions.json'), 'utf8')) as { questions: Question[] }).questions.filter(q => q.id.startsWith('look_') && !q.answered);
    row.unseen = qs.length;
    if (qs.length) { await writeFile(ans, JSON.stringify({ checks: Object.fromEntries(qs.map(q => [q.id, 'ok'])) }, null, 1)); r = await madirig([...args, '--answers', ans], o.root); }
  }
  row.code = r.code; row.seconds = Math.round((Date.now() - t0) / 100) / 10;
  row.codes = [...new Set([...(r.line?.anatomy ?? []).map(i => `${i.part}:${i.code ?? ''}`), ...(r.line?.problems ?? [])])].sort();
  if (r.line?.reason) row.reason = r.line.reason;
  if (!r.line || r.code === null || r.code === 1 || !await isFile(join(dir, 'report.json'))) { row.status = 'crashed'; row.error = r.line?.error ?? (r.err || '결과를 내지 못했어요'); }
  else row.status = r.line.status ?? 'unknown';
  return row;
}

/** 견줄 때 보는 것. 시간과 폴더는 돌릴 때마다 다르다. */
export const mark = (r: SmokeRow): string => JSON.stringify([r.status, r.reason ?? null, r.codes]);
const BAD = new Set(['crashed', 'no_reference', 'blocked', 'below', 'fail', 'error', 'unknown']);

export async function smoke(o: SmokeOptions, log: (m: string) => void = () => {}): Promise<SmokeResult> {
  for (const d of [o.dir, ...(o.refs ? [o.refs] : [])]) {
    if (!await isDir(d)) throw new Error(`폴더가 없어요: ${d}`);
    if (inRepo(await realpath(d))) throw new Error(`그림 폴더가 저장소 안에 있어요: ${d}. 실제 그림이 저장소에 올라가지 않게 밖에 두세요.`);
  }
  if (o.out && inRepo(resolve(o.out))) throw new Error(`결과 폴더가 저장소 안에 있어요: ${o.out}. 결과에도 그림이 들어가니 밖에 두세요.`);
  const all = await findSheets(o.dir, o.refs), miss = (o.only ?? []).filter(n => !all.some(s => s.name === n || basename(s.name) === n));
  if (miss.length) throw new Error(`없는 이름이에요: ${miss.join(', ')}`);
  const sheets = o.only ? all.filter(s => o.only!.includes(s.name) || o.only!.includes(basename(s.name))) : all;
  if (!sheets.length) throw new Error(`<이름>_parts.png가 없어요: ${o.dir}`);
  const before = o.expect ? (JSON.parse(await readFile(o.expect, 'utf8')) as { rows: SmokeRow[] }).rows : null;
  const out = o.out ? resolve(o.out) : await mkdtemp(join(tmpdir(), 'madirig-smoke-'));
  await mkdir(out, { recursive: true });

  const rows: SmokeRow[] = new Array(sheets.length); let next = 0;
  const work = async (): Promise<void> => { while (next < sheets.length) { const i = next++; const r = rows[i] = await one(sheets[i], o, out); log(`[smoke] ${r.name}: ${r.status}${r.reason ? ` ${r.reason}` : ''} ${r.codes.join(', ')} (${r.seconds}초)${r.error ? ` ${r.error}` : ''}`); } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.jobs ?? availableParallelism(), sheets.length)) }, work));

  // 앞선 결과를 주면 거기서 달라진 것이 문제다 (원래 막히던 그림은 그대로 막혀야 한다). 안 주면 막히거나 떨어진 것을 모두 문제로 알린다.
  const changed = before ? [
    ...rows.filter(r => { const b = before.find(x => x.name === r.name); return !b || mark(b) !== mark(r); }).map(r => r.name),
    ...(o.only ? [] : before.filter(b => !rows.some(r => r.name === b.name)).map(b => b.name)),
  ] : [];
  const problems = rows.filter(r => r.status === 'crashed' || (!before && BAD.has(r.status))).map(r => r.name);
  const summary = join(out, 'smoke.json');
  const res: SmokeResult = { status: problems.length || changed.length ? 'problem' : 'ok', out, summary, checked: rows.length, rows, problems, changed, note: '눈으로 볼 질문은 보지 않고 ok로 채웠어요 (unseen). 도구가 끝까지 도는지 본 것이고, 리그가 합격이라는 뜻이 아니에요.' };
  await writeFile(summary, JSON.stringify(res, null, 1));
  return res;
}
