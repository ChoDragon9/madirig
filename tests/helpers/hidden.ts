// 테스트에 꼭 필요한 실제 그림을 깨뜨려 두고(hide), 테스트가 읽을 때 되돌린다(show). npm run hide-image가 같은 것을 쓴다.
// 숨기는 것이지 잠그는 것이 아니다: 되돌리는 코드가 같은 공개 저장소에 있다. 우연히 보이거나 그림을 모으는 프로그램이 읽는 것만 막는다.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 깨뜨린 파일을 두는 폴더 (tests/images/). 빌드된 dist/tests/helpers/에서 저장소의 폴더를 가리킨다. */
export const IMAGES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'tests', 'images');
export const EXT = '.hidden';
/** 깨뜨린 파일의 첫 글자들. 뒤에 원본의 지문 8바이트와 깨뜨린 내용이 이어진다. */
export const HEAD = Buffer.from('madirig-hidden-1\n');

const print = (b: Buffer): Buffer => createHash('sha256').update(b).digest().subarray(0, 8);
/** 자리마다 정해진 값과 섞는다. 두 번 섞으면 원래대로 돌아온다. */
function mix(b: Buffer): Buffer {
  const out = Buffer.alloc(b.length);
  for (let i = 0; i < b.length; i += 32) {
    const k = createHash('sha256').update(`${HEAD.toString()}${i / 32}`).digest();
    for (let j = 0; j < 32 && i + j < b.length; j++) out[i + j] = b[i + j] ^ k[j];
  }
  return out;
}

export const hide = (image: Buffer): Buffer => Buffer.concat([HEAD, print(image), mix(image)]);

export function show(hidden: Buffer, name = '파일'): Buffer {
  if (!hidden.subarray(0, HEAD.length).equals(HEAD)) throw new Error(`${name}: 깨뜨려 둔 그림이 아니에요. npm run hide-image로 만들어 주세요.`);
  const at = HEAD.length + 8, image = mix(hidden.subarray(at));
  if (!print(image).equals(hidden.subarray(HEAD.length, at))) throw new Error(`${name}: 파일이 상해서 그림을 되돌릴 수 없어요.`);
  return image;
}

/** tests/images/의 그림을 되돌려 읽는다. 이름은 'mix-hair.png.hidden'처럼 파일 이름 그대로 적는다 (그래야 쓰는 테스트가 있는지 찾는다). */
export const hiddenImage = async (name: string): Promise<Buffer> => show(await readFile(join(IMAGES, name)), name);
