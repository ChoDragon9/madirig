// 한국어 조사 붙이기. 받침이 있으면 앞의 것, 없으면 뒤의 것.
const DIGIT_BATCHIM = new Set(['0', '1', '3', '6', '7', '8']);
const LATIN_BATCHIM = new Set(['l', 'm', 'n', 'L', 'M', 'N']);

export function hasBatchim(word: string): boolean {
  const t = word.replace(/[)\]`'"\s]+$/u, '');
  const ch = t[t.length - 1];
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  if (DIGIT_BATCHIM.has(ch)) return true;
  return LATIN_BATCHIM.has(ch);
}

/** josa('머리', '이', '가') → '머리가' */
export function josa(word: string, withBatchim: string, without: string): string {
  return word + (hasBatchim(word) ? withBatchim : without);
}
export const iGa = (w: string): string => josa(w, '이', '가');
export const eulReul = (w: string): string => josa(w, '을', '를');
export const eunNeun = (w: string): string => josa(w, '은', '는');
export const waGwa = (w: string): string => josa(w, '과', '와');
