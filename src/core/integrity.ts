// 리그 자료가 온전한지 본다 (기준표 마1, 마2, 라7, 라8). 만든 리그에도, 밖에서 읽어 온 rig.json에도 쓴다. 파일 입출력 없음.
import type { Rig, RigBone, RigPart } from '../player/rig.js';
import { CheckLine, Limit, checkLine } from './verdict.js';

export const DATA_LIMITS = {
  weightSum: { value: 2e-7, unit: '뼈 하나마다', about: '웨이트 합이 1에서 벗어난 값', source: 'Khronos glTF 2.0: 웨이트는 음수가 없고 합이 1이며 같은 뼈를 두 번 쓰지 않는다 (기준표 [29])' },
  weightRound: { value: 0.005, unit: '뼈 하나마다', about: '소수 둘째 자리로 줄여 적어 생길 수 있는 오차. 이 안이면 읽을 때 1로 다시 맞춘다. 이보다 크면 줄여 적은 것이 아니라 틀린 것이다', source: '정의: 둘째 자리로 반올림하면 값 하나가 많아야 0.005 달라진다' },
  structure: { value: 0, unit: '건', about: '뿌리 하나, 끊긴 뼈 없음, 돌고 도는 연결 없음', source: '정의: 뼈는 나무 구조다 (Roblox도 같은 것을 본다, 기준표 [32])' },
  numbers: { value: 0, unit: '건', about: '숫자가 아닌 값, 같은 이름, 없는 것을 가리키는 이름', source: '정의: 하나라도 있으면 그릴 수 없다 (Roblox의 동작 검사, 기준표 [32])' },
  chain: { value: 0, unit: '점', about: '파츠가 속한 사슬 밖의 뼈를 따르는 점', source: '정의: 웨이트는 가까운 곳만 움직여야 한다 (Jacobson 외, 기준표 [30])' },
} as const satisfies Record<string, Limit>;

/** 소수로 줄여 적어 합이 1에서 조금 벗어난 웨이트를 1로 다시 맞춘다. 많이 벗어난 것은 그대로 둬서 검사에서 걸리게 한다. */
export function normalizeWeights(rig: Rig): Rig {
  for (const p of Array.isArray(rig.parts) ? rig.parts : []) for (const w of Array.isArray(p.weights) ? p.weights : []) {
    let s = 0; for (let k = 1; k < w.length; k += 2) s += w[k];
    if (s !== 1 && Math.abs(s - 1) <= DATA_LIMITS.weightRound.value * (w.length / 2) + 1e-9) for (let k = 1; k < w.length; k += 2) w[k] /= s;
  }
  return rig;
}

const few = (v: string[], n = 4): string => (v.length > n ? `${v.slice(0, n).join(', ')} 외 ${v.length - n}건` : v.join(', '));
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const dup = (v: string[]): string[] => [...new Set(v.filter((x, i) => v.indexOf(x) !== i))];

/** 뼈 구조의 잘못들. */
export function structureFaults(bones: RigBone[]): string[] {
  const out: string[] = [], by = new Map(bones.map(b => [b.name, b])), roots = bones.filter(b => b.parent === null);
  if (roots.length !== 1) out.push(`뿌리 뼈가 ${roots.length}개`);
  for (const b of bones) if (b.parent !== null && !by.has(b.parent)) out.push(`${b.name}의 부모 ${String(b.parent)}가 없음`);
  const done = new Set<string>();
  for (const b of bones) {
    const path = new Set<string>(); let q: RigBone | undefined = b;
    while (q && !done.has(q.name)) { if (path.has(q.name)) { out.push(`${q.name}이 돌고 돌아 자기에게 이어짐`); break; } path.add(q.name); q = q.parent === null ? undefined : by.get(q.parent); }
    for (const n of path) done.add(n);
  }
  return out;
}

