// 테스트에 쓰는 실제 그림: 깨뜨려 두고 읽을 때 되돌리는 것(tests/helpers/hidden.ts, npm run hide-image)과, tests/images/에 두는 것의 약속.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { EXT, HEAD, hide, IMAGES, show } from './helpers/hidden.js';
import { drawPuppetReference } from './helpers/puppet.js';
import { imageInfo, readRaster, writePng } from '../src/io/image.js';

const temp = (): Promise<string> => mkdtemp(join(tmpdir(), 'madirig-images-'));

test('깨뜨린 그림: 되돌리면 한 바이트도 다르지 않고, 깨뜨린 파일은 그림으로 열리지 않는다', async () => {
  const dir = await temp(), png = join(dir, 'puppet.png'), made = join(dir, `puppet.png${EXT}`);
  await writePng(png, drawPuppetReference({}));
  const cli = (...args: string[]): Promise<number> => new Promise(done => execFile(process.execPath, [join(IMAGES, '..', '..', 'examples', 'hide-image.mjs'), ...args], e => done(e ? Number(e.code) : 0)));
  assert.equal(await cli(png, `--to=${dir}`), 0);
  const image = await readFile(png), hidden = await readFile(made);
  await assert.rejects(imageInfo(made)); await assert.rejects(readRaster(made));
  // 이름표를 떼어 내도 그림이 아니다. 그림의 첫 글자나 색 정보 같은 알아볼 수 있는 조각도 남지 않는다.
  const bare = join(dir, 'bare.png'); await writeFile(bare, hidden.subarray(HEAD.length + 8)); await assert.rejects(imageInfo(bare));
  for (const word of ['PNG', 'IHDR', 'IDAT', 'IEND']) { assert.ok(image.includes(word)); assert.ok(!hidden.includes(word), word); }
  assert.ok(show(hidden).equals(image));
  assert.equal(await cli(png, `--to=${dir}`), 1, '이미 있는 파일을 덮어쓰지 않는다'); assert.equal(await cli(), 1);
});

test('깨뜨린 그림: 빈 파일과 길이가 어중간한 파일도 되돌리고, 상한 파일과 깨뜨리지 않은 파일은 읽지 않고 알린다', () => {
  for (const n of [0, 1, 31, 32, 33, 1000]) { const b = Buffer.from(Array.from({ length: n }, (_, i) => (i * 7) & 255)); assert.ok(show(hide(b)).equals(b), String(n)); }
  const bad = hide(Buffer.from('hello')); bad[bad.length - 1] ^= 1;
  assert.throws(() => show(bad, 'x'), /x: 파일이 상해서/); assert.throws(() => show(bad.subarray(0, HEAD.length + 3)), /상해서/); assert.throws(() => show(Buffer.from('그냥 그림')), /깨뜨려 둔 그림이 아니에요/);
});

/** 테스트 폴더의 images/에서 약속을 어긴 파일: 어느 테스트도 hiddenImage('<이름>')으로 읽지 않거나, 깨뜨리지 않은 것. */
async function wrong(dir: string): Promise<string[]> {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter(f => f.isFile()).map(f => join(f.parentPath, f.name)), out: string[] = [];
  const code = (await Promise.all(files.filter(f => f.endsWith('.test.ts') && basename(f) !== 'images.test.ts').map(f => readFile(f, 'utf8')))).join('\n');
  for (const f of files.filter(x => x.startsWith(join(dir, 'images') + sep))) {
    if (!code.includes(`hiddenImage('${basename(f)}')`)) out.push(`${basename(f)}: 쓰는 테스트 없음`);
    try { show(await readFile(f)); if (!f.endsWith(EXT)) throw new Error('이름'); } catch { out.push(`${basename(f)}: 깨뜨리지 않음`); }
  }
  return out.sort();
}

test('테스트 그림: tests/images/의 그림은 모두 깨뜨려져 있고 쓰는 테스트가 있다', async () => {
  const dir = await temp(); await mkdir(join(dir, 'images'));
  await writeFile(join(dir, 'a.test.ts'), "hiddenImage('used.png.hidden'); // 전에는 'old.png.hidden'도 썼다"); await writeFile(join(dir, 'images', 'used.png.hidden'), hide(Buffer.from('a')));
  assert.deepEqual(await wrong(dir), []);
  // 틀린 예: 버그가 풀려 테스트를 지웠는데 그림만 남았다. 이름의 뒤가 같은 다른 그림이나 주석에 적힌 이름에 묻어가지 않는다. 깨뜨리지 않고 넣었다.
  await writeFile(join(dir, 'images', 'sed.png.hidden'), hide(Buffer.from('b'))); await writeFile(join(dir, 'images', 'old.png.hidden'), hide(Buffer.from('c'))); await writeFile(join(dir, 'images', 'raw.png'), 'PNG');
  assert.deepEqual(await wrong(dir), ['old.png.hidden: 쓰는 테스트 없음', 'raw.png: 깨뜨리지 않음', 'raw.png: 쓰는 테스트 없음', 'sed.png.hidden: 쓰는 테스트 없음']);
  assert.deepEqual(await wrong(dirname(IMAGES)), []);
});
