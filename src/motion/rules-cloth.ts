// 천1~천12: 천과 머리카락. 기준표. 파일 입출력 없음.
//
// 출처가 없는 값은 source를 비운다. 오류를 내는 검사에도 임시 값이 섞여 있다: 천2의 clothCalm과 천3의 clothRate는 경고만 가르고, 오류는 출처가 있거나 정의에서 나온 것만 낸다.
import type { MotionLimit, Rule } from './rules.js';

export const CLOTH_RULES = {
  천1: { label: '흔들림 계산이 터짐', grade: 'error' },
  천2: { label: '놓아둔 천이 멈추는지', grade: 'error' },
  천3: { label: '화면 빠르기와 되풀이에 따른 흔들림', grade: 'error' },
  천4: { label: '되풀이할 때 천의 이음매', grade: 'warn' },
  천5: { label: '시작할 때 저절로 튀는 천', grade: 'warn' },
  천6: { label: '천이 붙은 자리', grade: 'warn' },
  천7: { label: '늘어난 천', grade: 'warn', allow: 'stretch' },
  천8: { label: '몸을 뚫은 천', grade: 'warn' },
  천9: { label: '끝이 뿌리보다 먼저 움직임', grade: 'warn' },
  천10: { label: '길이에 맞는 흔들림 빠르기', grade: 'info' },
  천11: { label: '흔들리는 뼈 줄의 구조', grade: 'error' },
  천12: { label: '이웃한 줄의 엇갈림', grade: 'ask' },
} as const satisfies Record<string, Rule>;

const SEEN = '1px은 캐릭터가 가장 크게 보일 때 보이는 크기에서 빌려 온 값이고, 천에서 얼마부터 거슬리는지 잰 연구는 찾지 못함';
const FABRIC = '직물이 가장 많이 늘어나는 정도가 10%쯤이라는 값을 옮김 (Provot 1995, graphicsinterface.org/wp-content/uploads/gi1995-17.pdf). 머리카락과 만화의 천에는 맞는지 모름';
export const CLOTH_LIMITS = {
  clothFinite: { rule: '천1', value: 0, unit: '개', about: '흔들리는 뼈의 자리에서 숫자가 아니거나 끝없이 큰 값', source: '정의: 하나라도 있으면 그릴 수 없다' },
  clothStable: { rule: '천1', value: 1, unit: '배', about: '계산 간격이 이 재생기 계산법의 안정 한계에 견줘 얼마나 큰지 (경고)', source: '떨림 빠르기 × 간격의 한계는 계산법마다 다르다. 감쇠 없는 Verlet은 2 (arXiv 1711.05337). 이 재생기는 속도를 먼저 고치는 semi-implicit Euler라 특성식에서 2(√(1+ζ²)-ζ)로 구함' },
  clothCalm: { rule: '천2', value: 0.98, unit: '배', about: '놓아둔 천의 가장 빠른 때의 운동에너지가 앞 주기에 견줘 남은 정도 (경고)', basis: '줄어야 한다는 방향만 있음 (gafferongames.com/post/integration_basics). 여유 2%는 우리가 정함' },
  clothSame: { rule: '천3', value: 0, unit: 'px', about: '같은 동작을 두 번 돌린 결과의 차이', source: '정의: 같은 입력과 같은 간격이면 결과가 완전히 같아야 한다 (gafferongames.com/post/fix_your_timestep)' },
  clothRate: { rule: '천3', value: 1, unit: 'px', about: '초당 30장과 60장으로 돌린 천의 자리 차이 (경고)', basis: `화면 빠르기가 바뀌면 물리도 바뀐다는 것은 Spine 안내서(esotericsoftware.com/spine-physics-constraints). ${SEEN}` },
  clothSeam: { rule: '천4', value: 1, unit: 'px', about: '한 바퀴 돈 뒤 천의 자리 차이 (붙은 자리의 이동은 뺌)', basis: `물리는 처음과 끝이 맞는다는 보장이 없음 (Spine 포럼 25169). ${SEEN}` },
  clothStart: { rule: '천5', value: 1, unit: 'px', about: '몸이 멈춰 있는 첫 구간에 천이 저절로 움직인 거리', basis: `이런 문제가 있다는 것만 Live2D 안내서(cubism-sdk-manual/stabilize-physics). ${SEEN}` },
  clothRoot: { rule: '천6', value: 1, unit: 'px', about: '붙은 자리가 몸에서 본 제자리에서 벗어난 거리', basis: `붙어 있어야 한다는 것은 정의. ${SEEN}` },
  clothStretch: { rule: '천7', value: 1.1, unit: '배', about: '흔들리는 마디의 길이', basis: FABRIC },
  clothStretchNote: { rule: '천7', value: 1.01, unit: '배', about: '마디의 길이가 이보다 늘어나면 숫자를 적어 둠', basis: FABRIC },
  clothInside: { rule: '천8', value: 1, unit: 'px', about: '정해 둔 몸 모양 안으로 들어간 깊이', basis: `겹침의 정의는 VRM 규격(VRMC_springBone 1.0). ${SEEN}` },
  clothLead: { rule: '천9', value: 1, unit: '프레임', about: '끝이 뿌리보다 먼저 움직인 시간', basis: '늘어진 것은 뒤따라온다는 방향만 있음 (evl.uic.edu/ralph/508S99/follow.html)' },
  clothSlow: { rule: '천10', value: 2, unit: '배', about: '한 번 흔들리는 시간이 같은 길이 막대 진자보다 긴 정도 (알림)', basis: '주기 2π√(2L/3g)는 OpenStax University Physics 15.4. 배수는 우리가 정함' },
  clothFast: { rule: '천10', value: 0.5, unit: '배', about: '한 번 흔들리는 시간이 같은 길이 막대 진자보다 짧은 정도 (알림)', basis: '주기 2π√(2L/3g)는 OpenStax University Physics 15.4. 배수는 우리가 정함' },
  clothChain: { rule: '천11', value: 0, unit: '건', about: '끊기거나 도는 줄, 두 줄이 함께 움직이는 뼈, 길이 0인 마디', source: 'VRM 규격 VRMC_springBone 1.0: 앞 관절이 다음 관절의 조상이어야 하고, 한 관절이 두 줄에 들면 안 된다. 길이 0은 방향이 없으니 정의상 틀림' },
  clothCross: { rule: '천12', value: 0, unit: '장', about: '이웃한 줄의 앞뒤 순서가 기본 자세와 뒤집힌 장 수' },
} as const satisfies Record<string, MotionLimit>;

/** 재는 방법을 정하는 값. */
export const CLOTH_MEASURES = {
  clothLaps: { value: 8, unit: '바퀴', about: '도는 동작에서 천의 처음과 끝이 맞을 때까지 많아야 이만큼 돌려 본다' },
  clothStill: { value: 0.1, unit: 'px', about: '몸의 관절이 시작한 자리에서 이보다 적게 움직였으면 몸이 멈춰 있는 것으로 본다' },
  clothSwing: { value: 3, unit: '도', about: '마디가 이보다 적게 돌면 끝이 늦는지 판정하지 않는다' },
  clothAlike: { value: 0.6, unit: '상관', about: '이웃한 두 마디의 움직임이 이만큼 닮지 않으면 늦은 시간을 정하지 않는다' },
  clothCalmTime: { value: 20, unit: '초', about: '놓아둔 천을 많아야 이만큼 지켜본다' },
} as const satisfies Record<string, MotionLimit>;
