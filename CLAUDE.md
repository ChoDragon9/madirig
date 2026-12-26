# madirig 작업 규칙

madirig는 캐릭터 파츠 그림에서 스켈레탈 리그 3안과 webp 미리보기를 만드는 CLI예요 (Node 22 이상, TypeScript, 실행 의존성은 sharp 하나).
쓰는 법은 `README.md`, 비서가 돌리는 순서는 `docs/SKILL.md`, 지금까지 확인한 것과 못 한 것은 `docs/PROGRESS.md`에 있어요.

## 일하는 순서

이 저장소를 쓰는 사람이 정한 순서예요. 1번부터 5번까지 차례로 하고, 앞으로 되돌아가는 것은 4번과 5번에서 적힌 때만이에요.

1. **Claude는 만들고 고치기만 해요.** 기능, 개선, 버그 수정과 그것을 확인할 테스트 코드를 써요. 테스트는 돌리지 않아요. 올리기 전에 `npm run typecheck`만 통과시켜요 (빌드와 타입 검사는 테스트가 아니에요). `native/`의 C++를 고쳤으면 `npm run build:native`를 돌리고, 바뀐 `src/native/wasm.ts`를 같은 커밋에 넣어요. 시작하기 전에 이번에 고칠 것을 정하고, 그 밖의 것은 이번에 고치지 않아요.
2. **`main`에 바로 올려요.** 테스트에 필요한 그림도 같이 올려요. 아직 테스트를 통과하지 않은 코드가 `main`에 있어도 괜찮아요. 그림은 아래 "테스트 그림"을 따라요.
3. **AI가 필요 없는 테스트와 검사는 GitHub이 모두, 동시에 돌려요.** Linux에서만 돌려요 (`.github/workflows/test.yml`). 전체 테스트와 `npm run review`가 여기서 돌아요.
4. **Claude가 GitHub 결과를 읽어요.** `main`의 마지막 커밋의 결과를 봐요 (연달아 올리면 앞의 실행은 취소되고, 취소는 통과가 아니에요). 하나라도 실패하면 1번으로 돌아가 그것만 고쳐요. 모두 통과하면 5번으로 가요. 다 고친 버그 때문에 넣었던 그림은, 그 버그를 지키는 테스트가 코드로 그린 그림으로도 되면 바꾸고 지워요.
5. **AI만 할 수 있는 검수를 마지막에 한 번 해요.** 이번에 고친 것이 틀렸을 때만 1번으로 돌아가고, 그때는 다시 고친 부분만 봐요. 검수에서 새로 찾은 문제는 고치지 않고 적어 두고, 다음에 고칠지는 사용자가 정해요.

여러 일을 나눠서 할 수 있으면 동시에 해요. 같은 파일을 여럿이 고치지 않게 파일로 나누고, `main`에 모은 뒤 3번부터는 한 번에 해요.

### AI 검수에서 보는 것 (5번)

코드를 고치지 않은 새 에이전트에게, 이번에 바뀐 부분만 맡겨요. GitHub의 `review` 작업 로그 끝에 있는 "AI가 볼 것"을 줘요. 여기서 보려면 `npm run review -- <고치기 전 커밋>`이고, 결과는 `out/review.md`예요.

- 고친 것이 요청한 문제를 풀었는지, 새 기준값이 알맞은지
- 바뀐 안내 글의 뜻이 통하는지
- 달라진 결과가 맞는 변화인지. 실제 그림이 있으면 `npm run compare -- <저장소 밖 폴더> --base <고치기 전 커밋>`을 먼저 돌려, 달라졌다고 나온 캐릭터만 봐요. 실제 캐릭터 전체의 그림은 공개 저장소에 없어서 이것만은 GitHub이 아니라 여기서 돌려요.
- **합격과 불합격을 가르는 검사를 고쳤을 때만:** 틀린 그림이 그 검사를 피해 합격하는 길이 새로 생겼는지. 다른 때는 피해 가는 길을 찾지 않아요.

타입, 안 쓰는 코드, 테스트가 있는지, 테스트가 고치기 전에 실패하는지는 도구가 봤으니 다시 보지 않아요. 전체 테스트도 다시 돌리지 않아요.

### 테스트 그림

