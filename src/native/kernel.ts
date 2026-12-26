// C++로 쓴 무거운 계산(native/)을 부른다. 빌드한 WebAssembly가 wasm.ts에 글자로 들어 있어서, 쓰는 쪽에는 컴파일러가 필요 없고 운영체제마다 따로 빌드하지 않는다.
// 계산을 고치려면 native/의 C++를 고치고 node native/build.mjs를 돌린다.
import { WASM } from './wasm.js';

type Fn = (...a: number[]) => number;
type Name = 'alloc' | 'mark' | 'release' | 'match_level' | 'match_samples' | 'match_search' | 'hole_setup' | 'hole_angle' | 'rigid_scan' | 'overlap_setup' | 'overlap_count'
  | 'conv_weights' | 'conv' | 'depthwise' | 'max_pool' | 'add' | 'mean' | 'dense' | 'logistic' | 'activate' | 'trouble';
export type Numbers = Uint8Array | Uint8ClampedArray | Int32Array | Float32Array | Float64Array;

let compiled: WebAssembly.Module | null = null;

/** C++가 멈춘 까닭 (native/base.h의 Trouble). */
const NO_MEMORY = 1, OUT_OF_RANGE = 2;
const TELL = '돌린 명령과 그림을 함께 알려 주세요.';

/** 메모리를 하나씩 가진 계산기. 안에 넣은 것은 release하기 전까지 남는다. 처음 쓸 때 만들고, 멈추면 버린 뒤 다음에 쓸 때 새로 만든다. */
export class Kernel {
  /** 버린 횟수로 센 번호. 달라졌으면 전에 넣어 둔 것이 모두 사라졌다. */
  epoch = 1;
  private live: { memory: WebAssembly.Memory; call: Record<Name, Fn>; floor: number } | null = null;
  private owner: object | null = null;
  /** instead: 메모리가 모자랄 때 다른 프로그램을 닫아도 안 되면 해 볼 일. */
  constructor(private instead = '시트와 기준 그림을 작게 줄여서 돌려 주세요.') {}

  get call(): Record<Name, Fn> { return this.ready().call; }
  private get memory(): WebAssembly.Memory { return this.ready().memory; }
  private short(cause: unknown): Error { return new Error(`계산에 쓸 메모리가 모자라요. 다른 프로그램을 닫고 다시 돌려 보고, 그래도 같으면 ${this.instead}`, { cause }); }
  private ready(): NonNullable<Kernel['live']> {
    if (this.live) return this.live;
    let raw: WebAssembly.Exports;
    try {
      compiled ??= new WebAssembly.Module(Buffer.from(WASM, 'base64'));
      raw = new WebAssembly.Instance(compiled, { math: { cos: Math.cos, sin: Math.sin, log: Math.log, exp: Math.exp } }).exports;
    } catch (e) { throw e instanceof RangeError ? this.short(e) : e; } // 메모리를 얻지 못하면 Node는 RangeError를 낸다.
    const { memory, ...rest } = raw, fns = rest as Record<Name, Fn>;
    const call = Object.fromEntries(Object.entries(fns).map(([name, f]) => [name, (...a: number[]): number => {
      try { return f(...a); }
      catch (e) {
        if (!(e instanceof WebAssembly.RuntimeError)) throw e;
        const why = fns.trouble(); this.drop();
        if (why === NO_MEMORY) throw this.short(e);
        throw new Error(`${why === OUT_OF_RANGE ? '파츠를 찾는 자리가 기준 그림을 벗어나 계산을 멈췄어요. 틀린 결과를 내지 않으려고 멈춘 것이고, 그림 탓이 아니라 madirig의 버그예요.' : '계산이 도중에 멈췄어요. 그림 탓이 아니라 madirig의 버그일 수 있어요.'} ${TELL} (${name})`, { cause: e });
      }
    }])) as Record<Name, Fn>;
    return this.live = { memory: memory as WebAssembly.Memory, call, floor: fns.mark() };
  }
  /** 넣어 둔 것을 모두 버린다. 멈춘 계산기는 반쯤 쓴 값을 품고 있어서 다시 쓰지 않는다. 새로 만드는 것은 다음에 쓸 때라, 여기서는 메모리가 모자라도 실패하지 않는다. */
  drop(): void { this.live = null; this.owner = null; this.epoch++; }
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
    this.owner = null; const { call, floor } = this.ready(); call.release(floor);
    setup(); this.owner = owner;
  }
}

let shared: Kernel | null = null;
/** 넣고 재고 버리는 계산이 같이 쓰는 계산기. 처음 쓸 때 만든다. */
export const scratch = (): Kernel => (shared ??= new Kernel());
