// run 명령: 리깅하기 전의 해부학 검수와 있어야 할 부위.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOOKS_OK } from './helpers/looks.js';
import { EXIT } from '../src/cli/main.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';

test('해부학 사전 검수: 윤곽이 대칭인 손과 곧은 팔은 묻지 않고 통과한다', async () => {
  const r = await runSeen({});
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
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'hand_R_표시.png')));
  assert.match(md, /첨부 그림: [^\n]*hand_R_표시\.png/); assert.match(md, /!\[hand_R 표시\]/); assert.match(md, /빨간 곳은 지금 한쪽에만 튀어나온 곳/);
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /리깅하지 않음/);
});

test('사람 확인: 답 파일에 손 좌우를 어떻게 적어도 그것만으로는 리깅하지 않고, --human-hand로 확인해야 리깅한다', async () => {
  const first = await run({ thumbs: true }), hands = stopped(first).parts.filter(p => p.role === 'hand');
  const right = (h: { name: string }): 'right' | 'left' => (h.name === 'hand_R' ? 'right' : 'left');
  // 비서가 두 손이 다 맞다고 적고, 사람이라고도 적은 답. 그림이 뒤집힌 손이어도 똑같이 적을 수 있다.
  const checks: Record<string, string> = { hair: 'ok', view: 'ok' };
  for (const h of hands) { checks[`hand_${h.id}_is`] = right(h); checks[`hand_${h.id}_by`] = 'human'; }
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ checks }));
  const r = await run({ thumbs: true }, { answers });
  assert.equal(r.code, EXIT.NEEDS_INPUT); assert.ok(!(await exists(join(r.dir, 'candidates'))));
  assert.equal(stopped(r).anatomy.items.filter(i => i.code === 'HAND_HUMAN_NEEDED').length, 2);
  assert.ok(stopped(r).next.some(n => hands.every(h => n.includes(`${h.id}=<right|left>`))), '어떻게 확인해 주는지 적는다');
  // 사용자가 한 손이 반대쪽이라고 하면, 비서의 답과 상관없이 막는다.
  const bad = await run({ thumbs: true }, { answers, humanHands: Object.fromEntries(hands.map(h => [h.id, 'left' as const])) });
  assert.equal(bad.code, EXIT.BLOCKED); assert.ok(stopped(bad).anatomy.items.some(i => i.code === 'HAND_WRONG_SIDE' && i.part === 'hand_R'));
  // 사용자가 맞다고 확인하면 답 파일의 손 답이 없어도 리깅하고 합격한다.
  const ok = await runSeen({ thumbs: true }, { humanHands: Object.fromEntries(hands.map(h => [h.id, right(h)])) });
  assert.equal(ok.code, EXIT.OK); assert.ok(ok.report!.anatomy.items.filter(i => i.check === 'hand_side').every(i => i.verdict === 'pass' && i.measured.source === 'human'));
  // 손이 아닌 번호를 적으면 넘겨짚지 않는다.
  await assert.rejects(run({ thumbs: true }, { answers, humanHands: { 99: 'left' } }), /99번은 손 파츠가 아니에요/);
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
  // 답만으로는 바꿔 붙인 채로 리깅하지 않는다. 사용자가 확인하면 리깅한다.
  const asked = await run({ thumbs: true }, { answers });
  assert.equal(asked.code, EXIT.NEEDS_INPUT); assert.equal(stopped(asked).anatomy.hands_swapped, true);
  const r = await run({ thumbs: true }, { answers, humanHands: Object.fromEntries(hands.map(h => [h.id, h.name === 'hand_R' ? 'left' as const : 'right' as const])) });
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

