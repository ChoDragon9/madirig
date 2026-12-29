// 구조 잠금(structure lock) + 참조 그림 고정 선언 게이트: 선언, 대조, 우회 방지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { checkStructureLock } from '../src/core/structure.js';
import type { NamedPart } from '../src/core/naming.js';
import type { PartPiece } from '../src/core/split.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';

const answersFile = async (obj: unknown): Promise<string> => {
  const file = join(await mkdtemp(join(tmpdir(), 'madirig-st-')), 'answers.json');
  await writeFile(file, JSON.stringify(obj));
  return file;
};
// 합본 인형 조각 번호: 1 합본, 2·3 팔, 4·5 손, 6·7 다리 (머리카락 없음).
const COMBINED_PARTS = { '1': 'head_torso', '2': 'arm_R', '3': 'arm_L', '4': 'hand_R', '5': 'hand_L', '6': 'leg_R', '7': 'leg_L' };
const combinedOpts = { headTorso: true, omit: ['hair_front', 'hair_back'] as Array<'hair_front' | 'hair_back'>, marks: true };
// 말랑 템플릿 기대값 형식. 합본 인형 실측(시트 1024x1024): head_torso 상자 [65,45,276,657],
// hand_R 상자 [700,406,781,533], 어깨 자리 비율 0.587, 손 높이÷머리 높이 127÷208≈0.61.
const STRUCTURE = {
  template: 'teen-합본-v1', canvas: [1024, 1024],
  boxes: { head_torso: [65, 45, 276, 657], hand_R: [700, 406, 781, 533] },
  joints: { neck_ratio: 0.34, shoulder_y_ratio: 0.587, hip_y_ratio: 1 },
  ratios: { hand_to_head_height: 0.61, leg_percent: [47, 70], arm_percent: [30, 47] },
  reference: { id: '캐릭터-참조그림', hash: 'ref-hash-v1' },
};

test('구조 잠금 정상: 선언이 그림과 맞으면 리깅하고 보고서에 템플릿·참조 그림·대조 결과가 남는다', async () => {
  const answers = await answersFile({ parts: COMBINED_PARTS, head_torso: { neck: 0.34 }, structure: STRUCTURE });
  const r = await run(combinedOpts, { answers, requireStructure: true });
  assert.notEqual(r.code, EXIT.BLOCKED, JSON.stringify(r.out));
  assert.notEqual(r.code, EXIT.ERROR, JSON.stringify(r.out));
  assert.equal(r.report!.structure_lock?.template, 'teen-합본-v1');
  assert.equal(r.report!.structure_lock?.reference?.id, '캐릭터-참조그림');
  assert.equal(r.report!.structure_lock?.reference?.hash, 'ref-hash-v1');
  assert.deepEqual(r.report!.structure_lock?.ratios.leg_percent, [47, 70], 'leg_percent 범위는 기록으로 남는다');
  assert.ok(r.report!.structure_lock!.checks.length >= 4 && r.report!.structure_lock!.checks.every(c => c.pass), JSON.stringify(r.report!.structure_lock));
});

test('구조 잠금 모드: structure 선언이 없으면 막고, 참조 그림 선언이 없어도 막고, 옛 LoRA 선언만 있어도 막는다', async () => {
  const noStructure = await run(combinedOpts, { answers: await answersFile({ parts: COMBINED_PARTS, head_torso: { neck: 0.34 } }), requireStructure: true });
  assert.equal(noStructure.code, EXIT.BLOCKED);
  assert.equal(noStructure.out.reason, 'STRUCTURE_GATE');
  assert.ok(stopped(noStructure).anatomy.items.some(i => i.code === 'STRUCTURE_MISSING'));
  assert.ok(!(await exists(join(noStructure.dir, 'candidates'))));
  const noReference = await run(combinedOpts, { answers: await answersFile({ parts: COMBINED_PARTS, head_torso: { neck: 0.34 }, structure: { ...STRUCTURE, reference: { id: null, hash: null } } }), requireStructure: true });
  assert.equal(noReference.code, EXIT.BLOCKED);
  assert.ok(stopped(noReference).anatomy.items.some(i => i.code === 'STRUCTURE_GENERATION_MISSING'));
  assert.ok(!(await exists(join(noReference.dir, 'candidates'))));
  const { reference: _omit, ...withoutReference } = STRUCTURE;
  const legacyLora = await run(combinedOpts, { answers: await answersFile({ parts: COMBINED_PARTS, head_torso: { neck: 0.34 }, structure: { ...withoutReference, lora: { id: '캐릭터-LoRA', version: 'v1' } } }), requireStructure: true });
  assert.equal(legacyLora.code, EXIT.BLOCKED);
  assert.ok(stopped(legacyLora).anatomy.items.some(i => i.code === 'STRUCTURE_GENERATION_MISSING' && /옛 형식/.test(i.why)), JSON.stringify(stopped(legacyLora).anatomy.items));
  assert.ok(!(await exists(join(legacyLora.dir, 'candidates'))));
});

