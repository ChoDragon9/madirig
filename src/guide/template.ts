// 파츠 요청 템플릿: 생성기에 파츠 시트를 요청할 때 같이 주는 안내 그림.
// 파츠마다 경계 상자(바운더리)와 관절 위치 점을, 전신 키를 기준으로 같은 배율로 찍는다.
// 상자 크기는 어른 비율(bodysize의 HUMAN, Winter 표)에서 온 값이라 캐릭터에 따라 달라질 수 있는 안내값이다.
// 템플릿 선과 점은 자리 안내용일 뿐, 최종 그림에는 남으면 안 된다.
import { Raster, newRaster, strokeLine, fillCircle, drawText, textWidth, RGBA } from '../core/raster.js';
import { HUMAN, type BodyType } from '../solve/bodysize.js';

export interface TemplateJoint { name: string; /** 상자 안 상대 자리 (0~1) */ x: number; y: number }
export interface TemplatePart {
  name: string; ko: string;
  /** 전신 키를 1로 본 상자 크기 */
  w: number; h: number;
  joints: TemplateJoint[];
}

const J = (name: string, x: number, y: number): TemplateJoint => ({ name, x, y });

/** 파츠별 상자와 관절 점. 길이는 HUMAN 비율에 관절 둘레 겹침(둥근 끝)을 더한 값이다. */
export const TEMPLATE_PARTS: TemplatePart[] = [
  { name: 'head', ko: '머리', w: 0.11, h: HUMAN.head, joints: [J('neck', 0.45, 0.94)] },
  { name: 'hair_front', ko: '앞머리', w: 0.12, h: 0.08, joints: [J('neck', 0.45, 1.0)] },
  { name: 'hair_back', ko: '뒷머리', w: 0.13, h: 0.20, joints: [J('neck', 0.45, 0.62)] },
  { name: 'torso', ko: '몸통', w: 0.20, h: 0.30, joints: [J('neck', 0.45, 0.04), J('shoulder_R', 0.62, 0.12), J('shoulder_L', 0.30, 0.12), J('hip_R', 0.58, 0.94), J('hip_L', 0.34, 0.94)] },
  { name: 'arm_R', ko: '앞쪽 팔', w: 0.09, h: HUMAN.arm + 0.03, joints: [J('shoulder', 0.5, 0.05), J('elbow', 0.5, 0.186 / (HUMAN.arm + 0.03)), J('wrist', 0.5, 0.96)] },
  { name: 'arm_L', ko: '뒤쪽 팔', w: 0.09, h: HUMAN.arm + 0.03, joints: [J('shoulder', 0.5, 0.05), J('elbow', 0.5, 0.186 / (HUMAN.arm + 0.03)), J('wrist', 0.5, 0.96)] },
  { name: 'hand_R', ko: '앞쪽 손', w: HUMAN.handWidth + 0.01, h: HUMAN.hand, joints: [J('wrist', 0.5, 0.06)] },
  { name: 'hand_L', ko: '뒤쪽 손', w: HUMAN.handWidth + 0.01, h: HUMAN.hand, joints: [J('wrist', 0.5, 0.06)] },
  { name: 'leg_R', ko: '앞쪽 다리', w: HUMAN.foot + 0.01, h: HUMAN.leg + 0.07, joints: [J('hip', 0.32, 0.04), J('knee', 0.34, 0.245 / (HUMAN.leg + 0.07)), J('ankle', 0.30, 0.90)] },
  { name: 'leg_L', ko: '뒤쪽 다리', w: HUMAN.foot + 0.01, h: HUMAN.leg + 0.07, joints: [J('hip', 0.32, 0.04), J('knee', 0.34, 0.245 / (HUMAN.leg + 0.07)), J('ankle', 0.30, 0.90)] },
];

/** 체형별 비율 숫자 (전신 키를 1로 본 몫). 요청서에 그대로 쓸 수 있게 출력 JSON에도 넣는다. 아기는 머리 크고 다리 짧다. */
export const BODY_RATIO: Record<BodyType, { head: number; torso: number; leg: number; arm: number; hand: number; width: number }> = {
  arcobaleno_baby: { head: 0.40, torso: 0.25, leg: 0.25, arm: 0.22, hand: 0.12, width: 1.1 },
  child: { head: 0.28, torso: 0.28, leg: 0.35, arm: 0.27, hand: 0.11, width: 1 },
  teen: { head: 0.16, torso: 0.30, leg: 0.45, arm: 0.32, hand: HUMAN.hand, width: 1 },
  adult: { head: HUMAN.head, torso: 0.30, leg: HUMAN.leg, arm: HUMAN.arm, hand: HUMAN.hand, width: 1 },
  large: { head: 0.12, torso: 0.32, leg: 0.47, arm: 0.34, hand: 0.12, width: 1.4 },
  special: { head: HUMAN.head, torso: 0.30, leg: HUMAN.leg, arm: HUMAN.arm, hand: HUMAN.hand, width: 1 },
};
/** 체형에 맞춘 파츠 상자. 기본(adult)은 옛 HUMAN 비율 그대로다. */
export function templatePartsFor(body: BodyType = 'adult'): TemplatePart[] {
  const r = BODY_RATIO[body];
  return TEMPLATE_PARTS.map(p => {
    if (p.name === 'head') return { ...p, w: r.head * 0.85, h: r.head };
    if (p.name.startsWith('hair')) return { ...p, w: r.head * 0.95, h: p.h * r.head / HUMAN.head };
    if (p.name === 'torso') return { ...p, w: p.w * r.width, h: r.torso };
    if (p.name.startsWith('arm')) return { ...p, w: p.w * r.width, h: r.arm + 0.03, joints: p.joints.map(j => j.name === 'elbow' ? { ...j, y: 0.56 } : j) };
    if (p.name.startsWith('hand')) return { ...p, w: (HUMAN.handWidth + 0.01) * r.width, h: r.hand };
    if (p.name.startsWith('leg')) return { ...p, w: p.w * r.width, h: r.leg + 0.07, joints: p.joints.map(j => j.name === 'knee' ? { ...j, y: 0.5 } : j) };
    return p;
  });
}

