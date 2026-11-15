#include "fourier_core.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

static inline int all_finite_xy(const double* pts_xy, int32_t n_pts) {
  if (!pts_xy || n_pts < 0 || n_pts > INT32_MAX / 2) return 0;
  const int32_t total = n_pts * 2;
  for (int32_t i = 0; i < total; i++) {
    if (!isfinite(pts_xy[i])) return 0;
  }
  return 1;
}

static inline double dist2_pt(double x0, double y0, double x1, double y1) {
  const double dx = x1 - x0;
  const double dy = y1 - y0;
  return dx * dx + dy * dy;
}

static inline double dist_pt(double x0, double y0, double x1, double y1) {
  const double dx = x1 - x0;
  const double dy = y1 - y0;
  return hypot(dx, dy);
}

static inline void seg_entry_pt(
    const double* start_xy,
    const double* end_xy,
    int32_t idx,
    uint8_t rev,
    double* ox,
    double* oy) {
  const int32_t off = idx * 2;
  if (rev) {
    *ox = end_xy[off];
    *oy = end_xy[off + 1];
  } else {
    *ox = start_xy[off];
    *oy = start_xy[off + 1];
  }
}

static inline void seg_exit_pt(
    const double* start_xy,
    const double* end_xy,
    int32_t idx,
    uint8_t rev,
    double* ox,
    double* oy) {
  const int32_t off = idx * 2;
  if (rev) {
    *ox = start_xy[off];
    *oy = start_xy[off + 1];
  } else {
    *ox = end_xy[off];
    *oy = end_xy[off + 1];
  }
}

static double tour_jump_cost(
    int32_t n,
    const int32_t* order,
    const uint8_t* rev,
    const double* start_xy,
    const double* end_xy) {
  if (n <= 1) return 0.0;
  double total = 0.0;
  for (int32_t i = 0; i < n; i++) {
    const int32_t next_i = (i + 1) % n;
    double ax = 0.0, ay = 0.0, bx = 0.0, by = 0.0;
    seg_exit_pt(start_xy, end_xy, order[i], rev[i], &ax, &ay);
    seg_entry_pt(start_xy, end_xy, order[next_i], rev[next_i], &bx, &by);
    total += dist_pt(ax, ay, bx, by);
  }
  return total;
}

