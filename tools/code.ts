// 검수 도구가 코드에서 읽는 것: 테스트 이름, 건너뛴 테스트, 기준값, 실행되는 줄. 타입스크립트의 읽개를 써서 글 안의 비슷한 글자에 속지 않는다.
import ts from 'typescript';

export const parse = (text: string): ts.SourceFile => ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
export const lineOf = (f: ts.SourceFile, pos: number): number => f.getLineAndCharacterOfPosition(pos).line + 1;
export function walk(n: ts.Node, see: (n: ts.Node) => boolean | void): void { if (see(n) !== false) ts.forEachChild(n, c => walk(c, see)); }

/** 가장 작은 조각(낱말)들. 조각의 글은 그대로라, 여러 줄 글 안의 공백이 바뀐 것도 다른 것으로 본다. */
function leaves(f: ts.SourceFile): ts.Node[] {
  const got: ts.Node[] = [], go = (n: ts.Node): void => { const kids = n.getChildren(f); if (kids.length) kids.forEach(go); else got.push(n); };
  go(f); return got;
}

/** 주석, 타입, 줄바꿈을 뺀 코드. 앞뒤가 같으면 동작이 바뀌지 않은 것이다. */
export function behaviour(text: string | null): string {
  if (text === null) return '';
  const out = parse(ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true } }).outputText);
  return leaves(out).map(n => n.getText(out)).join('\0');
}

/** name은 정규식 글이다 (`${}`가 든 이름은 그 자리가 무엇이든 맞는다). 글자로 적힌 곳이 하나도 없는 이름은 null. label은 사람이 읽는 이름. */
export interface TestBlock { label: string; name: string | null; start: number; end: number }
const escape = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
const TEST = ['test', 'it', 'describe', 'suite'], OFF = new Set(['skip', 'only', 'todo']), GAP = '[\\s\\S]*';

/** 이름 자리의 식에서 글자로 적힌 곳만 남긴 정규식. 값이 들어가는 곳은 무엇이든 맞는다. */
function pattern(title: ts.Expression): string | null {
  const parts: Array<string | null> = [], read = (e: ts.Expression): void => {
    if (ts.isStringLiteralLike(e)) parts.push(e.text);
    else if (ts.isTemplateExpression(e)) { parts.push(e.head.text); for (const s of e.templateSpans) parts.push(null, s.literal.text); }
    else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) { read(e.left); read(e.right); }
    else parts.push(null);
  };
  read(title);
  return parts.some(p => p) ? parts.map(p => p === null ? GAP : escape(p)).join('') : null;
}

