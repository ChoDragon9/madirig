// 검사 결과를 한 줄씩 모은다. 파일 입출력 없음.
import { Allowance, CheckLine, Grade, MOTION_LIMITS, MOTION_RULES, MotionLimit, MotionLimitKey, Rule, RuleId } from './rules.js';

export const pct = (v: number, d = 1): string => `${(v * 100).toFixed(d)}%`;
/** 기준을 글로 적는다. 출처가 없으면 임시라고 밝힌다. */
export const limitText = (keys: MotionLimitKey[]): string => { const L = keys.map(k => MOTION_LIMITS[k] as MotionLimit); return `${L.some(l => !l.source) ? '임시 기준' : '기준'} ${L.map(l => (l.unit === '키' || l.unit === '키/초' || l.unit === '파츠 넓이의 몫' ? `${l.unit === '키/초' ? '초당 ' : ''}${l.unit === '파츠 넓이의 몫' ? '파츠' : '키'}의 ${+(l.value * 100).toFixed(2)}%` : l.unit === '배' && l.value < 1 ? `${+(l.value * 100).toFixed(1)}%` : `${+l.value.toFixed(3)}${l.unit}`)).join(', ')}`; };

export class Lines {
  readonly list: CheckLine[] = [];
  constructor(private readonly allow: Allowance[] = []) {}
  /** ok면 통과. 아니면 grade의 판정. 까닭을 적어 둔 과장이면 봐주고 그 까닭을 남긴다. */
  put(id: RuleId, ok: boolean, grade: Grade, value: number, text: string, limits: MotionLimitKey[], where = ''): void {
    const r: Rule = MOTION_RULES[id], why = !ok && r.allow ? this.allow.find(a => a.rule === r.allow)?.why : undefined;
    this.list.push({ id, label: r.label, grade, pass: ok, value: Math.round(value * 10000) / 10000, text: limits.length ? `${text} (${limitText(limits)})` : text, ...(where ? { where } : {}), ...(why !== undefined ? { allowed: why } : {}) });
  }
  /** 재지 못했거나 기준 없이 숫자만 적는 것. */
  note(id: RuleId, text: string, value = 0, skipped = true, where = ''): void { this.list.push({ id, label: MOTION_RULES[id].label, grade: 'info', pass: true, value: Math.round(value * 10000) / 10000, text, ...(where ? { where } : {}), ...(skipped ? { skipped: true as const } : {}) }); }
}
