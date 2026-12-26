// 표1~표14: 표정, 눈 깜빡임, 입 모양. 그 검사에 쓸 얼굴 파츠나 소리 시간표가 없는 캐릭터와 동작은 "재지 않음"으로만 적는다. 파일 입출력 없음.
import { RigClip } from '../player/clip.js';
import { beyond, Box, CELLS, colorGap, ends, faceModel, FaceModel, FaceRole, faceSpans, Grid, gridOver, Layer, openings, paint, shiftOf, shownLayers, Span, stack, thickness } from './face-parts.js';
import { FACES } from './library.js';
import { pct } from './lines.js';
import type { Lines } from './lines.js';
import type { CheckContext, Probe } from './probe.js';
import { MOTION_LIMITS as L, RuleId } from './rules.js';

const HALF = 'blink_half', MOUTH = /^mouth_([A-HX])$/, HAPPY = ['smile', 'cheer', 'happy'], SAD = ['sad'], ANGRY = ['angry'];
const models = new WeakMap<CheckContext, FaceModel>(), kept = new WeakMap<FaceModel, Map<string, unknown>>();
/** 같은 캐릭터의 같은 표정은 동작마다 다시 그리지 않는다. */
const once = <T>(m: FaceModel, key: string, make: () => T): T => { let c = kept.get(m); if (!c) kept.set(m, (c = new Map())); if (!c.has(key)) c.set(key, make()); return c.get(key) as T; };
const letter = (face: string): string => MOUTH.exec(face)?.[1] ?? '';
const shut = (l: string): boolean => l === '' || l === 'A' || l === 'X';
const ms = (s: number): string => `${Math.round(s * 1000)}ms`;
/** 색 차이가 이보다 작으면 같은 그림의 색이 조금 달라진 것으로 본다 (임시). 이 값만으로 떨어뜨리지 않는다. */
const SAME = 40;
const called = (f: string): string => f || '기본 얼굴';

export function checkFace(cx: CheckContext, p: Probe, out: Lines): void {
  let m = models.get(cx); if (!m) models.set(cx, (m = faceModel(cx.rig, cx.images, cx.H)));
  const { clip } = p, spans = faceSpans(clip, m.faces), shown = [...new Set(spans.map(s => s.face))];
  checkPictures(m, clip, out); checkClosed(m, shown, out); checkPupil(m, shown, out); checkBlink(m, clip, out);
  checkMouthPlace(m, shown, out); checkMouthSet(cx, m, clip, shown, out); checkVoice(cx, m, clip, spans, out); checkMood(m, shown, out); checkSwap(m, clip, out);
}
const base = (m: FaceModel, ...roles: FaceRole[]): Layer[] => m.layers.filter(l => !l.face && l.box && roles.includes(l.role));

/** 표1: 부르는 그림이 있는지. 재생기는 없는 표정을 기본 얼굴로 그리므로, 기본 동작이 분위기로 부르는 이름은 보고 답하게 하고 나머지는 오류로 본다. */
function checkPictures(m: FaceModel, clip: RigClip, out: Lines): void {
  if (m.loose.length) out.note('표1', `재지 못함: ${m.loose.join(', ')}이 head 뼈를 따라 움직이지 않아 얼굴에 맞는지 잴 수 없음. setup.json의 place에서 on을 head로 적어 주세요`, m.loose.length);
  const names = [...new Set((clip.face ?? []).map(q => q[1]))].filter(n => n !== 'neutral');
  if (!m.faces.size && !base(m, 'eye', 'white', 'pupil', 'mouth').length) { out.note('표1', '재지 않음: 갈아 끼울 얼굴 그림이 없는 캐릭터'); return; }
  if (!names.length) { out.note('표1', '재지 않음: 표정을 부르지 않는 동작'); return; }
  const blank = (n: string): boolean => { const l = m.layers.filter(q => q.face === n); return l.length > 0 && l.every(q => !q.box); };
  const eyes = base(m, 'eye', 'white').length > 0, gone = names.filter(n => !m.faces.has(n) || blank(n));
  const need = gone.filter(n => m.faces.has(n) || !Object.hasOwn(FACES, n) || (n === 'blink' && eyes)), soft = gone.filter(n => !need.includes(n));
  if (need.length) out.put('표1', false, 'error', need.length, `동작이 부르는 얼굴 그림이 없거나 비어 있음: ${need.join(', ')}. setup.json의 faces에 넣어 주세요`, [], at(clip, need[0]));
  if (soft.length) out.put('표1', false, 'warn', soft.length, `${soft.join(', ')} 그림이 없어 그동안 기본 얼굴이 나옴. 그대로 괜찮은지 봐 주세요`, [], at(clip, soft[0]));
  if (!gone.length) out.put('표1', true, 'error', 0, `부르는 얼굴 그림 ${names.length}개가 모두 있음`, []);
}
const at = (clip: RigClip, face: string): string => { const q = clip.face?.find(f => f[1] === face); return q ? `${face} ${q[0]}프레임` : face; };

