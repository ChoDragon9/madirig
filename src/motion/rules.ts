// 동작 검사의 기준표. 검사 번호와 숫자, 출처는 "madirig 검사 기준표"(2026-12-25)를 그대로 따른다. 파일 입출력 없음.
//
// 고칠 때는 여기 숫자와 출처, tests/motion-check.test.ts에 못 박은 값을 함께 고친다. 출처를 찾지 못한 값은 source를 비워 두고, 그런 값은 불합격을 내지 않는다.

import { Grade, GRADE_KO } from '../core/verdict.js';
import { MAX_SCREEN_HEIGHT } from '../core/screen.js';
import { GAIT2_LIMITS, GAIT2_RULES } from './rules-later-gait.js';
import { ACT2_LIMITS, ACT2_RULES } from './rules-later-act.js';
import { FACE_LIMITS, FACE_RULES } from './rules-face.js';
import { CLOTH_LIMITS, CLOTH_MEASURES, CLOTH_RULES } from './rules-cloth.js';
/** 틀렸을 때 어떻게 하는지. 리그 검사와 같은 등급을 쓴다: error 불합격, warn과 ask 그림을 보고 답해야 합격, info 숫자만 적기. */
export type { Grade };
export const GRADE_NAMES = GRADE_KO;

/** 표의 검사 하나. grade는 이 검사가 낼 수 있는 가장 무거운 판정. */
export interface Rule { label: string; grade: Grade; /** 동작 파일의 allow에 적으면 봐주는 이름. 없으면 적어도 봐주지 않는다. */ allow?: string }
export const MOTION_RULES = {
  마3: { label: '키 사이에서 먼 길로 돎', grade: 'warn', allow: 'spin' },
  마4: { label: '내보낸 파일의 그림', grade: 'error' },
  바1: { label: '사람의 관절 범위', grade: 'warn' },
  바2: { label: '말없이 잘라 낸 각도', grade: 'warn' },
  바3: { label: '거꾸로 꺾인 팔꿈치와 무릎', grade: 'error' },
  바4: { label: '무릎을 편 채 든 다리', grade: 'warn', allow: 'kick' },
  바6: { label: '손목 꺾임', grade: 'warn' },
  사1: { label: '걷는 동안 두 발이 뜸', grade: 'warn', allow: 'float' },
  사3: { label: '팔과 다리의 엇갈림', grade: 'warn' },
  사4: { label: '걸을 때 발 미끄러짐', grade: 'error' },
  사5: { label: '디딘 발이 떠 있음', grade: 'warn' },
  사6: { label: '바닥 아래로 내려감', grade: 'warn' },
  사7: { label: '걸을 때 든 허벅지', grade: 'warn' },
  사9: { label: '걸을 때 몸이 높아지는 때', grade: 'warn', allow: 'limp' },
  사10: { label: '왼발과 오른발의 걸음 차이', grade: 'warn', allow: 'limp' },
  사13: { label: '제자리에서 발 미끄러짐', grade: 'warn' },
  다9: { label: '확인한 범위 밖의 각도', grade: 'error' },
  라2: { label: '접힌 그림', grade: 'error' },
  아1: { label: '멈춘 자세의 무게중심', grade: 'warn' },
  아3: { label: '까닭 없이 뜬 몸', grade: 'warn', allow: 'float' },
  아4: { label: '쓰러진 몸과 바닥', grade: 'warn' },
  자1: { label: '뼈 길이의 변화', grade: 'error', allow: 'stretch' },
  자2: { label: '갑자기 튐', grade: 'warn' },
  자3: { label: '되풀이하는 동작의 이음매', grade: 'warn' },
  자4: { label: '동작이 섞이는 동안의 자세', grade: 'warn' },
  자5: { label: '동작끼리의 바닥과 자리', grade: 'warn' },
  차1: { label: '때리기 전 준비 동작', grade: 'warn', allow: 'quick' },
  차2: { label: '얼굴 가림', grade: 'warn', allow: 'cover' },
  차3: { label: '손에 쥔 무기', grade: 'warn', allow: 'release' },
  차4: { label: '움직이는 동안의 앞뒤', grade: 'ask' },
  ...GAIT2_RULES,
  ...ACT2_RULES,
  ...FACE_RULES,
  ...CLOTH_RULES,
} as const satisfies Record<string, Rule>;
export type RuleId = keyof typeof MOTION_RULES;
export const RULE_IDS = Object.keys(MOTION_RULES) as RuleId[];

