// 표1~표14: 표정, 눈 깜빡임, 입 모양. 기준표. 파일 입출력 없음.
import type { MotionLimit, Rule } from './rules.js';

export const FACE_RULES = {} as const satisfies Record<string, Rule>;
export const FACE_LIMITS = {} as const satisfies Record<string, MotionLimit>;
