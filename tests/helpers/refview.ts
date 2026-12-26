// 나18 테스트가 같이 쓰는 것: 인형의 파츠를 재고, 기준 그림에서 파츠가 어디 있는지를 정답으로 적어 준다 (그림에서 찾지 않는다).
import { type Analysis, type Xf, analyze } from '../../src/core/assemble.js';
import { findSkinReference, measurePart } from '../../src/core/measure.js';
import { nameParts } from '../../src/core/naming.js';
import { splitSheet } from '../../src/core/split.js';
import type { RefView } from '../../src/solve/refplace.js';
import { type PuppetOptions, type PuppetPart, type PuppetRefOptions, drawPuppetReference, drawPuppetSheet } from './puppet.js';

/** 팔이 어깨 위에 놓이고 손이 소매 끝에 이어진 바른 기준 그림의 자리 (몸통의 시트 자리에서 옮길 거리). 기본 인형은 팔이 어깨 밖에 놓여 있다. */
export const RIGHT: Record<'head' | 'torso' | 'arm_R' | 'arm_L' | 'hand_R' | 'hand_L' | 'leg_R' | 'leg_L', [number, number]> = {
  head: [0, 110], torso: [0, 0], arm_R: [-325, 15], arm_L: [-315, 15], hand_R: [-637, 180], hand_L: [-607, 180], leg_R: [-305, -120], leg_L: [-385, -120],
};
export const LEGS = ['leg_R', 'leg_L'];

export function puppetParts(opts: PuppetOptions = {}): { a: Analysis; skin: ReturnType<typeof findSkinReference> } {
  const s = splitSheet(drawPuppetSheet(opts)), skin = findSkinReference(s.parts), feats = s.parts.map(p => measurePart(p, skin));
  return { skin, a: analyze(nameParts(feats).parts.map(n => ({ piece: s.parts.find(p => p.id === n.id)!, named: n, feats: feats.find(f => f.id === n.id)! }))) };
}

/** 기준 그림과 파츠의 정답 자리. opts는 시트를 망가뜨린 선택지까지 그대로 줘도 된다: 기준 그림은 바르게 그린다. */
export function puppetView(opts: PuppetOptions = {}, ref: PuppetRefOptions = {}, at: Partial<Record<PuppetPart, [number, number]>> = {}): RefView {
  const where = { ...RIGHT, ...at }, found: Record<string, Xf> = {}, score: Record<string, number> = {};
  for (const [n, [dx, dy]] of Object.entries(where)) { found[n] = { s: 1, cos: 1, sin: 0, tx: dx + 100, ty: dy }; score[n] = 0.9; }
  return { ref: drawPuppetReference(opts, { ...ref, at: where }), found, score };
}
