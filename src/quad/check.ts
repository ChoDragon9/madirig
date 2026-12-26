// 네발 동물 동작 검사 네1~네16. 동작 하나를 적은 자료(format.ts)만 보고 재며, 파일 입출력은 없다.
import { CheckLine, Grade, Limit, checkLine, fingerprint } from '../core/verdict.js';
import { GAITS, GAIT_KO, Gait, JointName, LEGS, LEG_KO, LegName, Point, QuadLeg, QuadMotion, SPECIES_KO, Stance, Track, isFore } from './format.js';
import { eunNeun, iGa, josa } from '../core/ko.js';
import { ANGLES, AngleName, DIRECTED, QUAD_IDS, QUAD_LIMITS as Q, QUAD_RULES, QuadRule, QuadRuleId } from './rules.js';
import { Contacts, Stride, around, contactsOf, dutyOf, runsOf, strides, wrap } from './timing.js';

const EPS = 1e-9;
const pct = (v: number, d = 0): string => `${(v * 100).toFixed(d)}%`;
const at = (l: LegName, f: number): string => `${LEG_KO[l]} ${f}프레임`;
/** 걸린 것 하나. grade가 없으면 통과. */
interface Finding { grade?: Grade; text: string; value: number; limits?: Limit[]; where?: string;
  /** 글에 다 적지 않은 걸린 값들. 답이 이것에도 묶여, 적힌 것보다 나빠지지 않은 프레임이 더 나빠지면 다시 묻는다. */
  about?: string;
  /** 같은 것끼리 한 줄로 묶는 이름 (다리나 짝). 없으면 글이 똑같은 것만 묶는다. */
  group?: string; /** 묶은 것 가운데 글을 대표할 것을 고르는 값. */ sev?: number; /** 합친 줄에 곳마다 적는 짧은 값. */ brief?: string }
const RANK: Record<Grade, number> = { info: 0, ask: 1, warn: 2, error: 3 };
const rank = (f: Finding): number => (f.grade ? RANK[f.grade] : -1);
const worst = (list: Finding[]): Finding => list.reduce((a, b) => (rank(b) > rank(a) ? b : a));
const failing = (f: Finding): boolean => !!f.grade && f.grade !== 'info';
/** 걸린 프레임을 빠짐없이 적는다: 3, 5~7프레임. 답이 이 글에 묶이므로 줄이지 않는다. */
export function framesText(list: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) { const from = i; while (list[i + 1] === list[i] + 1) i++; out.push(from === i ? `${list[i]}` : `${list[from]}~${list[i]}`); }
  return `${out.join(', ')}프레임`;
}
const framesOf = <T>(v: T[], bad: (x: T) => boolean): string => framesText(v.flatMap((x, f) => (bad(x) ? [f] : [])));
/** 걸린 프레임마다의 값. 답을 묶는 데 쓴다. */
const framed = <T>(v: T[], bad: (x: T) => boolean, show: (x: T) => string): string => v.flatMap((x, f) => (bad(x) ? [`${f}:${show(x)}`] : [])).join(' ');
const deg = (a: number): string => a.toFixed(0);
/** 다리(짝)마다 숫자만 다른 글이 이보다 많으면 한 줄로 합친다. 걸음이 많을 때 질문이 수십 개가 되지 않게 한다. */
const APART = 2;
/** 등급과 글이 같은 것(걸음마다 똑같이 되풀이되는 것)은 걸린 곳을 모두 적은 하나로 묶는다. */
function gather(list: Finding[]): Finding[] {
  const kinds = new Map<string, Set<string>>(), by = new Map<string, Finding[]>(), kind = (f: Finding): string => `${f.grade}|${f.group}`;
  for (const f of list) if (f.group) kinds.set(kind(f), (kinds.get(kind(f)) ?? new Set()).add(f.text));
  for (const f of list) { const k = f.group && kinds.get(kind(f))!.size > APART ? kind(f) : `${f.grade}|${f.text}`; by.set(k, [...(by.get(k) ?? []), f]); }
  return [...by.values()].map(g => {
    if (g.length === 1) return g[0];
    // 글이 서로 다르면 가장 나쁜 것의 글을 적고, 곳마다의 값을 함께 적는다. 답은 모든 글과 값에 묶인다.
    const top = g.reduce((a, b) => ((b.sev ?? 0) > (a.sev ?? 0) ? b : a)), differ = g.some(f => f.text !== top.text);
    return { ...top, text: `${top.text} (걸린 곳 ${g.length}: ${g.map(f => `${f.where ?? '-'}${differ && f.brief ? ` ${f.brief}` : ''}`).join(' / ')})`, about: g.map(f => `${f.text}#${f.value}#${f.about ?? ''}`).join('|') };
  });
}

/** 걸음마다 한 바퀴를 도는 발의 순서를 쓰는 걸음. */
const SYMMETRIC: readonly string[] = ['walk', 'trot', 'pace'];

class Sheet {
  readonly lines: CheckLine[] = [];
  constructor(private readonly guessed: boolean) {}
  /** 걸린 것은 가장 무거운 것부터 모두 한 줄씩 남긴다. 하나에 한 답이 다른 것을 통과시키지 않게 하려는 것이다. 걸린 것이 없으면 한 줄만 남긴다. */
  putAll(id: QuadRuleId, list: Finding[]): void {
    const bad = gather(list.filter(failing)).sort((a, b) => rank(b) - rank(a));
    for (const f of bad.length ? bad : [worst(list)]) this.put(id, f);
  }
  put(id: QuadRuleId, f: Finding): void {
    const r: QuadRule = QUAD_RULES[id], loose = r.contact && this.guessed, fails = failing(f);
    // 닿은 때를 어림했으면 그 위에 선 검사는 묻기까지만 낸다.
    const capped = loose && (f.grade === 'error' || f.grade === 'warn');
    this.lines.push(checkLine({
      id, label: r.label, grade: capped ? 'ask' : f.grade ?? r.grade, pass: !fails, value: Math.round(f.value * 10000) / 10000,
      text: capped ? `${f.text}. 접지 프레임이 적혀 있지 않아 닿은 때를 어림했으니 그림을 보고 답해 주세요` : f.text,
      ...(f.where && fails ? { where: f.where } : {}), ...(f.about !== undefined && fails ? { about: fingerprint(f.about) } : {}), limits: [...(f.limits ?? []), ...(loose ? [Q.touch] : [])],
    }));
  }
  /** 이 동작에는 쓰지 않는 검사. */
  skip(id: QuadRuleId, why: string): void { this.lines.push({ id, label: QUAD_RULES[id].label, grade: 'info', pass: true, text: `해당 없음: ${why}` }); }
  /** 재지 못한 검사. 합격으로 치지 않는다. */
  cannot(id: QuadRuleId, why: string, where?: string): void { this.lines.push({ id, label: QUAD_RULES[id].label, grade: QUAD_RULES[id].grade, pass: false, text: `판정 못 함: ${why}`, unjudged: why, ...(where ? { where } : {}) }); }
}

