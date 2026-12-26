// run 명령: 보는 방향, 소품 붙일 곳, 다시 받은 파츠.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PuppetOptions, SEEN } from './helpers/puppet.js';
import { readRaster } from '../src/io/image.js';
import { cmdRun } from '../src/cli/run.js';
import { LOOKS_OK } from './helpers/looks.js';
import { loadRig } from '../src/cli/rigfile.js';
import { EXIT } from '../src/cli/main.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';

test('가5 몸통 이름: 뒷머리를 몸통이라고 부르고 진짜 몸통을 소품으로 두면, 리깅하지 않고 몸통이 어느 조각인지 묻는다', async () => {
  // 조각 번호를 알아낸다 (기준 그림 없이 돌리면 이름만 붙이고 바로 멈춘다).
  const first = await run({}, {}, 'puppet', null);
  const pj = JSON.parse(await readFile(join(first.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> };
  const hairId = pj.parts.find(p => p.name === 'hair_back')!.id;
  // 틀린 이름: 뒷머리 조각에 torso, 진짜 몸통(더 넓은 조각)에는 소품 이름.
  const wrong = Object.fromEntries(pj.parts.map(p => [String(p.id), p.name === 'torso' ? 'cape' : p.name === 'hair_back' ? 'torso' : p.name]));
  const answers = join(first.dir, 'names.json');
  await writeFile(answers, JSON.stringify({ parts: wrong, checks: { hair: 'ok', view: 'ok' } }));
  const r = await run({}, { answers });
  assert.equal(r.code, EXIT.NEEDS_INPUT, '--no-ask로도 건너뛰지 못한다');
  assert.equal(r.out.reason, 'ANATOMY_CHECK_NEEDED');
  assert.deepEqual(r.out.anatomy?.map(i => [i.part, i.id, i.code]), [['torso', hairId, 'TORSO_NAME_UNSURE']]);
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '답을 받기 전에는 리깅하지 않는다');
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; show?: string }> };
  const tq = q.questions.find(x => x.id.startsWith(`look_가5_torso_${hairId}_`))!;
  assert.ok(tq.blocking && tq.show === 'debug/numbered.webp');
  // 몸통이 아니라고 답하면 막되, 그림을 다시 받으라는 요청서가 아니라 이름을 고치라는 안내가 나온다.
  await writeFile(answers, JSON.stringify({ parts: wrong, checks: { hair: 'ok', view: 'ok', [tq.id]: 'problem' } }));
  const no = await run({}, { answers });
  assert.equal(no.code, EXIT.BLOCKED);
  assert.equal(no.report!.fix_guide, null);
  assert.ok(no.report!.next.some(n => /parts에서 진짜 몸통 조각의 번호에 torso라고 적고/.test(n)));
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

test('나7 보는 쪽: 두 발끝이 왼쪽이면 멈춰서 묻고, 왼쪽을 보는 시트라고 답하면 리깅하지 않고 시트와 기준 그림을 뒤집으라고 한다', async () => {
  // 왼쪽을 보는 시트와 왼쪽을 보는 기준 그림 (이 인형은 몸통과 팔의 좌우가 같아서, 다리와 머리와 기준 그림을 뒤집으면 통째로 뒤집은 것과 같다. 머리는 눈이 앞쪽으로 치우쳐 있다).
  const left: PuppetOptions = { mirror: ['leg_R', 'leg_L', 'head'] };
  const ask = await run(left, {}, 'puppet', { mirrored: true });
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.ok(stopped(ask).anatomy.items.some(i => i.code === 'FACING_UNSURE' && i.verdict === 'unknown'));
  assert.ok(!(await exists(join(ask.dir, 'candidates'))));
  const qs = JSON.parse(await readFile(join(ask.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean }> };
  assert.ok(qs.questions.some(x => x.id.startsWith('look_나7_sheet_') && x.blocking));
  const r = await run(left, {}, 'puppet', { mirrored: true }, undefined, { ...LOOKS_OK, '나7:sheet': 'problem' });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.ok(stopped(r).anatomy.items.some(i => i.code === 'FACING_LEFT' && i.verdict === 'fail'));
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
  assert.equal(stopped(r).fix_guide, null, '다시 그릴 파츠가 아니라 입력을 뒤집을 일이라 요청서는 없다');
  assert.ok(stopped(r).next.some(n => /둘 다 좌우로 뒤집/.test(n)));
  // 기준 그림은 오른쪽을 보는데 시트의 다리만 왼쪽을 보면: 기준 그림과 반대로 맞는 다리가 나온다.
  // 시트가 통째로 뒤집힌 것일 수 있으니, 보는 쪽을 답하기 전에는 다리를 다시 그리라는 요청서를 내지 않는다.
  const mixed = await run(left);
  assert.equal(mixed.code, EXIT.BLOCKED);
  assert.ok(stopped(mixed).anatomy.items.some(i => /^leg_/.test(i.part) && i.code === 'PART_MIRRORED'));
  assert.equal(stopped(mixed).fix_guide, null);
  assert.ok(stopped(mixed).next.some(n => /시트가 왼쪽을 보는 그림이면/.test(n)) && stopped(mixed).next.some(n => /look_나7_sheet_[0-9a-z]{8}/.test(n)));
});

test('나6 팔의 위아래: 위아래가 뒤바뀌어 보이는 팔은 멈춰서 묻고, 뒤바뀌었다고 답하면 리깅하지 않는다. 바르게 놓인 가는 팔은 묻지 않는다', async () => {
  const ask = await run({ upsideDownArm: true });
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.ok(stopped(ask).anatomy.items.some(i => i.code === 'ARM_ENDS_UNSURE' && i.part === 'arm_R' && i.verdict === 'unknown'));
  assert.ok(!(await exists(join(ask.dir, 'candidates'))));
  const bad = await run({ upsideDownArm: true }, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '나6:arm_R': 'problem' });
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
  assert.equal(a.code, EXIT.REVIEW);
  assert.ok(a.report!.candidates.every(c => !c.pass), '붙일 곳을 모르는 소품이 있는데 합격이 나오면 안 된다');
  assert.ok(a.report!.problems.some(p => p.code === 'ATTACH_UNSURE'));
  assert.ok(a.report!.candidates[0].global.some(g => g.key === 'attach' && !g.pass));
  // 기준 그림에서 못 찾은 소품은 붙는 곳을 적어도 놓을 수 없으므로, 된다고 안내하지 않는다.
  const said = await readFile(join(a.dir, 'REPORT.md'), 'utf8');
  assert.doesNotMatch(said, /기준 그림을 주거나/);
  assert.match(said, /놓을 자리를 알 수 없어요.*none/); assert.doesNotMatch(said, /붙는 곳을 적으면 확인됨/);
  // 같은 보고서의 고치는 법도 반대로 말하지 않는다: 고를 곳이 none뿐인 소품에는 붙는 곳을 적으라고만 하지 않는다.
  assert.match(said, /고를 수 있는 곳이 none뿐인 소품은 붙는 곳을 적어도 놓을 수 없/); assert.doesNotMatch(said, /적으세요\. 붙는 곳은 head/);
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
  // 2b) 사전 검수의 묻기도 남아 있으면 한 번만 멈춘다: 소품 질문이 같은 질문 파일에 함께 들어 있고, 그렇다고 알려 준다.
  //     (위에서 쓴 답 파일에는 눈으로 본 답이 이미 합쳐져 있어서, 그 답이 없는 파일을 따로 쓴다.)
  const noLooks = join(a.dir, 'answers_no_looks.json');
  await writeFile(noLooks, JSON.stringify({ parts: t.parts, attach: { stick: 'unsure' }, checks: { hair: 'ok', view: 'ok' } }));
  const both = await run({ prop: true }, { answers: noLooks, noAsk: false }, 'puppet', { noProp: true }, undefined, false);
  assert.equal(both.code, EXIT.NEEDS_INPUT);
  assert.equal(both.out.reason, 'ANATOMY_CHECK_NEEDED');
  assert.equal(both.out.attach?.[0].part, 'stick');
  const bothAsk = (JSON.parse(await readFile(join(both.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; ask: string }> }).questions.find(x => x.id === 'attach_stick')!.ask;
  // 기준 그림을 이미 줬으니 "기준 그림을 주세요"가 아니라 다른 그림으로 바꾸라고 한다.
  assert.match(bothAsk, /다른 기준 그림으로 바꿔/);
  assert.match(both.out.message ?? '', /소품을 붙일 곳 1건\(stick\)도 같은 questions\.json에 있어요/);
  const bq = JSON.parse(await readFile(join(both.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean }> };
  assert.ok(bq.questions.some(x => x.id === 'attach_stick' && x.blocking) && bq.questions.some(x => /^look_나5_arm_R_/.test(x.id) && x.blocking), '소품 질문과 방향 질문이 한 파일에 있다');
  // 3) 빼라고 답했다: 끝까지 가고, 그 소품은 리그에 없다.
  await writeFile(answers, JSON.stringify({ parts: t.parts, attach: { stick: 'none' }, checks: SEEN }));
  const c = await run({ prop: true }, { answers, noAsk: false }, 'puppet', { noProp: true });
  assert.equal(c.code, EXIT.OK);
  // 빼라고 답한 것은 할 일이 없는 알림이다. 문제로 세지 않고, 기록은 알림에 남는다.
  assert.ok(c.report!.notices.some(p => p.code === 'PROP_DROPPED')); assert.ok(!c.report!.problems.some(p => p.code === 'PROP_DROPPED'));
  assert.ok(!c.report!.problems.some(p => p.code === 'ATTACH_UNSURE'));
  assert.ok(!c.report!.problems.some(p => p.code === 'PROP_UNPLACED'), '일부러 뺀 소품을 "자리를 몰라 뺐다"고 하면 안 된다');
  assert.ok(!c.report!.next.some(n => /리그에서 빠진 파츠/.test(n)));
  const rig = await loadRig(join(c.dir, c.report!.candidates[0].files.rig));
  assert.ok(!rig.parts.some(p => p.name === 'stick'));
});

test('다시 받은 파츠: parts 폴더에 단색 배경 그림을 덮어쓰고 그 폴더로 다시 돌릴 수 있다. 옛 그림을 보고 한 답은 쓰이지 않는다', async () => {
  const first = await runSeen({});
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
  const again = async (answers?: string): Promise<number> => {
    try { return await cmdRun({ input: join(first.dir, 'parts'), ref: first.refPath!, out: first.dir, noAsk: true, noPreview: true, maxRefine: 40, ...(answers ? { answers } : {}) }); }
    finally { process.stdout.write = write; process.stderr.write = err; }
  };
  // 그림이 바뀌었으니, 앞에서 옛 그림을 보고 한 답(팔의 좌우 방향)은 쓰이지 않고 다시 묻는다.
  const old = first.answers!;
  assert.equal(await again(old), EXIT.NEEDS_INPUT, '옛 그림을 보고 한 답으로 새 그림이 통과하면 안 된다');
  const asked = JSON.parse(await readFile(join(first.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered: boolean }> };
  const lookQs = asked.questions.filter(q => q.id.startsWith('look_'));
  assert.ok(lookQs.length > 0 && lookQs.every(q => !q.answered));
  const oldChecks = (JSON.parse(await readFile(old, 'utf8')) as { checks: Record<string, string> }).checks;
  for (const q of lookQs) assert.ok(!(q.id in oldChecks), `${q.id}: 질문 이름이 옛 그림 때와 달라야 한다`);
  // 새 그림을 보고 답하면 끝까지 간다.
  const fresh = join(first.dir, 'answers.json');
  await writeFile(fresh, JSON.stringify({ checks: { ...SEEN, ...Object.fromEntries(lookQs.map(q => [q.id, 'ok'])) } }));
  process.stdout.write = (() => true) as typeof process.stdout.write; process.stderr.write = (() => true) as typeof process.stderr.write;
  const code = await again(fresh);
  // 배경이 지워지고, 원래 파츠 크기로 돌아와 있어야 한다.
  const after = await boxOf();
  assert.ok(Math.abs(after.w - before.w) <= 4 && Math.abs(after.h - before.h) <= 4, `머리 상자 ${before.w}x${before.h} → ${after.w}x${after.h}`);
  const head = await readRaster(f);
  assert.ok(head.data[3] < 10, '다시 쓴 파츠의 모서리는 투명해야 한다');
});

test('나9 발끝 예외: 맞춤만 뒤집혔다고 나온 다리를 그림을 보고 답해도, 팔다리의 앞뒤(나9)는 그대로 묻는다', async () => {
  // 틀린 예: 두 팔의 자리를 바꾼 시트. 기준 그림은 뒤쪽 다리만 뒤집어, 발끝과 맞춤이 어긋나게 해요.
  const opts: PuppetOptions = { redFarArm: true, swapArms: true };
  const first = await run(opts, {}, 'puppet', { mirror: ['leg_L'] }, undefined, false);
  const items = (r: typeof first) => stopped(r).anatomy.items;
  assert.equal(items(first).find(i => i.check === 'direction' && i.part === 'leg_L')!.code, 'DIRECTION_UNSURE');
  assert.ok(items(first).some(i => i.check === 'limb_order'), '첫 멈춤에서 나9도 잰다');
  const q = JSON.parse(await readFile(join(first.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string }> };
  const answers = join(first.dir, 'leg.json');
  await writeFile(answers, JSON.stringify({ checks: { [q.questions.find(x => x.id.startsWith('look_나5_leg_L_'))!.id]: 'ok' } }));
  const again = await run(opts, { answers }, 'puppet', { mirror: ['leg_L'] }, undefined, false);
  const report = JSON.parse(await readFile(join(again.dir, 'anatomy.json'), 'utf8')) as { items: Array<{ check: string; code?: string; verdict: string }> };
  assert.ok(report.items.some(i => i.check === 'limb_order' && i.verdict !== 'pass'), '다리에 답해도 나9는 남는다');
});
