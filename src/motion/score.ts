// 동작 검수 점수: 검사 줄을 0~100 숫자로 바꾼다. 파일 입출력 없음.
//
// 점수는 모션 연출을 정하는 숫자가 아니라, 해부학·이론 기준에서 얼마나 벗어났는지를
// 한눈에 견주는 숫자다. 그래서 벗어난 줄의 등급으로만 감점한다.
// - error(불합격) -12, warn(경고) -4, ask(그림을 보고 답할 것) -2, info(알림) 0.
//   알림은 임시 기준이거나 숫자만 적는 것이라 감점하지 않는다. 스타일을 정하게 되면 안 되기 때문이다.
// - 같은 검사가 여러 줄로 나와도 가장 무거운 등급 하나로만 감점한다. 같은 어긋남을 두 번 세지 않는다.
// - 봐준 것(allowed, 까닭을 적은 과장)과 재지 못한 것(skipped)은 감점하지 않는다.
//   재지 못한 수는 따로 세어 보고서에 남긴다. 점수가 높다고 다 잰 것은 아니다.
// 95점 목표의 뜻: 오류가 없고, 경고 하나쯤까지는 허용되는 상태다(경고 1개 = 96점).
import { CheckLine, Grade } from './rules.js';

export const MOTION_DEDUCT: Record<Grade, number> = { error: 12, warn: 4, ask: 2, info: 0 };

export interface MotionScore { /** 0~100, 소수 첫째 자리. 잰 검사가 하나도 없으면 null. */ score: number | null; /** 재지 못한 검사 수. 감점하지 않는다. */ unmeasured: number; /** 감점한 검사: 번호와 뺀 점수. */ deductions: Array<{ id: string; label: string; grade: Grade; points: number }> }

export function scoreOf(checks: CheckLine[]): MotionScore {
  const worst = new Map<string, CheckLine>();
  let measured = 0, unmeasured = 0;
  for (const c of checks) {
    if (c.skipped) { if (/^재지 못함/.test(c.text)) unmeasured++; continue; }
    measured++;
    if (c.pass || c.allowed !== undefined || MOTION_DEDUCT[c.grade] === 0) continue;
    const old = worst.get(c.id);
    if (!old || MOTION_DEDUCT[c.grade] > MOTION_DEDUCT[old.grade]) worst.set(c.id, c);
  }
  const deductions = [...worst.values()].map(c => ({ id: c.id, label: c.label, grade: c.grade, points: MOTION_DEDUCT[c.grade] })).sort((a, b) => b.points - a.points || a.id.localeCompare(b.id));
  const score = measured === 0 ? null : Math.max(0, Math.round((100 - deductions.reduce((s, d) => s + d.points, 0)) * 10) / 10);
  return { score, unmeasured, deductions };
}

/** 전체 동작 점수: 가장 낮은 클립 점수다. 평균으로 내면 나쁜 동작 하나가 묻히기 때문이다. 전체(whole) 줄의 감점도 견준다. */
export function setScoreOf(motions: Array<{ score: number | null }>, whole: CheckLine[]): number | null {
  const scores = [...motions.map(m => m.score), scoreOf(whole).score].filter((s): s is number => s !== null);
  return scores.length ? Math.min(...scores) : null;
}