/** 관절의 안쪽 각(도). 곧으면 180, 정상과 반대로 꺾이면 180보다 크다. 자르지 않은 값이다. */
export function jointAngle(a: Point, b: Point, c: Point, tip: 1 | -1, facing: 'right' | 'left'): number {
  const ux = a[0] - b[0], uy = a[1] - b[1], vx = c[0] - b[0], vy = c[1] - b[1];
  const inner = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy))))) * 180 / Math.PI;
  // 오른쪽을 볼 때 위 점에서 아래 점으로 가는 선보다 관절이 앞에 있으면 양수.
  const ahead = ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) * (facing === 'right' ? 1 : -1);
  return ahead * tip >= 0 ? inner : 360 - inner;
}
/** 다리에서 그 관절의 프레임별 각도. 필요한 점이 없으면 null. 발가락 관절이 따로 없으면 발을 쓴다. */
function angles(m: QuadMotion, leg: QuadLeg, name: AngleName): number[] | null {
  const A = ANGLES[name], get = (j: JointName): Track | undefined => leg.joints[j] ?? (j === 'fetlock' ? leg.foot : undefined);
  const a = get(A.from), b = get(name), c = get(A.to);
  return a && b && c ? b.map((p, i) => jointAngle(a[i], p, c[i], A.tip, m.facing)) : null;
}
const maxExt = (n: AngleName): number => ANGLES[n].ext[0] + Q.backSd.value * ANGLES[n].ext[1];
const minFlex = (n: AngleName): number => ANGLES[n].flex[0] - Q.backSd.value * ANGLES[n].flex[1];
const namesFor = (l: LegName): AngleName[] => (Object.keys(ANGLES) as AngleName[]).filter(n => ANGLES[n].leg === (isFore(l) ? 'fore' : 'hind'));

function legsLine(m: QuadMotion, s: Sheet): void {
  const id = '네1', have = LEGS.filter(l => m.legs[l]), gone = LEGS.filter(l => !m.legs[l]), list: Finding[] = [{ text: `다리 ${have.length}개`, value: have.length }];
  if (m.three_legged) list.push({ grade: 'ask', text: `세 발이라고 적혀 있어요 (적힌 다리 ${have.length}개${gone.length ? `, 없는 다리: ${gone.map(l => LEG_KO[l]).join(', ')}` : ''}). 일부러 그린 것이 맞나요?`, value: have.length });
  // 세 발이라고 적었어도 둘 이상 모자라면 세 발이 아니다.
  if (gone.length > (m.three_legged ? 1 : 0)) list.push({ grade: 'error', text: `다리가 모자라요: ${gone.map(l => LEG_KO[l]).join(', ')}`, value: have.length });
  for (const [i, a] of have.entries()) for (const b of have.slice(i + 1)) {
    const A = m.legs[a]!, B = m.legs[b]!, both = A.parts?.filter(p => B.parts?.includes(p)) ?? [];
    if (both.length) list.push({ grade: 'error', text: `${LEG_KO[a]}와 ${LEG_KO[b]}가 같은 파츠를 써요: ${both.join(', ')}`, value: have.length });
    // 폴짝 뛰기는 두 발을 모으므로 겹쳐 있어도 맞다.
    const pair = isFore(a) === isFore(b), together = m.gait === 'bound' || (m.gait === 'half_bound' && !isFore(a));
    if (pair && !together && A.foot.every((p, f) => p[0] === B.foot[f][0] && p[1] === B.foot[f][1])) list.push({ grade: 'ask', text: `${LEG_KO[a]}와 ${LEG_KO[b]}의 발이 모든 프레임에서 같은 자리예요. 한 다리를 두 번 적은 것이 아닌가요?`, value: have.length });
  }
  if (!m.jointless) for (const l of have) {
    const lack = (isFore(l) ? ['elbow', 'carpus'] as const : ['knee', 'hock'] as const).filter(j => !m.legs[l]!.joints[j]);
    if (lack.length) list.push({ grade: 'ask', text: `${LEG_KO[l]}에 ${iGa(lack.map(j => ANGLES[j].ko).join(', '))} 없어요. 조각이 붙어 있나요, 통짜 다리인가요?`, value: have.length });
  }
  for (const l of have) { const y = m.legs[l]!.layer; if (y && y !== (l.startsWith('near') ? 'front' : 'behind')) list.push({ grade: 'ask', text: `${LEG_KO[l]}가 몸통의 ${y === 'front' ? '앞' : '뒤'}에 그려져요. 앞쪽과 먼 쪽이 바뀌지 않았나요?`, value: have.length }); }
  s.putAll(id, list);
  const bare = have.filter(l => !m.legs[l]!.layer); if (bare.length) s.cannot(id, `그리는 순서(layer)가 적혀 있지 않아요: ${bare.map(l => LEG_KO[l]).join(', ')}`, '그리는 순서');
}

