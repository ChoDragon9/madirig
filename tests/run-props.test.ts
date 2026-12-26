// run 명령: 소품 붙일 곳.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SEEN } from './helpers/puppet.js';
import { loadRig } from '../src/cli/rigfile.js';
import { EXIT } from '../src/cli/main.js';
import { exists, run } from './helpers/run.js';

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
