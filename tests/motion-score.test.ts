// 동작 검수 점수: 등급으로만 깎고, 알림·봐준 것·재지 못한 것은 깎지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dressed, walk } from './helpers/rigged.js';
import { packCharacter } from '../src/motion/pack.js';
import { Character } from '../src/player/actor.js';
import { RigClip } from '../src/player/clip.js';
import { checkClip, checkContext, checkMotions, scoreOf } from '../src/motion/check.js';
import { CheckLine } from '../src/motion/rules.js';

const line = (id: CheckLine['id'], grade: CheckLine['grade'], extra: Partial<CheckLine> = {}): CheckLine => ({ id, label: id, grade, pass: false, value: 1, text: '벗어남', ...extra });

test('점수 규칙: 오류 -12, 경고 -4, 묻기 -2, 알림 0. 같은 검사는 한 번만 깎는다', () => {
  assert.equal(scoreOf([line('사4', 'error')]).score, 88);
  assert.equal(scoreOf([line('사1', 'warn')]).score, 96, '경고 하나는 95점 목표 안이다');
  assert.equal(scoreOf([line('차4', 'ask')]).score, 98);
  assert.equal(scoreOf([line('사14', 'info')]).score, 100, '알림은 깎지 않는다');
  assert.equal(scoreOf([line('사1', 'warn'), line('사1', 'warn'), line('사1', 'error')]).score, 88, '같은 검사는 가장 무거운 등급 하나로만');
  assert.equal(scoreOf([line('사1', 'warn', { pass: true })]).score, 100);
  assert.equal(scoreOf([line('사1', 'warn', { allowed: '떠 있는 연출' })]).score, 100, '봐준 것은 깎지 않는다');
});

test('점수 규칙: 재지 못한 것은 깎지 않고 수만 센다. 잰 것이 없으면 점수도 없다', () => {
  const r = scoreOf([line('사1', 'warn', { pass: true }), line('사4', 'info', { pass: true, skipped: true, text: '재지 못함: 발이 없음' })]);
  assert.equal(r.score, 100); assert.equal(r.unmeasured, 1);
  assert.equal(scoreOf([line('사4', 'info', { pass: true, skipped: true, text: '재지 못함: 발이 없음' })]).score, null);
  assert.equal(scoreOf([]).score, null);
});

test('실제 걷기: 정상 걷기는 95점 이상, 발이 미끄러지는 걷기는 그 아래다', async () => {
  const d = await dressed(), cx = checkContext(d.rig, new Character(packCharacter('puppet', d.rig, [], d.images, 320, 'puppet.webp').data), d.solids, d.images, d.fitter.ground);
  const good = d.fitter.fit(walk()), r = checkClip(cx, good.clip, good);
  assert.ok(r.score !== null && r.score >= 95, `정상 걷기 ${r.score}점: ${JSON.stringify(r.deductions)}`);
  const badClip = JSON.parse(JSON.stringify(good.clip)) as RigClip; badClip.speed = badClip.speed! * 1.2;
  const bad = checkClip(cx, badClip, good);
  assert.ok(bad.score !== null && bad.score < 95, `미끄러지는 걷기 ${bad.score}점`);
  assert.ok(bad.deductions.some(x => x.id === '사4' && x.points === 12), JSON.stringify(bad.deductions));
  const set = checkMotions(cx, [good, { ...good, clip: badClip }]);
  assert.equal(set.score, Math.min(...set.motions.map(m => m.score!)), '전체 점수는 가장 낮은 동작 점수다');
});