function stanceLine(m: QuadMotion, c: Contacts, s: Sheet): void {
  const id = '네2', usual: Stance | null = m.species === 'horse' ? 'hoof' : m.species === 'other' ? null : 'toe', KO: Record<Stance, string> = { toe: '발가락', hoof: '발굽', sole: '발바닥' }, want = m.stance ?? usual;
  if (!want) return s.put(id, { grade: 'ask', text: '동물의 종류를 몰라 발을 딛는 법을 정하지 못했어요. stance에 toe, hoof, sole 가운데 하나를 적어 주세요', value: 0 });
  if (want === 'sole') return s.put(id, { text: '발바닥으로 딛는다고 적혀 있어 발목이 떠 있는지는 보지 않음', value: 0 });
  if (usual && want !== usual) return s.put(id, { grade: 'warn', text: `${eunNeun(SPECIES_KO[m.species])} ${josa(KO[usual], '으로', '로')} 딛는데 ${josa(KO[want], '이라고', '라고')} 적혀 있어요`, value: 0 });
  if (m.jointless) return s.cannot(id, '관절 없는 다리라 발목이 떠 있는지 잴 수 없어요');
  let n = 0; const lack: string[] = [], list: Finding[] = [];
  for (const l of LEGS) {
    const leg = m.legs[l]; if (!leg) continue;
    const ankle: JointName = isFore(l) ? 'carpus' : 'hock', watch = [ankle, ...(want === 'hoof' && leg.joints.fetlock ? ['fetlock' as const] : [])];
    if (!leg.joints[ankle]) { lack.push(LEG_KO[l]); continue; }
    // 발목 관절 가운데 가장 낮은 것의 높이. 떠 있는 프레임은 보지 않는다.
    const high = c.on[l]!.map((on, f) => (on ? Math.min(...watch.map(j => (m.ground - leg.joints[j]![f][1]) / m.body_height)) : Infinity)), low = Math.min(...high); if (low === Infinity) continue;
    n++; const flat = (h: number): boolean => h <= Q.touch.value + EPS, bad = flat(low);
    list.push({ ...(bad ? { grade: 'warn' as const } : {}), about: framed(high, flat, h => pct(h, 1)), text: bad ? `${LEG_KO[l]}의 발목까지 땅에 닿아요 (${framesOf(high, flat)}). ${KO[want]}만 닿아야 해요` : `${josa(KO[want], '으로', '로')} 딛고 발목은 가장 낮을 때 키의 ${pct(low, 1)} 높이`, value: low, limits: [Q.touch], where: at(l, high.indexOf(low)) });
  }
  if (lack.length) return s.cannot(id, `발목 관절이 없어요: ${lack.join(', ')}`);
  if (!n) return s.cannot(id, '땅에 닿은 프레임이 없어요');
  s.putAll(id, list.sort((a, b) => a.value - b.value));
}

function bendLines(m: QuadMotion, c: Contacts, s: Sheet): void {
  if (m.jointless) { for (const id of ['네3', '네12'] as const) s.cannot(id, '관절 없는 다리라고 적혀 있어요'); return; }
  const list: Finding[] = [], lack: string[] = [];
  for (const l of LEGS) for (const name of namesFor(l).filter(n => DIRECTED.includes(n))) {
    const leg = m.legs[l]; if (!leg) continue;
    const v = angles(m, leg, name), ko = `${LEG_KO[l]} ${ANGLES[name].ko}`; if (!v) { lack.push(ko); continue; }
    const top = Math.max(...v), f = v.indexOf(top), by = top - 180, over = `(걸린 때: ${framesOf(v, a => a > maxExt(name))})`, tip = ANGLES[name].tip === 1 ? '앞' : '뒤';
    // 한 번 딛는 동안 내내 뚜렷이 반대인지. 한 프레임만 디딘 것은 내내라고 할 수 없다.
    const whole = runsOf(c.on[l]!, m.loop).find(([i, k]) => k >= 2 && Array.from({ length: k }, (_, q) => v[(i + q) % m.frames]).every(a => a - 180 > Q.backClear.value));
    const about = framed(v, a => a > maxExt(name) || a - 180 > Q.backClear.value, deg);
    if (whole) list.push({ about, grade: c.estimated.includes(l) ? 'ask' : 'error', text: `${iGa(ko)} 디딤 내내 반대로 꺾여 있어요 (가장 클 때 ${by.toFixed(0)}도). 꺾인 끝은 ${josa(tip, '을', '를')} 가리켜야 해요 ${over}${c.estimated.includes(l) ? '. 닿은 때를 어림했으니 그림을 보고 답해 주세요' : ''}`, value: by, limits: [Q.backClear], where: at(l, whole[0]) });
    else if (top > maxExt(name)) list.push({ about, grade: 'warn', text: `${iGa(ko)} 반대로 ${by.toFixed(0)}도 꺾여요. 꺾인 끝은 ${josa(tip, '을', '를')} 가리켜야 해요 ${over}`, value: by, limits: [Q.backSd], where: at(l, f) });
    else list.push({ text: by > 0 ? `방향이 맞음. 가장 많이 편 ${iGa(ko)} 곧은 선을 ${by.toFixed(0)}도 넘지만 끝까지 편 범위 안` : '무릎은 앞, 비절과 팔꿈치는 뒤로 꺾임', value: Math.max(0, by), limits: [Q.backClear] });
  }
  if (lack.length) s.cannot('네3', `각도를 잴 관절이 모자라요: ${lack.join(', ')}`);
  if (list.length) s.putAll('네3', list);
  if (m.species !== 'dog') return s.cannot('네12', `${SPECIES_KO[m.species]}의 관절 각도는 기준으로 쓸 자료를 찾지 못했어요`);
  const far: Finding[] = [], none = new Set<string>();
  for (const l of LEGS) for (const name of namesFor(l)) {
    const leg = m.legs[l]; if (!leg) continue;
    const v = angles(m, leg, name), ko = ANGLES[name].ko; if (!v) { none.add(ko); continue; }
    const lo = Math.min(...v), hi = Math.max(...v), a = minFlex(name), b = maxExt(name), sides = [{ over: a - lo, worst: lo, out: (d: number) => d < a }, ...(DIRECTED.includes(name) ? [] : [{ over: hi - b, worst: hi, out: (d: number) => d > b }])];
    for (const q of sides) far.push(q.over > 0 ? { grade: 'warn', about: framed(v, q.out, deg), text: `${LEG_KO[l]} ${iGa(ko)} ${q.worst.toFixed(0)}도예요 (걸린 때: ${framesOf(v, q.out)}). 개의 범위는 ${a}~${b}도`, value: q.over, limits: [Q.backSd], where: at(l, v.indexOf(q.worst)) } : { text: '개의 관절 범위 안', value: 0, limits: [Q.backSd] });
  }
  if (none.size) s.cannot('네12', `재지 못한 관절: ${[...none].join(', ')} (어깨는 scapula, 엉덩이는 pelvis 자리가 있어야 해요)`, [...none].join(', '));
  if (far.length) s.putAll('네12', far.sort((x, y) => y.value - x.value));
}

