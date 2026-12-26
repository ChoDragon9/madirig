// 답이 지금 그림에 묶이는지: 다시 받은 파츠의 배경과 잘린 끝, 다시 그린 팔.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import type { Question } from '../src/cli/report.js';
import { loadInput } from '../src/io/input.js';
import { measurePart } from '../src/core/measure.js';
import { readRaster, writePng } from '../src/io/image.js';
import { newRaster } from '../src/core/raster.js';
import { sheetLines } from '../src/core/received.js';
import { seen, again, answerAll, GREEN } from './helpers/answers.js';

test('다시 받은 파츠: 끝이 잘린 그림은 보고 답해야 합격이고, 배경을 지운 파츠 폴더로 다시 돌려도 그 질문이 사라지지 않는다', async () => {
  const ok = await seen(); assert.equal(ok.code, EXIT.OK);
  const parts = join(ok.dir, 'parts'), at = await mkdtemp(join(tmpdir(), 'madirig-recv-'));
  /** 다리 그림을 단색 배경에 다시 그린다. cut이면 왼쪽 가장자리가 그림 끝에 닿게 자른다. */
  const redraw = async (name: string, cut: boolean): Promise<string> => {
    const dir = join(at, name, 'parts'); await cp(parts, dir, { recursive: true });
    const p = await readRaster(join(dir, 'leg_R.png')), m = 30, r = newRaster(p.w + m * (cut ? 1 : 2), p.h + m * 2, GREEN), off = cut ? -7 : m;
    for (let y = 0; y < p.h; y++) for (let x = Math.max(0, -off); x < p.w; x++) { const i = (y * p.w + x) * 4; if (p.data[i + 3] >= 128) r.data.set([p.data[i], p.data[i + 1], p.data[i + 2], 255], ((y + m) * r.w + x + off) * 4); }
    await writePng(join(dir, 'leg_R.png'), r); return dir;
  };
  const about = (qs: Question[]): Question[] => qs.filter(q => /^look_가[12]_/.test(q.id));
  // 맞는 예: 여백을 두고 다시 받은 파츠와, 함께 있는 도구가 적은 파츠에는 묻지 않는다.
  const good = await loadInput(await redraw('good', false)), lines = sheetLines({ sheet: false, size: good.split.sheet, uniform: null, parts: good.split.parts.map(p => ({ ...p, name: good.nameHints[p.id] })) });
  assert.deepEqual(good.replaced, ['leg_R']); assert.ok(lines.every(l => l.pass), JSON.stringify(lines));
  const cut = await redraw('cut', true), c = await answerAll(cut, ok.refPath!, {}, join(cut, '..'));
  const asked = about(c.asked); const edge = asked.find(q => q.id.startsWith('look_가2_'))!; assert.ok(edge, c.asked.map(q => q.id).join()); assert.match(edge.ask, /leg_R 0px/); assert.equal(edge.show, 'debug/numbered.webp');
  // 위에서 이미 여러 번 돌려 배경이 지워진 폴더다. 답 없이 다시 돌려도 같은 이름으로 묻고, 답이 있으면 지나간다.
  const checks = { ...c.answers.checks }; delete checks[edge.id];
  assert.ok((await again(cut, ok.refPath!, { checks }, join(cut, '..'))).open.includes(edge.id));
  assert.ok(([EXIT.OK, EXIT.UNJUDGED] as number[]).includes(c.last.code) && !c.last.open.length, `보고 답하면 지나간다 (${c.last.code})`);
});

test('다시 그린 팔: 같은 폭에 길게 그려 온 그림은 옛 길이로 줄이지 않고, 크기만 다르게 그린 그림은 옛 크기에 맞춘다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-long-'));
  const arm = async (w: number, h: number): Promise<number> => {
    const r = newRaster(w + 40, h + 40, [255, 0, 255, 255]);
    for (let y = 20; y < 20 + h; y++) for (let x = 20; x < 20 + w; x++) r.data.set([200, 150, 120, 255], (y * r.w + x) * 4);
    await writePng(join(dir, 'arm_R.png'), r);
    return (await loadInput(dir)).split.parts[0].box.h;
  };
  // 앞선 실행의 크기는 40x120.
  await writeFile(join(dir, 'parts.json'), JSON.stringify({ parts: [{ name: 'arm_R', box: { w: 52, h: 132 }, length: 120, width: 40 }] }));
  assert.ok(Math.abs(await arm(40, 180) - 192) <= 4, '길게 그린 팔이 줄었어요');
  assert.ok(Math.abs(await arm(80, 240) - 132) <= 4, '두 배로 그린 팔은 옛 크기로 맞춰요');
  // 길이를 0.7배로 받으라고 한 팔 (나16): 같은 폭에 짧게 그려 오면 짧은 채로 쓴다. 적어 두지 않았으면 대각선이 맞게 커진다.
  assert.ok(await arm(40, 84) > 110);
  await writeFile(join(dir, 'parts.json'), JSON.stringify({ parts: [{ name: 'arm_R', box: { w: 52, h: 132 }, length: 120, width: 40, resize: { what: 'length', times: 0.7 } }] }));
  assert.ok(Math.abs(await arm(80, 168) - 96) <= 4, '길이만 줄여 받은 팔이 옛 길이로 돌아갔어요');
  // 발만 작게 다시 받은 다리 (나16): 발이 가장 넓은 곳이라, 폭을 맞추면 다리가 통째로 커진다.
  const leg = async (foot: number, note: object): Promise<number> => {
    const at = await mkdtemp(join(tmpdir(), 'madirig-leg-')), r = newRaster(foot + 40, 440, [255, 0, 255, 255]);
    for (let y = 20; y < 420; y++) for (let x = 20; x < 20 + (y < 370 ? 60 : foot); x++) r.data.set([200, 150, 120, 255], (y * r.w + x) * 4);
    await writePng(join(at, 'leg_R.png'), r); await writeFile(join(at, 'parts.json'), JSON.stringify({ parts: [{ name: 'leg_R', box: { w: 192, h: 412 }, ...note }] }));
    return (await loadInput(at)).split.parts[0].box.h;
  };
  const was = await loadInput(await (async () => { const at = await mkdtemp(join(tmpdir(), 'madirig-leg-')), r = newRaster(220, 440, [0, 0, 0, 0]); for (let y = 20; y < 420; y++) for (let x = 20; x < 20 + (y < 370 ? 60 : 180); x++) r.data.set([200, 150, 120, 255], (y * r.w + x) * 4); await writePng(join(at, 'leg_R.png'), r); return at; })());
  const m = measurePart(was.split.parts[0], null), h = await leg(126, { length: m.length, width: m.maxWidth, resize: { what: 'foot', times: 0.7 } });
  assert.ok(Math.abs(h - 412) <= 12, `발만 줄인 다리의 높이 412 → ${h}`);
});
