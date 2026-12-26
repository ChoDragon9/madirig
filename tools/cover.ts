// 테스트가 지나간 줄 (npm test -- --coverage=<파일>). Node에 든 --experimental-test-coverage는 픽셀을 도는 계산을 3~5배 느리게 만들어서,
// 문장마다 `표시[n] = 1`을 넣은 src/의 사본으로 테스트를 돌린다. dist/는 건드리지 않고, 결과는 똑같이 lcov로 남긴다.
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

type Mark = [start: number, end: number];
interface Marked { id: number; path: string; marks: Mark[] }

/** 문장, 화살표 함수의 값, 삼항식의 두 갈래마다 지나갔다는 표시를 넣는다. 하는 일은 바뀌지 않는다. */
export function instrument(text: string, id: number): { code: string; marks: Mark[] } {
  const marks: Mark[] = [];
  const marking: ts.TransformerFactory<ts.SourceFile> = context => file => {
    const f = context.factory, line = (pos: number): number => file.getLineAndCharacterOfPosition(pos).line + 1;
    const hit = (n: ts.Node): ts.Expression => { marks.push([line(n.getStart(file)), line(n.getEnd())]); return f.createAssignment(f.createElementAccessExpression(f.createIdentifier(`__cover${id}`), marks.length - 1), f.createNumericLiteral(1)); };
    const value = (n: ts.Expression): ts.Expression => { const h = hit(n); return f.createParenthesizedExpression(f.createComma(h, f.createParenthesizedExpression(ts.visitNode(n, visit, ts.isExpression)))); };
    // 함수와 타입의 선언은 그 자리에서 돌지 않는다. 함수는 속의 문장으로 센다.
    const still = (s: ts.Statement): boolean => ts.isFunctionDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isImportDeclaration(s) || ts.isExportDeclaration(s) || ts.isBlock(s) || ts.isEmptyStatement(s);
    const each = (all: readonly ts.Statement[]): ts.Statement[] => all.flatMap(s => { const mark = still(s) ? [] : [f.createExpressionStatement(hit(s))], done = ts.visitNode(s, visit) as ts.Statement | undefined; return done ? [...mark, done] : mark; });
    const body = (s: ts.Statement): ts.Statement => ts.isBlock(s) ? ts.visitNode(s, visit, ts.isStatement) : f.createBlock(each([s]));
    const visit = (n: ts.Node): ts.Node => {
      if (ts.isBlock(n)) return f.updateBlock(n, each(n.statements));
      if (ts.isCaseClause(n)) return f.updateCaseClause(n, ts.visitNode(n.expression, visit, ts.isExpression), each(n.statements));
      if (ts.isDefaultClause(n)) return f.updateDefaultClause(n, each(n.statements));
      if (ts.isIfStatement(n)) return f.updateIfStatement(n, ts.visitNode(n.expression, visit, ts.isExpression), body(n.thenStatement), n.elseStatement && body(n.elseStatement));
      if (ts.isConditionalExpression(n)) return f.updateConditionalExpression(n, ts.visitNode(n.condition, visit, ts.isExpression), n.questionToken, value(n.whenTrue), n.colonToken, value(n.whenFalse));
      if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) return f.updateArrowFunction(n, n.modifiers, n.typeParameters, ts.visitNodes(n.parameters, visit, ts.isParameter), n.type, n.equalsGreaterThanToken, value(n.body));
      return ts.visitEachChild(n, visit, context);
    };
    return f.updateSourceFile(file, each(file.statements));
  };
  const code = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }, transformers: { before: [marking] } }).outputText;
  return { code, marks };
}

/** 표시를 넣은 사본을 임시 폴더에 만들고, 테스트에 줄 환경 값과, 다 돈 뒤 lcov를 모으는 함수를 돌려준다. */
export function startCover(root: string): { env: Record<string, string>; finish: (any?: boolean) => string } {
  const dir = mkdtempSync(join(tmpdir(), 'madirig-cover-')), real = realpathSync(root), files: Record<string, Marked> = {};
  readdirSync(join(real, 'src'), { recursive: true, encoding: 'utf8' }).filter(p => p.endsWith('.ts')).sort().forEach((p, id) => {
    const { code, marks } = instrument(readFileSync(join(real, 'src', p), 'utf8'), id); writeFileSync(join(dir, `${id}.js`), code);
    files[pathToFileURL(join(real, 'dist', 'src', p.replace(/\.ts$/, '.js'))).href] = { id, path: `src/${p.replaceAll('\\', '/')}`, marks };
  });
  writeFileSync(join(dir, 'files.json'), JSON.stringify(files));
  const hook = pathToFileURL(join(fileURLToPath(new URL('.', import.meta.url)), 'cover-hook.js')).href;
  const finish = (any = false): string => {
    const hits = new Map<number, Set<number>>();
    for (const f of readdirSync(dir).filter(n => n.startsWith('hits-'))) for (const [id, marks] of JSON.parse(readFileSync(join(dir, f), 'utf8')) as Array<[number, string]>) { const s = hits.get(id) ?? new Set<number>(); hits.set(id, s); for (let i = marks.indexOf('1'); i >= 0; i = marks.indexOf('1', i + 1)) s.add(i); }
    rmSync(dir, { recursive: true, force: true });
    return Object.values(files).filter(f => hits.has(f.id)).map(f => `SF:${f.path}\n${lineHits(f.marks, hits.get(f.id)!, any).map(([l, n]) => `DA:${l},${n}`).join('\n')}\nend_of_record\n`).join('');
  };
  return { env: { MADIRIG_COVER: dir, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${hook}`.trim() }, finish };
}

/** 줄마다 지나갔는지 (1 또는 0): 그 줄에서 시작하는 것이 모두 지나갔는지 (`if (x) return;`의 return이 안 돌았으면 0),
 * 시작하는 것이 없으면 그 줄을 감싼 가장 작은 것이 지나갔는지. any면 그 줄에서 시작하는 것 가운데 하나라도 지나갔는지. */
export function lineHits(marks: Mark[], hit: Set<number>, any = false): Array<[number, number]> {
  const got = new Map<number, { size: number; hit: boolean }>();
  marks.forEach(([start, end], i) => {
    for (let l = start; l <= end; l++) {
      const size = l === start ? 0 : end - start, was = got.get(l);
      if (!was || size < was.size) got.set(l, { size, hit: hit.has(i) }); else if (size === was.size) was.hit = size || any ? was.hit || hit.has(i) : was.hit && hit.has(i);
    }
  });
  return [...got].sort((a, b) => a[0] - b[0]).map(([l, g]) => [l, g.hit ? 1 : 0]);
}