const SIDES = [['near_hind', 'near_fore', 'far_hind'], ['far_hind', 'far_fore', 'near_hind']] as const;
/** 같은 쪽 뒷발이 닿고 나서 앞발이 닿을 때까지 (프레임). */
const lagOf = (t: Stride, side: (typeof SIDES)[number]): number => wrap(t.at[side[1]] - t.at[side[0]], t.period);
const orderText = (t: Stride): string => [...LEGS].sort((a, b) => t.at[a] - t.at[b]).map(l => `${LEG_KO[l]} ${pct(t.at[l] / t.period)}`).join(' → ');

function walkOrder(m: QuadMotion, t: Stride): Finding[] {
  return SIDES.map(side => {
    // 같은 쪽 앞발은 그쪽 뒷발이 닿은 뒤, 반대쪽 뒷발이 닿기 전에 닿아야 한다.
    const P = t.period, lag = lagOf(t, side), next = wrap(t.at[side[2]] - t.at[side[0]], P), base = { value: lag / P, brief: pct(lag / P), limits: [Q.tie], where: `${LEG_KO[side[1]]}, ${t.start}프레임부터 한 걸음` };
    if (lag > 1 + EPS && lag < next - 1 - EPS) return { ...base, text: `순서가 맞음: ${orderText(t)}` };
    const tie = around(lag, 0, P) <= 1 + EPS || around(lag, next, P) <= 1 + EPS;
    if (tie) return { ...base, grade: 'ask' as const, text: `두 발이 닿은 때가 한 프레임 안이라 순서를 가리지 못했어요: ${orderText(t)}` };
    if (m.species === 'other') return { ...base, grade: 'ask' as const, text: `뒤 → 같은 쪽 앞 → 반대 뒤 → 반대 앞의 순서가 아니에요: ${orderText(t)}. 이렇게 걷는 동물인가요?` };
    if (m.species === 'dog' && lag / P >= 0.5 && lag / P <= Q.trot.value + Q.pairWidth.value + EPS) return { ...base, grade: 'ask' as const, limits: [Q.tie, Q.pairWidth], text: `앞발이 절반 가까이 늦어요 (${pct(lag / P)}). 이렇게 걷는 개도 있어요: ${orderText(t)}` };
    return { ...base, grade: 'error' as const, text: `평보의 순서가 틀려요: ${orderText(t)}. 뒤 → 같은 쪽 앞 → 반대 뒤 → 반대 앞이어야 해요` };
  });
}
function pairs(m: QuadMotion, t: Stride): Finding[] {
  const own = m.gait === 'trot' ? Q.trot : Q.pace, other = m.gait === 'trot' ? Q.pace : Q.trot, w = Q.pairWidth.value;
  return SIDES.map(side => {
    const lag = lagOf(t, side) / t.period, off = around(lag, own.value, 1), ko = m.gait === 'trot' ? '대각선 두 발' : '같은 쪽 두 발', base = { value: lag, sev: off, brief: pct(lag), where: `${LEG_KO[side[1]]}, ${t.start}프레임부터 한 걸음`, limits: [own, Q.pairWidth] as Limit[] };
    if (off <= w + EPS) return { ...base, text: `${ko}이 함께 닿음 (앞발 늦음 ${pct(lag)})` };
    if ((off - w) * t.period <= 1 + EPS) return { ...base, grade: 'ask' as const, limits: [own, Q.pairWidth, Q.tie], text: `${ko}이 함께 닿는지 한 프레임 차이로 가리지 못했어요 (앞발 늦음 ${pct(lag)})` };
    if (around(lag, other.value, 1) <= w + EPS) return { ...base, grade: m.species === 'horse' ? 'error' as const : 'warn' as const, text: `${GAIT_KO[m.gait as Gait]}인데 ${m.gait === 'trot' ? '같은 쪽 두 발' : '대각선 두 발'}이 함께 닿아요 (앞발 늦음 ${pct(lag)})` };
    return { ...base, grade: 'warn' as const, text: `${ko}이 함께 닿지 않아요 (앞발 늦음 ${pct(lag)})` };
  });
}

