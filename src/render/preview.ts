// 미리보기 그림을 만든다: 동작 프레임, 정지 자세 표, 이음매 확대. 파일 입출력 없음.
import { Raster, newRaster, downscale, blit, strokeLine, strokeCircle, drawText, drawBadge, fillRect, blendPixel, textWidth, RGBA } from '../core/raster.js';
import { Built } from '../core/assemble.js';
import { RigPlayer, Pose, Rig } from '../player/rig.js';
import { Clip, previewClips, keyPoses } from '../player/clips.js';
import { drawRig, fitView, Textures, View } from './draw.js';
import { RigidInput, seamMap, JointReport } from '../solve/checks.js';

/** 그리는 데 필요한 것만: 리그와 파츠 그림. Built도 이 모양이고, rig.json에서 읽은 것도 이 모양이다. */
export interface RigSource { rig: Rig; pieces: Map<string, { image: Raster }> }

export const BG: RGBA = [38, 40, 52, 255];
const GROUND: RGBA = [86, 90, 110, 255];

/** 보기 배율에 맞게 미리 줄인 텍스처. */
export function texturesFor(built: RigSource, scale: number): Textures {
  const k = Math.max(1, Math.floor(1 / Math.max(scale, 1e-6) + 0.15));
  const images = new Map<string, Raster>();
  for (const p of built.rig.parts) if (!images.has(p.image)) images.set(p.image, k > 1 ? downscale(built.pieces.get(p.name)!.image, k) : built.pieces.get(p.name)!.image);
  return { images, uvScale: 1 / k };
}

/** 가만히 세운 모습 한 장. 떨어져 나간 소품까지 리그 전체가 들어오게 맞춘다. */
export function restPicture(built: RigSource, width: number, height: number, bg: RGBA = BG): Raster {
  const view = fitView(built.rig, width, height, 0.04), fr = newRaster(width, height, bg);
  drawRig(fr, new RigPlayer(built.rig), texturesFor(built, view.scale), {}, view);
  return fr;
}

/** 동작 중에 팔다리가 나가도 잘리지 않게 넉넉히 잡은 보기. */
export function previewView(built: RigSource, width: number, height: number): View {
  const b = built.rig.bounds;
  const h = b.y1 - b.y0, w = b.x1 - b.x0;
  const x0 = b.x0 - w * 0.28, x1 = b.x1 + w * 0.28, y0 = b.y0 - h * 0.1, y1 = Math.max(b.y1, 0) + h * 0.03;
  const scale = Math.min(width / (x1 - x0), (height - 26) / (y1 - y0));
  return { scale, ox: (x0 + x1) / 2 - width / 2 / scale, oy: y1 - (height - 6) / scale };
}

export function drawFrame(built: RigSource, player: RigPlayer, tex: Textures, pose: Pose, view: View, width: number, height: number, label?: string, badge?: string): Raster {
  const fr = newRaster(width, height, BG);
  const gy = Math.round((0 - view.oy) * view.scale) + 1;
  strokeLine(fr, 8, gy, width - 8, gy, 2, GROUND);
  drawRig(fr, player, tex, pose, view);
  if (label) drawText(fr, label, 10, 8, 2, [200, 204, 220, 255]);
  if (badge) drawBadge(fr, badge, width - 12 - textWidth(badge, 2) / 2 - 4, 16, 2, [255, 255, 255, 255], [70, 110, 220, 255]);
  return fr;
}

export interface FrameSet { frames: Raster[]; delays: number[]; clipOf: string[] }

/** 한 안의 모든 미리보기 동작을 그린다. */
export function renderPreview(built: RigSource, width: number, height: number, badge?: string, step = 3): FrameSet {
  const player = new RigPlayer(built.rig);
  const view = previewView(built, width, height);
  const tex = texturesFor(built, view.scale);
  const clips: Clip[] = previewClips(built.rig, player);
  const out: FrameSet = { frames: [], delays: [], clipOf: [] };
  for (const clip of clips) {
    const loops = clip.name === 'walk' ? 2 : 1;
    // 두 장에 한 장만 그린다 (표시 시간은 두 배). 미리보기 334장을 3안 모두 그려 인코딩하는 것이
    // 실행 시간에서 가장 큰 몫이었다 (종당 중앙값 출력 29초). 인코딩 자체는 이미 네이티브(libwebp)다.
    for (let l = 0; l < loops; l++) clip.frames.forEach((pose, i) => {
      if (i % step) return;
      out.frames.push(drawFrame(built, player, tex, pose, view, width, height, clip.name.toUpperCase(), badge));
      out.delays.push(clip.delay * step); out.clipOf.push(clip.name);
    });
  }
  return out;
}

