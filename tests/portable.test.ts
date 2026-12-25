// macOS와 Windows에서도 돌게 지키는 것. 여기서는 Linux에서도 드러나는 꼴로 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, readlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { newRaster } from '../src/core/raster.js';
import { imageInfo, readRaster, writeWebp } from '../src/io/image.js';
import { jsonPath } from '../src/io/paths.js';

test('실행 파일: 폴더 이름에 #, %, 빈칸이 있어도 켜진다 (Windows의 C:\\ 경로도 같은 까닭으로 막혔다)', async () => {
  // import()에 파일 경로를 그대로 주면 주소로 읽는다. 그래서 C:는 모르는 규약이 되고, #와 %는 잘리거나 바뀐다.
  const root = join(await mkdtemp(join(tmpdir(), 'madirig-bin-')), 'a#b 50%25');
  await mkdir(join(root, 'bin'), { recursive: true }); await mkdir(join(root, 'dist', 'src', 'cli'), { recursive: true });
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  await copyFile(join(process.cwd(), 'bin', 'madirig.js'), join(root, 'bin', 'madirig.js'));
  await writeFile(join(root, 'dist', 'src', 'cli', 'main.js'), 'export const main = async a => { process.stdout.write(`켜짐 ${a.join()}`); return 0; };');
  assert.equal(execFileSync(process.execPath, [join(root, 'bin', 'madirig.js'), 'doctor'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), '켜짐 doctor');
});

test('남기는 경로: Windows에서 만든 상대 경로도 / 로 적어 다른 컴퓨터에서 읽힌다', () => {
  assert.equal(jsonPath(win32.relative('C:\\game\\out', 'C:\\game\\faces\\blink.png'), '\\'), '../faces/blink.png');
  // 틀린 예: Linux와 macOS에서 \ 는 이름에 쓸 수 있는 글자라 바꾸면 안 된다.
  assert.equal(jsonPath('a\\b.png', '/'), 'a\\b.png');
});

test('그림 읽기: 파일을 잡아 두지 않는다. 읽은 뒤에도 같은 이름으로 다시 쓰고 바로 새 그림을 읽는다', async () => {
  // 경로를 sharp에 주면 webp 파일을 연 채로 남겨 둬서, Windows에서는 덮어쓰거나 지울 때 막힌다.
  const f = join(await mkdtemp(join(tmpdir(), 'madirig-img-')), 'a.webp'), red = async (): Promise<boolean> => { const d = (await readRaster(f)).data; return d[0] > d[2]; };
  await writeWebp(f, newRaster(300, 300, [255, 0, 0, 255])); assert.ok(await red());
  await imageInfo(f);
  if (process.platform === 'linux') {
    const open = await Promise.all((await readdir('/proc/self/fd')).map(n => readlink(`/proc/self/fd/${n}`).catch(() => '')));
    assert.ok(!open.includes(f), '읽은 파일을 아직 열어 두고 있다');
  }
  await writeWebp(f, newRaster(300, 300, [0, 0, 255, 255])); assert.ok(!await red(), '옛 그림이 나왔다');
  await assert.rejects(readRaster(join(f, '..', 'none.png')), /none\.png/);
});

test('줄 끝: 받을 때 CRLF로 바꾸지 않고, 모델과 그림은 이진 파일로 둔다', async () => {
  const at = await readFile(join(process.cwd(), '.gitattributes'), 'utf8');
  assert.match(at, /^\* text=auto eol=lf$/m); for (const ext of ['png', 'tflite']) assert.match(at, new RegExp(`^\\*\\.${ext} binary$`, 'm'));
});
