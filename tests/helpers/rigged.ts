// 동작과 재생기 테스트가 같이 쓰는 준비물: 가짜 시트로 만든 리그에 창과 망토를 더한 캐릭터.
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawPuppetReference, drawPuppetSheet, SEEN } from './puppet.js';
import { seeScale, writeLookAnswers } from './looks.js';
import { writePng, readRaster } from '../../src/io/image.js';
import { cmdRun } from '../../src/cli/run.js';
import { loadRig } from '../../src/cli/rigfile.js';
import { Raster, newRaster, strokeLine, RGBA } from '../../src/core/raster.js';
import { Rig, RigPlayer } from '../../src/player/rig.js';
import { addExtras, Setup, ExtrasResult } from '../../src/motion/extras.js';
import { buildSolids, rigFeet, Solids } from '../../src/motion/solid.js';
import { Fitter } from '../../src/motion/fit.js';
import { Channel, Motion, MOTION_FORMAT, sampleCount } from '../../src/motion/format.js';

/** 표준 출력과 오류를 막고 돌린다. */
export async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const w = process.stdout.write.bind(process.stdout), e = process.stderr.write.bind(process.stderr);
  process.stdout.write = (() => true) as typeof process.stdout.write; process.stderr.write = (() => true) as typeof process.stderr.write;
  try { return await fn(); } finally { process.stdout.write = w; process.stderr.write = e; }
}

export interface Rigged { dir: string; rig: Rig; images: Map<string, Raster> }
let base: Promise<Rigged> | null = null;
/** 가짜 시트로 만든 리그. 같은 테스트 파일 안에서는 한 번만 만든다. */
export const puppetRig = (): Promise<Rigged> => (base ??= (async () => {
  const at = await mkdtemp(join(tmpdir(), 'madirig-motion-')), sheet = join(at, 'puppet_parts.png'), dir = join(at, 'out');
  await writePng(sheet, drawPuppetSheet({})); await writePng(join(at, 'puppet_ref.png'), drawPuppetReference());
  // 인형의 무늬 없는 팔은 기준 그림으로 좌우를 가릴 수 없어 묻는다 (검사 기준표 나5). 그림을 보고 답한 것으로 넣어 준다.
  const answers = await writeLookAnswers(at, sheet, join(at, 'puppet_ref.png'), undefined, SEEN);
  const once = (): Promise<number> => quiet(() => cmdRun({ input: sheet, out: dir, answers, noAsk: true, noPreview: true, noVision: true, maxRefine: 40, body: 'teen', handKind: 'bare' }));
  let code = await once();
  if (code === 5 && await seeScale(dir, answers)) code = await once();
  if (code !== 0) throw new Error(`가짜 리그를 만들지 못했어요 (${code})`);
  const images = new Map<string, Raster>();
  for (const f of await readdir(join(dir, 'parts'))) if (f.endsWith('.png')) images.set(f.slice(0, -4), await readRaster(join(dir, 'parts', f)));
  return { dir, rig: await loadRig(join(dir, 'candidates/1/rig.json')), images };
})());

const INK: RGBA = [60, 40, 30, 255], WOOD: RGBA = [150, 96, 60, 255], STEEL: RGBA = [190, 200, 210, 255], RED: RGBA = [180, 50, 60, 255];
/** 세로로 세운 창. 끝(쇠)이 위에 있다. */
export function drawSpear(len = 420): Raster {
  const r = newRaster(40, len, [0, 0, 0, 0]);
  strokeLine(r, 20, 14, 20, len - 14, 18, INK); strokeLine(r, 20, 60, 20, len - 14, 10, WOOD); strokeLine(r, 20, 14, 20, 60, 14, STEEL);
  return r;
}
/** 등에 거는 넓은 망토. */
export function drawCape(w = 150, h = 300): Raster {
  const r = newRaster(w, h, [0, 0, 0, 0]);
  for (let y = 6; y < h - 6; y++) { const half = 30 + (w / 2 - 38) * y / h; strokeLine(r, w / 2 - half, y, w / 2 + half, y, 2, RED); }
  return r;
}

