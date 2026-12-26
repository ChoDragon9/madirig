// 파츠를 기준 그림에서 찾는다: 거친 단계에서 모든 자리를 훑고, 고운 단계에서 둘레를 다시 찾고, 칸 사이를 이어 다듬는다.
// 표본 뽑기, 결과 기억, 좌표 변환은 src/core/refmatch.ts에 있다.
#include <wasm_simd128.h>
#include "base.h"

static const double TAU = 72;       // 색 차이가 이 값 이상이면 "안 맞음"
static const double EDGE = 26;      // 고리와 안쪽 짝의 색 차이가 이보다 작으면 "경계가 없음"
static const double MIN_VISIBLE = 0.3; // 이미 자리 잡은 앞 파츠에 가려지지 않은 몫이 이보다 작으면 맞추지 않는다
/** 거친 단계에서는 맞는 자리가 1위가 아닐 때가 많다. 넉넉히 남겨 고운 단계에서 가린다. */
static const int KEEP = 48;
static const int LEVELS = 8;
/** 거친 단계에서 훑는 성근 표본을 두는 칸. 같은 단계의 촘촘한 표본(다듬을 때 씀)과 따로 둔다. */
static const int COARSE = LEVELS - 1;

/** 한 단계의 그림. 칸마다 빨강, 초록, 파랑, 상태를 한 수에 담고, 둘레에 빈 칸(pad)을 둘러 자리마다 밖인지 살피지 않게 한다. */
enum : u32 { ON = 1u << 24, TAKEN = 2u << 24 }; // ON: 인물 안. TAKEN: 앞쪽 파츠가 이미 차지함
struct Level { int w, h, pad, stride; u32 *px; double factor; };
/** 버릴 자리를 빨리 가려내는 표본: 파츠 안쪽 것만, 앞의 몇 개만 봐도 파츠 전체가 고루 보이게 섞은 차례로. 넷씩 계산하므로 남는 칸은 무게 0으로 채운다. */
struct Quick { int n; int *from, *off; u32 *rgb; float *wt; };
struct Samples { int n; float *x, *y, *x2, *y2; double *wt; u32 *rgb; u8 *ring; double total; int *off, *off2; Quick q; };
static Level levels[LEVELS];
static Samples sets[LEVELS];

/** 색 차이의 합(0..765)에서 비용으로 가는 표. 식을 그대로 넣어 두면 나눗셈을 자리마다 하지 않는다. */
static double fill[766], line[766];
static bool ready = false;
static void tables() {
  if (ready) return;
  for (int s = 0; s < 766; s++) { double d = s / 3.0; fill[s] = d >= TAU ? 1 : d / TAU; line[s] = d < EDGE ? 1 - d / EDGE : 0; }
  ready = true;
}

API(match_level) void match_level(int li, int w, int h, double factor, const u8 *rgba, const u8 *mask, const u8 *claimed, int pad) {
  Level &L = levels[li]; L.w = w; L.h = h; L.pad = pad; L.stride = w + pad * 2; L.factor = factor;
  L.px = zeros<u32>((size_t)L.stride * (h + pad * 2));
  for (int y = 0; y < h; y++) {
    u32 *o = L.px + (size_t)(y + pad) * L.stride + pad; const u32 *s = (const u32 *)rgba + (size_t)y * w; const u8 *m = mask + (size_t)y * w;
    for (int x = 0; x < w; x++) o[x] = (s[x] & 0xffffff) | (m[x] == 1 ? ON : 0u);
    if (claimed) { const u8 *c = claimed + (size_t)y * w; for (int x = 0; x < w; x++) if (c[x]) o[x] |= TAKEN; }
  }
}

