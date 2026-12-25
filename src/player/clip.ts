// 리그에 맞춘 동작 (뼈마다 프레임별 회전값). 브라우저와 Node에서 같이 쓴다 (의존성 없음).

export interface ClipEvent { f: number; name: string }

export interface RigClip {
  name: string;
  title?: string;
  fps: number;
  /** 마지막 프레임 번호. 도는 동작이면 이 프레임이 처음과 같다. */
  frames: number;
  loop: boolean;
  /** 끝난 자세로 멈춰 있는다. */
  hold?: boolean;
  /** 앞으로 나아가는 빠르기 (리그 px/초). 게임이 이 빠르기로 옮기면 발이 미끄러지지 않는다. */
  speed?: number;
  /** 동작하는 동안 나아가는 거리 (리그 px). */
  travel?: number;
  /** 프레임마다 거기까지 나아간 거리 (리그 px, frames + 1개). 돌진처럼 한 번에 나아가는 동작에 있다. */
  path?: number[];
  events?: ClipEvent[];
  /** 발마다 디딘 프레임들 [처음, 끝]. 발소리나 먼지를 낼 때도 쓸 수 있다. */
  plant?: Record<'R' | 'L', Array<[number, number]>>;
  /** 일부러 한 과장과 그 까닭. 검사가 봐준 것이다. */
  allow?: Array<{ rule: string; why: string }>;
  face?: Array<[number, string]>;
  /** 게임이 이 동작을 트는 배속. 적어 둔 값일 뿐이라 재생기는 읽지 않는다 (play의 speed로 준다). */
  rate?: number;
  /** 맞는 쪽의 동작. at은 맞는 순간의 프레임(없으면 0), stop은 히트스톱의 길이(초). 히트스톱이 있는데 길이를 모르면 true. */
  react?: { at?: number; stop?: number | true };
  /** 움직인다고 적어 둔 팔다리와 일부러 고정한 팔다리. */
  limbs?: Partial<Record<'arm_R' | 'arm_L' | 'leg_R' | 'leg_L', 'move' | 'still'>>;
  /** 소리 시간표 [프레임, 소리]. 소리에 입이 맞는지 검사만 읽는다. */
  voice?: Array<[number, string]>;
  /** 뼈마다 기본 자세에 더하는 회전(도). 도는 동작은 frames개, 아니면 frames + 1개. */
  rot: Record<string, number[]>;
  /** 뼈마다 기본 자세에 더하는 이동 [x들, y들] (부모 좌표계). */
  move?: Record<string, [number[], number[]]>;
}

export const clipLength = (c: RigClip): number => c.frames / c.fps;

/** 소수 프레임 f가 놓인 두 프레임과 그 사이 몫. */
export function clipFrame(c: RigClip, f: number): [number, number, number] {
  const n = c.loop ? c.frames : c.frames + 1;
  if (c.loop) { const g = ((f % n) + n) % n, i = Math.floor(g) % n; return [i, (i + 1) % n, g - Math.floor(g)]; }
  const g = Math.max(0, Math.min(n - 1, f)), i = Math.floor(g);
  return [i, Math.min(n - 1, i + 1), g - i];
}

/** 그 프레임에 켜 둘 표정. */
export function clipFace(c: RigClip, f: number): string | undefined {
  let out: string | undefined;
  for (const [k, v] of c.face ?? []) { if (k <= f + 1e-6) out = v; else break; }
  return out;
}

/** 프레임 f까지 나아간 거리 (리그 px). 나아가는 자리가 없는 동작이면 0. */
export function clipPath(c: RigClip, f: number): number {
  const p = c.path; if (!p || !p.length) return 0;
  const g = Math.max(0, Math.min(p.length - 1, f)), i = Math.floor(g), j = Math.min(p.length - 1, i + 1);
  return p[i] + (p[j] - p[i]) * (g - i);
}
