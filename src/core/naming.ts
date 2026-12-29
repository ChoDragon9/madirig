// 파츠가 무엇인지 추정한다 (사람형). 파일 입출력 없음.
import { PartFeatures, measurePart, skinCandidates } from './measure.js';
import { PartPiece } from './split.js';
import { Lab } from './color.js';

export type Role = 'head' | 'torso' | 'head_torso' | 'arm' | 'hand' | 'leg' | 'segment' | 'hair_front' | 'hair_back' | 'prop';

export interface NamedPart {
  id: number;
  role: Role;
  /** R = 화면 앞쪽(가까운 쪽), L = 뒤쪽(먼 쪽). 팔, 손, 다리에만. */
  side?: 'R' | 'L';
  name: string;
  /** 0..1 */
  confidence: number;
  why: string;
}

export interface NamingResult {
  parts: NamedPart[];
  /** 꼭 있어야 하는데 못 찾은 역할. */
  missing: string[];
  /** 가장 낮은 확신도. */
  minConfidence: number;
}

/** 사람형 리그에 하나씩 있어야 하는 부위 (검사 기준표 가4). 머리카락은 없어도 된다. */
export const REQUIRED_PARTS = ['head', 'torso', 'arm_R', 'arm_L', 'hand_R', 'hand_L', 'leg_R', 'leg_L'] as const;
/** present 있음, absent 없다고 까닭을 적어 둠, shared 반대쪽 그림을 같이 쓴다고 적어 둠, missing 없는데 적어 둔 것도 없음, duplicate 같은 이름이 둘 이상. */
export type RosterState = 'present' | 'absent' | 'shared' | 'missing' | 'duplicate';
export interface RosterEntry { name: string; state: RosterState; ids: number[]; /** absent면 적어 둔 까닭, shared면 같이 쓰는 파츠 이름. */ note?: string }
export interface RosterAnswers { absent?: Record<string, string>; same_as?: Record<string, string> }
const twinOf = (name: string): string | null => { const m = /^(arm|hand|leg)_(R|L)$/.exec(name); return m ? `${m[1]}_${m[2] === 'R' ? 'L' : 'R'}` : null; };

/**
 * 있어야 할 부위가 하나씩 있는지 센다 (가4). 종류가 아니라 좌우까지 따로 센다: 팔이 하나라도 있으면 넘어가던 것을 막는다.
 * 없는 부위는 답 파일에 적어 둔 것만 지나간다: absent에 까닭을 적었거나(리그에서 뺀다), same_as에 반대쪽 이름을 적었거나(그 그림을 같이 쓴다).
 * 몸통은 리그의 뿌리라 없으면 안 된다. 같은 이름이 둘이면 어느 것을 쓸지 알 수 없어 잘못이다 (머리카락도).
 */
