// 아주 작은 TFLite 실행기. 의존성 없이 .tflite 파일을 읽어 float 연산으로 돌린다.
// MediaPipe 손 랜드마크 모델에 쓰인 연산만 지원한다:
// CONV_2D, DEPTHWISE_CONV_2D, ADD, MEAN, FULLY_CONNECTED, LOGISTIC, MAX_POOL_2D, DEQUANTIZE(float16 가중치).
// 텐서는 NHWC, 배치 1.

import { createHash } from 'node:crypto';
import { Kernel } from '../native/kernel.js';

const OP = { ADD: 0, CONV_2D: 3, DEPTHWISE_CONV_2D: 4, DEQUANTIZE: 6, FULLY_CONNECTED: 9, LOGISTIC: 14, MAX_POOL_2D: 17, MEAN: 40 } as const;
const OP_NAME: Record<number, string> = Object.fromEntries(Object.entries(OP).map(([k, v]) => [v, k]));
/** 기억해 두는 입력의 수. 출력은 값 65개쯤이라 메모리는 거의 쓰지 않는다 (임시 값, 판정과 상관없다). */
const MEMO_MAX = 20000;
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

/** 텐서 하나가 계산기의 메모리에서 차지하는 자리와 값의 수. */
interface Slot { at: number; n: number }

/**
 * 1×1 합성곱: 픽셀마다 입력 C채널에 가중치를 곱해 더해 O채널을 낸다. 모델 곱셈의 대부분이 여기다.
 * 모델이 쓰는 C++ 합성곱(native/hand.cpp)을 커널 1칸으로 부른다.
 */
export function conv1x1(x: Float32Array, w: Float32Array, bias: Float32Array | null, pixels: number, C: number, O: number): Float32Array {
  const k = new Kernel(), turned = k.put(new Float32Array(w.length)), out = k.put(new Float32Array(pixels * O));
  k.call.conv_weights(k.put(w), turned, O, C);
  k.call.conv(k.put(Int32Array.of(1, pixels, C, 1, pixels, O, 1, 1, 1, 1, 0, 0)), k.put(x), turned, bias ? k.put(bias) : 0, out);
  return k.floats(out, pixels * O);
}

const padBefore = (inSize: number, outSize: number, k: number, stride: number, same: boolean): number =>
  same ? Math.max(0, (outSize - 1) * stride + k - inSize) >> 1 : 0;

