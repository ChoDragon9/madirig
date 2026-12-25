// 같은 시트를 절반이나 두 배 크기로 넣어도 run의 결과가 같아야 한다 (검사 기준표 3장 5번, 목적 검수 7번).
// 정답을 몰라도 되는 시험이다: 크기만 다른 두 입력의 결과를 서로 견준다. 값으로 보는 시험은 size.test.ts에 있다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, runSeen } from './helpers/run.js';

const SIZES = [512, 1024, 2048];
const FULL = { hat: true, prop: true, marks: true } as const;

test('크기: 절반, 원래, 두 배 크기의 같은 시트가 같은 판정을 받고, 소품이 같은 곳에 붙는다', async () => {
  const got: Array<Record<string, unknown>> = [], scores: number[] = [];
  for (const size of SIZES) {
    const r = await runSeen({ ...FULL, shrinkTo: size }, {}, {}, undefined, {}, undefined);
    assert.ok(r.report?.candidates?.length, `${size}: 리깅하지 않고 멈춤 (${JSON.stringify(r.out).slice(0, 300)})`);
    const best = r.report.candidates[0];
    scores.push(best.score);
    got.push({ code: r.code, status: r.report.status, best: best.verdict, attach: r.report.placements.filter(p => !/^hair_/.test(p.part)).map(p => `${p.part}>${p.on}`).sort(), missing: r.report.anatomy?.items.filter(i => i.verdict === 'fail').map(i => i.code) });
  }
  assert.deepEqual(got[0], got[1]); assert.deepEqual(got[2], got[1]);
  assert.deepEqual((got[1].attach as string[]).map(s => s.split('>')[1]).sort(), ['hand_R', 'head']);
  // 점수는 같을 수 없다 (칸에 걸리는 모양이 다르다). 3점은 출처 없는 임시 폭이다.
  assert.ok(Math.max(...scores) - Math.min(...scores) <= 3, `점수 ${scores.join(', ')}`);
});

test('크기: 좌우가 뒤집힌 몸통은 크기와 상관없이 같은 까닭으로 리깅하지 않는다', async () => {
  const got: unknown[] = [];
  for (const size of [512, 2048]) {
    const r = await run({ marks: true, mirror: ['torso'], shrinkTo: size });
    got.push({ code: r.code, reason: r.out.reason, bad: r.out.anatomy?.map(i => `${i.part} ${i.code}`) });
  }
  assert.deepEqual(got[0], got[1]);
  assert.deepEqual(got[0], { code: 4, reason: 'ANATOMY_FAILED', bad: ['torso PART_MIRRORED'] });
});
