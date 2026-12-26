// 붙이는 관절에서 뒤가 비치는 구멍을 잰다 (기준표 다1). 뜻과 합격선은 src/solve/seam.ts에 있다.
#include "base.h"

/** 불투명도만 뽑은 그림. 둘레에 0인 칸을 한 줄씩 두르고, 이웃한 네 칸이 모두 0인지 모두 255인지를 미리 적어 둔다 (대부분의 자리가 그렇다). */
struct Alpha { double x, y; int w, h, stride; u8 *a, *kind; };
enum : u8 { EMPTY = 0, MIXED = 1, SOLID = 2 };
static Alpha alphaOf(const u8 *rgba, double x, double y, int w, int h) {
  Alpha A; A.x = x; A.y = y; A.w = w; A.h = h; A.stride = w + 2;
  A.a = zeros<u8>((size_t)A.stride * (h + 2)); A.kind = zeros<u8>((size_t)A.stride * (h + 2));
  for (int j = 0; j < h; j++) { u8 *o = A.a + (size_t)(j + 1) * A.stride + 1; const u8 *s = rgba + (size_t)j * w * 4 + 3; for (int i = 0; i < w; i++) o[i] = s[i * 4]; }
  for (int j = 0; j <= h; j++) {
    const u8 *p = A.a + (size_t)j * A.stride, *q = p + A.stride; u8 *k = A.kind + (size_t)j * A.stride;
    for (int i = 0; i <= w; i++) { u8 any = p[i] | p[i + 1] | q[i] | q[i + 1], all = p[i] & p[i + 1] & q[i] & q[i + 1]; k[i] = all == 255 ? SOLID : any ? MIXED : EMPTY; }
  }
  return A;
}
/** 그 자리의 불투명도 (0..1, 사이는 이어서 읽음). u, v는 상자 안의 자리에서 0.5를 뺀 것. */
static inline float at(const Alpha &A, double u, double v) {
  const double xf = floor(u), yf = floor(v);
  if (!(xf >= -1 && yf >= -1 && xf < A.w && yf < A.h)) return 0;
  const int i = ((int)yf + 1) * A.stride + (int)xf + 1; const u8 k = A.kind[i];
  // 넷 다 255면 이은 값도 255에서 끝자리만 다를 수 있다. 여기서는 0.5를 넘는지만 보므로 1로 친다.
  if (k != MIXED) return k == SOLID ? 1 : 0;
  const u8 *p = A.a + i, *q = p + A.stride; const double fx = u - xf, fy = v - yf;
  return (float)(((p[0] * (1 - fx) + p[1] * fx) * (1 - fy) + (q[0] * (1 - fx) + q[1] * fx) * fy) / 255);
}

/** 0이 아닌 칸에서 0인 칸까지의 거리 (체스판 근사). 상자 밖은 0으로 본다. m은 폭 stride, 둘레 한 칸이 0이어야 한다. */
static void depth(const u8 *m, float *d, int stride, int x0, int y0, int x1, int y1) {
  const double B = 1.4142135623730951;
  for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) { const int p = y * stride + x; d[p] = m[p] ? (float)min(min(min(d[p - 1] + 1.0, d[p - stride] + 1.0), d[p - stride - 1] + B), d[p - stride + 1] + B) : 0; }
  for (int y = y1; y >= y0; y--) for (int x = x1; x >= x0; x--) { const int p = y * stride + x; if (m[p]) d[p] = (float)min(min(min(min((double)d[p], d[p + 1] + 1.0), d[p + stride] + 1.0), d[p + stride + 1] + B), d[p + stride - 1] + B); }
}

/** 칸의 표시. EDGE: 창 끝, NEAR: 관절 가까이, DISC: 관절 원 안. */
enum : u8 { EDGE = 1, NEAR = 2, DISC = 4 };
static struct { int n, stride; double st, half, pxPer; Alpha child; float *P; u8 *place, *bg, *hole, *drawn, *known; int *cells; float *d; double *pos; } H;
/** 자식 그림이 그 칸을 반 넘게 덮는지: 0 아님, 1 덮음, 2 아직 안 봄. */
enum : u8 { UNKNOWN = 2 };

/** 한 관절. 부모 그림은 각도와 상관없어서 한 번만 만든다. (jx, jy)는 관절의 자리, scale은 부모의 배율. n칸을 st 간격으로 잰다. */
API(hole_setup) void hole_setup(int n, double st, double half, double width, double pxPer, double jx, double jy, double scale,
  const u8 *parent, double px, double py, int pw, int ph, const u8 *child, double cx, double cy, int cw, int ch) {
  const size_t N = (size_t)(n + 2) * (n + 2);
  H.n = n; H.stride = n + 2; H.st = st; H.half = half; H.pxPer = pxPer; H.child = alphaOf(child, cx, cy, cw, ch);
  const Alpha A = alphaOf(parent, px, py, pw, ph);
  H.P = take<float>(N); H.place = zeros<u8>(N); H.bg = zeros<u8>(N); H.hole = zeros<u8>(N); H.drawn = zeros<u8>(N); H.known = take<u8>(N); H.cells = take<int>((size_t)n * n); H.d = zeros<float>(N); H.pos = take<double>(n);
  for (int i = 0; i < n; i++) H.pos[i] = (i + 0.5) * st - half;
  const double rDisc = 0.45 * width;
  for (int y = 0; y < n; y++) {
    const double Y = H.pos[y], v = (jy + Y) / scale - A.y - 0.5;
    for (int x = 0; x < n; x++) {
      const double X = H.pos[x], r2 = X * X + Y * Y; const int p = (y + 1) * H.stride + x + 1;
      H.P[p] = at(A, (jx + X) / scale - A.x - 0.5, v);
      H.place[p] = (x == 0 || y == 0 || x == n - 1 || y == n - 1 ? EDGE : 0) | (r2 <= width * width * 0.25 ? NEAR : 0) | (r2 <= rDisc * rDisc ? DISC : 0);
    }
  }
}

