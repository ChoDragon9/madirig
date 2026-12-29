// 구간 파츠(위팔·아래팔·허벅지·정강이·발) 선언 게이트: 짝 완성, 중복, 길이 비율, 합본 리깅.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT } from '../src/cli/main.js';
import { checkSegments, mergeSegments } from '../src/core/segments.js';
import { roster, type NamedPart } from '../src/core/naming.js';
import type { PartPiece } from '../src/core/split.js';
import { newRaster } from '../src/core/raster.js';
import { exists, run, stopped } from './helpers/run.js';

const answersFile = async (obj: unknown): Promise<string> => {
  const file = join(await mkdtemp(join(tmpdir(), 'madirig-seg-')), 'answers.json');
  await writeFile(file, JSON.stringify(obj));
  return file;
};

/** 구간 인형 조각 번호를 상자 자리로 정한다 (자동 이름에 기대지 않는다). */
async function segmentParts(): Promise<Record<string, string>> {
  const first = await run({ segments: true, omit: ['hair_front', 'hair_back'], marks: true }, { noAsk: false }, 'puppet', null);
  const parts = (JSON.parse(await readFile(join(first.dir, 'parts', 'parts.json'), 'utf8')) as {
    parts: Array<{ id: number; box: { x: number; y: number; w: number; h: number } }>;
  }).parts;
  const at = (x: number, y: number): number => {
    const p = parts.find(q => Math.abs(q.box.x + q.box.w / 2 - x) < 70 && Math.abs(q.box.y + q.box.h / 2 - y) < 90);
    assert.ok(p, `자리 (${x},${y}) 조각이 있어야 한다: ${JSON.stringify(parts.map(q => [q.id, q.box]))}`);
    return p.id;
  };
  return {
    [at(170, 190)]: 'head', [at(170, 480)]: 'torso',
    [at(380, 460)]: 'upper_arm_R', [at(465, 555)]: 'forearm_R',
    [at(560, 460)]: 'upper_arm_L', [at(645, 555)]: 'forearm_L',
    [at(740, 460)]: 'hand_R', [at(860, 460)]: 'hand_L',
    [at(380, 755)]: 'thigh_R', [at(480, 760)]: 'shin_R', [at(400, 905)]: 'foot_R',
    [at(600, 755)]: 'thigh_L', [at(700, 760)]: 'shin_L', [at(620, 905)]: 'foot_L',
  };
}

test('구간 정상: 구간 선언이 다 있으면 합본으로 리깅하고 보고서에 구간 길이와 비율이 남는다', async () => {
  const parts = await segmentParts();
  const r = await run({ segments: true, omit: ['hair_front', 'hair_back'], marks: true }, { answers: await answersFile({ parts }) });
  assert.notEqual(r.code, EXIT.BLOCKED, JSON.stringify(r.out));
  assert.notEqual(r.code, EXIT.NEEDS_INPUT, JSON.stringify(r.out));
  assert.notEqual(r.code, EXIT.ERROR, JSON.stringify(r.out));
  const segs = r.report!.segments;
  assert.ok(segs, '보고서에 구간 합본 정보가 남는다');
  assert.deepEqual(segs.limbs.map(l => l.limb).sort(), ['arm_L', 'arm_R', 'leg_L', 'leg_R']);
  for (const limb of segs.limbs) {
    assert.ok(limb.ratio >= 0.5 && limb.ratio <= 2, `${limb.limb} 비율 ${limb.ratio}`);
    assert.ok(limb.mergedLength > Math.max(...limb.segments.map(s => s.length)), '합본은 구간 하나보다 길다');
  }
  const rig = JSON.parse(await readFile(join(r.dir, 'candidates', '1', 'rig.json'), 'utf8')) as {
    parts: Array<{ name: string; image: string }>; meta: { segments?: { limbs: unknown[] } };
  };
  assert.ok(rig.parts.some(p => p.name === 'arm_R' && p.image.endsWith('arm_R.png')), '합본 팔 그림을 가리킨다');
  assert.ok(await exists(join(r.dir, 'parts', 'arm_R.png')), '합본 팔 그림 파일이 있다');
  assert.ok(await exists(join(r.dir, 'parts', 'upper_arm_R.png')), '구간 그림 파일도 남는다');
  assert.equal(rig.meta.segments?.limbs.length, 4);
});

