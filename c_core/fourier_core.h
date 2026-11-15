#ifndef FOURIER_CORE_H
#define FOURIER_CORE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  int32_t k;
  double re;
  double im;
  double amp;
  double phase;
} FcEpicycle;

/**
 * Ordena segmentos 2D usando Vecino Mas Cercano + optimizacion 2-opt bidireccional
 * (soporta inversion S->E <-> E->S en cada segmento para minimizar saltos totales).
 * Retorna 0 en exito, <0 en argumentos invalidos o error de memoria.
 */
int fc_tsp_order_segments(
    int32_t n_segs,
    const double* start_xy,
    const double* end_xy,
    int32_t max_2opt_passes,
    int32_t* out_order,
    uint8_t* out_reverse,
    double* out_raw_dist,
    double* out_opt_dist);

/**
 * Simplificacion Ramer-Douglas-Peucker iterativa (sin riesgo de desbordamiento de pila).
 * pts_xy: arreglo [x0, y0, x1, y1, ...] de longitud 2 * n_pts.
 * is_closed: 1 para contorno cerrado, 0 para polilinea abierta.
 * Retorna cantidad de puntos escritos en out_xy (>= 2 si n_pts >= 2), o <0 en error.
 */
int32_t fc_rdp_simplify(
    const double* pts_xy,
    int32_t n_pts,
    double epsilon,
    int32_t is_closed,
    double* out_xy,
    int32_t max_out_pts);

/**
 * Suavizado Chaikin ciclico o abierto sobre arreglo [x0, y0, ...].
 * Retorna puntos escritos en out_xy o <0 si el buffer es insuficiente.
 */
int32_t fc_chaikin_smooth(
    const double* pts_xy,
    int32_t n_pts,
    int32_t passes,
    int32_t is_closed,
    double* out_xy,
    int32_t max_out_pts);

/**
 * FFT 2D compleja Radix-2 Cooley-Tukey (N potencia de 2) ordenada por magnitud |c_k|
 * descendente, junto con la energia total de Parseval sum(|c_k|^2).
 * Retorna N en exito o <0 en argumentos invalidos (por ejemplo, N no potencia de 2).
 */
int32_t fc_fft_2d_epicycles(
    const double* pts_xy,
    int32_t n_pts,
    FcEpicycle* out_sorted,
    double* out_total_energy);

#ifdef __cplusplus
}
#endif

#endif /* FOURIER_CORE_H */
