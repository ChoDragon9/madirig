# madirig

파츠 이미지에서 스켈레탈 리그를 만드는 CLI예요. 이름은 마디(관절) + rig에서 왔어요.

단색 배경 파츠 시트 한 장을 주면 파츠를 나누고, 관절 자리를 찾고, 조립해서 검수하고, 가장 좋은 3안을 webp 미리보기와 함께 내요.
그림이 원인인 문제는 리그에서 때우지 않고 수정 가이드로 알려 줘요.

> 만드는 중이에요. 단계별 진행 상황은 `docs/PROGRESS.md`에 있어요.

## 설치

Node 22 이상이 필요해요.

```sh
git clone https://github.com/ChoDragon9/madirig.git
cd madirig
npm ci          # 설치하면서 빌드까지 해요
node bin/madirig.js doctor
```

## 명령

```sh
node bin/madirig.js --version
node bin/madirig.js doctor                       # 실행 환경 점검
node bin/madirig.js split <파츠 이미지> --out out/x  # 파츠 분리와 번호 그림
node bin/madirig.js explain SEAM_GAP             # 문제 코드의 뜻과 고치는 법
```

결과는 표준 출력에 JSON 한 덩어리로, 진행 글은 표준 오류로 나와요.

## 개발

```sh
npm test        # 빌드 후 테스트
```

코드 구조는 `src/core`(순수 계산), `src/io`(이미지 입출력), `src/render`(그리기), `src/player`(재생기), `src/cli`(명령)예요.