/** 일부러 한 과장. 동작 파일의 allow에 이 이름과 까닭을 적은 것만 봐주고, 봐준 것은 결과에 모두 적는다. */
export const ALLOWS: Record<string, string> = {
  float: '뛰어오르거나 마법으로 떠 있는 동작', stretch: '팔다리를 일부러 늘리거나 줄이는 연출', limp: '다리를 저는 연출', spin: '팔이나 무기를 한 바퀴 돌리는 연출',
  kick: '무릎을 편 채 높이 차는 발차기', quick: '준비가 짧은 빠른 잽', cover: '얼굴 앞을 막는 자세', release: '무기를 놓거나 던지는 동작', mixed: '쓴웃음처럼 일부러 섞은 표정',
  midair: '이단 점프, 공중 대시, 벽 차기, 떠오르는 공격처럼 공중에서 다시 떠오르는 동작', crouch: '몸을 낮추거나 숙이고 걷는 연출',
  smear: '잔상이나 속도선을 그려 넣은 빠른 동작', tempo: '느린 장면처럼 일부러 바꾼 배속',
};
export interface Allowance { rule: string; why: string }
/** allow에 적은 것을 살핀다. 모르는 이름과 까닭 없는 것은 받지 않는다. */
export function validateAllow(x: unknown): string[] {
  if (x === undefined) return []; if (!Array.isArray(x)) return ['allow는 목록이어야 해요.'];
  return x.flatMap((a: Partial<Allowance>) => [
    ...(typeof a?.rule === 'string' && Object.hasOwn(ALLOWS, a.rule) ? [] : [`allow에 모르는 이름이 있어요: ${String(a?.rule)}. 쓸 수 있는 것: ${Object.keys(ALLOWS).join(', ')}`]),
    ...(typeof a?.why === 'string' && a.why.trim().length >= 2 ? [] : [`allow의 ${String(a?.rule)}에 까닭(why)을 적어 주세요.`]),
  ]);
}

/** 기준 하나. source가 없으면 임시 기준이다. basis는 참고했지만 합격선의 출처는 아닌 글. */
export interface MotionLimit { rule?: RuleId; value: number; unit: string; about: string; source?: string; basis?: string }

