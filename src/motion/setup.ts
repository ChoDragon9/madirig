// 사람이나 비서가 고친 setup.json을 쓰기 전에 살핀다. 오타 하나로 무기나 머리카락이 사라진 채 넘어가지 않게. 파일 입출력 없음.
import { STYLES } from './library.js';
import type { Setup } from './extras.js';

const KEYS = ['weapons', 'soft', 'place', 'drop', 'faces', 'mouths', 'style', 'main', 'heightM', 'flip'] as const;
const MOUTHS = ['rhubarb', 'toonboom', 'two'];
const SOFT = ['hair', 'cape', 'skirt', 'ribbon', 'hang', 'none'];
/** 가까운 이름을 하나 골라 준다. */
export function nearName(x: string, names: Iterable<string>): string | null {
  const dist = (a: string, b: string): number => { let row = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; } return row[b.length]; };
  let best: string | null = null, d = Math.max(2, Math.floor(x.length / 3)) + 1; for (const n of names) { const v = dist(x.toLowerCase(), n.toLowerCase()); if (v < d) { d = v; best = n; } }
  return best;
}
const hint = (x: string, names: Iterable<string>): string => { const n = nearName(x, names); return n ? ` 혹시 ${n}인가요?` : ''; };

/** 잘못된 곳을 모두 적어 돌려준다. 비어 있으면 쓸 수 있다. sizes는 파츠 이름 → 그림 크기, spots는 붙일 수 있는 관절과 뼈 이름. */
export function validateSetup(x: unknown, sizes: Map<string, [number, number]>, spots: string[]): string[] {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return ['setup.json은 {"weapons": ..., "soft": ...} 같은 객체여야 해요.'];
  const s = x as Setup & Record<string, unknown>, err: string[] = [], parts = [...sizes.keys()];
  const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v), num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const part = (n: unknown, at: string): n is string => { if (typeof n === 'string' && sizes.has(n)) return true; err.push(`${at}: ${JSON.stringify(n)}라는 파츠가 없어요.${typeof n === 'string' ? hint(n, parts) : ''}`); return false; };
  const point = (v: unknown, n: string, at: string): void => { const z = sizes.get(n)!; if (!Array.isArray(v) || v.length !== 2 || !v.every(num)) err.push(`${at}은 [x, y] 두 숫자여야 해요 (${JSON.stringify(v)}).`); else if (v[0] < 0 || v[1] < 0 || v[0] > z[0] || v[1] > z[1]) err.push(`${at} [${v.join(', ')}]이 ${n}.png(${z.join('x')}) 밖이에요.`); };
  const scale = (v: unknown, at: string): void => { if (v !== undefined && !(num(v) && v > 0 && v <= 20)) err.push(`${at}은 0보다 큰 숫자여야 해요 (${JSON.stringify(v)}).`); };
  for (const k of Object.keys(s)) if (!(KEYS as readonly string[]).includes(k)) err.push(`모르는 항목이에요: ${k}.${hint(k, KEYS)} 쓸 수 있는 것: ${KEYS.join(', ')}`);
  if (s.weapons !== undefined) {
    if (!Array.isArray(s.weapons)) err.push('weapons는 목록이어야 해요.');
    else s.weapons.forEach((w, i) => {
      const at = `weapons[${i}]`; if (!obj(w)) { err.push(`${at}가 객체가 아니에요.`); return; }
      for (const k of Object.keys(w)) if (!['part', 'hand', 'grip', 'tip', 'scale'].includes(k)) err.push(`${at}에 모르는 항목이 있어요: ${k}.${hint(k, ['part', 'hand', 'grip', 'tip', 'scale'])}`);
      if (w.hand !== 'R' && w.hand !== 'L') err.push(`${at}.hand는 "R"이나 "L"이어야 해요 (${JSON.stringify(w.hand)}).`);
      if (part(w.part, at)) { if (w.grip !== undefined) point(w.grip, w.part, `${at}.grip`); if (w.tip !== undefined) point(w.tip, w.part, `${at}.tip`); }
      scale(w.scale, `${at}.scale`);
    });
  }
  if (s.soft !== undefined) { if (!obj(s.soft)) err.push('soft는 {파츠: 종류}여야 해요.'); else for (const [n, k] of Object.entries(s.soft)) { part(n, 'soft'); if (!SOFT.includes(k as string)) err.push(`soft.${n}: ${JSON.stringify(k)}라는 종류가 없어요.${typeof k === 'string' ? hint(k, SOFT) : ''} 쓸 수 있는 것: ${SOFT.join(', ')}`); } }
  if (s.place !== undefined) {
    if (!obj(s.place)) err.push('place는 {파츠: {at, on}}이어야 해요.');
    else for (const [n, p] of Object.entries(s.place)) {
      const at = `place.${n}`; if (!obj(p)) { err.push(`${at}가 객체가 아니에요.`); continue; }
      if (part(n, 'place')) point(p.at, n, `${at}.at`);
      for (const k of ['on', 'bone'] as const) if ((k === 'on' || p.bone !== undefined) && !spots.includes(p[k] as string)) err.push(`${at}.${k}: ${JSON.stringify(p[k])}라는 자리가 없어요.${typeof p[k] === 'string' ? hint(p[k] as string, spots) : ''}`);
      scale(p.scale, `${at}.scale`); if (p.rot !== undefined && !num(p.rot)) err.push(`${at}.rot은 숫자(도)여야 해요.`);
      const l = p.layer as unknown; if (l !== undefined && l !== 'back' && l !== 'front') { const ref = obj(l) ? l.over ?? l.under : undefined; if (ref === undefined) err.push(`${at}.layer는 "back", "front", {"over": 파츠}, {"under": 파츠} 중 하나예요.`); else part(ref, `${at}.layer`); }
    }
  }
  if (s.drop !== undefined) { if (!Array.isArray(s.drop)) err.push('drop은 파츠 이름 목록이어야 해요.'); else for (const n of s.drop) part(n, 'drop'); }
  if (s.faces !== undefined) { if (!obj(s.faces)) err.push('faces는 {표정 이름: 그림 파일}이어야 해요.'); else for (const [n, f] of Object.entries(s.faces)) {
    if (!obj(f)) { if (typeof f !== 'string' || !f) err.push(`faces.${n}은 그림 파일 이름이어야 해요.`); continue; }
    // 얼굴 파츠만 갈아 끼우는 표정: {대신할 파츠: 그림 파일, 끌 파츠는 null}
    if (!Object.keys(f).length) err.push(`faces.${n}에 갈아 끼울 파츠가 없어요.`);
    for (const [p, v] of Object.entries(f)) { part(p, `faces.${n}`); if (v !== null && (typeof v !== 'string' || !v)) err.push(`faces.${n}.${p}은 그림 파일 이름이거나, 그 표정에서 끌 때는 null이어야 해요.`); }
  } }
  if (s.mouths !== undefined && !MOUTHS.includes(s.mouths as string)) err.push(`mouths는 ${MOUTHS.join(', ')} 가운데 하나예요 (${JSON.stringify(s.mouths)}).`);
  if (s.style !== undefined && !(typeof s.style === 'string' && s.style in STYLES)) err.push(`style: ${JSON.stringify(s.style)}라는 동작 묶음이 없어요.${typeof s.style === 'string' ? hint(s.style, Object.keys(STYLES)) : ''} 있는 것: ${Object.keys(STYLES).join(', ')}`);
  if (s.main !== undefined && s.main !== 'R' && s.main !== 'L') err.push(`main은 "R"이나 "L"이어야 해요 (${JSON.stringify(s.main)}).`);
  if (s.heightM !== undefined && !(num(s.heightM) && s.heightM > 0 && s.heightM <= 100)) err.push(`heightM은 캐릭터의 키를 m로 적은 숫자여야 해요 (${JSON.stringify(s.heightM)}). 120cm면 1.2예요.`);
  if (s.flip !== undefined && s.flip !== 'ok' && s.flip !== 'never') {
    const keep = obj(s.flip) ? s.flip.keep : undefined; if (!Array.isArray(keep) || !keep.length || Object.keys(s.flip as object).length > 1) err.push(`flip은 "ok"(그냥 뒤집어도 됨), "never"(뒤집지 않음), {"keep": [그대로여야 하는 파츠]} 중 하나여야 해요 (${JSON.stringify(s.flip)}).`); else for (const n of keep) part(n, 'flip.keep');
  }
  return err;
}