/** 표2: 다 감았다고 적은 표정(blink)에서 뜬 눈이 보이는지. */
function checkClosed(m: FaceModel, shown: string[], out: Lines): void {
  if (!shown.includes('blink')) { out.note('표2', m.faces.has('blink') ? '재지 않음: 눈을 감지 않는 동작' : '재지 않음: 감은 눈(blink) 그림이 없음'); return; }
  const r = once(m, 'closed', () => closedEyes(m));
  if (r.skip) out.note('표2', `재지 않음: ${r.skip}`); else if (r.wrong) out.put('표2', false, 'error', 1, r.wrong, [], 'blink'); else if (r.near) out.put('표2', false, 'ask', 1, r.near, [], 'blink');
  // 남은 두께는 뜬 눈 파츠만 세므로, 갈아 끼운 그림이 색만 바꾼 뜬 눈인지는 따로 묻는다. 출처가 없는 기준이라 떨어뜨리지 않는다.
  else if (r.left! <= L.eyeLeft.value && r.like! > L.eyeLike.value) out.put('표2', false, 'ask', r.like!, `감은 눈 그림에서 뜬 눈이 있던 자리의 ${pct(r.like!, 0)}가 살색보다 뜬 눈의 색에 가까움. 눈이 정말 감겼는지 그림을 보고 답해 주세요`, ['eyeLike'], `blink ${r.likeAt}`);
  // 자리를 옮기거나 줄여 그린 뜬 눈은 같은 자리를 견주는 값으로는 잡히지 않는다. 뜬 눈 안쪽의 색이 감은 눈 그림에 남았는지 본다.
  else if (r.left! <= L.eyeLeft.value && r.rest! > L.eyeRest.value) out.put('표2', false, 'ask', r.rest!, `감은 눈 그림에 뜬 눈 안쪽의 색이 남아 있음 (뜬 눈 넓이의 ${pct(r.rest!, 0)}). 뜬 눈을 옮기거나 줄여 그린 것이 아닌지 그림을 보고 답해 주세요`, ['eyeRest'], `blink ${r.restAt}`);
  else out.put('표2', r.left! <= L.eyeLeft.value, 'warn', r.left!, `감은 눈 둘레에 뜬 눈이 ${r.left!.toFixed(1)}px 두께로 남음`, ['eyeLeft'], r.left! > L.eyeLeft.value ? `blink ${r.where}` : '');
}
function closedEyes(m: FaceModel): { skip?: string; wrong?: string; near?: string; left?: number; where?: string; /** 뜬 눈이 있던 칸 가운데 감은 뒤에도 살색보다 뜬 눈의 색에 가까운 몫 (눈마다 재어 큰 쪽). */ like?: number; likeAt?: string; /** 뜬 눈 안쪽의 색이 감은 눈 그림 어디에든 남은 넓이 (뜬 눈에 견준 몫). */ rest?: number; restAt?: string } {
  const closed = shownLayers(m, 'blink'), open = base(m, 'eye', 'white', 'pupil');
  if (!open.length) {
    // 머리를 통째로 그린 표정: 눈이 어디인지 모르므로, 뜬 얼굴과 똑같은 그림인지만 본다.
    const a = base(m, 'head')[0], b = closed.find(l => l.role === 'head' && l.face); if (!a || !b) return { skip: '눈을 따로 나눈 파츠(eye_open)가 없음' };
    const g = gridOver([a.box!, b.box!], m.px), p = paint(a, g), q = paint(b, g);
    if (p.every((c, i) => (c < 0) === (q[i] < 0) && (c < 0 || colorGap(c, q[i]) < 1))) return { wrong: '감은 눈(blink) 그림이 기본 머리 그림과 똑같아 눈이 뜬 채임' };
    // 점 하나나 입만 달라도 같은 그림이 아니게 되므로, 눈을 가를 수 없는 그림은 모두 보고 답하게 한다.
    return { near: '눈이 머리 그림에 함께 그려져 있어 남은 눈알을 잴 수 없음. 감은 눈(blink) 그림에서 눈이 정말 감겼는지 보고 답해 주세요' };
  }
  const lids = closed.filter(l => l.face === 'blink' && ['eye', 'white', 'pupil'].includes(l.role)), on = closed.filter(l => !l.face && open.includes(l)), g = gridOver(open.map(l => l.box!), m.px, 6), was = open.map(l => paint(l, g));
  const same = lids.find(l => { const o = open.find(q => q.slot === l.slot); if (!o) return false; const a = paint(l, g), b = was[open.indexOf(o)]; return a.every((c, i) => (c < 0) === (b[i] < 0) && (c < 0 || colorGap(c, b[i]) < 1)); });
  if (same) return { wrong: `감은 눈 그림(${same.name})이 뜬 눈 그림과 똑같음` };
  // 뜬 눈은 통째로 바뀌어야 한다. 흰자와 눈동자는 앞에 그린 감은 눈이 조금이라도 덮으면, 덮지 못하고 남은 두께로 따진다.
  const lit = on.filter(l => l.role === 'eye' || !lids.some(k => { if (closed.indexOf(k) < closed.indexOf(l)) return false; const a = paint(k, g), b = was[open.indexOf(l)]; return b.some((c, i) => c >= 0 && a[i] >= 0); }));
  if (lit.length) return { wrong: `눈을 감은 동안에도 뜬 눈 그림이 켜져 있음: ${lit.map(l => l.name).join(', ')}` };
  // 눈 둘레의 살색. 뜬 눈 그림에 든 눈꺼풀의 살색은 남은 눈알로 세지 않는다.
  const all = stack(shownLayers(m, ''), g), now = stack(closed, g), eye = new Uint8Array(g.w * g.h); was.forEach(c => c.forEach((v, i) => { if (v >= 0) eye[i] = 1; }));
  let best = { left: 0, where: '', like: 0, likeAt: '', rest: 0, restAt: '' };
  for (const side of [...new Set(open.map(l => l.side))]) {
    const mine = new Uint8Array(g.w * g.h); open.forEach((l, k) => { if (l.side === side) was[k].forEach((v, i) => { if (v >= 0) mine[i] = 1; }); });
    const skin = around(g, mine, eye, all.color), left = new Uint8Array(g.w * g.h), name = side ? `${side.slice(1)} 눈` : '눈'; let ball = 0, still = 0;
    for (let i = 0; i < left.length; i++) {
      if (!mine[i] || colorGap(all.color[i], skin) <= 60) continue; ball++; if (now.top[i] < 0) continue;
      const gap = colorGap(now.color[i], all.color[i]); if (gap < colorGap(now.color[i], skin)) still++; if (gap < SAME && !lids.includes(closed[now.top[i]])) left[i] = 1;
    }
    const t = thickness(g, left), like = ball ? still / ball : 0; if (t > best.left) best = { ...best, left: t, where: name }; if (like > best.like) best = { ...best, like, likeAt: name };
    const rest = leftover(open.filter(l => l.side === side), lids.filter(l => l.side === side || !l.side), m.px, skin); if (rest > best.rest) best = { ...best, rest, restAt: name };
  }
  return best;
}
/** 뜬 눈 안쪽(가장자리에서 3px 넘게 들어간 곳)의 색이 감은 눈 그림에 남은 넓이. 뜬 눈의 살색이 아닌 넓이에 견준다. 가장자리의 선 색은 속눈썹에도 쓰이므로 뺀다. 살색과의 차이 60은 위의 남은 눈 재기와 같은 임시 값. */
function leftover(open: Layer[], lids: Layer[], px: number, skin: number): number {
  const boxes = [...open, ...lids].flatMap(l => (l.box ? [l.box] : [])); if (!lids.length || !boxes.length) return 0;
  const g = gridOver(boxes, px, 2), was = stack(open, g).color, now = stack(lids, g).color, deep = (i: number, r: number): boolean => { const x = i % g.w, y = (i - x) / g.w; if (x < r || y < r || x >= g.w - r || y >= g.h - r) return false; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (was[i + dy * g.w + dx] < 0) return false; return true; };
  const line: number[] = [], inner: number[] = []; let ball = 0;
  const keep = (into: number[], c: number): void => { if (!into.some(q => colorGap(q, c) < SAME / 2)) into.push(c); };
  was.forEach((c, i) => { if (c < 0 || colorGap(c, skin) <= 60) return; ball++; if (!deep(i, CELLS)) keep(line, c); else if (deep(i, CELLS * 3)) keep(inner, c); });
  const own = inner.filter(c => !line.some(q => colorGap(c, q) < SAME)); if (!ball || !own.length) return 0;
  let n = 0; now.forEach(c => { if (c >= 0 && colorGap(c, skin) > SAME && own.some(q => colorGap(c, q) < SAME)) n++; }); return n / ball;
}
/** 눈 바로 바깥 둘레에서 가장 흔한 색 (채널마다 가운데 값). */
function around(g: Grid, mine: Uint8Array, eye: Uint8Array, color: Int32Array): number {
  const r = CELLS * 2, seen: number[] = []; for (let y = r; y < g.h - r; y++) for (let x = r; x < g.w - r; x++) { const i = y * g.w + x; if (eye[i] || color[i] < 0) continue; if (mine[i - r] || mine[i + r] || mine[i - r * g.w] || mine[i + r * g.w]) seen.push(color[i]); }
  if (!seen.length) return -1; const mid = (sh: number): number => { const v = seen.map(c => (c >> sh) & 255).sort((a, b) => a - b); return v[v.length >> 1]; }; return (mid(16) << 16) | (mid(8) << 8) | mid(0);
}