test('구간 일부 누락: 아래팔이 없으면 팔로 인정하지 않고 막는다', async () => {
  const parts = await segmentParts();
  const missing = Object.fromEntries(Object.entries(parts).filter(([, n]) => n !== 'forearm_R'));
  // 빠진 조각은 소품 이름으로 둔다 (조각 자체는 시트에 있다).
  const dropped = Object.entries(parts).find(([, n]) => n === 'forearm_R')![0];
  missing[dropped] = 'sleeve_piece';
  const r = await run({ segments: true, omit: ['hair_front', 'hair_back'], marks: true }, { answers: await answersFile({ parts: missing }) });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.equal(r.out.reason, 'SEGMENT_GATE');
  assert.ok(stopped(r).anatomy.items.some(i => i.code === 'SEGMENT_INCOMPLETE' && /forearm_R/.test(i.why)));
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
});

test('구간 중복: 통째 arm_R과 구간이 같이 있으면 막는다', async () => {
  const parts = await segmentParts();
  const dup = { ...parts };
  const upper = Object.entries(parts).find(([, n]) => n === 'upper_arm_R')![0];
  dup[upper] = 'arm_R';
  const r = await run({ segments: true, omit: ['hair_front', 'hair_back'], marks: true }, { answers: await answersFile({ parts: dup }) });
  assert.equal(r.code, EXIT.BLOCKED);
  assert.equal(r.out.reason, 'SEGMENT_GATE');
  assert.ok(stopped(r).anatomy.items.some(i => i.code === 'SEGMENT_CONFLICT'));
  assert.ok(!(await exists(join(r.dir, 'candidates'))));
});

const piece = (id: number, w: number, h: number): PartPiece => {
  const image = newRaster(w, h, [200, 160, 120, 255]);
  return { id, box: { x: 0, y: 0, w, h }, image, mask: new Uint8Array(w * h).fill(1), area: w * h, cx: w / 2, cy: h / 2 };
};
const named = (name: string, id: number): NamedPart => ({ id, name, role: 'segment', side: name.endsWith('_R') ? 'R' : 'L', confidence: 1, why: '시험' });

test('구간 길이 비율: 위팔이 아래팔의 세 배면 막고, 비슷하면 지난다', () => {
  const bad = checkSegments(
    [named('upper_arm_R', 1), named('forearm_R', 2)],
    new Map([[1, piece(1, 40, 300)], [2, piece(2, 40, 100)]]),
  );
  assert.equal(bad.info, null);
  assert.ok(bad.problems.some(p => p.code === 'SEGMENT_RATIO'));
  const good = checkSegments(
    [named('upper_arm_R', 1), named('forearm_R', 2)],
    new Map([[1, piece(1, 40, 110)], [2, piece(2, 40, 100)]]),
  );
  assert.deepEqual(good.problems, []);
  assert.equal(good.info?.limbs[0].limb, 'arm_R');
  // 구간이 없으면 기존 동작 그대로: 문제도 정보도 없다.
  assert.deepEqual(checkSegments([], new Map()), { info: null, problems: [] });
  // roster는 구간이 다 모인 팔을 있는 것으로 센다.
  const r = roster([named('upper_arm_R', 1), named('forearm_R', 2)], {});
  assert.equal(r.find(x => x.name === 'arm_R')?.state, 'present');
  assert.equal(r.find(x => x.name === 'arm_L')?.state, 'missing');
});

test('구간 합본: 겹침을 두고 이어 붙이고 발은 앞쪽으로 나간다', () => {
  const merged = mergeSegments('leg_R', [piece(1, 60, 120), piece(2, 50, 110), piece(3, 110, 40)]);
  assert.ok(merged.box.h > 120 + 110, '합본은 허벅지+정강이보다 길다');
  assert.ok(merged.box.h < 120 + 110 + 40, '겹침만큼 짧아진다');
  assert.ok(merged.box.w >= 110, '발 길이가 합본 폭에 들어간다');
  assert.ok(merged.area > 0);
});