/** 각도 하나. O는 관절의 자리, (ux, uy)와 (vx, vy)는 가로와 세로로 한 걸음 갈 때 자식 시트에서 움직이는 만큼. best: 지름, 각도, x, y, 그려진 구멍의 지름. */
API(hole_angle) void hole_angle(double deg, double ox, double oy, double ux, double uy, double vx, double vy, double *best) {
  const int n = H.n, S = H.stride; const Alpha &C = H.child;
  auto child = [&](int x, int y) { const double X = H.pos[x], Y = H.pos[y]; return at(C, ox + ux * X + vx * Y - C.x - 0.5, oy + uy * X + vy * Y - C.y - 0.5); };
  for (int y = 0; y < n; y++) {
    u8 *bg = H.bg + (y + 1) * S + 1, *known = H.known + (y + 1) * S + 1; const float *P = H.P + (y + 1) * S + 1;
    for (int x = 0; x < n; x++) {
      // 부모가 반 넘게 덮은 칸은 자식이 어떻든 비치지 않는다.
      if (P[x] >= 0.5) { bg[x] = 0; known[x] = UNKNOWN; continue; }
      const double c = child(x, y);
      bg[x] = 1 - (1 - (double)P[x]) * (1 - c) < 0.5; known[x] = c >= 0.5;
    }
  }
  bool any = false, drawn = false; int x0 = n, y0 = n, x1 = 0, y1 = 0;
  auto put = [&](u8 *m, int p) { m[p] = 1; const int x = p % S, y = p / S; x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y); };
  // bg의 1은 비치는 칸, 3은 비치고 이미 본 칸.
  for (int y = 1; y <= n; y++) for (int x = 1; x <= n; x++) {
    // 창 끝의 칸에서는 시작하지 않는다. 거기서 시작하면 그 칸만 본 것이 되고, 바로 안쪽의 틈은 창 끝에 닿은 줄 모른 채 막힌 구멍으로 남는다 (위로 트인 틈).
    // 창 끝의 칸은 안쪽 이웃이 하나뿐이라, 안쪽에서 시작하면 어느 덩어리든 제 끝을 만난다.
    const int q = y * S + x; if (H.bg[q] != 1 || H.place[q] & EDGE) continue;
    // 뒤가 비치는 덩어리 하나. 창 끝에 닿으면 바깥이다. 창 끝의 칸에서는 더 나아가지 않는다.
    int top = 0, end = 0; u8 seen = 0; int *cells = H.cells;
    cells[end++] = q; H.bg[q] = 3;
    while (top < end) {
      const int p = cells[top++]; const u8 f = H.place[p]; seen |= f;
      if (f & EDGE) continue;
      const int next[4] = {p - 1, p + 1, p - S, p + S};
      for (int k : next) if (H.bg[k] == 1) { H.bg[k] = 3; cells[end++] = k; }
    }
    // JavaScript 때와 같이, 창 끝의 칸은 관절 가까이인지 보지 않는다. 창은 관절 폭의 2.2배라 끝이 가까이일 일도 없다.
    if (seen & EDGE || !(seen & NEAR)) continue;
    // 둘레가 한 파츠로만 이루어진 구멍은 그 파츠 안에 그려진 것이다 (뚫린 갑옷). 관절 원 안이면 그래도 센다.
    int ring = 0, rp = 0, rc = 0;
    for (int i = 0; i < end; i++) {
      const int p = cells[i], next[4] = {p - 1, p + 1, p - S, p + S};
      for (int k : next) if (!H.bg[k]) { ring++; if (H.P[k] >= 0.5) rp++; if (H.known[k] == UNKNOWN) H.known[k] = child(k % S - 1, k / S - 1) >= 0.5; if (H.known[k]) rc++; }
    }
    const bool single = (rp >= ring * 0.98 && rc <= ring * 0.02) || (rc >= ring * 0.98 && rp <= ring * 0.02);
    for (int i = 0; i < end; i++) put(single ? H.drawn : H.hole, cells[i]);
    if (single) drawn = true; else any = true;
  }
  for (int y = 1; y <= n; y++) for (int x = 1; x <= n; x++) { const int p = y * S + x; if (H.place[p] & DISC && H.bg[p]) { put(H.hole, p); any = true; } }
  if (any) {
    depth(H.hole, H.d, S, x0, y0, x1, y1);
    for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) { const double d = H.d[y * S + x], v = d ? (2 * d - 0.5) * H.pxPer : 0; if (v > best[0]) { best[0] = v; best[1] = deg; best[2] = H.pos[x - 1]; best[3] = H.pos[y - 1]; } }
  }
  if (drawn) {
    depth(H.drawn, H.d, S, x0, y0, x1, y1);
    for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) { const double d = H.d[y * S + x]; best[4] = max(best[4], d ? (2 * d - 0.5) * H.pxPer : 0); }
  }
  // 다음 각도를 위해 쓴 곳만 지운다.
  if (any || drawn) for (int y = y0; y <= y1; y++) { __builtin_memset(H.hole + y * S + x0, 0, x1 - x0 + 1); __builtin_memset(H.drawn + y * S + x0, 0, x1 - x0 + 1); __builtin_memset(H.d + y * S + x0, 0, (x1 - x0 + 1) * sizeof(float)); }
}
