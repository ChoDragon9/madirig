// glTF와 GLB에 든 동작을 읽는다. 외부 라이브러리 없이. 그림과 메시는 보지 않고 뼈의 움직임만 읽는다. 파일 입출력 없음.
import { SkeletonClip, Vec3 } from './skeleton.js';

interface Node { name?: string; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] }
interface Gltf {
  nodes?: Node[]; animations?: Array<{ name?: string; channels: Array<{ sampler: number; target: { node?: number; path: string } }>; samplers: Array<{ input: number; output: number; interpolation?: string }> }>;
  accessors?: Array<{ bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean; sparse?: unknown }>;
  bufferViews?: Array<{ buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; extensions?: Record<string, unknown> }>;
  buffers?: Array<{ uri?: string; byteLength: number }>; skins?: Array<{ joints: number[] }>;
}
interface Track { t: Float64Array; v: Float64Array; n: number; mode: string }

/** 파일을 자료와 덩어리로 나눈다. 밖에 있는 덩어리는 external로 읽는다. */
export function openGltf(bytes: Uint8Array, external: (uri: string) => Uint8Array): { json: Gltf; buffers: Uint8Array[] } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let json: Gltf, bin: Uint8Array | null = null;
  if (bytes.length > 20 && dv.getUint32(0, true) === 0x46546c67) {
    if (dv.getUint32(4, true) !== 2) throw new Error(`glTF 2만 읽어요 (이 파일은 버전 ${dv.getUint32(4, true)}).`);
    let at = 12; const text: string[] = [];
    while (at + 8 <= bytes.length) { const n = dv.getUint32(at, true), kind = dv.getUint32(at + 4, true), body = bytes.subarray(at + 8, at + 8 + n); if (kind === 0x4e4f534a) text.push(new TextDecoder().decode(body)); else if (kind === 0x004e4942) bin = body; at += 8 + n; }
    json = JSON.parse(text[0] ?? '{}') as Gltf;
  } else { try { json = JSON.parse(new TextDecoder().decode(bytes)) as Gltf; } catch { throw new Error('glTF 파일이 아니에요.'); } }
  const buffers = (json.buffers ?? []).map(b => {
    if (!b.uri) { if (!bin) throw new Error('GLB의 자료 덩어리가 없어요.'); return bin; }
    const d = /^data:[^,]*;base64,/.exec(b.uri); return d ? Uint8Array.from(atob(b.uri.slice(d[0].length)), c => c.charCodeAt(0)) : external(decodeURIComponent(b.uri));
  });
  return { json, buffers };
}

const SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }, WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export function parseGltf(bytes: Uint8Array, external: (uri: string) => Uint8Array = u => { throw new Error(`옆에 있어야 할 파일이 없어요: ${u}`); }): SkeletonClip[] {
  const { json: j, buffers } = openGltf(bytes, external), nodes = j.nodes ?? [];
  if (!j.animations?.length) throw new Error('이 glTF에는 동작이 없어요.');
  const read = (i: number): { v: Float64Array; n: number } => {
    const a = j.accessors![i], n = WIDTH[a.type], view = j.bufferViews![a.bufferView ?? -1];
    if (!view) throw new Error('자료가 비어 있는 glTF는 읽지 못해요.');
    if (view.extensions && Object.keys(view.extensions).length) throw new Error(`압축된 glTF는 아직 읽지 못해요 (${Object.keys(view.extensions).join(', ')}). 압축을 풀어서 내보낸 파일을 주세요.`);
    if (a.sparse) throw new Error('sparse 자료를 쓰는 glTF는 읽지 못해요.');
    const buf = buffers[view.buffer], dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), size = SIZE[a.componentType], stride = view.byteStride ?? size * n, start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0), v = new Float64Array(a.count * n);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
      const p = start + k * stride + c * size;
      v[k * n + c] = a.componentType === 5126 ? dv.getFloat32(p, true) : a.componentType === 5122 ? Math.max(-1, dv.getInt16(p, true) / 32767) : a.componentType === 5123 ? dv.getUint16(p, true) / 65535 : a.componentType === 5120 ? Math.max(-1, dv.getInt8(p) / 127) : a.componentType === 5121 ? dv.getUint8(p) / 255 : dv.getUint32(p, true);
    }
    return { v, n };
  };
  const parent = new Int32Array(nodes.length).fill(-1); nodes.forEach((x, i) => (x.children ?? []).forEach(c => { parent[c] = i; }));
  const order: number[] = [], seen = new Set<number>(), visit = (i: number): void => { if (seen.has(i)) return; if (parent[i] >= 0) visit(parent[i]); seen.add(i); order.push(i); }; nodes.forEach((_, i) => visit(i));
  // 뼈대에 든 마디와 그 조상만 쓴다. 뼈대가 없으면 모두.
  const slot = new Map(order.map((n, i) => [n, i]));

  return j.animations.map((an, k) => {
    const tracks = new Map<number, Record<string, Track>>(); let dur = 0;
    for (const c of an.channels) {
      if (c.target.node === undefined || !['translation', 'rotation', 'scale'].includes(c.target.path)) continue;
      const s = an.samplers[c.sampler], t = read(s.input).v, o = read(s.output); dur = Math.max(dur, t[t.length - 1]);
      let r = tracks.get(c.target.node); if (!r) tracks.set(c.target.node, r = {}); r[c.target.path] = { t, v: o.v, n: o.n, mode: s.interpolation ?? 'LINEAR' };
    }
    const sample = (q: Track, time: number): number[] => {
      const { t, v, n } = q, cubic = q.mode === 'CUBICSPLINE', at = (i: number, part = 1): number[] => { const b = cubic ? (i * 3 + part) * n : i * n; return Array.from(v.subarray(b, b + n)); };
      let a = 0; while (a < t.length - 1 && t[a + 1] <= time) a++; const b = Math.min(a + 1, t.length - 1), d = t[b] - t[a], u = d > 0 ? Math.max(0, Math.min(1, (time - t[a]) / d)) : 0;
      let out: number[]; const x = at(a), y = at(b);
      if (q.mode === 'STEP' || !d) return x;
      if (cubic) { const mo = at(a, 2), mi = at(b, 0), u2 = u * u, u3 = u2 * u; out = x.map((p, i) => (2 * u3 - 3 * u2 + 1) * p + (u3 - 2 * u2 + u) * d * mo[i] + (-2 * u3 + 3 * u2) * y[i] + (u3 - u2) * d * mi[i]); }
      else { const f = n === 4 && x.reduce((s, p, i) => s + p * y[i], 0) < 0 ? -1 : 1; out = x.map((p, i) => p + (y[i] * f - p) * u); }
      if (n === 4) { const l = Math.hypot(...out) || 1; out = out.map(p => p / l); } return out;
    };
    /** 마디들의 세상 행렬 (3x4, 행 우선)에서 자리만. */
    const pose = (time: number | null): Vec3[] => {
      const M: number[][] = [];
      return order.map((i, s) => {
        const nd = nodes[i], tr = time === null ? undefined : tracks.get(i); let m: number[];
        if (nd.matrix && !tr) { const q = nd.matrix; m = [q[0], q[4], q[8], q[12], q[1], q[5], q[9], q[13], q[2], q[6], q[10], q[14]]; }
        else {
          const T = tr?.translation ? sample(tr.translation, time!) : nd.translation ?? [0, 0, 0], [x, y, z, w] = tr?.rotation ? sample(tr.rotation, time!) : nd.rotation ?? [0, 0, 0, 1], S = tr?.scale ? sample(tr.scale, time!) : nd.scale ?? [1, 1, 1];
          m = [(1 - 2 * (y * y + z * z)) * S[0], 2 * (x * y - z * w) * S[1], 2 * (x * z + y * w) * S[2], T[0], 2 * (x * y + z * w) * S[0], (1 - 2 * (x * x + z * z)) * S[1], 2 * (y * z - x * w) * S[2], T[1], 2 * (x * z - y * w) * S[0], 2 * (y * z + x * w) * S[1], (1 - 2 * (x * x + y * y)) * S[2], T[2]];
        }
        if (parent[i] >= 0) { const p = M[slot.get(parent[i])!], o = new Array(12) as number[]; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o[r * 4 + c] = p[r * 4] * m[c] + p[r * 4 + 1] * m[4 + c] + p[r * 4 + 2] * m[8 + c] + (c === 3 ? p[r * 4 + 3] : 0); m = o; }
        M[s] = m; return [m[3], m[7], m[11]] as Vec3;
      });
    };
    return { name: an.name ?? `clip_${k + 1}`, joints: order.map(i => ({ name: nodes[i].name ?? `node_${i}`, parent: parent[i] >= 0 ? slot.get(parent[i])! : -1 })), duration: dur, fps: 30, rest: pose(null), at: pose };
  });
}
