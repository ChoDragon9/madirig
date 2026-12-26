# native

무거운 계산을 C++로 쓴 곳이에요. WebAssembly로 빌드한 결과가 `src/native/wasm.ts`에 글자로 들어 있어서, madirig를 쓰거나 테스트하는 데는 컴파일러가 필요 없어요.

| 파일 | 하는 일 | 부르는 곳 |
| :--- | :--- | :--- |
| `match.cpp` | 기준 그림에서 파츠 찾기 | `src/core/refmatch.ts` |
| `seam.cpp` | 관절에서 비치는 구멍 재기 | `src/solve/seam.ts` |
| `rigid.cpp` | 관절 자리를 고르는 성근 재기 | `src/solve/checks.ts` |
| `mesh.cpp` | 굽힌 메시가 겹친 넓이 | `src/solve/meshcheck.ts` |
| `hand.cpp` | 손 인식 모델의 연산 | `src/vision/tflite.ts` |

## 고치는 법

1. `clang`과 `wasm-ld`가 있어야 해요 (Ubuntu는 `apt install clang lld`).
2. C++를 고치고 `npm run build:native`를 돌리면 `src/native/wasm.ts`가 바뀌어요. 둘을 같은 커밋에 넣어요. 빌드를 빠뜨리면 `tests/native.test.ts`가 떨어져요.
3. 값이 달라지지 않는 고침이면 `tests/native.test.ts`가 그대로 통과해야 해요. 견주는 값(`tests/helpers/native-before.ts`)은 옮기기 전의 JavaScript가 낸 값이라 새 코드로 다시 만들지 않아요.

결과가 JavaScript 때와 비트까지 같도록 지킨 약속은 `base.h` 맨 위에 있어요.
