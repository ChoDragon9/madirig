// run 명령: 멈춰서 묻고 답을 받아 이어 가는 것과, 옛 결과 지우기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawPuppetSheet, drawPuppetReference } from './helpers/puppet.js';
import { writePng } from '../src/io/image.js';
import { cmdRun, RunOptions } from '../src/cli/run.js';
import { EXIT } from '../src/cli/main.js';
import type { RunReport } from '../src/cli/report.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';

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
  const first = await quiet({ input: sheet, out: dir, noAsk: false, noPreview: true, maxRefine: 40, body: 'teen', handKind: 'bare' });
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
  const asked = await quiet({ input: sheet, out: dir, answers, noAsk: false, noPreview: true, maxRefine: 40, body: 'teen', handKind: 'bare' });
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
  assert.equal((await quiet({ input: sheet, out: dir, answers, noAsk: false, noPreview: true, maxRefine: 40, body: 'teen', handKind: 'bare' })).code, EXIT.NEEDS_INPUT);
  await writeFile(answers, JSON.stringify({ ...t, checks: { ...t.checks, ...Object.fromEntries(lookQs.map(x => [x.id, 'ok'])) } }));
  const second = await quiet({ input: sheet, out: dir, answers, noAsk: false, noPreview: true, maxRefine: 40, body: 'teen', handKind: 'bare' });
  assert.notEqual(second.code, EXIT.NEEDS_INPUT);
  assert.notEqual(second.code, EXIT.ERROR);
  const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as RunReport;
  assert.ok(report.parts.some(p => p.name === 'stick'));
  assert.equal(report.placements.find(p => p.part === 'stick')?.on, 'hand_R', '막대는 기준 그림에서 쥐고 있는 앞쪽 손에 붙어야 한다');
  assert.ok(!report.eye.pending.some(q => q.startsWith('hand_')), JSON.stringify(report.eye.pending));
  assert.ok(await exists(join(dir, 'debug', 'hands.webp')), '손을 크게 보는 그림이 있어야 한다');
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
