// 문제 코드와 그 뜻, 고치는 법. `madirig explain <코드>`와 보고서가 같이 쓴다.

export interface ProblemDoc {
  title: string;
  meaning: string;
  fix: string;
  /** rig = 리깅을 바꿔서 고칠 수 있음, parts = 그림을 고쳐야 함, input = 입력이나 답이 필요함 */
  kind: 'rig' | 'parts' | 'input' | 'info';
}

export const PROBLEMS: Record<string, ProblemDoc> = {
  BG_NOT_UNIFORM: { kind: 'input', title: '배경이 단색이 아님', meaning: '시트 테두리의 색이 한 가지가 아니에요. 배경 제거가 파츠를 깎거나 배경을 남길 수 있어요.', fix: '배경을 순수한 단색(#00FF00 또는 #FF00FF) 하나로 다시 받거나, 투명 PNG로 주세요.' },
  PART_TOUCHES_EDGE: { kind: 'input', title: '파츠가 시트 가장자리에 닿음', meaning: '잘린 파츠일 수 있어요.', fix: '파츠 둘레에 여백이 있는 시트를 쓰세요.' },
  PART_TOO_BIG: { kind: 'input', title: '너무 큰 조각', meaning: '파츠끼리 붙었거나 배경이 파츠로 잡혔어요.', fix: '파츠 사이를 띄운 시트를 쓰거나 --key-tolerance 값을 조정하세요.' },
  TOO_FEW_PARTS: { kind: 'input', title: '파츠 수가 너무 적음', meaning: '분리된 조각이 4개 미만이에요.', fix: '파츠가 서로 떨어져 있는지 확인하세요.' },
  NAMES_UNSURE: { kind: 'input', title: '파츠 이름을 확신하지 못함', meaning: '어느 조각이 무엇인지 계산만으로는 확신이 낮아요.', fix: 'debug/numbered.webp를 보고 answers.json의 parts에 번호별 이름을 적어 다시 실행하세요.' },
  ROLE_MISSING: { kind: 'input', title: '꼭 필요한 파츠가 없음', meaning: '머리, 몸통, 팔, 손, 다리 가운데 못 찾은 것이 있어요.', fix: 'answers.json에서 해당 번호에 이름을 지정하세요. 정말 없는 파츠면 그 관절은 만들지 않아요.' },
  PROP_UNNAMED: { kind: 'input', title: '이름 없는 소품', meaning: '몸 파츠가 아닌 조각이 있어요. 이름과 붙는 곳을 모르면 리그에서 빠져요.', fix: 'answers.json의 parts에 이름을, attach에 붙는 곳(head, hand_R, 다른 소품 이름)을 적으세요.' },
  PROP_UNPLACED: { kind: 'input', title: '붙이지 못한 파츠', meaning: '소켓이 없는 파츠(머리카락, 모자, 소품)를 기준 그림에서 찾지 못했거나, 어디에 붙는지 가리지 못했어요. 이 파츠는 리그에서 빠져 있어요.', fix: 'answers.json의 attach에 붙는 곳을 적으세요. 이 소품 없이 리깅하려면 none이라고 적으세요.' },
  PROP_DROPPED: { kind: 'info', title: '답에 따라 뺀 소품', meaning: 'answers.json의 attach에 none이라고 적은 소품이라 리그에 넣지 않았어요.', fix: '넣으려면 attach에서 none을 붙는 곳 이름으로 바꾸세요.' },
  REFERENCE_NEEDED: { kind: 'input', title: '기준 그림이 없음', meaning: '조립된 전신 그림이 없으면 파츠가 좌우로 뒤집혀 그려졌는지, 모자나 소품이 어디에 붙는지 확인할 수 없어요. 그래서 리깅을 시작하지 않아요 (종료 코드 3).', fix: '--ref로 조립된 전신 그림을 주세요. 파츠 그림이 <이름>_parts.png이면 같은 폴더의 <이름>_ref.png를 알아서 찾아요.' },
  ATTACH_UNSURE: { kind: 'input', title: '소품을 붙일 곳을 가리지 못함', meaning: '모자나 소품이 어디에 붙는지 기준 그림으로 믿을 만큼 가리지 못했어요 (어느 파츠와도 닿아 있지 않거나, 기준 그림에서 찾지 못했거나, 머리와 손에 함께 닿아 있음). 엉뚱한 데 붙은 채로 합격이 나가지 않게, 답이 없으면 멈추고(종료 코드 3) --no-ask로 끝까지 가도 합격으로 치지 않아요.', fix: 'debug/reference.webp와 기준 그림을 보고 answers.json의 attach에 { "소품 이름": "붙는 곳" }을 적으세요. 붙는 곳은 head, hand_R, hand_L, torso, 다른 소품 이름 가운데 하나이고, none은 그 소품을 빼라는 뜻이에요.' },
  ATTACH_NOT_FOUND: { kind: 'input', title: '소품을 붙일 수 없음', meaning: '소품을 기준 그림에서 찾지 못했거나, 어느 파츠와도 닿아 있지 않거나, 답 파일의 attach가 가리킨 곳이 없어요 (이름이 틀렸거나, 그 소품이 리그에서 빠졌거나, 그 손을 기준 그림에서 찾지 못함). 그 소품은 리그에서 빠지고, 답이 없으면 리깅하지 않고 멈춰요 (종료 코드 3). --no-ask로 끝까지 가도 합격으로 치지 않아요.', fix: 'questions.json의 attach_<소품> 질문에 적힌 선택지 가운데 하나를 answers.json의 attach에 적으세요. 기준 그림에 없는 소품이면 none이라고 적어 리그에서 빼세요.' },
  REF_FACING_MISMATCH: { kind: 'input', title: '시트와 기준 그림이 서로 반대쪽을 봄', meaning: '몸통이 기준 그림과 좌우가 반대로 맞는데, 기준 그림을 좌우로 뒤집어 견주면 몸통과 다른 파츠가 그대로 맞아요. 파츠가 잘못 그려진 것이 아니라 두 그림이 보는 쪽이 반대예요. 해부학 사전 검수 불합격이에요 (종료 코드 4). 수정 요청서는 나오지 않아요.', fix: '오른쪽을 보는 그림은 그대로 두고, 왼쪽을 보는 그림만 좌우로 뒤집어 다시 실행하세요.' },
  FACING_UNVERIFIED: { kind: 'info', title: '보는 쪽을 발로 가리지 못함', meaning: '두 발끝이 화면 왼쪽을 향하는 것처럼 보이지만, 발 모양이 좌우로 거의 같아서 (발끝 쪽과 뒤꿈치 쪽 길이의 차가 발 길이의 15% 미만) 또렷하지 않아요. 왼쪽을 보는 시트일 수 있어요. 리깅을 막지는 않아요.', fix: '시트가 오른쪽을 보는 그림인지 눈으로 확인하세요. 사람이 직접 확인했으면 answers.json의 checks에 "facing": "right", "facing_by": "human"을 적을 수 있어요.' },
  PART_MIRRORED: { kind: 'parts', title: '파츠가 좌우로 뒤집혀 그려짐', meaning: '기준 그림에 이 파츠를 그린 그대로 맞춘 것보다 좌우로 뒤집어 맞춘 것이 또렷이 더 잘 맞아요 (점수 차 0.08 이상). 기준 그림과 반대 방향으로 그려진 파츠라 해부학 사전 검수 불합격이에요 (종료 코드 4).', fix: '수정 가이드의 요청서대로 그 파츠를 다시 받으세요. 모양과 무늬가 그대로라면 그림을 좌우로 뒤집어 같은 이름으로 덮어써도 돼요.' },
  ARM_UPSIDE_DOWN: { kind: 'parts', title: '팔 파츠의 위아래가 뒤바뀜', meaning: '팔 파츠는 어깨 쪽 끝이 위에 와야 하는데, 아래쪽 끝이 위쪽 끝보다 1.4배 넘게 넓고 위쪽 끝이 손목만큼 가늘어요. 어깨와 손목을 거꾸로 잡게 되어 해부학 사전 검수 불합격이에요 (종료 코드 4).', fix: '그 팔 그림을 반 바퀴(180도) 돌려 같은 이름으로 덮어쓰거나, 수정 가이드의 요청서대로 다시 받으세요.' },
  FACING_LEFT: { kind: 'input', title: '왼쪽을 보는 시트', meaning: '두 발끝이 모두 또렷이 화면 왼쪽을 향해요 (발끝 쪽이 뒤꿈치 쪽보다 발 길이의 15% 넘게 김). madirig는 오른쪽을 보는 그림만 리깅해요 (앞쪽 팔다리와 오른손, 왼손을 그 기준으로 정해요). 그대로 리깅하면 두 손이 반대 팔에 붙어요. 해부학 사전 검수 불합격이에요 (종료 코드 4). 수정 요청서는 나오지 않아요.', fix: '파츠 그림과 기준 그림을 둘 다 좌우로 뒤집은 뒤 다시 실행하세요. 도구가 잘못 본 것이고 사람이 직접 오른쪽을 보는 시트라고 확인했다면 answers.json의 checks에 "facing": "right", "facing_by": "human"을 적으세요.' },
  DIRECTION_UNVERIFIED: { kind: 'info', title: '방향을 기준 그림으로 가리지 못한 파츠', meaning: '이 파츠는 그린 그대로 맞춘 점수와 좌우로 뒤집어 맞춘 점수가 비슷해요. 기준 그림에서 많이 가려졌거나, 좌우가 거의 같은 모양이에요. 뒤집혀 있어도 이 검수로는 알 수 없어서 알리기만 해요.', fix: '미리보기에서 이 파츠의 방향을 확인해 주세요.' },
  ARM_DIRECTION_UNVERIFIED: { kind: 'info', title: '팔꿈치가 거꾸로 휘어 보이는데 방향을 가리지 못함', meaning: '팔이 3.5도 넘게 거꾸로(아래팔이 화면 왼쪽으로) 휘어 있고, 기준 그림으로도 맞는 방향인지 가리지 못했어요. 정면에 가깝게 그린 시트에서는 정상이지만, 옆모습 시트에서는 좌우가 뒤집힌 팔일 수 있어요. 그림만으로는 두 경우를 가를 수 없어서 알리기만 해요.', fix: '미리보기에서 이 팔을 확인하고, 뒤집혀 있으면 그림을 좌우로 뒤집어 같은 이름으로 덮어쓴 뒤 다시 실행하세요.' },
  REF_MATCH_WEAK: { kind: 'info', title: '기준 그림에서 파츠를 또렷이 찾지 못함', meaning: '기준 그림에서 이 파츠가 많이 가려졌거나 자세가 달라요. 자리는 어림값이에요.', fix: '미리보기에서 자리를 확인하고, 틀리면 answers.json의 nudge에 옮길 값을 적으세요.' },
  LAYER_CONFLICT: { kind: 'parts', title: '한 장으로는 그리는 순서를 맞출 수 없음', meaning: '파츠의 일부는 다른 파츠 앞에, 일부는 뒤에 있어야 해요 (예: 모자의 안쪽 면이 같이 그려짐). 어느 쪽에 두어도 한쪽이 틀려요.', fix: '뒤에 있어야 할 면을 지운 그림으로 다시 받거나, 앞면과 뒷면을 따로 그린 두 파츠로 받으세요. 수정 가이드에 표시 그림이 있어요.' },
  JOINT_OUTSIDE: { kind: 'rig', title: '관절이 파츠 밖에 있음', meaning: '관절점이 두 파츠가 겹치는 곳 안에 있지 않아요. 돌리면 파츠가 떨어져 보여요.', fix: '다른 관절 후보를 쓰거나 겹침을 더 깊게 하세요. 도구가 재시도에서 먼저 바꾸는 값이에요.' },
  SEAM_GAP: { kind: 'rig', title: '이음매에 틈', meaning: '관절을 돌렸을 때 두 파츠 사이로 배경이 보여요.', fix: '관절을 파츠 안쪽으로 옮기거나 겹침을 깊게 하세요. 모든 시도에서 남으면 파츠 끝이 짧거나 둥글지 않은 것이라 그림 수정이 필요해요.' },
  END_EXPOSED: { kind: 'rig', title: '숨어야 할 끝이 보임', meaning: '뒤에 놓인 파츠의 잘린 끝이 앞 파츠 밖으로 나와 보여요.', fix: '관절을 더 깊이 넣거나 가동 범위를 줄이세요. 남으면 앞 파츠가 그 끝을 덮을 만큼 넓지 않은 거예요.' },
  WIDTH_MISMATCH: { kind: 'parts', title: '이음매 폭이 다름', meaning: '맞닿는 두 파츠의 폭이 달라 계단이 생겨요.', fix: '배율을 맞추면 줄어들어요. 배율로 안 되면 좁은 쪽 파츠를 수정 가이드대로 다시 그려야 해요.' },
  COLOR_MISMATCH: { kind: 'parts', title: '이음매 색이 다름', meaning: '맞닿는 두 파츠의 살색이나 옷 색이 달라 경계가 보여요.', fix: '리깅으로는 고칠 수 없어요. 수정 가이드의 색 값에 맞춰 다시 그리거나 색을 보정하세요.' },
  CONTOUR_STEP: { kind: 'rig', title: '윤곽이 매끄럽지 않음', meaning: '이음매 둘레 바깥 윤곽에 패임이나 계단이 있어요.', fix: '관절 자리와 겹침을 바꿔 보세요. 남으면 파츠 끝 모양(둥글게)을 고쳐야 해요.' },
  BEND_DEFORM: { kind: 'rig', title: '굽힐 때 찌그러짐', meaning: '팔꿈치나 무릎을 굽히면 관절 둘레가 너무 조이거나 부풀어요.', fix: '웨이트가 섞이는 폭을 넓히세요. 도구가 재시도에서 바꾸는 값이에요.' },
  LENGTH_RATIO: { kind: 'rig', title: '뼈 길이 비율이 범위 밖', meaning: '위팔과 아래팔, 허벅지와 정강이의 길이 비율이 사람형 범위를 벗어났어요.', fix: '팔꿈치나 무릎 후보를 바꾸세요.' },
  ASYMMETRY: { kind: 'rig', title: '좌우 뼈 길이가 다름', meaning: '왼쪽과 오른쪽 같은 뼈의 길이 차가 커요.', fix: '좌우 관절 후보를 같은 비율로 맞추세요. 3/4 옆모습 그림은 먼 쪽 다리가 짧게 그려져 있을 수 있어요.' },
  FEET_NOT_LEVEL: { kind: 'info', title: '두 발 높이가 다름', meaning: '기본 자세에서 두 발바닥의 높이가 달라요. 3/4 옆모습 그림에서는 먼 쪽 발이 높게 그려지는 것이 보통이에요.', fix: '옆에서 보는 게임이면 "발 높이 맞춤" 안을 고르세요.' },
  OFF_BALANCE: { kind: 'rig', title: '무게중심이 발 밖에 있음', meaning: '기본 자세에서 몸의 무게중심이 두 발 사이에 있지 않아요.', fix: '고관절 소켓이나 다리 배율을 확인하세요.' },
  LIMIT_VIOLATION: { kind: 'rig', title: '관절이 범위를 넘어 꺾임', meaning: '미리보기 동작에서 가동 범위를 넘은 관절이 있어요.', fix: '동작이나 범위를 고치세요.' },
  EYE_CHECK_PENDING: { kind: 'input', title: '눈으로 확인하지 않음', meaning: '손이 오른손인지 왼손인지, 앞뒤 머리 같은 뜻 판단은 계산으로 못 해요. 답이 없어서 "확인 안 됨"으로 남겼어요.', fix: 'questions.json의 그림을 보고 answers.json의 checks에 답을 적으세요.' },
  HAND_WRONG_SIDE: { kind: 'parts', title: '손 파츠가 반대쪽 손으로 그려짐', meaning: '앞쪽 팔(캐릭터의 오른팔)에는 오른손, 뒤쪽 팔에는 왼손이 붙어야 하는데, 손 파츠가 반대쪽 손으로 그려져 있어요. 붙이면 손바닥과 손등이 뒤집혀 보여요. 손 인식 모델이 판정하고, 모델이 못 가린 손은 눈 확인 답으로 잡아요. 해부학 사전 검수 불합격이라 리깅하지 않아요 (종료 코드 4).', fix: '수정 가이드대로 그 손을 맞는 쪽 손으로 다시 받으세요. 리그에서 뒤집지 않아요.' },
  HAND_SIDE_UNKNOWN: { kind: 'input', title: '손이 오른손인지 왼손인지 확인되지 않음', meaning: '손 인식 모델이 이 손을 판정하지 못했어요 (장갑, 괴물 손, 옆에서 본 손 등). 그런 손은 오른손인지 왼손인지 눈 확인 답이 있어야 해요. 답이 없으면 해부학 사전 검수를 마칠 수 없어서 리깅을 시작하지 않아요 (종료 코드 3). --no-ask로도 건너뛸 수 없어요.', fix: 'debug/hands.webp를 크게 보고 questions.json의 손 질문 세 가지(보이는 면, 엄지 쪽, 오른손인지 왼손인지)에 답하세요. 가릴 수 없으면 사람에게 물어보세요.' },
  HAND_MODEL_CONFLICT: { kind: 'input', title: '손 인식 모델과 눈 확인 답이 다름', meaning: '손 인식 모델이 판정한 쪽과 눈 확인 답이 달라요. 어느 쪽이 맞는지 도구가 정할 수 없어서 리깅을 시작하지 않아요 (종료 코드 3).', fix: '사람이 debug/hands.webp를 직접 보고, 맞는 쪽을 hand_<번호>_is에 적은 뒤 hand_<번호>_by를 human으로 적어 다시 실행하세요. 비서가 어림으로 human이라고 적으면 안 돼요.' },
  HAND_PAIR_PENDING: { kind: 'input', title: '한 손은 반대쪽으로 판정됐는데 다른 손을 모름', meaning: '한 손이 붙을 팔과 반대쪽 손으로 판정됐어요. 다른 손도 반대쪽이면 두 손을 바꿔 붙이면 되고, 같은 쪽이면 그림을 다시 받아야 해요. 다른 손이 확인되지 않아 아직 정할 수 없어요 (종료 코드 3).', fix: '확인되지 않은 손의 질문에 답해 다시 실행하세요.' },
  HAND_ANSWER_CONFLICT: { kind: 'input', title: '손 질문의 답이 서로 맞지 않음', meaning: '보이는 면과 엄지 쪽으로 따진 결과와, 오른손인지 왼손인지 직접 답한 것이 달라요. 어느 한쪽을 잘못 본 것이라 리깅을 시작하지 않아요.', fix: 'debug/hands.webp를 다시 보고 세 답을 맞게 고치세요. 손바닥이 보이면 엄지가 오른쪽인 것이 오른손, 손등이 보이면 엄지가 왼쪽인 것이 오른손이에요 (손가락이 위일 때).' },
  ARM_BENT_BACKWARD: { kind: 'parts', title: '팔꿈치가 거꾸로 꺾여 그려짐', meaning: '팔 파츠 안에서 아래팔이 캐릭터의 등 쪽으로 꺾여 있어요. 사람의 팔꿈치는 아래팔이 앞으로 접히는 쪽으로만 굽어요. 좌우가 뒤집힌 팔일 수 있어요. 해부학 사전 검수 불합격이라 리깅하지 않아요 (종료 코드 4).', fix: '수정 가이드대로 팔을 곧게, 또는 아래팔이 앞으로 나오게 다시 받으세요.' },
  FOOT_BACKWARD: { kind: 'parts', title: '발끝이 뒤를 향해 그려짐', meaning: '두 발끝이 서로 반대쪽을 향해요. 한쪽 다리가 좌우로 뒤집혀 그려진 것이라 해부학 사전 검수 불합격이에요 (종료 코드 4).', fix: '수정 가이드대로 그 다리를 발끝이 캐릭터가 보는 쪽을 향하게 다시 받으세요.' },
  LEG_BENT_FORWARD: { kind: 'info', title: '무릎이 거꾸로 꺾여 보임', meaning: '다리 파츠 안에서 정강이가 앞으로 꺾여 보여요. 종아리 모양 때문에 그렇게 재질 수 있어서 알리기만 하고 리깅은 막지 않아요.', fix: '다리 그림을 보고 무릎이 뒤로 접히는 모양인지 확인하세요.' },
  EYE_CHECK_FAILED: { kind: 'parts', title: '눈 확인에서 문제가 나옴', meaning: '비서가 그림을 보고 문제가 있다고 답했어요 (예: 손이 반대쪽 손으로 그려짐).', fix: '리그에서 뒤집어 때우지 말고 수정 가이드대로 그 파츠를 다시 받으세요.' },
  PARTS_LIMIT: { kind: 'parts', title: '그림 한계', meaning: '어떤 관절이 모든 시도에서 같은 항목으로 떨어졌어요. 리깅이 아니라 파츠 그림의 문제예요.', fix: 'fix-guide 폴더의 수정 가이드를 보세요.' },
};

export function explain(code: string): ProblemDoc | undefined {
  return PROBLEMS[code.toUpperCase()];
}
