// madirig quad: 네발 동물(옆모습) 동작을 적은 파일을 검사한다. 리깅은 하지 않는다.
import { readFile } from 'node:fs/promises';
import { LOOK_OPTIONS, judge, lookId } from '../core/verdict.js';
import { QuadMotion, validateQuad } from '../quad/format.js';
import { QUAD_IDS, QUAD_RULES, QuadRuleId } from '../quad/rules.js';
import { checkQuad } from '../quad/check.js';
import { out, EXIT } from './main.js';

async function readJson(path: string, what: string): Promise<unknown> {
  let text: string; try { text = await readFile(path, 'utf8'); } catch { throw new Error(`${what}을 읽지 못했어요: ${path}`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${what}이 올바른 JSON이 아니에요: ${path} (${(e as Error).message})`); }
}

export async function cmdQuad(path: string | undefined, answersPath?: string): Promise<number> {
  if (!path) { out({ status: 'error', error: '네발 동작 파일을 주세요. 예: madirig quad dog_walk.json (형식은 docs/QUAD.md)' }); return EXIT.ERROR; }
  const raw = await readJson(path, '네발 동작 파일'), problems = validateQuad(raw);
  if (problems.length) { out({ status: 'error', error: `네발 동작 파일이 형식에 맞지 않아요 (${problems.length}곳). 형식은 docs/QUAD.md에 있어요.`, file: path, problems }); return EXIT.ERROR; }
  const answers = answersPath ? ((await readJson(answersPath, '답 파일')) as { checks?: Record<string, string> } | null)?.checks ?? {} : {};
  const m = raw as QuadMotion, { lines, contacts } = checkQuad(m), j = judge(lines, answers, QUAD_IDS);
  const status = { pass: 'ok', review: 'review', unjudged: 'unjudged', fail: 'below' }[j.verdict];
  out({
    status, verdict: j.verdict, file: path, name: m.name, species: m.species, gait: m.gait, contacts,
    checks: lines.map(l => ({ ...l, source: QUAD_RULES[l.id as QuadRuleId].source })),
    look: j.open.map(l => ({ id: lookId(l), check: l.id, where: l.where ?? '', text: l.text, options: LOOK_OPTIONS })),
    note: '파일에 적힌 자리만 보고 한 검사예요. madirig는 아직 네발 동물을 리깅하지 못하고, 파츠 그림과 이음매는 보지 않았어요.',
  });
  return { pass: EXIT.OK, review: EXIT.REVIEW, unjudged: EXIT.UNJUDGED, fail: EXIT.BELOW }[j.verdict];
}
