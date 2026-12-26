// C++로 쓴 무거운 계산(native/)을 부른다. 빌드한 WebAssembly가 wasm.ts에 글자로 들어 있어서, 쓰는 쪽에는 컴파일러가 필요 없고 운영체제마다 따로 빌드하지 않는다.
// 계산을 고치려면 native/의 C++를 고치고 node native/build.mjs를 돌린다.
import { WASM } from './wasm.js';

type Fn = (...a: number[]) => number;
type Name = 'alloc' | 'mark' | 'release' | 'match_level' | 'match_samples' | 'match_search' | 'hole_setup' | 'hole_angle' | 'rigid_scan' | 'overlap_setup' | 'overlap_count'
  | 'conv_weights' | 'conv' | 'depthwise' | 'max_pool' | 'add' | 'mean' | 'dense' | 'logistic' | 'activate';
export type Numbers = Uint8Array | Uint8ClampedArray | Int32Array | Float32Array | Float64Array;

let compiled: WebAssembly.Module | null = null;

/** 메모리를 하나씩 가진 계산기. 안에 넣은 것은 release하기 전까지 남는다. */
export class Kernel {
  readonly call: Record<Name, Fn>;
  private memory: WebAssembly.Memory;
  private floor: number;
  private owner: object | null = null;
  constructor() {
    compiled ??= new WebAssembly.Module(Buffer.from(WASM, 'base64'));
    const { memory, ...call } = new WebAssembly.Instance(compiled, { math: { cos: Math.cos, sin: Math.sin, log: Math.log, exp: Math.exp } }).exports;
    this.memory = memory as WebAssembly.Memory; this.call = call as Record<Name, Fn>; this.floor = this.call.mark();
  }
  /** 배열을 넣고 그 자리를 돌려준다. */
  put(a: Numbers): number {
    const at = this.call.alloc(a.byteLength) >>> 0;
    new Uint8Array(this.memory.buffer, at, a.byteLength).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    return at;
  }
  /** n개의 double이 들어갈 자리. */
  room(n: number): number { return this.call.alloc(n * 8) >>> 0; }
  write(at: number, v: ArrayLike<number>): void { new Float64Array(this.memory.buffer, at, v.length).set(v); }
  /** 자리에 적힌 것을 복사해 온다. */
  doubles(at: number, n: number): Float64Array { return new Float64Array(this.memory.buffer, at, n).slice(); }
  floats(at: number, n: number): Float32Array { return new Float32Array(this.memory.buffer, at, n).slice(); }
  /**
   * 메모리를 owner의 것으로 만든다. 그사이 다른 것이 쓰지 않았으면 넣어 둔 것이 남아 있어서 그대로 쓰고, 아니면 비우고 setup으로 다시 넣는다.
   * 같은 것을 여러 번 재는 계산(각도마다 재는 구멍)이 그림을 부를 때마다 넣지 않게 한다.
   */
  own(owner: object, setup: () => void): void {
    if (this.owner === owner) return;
    this.owner = null; this.call.release(this.floor);
    setup(); this.owner = owner;
  }
}

let shared: Kernel | null = null;
/** 넣고 재고 버리는 계산이 같이 쓰는 계산기. 처음 쓸 때 만든다. */
export const scratch = (): Kernel => (shared ??= new Kernel());