/** 표3: 보이는 눈동자가 눈(흰자와 눈 선) 밖으로 나간 거리. */
function checkPupil(m: FaceModel, shown: string[], out: Lines): void {
  let worst: { v: number; where: string } | null = null;
  for (const f of shown.filter(q => q !== 'blink')) { const v = once(m, `pupil ${f}`, () => pupilOut(m, f)); if (v !== null && (!worst || v > worst.v)) worst = { v, where: called(f) }; }
  if (!worst) { out.note('표3', '재지 않음: 눈동자(pupil)와 눈(eye_white나 eye_open)이 따로 나뉘어 있지 않음'); return; }
  out.put('표3', worst.v <= L.pupilOut.value, 'warn', worst.v, `눈동자가 눈 밖으로 ${worst.v.toFixed(1)}px 나감`, ['pupilOut'], worst.v > L.pupilOut.value ? worst.where : '');
}
function pupilOut(m: FaceModel, face: string): number | null {
  const ls = shownLayers(m, face); let far: number | null = null;
  for (const p of ls.filter(l => l.role === 'pupil')) {
    const rim = ls.filter(l => (l.role === 'white' || l.role === 'eye') && l.side === p.side); if (!rim.length) continue;
    const g = gridOver([p.box!, ...rim.map(l => l.box!)], m.px), inside = new Uint8Array(g.w * g.h); for (const l of rim) paint(l, g).forEach((c, i) => { if (c >= 0) inside[i] = 1; });
    // 머리카락과 눈꺼풀처럼 앞에 그린 얼굴 파츠에 가린 곳은 세지 않는다.
    const top = stack(ls, g).top, me = ls.indexOf(p); far = Math.max(far ?? 0, beyond(g, inside, Uint8Array.from(top, k => (k === me ? 1 : 0))));
  }
  return far;
}

