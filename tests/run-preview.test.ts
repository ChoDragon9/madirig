// run 명령: 미리보기 그림.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { exists, run } from './helpers/run.js';

test('미리보기: 움직이는 webp와 자세 표, 이음매 확대가 나온다', async () => {
  const r = await run({}, { noPreview: false });
  assert.ok(await exists(join(r.dir, 'compare.webp')));
  for (const f of ['preview.webp', 'poses.webp', 'seams.webp']) assert.ok(await exists(join(r.dir, 'candidates', '1', f)), f);
  const { imageInfo } = await import('../src/io/image.js');
  const info = await imageInfo(join(r.dir, 'candidates', '1', 'preview.webp'));
  assert.equal(info.format, 'webp');
  assert.ok(info.pages > 20, `프레임 ${info.pages}장`);
});