/**
 * 프레임을 step장마다 한 장만 남긴다 (남긴 장의 표시 시간은 버린 장까지 합친다).
 * 비교 그림처럼 나중에 다시 쓸 프레임은 이렇게 줄여 들고 있는다: 미리보기 334장을 안마다 그대로 들고 있으면
 * 세 안만으로 600MB가 넘어 병렬 실행 때 메모리가 모자란다.
 */
export function thin(set: FrameSet, step: number): FrameSet {
  const out: FrameSet = { frames: [], delays: [], clipOf: [] };
  for (let i = 0; i < set.frames.length; i += step) {
    out.frames.push(set.frames[i]); out.clipOf.push(set.clipOf[i]);
    out.delays.push(set.delays.slice(i, i + step).reduce((a, b) => a + b, 0));
  }
  return out;
}

/** 여러 안의 프레임을 옆으로 나란히 붙인다. */
export function sideBySide(sets: FrameSet[]): FrameSet {
  const n = Math.min(...sets.map(s => s.frames.length));
  const w = sets[0].frames[0].w, h = sets[0].frames[0].h;
  const out: FrameSet = { frames: [], delays: [], clipOf: [] };
  for (let i = 0; i < n; i++) {
    const fr = newRaster(w * sets.length, h, BG);
    sets.forEach((s, k) => {
      const src = s.frames[i];
      for (let y = 0; y < h; y++) fr.data.set(src.data.subarray(y * w * 4, (y + 1) * w * 4), (y * fr.w + k * w) * 4);
      if (k > 0) strokeLine(fr, k * w, 0, k * w, h, 1, [70, 74, 92, 255]);
    });
    out.frames.push(fr); out.delays.push(sets[0].delays[i]); out.clipOf.push(sets[0].clipOf[i]);
  }
  return out;
}

/** 대표 자세를 표로 그린다. */
export function posesSheet(built: RigSource, cell = 300, cellH = 380): Raster {
  const player = new RigPlayer(built.rig);
  const poses = keyPoses(built.rig, player);
  const cols = 3, rows = Math.ceil(poses.length / cols);
  const view = previewView(built, cell, cellH);
  const tex = texturesFor(built, view.scale);
  const out = newRaster(cols * cell, rows * cellH, BG);
  poses.forEach((p, i) => blit(out, drawFrame(built, player, tex, p.pose, view, cell, cellH, p.title), (i % cols) * cell, Math.floor(i / cols) * cellH));
  return out;
}

const SEAM_LABEL: Record<string, string> = { neck: 'NECK', shoulder_R: 'SHOULDER R', shoulder_L: 'SHOULDER L', wrist_R: 'WRIST R', wrist_L: 'WRIST L', hip_R: 'HIP R', hip_L: 'HIP L' };

/**
 * 붙는 관절마다 확대 그림 두 장: 기본 자세와, 검수에서 가장 나빴던 각도.
 * 점선 원은 관절 원판, 빨강은 틈, 주황은 숨어야 하는데 보이는 끝.
 */
/** 관절 하나의 확대 그림 한 장 (deg만큼 돌린 모습). 빨강은 틈, 주황은 숨어야 하는데 보이는 끝, 점선 원은 관절 원판. */
export function seamTile(built: Built, player: RigPlayer, j: Built['joints'][number], inp: RigidInput, deg: number, tile: number): Raster {
  const res = (tile * 0.3) / Math.max(4, j.width); // 관절 폭이 타일의 30%가 되게
  const view: View = { scale: res, ox: j.x - tile / 2 / res, oy: j.y - tile / 2 / res };
  const tex = texturesFor(built, res);
  const only = new Set([j.parentPart, j.childPart]);
  const fr = newRaster(tile, tile, [52, 55, 70, 255]);
  drawRig(fr, player, tex, { rot: { [j.bone]: deg } }, view, only);
  const codes = seamMap(inp, deg, tile, res);
  for (let p = 0; p < tile * tile; p++) {
    if (codes[p] === 1) blendPixel(fr, p % tile, (p / tile) | 0, 255, 40, 40, 0.85);
    else if (codes[p] === 2) blendPixel(fr, p % tile, (p / tile) | 0, 255, 160, 0, 0.8);
  }
  strokeCircle(fr, tile / 2, tile / 2, 0.45 * j.width * res, 1.5, [255, 255, 255, 220], 5);
  strokeLine(fr, tile / 2 - 5, tile / 2, tile / 2 + 5, tile / 2, 1.5, [255, 255, 255, 255]);
  strokeLine(fr, tile / 2, tile / 2 - 5, tile / 2, tile / 2 + 5, 1.5, [255, 255, 255, 255]);
  return fr;
}

