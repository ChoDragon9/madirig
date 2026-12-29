// run 명령: 다시 받은 파츠.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SEEN } from './helpers/puppet.js';
import { readRaster } from '../src/io/image.js';
import { cmdRun } from '../src/cli/run.js';
import { EXIT } from '../src/cli/main.js';
import { runSeen } from './helpers/run.js';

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
    try { return await cmdRun({ input: join(first.dir, 'parts'), ref: first.refPath!, out: first.dir, noAsk: true, noPreview: true, maxRefine: 40, body: 'teen', handKind: 'bare', ...(answers ? { answers } : {}) }); }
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