export function roster(parts: NamedPart[], ans: RosterAnswers = {}): RosterEntry[] {
  const out: RosterEntry[] = [];
  const idsOf = (name: string): number[] => parts.filter(p => p.name === name).map(p => p.id);
  // 머리+몸통 합본(head_torso) 선언이 하나만 있고 head/torso가 따로 없으면 머리와 몸통을 대신한다.
  // 따로 있는 머리·몸통과 같이 있으면 머리 두 개 결함이라 대신하지 않고, 합본 게이트(headtorso.ts)가 막는다.
  // 구간 파츠(위팔+아래팔, 허벅지+정강이+발)가 다 있으면 통째 팔·다리를 대신한다.
  // 일부만 있거나 통째와 같이 있으면 구간 게이트(segments.ts)가 막으므로 여기서는 대신하지 않는다.
  const segmentSets: Record<string, string[]> = {
    arm_R: ['upper_arm_R', 'forearm_R'], arm_L: ['upper_arm_L', 'forearm_L'],
    leg_R: ['thigh_R', 'shin_R', 'foot_R'], leg_L: ['thigh_L', 'shin_L', 'foot_L'],
  };
  const segmentOk = (name: string): number[] => {
    const set = segmentSets[name];
    if (!set || idsOf(name).length) return [];
    const ids = set.flatMap(n => idsOf(n));
    return set.every(n => idsOf(n).length === 1) ? ids : [];
  };
  const combined = idsOf('head_torso');
  const combinedOk = combined.length === 1 && !idsOf('head').length && !idsOf('torso').length;
  for (const name of REQUIRED_PARTS) {
    const ids = idsOf(name);
    if (combinedOk && (name === 'head' || name === 'torso')) { out.push({ name, state: 'present', ids: combined, note: 'head_torso 합본' }); continue; }
    if (combined.length > 1 && (name === 'head' || name === 'torso')) { out.push({ name, state: 'duplicate', ids: combined }); continue; }
    if (ids.length > 1) { out.push({ name, state: 'duplicate', ids }); continue; }
    if (ids.length === 1) { out.push({ name, state: 'present', ids }); continue; }
    const segIds = segmentOk(name);
    if (segIds.length) { out.push({ name, state: 'present', ids: segIds, note: `${segmentSets[name].join('+')} 구간 합본` }); continue; }
    const reason = String(ans.absent?.[name] ?? '').trim(), twin = twinOf(name);
    // 머리와 몸통은 absent로 뺄 수 없다. 합본 선언이 있을 때만 따로 없어도 된다.
    if (name !== 'torso' && name !== 'head' && reason.length >= 2) out.push({ name, state: 'absent', ids: [], note: reason });
    else if (twin && ans.same_as?.[name] === twin && idsOf(twin).length === 1) out.push({ name, state: 'shared', ids: [], note: twin });
    else out.push({ name, state: 'missing', ids: [] });
  }
  for (const name of ['hair_front', 'hair_back']) { const ids = idsOf(name); if (ids.length > 1) out.push({ name, state: 'duplicate', ids }); }
  return out;
}

export const BODY_NAMES = ['head', 'torso', 'head_torso', 'arm_R', 'arm_L', 'hand_R', 'hand_L', 'leg_R', 'leg_L', 'hair_front', 'hair_back'] as const;

const hueDiff = (a: number, b: number): number => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
const within = (a: number, b: number, tol: number): boolean => Math.abs(a - b) / Math.max(a, b, 1e-9) <= tol;

/** 이름 없는 조각이 이미 찾은 팔, 다리, 손과 닮았다고 보는 범위. 팔다리는 짝을 찾을 때 쓰는 범위와 같다 (길이 15%, 넓이 28%, 폭 25%). 출처 없는 임시 값이고, 묻기만 정한다. */
export const EXTRA_LIKE = { length: 0.15, area: 0.28, width: 0.25, handLength: 0.2, handSkin: 0.2 } as const;

export interface ExtraPart { id: number; name: string; like: string; likeId: number }

/**
 * 더 있는 부위 (검사 기준표 가4의 "더 있지 않은가"): 이름 없는 조각(prop_번호) 가운데 이미 찾은 팔, 다리, 손과 모양과 크기가 닮은 것.
 * 팔이 셋인 시트의 세 번째 팔은 이름 붙일 자리가 없어 소품이 되고, 그대로 두면 아무 말 없이 리깅된다.
 * 사람이 이름을 붙인 소품(staff 등)은 보고 정한 것이라 따지지 않는다.
 */
export function extraParts(feats: PartFeatures[], parts: NamedPart[]): ExtraPart[] {
  const f = new Map(feats.map(x => [x.id, x]));
  const out: ExtraPart[] = [];
  for (const p of parts) {
    if (p.role !== 'prop' || !/^prop_\d+$/.test(p.name)) continue;
    const a = f.get(p.id);
    if (!a) continue;
    for (const q of parts) {
      const b = f.get(q.id);
      if (!b || (q.role !== 'arm' && q.role !== 'leg' && q.role !== 'hand')) continue;
      const like = q.role === 'hand'
        ? within(a.area, b.area, EXTRA_LIKE.area) && within(a.length, b.length, EXTRA_LIKE.handLength) && Math.abs(a.skin - b.skin) <= EXTRA_LIKE.handSkin
        : within(a.length, b.length, EXTRA_LIKE.length) && within(a.area, b.area, EXTRA_LIKE.area) && within(a.medianWidth, b.medianWidth, EXTRA_LIKE.width);
      if (like) { out.push({ id: p.id, name: p.name, like: q.name, likeId: q.id }); break; }
    }
  }
  return out;
}

