// 고치기 전후를 견준다: 실제 그림(npm run compare -- <저장소 밖 폴더>)이나 기계가 그린 그림(--drawn, GitHub에서도 돈다).
// 두 코드로 smoke를 동시에 돌려, 판정, 물은 것, 파츠 그림, 뼈대, 조립 그림이 달라진 캐릭터만 알린다. 하나도 다르지 않으면 AI가 볼 것이 없다.
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import sharp from 'sharp';
import { mark, smoke, type SmokeOptions, type SmokeRow } from '../src/cli/smoke.js';
import { writePng } from '../src/io/image.js';
import { drawPuppetReference, drawPuppetSheet, type PuppetOptions, type PuppetRefOptions } from '../tests/helpers/puppet.js';
import { git, tool, withWorktree } from './git.js';

export interface PartChange { part: string; how: string; image?: string }
export interface Compared { out: string; checked: number; status: Array<{ name: string; before: string; after: string }>; parts: Array<{ name: string; changes: PartChange[] }>; asks: Array<{ name: string; gone: string[]; fresh: string[] }>; rigs: Array<{ name: string; files: string[]; how: string }>; poses: Array<{ name: string; changes: PartChange[] }>; unchecked: string[]; crashed: string[]; code: number }

type Raw = { data: Buffer; width: number; height: number };
const read = async (path: string): Promise<Raw> => { const r = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: r.data, width: r.info.width, height: r.info.height }; };

/** 두 그림에서 눈에 보이는 색이나 투명도가 다른 점. 둘 다 투명한 점의 색은 보지 않는다. 크기가 다르면 왼쪽 위를 맞춰 견준다. */
export async function pictureDiff(before: string, after: string, image: string, box = 256): Promise<string | null> {
  const a = await read(before), b = await read(after), width = Math.max(a.width, b.width), height = Math.max(a.height, b.height), red = Buffer.alloc(width * height * 4);
  const at = (r: Raw, x: number, y: number): number => x < r.width && y < r.height ? r.data.readUInt32BE((y * r.width + x) * 4) : 0;
  let n = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = at(a, x, y), q = at(b, x, y); if (p === q || !((p & 255) | (q & 255))) continue;
    n++; red.writeUInt32BE(0xff0000ff, (y * width + x) * 4);
  }
  const resized = a.width !== b.width || a.height !== b.height; if (!n && !resized) return null;
  // 앞, 뒤, 달라진 점(빨강)을 나란히. 작은 그림 한 장이면 넘겨 보기에 넉넉하다.
  const cells = await Promise.all([a, b, { data: red, width, height }].map(r => sharp(r.data, { raw: { width: r.width, height: r.height, channels: 4 } }).resize(box, box, { fit: 'contain', background: '#00000000', withoutEnlargement: true }).png().toBuffer()));
  await mkdir(dirname(image), { recursive: true });
  await sharp({ create: { width: box * 3 + 16, height: box, channels: 4, background: '#808080' } }).composite(cells.map((input, i) => ({ input, left: i * (box + 8), top: 0 }))).png().toFile(image);
  return `${resized ? `크기 ${a.width}x${a.height} → ${b.width}x${b.height}, ` : ''}다른 점 ${n}개 (${(n / (width * height) * 100).toFixed(2)}%)`;
}

const pngs = async (row: SmokeRow | undefined): Promise<string[]> => row ? (await readdir(join(row.out, 'parts')).catch(() => [])).filter(f => f.endsWith('.png')).sort() : [];
/** 안마다의 조립 그림. */
const posed = async (row: SmokeRow | undefined): Promise<string[]> => row ? (await readdir(row.out, { recursive: true }).catch(() => [] as string[])).map(f => f.replaceAll('\\', '/')).filter(f => /(^|\/)poses\.webp$/.test(f)) : [];
/** 읽지 못한 그림을 같은 것으로 치지 않는다. */
const seen = (before: string, after: string, image: string, box?: number): Promise<string | null> => pictureDiff(before, after, image, box).catch((e: Error) => `견주지 못함 (${e.message.split('\n')[0]})`);
const text = (r: SmokeRow | undefined): string => r ? [r.status, r.reason, ...r.codes].filter(Boolean).join(' ') : '없음';