const other = (l: LegName): LegName => (l.startsWith('near') ? l.replace('near', 'far') : l.replace('far', 'near')) as LegName;
const HINDS = ['near_hind', 'far_hind'] as const, FORES = ['near_fore', 'far_fore'] as const;
const sameSide = (h: LegName): LegName => h.replace('hind', 'fore') as LegName;
function gallopOrder(m: QuadMotion, t: Stride): Finding {
  const P = t.period, base = { value: 0, where: `${t.start}프레임부터 한 걸음` };
  /** 한 뒷발에서 다른 뒷발까지 사이에, 양끝에서 edge보다 멀리 떨어져 닿은 앞발의 수. */
  const between = (h: LegName, edge: number): number => { const len = wrap(t.at[other(h)] - t.at[h], P); return FORES.filter(f => { const d = wrap(t.at[f] - t.at[h], P); return d > edge + EPS && d < len - edge - EPS; }).length; };
  const clear = HINDS.every(h => between(h, 1) === 1), maybe = HINDS.every(h => between(h, 0) >= 1);
  const even = [HINDS, FORES].every(([a, b]) => Math.abs(wrap(t.at[b] - t.at[a], P) / P - 0.5) <= Q.half.value + EPS);
  if (even && clear) return { ...base, grade: 'error', limits: [Q.half, Q.tie], text: `습보인데 앞발과 뒷발이 고르게 번갈아 닿아요: ${orderText(t)}` };
  if (even) return { ...base, grade: 'ask', limits: [Q.half, Q.tie], text: `습보인데 좌우 발이 반 주기씩 고르게 닿아요: ${orderText(t)}. 걸음 이름이 맞나요?` };
  if (clear) return { ...base, grade: 'warn', limits: [Q.tie], text: `두 뒷발과 두 앞발이 저마다 이어서 닿지 않아요: ${orderText(t)}` };
  if (maybe) return { ...base, grade: 'ask', limits: [Q.tie], text: `뒷발끼리, 앞발끼리 이어서 닿는지 한 프레임 차이로 가리지 못했어요: ${orderText(t)}` };
  const first = HINDS.filter(h => between(h, 0) === 0), h = first.length === 1 ? first[0] : null, gap = (a: LegName, b: LegName): number => around(t.at[a], t.at[b], P);
  if (m.species === 'horse' && h && gap(...HINDS) > 1 + EPS && gap(...FORES) > 1 + EPS) {
    const f = sameSide(h), lead = wrap(t.at[f] - t.at[h], P) < wrap(t.at[other(f)] - t.at[h], P) ? f : other(f);
    if (lead !== f) return { ...base, grade: 'warn', limits: [Q.tie], text: `말인데 앞발의 순서가 뒷발과 반대예요 (회전형 습보): ${orderText(t)}. 말은 왼뒤 → 오른뒤 → 왼앞 → 오른앞이 보통이에요` };
  }
  return { ...base, text: `두 뒷발과 두 앞발이 저마다 이어서 닿음: ${orderText(t)}` };
}
function canterOrder(m: QuadMotion, t: Stride): Finding {
  const P = t.period, wide = Math.max(1, Q.canterWidth.value * P), base = { value: 0, where: `${t.start}프레임부터 한 걸음`, limits: [Q.canterWidth, Q.tie] };
  /** h가 먼저, 다른 뒷발과 mate가 함께, last가 마지막. 2는 맞음, 1은 한 프레임 안이라 모름, 0은 아님. */
  const fits = (h: LegName, mate: LegName, last: LegName): number => {
    const [a, b, z] = [other(h), mate, last].map(l => wrap(t.at[l] - t.at[h], P));
    if (Math.abs(a - b) > wide + EPS || Math.min(a, b) < EPS || Math.max(a, b) >= z) return 0;
    return Math.min(a, b) <= 1 + EPS || z - Math.max(a, b) <= 1 + EPS ? 1 : 2;
  };
  const real = Math.max(...HINDS.map(h => fits(h, sameSide(h), sameSide(other(h))))), turned = Math.max(...HINDS.map(h => fits(h, sameSide(other(h)), sameSide(h))));
  if (real === 2) return { ...base, text: `뒷발 하나 → 대각선 두 발 → 남은 앞발: ${orderText(t)}` };
  if (real === 1) return { ...base, grade: 'ask', text: `구보의 순서인지 한 프레임 차이로 가리지 못했어요: ${orderText(t)}` };
  if (m.species === 'dog' && turned) return { ...base, grade: 'ask', text: `뒷발과 같은 쪽 앞발이 짝을 지어요: ${orderText(t)}. 개의 회전형 구보로 그린 것인가요?` };
  return { ...base, grade: 'warn', text: `구보의 순서가 아니에요: ${orderText(t)}. 뒷발 하나 → 대각선 두 발 → 남은 앞발이어야 해요` };
}
function boundOrder(m: QuadMotion, t: Stride): Finding {
  const wide = Math.max(1, Q.canterWidth.value * t.period), apart = (p: readonly [LegName, LegName]): boolean => around(t.at[p[0]], t.at[p[1]], t.period) > wide + EPS;
  const bad = [...(apart(HINDS) ? ['두 뒷발'] : []), ...(m.gait === 'bound' && apart(FORES) ? ['두 앞발'] : [])];
  return { value: bad.length, limits: [Q.canterWidth, Q.tie], where: `${t.start}프레임부터 한 걸음`, ...(bad.length ? { grade: 'warn' as const } : {}), text: bad.length ? `${GAIT_KO[m.gait as Gait]}인데 ${bad.join('과 ')}이 함께 닿지 않아요: ${orderText(t)}` : `발을 모아 뜀: ${orderText(t)}` };
}

/** 걸음마다 숫자만 조금씩 다른 같은 문제를 다리(짝)마다 한 줄로 묶는 이름: 글의 앞머리에서 숫자를 뺀 것과, 곳에서 걸음의 프레임을 뺀 것. */
const groupOf = (f: Finding): string => `${f.text.split(/[:(]/)[0].replace(/[\d.]+/g, '#')}|${(f.where ?? '').replace(/\d+프레임.*$/, '')}`;