- 버그를 보여 주는 그림은 먼저 코드로 그려요 (`tests/helpers/puppet.ts`).
- 코드로 그려서는 그 버그가 다시 일어나지 않을 때만 실제 그림을 써요. 사용자가 직접 만든 캐릭터의 그림을 먼저 쓰고, 다른 작품의 캐릭터 그림은 그 그림이 아니면 버그가 나타나지 않을 때만 써요. 테스트에 필요한 그림만 넣어요.
- **실제 그림은 꼭 깨뜨려서 넣어요.** `npm run hide-image -- <그림> [이름]`이 `tests/images/<이름>.hidden`을 만들고, 테스트는 `hiddenImage('<이름>.hidden')`(`tests/helpers/hidden.ts`)으로 되돌려 읽어요. 깨뜨린 그림은 하나하나 묻지 않고 올려도 돼요. 깨뜨리지 않은 그림은 올리지 않아요.
- 깨뜨리는 것은 **숨기는 것이지 잠그는 것이 아니에요.** 되돌리는 코드도 같은 공개 저장소에 있어서, 코드를 읽는 사람은 그림을 볼 수 있어요. 우연히 보이거나 그림을 모으는 프로그램이 읽는 것만 막아요. 지워도 이력에는 남아요. 그래서 보이면 안 되는 그림(사람 사진, 개인 정보가 든 그림)은 깨뜨려서도 넣지 않아요.
- `tests/images/`에 깨뜨리지 않은 파일이나 아무 테스트도 쓰지 않는 그림이 있으면 테스트가 실패해요 (`tests/images.test.ts`). - 어떤 그림을 올렸는지 일을 마치고 알릴 때 적어요.

## 테스트 코드는 필수

**코드를 바꾸면 그 변경을 확인하는 테스트 코드를 같은 커밋에 꼭 같이 써요.** 테스트 없는 코드 변경은 커밋하지 않아요.

- `src/`, `bin/`, `examples/`, `tools/`의 동작이 바뀌는 모든 변경이 해당돼요: 새 기능, 동작 변경, 버그 수정, 합격선이나 기준값 변경, 새 명령과 옵션, 새 문제 코드, 새 종료 코드, 답 파일의 새 키.
- 버그 수정은 그 버그를 다시 일으키는 테스트를 같이 써요. 그 테스트가 고치기 전에 실패하고 고친 뒤에 통과하는지는 GitHub의 `npm run review`가 확인해요.
- 검수 항목을 넣거나 바꾸면 통과하는 입력과 떨어지는 입력을 둘 다 테스트해요. 떨어질 때의 종료 코드, 문제 코드, 수정 요청서가 나오는지도 확인해요.
- 합격선이나 기준값을 바꾸면 그 경계를 지키는 테스트를 같이 고치고, 커밋 글에 바꾼 까닭을 적어요.
- 테스트를 통과시키려고 테스트를 지우거나, 건너뛰게 하거나, 기대값을 느슨하게 고치지 않아요. 테스트가 틀렸다면 무엇이 왜 틀렸는지 커밋 글에 적고 고쳐요.
- 테스트를 쓸 수 없는 변경(문서와 주석만 바꾼 경우)만 예외예요. 실제 그림으로 손으로만 확인한 것은 테스트로 지킨 것이 아니니, `docs/PROGRESS.md`에 "테스트로는 확인하지 않음"이라고 적어요.
- 일을 마치고 알릴 때는 GitHub에서 나온 결과(통과 몇 건, 실패 몇 건, 어느 커밋)를 그대로 적어요. 아직 결과가 없으면 없다고 적어요.

### 테스트 돌리는 법

```sh
npm ci      # 처음 한 번. 설치하면서 빌드까지 해요
npm test    # tsc로 빌드한 뒤 examples/test.mjs가 dist/tests/**/*.test.js를 코어 수만큼 동시에, 오래 걸리는 파일부터 돌려요
```

