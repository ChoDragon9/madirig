// 바5, 사2, 사8, 사11, 사12, 아5, 아6: "나중"이던 걷기와 점프 검사. 기준표. 파일 입출력 없음.
import type { MotionLimit, Rule } from './rules.js';

export const GAIT2_RULES = {} as const satisfies Record<string, Rule>;
export const GAIT2_LIMITS = {} as const satisfies Record<string, MotionLimit>;