test('구조 대조: 파츠 상자가 템플릿에서 크게 벗어나면 막고, 목 경계가 템플릿과 어긋나도 막는다', async () => {
  const badBox = await run(combinedOpts, { answers: await answersFile({ parts: COMBINED_PARTS, head_torso: { neck: 0.34 }, structure: { ...STRUCTURE, boxes: { head_torso: [65, 45, 900, 657] } } }), requireStructure: true });
  assert.equal(badBox.code, EXIT.BLOCKED);
  assert.ok(stopped(badBox).anatomy.items.some(i => i.code === 'STRUCTURE_MISMATCH' && /head_torso/.test(i.why) && /벗어났/.test(i.why)), JSON.stringify(stopped(badBox).anatomy.items));
  const badNeck = await run(combinedOpts, { answers: await answersFile({ parts: COMBINED_PARTS, head_torso: { neck: 0.34 }, structure: { ...STRUCTURE, joints: { neck_ratio: 0.55 } } }), requireStructure: true });
  assert.equal(badNeck.code, EXIT.BLOCKED);
  assert.ok(stopped(badNeck).anatomy.items.some(i => i.code === 'STRUCTURE_MISMATCH' && /목 경계/.test(i.why)));
});

test('구조 잠금은 우회로가 아니다: 템플릿에 거짓 경계를 맞춰 적어도 거짓 경계 검사는 그대로 막는다', async () => {
  // 구조 선언의 목 경계 기대값을 거짓 경계(0.15)에 맞춰 적어도, 합본 게이트의 거짓 경계 검사가 먼저 막는다.
  const r = await run(combinedOpts, { answers: await answersFile({ parts: COMBINED_PARTS, head_torso: { neck: 0.15 }, structure: { ...STRUCTURE, joints: { neck_ratio: 0.15 } } }), requireStructure: true });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.ok(stopped(r).anatomy.items.some(i => i.code === 'HEAD_TORSO_BOUNDARY_FALSE'), JSON.stringify(stopped(r).anatomy.items));
});

test('잠금 모드를 끄면 기존 동작 그대로: 선언 없이 분리 파츠가 리깅되고 보고서 structure_lock은 null이다', async () => {
  const r = await runSeen({});
  assert.notEqual(r.code, EXIT.BLOCKED, JSON.stringify(r.out));
  assert.notEqual(r.code, EXIT.ERROR, JSON.stringify(r.out));
  assert.equal(r.report!.structure_lock, null);
});

test('구조 대조 단위: boxes를 캔버스 대비 비율로 환산해 대조하고, 선언이 없으면 잠금 모드에서만 막는다', () => {
  const piece = { id: 1, box: { x: 0, y: 0, w: 50, h: 100 }, image: { w: 50, h: 100, data: new Uint8ClampedArray(50 * 100 * 4) }, mask: new Uint8Array(50 * 100), area: 0, cx: 25, cy: 50 } as PartPiece;
  const named: NamedPart = { id: 1, name: 'torso', role: 'torso', confidence: 1, why: '시험' };
  // 캔버스 200x200에서 상자 [0,0,100,100]은 너비·높이 비율 0.5. 실제 시트 100x200에서 상자 50x100도 0.5·0.5라 맞는다.
  const ok = checkStructureLock([named], { structure: { template: '거구-v1', canvas: [200, 200], boxes: { torso: [0, 0, 100, 100] }, reference: { hash: 'ref-hash' } } }, new Map([[1, piece]]), null, true, { w: 100, h: 200 });
  assert.deepEqual(ok.problems, [], JSON.stringify(ok.problems));
  const bad = checkStructureLock([named], { structure: { template: '거구-v1', canvas: [200, 200], boxes: { torso: [0, 0, 190, 100] }, reference: { hash: 'ref-hash' } } }, new Map([[1, piece]]), null, true, { w: 100, h: 200 });
  assert.ok(bad.problems.some(p => p.code === 'STRUCTURE_MISMATCH'));
  assert.deepEqual(checkStructureLock([named], {}, new Map([[1, piece]]), null, false, { w: 100, h: 200 }), { info: null, problems: [] });
  const required = checkStructureLock([named], {}, new Map([[1, piece]]), null, true, { w: 100, h: 200 });
  assert.ok(required.problems.some(p => p.code === 'STRUCTURE_MISSING') && required.problems.some(p => p.code === 'STRUCTURE_GENERATION_MISSING'));
});
