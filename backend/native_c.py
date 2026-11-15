"""Bindings ctypes hacia la librería compartida C99 libfourier_core."""

from __future__ import annotations

import ctypes
import math
import platform
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

MAX_TSP_SEGMENTS = 8192
MAX_FFT_POINTS = 16384
MAX_BATCH_TASKS = 64
MAX_CHAIKIN_PASSES = 6
MAX_2OPT_PASSES = 256


class FcEpicycle(ctypes.Structure):
    """Mapeo binario exacto de struct FcEpicycle en c_core/fourier_core.h."""

    _fields_ = [
        ("k", ctypes.c_int32),
        ("re", ctypes.c_double),
        ("im", ctypes.c_double),
        ("amp", ctypes.c_double),
        ("phase", ctypes.c_double),
    ]


@dataclass
class TspResult:
    order: list[int]
    reverse: list[bool]
    raw_dist: float
    opt_dist: float
    elapsed_ms: float


@dataclass
class FftResult:
    epicycles: list[dict[str, float | int]]
    total_energy: float
    kept_energy: float
    elapsed_ms: float


def _default_lib_path() -> Path:
    native_dir = Path(__file__).resolve().parent / "native"
    system = platform.system()
    if system == "Darwin":
        return native_dir / "libfourier_core.dylib"
    if system == "Windows":
        return native_dir / "libfourier_core.dll"
    return native_dir / "libfourier_core.so"