- 저장소에 올리면 `.github/workflows/test.yml`이 Linux에서 `npm test`를 열 몫(`--shard=1/10`)으로 나눠 동시에 돌려요. macOS와 Windows에서는 돌리지 않아요.
- 결과는 `gh api "repos/ChoDragon9/madirig/actions/runs?head_sha=<커밋>"`으로 봐요. 실패한 몫의 글은 `gh api repos/ChoDragon9/madirig/actions/jobs/<번호>/logs`로 읽어요.
- 몫은 `examples/test-times.json`에 적힌 시간(GitHub에서 잰 초)으로 나눠요. 테스트 파일 이름을 바꾸거나 나누면 이 목록도 고쳐요. 한 파일이 2분을 넘으면 나눠요 (임시 기준: 전체 시간은 가장 긴 파일보다 짧아질 수 없어요).
- 여기서 테스트를 돌리는 것은 GitHub의 실패를 여기서 다시 일으켜 까닭을 찾을 때뿐이에요. 그때도 그 테스트 하나만 돌려요.
- 실제 그림을 통째로 돌려 보는 것은 저장소 밖 폴더에 두고 `npm run smoke -- <폴더>`로 돌려 봐요. 앞선 결과의 `smoke.json`을 `--expect`로 주면 달라진 캐릭터를 알려요.
- 테스트 도구는 Node에 든 `node:test`와 `node:assert/strict`예요. 테스트용 라이브러리를 새로 넣지 않아요.
- 테스트는 TypeScript로 쓰고, 빌드된 `dist/tests/`에서 돌아요. 그래서 타입 오류가 있으면 테스트가 시작되지 않아요.
- 테스트 하나만 돌리려면: `npm run build && node --test --test-name-pattern="<이름 일부>" "dist/tests/**/*.test.js"`

### 도구 검수

기계가 가릴 수 있는 것은 AI에게 맡기지 않아요. GitHub이 올릴 때마다 `npm run review`를 돌려요. 막음이 있으면 실패하고, 막음은 버그처럼 1번으로 돌아가 고쳐요. 알림은 고치거나 까닭을 대고 넘겨요.

- 도구가 막는 것: 타입 오류와 문법 오류, 고치기 전에 떨어지는 새 테스트가 하나도 없는 동작 변경 (돌리지 못한 것은 증명으로 안 쳐요), 테스트 없는 동작 변경, 새로 넣은 `skip`/`only`/`todo`, 실행기가 돌리지 않는 이름으로 옮긴 테스트, 깨뜨리지 않은 그림과 이메일 주소와 내 컴퓨터 경로와 열쇠와 전화번호 (뒤 커밋에서 지웠어도 이력의 커밋마다 봐요), 돌리지 못한 검사. 나머지는 알림이에요. 글자를 보고 찾는 것이라 모든 모양을 잡지는 못해요 (이름이나 주소, 다른 나라 전화번호 같은 것은 못 잡아요).
- 동작을 안 바꾸는 정리처럼 테스트 검사 셋(고침을 증명하는 테스트, 테스트 없는 변경, 건너뛴 테스트) 가운데 하나를 넘겨야 하면, **사용자가 넘기라고 한 때에만** 커밋 글에 `검수-넘김: <검사 이름>: <까닭>` 줄을 적어요. 막음이 알림으로 바뀌고 까닭이 남아요. 다른 막음은 넘길 수 없어요.
- GitHub의 검수는 `main`에서는 검수를 마지막으로 통과한 커밋부터, 다른 가지에서는 `main`과 갈라진 곳부터 봐요. 막힌 뒤에 다른 것을 올려도 초록이 되지 않아요.
- `npm run compare`는 판정, 묻는 것, 파츠 그림, `rig.json`, 조립 그림을 견줘요. `--drawn`을 주면 코드로 그린 그림 6장으로 견주고, GitHub의 검수가 올릴 때마다 이것을 돌려요. `run`의 결과만 견주고 `animate`, `quad` 같은 다른 명령은 견주지 않아요. 기준 그림이 없는 캐릭터는 견주지 못한 것으로 알려요.
- 알림이 헛경보인 일이 잦으면(10건에 1건 이상) 그 검사를 고치거나 빼요. 끈 ESLint 규칙과 까닭은 `eslint.config.mjs`에 있어요.
- 테스트가 `run`을 같은 입력으로 여러 번 돌려도, 기준 그림에서 찾기(`matchPart`)는 한 파일 안에서 한 번만 계산해요. 그래서 비슷한 입력을 쓰는 테스트는 같은 파일에 두는 편이 빨라요. 계산이 흔들리는지 보는 테스트는 `clearMatchCache()`로 기억을 비우고 견줘요.

### 테스트를 두는 곳