/** 눈을 감기 시작해 다시 다 뜰 때까지. close와 open은 반쯤 감은 그림이 보인 시간. 프레임으로 적는다. */
export interface Blink { from: number; to: number; close: number; open: number; half: boolean }
/** 표정이 이어진 구간에서 깜빡임을 찾는다. 감은 채 끝나거나 감은 채 시작하는 것(쓰러짐, 잠)은 깜빡임이 아니다. */
export function blinksOf(clip: RigClip, faces: ReadonlySet<string>): Blink[] {
  const s: Span[] = faceSpans(clip, faces, clip.loop ? 3 : 1), lid = (f: string): boolean => f === 'blink' || f === HALF, out: Blink[] = [];
  for (let i = 0; i < s.length; i++) {
    if (!lid(s[i].face)) continue; let j = i; while (j + 1 < s.length && lid(s[j + 1].face)) j++;
    const run = s.slice(i, j + 1), first = run.find(q => q.face === 'blink'), last = [...run].reverse().find(q => q.face === 'blink'), from = s[i].from, to = s[j].to;
    if (first && last && i > 0 && j + 1 < s.length && (!clip.loop || (from >= clip.frames && from < clip.frames * 2))) out.push({ from: clip.loop ? from - clip.frames : from, to: clip.loop ? to - clip.frames : to, close: first.from - from, open: to - last.to, half: run.some(q => q.face === HALF) });
    i = j;
  }
  return out;
}
/** 표4~표7: 깜빡임의 길이, 감기와 뜨기, 횟수, 간격. */
function checkBlink(m: FaceModel, clip: RigClip, out: Lines): void {
  const b = m.faces.has('blink') ? blinksOf(clip, m.faces) : [], ids: RuleId[] = ['표4', '표5', '표6', '표7'];
  if (!b.length) { for (const id of ids) out.note(id, m.faces.has('blink') ? '재지 않음: 눈을 깜빡이지 않는 동작' : '재지 않음: 감은 눈(blink) 그림이 없음'); return; }
  const long = b.reduce((x, y) => (y.to - y.from > x.to - x.from ? y : x)), t = (long.to - long.from) / clip.fps, bad = t >= L.blinkLong.value - 5e-4;
  out.put('표4', !bad, 'info', t, `가장 긴 깜빡임이 ${ms(t)}. 233~300ms가 가장 자연스러움`, ['blinkLong'], bad ? `${long.from}프레임부터` : '');
  const halves = b.filter(q => q.half); if (!halves.length) out.note('표5', `재지 않음: 반쯤 감은 그림(${HALF})이 없어 한 번에 감고 뜸`);
  else { const w = halves.reduce((x, y) => (y.close - y.open > x.close - x.open ? y : x)), slow = w.close > w.open * L.closeOpen.value + 1e-6; out.put('표5', !slow, 'info', w.close / clip.fps, `감는 데 ${ms(w.close / clip.fps)}, 뜨는 데 ${ms(w.open / clip.fps)}`, ['closeOpen'], slow ? `${w.from}프레임부터` : ''); }
  // 몇 초짜리 공격에 든 깜빡임 하나로 1분을 어림하지 않는다: 서서 되풀이하는 동작과, 두 번 넘게 깜빡이며 말하는 동작만 센다.
  const rate = b.length * 60 * clip.fps / clip.frames; if (!((clip.loop && !clip.speed) || (clip.voice && b.length > 1))) out.note('표6', '재지 않음: 서서 되풀이하거나 말하는 동작이 아님');
  else { const many = rate >= L.blinkRate.value - 1e-6; out.put('표6', !many, 'info', rate, `이대로 되풀이하면 1분에 ${rate.toFixed(0)}번 깜빡임. 18번 안팎이 좋음${many ? '. 깜빡임을 동작에서 빼고 게임에서 hero.face로 따로 켜는 편이 나음' : ''}`, ['blinkRate']); }
  const gaps = b.slice(1).map((q, i) => q.from - b[i].from); if (clip.loop) gaps.push(b[0].from + clip.frames - b[b.length - 1].from);
  if (!clip.loop && gaps.length < 2) out.note('표7', '재지 않음: 견줄 간격이 둘보다 적음');
  else { const d = Math.max(...gaps) - Math.min(...gaps), same = d < L.blinkSame.value; out.put('표7', !same, 'info', d, same ? `깜빡이는 간격이 모두 ${(gaps[0] / clip.fps).toFixed(2)}초로 똑같음${clip.loop && gaps.length === 1 ? '. 되풀이하는 동작 하나에 한 번 넣으면 늘 이렇게 되니 깜빡임을 따로 돌리는 편이 나음' : ''}` : `깜빡이는 간격이 ${(Math.min(...gaps) / clip.fps).toFixed(2)}~${(Math.max(...gaps) / clip.fps).toFixed(2)}초로 섞임`, ['blinkSame']); }
}