/** 파일 바깥쪽의 test('이름', ...) 덩이들과, 건너뛰거나 하나만 돌리게 한 곳. */
export function readTests(text: string): { tests: TestBlock[]; off: Array<{ line: number; how: string }> } {
  const f = parse(text), tests: TestBlock[] = [], off: Array<{ line: number; how: string }> = [];
  // node:test에서 가져온 이름은 다른 이름으로 불러도 같은 것으로 본다. 값으로 둔 옵션 객체도 찾아 둔다.
  const names = new Set(TEST), offs = new Set<string>(), objects = new Map<string, ts.ObjectLiteralExpression>();
  walk(f, n => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text === 'node:test') {
      const c = n.importClause; if (c?.name) names.add(c.name.text);
      if (c?.namedBindings && ts.isNamedImports(c.namedBindings)) for (const e of c.namedBindings.elements) { const from = (e.propertyName ?? e.name).text; if (TEST.includes(from)) names.add(e.name.text); if (OFF.has(from)) offs.add(e.name.text); }
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isObjectLiteralExpression(n.initializer)) objects.set(n.name.text, n.initializer);
  });
  const flag = (at: ts.Node, how: string): void => { off.push({ line: lineOf(f, at.getStart()), how }); };
  const options = (o: ts.ObjectLiteralExpression, seen: Set<ts.Node>): void => {
    if (seen.has(o)) return; seen.add(o);
    for (const p of o.properties) {
      if (ts.isSpreadAssignment(p)) { const from = ts.isIdentifier(p.expression) ? objects.get(p.expression.text) : ts.isObjectLiteralExpression(p.expression) ? p.expression : undefined; if (from) options(from, seen); }
      else if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && OFF.has(p.name.text) && !(ts.isPropertyAssignment(p) && p.initializer.kind === ts.SyntaxKind.FalseKeyword)) flag(p, p.name.text);
    }
  };
  const look = (n: ts.Node, inside: boolean): void => {
    const dot = ts.isPropertyAccessExpression(n) ? { base: n.expression, name: n.name.text, at: n.name as ts.Node } : ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) ? { base: n.expression, name: n.argumentExpression.text, at: n.argumentExpression as ts.Node } : null;
    // test.skip은 값으로만 꺼내도, 다른 것의 .skip()은 부를 때 센다 (t.skip, ctx.skip, suite.skip, 다른 이름으로 부른 test).
    if (dot && OFF.has(dot.name) && ((ts.isIdentifier(dot.base) && (names.has(dot.base.text) || dot.base.text === 't')) || (ts.isCallExpression(n.parent) && n.parent.expression === n))) flag(dot.at, `${dot.base.getText()}.${dot.name}`);
    if (ts.isCallExpression(n)) {
      const callee = n.expression, base = ts.isPropertyAccessExpression(callee) ? callee.expression : callee;
      const own = ts.isIdentifier(base) && names.has(base.text);
      if (ts.isIdentifier(callee) && offs.has(callee.text)) flag(callee, callee.text);
      if (own || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'test')) for (const a of n.arguments) {
        const o = ts.isObjectLiteralExpression(a) ? a : ts.isIdentifier(a) ? objects.get(a.text) : undefined; if (o) options(o, new Set());
      }
      const title = n.arguments[0];
      if (own && !inside && title && !ts.isFunctionLike(title) && !ts.isObjectLiteralExpression(title)) {
        const label = ts.isStringLiteralLike(title) ? title.text : title.getText().replace(/^`|`$/g, '');
        tests.push({ label: label.replace(/\r?\n/g, '⏎'), name: pattern(title), start: lineOf(f, n.getStart()), end: lineOf(f, n.getEnd()) });
        inside = true;
      }
    }
    ts.forEachChild(n, c => look(c, inside));
  };
  look(f, false);
  return { tests, off };
}

const COMPARE = new Set([ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken]);
/** 기준값으로 볼 만한 수가 아닌 것: 개수를 세고 차례를 가리키는 수와, 절반 (0..1의 0.5, 투명도의 128). */
const PLAIN = new Set([0, 1, 2, 0.5, 128]);
const PROVISIONAL = /임시|잠정/, SOURCED = /출처|근거|기준표|source|basis|https?:/, KEY = /(?:\bsource|\bbasis|출처|근거)['"]?\s*:/;

/** 반 바퀴와 한 바퀴(각도를 고르게 펴는 데 쓴다), 색의 끝값. 합격선으로 고른 수가 아니다. */
const TURN = new Set([180, 360, 255]);
/** 셈에만 쓰는 상수(반올림, 차례, 기억의 크기)와, 합격선으로 이름 붙인 상수. */
const NOT_LIMIT = /^(?:EPS|RANK|CACHE)/, LIMIT_NAME = /LIMIT|THRESH|TOLER|^MIN_|_MIN$/;
const keyName = (p: ts.Node): string => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) ? p.name.text : '';

/** 줄 번호(1부터)마다 그 줄의 주석 글. */
export function comments(f: ts.SourceFile): Map<number, string> {
  const text = f.text, got = new Map<number, string>(), seen = new Set<number>();
  for (const n of [...leaves(f), f.endOfFileToken]) for (const r of [...ts.getLeadingCommentRanges(text, n.pos) ?? [], ...ts.getTrailingCommentRanges(text, n.end) ?? []]) {
    if (seen.has(r.pos)) continue; seen.add(r.pos);
    text.slice(r.pos, r.end).split('\n').forEach((part, i) => { const l = lineOf(f, r.pos) + i; got.set(l, `${got.get(l) ?? ''} ${part}`); });
  }
  return got;
}

/** source는 가까운 주석이나 같은 묶음에 적힌 것: 출처, 임시라는 말, 없음.
 * text의 앞머리는 수가 있는 곳의 이름이라, 숫자만 빼고 견주면 앞뒤의 같은 자리를 찾는다.
 * judging은 새로 생기면 출처를 따져 물을 만한 합격선인가 (이름, 자리, 크기로 어림). 값이 바뀐 것은 이것과 상관없이 모두 보인다. */
