// 동작을 입힌 결과를 사람이 읽는 글로.
import { Verdict, VERDICT_KO } from '../core/verdict.js';
import { RigClip } from '../player/clip.js';
import { RigWeapon } from '../player/rig.js';
import { ExtrasNote } from '../motion/extras.js';
import { MotionReport, openLines } from '../motion/check.js';
import { lineText, Look, unmeasured } from '../motion/look.js';
import { CheckLine, GRADE_NAMES, MOTION_LIMITS, MOTION_MEASURES, MOTION_RULES, MotionLimit, RULE_IDS } from '../motion/rules.js';

export interface AnimateSummary {
  tool: string; version: string; name: string; style: string; main: string; guessed: string[];
  rig: { file: string; candidate?: number; score?: number; pass: boolean; verdict: Verdict };
  notes: ExtrasNote[]; weapons: RigWeapon[]; springs: string[]; faces: string[];
  files: Record<'character' | 'image' | 'player' | 'script' | 'demo' | 'setup', string>;
  size: { atlas: [number, number]; json: number; image: number; player: number };
  clips: RigClip[]; motions: MotionReport[]; whole: CheckLine[];
  /** 전체 동작 점수 0~100: 가장 낮은 클립 점수. 잰 검사가 없으면 null. */ motionScore: number | null;
  verdict: Verdict; /** 아직 보고 답하지 않은 것과, 보고 문제가 있다고 답한 것. */ looks: Look[]; problems: Look[];
}
const kb = (n: number): string => `${Math.round(n / 1024)}KB`;

