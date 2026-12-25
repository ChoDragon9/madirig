// handside: 손 그림 한 장이 오른손인지 왼손인지 손 인식 모델로 가린다.
import { readRaster } from '../io/image.js';
import { loadInput } from '../io/input.js';
import { Raster } from '../core/raster.js';
import { PartPiece } from '../core/split.js';
import { handLandmarks } from '../core/landmarks.js';
import { classifyHandBothWays, classifyHandSide, SIDE_MARGIN, SIDE_PRESENCE } from '../vision/handside.js';
import { out, EXIT } from './main.js';

/** 투명 배경 그림 한 장을 파츠 한 개로 만든다. */
function pieceFromRaster(img: Raster): PartPiece {
  const mask = new Uint8Array(img.w * img.h);
  let area = 0, sx = 0, sy = 0;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (img.data[(y * img.w + x) * 4 + 3] > 40) { mask[y * img.w + x] = 1; area++; sx += x + 0.5; sy += y + 0.5; }
  return { id: 1, box: { x: 0, y: 0, w: img.w, h: img.h }, image: img, mask, area, cx: area ? sx / area : 0, cy: area ? sy / area : 0 };
}

export async function cmdHandside(path: string | undefined, axis: number | undefined): Promise<number> {
  if (!path) { out({ status: 'error', error: '손 그림 경로를 주세요. 예: madirig handside parts/hand_R.png' }); return EXIT.ERROR; }
  let img = await readRaster(path);
  let transparent = false;
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < 250) { transparent = true; break; }
  let piece: PartPiece;
  if (transparent) piece = pieceFromRaster(img);
  else {
    // 단색 배경이면 배경을 지우고 가장 큰 조각을 손으로 본다.
    const input = await loadInput(path, {});
    const biggest = [...input.split.parts].sort((a, b) => b.area - a.area)[0];
    if (!biggest) { out({ status: 'error', error: '그림에서 손 조각을 찾지 못했어요. 배경이 투명하거나 단색이어야 해요.' }); return EXIT.ERROR; }
    piece = biggest; img = biggest.image;
  }
  let dir: [number, number], axisNote: string, axisConfidence: number | null = null;
  if (axis !== undefined) { const a = axis * Math.PI / 180; dir = [Math.cos(a), Math.sin(a)]; axisNote = '--axis로 준 값'; }
  else { const lm = handLandmarks(piece); dir = lm.dir; axisConfidence = +lm.confidence.toFixed(2); axisNote = '윤곽에서 찾은 손목 끝 기준'; }
  // 방향을 직접 준 것은 그 방향으로만, 윤곽에서 찾은 것은 반대쪽 끝도 손목으로 넣어 본다.
  const r = axis !== undefined ? classifyHandSide(img, dir) : classifyHandBothWays(img, dir);
  out({
    status: 'ok', image: path,
    side: r.side, side_ko: r.side === 'right' ? '오른손' : r.side === 'left' ? '왼손' : '판정 못함',
    score: r.score, presence: r.presence, thumb_in_upright_view: r.thumb, why: r.why || undefined,
    axis_deg: +(Math.atan2(dir[1], dir[0]) * 180 / Math.PI).toFixed(1), axis_from: axisNote, axis_confidence: axisConfidence,
    rule: `점수는 -0.5(왼손)에서 +0.5(오른손). 절댓값이 ${SIDE_MARGIN} 이상이고 손으로 알아본 정도가 ${SIDE_PRESENCE} 이상일 때만 판정해요.`,
    model: 'MediaPipe hand_landmark_full.tflite (Apache-2.0), models/README.md 참고',
  });
  return EXIT.OK;
}
