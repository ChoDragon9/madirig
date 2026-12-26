// 빌드 결과를 정하는 파일들의 지문. 빌드(build.mjs)와 테스트(tests/native.test.ts)가 같이 쓴다.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function sourceHash(dir) {
  const h = createHash('sha256');
  // 줄 끝은 운영체제마다 달라질 수 있어서 맞춰서 센다.
  for (const f of readdirSync(dir).filter(f => /\.(cpp|h)$|^build\.mjs$/.test(f)).sort()) h.update(`${f}\0${readFileSync(join(dir, f), 'utf8').replaceAll('\r\n', '\n')}\0`);
  return h.digest('hex');
}
