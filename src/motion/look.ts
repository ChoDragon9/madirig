// 경고와 묻기는 그림을 보고 답해야 합격이다. 동작마다 질문 하나로 묶고, 답이 어느 결과에 대한 것인지 지문으로 묶는다. 파일 입출력 없음.
import { createHash } from 'node:crypto';
import { RigClip } from '../player/clip.js';
import { MotionReport, openLines, SetReport } from './check.js';
import { CheckLine, GRADE_NAMES } from './rules.js';
import type { Verdict } from '../core/verdict.js';

export interface Look { /** answers.json의 checks에 쓰는 이름. 동작이나 그림이 바뀌면 이름도 바뀌어 옛 답이 쓰이지 않는다. */ id: string; motion: string | null; title: string; ask: string; lines: string[] }
export const lineText = (c: CheckLine): string => `${c.id} ${c.label} [${GRADE_NAMES[c.grade]}]: ${c.text}${c.where ? ` (${c.where})` : ''}`;

/** 재야 하는데 재지 못한 줄. 합격으로 치지 않고 눈으로 봐 달라고 한다. 볼 것이 없어서 재지 않은 줄("재지 않음")은 묻지 않는다. */
export const unmeasured = (c: CheckLine): boolean => c.skipped === true && /^재지 못함/.test(c.text);
/** 보고 답할 것들. seal은 리그와 파츠 그림의 지문. */
export function looksOf(set: SetReport, clips: RigClip[], seal: string): Look[] {
  const mark = (x: unknown): string => createHash('sha256').update(seal).update(JSON.stringify(x)).digest('hex').slice(0, 8), open = (m: { checks: CheckLine[] }): CheckLine[] => [...openLines(m.checks).filter(c => c.grade !== 'error' && c.grade !== 'info'), ...m.checks.filter(unmeasured)];
  const out: Look[] = set.motions.filter(m => open(m).length).map((m: MotionReport) => { const c = clips.find(q => q.name === m.name)!, l = open(m); return { id: `motion_${m.name}_${mark([c, l.map(q => q.id)])}`, motion: m.name, title: m.title ?? m.name, ask: `${m.title ?? m.name} 동작이 괜찮아 보이나요? overlaps.webp, strips.webp, motions.webp에서 이 동작을 보고, 아래에 적힌 곳을 하나씩 확인해 주세요.`, lines: l.map(lineText) }; });
  // 왼쪽 보기는 내보낸 파일이 아니라 게임에서 뒤집는 것에 대한 질문이라 따로 묻는다.
  const all = open({ checks: set.whole }), left = all.filter(q => q.id === '차7'), w = all.filter(q => q.id !== '차7');
  if (left.length) out.push({ id: `motion_flip_${mark(left.map(q => [q.id, q.text]))}`, motion: null, title: '왼쪽 보기', ask: '왼쪽을 볼 때 그림을 뒤집어도 괜찮나요? demo.html의 "왼쪽 보기" 단추로 무기를 든 손, 글자, 한쪽에만 있는 흉터나 장식을 봐 주세요.', lines: left.map(lineText) });
  if (w.length) out.push({ id: `motion_file_${mark(w.map(q => [q.id, q.text]))}`, motion: null, title: '내보낸 파일', ask: '내보낸 그림이 원래 파츠 그림과 같아 보이나요? demo.html이나 motions.webp를 봐 주세요.', lines: w.map(lineText) });
  return out;
}

export interface Judged { verdict: Verdict; /** 아직 답하지 않은 것. */ open: Look[]; /** 문제가 있다고 답한 것. */ problems: Look[] }
/** 답을 넣어 판정한다. 오류는 답으로 넘길 수 없다. */
export function judge(set: SetReport, looks: Look[], answers: Record<string, unknown> = {}): Judged {
  const said = (l: Look): string => String(answers[l.id] ?? ''), problems = looks.filter(l => said(l) === 'problem'), open = looks.filter(l => said(l) !== 'ok' && said(l) !== 'problem');
  return { verdict: set.result === 'fail' || problems.length ? 'fail' : open.length ? 'review' : 'pass', open, problems };
}
