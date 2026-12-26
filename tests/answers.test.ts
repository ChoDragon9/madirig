// 답과 검사가 지금 그림에 묶이는지: 앞뒤 머리와 시점과 자리의 답, 파츠 폴더의 기록, nudge의 값.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import type { Answers, Question } from '../src/cli/report.js';
import { loadInput } from '../src/io/input.js';
import { readRaster, writePng } from '../src/io/image.js';
import { sheetLines } from '../src/core/received.js';
import { explain } from '../src/core/problems.js';
import { json, questions, seen, Again, again, pic, got, reused, hashIn, raw } from './helpers/answers.js';

test('답과 그림: 앞뒤 머리, 시점, 자리의 답은 본 그림에 묶여서, 그림이 바뀌면 옛 답이 쓰이지 않고 다시 묻는다', async () => {
  const ok = await seen(); assert.equal(ok.code, EXIT.OK);
  const eye = (q: Question): boolean => /^(hair|view|place)_/.test(q.id);
  // 맞는 예: 그림이 그대로면 답이 쓰인다.
  const was = (await questions(ok.dir)).filter(eye); assert.ok(was.every(q => q.answered && q.answer === 'ok')); assert.deepEqual(was.map(q => q.id.split('_')[0]).sort(), ['hair', 'place', 'view']);
  // 틀린 예: 다른 색으로 다시 받은 시트에 옛 답 파일을 그대로 쓴다. 사전 검수(look_)에는 새 그림을 보고 답했다.
  const old = await json<Answers>(ok.answers!), at = await mkdtemp(join(tmpdir(), 'madirig-new-')), sheet = join(at, 'puppet_parts.png'), r = await readRaster(ok.sheet);
  r.data[4 * 5] ^= 1; await writePng(sheet, r);
  const gate = await again(sheet, ok.refPath!, old); assert.equal(gate.code, EXIT.NEEDS_INPUT);
  const looks = Object.fromEntries(gate.open.filter(id => id.startsWith('look_')).map(id => [id, 'ok']));
  // 그림을 가리지 않던 옛 이름(hair, view, place_hair_back)도 마찬가지로 쓰이지 않고, 왜 다시 묻는지 질문에 적힌다.
  for (const checks of [old.checks!, { hair: 'ok', view: 'ok', place_hair_back: 'ok' }] as Array<Record<string, string>>) {
    const n = await again(sheet, ok.refPath!, { checks: { ...checks, ...looks } });
    assert.equal(n.code, EXIT.REVIEW);
    const open = n.qs.filter(q => n.open.includes(q.id) && eye(q)); assert.equal(open.length, 3, n.open.join());
    if ('hair' in checks) for (const q of open) assert.match(q.ask, /어느 그림을 보고 한 답인지 알 수 없어/);
    for (const q of open) assert.ok(!(q.id in checks));
  }
});

test('다시 받은 파츠 읽기: 단색 배경 그림은 배경과 끝까지의 빈칸을 파츠마다 재고, 바싹 잘라 둔 투명 PNG는 잘린 그림으로 치지 않는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-recv-'));
  await writePng(join(dir, 'hand_L.png'), pic(0)); await writePng(join(dir, 'hand_R.png'), pic(20)); await writePng(join(dir, 'head.png'), pic(0, 'clear'));
  const v = await got(dir) as Record<string, { uniform: number; gap: number } | null>;
  assert.equal(v.hand_L!.gap, 0); assert.equal(v.hand_R!.gap, 20); assert.equal(v.hand_R!.uniform, 1); assert.equal(v.head, null);
  await writePng(join(dir, 'hand_R.png'), pic(20, 'checker'));
  assert.ok((await got(dir) as Record<string, { uniform: number }>).hand_R.uniform < 0.9);
});

