// 아주 작은 TFLite 실행기. 의존성 없이 .tflite 파일을 읽어 float 연산으로 돌린다.
// MediaPipe 손 랜드마크 모델에 쓰인 연산만 지원한다:
// CONV_2D, DEPTHWISE_CONV_2D, ADD, MEAN, FULLY_CONNECTED, LOGISTIC, MAX_POOL_2D, DEQUANTIZE(float16 가중치).
// 텐서는 NHWC, 배치 1.

const OP = { ADD: 0, CONV_2D: 3, DEPTHWISE_CONV_2D: 4, DEQUANTIZE: 6, FULLY_CONNECTED: 9, LOGISTIC: 14, MAX_POOL_2D: 17, MEAN: 40 } as const;
const OP_NAME: Record<number, string> = Object.fromEntries(Object.entries(OP).map(([k, v]) => [v, k]));
const T_FLOAT32 = 0, T_FLOAT16 = 1, T_INT32 = 2;

/** FlatBuffers를 읽는 데 필요한 만큼만. */
class Fb {
  constructor(readonly b: Buffer) {}
  u8(p: number): number { return this.b.readUInt8(p); }
  i8(p: number): number { return this.b.readInt8(p); }
  u16(p: number): number { return this.b.readUInt16LE(p); }
  i32(p: number): number { return this.b.readInt32LE(p); }
  u32(p: number): number { return this.b.readUInt32LE(p); }
  /** 표 t의 slot번째 필드 위치. 없으면 0. */
  field(t: number, slot: number): number {
    const vt = t - this.i32(t), off = 4 + slot * 2;
    if (off >= this.u16(vt)) return 0;
    const f = this.u16(vt + off);
    return f ? t + f : 0;
  }
  /** 필드 위치 p에 적힌 오프셋을 따라간 곳. */
  ref(p: number): number { return p + this.u32(p); }
  vec(p: number): { start: number; len: number } { const v = this.ref(p); return { start: v + 4, len: this.u32(v) }; }
  tables(p: number): number[] { if (!p) return []; const v = this.vec(p); return Array.from({ length: v.len }, (_, i) => this.ref(v.start + i * 4)); }
  ints(p: number): number[] { if (!p) return []; const v = this.vec(p); return Array.from({ length: v.len }, (_, i) => this.i32(v.start + i * 4)); }
  str(p: number): string { if (!p) return ''; const v = this.vec(p); return this.b.toString('utf8', v.start, v.start + v.len); }
  byte(t: number, slot: number, dflt = 0): number { const f = this.field(t, slot); return f ? this.i8(f) : dflt; }
  int(t: number, slot: number, dflt = 0): number { const f = this.field(t, slot); return f ? this.i32(f) : dflt; }
}

function halfToFloat(h: number): number {
  const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
  if (e === 0) return s * f * 2 ** -24;
  if (e === 31) return f ? NaN : s * Infinity;
  return s * (1 + f / 1024) * 2 ** (e - 15);
}

interface TensorInfo { shape: number[]; type: number; buffer: number; name: string }
interface OpInfo { code: number; inputs: number[]; outputs: number[]; opt: number }

type Act = 0 | 1 | 3;
function activate(a: Float32Array, act: number): void {
  if (act === 0) return;
  if (act === 1) { for (let i = 0; i < a.length; i++) if (a[i] < 0) a[i] = 0; return; }
  if (act === 3) { for (let i = 0; i < a.length; i++) { const v = a[i]; a[i] = v < 0 ? 0 : v > 6 ? 6 : v; } return; }
  throw new Error(`지원하지 않는 활성 함수 ${act}`);
}

/**
 * 1×1 합성곱: 픽셀마다 입력 C채널에 가중치를 곱해 더해 O채널을 낸다. 모델 곱셈의 대부분이 여기라 두 픽셀의 출력 네 채널(여덟 값)을 한 번에 더한다
 * (가중치를 한 번 읽어 두 번, 입력 값을 한 번 읽어 네 번 쓴다). 값마다 더하는 순서는 하나씩 할 때와 같아서 결과가 비트까지 같다.
 */