export class TfliteModel {
  private fb: Fb;
  private tensors: TensorInfo[] = [];
  private ops: OpInfo[] = [];
  private buffers: Array<Buffer | null> = [];
  /** 모델마다 제 계산기를 가진다. 가중치는 처음 돌릴 때 한 번 넣고 남겨 둔다. */
  private kernel = new Kernel('--no-vision으로 손 인식 모델을 끄고, 손의 좌우를 --human-hand로 직접 확인해 주세요.');
  /** 가중치를 끝까지 넣은 계산기의 epoch. 넣다가 멈췄거나 계산기가 새로 시작했으면 다르다. */
  private loaded = 0;
  private consts = new Map<number, Slot>();
  /** 합성곱마다 차례를 바꾼 가중치의 자리. */
  private turned = new Map<number, number>();
  private memo = new Map<string, Float32Array[]>();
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
    const t = this.tensors[i], b = this.buffers[t.buffer];
    if (!b) return null;
    let out: Float32Array | Int32Array;
    if (t.type === T_FLOAT32) { out = new Float32Array(b.length / 4); for (let k = 0; k < out.length; k++) out[k] = b.readFloatLE(k * 4); }
    else if (t.type === T_FLOAT16) { out = new Float32Array(b.length / 2); for (let k = 0; k < out.length; k++) out[k] = halfToFloat(b.readUInt16LE(k * 2)); }
    else if (t.type === T_INT32) { out = new Int32Array(b.length / 4); for (let k = 0; k < out.length; k++) out[k] = b.readInt32LE(k * 4); }
    else throw new Error(`지원하지 않는 텐서 자료형 ${t.type} (${t.name})`);
    return out;
  }
  /** 모델에 적힌 값(가중치)을 계산기에 넣는다. 돌릴 때마다 비우는 자리보다 앞에 둔다. */
  private load(): void {
    const k = this.kernel;
    if (this.loaded === k.epoch) return;
    this.consts.clear(); this.turned.clear();
    try { this.fill(); this.loaded = k.epoch; }
    // 넣다 만 가중치로 재면 틀린 손을 맞다고 할 수 있다. 버리고, 다음에 처음부터 다시 넣는다.
    catch (e) { this.consts.clear(); this.turned.clear(); k.drop(); throw e; }
  }
  private fill(): void {
    const k = this.kernel;
    for (const op of this.ops) for (const i of op.inputs) {
      const v = i >= 0 && !this.consts.has(i) ? this.constant(i) : null;
      if (v) this.consts.set(i, { at: k.put(v), n: v.length });
    }
    for (const op of this.ops) if (op.code === OP.DEQUANTIZE && this.consts.has(op.inputs[0])) this.consts.set(op.outputs[0], this.consts.get(op.inputs[0])!);
    for (const op of this.ops) if (op.code === OP.CONV_2D) {
      const w = this.consts.get(op.inputs[1]);
      if (!w) throw new Error('가중치가 모델에 적혀 있지 않은 합성곱은 지원하지 않아요');
      const [O] = this.tensors[op.inputs[1]].shape;
      if (!this.turned.has(op.inputs[1])) { const to = k.call.alloc(w.n * 4) >>> 0; k.call.conv_weights(w.at, to, O, w.n / O); this.turned.set(op.inputs[1], to); }
    }
  }

  /**
   * 입력(NHWC float32)을 넣고 출력 텐서들을 돌려준다.
   * 같은 손 그림을 여러 번 묻는 일이 잦아서 (답을 넣어 다시 돌리기, 테스트) 한 프로세스 안에서 기억해 둔다. 결과는 입력으로만 정해진다.
   */
  run(input: Float32Array): Float32Array[] {
    const key = createHash('sha1').update(new Uint8Array(input.buffer, input.byteOffset, input.byteLength)).digest('hex');
    let known = this.memo.get(key);
    if (!known) { if (this.memo.size >= MEMO_MAX) this.memo.clear(); this.memo.set(key, known = this.infer(input)); }
    return known.map(a => a.slice());
  }

  /** 기억을 쓰지 않고 계산한다. */
  infer(input: Float32Array): Float32Array[] {
    this.load();
    const fb = this.fb, T = this.tensors, k = this.kernel, run = k.call, here = run.mark(), vals = new Map<number, Slot>();
    vals.set(this.inputs[0], { at: k.put(input), n: input.length });
    const get = (i: number): Slot => {
      const v = vals.get(i) ?? this.consts.get(i);
      if (!v) throw new Error(`텐서 ${i} (${T[i].name}) 값이 없어요`);
      return v;
    };
    const optional = (i: number | undefined): number => (i !== undefined && i >= 0 ? get(i).at : 0);
    const room = (n: number): Slot => ({ at: run.alloc(n * 4) >>> 0, n });
    /** 커널을 옮겨 가며 재는 연산의 크기 (native/hand.cpp의 Shape). */
    const shape = (op: OpInfo, KH: number, KW: number, O: number): number => {
      const [, H, W, C] = T[op.inputs[0]].shape, [, OH, OW] = T[op.outputs[0]].shape;
      const same = fb.byte(op.opt, 0) === 0, sw = fb.int(op.opt, 1, 1), sh = fb.int(op.opt, 2, 1);
      return k.put(Int32Array.of(H, W, C, OH, OW, O, KH, KW, sh, sw, padBefore(H, OH, KH, sh, same), padBefore(W, OW, KW, sw, same)));
    };
    try {
      for (const op of this.ops) {
        const o = op.outputs[0], [, OH, OW] = T[o].shape, x = get(op.inputs[0]);
        let out: Slot, act = 0;
        switch (op.code) {
          case OP.DEQUANTIZE: out = x; break;
          case OP.CONV_2D: {
            const [O, KH, KW] = T[op.inputs[1]].shape;
            out = room(OH * OW * O); act = fb.byte(op.opt, 3);
            run.conv(shape(op, KH, KW, O), x.at, this.turned.get(op.inputs[1])!, optional(op.inputs[2]), out.at); break;
          }
          case OP.DEPTHWISE_CONV_2D: {
            const C = T[op.inputs[0]].shape[3], [, KH, KW, OC] = T[op.inputs[1]].shape;
            if (OC !== C) throw new Error('depth_multiplier가 1이 아닌 깊이별 합성곱은 지원하지 않아요');
            out = room(OH * OW * C); act = fb.byte(op.opt, 4);
            run.depthwise(shape(op, KH, KW, C), x.at, get(op.inputs[1]).at, optional(op.inputs[2]), out.at); break;
          }
          case OP.MAX_POOL_2D: {
            const C = T[op.inputs[0]].shape[3];
            out = room(OH * OW * C); act = fb.byte(op.opt, 5);
            run.max_pool(shape(op, fb.int(op.opt, 4, 1), fb.int(op.opt, 3, 1), C), x.at, out.at); break;
          }
          case OP.ADD: {
            const b = get(op.inputs[1]);
            if (x.n !== b.n) throw new Error('크기가 다른 텐서의 덧셈은 지원하지 않아요');
            out = room(x.n); act = fb.byte(op.opt, 0); run.add(x.at, b.at, out.at, x.n); break;
          }
          case OP.MEAN: {
            const [, H, W, C] = T[op.inputs[0]].shape, axes = Array.from(this.constant(op.inputs[1]) ?? []);
            if (axes.length !== 2 || !axes.includes(1) || !axes.includes(2)) throw new Error('높이와 너비에 대한 평균만 지원해요');
            out = room(C); run.mean(x.at, out.at, H * W, C); break;
          }
          case OP.FULLY_CONNECTED: {
            const [O, I] = T[op.inputs[1]].shape;
            if (x.n !== I) throw new Error('완전 연결층의 입력 크기가 맞지 않아요');
            out = room(O); act = fb.byte(op.opt, 0); run.dense(x.at, get(op.inputs[1]).at, optional(op.inputs[2]), out.at, O, I); break;
          }
          case OP.LOGISTIC: out = room(x.n); run.logistic(x.at, out.at, x.n); break;
          default: throw new Error(`지원하지 않는 연산 ${op.code}`);
        }
        if (act !== 0 && act !== 1 && act !== 3) throw new Error(`지원하지 않는 활성 함수 ${act}`);
        if (act) run.activate(out.at, out.n, act);
        vals.set(o, out);
      }
      return this.outputs.map(i => { const v = get(i); return k.floats(v.at, v.n); });
    } finally { run.release(here); }
  }
}
