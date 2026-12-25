// 리그 자료 검사 (기준표 마1, 마2, 라7, 라8)와 check 명령: 깨진 rig.json은 무엇이 틀렸는지 말하고, 맞는 것은 막지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strip } from './helpers/strip.js';
import { Rig } from '../src/player/rig.js';
import { chainFaults, dataFaults, integrityLines, normalizeWeights, structureFaults, weightFaults } from '../src/core/integrity.js';
import { checkRig, cmdCheck } from '../src/cli/rigfile.js';
import { EXIT } from '../src/cli/main.js';
import { writePng } from '../src/io/image.js';
import { judge } from '../src/core/verdict.js';

const make = (edit?: (r: Rig) => void): Rig => { const r = JSON.parse(JSON.stringify(strip().rig)) as Rig; edit?.(r); return r; };
const failed = (r: Rig): string[] => integrityLines(r).filter(l => !l.pass && !l.unjudged).map(l => l.id);

test('맞는 리그는 자료 검사 네 가지를 모두 통과한다', () => {
  assert.deepEqual(failed(make()), []); assert.deepEqual(integrityLines(make()).map(l => l.id), ['마1', '마2', '라7', '라8']);
});

test('마1 뼈 구조: 없는 부모, 뿌리 둘, 돌고 도는 연결은 불합격이고, 꼬리 뼈가 더 있는 것은 괜찮다', () => {
  assert.match(structureFaults(make(r => { r.bones.at(-1)!.parent = 'nobody'; }).bones).join(), /nobody/);
  assert.match(structureFaults(make(r => { r.bones[1].parent = null; }).bones).join(), /뿌리 뼈가 2개/);
  assert.match(structureFaults(make(r => { r.bones[1].parent = 'lo'; }).bones).join(), /돌고 돌아/);
  assert.match(structureFaults(make(r => { r.bones[1].parent = 'up'; }).bones).join(), /돌고 돌아/, '자기 자신이 부모');
  assert.deepEqual(failed(make(r => { r.bones.push({ name: 'tail', parent: 'root', x: 0, y: 0, rot: 0, len: 5 }); })), []);
  // 서로를 부모로 적은 뼈가 있어도 죽지 않고 까닭을 말한다. 움직여 봐야 하는 검사는 판정하지 못한다.
  const lines = checkRig(make(r => { r.bones[1].parent = 'lo'; })); assert.equal(judge(lines).verdict, 'fail'); assert.ok(lines.some(l => l.id === '마1' && !l.pass)); assert.ok(lines.some(l => l.unjudged));
});

test('마2 숫자와 이름: 빈 숫자, 같은 이름, 없는 점을 가리키는 삼각형, 없는 그림은 불합격', () => {
  const bad: Array<[string, (r: Rig) => void, RegExp]> = [
    ['빈 각도', r => { (r.bones[2] as { rot: unknown }).rot = null; }, /숫자가 아닌/],
    ['글자로 적은 정점', r => { (r.parts[0].vertices as unknown[])[3] = 'x'; }, /숫자가 아닌/],
    ['같은 이름의 뼈', r => { r.bones.push({ ...r.bones[1] }); }, /이름이 같은 뼈/],
    ['같은 이름의 파츠', r => { r.parts.push({ ...r.parts[0] }); }, /이름이 같은 파츠/],
    ['없는 점', r => { r.parts[0].triangles[0] = 99999; }, /없는 점/],
    ['없는 뼈의 범위', r => { r.limits.ghost = [0, 1]; }, /ghost/],
    ['거꾸로 적은 범위', r => { r.limits.lo = [5, -140]; }, /가동 범위가 이상/],
    ['정점과 웨이트의 수가 다름', r => { r.parts[0].weights.pop(); }, /점 개수/],
    ['순서에 없는 파츠', r => { r.slots = []; }, /그리는 순서에 없음/],
    ['뼈가 없음', r => { r.bones = []; }, /뼈가 없음/],
  ];
  for (const [name, edit, say] of bad) { const f = dataFaults(make(edit)).join(' / '); assert.match(f, say, name); assert.ok(judge(checkRig(make(edit))).errors.length, `${name}: check에서도 불합격`); }
  assert.match(dataFaults(make(), new Set(['other.png'])).join(), /그림 파일 limb\.png이 없음/); assert.deepEqual(dataFaults(make(), new Set(['limb.png'])), []);
});

