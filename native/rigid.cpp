// 붙이는 관절의 자리를 고를 때 성글게 재는 값 (구멍, 숨어야 할 끝, 덮은 몫, 윤곽 패임). 점수와 판정은 src/solve/checks.ts에 있다.
#include "base.h"

/** zero[p] === 1인 칸까지의 거리 (체스판 근사). */
static float *distTo(const u8 *zero, int n) {
  float *d = take<float>((size_t)n * n); const double B = 1.4142;
  for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) {
    const int p = y * n + x; if (zero[p]) { d[p] = 0; continue; }
    double v = 1e6;
    if (x > 0) v = min(v, d[p - 1] + 1.0);
    if (y > 0) { v = min(v, d[p - n] + 1.0); if (x > 0) v = min(v, d[p - n - 1] + B); if (x < n - 1) v = min(v, d[p - n + 1] + B); }
    d[p] = (float)v;
  }
  for (int y = n - 1; y >= 0; y--) for (int x = n - 1; x >= 0; x--) {
    const int p = y * n + x; double v = d[p];
    if (x < n - 1) v = min(v, d[p + 1] + 1.0);
    if (y < n - 1) { v = min(v, d[p + n] + 1.0); if (x < n - 1) v = min(v, d[p + n + 1] + B); if (x > 0) v = min(v, d[p + n - 1] + B); }
    d[p] = (float)v;
  }
  return d;
}
/** 반지름 rho로 닫기(팽창 후 침식)한 뒤 새로 채워진 칸. */
static u8 *closingFill(const u8 *m, int n, double rho) {
  const int N = n * n; u8 *out = take<u8>(N), *notDil = take<u8>(N);
  const float *a = distTo(m, n); for (int p = 0; p < N; p++) notDil[p] = a[p] > rho;
  const float *b = distTo(notDil, n); for (int p = 0; p < N; p++) out[p] = !m[p] && b[p] > rho;
  return out;
}
static inline bool maskAt(const u8 *m, const Box &b, double x, double y) {
  const double px = floor(x - b.x), py = floor(y - b.y);
  return px >= 0 && py >= 0 && px < b.w && py < b.h && m[(int)py * b.w + (int)px] == 1;
}

/** src/solve/checks.ts가 이 차례로 double을 적어 준다. (a, b, tx, ty)는 자식을 놓는 변환: 배율, cos, sin, 옮김. */
struct Rigid {
  double w, res, half, jx, jy, parentScale; double s, cos, sin, tx, ty;
  double parentX, parentY, parentW, parentH, childX, childY, childW, childH;
  double childInFront, childDx, childDy, hasParentDir, parentDx, parentDy, contour, gapLimit, exposedLimit, contourLimit;
};
API(rigid_scan) void rigid_scan(const Rigid *q, int n, const u8 *parent, const u8 *child, const double *angles, int count, double *out) {
  const int N = n * n; const double w = q->w, res = q->res, PI = 3.141592653589793;
  const Box pb = {q->parentX, q->parentY, (int)q->parentW, (int)q->parentH}, cb = {q->childX, q->childY, (int)q->childW, (int)q->childH};
  const double rDisc = 0.45 * w, rEnd = 0.5 * w, pxArea = 1 / (res * res), rho = max(2.0, 0.18 * w * res);
  double *pos = take<double>(n); for (int i = 0; i < n; i++) pos[i] = (i + 0.5) / res - q->half;
  u8 *P = take<u8>(N), *C = take<u8>(N), *E = take<u8>(N), *U = take<u8>(N);
  for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) P[y * n + x] = maskAt(parent, pb, (q->jx + pos[x]) / q->parentScale, (q->jy + pos[y]) / q->parentScale);
  auto render = [&](double deg) {
    const double r = -deg * PI / 180, c = js_cos(r), s = js_sin(r);
    for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) {
      const double vx = pos[x], vy = pos[y], dx = (q->jx + c * vx - s * vy - q->tx) / q->s, dy = (q->jy + s * vx + c * vy - q->ty) / q->s;
      C[y * n + x] = maskAt(child, cb, q->cos * dx + q->sin * dy, -q->sin * dx + q->cos * dy);
    }
  };
  const u8 *own = q->contour ? closingFill(P, n, rho) : nullptr;
  double gapMax = 0, expMax = 0, contourMax = 0, worstAngle = 0, worst = -1; int discN = 0, coverP = 0, coverC = 0;
  for (int a = 0; a < count; a++) {
    const double deg = angles[a], rr = deg * PI / 180, co = js_cos(rr), si = js_sin(rr);
    const double dx = co * q->childDx - si * q->childDy, dy = si * q->childDx + co * q->childDy;
    render(deg); __builtin_memset(E, 0, N);
    int gap = 0, exposed = 0, disc = 0, cP = 0, cC = 0;
    for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) {
      const double vx = pos[x], vy = pos[y], d2 = vx * vx + vy * vy; const int p = y * n + x;
      if (d2 <= rDisc * rDisc) { disc++; cP += P[p]; cC += C[p]; if (!P[p] && !C[p]) gap++; }
      // 자식이 뒤: 자식의 관절 너머 끝은 부모에 가려져야 한다.
      if (!q->childInFront) E[p] = C[p] && !P[p] && vx * dx + vy * dy < 0;
      // 자식이 앞이고 부모가 여기서 끝남: 부모의 관절 너머 끝은 자식에 가려져야 한다.
      else if (q->hasParentDir) E[p] = P[p] && !C[p] && vx * q->parentDx + vy * q->parentDy < 0 && d2 > rEnd * rEnd * 0.25;
    }
    // 가장자리 한 줄은 뺀다: 외곽선의 번짐 때문에 생기는 한 픽셀 띠는 보이지 않고, 작은 그림에서 값을 흔든다.
    for (int y = 1; y < n - 1; y++) for (int x = 1; x < n - 1; x++) { const int p = y * n + x; exposed += E[p] & E[p - 1] & E[p + 1] & E[p - n] & E[p + n]; }
    if (fabs(deg) < 1e-6) { discN = disc; coverP = cP; coverC = cC; }
    const double gapF = gap / (double)max(1, disc), expF = exposed * pxArea / (w * w); double contour = 0;
    if (own) {
      const u32 here = mark();
      for (int p = 0; p < N; p++) U[p] = P[p] | C[p];
      const u8 *fU = closingFill(U, n, rho), *fC = closingFill(C, n, rho); int area = 0;
      for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) { const int p = y * n + x; if (fU[p] && !own[p] && !fC[p] && pos[x] * pos[x] + pos[y] * pos[y] <= w * w) area++; }
      contour = area * pxArea / (2 * rho / res) / w; release(here);
    }
    const double bad = gapF / q->gapLimit + expF / q->exposedLimit + contour / q->contourLimit;
    if (bad > worst) { worst = bad; worstAngle = deg; }
    gapMax = max(gapMax, gapF); expMax = max(expMax, expF); contourMax = max(contourMax, contour);
  }
  // 관절점이 두 파츠 가장자리에서 얼마나 안쪽인지.
  render(0);
  const int mid = n / 2 * n + n / 2; u8 *notP = take<u8>(N), *notC = take<u8>(N);
  for (int p = 0; p < N; p++) { notP[p] = !P[p]; notC[p] = !C[p]; }
  const double r[8] = {gapMax, expMax, contourMax, worstAngle, (double)discN, (double)coverP, (double)coverC, min((double)distTo(notP, n)[mid], (double)distTo(notC, n)[mid])};
  for (int i = 0; i < 8; i++) out[i] = r[i];
}
