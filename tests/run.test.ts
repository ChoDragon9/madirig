// run 명령을 처음부터 끝까지 돌려 보는 테스트. 가짜 파츠 시트를 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawPuppetSheet, drawPuppetReference, PuppetOptions, PuppetRefOptions } from './helpers/puppet.js';
import { writePng, readRaster } from '../src/io/image.js';
import { cmdRun, RunOptions } from '../src/cli/run.js';
import { checkRig, loadRig } from '../src/cli/rigfile.js';
import { EXIT } from '../src/cli/main.js';
import { propOrder } from '../src/solve/place.js';
import { buildZip, crc32 } from '../src/io/zip.js';
import { iGa, eulReul, waGwa } from '../src/core/ko.js';
import type { RunReport } from '../src/cli/report.js';

const exists = async (p: string): Promise<boolean> => { try { await access(p); return true; } catch { return false; } };

/** 표준 출력으로 나온 한 줄 JSON에서 테스트가 보는 것. */
type Stdout = { status?: string; reason?: string; attach?: Array<{ part: string; code: string; guess: string | null; options: string[] }> };

/**
 * 가짜 시트와 가짜 기준 그림을 만들어 run을 돌린다.
 * 기준 그림은 시트 옆에 <이름>_ref.png로 두어 run이 알아서 찾게 한다. ref에 null을 주면 기준 그림 없이 돌린다.
 */