test('나2 팔꿈치 경고: 10도에서 22도 사이로 젖혀진 팔은 리깅은 하되, 그림을 보고 답하기 전에는 어떤 안도 합격하지 못한다', async () => {
  const open = await run({ bentArm: 'slight_backward' });
  const item = open.report!.anatomy.items.find(i => i.check === 'arm_bend' && i.part === 'arm_R')!;
  assert.equal(item.code, 'ARM_BEND_REVIEW');
  assert.equal(item.verdict, 'unknown');
  assert.equal(open.code, EXIT.REVIEW, '안은 내지만 합격은 아니다');
  assert.ok(open.report!.candidates[0].checks.some(l => l.id === '나2' && l.grade === 'warn' && !l.pass), '판정 줄로도 남는다');
  assert.ok(await exists(join(open.dir, 'candidates', '1', 'rig.json')));
  assert.ok(open.report!.candidates.every(c => !c.pass));
  const metaOf = async (dir: string): Promise<{ anatomy?: string }> => (JSON.parse(await readFile(join(dir, 'candidates', '1', 'rig.json'), 'utf8')) as { meta: { anatomy?: string } }).meta;
  assert.notEqual((await metaOf(open.dir)).anatomy, 'pass', '경고가 열려 있는 리그에는 검수를 통과했다고 적지 않는다 (animate가 동작을 입히지 않는다)');
  assert.ok(open.report!.problems.some(p => p.code === 'REVIEW_NEEDED'));
  const qs = JSON.parse(await readFile(join(open.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; answered: boolean }> };
  const q = qs.questions.find(x => x.id.startsWith('look_나2_arm_R_'))!;
  assert.ok(q && !q.blocking && !q.answered, '경고는 리깅을 막지 않는 질문으로 나온다');
  // 그림을 보고 문제없다고 답하면 합격할 수 있다.
  const fine = await runSeen({ bentArm: 'slight_backward' }, {}, {}, undefined, {}, { ...LOOKS_OK, '나2:arm_R': 'ok' });
  assert.equal(fine.code, EXIT.OK);
  assert.ok(!fine.report!.problems.some(p => p.code === 'REVIEW_NEEDED'));
  assert.equal((await metaOf(fine.dir)).anatomy, 'pass');
  const fineQs = JSON.parse(await readFile(join(fine.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered: boolean; answer?: string }> };
  assert.ok(fineQs.questions.some(x => x.id.startsWith('look_나2_arm_R_') && x.answered && x.answer === 'ok'), '답한 질문도 결과에 남는다');
  // 거꾸로 꺾인 것이 맞다고 답하면 리깅하지 않고 그 팔을 다시 받으라고 한다.
  const bad = await run({ bentArm: 'slight_backward' }, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '나2:arm_R': 'problem' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.part === 'arm_R' && i.code === 'ARM_BENT_BACKWARD'));
});

test('나5 좌우 방향 묻기: 기준 그림으로 가리지 못한 파츠는 답 없이는 리깅하지 않고 (--no-ask로도 못 건너뛴다), 뒤집혔다고 답하면 그 파츠를 다시 받으라고 한다', async () => {
  const ask = await run({}, {}, 'puppet', {}, undefined, false);
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.equal(ask.out.reason, 'ANATOMY_CHECK_NEEDED');
  assert.ok(!(await exists(join(ask.dir, 'candidates'))));
  const open = stopped(ask).anatomy.items.filter(i => i.code === 'DIRECTION_UNSURE');
  assert.deepEqual(open.map(i => i.part).sort(), ['arm_L', 'arm_R', 'hair_front', 'torso'], '무늬 없는 곧은 팔과, 좌우가 거의 같은 몸통과 앞머리를 묻는다');
  // 나15: 손 인식 모델을 끄고 돌리면 손목을 맞는 끝에서 찾았는지 견줄 것이 없어, 두 손 모두 묻는다 (재지 못한 것을 통과로 치지 않는다).
  assert.deepEqual(stopped(ask).anatomy.items.filter(i => i.code === 'HAND_WRIST_UNSURE').map(i => i.part).sort(), ['hand_L', 'hand_R']);
  const askQs = JSON.parse(await readFile(join(ask.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean; show?: string }> };
  const wristQs = askQs.questions.filter(x => /^look_나15_hand_\d+_[0-9a-z]{8}$/.test(x.id));
  assert.ok(wristQs.length === 2 && wristQs.every(x => x.blocking && x.show === 'debug/hands.webp'));
  // 좌우가 거의 같은 그림(이 인형의 몸통, 앞머리)도 말없이 통과시키지 않고 묻는다.
  // 머리는 눈과 입이 앞쪽으로 조금 치우쳐 있어서, 기준 그림과 견줘 바른 방향이라고 가려진다.
  assert.equal(stopped(ask).anatomy.items.find(i => i.check === 'direction' && i.part === 'head')?.verdict, 'pass');
  for (const part of ['torso', 'hair_front']) assert.equal(stopped(ask).anatomy.items.find(i => i.check === 'direction' && i.part === part)?.code, 'DIRECTION_UNSURE', part);
  assert.ok(!stopped(ask).anatomy.items.some(i => i.check === 'direction' && /^leg_/.test(i.part) && i.verdict !== 'pass'), '발끝이 또렷이 오른쪽인 다리는 묻지 않는다');
  assert.ok(stopped(ask).next.some(n => /ok\(문제없음\), problem\(문제 있음\), unsure\(모름\)/.test(n)));
  assert.match(await readFile(join(ask.dir, 'REPORT.md'), 'utf8'), /look_나5_arm_R_[0-9a-z]{8}/);
  const bad = await run({}, {}, 'puppet', {}, undefined, { ...LOOKS_OK, '나5:arm_R': 'problem' });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(stopped(bad).anatomy.items.some(i => i.part === 'arm_R' && i.code === 'PART_MIRRORED' && i.verdict === 'fail'));
  assert.ok((stopped(bad).fix_guide?.items ?? []).some(i => i.part === 'arm_R' && i.code === 'PART_MIRRORED'));
});

test('가4 있어야 할 부위: 손이 하나 없는 시트는 반대쪽 그림을 베껴 쓰지 않고 리깅을 막는다. 묻게 하면 답 틀에 적을 자리가 나온다', async () => {
  // 틀린 예: 손을 한 장만 그린 시트. --no-ask로 돌려도 리깅하지 않는다.
  const bad = await run({ omit: ['hand_L'] });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.equal(bad.out.reason, 'PARTS_INCOMPLETE');
  assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  assert.deepEqual(stopped(bad).anatomy.items.filter(i => i.verdict === 'fail').map(i => `${i.part}:${i.code}`), ['hand_L:PART_MISSING']);
  assert.ok(stopped(bad).next.some(n => /absent/.test(n) && /same_as/.test(n)));
  assert.match(await readFile(join(bad.dir, 'REPORT.md'), 'utf8'), /있어야 할 부위/);
  // 멈춰도 답 틀은 남긴다: 이름을 고치거나 없는 까닭을 적을 자리가 있어야 한다.
  assert.deepEqual((JSON.parse(await readFile(join(bad.dir, 'answers.template.json'), 'utf8')) as { absent?: Record<string, string> }).absent, { hand_L: '' });
  // 묻게 하면 이름 질문에서 멈추고, 답 틀에 없는 까닭을 적을 자리가 있다.
  const ask = await run({ omit: ['hand_L'] }, { noAsk: false });
  assert.equal(ask.code, EXIT.NEEDS_INPUT);
  assert.equal(ask.out.reason, 'PART_MISSING');
  const tpl = JSON.parse(await readFile(join(ask.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string>; absent?: Record<string, string> };
  assert.deepEqual(tpl.absent, { hand_L: '' });
  // 이름만 확인해 주고 없는 까닭을 비워 두면 여전히 리깅하지 않는다.
  const answers = join(ask.dir, 'answers.json');
  await writeFile(answers, JSON.stringify(tpl));
  assert.equal((await run({ omit: ['hand_L'] }, { answers, noAsk: false })).code, EXIT.BLOCKED);
  // 같은 이름을 두 조각에 붙인 답도 막는다 (왼손만 두 장).
  const full = await run({}, { noAsk: false }, 'puppet', null);
  const parts = (JSON.parse(await readFile(join(full.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> }).parts;
  const twice = join(full.dir, 'twice.json');
  await writeFile(twice, JSON.stringify({ parts: Object.fromEntries(parts.map(p => [p.id, p.name === 'hand_R' ? 'hand_L' : p.name])) }));
  const dup = await run({}, { answers: twice });
  assert.equal(dup.code, EXIT.BLOCKED);
  assert.deepEqual(stopped(dup).anatomy.items.filter(i => i.verdict === 'fail').map(i => `${i.part}:${i.code}`).sort(), ['hand_L:PART_DUPLICATE', 'hand_R:PART_MISSING']);
});

test('가4 있어야 할 부위: 먼 팔과 손이 가려 없다고 까닭을 적어 두면 그 팔 없이 끝까지 가고, 까닭이 보고서에 나온다', async () => {
  const first = await run({ omit: ['arm_L', 'hand_L'] }, { noAsk: false });
  assert.equal(first.code, EXIT.NEEDS_INPUT);
  const tpl = JSON.parse(await readFile(join(first.dir, 'answers.template.json'), 'utf8')) as { parts: Record<string, string>; absent: Record<string, string> };
  assert.deepEqual(Object.keys(tpl.absent).sort(), ['arm_L', 'hand_L']);
  const answers = join(first.dir, 'answers.json');
  await writeFile(answers, JSON.stringify({ parts: tpl.parts, absent: { arm_L: '망토에 가림', hand_L: '망토에 가림' }, checks: { hair: 'ok', view: 'ok' } }));
  const r = await run({ omit: ['arm_L', 'hand_L'] }, { answers });
  assert.notEqual(r.code, EXIT.BLOCKED);
  assert.notEqual(r.code, EXIT.NEEDS_INPUT);
  assert.notEqual(r.code, EXIT.ERROR);
  const items = r.report!.anatomy.items.filter(i => i.check === 'roster');
  assert.ok(items.every(i => i.verdict === 'pass'));
  assert.match(items.find(i => i.part === 'arm_L')!.why, /망토에 가림/);
  assert.match(await readFile(join(r.dir, 'REPORT.md'), 'utf8'), /망토에 가림/);
  // 리그에 뒤쪽 팔과 손이 없다 (앞쪽 팔의 그림을 베껴 넣지 않았다).
  const rig = JSON.parse(await readFile(join(r.dir, 'candidates', '1', 'rig.json'), 'utf8')) as { parts: Array<{ name: string }> };
  assert.ok(rig.parts.some(p => p.name === 'arm_R') && !rig.parts.some(p => p.name === 'arm_L' || p.name === 'hand_L'), rig.parts.map(p => p.name).join());
});

test('나15 손목: 그림을 보고 손목이 반대쪽 끝이라고 답하면 반대쪽 끝을 손목으로 바꿔 붙이고, 그 답이 보고서에 남는다', async () => {
  // 두 손 모두 "도구가 손목을 반대쪽 끝에서 찾았다"고 답한다 (problem). 인형의 손은 번호를 몰라 있을 만한 번호에 모두 답한다.
  const flip = { ...LOOKS_OK, ...Object.fromEntries(Object.keys(LOOKS_OK).filter(k => k.startsWith('나15:')).map(k => [k, 'problem'])) };
  const r = await run({}, {}, 'puppet', {}, undefined, flip);
  assert.notEqual(r.code, EXIT.NEEDS_INPUT, '답했으니 다시 묻지 않는다');
  assert.notEqual(r.code, EXIT.BLOCKED, '그림이 잘못된 것이 아니라 도구가 찾은 손목을 바로잡은 것이라 막지 않는다');
  const items = r.report!.anatomy.items.filter(i => i.check === 'hand_angle') as Array<{ part: string; verdict: string; why: string; measured?: { answer?: string; wrist_end?: string } }>;
  assert.equal(items.length, 2);
  assert.ok(items.every(i => i.verdict === 'pass' && i.measured?.answer === 'problem' && i.measured?.wrist_end === 'flipped' && /반대쪽 끝을 손목으로/.test(i.why)));
  // 바꿔 붙였으니 손의 관절 자리가 답하지 않았을 때와 다르다 (손목이 주먹 쪽으로 간다).
  const normal = await run({});
  const wristOf = async (dir: string): Promise<number[]> => (JSON.parse(await readFile(join(dir, 'candidates', '1', 'rig.json'), 'utf8')) as { meta: { sheet_joints: Record<string, Record<string, number[]>> } }).meta.sheet_joints.hand_R.wrist;
  const a = await wristOf(normal.dir), b = await wristOf(r.dir);
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 20, `손목 자리 ${a} → ${b}`);
});

test('가4 더 있는 부위: 팔이 셋인 시트는 아무 말 없이 리깅하지 않고, 남는 조각이 팔인지 묻는다 (--no-ask로도 못 건너뛴다)', async () => {
  const r = await run({ extraArm: true });
  assert.equal(r.code, EXIT.NEEDS_INPUT);
  assert.equal(r.out.reason, 'ANATOMY_CHECK_NEEDED');
  const extra = (r.out.anatomy ?? []).filter(i => i.code === 'PART_EXTRA_UNSURE');
  assert.equal(extra.length, 1);
  assert.match(extra[0].why, /arm_[RL]와 모양과 크기가 닮았어요/);
  assert.ok(!(await exists(join(r.dir, 'candidates'))), '답을 받기 전에는 리깅하지 않는다');
  const q = JSON.parse(await readFile(join(r.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; blocking: boolean }> };
  const eq = q.questions.find(x => x.id.startsWith(`look_가4_extra_${extra[0].id}_`))!;
  assert.ok(eq.blocking);
  // 하나 더 그려진 팔이라고 답하면 막는다 (종료 4).
  const answers = join(r.dir, 'extra.json');
  await writeFile(answers, JSON.stringify({ checks: { [eq.id]: 'problem' } }));
  const bad = await run({ extraArm: true }, { answers });
  assert.equal(bad.code, EXIT.BLOCKED);
  assert.ok(bad.report!.anatomy.items.some(i => i.code === 'PART_EXTRA'));
});

test('눈으로 본 답과 이름 바꾸기: 답한 뒤 parts에서 두 팔의 이름을 서로 바꾸면, 보지 않은 조각이 옛 답으로 통과하지 않고 다시 묻는다', async () => {
  // 답 없이 돌려 질문을 받는다.
  const a = await run({}, {}, 'puppet', {}, undefined, false);
  assert.equal(a.code, EXIT.NEEDS_INPUT);
  const tpl = JSON.parse(await readFile(join(a.dir, 'answers.template.json'), 'utf8')) as { checks: Record<string, string> };
  const pj = JSON.parse(await readFile(join(a.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> };
  const armKeys = Object.keys(tpl.checks).filter(k => /^look_나5_arm_[RL]_/.test(k));
  assert.equal(armKeys.length, 2);
  // 틀린 예: 모든 질문에 ok라고 답한 뒤, 두 팔의 이름만 서로 바꿔 다시 돌린다. 이제 arm_R은 본 적 없는 조각이다.
  const checks = Object.fromEntries(Object.keys(tpl.checks).filter(k => k.startsWith('look_')).map(k => [k, 'ok']));
  const swapped = Object.fromEntries(pj.parts.map(p => [String(p.id), p.name === 'arm_R' ? 'arm_L' : p.name === 'arm_L' ? 'arm_R' : p.name]));
  const answers = join(a.dir, 'swapped.json');
  await writeFile(answers, JSON.stringify({ parts: swapped, checks: { ...checks, hair: 'ok', view: 'ok' } }));
  const c = await run({}, { answers }, 'puppet', {}, undefined, false);
  assert.equal(c.code, EXIT.NEEDS_INPUT, '옛 답으로 지나가면 안 된다');
  const q = JSON.parse(await readFile(join(c.dir, 'questions.json'), 'utf8')) as { questions: Array<{ id: string; answered?: boolean; blocking: boolean }> };
  const again = q.questions.filter(x => /^look_나5_arm_[RL]_/.test(x.id));
  assert.equal(again.length, 2);
  assert.ok(again.every(x => !armKeys.includes(x.id) && !x.answered && x.blocking), '두 팔의 질문 이름이 달라져 다시 묻는다');
  // 손목 질문은 처음부터 조각 번호로 물어서, 이름을 바꾸지 않은 손의 답은 그대로 쓰인다.
  assert.deepEqual((c.out.anatomy ?? []).map(i => i.code), ['DIRECTION_UNSURE', 'DIRECTION_UNSURE']);
});

/** 멈추지 않고 리깅까지 갔는지 (합격인지는 따지지 않는다). */
const rigged = (code: number): boolean => !([EXIT.NEEDS_INPUT, EXIT.BLOCKED, EXIT.ERROR] as number[]).includes(code);
/** 답 파일을 새 폴더에 쓴다. */
const answerFile = async (a: Record<string, unknown>): Promise<string> => {
  const f = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
  await writeFile(f, JSON.stringify({ ...a, checks: { hair: 'ok', view: 'ok', place_hair_back: 'ok', ...(a.checks as Record<string, string> ?? {}) } }));
  return f;
};

test('사람 확인: 좌우가 있는 손 한 장을 same_as로 양쪽 팔에 같이 쓰면, 사용자가 그 손을 확인했어도 리깅하지 않는다. 좌우 구별이 없는 손과 팔은 같이 쓸 수 있다', async () => {
  // 틀린 예: 오른손 한 장을 왼팔에도 붙이라고 답 파일에만 적었다. 고치기 전에는 아무것도 묻지 않고 리깅했다.
  const one = { thumbs: true, omit: ['hand_L' as const] }, same = await answerFile({ same_as: { hand_L: 'hand_R' } });
  const id = stopped(await run(one, { answers: same })).parts.find(p => p.role === 'hand')!.id;
  // 맞는 예: 엄지가 없어 좌우 구별이 없는 주먹은 같이 써도 된다. 팔도 전처럼 같이 쓴다.
  const fist = await run({ omit: ['hand_L'] }, { answers: await answerFile({ same_as: { hand_L: 'hand_R' } }) });
  assert.ok(rigged(fist.code), JSON.stringify(fist.out));
  assert.ok(await exists(join(fist.dir, 'candidates')));
  for (const [answer, code] of [['right', 'hand_L:HAND_SHARED_TWO_SIDES'], ['left', 'hand_R:HAND_WRONG_SIDE']] as const) {
    // 합격한 결과가 있는 폴더에 다시 돌려, 옛 결과가 남지 않는지도 본다.
    const bad = await run(one, { answers: same, humanHands: { [id]: answer } }, 'puppet', {}, fist.dir);
    assert.equal(bad.code, EXIT.BLOCKED, `${answer}: ${JSON.stringify(bad.out)}`);
    assert.ok(bad.out.anatomy!.some(i => `${i.part}:${i.code}` === code), JSON.stringify(bad.out.anatomy));
    assert.ok(!(await exists(join(bad.dir, 'candidates'))));
  }
  const arm = await run({ omit: ['arm_L'] }, { answers: await answerFile({ same_as: { arm_L: 'arm_R' } }) });
  assert.ok(rigged(arm.code), JSON.stringify(arm.out));
});

test('사람 확인: 손 조각을 소품이나 머리카락 이름으로 바꾸고 손이 없다고 적어도, 사용자가 손이 아니라고 확인하기 전에는 리깅하지 않는다', async () => {
  const hands = stopped(await run({ thumbs: true })).parts.filter(p => p.role === 'hand');
  const [a, b] = hands.map(h => h.id);
  const absent = { hand_R: '손이 없음', hand_L: '손이 없음' };
  const attach = { glove_a: 'none', glove_b: 'none' };
  // 틀린 예: 고치기 전에는 손 검사를 하나도 하지 않고 합격(0)이 나왔다.
  const renamed = await answerFile({ parts: { [a]: 'glove_a', [b]: 'glove_b' }, absent, attach });
  const r = await run({ thumbs: true }, { answers: renamed });
  assert.equal(r.code, EXIT.NEEDS_INPUT, JSON.stringify(r.out));
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
  assert.deepEqual(r.out.anatomy!.filter(i => i.code === 'HAND_RENAMED').map(i => i.id), [a, b]);
  assert.ok(stopped(r).next.some(n => n.includes(`--human-hand ${a}=`) && n.includes('none')), JSON.stringify(stopped(r).next));
  assert.ok(await exists(join(r.dir, 'debug', 'hands.webp')), '사용자에게 보여 줄 그림이 있다');
  // 답 파일에 사람의 확인을 흉내 내 적어도 소용없다.
  const faked = await answerFile({ parts: { [a]: 'glove_a', [b]: 'glove_b' }, absent, attach, checks: { [`hand_${a}_is`]: 'none', [`hand_${b}_is`]: 'none', [`hand_${a}_by`]: 'human' } });
  assert.equal((await run({ thumbs: true }, { answers: faked })).code, EXIT.NEEDS_INPUT);
  // 한 손만 숨겨도, 머리카락 이름을 붙여도 마찬가지다.
  const half = await run({ thumbs: true, omit: ['hair_front'] }, { answers: await answerFile({ parts: { [stopped(await run({ thumbs: true, omit: ['hair_front'] })).parts.find(p => p.name === 'hand_L')!.id]: 'hair_front' }, absent: { hand_L: '손이 없음' } }) });
  assert.equal(half.code, EXIT.NEEDS_INPUT);
  assert.ok(half.out.anatomy!.some(i => i.part === 'hair_front' && i.code === 'HAND_RENAMED'), JSON.stringify(half.out.anatomy));
  // 사용자가 손이라고 하면 막고, 이름을 고치라고 한다. 요청서는 내지 않는다.
  const said = await run({ thumbs: true }, { answers: renamed, humanHands: { [a]: 'right', [b]: 'none' } });
  assert.equal(said.code, EXIT.BLOCKED);
  assert.deepEqual(said.out.anatomy!.map(i => `${i.id}:${i.code}`), [`${a}:HAND_MISNAMED`]);
  assert.equal(stopped(said).fix_guide, null);
  assert.ok(stopped(said).next.some(n => /hand_R/.test(n)));
  // 맞는 예: 사용자가 둘 다 손이 아니라고 확인하면 리깅하고, 그 확인이 보고서에 남는다.
  const ok = await run({ thumbs: true }, { answers: renamed, humanHands: { [a]: 'none', [b]: 'none' } });
  assert.equal(ok.code, EXIT.OK, JSON.stringify(ok.out));
  assert.equal(ok.report!.anatomy.items.filter(i => i.check === 'hand_named' && i.verdict === 'pass' && i.measured.source === 'human').length, 2);
  // 손이라고 이름 붙인 조각에 손이 아니라고 적으면 넘겨짚지 않는다.
  await assert.rejects(run({ thumbs: true }, { humanHands: { [a]: 'none' } }), /손이 아니면/);
});

test('사람 확인: 손을 따로 그리지 않은 시트와 진짜 소품은 손인지 묻지 않고 리깅한다', async () => {
  const none = await run({ prop: true, omit: ['hand_R', 'hand_L'] }, { answers: await answerFile({ parts: { '9': 'stick' }, absent: { hand_R: '망토에 가림', hand_L: '망토에 가림' }, attach: { stick: 'torso' } }) });
  assert.ok(rigged(none.code), JSON.stringify(none.out));
  assert.ok(none.report!.anatomy.items.every(i => i.check !== 'hand_named'));
  const both = await runSeen({ prop: true, hat: true });
  assert.ok(rigged(both.code), JSON.stringify(both.out));
  assert.ok(both.report!.anatomy.items.every(i => i.check !== 'hand_named'));
});
