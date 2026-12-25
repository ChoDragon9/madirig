// 명령줄 인자를 읽는다. 외부 라이브러리 없이.
import { nearName } from '../motion/setup.js';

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
      if (eq > 0) options[key] = a.slice(eq + 1);
      else if (BOOLEAN.has(key) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) options[key] = true;
      else options[key] = argv[++i];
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
/** 모르는 옵션이 있으면 알려 준다. 오타 난 옵션이 말없이 버려지지 않게. */
export function onlyOptions(options: Args['options'], known: string[]): void {
  const odd = Object.keys(options).filter(k => !known.includes(k)); if (!odd.length) return;
  throw new Error(`모르는 옵션이에요: ${odd.map(k => { const n = nearName(k, known); return `--${k}${n ? ` (혹시 --${n}?)` : ''}`; }).join(', ')}. 쓸 수 있는 것: ${known.map(k => `--${k}`).join(', ')}`);
}