async function run(opts: PuppetOptions, extra: Partial<RunOptions> = {}, name = 'puppet', ref: PuppetRefOptions | null = {}, into?: string): Promise<{ code: number; dir: string; sheet: string; refPath: string | null; report: RunReport | null; out: Stdout }> {
  const base = await mkdtemp(join(tmpdir(), 'madirig-'));
  const sheet = join(base, `${name}_parts.png`);
  await writePng(sheet, drawPuppetSheet(opts));
  const refPath = ref ? join(base, `${name}_ref.png`) : null;
  if (ref && refPath) await writePng(refPath, drawPuppetReference(opts, ref));
  // into를 주면 앞선 실행의 결과 폴더에 다시 쓴다 (옛 결과가 남지 않는지 보려고).
  const dir = into ?? join(base, 'out');
  // 표준 출력의 JSON은 테스트 출력에 섞이지 않게 잠시 막고 따로 모은다.
  const write = process.stdout.write.bind(process.stdout), err = process.stderr.write.bind(process.stderr);
  let buf = '';
  process.stdout.write = ((s: string) => { buf += s; return true; }) as typeof process.stdout.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  let code: number;
  // 손 인식 모델은 따로 시험한다 (tests/vision.test.ts). 여기서는 꺼서 빨리 돈다.
  try { code = await cmdRun({ input: sheet, out: dir, noAsk: true, noPreview: true, noVision: true, maxRefine: 40, ...extra }); }
  finally { process.stdout.write = write; process.stderr.write = err; }
  const report = await exists(join(dir, 'report.json')) ? JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as RunReport : null;
  let out: Stdout = {};
  try { out = JSON.parse(buf.trim().split('\n').pop() ?? '{}') as Stdout; } catch { /* JSON이 아니면 비워 둔다 */ }
  return { code, dir, sheet, refPath, report, out };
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

/** 1안에 쓴 손의 배율과, 그 까닭이 적힌 한 줄. */
async function handScale(r: { dir: string; report: RunReport | null }): Promise<{ R: number; L: number; summary: string; notes: string }> {
  const c = r.report!.candidates[0], m = JSON.parse(await readFile(join(r.dir, c.files.rig), 'utf8')).meta.scale as Record<string, number>;
  return { R: m.hand_R ?? 1, L: m.hand_L ?? 1, summary: c.summary, notes: await readFile(join(r.dir, 'attempts.jsonl'), 'utf8') };
}
const near = (v: number, want: number, tol = 0.05): boolean => Math.abs(v / want - 1) <= tol;

test('손 크기: 소매가 손목보다 넓어도 손을 키우지 않는다. 기준 그림의 손이 0.8배면 0.8배로 쓴다', async () => {
  const wide = await handScale(await run({ wideSleeves: true }));
  assert.ok(near(wide.R, 1) && near(wide.L, 1), `넓은 소매: ${wide.R}, ${wide.L}`);
  assert.match(wide.summary, /기준 그림을 따라/);
  // 기준 그림에서 손을 못 찾아도 소매면 그려진 그대로다.
  const hidden = await handScale(await run({ wideSleeves: true }, {}, 'puppet', { hideHands: true }));
  assert.deepEqual([hidden.R, hidden.L], [1, 1]); assert.match(hidden.summary, /소매 끝이라/); assert.match(hidden.notes, /소매라서 손 크기를 바꾸지 않음/);
  const small = await handScale(await run({}, {}, 'puppet', { handScale: 0.8 }));
  assert.ok(near(small.R, 0.8) && near(small.L, 0.8), `기준 그림의 손 0.8배: ${small.R}, ${small.L}`); assert.equal(small.R, small.L);
  assert.match(small.notes, /기준 그림의 손이 몸에 견줘 0\.80배라 손 크기를 1\.00배에서 0\.80배로 바꿈/);
});

test('손 크기: 맨살 손목이고 기준 그림에서 손을 못 찾으면 손목 폭에 맞춘다', async () => {
  const r = await run({}, {}, 'puppet', { hideHands: true }), s = await handScale(r);
  assert.ok(s.R > 1.08 && s.R <= 1.3 && s.R === s.L, `${s.R}, ${s.L}`); assert.match(s.summary, /손목 폭에 맞춰/);
  assert.ok(!r.report!.candidates[0].joints.some(j => j.joint.startsWith('wrist') && j.fails.includes('WIDTH_MISMATCH')));
});

test('망가뜨린 입력: 손목을 가늘게 그리면 드러난 팔 끝을 잡고 그 손을 다시 받으라고 한다', async () => {
  const r = await run({ thinWrist: true });
  assert.equal(r.code, EXIT.BELOW);
  assert.ok(r.report!.problems.some(p => p.code === 'END_EXPOSED' && p.kind === 'parts'));
  assert.match(await readFile(join(r.dir, 'attempts.jsonl'), 'utf8'), /폭이 \d+% 다름 \(알림/);
  assert.ok(r.report!.fix_guide);
  assert.ok(r.report!.fix_guide.items.some(i => i.part === 'hand_R' && i.code.includes('END_EXPOSED')));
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
  await writePng(join(base, 'ask_ref.png'), drawPuppetReference({ prop: true }));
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
  assert.equal(report.placements.find(p => p.part === 'stick')?.on, 'hand_R', '막대는 기준 그림에서 쥐고 있는 앞쪽 손에 붙어야 한다');
  assert.ok(!report.eye.pending.some(q => q.startsWith('hand_')), JSON.stringify(report.eye.pending));
  assert.ok(await exists(join(dir, 'debug', 'hands.webp')), '손을 크게 보는 그림이 있어야 한다');
});

type Stopped = { status: string; next: string[]; parts: Array<{ id: number; name: string; role: string }>; anatomy: { verdict: string; hands_swapped: boolean; items: Array<{ check: string; part: string; id: number; verdict: string; code?: string }> }; fix_guide: { file: string; items: Array<{ part: string; code: string }> } | null };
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

test('기준 그림: 없으면 리깅하지 않고 멈춘다 (--no-ask로도 못 건너뛴다)', async () => {
  const r = await run({}, {}, 'puppet', null);
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.equal(r.out.status, 'needs_input');
  assert.equal(r.out.reason, 'REFERENCE_NEEDED');
  assert.equal(stopped(r).status, 'needs_input');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '기준 그림 없이 리깅하면 안 된다');
  assert.ok(stopped(r).next.some(n => /--ref/.test(n)));
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /리깅하지 않음: 기준 그림이 필요함/);
});