/** 표8: 입이 얼굴과 턱을 합친 모양 밖으로 나간 거리. */
function checkMouthPlace(m: FaceModel, shown: string[], out: Lines): void {
  let worst: { v: number; where: string } | null = null;
  for (const f of shown) {
    const v = once(m, `mouth ${f}`, () => { const ls = shownLayers(m, f), mouth = ls.filter(l => l.role === 'mouth'), skin = ls.filter(l => l.role === 'head' || l.role === 'jaw'); if (!mouth.length || !skin.length) return null; const g = gridOver([...mouth, ...skin].map(l => l.box!), m.px, 1), a = new Uint8Array(g.w * g.h), b = new Uint8Array(g.w * g.h); for (const l of skin) paint(l, g).forEach((c, i) => { if (c >= 0) a[i] = 1; }); for (const l of mouth) paint(l, g).forEach((c, i) => { if (c >= 0) b[i] = 1; }); return beyond(g, a, b); });
    if (v !== null && (!worst || v > worst.v)) worst = { v, where: called(f) };
  }
  if (!worst) { out.note('표8', '재지 않음: 따로 나뉜 입(mouth)이 없음'); return; }
  out.put('표8', worst.v <= L.mouthOut.value, 'warn', worst.v, `입이 얼굴 밖으로 ${worst.v.toFixed(1)}px 나감`, ['mouthOut'], worst.v > L.mouthOut.value ? worst.where : '');
}

/** 표9: 대사를 하는 동작에서 입 그림의 수와 벌어진 순서. 순서는 어느 입 모양 표를 쓰는지 알 때만 본다. */
function checkMouthSet(cx: CheckContext, m: FaceModel, clip: RigClip, shown: string[], out: Lines): void {
  const have = [...m.faces].map(letter).filter(Boolean).sort(), chart = cx.rig.mouths;
  if (!have.length) { out.note('표9', '재지 않음: 대사에 쓰는 입 그림(mouth_A 등)이 없음'); return; }
  if (!clip.voice?.length && !shown.some(letter)) { out.note('표9', '재지 않음: 말하지 않는 동작'); return; }
  if (!chart) { out.put('표9', false, 'ask', have.length, `입 그림 ${have.join(', ')}이 어느 입 모양 표를 따르는지 적혀 있지 않음. 표마다 글자의 뜻이 달라 setup.json의 mouths에 rhubarb, toonboom, two 가운데 하나를 적어 주세요`, []); return; }
  if (chart === 'toonboom') { out.note('표9', `재지 않음: Toon Boom 입 모양 표는 벌림 순서의 근거를 찾지 못함 (입 그림 ${have.length}개)`); return; }
  const two = chart === 'two', miss = (two ? ['A', 'D'] : ['A', 'B', 'C', 'D', 'E', 'F']).filter(k => !have.includes(k)); if (miss.length) out.put('표9', false, 'warn', miss.length, `기본 입 모양이 모자람: ${miss.join(', ')}`, two ? [] : ['mouthSet'], `mouth_${miss[0]}`);
  const o = once(m, 'openings', () => openings(m.layers.flatMap(l => { const key = l.face ? letter(l.face) : ''; return key && l.role === 'mouth' && l.box ? [{ key, layer: l }] : []; }), m.px));
  if (!o.size) { out.note('표9', '재지 않음: 입이 머리 그림에 함께 그려져 있어 벌어진 높이를 잴 수 없음'); return; }
  const tol = L.mouthClosed.value, v = (k: string): number => o.get(k)!, has = (...k: string[]): boolean => k.every(q => o.has(q)), said = [...o].sort().map(([k, h]) => `${k} ${h.toFixed(1)}`).join(', '), wrong: string[] = [];
  if (has('A') && v('A') > tol) wrong.push('A가 벌어져 있음');
  if (two) { if (has('A', 'D') && v('D') <= v('A') + tol) wrong.push('D가 A보다 벌어지지 않음'); }
  else { if (has('E', 'C') && v('E') > v('C') + tol) wrong.push('E가 C보다 더 벌어짐'); if (has('C', 'H') && v('H') < v('C') - tol) wrong.push('H가 C보다 덜 벌어짐'); for (const k of ['A', 'B', 'C', 'E', 'F', 'H', 'X']) if (has(k, 'D') && v(k) >= v('D')) wrong.push(`${k}가 D만큼 벌어짐`); }
  out.put('표9', !wrong.length, 'warn', wrong.length, `입이 벌어진 높이(px): ${said}${wrong.length ? `. ${wrong.join(', ')}` : ''}`, ['mouthClosed'], wrong.length ? '입 그림' : '');
}

