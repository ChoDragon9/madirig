---
name: madirig
description: 파츠 이미지(단색 배경 시트나 투명 PNG 폴더)에서 스켈레탈 리그 3안과 webp 미리보기를 만든다. 사용자가 캐릭터 파츠를 리깅해 달라고 하거나 관절 자리를 잡아 달라고 할 때 쓴다.
---

# madirig 쓰는 법 (비서용)

madirig는 계산을 하고, 눈으로 봐야 하는 판단은 비서에게 물어요. 비서는 그림을 보고 답 파일을 채워 다시 실행해요.

## 순서

1. 환경 확인 (처음 한 번): `node bin/madirig.js doctor` 가 `"ok":true` 인지 봐요.
2. 실행: `node bin/madirig.js run <파츠 이미지> [--ref <전신 그림>] --out <폴더>`
   - 표준 출력의 마지막 줄이 결과 JSON이에요. 진행 글은 표준 오류로 나와요.
3. 종료 코드를 봐요.
   - **3 (needs_input):** `questions.json`의 질문을 읽고, `show`에 적힌 그림(`debug/numbered.webp`)을 직접 봐요. `answers.template.json`을 고쳐 `answers.json`으로 저장하고 `--answers <그 파일>`을 붙여 다시 실행해요.
   - **0 (ok):** 합격한 안이 있어요. `show`의 그림을 사용자에게 보여 주고 `REPORT.md`의 결론을 전해요.
   - **2 (below):** 안은 나왔지만 합격선 미달이에요. `fix_guide`가 있으면 그림을 고쳐야 한다는 뜻이에요. 리그 값을 손으로 고쳐 때우지 말고 요청서를 사용자에게 전해요.
   - **1:** `error` 글을 그대로 전해요.
4. 눈 확인: 결과가 나온 뒤 `pending_checks`가 비어 있지 않으면, `questions.json`에서 `blocking: false`인 질문을 읽고 그림을 본 뒤 `answers.json`의 `checks`에 답을 적어 다시 실행해요. 확신이 없으면 `unsure`로 두세요. 추측으로 `ok`를 적지 마세요.

묻지 않고 끝까지 가게 하려면 `--no-ask`를 붙여요. 이때 이름 없는 소품은 `prop_번호`로 남고, 눈 확인은 "확인 안 됨"으로 남아요.

## 답 파일

```json
{
  "parts":  { "4": "hat", "12": "staff", "13": "lantern" },
  "attach": { "hat": "head", "staff": "hand_R", "lantern": "staff" },
  "checks": { "hand_8_is": "left", "hand_9_is": "right", "hair": "ok", "view": "ok", "place_hair_back": "ok" },
  "nudge":  { "hair_back": { "dx": 0, "dy": -10, "scale": 1 } }
}
```

- `parts`: 번호 그림의 번호에 이름을 붙여요. 몸 파츠 이름은 `head, torso, arm_R, arm_L, hand_R, hand_L, leg_R, leg_L, hair_front, hair_back`. R은 화면 앞쪽(가까운 쪽), L은 뒤쪽이에요. 그 밖의 이름은 소품이에요.
- `attach`: 소품이 붙는 곳. 비워 두면 기준 그림에서 찾아요.
- `checks`: `hand_<번호>_is`는 `right | left | unsure`, `hair`는 `ok | swapped | unsure`, `view`는 `ok | mixed | unsure`, `place_<파츠>`는 `ok | wrong | unsure`.
  - `hand_<번호>_is`는 그 번호의 손 파츠가 오른손인지 왼손인지예요. 앞쪽 팔(`hand_R`, 캐릭터의 오른팔)에는 오른손, 뒤쪽 팔(`hand_L`)에는 왼손이 붙어야 해요. 두 손이 서로 반대면 도구가 바꿔 붙이고, 같은 쪽 손이 둘이면 그림 문제라 수정 가이드가 나와요.
  - `hair`의 `swapped`는 도구가 이름을 바꿔 붙여요. `mixed`는 그림 문제예요.
- `nudge`: 어림으로 놓은 파츠(`place_<파츠>`가 `wrong`)의 자리를 옮겨요.

형식 전체는 `node bin/madirig.js schema answers` 로 볼 수 있어요.

## 손 눈 확인하는 법

손이 오른손인지 왼손인지는 계산으로 가릴 수 없어요. 손등을 그린 그림과 손바닥을 그린 그림은 윤곽이 같아서요. 그래서 이 확인은 비서가 꼭 그림을 보고 해야 해요.

1. `debug/hands.webp`를 열어요. 왼쪽에 손 파츠가 크게, 오른쪽에 기준 그림이 있어요.
2. 손 파츠마다 따로 봐요. 손바닥이 보이는지(손금, 접힌 손가락 끝) 손등이 보이는지부터 정해요.
3. 손가락을 위로 세웠다고 생각하고 엄지가 어느 쪽인지 봐요.
   - 손바닥이 보이는 그림: 엄지가 오른쪽이면 오른손, 왼쪽이면 왼손.
   - 손등이 보이는 그림: 엄지가 왼쪽이면 오른손, 오른쪽이면 왼손.
4. 기준 그림에서 같은 팔의 손이 손등인지 손바닥인지 견줘 봐요.
5. 결과가 나온 뒤 `candidates/1/seams.webp`의 손목 그림에서 팔에 붙은 모습도 봐요.

어느 손이 무엇을 쥐고 있는지만 보고 답하지 마세요. 손 그림 자체를 봐야 해요. 확신이 없으면 `unsure`로 두세요.

어느 손이 어느 팔에 붙는지는 `parts`에서 정해요 (기준 그림에서 그 손이 달린 팔을 보고 `hand_R`, `hand_L`을 붙여요).

## 사용자에게 전할 것

- `compare.webp`: 세 안이 나란히 움직이는 그림. 왼쪽부터 1안, 2안, 3안.
- `REPORT.md`: 결론, 세 안의 차이, 관절별 검수 값, 문제와 고치는 법.
- `fix-guide/<이름>_다시_그림_요청.md`와 zip: 그림을 고쳐야 할 때만 나와요. 항목마다 표시 그림과 그림 AI에 넣을 프롬프트가 있어요.
- 문제 코드의 뜻: `node bin/madirig.js explain <코드>`

## 그림을 다시 받은 뒤

받은 그림(단색 배경이어도 됨)을 결과 폴더의 `parts/`에 같은 이름으로 덮어쓰고, 그 폴더로 다시 실행해요.

```sh
node bin/madirig.js run out/<이름>/parts --ref <전신 그림>
```

## 하지 말 것

- 합격선 미달인 리그의 값을 손으로 고쳐 합격처럼 전하지 마세요. 숫자와 그림을 그대로 전해요.
- `pending_checks`가 남았는데 "확인했다"고 전하지 마세요.
- 파츠 그림의 문제를 리그에서 뒤집거나 늘려 때우지 마세요. 수정 가이드를 전해요.
- 눈 확인을 작은 미리보기만 보고 답하지 마세요. 손은 `debug/hands.webp`에서 크게 보고 답해요.
