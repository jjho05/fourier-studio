"""Pruebas unitarias e integración para núcleo nativo C99 y API FastAPI."""

from __future__ import annotations

import ctypes
import http.server
import math
import sys
import threading
from pathlib import Path
from unittest import mock

import numpy as np
import pytest
from fastapi.testclient import TestClient

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.native_c import get_native_core  # noqa: E402
from backend.server import app  # noqa: E402
from backend.url_fetcher import (  # noqa: E402
    UrlFetchError,
    _validate_public_http_url,
    fetch_remote_image,
    unwrap_known_image_url,
)
from iniciar import bind_free_socket  # noqa: E402


def test_native_c_tsp_and_fft() -> None:
    core = get_native_core()

    # 1. TSP 2-opt sobre segmentos desordenados debe acortar drásticamente el recorrido
    rng = np.random.default_rng(42)
    n_seg = 40
    angles = rng.uniform(0.0, 2.0 * math.pi, size=n_seg)
    radii = rng.uniform(80.0, 260.0, size=n_seg)
    starts = np.column_stack([250.0 + radii * np.cos(angles), 250.0 + radii * np.sin(angles)])
    ends = starts + rng.normal(0.0, 8.0, size=(n_seg, 2))
    tsp = core.tsp_order_segments(starts, ends)
    assert len(tsp.order) == n_seg
    assert sorted(tsp.order) == list(range(n_seg))
    assert tsp.opt_dist < tsp.raw_dist * 0.45, f"TSP no redujo suficiente: {tsp.raw_dist} -> {tsp.opt_dist}"

    # 2. FFT 2D Radix-2 en C vs numpy.fft.fft sobre elipse compleja + identidad de Parseval
    n_pts = 512
    t = np.linspace(0.0, 2.0 * math.pi, n_pts, endpoint=False)
    pts = np.column_stack([120.0 * np.cos(t) + 25.0 * np.cos(3 * t), 80.0 * np.sin(t) - 12.0 * np.sin(5 * t)])
    fft_res = core.fft_2d_epicycles(pts, keep_ratio=1.0)
    z = pts[:, 0] + 1j * pts[:, 1]
    parseval_time = float(np.mean(np.abs(z) ** 2))
    assert math.isclose(fft_res.total_energy, parseval_time, rel_tol=1e-9), (
        fft_res.total_energy,
        parseval_time,
    )
    assert math.isclose(fft_res.kept_energy, fft_res.total_energy, rel_tol=1e-9)
    np_ck = np.fft.fft(z) / n_pts
    top_np_amp = float(np.max(np.abs(np_ck)))
    assert math.isclose(fft_res.epicycles[0]["amp"], top_np_amp, rel_tol=1e-9)

    # 3. RDP + Chaikin C99
    dense = np.column_stack([np.linspace(0.0, 100.0, 64), np.sin(np.linspace(0.0, 6.0, 64)) * 20.0])
    simp = core.rdp_simplify(dense, epsilon=1.5, is_closed=False)
    assert 4 <= len(simp) < 64
    sq = np.array([[0.0, 0.0], [100.0, 0.0], [100.0, 100.0], [0.0, 100.0]])
    sm = core.chaikin_smooth(sq, passes=2, is_closed=True)
    assert len(sm) == 16


def test_url_unwrapper_and_ssrf_guard() -> None:
    g_url = "https://www.google.com/imgres?imgurl=https%3A%2F%2Fexample.com%2Fpic.png&imgrefurl=https%3A%2F%2Fexample.com"
    assert unwrap_known_image_url(g_url) == "https://example.com/pic.png"
    w_url = "https://commons.wikimedia.org/wiki/File:Flag_of_Mexico.svg"
    assert unwrap_known_image_url(w_url) == "https://commons.wikimedia.org/wiki/Special:FilePath/Flag_of_Mexico.svg"

    try:
        _validate_public_http_url("http://127.0.0.1:8080/secret.png")
        raise AssertionError("Debió bloquear 127.0.0.1")
    except UrlFetchError as exc:
        assert exc.status_code == 403

    for bad_url in [
        "http://100.64.0.1/internal.png",
        "http://[64:ff9b::127.0.0.1]/nat64.png",
        "http://[::ffff:127.0.0.1]/mapped.png",
        "http://user:pass@1.1.1.1/creds.png",
    ]:
        with pytest.raises(UrlFetchError):
            _validate_public_http_url(bad_url)