int fc_tsp_order_segments(
    int32_t n_segs,
    const double* start_xy,
    const double* end_xy,
    int32_t max_2opt_passes,
    int32_t* out_order,
    uint8_t* out_reverse,
    double* out_raw_dist,
    double* out_opt_dist) {
  if (n_segs <= 0 || !start_xy || !end_xy || !out_order || !out_reverse) {
    return -1;
  }
  if (!all_finite_xy(start_xy, n_segs) || !all_finite_xy(end_xy, n_segs)) {
    return -1;
  }

  for (int32_t i = 0; i < n_segs; i++) {
    out_order[i] = i;
    out_reverse[i] = 0;
  }

  const double raw_d = tour_jump_cost(n_segs, out_order, out_reverse, start_xy, end_xy);
  if (out_raw_dist) *out_raw_dist = raw_d;

  if (n_segs == 1) {
    if (out_opt_dist) *out_opt_dist = 0.0;
    return 0;
  }

  uint8_t* used = (uint8_t*)calloc((size_t)n_segs, sizeof(uint8_t));
  int32_t* order = (int32_t*)calloc((size_t)n_segs, sizeof(int32_t));
  uint8_t* rev = (uint8_t*)calloc((size_t)n_segs, sizeof(uint8_t));
  if (!used || !order || !rev) {
    free(used);
    free(order);
    free(rev);
    return -2;
  }

  /* 1. Vecino mas cercano bidireccional (evalua entrada normal e invertida) */
  order[0] = 0;
  rev[0] = 0;
  used[0] = 1;
  double cur_x = end_xy[0];
  double cur_y = end_xy[1];

  for (int32_t step = 1; step < n_segs; step++) {
    int32_t best_j = -1;
    uint8_t best_rev = 0;
    double best_d2 = INFINITY;

    for (int32_t j = 0; j < n_segs; j++) {
      if (used[j]) continue;
      const int32_t off = j * 2;
      const double ds = dist2_pt(cur_x, cur_y, start_xy[off], start_xy[off + 1]);
      if (best_j < 0 || ds < best_d2) {
        best_d2 = ds;
        best_j = j;
        best_rev = 0;
      }
      const double de = dist2_pt(cur_x, cur_y, end_xy[off], end_xy[off + 1]);
      if (de < best_d2) {
        best_d2 = de;
        best_j = j;
        best_rev = 1;
      }
    }

    if (best_j < 0) {
      free(used);
      free(order);
      free(rev);
      return -1;
    }
    used[best_j] = 1;
    order[step] = best_j;
    rev[step] = best_rev;
    seg_exit_pt(start_xy, end_xy, best_j, best_rev, &cur_x, &cur_y);
  }

  /* 2. Optimizacion 2-opt bidireccional: al invertir subruta [i+1..j], cada
     segmento en ese rango cambia su direccion de recorrido (rev ^= 1). */
  const int32_t passes_limit = max_2opt_passes > 0 ? max_2opt_passes : 32;
  if (n_segs >= 4) {
    for (int32_t pass = 0; pass < passes_limit; pass++) {
      int improved = 0;

      for (int32_t i = 0; i < n_segs - 1; i++) {
        const int32_t i1 = i + 1;
        for (int32_t j = i + 2; j < n_segs; j++) {
          const int32_t j1 = (j + 1) % n_segs;
          if (j1 == i) continue;

          double ax = 0, ay = 0, bx = 0, by = 0;
          double cx = 0, cy = 0, dx = 0, dy = 0;
          seg_exit_pt(start_xy, end_xy, order[i], rev[i], &ax, &ay);
          seg_entry_pt(start_xy, end_xy, order[i1], rev[i1], &bx, &by);
          seg_exit_pt(start_xy, end_xy, order[j], rev[j], &cx, &cy);
          seg_entry_pt(start_xy, end_xy, order[j1], rev[j1], &dx, &dy);

          const double cur_cost = dist_pt(ax, ay, bx, by) + dist_pt(cx, cy, dx, dy);

          /* Nueva entrada tras invertir [i1..j]: order[j] con rev[j]^1;
             nueva salida hacia j1: order[i1] con rev[i1]^1. */
          double new_bx = 0, new_by = 0, new_cx = 0, new_cy = 0;
          seg_entry_pt(start_xy, end_xy, order[j], rev[j] ^ 1, &new_bx, &new_by);
          seg_exit_pt(start_xy, end_xy, order[i1], rev[i1] ^ 1, &new_cx, &new_cy);
          const double new_cost = dist_pt(ax, ay, new_bx, new_by) + dist_pt(new_cx, new_cy, dx, dy);

          if (isfinite(new_cost) && (!isfinite(cur_cost) || new_cost + 1e-9 < cur_cost)) {
            int32_t lo = i1;
            int32_t hi = j;
            while (lo < hi) {
              const int32_t tmp_id = order[lo];
              const uint8_t tmp_rv = rev[lo];
              order[lo] = order[hi];
              rev[lo] = rev[hi] ^ 1;
              order[hi] = tmp_id;
              rev[hi] = tmp_rv ^ 1;
              lo++;
              hi--;
            }
            if (lo == hi) {
              rev[lo] ^= 1;
            }
            improved = 1;
          }
        }
      }

      /* 3. Ajuste fino de orientacion individual por segmento */
      for (int32_t idx = 0; idx < n_segs; idx++) {
        const int32_t prev = (idx - 1 + n_segs) % n_segs;
        const int32_t next = (idx + 1) % n_segs;
        double px = 0, py = 0, nx = 0, ny = 0;
        double in0x = 0, in0y = 0, out0x = 0, out0y = 0;
        double in1x = 0, in1y = 0, out1x = 0, out1y = 0;
        seg_exit_pt(start_xy, end_xy, order[prev], rev[prev], &px, &py);
        seg_entry_pt(start_xy, end_xy, order[next], rev[next], &nx, &ny);

        seg_entry_pt(start_xy, end_xy, order[idx], rev[idx], &in0x, &in0y);
        seg_exit_pt(start_xy, end_xy, order[idx], rev[idx], &out0x, &out0y);
        seg_entry_pt(start_xy, end_xy, order[idx], rev[idx] ^ 1, &in1x, &in1y);
        seg_exit_pt(start_xy, end_xy, order[idx], rev[idx] ^ 1, &out1x, &out1y);

        const double c0 = dist_pt(px, py, in0x, in0y) + dist_pt(out0x, out0y, nx, ny);
        const double c1 = dist_pt(px, py, in1x, in1y) + dist_pt(out1x, out1y, nx, ny);
        if (isfinite(c1) && (!isfinite(c0) || c1 + 1e-9 < c0)) {
          rev[idx] ^= 1;
          improved = 1;
        }
      }

      if (!improved) break;
    }
  }

  memcpy(out_order, order, (size_t)n_segs * sizeof(int32_t));
  memcpy(out_reverse, rev, (size_t)n_segs * sizeof(uint8_t));
  if (out_opt_dist) {
    *out_opt_dist = tour_jump_cost(n_segs, out_order, out_reverse, start_xy, end_xy);
  }

  free(used);
  free(order);
  free(rev);
  return 0;
}

