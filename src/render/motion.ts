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

export interface SceneOptions { cell: [number, number]; charPx: number; clips: string[]; seconds?: number; fps?: number; cols?: number; labels?: Record<string, string> }

/** 동작들을 칸마다 하나씩, 같이 움직이게 그린다. */
export function motionGrid(ch: Character, atlas: Raster, atlasCharPx: number, o: SceneOptions): { frames: Raster[]; delay: number } {
  const [cw, chh] = o.cell, cols = o.cols ?? Math.min(o.clips.length, 5), rows = Math.ceil(o.clips.length / cols), fps = o.fps ?? 15, N = Math.round((o.seconds ?? 2.4) * fps);
  const tex = atlasFor(atlas, atlasCharPx, o.charPx);
  const actors = o.clips.map((n, i) => {
    const a = ch.actor(); a.height = o.charPx; a.x = (i % cols) * cw + cw * 0.46; a.y = Math.floor(i / cols) * chh + chh - 14;
    a.play(n, { fade: 0 });
    // 도는 동작은 흔들림이 자리 잡게 한 바퀴 먼저 돌린다.
    if (ch.data.clips[n].loop) for (let t = 0; t < ch.data.clips[n].frames / ch.data.clips[n].fps; t += 1 / 60) a.update(1 / 60);
    return { a, n, wait: 0 };
  });
  const frames: Raster[] = [];
  for (let f = 0; f < N; f++) {
    const fr = newRaster(cols * cw, rows * chh, BG);
    actors.forEach((s, i) => {
      const x0 = (i % cols) * cw, y1 = Math.floor(i / cols) * chh + chh - 13;
      strokeLine(fr, x0 + 6, y1, x0 + cw - 6, y1, 2, GROUND);
      drawText(fr, (o.labels?.[s.n] ?? s.n).toUpperCase(), x0 + 8, y1 - chh + 20, 1, [200, 204, 220, 255]);
      const tile = newRaster(cw, chh);
      // 칸 밖으로 나간 부분은 자른다.
      const pos = s.a.positions; for (let k = 0; k < pos.length; k += 2) { pos[k] -= x0; pos[k + 1] -= y1 + 13 - chh; }
      drawActor(tile, s.a, tex); blit(fr, tile, x0, y1 + 13 - chh);
      for (let k = 0; k < pos.length; k += 2) { pos[k] += x0; pos[k + 1] += y1 + 13 - chh; }
      // 끝난 동작은 잠깐 멈췄다가 다시 한다.
      if (s.a.ended && ++s.wait > fps * 0.5) { s.wait = 0; s.a.play(s.n, { fade: 0.15, from: 0 }); }
      for (let q = 0; q < 4; q++) s.a.update(1 / fps / 4);
    });
    frames.push(fr);
  }
  return { frames, delay: Math.round(1000 / fps) };
}

/** 동작마다 프레임을 골라 한 줄로 늘어놓은 정지 그림 (눈으로 훑어보는 용). */
export function motionStrips(ch: Character, atlas: Raster, atlasCharPx: number, clips: string[], cells: number, cell: [number, number], charPx: number): Raster {
  const [cw, chh] = cell, out = newRaster(cw * cells, chh * clips.length, BG), tex = atlasFor(atlas, atlasCharPx, charPx);
  clips.forEach((n, r) => {
    const c = ch.data.clips[n], a = ch.actor(); a.height = charPx; a.play(n, { fade: 0 });
    const dur = c.frames / c.fps; if (c.loop) for (let t = 0; t < dur; t += 1 / 60) a.update(1 / 60);
    let now = 0;
    for (let i = 0; i < cells; i++) {
      const at = dur * i / (c.loop ? cells : cells - 1);
      while (now < at - 1e-6) { const d = Math.min(1 / 60, at - now); a.update(d); now += d; }
      const tile = newRaster(cw, chh, BG); strokeLine(tile, 0, chh - 13, cw, chh - 13, 1.5, GROUND);
      const p = a.positions, dx = cw * 0.46, dy = chh - 14; for (let k = 0; k < p.length; k += 2) { p[k] += dx; p[k + 1] += dy; }
      drawActor(tile, a, tex);
      drawText(tile, i === 0 ? n : String(Math.round(at * c.fps)), 5, 4, 1, [200, 204, 220, 255]);
      blit(out, tile, i * cw, r * chh);
      for (let k = 0; k < p.length; k += 2) { p[k] -= dx; p[k + 1] -= dy; }
    }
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
