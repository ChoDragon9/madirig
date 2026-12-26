// 손 인식 모델의 연산. 모델 파일을 읽고 차례를 정하는 일은 src/vision/tflite.ts가 한다. 텐서는 NHWC, 배치 1.
// 한 값에 더하는 차례를 JavaScript 때와 같게 두고 double로 더해서, 결과가 비트까지 같다. 빨라지는 것은 출력 여러 개를 한 번에 더하고 0인 입력을 건너뛰어서다.
#include <wasm_simd128.h>
#include "base.h"

/** 한 연산의 크기와 걸음. src/vision/tflite.ts가 이 차례로 int를 적어 준다. */
struct Shape { int H, W, C, OH, OW, O, KH, KW, sh, sw, pt, pl; };

/** 합성곱 가중치 [출력][커널 자리][입력 채널]을 [커널 자리][입력 채널][출력]으로 바꾼다. 한 입력을 읽어 모든 출력에 이어서 더하려는 것이다. */
API(conv_weights) void conv_weights(const float *w, float *to, int outs, int each) {
  for (int k = 0; k < outs; k++) for (int c = 0; c < each; c++) to[(size_t)c * outs + k] = w[(size_t)k * each + c];
}

static inline v128_t lift(const float *p) { return wasm_f64x2_promote_low_f32x4(wasm_v128_load64_zero(p)); }
/** acc[k] += v0 w0[k], 이어서 v1 w1[k], v2 w2[k], v3 w3[k]. */
static void add4(double *acc, const double *v, const float *const *w, int O) {
  const v128_t a = wasm_f64x2_splat(v[0]), b = wasm_f64x2_splat(v[1]), c = wasm_f64x2_splat(v[2]), d = wasm_f64x2_splat(v[3]); int k = 0;
  for (; k + 1 < O; k += 2) {
    v128_t s = wasm_v128_load(acc + k);
    s = wasm_f64x2_add(s, wasm_f64x2_mul(a, lift(w[0] + k))); s = wasm_f64x2_add(s, wasm_f64x2_mul(b, lift(w[1] + k)));
    s = wasm_f64x2_add(s, wasm_f64x2_mul(c, lift(w[2] + k))); s = wasm_f64x2_add(s, wasm_f64x2_mul(d, lift(w[3] + k)));
    wasm_v128_store(acc + k, s);
  }
  for (; k < O; k++) for (int i = 0; i < 4; i++) acc[k] += v[i] * w[i][k];
}

/** 합성곱. w는 conv_weights가 바꾼 것. */
API(conv) void conv(const Shape *s, const float *x, const float *w, const float *bias, float *out) {
  const u32 here = mark(); const int O = s->O, C = s->C; double *acc = take<double>(O);
  for (int oy = 0; oy < s->OH; oy++) for (int ox = 0; ox < s->OW; ox++) {
    for (int k = 0; k < O; k++) acc[k] = bias ? bias[k] : 0;
    double v[4]; const float *at[4]; int n = 0;
    for (int ky = 0; ky < s->KH; ky++) {
      const int iy = oy * s->sh - s->pt + ky; if (iy < 0 || iy >= s->H) continue;
      for (int kx = 0; kx < s->KW; kx++) {
        const int ix = ox * s->sw - s->pl + kx; if (ix < 0 || ix >= s->W) continue;
        const float *xi = x + (size_t)(iy * s->W + ix) * C, *wi = w + (size_t)(ky * s->KW + kx) * C * O;
        for (int c = 0; c < C; c++) {
          if (xi[c] == 0) continue; // 0을 곱해 더해도 값은 그대로다. 활성 함수가 음수를 0으로 만들어서 0이 많다.
          v[n] = xi[c]; at[n] = wi + (size_t)c * O;
          if (++n == 4) { add4(acc, v, at, O); n = 0; }
        }
      }
    }
    for (int i = 0; i < n; i++) for (int k = 0; k < O; k++) acc[k] += v[i] * at[i][k];
    float *o = out + (size_t)(oy * s->OW + ox) * O; for (int k = 0; k < O; k++) o[k] = (float)acc[k];
  }
  release(here);
}