| 바꾼 곳 | 테스트 파일 |
| :--- | :--- |
| 분리, 배경 제거, 이름 붙이기, 측정 (`src/core/split.ts`, `naming.ts`, `measure.ts`) | `tests/split.test.ts` |
| 흰 배경, 한 색이 아닌 배경 지우기 (`findBackdrop()`), 배경 때문에 멈출 때의 안내 | `tests/background.test.ts` |
| 수정 요청서의 손 표시 그림 (`markHand()`) | `tests/guide.test.ts` |
| `run` 전체 흐름, 검수와 재시도와 3안 (`src/solve/`), 수정 가이드 (`src/guide/`), 답 파일 왕복, 보고서, zip | `tests/run*.test.ts` |
| 해부학 사전 검수의 규칙과 기준값 (`src/core/anatomy.ts`), 문제 코드 설명 (`src/core/problems.ts`) | `tests/anatomy.test.ts` (값만 넣는 시험), 끝까지 멈추는지는 `tests/run-gate*.test.ts` |
| 기준 그림과 견주기: 파츠의 좌우 (`src/core/direction.ts`), 소품 붙일 곳 (`src/solve/place.ts`), 기준 그림에서 찾기 (`refmatch.ts`) | 차례로 `tests/direction.test.ts`, `direction-props.test.ts`, `direction-find.test.ts` |
| 가까운 팔다리가 앞인지 (`src/core/order.ts`) | `tests/order.test.ts` |
| 그림을 보고 답하는 가6, 가11, 가12, 가13과 기준 그림 재기 (`src/core/refcheck.ts`) | `tests/eye-asks.test.ts` |
| 손 인식 모델과 실행기 (`src/vision/`), 모델 판정을 쓰는 사전 검수 | `tests/vision.test.ts` |
| 동작 형식과 기본 동작(`src/motion/format.ts`, `motions/`), 무기와 흔들리는 천(`extras.ts`), 동작 입히기(`fit.ts`) | `tests/motion.test.ts` |
| 동작 검사(`src/motion/check*.ts`), 기준표와 봐주는 과장(`rules.ts`), 보고 답하기(`look.ts`) | `tests/motion-check.test.ts`. 검사마다 기준표의 틀린 예와 맞는 예를 넣어요 |
| 걷기와 점프의 나중 검사: 바5, 사2, 사8, 사11, 사12, 아5, 아6 (`src/motion/check-later-gait.ts`, `rules-later-gait.ts`), `setup.json`의 `heightM` | `tests/motion-later-gait.test.ts` |
| 차례 7의 이어짐과 연출 검사: 앞뒤 그림 겹침, 배속, 멈춘 팔다리, 맞는 순간의 반응, 그림자, 왼쪽 보기 (`src/motion/check-later-act.ts`, `rules-later-act.ts`), 동작 형식의 `rate`, `react`, `limbs`와 setup.json의 `flip` | `tests/motion-later-act.test.ts` |
| 밖에서 받은 동작 읽기 (`src/motion/bvh.ts`, `gltf.ts`, `skeleton.ts`), `motion` 명령 | `tests/import.test.ts` |
| `animate` 명령, 동작 묶음 어림 (`src/motion/library.ts`), 결과 보고서 (`src/cli/motionreport.ts`) | `tests/animate.test.ts` |
| `setup.json`과 명령 옵션 살피기 (`src/motion/setup.ts`, `src/cli/args.ts`), 검수 뒤에 바뀐 그림 막기 (`meta.parts`), 표정 이름 | `tests/setup.test.ts` |
| 브라우저에서 그리기 (`src/player/webgl.ts`, `canvas.ts`, `stage.ts`), 재생기 한 파일로 잇기 (`src/io/bundle.ts`), 확인용 페이지 (`src/io/demo.ts`) | `tests/renderers.test.ts` |
| 게임 재생기 (`src/player/actor.ts`, `clip.ts`), 그림 모으기 (`src/motion/pack.ts`), 동작 미리보기 (`src/render/motion.ts`) | `tests/player.test.ts` |
| 검사 결과를 모아 합격, 확인 필요, 불합격, 판정 못 함을 정하는 공통 틀 (`src/core/verdict.ts`), 화면 최대 키 (`src/core/screen.ts`) | `tests/verdict.test.ts` |
| 붙는 관절의 이음매: 구멍, 계단, 관절점, 색, 검사한 각도 (`src/solve/seam.ts`, `seamcolor.ts`, `checks.ts`) | `tests/seam.test.ts` (그림은 `tests/helpers/joint.ts`의 `joint()`로 그림) |
| 굽는 관절의 메시와 가만히 세운 그림 (`src/solve/meshcheck.ts`, `restcheck.ts`) | `tests/mesh.test.ts` (리그는 `tests/helpers/strip.ts`의 `strip()`) |
| 리그 자료 검사 (`src/core/integrity.ts`), `check` 명령 (`src/cli/rigfile.ts`) | `tests/integrity.test.ts` |
| 그림이 든 한 파일 묶음과 한눈에 보기 (`bundle`, `overview` 명령, `src/cli/resultdir.ts`, `src/io/reportpage.ts`, `markdown.ts`, `src/render/overview.ts`) | `tests/bundle.test.ts` |
| 계속 시도와 안 고르기: 굽는 관절 옮기기, 점수 묶기, 서로 다른 안, 모자란 까닭, 다음에 할 일 (`src/solve/candidates.ts`) | `tests/candidates.test.ts` |
| 몸 비율: 위아래 뼈, 좌우 길이, 발 높이, 등신, 기준 그림과 닮음의 기준값 (`src/solve/bodycheck.ts`) | `tests/bodycheck.test.ts` (값만 넣는 시험) |
| 몸에 견준 손, 팔, 다리, 발의 크기 (나16)와 비율의 점수 몫 (`src/solve/bodysize.ts`) | `tests/bodysize.test.ts` (값만 넣는 시험), 끝까지 돌리는 것은 `tests/run-proportion*.test.ts`. 손 크기에 답하지 않고 돌리려면 `LOOKS_OK`에서 `나16`을 빼요. 크기를 고쳐 받은 그림을 읽는 것은 `tests/answers-received.test.ts` |
| 기준 그림과 견준 다리, 옷 밑단, 어깨, 팔 길이 (나18)와 그 자리를 따라 조립하기 (`src/solve/refplace.ts`) | `tests/refplace.test.ts` (값과 정답 자리를 넣는 시험, `tests/helpers/refview.ts`), 끝까지 돌리는 것은 `tests/run-refplace.test.ts`. 기본 인형의 기준 그림은 팔이 어깨 밖에 있어 나18이 물어요: 답하지 않고 돌리려면 `LOOKS_OK`에서 `나18`을 빼고, 맞는 인형이 필요하면 기준 그림에 `RIGHT`를 줘요 |
| 받은 그림 검사: 배경, 시트 끝, 큰 조각, 이름, 앞뒤 순서, 파츠 배율 (`src/core/received.ts`) | `tests/received.test.ts` |
| 답을 본 그림에 묶기: 앞뒤 머리, 시점, 자리, 옮긴 자리(`nudge`)의 질문 이름 (`src/cli/run.ts`), 다시 받은 파츠의 배경과 잘린 끝 (`src/io/input.ts`, `parts.json`의 `received`), 파츠 폴더의 답과 파일 이름, `nudge` 값 살피기 | `tests/answers*.test.ts`: 옮긴 자리는 `answers-nudge`, 바꾼 이름은 `answers-rename`, 다시 쓰는 파츠 폴더는 `answers-folder`, 다시 받은 파츠는 `answers-received`, 그 밖은 `answers` |
| 가장자리에 남은 배경색(가10), 관절을 가로지르는 선(다8) (`src/solve/edgeline.ts`) | `tests/edgeline.test.ts` |
| 붙인 소품이 몸에 닿는지 (`src/solve/contact.ts`) | `tests/contact.test.ts` |
| macOS와 Windows에서도 도는지: 실행 파일(`bin/`), 남기는 경로(`src/io/paths.ts`), 그림 파일을 잡아 두지 않기, 줄 끝(`.gitattributes`) | `tests/portable.test.ts` |
| 저장소 밖의 실제 그림 점검 (`src/cli/smoke.ts`, `examples/smoke.mjs`) | `tests/smoke.test.ts` |
| 보고서에서 문제와 알림을 나누기 (`src/cli/report.ts`의 `lineProblems()`) | `tests/report.test.ts` |
| 얼굴 검사 표1~표14: 표정, 눈 깜빡임, 입 모양, 소리와 입 (`src/motion/check-face.ts`, `face-parts.ts`, `rules-face.ts`), 얼굴 파츠를 머리에 놓고 갈아 끼우기 (`extras.ts`의 `faceSlots()`) | `tests/face.test.ts` (얼굴은 테스트 안에서 도형으로 그림) |
| 천과 머리카락 검사(천1~천12: `src/motion/check-cloth.ts`, `rules-cloth.ts`), 재생기의 흔들림 계산이 화면 빠르기에 따라 달라지지 않는지 (`src/player/actor.ts`) | `tests/cloth.test.ts` |
| 네발 동물 동작 검사 (`src/quad/`, `quad` 명령, `docs/QUAD.md`) | `tests/quad.test.ts` (걸음을 계산으로 만듦. 검사마다 틀린 예와 맞는 예) |
| 그림 크기를 바꿔도 같은 결과가 나오는지 (다시 뽑기 `resample()`, 기준 그림의 단계, 외곽선, 메시 칸, 소품 자리) | `tests/size.test.ts`, 끝까지 돌리는 것은 `tests/run-size.test.ts`, `run-size-mirror.test.ts`. 같은 그림의 크기만 바꾼 입력은 `puppetAt()`이나 `shrinkTo`로 만들어요 (`size`는 처음부터 작게 그려서 번진 가장자리가 달라요) |
| 기준 그림에서 찾기의 기억 (`src/core/refmatch.ts`의 `matchPart()` 열쇠) | `tests/match-cache.test.ts`. `matchPart`가 새로 읽는 값이 생기면 열쇠에 넣고 여기에 다른 값 예를 더해요 |
| `npm test`의 실행기 (`examples/test.mjs`, `test-times.json`), GitHub 설정의 몫 수, 지나간 줄 남기기 (`--coverage`, `tools/cover.ts`) | `tests/runner.test.ts` |
| 검수 도구와 앞뒤 비교 (`tools/`, `examples/review.mjs`, `compare.mjs`, `eslint.config.mjs`, `knip.json`) | `tests/review.test.ts`. 검사마다 틀린 변경과 맞는 변경을 임시 git 저장소에 만들어요. 틀린 예의 이메일과 경로는 이어 붙여 만들어요 (이 파일도 검수를 받아요) |
| 깨뜨려 넣는 테스트 그림 (`tests/images/`, `tests/helpers/hidden.ts`, `examples/hide-image.mjs`) | `tests/images.test.ts` |
| 무거운 계산의 C++와 그 빌드 (`native/`, `src/native/`), 손 인식 결과의 기억 | `tests/native.test.ts` |
| 위에 맞는 곳이 없는 새 영역 (예: 내보내기 형식, 새 명령) | `tests/<영역>.test.ts`를 새로 만들어요 |