def test_c_core_nan_and_overflow_hardening() -> None:
    core = get_native_core()

    # Wrapper Python rechaza NaN/Inf antes de llegar a C
    with pytest.raises(ValueError):
        core.tsp_order_segments([[0.0, 0.0], [float("nan"), 1.0]], [[1.0, 1.0], [2.0, 2.0]])
    with pytest.raises(ValueError):
        core.fft_2d_epicycles([[0.0, 0.0], [float("inf"), 0.0]])

    # Llamada directa al símbolo C con NaN debe retornar -1 sin segfault
    bad_starts = np.array([[0.0, 0.0], [float("nan"), 1.0], [2.0, 2.0]], dtype=np.float64)
    bad_ends = np.array([[1.0, 0.0], [2.0, 1.0], [3.0, 2.0]], dtype=np.float64)
    out_order = np.full(3, -99, dtype=np.int32)
    out_rev = np.zeros(3, dtype=np.uint8)
    rc_nan = core._lib.fc_tsp_order_segments(
        3,
        bad_starts.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
        bad_ends.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
        16,
        out_order.ctypes.data_as(ctypes.POINTER(ctypes.c_int32)),
        out_rev.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8)),
        None,
        None,
    )
    assert rc_nan == -1

    # Coordenadas finitas extremas (>1e154) que desbordan dx^2+dy^2 a +Inf: debe completar permutación válida
    huge = 1e200
    huge_starts = np.array([[0.0, 0.0], [huge, 0.0], [huge, huge]], dtype=np.float64)
    huge_ends = np.array([[1.0, 0.0], [huge, 1.0], [huge, huge + 1.0]], dtype=np.float64)
    res_huge = core.tsp_order_segments(huge_starts, huge_ends, max_2opt_passes=8)
    assert sorted(res_huge.order) == [0, 1, 2]


def test_ssrf_redirect_blocked_before_hit() -> None:
    secret_hits = 0

    class SecretHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            nonlocal secret_hits
            secret_hits += 1
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"TOP_SECRET")

        def log_message(self, _fmt: str, *_args: object) -> None:
            return

    secret_srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), SecretHandler)
    secret_port = int(secret_srv.server_address[1])

    class RedirectorHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            self.send_response(302)
            self.send_header("Location", f"http://127.0.0.1:{secret_port}/secret.png")
            self.end_headers()

        def log_message(self, _fmt: str, *_args: object) -> None:
            return

    redir_srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), RedirectorHandler)
    redir_port = int(redir_srv.server_address[1])

    t1 = threading.Thread(target=secret_srv.serve_forever, daemon=True)
    t2 = threading.Thread(target=redir_srv.serve_forever, daemon=True)
    t1.start()
    t2.start()

    from backend import url_fetcher

    orig_resolve = url_fetcher._resolve_public_ips

    def fake_resolve(hostname: str) -> list[str]:
        if hostname == "public-redirect.example":
            return ["127.0.0.1"]
        return orig_resolve(hostname)

    try:
        with mock.patch.object(url_fetcher, "_resolve_public_ips", side_effect=fake_resolve):
            with pytest.raises(UrlFetchError) as exc_info:
                fetch_remote_image(f"http://public-redirect.example:{redir_port}/start.png")
            assert exc_info.value.status_code == 403
        assert secret_hits == 0, "El redirect SSRF alcanzó al servidor interno!"
    finally:
        secret_srv.shutdown()
        redir_srv.shutdown()
        secret_srv.server_close()
        redir_srv.server_close()


def test_fastapi_endpoints() -> None:
    with TestClient(app) as client:
        r_h = client.get("/api/health")
        assert r_h.status_code == 200
        h = r_h.json()
        assert h["ok"] is True and h["cNative"]["loaded"] is True
        assert "onnx" not in h

        # CORS: origen local permitido, origen externo bloqueado
        r_cors_local = client.get("/api/health", headers={"Origin": "http://127.0.0.1:4190"})
        assert r_cors_local.headers.get("access-control-allow-origin") == "http://127.0.0.1:4190"
        r_cors_evil = client.get("/api/health", headers={"Origin": "https://evil.example"})
        assert "access-control-allow-origin" not in r_cors_evil.headers

        # Probar /api/compute/batch con TSP + FFT C
        t = np.linspace(0.0, 2.0 * math.pi, 128, endpoint=False)
        pts = [[float(50 * math.cos(a)), float(50 * math.sin(a))] for a in t]
        r_batch = client.post(
            "/api/compute/batch",
            json={
                "tspTasks": [{"starts": [[0.0, 0.0], [100.0, 100.0], [1.0, 1.0]], "ends": [[0.5, 0.5], [101.0, 101.0], [1.5, 1.5]]}],
                "fftTasks": [{"points": pts, "keepRatio": 0.5}],
            },
        )
        assert r_batch.status_code == 200, r_batch.text
        bd = r_batch.json()
        assert len(bd["tspResults"]) == 1 and len(bd["fftResults"]) == 1
        assert bd["fftResults"][0]["keptEnergy"] > 0

        # Validación Pydantic estricta: longitudes desiguales / no potencia de 2 -> 422
        r_bad_tsp = client.post(
            "/api/compute/batch",
            json={"tspTasks": [{"starts": [[0.0, 0.0]], "ends": []}]},
        )
        assert r_bad_tsp.status_code == 422
        r_bad_fft = client.post(
            "/api/compute/batch",
            json={"fftTasks": [{"points": [[0.0, 0.0], [1.0, 1.0], [2.0, 2.0]]}]},
        )
        assert r_bad_fft.status_code == 422


def test_launcher_bind_free_socket_nonzero() -> None:
    sock, port = bind_free_socket(4190)
    try:
        assert port > 0
    finally:
        sock.close()


if __name__ == "__main__":
    test_native_c_tsp_and_fft()
    test_url_unwrapper_and_ssrf_guard()
    test_c_core_nan_and_overflow_hardening()
    test_ssrf_redirect_blocked_before_hit()
    test_fastapi_endpoints()
    test_launcher_bind_free_socket_nonzero()
    print("ALL C99 + FASTAPI BACKEND TESTS PASSED!")