test('기준 그림: 다른 질문보다 먼저 본다. 손 질문이나 이름 질문에 답하게 한 뒤에야 알리지 않는다', async () => {
  // 엄지가 있는 손(손 질문이 나오는 시트)에 소품(이름 질문이 나오는 시트)까지 있어도, 기준 그림이 없으면 그것부터 알린다.
  const r = await run({ thumbs: true, prop: true }, { noAsk: false }, 'puppet', null);
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.equal(r.out.reason, 'REFERENCE_NEEDED');
  assert.ok(!(await exists(join(r.dir, 'questions.json'))), '기준 그림이 없을 때는 다른 질문을 내지 않는다');
});

test('옛 결과: 같은 폴더에 다시 돌려 멈추면 앞선 실행의 합격 결과와 보고서가 남지 않는다', async () => {
  const ok = await run({ prop: true });
  assert.equal(ok.code, EXIT.OK);
  for (const f of ['candidates', 'attempts.jsonl', 'questions.json', 'answers.template.json', 'debug/reference.webp']) assert.ok(await exists(join(ok.dir, f)), f);
  // 1) 같은 폴더에, 이번에는 이름 질문에서 멈춘다.
  const ask = await run({ prop: true }, { noAsk: false }, 'puppet', {}, ok.dir);
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.equal(ask.out.reason, 'PROP_UNNAMED');
  for (const f of ['candidates', 'attempts.jsonl', 'REPORT.md', 'report.json', 'compare.webp', 'fix-guide']) assert.ok(!(await exists(join(ask.dir, f))), `${f}: 옛 결과가 남아 있다`);
  assert.ok(await exists(join(ask.dir, 'questions.json')), '이번 실행의 질문은 있어야 한다');
  // 2) 다시 합격 결과를 만든 뒤, 같은 폴더에 기준 그림 없이 돌린다.
  const again = await run({ prop: true }, {}, 'puppet', {}, ok.dir);
  assert.equal(again.code, EXIT.OK);
  const noRef = await run({ prop: true }, {}, 'puppet', null, ok.dir);
  assert.equal(noRef.code, EXIT.NEEDS_INPUT);
  for (const f of ['candidates', 'attempts.jsonl', 'questions.json', 'answers.template.json', 'debug/reference.webp']) assert.ok(!(await exists(join(noRef.dir, f))), `${f}: 옛 결과가 남아 있다`);
  assert.equal(stopped(noRef).status, 'needs_input', '보고서는 이번 실행의 것이어야 한다');
  // 3) 답 파일이 결과 폴더 안에 있어도 지우지 않는다.
  const answers = join(ok.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks: { hair: 'ok' } }));
  await run({ prop: true }, { answers }, 'puppet', null, ok.dir);
  assert.ok(await exists(answers), '답 파일을 지우면 안 된다');
});

test('기준 그림: 있으면 파츠마다 기준 그림과 같은 방향인지 견준 결과가 보고서에 들어간다', async () => {
  const r = await run({ marks: true });
  assert.equal(r.code, EXIT.OK);
  assert.ok(r.report!.input.reference?.endsWith('_ref.png'));
  const dir = r.report!.anatomy.items.filter(i => i.check === 'direction');
  for (const part of ['torso', 'head', 'arm_R']) assert.equal(dir.find(i => i.part === part)?.verdict, 'pass', part);
  assert.ok(dir.every(i => i.verdict !== 'fail'));
  assert.ok(await exists(join(r.dir, 'debug', 'reference.webp')));
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /기준 그림과 같은 방향/);
  // 가리지 못한 파츠(이 인형의 다리는 좌우가 거의 같다)는 문제 목록에 알림으로 남는다. 막지는 않는다.
  const open = dir.filter(i => i.verdict === 'unknown');
  assert.ok(open.length > 0);
  const note = r.report!.problems.filter(p => p.code === 'DIRECTION_UNVERIFIED');
  assert.equal(note.length, open.length, '가리지 못한 파츠마다 알림이 하나씩 있어야 한다');
  assert.ok(note.every(p => p.kind === 'info'));
});