const CDC = '미국 CDC 관절 각도 자료, 2~69살 674명에서 가장 크게 움직인 사람의 값 (stacks.cdc.gov/view/cdc/153156)', CFR = '미국 연방규정 38 CFR 4.71a의 보통 범위', AAOS = 'AAOS 관절 각도표를 옮겨 실은 논문 부록 (재인용)';
const PRAZAK = 'Pražák, Hoyet, O\'Sullivan 2011, Perceptual evaluation of footskate cleanup (SCA)', HARRISON = 'Harrison 외 2004, 팔다리 길이가 변하는 것을 알아채는 값', PHYS = 'PhysDiff (arXiv 2212.02500)가 뜨거나 묻힌 것으로 세는 5mm를 키 1.7m로 나눔. 사람이 알아채는 값이 아니라 관행';
const PX = '화면 1px은 팔 길이에서 1.28분각이고 보통 시력이 가려내는 1분각에 가까움 (W3C CSS reference pixel, PMC8523788)';
export const MOTION_LIMITS = {
  turn: { rule: '마3', value: 180, unit: '도', about: '한 키에서 다음 키까지 돈 각도', source: '같은 자세로 가는 두 길 가운데 짧은 쪽은 늘 180도 안쪽' },
  exportShift: { rule: '마4', value: 1, unit: 'px', about: '내보낸 파일의 점이 제일 크게 보일 때 옮겨간 거리', source: PX },
  exportFine: { rule: '마4', value: 1 / 18000, unit: '키', about: '이보다 많이 옮겨가면 숫자를 적어 둠', source: 'Animation Compression Library의 기본 허용 오차 0.01cm를 키 180cm로 나눔' },
  atlas: { rule: '마4', value: 0.2, unit: '점의 몫', about: '모은 그림에서 파츠의 색이 원래 그림과 다르게 보이는 곳 (표에 없던 것)' },
  elbowFlex: { rule: '바1', value: 166, unit: '도', about: '팔꿈치 굽힘', source: CDC },
  kneeFlex: { rule: '바1', value: 164, unit: '도', about: '무릎 굽힘', source: CDC },
  hipFlex: { rule: '바1', value: 159, unit: '도', about: '허벅지를 앞으로 든 각도', source: CDC },
  hipBack: { rule: '바1', value: 42, unit: '도', about: '허벅지를 뒤로 뻗은 각도', source: CDC },
  shoulderUp: { rule: '바1', value: 192, unit: '도', about: '팔을 앞으로 들어 넘긴 각도', source: CDC },
  ankleUp: { rule: '바1', value: 48, unit: '도', about: '바닥에서 뗀 발의 발목을 발등 쪽으로 굽힌 각도', source: CDC },
  ankleLoaded: { rule: '바1', value: 60, unit: '도', about: '디딘 발의 발목을 발등 쪽으로 굽힌 각도', source: 'Koshino 외 2024 (PMC10837980): 발을 딛고 앞으로 숙이며 잰 안 다친 쪽 발목 82명의 평균 47.7도에 표준편차 6.3도의 두 배를 더한 값' },
  ankleDown: { rule: '바1', value: 90, unit: '도', about: '발목을 발끝 쪽으로 편 각도', source: CDC },
  neck: { rule: '바1', value: 45, unit: '도', about: '목이 앞뒤로 굽은 각도', source: CFR },
  trunkFront: { rule: '바1', value: 90, unit: '도', about: '몸통을 앞으로 굽힌 각도', source: CFR },
  trunkBack: { rule: '바1', value: 30, unit: '도', about: '몸통을 뒤로 젖힌 각도', source: CFR },
  cut: { rule: '바2', value: 0.5, unit: '도', about: '받은 동작에서 잘라 낸 각도. 반올림보다 크면 모두 알린다', source: '받은 동작과 나온 동작이 다르면 알려야 함' },
  backWarn: { rule: '바3', value: 10, unit: '도', about: '팔꿈치나 무릎이 거꾸로 꺾인 각도 (경고)', source: 'Beighton 기준: 10도 넘게 뒤로 꺾이면 과신전 (PMC12297819)' },
  elbowBack: { rule: '바3', value: 22, unit: '도', about: '팔꿈치가 거꾸로 꺾인 각도 (오류)', source: CDC },
  kneeBack: { rule: '바3', value: 19, unit: '도', about: '무릎이 거꾸로 꺾인 각도 (오류)', source: CDC },
  straightLeg: { rule: '바4', value: 115, unit: '도', about: '무릎을 편 채 다리를 든 각도', source: 'BMC Musculoskelet Disord 15:223: 남자 79.4±17.8도, 여자 89.4±12.4도. 백 명에 두세 명만 넘는 값' },
  wristFlex: { rule: '바6', value: 80, unit: '도', about: '손목 굽힘', source: AAOS },
  wristExt: { rule: '바6', value: 70, unit: '도', about: '손목 폄', source: AAOS },
  flight: { rule: '사1', value: 0.06, unit: '초', about: '걷는 동안 두 발이 함께 뜬 시간', source: '경보 심판의 85%가 넘게 알아챈 시간 (Frontiers in Sports and Active Living 2019, fspor.2019.00009)' },
  armPhase: { rule: '사3', value: 90, unit: '도', about: '같은 쪽 팔과 다리의 박자 차이', source: '사람은 153~156도 어긋남 (PMC9284669). 함께 가는 0도와 엇갈리는 180도의 가운데' },
  slowWarn: { rule: '사4', value: 0.016, unit: '배', about: '몸이 발보다 느린 정도 (경고)', source: `${PRAZAK}: 격자 바닥에서 알아챈 값` },
  fastWarn: { rule: '사4', value: 0.028, unit: '배', about: '몸이 발보다 빠른 정도 (경고)', source: `${PRAZAK}: 격자 바닥에서 알아챈 값` },
  slowBad: { rule: '사4', value: 0.029, unit: '배', about: '몸이 발보다 느린 정도 (오류)', source: `${PRAZAK}: 무늬 없는 바닥에서도 알아챈 값` },
  fastBad: { rule: '사4', value: 0.115, unit: '배', about: '몸이 발보다 빠른 정도 (오류)', source: `${PRAZAK}: 무늬 없는 바닥에서도 알아챈 값` },
  soleGap: { rule: '사5', value: 0.003, unit: '키', about: '디딘 발바닥과 바닥 사이의 틈', source: PHYS },
  soleSink: { rule: '사6', value: 0.003, unit: '키', about: '서고 걷고 달릴 때 발이 바닥에 묻힌 깊이', source: PHYS },
  floor: { rule: '사6', value: 0.02, unit: '키', about: '그 밖에 몸과 무기가 바닥 아래로 내려간 깊이' },
  floorSoft: { rule: '사6', value: 0.12, unit: '키', about: '천과 머리카락이 바닥 아래로 내려간 깊이' },
  thighWalk: { rule: '사7', value: 60, unit: '도', about: '걸을 때 허벅지가 들린 각도', source: '영상으로 걸음을 보는 임상 점수표 EVGS: 25~45도가 정상, 60도 넘으면 크게 벗어남' },
  thighRun: { rule: '사7', value: 90, unit: '도', about: '달릴 때 허벅지가 들린 각도' },
  bob: { rule: '사9', value: 0.01, unit: '다리 길이', about: '몸 높이가 이보다 적게 변하면 때를 판정하지 않음' },
  uneven: { rule: '사10', value: 0.13, unit: '배', about: '왼발과 오른발의 걸음 폭과 뜬 시간의 차이', source: 'Handzic, Reed 2015 (PMC4342886): 5%는 이상하게 보지 않고 13%는 이상하게 봄' },
  slideSpeed: { rule: '사13', value: 0.118, unit: '키/초', about: '디딘 발이 미끄러지는 빠르기', source: 'NVIDIA Kimodo가 미끄러진 프레임으로 세는 초당 0.2m를 키 1.7m로 나눔. 사람 실험이 아닌 관행' },
  slideTotal: { rule: '사13', value: 0.0124, unit: '키', about: '한 번 디디는 동안 발이 밀려난 거리 (표에 없던 것. 느리게 오래 밀리는 발을 잡으려고 남김)', source: `${PRAZAK}: 대부분의 조건에서 21mm보다 작은 미끄러짐도 알아챔. 키 1.7m로 나눔` },
  range: { rule: '다9', value: 0.5, unit: '도', about: '그려진 자세가 리그의 관절 범위를 넘은 각도 (반올림만큼 봐줌)', source: '정의: 리그가 이음매와 굽힘을 확인한 범위 밖은 그림이 견디는지 본 적이 없다' },
  fixSlide: { rule: '바2', value: 0.12, unit: '키', about: '맞추면서 디딘 발의 미끄러짐을 없앤 폭', basis: '기본 동작 228개를 네 캐릭터에 입혔을 때 95%가 이 안. 몸 비율이 달라 생기는 만큼이라 이 안은 숫자만 적는다' },
  fixHeight: { rule: '바2', value: 0.04, unit: '키', about: '맞추면서 디딘 발이나 누운 몸을 올리거나 내린 높이', basis: '기본 동작 228개를 네 캐릭터에 입혔을 때 95%가 이 안. 몸 비율이 달라 생기는 만큼이라 이 안은 숫자만 적는다' },
  fixSlow: { rule: '바2', value: 0.65, unit: '배', about: '받은 걷기의 빠르기가 받은 발보다 느린 정도', basis: '기본 걷기와 달리기 24개는 0.70~1.13배. 동작 파일에는 발 크기가 없어 몸 비율 탓과 가를 수 없다' },
  fixFast: { rule: '바2', value: 1.15, unit: '배', about: '받은 걷기의 빠르기가 받은 발보다 빠른 정도', basis: '기본 걷기와 달리기 24개는 0.70~1.13배. 동작 파일에는 발 크기가 없어 몸 비율 탓과 가를 수 없다' },
  foldBody: { rule: '라2', value: 0, unit: '개', about: '몸(머리, 몸통, 팔, 손, 다리)의 관절 밖에서 뒤집힌 삼각형', source: '뒤집힘이 없는 변형은 0이어야 한다 (Schüller 외 2013, Locally Injective Mappings)' },
  fold: { rule: '라2', value: 0.02, unit: '파츠 넓이의 몫', about: '관절 안쪽, 흔들리는 천과 머리카락, 무기에서 뒤집힌 삼각형의 넓이', basis: '뒤집힘이 없는 변형이 되려면 0이어야 한다 (Schüller 외 2013, Locally Injective Mappings)' },
  lean: { rule: '아1', value: 0, unit: '키', about: '멈춘 자세에서 무게중심이 디딘 곳 밖으로 나간 거리', source: 'Hof 외 2005: 서 있을 때는 무게중심이 발 범위 안에 있어야 함' },
  float: { rule: '아3', value: 0.01, unit: '키', about: '두 발이 바닥에서 뜬 높이' },
  floatTime: { rule: '아3', value: 0.2, unit: '초', about: '두 발이 그만큼 떠 있은 시간', source: '사람 동작을 만드는 연구에서 쓰는 값 (arXiv 2612.00551)' },
  lieGap: { rule: '아4', value: 0.003, unit: '키', about: '쓰러져 멈춘 몸과 바닥 사이의 틈', source: PHYS },
  lengthWarn: { rule: '자1', value: 0.027, unit: '배', about: '뼈 길이가 변한 정도 (경고)', source: `${HARRISON}: 집중해서 볼 때` },
  stretchBad: { rule: '자1', value: 0.069, unit: '배', about: '뼈가 늘어난 정도 (오류)', source: `${HARRISON}: 다른 데 정신이 팔렸을 때` },
  shrinkBad: { rule: '자1', value: 0.197, unit: '배', about: '뼈가 줄어든 정도 (오류)', source: `${HARRISON}: 다른 데 정신이 팔렸을 때` },
  jump: { rule: '자2', value: 30, unit: '도', about: '한 프레임 만에 튀었다 돌아온 각도' },
  jumpFast: { rule: '자2', value: 45, unit: '도', about: '같은 것을 무기, 손, 아래팔, 정강이, 발에서' },
  snap: { rule: '자2', value: 60, unit: '도', about: '골반, 몸통, 머리, 넓적다리가 1/30초 만에 돈 각도' },
  snapArm: { rule: '자2', value: 120, unit: '도', about: '위팔이 1/30초 만에 돈 각도' },
  snapMove: { rule: '자2', value: 0.2, unit: '키', about: '골반이 1/30초 만에 옮겨진 거리 (표에 없던 것)' },
  seam: { rule: '자3', value: 1.5, unit: '배', about: '이음매의 한 걸음이 동작 안에서 가장 큰 한 걸음의 몇 배인지' },
  groundShift: { rule: '자5', value: 1, unit: 'px', about: '동작마다 디딘 바닥의 높이 차이', source: PX },
  comeBack: { rule: '자5', value: 0.05, unit: '키', about: '나아간다고 적지 않았는데, 끝난 자리가 서기에서 벗어난 거리' },
  windup: { rule: '차1', value: 0.03, unit: '키', about: '때리기 전에 반대쪽으로 물러난 거리', basis: '준비 동작은 Lasseter 1987이 옮긴 애니메이션 원칙. 거리의 근거는 찾지 못함' },
  face: { rule: '차2', value: 0.3, unit: '초', about: '팔이나 무기가 얼굴 절반을 가린 채 이어진 시간' },
  grip: { rule: '차3', value: 1, unit: 'px', about: '손잡이가 손 그림 밖으로 나가거나 손안에서 옮겨간 거리', source: PX },
  ...GAIT2_LIMITS,
  ...ACT2_LIMITS,
  ...FACE_LIMITS,
  ...CLOTH_LIMITS,
} as const satisfies Record<string, MotionLimit>;
export type MotionLimitKey = keyof typeof MOTION_LIMITS;