static double perp_dist_sq(double px, double py, double ax, double ay, double bx, double by) {
  const double dx = bx - ax;
  const double dy = by - ay;
  const double len2 = dx * dx + dy * dy;
  if (len2 <= 1e-18) return dist2_pt(px, py, ax, ay);
  double t = ((px - ax) * dx + (py - ay) * dy) / len2;
  if (t < 0.0) t = 0.0;
  else if (t > 1.0) t = 1.0;
  const double projx = ax + t * dx;
  const double projy = ay + t * dy;
  return dist2_pt(px, py, projx, projy);
}

static int32_t rdp_open_indices(
    const double* pts_xy,
    int32_t n_pts,
    double eps,
    uint8_t* keep) {
  if (n_pts <= 2) {
    for (int32_t i = 0; i < n_pts; i++) keep[i] = 1;
    return 0;
  }

  int32_t* stack_lo = (int32_t*)malloc((size_t)n_pts * sizeof(int32_t));
  int32_t* stack_hi = (int32_t*)malloc((size_t)n_pts * sizeof(int32_t));
  if (!stack_lo || !stack_hi) {
    free(stack_lo);
    free(stack_hi);
    return -1;
  }

  memset(keep, 0, (size_t)n_pts);
  keep[0] = 1;
  keep[n_pts - 1] = 1;

  int32_t sp = 0;
  stack_lo[sp] = 0;
  stack_hi[sp] = n_pts - 1;
  sp++;
  const double eps2 = eps * eps;

  while (sp > 0) {
    sp--;
    const int32_t lo = stack_lo[sp];
    const int32_t hi = stack_hi[sp];
    if (hi - lo <= 1) continue;

    const double ax = pts_xy[lo * 2];
    const double ay = pts_xy[lo * 2 + 1];
    const double bx = pts_xy[hi * 2];
    const double by = pts_xy[hi * 2 + 1];

    double max_d2 = -1.0;
    int32_t best_idx = -1;
    for (int32_t i = lo + 1; i < hi; i++) {
      const double d2 = perp_dist_sq(pts_xy[i * 2], pts_xy[i * 2 + 1], ax, ay, bx, by);
      if (d2 > max_d2) {
        max_d2 = d2;
        best_idx = i;
      }
    }

    if (best_idx > lo && max_d2 > eps2) {
      keep[best_idx] = 1;
      stack_lo[sp] = lo;
      stack_hi[sp] = best_idx;
      sp++;
      stack_lo[sp] = best_idx;
      stack_hi[sp] = hi;
      sp++;
    }
  }

  free(stack_lo);
  free(stack_hi);
  return 0;
}