export function conv1x1(x: Float32Array, w: Float32Array, bias: Float32Array | null, pixels: number, C: number, O: number, out: Float32Array): void {
  let p = 0;
  for (; p + 1 < pixels; p += 2) {
    const xi = p * C, xj = xi + C, oi = p * O, oj = oi + O;
    let k = 0;
    for (; k + 3 < O; k += 4) {
      const w0 = k * C, w1 = w0 + C, w2 = w1 + C, w3 = w2 + C;
      let a = bias ? bias[k] : 0, b = bias ? bias[k + 1] : 0, d = bias ? bias[k + 2] : 0, e = bias ? bias[k + 3] : 0, f = a, g = b, h = d, i = e;
      for (let c = 0; c < C; c++) {
        const u = x[xi + c], v = x[xj + c], q = w[w0 + c], r = w[w1 + c], s = w[w2 + c], t = w[w3 + c];
        a += u * q; b += u * r; d += u * s; e += u * t; f += v * q; g += v * r; h += v * s; i += v * t;
      }
      out[oi + k] = a; out[oi + k + 1] = b; out[oi + k + 2] = d; out[oi + k + 3] = e;
      out[oj + k] = f; out[oj + k + 1] = g; out[oj + k + 2] = h; out[oj + k + 3] = i;
    }
    // 네 채널이 안 남으면 하나씩.
    for (; k < O; k++) {
      let s = bias ? bias[k] : 0, t = s; const wi = k * C;
      for (let c = 0; c < C; c++) { s += x[xi + c] * w[wi + c]; t += x[xj + c] * w[wi + c]; }
      out[oi + k] = s; out[oj + k] = t;
    }
  }
  // 픽셀 수가 홀수면 마지막 하나.
  if (p < pixels) for (let k = 0; k < O; k++) {
    let s = bias ? bias[k] : 0; const wi = k * C, xi = p * C;
    for (let c = 0; c < C; c++) s += x[xi + c] * w[wi + c];
    out[p * O + k] = s;
  }
}

const padBefore = (inSize: number, outSize: number, k: number, stride: number, same: boolean): number =>
  same ? Math.max(0, (outSize - 1) * stride + k - inSize) >> 1 : 0;

export class TfliteModel {
  private fb: Fb;
  private tensors: TensorInfo[] = [];
  private ops: OpInfo[] = [];
  private buffers: Array<Buffer | null> = [];
  private consts = new Map<number, Float32Array | Int32Array>();
  readonly inputs: number[];
  readonly outputs: number[];

  constructor(buf: Buffer) {
    const fb = this.fb = new Fb(buf);
    if (buf.toString('latin1', 4, 8) !== 'TFL3') throw new Error('TFLite 파일이 아니에요');
    const root = fb.u32(0);
    const codes = fb.tables(fb.field(root, 1)).map(t => Math.max(fb.byte(t, 0), fb.int(t, 3)));
    this.buffers = fb.tables(fb.field(root, 4)).map(t => { const f = fb.field(t, 0); if (!f) return null; const v = fb.vec(f); return v.len ? buf.subarray(v.start, v.start + v.len) : null; });
    const sg = fb.tables(fb.field(root, 2))[0];
    this.tensors = fb.tables(fb.field(sg, 0)).map(t => ({ shape: fb.ints(fb.field(t, 0)), type: fb.byte(t, 1), buffer: fb.field(t, 2) ? fb.u32(fb.field(t, 2)) : 0, name: fb.str(fb.field(t, 3)) }));
    this.inputs = fb.ints(fb.field(sg, 1));
    this.outputs = fb.ints(fb.field(sg, 2));
    this.ops = fb.tables(fb.field(sg, 3)).map(t => {
      const idx = fb.field(t, 0) ? fb.u32(fb.field(t, 0)) : 0, o = fb.field(t, 4);
      return { code: codes[idx], inputs: fb.ints(fb.field(t, 1)), outputs: fb.ints(fb.field(t, 2)), opt: o ? fb.ref(o) : 0 };
    });
    for (const op of this.ops) if (!(op.code in OP_NAME)) throw new Error(`지원하지 않는 연산 ${op.code}`);
  }

  get inputShape(): number[] { return this.tensors[this.inputs[0]].shape; }
  shapeOf(i: number): number[] { return this.tensors[i].shape; }
  /** 연산 종류별 개수 (점검용). */
  opCounts(): Record<string, number> { const c: Record<string, number> = {}; for (const o of this.ops) c[OP_NAME[o.code]] = (c[OP_NAME[o.code]] ?? 0) + 1; return c; }

