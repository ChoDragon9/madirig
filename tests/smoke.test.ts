// 실제 그림 점검(npm run smoke). 여기서는 가짜 시트로 도구가 문제를 알리는지만 본다. 실제 그림은 저장소에 없다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawPuppetReference, drawPuppetSheet, PuppetOptions } from './helpers/puppet.js';
import { writePng } from '../src/io/image.js';
import { findSheets, smoke, SmokeResult } from '../src/cli/smoke.js';

const put = async (dir: string, name: string, opts: PuppetOptions, ref = true): Promise<void> => {
  await writePng(join(dir, `${name}_parts.png`), drawPuppetSheet(opts)); if (ref) await writePng(join(dir, `${name}_ref.png`), drawPuppetReference({}));
};

test('실제 그림 점검: 맞는 시트는 리깅까지 가고, 꺾인 팔, 깨진 파일, 기준 그림 없는 시트는 이름을 대며 문제로 알린다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-smoke-in-')), quick = { noVision: true, maxRefine: 10 };
  await put(dir, 'good', {}); await put(dir, 'bent', { bentArm: 'backward' }); await put(dir, 'alone', {}, false);
  await writeFile(join(dir, 'torn_parts.png'), 'not a picture'); await writePng(join(dir, 'torn_ref.png'), drawPuppetReference({}));
  const r = await smoke({ dir, ...quick }), row = (n: string) => r.rows.find(x => x.name === n)!;
  assert.equal(r.status, 'problem'); assert.deepEqual(r.problems, ['alone', 'bent', 'torn'], JSON.stringify(r.rows));
  assert.ok([5, 0].includes(row('good').code!), JSON.stringify(row('good'))); assert.ok(row('good').unseen > 0, '보지 않고 답한 질문의 수를 적는다');
  assert.equal(row('bent').status, 'blocked'); assert.ok(row('bent').codes.includes('arm_R:ARM_BENT_BACKWARD'));
  assert.equal(row('torn').status, 'crashed'); assert.ok(row('torn').error); assert.equal(row('alone').status, 'no_reference');
  assert.equal((JSON.parse(await readFile(r.summary, 'utf8')) as SmokeResult).checked, 4);

  // 앞선 결과와 견주기: 막히던 그림이 그대로 막히면 문제가 아니고, 결과가 달라지면 문제다. 깨진 파일은 앞에서도 깨졌더라도 늘 문제다.
  await rm(join(dir, 'torn_parts.png')); await rm(join(dir, 'alone_parts.png'));
  const base = join(r.out, 'expect.json'); await writeFile(base, JSON.stringify({ rows: r.rows.filter(x => ['good', 'bent'].includes(x.name)) }));
  const same = await smoke({ dir, ...quick, expect: base }); assert.equal(same.status, 'ok', JSON.stringify(same)); 
  await put(dir, 'bent', {});
  const moved = await smoke({ dir, ...quick, expect: base, only: ['bent'] }); assert.equal(moved.status, 'problem'); assert.deepEqual(moved.changed, ['bent']);
});

test('실제 그림 점검: 기준 그림은 하위 폴더와 따로 둔 폴더에서도 찾고, 이름이 같은 것이 여럿이면 넘겨짚지 않는다', async () => {
  const at = await mkdtemp(join(tmpdir(), 'madirig-smoke-find-')), p = join(at, 'p'), q = join(at, 'q');
  for (const d of ['p/b1', 'p/b2', 'q/b1', 'q/x', 'q/y']) await mkdir(join(at, d), { recursive: true });
  for (const f of ['p/b1/a_parts.png', 'p/b2/c_parts.png', 'p/b2/d_parts.png', 'q/b1/a_ref.png', 'q/x/a_ref.png', 'q/x/c_ref.png', 'q/x/d_ref.png', 'q/y/d_ref.png']) await writeFile(join(at, f), '');
  assert.deepEqual((await findSheets(p, q)).map(s => [s.name, s.ref]), [['b1/a', join(q, 'b1/a_ref.png')], ['b2/c', join(q, 'x/c_ref.png')], ['b2/d', null]]);
});

test('실제 그림 점검: 그림이나 결과를 저장소 안에 두면 돌리지 않고, 명령은 종료 코드로 알린다', async () => {
  await assert.rejects(smoke({ dir: join(process.cwd(), 'examples', 'puppet') }), /저장소 안/);
  const empty = await mkdtemp(join(tmpdir(), 'madirig-smoke-none-'));
  await assert.rejects(smoke({ dir: empty, out: join(process.cwd(), 'out', 'smoke') }), /저장소 안/);
  const cli = (...a: string[]): Promise<{ code: number; out: string }> => new Promise(done => { execFile(process.execPath, [join(process.cwd(), 'examples', 'smoke.mjs'), ...a], (e, stdout) => done({ code: e ? Number(e.code) : 0, out: stdout })); });
  const none = await cli(empty); assert.equal(none.code, 1); assert.match(none.out, /_parts\.png가 없어요/);
  await put(empty, 'alone', {}, false); const bad = await cli(empty); assert.equal(bad.code, 2); assert.deepEqual((JSON.parse(bad.out) as SmokeResult).problems, ['alone']);
});
