// 동작을 입힌 캐릭터를 그림으로 그린다 (미리보기용). 게임 재생기와 같은 정점을 쓴다. 파일 입출력 없음.
import { Raster, newRaster, downscale, strokeLine, fillCircle, drawText, blit, RGBA } from '../core/raster.js';
import { Actor, Character } from '../player/actor.js';
import { drawMesh } from './draw.js';

const BG: RGBA = [38, 40, 52, 255], GROUND: RGBA = [86, 90, 110, 255];

/** 배우를 지금 자세대로 그린다. tex는 모아 둔 그림을 1/k로 줄인 것. */
export function drawActor(dst: Raster, a: Actor, tex: Raster): void {
  const c = a.character;
  for (const p of a.visible) {
    const uv = new Float32Array(p.vertexCount * 2), xy = a.positions.subarray(p.vertexStart * 2, (p.vertexStart + p.vertexCount) * 2);
    for (let i = 0; i < p.vertexCount; i++) { uv[i * 2] = c.uvs[(p.vertexStart + i) * 2] * tex.w; uv[i * 2 + 1] = c.uvs[(p.vertexStart + i) * 2 + 1] * tex.h; }
    const tri: number[] = []; for (let i = 0; i < p.indexCount; i++) tri.push(c.triangles[p.indexStart + i] - p.vertexStart);
    drawMesh(dst, tex, xy, uv, tri, p.opacity * a.alpha);
  }
}

/** 보여 줄 크기에 맞게 미리 줄인 그림. */
export const atlasFor = (atlas: Raster, characterPx: number, wantPx: number): Raster => { const k = Math.max(1, Math.round(characterPx / wantPx)); return k > 1 && atlas.w % k === 0 && atlas.h % k === 0 ? downscale(atlas, k) : atlas; };

/** 동작 하나가 끝날 때까지 몸, 무기, 천이 닿는 범위 (키의 배, 발 사이 바닥이 0). */
export function clipExtent(ch: Character, name: string): { x0: number; x1: number; y0: number; y1: number } {
  const a = ch.actor(), c = ch.data.clips[name], e = { x0: 0, x1: 0, y0: -1, y1: 0 }; a.height = 1; a.play(name, { fade: 0 });
  const steps = Math.ceil(c.frames / c.fps * 30) + (c.loop ? 15 : 8);
  for (let i = 0; i <= steps; i++) { for (const p of a.visible) for (let k = p.vertexStart * 2; k < (p.vertexStart + p.vertexCount) * 2; k += 2) { const x = a.positions[k], y = a.positions[k + 1]; if (x < e.x0) e.x0 = x; if (x > e.x1) e.x1 = x; if (y < e.y0) e.y0 = y; if (y > e.y1) e.y1 = y; } a.update(1 / 30); }
  return e;
}
/** 여러 동작이 모두 들어가는 칸: 크기와, 칸 안에서 발이 설 자리. */
function roomFor(ch: Character, names: string[], charPx: number, label = 18): { w: number; h: number; ox: number; oy: number } {
  const all = names.map(n => clipExtent(ch, n)), x0 = Math.min(...all.map(e => e.x0)), x1 = Math.max(...all.map(e => e.x1)), y0 = Math.min(...all.map(e => e.y0)), y1 = Math.max(...all.map(e => e.y1));
  return { w: Math.ceil((x1 - x0) * charPx) + 12, h: Math.ceil((y1 - y0) * charPx) + label + 12, ox: Math.round(-x0 * charPx) + 6, oy: Math.round(-y0 * charPx) + label };
}

export interface SceneOptions { charPx: number; clips: string[]; seconds?: number; fps?: number; cols?: number; labels?: Record<string, string> }