test('방향 검수: 기준 그림이 시트와 반대쪽을 보면 파츠를 다시 그리라고 하지 않고, 그림을 뒤집으라고 한다', async () => {
  const r = await run({ marks: true }, {}, 'puppet', { mirrored: true });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
  const bad = stopped(r).anatomy.items.filter(i => i.verdict === 'fail');
  assert.deepEqual(bad.map(i => i.code), ['REF_FACING_MISMATCH']);
  assert.ok(!stopped(r).anatomy.items.some(i => i.code === 'PART_MIRRORED'), '파츠가 뒤집혔다고 하면 안 된다');
  assert.equal(stopped(r).fix_guide, null, '다시 그릴 파츠가 없으니 요청서도 없다');
  assert.ok(!(await exists(join(r.dir, 'fix-guide'))));
  assert.ok(stopped(r).next.some(n => /서로 반대쪽/.test(n) && /좌우로 뒤집어/.test(n)));
});

test('방향 검수: 몸통을 좌우로 뒤집어 그린 시트는 리깅하지 않고 그 파츠를 다시 받으라고 한다', async () => {
  const r = await run({ marks: true, mirror: ['torso'] });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.equal(stopped(r).status, 'blocked');
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '뒤집힌 파츠로 리깅하면 안 된다');
  const it = stopped(r).anatomy.items.find(i => i.code === 'PART_MIRRORED')!;
  assert.equal(it.part, 'torso');
  assert.equal(it.check, 'direction');
  assert.equal(it.verdict, 'fail');
  const items = stopped(r).fix_guide?.items ?? [];
  assert.ok(items.some(i => i.part === 'torso' && i.code === 'PART_MIRRORED'));
  const md = await readFile(join(r.dir, stopped(r).fix_guide!.file), 'utf8');
  assert.match(md, /좌우 방향/);
  assert.match(md, /저장 이름: `torso\.png`/);
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'torso.png')));
  assert.ok(await exists(join(r.dir, 'debug', 'reference.webp')), '기준 그림에서 찾은 자리를 보는 그림이 있어야 한다');
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /리깅하지 않음/);
});

test('방향 검수: 왼쪽을 보는 시트는 리깅하지 않고, 시트와 기준 그림을 뒤집으라고 한다', async () => {
  const r = await run({ mirror: ['leg_R', 'leg_L'] });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.ok(stopped(r).anatomy.items.some(i => i.code === 'FACING_LEFT' && i.verdict === 'fail'));
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
  assert.equal(stopped(r).fix_guide, null, '다시 그릴 파츠가 아니라 입력을 뒤집을 일이라 요청서는 없다');
  assert.ok(stopped(r).next.some(n => /둘 다 좌우로 뒤집/.test(n)));
});

test('방향 검수: 위아래가 뒤바뀐 팔은 리깅하지 않고, 바르게 놓인 가는 팔은 막지 않는다', async () => {
  const bad = await run({ upsideDownArm: true });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(stopped(bad).anatomy.items.some(i => i.code === 'ARM_UPSIDE_DOWN' && i.part === 'arm_R' && i.verdict === 'fail'));
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.part === 'arm_R' && i.code === 'ARM_UPSIDE_DOWN'));
  assert.match(await readFile(join(bad.dir, stopped(bad).fix_guide!.file), 'utf8'), /위아래 방향/);
  const good = await run({ taperedArm: true });
  assert.notEqual(good.code, EXIT.BLOCKED);
  assert.notEqual(good.code, EXIT.NEEDS_INPUT);
  assert.ok(good.report!.anatomy.items.filter(i => i.check === 'arm_ends').every(i => i.verdict === 'pass'));
});