/** 두 줄을 차례를 지키며 가장 많이 짝짓는다. */
export function pairUp(a: string[], b: string[], apart: (i: number, j: number) => number = () => 0): Array<[number, number]> {
  // 짝이 가장 많은 것을 고르고, 같으면 시각 차이의 합이 가장 작은 것을 고른다 (같은 소리가 되풀이될 때 먼 것과 짝짓지 않게).
  // ONE은 짝 하나의 무게다. 시각 차이의 합보다 크기만 하면 되고 기준값이 아니다 (출처가 필요 없음).
  const ONE = 1e9, n = b.length + 1, t = new Float64Array((a.length + 1) * n), take = (i: number, j: number): number => (a[i] === b[j] ? t[(i + 1) * n + j + 1] + ONE - apart(i, j) : -1);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i * n + j] = Math.max(take(i, j), t[(i + 1) * n + j], t[i * n + j + 1]);
  const out: Array<[number, number]> = []; for (let i = 0, j = 0; i < a.length && j < b.length;) if (a[i] === b[j] && take(i, j) === t[i * n + j]) out.push([i++, j++]); else if (t[(i + 1) * n + j] >= t[i * n + j + 1]) i++; else j++; return out;
}
/** 표10~표12: 닫는 소리, 소리와 입의 시각, 입 떨림. */
function checkVoice(cx: CheckContext, m: FaceModel, clip: RigClip, spans: Span[], out: Lines): void {
  const art = [...m.faces].some(f => letter(f)), talk = spans.some(s => letter(s.face)), two = cx.rig.mouths === 'two', none = art ? '' : '재지 않음: 대사에 쓰는 입 그림(mouth_A 등)이 없음';
  const lip = (s: string): string => { const k = 'ㅁㅂㅍ'.includes(s) ? 'A' : s; return two && !shut(k) ? 'D' : k; }, voice = (clip.voice ?? []).map(([f, s]) => ({ f, s, k: lip(s) }));
  // 닫힌 입이 이어진 구간. 닫힌 A와 쉬는 X가 이어지면 하나로 센다.
  if (none || !voice.length) for (const id of ['표10', '표11'] as const) out.note(id, none || '재지 않음: 소리 시간표(voice)가 없는 동작');
  else {
    const closed = spans.filter(s => ['A', 'X'].includes(letter(s.face))).reduce<Array<{ from: number; to: number }>>((v, s) => { const q = v[v.length - 1]; if (q && q.to === s.from) q.to = s.to; else v.push({ from: s.from, to: s.to }); return v; }, []);
    // 소리와 입의 허용 범위 안에서 닫힌 입을 찾는다.
    const hold = voice.filter(q => q.k === 'A').map(q => ({ ...q, n: Math.max(0, ...closed.filter(c => c.to > q.f - L.mouthFirst.value * clip.fps && c.from <= q.f + L.soundFirst.value * clip.fps).map(c => c.to - c.from)) }));
    if (!hold.length) out.note('표10', '재지 않음: ㅁ, ㅂ, ㅍ(A) 소리가 없는 대사');
    else {
      const bad = hold.filter(q => q.n < L.lipHold.value - 1e-6), w = hold.reduce((a, b) => (b.n < a.n ? b : a)), brief = w.n / clip.fps < L.lipTime.value - 1e-6;
      out.put('표10', !bad.length, 'warn', w.n, bad.length ? `입을 닫는 소리 ${hold.length}개 가운데 ${bad.length}개에서 ${w.n ? `닫힌 입이 ${w.n}프레임뿐임` : '입을 닫지 않음'}` : `입을 닫는 소리 ${hold.length}개에서 모두 입을 닫음. 가장 짧은 것 ${w.n}프레임`, ['lipHold'], bad.length ? `${w.s} ${w.f}프레임` : '');
      if (!bad.length && brief) out.note('표10', `가장 짧은 닫힌 입이 ${ms(w.n / clip.fps)}로 24fps의 두 프레임(83ms, 임시)보다 짧음`, w.n / clip.fps, false, `${w.s} ${w.f}프레임`);
    }
    const lips = spans.map(s => ({ f: s.from, k: letter(s.face) })).filter(s => s.k).map(s => ({ ...s, k: two && !shut(s.k) ? 'D' : s.k })), slim = <T extends { k: string }>(v: T[]): T[] => v.filter((q, i) => !i || v[i - 1].k !== q.k), a = slim(voice), b = slim(lips), pairs = pairUp(a.map(q => q.k), b.map(q => q.k), (i, j) => Math.abs(b[j].f - a[i].f));
    // 짝이 없는 소리는 시각을 잴 수 없어 가운데 값에 들지 않는다. 틀린 입 모양이 늦은 것보다 나쁜데 말없이 지나가지 않게, 절반이 넘으면 묻는다. 쉬는 X는 세지 않는다.
    const said = a.map((q, i) => ({ q, i })).filter(x => x.q.k !== 'X'), lost = said.filter(x => !pairs.some(([i]) => i === x.i)), many = lost.length > 0 && lost.length >= said.length * L.mouthMissing.value;
    if (!pairs.length) out.note('표11', '재지 못함: 소리 시간표와 짝이 맞는 입 모양이 하나도 없음');
    else {
      if (many) out.put('표11', false, 'ask', lost.length, `소리 ${said.length}곳 가운데 ${lost.length}곳은 맞는 입 모양이 없음. 첫 곳은 ${lost[0].q.s} ${lost[0].q.f}프레임. 그 대목에서 입이 소리와 맞는지 보고 답해 주세요`, ['mouthMissing'], `${lost[0].q.s} ${lost[0].q.f}프레임`);
      const d = pairs.map(([i, j]) => (b[j].f - a[i].f) / clip.fps).sort((x, y) => x - y), mid = (d[(d.length - 1) >> 1] + d[d.length >> 1]) / 2, late = mid > 0, off = Math.abs(mid) > L[late ? 'soundFirst' : 'mouthFirst'].value + 1e-6;
      if (off || !many) out.put('표11', !off, 'warn', Math.abs(mid), `${Math.abs(mid) < 5e-4 ? '소리와 입이 함께 나옴' : `${late ? '소리가 입보다' : '입이 소리보다'} ${ms(Math.abs(mid))} 먼저 나옴`} (짝지은 ${pairs.length}곳의 가운데 값, 소리는 모두 ${a.length}곳)`, off ? [late ? 'soundFirst' : 'mouthFirst'] : ['soundFirst', 'mouthFirst'], off ? '대사 전체' : '');
      // 가운데 값은 절반까지 어긋나도 그대로다. 출처의 값은 방송 전체가 밀렸을 때의 것이라, 소리 하나하나가 넘은 것은 떨어뜨리지 않고 묻는다.
      const over = pairs.map(([i, j]) => ({ q: a[i], v: (b[j].f - a[i].f) / clip.fps })).filter(q => Math.abs(q.v) > L[q.v > 0 ? 'soundFirst' : 'mouthFirst'].value + 1e-6);
      if (!off && over.length) { const w = over.reduce((x, y) => (Math.abs(y.v) > Math.abs(x.v) ? y : x)); out.put('표11', false, 'ask', Math.abs(w.v), `가운데 값은 맞지만 짝지은 ${pairs.length}곳 가운데 ${over.length}곳이 따로 어긋남. 가장 큰 곳은 ${w.v > 0 ? '소리가 입보다' : '입이 소리보다'} ${ms(Math.abs(w.v))} 먼저 나옴. 그 대목에서 입이 소리와 맞는지 보고 답해 주세요`, ['soundFirst', 'mouthFirst'], `${w.q.s} ${w.q.f}프레임`); }
    }
  }
  if (none || !talk) { out.note('표12', none || '재지 않음: 입 모양을 바꾸지 않는 동작'); return; }
  const opens = spans.filter((s, i) => i > 0 && !shut(letter(s.face)) && shut(letter(spans[i - 1].face))).map(s => s.from / clip.fps), span = Math.min(1, clip.frames / clip.fps); let most = 0, from = 0; opens.forEach((t, i) => { const n = opens.filter((q, j) => j >= i && q < t + span - 1e-6).length; if (n > most) { most = n; from = t; } });
  const rate = most > 1 ? most / span : most, fast = rate > L.flap.value + 1e-6; out.put('표12', !fast, 'info', rate, `가장 바쁜 1초에 입을 ${rate.toFixed(rate % 1 ? 1 : 0)}번 여닫음`, ['flap'], fast ? `${Math.round(from * clip.fps)}프레임부터` : '');
}

