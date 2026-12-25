# madirig

파츠 이미지에서 스켈레탈 리그를 만들고, 동작을 입혀 게임에서 재생하는 CLI예요. 이름은 마디(관절) + rig에서 왔어요.

파츠 이미지에서 게임 안에서 움직이는 캐릭터까지, 외부 툴 없이 한 번에 만들어요: 리깅(`run`), 동작 입히기와 게임용 재생기(`animate`).

파츠 시트 한 장을 주면 파츠를 나누고, 관절 자리를 찾고, 조립해서 숫자로 검수하고, 안 맞으면 자리를 바꿔 다시 검수해요.
그렇게 고른 가장 좋은 3안을 리그 파일과 움직이는 webp로 내요.
그림이 원인인 문제는 리그에서 때우지 않고, 그림을 다시 받기 위한 요청서(표시 그림과 프롬프트)로 내요.

피클, 뮤즈, 클로드 듀엣 같은 비서가 돌리는 것을 전제로 만들었어요. 결과는 표준 출력에 JSON 한 덩어리로 나오고, 눈으로 봐야 하는 판단은 비서에게 질문 파일로 물어요.

## 설치

Node 22 이상이 필요해요. 실행할 때 쓰는 외부 라이브러리는 sharp 하나예요.

```sh
git clone https://github.com/ChoDragon9/madirig.git
cd madirig
npm ci          # 설치하면서 빌드까지 해요
node bin/madirig.js doctor
```

## 한 줄로 돌리기

```sh
node bin/madirig.js run <파츠 이미지> --ref <조립된 전신 그림> --out out/<이름>
```

- 파츠 이미지는 단색 배경(자홍이나 초록) 시트 한 장이거나, 파츠마다 투명 PNG가 든 폴더예요.
- `--ref`는 없어도 돼요. `<이름>_parts.png` 옆에 `<이름>_ref.png`가 있으면 알아서 써요. 기준 그림이 있으면 머리카락, 모자, 소품의 자리와 파츠 배율을 거기서 찾아요. 없으면 소품은 리그에서 빠져요.
- 그림 없이 먼저 돌려 보려면: `node bin/madirig.js run examples/puppet/puppet_parts.png`

끝나면 표준 출력에 이런 JSON이 나와요.

```json
{"status":"ok","out":"out/lumino","best":1,
 "candidates":[{"id":1,"score":99.2,"pass":true,"rig":"out/lumino/candidates/1/rig.json"}, ...],
 "show":["out/lumino/compare.webp", ...],"report":"out/lumino/REPORT.md",
 "fix_guide":"out/lumino/fix-guide/lumino_다시_그림_요청.md","pending_checks":["hand_8_is", ...],"problems":["LAYER_CONFLICT", ...]}
```

종료 코드는 0 합격한 안이 있음, 2 안은 냈지만 합격선 미달, 3 비서의 답이 필요함, 4 해부학 사전 검수 불합격, 5 그림을 보고 답할 것이 남음(`animate`), 1 오류예요.

### 리깅보다 검수가 먼저

`run`은 리깅을 시작하기 전에 해부학 사전 검수를 해요. 통과하지 못하면 리깅을 하지 않아요.

| 검사 | 무엇을 보나 | 어떻게 | 정상이 아니면 |
|---|---|---|---|
| 손 좌우 | 앞쪽 팔에는 오른손, 뒤쪽 팔에는 왼손 | 손 인식 모델 (MediaPipe 손 랜드마크, 저장소에 들어 있고 네트워크 없이 돎). 모델이 못 가린 손만 눈 확인 (보이는 면, 엄지 쪽, 오른손인지 왼손인지). 윤곽이 좌우 대칭인 손은 묻지 않음 | 종료 코드 4, 그 손의 수정 요청서 |
| 팔꿈치 방향 | 아래팔이 등 쪽으로 꺾여 그려지지 않았는지 | 팔 파츠의 가운데선에서 굽은 각도를 잼 (10도 넘게 거꾸로면 불합격) | 종료 코드 4, 그 팔의 수정 요청서 |
| 발끝 방향 | 두 발끝이 같은 쪽을 향하는지 | 발 모양에서 잼 | 종료 코드 4, 그 다리의 수정 요청서 |
| 무릎 방향 | 정강이가 앞으로 꺾여 보이지 않는지 | 다리 가운데선에서 잼 | 알리기만 함 |

