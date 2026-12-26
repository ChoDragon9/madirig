// run 명령을 처음부터 끝까지 돌려 보는 테스트. 가짜 파츠 시트를 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawPuppetSheet, drawPuppetReference, SEEN } from './helpers/puppet.js';
import { writePng, readRaster } from '../src/io/image.js';
import { cmdRun, RunOptions, lookAbout } from '../src/cli/run.js';
import { checkRig, loadRig } from '../src/cli/rigfile.js';
import { EXIT } from '../src/cli/main.js';
import { propOrder } from '../src/solve/place.js';
import { buildZip, crc32 } from '../src/io/zip.js';
import { iGa, eulReul, waGwa } from '../src/core/ko.js';
import type { Raster } from '../src/core/raster.js';
import type { RunReport } from '../src/cli/report.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';
import { clearMatchCache } from '../src/core/refmatch.js';

test('눈 확인: 아무도 보지 않은 리그는 합격이 아니라 확인 필요(종료 코드 5)이고, 무엇을 봐야 하는지 적힌다', async () => {
  const r = await run({});
  assert.equal(r.code, EXIT.REVIEW); assert.equal(r.report!.status, 'review'); assert.ok(r.report!.candidates.every(c => !c.pass && c.verdict === 'review'));
  assert.ok(r.report!.problems.some(p => p.code === 'EYE_CHECK_PENDING'));
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered: boolean }> };
  assert.deepEqual(q.questions.filter(x => !x.answered).map(x => x.id.replace(/_[0-9a-z]{8}$/, '')).sort(), Object.keys(SEEN).sort());
  const md = await readFile(join(r.dir, 'REPORT.md'), 'utf8'); assert.match(md, /확인 필요/);
  // 합격한 안이 셋이 안 되는 까닭과 다음에 할 일이 결과에 적힌다.
  assert.equal(r.report!.shortage!.passing, 0); assert.match(md, /서로 다른 합격 안이 0개예요.*눈 확인/); assert.ok(r.report!.next.length > 0);
  assert.equal((r.out as { shortage?: string }).shortage, r.report!.shortage!.why); assert.deepEqual((r.out as { next?: string[] }).next, r.report!.next);
});

test('정상 시트: 눈 확인까지 답하면 합격한 안이 나오고 리그 파일이 검사를 통과한다', async () => {
  const r = await runSeen({});
  assert.equal(r.code, EXIT.OK);
  assert.ok(r.report);
  assert.equal(r.report.status, 'ok');
  assert.ok(r.report.candidates.length >= 1 && r.report.candidates.length <= 3);
  assert.ok(r.report.candidates[0].pass);
  for (const c of r.report.candidates) {
    const rig = await loadRig(join(r.dir, c.files.rig));
    assert.equal(rig.format, 'madirig-rig-1');
    const images = new Map<string, Raster>(); for (const p of rig.parts) images.set(p.name, await readRaster(join(r.dir, c.files.rig, '..', p.image)));
    const lines = checkRig(rig, images, new Set(rig.parts.map(p => p.image)));
    for (const line of lines) assert.ok(line.pass, `${c.id}안 ${line.id} ${line.label}: ${line.text}`);
    // 표에서 리그 파일로 재는 검사가 빠지지 않았는지.
    for (const id of ['마1', '마2', '라2', '라3', '라4', '라6', '라7', '라8', '라9', '다6', '다9', '다10']) assert.ok(lines.some(l => l.id === id), id);
    for (const id of ['다1', '다2', '다3', '다4', '다5', '다6', '다7', '차9']) assert.ok(c.checks.some(l => l.id === id), `보고서의 ${id}`);
    assert.ok(rig.limits.arm_R_lo[0] <= -120 && rig.limits.leg_R_lo[1] >= 120, `앉고 달리는 데 쓰는 각도까지는 접히지 않고 굽어야 한다 (${rig.limits.arm_R_lo}, ${rig.limits.leg_R_lo})`);
    assert.ok(rig.ik.length >= 4, '팔다리 IK가 있어야 한다');
    assert.ok(rig.meta && (rig.meta as Record<string, unknown>).sheet_joints);
  }
  for (const f of ['REPORT.md', 'attempts.jsonl', 'questions.json', 'answers.template.json', 'debug/numbered.webp', 'parts/parts.json', 'parts/head.png']) assert.ok(await exists(join(r.dir, f)), f);
  const pj = JSON.parse(await readFile(join(r.dir, 'parts', 'parts.json'), 'utf8')) as { note: string; parts: Array<{ image: string }> };
  assert.match(pj.note, /box로 다시 오리지 말고/); for (const p of pj.parts) assert.ok(await exists(join(r.dir, 'parts', p.image)), p.image);
  assert.equal(r.report.fix_guide, null, '정상 시트에는 수정 가이드가 없어야 한다');
});

