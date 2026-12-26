// 테스트가 지나간 줄을 세는 동안, src/의 파일 대신 표시를 넣은 파일을 읽게 한다 (tools/cover.ts가 만들고 NODE_OPTIONS의 --import로 켠다).
import { readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';

const dir = process.env.MADIRIG_COVER;
if (dir) {
  const files = JSON.parse(readFileSync(join(dir, 'files.json'), 'utf8')) as Record<string, { id: number; marks: unknown[] }>, seen = new Map<number, Uint8Array>();
  registerHooks({ load(url, context, next) {
    const f = files[url]; if (!f) return next(url, context);
    const hits = seen.get(f.id) ?? new Uint8Array(f.marks.length); seen.set(f.id, hits); (globalThis as Record<string, unknown>)[`__cover${f.id}`] = hits;
    return { format: 'module', shortCircuit: true, source: readFileSync(join(dir, `${f.id}.js`), 'utf8') };
  } });
  process.on('exit', () => { if (seen.size) writeFileSync(join(dir, `hits-${process.pid}-${Date.now()}.json`), JSON.stringify([...seen].map(([id, h]) => [id, h.join('')]))); });
}
