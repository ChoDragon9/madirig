// 명령줄 인자를 읽는다. 외부 라이브러리 없이.

export interface Args {
  command: string;
  positional: string[];
  options: Record<string, string | boolean>;
}

const BOOLEAN = new Set(['no-ask', 'no-vision', 'help', 'version', 'json', 'keep-parts', 'no-preview', 'quiet', 'loop', 'no-loop']);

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
