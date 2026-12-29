// run 명령: 손이 몸에 견줘 큰 캐릭터 (나16). 시트와 기준 그림의 손이 함께 커서 기준 그림과 견줘서는 알 수 없는 경우.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { LOOKS_OK, Looks } from './helpers/looks.js';
import { runSeen } from './helpers/run.js';
import { cmdRun } from '../src/cli/run.js';
import { blit, newRaster } from '../src/core/raster.js';
import { readRaster, resizeRaster, writePng } from '../src/io/image.js';
import { loadInput } from '../src/io/input.js';

/** 손 크기(나16)에는 답하지 않는다. */
const SIZE_OPEN: Looks = Object.fromEntries(Object.entries(LOOKS_OK).filter(([k]) => k !== '나16'));

const runFolder = async (parts: string, ref: string, out: string): Promise<void> => {
  const w = process.stdout.write.bind(process.stdout), e = process.stderr.write.bind(process.stderr);
  process.stdout.write = (() => true) as typeof process.stdout.write; process.stderr.write = (() => true) as typeof process.stderr.write;
  try { await cmdRun({ input: parts, ref, out, noAsk: true, noPreview: true, noVision: true, maxRefine: 40, body: 'teen', handKind: 'bare' }); } finally { process.stdout.write = w; process.stderr.write = e; }
};

test('나16 손 크기: 시트와 기준 그림의 손이 함께 큰 캐릭터는 답하기 전에는 합격이 아니고 90점대가 나오지 않으며, 이상하다고 답하면 작게 다시 받으라는 요청서가 나온다', async () => {
  const big = { sleeves: true, sheetHandScale: 1.3 }, ref = { handScale: 1.3 };
  const r = await runSeen(big, {}, ref, undefined, {}, SIZE_OPEN), cs = r.report!.candidates;
  assert.equal(r.code, EXIT.REVIEW); assert.ok(cs.length);
  const asks = cs.map(c => c.checks.find(l => l.id === '나16' && l.where === '손')!);
  for (const [i, c] of cs.entries()) { assert.equal(c.pass, false); assert.equal(c.verdict, 'review'); assert.ok(c.score <= 80, `${c.score}점`); assert.equal(asks[i].pass, false); assert.equal(asks[i].look?.state, 'open'); }
  assert.ok(r.report!.problems.some(p => p.code === 'PROPORTION_ODD' && /너무 커요/.test(p.detail)), JSON.stringify(r.report!.problems));
  // 다른 질문에는 모두 답했으므로, 남은 것은 손 크기뿐이다.
  assert.deepEqual([...new Set(cs[0].checks.filter(l => l.look?.state === 'open').map(l => l.id))], ['나16']);

  const said = (v: string): Record<string, string> => Object.fromEntries(asks.map(l => [l.look!.id, v]));
  const bad = await runSeen(big, {}, ref, undefined, said('problem'), SIZE_OPEN);
  assert.equal(bad.code, EXIT.BELOW);
  const items = bad.report!.fix_guide!.items.filter(i => i.code === 'PROPORTION_ODD'); assert.deepEqual(items.map(i => i.part).sort(), ['hand_L', 'hand_R']);
  const md = await readFile(join(bad.dir, bad.report!.fix_guide!.file), 'utf8'); assert.match(md, /손 전체 크기를 지금의 약 0\.\d\d배로 작게/); assert.match(md, /기준 그림의 손도 약 0\.\d\d배로 고쳐서/);

  // 요청서대로 단색 배경으로 받은 손은 옛 크기로 되돌아가지 않고, 고친 크기로 들어간다 (AI가 그린 그림의 크기는 제각각이라 2배로 받아 본다).
  const parts = join(bad.dir, 'parts'), f = join(parts, 'hand_R.png'), listed = async (name = 'hand_R'): Promise<{ box: { w: number; h: number }; resize?: { what: string; times: number } }> => (JSON.parse(await readFile(join(parts, 'parts.json'), 'utf8')) as { parts: Array<{ name: string; box: { w: number; h: number }; resize?: { what: string; times: number } }> }).parts.find(p => p.name === name)!;
  const was = await listed(), k = was.resize!.times; assert.equal(was.resize!.what, 'size'); assert.ok(k > 0.5 && k < 0.8, `${k}`);
  const img = await readRaster(f), got = await resizeRaster(img, img.w * 2, img.h * 2), sheet = newRaster(got.w + 80, got.h + 80, [255, 0, 255, 255]); blit(sheet, got, 40, 40); await writePng(f, sheet);
  const back = await loadInput(parts), hand = back.split.parts.find(p => back.nameHints[String(p.id)] === 'hand_R')!;
  for (const [now, old] of [[hand.box.w, was.box.w], [hand.box.h, was.box.h]]) assert.ok(Math.abs((now - 12) - (old - 12) * k) <= 4, `${old} → ${now} (${k}배)`);
  // 앞쪽 손만 먼저 받아 돌려도, 아직 받지 않은 뒤쪽 손의 크기 요청은 남는다. 바꾼 손의 요청은 끝난 것이라 남지 않는다.
  // 질문에 답해 가며 여러 번 돌려도 남는다. 그 뒤에 받은 손도 고친 크기로 들어간다.
  for (let i = 0; i < 2; i++) { await runFolder(parts, bad.refPath!, bad.dir); assert.equal((await listed()).resize, undefined); assert.equal((await listed('hand_L')).resize?.what, 'size', `${i + 1}번째`); }
  const left = await listed('hand_L'), f2 = join(parts, 'hand_L.png'), img2 = await readRaster(f2), sheet2 = newRaster(img2.w + 80, img2.h + 80, [255, 0, 255, 255]); blit(sheet2, img2, 40, 40); await writePng(f2, sheet2);
  const late = await loadInput(parts), l2 = late.split.parts.find(p => late.nameHints[String(p.id)] === 'hand_L')!; assert.ok(Math.abs((l2.box.h - 12) - (left.box.h - 12) * left.resize!.times) <= 4, `${left.box.h} → ${l2.box.h}`);

  // 일부러 크게 그린 캐릭터면 답하고 합격한다. 점수는 그대로 낮다.
  const ok = await runSeen(big, {}, ref, undefined, said('ok'), SIZE_OPEN);
  assert.equal(ok.code, EXIT.OK); assert.ok(ok.report!.candidates[0].score <= 80);
});