/** 숫자와 이름의 잘못들. images는 있는 그림 파일 이름 (모르면 보지 않는다). */
export function dataFaults(rig: Rig, images?: Set<string>): string[] {
  const out: string[] = [], bones = Array.isArray(rig.bones) ? rig.bones : [], parts = Array.isArray(rig.parts) ? rig.parts : [], names = new Set(bones.map(b => b.name));
  if (!bones.length) out.push('뼈가 없음'); if (!parts.length) out.push('파츠가 없음');
  for (const n of dup(bones.map(b => b.name))) out.push(`이름이 같은 뼈 ${n}`);
  for (const n of dup(parts.map(p => p.name))) out.push(`이름이 같은 파츠 ${n}`);
  for (const n of dup(rig.slots ?? [])) out.push(`순서에 두 번 나오는 파츠 ${n}`);
  for (const b of bones) {
    if (![b.x, b.y, b.rot, b.len].every(num)) out.push(`뼈 ${b.name}에 숫자가 아닌 값`);
    for (const f of b.follow ?? []) if (!num(f.mix) || !names.has(f.bone)) out.push(`뼈 ${b.name}이 따라가는 ${String(f.bone)}이 없거나 몫이 숫자가 아님`);
  }
  for (const p of parts) {
    const nv = (p.vertices?.length ?? 0) / 2;
    if (![p.vertices, p.uvs, p.triangles].every(a => Array.isArray(a) && a.every(num))) { out.push(`파츠 ${p.name}에 숫자가 아닌 값`); continue; }
    if (!Number.isInteger(nv) || p.uvs.length !== p.vertices.length || !Array.isArray(p.weights) || p.weights.length !== nv) out.push(`파츠 ${p.name}의 점 개수가 서로 다름`);
    if (p.triangles.length % 3 || p.triangles.some(i => !Number.isInteger(i) || i < 0 || i >= nv)) out.push(`파츠 ${p.name}의 삼각형이 없는 점을 가리킴`);
    if (!names.has(p.bone)) out.push(`파츠 ${p.name}의 뼈 ${String(p.bone)}가 없음`);
    if (images && !images.has(p.image)) out.push(`파츠 ${p.name}의 그림 파일 ${p.image}이 없음`);
  }
  for (const s of rig.slots ?? []) if (!parts.some(p => p.name === s)) out.push(`순서에 있는 ${s} 파츠가 없음`);
  for (const p of parts) if (!(rig.slots ?? []).includes(p.name)) out.push(`파츠 ${p.name}이 그리는 순서에 없음`);
  for (const [b, l] of Object.entries(rig.limits ?? {})) if (!names.has(b)) out.push(`가동 범위에 있는 뼈 ${b}가 없음`); else if (!Array.isArray(l) || !num(l[0]) || !num(l[1]) || l[0] > l[1]) out.push(`뼈 ${b}의 가동 범위가 이상함`);
  for (const k of rig.ik ?? []) for (const b of [...(k.bones ?? []), k.end]) if (!names.has(b)) out.push(`IK ${k.name}이 가리키는 뼈 ${String(b)}가 없음`);
  return out;
}

