// 안내 글에서 기계가 가릴 수 있는 것: 빈 글, 덜 쓴 글, 설명 없는 문제 코드, 없는 옵션을 가리키는 안내, 고치는 법이 없는 오류.
// 뜻이 통하는지는 보지 못한다. 그것은 바뀐 글만 모아 AI에게 보인다.
import ts from 'typescript';
import { lineOf, parse, walk } from './code.js';

/** error는 멈출 때 보이는 글, doc은 문제 코드의 설명(problems.ts), text는 그 밖의 한글 글. text의 값이 들어가는 자리는 `${…}`로 적는다. */
export interface Message { kind: 'error' | 'doc' | 'text'; name: string; text: string; start: number; end: number; /** 글 말고 다른 값도 섞였는가 (그 값이 무슨 말을 하는지는 모른다). */ mixed: boolean; plain: boolean }

const HANGUL = /[가-힣]/, HOLE = '${…}';
const isText = (n: ts.Node): boolean => ts.isStringLiteralLike(n) || ts.isTemplateExpression(n);

/** 식이 낼 수 있는 글들. 갈래(?:)마다 하나씩이고, 더하기로 이은 것은 하나다. */
function says(e: ts.Expression): Array<{ text: string; mixed: boolean; plain: boolean }> {
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) return says(e.expression);
  if (ts.isStringLiteralLike(e)) return [{ text: e.text, mixed: false, plain: !ts.isNoSubstitutionTemplateLiteral(e) }];
  if (ts.isTemplateExpression(e)) return [{ text: e.head.text + e.templateSpans.map(s => HOLE + s.literal.text).join(''), mixed: true, plain: false }];
  if (ts.isConditionalExpression(e)) return [...says(e.whenTrue), ...says(e.whenFalse)];
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) { const r = says(e.right); return says(e.left).flatMap(a => r.map(b => ({ text: a.text + b.text, mixed: a.mixed || b.mixed, plain: a.plain && b.plain }))); }
  return [{ text: HOLE, mixed: true, plain: false }];
}
const keyOf = (p: ts.Node): string => ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : '';

export function readMessages(code: string): Message[] {
  const f = parse(code), got: Message[] = [];
  const put = (kind: Message['kind'], name: string, e: ts.Expression | undefined, at: ts.Node): void => { for (const s of e ? says(e) : [{ text: '', mixed: false, plain: true }]) got.push({ kind, name, ...s, start: lineOf(f, at.getStart(f)), end: lineOf(f, at.getEnd()) }); };
  walk(f, n => {
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && /^\w*Error$/.test(n.expression.text)) { put('error', n.expression.text, n.arguments?.[0], n); return false; }
    if (ts.isPropertyAssignment(n)) {
      const key = keyOf(n), obj = n.parent;
      // 오류가 없다는 뜻으로 비워 둔 error는 안내가 아니다. 비면 안 되는 것은 status가 'error'인 줄이다.
      const status = obj.properties.find(p => keyOf(p) === 'status') as ts.PropertyAssignment | undefined, empty = ts.isStringLiteralLike(n.initializer) && !n.initializer.text;
      if (key === 'error' && status && (!empty || (ts.isStringLiteralLike(status.initializer) && status.initializer.text === 'error'))) { put('error', 'error', n.initializer, n); return false; }
      // PROBLEMS = { CODE: { title, meaning, fix } }
      const table = obj.parent && ts.isPropertyAssignment(obj.parent) && ts.isObjectLiteralExpression(obj.parent.parent) ? obj.parent.parent.parent : undefined;
      if (['title', 'meaning', 'fix'].includes(key) && table && ts.isVariableDeclaration(table) && table.name.getText(f) === 'PROBLEMS') { put('doc', `${keyOf(obj.parent)}.${key}`, n.initializer, n); return false; }
    }
    if (isText(n) && HANGUL.test(n.getText(f))) { put('text', '', n as ts.Expression, n); return false; }
  });
  return got;
}

/** 이 코드가 내는 문제 코드 (`code: 'NAME'`, `code: a ? 'X' : 'Y'`)와 있는 줄. told는 그 자리에 안내 글(message)이 함께 있는가. */
export function usedCodes(code: string): Array<{ code: string; line: number; told: boolean }> {
  const f = parse(code), got: Array<{ code: string; line: number; told: boolean }> = [];
  walk(f, n => { if (keyOf(n) === 'code') for (const s of says((n as ts.PropertyAssignment).initializer)) if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(s.text)) got.push({ code: s.text, line: lineOf(f, n.getStart(f)), told: (n.parent as ts.ObjectLiteralExpression).properties.some(p => keyOf(p) === 'message') }); });
  return got;
}

