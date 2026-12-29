// 머리+몸통 합본(head_torso) 게이트: 선언, 목 경계, 표정본 대조.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { checkHeadTorso } from '../src/core/headtorso.js';
import { roster, type NamedPart } from '../src/core/naming.js';
import type { PartPiece } from '../src/core/split.js';
import { exists, run, runSeen, stopped } from './helpers/run.js';

const answersFile = async (obj: unknown): Promise<string> => {
  const file = join(await mkdtemp(join(tmpdir(), 'madirig-ht-')), 'answers.json');
  await writeFile(file, JSON.stringify(obj));
  return file;
};
// 합본 인형 조각 번호: 1 합본, 2·3 팔, 4·5 손, 6·7 다리 (머리카락 없음).
const COMBINED_PARTS = { '1': 'head_torso', '2': 'arm_R', '3': 'arm_L', '4': 'hand_R', '5': 'hand_L', '6': 'leg_R', '7': 'leg_L' };
const combinedOpts = { headTorso: true, omit: ['hair_front', 'hair_back'] as Array<'hair_front' | 'hair_back'>, marks: true };

test('합본 정상: head_torso 선언과 목 경계가 있으면 머리·몸통이 따로 없어도 리깅하고, 보고서에 경계와 머리 높이가 남는다', async () => {
  const answers = await answersFile({ parts: COMBINED_PARTS, head_torso: { neck: 0.34 } });
  const r = await run(combinedOpts, { answers });
  assert.notEqual(r.code, EXIT.BLOCKED, JSON.stringify(r.out));
  assert.notEqual(r.code, EXIT.NEEDS_INPUT, JSON.stringify(r.out));
  assert.notEqual(r.code, EXIT.ERROR, JSON.stringify(r.out));
  assert.equal(r.report!.head_torso?.neck, 0.34);
  assert.ok((r.report!.head_torso?.headHeight ?? 0) > 150, '머리 높이는 정수리부터 목 경계까지 잰다');
  // 폭 비율은 단독 차단 기준이 아니라 보고서에 남는 검수 근거다.
  assert.ok(Math.abs((r.report!.head_torso?.neckHeadRatio ?? 0) - (r.report!.head_torso!.neckWidth / r.report!.head_torso!.headWidth)) < 1e-9);
  assert.ok(Math.abs((r.report!.head_torso?.neckTorsoRatio ?? 0) - (r.report!.head_torso!.neckWidth / r.report!.head_torso!.torsoWidth)) < 1e-9);
  const rig = JSON.parse(await readFile(join(r.dir, 'candidates', '1', 'rig.json'), 'utf8')) as { parts: Array<{ name: string; image: string }>; bones: Array<{ name: string }>; meta: { head_torso?: { neck: number } } };
  assert.ok(rig.parts.some(p => p.name === 'torso' && p.image.endsWith('head_torso.png')), '합본은 몸통 자리로 조립하고 그림 파일 이름은 선언을 잃지 않는다');
  assert.ok(!rig.parts.some(p => p.name === 'head') && !rig.bones.some(b => b.name === 'head'), '머리만 따로 흔드는 파츠와 뼈는 없다');
  assert.equal(rig.meta.head_torso?.neck, 0.34);
});

test('합본 선언 누락: 머리 파츠가 없는데 absent에 까닭을 적어 빼려 하면 막는다', async () => {
  const answers = await answersFile({ absent: { head: '머리 없음' } });
  const r = await run({ omit: ['head'] }, { answers });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.equal(r.out.reason, 'HEAD_TORSO_GATE');
  assert.ok(stopped(r).anatomy.items.some(i => i.code === 'HEAD_TORSO_CONFLICT' && /absent/.test(i.why)));
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
  // roster도 머리를 absent로 받지 않는다. 합본 선언이 있을 때만 머리와 몸통을 대신한다.
  const named = (name: string, id: number): NamedPart => ({ id, name, role: 'prop', confidence: 1, why: '시험' });
  assert.equal(roster([], { absent: { head: '머리 없음' } }).find(x => x.name === 'head')?.state, 'missing');
  const both = roster([named('head_torso', 1)], {});
  assert.equal(both.find(x => x.name === 'head')?.state, 'present');
  assert.equal(both.find(x => x.name === 'torso')?.state, 'present');
});

