// 동작 파일을 읽는다: madirig 형식(json), BVH, glTF. 밖에서 받은 파일은 옆모습 동작으로 옮긴다.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import { Motion } from '../motion/format.js';
import { motionsOf } from '../motion/library.js';
import { parseBvh } from '../motion/bvh.js';
import { parseGltf } from '../motion/gltf.js';
import { motionFromSkeleton, ProjectOptions, SkeletonClip } from '../motion/skeleton.js';

export const FOREIGN = ['.bvh', '.glb', '.gltf'];
const nameOf = (path: string): string => basename(path, extname(path));

/** 밖에서 받은 파일에 든 동작들 (아직 옮기지 않은 3D 관절). */
export async function openForeign(path: string): Promise<SkeletonClip[]> {
  const ext = extname(path).toLowerCase();
  if (ext === '.bvh') return [parseBvh(await readFile(path, 'utf8'), nameOf(path))];
  if (ext === '.glb' || ext === '.gltf') {
    // 옆에 둔 파일(bin)만 읽는다. 다른 폴더나 인터넷 주소는 따라가지 않는다.
    const dir = resolve(dirname(path));
    return parseGltf(new Uint8Array(await readFile(path)), uri => { const f = resolve(dir, uri); if (/^[a-z]+:/i.test(uri) || dirname(f) !== dir) throw new Error(`glTF가 다른 곳의 파일을 가리켜요: ${uri}. 같은 폴더에 두어 주세요.`); return new Uint8Array(readFileSync(f)); });
  }
  if (ext === '.fbx') throw new Error('FBX는 읽지 못해요. 블렌더 같은 도구에서 glTF(.glb)나 BVH로 내보내 주세요.');
  throw new Error(`읽을 수 없는 동작 파일이에요: ${basename(path)}. json, bvh, glb, gltf를 읽어요.`);
}

/** 동작 파일을 madirig 동작 목록으로. 밖에서 받은 파일은 이름을 파일 이름(여럿이면 안의 이름)으로 한다. */
export async function readMotionFile(path: string, o: ProjectOptions = {}): Promise<Motion[]> {
  if (extname(path).toLowerCase() === '.json') return motionsOf(JSON.parse(await readFile(path, 'utf8')), basename(path));
  const clips = await openForeign(path);
  return clips.map(c => motionFromSkeleton(c, { ...o, name: o.name ?? (clips.length === 1 ? nameOf(path).replace(/[^\w가-힣-]+/g, '_') : undefined), source: o.source ?? basename(path) }));
}
