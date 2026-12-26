// 한 장을 굽히는 메시가 스스로 겹친 넓이를 센다 (기준표 라9). 뜻은 src/solve/meshcheck.ts에 있다.
#include <wasm_simd128.h>
#include "base.h"

static struct { int tris; const int *t; const float *share; const double *uv; u8 *solid; int iw, ih; } M;
/** 메시 하나. 자세가 바뀌어도 그대로인 것을 한 번만 받는다. rgba가 0이면 그림을 보지 않고 다 그려진 것으로 친다. */
API(overlap_setup) void overlap_setup(int tris, const int *t, const float *share, const double *uv, const u8 *rgba, int iw, int ih) {
  M.tris = tris; M.t = t; M.share = share; M.uv = uv; M.iw = iw; M.ih = ih; M.solid = nullptr;
  if (rgba) { M.solid = take<u8>((size_t)iw * ih); for (int i = 0, n = iw * ih; i < n; i++) M.solid[i] = rgba[i * 4 + 3] >= 128; }
}
/**
 * 한 자세를 재는 데 쓸 메모리의 끝 (바이트, 임시: 출처 없음). 합격을 가르지 않는다. 넘으면 판정 못 함이다.
 * 네모난 자세면 한 변이 화면 8192px쯤이고, 캐릭터는 가장 클 때 화면 520px라 (src/core/screen.ts) 맞는 자세가 닿을 일이 없다.
 */
static const double ROOM = 268435456;
/** 자세에서 두 번 넘게 덮인 점의 수. 점은 화면 px의 반 간격이다. 자리가 숫자가 아니거나(NaN, 무한대) 너무 멀리 퍼져 셀 수 없으면 -1. */
API(overlap_count) int overlap_count(const double *v, int points, double screenPx) {
  double x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (int i = 0; i < points; i++) { x0 = min(x0, v[i * 2]); x1 = max(x1, v[i * 2]); y0 = min(y0, v[i * 2 + 1]); y1 = max(y1, v[i * 2 + 1]); }
  const double st = screenPx / 2;
  // 칸 하나에 1바이트, 가로 자리 하나에 8바이트. 셀 수 없는 것을 0(겹치지 않음)으로 내지 않고, 정수로 바꾸거나 메모리를 얻기 전에 가른다. NaN도 여기서 걸린다.
  if (!(((x1 - x0) / st + 2) * ((y1 - y0) / st + 2 + 8) <= ROOM)) return -1;
  const int W = (int)ceil((x1 - x0) / st) + 1, H = (int)ceil((y1 - y0) / st) + 1;
  u8 *cnt = zeros<u8>((size_t)W * H); int over = 0; const double *uv = M.uv;
  // 가로 자리. 두 칸씩 계산하므로 끝에 어느 삼각형에도 들지 않는 칸을 하나 둔다.
  double *pos = take<double>(W + 2); for (int x = 0; x < W; x++) pos[x] = x0 + (x + 0.5) * st;
  pos[W] = pos[W + 1] = __builtin_inf();
  const v128_t zero = wasm_f64x2_splat(0), one = wasm_f64x2_splat(1), tiny = wasm_f64x2_splat(1e-9), iw = wasm_f64x2_splat(M.iw), ih = wasm_f64x2_splat(M.ih);
  for (int i = 0; i < M.tris; i++) {
    if (M.share[i] <= 0) continue;
    const int a = M.t[i * 3] * 2, b = M.t[i * 3 + 1] * 2, c = M.t[i * 3 + 2] * 2;
    const double ax = v[a], ay = v[a + 1], bx = v[b], by = v[b + 1], cx = v[c], cy = v[c + 1], ca = cy - ay, ba = by - ay, q = (bx - ax) * ca - (cx - ax) * ba;
    if (fabs(q) < 1e-9) continue;
    const double xm = max(ax, max(bx, cx)), ym = max(ay, max(by, cy));
    const int xs = (int)max(0.0, ceil((min(ax, min(bx, cx)) - x0) / st - 0.5)); int xe = xs; while (pos[xe] <= xm) xe++; // [xs, xe)
    const v128_t A = wasm_f64x2_splat(ax), CA = wasm_f64x2_splat(ca), BA = wasm_f64x2_splat(ba), Q = wasm_f64x2_splat(q);
    const v128_t ua = wasm_f64x2_splat(uv[a]), ub = wasm_f64x2_splat(uv[b]), uc = wasm_f64x2_splat(uv[c]), va = wasm_f64x2_splat(uv[a + 1]), vb = wasm_f64x2_splat(uv[b + 1]), vc = wasm_f64x2_splat(uv[c + 1]);
    for (int y = (int)max(0.0, ceil((min(ay, min(by, cy)) - y0) / st - 0.5)); y < H; y++) {
      const double py = y0 + (y + 0.5) * st; if (py > ym) break;
      const v128_t r1 = wasm_f64x2_splat((cx - ax) * (py - ay)), r2 = wasm_f64x2_splat((bx - ax) * (py - ay)); u8 *row = cnt + (size_t)y * W; bool was = false;
      for (int x = xs; x < xe; x += 2) {
        const v128_t dx = wasm_f64x2_sub(wasm_v128_load(pos + x), A);
        const v128_t w1 = wasm_f64x2_div(wasm_f64x2_sub(wasm_f64x2_mul(dx, CA), r1), Q), w2 = wasm_f64x2_div(wasm_f64x2_sub(r2, wasm_f64x2_mul(dx, BA)), Q), w0 = wasm_f64x2_sub(wasm_f64x2_sub(one, w1), w2);
        // 변 위의 점은 한쪽 삼각형에서만 센다.
        v128_t in = wasm_v128_and(wasm_f64x2_gt(w0, tiny), wasm_v128_and(wasm_f64x2_ge(w1, zero), wasm_f64x2_ge(w2, zero)));
        // 삼각형은 볼록해서, 한 줄에서 들어갔다 나오면 다시 들어가지 않는다. 변에 걸친 칸의 끝자리 흔들림은 한 칸 안이라 두 칸이 모두 밖일 때 그친다 (납작해서 흔들림이 큰 삼각형은 끝까지 본다).
        if (!wasm_v128_any_true(in)) { if (was && fabs(q) > 1) break; continue; }
        was = true; int tu[2] = {0, 0}, tv[2] = {0, 0};
        if (M.solid) {
          const v128_t s = wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(ua, w0), wasm_f64x2_mul(ub, w1)), wasm_f64x2_mul(uc, w2)));
          const v128_t t = wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(va, w0), wasm_f64x2_mul(vb, w1)), wasm_f64x2_mul(vc, w2)));
          in = wasm_v128_and(in, wasm_v128_and(wasm_v128_and(wasm_f64x2_ge(s, zero), wasm_f64x2_ge(t, zero)), wasm_v128_and(wasm_f64x2_lt(s, iw), wasm_f64x2_lt(t, ih))));
          const v128_t si = wasm_i32x4_trunc_sat_f64x2_zero(s), ti = wasm_i32x4_trunc_sat_f64x2_zero(t);
          tu[0] = wasm_i32x4_extract_lane(si, 0); tu[1] = wasm_i32x4_extract_lane(si, 1); tv[0] = wasm_i32x4_extract_lane(ti, 0); tv[1] = wasm_i32x4_extract_lane(ti, 1);
        }
        const u32 hit = wasm_i64x2_bitmask(in);
        for (int k = 0; k < 2; k++) if (hit >> k & 1 && x + k < xe && (!M.solid || M.solid[tv[k] * M.iw + tu[k]]) && ++row[x + k] == 2) over++;
      }
    }
  }
  return over;
}
