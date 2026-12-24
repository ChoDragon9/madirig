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
  events?: ClipEvent[];
  face?: Array<[number, string]>;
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
