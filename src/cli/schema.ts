// 파일 형식 설명. `madirig schema <이름>`이 출력한다.
export const SCHEMAS: Record<string, unknown> = {
  rig: {
    title: 'rig.json (madirig-rig-1)',
    note: '좌표 단위는 px. 원점은 두 발 사이 바닥, x는 오른쪽이 +, y는 아래가 +. 회전은 도, 화면에서 시계 방향이 +. 인물은 오른쪽을 본다.',
    fields: {
      format: '"madirig-rig-1"',
      name: '캐릭터 이름',
      bounds: '기본 자세의 테두리 상자 {x0, y0, x1, y1}',
      bones: '[{name, parent(뿌리는 null), x, y(부모 뼈 좌표계), rot(부모에 대한 회전), len, follow?: [{bone, mix}]}]. follow가 있으면 그 뼈의 자세 회전 × mix만큼 따라 돈다 (팔꿈치와 무릎을 두 번에 나눠 굽히는 도움 뼈)',
      slots: '그리는 순서 (뒤에서 앞으로) 파츠 이름 목록',
      parts: '[{name, image(rig.json 기준 상대 경로), size:[w,h], bone, vertices:[x0,y0,...](기본 자세), uvs:[u0,v0,...](그림 px), triangles:[i0,i1,i2,...], weights:[[뼈 번호, 무게, ...], ...]}]',
      ik: '[{name, bones:[위 뼈, 아래 뼈], end(끝 뼈), bend(+1이면 아래 뼈가 시계 방향으로 굽음)}]',
      limits: '{뼈 이름: [최소, 최대]} 기본 자세에서 돌 수 있는 범위(도)',
      joints: '[{name, bone, x, y, kind: "rigid"|"mesh", parentPart, childPart, width}] 검수한 관절 자리',
      source: '{image, sha256, size, reference?} 입력 그림',
      meta: '{tool, version, candidate, score, pass, variant, scale, blend, summary, sheet_joints}. sheet_joints는 파츠별 관절 자리(입력 그림 px)',
    },
    play: '자세 = {rot: {뼈: 더할 회전}, move: {뼈: [dx, dy]}, ik: {ik 이름: [x, y]}}. src/player/rig.ts의 RigPlayer가 world(자세) → 뼈 행렬, skin(파츠, 행렬) → 정점 위치를 계산한다. 의존성이 없어 브라우저에서도 쓴다.',
  },
  report: {
    title: 'report.json',
    fields: {
      status: '"ok"(합격한 안이 있음) | "below"(합격선 미달). 리깅하지 않고 멈춘 경우는 "needs_input" | "blocked"이고 candidates가 없다',
      anatomy: '{verdict, hands_swapped, items: [{check: hand_side|arm_ends|arm_bend|leg_bend|foot_dir|facing|direction, part, id, verdict: pass|fail|unknown, blocking, code?, measured, why}]}. direction은 기준 그림에 그대로 맞춘 점수(as_drawn)와 좌우로 뒤집어 맞춘 점수(mirrored)를 견준 결과',
      placements: '[{part, on, source, confidence}] 소켓 없는 파츠(머리카락, 소품)를 붙인 곳',
      verdict: '한 줄 결론',
      candidates: '[{id, score, pass, summary, diff, files: {rig, score, preview, poses, seams}, joints: [{joint, kind, score, pass, fails, cue}], global: [...]}]',
      problems: '[{code, title, kind: rig|parts|input|info, where, detail, fix, candidate(0이면 입력 전체)}]',
      parts_limits: '[{joint, code, item, best, limit, attempts}] 모든 시도에서 떨어져 그림 문제로 분류한 것',
      fix_guide: 'null | {file, zip, items: [{part, joint?, code, title}]}',
      eye: '{pending: [질문 id], failed: [문제], no_ask}',
      show: '비서가 사람에게 보여 줄 그림 경로 목록',
      next: '다음에 할 일 목록',
    },
  },
  answers: {
    title: 'answers.json (--answers로 넘기는 답 파일)',
    fields: {
      parts: '{파츠 번호: 이름}. 몸 파츠 이름은 head, torso, arm_R, arm_L, hand_R, hand_L, leg_R, leg_L, hair_front, hair_back. R은 화면 앞쪽(가까운 쪽), L은 뒤쪽. 그 밖의 이름은 소품',
      attach: '{소품 이름: 붙는 곳}. head, torso, hand_R, hand_L, 또는 다른 소품 이름. none이면 그 소품을 리그에서 뺀다. unsure나 빈 값은 답하지 않은 것으로 친다. 비워 두면 기준 그림에서 닿아 있는 파츠를 찾고, 가리지 못하면 attach_<소품> 질문으로 묻는다 (리깅을 막는 질문)',
      checks: '{질문 id: 답}. 손 좌우는 손 인식 모델이 먼저 가린다. 모델이 못 가린 손 파츠만 세 가지를 묻는다 (리깅을 막는 질문. debug/hands.webp를 크게 보고 답한다): hand_<번호>_surface: palm|back|unsure (보이는 면), hand_<번호>_thumb: left|right|hidden|unsure (손가락을 위로 세운 그림에서 엄지 쪽), hand_<번호>_is: right|left|unsure (오른손인지 왼손인지), hand_<번호>_by: human (모델과 답이 다를 때 사람이 직접 확인했다는 표시. 사람만 적는다), hair: ok|swapped|unsure, view: ok|mixed|unsure, place_<파츠>: ok|wrong|unsure, facing: right + facing_by: human (도구가 왼쪽을 보는 시트라고 잘못 봤을 때, 사람이 직접 확인했다는 표시. 사람만 적는다)',
      nudge: '{파츠 이름: {dx, dy, scale}}. 소켓 없는 파츠(머리카락, 소품)의 자리를 옮긴다. 단위는 붙는 파츠 그림의 px',
    },
    example: { parts: { 4: 'hat', 12: 'staff', 13: 'lantern' }, attach: { hat: 'head', staff: 'hand_R', lantern: 'staff' }, checks: { hand_8_surface: 'back', hand_8_thumb: 'left', hand_8_is: 'right', hand_9_surface: 'palm', hand_9_thumb: 'left', hand_9_is: 'left', hair: 'ok', view: 'ok' }, nudge: { hair_back: { dx: 0, dy: -10, scale: 1 } } },
  },
  exit_codes: { 0: '합격한 안이 있음', 2: '안은 냈지만 합격선 미달', 3: '비서의 답이나 기준 그림이 필요함, 리깅하지 않음. reason이 REFERENCE_NEEDED면 --ref로 조립된 전신 그림을 준다. ANATOMY_CHECK_NEEDED(손 질문), ATTACH_UNSURE(소품 붙일 곳), 그 밖의 질문은 questions.json을 보고 --answers로 다시 실행', 4: '해부학 사전 검수 불합격, 리깅하지 않음 (손, 팔, 머리, 몸통, 다리가 몸에 맞지 않는 방향으로 그려짐. fix_guide의 요청서대로 그림을 다시 받음. FACING_LEFT는 파츠 그림과 기준 그림을 둘 다 좌우로 뒤집어 다시 실행)', 1: '오류' },
};
