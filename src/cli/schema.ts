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
      meta: '{tool, version, candidate, score, pass, variant, scale, blend, summary, sheet_joints, anatomy, attach}. sheet_joints는 파츠별 관절 자리(입력 그림 px), anatomy는 손과 팔 사전 검수의 결과("pass"여야 동작을 입힌다), attach는 답 파일에서 소품이 붙는 곳',
    },
    play: '자세 = {rot: {뼈: 더할 회전}, move: {뼈: [dx, dy]}, ik: {ik 이름: [x, y]}}. src/player/rig.ts의 RigPlayer가 world(자세) → 뼈 행렬, skin(파츠, 행렬) → 정점 위치를 계산한다. 의존성이 없어 브라우저에서도 쓴다.',
  },
  report: {
    title: 'report.json',
    fields: {
      status: '"ok"(합격한 안이 있음) | "below"(합격선 미달)',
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
      attach: '{소품 이름: 붙는 곳}. head, torso, hand_R, hand_L, 또는 다른 소품 이름',
      checks: '{질문 id: 답}. 손 좌우는 손 인식 모델이 먼저 가린다. 모델이 못 가린 손 파츠만 세 가지를 묻는다 (리깅을 막는 질문. debug/hands.webp를 크게 보고 답한다): hand_<번호>_surface: palm|back|unsure (보이는 면), hand_<번호>_thumb: left|right|hidden|unsure (손가락을 위로 세운 그림에서 엄지 쪽), hand_<번호>_is: right|left|unsure (오른손인지 왼손인지), hand_<번호>_by: human (모델과 답이 다를 때 사람이 직접 확인했다는 표시. 사람만 적는다), hair: ok|swapped|unsure, view: ok|mixed|unsure, place_<파츠>: ok|wrong|unsure',
      nudge: '{파츠 이름: {dx, dy, scale}}. 소켓 없는 파츠(머리카락, 소품)의 자리를 옮긴다. 단위는 붙는 파츠 그림의 px',
    },
    example: { parts: { 4: 'hat', 12: 'staff', 13: 'lantern' }, attach: { hat: 'head', staff: 'hand_R', lantern: 'staff' }, checks: { hand_8_surface: 'back', hand_8_thumb: 'left', hand_8_is: 'right', hand_9_surface: 'palm', hand_9_thumb: 'left', hand_9_is: 'left', hair: 'ok', view: 'ok' }, nudge: { hair_back: { dx: 0, dy: -10, scale: 1 } } },
  },
  setup: {
    title: 'setup.json (madirig animate --setup으로 넘기는 꾸밈 설정)',
    note: 'animate가 결과 폴더에 어림한 값을 채운 setup.json을 남긴다. setup.webp를 보고 틀린 곳만 고쳐 다시 돌린다. 좌표는 parts/<이름>.png의 px.',
    fields: {
      weapons: '[{part, hand: "R"|"L", grip: [x, y](쥐는 자리), tip: [x, y](무기 끝), scale?}]. R은 화면 앞쪽 손',
      soft: '{파츠 이름: "hair"|"cape"|"skirt"|"ribbon"|"hang"|"none"}. 흔들리는 종류. hang은 매달려 늘 아래로 늘어지는 것(등불)',
      place: '{파츠 이름: {at: [x, y](파츠 그림에서 붙는 자리), on(neck, hip, shoulder_R 같은 관절이나 뼈 이름), bone?, scale?, rot?, layer?: "back"|"front"|{over: 파츠}|{under: 파츠}}}. 리그에서 빠진 파츠를 놓을 자리',
      drop: '[파츠 이름]. 게임에서 쓰지 않을 파츠 (접은 우산과 편 우산처럼 겹치는 것)',
      faces: '{표정 이름: 그림 파일}. head.png와 같은 비율로 그린 머리 그림. 경로는 setup.json 기준. 기본 동작이 부르는 이름: neutral, blink(눈 감음), serious(진지함), angry(화남), smile(웃음), cheer(활짝 웃음), damaged(아파함), panic_gag(깜짝 놀람), masked(가면)',
      style: '기본 동작 묶음 이름 (madirig motion list)', main: '"R"|"L". 주로 쓰는 무기를 쥔 손',
    },
  },
  motion: {
    title: '동작 파일 (madirig-motion-1), 여럿을 묶으면 madirig-motions-1 {style, title, motions}',
    note: '캐릭터와 상관없이 쓰는 동작. 입힐 때 몸 비율과 관절 한계에 맞춘다. 각도는 화면 기준(0 오른쪽, 90 아래), 길이는 다리 길이의 배.',
    fields: {
      name: '동작 이름', fps: '초당 장수', frames: '마지막 프레임 번호', loop: '반복하는지', hold: '끝난 자세로 멈추는지', stride: '한 바퀴에 나아가는 거리 (걷기, 달리기)', travel: '동작하는 동안 나아가는 거리 (돌진, 내딛는 공격)', path: '프레임마다 거기까지 나아간 거리 (frames+1개). 없으면 두 발을 든 동안 나아간다',
      events: '[{f, name}]. 때리는 순간은 hit, 던질 때 throw, 받을 때 catch', face: '[[프레임, 표정 이름]]', plant: '{R: [[처음, 끝]], L: [[처음, 끝]]}. 발이 바닥을 디딘 프레임. 없으면 발의 높이와 움직임으로 어림한다',
      allow: '[{rule, why}]. 일부러 한 과장. 까닭을 적은 것만 검사가 봐주고 결과에 목록으로 남는다. rule: float(두 발이 뜸), stretch(팔다리를 늘림), limp(다리를 젊), spin(한 바퀴 돌림), kick(무릎을 펴고 높이 참), quick(준비 없이 때림), cover(얼굴을 가림), release(무기를 손에서 놓음)',
      ch: '{채널: [값]}. 반복이면 frames개, 아니면 frames+1개. 채널: hip.x, hip.y, hip, chest, head(선 자세에서 돈 각도), arm_R_up, arm_R_lo, arm_L_up, arm_L_lo(팔이 가리키는 방향), hand_R, hand_L(손목이 꺾인 각도), weapon_R, weapon_L(무기 끝이 가리키는 방향), ankle_R.x, ankle_R.y, ankle_L.x, ankle_L.y(고관절 아래에서 앞으로, 디딘 높이에서), foot_R, foot_L(발바닥이 기운 각도)',
    },
  },
  character: {
    title: 'game/<이름>.json (madirig-character-1)',
    note: '게임에 넣는 자료. 재생기(madirig-player.mjs)가 읽는다: load(주소) → Character, character.actor() → Actor.',
    fields: { name: '캐릭터 이름', image: '그림 파일 이름 (같은 폴더)', imageSize: '[w, h]', height: '키 (리그 px)', rig: 'rig.json과 같은 형식. 파츠 그림이 한 장에 모여 uvs가 그 그림의 px를 가리킨다. springs(흔들리는 뼈), weapons, faces가 더해진다', clips: '{이름: {fps, frames, loop, speed(걷기 빠르기, 리그 px/초), path(돌진처럼 한 번에 나아가는 동작에서 프레임마다 나아간 거리, 리그 px), events, face, rot: {뼈: [도]}, move: {hip: [[x], [y]]}}}' },
    play: 'actor.play(이름, {fade, then, speed, from, onEnd}), actor.update(초), actor.positions(정점 [x0, y0, ...]), actor.indices(삼각형), character.uvs(0..1). 게임에 자기 그리기 방식이 있으면 이 셋을 그대로 넘긴다. indices는 actor.indexVersion이 바뀔 때만 다시 넘기면 된다.',
  },
  exit_codes: { 0: '합격한 안이 있음 (animate는 리그와 동작이 모두 기준을 지킴)', 2: '안은 냈지만 합격선 미달 (animate는 결과를 냈지만 리그나 동작이 기준 아래)', 3: '비서의 답이 필요함, 리깅하지 않음 (questions.json을 보고 --answers로 다시 실행)', 5: '확인 필요. 오류는 없지만 그림을 보고 답해야 할 것이 남음 (answers.template.json의 checks에 ok, problem, unsure로 답해 --answers로 다시 실행)', 4: '해부학 사전 검수 불합격, 리깅하지 않음 (손이나 팔이 몸에 맞지 않는 방향으로 그려짐. fix_guide의 요청서대로 그림을 다시 받음)', 1: '오류' },
};