/**
 * 손 조각일 수 있는데 손이 아닌 이름이 붙은 조각. why는 의심한 까닭:
 * read 도구가 처음에 손으로 읽음, model 손 인식 모델이 손으로 알아봄, size 손만 한 크기인데 손 자리가 확인되지 않음, human 사용자가 손이라고 함.
 */
export interface HiddenHand { id: number; name: string; why: 'read' | 'model' | 'size' | 'human' }

/**
 * 이름을 바꿔 손 검사를 빠져나간 손을 찾는다. 이름과 "손이 없다"는 말은 답 파일(또는 파일 이름)에서 오므로, 그것만 믿고 손 검사를 건너뛰지 않는다.
 * raw는 답을 덮어쓰기 전에 도구가 읽은 이름이다. 여기서는 물을지만 정하고, 손이 아니라는 확인은 사용자가 --human-hand <번호>=none으로 한다.
 * - checked: 좌우를 모델이나 사용자가 확인해야만 지나가는 손 조각. 두 손 자리가 모두 이런 조각이면 숨길 까닭이 없어 묻지 않는다 (남는 조각은 진짜 소품이거나 쓰지 않는 손이다).
 * - seen: 손 인식 모델이 손으로 알아본 조각.
 * 손 자리가 비었거나(없다고 적음, 반대쪽 것을 같이 씀) 도구도 모델도 손으로 읽지 않은 조각이 채우고 있으면, 장갑 낀 손처럼 살색이 아닌 손일 수 있어 손만 한 소품도 묻는다.
 * 머리카락은 답 파일이 그렇게 부른 조각만 크기로 묻는다. 파일 이름(fromFile)이나 도구가 머리카락이라고 한 조각은, 손 조각이 하나도 없을 때만 크기로 묻는다
 * (뒤쪽 손이 가려진 캐릭터의 진짜 머리카락을 묻지 않게). 모델은 머리카락도 늘 본다.
 */
export function hiddenHands(feats: PartFeatures[], parts: NamedPart[], raw: NamedPart[], checked: Set<number>, seen: Set<number>, fromFile: Set<number> = new Set()): HiddenHand[] {
  const slots = ['hand_R', 'hand_L'].map(n => parts.find(p => p.name === n)?.id);
  const filled = (ok: (id: number) => boolean): boolean => slots.every(id => id !== undefined && ok(id));
  if (filled(id => checked.has(id))) return [];
  const read = new Set(raw.filter(p => p.role === 'hand').map(p => p.id));
  const bySize = !filled(id => checked.has(id) || read.has(id) || seen.has(id));
  const limit = Math.max(handAreaLimit(feats, raw), handAreaLimit(feats, parts));
  const anyHand = parts.some(p => p.role === 'hand');
  const sized = (p: NamedPart): boolean => p.role === 'prop' || !anyHand || (p.why === ANSWERED && !fromFile.has(p.id));
  const out: HiddenHand[] = [];
  for (const p of parts) {
    if (p.role === 'hand') continue;
    const f = feats.find(q => q.id === p.id), loose = mayHideHand(p);
    if (read.has(p.id)) out.push({ id: p.id, name: p.name, why: 'read' });
    else if (loose && seen.has(p.id)) out.push({ id: p.id, name: p.name, why: 'model' });
    else if (loose && bySize && sized(p) && f && f.area <= limit && f.slender < HAND_SLENDER) out.push({ id: p.id, name: p.name, why: 'size' });
  }
  return out;
}
/** 손을 숨길 수 있는 이름: 소품과 머리카락은 없어도 되는 것이라 아무 조각에나 붙을 수 있다 (도구가 장갑을 머리카락으로 읽기도 한다). 다른 몸 부위는 저마다 제 검사가 있다. */
export const mayHideHand = (p: NamedPart): boolean => p.role === 'prop' || p.role === 'hair_front' || p.role === 'hair_back';
/** 손으로 치는 넓이의 윗값: 작은 쪽 팔의 0.75배, 팔이 없으면 몸통의 0.2배에서 (nameParts가 손을 고르는 값과 같다. 출처 없는 임시 값). */
function handAreaLimit(feats: PartFeatures[], parts: NamedPart[]): number {
  const areas = (role: Role): number[] => parts.filter(p => p.role === role).map(p => feats.find(f => f.id === p.id)?.area ?? 0);
  const arms = areas('arm');
  return (arms.length ? Math.min(...arms) : (areas('torso')[0] ?? 0) * 0.2) * HAND_AREA;
}
/** 손의 넓이가 팔 넓이의 몇 배까지인지. 출처 없는 임시 값. */
const HAND_AREA = 0.75;
/** 답 파일이나 파일 이름으로 붙인 이름의 까닭. */
const ANSWERED = '답 파일에서 지정';

