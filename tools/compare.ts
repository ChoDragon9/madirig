// 실제 그림에서 고치기 전후를 견준다 (npm run compare -- <저장소 밖 폴더>). 두 코드로 smoke를 동시에 돌려, 판정과 파츠 그림이 달라진 캐릭터를 알린다.
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import sharp from 'sharp';
import { mark, smoke, type SmokeOptions, type SmokeRow } from '../src/cli/smoke.js';
import { git, tool, withWorktree } from './git.js';

export interface PartChange { part: string; how: string; image?: string }
export interface Compared { out: string; checked: number; status: Array<{ name: string; before: string; after: string }>; parts: Array<{ name: string; changes: PartChange[] }>; rigs: Array<{ name: string; files: string[] }>; unchecked: string[]; crashed: string[]; code: number }

type Raw = { data: Buffer; width: number; height: number };
const read = async (path: string): Promise<Raw> => { const r = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: r.data, width: r.info.width, height: r.info.height }; };

/** 두 그림에서 눈에 보이는 색이나 투명도가 다른 점. 둘 다 투명한 점의 색은 보지 않는다. 크기가 다르면 왼쪽 위를 맞춰 견준다. */
export async function pictureDiff(before: string, after: string, image: string): Promise<string | null> {
  const a = await read(before), b = await read(after), width = Math.max(a.width, b.width), height = Math.max(a.height, b.height), red = Buffer.alloc(width * height * 4);
  const at = (r: Raw, x: number, y: number): number => x < r.width && y < r.height ? r.data.readUInt32BE((y * r.width + x) * 4) : 0;
  let n = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = at(a, x, y), q = at(b, x, y); if (p === q || !((p & 255) | (q & 255))) continue;
    n++; red.writeUInt32BE(0xff0000ff, (y * width + x) * 4);
  }
  const resized = a.width !== b.width || a.height !== b.height; if (!n && !resized) return null;
  // 앞, 뒤, 달라진 점(빨강)을 나란히. 작은 그림 한 장이면 넘겨 보기에 넉넉하다.
  const box = 256, cells = await Promise.all([a, b, { data: red, width, height }].map(r => sharp(r.data, { raw: { width: r.width, height: r.height, channels: 4 } }).resize(box, box, { fit: 'contain', background: '#00000000', withoutEnlargement: true }).png().toBuffer()));
  await mkdir(dirname(image), { recursive: true });
  await sharp({ create: { width: box * 3 + 16, height: box, channels: 4, background: '#808080' } }).composite(cells.map((input, i) => ({ input, left: i * (box + 8), top: 0 }))).png().toFile(image);
  return `${resized ? `크기 ${a.width}x${a.height} → ${b.width}x${b.height}, ` : ''}다른 점 ${n}개 (${(n / (width * height) * 100).toFixed(2)}%)`;
}

const pngs = async (row: SmokeRow | undefined): Promise<string[]> => row ? (await readdir(join(row.out, 'parts')).catch(() => [])).filter(f => f.endsWith('.png')).sort() : [];
const text = (r: SmokeRow | undefined): string => r ? [r.status, r.reason, ...r.codes].filter(Boolean).join(' ') : '없음';

/** 결과 폴더의 rig.json들. 앞뒤는 결과 폴더가 달라서, 글 안의 그 경로는 지우고 견준다. */
async function rigs(row: SmokeRow | undefined): Promise<Map<string, string>> {
  const got = new Map<string, string>(); if (!row) return got;
  const names = (await readdir(row.out, { recursive: true }).catch(() => [] as string[])).map(f => f.replaceAll('\\', '/')).filter(f => /(^|\/)rig\.json$/.test(f)).sort();
  for (const f of names) got.set(f, (await readFile(join(row.out, f), 'utf8')).replaceAll(JSON.stringify(row.out).slice(1, -1), '<out>'));
  return got;
}

/** 앞뒤 결과를 견준다. 결과 폴더의 diff/에 달라진 파츠의 그림을 남긴다. */
export async function compareRows(before: SmokeRow[], after: SmokeRow[], out: string): Promise<Compared> {
  const res: Compared = { out, checked: 0, status: [], parts: [], rigs: [], unchecked: [], crashed: after.filter(r => r.status === 'crashed').map(r => r.name), code: 0 };
  for (const name of new Set([...before, ...after].map(r => r.name))) {
    const a = before.find(r => r.name === name), b = after.find(r => r.name === name), old = await pngs(a), now = await pngs(b), changes: PartChange[] = [];
    // 기준 그림이 없어 돌리지 않은 것은 "달라진 것 없음"이 아니라 견주지 못한 것이다.
    if (a?.status === 'no_reference' || b?.status === 'no_reference') res.unchecked.push(name); else res.checked++;
    const was = await rigs(a), is = await rigs(b), moved = [...new Set([...was.keys(), ...is.keys()])].filter(f => was.get(f) !== is.get(f));
    if (moved.length) res.rigs.push({ name, files: moved });
    if (!a || !b || mark(a) !== mark(b)) res.status.push({ name, before: text(a), after: text(b) });
    for (const part of [...new Set([...old, ...now])].sort()) {
      if (!old.includes(part) || !now.includes(part)) { changes.push({ part, how: old.includes(part) ? '없어짐' : '새로 생김' }); continue; }
      const image = join(out, 'diff', name, part), how = await pictureDiff(join(a!.out, 'parts', part), join(b!.out, 'parts', part), image); if (how) changes.push({ part, how, image });
    }
    if (changes.length) res.parts.push({ name, changes });
  }
  res.code = res.status.length || res.parts.length || res.rigs.length || res.unchecked.length || res.crashed.length ? 2 : 0;
  await writeFile(join(out, 'compare.json'), JSON.stringify(res, null, 1));
  return res;
}

export async function compare(root: string, base: string, o: Omit<SmokeOptions, 'expect' | 'root'>, log: (m: string) => void = () => {}): Promise<Compared> {
  const out = o.out ? resolve(o.out) : await mkdtemp(join(tmpdir(), 'madirig-compare-')), jobs = Math.ceil((o.jobs ?? availableParallelism()) / 2);
  const now = smoke({ ...o, jobs, out: join(out, 'after') }, m => log(`뒤 ${m}`)); now.catch(() => {}); // 아래에서 기다린다. 폴더가 틀렸으면 거기서 멈춘다.
  return withWorktree(root, (await git(root, 'merge-base', base, 'HEAD')).trim(), async dir => {
    const built = await tool(root, 'typescript/bin/tsc', ['-p', dir], dir); if (built.code !== 0) throw new Error(`${base}를 빌드하지 못했어요: ${built.out.slice(0, 500)}`);
    const [a, b] = await Promise.all([smoke({ ...o, jobs, out: join(out, 'before'), root: dir }, m => log(`앞 ${m}`)), now]);
    return compareRows(a.rows, b.rows, out);
  });
}