손 인식 모델이 판정하지 못한 손은 눈 확인 답이 있어야 해요. 답이 없으면 종료 코드 3으로 멈추고, `--no-ask`로도 건너뛸 수 없어요. 모델과 답이 다를 때도 멈춰요. `--no-vision`을 주면 모델을 쓰지 않아요.

손 그림 한 장만 가려 볼 수도 있어요.

```sh
node bin/madirig.js handside out/lumino/parts/hand_R.png
# {"status":"ok","side":"left","side_ko":"왼손","score":-0.442,"presence":0.988,...}
```

모델은 손 하나에 4초쯤 걸려요 (다른 프로그램 없이 Node만으로 돌려서 느려요). 모델 파일과 라이선스는 `models/README.md`에 있어요. 결과는 `anatomy.json`과 `REPORT.md`의 "해부학 사전 검수" 표에 남아요.

## 나오는 것

```
out/<이름>/
  REPORT.md            사람이 읽는 보고서 (세 안 비교, 관절별 검수 값, 문제와 고치는 법)
  report.json          같은 내용의 기계용 원본
  compare.webp         세 안이 같은 동작을 나란히 하는 그림
  candidates/N/
    rig.json           N안의 리그 (뼈, 메시, 웨이트, IK, 가동 범위)
    preview.webp       움직이는 미리보기 (가동 범위, 숨쉬기, 손 뻗기, 걷기)
    poses.webp         대표 자세 6개
    seams.webp         붙는 관절마다 확대 그림 (빨강은 틈, 주황은 숨어야 하는데 보이는 끝)
    score.json         관절별 검수 값과 고른 자리
  parts/               나눈 파츠 그림과 parts.json
  debug/numbered.webp  번호 붙인 시트
  debug/hands.webp     손 파츠를 크게, 기준 그림과 나란히 (손 눈 확인용)
  debug/reference.webp 기준 그림에서 찾은 파츠 자리 (기준 그림이 있을 때)
  attempts.jsonl       관절마다 시도한 자리와 점수
  questions.json       비서에게 묻는 질문
  answers.template.json  답 파일 틀
  fix-guide/           그림을 고쳐야 할 때만: 요청서 md, 지금/ 참조/ 그림, zip
```

## 어떻게 판단하나

- **붙는 관절 (목, 어깨, 손목, 고관절):** 가동 범위 안에서 실제로 파츠를 돌려 가며 잰 값으로 판단해요. 틈(관절 원판에서 비는 몫 1% 이하), 숨어야 할 끝이 보이는 넓이(1.2% 이하), 관절 자리(원판을 못 덮는 몫 5% 이하), 윤곽 패임(4% 이하), 폭 차이(8% 이하), 살색 차이(ΔE 6 이하).
- **굽는 관절 (팔꿈치, 무릎, 발목):** 파츠 한 장을 메시로 굽혀요. 굽혔을 때 관절 둘레 넓이 변화(12% 이하)와 뒤집힌 삼각형(0개)을 재요.
- **전체:** 위아래 뼈 길이 비율, 좌우 뼈 길이 차(5% 이하), 두 발 높이, 무게중심, 미리보기 동작의 가동 범위 위반.
- **재시도:** 관절마다 후보 자리를 모두 검수하고, 합격한 자리가 없으면 가장 나은 자리 둘레를 옮겨 가며 다시 검수해요. 손목 폭이 안 맞으면 손 크기를, 굽힘이 찌그러지면 웨이트 폭을 바꿔 봐요.
- **3안:** 합격 여부와 점수 순으로, 서로 다른 것만 골라요 (관절 자리 깊이, 파츠 배율, 두 발 높이 맞춤 여부가 달라요). 무엇이 다른지 한 줄로 적어 줘요.
- **그림 한계:** 모든 시도에서 떨어진 항목은 리깅이 아니라 그림 문제로 분류해서 수정 가이드로 보내요.

