// 테스트에 쓸 그림을 깨뜨려 tests/images/에 둔다. 테스트는 tests/helpers/hidden.ts의 hiddenImage()로 되돌려 읽는다.
//   npm run hide-image -- <그림 파일> [이름] [--to=<폴더>]
// 저장소는 공개다. 깨뜨려도 숨기는 것일 뿐이니, 어떤 그림을 넣어도 되는지 먼저 본다 (CLAUDE.md의 "테스트 그림").
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

const args = process.argv.slice(2), to = args.find(a => a.startsWith('--to='))?.slice(5), [from, name, ...more] = args.filter(a => !a.startsWith('--to='));
try {
  if (!from || more.length || [from, name].some(a => a?.startsWith('-'))) throw new Error('쓰는 법: npm run hide-image -- <그림 파일> [이름]');
  const { hide, show, EXT, IMAGES } = await import('../dist/tests/helpers/hidden.js'), dir = to ? resolve(to) : IMAGES;
  const as = basename(name ?? from), image = await readFile(from), hidden = hide(image), file = join(dir, as + EXT);
  if (!show(hidden).equals(image)) throw new Error('되돌린 그림이 원본과 달라요.');
  await mkdir(dir, { recursive: true }); await writeFile(file, hidden, { flag: 'wx' });
  process.stdout.write(`${file}\n테스트에서 읽는 법: await hiddenImage('${as + EXT}')\n`);
} catch (e) {
  process.stderr.write(`${e.code === 'EEXIST' ? '같은 이름의 파일이 이미 있어요. 다른 이름을 주세요.' : e.message}\n`);
  process.exitCode = 1;
}