test('같은 입력이면 같은 rig.json이 나온다', async () => {
  // 두 번째 실행이 첫 실행의 찾기 결과를 가져다 쓰면 계산이 흔들리는 것을 못 잡으니, 사이에서 기억을 비운다.
  clearMatchCache();
  const a = await run({});
  clearMatchCache();
  const b = await run({});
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
  // 이름을 알고 나면 사전 검수가 돈다. 계산으로 가리지 못한 좌우 방향은 리깅하기 전에 한꺼번에 묻는다 (검사 기준표 나5).
  const asked = await quiet({ input: sheet, out: dir, answers, noAsk: false, noPreview: true, maxRefine: 40 });
  assert.equal(asked.code, EXIT.NEEDS_INPUT);
  assert.equal((JSON.parse(asked.out) as { reason: string }).reason, 'ANATOMY_CHECK_NEEDED');
  assert.ok(!(await exists(join(dir, 'candidates'))), '답을 받기 전에는 리깅하지 않는다');
  const q2 = JSON.parse(await readFile(join(dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; answered: boolean; options: string[]; show?: string }> };
  const lookQs = q2.questions.filter(x => x.id.startsWith('look_'));
  assert.ok(lookQs.length > 0 && lookQs.every(x => x.blocking && !x.answered && x.options.join() === 'ok,problem,unsure' && x.show));
  const t2 = JSON.parse(await readFile(join(dir, 'answers.template.json'), 'utf8')) as { checks: Record<string, string> };
  for (const x of lookQs) assert.ok(x.id in t2.checks, `${x.id}: 답 틀에 자리가 있어야 한다`);
  // unsure는 답이 아니다. 다시 묻는다.
  await writeFile(answers, JSON.stringify({ ...t, checks: { ...t.checks, ...Object.fromEntries(lookQs.map(x => [x.id, 'unsure'])) } }));
  assert.equal((await quiet({ input: sheet, out: dir, answers, noAsk: false, noPreview: true, maxRefine: 40 })).code, EXIT.NEEDS_INPUT);
  await writeFile(answers, JSON.stringify({ ...t, checks: { ...t.checks, ...Object.fromEntries(lookQs.map(x => [x.id, 'ok'])) } }));
  const second = await quiet({ input: sheet, out: dir, answers, noAsk: false, noPreview: true, maxRefine: 40 });
  assert.notEqual(second.code, EXIT.NEEDS_INPUT);
  assert.notEqual(second.code, EXIT.ERROR);
  const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as RunReport;
  assert.ok(report.parts.some(p => p.name === 'stick'));
  assert.equal(report.placements.find(p => p.part === 'stick')?.on, 'hand_R', '막대는 기준 그림에서 쥐고 있는 앞쪽 손에 붙어야 한다');
  assert.ok(!report.eye.pending.some(q => q.startsWith('hand_')), JSON.stringify(report.eye.pending));
  assert.ok(await exists(join(dir, 'debug', 'hands.webp')), '손을 크게 보는 그림이 있어야 한다');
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
  const ok = await runSeen({ prop: true });
  assert.equal(ok.code, EXIT.OK);
  for (const f of ['candidates', 'attempts.jsonl', 'questions.json', 'answers.template.json', 'debug/reference.webp']) assert.ok(await exists(join(ok.dir, f)), f);
  // 1) 같은 폴더에, 이번에는 이름 질문에서 멈춘다.
  const ask = await run({ prop: true }, { noAsk: false }, 'puppet', {}, ok.dir);
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.equal(ask.out.reason, 'PROP_UNNAMED');
  for (const f of ['candidates', 'attempts.jsonl', 'REPORT.md', 'report.json', 'compare.webp', 'fix-guide']) assert.ok(!(await exists(join(ask.dir, f))), `${f}: 옛 결과가 남아 있다`);
  assert.ok(await exists(join(ask.dir, 'questions.json')), '이번 실행의 질문은 있어야 한다');
  // 2) 다시 합격 결과를 만든 뒤, 같은 폴더에 기준 그림 없이 돌린다.
  const again = await runSeen({ prop: true }, {}, {}, ok.dir);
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
  const r = await runSeen({ marks: true });
  assert.equal(r.code, EXIT.OK);
  assert.ok(r.report!.input.reference?.endsWith('_ref.png'));
  const dir = r.report!.anatomy.items.filter(i => i.check === 'direction');
  for (const part of ['torso', 'head', 'arm_R']) assert.equal(dir.find(i => i.part === part)?.verdict, 'pass', part);
  assert.ok(dir.every(i => i.verdict !== 'fail'));
  assert.ok(await exists(join(r.dir, 'debug', 'reference.webp')));
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /기준 그림과 같은 방향/);
  // 가리지 못해 물은 파츠가 남아 있지 않다: 기준 그림으로 가렸거나, 그림을 보고 한 답으로 통과했다.
  assert.ok(dir.every(i => i.verdict === 'pass'), JSON.stringify(dir.filter(i => i.verdict !== 'pass').map(i => i.part)));
  assert.ok(!r.report!.problems.some(p => p.code === 'DIRECTION_UNSURE'));
});

test('답을 그림에 묶는 지문: 그림 순서와는 상관없고, 파츠 그림이나 기준 그림이 하나라도 바뀌면 달라진다', () => {
  assert.equal(lookAbout(['a', 'b'], 'r'), lookAbout(['b', 'a'], 'r'));
  assert.notEqual(lookAbout(['a', 'b'], 'r'), lookAbout(['a', 'c'], 'r'));
  assert.notEqual(lookAbout(['a', 'b'], 'r'), lookAbout(['a', 'b'], 'r2'));
  assert.notEqual(lookAbout(['a', 'b'], 'r'), lookAbout(['a'], 'r'));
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