뜻 판단(손이 오른손인지 왼손인지, 앞뒤 머리, 시점이 섞였는지)은 계산으로 하지 않고 비서에게 물어요. 답이 없으면 "확인 안 됨"으로 남겨요.
손은 파츠마다 따로 묻고, 크게 보는 그림(`debug/hands.webp`)을 같이 내요. 손등과 손바닥은 윤곽이 같아서 계산으로는 가릴 수 없고, 반대쪽 손으로 그려진 손은 눈 확인 답으로만 잡혀요.

## 명령

| 명령 | 하는 일 |
| :--- | :--- |
| `run <이미지\|폴더> [--ref] [--out] [--answers] [--no-ask] [--no-preview]` | 전체 흐름 |
| `split <이미지> [--out]` | 파츠만 나누고 번호 그림을 냄 |
| `animate <이미지\|결과 폴더\|rig.json> [--style] [--setup] [--motions] [--only] [--height] [--out]` | 동작을 입히고 검사해서 게임 폴더를 만듦 |
| `motion list [묶음]` | 기본 동작 목록 |
| `motion import <파일> [--loop] [--from] [--to] [--hit auto] [--map]` | BVH, glTF 동작을 madirig 동작으로 바꿈 |
| `check <rig.json>` | 리그 파일의 구조, 웨이트, 가동 범위, 굽힘 변형 검사 |
| `preview <rig.json> [--out 파일.webp] [--poses 파일.webp]` | 리그 파일에서 미리보기를 다시 만듦 |
| `export <rig.json> --format joints\|bones` | 관절 자리(입력 그림 px)나 뼈 위치를 JSON으로 |
| `doctor` | 실행 환경 점검 |
| `schema [rig\|report\|answers\|setup\|motion\|character\|exit_codes]` | 파일 형식 설명 |
| `explain <문제 코드>` | 문제 코드의 뜻과 고치는 법 |

비서가 쓰는 순서는 `docs/SKILL.md`에 있어요.

## 동작 입히기

```sh
node bin/madirig.js animate <파츠 이미지|run 결과 폴더|rig.json> --style <묶음> --out out/<이름>_게임
```

이미지를 주면 `run`부터 해요. 손과 팔의 사전 검수에서 멈추면 동작도 입히지 않아요 (종료 코드 3, 4 그대로). `run`은 검수를 통과한 파츠 그림의 지문을 `rig.json`(`meta.parts`)에 적어요. 그 뒤에 `parts/`의 그림이 하나라도 바뀌었거나, 지문이 없는 옛 `rig.json`이면 동작을 입히지 않아요 (종료 코드 4). `run`을 다시 돌려 주세요.

```
out/<이름>_게임/
  game/                  게임에 복사하는 폴더
    <이름>.json          리그와 동작
    <이름>.webp          파츠 그림을 모은 한 장
    madirig-player.mjs   재생기 (import로 쓸 때). 외부 라이브러리 없음, 45KB
    madirig-player.js    재생기 (<script>로 쓸 때, window.Madirig)
  demo.html              더블클릭으로 여는 확인용 페이지
  MOTION.md              동작마다 검사한 값, 기준의 출처, 게임에 넣는 코드
  motions.webp           모든 동작이 움직이는 미리보기
  strips.webp            동작마다 10장씩 늘어놓은 정지 그림
  motion-report.json     동작마다 잰 값 전부 (관절마다 잘라낸 각도까지)
  setup.webp, setup.json 무기를 쥔 자리와 흔들리는 곳. 틀리면 고쳐서 --setup으로 다시
```

- **기본 동작:** 무기 11종에 19가지씩 들어 있어요 (서기, 걷기, 달리기, 공격 셋, 기술, 필살기, 맞기, 쓰러짐, 승리, 뛰기, 내려앉기 등). `madirig motion list`로 봐요. `--style`을 주지 않으면 무기 수와 길이로 어림해요.
- **몸에 맞추기:** 동작은 관절 회전이 아니라 화면에서의 방향과 다리 길이의 배로 적혀 있어서, 2등신이든 7등신이든 같은 동작을 입혀요. 관절 한계를 넘지 않게 자르고, 디딘 발은 바닥에 붙들고, 바닥에 걸리는 몸과 무기는 들어 올려요.
- **흔들리는 것:** 망토, 치마, 리본, 긴 머리카락, 매단 등불은 이름을 보고 알아서 흔들리는 뼈를 달아요. `setup.json`의 `soft`로 바꿔요.
- **표정:** `head.png`와 같은 비율로 그린 머리 그림을 `setup.json`의 `faces`에 적으면 동작 중에 갈아 끼워요. 기본 동작이 부르는 이름은 `neutral`, `blink`, `serious`, `angry`, `smile`, `cheer`, `damaged`, `panic_gag`, `masked`예요 (`madirig motion list`에 뜻이 나와요). 다른 이름은 게임에서 `hero.face`로 직접 켜요.
- **밖에서 받은 동작:** `madirig motion import <파일.bvh|.glb|.gltf>`가 사람 동작을 옆모습 동작으로 바꿔요. 바꾼 파일을 `--motions`로 더해요. 받은 파일의 사용 조건은 직접 확인해 주세요. FBX와 압축된(meshopt) glTF는 읽지 못해요.