int32_t fc_rdp_simplify(
    const double* pts_xy,
    int32_t n_pts,
    double epsilon,
    int32_t is_closed,
    double* out_xy,
    int32_t max_out_pts) {
  if (!pts_xy || n_pts <= 0 || !out_xy || max_out_pts <= 0 || !isfinite(epsilon) ||
      !all_finite_xy(pts_xy, n_pts)) {
    return -1;
  }

  if (n_pts <= (is_closed ? 4 : 2) || epsilon <= 0.0) {
    const int32_t copy_n = n_pts < max_out_pts ? n_pts : max_out_pts;
    memcpy(out_xy, pts_xy, (size_t)copy_n * 2 * sizeof(double));
    return copy_n;
  }

  if (is_closed) {
    /* Dividir el ciclo entre dos antipodales del punto 0 para preservar simetria */
    const double x0 = pts_xy[0];
    const double y0 = pts_xy[1];
    int32_t split_idx = n_pts / 2;
    double max_d2 = -1.0;
    for (int32_t i = 1; i < n_pts; i++) {
      const double d2 = dist2_pt(x0, y0, pts_xy[i * 2], pts_xy[i * 2 + 1]);
      if (d2 > max_d2) {
        max_d2 = d2;
        split_idx = i;
      }
    }
    if (split_idx < 1) split_idx = 1;
    if (split_idx >= n_pts - 1) split_idx = n_pts - 2;

    const int32_t n1 = split_idx + 1;
    const int32_t n2 = (n_pts - split_idx) + 1;
    double* buf2 = (double*)malloc((size_t)n2 * 2 * sizeof(double));
    uint8_t* keep1 = (uint8_t*)malloc((size_t)n1);
    uint8_t* keep2 = (uint8_t*)malloc((size_t)n2);
    if (!buf2 || !keep1 || !keep2) {
      free(buf2);
      free(keep1);
      free(keep2);
      return -2;
    }

    for (int32_t i = 0; i < n_pts - split_idx; i++) {
      buf2[i * 2] = pts_xy[(split_idx + i) * 2];
      buf2[i * 2 + 1] = pts_xy[(split_idx + i) * 2 + 1];
    }
    buf2[(n2 - 1) * 2] = pts_xy[0];
    buf2[(n2 - 1) * 2 + 1] = pts_xy[1];

    if (rdp_open_indices(pts_xy, n1, epsilon, keep1) != 0 ||
        rdp_open_indices(buf2, n2, epsilon, keep2) != 0) {
      free(buf2);
      free(keep1);
      free(keep2);
      return -2;
    }

    int32_t out_n = 0;
    for (int32_t i = 0; i < n1; i++) {
      if (keep1[i]) {
        if (out_n >= max_out_pts) { out_n = -3; break; }
        out_xy[out_n * 2] = pts_xy[i * 2];
        out_xy[out_n * 2 + 1] = pts_xy[i * 2 + 1];
        out_n++;
      }
    }
    if (out_n >= 0) {
      for (int32_t i = 1; i < n2 - 1; i++) {
        if (keep2[i]) {
          if (out_n >= max_out_pts) { out_n = -3; break; }
          out_xy[out_n * 2] = buf2[i * 2];
          out_xy[out_n * 2 + 1] = buf2[i * 2 + 1];
          out_n++;
        }
      }
    }

    free(buf2);
    free(keep1);
    free(keep2);
    if (out_n < 0) return out_n;
    if (out_n < 3) {
      const int32_t fb = n_pts < max_out_pts ? n_pts : max_out_pts;
      memcpy(out_xy, pts_xy, (size_t)fb * 2 * sizeof(double));
      return fb;
    }
    return out_n;
  }

  uint8_t* keep = (uint8_t*)malloc((size_t)n_pts);
  if (!keep) return -2;
  if (rdp_open_indices(pts_xy, n_pts, epsilon, keep) != 0) {
    free(keep);
    return -2;
  }

  int32_t out_n = 0;
  for (int32_t i = 0; i < n_pts; i++) {
    if (keep[i]) {
      if (out_n >= max_out_pts) {
        free(keep);
        return -3;
      }
      out_xy[out_n * 2] = pts_xy[i * 2];
      out_xy[out_n * 2 + 1] = pts_xy[i * 2 + 1];
      out_n++;
    }
  }
  free(keep);
  return out_n;
}

