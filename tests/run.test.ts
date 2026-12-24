// run 명령을 처음부터 끝까지 돌려 보는 테스트. 가짜 파츠 시트를 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawPuppetSheet, PuppetOptions } from './helpers/puppet.js';
import { writePng, readRaster } from '../src/io/image.js';
import { cmdRun, RunOptions } from '../src/cli/run.js';
import { checkRig, loadRig } from '../src/cli/rigfile.js';
import { EXIT } from '../src/cli/main.js';
import { propOrder } from '../src/solve/place.js';
import { buildZip, crc32 } from '../src/io/zip.js';
import { iGa, eulReul, waGwa } from '../src/core/ko.js';
import type { RunReport } from '../src/cli/report.js';

const exists = async (p: string): Promise<boolean> => { try { await access(p); return true; } catch { return false; } };

async function run(opts: PuppetOptions, extra: Partial<RunOptions> = {}, name = 'puppet'): Promise<{ code: number; dir: string; sheet: string; report: RunReport | null }> {
  const base = await mkdtemp(join(tmpdir(), 'madirig-'));
  const sheet = join(base, `${name}_parts.png`);
  await writePng(sheet, drawPuppetSheet(opts));
  const dir = join(base, 'out');
  // 표준 출력의 JSON은 테스트 출력에 섞이지 않게 잠시 막는다.
  const write = process.stdout.write.bind(process.stdout), err = process.stderr.write.bind(process.stderr);
  process.stdout.write = (() => true) as typeof process.stdout.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  let code: number;
  // 손 인식 모델은 따로 시험한다 (tests/vision.test.ts). 여기서는 꺼서 빨리 돈다.
  try { code = await cmdRun({ input: sheet, out: dir, noAsk: true, noPreview: true, noVision: true, maxRefine: 40, ...extra }); }
  finally { process.stdout.write = write; process.stderr.write = err; }
  const report = await exists(join(dir, 'report.json')) ? JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as RunReport : null;
  return { code, dir, sheet, report };
}

test('정상 시트: 합격한 안이 나오고 리그 파일이 검사를 통과한다', async () => {
  const r = await run({});
  assert.equal(r.code, EXIT.OK);
  assert.ok(r.report);
  assert.equal(r.report.status, 'ok');
  assert.ok(r.report.candidates.length >= 1 && r.report.candidates.length <= 3);
  assert.ok(r.report.candidates[0].pass);
  for (const c of r.report.candidates) {
    const rig = await loadRig(join(r.dir, c.files.rig));
    assert.equal(rig.format, 'madirig-rig-1');
    for (const line of checkRig(rig)) assert.ok(line.pass, `${c.id}안 ${line.label}: ${line.value}`);
    assert.ok(rig.ik.length >= 4, '팔다리 IK가 있어야 한다');
    assert.ok(rig.meta && (rig.meta as Record<string, unknown>).sheet_joints);
  }
  for (const f of ['REPORT.md', 'attempts.jsonl', 'questions.json', 'answers.template.json', 'debug/numbered.webp', 'parts/parts.json', 'parts/head.png']) assert.ok(await exists(join(r.dir, f)), f);
  assert.equal(r.report.fix_guide, null, '정상 시트에는 수정 가이드가 없어야 한다');
});

test('같은 입력이면 같은 rig.json이 나온다', async () => {
  const a = await run({}), b = await run({});
  for (const c of a.report!.candidates) {
    const x = JSON.parse(await readFile(join(a.dir, c.files.rig), 'utf8')), y = JSON.parse(await readFile(join(b.dir, c.files.rig), 'utf8'));
    delete x.source; delete y.source; // 경로만 다르다
    assert.deepEqual(x, y);
  }
});

test('미리보기: 움직이는 webp와 자세 표, 이음매 확대가 나온다', async () => {
  const r = await run({}, { noPreview: false });
  assert.ok(await exists(join(r.dir, 'compare.webp')));
  for (const f of ['preview.webp', 'poses.webp', 'seams.webp']) assert.ok(await exists(join(r.dir, 'candidates', '1', f)), f);
  const { imageInfo } = await import('../src/io/image.js');
  const info = await imageInfo(join(r.dir, 'candidates', '1', 'preview.webp'));
  assert.equal(info.format, 'webp');
  assert.ok(info.pages > 20, `프레임 ${info.pages}장`);
});