/** 합격선이 아니라 재는 방법을 정하는 값. 이 값이 바뀌면 같은 동작도 다르게 재진다. */
export const MOTION_MEASURES = {
  view: { value: MAX_SCREEN_HEIGHT, unit: 'px', about: '캐릭터가 화면에서 가장 크게 보일 때의 키', basis: '사용자가 기준표의 추천을 골랐다' },
  touch: { value: 0.0076, unit: '키', about: '두 발이 모두 이보다 높으면 뜬 것으로 보고, 몸이 이보다 가까우면 바닥에 닿은 것으로 본다', source: 'Winter 1992, Foot Trajectory in Human Gait (Phys Ther 72(1)): 걸을 때 발끝이 지나가는 높이가 평균 1.29cm. 키 1.7m로 나눔' },
  plant: { value: 0.003, unit: '키', about: '발이 이보다 바닥에 가까우면 디딘 것으로 보고 미끄러짐을 잰다', source: PHYS },
  gravity: { value: Math.round(9.81 / 1.7 * 100) / 100, unit: '키/초²', about: '두 발이 다 떠 있는 시간이면 올라야 하는 높이(중력 × 시간² ÷ 8)를 구하는 값', source: '던져진 물체의 높이 식. 중력 9.81m/s²를 키 1.7m로 나눔' },
  glide: { value: 0.5, unit: '올라야 하는 높이의 몫', about: '두 발이 이만큼도 오르지 않으면 뛴 것이 아니라 떠서 미끄러지는 것으로 보고 낮은 발을 디딘 발로 잰다' },
  standLean: { value: 35, unit: '도', about: '골반이 이보다 기울면 누웠거나 구르는 것으로 본다' },
  standHip: { value: 0.6, unit: '선 자세의 골반 높이', about: '골반이 이보다 낮으면 주저앉은 것으로 본다' },
  still: { value: 0.1, unit: '키/초', about: '몸의 관절이 모두 이보다 느리면 멈춘 자세로 본다' },
  seamMove: { value: 0.006, unit: '키', about: '한 프레임에 이보다 적게 움직이는 곳은 이음매에서 이만큼 움직이는 것으로 친다' },
  stillTime: { value: 0.2, unit: '초', about: '그만큼 이어져야 멈춘 자세로 본다' },
  straightKnee: { value: 20, unit: '도', about: '무릎이 이보다 덜 굽으면 편 것으로 본다' },
  faceShare: { value: 0.5, unit: '얼굴의 몫', about: '얼굴이 이만큼 가려지면 가린 것으로 센다' },
  runSplit: { value: 2.6, unit: '다리 길이/초', about: '이보다 빠르면 달리기로 본다' },
  armSwing: { value: 3, unit: '도', about: '팔이 이보다 적게 흔들리면 엇갈림을 판정하지 않는다' },
  strikeMove: { value: 0.04, unit: '키', about: '때리는 순간 세 프레임 동안 이만큼 움직인 손과 무기만 준비 동작을 잰다' },
  ...CLOTH_MEASURES,
} as const satisfies Record<string, MotionLimit>;

/** 검사한 결과 한 줄. */
export interface CheckLine {
  id: RuleId; label: string;
  /** 이 줄이 기준을 벗어났을 때의 판정. 같은 검사도 벗어난 정도에 따라 오류나 경고가 된다. */
  grade: Grade;
  pass: boolean; value: number; text: string;
  /** 어느 파츠나 뼈, 몇 번째 프레임인지. */
  where?: string;
  /** 기준을 벗어났지만 동작 파일에 적어 두어 봐준 까닭. */
  allowed?: string;
  /** 재지 못한 까닭이 text에 있다. */
  skipped?: true;
}