**합격은 이렇게 갈려요.** 검사마다 등급이 있어요.

- **오류:** 답으로 넘길 수 없어요. 출처가 있는 기준만 오류를 내요: 거꾸로 꺾인 팔꿈치와 무릎, 걷는 빠르기와 어긋나게 미끄러지는 발, 10% 넘게 늘어난 팔다리, 내보낸 파일이 원래 동작과 다른 것. 하나라도 있으면 종료 코드 2예요.
- **경고와 묻기:** `strips.webp`와 `motions.webp`를 보고 `answers.template.json`에 답해야 해요. 답하기 전에는 종료 코드 5예요. 동작이나 파츠 그림이 바뀌면 다시 물어요.
- **일부러 한 과장:** 점프 공격처럼 일부러 한 것은 동작 파일의 `allow`에 까닭과 함께 적은 것만 봐주고, 봐준 것은 모두 목록으로 보여 줘요. 거꾸로 꺾인 관절과 미끄러지는 걷기는 적어도 봐주지 않아요.

| 묶음 | 보는 것 |
| :--- | :--- |
| 관절 | 사람의 관절 범위, 말없이 잘라 낸 각도, 거꾸로 꺾인 팔꿈치와 무릎, 무릎을 펴고 든 다리, 손목 꺾임, 먼 길로 도는 키 |
| 발과 걷기 | 걷는 동안 두 발이 뜸, 같은 쪽 팔다리가 함께 나감, 빠르기와 발의 어긋남, 디딘 발이 뜨거나 묻힘, 든 허벅지, 골반의 오르내림, 절뚝거림, 제자리에서 미끄러짐 |
| 몸 | 멈춘 자세의 무게중심, 까닭 없이 뜬 몸, 떠서 누운 몸 |
| 이어짐 | 뼈 길이, 갑자기 튐, 되풀이하는 이음매, 다른 동작으로 섞이는 동안, 동작끼리의 바닥 높이와 자리 |
| 게임 | 때리기 전 준비 동작, 얼굴 가림, 손에서 벗어난 무기, 접힌 그림, 내보낸 파일 |

기준값과 출처는 `src/motion/rules.ts`의 `MOTION_LIMITS`에, 재는 방법을 정하는 값은 `MOTION_MEASURES`에 있어요. 출처를 찾지 못한 기준은 경고만 내요. 그 동작답게 자연스러운지, 표정, 천이 흔들리는 세기는 재지 않아요.

## 게임에서 쓰기

`game/` 폴더를 게임에 복사하고 이렇게 써요. WebGL이 되면 WebGL로, 안 되면 2D 캔버스로 그려요.

```js
import { createStage, load } from './game/madirig-player.mjs';
const stage = createStage(document.querySelector('canvas'));
const hero = stage.add(await load('./game/lumino.json'));
hero.x = 200; hero.y = 400; hero.height = 300;              // 발의 자리와 키 (화면 px)
hero.onEvent = name => { if (name === 'hit') { /* 때리는 순간 */ } };
hero.play('idle');
stage.start(dt => { /* 매 프레임 게임이 할 일 */ });
```