/** 표13: 표정의 이름과, 기본 얼굴에서 입꼬리와 눈썹이 움직인 쪽. */
function checkMood(m: FaceModel, shown: string[], out: Lines): void {
  const list = shown.filter(f => [...HAPPY, ...SAD, ...ANGRY].includes(f)); if (!list.length) { out.note('표13', '재지 않음: 방향의 근거가 있는 표정(기쁨, 슬픔, 화남) 그림을 부르지 않음'); return; }
  const got = list.map(f => ({ f, ...once(m, `mood ${f}`, () => mood(m, f)) })), bad = got.filter(q => q.bad), ok = got.filter(q => q.ok);
  for (const q of bad) out.put('표13', false, q.ask ? 'ask' : 'warn', q.value ?? 0, `${q.f}: ${q.bad}`, q.ask ? [] : ['moodShift'], q.f);
  if (ok.length) out.put('표13', true, 'warn', Math.min(...ok.map(q => q.value ?? 0)), ok.map(q => `${q.f}: ${q.ok}`).join(', '), ['moodShift']);
  if (!bad.length && !ok.length) out.note('표13', `재지 않음: ${got.map(q => `${q.f}는 ${q.skip}`).join(', ')}`);
}
function mood(m: FaceModel, face: string): { ok?: string; bad?: string; ask?: true; skip?: string; value?: number } {
  const now = shownLayers(m, face), own = (l?: Layer): boolean => !!l && l.face === face, mouth0 = base(m, 'mouth')[0], mouth = now.find(l => l.role === 'mouth'), brows0 = base(m, 'brow'), need = L.moodShift.value, px = m.px;
  if (!mouth0 && !brows0.length) return { skip: '머리에 함께 그린 표정이라 입과 눈썹을 가를 수 없음' };
  // 양수면 입꼬리가 올라갔다 (입 가운데에 견주어).
  const curl = (l: Layer): number => { const e = ends(l, px); return (e.mid - (e.left + e.right) / 2) / px; }, lift = mouth0 && own(mouth) ? curl(mouth!) - curl(mouth0) : 0;
  // 눈썹마다 안쪽 끝과 가운데가 올라간 거리. 한쪽만 보이면 오른쪽(보는 쪽) 끝이 안쪽이다.
  const brow = brows0.flatMap(b0 => { const b = now.find(l => l.slot === b0.slot); if (!own(b)) return []; const other = brows0.find(q => q !== b0), left = other ? other.box!.x1 + other.box!.x0 < b0.box!.x0 + b0.box!.x1 : false, a = ends(b0, px), c = ends(b!, px); return [{ inner: (left ? a.left - c.left : a.right - c.right) / px, mid: (a.mid - c.mid) / px }]; });
  const up = Math.max(0, ...brow.map(b => b.inner)), down = Math.max(0, ...brow.map(b => Math.max(-b.inner, -b.mid)));
  if (HAPPY.includes(face)) { if (!mouth0) return { skip: '입 그림이 따로 없음' }; if (!own(mouth)) return { bad: '기쁜 표정인데 입이 기본 얼굴 그대로임', value: 0 }; return lift >= need ? { ok: `입꼬리가 ${lift.toFixed(1)}px 올라감`, value: lift } : { bad: `기쁜 표정인데 입꼬리가 올라가지 않음 (${lift.toFixed(1)}px)`, value: lift }; }
  if (SAD.includes(face)) { const v = Math.max(up, -lift); if (v >= need) return { ok: up >= need ? `눈썹 안쪽이 ${up.toFixed(1)}px 올라감` : `입꼬리가 ${(-lift).toFixed(1)}px 내려감`, value: v }; return brows0.length ? { bad: '슬픈 표정인데 눈썹 안쪽이 올라가지도 입꼬리가 내려가지도 않음', value: v } : { bad: '입꼬리가 내려가지 않았고 눈썹(brow) 파츠가 없어 슬픈 얼굴인지 잴 수 없음. 그림을 보고 답해 주세요', ask: true, value: v }; }
  if (!brows0.length) return { skip: '눈썹(brow) 파츠가 없음' };
  return down >= need ? { ok: `눈썹이 ${down.toFixed(1)}px 내려감`, value: down } : { bad: '화난 표정인데 눈썹이 내려가지 않음', value: down };
}