export function seamsSheet(built: Built, reports: JointReport[], inputs: Map<string, RigidInput>, tile = 200): Raster {
  const player = new RigPlayer(built.rig);
  const joints = built.joints.filter(j => j.kind === 'rigid' && inputs.has(j.name));
  const out = newRaster(Math.max(1, joints.length) * tile, tile * 2 + 22, BG);
  joints.forEach((j, col) => {
    const rep = reports.find(r => r.joint === j.name);
    const inp = inputs.get(j.name)!;
    [0, rep?.worstAngle ?? 0].forEach((deg, row) => {
      const fr = seamTile(built, player, j, inp, deg, tile);
      drawText(fr, row === 0 ? 'REST' : `${Math.round(deg)} DEG`, 6, tile - 16, 1, [210, 214, 230, 255]);
      blit(out, fr, col * tile, 22 + row * tile);
      strokeLine(out, col * tile, 22, col * tile, 22 + tile * 2, 1, BG);
    });
    // 초록은 걸린 것 없음, 노랑은 보고 답할 경고, 빨강은 오류.
    fillRect(out, col * tile, 0, tile, 22, !rep || rep.clean ? [44, 110, 70, 255] : rep.pass ? [150, 110, 30, 255] : [150, 50, 50, 255]);
    drawText(out, `${SEAM_LABEL[j.name] ?? j.name.toUpperCase()} ${rep ? Math.round(rep.score) : ''}`, col * tile + 6, 5, 2, [255, 255, 255, 255]);
  });
  return out;
}

const BEND_LABEL: Record<string, string> = { elbow: 'ELBOW', knee: 'KNEE', ankle: 'ANKLE' };
/** 굽는 관절마다 확대 그림 세 장: 기본 자세, 절반, 쓰는 각도의 끝. 경고에 답할 때 본다. */
export function bendsSheet(built: Built, reports: JointReport[], tile = 200): Raster {
  const player = new RigPlayer(built.rig), joints = built.joints.filter(j => j.kind === 'mesh');
  const out = newRaster(Math.max(1, joints.length) * tile, tile * 3 + 22, BG);
  joints.forEach((j, col) => {
    const rep = reports.find(r => r.joint === j.name), l = built.rig.limits[j.bone] ?? j.range, end = Math.abs(l[0]) > Math.abs(l[1]) ? l[0] : l[1];
    const res = tile * 0.22 / Math.max(4, j.width), view: View = { scale: res, ox: j.x - tile / 2 / res, oy: j.y - tile / 2 / res }, tex = texturesFor(built, res);
    [0, end / 2, end].forEach((deg, row) => {
      const fr = newRaster(tile, tile, [52, 55, 70, 255]);
      drawRig(fr, player, tex, { rot: { [j.bone]: deg } }, view, new Set([j.childPart]));
      drawText(fr, row === 0 ? 'REST' : `${Math.round(deg)} DEG`, 6, tile - 16, 1, [210, 214, 230, 255]);
      blit(out, fr, col * tile, 22 + row * tile);
      strokeLine(out, col * tile, 22, col * tile, 22 + tile * 3, 1, BG);
    });
    const [kind, side] = j.name.split('_');
    fillRect(out, col * tile, 0, tile, 22, !rep || rep.clean ? [44, 110, 70, 255] : rep.pass ? [150, 110, 30, 255] : [150, 50, 50, 255]);
    drawText(out, `${BEND_LABEL[kind] ?? kind.toUpperCase()} ${side ?? ''}`, col * tile + 6, 5, 2, [255, 255, 255, 255]);
  });
  return out;
}
