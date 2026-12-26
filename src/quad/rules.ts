// 네발 동물 동작 검사의 기준표. 번호, 숫자, 출처는 "madirig 차례 7: 기준과 출처" 4장을 따른다. 파일 입출력 없음.
//
// source가 없는 숫자는 임시다: 불합격을 내지 않는다. '옮김'은 출처가 있지만 다른 상황(사람, 다른 품종)에서 잰 값이다.
import type { Grade, Limit } from '../core/verdict.js';
import { MOTION_LIMITS } from '../motion/rules.js';

/** grade는 이 검사가 낼 수 있는 가장 무거운 판정. contact는 발이 땅에 닿은 프레임에 기대는 검사: 닿은 때를 어림했으면 묻기까지만 낸다. */
export interface QuadRule { label: string; grade: Grade; source: string; contact?: true }
export const QUAD_RULES = {
  네1: { label: '네 다리', grade: 'error', source: '정의: 네발은 다리 넷으로 걷는 동물 (schoolofmotion.com/blog/how-to-rig-quadrupeds-animation). 앞쪽과 먼 쪽, 그리는 순서는 설계 규칙' },
  네2: { label: '발 딛는 법', grade: 'warn', contact: true, source: 'en.wikipedia.org/wiki/Digitigrade' },
  네3: { label: '관절이 꺾이는 방향', grade: 'error', source: 'ncstate.pressbooks.pub/unit2musculoskeletal/?p=775, line-of-action.com/digitrade-animals-dont-have-backward-knees. 팔꿈치 방향은 출처 없이 유도' },
  네4: { label: '평보의 발 순서', grade: 'error', contact: true, source: 'PMC3515592' },
  네5: { label: '속보와 측대보의 짝', grade: 'error', contact: true, source: 'PMC6826507 (승마용 말)' },
  네6: { label: '구보와 습보의 순서', grade: 'error', contact: true, source: 'animalrangeextension.montana.edu/equine/locomotion.html, madbarn.com 구보 초록' },
  네7: { label: '좌우 발이 번갈아 딛는 간격', grade: 'warn', contact: true, source: 'comptes-rendus crvi.2003.11.005' },
  네8: { label: '디딤 비율', grade: 'error', contact: true, source: 'PMC5599235, 개 PMC5015230' },
  네9: { label: '땅에 있는 발의 수', grade: 'error', contact: true, source: 'PMC6826507' },
  네10: { label: '디딘 발의 미끄러짐', grade: 'warn', contact: true, source: 'mprazak.info/assets/sca2011.pdf (옮김: 두 발 인형 실험)' },
  네11: { label: '빠르기와 다리 길이', grade: 'warn', source: 'madbarn.com 말의 평보-속보 전환 (재인용)' },
  네12: { label: '관절 각도', grade: 'warn', source: 'fvets.2019.00424 표 2 (프렌치 불도그 20마리)' },
  네13: { label: '말의 무릎과 비절', grade: 'warn', source: 'open.lib.umn.edu/largeanimalanatomy/chapter/pelvic-limb' },
  네14: { label: '머리와 등의 움직임', grade: 'info', source: 'PMC7071056 (합격선 없음)' },
  네15: { label: '발이 땅에 닿은 때', grade: 'ask', source: '정의: 적어 준 접지 프레임. 없으면 키의 0.76%로 어림 (임시, 사람 값을 옮김)' },
  네16: { label: '앞쪽 다리와 먼 쪽 다리의 뒤바뀜', grade: 'ask', source: '방법만 SORT (arxiv.org/abs/1602.00763). 절반이라는 선은 임시' },
} as const satisfies Record<string, QuadRule>;
export type QuadRuleId = keyof typeof QUAD_RULES;
export const QUAD_IDS = Object.keys(QUAD_RULES) as QuadRuleId[];