/** 표본 한 벌. 자리는 무게중심 기준. ring이 1이면 파츠 바로 바깥이고 (x2, y2)가 안쪽 짝이다. */
API(match_samples) void match_samples(int slot, int n, double total, float *x, float *y, float *x2, float *y2, const float *wt, const u8 *r, const u8 *g, const u8 *b, u8 *ring) {
  tables();
  Samples &s = sets[slot]; s.n = n; s.x = x; s.y = y; s.x2 = x2; s.y2 = y2; s.ring = ring; s.total = total;
  s.wt = take<double>(n); s.rgb = take<u32>(n); s.off = take<int>(n); s.off2 = take<int>(n);
  for (int i = 0; i < n; i++) { s.wt[i] = wt[i]; s.rgb[i] = r[i] | g[i] << 8 | b[i] << 16; }
  int inner = 0; int *list = take<int>(n); for (int i = 0; i < n; i++) if (!ring[i]) list[inner++] = i;
  Quick &q = s.q; q.n = (inner + 15) & ~15; q.from = zeros<int>(q.n); q.off = zeros<int>(q.n); q.rgb = zeros<u32>(q.n); q.wt = zeros<float>(q.n);
  // 황금비로 건너뛰며 뽑으면 어디서 멈춰도 고르게 퍼져 있다. 서로소가 되는 걸음을 골라 하나도 빠지거나 겹치지 않게 한다.
  int step = max(1, (int)(inner * 0.6180339887)); auto common = [](int a, int b) { while (b) { int t = a % b; a = b; b = t; } return a; };
  while (common(step, max(1, inner)) != 1) step++;
  for (int i = 0, at = 0; i < inner; i++, at = (at + step) % inner) { q.from[i] = list[at]; q.rgb[i] = s.rgb[list[at]]; q.wt[i] = wt[list[at]]; }
}

static inline int gap(u32 a, u32 b) {
  int r = (int)(a & 255) - (int)(b & 255), g = (int)(a >> 8 & 255) - (int)(b >> 8 & 255), e = (int)(a >> 16 & 255) - (int)(b >> 16 & 255);
  return (r < 0 ? -r : r) + (g < 0 ? -g : g) + (e < 0 ? -e : e);
}

/** 배율과 각도를 정했을 때 표본마다의 자리. 둘레의 빈 칸을 벗어나지 않는 (tx, ty)의 범위도 적어 둔다. */
struct Reach { int x0, y0, x1, y1; };
static Reach place(const Samples &s, const Level &L, double scale, double rotDeg) {
  double r = rotDeg * 3.141592653589793 / 180, cs = js_cos(r) * scale / L.factor, sn = js_sin(r) * scale / L.factor;
  int x0 = 0, y0 = 0, x1 = 0, y1 = 0;
  for (int i = 0; i < s.n; i++) {
    int ox = (int)jsRound(cs * s.x[i] - sn * s.y[i]), oy = (int)jsRound(sn * s.x[i] + cs * s.y[i]);
    x0 = min(x0, ox); x1 = max(x1, ox); y0 = min(y0, oy); y1 = max(y1, oy);
    s.off[i] = oy * L.stride + ox;
    if (!s.ring[i]) { s.off2[i] = 0; continue; }
    int ox2 = (int)jsRound(cs * s.x2[i] - sn * s.y2[i]), oy2 = (int)jsRound(sn * s.x2[i] + cs * s.y2[i]);
    x0 = min(x0, ox2); x1 = max(x1, ox2); y0 = min(y0, oy2); y1 = max(y1, oy2);
    s.off2[i] = oy2 * L.stride + ox2;
  }
  for (int i = 0; i < s.q.n; i++) s.q.off[i] = s.off[s.q.from[i]];
  return {-L.pad - x0, -L.pad - y0, L.w + L.pad - 1 - x1, L.h + L.pad - 1 - y1};
}

/**
 * 한 자리의 평균 비용 (0 = 완벽). limit(가려지지 않았다고 쳤을 때의 평균 비용)를 넘으면 일찍 그만두고 2를 낸다.
 * 앞쪽 파츠가 차지한 칸에 떨어진 표본은 "가려졌다"고 보고 세지 않는다.
 */