/** 웨이트의 잘못들: 음수, 합이 1이 아님, 같은 뼈 두 번, 없는 뼈, 넓이 없는 삼각형. */
export function weightFaults(rig: Rig): string[] {
  const out: string[] = [];
  for (const p of rig.parts) {
    let neg = 0, sum = 0, twice = 0, none = 0, flat = 0, worst = 1;
    for (const w of p.weights) {
      let s = 0; const seen = new Set<number>();
      for (let k = 0; k < w.length; k += 2) { if (!Number.isInteger(w[k]) || w[k] < 0 || w[k] >= rig.bones.length) none++; if (seen.has(w[k])) twice++; seen.add(w[k]); if (!(w[k + 1] >= 0)) neg++; s += w[k + 1]; }
      if (!(Math.abs(s - 1) <= DATA_LIMITS.weightSum.value * Math.max(1, w.length / 2))) { sum++; if (!(Math.abs(s - 1) <= Math.abs(worst - 1))) worst = s; }
    }
    for (let i = 0; i < p.triangles.length; i += 3) {
      const [a, b, c] = [p.triangles[i] * 2, p.triangles[i + 1] * 2, p.triangles[i + 2] * 2], v = p.vertices;
      if (Math.abs((v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (v[b + 1] - v[a + 1])) < 1e-6) flat++;
    }
    if (neg) out.push(`${p.name}에 0보다 작은 웨이트 ${neg}개`);
    if (sum) out.push(`${p.name}에 합이 1이 아닌 점 ${sum}개 (가장 다른 합 ${worst.toFixed(3)})`);
    if (twice) out.push(`${p.name}에 같은 뼈를 두 번 적은 점 ${twice}개`);
    if (none) out.push(`${p.name}에 없는 뼈를 가리키는 웨이트 ${none}개`);
    if (flat) out.push(`${p.name}에 넓이 없는 삼각형 ${flat}개`);
  }
  return out;
}

/**
 * 파츠가 따르는 뼈가 한 줄로 이어진 사슬인지 본다. 팔 그림이 허벅지 뼈를 따르면 사슬이 끊긴다.
 * 긴 치마처럼 두 다리를 함께 따르는 파츠는 follows에 그 뼈를 적어 둬야 한다. 흔들리는 뼈(springs)는 적어 둔 것으로 본다.
 */
export function chainFaults(rig: Rig): Array<{ part: string; bones: string[]; count: number }> {
  const out: Array<{ part: string; bones: string[]; count: number }> = [], by = new Map(rig.bones.map(b => [b.name, b]));
  const springs = new Set(((rig as unknown as { springs?: Array<{ bones: string[] }> }).springs ?? []).flatMap(s => s.bones));
  for (const p of rig.parts as Array<RigPart & { follows?: string[] }>) {
    const share = new Map<string, number>(), told = new Set(p.follows ?? []);
    for (const w of p.weights) for (let k = 0; k < w.length; k += 2) { const b = rig.bones[w[k]]?.name; if (b && w[k + 1] > 0) share.set(b, (share.get(b) ?? 0) + 1); }
    // 주로 붙는 뼈에서 위아래로 이어지는 한 줄만 남긴다.
    const ok = new Set<string>(); let q: string | null | undefined = p.bone;
    const uses = (b: string): boolean => share.has(b) || springs.has(b) || told.has(b);
    ok.add(p.bone);
    for (q = by.get(p.bone)?.parent; q && uses(q); q = by.get(q)?.parent) ok.add(q);
    for (let cur: string | null = p.bone; cur;) {
      const kids: string[] = rig.bones.filter(b => b.parent === cur && uses(b.name)).map(b => b.name).sort((a, b) => (share.get(b) ?? 0) - (share.get(a) ?? 0));
      const next: string | undefined = kids.find(k => !told.has(k) && !springs.has(k)) ?? kids[0];
      if (!next || ok.has(next)) break; ok.add(next); cur = next;
    }
    const bad = [...share.keys()].filter(b => !ok.has(b) && !told.has(b) && !springs.has(b));
    if (bad.length) out.push({ part: p.name, bones: bad, count: bad.reduce((s, b) => s + (share.get(b) ?? 0), 0) });
  }
  return out;
}

/** 리그 자료 검사 네 줄 (마1, 마2, 라7, 라8). */
export function integrityLines(rig: Rig, images?: Set<string>): CheckLine[] {
  const data = dataFaults(rig, images), tree = structureFaults(Array.isArray(rig.bones) ? rig.bones : []);
  const lines = [
    checkLine({ id: '마1', label: '뼈 구조', grade: 'error', pass: !tree.length, value: tree.length, limits: DATA_LIMITS.structure, code: 'BONE_TREE', text: tree.length ? few(tree) : `뼈 ${rig.bones?.length ?? 0}개가 뿌리 하나로 이어져 있어요` }),
    checkLine({ id: '마2', label: '숫자와 이름', grade: 'error', pass: !data.length, value: data.length, limits: DATA_LIMITS.numbers, code: 'RIG_DATA', text: data.length ? few(data) : `파츠 ${rig.parts?.length ?? 0}개의 숫자와 이름이 온전해요` }),
  ];
  // 숫자가 깨져 있으면 웨이트는 잴 수 없다. 합격으로 치지 않는다.
  // 뼈가 돌고 돌면 사슬을 따라갈 수도 없다.
  const broken = tree.length ? '뼈 구조가 깨져 있어 재지 못했어요' : data.some(d => /숫자가 아닌|점 개수|없는 점|파츠가 없음|뼈가 없음/.test(d)) ? '숫자가 깨져 있어 재지 못했어요' : undefined;
  const w = broken ? [] : weightFaults(rig), c = broken ? [] : chainFaults(rig);
  lines.push(
    checkLine({ id: '라7', label: '웨이트', grade: 'error', pass: !broken && !w.length, unjudged: broken, value: w.length, limits: DATA_LIMITS.weightSum, code: 'WEIGHT_BROKEN', text: broken ?? (w.length ? few(w) : '음수 없음, 합 1, 같은 뼈 두 번 없음') }),
    checkLine({ id: '라8', label: '따르는 뼈', grade: 'error', pass: !broken && !c.length, unjudged: broken, value: c.reduce((s, q) => s + q.count, 0), limits: DATA_LIMITS.chain, code: 'WRONG_BONE', text: broken ?? (c.length ? few(c.map(q => `${q.part}의 점 ${q.count}개가 사슬 밖의 ${q.bones.join(', ')}을 따름`)) : '파츠마다 자기 사슬의 뼈만 따라요') }),
  );
  return lines;
}