/** 결과 폴더의 rig.json들. 앞뒤는 결과 폴더가 달라서, 글 안의 그 경로는 지우고 견준다. */
async function rigs(row: SmokeRow | undefined): Promise<Map<string, string>> {
  const got = new Map<string, string>(); if (!row) return got;
  const names = (await readdir(row.out, { recursive: true }).catch(() => [] as string[])).map(f => f.replaceAll('\\', '/')).filter(f => /(^|\/)rig\.json$/.test(f)).sort();
  for (const f of names) got.set(f, (await readFile(join(row.out, f), 'utf8')).replaceAll(JSON.stringify(row.out).slice(1, -1), '<out>'));
  return got;
}

/** 두 rig.json에서 달라진 값의 수와, 가장 크게 달라진 숫자. 반올림만 달라진 것인지 자리가 옮겨진 것인지 이것으로 가른다. */
export function rigDiff(before: string | undefined, after: string | undefined): string {
  if (before === undefined || after === undefined) return before === undefined ? '새로 생김' : '없어짐';
  let numbers = 0, others = 0, most = { gap: 0, at: '' };
  const walk = (a: unknown, b: unknown, at: string): void => {
    if (typeof a === 'number' && typeof b === 'number') { if (a !== b) { numbers++; const gap = Math.abs(a - b); if (gap > most.gap) most = { gap, at }; } return; }
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], at ? `${at}.${k}` : k); return; }
    if (a !== b) others++;
  };
  walk(JSON.parse(before), JSON.parse(after), '');
  return [numbers ? `숫자 ${numbers}곳, 가장 큰 차이 ${Number(most.gap.toPrecision(3))} (${most.at})` : '', others ? `숫자가 아닌 값 ${others}곳` : ''].filter(Boolean).join(', ') || '적는 꼴만 다름';
}

/** 물은 것들. 번호 뒤에 붙는 그림의 지문은 그림이 1점만 달라도 바뀌어서 뺀다. */
async function asked(row: SmokeRow | undefined): Promise<string[]> {
  const text = row ? await readFile(join(row.out, 'questions.json'), 'utf8').catch(() => null) : null;
  return text ? [...new Set((JSON.parse(text) as { questions?: Array<{ id: string }> }).questions?.map(q => q.id.replace(/_[0-9a-z]{8}$/, '')) ?? [])].sort() : [];
}

/** 앞뒤 결과를 견준다. 결과 폴더의 diff/에 달라진 파츠의 그림을 남긴다. */
export async function compareRows(before: SmokeRow[], after: SmokeRow[], out: string): Promise<Compared> {
  const res: Compared = { out, checked: 0, status: [], parts: [], asks: [], rigs: [], poses: [], unchecked: [], crashed: after.filter(r => r.status === 'crashed').map(r => r.name), code: 0 };
  for (const name of new Set([...before, ...after].map(r => r.name))) {
    const a = before.find(r => r.name === name), b = after.find(r => r.name === name), old = await pngs(a), now = await pngs(b), changes: PartChange[] = [];
    // 기준 그림이 없어 돌리지 않은 것은 "달라진 것 없음"이 아니라 견주지 못한 것이다.
    if (a?.status === 'no_reference' || b?.status === 'no_reference') res.unchecked.push(name); else res.checked++;
    const was = await rigs(a), is = await rigs(b), moved = [...new Set([...was.keys(), ...is.keys()])].filter(f => was.get(f) !== is.get(f));
    if (moved.length) res.rigs.push({ name, files: moved, how: moved.map(f => `${moved.length > 1 ? `${f}: ` : ''}${rigDiff(was.get(f), is.get(f))}`).join('; ') });
    const q = await asked(a), p = await asked(b), gone = q.filter(x => !p.includes(x)), fresh = p.filter(x => !q.includes(x)); if (gone.length || fresh.length) res.asks.push({ name, gone, fresh });
    const poses: PartChange[] = [], pa = await posed(a), pb = await posed(b);
    if (a && b) for (const f of [...new Set([...pa, ...pb])].sort()) {
      if (!pa.includes(f) || !pb.includes(f)) { poses.push({ part: f, how: pa.includes(f) ? '없어짐' : '새로 생김' }); continue; }
      const image = join(out, 'diff', name, f.replaceAll('/', '-').replace(/webp$/, 'png')), how = await seen(join(a.out, f), join(b.out, f), image, 512); if (how) poses.push({ part: f, how, image });
    }
    if (poses.length) res.poses.push({ name, changes: poses });
    if (!a || !b || mark(a) !== mark(b)) res.status.push({ name, before: text(a), after: text(b) });
    for (const part of [...new Set([...old, ...now])].sort()) {
      if (!old.includes(part) || !now.includes(part)) { changes.push({ part, how: old.includes(part) ? '없어짐' : '새로 생김' }); continue; }
      const image = join(out, 'diff', name, part), how = await seen(join(a!.out, 'parts', part), join(b!.out, 'parts', part), image); if (how) changes.push({ part, how, image });
    }
    if (changes.length) res.parts.push({ name, changes });
  }
  res.code = changed(res).length || res.unchecked.length || res.crashed.length ? 2 : 0;
  await writeFile(join(out, 'compare.json'), JSON.stringify(res, null, 1));
  return res;
}

