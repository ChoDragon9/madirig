// 답이 지금 그림에 묶이는지: 도구가 적은 파츠 폴더로 다시 돌리기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import type { Answers } from '../src/cli/report.js';
import { seen, again, answerAll, reused, hashIn } from './helpers/answers.js';

test('파츠 폴더와 답: 도구가 적은 폴더를 그대로 다시 돌리면 묻지 않고, 두 파일의 그림이 서로 바뀌면 옛 답을 쓰지 않는다', async () => {
  const ok = await seen(), { parts, out } = await reused(), done = await answerAll(parts, ok.refPath!, {}, out); assert.deepEqual(done.last.open, []);
  // 맞는 예: 그대로인 폴더. 답이 모두 쓰인다.
  const same = await again(parts, ok.refPath!, done.answers, out); assert.deepEqual(same.open, []); assert.equal(same.code, done.last.code);
  // 틀린 예: 두 파일의 내용만 맞바꾼 폴더. 그림의 목록은 같아도 어느 파츠의 그림인지가 달라졌다.
  const mixed = await reused(); assert.notEqual(await hashIn(parts, 'hair_front'), await hashIn(parts, 'hair_back'));
  await cp(join(parts, 'hair_front.png'), join(mixed.parts, 'hair_back.png')); await cp(join(parts, 'hair_back.png'), join(mixed.parts, 'hair_front.png'));
  const m = await again(mixed.parts, ok.refPath!, done.answers, mixed.out); assert.equal(m.code, EXIT.NEEDS_INPUT);
  assert.ok(m.open.some(q => q.startsWith('hair_')) && m.open.some(q => q.startsWith('look_')), m.open.join());
});

test('파츠 폴더와 답: 앞뒤 머리가 바뀌었다는 답은 한 번만 쓰이고, 같은 답으로 또 돌려도 도로 뒤집히지 않고 다시 묻는다', async () => {
  const ok = await seen(), { parts, out } = await reused(), front = await hashIn(parts, 'hair_front'), back = await hashIn(parts, 'hair_back');
  const hair = (await again(parts, ok.refPath!, {}, out)).qs.find(q => q.id.startsWith('hair_'))!.id, answers: Answers = { checks: { [hair]: 'swapped' } };
  for (let i = 0; i < 3; i++) {
    const n = await again(parts, ok.refPath!, answers, out);
    assert.deepEqual([await hashIn(parts, 'hair_front'), await hashIn(parts, 'hair_back')], [back, front], `${i + 1}번째 실행`);
    if (i) assert.ok(n.open.some(q => q.startsWith('hair_') && q !== hair), n.open.join());
  }
});
