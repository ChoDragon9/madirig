// 천1~천12: 천과 머리카락. 기준표. 파일 입출력 없음.
import type { MotionLimit, Rule } from './rules.js';

export const CLOTH_RULES = {} as const satisfies Record<string, Rule>;
export const CLOTH_LIMITS = {} as const satisfies Record<string, MotionLimit>;
