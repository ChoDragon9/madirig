// native/의 C++를 WebAssembly로 빌드해서 src/native/wasm.ts에 글자로 넣는다.
//   node native/build.mjs          빌드해서 바꿔 쓴다
//   node native/build.mjs --check  다시 빌드한 것이 저장소에 든 것과 같은지만 본다 (다르면 종료 코드 1)
// C++를 고친 사람만 돌리면 된다. madirig를 쓰거나 테스트하는 데는 컴파일러가 필요 없다.
// 필요한 것: clang과 wasm-ld (Ubuntu는 apt의 clang, lld). 다른 곳에 있으면 CLANG, WASM_LD에 경로를 준다.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceHash } from './sources.mjs';

const here = dirname(fileURLToPath(import.meta.url)), to = join(here, '..', 'src', 'native', 'wasm.ts');
const clang = process.env.CLANG ?? 'clang', ld = process.env.WASM_LD ?? 'wasm-ld', tmp = mkdtempSync(join(tmpdir(), 'madirig-native-'));
try {
  const objects = readdirSync(here).filter(f => f.endsWith('.cpp')).sort().map(f => {
    const o = join(tmp, `${f}.o`);
    // 결과가 비트까지 같아야 해서 -ffast-math를 쓰지 않고, 곱셈과 덧셈을 묶지 않는다.
    execFileSync(clang, ['--target=wasm32', '-std=c++17', '-O3', '-msimd128', '-mbulk-memory', '-ffp-contract=off', '-fno-exceptions', '-fno-rtti', '-ffreestanding', '-nostdlib', '-fvisibility=hidden', '-Wall', '-Wextra', '-Werror', '-c', f, '-o', o], { cwd: here, stdio: 'inherit' });
    return o;
  });
  const out = join(tmp, 'kernel.wasm');
  execFileSync(ld, ['--no-entry', '--strip-all', '--gc-sections', '-z', 'stack-size=65536', '-o', out, ...objects], { stdio: 'inherit' });
  const bytes = readFileSync(out), text = bytes.toString('base64').match(/.{1,200}/g);
  const ts = `// native/build.mjs가 만든 파일이라 손으로 고치지 않는다. native/의 C++를 고치고 다시 빌드한다.\n/** 빌드한 C++의 지문. 테스트가 native/와 같은지 본다. */\nexport const SOURCE = '${sourceHash(here)}';\nexport const WASM = [\n${text.map(l => `  '${l}',`).join('\n')}\n].join('');\n`;
  if (process.argv.includes('--check')) {
    if (readFileSync(to, 'utf8').replaceAll('\r\n', '\n') !== ts) { console.error('src/native/wasm.ts가 native/의 C++와 달라요. node native/build.mjs를 돌려 주세요.'); process.exitCode = 1; }
  } else { writeFileSync(to, ts); console.log(`${bytes.length} 바이트`); }
} finally { rmSync(tmp, { recursive: true, force: true }); }
