// 바5, 사2, 사8, 사11, 사12, 사14, 사15, 사16, 아5, 아6: "나중"이던 걷기와 점프 검사. 기준표(차례 7). 파일 입출력 없음.
//
// 거의 모두 사람을 잰 값을 옮겨 온 것이라 알림만 낸다. 2~3등신 캐릭터를 잰 연구는 찾지 못했다. 출처를 비워 둔 값은 임시.
import type { MotionLimit, Rule } from './rules.js';

export const GAIT2_RULES = {
  바5: { label: '편 무릎의 발목', grade: 'info' },
  사2: { label: '달리기의 뜨는 때', grade: 'info' },
  사8: { label: '디딘 무릎', grade: 'info', allow: 'crouch' },
  사11: { label: '걷는 빠르기와 다리 길이', grade: 'info' },
  사12: { label: '몸통 기울기와 머리 흔들림', grade: 'info', allow: 'crouch' },
  사14: { label: '걷기 보폭과 다리 길이', grade: 'info' },
  사15: { label: '걷기 골반 상하 움직임', grade: 'info' },
  사16: { label: '걷기 빈 팔 흔들림 폭', grade: 'info' },
  아5: { label: '점프 곡선', grade: 'warn', allow: 'midair' },
  아6: { label: '착지 무릎', grade: 'info' },
} as const satisfies Record<string, Rule>;

const EVGS = '영상으로 걸음을 보는 병원용 점수표 EVGS (눈으로 매긴 점수를 옮겨 씀)', LANDING = 'PMC5243232: 남자 20명이 22cm와 44cm에서 뛰어내린 자료';
const GEFF = 'Reitsma, Pollard (CMU-CS-06-161 4장): 사람 동작에서 어색함이 잘 안 보이던 중력의 예. 절대 한계가 아니라고 논문이 밝힘';
export const GAIT2_LIMITS = {
  ankleStraightLoaded: { rule: '바5', value: 40, unit: '도', about: '무릎을 편 채 디딘 발의 발목이 발등 쪽으로 굽은 각도', source: `${EVGS}: 디딤 때 40도 넘으면 지나침` },
  ankleStraightUp: { rule: '바5', value: 30, unit: '도', about: '무릎을 편 채 뗀 발의 발목이 발등 쪽으로 굽은 각도', source: `${EVGS}: 뗀 때 30도 넘으면 지나침` },
  duty: { rule: '사2', value: 0.5, unit: '배', about: '달릴 때 한 발이 땅에 닿아 있는 시간이 한 걸음에서 차지하는 몫', source: 'Novacheck 1998: 달리기에서는 한 걸음의 50%가 되기 전에 발끝이 떨어짐. 뜨지 않는 느린 달리기도 있어 알림만 (PMC8323463)' },
  stanceKnee: { rule: '사8', value: 50, unit: '도', about: '걸을 때 디딘 다리가 가장 펴진 순간의 무릎 굽힘', source: 'PMC5546236: 걷는 동안 가장 펴진 무릎이 50도를 넘으면 심하게 웅크린 걸음 (환자 자료를 디딤 때로 옮겨 씀)' },
  froude: { rule: '사11', value: 0.5, unit: '(프루드 수)', about: '걷는 빠르기² ÷ (중력 × 다리 길이)', source: 'Kram 외 1997 (JEB 200(4)): 사람은 0.5쯤에서 걷기를 달리기로 바꿈' },
  froudeBig: { rule: '사11', value: 1, unit: '(프루드 수)', about: '이보다 크면 크게 넘은 것으로 적음', source: 'Usherwood 2005 (PMC1617162): 곧은 다리로 걷는 모형의 이론 한계. 무릎이 굽은 걸음에는 그대로 맞지 않음' },
  trunkWalk: { rule: '사12', value: 15, unit: '도', about: '걸을 때 몸통이 기본 자세보다 앞으로 기운 각도 (한 바퀴 평균)', source: `${EVGS}: 디딤 때 15도 넘으면 뚜렷이 숙임` },
  trunkRun: { rule: '사12', value: 25, unit: '도', about: '달릴 때 몸통이 기본 자세보다 앞으로 기운 각도 (한 바퀴 평균)', basis: '달리는 사람들이 고른 기울기의 위쪽 끝이라는 보도자료 (eurekalert 771446). 원 논문은 확인하지 못함' },
  headSwing: { rule: '사12', value: 20, unit: '도', about: '한 바퀴 동안 머리가 화면 기준으로 흔들린 폭', source: 'Pozzo 외 1990 (BF00230842, 초록): 걷기와 달리기, 뛰기에서 땅 기준 머리 흔들림이 20도를 넘지 않음' },
  strideWalk: { rule: '사14', value: 1.4, unit: '다리 길이', about: '걷기 한 바퀴에 나아가는 거리 (두 걸음)', basis: '사용자 걷기 영상은 한 바퀴 약 0.93 다리 길이였다. 앞다리 들기 60도(사7)와 뒷다리 뻗기를 함께 봐도 두 발 간격이 이쯤을 넘으면 다리가 닿는 범위를 크게 벗어난다' },
  pelvisBob: { rule: '사15', value: 0.08, unit: '다리 길이', about: '걷는 동안 골반 높이가 오르내리는 폭', basis: '사용자 걷기 영상은 약 0.02 다리 길이였다. 보통 걷기의 몸 높이 변화보다 넉넉히 잡은 임시 기준' },
  armSwingWalk: { rule: '사16', value: 60, unit: '도', about: '걷는 동안 무기 없는 위팔 방향이 흔들리는 폭', basis: '사용자 걷기 영상의 빈 팔은 약 34도 흔들렸다. 연출로 크게 흔드는 경우를 막지 않게 넉넉히 잡은 임시 기준' },
  arcNoise: { rule: '아5', value: 0.01, unit: '키', about: '떠 있는 동안 이보다 적게 오르내린 것은 흔들림으로 봄' },
  arcWindow: { rule: '아5', value: 0.1, unit: '초', about: '오르다 이만큼 멈췄다가 다시 오르면 멈춘 것으로 셈' },
  gravityLow: { rule: '아5', value: 9, unit: 'm/s²', about: '점프 곡선에서 구한 중력의 아래쪽 (숫자만 적음)', source: GEFF },
  gravityHigh: { rule: '아5', value: 12.7, unit: 'm/s²', about: '점프 곡선에서 구한 중력의 위쪽 (숫자만 적음)', source: GEFF },
  landKnee: { rule: '아6', value: 27, unit: '도', about: '착지한 뒤 무릎이 가장 깊이 굽은 각도', basis: `${LANDING}. 22cm에서 편하게 내린 평균 51.3도에서 표준편차 12.3도의 두 배를 뺀 계산값` },
  landDrop: { rule: '아6', value: 0.129, unit: '키', about: '이보다 낮은 데서 내려온 착지는 견줄 자료가 없어 판정하지 않음', source: `${LANDING}. 낮은 쪽 22cm를 키 1.7m로 나눔` },
  landTime: { rule: '아6', value: 0.5, unit: '초', about: '닿은 뒤 이 시간 안에서 가장 깊은 무릎을 찾음' },
  landTogether: { rule: '아6', value: 0.1, unit: '초', about: '두 발이 이보다 벌어져 닿으면 한 발씩 내려온 것으로 봄' },
} as const satisfies Record<string, MotionLimit>;