test('시트에서 잘린 파츠: 시트를 나눈 parts 폴더로 다시 돌려도 배경과 잘린 끝이 통과로 바뀌지 않는다', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'madirig-recv-')), 'parts'), file = join(dir, 'parts.json'); await cp(join((await seen()).dir, 'parts'), dir, { recursive: true });
  const back = (await loadInput(dir)).split.parts;
  assert.ok(back.every(p => p.received && p.received.uniform === 1 && p.received.gap! >= 2), '시트에서 잰 값이 파츠를 따라온다');
  // 틀린 예: 시트에서 끝이 잘리고 배경이 섞였던 파츠. 폴더로 다시 읽어도 두 검사에 걸린다. 다른 그림으로 덮어쓰면 옛 값은 쓰지 않는다.
  const lines = async (): Promise<boolean[]> => { const i = await loadInput(dir); return sheetLines({ sheet: false, size: i.split.sheet, uniform: null, parts: i.split.parts.map(p => ({ ...p, name: i.nameHints[p.id] })) }).slice(0, 2).map(l => l.pass); };
  assert.deepEqual(await lines(), [true, true]);
  const bad = await json<{ parts: Array<{ name: string; received: { uniform: number; gap: number } }> }>(file), hand = bad.parts.find(p => p.name === 'hand_R')!; hand.received.gap = 0; hand.received.uniform = 0.5;
  await writeFile(file, JSON.stringify(bad)); assert.deepEqual(await lines(), [false, false]);
  await writePng(join(dir, 'hand_R.png'), pic(20)); assert.deepEqual(await lines(), [true, true]);
  // 옛 판이 남긴 폴더(잰 값이 없음)도 읽는다.
  const meta = await json<{ parts: Array<{ received?: unknown }> }>(file); for (const p of meta.parts) delete p.received;
  await writeFile(file, JSON.stringify(meta)); assert.equal((await loadInput(dir)).split.parts.length, back.length);
});

test('파츠 파일 이름 바꾸기: 시트에서 끝이 잘리고 배경이 섞였던 파츠는 파일 이름을 바꿔도 두 검사에 걸리고, 그림을 바꾸면 옛 값은 쓰지 않는다', async () => {
  const { parts } = await reused(), file = join(parts, 'parts.json'), meta = await json<{ parts: Array<{ name: string; received: { uniform: number; gap: number } }> }>(file);
  const read = async (n: string): Promise<unknown> => { const i = await loadInput(parts); return i.split.parts.find(p => i.nameHints[p.id] === n)!.received; };
  Object.assign(meta.parts.find(p => p.name === 'head')!.received, { gap: 0, uniform: 0.5 }); await writeFile(file, JSON.stringify(meta));
  assert.deepEqual(await read('head'), { uniform: 0.5, gap: 0 });
  await rename(join(parts, 'head.png'), join(parts, 'face.png')); assert.deepEqual(await read('face'), { uniform: 0.5, gap: 0 });
  await cp(join(parts, 'torso.png'), join(parts, 'face.png')); assert.equal((await read('face') as { uniform: number }).uniform, 1, '다른 그림에는 그 그림의 값을 쓴다');
});

test('남의 parts.json: madirig가 적은 꼴(파츠마다 box)이 아니면 없는 것으로 치고, 바싹 자른 투명 PNG를 잘린 그림이라 하지 않는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-json-')); await writePng(join(dir, 'hand_L.png'), pic(0, 'clear'));
  for (const other of [{}, { parts: [] }, { key: [1, 2, 3], parts: [{ name: 'hand_L' }] }, { parts: { hand_L: 1 } }, null]) {
    await writeFile(join(dir, 'parts.json'), JSON.stringify(other)); const i = await loadInput(dir);
    assert.equal(i.split.parts[0].received, undefined, JSON.stringify(other)); assert.equal(i.split.key, null);
  }
  await writeFile(join(dir, 'parts.json'), JSON.stringify({ parts: [{ name: 'hand_L', box: { x: 0, y: 0, w: 52, h: 52 } }] }));
  assert.equal((await loadInput(dir)).split.parts[0].received!.gap, 0);
});

test('답의 글자: 고를 수 없는 말(problem, 빈칸)을 앞뒤 머리, 시점, 자리에 적으면 답한 것으로 치지 않아 합격이 아니다', async () => {
  const ok = await seen(), base = await json<Answers>(ok.answers!);
  const ids = (await questions(ok.dir)).map(q => q.id).filter(k => /^(hair|view)_/.test(k)); assert.equal(ids.length, 2);
  for (const id of ids) for (const word of ['problem', '']) {
    const r = await again(ok.sheet, ok.refPath!, { ...base, checks: { ...base.checks, [id]: word } });
    assert.equal(r.code, EXIT.REVIEW, `${id}="${word}"`); assert.match(r.qs.find(q => q.id === id)!.ask, /쓸 수 없는 답/);
  }
});