- 파일 이름은 `tests/*.test.ts`여야 `npm test`가 찾아요. 여러 테스트가 같이 쓰는 코드는 `tests/helpers/`에 둬요.
- `run`을 끝까지 돌리는 테스트는 하나에 수십 초라 `run*.test.ts` 여러 파일에 나눠 뒀어요 (파일끼리는 동시에, 한 파일 안에서는 차례로 돌아요). 새 테스트는 주제에 맞는 파일에 두고 한 파일에 몰지 않아요. 맞는 파일이 없거나 이미 길면 `run-<주제>.test.ts`를 새로 만들어요.
  - 리깅 전 검수: `run-gate`(손), `run-gate-arm`(팔꿈치), `run-gate-wrist`(손목), `run-gate-parts`(있어야 할 부위), `run-gate-look`(보고 한 답), `run-human`, `run-human-shared`(사용자 확인)
  - 방향과 파츠: `run-direction`, `run-facing`(보는 쪽, 팔의 위아래), `run-props`(소품), `run-received`(다시 받은 파츠), `run-names`, `run-names-torso`, `run-names-hands`(이름과 두 손의 크기)
  - 크기와 망가뜨린 입력: `run-scale`, `run-scale-hand`, `run-scale-head`(파츠 배율), `run-hands`, `run-hands-sleeve`(손 크기), `run-proportion`, `run-proportion-ref`(몸에 견준 손 크기), `run-size`, `run-size-mirror`(시트 크기), `run-broken`(망가뜨린 입력)
  - 그 밖: `run-ask`(묻고 이어 가기, 옛 결과), `run-same`(같은 입력이면 같은 결과), `run-preview`(미리보기), `run`
