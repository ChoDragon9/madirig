// run 명령: 손 크기를 정하는 것과, 일부러 망가뜨린 입력.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PuppetRefOptions } from './helpers/puppet.js';
import { EXIT } from '../src/cli/main.js';
import type { RunReport } from '../src/cli/report.js';
import { exists, run, runSeen, near } from './helpers/run.js';
import { LOOKS_OK } from './helpers/looks.js';

/** 1안에 쓴 손의 배율과, 그 까닭이 적힌 한 줄. */
async function handScale(r: { dir: string; report: RunReport | null }): Promise<{ R: number; L: number; summary: string; notes: string }> {
  const c = r.report!.candidates[0], m = JSON.parse(await readFile(join(r.dir, c.files.rig), 'utf8')).meta.scale as Record<string, number>;
  return { R: m.hand_R ?? 1, L: m.hand_L ?? 1, summary: c.summary, notes: await readFile(join(r.dir, 'attempts.jsonl'), 'utf8') };
}

test('손 크기: 소매가 손목보다 넓어도 손을 키우지 않는다. 기준 그림의 손이 0.8배면 0.8배로 쓴다', async () => {
  // 하나씩 돌린다. run은 표준 출력을 잠시 가로채서, 함께 돌리면 뒤따르는 테스트의 결과가 사라진다.
  const go = async (ref: PuppetRefOptions): Promise<Awaited<ReturnType<typeof handScale>>> => handScale(await run({ sleeves: true }, {}, 'puppet', ref));
  const wide = await go({}), hidden = await go({ hideHands: true }), small = await go({ handScale: 0.8 });
  // 배율을 찾는 걸음보다 작은 차이는 잰 오차라서, 손을 바꾸지 않는다.
  assert.deepEqual([wide.R, wide.L], [1, 1]); assert.match(wide.summary, /기준 그림을 따라/);
  // 기준 그림에서 손을 못 찾아도 소매면 그려진 그대로다.
  assert.deepEqual([hidden.R, hidden.L], [1, 1]); assert.match(hidden.summary, /소매 끝이라/); assert.match(hidden.notes, /소매라서 손 크기를 바꾸지 않음/);
  assert.ok(near(small.R, 0.8) && near(small.L, 0.8), `기준 그림의 손 0.8배: ${small.R}, ${small.L}`); assert.equal(small.R, small.L);
  assert.match(small.notes, /기준 그림의 손이 몸에 견줘 0\.\d\d배라 손 크기를 1\.00배에서 0\.\d\d배로 바꿈/);
});

test('손 크기: 소매 끝에 살 그루터기가 조금 나온 팔에서 손을 소매 폭에 맞춰 키우지 않는다', async () => {
  const s = await handScale(await run({ sleeves: true, stub: true }));
  assert.ok(s.R <= 1.05 && s.L <= 1.05, `${s.R}, ${s.L}`); assert.doesNotMatch(s.summary, /손목 폭에 맞춰/);
});

test('손 크기: 살갗끼리 만나는 손목이면 손목 폭에 맞춘다', async () => {
  const r = await run({}), s = await handScale(r);
  assert.ok(s.R > 1.08 && s.R <= 1.3 * 1.06 && s.R === s.L, `${s.R}, ${s.L}`); assert.match(s.summary, /손목 폭에 맞춰/);
  assert.ok(!r.report!.candidates[0].joints.some(j => j.joint.startsWith('wrist') && j.fails.includes('WIDTH_MISMATCH')));
});

