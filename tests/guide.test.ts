// 수정 요청서의 표시 그림.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawPuppetSheet } from './helpers/puppet.js';
import { splitSheet, PartPiece } from '../src/core/split.js';
import { readParts } from '../src/core/naming.js';
import { handLandmarks } from '../src/core/landmarks.js';
import { markHand } from '../src/guide/guide.js';
import { mirrorPiece } from '../src/core/refmatch.js';

const hand = (thumbs: boolean): PartPiece => { const s = splitSheet(drawPuppetSheet({ thumbs })); return s.parts.find(p => p.id === readParts(s.parts).names.parts.find(n => n.name === 'hand_R')!.id)!; };
/** 표시 그림에서 빨강과 파랑의 가로 무게중심. */
function marks(p: PartPiece): { red: number; blue: number; now: number; want: number } {
  const { image: g, now, want } = markHand(p, handLandmarks(p)); let r = 0, rn = 0, b = 0, bn = 0;
  for (let i = 0; i < g.data.length; i += 4) { const x = (i / 4) % g.w; if (g.data[i] > 150 && g.data[i + 1] < 130 && g.data[i + 2] < 110) { r += x; rn++; } if (g.data[i + 2] > 180 && g.data[i] < 90) { b += x; bn++; } }
  return { red: r / rn, blue: b / bn, now, want };
}

test('손 표시 그림: 지금 엄지가 있는 쪽은 빨강, 같은 면의 반대쪽 손이면 엄지가 올 쪽은 파랑이고, 손을 뒤집으면 서로 바뀐다', () => {
  const p = hand(true), a = marks(p), b = marks(mirrorPiece(p));
  assert.ok(a.now > 100 && a.want > 100, JSON.stringify(a));
  // 인형의 엄지는 오른쪽에 있다.
  assert.ok(a.red > a.blue + 20, JSON.stringify(a)); assert.ok(b.red < b.blue - 20, JSON.stringify(b));
});

test('손 표시 그림: 엄지가 없는 대칭인 손에는 칠할 곳이 거의 없다', () => {
  const p = hand(false), a = markHand(p, handLandmarks(p));
  assert.ok(a.now < p.area * 0.05 && a.want < p.area * 0.05, `${a.now}, ${a.want} / ${p.area}`);
});