| 쓰는 법 | 하는 일 |
| :--- | :--- |
| `hero.play('attack_1', { then: 'idle' })` | 앞 동작에서 0.12초 동안 이어지며 시작하고, 끝나면 다음 동작으로 (`fade`, `speed`, `from`, `onEnd`도 있음) |
| `hero.flip = true`, `hero.alpha`, `hero.timeScale` | 왼쪽 보기, 투명도, 느린 화면이나 멈춤 |
| `hero.speed`, `hero.rootMotion = true` | 걷고 달리고 돌진할 때 발이 미끄러지지 않는 빠르기 (px/초), 알아서 x를 옮기기. 켜지 않으면 돌진과 마무리 공격도 제자리에서 해요 |
| `hero.weaponTip('R')`, `hero.bone('hand_L')` | 무기 끝과 뼈의 화면 자리. 맞았는지 보거나 효과를 붙일 때 |
| `hero.face = 'smile'` | 표정을 직접 정함 |
| `stage.camera` | 화면을 보는 자리 `{x, y, zoom, originX, originY}` |

게임에 이미 도는 고리가 있으면 `stage.start` 대신 `stage.update(dt)`와 `stage.render()`를 불러요. `createStage(canvas, { background: null })`이면 화면을 지우지 않고 게임이 그린 배경 위에 얹어요.

자기 그리기 방식이 있는 게임(Three.js 같은 것)은 재생기가 계산한 정점만 가져가면 돼요.

```js
const hero = character.actor();                 // stage 없이
hero.play('move'); hero.update(dt);
hero.positions;                                 // [x0, y0, x1, y1, ...] 매 프레임
character.uvs;                                  // 그림 자리 (0..1), 바뀌지 않음
hero.indices;                                   // 삼각형, 뒤에서 앞으로. hero.indexVersion이 바뀔 때만 다시 올리기
```

`rig.json` 자체를 읽는 `src/player/rig.ts`의 `RigPlayer`도 그대로 있어요. Spine 내보내기는 없어요.

## 아직 안 되는 것, 확인 못 한 것

- 손이 반대쪽 손으로 그려진 것(손바닥과 손등이 뒤집힘)은 계산으로 못 잡아요. 비서가 `debug/hands.webp`를 보고 답해야 잡혀요.
- 사람형, 오른쪽을 보는 3/4 옆모습 파츠만 다뤄요. 정면 파츠와 네발짐승은 없어요.
- 2048px 시트에 맞춰 다듬었어요. 같은 시트를 절반(1024px)으로 줄이면 기준 그림에서 손을 잘못 찾아 결과가 나빠졌어요.
- 기준 그림에서 팔은 자세가 달라 찾지 않아요. 뒷머리처럼 거의 가려진 파츠는 어림으로 놓고 보고서에 적어요.
- `run` 미리보기의 걷기는 리그를 확인하려는 동작이에요. 게임용 동작은 `animate`가 입혀요.
- 몸을 돌리는 동작(회전 베기)은 옆모습 그림 한 벌로는 그대로 보이지 않아요. 밖에서 받은 동작이 45도 넘게 돌면 알려 줘요.
- 소리와 타격 효과(화면 흔들림, 불꽃)는 재생기에 없어요. 때리는 순간만 알려 줘요.
- 게임 재생기와 `demo.html`을 실제 브라우저와 휴대폰에서 열어 보지 못했어요. 그리는 코드는 브라우저 밖에서 같은 명령을 받는 그리기 도구로만 돌려 봤어요.
- 묶음 `hoops`(고리)의 쓰러짐은 무릎을 꿇는 동작이라, 다리가 짧은 캐릭터에서 발끝이 키의 9~13%쯤 끌려요. 이때는 `발 미끄러짐` 경고가 나와요.
- 공중제비처럼 몸이 도는 동작은 다리가 관절 범위에 걸려 원래 동작과 달라져요.
- macOS와 Windows에서는 돌려 보지 못했어요 (Linux에서만 확인).

## 개발

```sh
npm test        # 빌드 후 테스트 (가짜 파츠 시트로 전체 흐름, 망가뜨린 입력, 답 파일 왕복, 결과 고정)
```

코드 구조는 `src/core`(순수 계산), `src/solve`(검수와 3안 고르기), `src/guide`(수정 가이드), `src/io`(이미지 입출력), `src/render`(그리기), `src/motion`(동작 입히기와 검사, 동작 파일 읽기), `src/player`(재생기), `src/cli`(명령), `motions/`(기본 동작)예요.
