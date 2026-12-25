// 가만히 세운 리그가 파츠를 그냥 놓은 그림과 같은지 본다 (기준표 다10). 파일 입출력 없음.
import { Rig, RigPart, RigPlayer } from '../player/rig.js';
import { Raster, newRaster } from '../core/raster.js';
import { drawMesh } from '../render/draw.js';
import { CheckLine, Limit, checkLine } from '../core/verdict.js';
import { MAX_SCREEN_HEIGHT } from '../core/screen.js';

export const REST_LIMIT: Limit = { value: 1, unit: '색 단계 (0..255)', about: '리그로 그린 그림과 파츠를 놓은 그림의 가장 큰 픽셀 차이', source: '정의: 움직이지 않은 뼈는 그림을 바꾸지 않는다. 1은 색을 정수로 줄이는 오차' };

/** 파츠 그림의 점 (u, v)를 기본 자세 자리로 보내는 변환 [a, b, c, d, e, f]: x = a u + c v + e, y = b u + d v + f. */
export type Place = [number, number, number, number, number, number];

/** 두 그림을 같은 코드로 그려 가장 큰 차이와 그 파츠를 찾는다. 파츠마다 따로 그려 어느 파츠가 다른지 안다. */
export function restDifference(rig: Rig, image: (p: RigPart) => Raster | undefined): { diff: number; part: string; missing: string[] } {
  const player = new RigPlayer(rig), world = player.world({}), H = Math.max(1, -rig.bounds.y0), scale = MAX_SCREEN_HEIGHT / H;
  let diff = 0, worst = ''; const missing: string[] = [];
  for (const p of rig.parts) {
    const im = image(p), pl = p.place;
    if (!im || !pl) { missing.push(p.name); continue; }
    // 놓은 그림은 메시가 덮는 만큼 크게 그린다. 그림 끝까지 칠해진 파츠는 끝의 반 칸이 부드럽게 번져서, 크기가 다르면 그 줄이 달라 보인다.
    let u0 = 0, v0 = 0, u1 = im.w, v1 = im.h; for (let i = 0; i < p.uvs.length; i += 2) { u0 = Math.min(u0, p.uvs[i]); u1 = Math.max(u1, p.uvs[i]); v0 = Math.min(v0, p.uvs[i + 1]); v1 = Math.max(v1, p.uvs[i + 1]); }
    const sk = player.skin(p, world), corner = [u0, v0, u1, v0, u1, v1, u0, v1], quad: number[] = [];
    for (let i = 0; i < 8; i += 2) quad.push(pl[0] * corner[i] + pl[2] * corner[i + 1] + pl[4], pl[1] * corner[i] + pl[3] * corner[i + 1] + pl[5]);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const v of [sk, quad]) for (let i = 0; i < v.length; i += 2) { x0 = Math.min(x0, v[i]); x1 = Math.max(x1, v[i]); y0 = Math.min(y0, v[i + 1]); y1 = Math.max(y1, v[i + 1]); }
    const w = Math.ceil((x1 - x0) * scale) + 4, h = Math.ceil((y1 - y0) * scale) + 4, to = (v: ArrayLike<number>): Float64Array => { const o = new Float64Array(v.length); for (let i = 0; i < v.length; i += 2) { o[i] = (v[i] - x0) * scale + 2; o[i + 1] = (v[i + 1] - y0) * scale + 2; } return o; };
    if (!(w > 0 && h > 0 && w < 20000 && h < 20000)) { diff = 255; worst = p.name; continue; }
    const A = newRaster(w, h), B = newRaster(w, h);
    drawMesh(A, im, to(sk), p.uvs, p.triangles); drawMesh(B, im, to(quad), corner, [0, 1, 2, 0, 2, 3]);
    for (let i = 0; i < w * h * 4; i += 4) {
      // 투명도와 색을 따로 견준다. 색 차이는 투명한 만큼 줄여 센다 (거의 투명한 점의 색은 보이지 않는다).
      const al = Math.min(A.data[i + 3], B.data[i + 3]) / 255;
      const d = Math.max(Math.abs(A.data[i + 3] - B.data[i + 3]), al * Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2])));
      if (d > diff) { diff = d; worst = p.name; }
    }
  }
  return { diff: Math.round(diff * 10) / 10, part: worst, missing };
}

export function restLine(rig: Rig, image: (p: RigPart) => Raster | undefined): CheckLine {
  const r = restDifference(rig, image), lost = r.missing.length ? `${r.missing.join(', ')}: ${rig.parts.some(p => r.missing.includes(p.name) && !p.place) ? '놓은 자리가 리그에 적혀 있지 않아' : '그림이 없어'} 견주지 못했어요` : undefined;
  const pass = r.diff <= REST_LIMIT.value;
  return checkLine({ id: '다10', label: '가만히 세운 그림', grade: 'error', pass: pass && !lost, ...(pass && lost ? { unjudged: lost } : {}), value: r.diff, limits: REST_LIMIT, code: 'REST_MOVED', ...(r.part && !pass ? { where: r.part } : {}), text: pass ? lost ?? `파츠를 그냥 놓은 그림과 같아요 (가장 큰 차이 ${r.diff})` : `${r.part}이 놓은 자리와 달라요 (가장 큰 차이 ${r.diff}). 움직이기 전부터 그림이 어긋나 있어요` });
}
