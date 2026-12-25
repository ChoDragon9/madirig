// 동작을 입힌 결과를 사람이 읽는 글로.
import { RigClip } from '../player/clip.js';
import { RigWeapon } from '../player/rig.js';
import { ExtrasNote } from '../motion/extras.js';
import { MOTION_LIMITS, MOTION_MEASURES, MotionCheckKey, MotionLimit, MotionReport } from '../motion/check.js';

export interface AnimateSummary {
  tool: string; version: string; name: string; style: string; main: string; guessed: string[];
  rig: { file: string; candidate?: number; score?: number; pass: boolean };
  notes: ExtrasNote[]; weapons: RigWeapon[]; springs: string[]; faces: string[];
  files: Record<'character' | 'image' | 'player' | 'script' | 'demo' | 'setup', string>;
  size: { atlas: [number, number]; json: number; image: number; player: number };
  clips: RigClip[]; motions: MotionReport[];
}
const kb = (n: number): string => `${Math.round(n / 1024)}KB`;

export function motionReport(s: AnimateSummary): string {
  const bad = s.motions.filter(m => !m.pass), watch = s.motions.filter(m => m.watch.length), L: string[] = [];
  L.push(`# ${s.name}에 동작 입힌 결과`, '');
  L.push(bad.length ? `동작 ${s.motions.length}개 중 ${bad.length}개가 출처 있는 기준에서 걸렸어요: ${bad.map(m => m.title ?? m.name).join(', ')}.` : `동작 ${s.motions.length}개 가운데 출처 있는 기준에 걸린 것은 없어요.`);
  L.push('', '**이 결과만 보고 동작이 자연스럽다고 여기면 안 돼요.** 합격을 가르는 기준은 손목 꺾임과 발이 밀린 거리 둘뿐이고, 손목은 입힐 때 이미 30도 안으로 줄이므로 여기서는 걸리지 않아요. 뒤집힌 몸, 거꾸로 걷기, 엉뚱한 자세 같은 것은 재지 않으니 `strips.webp`와 `motions.webp`를 눈으로 꼭 봐 주세요.');
  if (watch.length) L.push('', `임시 기준을 넘은 동작이 ${watch.length}개 있어요: ${watch.map(m => m.title ?? m.name).join(', ')}. 임시 기준은 근거를 아직 찾지 못한 값이라, 미리보기를 눈으로 보고 정해 주세요.`);
  if (!s.rig.pass) L.push('', `리그 자체가 합격선 아래예요 (${s.rig.score?.toFixed(1) ?? '?'}점). 이음매는 리깅 보고서를 먼저 봐 주세요.`);
  L.push('', '## 확인할 것', '');
  L.push(`- **움직임:** \`demo.html\`을 더블클릭해 브라우저에서 열거나 \`motions.webp\`를 봐요.`);
  L.push(`- **무기와 흔들리는 곳:** \`setup.webp\`에서 쥔 자리(노란 점), 무기 끝(빨간 점), 흔들리는 뼈(하늘색 선)가 맞는지 봐요. 틀리면 \`setup.json\`을 고쳐 \`--setup\`으로 다시 돌려요.`);
  if (s.guessed.length) L.push(`- **어림한 것:** ${s.guessed.map(g => (g === 'style' ? `동작 묶음(${s.style})` : g)).join(', ')}. 맞는지 확인해 주세요.`);
  for (const n of s.notes) L.push(`- ${n.message}`);
  L.push('', '## 게임에서 쓰는 법', '', `\`game/\` 폴더를 게임에 복사해요. 재생기 ${kb(s.size.player)}, 동작과 리그 ${kb(s.size.json)}, 그림 ${kb(s.size.image)} (${s.size.atlas.join('x')})이에요.`, '');
  L.push('```js', "import { createStage, load } from './game/madirig-player.mjs';", "const stage = createStage(document.querySelector('canvas'));", `const hero = stage.add(await load('./game/${s.name}.json'));`, 'hero.x = 200; hero.y = 400; hero.height = 300;   // 발의 자리와 키 (화면 px)', "hero.onEvent = (name) => { if (name === 'hit') { /* 때리는 순간 */ } };", `hero.play('${s.clips.find(c => c.loop)?.name ?? s.clips[0].name}');`, 'stage.start();', '```', '');
  const hit = s.clips.find(c => !c.loop && c.events?.some(e => e.name === 'hit'));
  const rest = s.clips.find(c => c.name === 'idle') ?? s.clips.find(c => c.loop);
  if (hit) L.push(`공격은 \`hero.play('${hit.name}'${rest ? `, { then: '${rest.name}' }` : ''})\`로 불러요.`, '');
  const go = s.clips.filter(c => c.path); if (go.length) L.push(`${go.map(c => c.title ?? c.name).join(', ')}은 앞으로 나아가는 동작이에요. \`hero.rootMotion = true\`로 두면 재생기가 x를 옮기고, 게임이 직접 옮기려면 \`hero.speed\`만큼 옮겨요.`, '');
  L.push('## 동작', '', '| 동작 | 이름 | 길이 | 알림 | 결과 |', '| :--- | :--- | ---: | :--- | :--- |');
  for (const m of s.motions) {
    const c = s.clips.find(q => q.name === m.name)!, ev = (c.events ?? []).map(e => `${e.name} ${(e.f / c.fps).toFixed(2)}초`).join(', ');
    const over = m.checks.filter(q => !q.pass).map(q => `${q.label}${q.provisional ? '(임시)' : ''}${q.where ? ` ${q.where}` : ''}`).join(', ');
    L.push(`| ${c.title ?? c.name} | \`${c.name}\` | ${(c.frames / c.fps).toFixed(2)}초${c.loop ? ', 반복' : ''} | ${ev || '없음'} | ${m.pass ? (over ? `볼 것: ${over}` : '걸린 것 없음') : `불합격: ${over}`} |`);
  }
  L.push('', '## 검사한 값', '', '항목마다 모든 동작에서 가장 나쁜 값이에요.', '', '| 항목 | 가장 나쁜 값 | 동작 |', '| :--- | :--- | :--- |');
  for (const key of ['wrist', 'grip', 'cut', 'slide', 'skate', 'floor', 'face', 'fold', 'jump', 'snap', 'knee', 'windup'] as MotionCheckKey[]) {
    const all = s.motions.flatMap(m => m.checks.filter(c => c.key === key && !(c.info && key === 'slide')).map(c => ({ m, c }))); if (!all.length) continue;
    const low = key === 'knee' || key === 'windup', w = all.reduce((a, b) => ((a.c.pass !== b.c.pass ? !b.c.pass : low ? b.c.value < a.c.value : b.c.value > a.c.value) ? b : a));
    L.push(`| ${w.c.label} | ${w.c.text} | ${w.m.title ?? w.m.name} |`);
  }
  const skipped = s.motions.filter(m => m.checks.some(c => c.key === 'slide' && c.info));
  if (skipped.length) L.push('', `발 미끄러짐을 재지 못한 동작: ${skipped.map(m => m.title ?? m.name).join(', ')}. 발이 바닥에 닿지 않거나 몸이 눕는 동작이에요.`);
  L.push('', '## 기준의 출처', '');
  for (const l of Object.values(MOTION_LIMITS) as MotionLimit[]) L.push(`- **${l.about}** ${l.value}${l.unit}. ${l.source ?? `임시 기준이라 합격을 가르지 않아요. ${l.basis ?? '출처를 찾지 못했어요.'}`}`);
  L.push('', '재는 방법을 정하는 값:', '');
  for (const l of Object.values(MOTION_MEASURES) as MotionLimit[]) L.push(`- **${l.about}** ${l.value}${l.unit}. ${l.source ?? '출처를 찾지 못해 우리가 정한 값이에요.'}`);
  L.push('', '재지 않는 것: 자세가 그 동작답게 보이는지, 움직이는 동안의 무게중심, 팔과 다리의 엇갈림, 디딘 발이 떠 있는지, 자세에 따라 달라지는 관절 한계.', '');
  return L.join('\n');
}