static double cost(const Samples &s, const u32 *at, double limit) {
  double c = 0, counted = 0; const double stop = limit * s.total;
  for (int i = 0, n = s.n; i < n; i++) {
    u32 p = at[s.off[i]];
    if (p & TAKEN) continue;
    double w = s.wt[i];
    if (s.ring[i]) {
      if (p & ON) { u32 q = at[s.off2[i]]; if (q >> 24 == 1) c += w * line[gap(p, q)]; }
      continue;
    }
    counted += w;
    c += p & ON ? w * fill[gap(p, s.rgb[i])] : w;
    if (c > stop) return 2;
  }
  if (counted < s.total * MIN_VISIBLE) return 1.5;
  return c / counted;
}

/**
 * cost가 limit를 넘는 것이 분명한지 빨리 본다. 비용에 더하는 값은 모두 0 이상이라, 표본 몇 개의 합만으로 넘으면 전체도 넘는다.
 * float으로 어림하므로 1만분의 1의 여유를 둔다. 참이면 버릴 자리다. 거짓이면 cost로 제대로 잰다. 그래서 고른 자리와 비용은 이것이 없을 때와 같다.
 */
static bool hopeless(const Quick &q, double total, const u32 *at, double limit) {
  // 거의 가려진 자리의 비용은 1.5로 정해져 있다. limit가 그보다 크면 합이 넘어도 버릴 자리가 아닐 수 있다.
  if (limit >= 1.4) return false;
  const float stop = (float)((limit * total * 1.0001 + 0.001) * (TAU * 3));
  const v128_t rgb = wasm_u32x4_const_splat(0xffffff), on = wasm_u32x4_const_splat(ON), gone = wasm_u32x4_const_splat(TAKEN), full = wasm_i32x4_const_splat((int)(TAU * 3));
  float c = 0;
  for (int i = 0; i < q.n; i += 16) {
    v128_t sum = wasm_f32x4_const_splat(0);
    for (int k = i; k < i + 16; k += 4) {
      v128_t p = wasm_v128_load32_zero(at + q.off[k]); p = wasm_v128_load32_lane(at + q.off[k + 1], p, 1); p = wasm_v128_load32_lane(at + q.off[k + 2], p, 2); p = wasm_v128_load32_lane(at + q.off[k + 3], p, 3);
      const v128_t a = wasm_v128_and(p, rgb), b = wasm_v128_load(q.rgb + k), d = wasm_v128_or(wasm_u8x16_sub_sat(a, b), wasm_u8x16_sub_sat(b, a));
      v128_t e = wasm_i32x4_min(wasm_u32x4_extadd_pairwise_u16x8(wasm_u16x8_extadd_pairwise_u8x16(d)), full);
      e = wasm_v128_bitselect(e, full, wasm_i32x4_eq(wasm_v128_and(p, on), on));
      e = wasm_v128_andnot(e, wasm_i32x4_eq(wasm_v128_and(p, gone), gone));
      sum = wasm_f32x4_add(sum, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(e), wasm_v128_load(q.wt + k)));
    }
    c += wasm_f32x4_extract_lane(sum, 0) + wasm_f32x4_extract_lane(sum, 1) + wasm_f32x4_extract_lane(sum, 2) + wasm_f32x4_extract_lane(sum, 3);
    if (c > stop) return true;
  }
  return false;
}

/** 무게중심을 (tx, ty)에 놓았을 때의 비용. limit를 넘으면 2. */
static inline double tryAt(const Samples &s, const Level &L, const Reach &in, int tx, int ty, double limit) {
  // 자리는 인물 상자 둘레에서만 오므로 이런 일은 없다. 있으면 틀린 칸을 읽는 대신 멈춘다.
  if (tx < in.x0 || ty < in.y0 || tx > in.x1 || ty > in.y1) stop(OUT_OF_RANGE);
  const u32 *at = L.px + (ty + L.pad) * L.stride + (tx + L.pad);
  return hopeless(s.q, s.total, at, limit) ? 2 : cost(s, at, limit);
}