/** 머리로 치는 길쭉함의 윗값과, 크기를 바꿔 흔들린 것으로 보고 물으며 받는 윗값. 출처 없는 임시 값이고 이름 어림에만 쓴다. */
export const HEAD_SLENDER = 1.7, HEAD_SLENDER_NEAR = 1.8;
/** 이 확신의 이름은 run이 한 번 묻는다 (0.6 아래). */
const ASKED = 0.5;

/** 손으로 치는 길쭉함(긴 쪽 ÷ 폭)의 윗값. 출처 없는 임시 값이고, 파츠 이름을 어림하는 데만 쓴다. */
export const HAND_SLENDER = 3.5;

export function nameParts(feats: PartFeatures[]): NamingResult {
  const named = new Map<number, NamedPart>();
  const free = (): PartFeatures[] => feats.filter(f => !named.has(f.id));
  const put = (f: PartFeatures, role: Role, confidence: number, why: string, side?: 'R' | 'L') => {
    const name = side ? `${role}_${side}` : role === 'prop' ? `prop_${f.id}` : role;
    named.set(f.id, { id: f.id, role, side, name, confidence: Math.max(0, Math.min(1, confidence)), why });
  };
  const missing: string[] = [];

  // 머리: 살색이 많고 둥글고 큰 것.
  // 길쭉함은 그림 크기를 바꾸면 조금 흔들려서 (가히리 riga의 머리가 1024px에서 1.695, 768px에서 1.71), 기준선을 살짝 넘은 것은 둥근 후보가 없거나
  // 그것보다 살이 두 배 넘게 넓을 때만 머리로 보고, 확신을 낮춰 묻는다.
  const skinArea = (f: PartFeatures): number => f.skin * f.area;
  const byHead = (limit: number): PartFeatures[] => feats.filter(f => f.skin >= 0.3 && f.slender < limit).sort((a, b) => skinArea(b) - skinArea(a));
  const headC = byHead(HEAD_SLENDER), wide = byHead(HEAD_SLENDER_NEAR)[0];
  const nearOnly = !!wide && (!headC.length || skinArea(wide) > 2 * skinArea(headC[0]));
  const head = nearOnly ? wide : headC[0];
  if (head) {
    const second = headC[nearOnly ? 0 : 1];
    const margin = second ? 1 - skinArea(second) / skinArea(head) : 1;
    put(head, 'head', nearOnly ? ASKED : 0.55 + 0.4 * margin, `살색 ${(head.skin * 100).toFixed(0)}%, 둥근 모양, 살색 넓이 1위`);
  } else missing.push('head');

  // 몸통: 머리를 뺀 것 중 넓고, 길쭉하지 않고, 세로로 선 것.
  const torsoC = free().filter(f => f.slender < 2.3).sort((a, b) => torsoScore(b) - torsoScore(a));
  const torso = torsoC[0];
  if (torso) {
    const second = torsoC[1];
    const margin = second ? 1 - torsoScore(second) / torsoScore(torso) : 1;
    put(torso, 'torso', 0.5 + 0.9 * Math.min(0.5, margin), `넓이 ${torso.area}px, 세로로 선 덩어리 가운데 1위`);
  } else missing.push('torso');

  // 팔다리: 길쭉한 파츠 가운데 모양이 닮은 한 쌍. 긴 쌍이 다리, 짧은 쌍이 팔.
  const elong = free().filter(f => f.slender >= 2.3 && f.slender <= 7.5);
  interface Pair { a: PartFeatures; b: PartFeatures; len: number; wid: number; area: number }
  const pairs: Pair[] = [];
  for (let i = 0; i < elong.length; i++) for (let j = i + 1; j < elong.length; j++) {
    const a = elong[i], b = elong[j];
    if (!within(a.length, b.length, 0.15) || !within(a.area, b.area, 0.28) || !within(a.medianWidth, b.medianWidth, 0.25)) continue;
    if (Math.abs(a.dark - b.dark) > 0.3 || Math.abs(a.skin - b.skin) > 0.25) continue;
    pairs.push({ a, b, len: (a.length + b.length) / 2, wid: (a.medianWidth + b.medianWidth) / 2, area: a.area + b.area });
  }
  const maxWid = Math.max(0, ...pairs.map(p => p.wid));
  const thick = pairs.filter(p => p.wid >= maxWid * 0.45).sort((p, q) => q.len - p.len);
  const used = new Set<number>();
  const takePair = (role: Role, what: string, cond: (p: Pair) => boolean): Pair | null => {
    const p = thick.find(q => !used.has(q.a.id) && !used.has(q.b.id) && cond(q));
    if (!p) return null;
    used.add(p.a.id); used.add(p.b.id);
    const [l, r] = [p.a, p.b].sort((x, y) => x.cx - y.cx);
    put(l, role, 0.8 + (l.skin > 0.1 ? 0.1 : 0), `${what}, 시트에서 왼쪽이라 앞쪽(R)으로 봄`, 'R');
    put(r, role, 0.8 + (r.skin > 0.1 ? 0.1 : 0), `${what}, 시트에서 오른쪽이라 뒤쪽(L)으로 봄`, 'L');
    return p;
  };
  const legPair = takePair('leg', '길쭉하고 가장 긴 한 쌍', () => true);
  const armPair = takePair('arm', '길쭉하고 다리보다 짧은 한 쌍', p => !legPair || p.len < legPair.len * 0.92);
  if (!legPair) {
    // 다리가 한 장뿐인 시트: 팔보다 뚜렷이 길고 굵은 외짝.
    const ref = armPair;
    const single = free().filter(f => f.slender >= 2.3 && f.slender <= 7.5 && (!ref || (f.length > ref.len * 1.2 && f.medianWidth > ref.wid * 0.8)))
      .sort((a, b) => b.area - a.area)[0];
    if (single) put(single, 'leg', 0.5, '길쭉하고 긴 외짝, 양쪽 다리에 같이 씀', 'R');
    else missing.push('leg');
  }
  if (!armPair) {
    const single = free().filter(f => f.slender >= 2.3 && f.slender <= 7.5 && f.skin > 0.1).sort((a, b) => b.area - a.area)[0];
    if (single) put(single, 'arm', 0.45, '길쭉하고 살색이 있는 외짝, 양쪽 팔에 같이 씀', 'R');
    else missing.push('arm');
  }

  // 손: 작고 살색이 많은 것. 손가락을 편 손은 손목 그루터기까지 재면 길쭉해서 (가히리 bonui의 손 2.86), 팔다리를 먼저 고른 뒤라 넉넉히 받는다.
  const armArea = armPair ? Math.min(armPair.a.area, armPair.b.area) : (torso?.area ?? 0) * 0.2;
  const hands = free().filter(f => f.area <= armArea * HAND_AREA && f.skin >= 0.3 && f.slender < HAND_SLENDER).sort((a, b) => b.skin * b.area - a.skin * a.area).slice(0, 2)
    .sort((a, b) => a.cx - b.cx);
  if (hands.length === 2) {
    put(hands[0], 'hand', 0.8, '작고 살색이 많은 파츠, 시트에서 왼쪽이라 앞쪽(R)으로 봄', 'R');
    put(hands[1], 'hand', 0.8, '작고 살색이 많은 파츠, 시트에서 오른쪽이라 뒤쪽(L)으로 봄', 'L');
  } else if (hands.length === 1) put(hands[0], 'hand', 0.5, '작고 살색이 많은 파츠, 하나뿐이라 양쪽에 같이 씀', 'R');
  else missing.push('hand');

  // 머리카락: 살색이 없고, 한 가지 색상이고, 색상이 서로 같은 한 쌍. 넓은 쪽이 뒷머리.
  if (head) {
    const cand = free().filter(f => f.skin < 0.06 && f.slender < 2.6 && f.hueShare >= 0.75
      && f.maxWidth > head.maxWidth * 0.5 && f.maxWidth < head.maxWidth * 1.9 && f.length > head.length * 0.5 && f.length < head.length * 1.9);
    let best: [PartFeatures, PartFeatures] | null = null, bestScore = 0;
    const row = (f: PartFeatures) => (Math.abs(f.cy - head.cy) < head.length * 0.6 ? 1.5 : 1);
    for (let i = 0; i < cand.length; i++) for (let j = i + 1; j < cand.length; j++) {
      const d = hueDiff(cand[i].hue, cand[j].hue);
      if (d > 20) continue;
      const score = (cand[i].area + cand[j].area) * (1 - d / 40) * row(cand[i]) * row(cand[j]);
      if (score > bestScore) { bestScore = score; best = [cand[i], cand[j]]; }
    }
    if (best) {
      const [back, front] = [...best].sort((p, q) => q.area - p.area);
      const conf = back.area > front.area * 1.15 ? 0.7 : 0.5;
      put(front, 'hair_front', conf, '머리카락 색상 쌍 가운데 좁은 쪽이라 앞머리로 봄');
      put(back, 'hair_back', conf, '머리카락 색상 쌍 가운데 넓은 쪽이라 뒷머리로 봄');
    }
  }

  // 나머지는 소품.
  for (const f of free()) put(f, 'prop', 0.3, '몸 파츠 규칙에 맞지 않아 소품으로 둠');

  const parts = feats.map(f => named.get(f.id)!);
  const body = parts.filter(p => p.role !== 'prop');
  return { parts, missing, minConfidence: body.length ? Math.min(...body.map(p => p.confidence)) : 0 };
}

