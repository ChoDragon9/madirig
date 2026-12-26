// 검수 도구가 코드에서 읽는 것: 테스트 이름, 건너뛴 테스트, 기준값, 실행되는 줄. 타입스크립트의 읽개를 써서 글 안의 비슷한 글자에 속지 않는다.
import ts from 'typescript';

const parse = (text: string): ts.SourceFile => ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
const lineOf = (f: ts.SourceFile, pos: number): number => f.getLineAndCharacterOfPosition(pos).line + 1;
function walk(n: ts.Node, see: (n: ts.Node) => boolean | void): void { if (see(n) !== false) ts.forEachChild(n, c => walk(c, see)); }

/** 주석, 타입, 줄바꿈을 뺀 코드. 앞뒤가 같으면 동작이 바뀌지 않은 것이다. */
export const behaviour = (text: string | null): string => text === null ? '' : ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true } }).outputText.replace(/\s*\n\s*/g, '');

/** name은 정규식 글이다 (`${}`가 든 이름은 그 자리가 무엇이든 맞는다). label은 사람이 읽는 이름. */
export interface TestBlock { label: string; name: string; start: number; end: number }
const escape = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
const TEST = new Set(['test', 'it', 'describe']), OFF = new Set(['skip', 'only', 'todo']);

/** 파일 바깥쪽의 test('이름', ...) 덩이들과, 건너뛰거나 하나만 돌리게 한 곳. */
export function readTests(text: string): { tests: TestBlock[]; off: Array<{ line: number; how: string }> } {
  const f = parse(text), tests: TestBlock[] = [], off: Array<{ line: number; how: string }> = [];
  const look = (n: ts.Node, inside: boolean): void => {
    if (ts.isCallExpression(n)) {
      const callee = n.expression, dotted = ts.isPropertyAccessExpression(callee) ? callee : null, base = dotted ? dotted.expression : callee;
      const own = ts.isIdentifier(base) && TEST.has(base.text);
      if (dotted && OFF.has(dotted.name.text) && ts.isIdentifier(base) && (own || base.text === 't')) off.push({ line: lineOf(f, dotted.name.getStart()), how: `${base.text}.${dotted.name.text}` });
      if (own || (dotted && dotted.name.text === 'test')) for (const a of n.arguments) if (ts.isObjectLiteralExpression(a)) for (const p of a.properties)
        if (p.name && ts.isIdentifier(p.name) && OFF.has(p.name.text) && !(ts.isPropertyAssignment(p) && p.initializer.kind === ts.SyntaxKind.FalseKeyword)) off.push({ line: lineOf(f, p.getStart()), how: p.name.text });
      const title = n.arguments[0];
      if (own && !inside && title && (ts.isStringLiteralLike(title) || ts.isTemplateExpression(title))) {
        const whole = ts.isStringLiteralLike(title);
        tests.push({ label: whole ? title.text : title.getText().slice(1, -1), name: whole ? escape(title.text) : [title.head.text, ...title.templateSpans.map(s => s.literal.text)].map(escape).join('.*'), start: lineOf(f, n.getStart()), end: lineOf(f, n.getEnd()) });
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
const SOURCED = /출처|근거|임시|잠정|기준표|source|basis|https?:/;

export interface Limit { value: number; text: string; line: number; sourced: boolean }
/** 기준값으로 보이는 수: 견주는 수(x < 0.62)와, 파일 바깥쪽의 대문자 상수와 표 안의 수. 가까운 주석이나 같은 묶음에 출처나 임시라는 말이 있는지도 본다. */
export function readLimits(text: string): Limit[] {
  const f = parse(text), lines = text.split('\n'), got: Limit[] = [];
  walk(f, n => {
    if (!ts.isNumericLiteral(n) || PLAIN.has(Number(n.text))) return;
    let top: ts.Node = n; while (ts.isPrefixUnaryExpression(top.parent)) top = top.parent;
    const p = top.parent;
    const compared = ts.isBinaryExpression(p) && COMPARE.has(p.operatorToken.kind) && !(ts.isForStatement(p.parent) && p.parent.condition === p);
    let owner: ts.Node = p; while (ts.isPropertyAssignment(owner) || ts.isObjectLiteralExpression(owner) || ts.isAsExpression(owner) || ts.isSatisfiesExpression(owner)) owner = owner.parent;
    const constant = ts.isVariableDeclaration(owner) && ts.isIdentifier(owner.name) && /^[A-Z][A-Z0-9_]+$/.test(owner.name.text) ? owner.name.text : null;
    if (!compared && !constant) return;
    const line = lineOf(f, n.getStart()), group = ts.isPropertyAssignment(p) ? p.parent.getText() : p.getText();
    got.push({ value: Number(n.text), text: constant ? `${constant}: ${p.getText()}` : p.getText(), line, sourced: SOURCED.test(`${lines.slice(Math.max(0, line - 4), line + 1).join('\n')}\n${group}`) });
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

/** 이 파일이 부르는 저장소 안의 파일들 (import에 적힌 그대로). */
export const imports = (text: string): string[] => ts.preProcessFile(text).importedFiles.map(i => i.fileName).filter(n => n.startsWith('.'));