- 테스트 이름은 지켜야 할 동작을 한국어 한 문장으로 적어요. 예: `'해부학 사전 검수: 팔꿈치가 거꾸로 꺾인 팔은 리깅하지 않고, 앞으로 굽은 팔은 통과한다'`

### 테스트 입력 만드는 법

- 입력 그림은 `tests/helpers/puppet.ts`의 `drawPuppetSheet()`가 그리는 가짜 파츠 시트와, 같은 옵션으로 `drawPuppetReference()`가 그리는 가짜 기준 그림(조립된 모습)을 써요. 실제 캐릭터 그림은 꼭 필요할 때만 "테스트 그림"의 순서대로 깨뜨려 넣고, 테스트는 네트워크를 쓰지 않아요.
- 새로운 망가진 입력이 필요하면 `PuppetOptions`에 옵션을 더해요 (지금 있는 것: `cutArmTop`, `thinWrist`, `offColorHand`, `prop`, `thumbs`, `bentArm`, `marks`(좌우를 가릴 무늬), `hat`, `mirror`(좌우로 뒤집을 파츠), `taperedArm`, `upsideDownArm`, `redFarArm`(두 팔을 다른 그림으로), `swapArms`(두 팔의 자리를 바꾼 시트), `whiteSleeves`(흰 소매), `background`(흰색, 그라데이션, 체크무늬 배경)). 기준 그림 쪽은 `PuppetRefOptions`예요 (`hideNearHand`, `noProp`, `floatingProp`, `mirrored`(반대쪽을 보는 기준 그림), `at`(파츠를 다른 자리에), `farArmInFront`(두 팔이 모두 몸통 앞), `mirror`(기준 그림에서만 뒤집을 파츠), `bentArm`(기준 그림의 앞쪽 팔을 굽힘)).
- `run`을 끝까지 돌리는 테스트는 `tests/helpers/run.ts`의 `run()` 도우미를 써요. 합격(종료 코드 0)을 보려면 눈 확인에 답한 `runSeen()`을 써요. 답이 없으면 확인 필요(5)가 맞아요. 임시 폴더에 쓰고, 시트 옆에 가짜 기준 그림을 같이 두고(넷째 인자에 `null`을 주면 기준 그림 없이, 다섯째 인자에 앞선 실행의 폴더를 주면 그 폴더에 다시), 표준 출력을 막고, 빨리 돌도록 손 인식 모델과 미리보기를 꺼요 (`noVision`, `noPreview`). 모델이나 미리보기를 확인하는 테스트에서만 켜요. 엄지가 있는 손(`thumbs`)을 끝까지 돌리려면 `humanHands`로 사용자의 확인을 줘요.
- 기준 그림에서 찾기는 한 번에 10초쯤 걸려요. 규칙의 경계값은 그림 없이 값만 넣어 시험해요 (사전 검수는 `anatomyGate()`, 소품 붙일 곳은 `chooseAnchor()`, 보는 쪽은 `referenceFacesOtherWay()`). 그림을 쓰는 테스트는 경우마다 하나씩만 둬요.
- 리깅하지 않고 멈추는 경로를 넣거나 바꾸면, 합격한 결과가 있는 폴더에 다시 돌려 옛 결과가 남지 않는지도 테스트해요 (`'옛 결과: ...'` 테스트).
- 손 인식 모델의 판정이 필요한 사전 검수 테스트는 `tests/vision.test.ts`처럼 판정 값을 직접 만들어 `anatomyGate()`에 넣어요.
- 같은 입력이면 같은 `rig.json`이 나와야 해요 (`'같은 입력이면 같은 rig.json이 나온다'` 테스트). 난수나 시각에 기대는 코드를 넣지 않아요.

