// 기준 그림에서 찾기(matchPart)의 기억: 같은 입력은 다시 계산하지 않고, 입력이 조금이라도 다르면 다시 계산한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitSheet } from '../src/core/split.js';
import { matchPart, prepareRef, clearMatchCache, matchCacheStats, MatchOptions, mirrorPiece } from '../src/core/refmatch.js';
import { drawPuppetSheet, drawPuppetReference } from './helpers/puppet.js';

test('찾기 기억: 같은 파츠, 기준 그림, 조건이면 저장한 결과를 쓰고, 계산한 것과 같다', () => {
  const piece = splitSheet(drawPuppetSheet({})).parts.reduce((a, b) => (a.area > b.area ? a : b));
  const opt: MatchOptions = { scaleMin: 0.9, scaleMax: 1.1, rotations: [0] };
  clearMatchCache();
  const first = matchPart(piece, prepareRef(drawPuppetReference({}, {})), opt);
  assert.deepEqual(matchCacheStats(), { hits: 0, misses: 1 });
  // 기준 그림을 새로 읽어도 내용이 같으면 같은 입력이다.
  const again = matchPart(piece, prepareRef(drawPuppetReference({}, {})), opt);
  assert.deepEqual(matchCacheStats(), { hits: 1, misses: 1 });
  assert.deepEqual(again, first);
  // 돌려받은 것을 고쳐도 저장한 것은 그대로다.
  again.xf.tx += 100; again.score = -1;
  assert.deepEqual(matchPart(piece, prepareRef(drawPuppetReference({}, {})), opt), first);
  // 기억을 비우고 다시 계산해도 같은 값이다.
  clearMatchCache();
  assert.deepEqual(matchPart(piece, prepareRef(drawPuppetReference({}, {})), opt), first);
});

test('찾기 기억: 기준 그림, 조건, 가려진 곳, 무게, 파츠가 다르면 다시 계산한다', () => {
  const parts = splitSheet(drawPuppetSheet({})).parts, piece = parts.reduce((a, b) => (a.area > b.area ? a : b));
  const ref = prepareRef(drawPuppetReference({}, {}));
  const opt: MatchOptions = { scaleMin: 0.9, scaleMax: 1.1, rotations: [0] };
  clearMatchCache();
  matchPart(piece, ref, opt);
  let misses = 1;
  const differs = (label: string, f: () => unknown): void => { f(); assert.deepEqual(matchCacheStats(), { hits: 0, misses: ++misses }, label); };
  const painted = drawPuppetReference({}, {});
  for (let p = 0; p < painted.data.length; p += 4) if (painted.data[p + 3]) painted.data[p] ^= 64;
  differs('기준 그림의 색', () => matchPart(piece, prepareRef(painted), opt));
  differs('배율', () => matchPart(piece, ref, { ...opt, scaleMax: 1.2 }));
  differs('각도', () => matchPart(piece, ref, { ...opt, rotations: [0, 8] }));
  differs('바라는 배율', () => matchPart(piece, ref, { ...opt, prefer: 1 }));
  differs('찾을 상자', () => matchPart(piece, ref, { ...opt, window: ref.bbox && { ...ref.bbox, x1: ref.bbox.x1 - 8 } }));
  differs('고정점', () => matchPart(piece, ref, { ...opt, pin: { sx: piece.cx, sy: piece.cy, rx: 100, ry: 100, radius: 50 } }));
  differs('가려진 곳', () => matchPart(piece, ref, { ...opt, claimed: ref.levels.map(l => new Uint8Array(l.img.w * l.img.h).fill(1, 0, 200)) }));
  differs('무게', () => matchPart(piece, ref, { ...opt, heavy: (_x, y) => (y > piece.cy ? 8 : 1) }));
  differs('좌우로 뒤집은 파츠', () => matchPart(mirrorPiece(piece), ref, opt));
  differs('다른 파츠', () => matchPart(parts.find(p => p.id !== piece.id)!, ref, opt));
});