test('망가뜨린 입력: 손목 폭을 줄이면 윤곽선의 턱을 보고 답하게 하고, 문제라고 답하면 불합격과 수정 가이드를 낸다', async () => {
  const first = await runSeen({ thinWrist: true }), step = first.report!.candidates[0].checks.find(l => l.id === '다4' && l.where === '앞쪽 손목')!;
  // 폭 차이는 알림이고, 폭이 달라서 생긴 턱(다4)은 맞는 그림에도 있어서 보고 정하게 한다. 답하기 전에는 합격이 아니다.
  assert.equal(first.code, EXIT.REVIEW); assert.equal(step.grade, 'warn'); assert.equal(step.pass, false); assert.match(step.text, /폭이 달라서/);
  const r = await runSeen({ thinWrist: true }, {}, {}, undefined, Object.fromEntries(first.report!.candidates.flatMap(c => c.checks).filter(l => l.look).map(l => [l.look!.id, 'problem'])));
  assert.equal(r.code, EXIT.BELOW); assert.ok(r.report!.candidates.every(c => c.verdict !== 'fail' || c.score < 50), '불합격인 안의 점수는 50점 아래'); assert.ok(first.report!.candidates[0].score >= 50); assert.ok(r.report!.next.length > 0);
  assert.ok(r.report!.problems.some(p => p.code === 'CONTOUR_STEP' && p.kind === 'parts'));
  assert.ok(r.report!.candidates[0].checks.some(l => l.id === '다5' && l.where === '앞쪽 손목' && l.grade === 'info' && !l.pass), '까닭은 폭 차이로 적힌다');
  assert.ok(r.report!.fix_guide);
  assert.ok(r.report!.fix_guide.items.some(i => i.part === 'hand_R' && i.code.includes('CONTOUR_STEP')));
  const md = await readFile(join(r.dir, r.report!.fix_guide.file), 'utf8');
  assert.match(md, /```text/);
  assert.match(md, /저장 이름: `hand_R\.png`/);
  assert.ok(await exists(join(r.dir, r.report!.fix_guide.zip)));
  assert.ok(await exists(join(r.dir, 'fix-guide', '지금', 'hand_R.png')));
});

test('망가뜨린 입력: 팔 위쪽 끝을 자르면 합격하지 못하고 그 팔을 다시 받으라고 한다', async () => {
  // 짧아진 팔은 좌우 길이 차(나11)로 드러난다. 그 기준에는 출처가 없어 불합격이 아니라 경고다: 보고 답하기 전에는 합격이 아니다.
  const r = await runSeen({ cutArmTop: true });
  assert.equal(r.code, EXIT.REVIEW);
  assert.ok(r.report!.candidates[0].checks.some(l => l.id === '나11' && l.grade === 'warn' && !l.pass));
  // 몸 비율 검사(나10~나14)는 모두 임시 기준이라고 적혀 나온다.
  for (const [id, grade] of [['나10', 'warn'], ['나11', 'warn'], ['나12', 'info'], ['나13', 'info'], ['나14', 'info']]) {
    const l = r.report!.candidates[0].checks.find(c => c.id === id);
    assert.ok(l && l.grade === grade && l.provisional, `${id}: ${JSON.stringify(l)}`);
  }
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

test('옷 입은 캐릭터: 긴 소매와 긴 바지의 맞는 그림에는 손이나 팔다리를 다시 그리라는 요청이 나오지 않는다', async () => {
  const r = await runSeen({ sleeves: true, trousers: true }, {}, {}, undefined, {}, { ...LOOKS_OK, '나4:feet': 'ok', '나7:sheet': 'ok' });
  assert.ok(r.report?.candidates?.length, JSON.stringify(r.out));
  const c = r.report!.candidates[0], bones = JSON.parse(await readFile(join(r.dir, c.files.rig), 'utf8')) as { meta: { sheet_joints: Record<string, Record<string, [number, number]>> } };
  assert.ok(!c.joints.some(j => j.joint.startsWith('wrist') && j.fails.length), JSON.stringify(c.joints.filter(j => j.joint.startsWith('wrist')).map(j => j.fails)));
  assert.ok(c.checks.filter(l => l.id === '다2' && /손목/.test(l.where ?? '')).every(l => l.grade === 'info'));
  // 두 발목이 바닥에서 같은 높이에 있다 (다리의 길이가 같은 그림이다).
  const J = bones.meta.sheet_joints, shin = (s: string): number => J[`leg_${s}`].ankle[1] - J[`leg_${s}`].hip[1];
  assert.ok(near(shin('R'), shin('L'), 0.04), `${shin('R')}, ${shin('L')}`);
  assert.ok(c.checks.some(l => l.id === '나11' && l.pass), c.checks.find(l => l.id === '나11')?.text);
  assert.deepEqual((r.report!.fix_guide?.items ?? []).filter(i => /^(hand|arm|leg)_/.test(i.part)), []);
});