  private constant(i: number): Float32Array | Int32Array | null {
    const hit = this.consts.get(i);
    if (hit) return hit;
    const t = this.tensors[i], b = this.buffers[t.buffer];
    if (!b) return null;
    let out: Float32Array | Int32Array;
    if (t.type === T_FLOAT32) { out = new Float32Array(b.length / 4); for (let k = 0; k < out.length; k++) out[k] = b.readFloatLE(k * 4); }
    else if (t.type === T_FLOAT16) { out = new Float32Array(b.length / 2); for (let k = 0; k < out.length; k++) out[k] = halfToFloat(b.readUInt16LE(k * 2)); }
    else if (t.type === T_INT32) { out = new Int32Array(b.length / 4); for (let k = 0; k < out.length; k++) out[k] = b.readInt32LE(k * 4); }
    else throw new Error(`지원하지 않는 텐서 자료형 ${t.type} (${t.name})`);
    this.consts.set(i, out);
    return out;
  }

  /** 입력(NHWC float32)을 넣고 출력 텐서들을 돌려준다. */
  run(input: Float32Array): Float32Array[] {
    const fb = this.fb, T = this.tensors;
    const vals = new Map<number, Float32Array | Int32Array>();
    vals.set(this.inputs[0], input);
    const get = (i: number): Float32Array | Int32Array => {
      const v = vals.get(i) ?? this.constant(i);
      if (!v) throw new Error(`텐서 ${i} (${T[i].name}) 값이 없어요`);
      return v;
    };
    const f32 = (i: number): Float32Array => get(i) as Float32Array;
    for (const op of this.ops) {
      const o = op.outputs[0], os = T[o].shape;
      switch (op.code) {
        case OP.DEQUANTIZE: vals.set(o, f32(op.inputs[0])); break;
        case OP.CONV_2D: {
          const x = f32(op.inputs[0]), w = f32(op.inputs[1]), bias = op.inputs[2] >= 0 ? f32(op.inputs[2]) : null;
          const [, H, W, C] = T[op.inputs[0]].shape, [O, KH, KW] = T[op.inputs[1]].shape, [, OH, OW] = os;
          const same = fb.byte(op.opt, 0) === 0, sw = fb.int(op.opt, 1, 1), sh = fb.int(op.opt, 2, 1), act = fb.byte(op.opt, 3);
          const out = new Float32Array(OH * OW * O);
          if (KH === 1 && KW === 1 && sw === 1 && sh === 1) {
            conv1x1(x, w, bias, H * W, C, O, out);
          } else {
            const pt = padBefore(H, OH, KH, sh, same), pl = padBefore(W, OW, KW, sw, same);
            for (let oy = 0; oy < OH; oy++) for (let ox = 0; ox < OW; ox++) {
              const oi = (oy * OW + ox) * O;
              for (let k = 0; k < O; k++) {
                let s = bias ? bias[k] : 0;
                for (let ky = 0; ky < KH; ky++) {
                  const iy = oy * sh - pt + ky; if (iy < 0 || iy >= H) continue;
                  for (let kx = 0; kx < KW; kx++) {
                    const ix = ox * sw - pl + kx; if (ix < 0 || ix >= W) continue;
                    const xi = (iy * W + ix) * C, wi = ((k * KH + ky) * KW + kx) * C;
                    for (let c = 0; c < C; c++) s += x[xi + c] * w[wi + c];
                  }
                }
                out[oi + k] = s;
              }
            }
          }
          activate(out, act); vals.set(o, out); break;
        }
        case OP.DEPTHWISE_CONV_2D: {
          const x = f32(op.inputs[0]), w = f32(op.inputs[1]), bias = op.inputs[2] >= 0 ? f32(op.inputs[2]) : null;
          const [, H, W, C] = T[op.inputs[0]].shape, [, KH, KW, OC] = T[op.inputs[1]].shape, [, OH, OW] = os;
          if (OC !== C) throw new Error('depth_multiplier가 1이 아닌 깊이별 합성곱은 지원하지 않아요');
          const same = fb.byte(op.opt, 0) === 0, sw = fb.int(op.opt, 1, 1), sh = fb.int(op.opt, 2, 1), act = fb.byte(op.opt, 4);
          const pt = padBefore(H, OH, KH, sh, same), pl = padBefore(W, OW, KW, sw, same);
          const out = new Float32Array(OH * OW * C);
          if (bias) for (let p = 0, n = OH * OW; p < n; p++) out.set(bias, p * C);
          for (let oy = 0; oy < OH; oy++) for (let ky = 0; ky < KH; ky++) {
            const iy = oy * sh - pt + ky; if (iy < 0 || iy >= H) continue;
            for (let ox = 0; ox < OW; ox++) {
              const oi = (oy * OW + ox) * C;
              for (let kx = 0; kx < KW; kx++) {
                const ix = ox * sw - pl + kx; if (ix < 0 || ix >= W) continue;
                const xi = (iy * W + ix) * C, wi = (ky * KW + kx) * C;
                for (let c = 0; c < C; c++) out[oi + c] += x[xi + c] * w[wi + c];
              }
            }
          }
          activate(out, act); vals.set(o, out); break;
        }
        case OP.MAX_POOL_2D: {
          const x = f32(op.inputs[0]);
          const [, H, W, C] = T[op.inputs[0]].shape, [, OH, OW] = os;
          const same = fb.byte(op.opt, 0) === 0, sw = fb.int(op.opt, 1, 1), sh = fb.int(op.opt, 2, 1), KW = fb.int(op.opt, 3, 1), KH = fb.int(op.opt, 4, 1), act = fb.byte(op.opt, 5);
          const pt = padBefore(H, OH, KH, sh, same), pl = padBefore(W, OW, KW, sw, same);
          const out = new Float32Array(OH * OW * C).fill(-Infinity);
          for (let oy = 0; oy < OH; oy++) for (let ox = 0; ox < OW; ox++) {
            const oi = (oy * OW + ox) * C;
            for (let ky = 0; ky < KH; ky++) {
              const iy = oy * sh - pt + ky; if (iy < 0 || iy >= H) continue;
              for (let kx = 0; kx < KW; kx++) {
                const ix = ox * sw - pl + kx; if (ix < 0 || ix >= W) continue;
                const xi = (iy * W + ix) * C;
                for (let c = 0; c < C; c++) if (x[xi + c] > out[oi + c]) out[oi + c] = x[xi + c];
              }
            }
          }
          activate(out, act); vals.set(o, out); break;
        }
        case OP.ADD: {
          const a = f32(op.inputs[0]), b = f32(op.inputs[1]);
          if (a.length !== b.length) throw new Error('크기가 다른 텐서의 덧셈은 지원하지 않아요');
          const out = new Float32Array(a.length);
          for (let i = 0; i < a.length; i++) out[i] = a[i] + b[i];
          activate(out, fb.byte(op.opt, 0)); vals.set(o, out); break;
        }
        case OP.MEAN: {
          const x = f32(op.inputs[0]);
          const [, H, W, C] = T[op.inputs[0]].shape, axes = Array.from(get(op.inputs[1]));
          if (axes.length !== 2 || !axes.includes(1) || !axes.includes(2)) throw new Error('높이와 너비에 대한 평균만 지원해요');
          const out = new Float32Array(C), n = H * W;
          for (let p = 0; p < n; p++) for (let c = 0; c < C; c++) out[c] += x[p * C + c];
          for (let c = 0; c < C; c++) out[c] /= n;
          vals.set(o, out); break;
        }
        case OP.FULLY_CONNECTED: {
          const x = f32(op.inputs[0]), w = f32(op.inputs[1]), bias = op.inputs.length > 2 && op.inputs[2] >= 0 ? f32(op.inputs[2]) : null;
          const [O, I] = T[op.inputs[1]].shape;
          if (x.length !== I) throw new Error('완전 연결층의 입력 크기가 맞지 않아요');
          const out = new Float32Array(O);
          for (let k = 0; k < O; k++) { let s = bias ? bias[k] : 0; const wi = k * I; for (let i = 0; i < I; i++) s += x[i] * w[wi + i]; out[k] = s; }
          activate(out, fb.byte(op.opt, 0)); vals.set(o, out); break;
        }
        case OP.LOGISTIC: {
          const x = f32(op.inputs[0]), out = new Float32Array(x.length);
          for (let i = 0; i < x.length; i++) out[i] = 1 / (1 + Math.exp(-x[i]));
          vals.set(o, out); break;
        }
        default: throw new Error(`지원하지 않는 연산 ${op.code}`);
      }
    }
    return this.outputs.map(i => f32(i));
  }
}

export type { Act };