/** 다 쓰지 않은 글: 글 앞이나 쌍점 앞의 표시. 할 일을 뜻하는 낱말(todo 목록)이 든 온전한 글은 지나간다. */
const UNDONE = /^\s*(?:TODO|FIXME|TBD|XXX|CHANGEME|\?{3})(?![\w가-힣])|\b(?:TODO|FIXME|XXX):|lorem ipsum|\[object Object\]/;
/** 무엇을 하라거나 무엇을 받는지 말하는 글. Google의 오류 글 안내: 무엇이 잘못됐는지와 어떻게 고치는지에 답한다. 말의 꼴로 어림하는 것이라 알림에만 쓴다. */
const FIX = /세요|(?:야|면) (?:해요|돼요)|만 [^.]*(?:요|다)[.)]|(?:있는|쓸 수 있는|없는) [^.:]*:|예:|\bmadirig |npm |--[a-z]/;
/** 저장소의 문서가 이제 쓰지 않는다고 정한 말. 하나를 더할 때는 그렇게 정한 곳을 옆에 적는다. */
const BANNED: Array<[RegExp, string]> = [
  // docs/SKILL.md, docs/PROGRESS.md: "예전의 hand_<번호>_by: "human"은 이제 쓰지 않아요" (답 파일은 비서가 써서 사람의 확인이 될 수 없다).
  [/_by["'`]?\s*[:=]\s*["'`]?human/, '답 파일의 hand_<번호>_by: "human"은 이제 쓰지 않아요. --human-hand로 안내하세요.'],
];
export interface Fault { block: boolean; check: string; text: string }

/** 글 하나에서 찾은 잘못. inside는 도구 안쪽의 글(개발할 때만 보인다)이라 고치는 법과 우리말을 따지지 않는다. */
export function faults(m: Message, inside = false): Fault[] {
  const got: Fault[] = [], quote = `"${brief(m.text, 80)}"`, stop = m.kind !== 'text';
  if (stop && !m.text.trim()) got.push({ block: true, check: '빈 안내', text: `${m.kind === 'doc' ? m.name : m.name === 'error' ? 'error' : `new ${m.name}()`}의 글이 비어 있어요. 무엇이 잘못됐고 어떻게 고치는지 적으세요.` });
  const undone = stop || HANGUL.test(m.text) ? UNDONE.exec(m.text) : null;
  if (undone) got.push({ block: true, check: '덜 쓴 안내', text: `${undone[0]}이 남아 있어요: ${quote}` });
  if (m.plain && /\$\{[^}]*\}/.test(m.text)) got.push({ block: true, check: '덜 쓴 안내', text: `따옴표로 적어 값이 들어가지 않고 \${…}가 그대로 보여요: ${quote}. \`로 바꾸세요.` });
  if (!inside) for (const [at, say] of BANNED) if (at.test(m.text)) got.push({ block: true, check: '쓰지 않기로 한 말', text: `${say} ${quote}` });
  if (inside || !stop || !m.text.trim()) return got;
  const own = m.text.replaceAll(HOLE, ' ');
  if (!HANGUL.test(own) && (own.match(/[A-Za-z]{2,}/g) ?? []).length >= 2) got.push({ block: false, check: '우리말이 아닌 안내', text: quote });
  // 값을 함께 보이는 글("폴더가 없어요: a/b")은 무엇을 고칠지 그 값이 말해 준다.
  else if (m.kind === 'error' && !m.mixed && !FIX.test(m.text)) got.push({ block: false, check: '고치는 법이 없는 오류', text: `${quote}. 어떻게 하면 되는지 한마디 더하세요.` });
  return got;
}
export const brief = (text: string, max: number): string => { const t = text.replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max)}…` : t; };

/** 안내가 가리키는 명령 옵션과 npm 스크립트. 웹 쪽의 CSS 변수(--ink: …, var(--ink))는 뺀다. */
export function pointsAt(m: Message): string[] {
  if (!HANGUL.test(m.text)) return [];
  return [...[...m.text.matchAll(/(?<![\w-]|var\()--([a-z][a-z-]*[a-z])(?![\w-]*\s*:)/g)].map(x => `--${x[1]}`), ...[...m.text.matchAll(/npm run ([a-z][\w:-]*)/g)].map(x => `npm run ${x[1]}`)];
}