/** 표14: 그림이 바뀔 때 눈, 입, 머리가 통째로 옮겨간 거리. 벌어지거나 감기며 커지고 줄어드는 것은 세지 않는다. */
function checkSwap(m: FaceModel, clip: RigClip, out: Lines): void {
  const s = faceSpans(clip, m.faces, clip.loop ? 2 : 1); let worst: { v: number; where: string } | null = null;
  for (let i = 1; i < s.length; i++) {
    const [a, b] = [s[i - 1].face, s[i].face], r = once(m, `swap ${a}>${b}`, () => { let q: { v: number; name: string } | null = null; const from = shownLayers(m, a); for (const l of shownLayers(m, b)) { const o = from.find(k => k.slot === l.slot); if (!o || o === l || !['eye', 'mouth', 'head'].includes(l.role)) continue; const v = shiftOf(o.box as Box, l.box as Box, m.px); if (!q || v > q.v) q = { v, name: l.slot }; } return q; });
    if (r && (!worst || r.v > worst.v)) worst = { v: r.v, where: `${r.name} ${called(a)}에서 ${called(b)}로 ${s[i].from % clip.frames || (clip.loop ? 0 : s[i].from)}프레임` };
  }
  if (!worst) { out.note('표14', '재지 않음: 얼굴 그림이 바뀌지 않는 동작'); return; }
  out.put('표14', worst.v <= L.faceJump.value, 'warn', worst.v, `그림이 바뀔 때 ${worst.v.toFixed(1)}px 옮겨감`, ['faceJump'], worst.v > L.faceJump.value ? worst.where : '');
}