test('손 확인과 파츠 폴더: 확인대로 두 파일 이름을 바로잡은 뒤 같은 --human-hand를 또 주면, 도로 뒤바꾸지 않고 멈춘다', async () => {
  const ok = await seen(), { parts, out } = await reused();
  const odd = await readRaster(join(parts, 'hand_R.png')); odd.data.set([200, 0, 0, 255], (Math.floor(odd.h / 2) * odd.w + Math.floor(odd.w / 2)) * 4); await writePng(join(parts, 'hand_R.png'), odd);
  const L = await hashIn(parts, 'hand_L'), R = await hashIn(parts, 'hand_R'), hands = async (): Promise<string[]> => [await hashIn(parts, 'hand_L'), await hashIn(parts, 'hand_R')];
  const ids = async (): Promise<string[]> => { const i = await loadInput(parts); return ['hand_L', 'hand_R'].map(n => Object.entries(i.nameHints).find(([, v]) => v === n)![0]); };
  const [a, b] = await ids();
  await raw(parts, ok.refPath!, {}, out, { [a]: 'right', [b]: 'left' }); assert.deepEqual(await hands(), [R, L]);
  await assert.rejects(raw(parts, ok.refPath!, {}, out, { [a]: 'right', [b]: 'left' }), new RegExp(`--human-hand ${a}=left,${b}=right`));
  assert.deepEqual(await hands(), [R, L]);
  await raw(parts, ok.refPath!, {}, out, { [a]: 'left', [b]: 'right' }); assert.deepEqual(await hands(), [R, L]);
});

test('받은 그림의 안내: 파츠 폴더에서 배경이나 끝에 걸리면 처음 받은 파일도 보라고 한다', () => {
  const p = { name: 'head', box: { x: 0, y: 0, w: 4, h: 4 }, mask: new Uint8Array(16).fill(1), area: 16, received: { uniform: 0.5, gap: 0 } };
  for (const l of sheetLines({ sheet: false, size: { w: 100, h: 100 }, uniform: null, parts: [p] }).slice(0, 2)) assert.match(l.text, /처음 받은 파일/);
});

test('nudge의 값: 숫자가 아닌 값은 무엇이 틀렸는지 알리며 멈추고, 쓰이지 않은 이름은 보고서에 적는다', async () => {
  const ok = await seen(), base = await json<Answers>(ok.answers!);
  const go = (nudge: unknown): Promise<Again> => again(ok.sheet, ok.refPath!, { ...base, nudge: nudge as Answers['nudge'] });
  for (const bad of [{ hair_front: null }, { hair_front: 3 }, { hair_front: { dx: '120' } }, { hair_front: { dy: null } }, { hair_front: { scale: 0 } }, [1]]) await assert.rejects(go(bad), /nudge/, JSON.stringify(bad));
  // 없는 이름(x, dX)은 말없이 버리지 않는다. 따옴표 안내는 글자로 적었을 때만 한다. null은 안 적은 것이다.
  await assert.rejects(go({ hair_front: { x: 50 } }), /x는 쓸 수 없는 이름/); await assert.rejects(go({ hair_front: { dX: 50 } }), /dX/);
  await assert.rejects(go({ hair_front: { scale: -1 } }), e => /0보다 큰/.test((e as Error).message) && !/따옴표/.test((e as Error).message));
  assert.equal((await go(null)).code, EXIT.OK);
  const n = await go({ hair_frnt: { dx: 5 }, hand_R: { dx: 5 } }), said = n.report.problems.filter(p => p.code === 'NUDGE_UNUSED');
  assert.equal(said.length, 1); assert.match(said[0].detail, /hair_frnt/); assert.match(said[0].detail, /hand_R/); assert.ok(explain('NUDGE_UNUSED')?.fix);
  assert.ok(!(await go({ hair_front: { dx: 0 }, hair_back: {} })).report.problems.some(p => p.code === 'NUDGE_UNUSED'));
});