int32_t fc_chaikin_smooth(
    const double* pts_xy,
    int32_t n_pts,
    int32_t passes,
    int32_t is_closed,
    double* out_xy,
    int32_t max_out_pts) {
  if (!pts_xy || n_pts <= 0 || passes < 0 || !out_xy || max_out_pts < n_pts ||
      max_out_pts > INT32_MAX / 2 || !all_finite_xy(pts_xy, n_pts)) {
    return -1;
  }
  if (passes == 0 || n_pts < 3) {
    memcpy(out_xy, pts_xy, (size_t)n_pts * 2 * sizeof(double));
    return n_pts;
  }

  const int32_t cap = max_out_pts;
  double* a = (double*)malloc((size_t)cap * 2 * sizeof(double));
  double* b = (double*)malloc((size_t)cap * 2 * sizeof(double));
  if (!a || !b) {
    free(a);
    free(b);
    return -2;
  }

  memcpy(a, pts_xy, (size_t)n_pts * 2 * sizeof(double));
  int32_t cur_n = n_pts;

  for (int32_t p = 0; p < passes; p++) {
    int32_t next_n = 0;
    if (is_closed) {
      if (cur_n > cap / 2) {
        free(a);
        free(b);
        return -3;
      }
      for (int32_t i = 0; i < cur_n; i++) {
        const int32_t j = (i + 1) % cur_n;
        const double x0 = a[i * 2], y0 = a[i * 2 + 1];
        const double x1 = a[j * 2], y1 = a[j * 2 + 1];
        b[next_n * 2] = 0.75 * x0 + 0.25 * x1;
        b[next_n * 2 + 1] = 0.75 * y0 + 0.25 * y1;
        next_n++;
        b[next_n * 2] = 0.25 * x0 + 0.75 * x1;
        b[next_n * 2 + 1] = 0.25 * y0 + 0.75 * y1;
        next_n++;
      }
    } else {
      if (cap < 2 || cur_n - 1 > (cap - 2) / 2) {
        free(a);
        free(b);
        return -3;
      }
      b[0] = a[0];
      b[1] = a[1];
      next_n = 1;
      for (int32_t i = 0; i < cur_n - 1; i++) {
        const double x0 = a[i * 2], y0 = a[i * 2 + 1];
        const double x1 = a[(i + 1) * 2], y1 = a[(i + 1) * 2 + 1];
        b[next_n * 2] = 0.75 * x0 + 0.25 * x1;
        b[next_n * 2 + 1] = 0.75 * y0 + 0.25 * y1;
        next_n++;
        b[next_n * 2] = 0.25 * x0 + 0.75 * x1;
        b[next_n * 2 + 1] = 0.25 * y0 + 0.75 * y1;
        next_n++;
      }
      b[next_n * 2] = a[(cur_n - 1) * 2];
      b[next_n * 2 + 1] = a[(cur_n - 1) * 2 + 1];
      next_n++;
    }
    memcpy(a, b, (size_t)next_n * 2 * sizeof(double));
    cur_n = next_n;
  }

  memcpy(out_xy, a, (size_t)cur_n * 2 * sizeof(double));
  free(a);
  free(b);
  return cur_n;
}

