// 이미지 읽기와 쓰기. sharp에 기대는 유일한 곳.
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Raster } from '../core/raster.js';

/** 경로를 sharp에 바로 주면 webp는 파일을 연 채로 남겨서, 같은 이름으로 다시 써도 옛 그림이 나오고 Windows에서는 덮어쓰거나 지울 때 막힌다. 그래서 읽어서 준다. */
export async function readRaster(path: string): Promise<Raster> {
  const { data, info } = await sharp(await readFile(path)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}

/** 파일로 적기 전후의 그림을 메모리에서 푼다 (같은 이름의 파일을 다시 써도 옛 그림이 나오지 않는다). */
export async function decodeImage(buf: Buffer): Promise<Raster> {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}

async function ensureDir(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
}

function toSharp(r: Raster): ReturnType<typeof sharp> {
  return sharp(Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength), { raw: { width: r.w, height: r.h, channels: 4 } });
}

export async function writePng(path: string, r: Raster): Promise<void> {
  await ensureDir(path);
  await toSharp(r).png({ compressionLevel: 9 }).toFile(path);
}

/** PNG로 인코딩한 바이트. */
export async function encodePng(r: Raster): Promise<Buffer> {
  return toSharp(r).png({ compressionLevel: 9 }).toBuffer();
}

/** 크기를 바꾼다 (알파를 지키는 lanczos). */
export async function resizeRaster(r: Raster, w: number, h: number): Promise<Raster> {
  const { data, info } = await toSharp(r).resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}

export async function writeWebp(path: string, r: Raster, quality = 86): Promise<void> {
  await ensureDir(path);
  await toSharp(r).webp({ quality, effort: 4 }).toFile(path);
}

/** WebP로 인코딩한 바이트. */
export async function encodeWebp(r: Raster, quality = 90): Promise<Buffer> {
  return toSharp(r).webp({ quality, effort: 5, alphaQuality: 100 }).toBuffer();
}

export async function writeJpeg(path: string, r: Raster, quality = 88, background: [number, number, number] = [255, 255, 255]): Promise<void> {
  await ensureDir(path);
  await toSharp(r).flatten({ background: { r: background[0], g: background[1], b: background[2] } }).jpeg({ quality }).toFile(path);
}

/** 같은 크기의 프레임들을 움직이는 webp로 쓴다. */
export async function writeAnimatedWebp(path: string, frames: Raster[], delayMs: number | number[], quality = 80): Promise<void> {
  if (!frames.length) throw new Error('프레임이 없어요.');
  await ensureDir(path);
  const { w, h } = frames[0];
  const buf = Buffer.alloc(w * h * 4 * frames.length);
  frames.forEach((f, i) => {
    if (f.w !== w || f.h !== h) throw new Error('프레임 크기가 서로 달라요.');
    buf.set(f.data, i * w * h * 4);
  });
  const delay = Array.isArray(delayMs) ? delayMs : frames.map(() => delayMs);
  // 미리보기용이라 압축에 오래 매달리지 않는다: effort 4는 1보다 두 배쯤 느리고 파일만 조금 작다 (직접 잰 값).
  await sharp(buf, { raw: { width: w, height: h * frames.length, channels: 4, pageHeight: h }, limitInputPixels: false } as Parameters<typeof sharp>[1])
    .webp({ quality, effort: 0, loop: 0, delay })
    .toFile(path);
}

/** 그림의 내용(px)으로 만든 지문. 파일을 다시 저장해도 그림이 같으면 같다. 투명한 px의 색은 보지 않는다. */
export function rasterHash(r: { w: number; h: number; data: Uint8Array | Uint8ClampedArray | Buffer }): string {
  const d = Buffer.from(r.data); for (let i = 3; i < d.length; i += 4) if (!d[i]) d[i - 3] = d[i - 2] = d[i - 1] = 0;
  return createHash('sha256').update(`${r.w}x${r.h}:`).update(d).digest('hex').slice(0, 32);
}

export async function sha256File(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

export async function imageInfo(path: string): Promise<{ width: number; height: number; pages: number; format: string }> {
  const m = await sharp(await readFile(path), { animated: true }).metadata();
  return { width: m.width ?? 0, height: m.pageHeight ?? m.height ?? 0, pages: m.pages ?? 1, format: m.format ?? '' };
}

export function sharpVersions(): Record<string, string> {
  return { sharp: (sharp.versions as Record<string, string>).sharp ?? '', libvips: (sharp.versions as Record<string, string>).vips ?? '', libwebp: (sharp.versions as Record<string, string>).webp ?? '' };
}