function gaitLines(m: QuadMotion, c: Contacts, s: Sheet): void {
  const g = m.gait as Gait, name = GAIT_KO[g], t = strides(m, c);
  const timed = (id: QuadRuleId, on: boolean, f: (t: Stride) => Finding[]): void => { if (!on) s.skip(id, `${name}에는 쓰지 않는 검사`); else if (typeof t === 'string') s.cannot(id, t); else s.putAll(id, t.flatMap(f).map(x => ({ ...x, group: groupOf(x) }))); };
  timed('네4', g === 'walk', q => walkOrder(m, q));
  timed('네5', g === 'trot' || g === 'pace', q => pairs(m, q));
  const jumps = g === 'canter' || g === 'gallop';
  timed('네6', jumps || g === 'bound' || g === 'half_bound', q => [g === 'gallop' ? gallopOrder(m, q) : g === 'canter' ? canterOrder(m, q) : boundOrder(m, q)]);
  const all = LEGS.every(l => m.legs[l]), count = Array.from({ length: m.frames }, (_, f) => LEGS.filter(l => c.on[l]?.[f]).length), known = all && count.some(v => v > 0);
  if (jumps && typeof t !== 'string') { const air = count.some(v => v) ? runsOf(count.map(v => v === 0), m.loop).length : 0; s.put('네6', { ...(air ? {} : { grade: 'warn' as const }), value: air, limits: [Q.flight], text: air ? `네 발이 뜨는 때가 ${air}번` : `${name}인데 네 발이 다 뜨는 때가 없어요`, where: '공중' }); }
  timed('네7', SYMMETRIC.includes(g), q => [HINDS, FORES].map(([a, b]) => {
    const v = wrap(q.at[b] - q.at[a], q.period) / q.period, off = Math.abs(v - 0.5), ko = isFore(a) ? '앞발' : '뒷발', base = { value: v, sev: off, brief: pct(v), limits: [Q.half], where: `두 ${ko}, ${q.start}프레임부터 한 걸음` };
    if (off <= Q.half.value + EPS) return { ...base, text: '좌우 발이 반 주기씩 번갈아 닿음' };
    if ((off - Q.half.value) * q.period <= 1 + EPS) return { ...base, grade: 'ask' as const, limits: [Q.half, Q.tie], text: `두 ${ko}의 간격이 ${pct(v)}예요. 한 프레임 차이라 저는 것인지 가리지 못했어요` };
    return { ...base, grade: 'warn' as const, text: `두 ${ko}의 간격이 ${pct(v)}예요 (50%여야 함). 다리를 저는 것처럼 보여요` };
  }));
  // 네8: 디딤 비율. 평보만 합격선이 있다.
  const duty = LEGS.filter(l => m.legs[l]).map(l => ({ l, d: dutyOf(c.on[l]!, m.loop) })), text = duty.map(({ l, d }) => `${LEG_KO[l]} ${d ? pct(d.duty) : '-'}`).join(', ');
  if (duty.some(q => !q.d)) s.cannot('네8', '한 걸음 주기가 다 들어 있지 않은 발이 있어요');
  else if (!count.some(v => v)) s.cannot('네8', '땅에 닿은 발이 하나도 없어요');
  else if (g !== 'walk') s.put('네8', { grade: 'info', value: Math.max(...duty.map(q => q.d!.duty)), text: `디딤 비율: ${text}` });
  else s.putAll('네8', duty.map(({ l, d }) => {
    const v = d!.duty, base = { value: v, where: LEG_KO[l] }, slack = `, 프레임 때문에 생기는 오차 ${pct(d!.slack)}`;
    if (v + d!.slack <= Q.dutyBad.value + EPS) return { ...base, grade: 'error' as const, limits: [Q.dutyBad], text: `평보인데 ${LEG_KO[l]}가 땅에 있는 몫이 ${pct(v)}뿐이에요 (50%보다 커야 함${slack})` };
    if (v <= Q.dutyWarn.value + EPS) return { ...base, grade: 'warn' as const, limits: [Q.dutyWarn], text: `평보인데 ${LEG_KO[l]}가 땅에 있는 몫이 ${pct(v)}로 짧아요${slack}` };
    if (v <= Q.dutyLow.value + EPS || v > Q.dutyHigh.value + EPS) return { ...base, grade: 'info' as const, limits: [Q.dutyLow, Q.dutyHigh], text: `흔한 평보(60~75%)의 밖이지만 있는 걸음: ${text}` };
    return { ...base, limits: [Q.dutyBad], text: `디딤 비율: ${text}` };
  }));
  // 네9: 평보에서 땅에 있는 발의 수.
  if (g !== 'walk') s.skip('네9', `${name}에는 쓰지 않는 검사`);
  else if (!known) s.cannot('네9', all ? '땅에 닿은 발이 하나도 없어요' : '네 다리가 다 있어야 재요');
  else {
    const low = Math.min(...count), cases = [{ n: 0, grade: 'error', limit: Q.airborne, text: '평보인데 네 발이 다 떠 있는 때가 있어요' }, { n: 1, grade: 'warn', limit: Q.support, text: '평보인데 발 하나로만 서 있는 때가 있어요' }] as const, bad = cases.filter(q => count.includes(q.n));
    s.putAll('네9', bad.length ? bad.map(q => ({ value: q.n, where: `${count.indexOf(q.n)}프레임`, grade: q.grade, limits: [q.limit], text: `${q.text} (${framesOf(count, v => v === q.n)})` })) : [{ value: low, limits: [Q.airborne], text: `땅에 있는 발 ${low}~${Math.max(...count)}개` }]);
  }
}

function slideLine(m: QuadMotion, c: Contacts, s: Sheet): void {
  const id = '네10'; if (m.speed === undefined) return s.cannot(id, '몸이 나아가는 빠르기(speed)가 적혀 있지 않아요');
  const step = m.speed / m.fps, back = (m.facing === 'right' ? -1 : 1) * (m.gait === 'backward_walk' ? -1 : 1), list: Finding[] = [], none: string[] = [];
  for (const l of LEGS) {
    const leg = m.legs[l]; if (!leg) continue;
    // 사4와 같은 셈: 디딘 동안 몸과 발의 어긋남을 쌓고, 그 발이 가장 길게 디딘 동안 움직인 거리로 나눈다.
    const runs = runsOf(c.on[l]!, m.loop).filter(r => r[1] >= 2).map(([i, k]) => {
      let sum = 0, foot = 0, lo = 0, hi = 0, fast = 0, slow = 0;
      const steps = m.loop && k === m.frames ? k : k - 1;
      for (let q = 0; q < steps; q++) { const d = (leg.foot[(i + q + 1) % m.frames][0] - leg.foot[(i + q) % m.frames][0]) * back; foot += d; sum += step - d; fast = Math.max(fast, sum - lo); slow = Math.max(slow, hi - sum); lo = Math.min(lo, sum); hi = Math.max(hi, sum); }
      return { i, foot, fast, slow };
    });
    if (!runs.length) { none.push(LEG_KO[l]); continue; }
    // 딛는 발이 거의 움직이지 않으면 0으로 나누지 않게 몸이 나아간 한 프레임을 바닥으로 둔다.
    const full = Math.max(step, ...runs.map(r => r.foot));
    for (const r of runs) {
      const fast = r.fast / full, slow = r.slow / full, over = fast > Q.fastWarn.value + EPS || slow > Q.slowWarn.value + EPS;
      list.push({ ...(over ? { grade: 'warn' as const } : {}), value: Math.max(fast, slow), sev: Math.max(fast, slow), group: l, brief: `${pct(fast, 1)}/${pct(slow, 1)}`, about: `${r.i}:${pct(fast, 1)}/${pct(slow, 1)}`, limits: [Q.fastWarn, Q.slowWarn], where: at(l, r.i), text: over ? `${LEG_KO[l]}가 디딘 동안 미끄러져요. 몸이 발보다 가장 많이 빠를 때 ${pct(fast, 1)}, 느릴 때 ${pct(slow, 1)}` : `디딘 발과 몸의 어긋남이 가장 큰 발도 ${pct(Math.max(fast, slow), 1)}` });
    }
  }
  if (none.length) s.cannot(id, `두 프레임 넘게 디딘 때가 없는 발: ${none.join(', ')}`, none.join(', '));
  if (list.length) s.putAll(id, list.sort((a, b) => b.value - a.value));
}