export interface Limit { value: number; text: string; line: number; source: 'cited' | 'provisional' | 'none'; judging: boolean }
/** 문제 코드나 합격 여부를 정하는 코드. */
export const DECIDES = /\b(?:pass|grade|verdict|blocking|provisional)\s*[:,}]|\bcode: ['"`][A-Z]/;
const wraps = (n: ts.Node): boolean => ts.isPropertyAssignment(n) || ts.isObjectLiteralExpression(n) || ts.isArrayLiteralExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isParenthesizedExpression(n) || ts.isPrefixUnaryExpression(n) || (ts.isBinaryExpression(n) && !COMPARE.has(n.operatorToken.kind));
/** 두 수가 모두 각도를 펴는 값이거나 모두 반올림을 봐주는 값이면, 바뀌어도 합격선이 바뀐 것이 아니다. */
export const sameKind = (a: number, b: number): boolean => (TURN.has(Math.abs(a)) && TURN.has(Math.abs(b))) || (Math.abs(a) < 1e-3 && Math.abs(b) < 1e-3 && a !== 0 && b !== 0);
/** 기준값일 수 있는 수: 견주는 수(x < 0.62), 파일 바깥쪽의 대문자 상수와 표 안의 수, 받는 값의 기본값(min = 7). 가까운 주석이나 같은 묶음에 출처나 임시라는 말이 있는지도 본다. */
export function readLimits(text: string): Limit[] {
  const f = parse(text), notes = comments(f), got: Limit[] = [], decides = DECIDES.test(text);
  walk(f, n => {
    if (!ts.isNumericLiteral(n)) return;
    let top: ts.Node = n; while (ts.isPrefixUnaryExpression(top.parent)) top = top.parent;
    const p = top.parent, value = Number(n.text) * (top !== n && top.getText().startsWith('-') ? -1 : 1), size = Math.abs(value);
    const compared = ts.isBinaryExpression(p) && COMPARE.has(p.operatorToken.kind) && !(ts.isForStatement(p.parent) && p.parent.condition === p);
    let owner: ts.Node = p; const keys: string[] = []; while (wraps(owner)) { if (keyName(owner)) keys.unshift(keyName(owner)); owner = owner.parent; }
    const constant = ts.isVariableDeclaration(owner) && ts.isIdentifier(owner.name) && /^[A-Z][A-Z0-9_]+$/.test(owner.name.text) ? owner.name.text : null;
    const given = !compared && ts.isParameter(owner) && owner.initializer ? owner : null;
    if ((!compared && !constant && !given) || (constant && NOT_LIMIT.test(constant))) return;
    // 새로 생겨도 합격선으로 보지 않는 것: 개수를 세는 작은 수, 아주 작거나 큰 수, 각도, 셈 속의 상수와 기본값.
    const plain = PLAIN.has(size) || size < 1e-3 || size >= 1e4 || TURN.has(size) || !!given || (compared && (size <= 4 && Number.isInteger(size) || /\.length$/.test((p.left === top ? p.right : p.left).getText()))) || (!compared && !ts.isPropertyAssignment(p) && !ts.isVariableDeclaration(p));
    const line = lineOf(f, n.getStart()), group = ts.isPropertyAssignment(p) ? p.parent.getText() : p.getText();
    const g = ts.isPropertyAssignment(p) ? p.parent : p, near = Array.from({ length: lineOf(f, g.getEnd()) - lineOf(f, g.getStart()) + 1 }, (_, i) => lineOf(f, g.getStart()) + i);
    const said = [line - 3, line - 2, line - 1, line, line + 1, ...near].map(l => notes.get(l) ?? '').join('\n');
    const where = constant ? [constant, ...keys.slice(0, -1)].join('.') : given ? `${callName(given.parent)}()` : '';
    got.push({ value, text: `${where ? `${where}: ` : ''}${(given ?? p).getText().replace(/\s+/g, ' ')}`, line, source: PROVISIONAL.test(said) ? 'provisional' : SOURCED.test(said) || KEY.test(group) ? 'cited' : 'none', judging: !plain && ((compared && decides) || LIMIT_NAME.test(constant ?? '') || (!compared && keyName(p) === 'value')) });
  });
  return got;
}
const callName = (n: ts.Node): string => (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name ? n.name.getText() : ts.isVariableDeclaration(n.parent) ? n.parent.name.getText() : '';

/** 돌아가는 코드가 있는 줄. 타입, import, 괄호만 있는 줄은 빼서, 지나가지 않았다고 잘못 알리지 않는다. */
export function runnable(text: string): Set<number> {
  const f = parse(text), got = new Set<number>();
  walk(f, n => {
    if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isTypeNode(n)) return false;
    if (!ts.isSourceFile(n) && !ts.isBlock(n) && n.getChildCount() === 0 && n.getWidth() > 0 && n.kind !== ts.SyntaxKind.EndOfFileToken) got.add(lineOf(f, n.getStart()));
    if (ts.isReturnStatement(n) || ts.isBreakOrContinueStatement(n)) got.add(lineOf(f, n.getStart()));
  });
  return got;
}

/** 줄이 든 함수(이름이 있는 것) 가운데 가장 바깥쪽의 이름과 자리. 함수 밖의 줄은 그 선언의 이름. */
export interface Block { name: string; start: number; end: number; /** 돌아가는 문장이 시작하는 줄. 함수의 머리(이름과 받는 값)만 바뀐 것은 새로 도는 코드가 아니다. */ body: number; /** 받는 값의 기본값(min = 7)이 적힌 머리의 줄들. */ defaults: number[]; text: string }
export function blocks(text: string): Block[] {
  const f = parse(text), got: Block[] = [];
  const add = (name: string, n: ts.Node): void => {
    const fn = ts.isVariableDeclaration(n) ? n.initializer : n, first = fn && ts.isFunctionLike(fn) && 'body' in fn && fn.body && ts.isBlock(fn.body as ts.Node) ? (fn.body as ts.Block).statements[0] : undefined;
    const defaults = fn && ts.isFunctionLike(fn) ? fn.parameters.filter(p => p.initializer).map(p => lineOf(f, p.initializer!.getStart(f))) : [];
    got.push({ name, defaults, body: lineOf(f, (first ?? n).getStart(f)), start: lineOf(f, n.getStart(f)), end: lineOf(f, n.getEnd()), text: n.getText(f) });
  };
  for (const s of f.statements) {
    if (ts.isImportDeclaration(s) || ts.isExportDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) continue;
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) add(d.name.getText(f), d);
    else if (ts.isClassDeclaration(s)) for (const m of s.members) add(`${s.name?.text ?? ''}.${m.name?.getText(f) ?? 'constructor'}`, m);
    else add(ts.isFunctionDeclaration(s) && s.name ? s.name.text : `${lineOf(f, s.getStart(f))}번째 줄`, s);
  }
  return got;
}

