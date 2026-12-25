// 동작을 고르는 규칙: 어떤 무기를 들었는지 보고 기본 동작 묶음을 어림한다. 파일 입출력 없음.
import { Rig, rigHeight } from '../player/rig.js';
import { Motion, MotionSet, validateMotion } from './format.js';

/** 기본 동작 묶음과, 어떤 캐릭터에 맞는지. */
/** 기본 동작이 쓰는 표정 이름. setup.json의 faces에 이 이름으로 그림을 넣으면 동작 중에 갈아 끼운다. */
export const FACES: Record<string, string> = {
  neutral: '평소 얼굴 (없으면 head.png)', blink: '눈 감음', serious: '진지함', angry: '화남', smile: '웃음', cheer: '활짝 웃음', damaged: '아파함', panic_gag: '깜짝 놀람 (익살)', masked: '가면이나 눈가림',
};

export const STYLES: Record<string, string> = {
  spear: '창: 길게 찌르고 휘두른다', staff: '지팡이: 들고 주문을 건다', blade: '한 손 검, 우산, 막대', dual: '짧은 무기 두 개', hoops: '고리나 접시 두 개', dual_f: '긴 칼 두 자루, 춤추듯',
  fan: '부채', tamb: '탬버린, 던졌다 받는다', heavy_staff: '무거운 지팡이나 망치, 느리고 크게', child_shield: '방패를 든 아이', child_lantern: '등불 지팡이를 든 아이',
};

/** 무기 수와 길이로 묶음을 어림한다. 성격까지는 알 수 없으므로 비서가 --style로 바꿀 수 있다. */
export function guessStyle(rig: Rig): { style: string; why: string } {
  const w = rig.weapons ?? [], H = rigHeight(rig);
  if (!w.length) return { style: 'blade', why: '무기가 없어 한 손 동작을 빈손으로 했어요' };
  if (w.length > 1) return { style: 'dual', why: '무기를 두 손에 하나씩 들었어요' };
  const part = rig.parts.find(p => p.name === w[0].part), b = rig.bones.findIndex(q => q.name === w[0].bone);
  // 무기 전체 길이: 그 무기 파츠의 정점이 퍼진 거리.
  let len = w[0].reach; if (part && b >= 0) { const v = part.vertices; let m = 0; for (let i = 0; i < v.length; i += 2) for (let j = 0; j < i; j += 2) m = Math.max(m, Math.hypot(v[i] - v[j], v[i + 1] - v[j + 1])); len = m; }
  return len > H * 0.62 ? { style: 'staff', why: `긴 무기를 들었어요 (키의 ${Math.round(len / H * 100)}%)` } : { style: 'blade', why: `짧은 무기를 들었어요 (키의 ${Math.round(len / H * 100)}%)` };
}

/** 파일에서 읽은 것을 동작 목록으로. 묶음이든 하나든 받는다. */
export function motionsOf(x: unknown, where: string): Motion[] {
  const list = (x as MotionSet)?.format === 'madirig-motions-1' ? (x as MotionSet).motions : Array.isArray(x) ? x as Motion[] : [x as Motion];
  for (const m of list) { const e = validateMotion(m); if (e.length) throw new Error(`${where}의 동작 ${(m as Motion)?.name ?? ''}을 쓸 수 없어요: ${e.slice(0, 3).join(' ')}`); }
  // 한 파일에 같은 이름이 둘이면 하나는 말없이 사라진다. 어느 것인지 사람이 정해야 한다.
  const twice = list.map(m => m.name).filter((n, i, a) => a.indexOf(n) !== i); if (twice.length) throw new Error(`${where}에 같은 이름의 동작이 둘 있어요: ${[...new Set(twice)].join(', ')}. 이름을 바꾸거나 하나를 빼 주세요.`);
  return list;
}

/** 뒤에 준 동작이 같은 이름의 앞 동작을 갈아 끼운다. */
export function mergeMotions(base: Motion[], extra: Motion[]): Motion[] {
  const out = base.slice();
  for (const m of extra) { const i = out.findIndex(q => q.name === m.name); if (i >= 0) out[i] = m; else out.push(m); }
  return out;
}
