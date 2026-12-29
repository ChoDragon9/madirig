// 구조 잠금(structure lock) + 참조 그림 고정 선언 게이트. 파일 입출력 없음.
//
// 생성 그림이 매번 달라지는 변동을 줄이려 체형 템플릿(파츠 상자·관절·경계)을 입력으로 잠그고,
// 참조 그림 고정으로 그림체·정체성을 잠그는 방향이다 (LoRA 대신 참조 그림 고정으로 결정이 바뀌었다).
// 게이트 쪽 몫은 선언과 대조뿐이다. 참조 정체성 일관성 자체는 판정하지 못하고 선언만 기록한다.
// 선언 형식은 말랑 템플릿 기대값 파일(예: 템플릿-거구-기대값.json)의 필드 이름과 맞춘다:
//   structure: { template, canvas: [너비, 높이], boxes: {파츠: [x0, y0, x1, y1]},
//                joints: {neck_ratio, shoulder_y_ratio, hip_y_ratio},
//                ratios: {hand_to_head_height, leg_percent: [아래, 위], arm_percent: [아래, 위]},
//                reference: {id, hash}, tolerance? }
// - boxes는 캔버스 대비 비율로 환산해 실제 파츠 상자(시트 대비 비율)와 대조한다.
// - ratios는 선언 기록으로 남기고, hand_to_head_height만 템플릿 기대값으로 대조한다.
//   leg_percent·arm_percent 범위는 기존 비율 검사와 중복되므로 기록만 하고 판정은 기존 검사에 맡긴다.
// - 구조 잠금 모드(--require-structure)에서는 structure 선언과 reference.id(또는 reference.hash) 선언이 없으면 막는다.
//   옛 형식 lora 선언만 있고 reference가 없으면 잠금 모드에서 막고, 잠금 모드가 아니면 lora는 무시한다.
//   모드를 끄면 기존 동작 그대로다.
// - 참조 그림 고정은 그림체·정체성 고정용이라 비율·손 크기 게이트 측정은 그대로 유지된다.
//   구조 잠금 선언이 비율·손 검사를 대체하거나 우회하지 않는다.
// - 허용 오차 기본값은 출처 없는 임시 값이다. 기준은 실측한 맞는 그림과 틀린 그림으로 확정해야 하며,
//   거짓 경계 같은 틀린 그림은 계속 막혀야 한다 (기존 거짓 경계 시험 유지).
import type { NamedPart } from './naming.js';
import type { PartPiece } from './split.js';
import type { HeadTorsoInfo } from './headtorso.js';

/** 허용 오차 기본값 (상대 벗어남, 자리 비율은 절대 차이). 출처 없는 임시 값: 실측한 맞는 그림과 틀린 그림으로 확정해야 한다. */
export const STRUCTURE_TOLERANCE_DEFAULT = 0.15;

export interface StructureAnswers {
  structure?: {
    template?: unknown;
    canvas?: unknown;
    boxes?: Record<string, unknown>;
    joints?: { neck_ratio?: unknown; shoulder_y_ratio?: unknown; hip_y_ratio?: unknown };
    ratios?: { hand_to_head_height?: unknown; leg_percent?: unknown; arm_percent?: unknown };
    reference?: { id?: unknown; hash?: unknown };
    /** 옛 형식. 잠금 모드에서는 reference가 없으면 막고, 아니면 무시한다. */
    lora?: { id?: unknown; version?: unknown };
    tolerance?: unknown;
  };
  head_torso?: { neck?: unknown };
}

export interface StructureCheck {
  part: string;
  kind: 'box_width' | 'box_height' | 'box_x' | 'box_y' | 'neck_ratio' | 'shoulder_y_ratio' | 'hip_y_ratio' | 'hand_to_head_height';
  expected: number;
  actual: number;
  /** 상대 벗어남 |실제-기대|÷기대. 자리 비율(box_x·box_y)은 절대 차이. */
  deviation: number;
  pass: boolean;
}
export interface StructureLockInfo {
  template: string;
  canvas: [number, number] | null;
  tolerance: number;
  reference: { id: string | null; hash: string | null } | null;
  ratios: { hand_to_head_height: number | null; leg_percent: [number, number] | null; arm_percent: [number, number] | null };
  checks: StructureCheck[];
}
export interface StructureProblem {
  code: 'STRUCTURE_MISSING' | 'STRUCTURE_GENERATION_MISSING' | 'STRUCTURE_MISMATCH';
  part: string;
  id: number;
  why: string;
}

const text = (v: unknown): string => typeof v === 'string' ? v.trim() : '';
const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
const pair = (v: unknown): [number, number] | null => Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? [v[0], v[1]] : null;
const box4 = (v: unknown): [number, number, number, number] | null =>
  Array.isArray(v) && v.length === 4 && v.every(x => typeof x === 'number' && Number.isFinite(x)) && v[2] > v[0] && v[3] > v[1] ? [v[0], v[1], v[2], v[3]] : null;

