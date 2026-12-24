// BVH(동작 녹화 파일)를 읽는다. 외부 라이브러리 없이. 파일 입출력 없음.
import { SkeletonClip, Vec3 } from './skeleton.js';

interface Joint { name: string; parent: number; off: Vec3; ch: string[] }
type M3 = number[];
const D = Math.PI / 180;
const mul = (a: M3, b: M3): M3 => { const o = new Array(9) as number[]; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; };
const turn = (axis: string, deg: number): M3 => { const c = Math.cos(deg * D), s = Math.sin(deg * D); return axis === 'X' ? [1, 0, 0, 0, c, -s, 0, s, c] : axis === 'Y' ? [c, 0, s, 0, 1, 0, -s, 0, c] : [c, -s, 0, s, c, 0, 0, 0, 1]; };

export function parseBvh(text: string, name: string): SkeletonClip {
  const t = text.split(/\s+/).filter(Boolean); let i = 0;
  const joints: Joint[] = [], stack: number[] = []; let cur = -1;
  const need = (what: string): number => { const v = Number(t[i]); if (!Number.isFinite(v)) throw new Error(`BVH를 읽지 못했어요: ${what} 자리에 숫자가 없어요 (${t[i] ?? '파일 끝'}).`); i++; return v; };
  if (t[0]?.toUpperCase() !== 'HIERARCHY') throw new Error('BVH 파일이 아니에요. HIERARCHY로 시작해야 해요.');
  for (i = 1; i < t.length && t[i].toUpperCase() !== 'MOTION';) {
    const k = t[i++].toUpperCase();
    if (k === 'ROOT' || k === 'JOINT') {
      // 이름에 빈칸이 든 파일도 있어 여는 괄호까지를 이름으로 읽는다.
      const nm: string[] = []; while (i < t.length && t[i] !== '{') nm.push(t[i++]);
      joints.push({ name: nm.join(' '), parent: stack.length ? stack[stack.length - 1] : -1, off: [0, 0, 0], ch: [] }); cur = joints.length - 1;
    } else if (k === 'END') { i++; joints.push({ name: `${joints[cur]?.name ?? ''}_end`, parent: cur, off: [0, 0, 0], ch: [] }); cur = joints.length - 1; }
    else if (k === '{') stack.push(cur); else if (k === '}') { stack.pop(); cur = stack.length ? stack[stack.length - 1] : -1; }
    else if (k === 'OFFSET') joints[cur].off = [need('OFFSET'), need('OFFSET'), need('OFFSET')];
    else if (k === 'CHANNELS') { const n = need('CHANNELS'); joints[cur].ch = t.slice(i, i + n); i += n; }
    else throw new Error(`BVH에서 모르는 낱말이에요: ${t[i - 1]}`);
  }
  if (!joints.length || t[i]?.toUpperCase() !== 'MOTION') throw new Error('BVH에 뼈대나 MOTION 부분이 없어요.');
  i++; if (!/^frames:?$/i.test(t[i])) throw new Error('BVH의 장수(Frames)를 찾지 못했어요.'); i++; const frames = need('Frames');
  if (!/^frame$/i.test(t[i])) throw new Error('BVH의 장 사이 시간(Frame Time)을 찾지 못했어요.'); i += 2; const dt = need('Frame Time');
  const width = joints.reduce((s, j) => s + j.ch.length, 0), values = new Float64Array(frames * width);
  if (t.length - i < values.length) throw new Error(`BVH의 값이 모자라요 (${values.length}개여야 하는데 ${t.length - i}개).`);
  for (let k = 0; k < values.length; k++) { const v = Number(t[i + k]); if (!Number.isFinite(v)) throw new Error('BVH의 값에 숫자가 아닌 것이 있어요.'); values[k] = v; }
  if (!(frames > 1 && dt > 0)) throw new Error('BVH에 움직임이 없어요.');

  const pose = (get: ((k: number) => number) | null): Vec3[] => {
    const pos: Vec3[] = [], rot: M3[] = []; let k = 0;
    for (const j of joints) {
      let r: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]; const p: Vec3 = [...j.off];
      for (const c of j.ch) { const v = get ? get(k) : 0; k++; const a = c[0].toUpperCase(); if (/position$/i.test(c)) p['XYZ'.indexOf(a)] += v; else r = mul(r, turn(a, v)); }
      if (j.parent < 0) { pos.push(p); rot.push(r); continue; }
      const m = rot[j.parent], q = pos[j.parent];
      pos.push([q[0] + m[0] * p[0] + m[1] * p[1] + m[2] * p[2], q[1] + m[3] * p[0] + m[4] * p[1] + m[5] * p[2], q[2] + m[6] * p[0] + m[7] * p[1] + m[8] * p[2]]); rot.push(mul(m, r));
    }
    return pos;
  };
  const isPos = joints.flatMap(j => j.ch.map(c => /position$/i.test(c)));
  return {
    name, joints: joints.map(j => ({ name: j.name, parent: j.parent })), duration: (frames - 1) * dt, fps: 1 / dt, rest: pose(null),
    at: time => {
      const g = Math.max(0, Math.min(frames - 1, time / dt)), a = Math.floor(g), b = Math.min(frames - 1, a + 1), u = g - a;
      return pose(k => { const x = values[a * width + k], y = values[b * width + k]; if (isPos[k]) return x + (y - x) * u; let d = (y - x) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return x + d * u; });
    },
  };
}