function froudeLine(m: QuadMotion, s: Sheet): void {
  if (m.gait !== 'walk') return s.skip('네11', `${GAIT_KO[m.gait as Gait]}의 빠르기는 기준이 없음`);
  if (!m.metres) return s.cannot('네11', '실제 빠르기와 엉덩이 높이(metres)가 적혀 있지 않아요');
  const v = m.metres.speed ** 2 / (9.8 * m.metres.hip_height), base = { value: v, text: `평보의 프루드 수 ${v.toFixed(2)}` };
  s.put('네11', v > Q.froudeWarn.value ? { ...base, grade: 'warn', limits: [Q.froudeWarn], text: `${base.text}. 1을 넘는 평보는 거의 확실히 틀려요. 더 느리게 하거나 속보로 바꿔 주세요` } : v > Q.froudeInfo.value ? { ...base, grade: 'info', limits: [Q.froudeInfo], text: `${base.text}. 말이라면 속보로 바꿀 빠르기` } : { ...base, limits: [Q.froudeWarn] });
}

/** 두 각도가 서로 다른 쪽으로 움직인 가장 큰 양. 하나만 크게 움직이고 하나는 거의 그대로이거나 반대면 그 양이다. */
export function apart(a: number[], b: number[]): number {
  let out = 0;
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) { const p = a[j] - a[i], q = b[j] - b[i]; if (p * q < 0) out = Math.max(out, Math.min(Math.abs(p), Math.abs(q))); }
  for (const [x, y] of [[a, b], [b, a]]) { const lo = x.indexOf(Math.min(...x)), hi = x.indexOf(Math.max(...x)); if (y[hi] - y[lo] <= Q.still.value * (x[hi] - x[lo]) + EPS) out = Math.max(out, x[hi] - x[lo]); }
  return out;
}
/** 동작 전체와 걸음 하나하나. 걸음이 여럿이면 한 걸음에서만 멈춘 관절이 전체의 가장 큰 움직임에 묻힌다. */
function spansOf(m: QuadMotion, c: Contacts): number[][] {
  const t = strides(m, c), all = Array.from({ length: m.frames }, (_, f) => f);
  if (typeof t === 'string' || t.length < 2) return [all];
  return [all, ...t.map(q => Array.from({ length: Math.round(q.period) + 1 }, (_, i) => (m.loop ? (q.start + i) % m.frames : Math.min(q.start + i, m.frames - 1))))];
}
function togetherLine(m: QuadMotion, c: Contacts, s: Sheet): void {
  const id = '네13'; if (m.species !== 'horse') return s.skip(id, '말에만 쓰는 검사');
  if (m.jointless) return s.cannot(id, '관절 없는 다리라고 적혀 있어요');
  const list: Finding[] = [], lack: string[] = [], spans = spansOf(m, c);
  for (const l of HINDS) {
    const leg = m.legs[l]; if (!leg) continue;
    const k = angles(m, leg, 'knee'), h = angles(m, leg, 'hock'); if (!k || !h) { lack.push(LEG_KO[l]); continue; }
    const each = spans.map(w => apart(w.map(f => k[f]), w.map(f => h[f]))), v = Math.max(...each), over = v > Q.apart.value + EPS;
    list.push({ ...(over ? { grade: 'warn' as const } : {}), value: v, about: each.map(deg).join(' '), limits: [Q.apart, Q.still], where: LEG_KO[l], text: over ? `${LEG_KO[l]}의 무릎과 비절이 ${v.toFixed(0)}도만큼 따로 움직여요. 말은 함께 굽고 함께 펴져요` : `무릎과 비절이 함께 움직임 (따로 움직인 양 ${v.toFixed(0)}도)` });
  }
  if (lack.length || !list.length) s.cannot(id, `무릎과 비절의 각도를 재지 못했어요: ${lack.join(', ') || '뒷다리 없음'}`, lack.join(', ') || undefined);
  if (list.length) s.putAll(id, list.sort((a, b) => b.value - a.value));
}

function bodyLine(m: QuadMotion, s: Sheet): void {
  const span = (v: number[]): number => Math.max(...v) - Math.min(...v), says: string[] = [], lack: string[] = [];
  const top = m.legs.near_fore?.joints.shoulder ?? m.legs.far_fore?.joints.shoulder, tall = top ? m.ground - top.reduce((a, p) => a + p[1], 0) / top.length : 0;
  if (m.head && tall > 0) says.push(`머리가 위아래로 어깨 높이의 ${pct(span(m.head.map(p => p[1])) / tall, 1)}만큼 움직임`); else lack.push(m.head ? '머리 (어깨 자리가 없음)' : '머리');
  if (m.back) { const b = m.back; const deg = b.mid.map((p, i) => jointAngle(b.withers[i], p, b.croup[i], 1, 'right')); if (deg.every(Number.isFinite)) says.push(`등이 ${span(deg).toFixed(1)}도 휨`); else lack.push('등 (점이 겹쳐 있음)'); } else lack.push('등');
  if (lack.length) s.cannot('네14', `자리가 없어 재지 못함: ${lack.join(', ')}`, lack.join(', '));
  if (says.length) s.put('네14', { grade: 'info', value: 0, text: says.join(', ') });
}

