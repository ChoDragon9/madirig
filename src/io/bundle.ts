// 재생기의 모듈들을 파일 하나로 이어 붙인다. 번들러 없이, tsc가 만든 자바스크립트를 순서대로 잇는다.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 이어 붙이는 순서: 앞의 파일이 뒤의 파일을 부르지 않는다. */
const MODULES = ['rig', 'clip', 'actor', 'webgl', 'canvas', 'stage'];
/** 게임에 내놓는 이름. */
const PUBLIC = ['RigPlayer', 'Character', 'Actor', 'Stage', 'createStage', 'load', 'fromData', 'WebGLPainter', 'CanvasPainter'];

/** 모듈 하나를 이어 붙일 수 있게 다듬는다: import를 지우고, export 표시를 떼고, 줄 머리의 주석을 뺀다. */
export function flatten(source: string): { code: string; names: string[] } {
  const code = source
    .replace(/^import\b[\s\S]*?from\s*['"][^'"]+['"];?[ \t]*\n/gm, '')
    .replace(/^export\s*\{[^}]*\};?[ \t]*\n?/gm, '')
    .replace(/^export (?=(?:async )?(?:function|class|const|let|var)\b)/gm, '')
    .replace(/^[ \t]*\/\*\*?[\s\S]*?\*\/[ \t]*\n/gm, '').replace(/^[ \t]*\/\/.*\n/gm, '');
  const names = [...code.matchAll(/^(?:async )?(?:function|class|const|let|var) +([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);
  return { code: code.trim(), names };
}

export interface PlayerBundle { esm: string; classic: string }
/** esm은 import로, classic은 <script>로 읽어 window.Madirig로 쓴다. */
export async function bundlePlayer(version: string): Promise<PlayerBundle> {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'player'), seen = new Map<string, string>(), body: string[] = [];
  for (const m of MODULES) {
    const f = flatten(await readFile(join(dir, `${m}.js`), 'utf8'));
    for (const n of f.names) { if (seen.has(n)) throw new Error(`재생기 모듈 ${seen.get(n)}와 ${m}에 같은 이름이 있어요: ${n}`); seen.set(n, m); }
    if (/\bimport\b\s*[\s{*(]/.test(f.code) || /^export\b/m.test(f.code)) throw new Error(`재생기 모듈 ${m}에 이어 붙일 수 없는 줄이 있어요.`);
    body.push(f.code);
  }
  for (const n of PUBLIC) if (!seen.has(n)) throw new Error(`재생기에 ${n}이 없어요.`);
  const head = `// madirig 재생기 ${version}. 외부 라이브러리 없음.\n`, all = body.join('\n');
  return {
    esm: `${head}${all}\nexport { ${PUBLIC.join(', ')} };\n`,
    classic: `${head}(() => {\n'use strict';\n${all}\nglobalThis.Madirig = { ${PUBLIC.join(', ')} };\n})();\n`,
  };
}
