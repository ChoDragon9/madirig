// 검수 도구가 코드에서 읽는 것: 테스트 이름, 건너뛴 테스트, 기준값, 실행되는 줄. 타입스크립트의 읽개를 써서 글 안의 비슷한 글자에 속지 않는다.
import ts from 'typescript';

const parse = (text: string): ts.SourceFile => ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
const lineOf = (f: ts.SourceFile, pos: number): number => f.getLineAndCharacterOfPosition(pos).line + 1;
function walk(n: ts.Node, see: (n: ts.Node) => boolean | void): void { if (see(n) !== false) ts.forEachChild(n, c => walk(c, see)); }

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
const SOURCED = /출처|근거|임시|잠정|기준표|source|basis|https?:/, KEY = /(?:\bsource|\bbasis|출처|근거)['"]?\s*:/;

/** 줄 번호(1부터)마다 그 줄의 주석 글. */
function comments(f: ts.SourceFile): Map<number, string> {
  const text = f.text, got = new Map<number, string>(), seen = new Set<number>();
  for (const n of [...leaves(f), f.endOfFileToken]) for (const r of [...ts.getLeadingCommentRanges(text, n.pos) ?? [], ...ts.getTrailingCommentRanges(text, n.end) ?? []]) {
    if (seen.has(r.pos)) continue; seen.add(r.pos);
    text.slice(r.pos, r.end).split('\n').forEach((part, i) => { const l = lineOf(f, r.pos) + i; got.set(l, `${got.get(l) ?? ''} ${part}`); });
  }
  return got;
}

export interface Limit { value: number; text: string; line: number; sourced: boolean }
/** 기준값으로 보이는 수: 견주는 수(x < 0.62)와, 파일 바깥쪽의 대문자 상수와 표 안의 수. 가까운 주석이나 같은 묶음에 출처나 임시라는 말이 있는지도 본다. */
export function readLimits(text: string): Limit[] {
  const f = parse(text), notes = comments(f), got: Limit[] = [];
  walk(f, n => {
    if (!ts.isNumericLiteral(n) || PLAIN.has(Number(n.text))) return;
    let top: ts.Node = n; while (ts.isPrefixUnaryExpression(top.parent)) top = top.parent;
    const p = top.parent;
    const compared = ts.isBinaryExpression(p) && COMPARE.has(p.operatorToken.kind) && !(ts.isForStatement(p.parent) && p.parent.condition === p);
    let owner: ts.Node = p; while (ts.isPropertyAssignment(owner) || ts.isObjectLiteralExpression(owner) || ts.isAsExpression(owner) || ts.isSatisfiesExpression(owner)) owner = owner.parent;
    const constant = ts.isVariableDeclaration(owner) && ts.isIdentifier(owner.name) && /^[A-Z][A-Z0-9_]+$/.test(owner.name.text) ? owner.name.text : null;
    if (!compared && !constant) return;
    const line = lineOf(f, n.getStart()), group = ts.isPropertyAssignment(p) ? p.parent.getText() : p.getText();
    const g = ts.isPropertyAssignment(p) ? p.parent : p, near = Array.from({ length: lineOf(f, g.getEnd()) - lineOf(f, g.getStart()) + 1 }, (_, i) => lineOf(f, g.getStart()) + i);
    const said = [line - 3, line - 2, line - 1, line, line + 1, ...near].map(l => notes.get(l) ?? '').join('\n');
    got.push({ value: Number(n.text), text: constant ? `${constant}: ${p.getText()}` : p.getText(), line, sourced: SOURCED.test(said) || KEY.test(group) });
  });
  return got;
}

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

const HANGUL = /[가-힣]/;
/** 한글이 든 글(따옴표와 `로 적은 것)이 있는 줄. 안내 글을 바꾼 곳을 찾는 데 쓴다. */
export function korean(text: string): Set<number> {
  const f = parse(text), lines = text.split('\n'), got = new Set<number>();
  walk(f, n => {
    if (!(ts.isStringLiteralLike(n) || n.kind === ts.SyntaxKind.TemplateHead || n.kind === ts.SyntaxKind.TemplateMiddle || n.kind === ts.SyntaxKind.TemplateTail) || !HANGUL.test(n.getText(f))) return;
    for (let l = lineOf(f, n.getStart(f)); l <= lineOf(f, n.getEnd()); l++) if (HANGUL.test(lines[l - 1])) got.add(l);
  });
  return got;
}

/** 이 파일이 부르는 저장소 안의 파일들 (import에 적힌 그대로). */
export const imports = (text: string): string[] => ts.preProcessFile(text).importedFiles.map(i => i.fileName).filter(n => n.startsWith('.'));