function contactLine(m: QuadMotion, c: Contacts, s: Sheet): void {
  const id = '네15';
  if (!c.estimated.length) return s.put(id, { value: 0, text: '적어 준 접지 프레임을 씀', limits: [] });
  const never = c.estimated.filter(l => !c.on[l]!.some(Boolean)), who = c.estimated.map(l => LEG_KO[l]).join(', '), base = { value: c.sink, limits: [Q.touch] };
  const depth = (l: LegName): number[] => m.legs[l]!.foot.map(p => (p[1] - m.ground) / m.body_height), sunk = (d: number): boolean => d > Q.touch.value + EPS, list: Finding[] = [];
  for (const l of never) list.push({ ...base, grade: 'ask', where: LEG_KO[l], text: `한 번도 땅에 닿지 않는 발이 있어요: ${LEG_KO[l]}. ground나 발의 자리가 맞나요? contact를 적으면 어림하지 않아요` });
  for (const l of c.estimated) { const d = depth(l), deep = Math.max(...d); if (sunk(deep)) list.push({ ...base, value: deep, about: framed(d, sunk, x => pct(x, 1)), grade: 'ask', where: at(l, d.indexOf(deep)), text: `${LEG_KO[l]}의 발이 땅 아래로 키의 ${pct(deep, 1)}만큼 내려가요 (${framesOf(d, sunk)}). ground가 맞나요?` }); }
  if (list.length) return s.putAll(id, list);
  s.put(id, { ...base, text: `땅에서 키의 ${pct(Q.touch.value, 2)} 안이면 닿은 것으로 어림함: ${who}. 이 값에 기대는 검사는 묻기까지만 냄` });
}

/** 네16: 앞 두 프레임의 빠르기가 그대로라고 보고 다음 자리를 어림해서, 두 발을 바꿔 읽는 쪽이 훨씬 가까운 프레임을 찾는다. */
export function swapsIn(a: Track, b: Track, small: number): { judged: number; hits: Array<{ frame: number; ratio: number }> } {
  const far = (p: Point, q: Point): number => Math.hypot(p[0] - q[0], p[1] - q[1]), hits: Array<{ frame: number; ratio: number }> = [];
  let judged = 0;
  for (let i = 2; i < a.length; i++) {
    // 두 발이 겹쳐 있거나 거의 움직이지 않으면 어느 쪽인지 가릴 수 없다.
    if (far(a[i], b[i]) <= small || (far(a[i], a[i - 1]) <= small && far(b[i], b[i - 1]) <= small)) continue;
    judged++;
    const guess = (t: Track): Point => [2 * t[i - 1][0] - t[i - 2][0], 2 * t[i - 1][1] - t[i - 2][1]], ga = guess(a), gb = guess(b), keep = far(a[i], ga) + far(b[i], gb), swap = far(a[i], gb) + far(b[i], ga);
    if (keep > small && swap < Q.swap.value * keep) hits.push({ frame: i, ratio: swap / keep });
  }
  return { judged, hits };
}
function swapLine(m: QuadMotion, s: Sheet): void {
  for (const [near, far] of [FORES, HINDS]) {
    const A = m.legs[near], B = m.legs[far], pair = isFore(near) ? '앞다리' : '뒷다리'; if (!A || !B) { s.cannot('네16', `두 ${pair}가 다 있어야 재요`, pair); continue; }
    const r = swapsIn(A.foot, B.foot, Q.touch.value * m.body_height); if (!r.judged) { s.cannot('네16', `두 ${pair}의 움직임이나 사이가 너무 작아 가릴 수 없어요`, pair); continue; }
    const w = r.hits[0];
    s.put('네16', w ? { grade: 'ask', about: r.hits.map(h => `${h.frame}:${h.ratio.toFixed(2)}`).join(' '), value: w.ratio, limits: [Q.swap, Q.touch], where: `${pair} ${r.hits.map(h => h.frame).slice(0, 5).join(', ')}프레임`, text: `${w.frame}프레임에서 앞쪽과 먼 쪽 ${pair}가 바뀐 것 같아요 (걸린 때: ${framesText(r.hits.map(h => h.frame))}). 바뀌었다면 발 순서와 디딤 비율(네4~네9)도 믿을 수 없어요` } : { value: 0, limits: [Q.swap, Q.touch], text: `앞쪽과 먼 쪽 ${pair}가 이어서 움직임` });
  }
}

/** 모든 검사를 돌린다. 재지 못한 것도 줄로 남긴다. 자료는 validateQuad()를 통과한 것이어야 한다. */
export function checkQuad(m: QuadMotion): { lines: CheckLine[]; contacts: 'declared' | 'estimated' | 'mixed' } {
  const c = contactsOf(m), s = new Sheet(c.estimated.length > 0);
  legsLine(m, s); stanceLine(m, c, s); bendLines(m, c, s);
  if ((GAITS as readonly string[]).includes(m.gait)) { gaitLines(m, c, s); froudeLine(m, s); }
  else {
    s.put('네4', { grade: 'ask', value: 0, text: `기준이 없는 걸음이에요: ${m.gait}. 이 가운데 어느 걸음으로 볼까요? ${GAITS.join(', ')}` });
    for (const id of ['네5', '네6', '네7', '네8', '네9', '네11'] as const) s.cannot(id, `걸음 이름(${m.gait})을 몰라요`);
  }
  slideLine(m, c, s); togetherLine(m, c, s); bodyLine(m, s); contactLine(m, c, s); swapLine(m, s);
  const n = (l: CheckLine): number => QUAD_IDS.indexOf(l.id as QuadRuleId);
  return { lines: s.lines.sort((a, b) => n(a) - n(b)), contacts: !c.estimated.length ? 'declared' : LEGS.some(l => m.legs[l]?.contact) ? 'mixed' : 'estimated' };
}
