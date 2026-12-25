// 자6, 자7, 자8, 차5, 차6, 차7: "나중"이던 이어짐과 연출 검사. 기준표. 파일 입출력 없음.
import type { MotionLimit, Rule } from './rules.js';

export const ACT2_RULES = {} as const satisfies Record<string, Rule>;
export const ACT2_LIMITS = {} as const satisfies Record<string, MotionLimit>;