export interface Dressed extends ExtrasResult { images: Map<string, Raster>; solids: Solids; fitter: Fitter; player: RigPlayer; leg: number; H: number }
/** 창과 망토를 더한 리그와, 동작을 입히는 도구. */
export async function dressed(setup: Setup = {}): Promise<Dressed> {
  const p = await puppetRig(), images = new Map(p.images);
  images.set('spear', drawSpear()); images.set('cape', drawCape());
  const x = addExtras({
    rig: p.rig, images, attach: {}, setup: {
      weapons: [{ part: 'spear', hand: 'R', grip: [20, 250], tip: [20, 14] }], soft: { cape: 'cape' },
      place: { cape: { at: [75, 10], on: 'neck', layer: 'back' } }, ...setup,
    },
  });
  const player = new RigPlayer(x.rig), solids = buildSolids(x.rig, player, images), fitter = new Fitter(x.rig, solids); x.rig.feet = rigFeet(solids, fitter.ground);
  return { ...x, images, solids, fitter, player, leg: fitter.leg, H: -x.rig.bounds.y0 };
}

/** 모든 채널을 기본값으로 채운 동작. over로 바꿀 채널만 준다: 숫자, 배열, 프레임의 함수. */
export function motion(name: string, frames: number, over: Partial<Record<Channel, number | number[] | ((f: number) => number)>> = {}, more: Partial<Motion> = {}): Motion {
  const loop = more.loop ?? false, n = sampleCount({ frames, loop });
  const base: Partial<Record<Channel, number>> = {
    'hip.x': 0, 'hip.y': 0, hip: 0, chest: 0, head: 0, arm_R_up: 80, arm_R_lo: 60, arm_L_up: 100, arm_L_lo: 80, hand_R: 0, hand_L: 0, weapon_R: -60,
    'ankle_R.x': 0, 'ankle_R.y': 0, 'ankle_L.x': 0, 'ankle_L.y': 0, foot_R: 0, foot_L: 0,
  };
  const ch: Motion['ch'] = {};
  for (const [c, v] of Object.entries({ ...base, ...over }) as Array<[Channel, number | number[] | ((f: number) => number)]>)
    ch[c] = Array.from({ length: n }, (_, f) => (typeof v === 'number' ? v : typeof v === 'function' ? v(f) : v[f]));
  return { format: MOTION_FORMAT, name, fps: 30, frames, ch, ...more, loop };
}
/** 발이 미끄러지지 않는 간단한 걷기: 디딘 발은 일정하게 뒤로 가고, 옮기는 발은 들고 앞으로 간다. */
export function walk(name = 'move', frames = 24, stride = 1): Motion {
  const foot = (f: number, ph: number): { x: number; y: number } => {
    const t = ((f / frames + ph) % 1 + 1) % 1, half = stride / 4;
    if (t < 0.5) return { x: half - stride * t, y: 0 };
    const u = (t - 0.5) * 2; return { x: -half + (half * 2) * (u * u * (3 - 2 * u)), y: -0.16 * Math.sin(Math.PI * u) };
  };
  /** 발을 뗀 뒤에는 정강이를 따라 뒤꿈치가 들린다. */
  const roll = (f: number, ph: number): number => { const t = ((f / frames + ph) % 1 + 1) % 1, u = Math.max(0, (t - 0.5) * 2); return 34 * Math.sin(Math.PI * u) * (1 - u); };
  const swing = (f: number, k: number): number => Math.sin(2 * Math.PI * f / frames) * k;
  return motion(name, frames, {
    'hip.y': f => 0.04 + 0.01 * Math.cos(4 * Math.PI * f / frames), arm_L_up: f => 95 + swing(f, 20), arm_L_lo: f => 75 + swing(f, 20),
    'ankle_R.x': f => foot(f, 0).x, 'ankle_R.y': f => foot(f, 0).y, 'ankle_L.x': f => foot(f, 0.5).x, 'ankle_L.y': f => foot(f, 0.5).y, foot_R: f => roll(f, 0), foot_L: f => roll(f, 0.5),
  }, { loop: true, stride });
}
/** 뒤로 당겼다가 앞으로 찌르는 공격. */
export function thrust(name = 'attack_1'): Motion {
  const key = (f: number, k: Array<[number, number]>): number => { for (let i = 1; i < k.length; i++) if (f <= k[i][0]) { const t = (f - k[i - 1][0]) / (k[i][0] - k[i - 1][0]); return k[i - 1][1] + (k[i][1] - k[i - 1][1]) * t * t * (3 - 2 * t); } return k[k.length - 1][1]; };
  return motion(name, 18, {
    arm_R_up: f => key(f, [[0, 80], [6, 138], [9, 20], [12, 20], [18, 80]]), arm_R_lo: f => key(f, [[0, 60], [6, 40], [9, 5], [12, 5], [18, 60]]),
    weapon_R: f => key(f, [[0, -20], [6, -5], [9, 0], [12, 0], [18, -20]]), chest: f => key(f, [[0, 0], [6, -6], [9, 10], [12, 10], [18, 0]]),
  }, { events: [{ f: 9, name: 'hit' }] });
}
