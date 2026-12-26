#include "base.h"
extern u8 __heap_base;
static u32 top = 0;
static int why = 0;
void stop(Trouble t) { why = t; __builtin_trap(); }
/** 마지막으로 멈춘 까닭 (Trouble). 없으면 0. */
API(trouble) int trouble() { return why; }
static inline u32 now() { return top ? top : (u32)&__heap_base; }
/** 16바이트에 맞춘 자리. 모자라면 메모리를 늘린다. 늘리지 못하면 멈춘다 (틀린 자리에 쓰지 않는다). */
API(alloc) void *alloc(u32 bytes) {
  u32 at = (now() + 15) & ~15u; unsigned long long end = (unsigned long long)at + bytes;
  unsigned long long have = (unsigned long long)__builtin_wasm_memory_size(0) << 16;
  if (end > have) {
    // 조금씩 자주 늘리지 않게 넉넉히 늘리고, 안 되면 꼭 필요한 만큼만 늘린다.
    u32 need = (u32)((end - have + 65535) >> 16), more = need + (u32)(have >> 17);
    if (__builtin_wasm_memory_grow(0, more) == (size_t)-1 && __builtin_wasm_memory_grow(0, need) == (size_t)-1) stop(NO_MEMORY);
  }
  top = (u32)end;
  return (void *)at;
}
API(mark) u32 mark() { return now(); }
API(release) void release(u32 at) { top = at; }