static int cmp_epicycle_desc(const void* pa, const void* pb) {
  const FcEpicycle* a = (const FcEpicycle*)pa;
  const FcEpicycle* b = (const FcEpicycle*)pb;
  const int a_nan = isnan(a->amp);
  const int b_nan = isnan(b->amp);
  if (a_nan || b_nan) return a_nan - b_nan;
  if (b->amp > a->amp) return 1;
  if (b->amp < a->amp) return -1;
  return 0;
}

int32_t fc_fft_2d_epicycles(
    const double* pts_xy,
    int32_t n_pts,
    FcEpicycle* out_sorted,
    double* out_total_energy) {
  if (!pts_xy || n_pts < 2 || !out_sorted || !all_finite_xy(pts_xy, n_pts)) return -1;
  /* Verificar potencia de 2 */
  if ((n_pts & (n_pts - 1)) != 0) return -1;

  double* re = (double*)malloc((size_t)n_pts * sizeof(double));
  double* im = (double*)malloc((size_t)n_pts * sizeof(double));
  if (!re || !im) {
    free(re);
    free(im);
    return -2;
  }

  for (int32_t i = 0; i < n_pts; i++) {
    re[i] = pts_xy[i * 2];
    im[i] = pts_xy[i * 2 + 1];
  }

  /* Permutacion bit-reversal */
  for (int32_t i = 1, j = 0; i < n_pts; i++) {
    int32_t bit = n_pts >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const double tr = re[i];
      const double ti = im[i];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = tr;
      im[j] = ti;
    }
  }

  /* FFT Cooley-Tukey iterativa */
  for (int32_t len = 2; len <= n_pts; len <<= 1) {
    const double ang = (-2.0 * M_PI) / (double)len;
    const double wlen_re = cos(ang);
    const double wlen_im = sin(ang);
    const int32_t half = len >> 1;

    for (int32_t i = 0; i < n_pts; i += len) {
      double w_re = 1.0;
      double w_im = 0.0;
      for (int32_t j = 0; j < half; j++) {
        const int32_t idx_even = i + j;
        const int32_t idx_odd = idx_even + half;
        const double u_re = re[idx_even];
        const double u_im = im[idx_even];
        const double o_re = re[idx_odd];
        const double o_im = im[idx_odd];
        const double v_re = o_re * w_re - o_im * w_im;
        const double v_im = o_re * w_im + o_im * w_re;

        re[idx_even] = u_re + v_re;
        im[idx_even] = u_im + v_im;
        re[idx_odd] = u_re - v_re;
        im[idx_odd] = u_im - v_im;

        const double next_w_re = w_re * wlen_re - w_im * wlen_im;
        w_im = w_re * wlen_im + w_im * wlen_re;
        w_re = next_w_re;
      }
    }
  }

  const double inv_n = 1.0 / (double)n_pts;
  double total_energy = 0.0;
  for (int32_t idx = 0; idx < n_pts; idx++) {
    const int32_t k = idx <= (n_pts / 2) ? idx : idx - n_pts;
    const double cr = re[idx] * inv_n;
    const double ci = im[idx] * inv_n;
    const double amp = hypot(cr, ci);
    out_sorted[idx].k = k;
    out_sorted[idx].re = cr;
    out_sorted[idx].im = ci;
    out_sorted[idx].amp = amp;
    out_sorted[idx].phase = atan2(ci, cr);
    total_energy += cr * cr + ci * ci;
  }

  if (out_total_energy) *out_total_energy = total_energy;
  qsort(out_sorted, (size_t)n_pts, sizeof(FcEpicycle), cmp_epicycle_desc);

  free(re);
  free(im);
  return n_pts;
}