/** 머리와 두 손을 몇 개 찾았는지 (0에서 3). */
const faceAndHands = (r: NamingResult): number => r.parts.filter(p => p.role === 'head').length + Math.min(2, r.parts.filter(p => p.role === 'hand').length);

/**
 * 살색을 고르면서 파츠를 재고 이름을 붙인다. 먼저 고른 색으로 머리와 두 손을 다 찾으면 그대로 쓰고, 못 찾으면 다른 후보 색 가운데 더 많이 찾는 것을 쓴다
 * (살이 창백하면 붉은 기가 있는 가죽옷이 먼저 골라진다). 답 파일이 머리를 가리켰으면 그 파츠가 살색으로 보이는 색을 먼저 친다:
 * 이름을 답으로 받아 리깅까지 가도 살색이 옷 색이면 손목 검사가 살을 옷으로 보고 지나친다.
 * raw는 답을 덮어쓰기 전의 이름이다 (손을 다른 이름으로 바꿨는지 볼 때 쓴다).
 */
export function readParts(pieces: PartPiece[], hints: Record<string, string> = {}): { skin: Lab | null; feats: PartFeatures[]; names: NamingResult; raw: NamingResult } {
  const headId = Number(Object.keys(hints).find(k => ['head', 'head_torso'].includes(String(hints[k]).trim())) ?? NaN);
  const read = (skin: Lab | null) => {
    const feats = pieces.map(p => measurePart(p, skin)), names = nameParts(feats);
    // 머리에 살색이 30%는 있어야 그 색을 살색으로 친다 (nameParts가 머리를 고르는 값과 같다).
    const face = (feats.find(f => f.id === headId)?.skin ?? 1) >= 0.3 ? 1 : 0;
    return { skin, feats, names, face, found: faceAndHands(names) };
  };
  const cands: Array<Lab | null> = skinCandidates(pieces);
  let best = read(cands[0] ?? null);
  for (const c of cands.slice(1)) {
    if (best.face && best.found === 3) break;
    const next = read(c);
    if (next.face > best.face || (next.face === best.face && next.found > best.found)) best = next;
  }
  return { skin: best.skin, feats: best.feats, names: Object.keys(hints).length ? applyNameAnswers(best.names, hints) : best.names, raw: best.names };
}

