// 명령줄 인자를 읽는다. 외부 라이브러리 없이.
import { nearName } from '../motion/setup.js';
import type { HumanHand } from '../core/anatomy.js';
import { HAND_KINDS, type HandKind, type HandReview } from '../core/handkind.js';

export interface Args {
  command: string;
  positional: string[];
  options: Record<string, string | boolean>;
}

const BOOLEAN = new Set(['no-ask', 'no-vision', 'help', 'version', 'json', 'keep-parts', 'no-preview', 'quiet', 'loop', 'no-loop', 'motion']);

export function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const options: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') { options.help = true; continue; }
    if (a === '-v' || a === '-V') { options.version = true; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      let value: string | boolean;
      if (eq > 0) value = a.slice(eq + 1);
      else if (BOOLEAN.has(key) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) value = true;
      else value = argv[++i];
      // --human-hand는 손마다 따로 적어 반복할 수 있다. 마지막 것만 남기지 않고 쉼표로 이어 모두 읽는다.
      const before = options[key];
      options[key] = key === 'human-hand' && before !== undefined ? `${typeof before === 'string' ? before : ''},${typeof value === 'string' ? value : ''}` : value;
      continue;
    }
    positional.push(a);
  }
  const command = positional.shift() ?? (options.version ? 'version' : 'help');
  return { command, positional, options };
}

export const str = (v: string | boolean | undefined): string | undefined => (typeof v === 'string' ? v : undefined);
export const num = (v: string | boolean | undefined, fallback: number): number => {
  const n = typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
};

/** 숫자를 주어야 하는 옵션. 숫자가 아니면 넘겨짚지 않고 알려 준다. */
export function need(options: Args['options'], key: string): number | undefined {
  const v = options[key]; if (v === undefined) return undefined;
  const n = typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new Error(`--${key}에는 숫자를 주세요${typeof v === 'string' ? ` (받은 값: ${v})` : ''}.`);
  return n;
}
/** --human-hand 8=left,9=right,11=none: 사용자가 직접 보고 확인한 손. 파츠 번호 → 그려진 손의 쪽, 손이 아니면 none. 잘못 쓰면 넘겨짚지 않고 알려 준다. */
export function humanHands(options: Args['options']): Record<string, HumanHand> | undefined {
  const v = options['human-hand']; if (v === undefined) return undefined;
  const got: Record<string, HumanHand> = {};
  for (const one of (typeof v === 'string' ? v : '').split(',')) {
    const m = /^\s*(\d+)\s*=\s*(right|left|none)\s*$/.exec(one);
    if (!m) throw new Error(`--human-hand에는 <파츠 번호>=right나 <파츠 번호>=left, 손이 아닌 조각이면 <파츠 번호>=none을 주세요. 예: --human-hand 8=left,9=right${typeof v === 'string' ? ` (받은 값: ${v})` : ''}.`);
    const id = String(Number(m[1])), side = m[2] as HumanHand;
    if (got[id] && got[id] !== side) throw new Error(`--human-hand에 ${id}번 손을 ${got[id]}와 ${side}로 두 번 적었어요. 하나만 남겨 주세요.`);
    got[id] = side;
  }
  return got;
}
/**
 * 명령을 돌리기 전에 옵션을 모두 살핀다. 모르는 옵션, 값이 빠진 옵션(--ref), 값을 준 켜고 끄기 옵션(--no-ask=1), 줄 하나로 쓴 옵션(-no-ask)을 넘겨짚지 않는다.
 * optional은 값이 없어도 되는 옵션.
 */
export function checkArgs(args: Args, known: string[], optional: string[] = []): void {
  onlyOptions(args.options, known);
  const dash = args.positional.find(p => /^-[a-z]/i.test(p));
  if (dash) { const n = nearName(dash.slice(1), known); throw new Error(`모르는 옵션이에요: ${dash}. 옵션은 줄 두 개로 시작해요${n ? ` (혹시 --${n}?)` : ''}.`); }
  for (const [k, v] of Object.entries(args.options)) {
    if (BOOLEAN.has(k)) { if (typeof v === 'string') throw new Error(`--${k}에는 값을 주지 않아요 (받은 값: ${v}).`); }
    else if ((v === true || v === '') && !optional.includes(k)) throw new Error(`--${k}에 값을 주세요.`);
  }
}
/** 모르는 옵션이 있으면 알려 준다. 오타 난 옵션이 말없이 버려지지 않게. */
export function onlyOptions(options: Args['options'], known: string[]): void {
  const odd = Object.keys(options).filter(k => !known.includes(k)); if (!odd.length) return;
  throw new Error(`모르는 옵션이에요: ${odd.map(k => { const n = nearName(k, known); return `--${k}${n ? ` (혹시 --${n}?)` : ''}`; }).join(', ')}. ${known.length ? `쓸 수 있는 것: ${known.map(k => `--${k}`).join(', ')}` : '이 명령에는 옵션이 없어요.'}`);
}