/** 달라진 캐릭터의 이름. */
export const changed = (r: Compared): string[] => [...new Set([r.status, r.asks, r.parts, r.rigs, r.poses].flatMap(l => l.map(x => x.name)))];
/** 달라진 것을 캐릭터마다 한 줄씩. */
export function changes(r: Compared): string[] {
  return changed(r).map(n => {
    const s = r.status.find(x => x.name === n), q = r.asks.find(x => x.name === n), g = r.rigs.find(x => x.name === n), p = r.parts.find(x => x.name === n), c = r.poses.find(x => x.name === n);
    return `${n}: ${[s && `판정 ${s.before} → ${s.after}`, q && `묻는 것 ${[...q.gone.map(x => `-${x}`), ...q.fresh.map(x => `+${x}`)].join(', ')}`, p && `파츠 그림 ${p.changes.map(x => `${x.part} ${x.how}`).join(', ')}`, g && `뼈대 ${g.how}`, c && `조립 그림 ${c.changes.map(x => `${x.part} ${x.how}`).join(', ')}`].filter(Boolean).join('. ')}`;
  });
}

/** 기계가 그린 그림. 실제 그림은 GitHub에 올릴 수 없어서 이것으로 견준다. 합격까지 가는 그림은 한 장에 1분쯤 걸려, 서로 다른 길을 지나는 것만 둔다. */
const DRAWN: Record<string, [PuppetOptions, PuppetRefOptions?]> = {
  props: [{ prop: true, hat: true, marks: true }], // 소품과 모자를 붙일 곳
  white: [{ background: 'white', whiteSleeves: true }], // 흰 배경 지우기와 흰 소매
  trousers: [{ trousers: true, sleeves: true }], // 넓은 소매와 바지, 발목 찾기
  cut_arm: [{ cutArmTop: true }], // 이음매가 모자란 팔과 수정 가이드
  mirrored_arm: [{ marks: true, mirror: ['arm_R'] }], // 막아야 하는 그림: 뒤집힌 팔
  bent_back: [{ bentArm: 'backward' }], // 막아야 하는 그림: 거꾸로 꺾인 팔꿈치
};
export async function drawSheets(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const [name, [sheet, ref]] of Object.entries(DRAWN)) { await writePng(join(dir, `${name}_parts.png`), drawPuppetSheet(sheet)); await writePng(join(dir, `${name}_ref.png`), drawPuppetReference(sheet, ref)); }
}
/** 기계가 그린 그림으로 앞뒤를 견준다. 두 코드에 같은 그림을 준다 (그림은 지금 코드가 그린다). */
export async function compareDrawn(root: string, base: string, o: { out?: string; jobs?: number } = {}, log?: (m: string) => void): Promise<Compared> {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-drawn-')); await drawSheets(dir);
  try { return await compare(root, base, { ...o, dir }, log); } finally { await rm(dir, { recursive: true, force: true }); }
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
