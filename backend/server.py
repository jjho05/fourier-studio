"""Servidor FastAPI para Fourier Studio (CORS proxy + Núcleo Nativo C + app estática)."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any, AsyncIterator

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, model_validator

from .native_c import (
    MAX_2OPT_PASSES,
    MAX_BATCH_TASKS,
    MAX_FFT_POINTS,
    MAX_TSP_SEGMENTS,
    batch_compute,
    get_native_core,
)
from .url_fetcher import UrlFetchError, fetch_remote_image

ROOT_DIR = Path(__file__).resolve().parent.parent
STATIC_INDEX_HTML = ROOT_DIR / "index.html"
FiniteFloat = Annotated[float, Field(allow_inf_nan=False)]
PointPair = Annotated[list[FiniteFloat], Field(min_length=2, max_length=2)]


@asynccontextmanager
async def _lifespan(_app: FastAPI) -> AsyncIterator[None]:
    get_native_core()
    yield


app = FastAPI(title="Fourier Studio Hybrid API", version="3.0.0", lifespan=_lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$",
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


class FetchUrlRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2048)


class TspTask(BaseModel):
    starts: list[PointPair] = Field(..., max_length=MAX_TSP_SEGMENTS)
    ends: list[PointPair] = Field(..., max_length=MAX_TSP_SEGMENTS)
    maxPasses: int = Field(default=32, ge=1, le=MAX_2OPT_PASSES)

    @model_validator(mode="after")
    def _validate_equal_lengths(self) -> "TspTask":
        if len(self.starts) != len(self.ends):
            raise ValueError("starts y ends deben tener la misma longitud.")
        return self


class FftTask(BaseModel):
    points: list[PointPair] = Field(..., min_length=2, max_length=MAX_FFT_POINTS)
    keepRatio: Annotated[float, Field(allow_inf_nan=False, ge=0.02, le=1.0)] = 1.0

    @model_validator(mode="after")
    def _validate_power_of_two(self) -> "FftTask":
        n = len(self.points)
        if (n & (n - 1)) != 0:
            raise ValueError(f"N={n} debe ser potencia de 2 >= 2 para FFT Radix-2.")
        return self


class BatchComputeRequest(BaseModel):
    tspTasks: list[TspTask] = Field(default_factory=list, max_length=MAX_BATCH_TASKS)
    fftTasks: list[FftTask] = Field(default_factory=list, max_length=MAX_BATCH_TASKS)


@app.get("/api/health")
def api_health() -> dict[str, Any]:
    core = get_native_core()
    return {
        "ok": True,
        "mode": "hybrid",
        "version": "3.0.0",
        "cNative": {"loaded": True, "lib": core.lib_path.name},
    }


@app.post("/api/fetch-url")
def api_fetch_url(req: FetchUrlRequest) -> dict[str, Any]:
    try:
        fetched = fetch_remote_image(req.url)
    except UrlFetchError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return {
        "resolvedUrl": fetched.resolved_url,
        "mimeType": fetched.mime_type,
        "dataUrl": fetched.data_url,
        "filename": fetched.filename,
        "byteLength": fetched.byte_length,
    }


@app.post("/api/compute/batch")
def api_compute_batch(req: BatchComputeRequest) -> dict[str, Any]:
    try:
        return batch_compute(req.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Error en núcleo nativo C: {exc}") from exc


@app.get("/")
def serve_root() -> FileResponse:
    if not STATIC_INDEX_HTML.exists():
        raise HTTPException(
            status_code=404,
            detail="Falta frontend compilado (index.html). Ejecuta 'npm run build' dentro de frontend/.",
        )
    return FileResponse(str(STATIC_INDEX_HTML), media_type="text/html")