/** 동작들을 칸마다 하나씩, 같이 움직이게 그린다. */
export function motionGrid(ch: Character, atlas: Raster, atlasCharPx: number, o: SceneOptions): { frames: Raster[]; delay: number } {
  const room = roomFor(ch, o.clips, o.charPx), cw = room.w, chh = room.h, cols = o.cols ?? Math.min(o.clips.length, 5), rows = Math.ceil(o.clips.length / cols), fps = o.fps ?? 15, N = Math.round((o.seconds ?? 2.4) * fps);
  const tex = atlasFor(atlas, atlasCharPx, o.charPx);
  const actors = o.clips.map((n, i) => {
    const a = ch.actor(); a.height = o.charPx; a.x = (i % cols) * cw + room.ox; a.y = Math.floor(i / cols) * chh + room.oy;
    a.play(n, { fade: 0 });
    // 도는 동작은 흔들림이 자리 잡게 한 바퀴 먼저 돌린다.
    if (ch.data.clips[n].loop) for (let t = 0; t < ch.data.clips[n].frames / ch.data.clips[n].fps; t += 1 / 60) a.update(1 / 60);
    return { a, n, wait: 0 };
  });
  const frames: Raster[] = [];
  for (let f = 0; f < N; f++) {
    const fr = newRaster(cols * cw, rows * chh, BG);
    actors.forEach((s, i) => {
      const x0 = (i % cols) * cw, y0 = Math.floor(i / cols) * chh, y1 = y0 + room.oy + 1;
      strokeLine(fr, x0 + 6, y1, x0 + cw - 6, y1, 2, GROUND);
      drawText(fr, (o.labels?.[s.n] ?? s.n).toUpperCase(), x0 + 8, y0 + 5, 1, [200, 204, 220, 255]);
      const tile = newRaster(cw, chh);
      const pos = s.a.positions; for (let k = 0; k < pos.length; k += 2) { pos[k] -= x0; pos[k + 1] -= y0; }
      drawActor(tile, s.a, tex); blit(fr, tile, x0, y0);
      for (let k = 0; k < pos.length; k += 2) { pos[k] += x0; pos[k + 1] += y0; }
      // 끝난 동작은 잠깐 멈췄다가 다시 한다.
      if (s.a.ended && ++s.wait > fps * 0.5) { s.wait = 0; s.a.play(s.n, { fade: 0.15, from: 0 }); }
      for (let q = 0; q < 4; q++) s.a.update(1 / fps / 4);
    });
    frames.push(fr);
  }
  return { frames, delay: Math.round(1000 / fps) };
}

/** 동작마다 프레임을 골라 한 줄로 늘어놓은 정지 그림 (눈으로 훑어보는 용). */
export function motionStrips(ch: Character, atlas: Raster, atlasCharPx: number, clips: string[], cells: number, charPx: number): Raster {
  // 줄마다 그 동작이 다 들어가는 칸을 쓴다: 무기 끝이나 넘어진 머리가 잘리면 눈으로 볼 수 없다.
  const rooms = clips.map(n => roomFor(ch, [n], charPx)), out = newRaster(Math.max(...rooms.map(q => q.w)) * cells, rooms.reduce((s, q) => s + q.h, 0), BG), tex = atlasFor(atlas, atlasCharPx, charPx);
  let top = 0;
  clips.forEach((n, r) => {
    const { w: cw, h: chh, ox, oy } = rooms[r];
    const c = ch.data.clips[n], a = ch.actor(); a.height = charPx; a.play(n, { fade: 0 });
    const dur = c.frames / c.fps; if (c.loop) for (let t = 0; t < dur; t += 1 / 60) a.update(1 / 60);
    let now = 0;
    for (let i = 0; i < cells; i++) {
      const at = dur * i / (c.loop ? cells : cells - 1);
      while (now < at - 1e-6) { const d = Math.min(1 / 60, at - now); a.update(d); now += d; }
      const tile = newRaster(cw, chh, BG); strokeLine(tile, 0, oy + 1, cw, oy + 1, 1.5, GROUND);
      const p = a.positions, dx = ox, dy = oy; for (let k = 0; k < p.length; k += 2) { p[k] += dx; p[k + 1] += dy; }
      drawActor(tile, a, tex);
      drawText(tile, i === 0 ? n : String(Math.round(at * c.fps)), 5, 4, 1, [200, 204, 220, 255]);
      blit(out, tile, i * cw, top);
      for (let k = 0; k < p.length; k += 2) { p[k] -= dx; p[k + 1] -= dy; }
    }
    top += chh;
  });
  return out;
}