test('머리 두 개 결함: head가 따로 있는데 head_torso도 있으면 막고, torso와 head_torso가 같이 있어도 막는다', async () => {
  // 보통 인형에서 몸통만 합본이라고 선언하면 따로 그린 머리와 겹친다.
  const first = await run({}, { noAsk: false }, 'puppet', null);
  const parts = (JSON.parse(await readFile(join(first.dir, 'parts', 'parts.json'), 'utf8')) as { parts: Array<{ id: number; name: string }> }).parts;
  const map = (rename: Record<string, string>) => Object.fromEntries(parts.map(p => [p.id, rename[p.name] ?? p.name]));
  const twoHeads = await run({}, { answers: await answersFile({ parts: map({ torso: 'head_torso' }), head_torso: { neck: 0.3 } }) });
  assert.equal(twoHeads.code, EXIT.BLOCKED);
  assert.ok(stopped(twoHeads).anatomy.items.some(i => i.code === 'HEAD_TORSO_CONFLICT' && /머리가 두 개/.test(i.why)), JSON.stringify(stopped(twoHeads).anatomy.items));
  const twoTorsos = await run({}, { answers: await answersFile({ parts: map({ head: 'head_torso' }), head_torso: { neck: 0.3 } }) });
  assert.equal(twoTorsos.code, EXIT.BLOCKED);
  assert.ok(stopped(twoTorsos).anatomy.items.some(i => i.code === 'HEAD_TORSO_CONFLICT' && /몸통이 둘/.test(i.why)));
});

test('경계 없는 합본은 막고, 경계를 머리나 몸통 한가운데로 거짓 적어도 막는다', async () => {
  const missing = await run(combinedOpts, { answers: await answersFile({ parts: COMBINED_PARTS }) });
  assert.equal(missing.code, EXIT.BLOCKED);
  assert.ok(stopped(missing).anatomy.items.some(i => i.code === 'HEAD_TORSO_BOUNDARY_MISSING'));
  for (const neck of [0.15, 0.55]) {
    const r = await run(combinedOpts, { answers: await answersFile({ parts: COMBINED_PARTS, head_torso: { neck } }) });
    assert.equal(r.code, EXIT.BLOCKED, `neck=${neck}`);
    assert.ok(stopped(r).anatomy.items.some(i => i.code === 'HEAD_TORSO_BOUNDARY_FALSE'), `neck=${neck}: ${JSON.stringify(stopped(r).anatomy.items)}`);
    assert.ok(!(await exists(join(r.dir, 'candidates'))));
  }
});

/** 합본 조각을 코드로 그린다: 머리(위), 목(잘록), 몸통(아래). variantTorso면 몸통만 넓힌다. */
function combinedPiece(id: number, variantTorso = false, face = 200): PartPiece {
  const w = 100, h = 200, mask = new Uint8Array(w * h), data = new Uint8ClampedArray(w * h * 4);
  const rect = (x0: number, x1: number, y0: number, y1: number, v: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * w + x; mask[i] = 1; data.set([v, v, v, 255], i * 4); }
  };
  rect(20, 80, 0, 60, face); // 머리 (얼굴 색)
  rect(40, 60, 60, 90, 180); // 목
  rect(variantTorso ? 5 : 15, variantTorso ? 95 : 85, 90, 200, 90); // 몸통
  return { id, box: { x: 0, y: 0, w, h }, image: { w, h, data }, mask, area: mask.reduce((a, b) => a + b, 0), cx: 50, cy: 100 } as PartPiece;
}
const named = (name: string, id: number): NamedPart => ({ id, name, role: 'head_torso', confidence: 1, why: '시험' });