function torsoScore(f: PartFeatures): number {
  const upright = Math.abs(f.axisDeg - 90) <= 15 && f.slender >= 1.35;
  return f.area * (upright ? 1.5 : 1);
}

/** 답 파일의 이름을 덮어쓴다. 이름은 몸 파츠 이름이거나 자유로운 소품 이름. */
export function applyNameAnswers(result: NamingResult, answers: Record<string, string>): NamingResult {
  const parts = result.parts.map(p => ({ ...p }));
  for (const [idStr, raw] of Object.entries(answers)) {
    const id = Number(idStr), name = String(raw).trim();
    const p = parts.find(q => q.id === id);
    if (!p || !name) continue;
    const m = /^(arm|hand|leg)_(R|L)$/.exec(name);
    const seg = /^(upper_arm|forearm|thigh|shin|foot)_(R|L)$/.exec(name);
    if (m) { p.role = m[1] as Role; p.side = m[2] as 'R' | 'L'; }
    else if (seg) { p.role = 'segment'; p.side = seg[2] as 'R' | 'L'; }
    else if (name === 'head' || name === 'torso' || name === 'hair_front' || name === 'hair_back') { p.role = name; p.side = undefined; }
    else if (name === 'head_torso' || /^head_torso_[a-z][a-z0-9]*$/.test(name)) { p.role = 'head_torso'; p.side = undefined; }
    else { p.role = 'prop'; p.side = undefined; }
    p.name = name; p.confidence = 1; p.why = ANSWERED;
  }
  // 답으로 이름을 뺏긴 파츠는 소품으로 내린다.
  const seen = new Map<string, number>();
  for (const p of parts) if (p.confidence === 1) seen.set(p.name, p.id);
  for (const p of parts) {
    if (p.confidence === 1) continue;
    if (seen.has(p.name)) { p.role = 'prop'; p.side = undefined; p.name = `prop_${p.id}`; p.confidence = 0.3; p.why = '같은 이름을 답 파일이 다른 파츠에 줌'; }
  }
  const present = new Set(parts.map(p => p.role));
  if (present.has('head_torso')) { present.add('head'); present.add('torso'); }
  // 구간이 다 모인 팔다리는 있는 것으로 친다 (일부만 있으면 구간 게이트가 막는다).
  const namesNow = new Set(parts.map(p => p.name));
  if (['upper_arm_R', 'forearm_R', 'upper_arm_L', 'forearm_L'].some(n => namesNow.has(n))
    && (['upper_arm_R', 'forearm_R'].every(n => namesNow.has(n)) || ['upper_arm_L', 'forearm_L'].every(n => namesNow.has(n)))) present.add('arm');
  if (['thigh_R', 'shin_R', 'foot_R'].every(n => namesNow.has(n)) || ['thigh_L', 'shin_L', 'foot_L'].every(n => namesNow.has(n))) present.add('leg');
  const missing = (['head', 'torso', 'arm', 'hand', 'leg'] as Role[]).filter(r => !present.has(r));
  const body = parts.filter(p => p.role !== 'prop');
  return { parts, missing, minConfidence: body.length ? Math.min(...body.map(p => p.confidence)) : 0 };
}