export function motionReport(s: AnimateSummary): string {
  const bad = s.motions.filter(m => m.result === 'fail'), wrong = openLines(s.whole).filter(c => c.grade === 'error'), L: string[] = [], names = (v: Array<{ title?: string | null; name?: string; motion?: string | null }>): string => v.map(m => m.title ?? m.name ?? m.motion).join(', ');
  L.push(`# ${s.name}에 동작 입힌 결과`, '');
  L.push(s.verdict === 'fail' ? `**불합격이에요.** ${[bad.length ? `동작 ${s.motions.length}개 중 ${bad.length}개에 오류가 있어요: ${names(bad)}.` : '', wrong.length ? `내보낸 파일에 오류가 있어요.` : '', s.problems.length ? `그림을 보고 문제가 있다고 답한 동작이 있어요: ${names(s.problems)}.` : ''].filter(Boolean).join(' ')}`
    : s.verdict === 'review' ? `**아직 합격이 아니에요.** 오류는 없지만, 그림을 보고 답해야 하는 동작이 ${s.looks.length}개 남았어요: ${names(s.looks)}.` : `**합격이에요.** 동작 ${s.motions.length}개에 오류가 없고, 경고와 묻기는 모두 그림을 보고 괜찮다고 답했어요.`);
  L.push('', `동작 점수는 **${s.motionScore === null ? '재지 못함' : `${s.motionScore.toFixed(1)}점`}**이에요 (가장 낮은 동작의 점수). 오류 -12, 경고 -4, 묻기 -2로 깎고, 알림과 재지 못한 것은 깎지 않아요. 같은 검사가 여러 줄이어도 한 번만 깎아요.`);
  L.push('', '검사하지 않는 것: 그 동작답게 자연스러운지, 표정이 그 마음으로 읽히는지, 천과 머리카락이 흔들리는 세기, 맞는 순간과 반응의 박자, 몸을 돌리는 동작이 옆모습에서 맞는지. 숫자로 재지 못하는 것이라 눈으로 봐야 해요.');
  if (!s.rig.pass) L.push('', `리그의 판정은 합격이 아니라 **${VERDICT_KO[s.rig.verdict]}**이에요 (${s.rig.score?.toFixed(1) ?? '?'}점). ${s.rig.verdict === 'review' ? '리깅 보고서에서 보고 답할 것에 먼저 답해 주세요.' : '리깅 보고서를 먼저 봐 주세요.'}`);
  for (const [title, list] of [['고쳐야 할 것', [...bad.flatMap(m => openLines(m.checks).filter(c => c.grade === 'error').map(c => `**${m.title ?? m.name}:** ${lineText(c)}`)), ...wrong.map(c => `**내보낸 파일:** ${lineText(c)}`)]], ['그림을 보고 답할 것', s.looks.map(l => `**${l.title}** (\`${l.id}\`): ${l.lines.join(' / ')}`)]] as Array<[string, string[]]>) if (list.length) L.push('', `## ${title}`, '', ...list.map(t => `- ${t}`));
  if (s.looks.length) L.push('', '`overlaps.webp`(팔과 무기가 몸과 가장 많이 겹치는 순간), `strips.webp`, `motions.webp`를 보고 `answers.template.json`의 값을 `ok`, `problem`, `unsure` 중 하나로 고친 뒤 `--answers`로 넘겨 다시 실행해요. 동작이나 그림이 바뀌면 다시 물어요.');
  const okd = s.motions.flatMap(m => m.checks.filter(c => c.allowed !== undefined).map(c => `**${m.title ?? m.name}:** ${lineText(c)}. 까닭: ${c.allowed}`));
  L.push('', '## 일부러 한 것으로 보고 봐준 것', '', ...(okd.length ? okd.map(t => `- ${t}`) : ['없어요.']), '', '동작 파일의 `allow`에 까닭과 함께 적힌 것만 봐줘요. 적힌 까닭이 맞는지 확인해 주세요.');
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
  L.push('## 동작', '', '| 동작 | 이름 | 길이 | 알림 | 점수 | 결과 |', '| :--- | :--- | ---: | :--- | ---: | :--- |');
  for (const m of s.motions) {
    const c = s.clips.find(q => q.name === m.name)!, ev = (c.events ?? []).map(e => `${e.name} ${(e.f / c.fps).toFixed(2)}초`).join(', '), open = openLines(m.checks).filter(q => q.grade !== 'info'), look = s.looks.some(l => l.motion === m.name), no = s.problems.some(l => l.motion === m.name);
    L.push(`| ${c.title ?? c.name} | \`${c.name}\` | ${(c.frames / c.fps).toFixed(2)}초${c.loop ? ', 반복' : ''} | ${ev || '없음'} | ${m.score === null ? '재지 못함' : m.score.toFixed(1)}${m.unmeasured ? ` (재지 못함 ${m.unmeasured}건)` : ''} | ${m.result === 'fail' ? '불합격' : no ? '보고 문제가 있다고 답함' : look ? '확인 필요' : '합격'}${open.length ? `: ${open.map(q => q.label).join(', ')}` : ''} |`);
  }
  L.push('', '## 검사한 값', '', '검사마다 모든 동작에서 가장 나쁜 줄이에요. 번호는 기준표의 번호예요.', '', '| 검사 | 판정 | 가장 나쁜 값 | 동작 | 벗어난 동작 |', '| :--- | :--- | :--- | :--- | ---: |');
  const rank = (c: CheckLine): number => (c.skipped ? -1 : c.pass ? 0 : c.allowed !== undefined ? 1 : { info: 1, ask: 2, warn: 3, error: 4 }[c.grade]);
  for (const id of RULE_IDS) {
    const all = [...s.motions.flatMap(m => m.checks.filter(c => c.id === id).map(c => ({ m: m.title ?? m.name, c }))), ...s.whole.filter(c => c.id === id).map(c => ({ m: '전체', c }))]; if (!all.length) continue;
    const w = all.reduce((a, b) => (rank(b.c) > rank(a.c) || (rank(b.c) === rank(a.c) && b.c.value > a.c.value) ? b : a));
    L.push(`| ${id} ${w.c.label} | ${GRADE_NAMES[MOTION_RULES[id].grade]} | ${w.c.text.replace(/\|/g, '/')} | ${w.m} | ${all.filter(q => !q.c.pass && q.c.allowed === undefined).length} |`);
  }
  const skipped = s.motions.flatMap(m => m.checks.filter(unmeasured).map(c => `${m.title ?? m.name}: ${c.id} ${c.text}`));
  if (skipped.length) L.push('', '재지 못한 것:', '', ...skipped.map(t => `- ${t}`));
  L.push('', '## 기준의 출처', '');
  for (const l of Object.values(MOTION_LIMITS) as MotionLimit[]) L.push(`- **${l.rule} ${l.about}** ${+l.value.toFixed(6)}${l.unit}. ${l.source ?? `임시 기준이라 불합격을 내지 않아요. ${l.basis ?? '출처를 찾지 못했어요.'}`}`);
  L.push('', '재는 방법을 정하는 값:', '');
  for (const l of Object.values(MOTION_MEASURES) as MotionLimit[]) L.push(`- **${l.about}** ${l.value}${l.unit}. ${l.source ?? l.basis ?? '출처를 찾지 못해 우리가 정한 값이에요.'}`);
  L.push('');
  return L.join('\n');
}