/** 테스트 이름마다, 그 안에서 확인하는 글(assert…). 확인하는 도우미를 부르는지 모르면(이 파일 밖의 함수) unknown. */
export function readAsserts(text: string): Array<{ label: string; start: number; end: number; asserts: string[]; unknown: boolean }> {
  const f = parse(text), helpers = new Map<string, ts.Node>(), outside = new Set<string>();
  for (const s of f.statements) {
    if (ts.isFunctionDeclaration(s) && s.name) helpers.set(s.name.text, s);
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) helpers.set(d.name.text, d.initializer);
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && /^\.\/helpers\//.test(s.moduleSpecifier.text) && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings)) for (const e of s.importClause.namedBindings.elements) outside.add(e.name.text);
  }
  const look = (n: ts.Node, seen: Set<string>): { asserts: string[]; unknown: boolean } => {
    const asserts: string[] = []; let unknown = false;
    walk(n, c => {
      if (ts.isCallExpression(c) && /^(assert|t\.assert)\b/.test(c.expression.getText(f))) { asserts.push(c.getText(f).replace(/\s+/g, ' ')); return false; }
      if (!ts.isIdentifier(c) || (ts.isPropertyAccessExpression(c.parent) && c.parent.name === c)) return;
      if (outside.has(c.text)) unknown = true;
      const h = helpers.get(c.text); if (h && !seen.has(c.text) && !(c.pos >= h.pos && c.end <= h.end)) { seen.add(c.text); const r = look(h, seen); asserts.push(...r.asserts); unknown ||= r.unknown; }
    });
    return { asserts, unknown };
  };
  const lines: number[] = [0]; for (let i = 0; i < text.length; i++) if (text[i] === '\n') lines.push(i + 1);
  return readTests(text).tests.map(t => {
    const from = lines[t.start - 1], to = lines[t.end] ?? text.length; let node: ts.Node | undefined;
    walk(f, n => { if (!node && ts.isCallExpression(n) && n.getStart(f) >= from && n.end <= to && lineOf(f, n.getStart(f)) === t.start) { node = n; return false; } });
    return { label: t.label, start: t.start, end: t.end, ...(node ? look(node, new Set()) : { asserts: [], unknown: true }) };
  });
}