test('망가뜨린 입력: 손목 폭을 줄이면 폭 문제를 잡고 수정 가이드를 낸다', async () => {
  const r = await run({ thinWrist: true });
  assert.equal(r.code, EXIT.BELOW);
  assert.ok(r.report!.problems.some(p => p.code === 'WIDTH_MISMATCH' && p.kind === 'parts'));
  assert.ok(r.report!.fix_guide);
  assert.ok(r.report!.fix_guide.items.some(i => i.part === 'hand_R' && i.code.includes('WIDTH_MISMATCH')));
  const md = await readFile(join(r.dir, r.report!.fix_guide.file), 'utf8');
  assert.match(md, /```text/);
  assert.match(md, /저장 이름: `hand_R\.png`/);
  assert.ok(await exists(join(r.dir, r.report!.fix_guide.zip)));
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'hand_R.png')));
});

test('망가뜨린 입력: 팔 위쪽 끝을 자르면 합격하지 못하고 그 팔을 다시 받으라고 한다', async () => {
  const r = await run({ cutArmTop: true });
  assert.equal(r.code, EXIT.BELOW);
  assert.ok(r.report!.candidates.every(c => !c.pass));
  assert.ok(r.report!.fix_guide, '수정 가이드가 있어야 한다');
  assert.ok(r.report!.fix_guide.items.some(i => i.part === 'arm_R'));
});

test('망가뜨린 입력: 손 살색이 다르면 색 문제를 잡는다', async () => {
  // 톤이 다른 손은 계산만으로는 손인지 확신하지 못한다. 비서가 이름을 답해 준 상황을 만든다.
  const first = await run({ offColorHand: true });
  const guess = JSON.parse(await readFile(join(first.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string> };
  const answers = join(first.dir, 'answers.json');
  const parts: Record<string, string> = {};
  for (const [id, name] of Object.entries(guess.parts)) parts[id] = /^prop_/.test(name) ? 'hand_R' : name === 'hand_R' ? 'hand_L' : name;
  await writeFile(answers, JSON.stringify({ parts }));
  const r = await run({ offColorHand: true }, { answers });
  assert.ok(r.report!.problems.some(p => p.code === 'COLOR_MISMATCH'), JSON.stringify(r.report!.problems.map(p => p.code)));
  assert.ok(r.report!.fix_guide?.items.some(i => i.code.includes('COLOR_MISMATCH')));
});

test('비서 왕복: 이름 모르는 소품이 있으면 멈춰서 묻고, 답을 주면 끝까지 간다', async () => {
  const base = await mkdtemp(join(tmpdir(), 'madirig-'));
  const sheet = join(base, 'ask_parts.png');
  await writePng(sheet, drawPuppetSheet({ prop: true }));
  const dir = join(base, 'out');
  const quiet = async (o: RunOptions): Promise<{ code: number; out: string }> => {
    const write = process.stdout.write.bind(process.stdout), err = process.stderr.write.bind(process.stderr);
    let buf = '';
    process.stdout.write = ((s: string) => { buf += s; return true; }) as typeof process.stdout.write;
    process.stderr.write = (() => true) as typeof process.stderr.write;
    try { return { code: await cmdRun(o), out: buf }; } finally { process.stdout.write = write; process.stderr.write = err; }
  };
  const first = await quiet({ input: sheet, out: dir, noAsk: false, noPreview: true, maxRefine: 40 });
  assert.equal(first.code, EXIT.NEEDS_INPUT);
  const res = JSON.parse(first.out) as { status: string; questions: string; answer_template: string; show: string[] };
  assert.equal(res.status, 'needs_input');
  assert.ok(await exists(res.questions) && await exists(res.show[0]));
  const q = JSON.parse(await readFile(res.questions, 'utf8')) as { questions: Array<{ id: string; blocking: boolean }> };
  assert.ok(q.questions.some(x => x.id === 'parts' && x.blocking));
  // 답: 소품에 이름을 붙이고 눈 확인에 답한다.
  const t = JSON.parse(await readFile(res.answer_template, 'utf8')) as { parts: Record<string, string>; checks: Record<string, string> };
  for (const [id, name] of Object.entries(t.parts)) if (/^prop_/.test(name)) t.parts[id] = 'stick';
  t.checks = { hair: 'ok', view: 'ok' };
  for (const [id, name] of Object.entries(t.parts)) { if (name === 'hand_R') t.checks[`hand_${id}_is`] = 'right'; if (name === 'hand_L') t.checks[`hand_${id}_is`] = 'left'; }
  const answers = join(dir, 'answers.json');
  await writeFile(answers, JSON.stringify(t));
  const second = await quiet({ input: sheet, out: dir, answers, noAsk: false, noPreview: true, maxRefine: 40 });
  assert.notEqual(second.code, EXIT.NEEDS_INPUT);
  assert.notEqual(second.code, EXIT.ERROR);
  const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as RunReport;
  assert.ok(report.parts.some(p => p.name === 'stick'));
  assert.ok(!report.eye.pending.some(q => q.startsWith('hand_')), JSON.stringify(report.eye.pending));
  assert.ok(await exists(join(dir, 'debug', 'hands.webp')), '손을 크게 보는 그림이 있어야 한다');
});

type Stopped = { status: string; parts: Array<{ id: number; name: string; role: string }>; anatomy: { verdict: string; hands_swapped: boolean; items: Array<{ check: string; part: string; id: number; verdict: string; code?: string }> }; fix_guide: { file: string; items: Array<{ part: string; code: string }> } | null };
const stopped = (r: { report: RunReport | null }): Stopped => r.report as unknown as Stopped;

test('해부학 사전 검수: 윤곽이 대칭인 손과 곧은 팔은 묻지 않고 통과한다', async () => {
  const r = await run({});
  assert.equal(r.code, EXIT.OK);
  assert.equal(r.report!.anatomy.verdict, 'pass');
  assert.ok(r.report!.anatomy.items.some(i => i.check === 'hand_side' && i.verdict === 'pass'));
  assert.ok(r.report!.anatomy.items.some(i => i.check === 'arm_bend' && i.verdict === 'pass'));
  assert.ok(await exists(join(r.dir, 'anatomy.json')));
});

test('해부학 사전 검수: 엄지가 있는 손은 답이 없으면 리깅하지 않고 멈춘다 (--no-ask로도 못 건너뛴다)', async () => {
  const r = await run({ thumbs: true });
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.equal(stopped(r).status, 'needs_input');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '리깅 결과가 있으면 안 된다');
  const hands = stopped(r).parts.filter(p => p.role === 'hand');
  assert.equal(hands.length, 2);
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; show: string; blocking: boolean; options?: string[] }> };
  for (const h of hands) for (const k of ['surface', 'thumb', 'is']) {
    const hq = q.questions.find(x => x.id === `hand_${h.id}_${k}`);
    assert.ok(hq, `hand_${h.id}_${k}`);
    assert.equal(hq!.show, 'debug/hands.webp');
    assert.equal(hq!.blocking, true);
  }
  assert.ok(await exists(join(r.dir, 'debug', 'hands.webp')));
  assert.ok(stopped(r).anatomy.items.filter(i => i.code === 'HAND_SIDE_UNKNOWN').length === 2);
});

test('해부학 사전 검수: 두 손이 모두 왼손이면 리깅하지 않고 앞쪽 팔의 손을 다시 받으라고 한다', async () => {
  const first = await run({ thumbs: true });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks: Record<string, string> = { hair: 'ok', view: 'ok' };
  for (const h of hands) { checks[`hand_${h.id}_surface`] = 'palm'; checks[`hand_${h.id}_thumb`] = 'left'; checks[`hand_${h.id}_is`] = 'left'; }
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.equal(stopped(r).status, 'blocked');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '손이 틀린 채로 리깅하면 안 된다');
  const items = stopped(r).fix_guide?.items ?? [];
  assert.equal(items.filter(i => i.code === 'HAND_WRONG_SIDE').length, 1);
  assert.equal(items.find(i => i.code === 'HAND_WRONG_SIDE')!.part, 'hand_R');
  const md = await readFile(join(r.dir, stopped(r).fix_guide!.file), 'utf8');
  assert.match(md, /오른손으로 다시 그려/);
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'hand_R.png')));
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /리깅하지 않음/);
});

test('해부학 사전 검수: 손 답이 서로 맞지 않으면 다시 묻는다', async () => {
  const first = await run({ thumbs: true });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks: Record<string, string> = {};
  // 손바닥이 보이고 엄지가 오른쪽이면 오른손인데, 왼손이라고 답한 경우.
  for (const h of hands) { checks[`hand_${h.id}_surface`] = 'palm'; checks[`hand_${h.id}_thumb`] = 'right'; checks[`hand_${h.id}_is`] = 'left'; }
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.ok(stopped(r).anatomy.items.some(i => i.code === 'HAND_ANSWER_CONFLICT'));
});

test('해부학 사전 검수: 두 손이 서로 반대쪽 손이면 바꿔 붙이고 리깅한다', async () => {
  const first = await run({ thumbs: true });
  const hands = stopped(first).parts.filter(p => p.role === 'hand');
  const checks: Record<string, string> = { hair: 'ok', view: 'ok' };
  for (const h of hands) checks[`hand_${h.id}_is`] = h.name === 'hand_R' ? 'left' : 'right';
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.notEqual(r.code, EXIT.BLOCKED);
  assert.notEqual(r.code, EXIT.NEEDS_INPUT);
  assert.equal(r.report!.anatomy.hands_swapped, true);
  assert.equal(r.report!.anatomy.verdict, 'pass');
  const before = hands.find(h => h.name === 'hand_R')!.id;
  assert.equal(r.report!.parts.find(p => p.id === before)!.name, 'hand_L');
});

test('해부학 사전 검수: 팔꿈치가 거꾸로 꺾인 팔은 리깅하지 않고, 앞으로 굽은 팔은 통과한다', async () => {
  const bad = await run({ bentArm: 'backward' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(stopped(bad).anatomy.items.some(i => i.code === 'ARM_BENT_BACKWARD' && i.verdict === 'fail'));
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.code === 'ARM_BENT_BACKWARD'));
  const good = await run({ bentArm: 'forward' });
  assert.notEqual(good.code, EXIT.BLOCKED);
  assert.ok(good.report!.anatomy.items.filter(i => i.check === 'arm_bend').every(i => i.verdict === 'pass'));
});

test('다시 받은 파츠: parts 폴더에 단색 배경 그림을 덮어쓰고 그 폴더로 다시 돌릴 수 있다', async () => {
  const first = await run({});
  type PartsJson = { parts: Array<{ name: string; box: { w: number; h: number } }> };
  const boxOf = async (): Promise<{ w: number; h: number }> => (JSON.parse(await readFile(join(first.dir, 'parts', 'parts.json'), 'utf8')) as PartsJson).parts.find(p => p.name === 'head')!.box;
  const before = await boxOf();
  // head.png를 1.4배로 키우고 자홍 배경을 깔아 "AI가 다시 그린 그림"처럼 만든다.
  const sharp = (await import('sharp')).default;
  const f = join(first.dir, 'parts', 'head.png');
  const meta = await sharp(f).metadata();
  const big = await sharp(f).resize(Math.round((meta.width ?? 100) * 1.4)).extend({ top: 30, bottom: 30, left: 30, right: 30, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  await writeFile(f, await sharp(big).flatten({ background: '#ff00ff' }).removeAlpha().png().toBuffer());
  const write = process.stdout.write.bind(process.stdout), err = process.stderr.write.bind(process.stderr);
  process.stdout.write = (() => true) as typeof process.stdout.write; process.stderr.write = (() => true) as typeof process.stderr.write;
  let code: number;
  try { code = await cmdRun({ input: join(first.dir, 'parts'), out: first.dir, noAsk: true, noPreview: true, maxRefine: 40 }); }
  finally { process.stdout.write = write; process.stderr.write = err; }
  assert.equal(code, EXIT.OK);
  // 배경이 지워지고, 원래 파츠 크기로 돌아와 있어야 한다.
  const after = await boxOf();
  assert.ok(Math.abs(after.w - before.w) <= 4 && Math.abs(after.h - before.h) <= 4, `머리 상자 ${before.w}x${before.h} → ${after.w}x${after.h}`);
  const head = await readRaster(f);
  assert.ok(head.data[3] < 10, '다시 쓴 파츠의 모서리는 투명해야 한다');
});

test('소품 순서: 다른 소품에 매단 소품은 그 소품을 놓은 뒤에 놓는다', () => {
  assert.deepEqual(propOrder(['lantern', 'staff', 'hat'], { lantern: 'staff', staff: 'hand_R', hat: 'head' }), ['staff', 'hat', 'lantern']);
  assert.deepEqual(propOrder(['a', 'b', 'c'], { a: 'b', b: 'c', c: 'head' }), ['c', 'b', 'a']);
  assert.deepEqual(propOrder(['a', 'b'], { a: 'b', b: 'a' }).sort(), ['a', 'b'], '서로 매달라는 답에도 멈추지 않는다');
});

test('zip: 한글 파일 이름과 CRC', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  const z = buildZip([{ name: '지금/a.txt', data: Buffer.from('hello hello hello hello') }, { name: 'b.txt', data: Buffer.from('x') }]);
  assert.equal(z.readUInt32LE(0), 0x04034b50);
  assert.equal(z.readUInt32LE(z.length - 22), 0x06054b50);
  assert.equal(z.readUInt16LE(z.length - 22 + 10), 2);
});

test('조사', () => {
  assert.equal(iGa('머리'), '머리가');
  assert.equal(iGa('손목'), '손목이');
  assert.equal(eulReul('prop_4'), 'prop_4를');
  assert.equal(eulReul('prop_13'), 'prop_13을');
  assert.equal(waGwa('몸통'), '몸통과');
});