test('표정본: 몸통이 같고 얼굴만 다르면 통과하고, 몸통 윤곽이 다르면 막는다', () => {
  const base = combinedPiece(1);
  const sameFace = checkHeadTorso([named('head_torso', 1), named('head_torso_smile', 2)], { head_torso: { neck: 0.35 } }, new Map([[1, base], [2, combinedPiece(2, false, 120)]]));
  assert.deepEqual(sameFace.problems, []);
  assert.equal(sameFace.info?.variants[0].expression, 'smile');
  assert.equal(sameFace.info?.variants[0].torsoDiff, 0);
  const diffTorso = checkHeadTorso([named('head_torso', 1), named('head_torso_smile', 2)], { head_torso: { neck: 0.35 } }, new Map([[1, base], [2, combinedPiece(2, true)]]));
  assert.ok(diffTorso.problems.some(p => p.code === 'HEAD_TORSO_VARIANT_MISMATCH' && /몸통/.test(p.why)), JSON.stringify(diffTorso.problems));
  // 기본본 없이 표정본만 있으면 대조할 것이 없어 막는다.
  const noBase = checkHeadTorso([named('head_torso_smile', 2)], { head_torso: { neck: 0.35 } }, new Map([[2, combinedPiece(2)]]));
  assert.ok(noBase.problems.some(p => p.code === 'HEAD_TORSO_CONFLICT'));
});

/** 옆모습형 합본 조각: 머리·몸통 깊이가 좁아 맞는 목 경계도 폭 비율이 약 90%다. */
function sideProfilePiece(id: number): PartPiece {
  const w = 120, h = 200, mask = new Uint8Array(w * h), data = new Uint8ClampedArray(w * h * 4);
  const rect = (width: number, y0: number, y1: number, v: number) => {
    const x0 = Math.round((w - width) / 2);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x0 + width; x++) { const i = y * w + x; mask[i] = 1; data.set([v, v, v, 255], i * 4); }
  };
  rect(80, 0, 20, 200); // 정수리 쪽은 좁다
  rect(100, 20, 50, 200); // 머리 가장 넓은 곳
  rect(94, 50, 70, 200); // 턱 쪽
  rect(90, 70, 100, 180); // 목: 머리 폭의 90%, 몸통 폭의 약 95%
  rect(95, 100, 200, 90); // 몸통
  return { id, box: { x: 0, y: 0, w, h }, image: { w, h, data }, mask, area: mask.reduce((a, b) => a + b, 0), cx: 60, cy: 100 } as PartPiece;
}

test('옆모습형 합본: 목 폭 비율이 약 90%여도 경계가 잘록한 자리에 있으면 통과하고, 머리 한가운데로 옮기면 막는다', () => {
  const ok = checkHeadTorso([named('head_torso', 1)], { head_torso: { neck: 0.425 } }, new Map([[1, sideProfilePiece(1)]]));
  assert.deepEqual(ok.problems, [], JSON.stringify(ok.problems));
  assert.ok(Math.abs((ok.info?.neckHeadRatio ?? 0) - 0.9) < 1e-9, '폭 비율 수치가 보고서 정보에 남는다');
  assert.ok((ok.info?.neckTorsoRatio ?? 0) > 0.9);
  const falseNeck = checkHeadTorso([named('head_torso', 1)], { head_torso: { neck: 0.175 } }, new Map([[1, sideProfilePiece(1)]]));
  assert.ok(falseNeck.problems.some(p => p.code === 'HEAD_TORSO_BOUNDARY_FALSE'), JSON.stringify(falseNeck.problems));
});

test('기존 분리 파츠: head와 torso가 따로 있으면 합본 없이 그대로 리깅하고 보고서 head_torso는 null이다', async () => {
  const r = await runSeen({});
  assert.notEqual(r.code, EXIT.BLOCKED, JSON.stringify(r.out));
  assert.notEqual(r.code, EXIT.ERROR, JSON.stringify(r.out));
  assert.equal(r.report!.head_torso, null);
});
