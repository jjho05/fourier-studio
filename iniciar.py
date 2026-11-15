#!/usr/bin/env python3
"""Lanzador oficial de Fourier Studio (FastAPI + Núcleo Nativo C)."""

from __future__ import annotations

import socket
import sys
import threading
import webbrowser
from pathlib import Path

import uvicorn

ROOT_DIR = Path(__file__).resolve().parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))


def bind_free_socket(preferred: int = 4190) -> tuple[socket.socket, int]:
    """Reserva y enlaza el socket TCP antes de arrancar Uvicorn para evitar colisiones o puerto 0."""
    candidates = (*range(preferred, preferred + 20), 0)
    last_err: OSError | None = None
    for port in candidates:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            sock.bind(("127.0.0.1", port))
            sock.listen(128)
            sock.setblocking(False)
            actual_port = int(sock.getsockname()[1])
            return sock, actual_port
        except OSError as exc:
            last_err = exc
            sock.close()
    raise RuntimeError(f"No se pudo enlazar ningún puerto local en 127.0.0.1: {last_err}")


def find_free_port(preferred: int = 4190) -> int:
    sock, port = bind_free_socket(preferred)
    sock.close()
    return port


def main() -> None:
    sock, port = bind_free_socket(4190)
    url = f"http://127.0.0.1:{port}/"
    print(f"Iniciando Fourier Studio Híbrido en {url} ...")
    timer = threading.Timer(0.9, lambda: webbrowser.open(url))
    timer.daemon = True
    timer.start()
    try:
        config = uvicorn.Config("backend.server:app", host="127.0.0.1", port=port, log_level="warning")
        server = uvicorn.Server(config)
        server.run(sockets=[sock])
    finally:
        timer.cancel()
        try:
            sock.close()
        except OSError:
            pass


if __name__ == "__main__":
    main()