/**
 * 구조 잠금 선언을 검사한다. 선언이 없고 잠금 모드도 아니면 문제도 정보도 없다 (기존 동작 그대로).
 * 선언이 있으면 잠금 모드와 상관없이 대조한다: 선언만 적고 그림이 템플릿에서 벗어난 채 지나가지 않게 한다.
 * sheet는 실제 시트 크기(px). boxes 기대값은 canvas 대비 비율로 환산해 시트 대비 실제 비율과 견준다.
 */
export function checkStructureLock(
  parts: NamedPart[],
  answers: StructureAnswers,
  pieces: Map<number, PartPiece>,
  headTorso: HeadTorsoInfo | null,
  requireStructure: boolean,
  sheet: { w: number; h: number },
): { info: StructureLockInfo | null; problems: StructureProblem[] } {
  const problems: StructureProblem[] = [];
  const s = answers.structure;
  const template = text(s?.template);
  const referenceId = text(s?.reference?.id), referenceHash = text(s?.reference?.hash);
  const hasReference = Boolean(referenceId || referenceHash);
  const hasLegacyLora = Boolean(text(s?.lora?.id));
  if (!s && !requireStructure) return { info: null, problems };
  if (requireStructure && !template) {
    problems.push({ code: 'STRUCTURE_MISSING', part: 'structure', id: 0, why: '구조 잠금 모드(--require-structure)인데 답 파일에 structure 선언(템플릿 식별자)이 없어요. 말랑 템플릿 기대값 파일 꼴로 answers.json에 { "structure": { "template": "거구-v1", "canvas": [1344, 756], "boxes": { "head_torso": [80, 40, 420, 420] }, "joints": { "neck_ratio": 0.33, "shoulder_y_ratio": 0.45, "hip_y_ratio": 0.92 }, "ratios": { "hand_to_head_height": 0.25 }, "reference": { "id": "참조그림-이름", "hash": "참조그림-해시" } } }처럼 적어 주세요. 선언이 없으면 그림이 템플릿대로 나왔는지 대조할 수 없어요.' });
  }
  if (requireStructure && !hasReference) {
    problems.push({ code: 'STRUCTURE_GENERATION_MISSING', part: 'structure', id: 0, why: hasLegacyLora
      ? '구조 잠금 모드(--require-structure)인데 옛 형식 structure.lora 선언만 있고 structure.reference 선언이 없어요. LoRA 대신 참조 그림 고정으로 바뀌었으니 { "reference": { "id": "참조그림-이름", "hash": "참조그림-해시" } }처럼 적어 주세요. 참조 그림이 바뀌면 옛 결과를 재사용하지 않아요.'
      : '구조 잠금 모드(--require-structure)인데 structure.reference 선언이 없어요(id와 hash가 비어 있거나 null). 그림체·정체성을 잠근 참조 그림 식별자나 해시를 적어야 보고서와 결과 재사용 지문에 남고, 참조 그림이 바뀌면 옛 결과를 재사용하지 않아요. 참조 그림 선언이 비율·손 크기 검사를 대신하지는 않아요.' });
  }
  if (problems.length) return { info: null, problems };
  if (!template) return { info: null, problems };

  const tolerance = num(s?.tolerance) ?? STRUCTURE_TOLERANCE_DEFAULT;
  const canvas = pair(s?.canvas);
  const checks: StructureCheck[] = [];
  const byName = new Map(parts.map(p => [p.name, p]));
  const add = (part: string, id: number, kind: StructureCheck['kind'], expected: number, actual: number, label: string, absolute = false) => {
    const deviation = absolute ? Math.abs(actual - expected) : Math.abs(actual - expected) / expected;
    const pass = deviation <= tolerance;
    checks.push({ part, kind, expected, actual, deviation, pass });
    if (!pass) problems.push({ code: 'STRUCTURE_MISMATCH', part, id, why: `${part}의 ${label}가 템플릿 기대값 ${expected.toFixed(3)}에서 실제 ${actual.toFixed(3)}로 ${absolute ? `비율 ${(deviation * 100).toFixed(1)}%포인트` : `${(deviation * 100).toFixed(1)}%`} 벗어났어요 (허용 오차 ${(tolerance * 100).toFixed(0)}%, 임시 값이라 실측한 맞는 그림과 틀린 그림으로 확정해야 해요). 구조를 입력으로 잠갔는데 그림이 템플릿에서 벗어난 것이니, 템플릿대로 다시 받거나 템플릿 선언이 틀렸으면 선언을 고쳐 주세요.` });
  };

  // boxes: 캔버스 대비 비율로 환산해 시트 대비 실제 상자 비율과 대조한다.
  const boxes = s?.boxes ?? {};
  if (Object.keys(boxes).length && !canvas) {
    problems.push({ code: 'STRUCTURE_MISMATCH', part: 'structure', id: 0, why: 'structure.boxes가 적혀 있는데 canvas([너비, 높이])가 없어요. boxes는 캔버스 대비 비율로 환산해 대조하므로 캔버스 크기를 적어 주세요.' });
  } else if (canvas) {
    for (const [name, raw] of Object.entries(boxes)) {
      const expect = box4(raw), part = byName.get(name), piece = part ? pieces.get(part.id) : undefined;
      if (!expect) {
        problems.push({ code: 'STRUCTURE_MISMATCH', part: name, id: part?.id ?? 0, why: `structure.boxes.${name}을 [x0, y0, x1, y1] 꼴로 읽을 수 없어요 (${JSON.stringify(raw)}). 캔버스 px 좌표로 적어 주세요.` });
        continue;
      }
      if (!part || !piece) {
        problems.push({ code: 'STRUCTURE_MISMATCH', part: name, id: 0, why: `structure.boxes에 ${name}의 기대 상자가 적혀 있는데 그 이름의 파츠가 시트에 없어요. 파츠 이름 선언(parts)과 템플릿 선언이 같은 파츠를 가리키는지 확인해 주세요.` });
        continue;
      }
      add(name, part.id, 'box_width', (expect[2] - expect[0]) / canvas[0], piece.box.w / sheet.w, '상자 너비 비율(캔버스 대비)');
      add(name, part.id, 'box_height', (expect[3] - expect[1]) / canvas[1], piece.box.h / sheet.h, '상자 높이 비율(캔버스 대비)');
      add(name, part.id, 'box_x', expect[0] / canvas[0], piece.box.x / sheet.w, '상자 왼쪽 자리 비율(캔버스 대비)', true);
      add(name, part.id, 'box_y', expect[1] / canvas[1], piece.box.y / sheet.h, '상자 위쪽 자리 비율(캔버스 대비)', true);
    }
  }

  // 관절 자리: 목 경계는 합본 선언과, 어깨·골반 자리는 합본에서 잰 자리(합본 상자 위쪽부터의 비율)와 대조한다.
  const joints = s?.joints ?? {};
  const neckExpect = num(joints.neck_ratio), neckActual = num(answers.head_torso?.neck);
  if (neckExpect !== null) {
    if (neckActual === null) problems.push({ code: 'STRUCTURE_MISMATCH', part: 'head_torso', id: byName.get('head_torso')?.id ?? 0, why: 'structure.joints.neck_ratio에 목 경계 기대값이 적혀 있는데 합본 목 경계 선언(head_torso.neck)이 없어요. 경계 선언이 있어야 템플릿과 대조해요.' });
    else add('head_torso', byName.get('head_torso')?.id ?? 0, 'neck_ratio', neckExpect, neckActual, '목 경계 비율(neck_ratio)');
  }
  const htPiece = byName.get('head_torso') ? pieces.get(byName.get('head_torso')!.id) : undefined;
  for (const [kind, y, label] of [['shoulder_y_ratio', headTorso?.shoulderY, '어깨 자리 비율(shoulder_y_ratio)'], ['hip_y_ratio', headTorso?.hipY, '골반 자리 비율(hip_y_ratio)']] as const) {
    const expect = num(joints[kind]);
    if (expect === null) continue;
    if (!headTorso || !htPiece || y === undefined) {
      problems.push({ code: 'STRUCTURE_MISMATCH', part: 'head_torso', id: byName.get('head_torso')?.id ?? 0, why: `structure.joints.${kind}에 ${label} 기대값이 적혀 있는데 머리+몸통 합본에서 잰 자리가 없어요. 합본 선언과 목 경계가 있어야 대조해요.` });
    } else add('head_torso', htPiece.id, kind, expect, (y - htPiece.box.y) / htPiece.box.h, label);
  }

  // ratios: hand_to_head_height는 템플릿 기대값으로 대조하고, leg/arm percent 범위는 기록만 한다
  // (기존 비율 검사와 중복되므로 판정은 그쪽에 맡긴다).
  const headPiece = byName.get('head') ? pieces.get(byName.get('head')!.id) : undefined;
  const headRef = headTorso?.headHeight ?? headPiece?.box.h ?? null;
  const handExpect = num(s?.ratios?.hand_to_head_height);
  if (handExpect !== null) {
    for (const name of ['hand_R', 'hand_L']) {
      const part = byName.get(name), piece = part ? pieces.get(part.id) : undefined;
      if (!part || !piece || !headRef) continue;
      add(name, part.id, 'hand_to_head_height', handExpect, piece.box.h / headRef, '손 높이÷머리 높이(hand_to_head_height)');
    }
  }

  const info: StructureLockInfo = {
    template, canvas, tolerance,
    reference: hasReference ? { id: referenceId || null, hash: referenceHash || null } : null,
    ratios: {
      hand_to_head_height: handExpect,
      leg_percent: pair(s?.ratios?.leg_percent),
      arm_percent: pair(s?.ratios?.arm_percent),
    },
    checks,
  };
  return { info: problems.length ? null : info, problems };
}
