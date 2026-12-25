// 자6, 자7, 자8, 차5, 차6, 차7: "나중"이던 이어짐과 연출 검사. 숫자와 출처는 "madirig 차례 7: 기준과 출처"(2026-12-26)를 따른다. 파일 입출력 없음.
import type { MotionLimit, Rule } from './rules.js';

export const ACT2_RULES = {
  자6: { label: '빠른 동작의 앞뒤 그림 겹침', grade: 'info', allow: 'smear' },
  자7: { label: '게임에서 트는 배속', grade: 'warn', allow: 'tempo' },
  자8: { label: '멈춘 팔다리', grade: 'info' },
  차5: { label: '맞는 순간과 반응', grade: 'warn' },
  차6: { label: '검은 그림자로 본 공격', grade: 'info' },
  차7: { label: '왼쪽을 볼 때 바뀌는 것', grade: 'warn' },
} as const satisfies Record<string, Rule>;

const LASSETER = '방향만 Lasseter 1987 (ics.uci.edu/~fowlkes/class/ics162/exercises/lasseter.pdf)', HANDZIC = 'Handzic, Reed 2015 (PMC4342886)';
export const ACT2_LIMITS = {
  tipMove: { rule: '자6', value: 12, unit: 'px', about: '화면의 앞뒤 두 장에서 끝부분이 옮겨간 거리', basis: '점무늬 실험의 15분각을 옮겨 쓴 값이라 칼이나 팔에서 잰 것이 아니다 (PMC6835859)' },
  tipShare: { rule: '자6', value: 1 / 3, unit: '회전점에서 끝까지의 몫', about: '끝부분으로 보는 길이. 이만큼이 앞뒤 두 장에서 전혀 안 겹치는지 본다', basis: `${LASSETER}: 앞뒤 장의 그림이 겹치거나 거의 닿아야 한다. 몫은 우리가 정함` },
  screenRate: { rule: '자6', value: 60, unit: '장/초', about: '화면에 나오는 장수로 가정한 값' },
  tempo: { rule: '자7', value: 0.2, unit: '배', about: '만든 빠르기에서 벗어난 정도 (알림)', source: 'Epic Games 기술 블로그 (Adapting Lyra Animation to Your UE5 Game): 업계 표준은 배속과 보폭 늘리기를 합쳐 최대 15~20%. 걷고 뛰는 3D 동작에서 옮김' },
  tempoGait: { rule: '자7', value: 0.5, unit: '배', about: '걷기와 달리기가 만든 빠르기에서 벗어난 정도 (경고)', source: `${HANDZIC}: 걸음의 박자를 50% 바꾸면 알아채고, 25%는 가려내지 못함` },
  frozen: { rule: '자8', value: 1, unit: '도', about: '움직인다고 적어 둔 팔다리의 관절이 동작 내내 돈 폭', source: 'animsmith의 frozen-bone 기본값 1.0도 (도구의 관행, 고른 까닭은 적혀 있지 않음)' },
  armStill: { rule: '자8', value: 5, unit: '도', about: '걷고 달릴 때 빈 팔의 어깨가 흔들리는 폭', basis: '팔 흔들림을 재는 연구가 센서의 한계로 고른 가장 작은 폭 (PMC7590046). 이상해 보이는 값이 아니다' },
  react: { rule: '차5', value: 0.15, unit: '초', about: '맞는 순간과 맞는 쪽의 자세가 처음 바뀐 때의 차이 (적어 둔 히트스톱은 뺌)', source: 'Hoyet, McDonnell, O\'Sullivan 2012, Push it real 초록: 150ms 넘게 어긋나면 받아들인 사람이 절반이 안 되고, 이른 것과 늦은 것이 똑같이 눈에 띔. 밀고 밀리는 3D 동작에서 옮김' },
  reactMove: { rule: '차5', value: 1, unit: 'px', about: '맞는 쪽의 그림이 서기 자세에서 이만큼 벗어나면 바뀐 것으로 봄' },
  shadow: { rule: '차6', value: 0, unit: '배', about: '맞는 순간에 때리는 손, 발, 무기가 나머지 몸의 윤곽 밖으로 나온 몫', basis: `${LASSETER}: 동작은 그림자로도 보이게. 얼마나 나와야 읽히는지는 찾지 못함` },
  shadowEdge: { rule: '차6', value: 1, unit: 'px', about: '윤곽에서 이만큼 안으로 삐져나온 것은 나온 것으로 치지 않음' },
  mirrored: { rule: '차7', value: 0, unit: '개', about: '왼쪽을 볼 때 그대로여야 한다고 적어 둔 파츠 가운데 뒤집힌 것', source: '정의: 사용자가 적어 둔 답과 견주는 것이라 다른 것이 하나도 없어야 한다' },
} as const satisfies Record<string, MotionLimit>;