/**
 * --human-hand는 사용자 확인 기록 파일(--human-confirm)이 있어야 쓴다.
 * 기록: {"by":"user","at":"2026-12-27T11:00:00+09:00","input_sha256":"입력 그림 sha256","hands":{"8":"left","9":"right"}}
 * 기록의 손과 --human-hand 값이 정확히 같아야 한다. 기록이 없으면 실행을 거부한다.
 */
export interface HumanConfirm { by: 'user'; at: string; input_sha256: string; hands: Record<string, HumanHand> }
export function checkHumanConfirm(hands: Record<string, HumanHand> | undefined, record: unknown): HumanConfirm | undefined {
  const how = '--human-confirm <기록.json>을 주세요. 기록은 사용자가 손 그림을 직접 보고 확인한 뒤 남기는 파일로, {"by":"user","at":"2026-12-27T11:00:00+09:00","input_sha256":"입력 그림 sha256","hands":{"8":"left"}} 형식이고 hands가 --human-hand 값과 같아야 해요.';
  if (!hands || !Object.keys(hands).length) return undefined;
  if (!record || typeof record !== 'object') throw new Error(`--human-hand는 사용자 확인 기록 없이는 쓸 수 없어요. ${how}`);
  const r = record as { by?: unknown; at?: unknown; input_sha256?: unknown; hands?: unknown };
  if (r.by !== 'user' || typeof r.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/.test(r.at) || typeof r.input_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(r.input_sha256) || !r.hands || typeof r.hands !== 'object') throw new Error(`사용자 확인 기록 형식이 맞지 않아요. ${how}`);
  const rec = r.hands as Record<string, unknown>;
  const keys = Object.keys(hands), recKeys = Object.keys(rec);
  if (keys.length !== recKeys.length || keys.some(k => rec[k] !== hands[k])) throw new Error(`사용자 확인 기록의 손이 --human-hand 값과 달라요. 기록: ${JSON.stringify(rec)}, 옵션: ${JSON.stringify(hands)}. 사용자가 확인한 값 그대로 주세요.`);
  return { by: 'user', at: r.at, input_sha256: r.input_sha256, hands: { ...hands } };
}

/**
 * 검수자 확인 기록(--hand-review)의 모양을 살핀다. 지문·종류·증거가 지금 입력과 맞는지는 run이 대조한다.
 * 기록: {"by":"또렷","at":"2026-12-28T22:50:00+09:00","input_sha256":"입력 그림 sha256","hand_kind":"glove",
 *        "hands":{"5":{"side":"right","surface":"back","thumb":"right","fingers":"down","mark":"back"}}}
 */
export function checkHandReview(record: unknown): HandReview {
  const how = '--hand-review <기록.json>을 주세요. 기록은 검수자가 debug/hands.webp를 직접 보고 남기는 파일로, {"by":"또렷","at":"2026-12-28T22:50:00+09:00","input_sha256":"입력 그림 sha256","hand_kind":"glove","hands":{"5":{"side":"right","surface":"back","thumb":"right","fingers":"down","mark":"back"}}} 형식이에요.';
  if (!record || typeof record !== 'object') throw new Error(`검수자 확인 기록을 읽을 수 없어요. ${how}`);
  const r = record as { by?: unknown; at?: unknown; input_sha256?: unknown; hand_kind?: unknown; hands?: unknown };
  if (typeof r.by !== 'string' || !r.by.trim() || typeof r.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/.test(r.at)
    || typeof r.input_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(r.input_sha256)
    || typeof r.hand_kind !== 'string' || !HAND_KINDS.includes(r.hand_kind as HandKind) || r.hand_kind === 'bare'
    || !r.hands || typeof r.hands !== 'object' || !Object.keys(r.hands).length) throw new Error(`검수자 확인 기록 형식이 맞지 않아요. ${how}`);
  const hands: HandReview['hands'] = {};
  for (const [id, v] of Object.entries(r.hands as Record<string, unknown>)) {
    const h = v as { side?: unknown; surface?: unknown; thumb?: unknown; fingers?: unknown; mark?: unknown } | null;
    if (!/^\d+$/.test(id) || !h || typeof h !== 'object'
      || (h.side !== 'right' && h.side !== 'left')
      || (h.surface !== 'palm' && h.surface !== 'back')
      || (h.thumb !== 'left' && h.thumb !== 'right')
      || (h.fingers !== 'up' && h.fingers !== 'down')
      || (h.mark !== 'palm' && h.mark !== 'back')) throw new Error(`검수자 확인 기록의 ${id}번 손 증거 형식이 맞지 않아요. ${how}`);
    hands[id] = { side: h.side, surface: h.surface, thumb: h.thumb, fingers: h.fingers, mark: h.mark };
  }
  return { by: r.by.trim(), at: r.at, input_sha256: r.input_sha256, hand_kind: r.hand_kind as HandKind, hands };
}