class NativeFourierCore:
    """Envoltorio seguro sobre la librería nativa C para TSP, RDP, Chaikin y FFT 2D."""

    def __init__(self, lib_path: Path | None = None) -> None:
        self.lib_path = lib_path or _default_lib_path()
        if not self.lib_path.exists():
            raise FileNotFoundError(
                f"No se encontró la librería nativa C en {self.lib_path}. Ejecuta c_core/build_native.sh."
            )
        lib = ctypes.CDLL(str(self.lib_path))

        c_dptr = ctypes.POINTER(ctypes.c_double)
        c_i32ptr = ctypes.POINTER(ctypes.c_int32)
        c_u8ptr = ctypes.POINTER(ctypes.c_uint8)
        c_epiptr = ctypes.POINTER(FcEpicycle)

        lib.fc_tsp_order_segments.argtypes = [
            ctypes.c_int32,
            c_dptr,
            c_dptr,
            ctypes.c_int32,
            c_i32ptr,
            c_u8ptr,
            c_dptr,
            c_dptr,
        ]
        lib.fc_tsp_order_segments.restype = ctypes.c_int

        lib.fc_rdp_simplify.argtypes = [
            c_dptr,
            ctypes.c_int32,
            ctypes.c_double,
            ctypes.c_int32,
            c_dptr,
            ctypes.c_int32,
        ]
        lib.fc_rdp_simplify.restype = ctypes.c_int32

        lib.fc_chaikin_smooth.argtypes = [
            c_dptr,
            ctypes.c_int32,
            ctypes.c_int32,
            ctypes.c_int32,
            c_dptr,
            ctypes.c_int32,
        ]
        lib.fc_chaikin_smooth.restype = ctypes.c_int32

        lib.fc_fft_2d_epicycles.argtypes = [
            c_dptr,
            ctypes.c_int32,
            c_epiptr,
            c_dptr,
        ]
        lib.fc_fft_2d_epicycles.restype = ctypes.c_int32

        self._lib = lib

    def tsp_order_segments(
        self,
        starts_xy: list[list[float]] | np.ndarray,
        ends_xy: list[list[float]] | np.ndarray,
        max_2opt_passes: int = 32,
    ) -> TspResult:
        starts = np.ascontiguousarray(starts_xy, dtype=np.float64)
        ends = np.ascontiguousarray(ends_xy, dtype=np.float64)
        if starts.ndim != 2 or starts.shape[1] != 2 or ends.shape != starts.shape:
            raise ValueError("starts y ends deben tener forma (N, 2) idéntica.")
        if not (np.isfinite(starts).all() and np.isfinite(ends).all()):
            raise ValueError("starts y ends deben contener únicamente coordenadas finitas.")
        n = int(starts.shape[0])
        if n > MAX_TSP_SEGMENTS:
            raise ValueError(f"tsp_order_segments supera el límite máximo de {MAX_TSP_SEGMENTS} segmentos.")
        if n == 0:
            return TspResult(order=[], reverse=[], raw_dist=0.0, opt_dist=0.0, elapsed_ms=0.0)
        passes = max(1, min(MAX_2OPT_PASSES, int(max_2opt_passes)))

        out_order = np.empty(n, dtype=np.int32)
        out_rev = np.empty(n, dtype=np.uint8)
        raw_dist = ctypes.c_double(0.0)
        opt_dist = ctypes.c_double(0.0)

        t0 = time.perf_counter()
        rc = self._lib.fc_tsp_order_segments(
            n,
            starts.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
            ends.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
            passes,
            out_order.ctypes.data_as(ctypes.POINTER(ctypes.c_int32)),
            out_rev.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8)),
            ctypes.byref(raw_dist),
            ctypes.byref(opt_dist),
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        if rc != 0:
            raise RuntimeError(f"fc_tsp_order_segments falló con código {rc}")

        return TspResult(
            order=[int(v) for v in out_order],
            reverse=[bool(v) for v in out_rev],
            raw_dist=float(raw_dist.value),
            opt_dist=float(opt_dist.value),
            elapsed_ms=elapsed_ms,
        )

    def rdp_simplify(
        self,
        pts_xy: list[list[float]] | np.ndarray,
        epsilon: float,
        is_closed: bool = False,
    ) -> np.ndarray:
        pts = np.ascontiguousarray(pts_xy, dtype=np.float64)
        if pts.ndim != 2 or pts.shape[1] != 2:
            raise ValueError("pts_xy debe tener forma (N, 2).")
        if not np.isfinite(pts).all() or not math.isfinite(float(epsilon)):
            raise ValueError("pts_xy y epsilon deben contener valores finitos.")
        n = int(pts.shape[0])
        if n == 0:
            return pts
        out = np.empty((n, 2), dtype=np.float64)
        cnt = self._lib.fc_rdp_simplify(
            pts.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
            n,
            float(epsilon),
            1 if is_closed else 0,
            out.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
            n,
        )
        if cnt < 0:
            raise RuntimeError(f"fc_rdp_simplify falló con código {cnt}")
        return out[:cnt]

    def chaikin_smooth(
        self,
        pts_xy: list[list[float]] | np.ndarray,
        passes: int = 2,
        is_closed: bool = True,
    ) -> np.ndarray:
        pts = np.ascontiguousarray(pts_xy, dtype=np.float64)
        if pts.ndim != 2 or pts.shape[1] != 2:
            raise ValueError("pts_xy debe tener forma (N, 2).")
        if not np.isfinite(pts).all():
            raise ValueError("pts_xy debe contener únicamente coordenadas finitas.")
        if passes < 0 or passes > MAX_CHAIKIN_PASSES:
            raise ValueError(f"passes debe estar entre 0 y {MAX_CHAIKIN_PASSES}.")
        n = int(pts.shape[0])
        if n == 0 or passes == 0:
            return pts
        cap = n * (2**passes) + 4
        if cap > 2_000_000:
            raise ValueError("El polígono suavizado supera el tamaño máximo permitido.")
        out = np.empty((cap, 2), dtype=np.float64)
        cnt = self._lib.fc_chaikin_smooth(
            pts.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
            n,
            int(passes),
            1 if is_closed else 0,
            out.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
            cap,
        )
        if cnt < 0:
            raise RuntimeError(f"fc_chaikin_smooth falló con código {cnt}")
        return out[:cnt]

    def fft_2d_epicycles(
        self,
        pts_xy: list[list[float]] | np.ndarray,
        keep_ratio: float = 1.0,
    ) -> FftResult:
        pts = np.ascontiguousarray(pts_xy, dtype=np.float64)
        if pts.ndim != 2 or pts.shape[1] != 2:
            raise ValueError("pts_xy debe tener forma (N, 2).")
        if not np.isfinite(pts).all() or not math.isfinite(float(keep_ratio)):
            raise ValueError("pts_xy y keep_ratio deben contener valores finitos.")
        n = int(pts.shape[0])
        if n < 2 or n > MAX_FFT_POINTS or (n & (n - 1)) != 0:
            raise ValueError(f"N={n} debe ser potencia de 2 entre 2 y {MAX_FFT_POINTS} para FFT Radix-2.")

        out_buf = (FcEpicycle * n)()
        total_energy = ctypes.c_double(0.0)

        t0 = time.perf_counter()
        rc = self._lib.fc_fft_2d_epicycles(
            pts.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
            n,
            out_buf,
            ctypes.byref(total_energy),
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        if rc != n:
            raise RuntimeError(f"fc_fft_2d_epicycles falló con código {rc}")

        ratio = max(0.02, min(1.0, float(keep_ratio)))
        keep_n = max(1, min(n, round(n * ratio)))

        epicycles: list[dict[str, float | int]] = []
        kept_energy = 0.0
        for idx in range(keep_n):
            e = out_buf[idx]
            re_v = float(e.re)
            im_v = float(e.im)
            epicycles.append(
                {
                    "k": int(e.k),
                    "re": re_v,
                    "im": im_v,
                    "amp": float(e.amp),
                    "phase": float(e.phase),
                }
            )
            kept_energy += re_v * re_v + im_v * im_v

        return FftResult(
            epicycles=epicycles,
            total_energy=float(total_energy.value),
            kept_energy=kept_energy,
            elapsed_ms=elapsed_ms,
        )


_SINGLETON_CORE: NativeFourierCore | None = None


def get_native_core() -> NativeFourierCore:
    """Retorna instancia singleton cargada en memoria."""
    global _SINGLETON_CORE
    if _SINGLETON_CORE is None:
        _SINGLETON_CORE = NativeFourierCore()
    return _SINGLETON_CORE


def batch_compute(payload: dict[str, Any]) -> dict[str, Any]:
    """Ejecuta en una sola llamada listas de tareas TSP 2-opt y FFT 2D en C."""
    raw_tsp = payload.get("tspTasks", [])
    raw_fft = payload.get("fftTasks", [])
    if len(raw_tsp) > MAX_BATCH_TASKS or len(raw_fft) > MAX_BATCH_TASKS:
        raise ValueError(f"El lote supera el límite de {MAX_BATCH_TASKS} tareas por petición.")
    core = get_native_core()
    tsp_results = []
    fft_results = []
    tsp_ms = 0.0
    fft_ms = 0.0

    for item in payload.get("tspTasks", []):
        res = core.tsp_order_segments(
            item["starts"],
            item["ends"],
            int(item.get("maxPasses", 32)),
        )
        tsp_ms += res.elapsed_ms
        tsp_results.append(
            {
                "order": res.order,
                "reverse": res.reverse,
                "rawDist": res.raw_dist,
                "optDist": res.opt_dist,
                "elapsedMs": res.elapsed_ms,
            }
        )

    for item in payload.get("fftTasks", []):
        res = core.fft_2d_epicycles(
            item["points"],
            float(item.get("keepRatio", 1.0)),
        )
        fft_ms += res.elapsed_ms
        fft_results.append(
            {
                "epicycles": res.epicycles,
                "totalEnergy": res.total_energy,
                "keptEnergy": res.kept_energy,
                "elapsedMs": res.elapsed_ms,
            }
        )

    return {
        "tspResults": tsp_results,
        "fftResults": fft_results,
        "totalTspMs": tsp_ms,
        "totalFftMs": fft_ms,
    }
