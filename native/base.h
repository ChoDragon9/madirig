// 무거운 계산이 같이 쓰는 것. 표준 라이브러리 없이 WebAssembly로 빌드한다 (native/build.mjs).
//
// 약속: 결과는 옮기기 전의 JavaScript와 비트까지 같다. 그래서
//  - 계산은 JavaScript의 수와 같은 double로 하고, 더하는 차례를 바꾸지 않는다. float은 JavaScript가 Float32Array에 담던 곳에서만 쓴다.
//  - 삼각함수와 로그는 JavaScript의 Math를 불러 쓴다. C++ 라이브러리마다 끝자리가 다르다.
//  - -ffast-math를 켜지 않는다.
#pragma once
typedef unsigned char u8;
typedef unsigned int u32;
typedef __SIZE_TYPE__ size_t;

#define API(name) extern "C" __attribute__((export_name(#name), visibility("default")))
#define MATH(name) extern "C" __attribute__((import_module("math"), import_name(#name))) double js_##name(double)
MATH(cos); MATH(sin); MATH(log); MATH(exp);

template <class T> static inline T min(T a, T b) { return b < a ? b : a; }
template <class T> static inline T max(T a, T b) { return b > a ? b : a; }
// JavaScript의 Math.min, Math.max처럼 하나라도 NaN이면 NaN이다. NaN을 버리면 잴 수 없던 값이 통과로 바뀐다.
static inline double min(double a, double b) { return __builtin_wasm_min_f64(a, b); }
static inline double max(double a, double b) { return __builtin_wasm_max_f64(a, b); }
static inline double floor(double v) { return __builtin_floor(v); }
static inline double ceil(double v) { return __builtin_ceil(v); }
static inline double fabs(double v) { return __builtin_fabs(v); }
/** JavaScript의 Math.round: 반은 늘 위로. floor(v + 0.5)는 0.5 바로 아래에서 틀린다. */
static inline double jsRound(double v) { double c = ceil(v); return c - 0.5 > v ? c - 1 : c; }

/** 앞에서부터 떼어 주기만 하는 메모리. 부르는 쪽이 mark()로 자리를 적어 두고 release()로 되돌린다. */
extern "C" void *alloc(u32 bytes);
extern "C" u32 mark();
extern "C" void release(u32 at);
template <class T> static inline T *take(size_t n) { return (T *)alloc((u32)(n * sizeof(T))); }
template <class T> static inline T *zeros(size_t n) { T *p = take<T>(n); __builtin_memset(p, 0, n * sizeof(T)); return p; }

/** 멈춘 까닭. src/native/kernel.ts가 읽어 사람이 읽을 글로 바꾼다. */
enum Trouble : int { NO_MEMORY = 1, OUT_OF_RANGE = 2 };
/** 까닭을 적고 멈춘다. 틀린 값을 내지 않는다. */
[[noreturn]] void stop(Trouble why);

/** RGBA 그림 위의 네모 상자. 자리는 시트 좌표. */
struct Box { double x, y; int w, h; };
