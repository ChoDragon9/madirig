# models

## hand_landmark_full.tflite

손 그림이 오른손인지 왼손인지 가리는 데 쓰는 손 랜드마크 모델이에요 (`src/vision/handside.ts`).

- 만든 곳: Google MediaPipe (MediaPipe Hands의 손 랜드마크 모델, full 판)
- 라이선스: Apache License 2.0
- 받은 곳: npm 패키지 `@mediapipe/hands` 0.4.1675469240 안의 `hand_landmark_full.tflite` (바꾸지 않은 원본)
- sha256: `8c026882c9ec059ce0f8e75266bee5a9a23c341a40e0000df755374d3d1b9b68`
- 크기: 5.5 MB, 입력 224×224 RGB (0에서 1), 출력은 관절 21개의 자리, 손이 맞는 정도, 어느 쪽 손인지
- 모델 설명: https://developers.google.com/mediapipe/solutions/vision/hand_landmarker

madirig는 이 파일을 다른 프로그램 없이 직접 읽어 돌려요 (`src/vision/tflite.ts`). 네트워크를 쓰지 않아요.

원래는 사람 손 사진으로 배운 모델이에요. 그린 손에서도 사람 손처럼 그린 것은 잘 가리지만, 장갑, 갑옷, 괴물 손, 옆에서 본 손은 판정하지 못하는 일이 많아요. 그럴 때는 눈 확인 질문으로 넘어가요. 얼마나 맞는지 잰 값은 `docs/PROGRESS.md`에 있어요.

Apache License 2.0 전문은 이 폴더의 [`LICENSE`](LICENSE)에 있어요 (https://www.apache.org/licenses/LICENSE-2.0). 이 라이선스는 위 모델 파일에 대한 것이고, madirig 코드의 라이선스가 아니에요.