### 테스트로 꼭 지킬 동작

아래는 이 도구를 쓰는 사람이 정한 규칙이에요. 이 동작을 지키는 테스트는 없애지 않고, 관련 코드를 바꾸면 이 테스트부터 같이 고쳐요.

- 리깅보다 검수가 먼저예요. 손이나 팔이 해부학적으로 정상이 아닌 방향이면 리깅하지 않아요 (종료 코드 4, `candidates` 없음). 계산으로 가리지 못한 방향(팔의 위아래, 시트가 보는 쪽, 기준 그림으로 가리지 못한 좌우)은 그림을 보고 한 답이 있어야 리깅해요 (종료 코드 3, `--no-ask`로도 못 건너뜀). 답 없이 리깅되는 길을 만들지 않아요. 그 답은 넣은 그림과 그 조각에 묶여서, 그림이 바뀌거나 이름을 다른 조각으로 옮기면 다시 물어요. 지키는 테스트: `tests/run*.test.ts`의 `해부학 사전 검수: ...`, `방향 검수: ...`, `나2 ...`, `나5 ...`, `나6 ...`, `나7 ...`, `다시 받은 파츠: ...`, `눈으로 본 답과 이름 바꾸기: ...`, `가5 몸통 이름: ...` 테스트들, `tests/anatomy.test.ts`, `tests/direction.test.ts`.
- 잘못 조립된 결과가 합격으로 나오면 안 돼요. 기준 그림 없이는 리깅하지 않고, 소품은 어림으로 붙이지 않아요. 지키는 테스트: `tests/run*.test.ts`의 `기준 그림: ...`과 `소품 붙일 곳: ...` 테스트들, `tests/direction-props.test.ts`의 `소품 붙일 곳: ...` 테스트들.
- 손 그림이 온전한지(가11), 한 조각에 다른 부위가 섞이지 않았는지(가12)는 숫자로 통과시키지 않고 늘 그림을 보고 답하게 해요. 다른 캐릭터의 기준 그림(가6)이나 틀린 기준 그림(가13)이 말없이 지나가면 안 돼요. 질문은 검사마다 캐릭터당 하나예요. 지키는 테스트: `tests/eye-asks.test.ts`.
- 손이 오른손인지 왼손인지는 코드(손 인식 모델)가 먼저 가려요. 손목 방향을 반대로 넣은 판정과 갈리면 정하지 않아요. 모델이 못 가린 손(`--no-vision` 포함)은 비서의 답만으로 통과시키지 않고, 사용자가 `--human-hand <번호>=right|left`로 확인해야 해요. 답 파일로 사람의 확인을 대신하는 길을 만들지 않아요: 반대로 답한 것이 통과하면 안 되고, 손을 다른 이름으로 바꾸거나 손이 없다고 적거나 한 장을 두 팔에 같이 써서(`same_as`) 손 검사를 빠져나가도 안 돼요 (손이 아니라는 확인은 `--human-hand <번호>=none`). 지키는 테스트: `tests/vision.test.ts`, `tests/run-human*.test.ts`의 `사람 확인: ...`, `tests/roster.test.ts`의 `나1 이름을 바꾼 손: ...`.
- 손이 팔에 거꾸로 붙으면 안 돼요. 도구가 손목을 반대쪽 끝에서 찾았는지를 손 인식 모델이 찾은 손끝 방향과 견주고, 모델이 못 알아본 손은 통과로 치지 않고 물어요. 지키는 테스트: `tests/anatomy.test.ts`의 `나15 손이 붙는 각도: ...`, `tests/vision.test.ts`의 `손끝 방향: ...`과 `손목 뒤집기: ...`, `tests/run*.test.ts`의 `나15 손목: ...`.
- 그림이 원인인 문제는 리그에서 때우지 않고 수정 요청서로 내요. 지키는 테스트: `tests/run*.test.ts`의 `망가뜨린 입력: ...` 테스트들.

## 그 밖의 약속

- 커밋 글은 한국어로 `feat(범위): ...`, `fix(범위): ...`, `docs(범위): ...`, `test(범위): ...` 꼴로 써요.
- 큰 원본 그림과 출력 폴더(`out/`, `dist/`)는 저장소에 넣지 않아요.
- 코드 구조: `native`(무거운 계산의 C++, 고치는 법은 `native/README.md`), `src/core`(파일 입출력 없는 계산), `src/solve`(검수와 3안 고르기), `src/guide`(수정 가이드), `src/vision`(손 인식 모델), `src/io`(이미지 입출력), `src/render`(그리기), `src/player`(재생기), `src/cli`(명령). `tools/`는 저장소에서 일할 때만 쓰는 검수 도구예요.