export interface PlacedPart extends TemplatePart {
  /** 템플릿 그림 px */
  box: { x: number; y: number; w: number; h: number };
  jointPx: Array<{ name: string; x: number; y: number }>;
}

export interface TemplateLayout { width: number; height: number; fullbodyHeight: number; parts: PlacedPart[] }

const ROWS: string[][] = [
  ['head', 'hair_front', 'hair_back', 'torso', 'arm_R', 'arm_L'],
  ['hand_R', 'hand_L', 'leg_R', 'leg_L'],
];

/** 전신 키(fullbodyHeight px)를 기준으로 파츠 상자를 두 줄로 놓는다. 모든 상자가 같은 배율이다. */
export function templateLayout(fullbodyHeight: number, parts: TemplatePart[] = TEMPLATE_PARTS): TemplateLayout {
  const gap = Math.max(24, Math.round(fullbodyHeight * 0.03)), labelH = 34;
  const byName = new Map(parts.map(p => [p.name, p]));
  const rows = ROWS.map(r => r.filter(n => byName.has(n))).filter(r => r.length);
  const extra = parts.filter(p => !ROWS.flat().includes(p.name)).map(p => p.name);
  if (extra.length) rows.push(extra);
  let y = gap, width = 0;
  const placed: PlacedPart[] = [];
  for (const row of rows) {
    let x = gap, rowH = 0;
    for (const name of row) {
      const p = byName.get(name)!;
      const w = Math.round(p.w * fullbodyHeight), h = Math.round(p.h * fullbodyHeight);
      placed.push({
        ...p, box: { x, y: y + labelH, w, h },
        jointPx: p.joints.map(j => ({ name: j.name, x: Math.round(x + j.x * w), y: Math.round(y + labelH + j.y * h) })),
      });
      x += w + gap; rowH = Math.max(rowH, h);
    }
    width = Math.max(width, x); y += labelH + rowH + gap;
  }
  return { width, height: y, fullbodyHeight, parts: placed };
}

const BG: RGBA = [38, 40, 52, 255], BOX: RGBA = [255, 220, 60, 255], DOT: RGBA = [255, 70, 70, 255], INK: RGBA = [235, 238, 250, 255];

/** 템플릿 그림을 그린다. 상자는 점선, 관절은 빨간 점과 이름으로 찍는다. */
export function renderTemplate(layout: TemplateLayout): Raster {
  const img = newRaster(layout.width, layout.height, BG);
  drawText(img, `FULLBODY HEIGHT ${layout.fullbodyHeight}PX - SAME SCALE`, 24, 8, 2, INK);
  for (const p of layout.parts) {
    const { x, y, w, h } = p.box;
    drawText(img, p.name.toUpperCase(), x, y - 24, 2, INK);
    const size = `${w}X${h}`;
    drawText(img, size, x + Math.max(0, w - textWidth(size, 1)), y - 12, 1, INK);
    // 점선 상자
    strokeLine(img, x, y, x + w, y, 3, BOX, 14); strokeLine(img, x + w, y, x + w, y + h, 3, BOX, 14);
    strokeLine(img, x + w, y + h, x, y + h, 3, BOX, 14); strokeLine(img, x, y + h, x, y, 3, BOX, 14);
    for (const j of p.jointPx) {
      fillCircle(img, j.x, j.y, 7, DOT);
      fillCircle(img, j.x, j.y, 2, [255, 255, 255, 255]);
      drawText(img, j.name.toUpperCase(), Math.min(layout.width - textWidth(j.name, 1) - 4, j.x + 10), Math.max(2, j.y - 6), 1, INK, BG);
    }
  }
  return img;
}

export const TEMPLATE_NOTE =
  '템플릿 그림은 파츠 자리와 크기 안내용이에요. 각 파츠를 점선 상자 안에, 빨간 관절 점이 실제 관절 자리에 오도록 그려 주세요. ' +
  '최종 그림에는 템플릿의 선, 점, 글자를 남기지 마세요. 배경은 순수한 단색 #FF00FF로 해 주세요.';