test('라7 웨이트: 합 0.8, 음수, 같은 뼈 두 번은 불합격, 소수 둘째 자리로 줄인 것은 읽을 때 1로 맞춰 통과', () => {
  const mixed = (r: Rig): number[] => r.parts[0].weights.find(w => w.length === 4)!;
  assert.match(weightFaults(make(r => { const w = mixed(r); w[1] = 0.5; w[3] = 0.3; })).join(), /합이 1이 아닌/);
  assert.match(weightFaults(make(r => { const w = mixed(r); w[1] = 1.2; w[3] = -0.2; })).join(), /0보다 작은/);
  assert.match(weightFaults(make(r => { const w = mixed(r); w[2] = w[0]; })).join(), /같은 뼈를 두 번/);
  assert.match(weightFaults(make(r => { mixed(r)[0] = 77; })).join(), /없는 뼈/);
  const round = (r: Rig, k: number): void => { for (const w of r.parts[0].weights) for (let i = 1; i < w.length; i += 2) w[i] = Math.round(w[i] * k) / k; };
  assert.deepEqual(weightFaults(normalizeWeights(make(r => round(r, 100)))), []);
  // 셋으로 나눈 0.33씩도 줄여 적은 것이다. 0.8은 줄여 적어서 나올 수 없다.
  const third = normalizeWeights(make(r => { const w = mixed(r); w.splice(0, 4, 1, 0.33, 2, 0.33, 3, 0.33); })); assert.ok(!weightFaults(third).join().includes('합이'));
  assert.match(weightFaults(normalizeWeights(make(r => { const w = mixed(r); w[1] = 0.5; w[3] = 0.3; }))).join(), /합이 1이 아닌/);
});

test('라8 따르는 뼈: 팔의 일부가 다리 뼈를 10% 따르면 불합격, 적어 둔 치마와 팔꿈치 둘레는 통과', () => {
  const leg = (r: Rig): number => { r.bones.push({ name: 'thigh', parent: 'root', x: 0, y: 0, rot: 0, len: 50 }); return r.bones.length - 1; };
  const bad = make(r => { const i = leg(r); r.parts[0].weights[0] = [1, 0.9, i, 0.1]; }), f = chainFaults(bad);
  assert.equal(f.length, 1); assert.deepEqual(f[0].bones, ['thigh']); assert.deepEqual(failed(bad), ['라8']);
  const told = make(r => { const i = leg(r); r.parts[0].weights[0] = [1, 0.9, i, 0.1]; r.parts[0].follows = ['thigh']; }); assert.deepEqual(chainFaults(told), []);
  assert.deepEqual(chainFaults(make()), []);
});

/** 표준 출력을 막고 check를 돌린다. */
async function check(rig: Rig, answers?: Record<string, string>): Promise<{ code: number; json: { status: string; look: Array<{ id: string }>; checks: Array<{ id: string; pass: boolean }> } }> {
  const dir = await mkdtemp(join(tmpdir(), 'madirig-check-')), f = join(dir, 'rig.json'); await writeFile(f, JSON.stringify(rig)); await writePng(join(dir, 'limb.png'), strip().image);
  if (answers) await writeFile(join(dir, 'a.json'), JSON.stringify({ checks: answers }));
  const w = process.stdout.write.bind(process.stdout); let t = ''; process.stdout.write = ((s: string) => { t += s; return true; }) as typeof process.stdout.write;
  let code: number; try { code = await cmdCheck(f, answers && join(dir, 'a.json')); } finally { process.stdout.write = w; }
  return { code, json: JSON.parse(t.trim().split('\n').pop()!) };
}

test('check 명령: 맞는 리그는 0, 깨진 리그는 2, 판정이 적히지 않은 리그는 6, 보고 답할 것이 남으면 5', async () => {
  const ok = await check(make()); assert.equal(ok.code, EXIT.OK, JSON.stringify(ok.json)); assert.equal(ok.json.status, 'ok');
  assert.equal((await check(make(r => { r.parts[0].weights[0] = [1, 0.8]; }))).code, EXIT.BELOW);
  assert.equal((await check(make(r => { r.limits.lo = [-150, 5]; }))).code, EXIT.BELOW, '검사한 각도보다 넓게 쓰게 함');
  assert.equal((await check(make(r => { delete (r.meta as Record<string, unknown>).verdict; }))).code, EXIT.UNJUDGED);
  assert.equal((await check(make(r => { (r.meta as Record<string, unknown>).verdict = 'review'; }))).code, EXIT.REVIEW, 'run에서 보고 답할 것이 남은 리그를 check가 합격시키지 않는다');
  assert.equal((await check(make(r => { (r.meta as Record<string, unknown>).verdict = 'fail'; }))).code, EXIT.BELOW);
  // 팔꿈치 점이 가장자리에 있는 리그: 경고라서 보고 답해야 풀린다.
  const off = strip({ off: 20 }).rig, r = await check(off); assert.equal(r.code, EXIT.REVIEW); assert.ok(r.json.look.length >= 1);
  assert.equal((await check(off, Object.fromEntries(r.json.look.map(l => [l.id, 'ok'])))).code, EXIT.OK); assert.equal((await check(off, Object.fromEntries(r.json.look.map(l => [l.id, 'problem'])))).code, EXIT.BELOW);
});
