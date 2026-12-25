// 이음매 검사 테스트용: 코드로 그린 파츠 두 장과 관절 하나.
import { PartPiece } from '../../src/core/split.js';
import { Raster, newRaster, RGBA } from '../../src/core/raster.js';
import { RigidInput } from '../../src/solve/checks.js';
import { rgbToLab } from '../../src/core/color.js';

export const SKIN: RGBA = [248, 216, 184, 255];
export const CLOTH: RGBA = [70, 110, 200, 255];

/** inside가 참인 곳을 칠한 파츠. 가장자리는 4×4로 나눠 부드럽게 칠한다. 좌표는 시트 좌표 (0, 0에서 w, h). */
export function piece(w: number, h: number, inside: (x: number, y: number) => boolean, color: RGBA | ((x: number, y: number) => RGBA) = SKIN): PartPiece {
  const image: Raster = newRaster(w, h), mask = new Uint8Array(w * h); let area = 0, cx = 0, cy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let n = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) if (inside(x + (i + 0.5) / 4, y + (j + 0.5) / 4)) n++;
    if (!n) continue;
    const c = typeof color === 'function' ? color(x, y) : color, o = (y * w + x) * 4;
    image.data[o] = c[0]; image.data[o + 1] = c[1]; image.data[o + 2] = c[2]; image.data[o + 3] = Math.round(n / 16 * 255);
    if (n >= 8) { mask[y * w + x] = 1; area++; cx += x; cy += y; }
  }
  return { id: 1, box: { x: 0, y: 0, w, h }, image, mask, area, cx: cx / Math.max(1, area), cy: cy / Math.max(1, area) };
}
const inDisc = (x: number, y: number, cx: number, cy: number, r: number): boolean => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

export interface JointDraw {
  /** 관절 폭 (px). */
  w?: number;
  /** 그림과 키를 함께 키우는 배율. */
  k?: number;
  /** 두 파츠를 함께 뚫은 구멍: 관절에서 잰 자리와 지름. */
  hole?: { x: number; y: number; d: number };
  /** 부모 파츠 안에만 그려진 구멍 (뚫린 갑옷). 자식은 그 자리에 없다. */
  armour?: { x: number; y: number; d: number };
  /** 자식을 옆으로 민 거리. */
  shift?: number;
  /** 자식의 폭 (없으면 부모와 같다). */
  childW?: number;
  /** 자식이 관절 너머로 겹치는 길이. 0이면 관절에서 뚝 잘린다. */
  overlap?: number;
  /** 아래로 갈수록 좁아지는 정도 (부모와 자식이 이어서). */
  taper?: number;
  parentColor?: RGBA; childColor?: RGBA;
  name?: string; range?: [number, number];
  /** 부모가 이 관절에서 끝나지 않는다 (어깨, 골반의 몸통). */
  body?: boolean;
  childInFront?: boolean;
  /** 겹치는 곳을 넓은 것이 덮는다: 자식(머리)의 턱이 목 앞을 가려, 두 목이 함께 보이는 곳이 없다. */
  capped?: boolean;
}

/** 위에서 내려오는 부모와 아래로 이어지는 자식. 관절은 부모의 (200, 260), 자식의 (200, 140)이고 끝은 둥글다. */
export function joint(o: JointDraw = {}): { inp: RigidInput; height: number } {
  const k = o.k ?? 1, w = (o.w ?? 100) * k, cw = (o.childW ?? o.w ?? 100) * k, S = 400 * k, JX = 200 * k, PY = 260 * k, CY = 140 * k, tp = o.taper ?? 0, ov = (o.overlap ?? (o.w ?? 100) / 2) * k;
  const half = (base: number, dy: number): number => Math.max(4, base / 2 - tp * dy);
  const holed = (x: number, y: number, jy: number): boolean => !!o.hole && inDisc(x, y, JX + o.hole.x * k, jy + o.hole.y * k, o.hole.d * k / 2);
  const parent = piece(S, S, (x, y) => {
    if (holed(x, y, PY)) return false;
    if (o.armour && inDisc(x, y, JX + o.armour.x * k, PY + o.armour.y * k, o.armour.d * k / 2)) return false;
    if (o.body) return y > 20 * k && y < 380 * k && x > 40 * k && x < 360 * k;
    return y <= PY ? y > 10 * k && Math.abs(x - JX) <= half(w, y - PY) : inDisc(x, y, JX, PY, w / 2);
  }, o.parentColor ?? SKIN);
  const child = piece(S, S, (x, y) => {
    if (holed(x, y, CY)) return false;
    if (o.capped && y < CY + 60 * k && y > CY - 60 * k && Math.abs(x - JX) <= cw) return true;
    return y >= CY ? y < 390 * k && Math.abs(x - JX) <= half(cw, y - CY) : y >= CY - ov && inDisc(x, y, JX, CY, cw / 2);
  }, o.childColor ?? SKIN);
  const s = (o.shift ?? 0) * k;
  return {
    height: 1508 * k, // 화면 1px이 2.9px (맞는 루미노와 같은 비율)
    inp: {
      name: o.name ?? 'wrist_R', parent, parentScale: 1, child, childScale: 1, childRot: 0, pick: { child: [JX - s, CY], parent: [JX, PY], cue: '테스트', prior: 0.9 },
      width: w, childInFront: o.childInFront ?? true, childDir: [0, 1], ...(o.body ? {} : { parentDir: [0, -1] as [number, number], widths: { parent: w, child: cw } }), range: o.range ?? [-45, 45], skin: rgbToLab(SKIN[0], SKIN[1], SKIN[2]),
    },
  };
}
