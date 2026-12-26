// 표1~표14: 표정, 눈 깜빡임, 입 모양. 기준표("차례 7: 기준과 출처" 2절). 파일 입출력 없음.
//
// 오류는 정의상 틀린 것(표1, 표2의 켜져 있는 뜬 눈)만 낸다. 출처를 찾지 못한 값은 source를 비워 두고, 경고나 알림만 낸다.
import type { MotionLimit, Rule } from './rules.js';

export const FACE_RULES = {
  표1: { label: '동작이 부르는 얼굴 그림', grade: 'error' },
  표2: { label: '감은 눈에 남은 눈알', grade: 'error' },
  표3: { label: '눈 밖으로 나간 눈동자', grade: 'warn' },
  표4: { label: '깜빡임 한 번의 길이', grade: 'info' },
  표5: { label: '감는 시간과 뜨는 시간', grade: 'info' },
  표6: { label: '1분에 깜빡이는 횟수', grade: 'info' },
  표7: { label: '깜빡이는 간격', grade: 'info' },
  표8: { label: '얼굴 밖으로 나간 입', grade: 'warn' },
  표9: { label: '입 모양 벌수와 벌림 순서', grade: 'warn' },
  표10: { label: 'ㅁ, ㅂ, ㅍ에서 닫는 입', grade: 'warn' },
  표11: { label: '소리와 입의 시각', grade: 'warn' },
  표12: { label: '입 떨림', grade: 'info' },
  표13: { label: '표정 이름과 그림', grade: 'warn', allow: 'mixed' },
  표14: { label: '표정을 바꿀 때 튐', grade: 'warn' },
} as const satisfies Record<string, Rule>;

const BLINK = '디즈니 연구소, Modeling and Animating Eye Blinks', RHUBARB = 'Rhubarb Lip Sync 설명서 (github.com/DanielSWolf/rhubarb-lip-sync)', ITU = 'ITU-R BT.1359-1의 허용 범위. 실사 방송 전체가 밀렸을 때의 값을 옮김';
export const FACE_LIMITS = {
  eyeLeft: { rule: '표2', value: 1, unit: 'px', about: '감은 눈 둘레에 남은 뜬 눈의 두께 (경고만 낸다)', basis: '숨겨야 한다는 방식만 Live2D 안내서에서 따옴' },
  eyeLike: { rule: '표2', value: 0.5, unit: '배', about: '뜬 눈이 있던 자리에서 감은 뒤에도 살색보다 뜬 눈의 색에 가까운 몫. 넘으면 묻기만 한다', basis: '절반이 넘으면 감은 눈보다 뜬 눈에 가깝다고 본 값' },
  eyeRest: { rule: '표2', value: 0.1, unit: '배', about: '감은 눈 그림에 남은, 뜬 눈 안쪽 색의 넓이 (뜬 눈에 견줌). 넘으면 묻기만 한다', basis: '임시: 도형으로 그린 눈에서 옮기거나 줄여 그린 뜬 눈은 0.2를 넘고 제대로 그린 감은 눈은 0이었음' },
  pupilOut: { rule: '표3', value: 1, unit: 'px', about: '눈동자가 흰자와 눈 선 밖으로 나간 거리', basis: '흰자 모양으로 눈동자를 자르는 방식만 Live2D 안내서에서 따옴' },
  blinkLong: { rule: '표4', value: 0.367, unit: '초', about: '깜빡임 한 번의 길이. 이만큼 길면 알림', source: `${BLINK}: 30fps에서 7, 9프레임(233, 300ms)이 가장 자연스럽고 11프레임(367ms)부터 뚜렷이 낮아짐` },
  closeOpen: { rule: '표5', value: 1, unit: '배', about: '뜨는 시간에 견준 감는 시간', source: `${BLINK}: 빨리 감고 천천히 뜨는 쪽이 자연스러움. 반대로 권하는 실무 글도 있어 알림만` },
  blinkRate: { rule: '표6', value: 36, unit: '회/분', about: '깜빡임 횟수. 이만큼 많으면 알림', source: 'Takashima 외 2008의 초록 (graphicsinterface.org/?p=4916): 18회가 가장 친근하고 36회는 활기 없어 보임. 옮긴 값' },
  blinkSame: { rule: '표7', value: 1, unit: '프레임', about: '간격들의 차이가 이보다 작으면 모두 똑같은 것으로 봄', basis: '간격을 흩뜨리는 방향만 Live2D 안내서에서 따옴' },
  mouthOut: { rule: '표8', value: 2, unit: 'px', about: '입이 얼굴과 턱을 합친 모양 밖으로 나간 거리', basis: '넘치면 고친다는 방식만 Live2D 안내서에서 따옴. 옆모습의 입은 얼굴선에 닿는 것이 정상이라 선 두께만큼 봐줌' },
  mouthSet: { rule: '표9', value: 6, unit: '개', about: '대사에 필요한 기본 입 모양 A~F의 수', source: `${RHUBARB}: 여섯이 그려야 하는 가장 적은 수` },
  mouthClosed: { rule: '표9', value: 1, unit: 'px', about: '닫힌 입 A의 벌어진 높이와, 벌림 순서를 견줄 때 봐주는 차이', basis: `A는 닫힘, E ≤ C ≤ H < D라는 순서는 ${RHUBARB}` },
  lipHold: { rule: '표10', value: 2, unit: '프레임', about: 'ㅁ, ㅂ, ㅍ에서 입을 닫고 있는 프레임 수', source: 'Escape Studios 애니메이터 글 (2025): M, B, P는 적어도 두 프레임 붙들어야 읽힌다. 실무 경험이고 한국어로 잰 자료는 아님' },
  lipTime: { rule: '표10', value: 0.083, unit: '초', about: '두 프레임을 24fps의 시간으로 바꾼 값. 이보다 짧으면 숫자만 적음' },
  soundFirst: { rule: '표11', value: 0.09, unit: '초', about: '소리가 입보다 먼저 나온 시간', source: ITU },
  mouthFirst: { rule: '표11', value: 0.185, unit: '초', about: '입이 소리보다 먼저 나온 시간', source: ITU },
  mouthMissing: { rule: '표11', value: 0.5, unit: '배', about: '맞는 입 모양이 없는 소리의 몫. 이만큼이면 묻는다', basis: '임시: 절반이 짝이 없으면 시각의 가운데 값을 믿기 어렵다고 본 값' },
  flap: { rule: '표12', value: 7, unit: '회/초', about: '입을 여닫는 횟수', source: 'PMC2700967: 말할 때 입의 움직임은 초당 2~7번. 보통의 범위를 옮긴 값' },
  moodShift: { rule: '표13', value: 1, unit: 'px', about: '표정을 바꿀 때 입꼬리나 눈썹이 움직여야 하는 거리', basis: '방향만 만화 얼굴 실험(PMC8382696)과 FACS 재인용에서 따옴' },
  faceJump: { rule: '표14', value: 1, unit: 'px', about: '표정 그림을 바꿀 때 눈, 입, 머리가 통째로 옮겨간 거리', basis: '같은 자리에 갈아 끼우는 방식만 Spine 안내서에서 따옴' },
} as const satisfies Record<string, MotionLimit>;
