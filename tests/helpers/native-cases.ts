// C++로 옮긴 계산을 견줄 때 쓰는 입력. 모두 코드로 그린 그림이다.
// tests/helpers/native-before.ts의 값은 C++로 옮기기 전의 JavaScript(2bce895)가 이 입력에서 낸 값이다.
import type { matchPart, prepareRef, MatchOptions } from '../../src/core/refmatch.js';
import { splitSheet, PartPiece } from '../../src/core/split.js';
import { Raster } from '../../src/core/raster.js';
import { Rig, RigPart, RigPlayer } from '../../src/player/rig.js';
import { drawnShare } from '../../src/solve/meshcheck.js';
import type { checkRigidJoint } from '../../src/solve/checks.js';
import type { measureHoles } from '../../src/solve/seam.js';
import { prepareHand } from '../../src/vision/handside.js';
import { drawPuppetReference, drawPuppetSheet } from './puppet.js';
import { joint, JointDraw } from './joint.js';
import { strip } from './strip.js';

export interface Api {
  matchPart: typeof matchPart; prepareRef: typeof prepareRef; measureHoles: typeof measureHoles; checkRigidJoint: typeof checkRigidJoint;
  overlap: (part: RigPart, share: Float32Array, screenPx: number, img?: Raster) => (posed: Float32Array) => number;
  hand: (input: Float32Array) => Float32Array[];
}

/** 파츠 찾기: 각도, 바라는 배율, 가려진 곳, 고정점, 그림 밖으로 나간 상자. nudge는 기준 그림을 옆으로 민 칸 수 (틀린 예). */
export function matches(api: Api, nudge = 0): number[][] {
  const o = { prop: true }, pic = drawPuppetReference(o, {}), moved: Raster = { ...pic, data: new Uint8ClampedArray(pic.data.length) };
  for (let y = 0; y < pic.h; y++) moved.data.set(pic.data.subarray(y * pic.w * 4, ((y + 1) * pic.w - nudge) * 4), (y * pic.w + nudge) * 4);
  const ref = api.prepareRef(moved), half = ref.levels.map(l => new Uint8Array(l.img.w * l.img.h).fill(1, 0, l.img.w * l.img.h >> 1));
  const conditions = (p: PartPiece): MatchOptions[] => [
    { scaleMin: 0.9, scaleMax: 1.1, rotations: [0] },
    { scaleMin: 0.7, scaleMax: 1.3, rotations: [-20, -10, 0, 10, 20], prefer: 1 },
    { scaleMin: 0.8, scaleMax: 1.2, rotations: [-60, -45, -30, 0, 30], claimed: half },
    { scaleMin: 0.8, scaleMax: 1.2, rotations: [-15, 0, 15], pin: { sx: p.cx, sy: p.cy - 20, rx: ref.w / 2, ry: ref.h / 3, radius: 60 } },
    { scaleMin: 0.8, scaleMax: 1.2, rotations: [0, 8], window: { x0: -40, y0: -60, x1: ref.w + 50, y1: 200 } },
  ];
  const parts = splitSheet(drawPuppetSheet(o)).parts;
  return [0, 2, 5, 9].flatMap(i => conditions(parts[i]).map(c => { const m = api.matchPart(parts[i], ref, c); return [m.score, m.scale, m.rot, m.xf.tx, m.xf.ty]; }));
}

const JOINTS: JointDraw[] = [{}, { hole: { x: 0, y: 0, d: 6 } }, { armour: { x: 0, y: -70, d: 12 } }, { armour: { x: 0, y: -10, d: 9 } }, { shift: 14 }, { childW: 60 }, { overlap: 0 },
  { overlap: 20, armour: { x: 0, y: -52, d: 10 } },   { body: true, name: 'shoulder_R' }, { body: true, childInFront: true, range: [-170, 60] }, { w: 150, hole: { x: -40, y: 5, d: 8 } }, { k: 0.5, hole: { x: 0, y: 3, d: 8 } }];
/** 붙이는 관절의 구멍: 지름, 각도, 자리, 그려진 구멍의 지름. */
export const holes = (api: Api): number[][] => JOINTS.flatMap(d => {
  const { inp, height } = joint(d);
  return [[0], [-90, -45, -20, 20, 45, 90]].map(a => { const h = api.measureHoles(inp, a, height); return [h.px, h.angle, h.x, h.y, h.drawnPx]; });
});
/** 자리를 고르는 성근 재기: 점수, 항목마다의 값, 나쁜 각도, 깊이, 덮은 몫. turned는 자식을 더 돌린 각도 (틀린 예). */
export const joints = (api: Api, turned = 0): number[][] => JOINTS.flatMap(d => {
  const { inp } = joint(d);
  return [inp, { ...inp, childInFront: !inp.childInFront, childScale: 0.93, parentScale: 1.07 }].map(i => {
    const r = api.checkRigidJoint({ ...i, childRot: i.childRot + turned });
    return [r.score, r.items.gap.value, r.items.exposed.value, r.items.cover.value, r.worstAngle, r.depth!, r.coverParent!, r.coverChild!];
  });
});
/** 굽힌 띠가 스스로 겹친 넓이. 그림을 보는 것과 안 보는 것. */
export function overlaps(api: Api): number[][] {
  const { rig, image }: { rig: Rig; image: Raster } = strip({ helpers: 0 }), part = rig.parts[0], player = new RigPlayer(rig), share = drawnShare(part, image);
  const seen = api.overlap(part, share, 0.6, image), all = api.overlap(part, share, 0.6);
  return [-170, -140, -110, -60, 0, 60, 120, 160].map(a => { const v = player.skin(part, player.world({ rot: { lo: a } })); return [seen(v), all(v)]; });
}
/** 손 인식 모델에 넣는 그림: 엄지가 있는 손 두 장을 바로와 뒤집어서. */
export function handInputs(): Float32Array[] {
  const parts = splitSheet(drawPuppetSheet({ thumbs: true })).parts;
  return [parts[7], parts[8]].flatMap(p => [false, true].map(flip => prepareHand(p.image, [0, 1], 224, 0.78, 128, flip)));
}
/** 손과 어느 쪽인지에 관한 두 값과, 관절 21개 자리의 앞 여섯 값. */
export const hands = (api: Api): number[][] => handInputs().map(x => { const out = api.hand(x), marks = out.find(o => o.length === 63)!; return [...out.filter(o => o.length === 1).map(o => o[0]), ...marks.slice(0, 6)]; });
