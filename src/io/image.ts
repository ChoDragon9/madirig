// 이미지 읽기와 쓰기. sharp에 기대는 유일한 곳.
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Raster } from '../core/raster.js';

export async function readRaster(path: string): Promise<Raster> {
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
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
  await sharp(buf, { raw: { width: w, height: h * frames.length, channels: 4, pageHeight: h }, limitInputPixels: false } as Parameters<typeof sharp>[1])
    .webp({ quality, effort: 4, loop: 0, delay })
    .toFile(path);
}

export async function sha256File(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

export async function imageInfo(path: string): Promise<{ width: number; height: number; pages: number; format: string }> {
  const m = await sharp(path, { animated: true }).metadata();
  return { width: m.width ?? 0, height: m.pageHeight ?? m.height ?? 0, pages: m.pages ?? 1, format: m.format ?? '' };
}

export function sharpVersions(): Record<string, string> {
  return { sharp: (sharp.versions as Record<string, string>).sharp ?? '', libvips: (sharp.versions as Record<string, string>).vips ?? '', libwebp: (sharp.versions as Record<string, string>).webp ?? '' };
}