const moved = (key: 'slowWarn' | 'fastWarn'): Limit => ({ value: MOTION_LIMITS[key].value, unit: '배', about: MOTION_LIMITS[key].about, source: `옮김: ${MOTION_LIMITS[key].source}` });
export const QUAD_LIMITS = {
  touch: { value: 0.0076, unit: '키', about: '접지 프레임이 없을 때 발이 이만큼 가까우면 닿은 것으로 봄', basis: '사람이 걸을 때 발끝 높이 평균 1.29cm (Winter 1992)를 키 1.7m로 나눔' },
  backClear: { value: 22, unit: '도', about: '이보다 많이 반대로 꺾여야 뚜렷하다고 봄', source: `옮김: 사람 팔꿈치가 가장 많이 뒤로 꺾인 값, ${MOTION_LIMITS.elbowBack.source}. 개의 무릎, 팔꿈치, 비절의 평균+편차 2배(8, 16, 22도)보다 작지 않음` },
  backSd: { value: 2, unit: '편차', about: '평균에서 표준편차의 몇 배까지 봐줄지' },
  tie: { value: 1, unit: '프레임', about: '이 안의 차이는 순서를 가리지 못함', source: '정의: 한 프레임보다 짧은 때는 적혀 있지 않다' },
  trot: { value: 0.5, unit: '주기', about: '속보의 앞발 늦음', source: 'PMC6826507: 0.50 (0.44~0.56)' },
  pace: { value: 0, unit: '주기', about: '측대보의 앞발 늦음', source: 'PMC6826507: 0 (-0.06~0.06)' },
  pairWidth: { value: 0.06, unit: '주기', about: '짝을 이룬 두 발의 시간 차이', source: 'PMC6826507' },
  canterWidth: { value: 0.06, unit: '주기', about: '구보와 폴짝 뛰기에서 함께 닿는 두 발의 차이', basis: '속보의 폭을 빌림' },
  half: { value: 0.05, unit: '주기', about: '좌우 발의 간격이 절반에서 벗어난 정도', source: 'comptes-rendus crvi.2003.11.005: 50% ± 5%' },
  dutyBad: { value: 0.5, unit: '주기', about: '평보의 디딤 비율 (오류)', source: 'PMC5599235: 평보는 0.5보다 커야 함' },
  dutyWarn: { value: 0.56, unit: '주기', about: '평보의 디딤 비율 (경고)', basis: '개 뒷발 평균 60.13% - 편차 2.05%의 2배 (PMC5015230). 2배는 임시' },
  dutyLow: { value: 0.6, unit: '주기', about: '흔한 평보의 아래쪽', source: 'PMC5599235' },
  dutyHigh: { value: 0.75, unit: '주기', about: '흔한 평보의 위쪽', source: 'PMC5599235' },
  airborne: { value: 0, unit: '발', about: '평보에서 땅에 있는 발', source: 'PMC6826507: 평보에는 공중에 뜨는 때가 없음' },
  support: { value: 2, unit: '발', about: '평보에서 땅에 있는 발', source: 'montana.edu 말의 걸음: 두세 발이 늘 땅에 있음' },
  flight: { value: 1, unit: '번', about: '구보와 습보에서 네 발이 뜨는 때', source: 'montana.edu 말의 걸음' },
  slowWarn: moved('slowWarn'),
  fastWarn: moved('fastWarn'),
  froudeInfo: { value: 0.35, unit: '', about: '말이 평보에서 속보로 바꾸는 프루드 수', source: 'madbarn.com 말 전환 (재인용)' },
  froudeWarn: { value: 1, unit: '', about: '평보의 이론 상한', source: 'en.wikipedia.org/wiki/Transition_from_walking_to_running' },
  apart: { value: 10, unit: '도', about: '말의 무릎과 비절이 따로 움직인 양' },
  still: { value: 0.2, unit: '배', about: '말의 무릎과 비절 가운데 하나가 다른 하나의 이만큼도 함께 움직이지 않으면 그대로라고 봄', basis: 'fvets.2021.761500: 헤엄치는 말의 무릎 50.9도, 비절 110.7도 (0.46배), 손으로 굽혔을 때 60.9도, 110.2도 (0.55배). 걸을 때의 값은 찾지 못했고, 0.46의 절반보다 작게 잡은 것' },
  swap: { value: 0.5, unit: '배', about: '뒤바꿔 읽은 거리 ÷ 그대로 읽은 거리' },
} as const satisfies Record<string, Limit>;

/** 관절의 안쪽 각: 위 점, 관절, 아래 점. tip은 정상으로 굽을 때 꺾인 끝이 가리키는 쪽 (앞 1, 뒤 -1). 굽힘과 폄은 [평균, 표준편차]. 어깨와 엉덩이의 방향은 유도한 것. */
export const ANGLES = {
  shoulder: { ko: '어깨', leg: 'fore', from: 'scapula', to: 'elbow', tip: 1, flex: [51, 8], ext: [160, 19] },
  elbow: { ko: '팔꿈치', leg: 'fore', from: 'shoulder', to: 'carpus', tip: -1, flex: [51, 13], ext: [174, 11] },
  carpus: { ko: '앞발목', leg: 'fore', from: 'elbow', to: 'fetlock', tip: 1, flex: [32, 7], ext: [204, 8] },
  hip: { ko: '엉덩이', leg: 'hind', from: 'pelvis', to: 'knee', tip: -1, flex: [58, 10], ext: [181, 7] },
  knee: { ko: '무릎', leg: 'hind', from: 'hip', to: 'hock', tip: 1, flex: [58, 8], ext: [172, 8] },
  hock: { ko: '비절', leg: 'hind', from: 'knee', to: 'fetlock', tip: -1, flex: [40, 6], ext: [188, 7] },
} as const;
export type AngleName = keyof typeof ANGLES;
/** 네3이 방향을 보는 관절. 이 관절의 폄은 네12에서 다시 묻지 않는다. */
export const DIRECTED: readonly AngleName[] = ['elbow', 'knee', 'hock'];