struct Colour { double r, g, b; };
/** 네 칸 사이를 이어 읽은 색. 인물 밖이면 거짓. 색은 인물 안의 칸만 섞는다. */
static inline bool read(const Level &L, double x, double y, Colour &out) {
  double u = x - 0.5, v = y - 0.5, xf = floor(u), yf = floor(v), fx = u - xf, fy = v - yf;
  if (xf < -1 || yf < -1 || xf >= L.w || yf >= L.h) return false;
  const u32 *p = L.px + ((int)yf + L.pad) * L.stride + ((int)xf + L.pad);
  double on = 0, r = 0, g = 0, b = 0;
  const u32 c[4] = {p[0], p[1], p[L.stride], p[L.stride + 1]}; const double w[4] = {(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy};
  for (int k = 0; k < 4; k++) if (c[k] & ON) { on += w[k]; r += (c[k] & 255) * w[k]; g += (c[k] >> 8 & 255) * w[k]; b += (c[k] >> 16 & 255) * w[k]; }
  if (on < 0.5) return false;
  out.r = r / on; out.g = g / on; out.b = b / on;
  return true;
}
static inline bool taken(const Level &L, double x, double y) {
  double a = floor(x), b = floor(y);
  return a >= 0 && b >= 0 && a < L.w && b < L.h && L.px[((int)b + L.pad) * L.stride + ((int)a + L.pad)] & TAKEN;
}

/**
 * cost와 같은 비용을, 표본 자리를 칸에 맞춰 반올림하지 않고 이웃 네 칸 사이를 이어서 잰다. (tx, ty)는 무게중심이 놓일 자리 (단계의 px, 소수).
 * 반올림하면 가는 파츠(막대, 지팡이)는 칸에 걸린 모양에 따라 점수가 0.05쯤 흔들려서, 같은 그림도 크기가 다르면 합격선을 오간다.
 */
static double fineCost(const Samples &s, const Level &L, double scale, double rotDeg, double tx, double ty, double limit) {
  double rr = rotDeg * 3.141592653589793 / 180, cs = js_cos(rr) * scale / L.factor, sn = js_sin(rr) * scale / L.factor;
  double c = 0, counted = 0; const double stop = limit * s.total;
  for (int i = 0; i < s.n; i++) {
    double x = tx + cs * s.x[i] - sn * s.y[i], y = ty + sn * s.x[i] + cs * s.y[i], w = s.wt[i]; Colour a, b;
    if (taken(L, x, y)) continue;
    bool on = read(L, x, y, a);
    if (s.ring[i]) {
      if (!on) continue;
      double x2 = tx + cs * s.x2[i] - sn * s.y2[i], y2 = ty + sn * s.x2[i] + cs * s.y2[i];
      if (taken(L, x2, y2) || !read(L, x2, y2, b)) continue;
      double d = (fabs(a.r - b.r) + fabs(a.g - b.g) + fabs(a.b - b.b)) / 3;
      if (d < EDGE) c += w * (1 - d / EDGE);
      continue;
    }
    counted += w;
    u32 k = s.rgb[i]; double d = on ? (fabs(a.r - (k & 255)) + fabs(a.g - (k >> 8 & 255)) + fabs(a.b - (k >> 16 & 255))) / 3 : TAU;
    c += w * (d >= TAU ? 1 : d / TAU);
    if (c > stop) return 2;
  }
  if (counted < s.total * MIN_VISIBLE) return 1.5;
  return c / counted;
}

/** c는 비용에 배율 벌점을 더한 것. */
struct Cand { double c, scale, rot, cx, cy; int si; };
/** 작은 것부터. 같으면 먼저 온 것이 앞이다 (JavaScript의 sort와 같다). */
static void sortCands(Cand *a, int n) { for (int i = 1; i < n; i++) { Cand k = a[i]; int j = i; for (; j > 0 && a[j - 1].c > k.c; j--) a[j] = a[j - 1]; a[j] = k; } }

/** 찾는 조건. src/core/refmatch.ts가 이 차례로 double을 적어 준다. */
struct Search {
  double scaleMin, scaleMax, turnMin, turnMax, turnNear, apart;
  /** 바라는 배율 (0이면 없음)과, 벌점 없는 범위와 기울기. */
  double prefer, freeScale, scalePull;
  /** 무게중심을 놓아 볼 칸의 범위 (거친 단계). */
  double x0, y0, x1, y1;
  /** 고정점: 0이면 없음. 무게중심에서 잰 고정점의 자리, 와야 할 곳, 반지름. */
  double pin, pinDx, pinDy, pinX, pinY, pinRadius;
  double sMid, midX, midY;
};
static const Search *Q;
static double pull(double scale) { return Q->prefer ? Q->scalePull * max(0.0, fabs(js_log(scale / Q->prefer)) - Q->freeScale) : 0; }
/** 처음 받은 배율 범위에서 한 걸음(4.5%), 각도에서 7.5도 넘게 벗어나지 않게 한다. 무릎이 곧은지 꺾였는지를 각도를 나눠 견주는 검사(가13)가 있다. */
static bool within(double s, double r) { return s >= Q->scaleMin * 0.95 && s <= Q->scaleMax * 1.05 && r >= Q->turnMin && r <= Q->turnMax; }

/** 거친 단계 cl에서 모든 자리를 훑는다. 남긴 후보의 수를 낸다. */
static int coarse(int cl, int stride, const double *rots, int nr, const double *scales, int ns, Cand *keep) {
  const Level &L = levels[cl]; const Samples &s = sets[COARSE]; const double f = L.factor;
  double *apartLog = take<double>((size_t)ns * ns), *pen = take<double>(ns);
  for (int i = 0; i < ns; i++) { pen[i] = pull(scales[i]); for (int j = 0; j < ns; j++) apartLog[i * ns + j] = fabs(js_log(scales[i] / scales[j])); }
  int n = 0; double worst = 1e9;
  for (int ri = 0; ri < nr; ri++) for (int si = 0; si < ns; si++) {
    const double rot = rots[ri], scale = scales[si]; const Reach in = place(s, L, scale, rot);
    double ax0 = Q->x0, ax1 = Q->x1, ay0 = Q->y0, ay1 = Q->y1;
    if (Q->pin) {
      // 고정점이 제자리에 오려면 무게중심이 놓여야 하는 곳.
      const double r = rot * 3.141592653589793 / 180, co = js_cos(r), sn = js_sin(r);
      const double gx = Q->pinX - scale * (co * Q->pinDx - sn * Q->pinDy), gy = Q->pinY - scale * (sn * Q->pinDx + co * Q->pinDy);
      ax0 = max(ax0, floor((gx - Q->pinRadius) / f)); ax1 = min(ax1, ceil((gx + Q->pinRadius) / f));
      ay0 = max(ay0, floor((gy - Q->pinRadius) / f)); ay1 = min(ay1, ceil((gy + Q->pinRadius) / f));
    }
    if (!(ax0 <= ax1 && ay0 <= ay1)) continue; // 고정점을 모르면(NaN) 놓아 볼 자리도 없다.
    for (int ty = (int)ay0; ty <= (int)ay1; ty += stride) for (int tx = (int)ax0; tx <= (int)ax1; tx += stride) {
      const double limit = n >= KEEP ? worst : 1e9, c = tryAt(s, L, in, tx, ty, limit - pen[si]) + pen[si];
      if (n >= KEEP && c >= worst) continue;
      // 가까운 후보끼리는 더 좋은 것만 남긴다.
      const double cx = (tx + 0.5) * f, cy = (ty + 0.5) * f; int near = 0;
      for (; near < n; near++) { const Cand &k = keep[near]; if (fabs(k.cx - cx) < Q->apart && fabs(k.cy - cy) < Q->apart && apartLog[k.si * ns + si] < 0.1 && fabs(k.rot - rot) < Q->turnNear) break; }
      if (near < n) { if (c < keep[near].c) keep[near] = {c, scale, rot, cx, cy, si}; }
      else { keep[n++] = {c, scale, rot, cx, cy, si}; if (n > KEEP) { sortCands(keep, n); n = KEEP; } }
      worst = 1e9; if (n >= KEEP) { worst = keep[0].c; for (int k = 1; k < n; k++) worst = max(worst, keep[k].c); }
    }
  }
  return n;
}

/** 고운 단계 li에서 후보의 둘레를 다시 찾는다. */
static void refine(int li, double rotStep, Cand &k) {
  const Level &L = levels[li]; const Samples &s = sets[li]; Cand best = k; best.c = 1e9;
  const double steps[3] = {0.955, 1, 1.045}, turns[3] = {-rotStep, 0, rotStep}; const int nt = rotStep ? 3 : 1;
  for (double ds : steps) for (int t = 0; t < nt; t++) {
    const double scale = k.scale * ds, rot = k.rot + (nt == 1 ? 0 : turns[t]);
    if (!within(scale, rot)) continue;
    const Reach in = place(s, L, scale, rot); const double pen = pull(scale);
    const int bx = (int)jsRound(k.cx / L.factor - 0.5), by = (int)jsRound(k.cy / L.factor - 0.5);
    for (int dy = -2; dy <= 2; dy++) for (int dx = -2; dx <= 2; dx++) {
      const double c = tryAt(s, L, in, bx + dx, by + dy, best.c - pen) + pen;
      if (c < best.c) best = {c, scale, rot, (bx + dx + 0.5) * L.factor, (by + dy + 0.5) * L.factor, 0};
    }
  }
  k = best;
}

/** 배율과 각도의 걸음(4.5%, 2.5도) 사이를 좁혀 끝까지 다듬는다. 다듬지 않으면 출발한 배율이 1%만 달라도 (시트 크기가 다르면 그렇게 된다) 다른 자리에서 멈춘다. */
static void polish(const Samples &s, bool turn, Cand &k) {
  const Level &L = levels[0]; const double f = L.factor;
  auto at = [&](double scale, double rot, double cx, double cy, double limit) { const double pen = pull(scale); return fineCost(s, L, scale, rot, cx / f, cy / f, limit - pen) + pen; };
  Cand best = k; best.c = at(k.scale, k.rot, k.cx, k.cy, 1e9);
  bool moved = false;
  auto move = [&](double scale, double rot, double cx, double cy) {
    if (!within(scale, rot)) return;
    const double c = at(scale, rot, cx, cy, best.c);
    if (c < best.c - 1e-9) { best = {c, scale, rot, cx, cy, 0}; moved = true; }
  };
  const double steps[2][3] = {{0.02, 1.25, 0.5}, {0.01, 0.6, 0.25}};
  for (const auto &st : steps) for (int n = 0; n < 10; n++) {
    const double ds = st[0], dr = st[1], dp = st[2]; const Cand from = best; moved = false;
    for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) if (dx || dy) move(from.scale, from.rot, from.cx + dx * dp * f, from.cy + dy * dp * f);
    const Cand mid = best; const double sc[3] = {1 - ds, 1, 1 + ds}, tu[3] = {-dr, 0, dr};
    for (double q : sc) for (int t = 0; t < (turn ? 3 : 1); t++) { const double r = turn ? tu[t] : 0; if (q != 1 || r) move(mid.scale * q, mid.rot + r, mid.cx, mid.cy); }
    if (!moved) break;
  }
  k = best;
}

/** 파츠 하나를 찾는다. out에 비용, 배율, 각도, 무게중심의 자리(기준 그림 좌표)를 적는다. */
API(match_search) void match_search(const Search *q, int cl, int stride, const double *rots, int nr, const double *scales, int ns, double *out) {
  Q = q; Cand *keep = take<Cand>(KEEP + 1); int n = coarse(cl, stride, rots, nr, scales, ns, keep);
  sortCands(keep, n);
  for (int li = stride > 1 ? cl : cl - 1; li >= 0; li--) {
    const double rotStep = nr > 1 ? (li == 0 ? 2.5 : 5) : 0;
    for (int i = 0; i < n; i++) refine(li, rotStep, keep[i]);
    sortCands(keep, n); n = min(n, li > 0 ? 16 : 4);
  }
  for (int i = 0; i < n; i++) polish(sets[0], nr > 1, keep[i]);
  sortCands(keep, n);
  const Cand b = n ? keep[0] : Cand{1, q->sMid, nr ? rots[0] : 0, q->midX, q->midY, 0};
  out[0] = b.c - pull(b.scale); out[1] = b.scale; out[2] = b.rot; out[3] = b.cx; out[4] = b.cy;
}
