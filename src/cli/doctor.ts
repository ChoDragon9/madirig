// 실행 환경 점검: Node 버전, 이미지 입출력, 움직이는 webp 쓰기.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newRaster, fillCircle } from '../core/raster.js';
import { writeAnimatedWebp, writePng, readRaster, imageInfo, sharpVersions } from '../io/image.js';

export interface DoctorResult {
  status: 'ok' | 'error';
  ok: boolean;
  node: string;
  platform: string;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
}

export async function doctor(): Promise<DoctorResult> {
  const checks: DoctorResult['checks'] = [];
  const major = Number(process.versions.node.split('.')[0]);
  checks.push({ name: 'node', ok: major >= 22, detail: `Node ${process.versions.node} (22 이상 필요)` });
  let dir = '';
  try {
    const v = sharpVersions();
    checks.push({ name: 'sharp', ok: true, detail: `sharp ${v.sharp}, libvips ${v.libvips}, libwebp ${v.libwebp}` });
    dir = await mkdtemp(join(tmpdir(), 'madirig-doctor-'));
    const a = newRaster(48, 48, [30, 30, 40, 255]), b = newRaster(48, 48, [30, 30, 40, 255]);
    fillCircle(a, 16, 24, 10, [255, 200, 0, 255]); fillCircle(b, 32, 24, 10, [0, 200, 255, 255]);
    await writePng(join(dir, 't.png'), a);
    const back = await readRaster(join(dir, 't.png'));
    checks.push({ name: 'png', ok: back.w === 48 && back.data[(24 * 48 + 16) * 4] === 255, detail: 'PNG 쓰고 다시 읽기' });
    await writeAnimatedWebp(join(dir, 't.webp'), [a, b], 100);
    const info = await imageInfo(join(dir, 't.webp'));
    checks.push({ name: 'animated-webp', ok: info.pages === 2 && info.format === 'webp', detail: `움직이는 webp ${info.pages}프레임` });
  } catch (e) {
    checks.push({ name: 'image-io', ok: false, detail: (e as Error).message });
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
  const ok = checks.every(c => c.ok);
  return { status: ok ? 'ok' : 'error', ok, node: process.versions.node, platform: `${process.platform}-${process.arch}`, checks };
}