/** 깊이별 합성곱. JavaScript가 Float32Array에 바로 더하던 곳이라, 더할 때마다 float으로 줄인다. */
API(depthwise) void depthwise(const Shape *s, const float *x, const float *w, const float *bias, float *out) {
  const int C = s->C;
  for (int oy = 0; oy < s->OH; oy++) for (int ox = 0; ox < s->OW; ox++) {
    float *o = out + (size_t)(oy * s->OW + ox) * C;
    for (int c = 0; c < C; c++) o[c] = bias ? bias[c] : 0;
    for (int ky = 0; ky < s->KH; ky++) {
      const int iy = oy * s->sh - s->pt + ky; if (iy < 0 || iy >= s->H) continue;
      for (int kx = 0; kx < s->KW; kx++) {
        const int ix = ox * s->sw - s->pl + kx; if (ix < 0 || ix >= s->W) continue;
        const float *xi = x + (size_t)(iy * s->W + ix) * C, *wi = w + (size_t)(ky * s->KW + kx) * C; int c = 0;
        for (; c + 3 < C; c += 4) {
          const v128_t O4 = wasm_v128_load(o + c), hi = wasm_i32x4_shuffle(O4, O4, 2, 3, 2, 3);
          const v128_t a = wasm_f64x2_add(wasm_f64x2_promote_low_f32x4(O4), wasm_f64x2_mul(lift(xi + c), lift(wi + c)));
          const v128_t b = wasm_f64x2_add(wasm_f64x2_promote_low_f32x4(hi), wasm_f64x2_mul(lift(xi + c + 2), lift(wi + c + 2)));
          wasm_v128_store(o + c, wasm_i64x2_shuffle(wasm_f32x4_demote_f64x2_zero(a), wasm_f32x4_demote_f64x2_zero(b), 0, 2));
        }
        for (; c < C; c++) o[c] = (float)((double)o[c] + (double)xi[c] * (double)wi[c]);
      }
    }
  }
}

API(max_pool) void max_pool(const Shape *s, const float *x, float *out) {
  const int C = s->C;
  for (int oy = 0; oy < s->OH; oy++) for (int ox = 0; ox < s->OW; ox++) {
    float *o = out + (size_t)(oy * s->OW + ox) * C; for (int c = 0; c < C; c++) o[c] = -__builtin_inff();
    for (int ky = 0; ky < s->KH; ky++) {
      const int iy = oy * s->sh - s->pt + ky; if (iy < 0 || iy >= s->H) continue;
      for (int kx = 0; kx < s->KW; kx++) {
        const int ix = ox * s->sw - s->pl + kx; if (ix < 0 || ix >= s->W) continue;
        const float *xi = x + (size_t)(iy * s->W + ix) * C; for (int c = 0; c < C; c++) if (xi[c] > o[c]) o[c] = xi[c];
      }
    }
  }
}

API(add) void add(const float *a, const float *b, float *out, int n) { for (int i = 0; i < n; i++) out[i] = a[i] + b[i]; }

/** 높이와 너비에 대한 평균. */
API(mean) void mean(const float *x, float *out, int pixels, int C) {
  for (int c = 0; c < C; c++) out[c] = 0;
  for (int p = 0; p < pixels; p++) for (int c = 0; c < C; c++) out[c] += x[(size_t)p * C + c];
  for (int c = 0; c < C; c++) out[c] = (float)((double)out[c] / pixels);
}

API(dense) void dense(const float *x, const float *w, const float *bias, float *out, int O, int I) {
  for (int k = 0; k < O; k++) { double s = bias ? bias[k] : 0; for (int i = 0; i < I; i++) s += (double)x[i] * (double)w[(size_t)k * I + i]; out[k] = (float)s; }
}

API(logistic) void logistic(const float *x, float *out, int n) { for (int i = 0; i < n; i++) out[i] = (float)(1 / (1 + js_exp(-(double)x[i]))); }

/** 활성 함수. 1은 0 아래를 0으로, 3은 0에서 6까지로 자른다. */
API(activate) void activate(float *a, int n, int act) {
  if (act == 1) for (int i = 0; i < n; i++) a[i] = a[i] < 0 ? 0 : a[i];
  if (act == 3) for (int i = 0; i < n; i++) a[i] = a[i] < 0 ? 0 : a[i] > 6 ? 6 : a[i];
}