/** 동작마다 고른 한 순간을 크게 그려 한 장에 모은다 (팔과 무기의 앞뒤를 보는 용). */
export function overlapSheet(ch: Character, atlas: Raster, atlasCharPx: number, picks: Array<{ name: string; f: number }>, charPx = 250, cols = 5): Raster {
  const cw = Math.round(charPx * 1.15), chh = Math.round(charPx * 1.3), out = newRaster(cw * Math.min(cols, picks.length), chh * Math.ceil(picks.length / cols), BG), tex = atlasFor(atlas, atlasCharPx, charPx);
  picks.forEach(({ name, f }, i) => {
    const c = ch.data.clips[name], a = ch.actor(); a.height = charPx; a.play(name, { fade: 0 });
    // 흔들리는 곳이 자리 잡게 처음부터 그 순간까지 돌린다. 도는 동작은 한 바퀴를 먼저 돌린다.
    const end = (f + (c.loop ? c.frames : 0)) / c.fps; for (let now = 0; now < end - 1e-6;) { const d = Math.min(1 / 60, end - now); a.update(d); now += d; }
    // 몸의 가운데가 칸의 가운데에 오게 한다. 멀리 뻗은 무기 끝은 잘려도 된다.
    const at = a.bone('hip'), tile = newRaster(cw, chh, BG), p = a.positions, dx = cw / 2 - at.x, dy = Math.min(chh - 14, chh * 0.56 - at.y); for (let k = 0; k < p.length; k += 2) { p[k] += dx; p[k + 1] += dy; }
    drawActor(tile, a, tex); drawText(tile, `${name} ${f}`, 6, 5, 1, [200, 204, 220, 255]); blit(out, tile, (i % cols) * cw, Math.floor(i / cols) * chh);
  });
  return out;
}

/** 무기를 쥔 자리와 끝, 흔들리는 뼈를 기본 자세 위에 그린다 (설정이 맞는지 보는 용). */
export function setupPicture(ch: Character, atlas: Raster, atlasCharPx: number, charPx = 460): Raster {
  const w = Math.round(charPx * 1.7), h = Math.round(charPx * 1.45), out = newRaster(w, h, BG), a = ch.actor(), tex = atlasFor(atlas, atlasCharPx, charPx);
  a.x = w / 2; a.y = h - 40; a.height = charPx; a.update(0);
  strokeLine(out, 10, h - 39, w - 10, h - 39, 2, GROUND); drawActor(out, a, tex);
  const SPRING: RGBA = [90, 210, 255, 255], GRIP: RGBA = [255, 220, 60, 255], TIP: RGBA = [255, 80, 90, 255], DARK: RGBA = [20, 22, 30, 255];
  for (const s of ch.rig.springs ?? []) for (const b of s.bones) {
    const p = a.bone(b), q = a.bone(b, ch.rig.bones.find(x => x.name === b)!.len);
    strokeLine(out, p.x, p.y, q.x, q.y, 6, DARK); strokeLine(out, p.x, p.y, q.x, q.y, 3, SPRING); fillCircle(out, p.x, p.y, 5, DARK); fillCircle(out, p.x, p.y, 3.5, SPRING);
  }
  for (const k of ch.rig.weapons ?? []) {
    const p = a.bone(k.bone), q = a.bone(k.bone, k.reach); strokeLine(out, p.x, p.y, q.x, q.y, 2, GRIP);
    for (const [r, c] of [[p, GRIP], [q, TIP]] as Array<[{ x: number; y: number }, RGBA]>) { fillCircle(out, r.x, r.y, 8, DARK); fillCircle(out, r.x, r.y, 6, c); }
    drawText(out, k.part.toUpperCase(), Math.round(q.x + 12), Math.round(Math.max(4, q.y - 6)), 2, [255, 255, 255, 255]);
  }
  return out;
}