test('소품 붙일 곳: 가리지 못한 소품이 있으면 답 없이는 합격이 안 나고, 묻게 하면 멈추고, 빼라고 답하면 끝까지 간다', async () => {
  // 기준 그림에 막대가 없다. 1) --no-ask: 끝까지 가지만 합격으로 치지 않는다.
  const a = await run({ prop: true }, {}, 'puppet', { noProp: true });
  assert.equal(a.code, EXIT.BELOW);
  assert.ok(a.report!.candidates.every(c => !c.pass), '붙일 곳을 모르는 소품이 있는데 합격이 나오면 안 된다');
  assert.ok(a.report!.problems.some(p => p.code === 'ATTACH_UNSURE'));
  assert.ok(a.report!.candidates[0].global.some(g => g.key === 'attach' && !g.pass));
  // 2) 이름은 답했고 붙일 곳은 답하지 않았다: 리깅하지 않고 멈춘다.
  const t = JSON.parse(await readFile(join(a.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string>; attach: Record<string, string>; checks: Record<string, string> };
  for (const [id, name] of Object.entries(t.parts)) if (/^prop_/.test(name)) t.parts[id] = 'stick';
  const answers = join(a.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ parts: t.parts, attach: { stick: 'unsure' }, checks: { hair: 'ok', view: 'ok' } }));
  const b = await run({ prop: true }, { answers, noAsk: false }, 'puppet', { noProp: true });
  assert.equal(b.code, EXIT.NEEDS_INPUT);
  assert.equal(b.out.reason, 'ATTACH_UNSURE');
  assert.equal(b.out.attach?.[0].part, 'stick');
  assert.ok(!(await exists(join(b.dir, 'candidates'))), '묻는 동안에는 리깅 결과가 있으면 안 된다');
  const q = JSON.parse(await readFile(join(b.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; type: string; blocking: boolean; options?: string[] }> };
  const aq = q.questions.find(x => x.id === 'attach_stick')!;
  assert.equal(aq.type, 'attach');
  assert.equal(aq.blocking, true);
  assert.ok(aq.options!.includes('none'));
  const tpl = JSON.parse(await readFile(join(b.dir, 'answers.template.json'), 'utf8')) as { attach: Record<string, string> };
  assert.equal(tpl.attach.stick, 'unsure', '답 틀에 어림을 미리 채워 넣지 않는다');
  assert.match(await readFile(join(b.dir, 'REPORT.md'), 'utf8'), /소품을 붙일 곳에 답이 필요함/);
  // 3) 빼라고 답했다: 끝까지 가고, 그 소품은 리그에 없다.
  await writeFile(answers, JSON.stringify({ parts: t.parts, attach: { stick: 'none' }, checks: { hair: 'ok', view: 'ok' } }));
  const c = await run({ prop: true }, { answers, noAsk: false }, 'puppet', { noProp: true });
  assert.equal(c.code, EXIT.OK);
  assert.ok(c.report!.problems.some(p => p.code === 'PROP_DROPPED'));
  assert.ok(!c.report!.problems.some(p => p.code === 'ATTACH_UNSURE'));
  assert.ok(!c.report!.problems.some(p => p.code === 'PROP_UNPLACED'), '일부러 뺀 소품을 "자리를 몰라 뺐다"고 하면 안 된다');
  assert.ok(!c.report!.next.some(n => /리그에서 빠진 파츠/.test(n)));
  const rig = await loadRig(join(c.dir, c.report!.candidates[0].files.rig));
  assert.ok(!rig.parts.some(p => p.name === 'stick'));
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
  try { code = await cmdRun({ input: join(first.dir, 'parts'), ref: first.refPath!, out: first.dir, noAsk: true, noPreview: true, maxRefine: 40 }); }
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
