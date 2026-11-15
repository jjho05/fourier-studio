"""Pruebas End-to-End Playwright para Fourier Studio (Modo Híbrido FastAPI+C99 y Fallback Offline file://)."""

from __future__ import annotations

import base64
import io
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from playwright.sync_api import Browser, Page, sync_playwright

ROOT_DIR = Path(__file__).resolve().parent.parent
INDEX_HTML = ROOT_DIR / "index.html"


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def wait_for_health(base_url: str, timeout_s: float = 15.0) -> None:
    deadline = time.monotonic() + timeout_s
    last_err: Exception | None = None
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{base_url}/api/health", timeout=1.5) as resp:
                if resp.status == 200:
                    return
        except Exception as exc:  # noqa: BLE001
            last_err = exc
        time.sleep(0.15)
    raise RuntimeError(f"FastAPI no respondió a tiempo en {base_url}: {last_err}")


def create_gradient_emblem_png(dest: Path, size: int = 360) -> None:
    """Genera escena sintética con fondo degradado complejo y emblema geométrico contrastado."""
    arr = np.zeros((size, size, 3), dtype=np.uint8)
    for y in range(size):
        if y < size // 2:
            arr[y, :] = (88 + (y * 70) // size, 148, 212)
        else:
            arr[y, :] = (76, 128 - ((y - size // 2) * 38) // size, 72)

    img = Image.fromarray(arr)
    d = ImageDraw.Draw(img)
    pad = size // 6
    # Contorno oscuro exterior + relleno vibrante + núcleo claro para probar cuentagotas y ONNX
    d.ellipse([pad, pad, size - pad, size - pad], fill=(225, 62, 54), outline=(18, 22, 34), width=8)
    inner = size // 3
    d.rounded_rectangle(
        [inner, inner, size - inner, size - inner],
        radius=16,
        fill=(248, 212, 48),
        outline=(18, 22, 34),
        width=6,
    )
    hole = int(size * 0.43)
    d.ellipse([hole, hole, size - hole, size - hole], fill=(244, 246, 250))
    img.save(dest, format="PNG")


def canvas_nonblack_ratio(page: Page, canvas_id: str) -> float:
    return float(
        page.evaluate(
            f"""() => {{
              const c = document.getElementById({canvas_id!r});
              if (!c || c.width === 0 || c.height === 0) return 0;
              const ctx = c.getContext('2d');
              const data = ctx.getImageData(0, 0, c.width, c.height).data;
              let lit = 0;
              const step = 16;
              let total = 0;
              for (let i = 0; i < data.length; i += 4 * step) {{
                total++;
                if (data[i] + data[i+1] + data[i+2] > 28 && data[i+3] > 20) lit++;
              }}
              return total > 0 ? lit / total : 0;
            }}"""
        )
    )


def canvas_unique_color_samples(page: Page, canvas_id: str) -> int:
    return int(
        page.evaluate(
            f"""() => {{
              const c = document.getElementById({canvas_id!r});
              if (!c || c.width === 0 || c.height === 0) return 0;
              const ctx = c.getContext('2d');
              const data = ctx.getImageData(0, 0, c.width, c.height).data;
              const buckets = new Set();
              for (let i = 0; i < data.length; i += 4 * 20) {{
                const key = ((data[i] >> 4) << 8) | ((data[i+1] >> 4) << 4) | (data[i+2] >> 4);
                buckets.add(key);
              }}
              return buckets.size;
            }}"""
        )
    )


def canvas_region_hash(page: Page, canvas_id: str, y0_frac: float, y1_frac: float) -> str:
    return str(
        page.evaluate(
            f"""() => {{
              const c = document.getElementById({canvas_id!r});
              if (!c || c.width === 0 || c.height === 0) return '';
              const ctx = c.getContext('2d');
              const y0 = Math.max(0, Math.floor(c.height * {y0_frac}));
              const h = Math.max(1, Math.min(c.height - y0, Math.floor(c.height * ({y1_frac - y0_frac}))));
              const data = ctx.getImageData(0, y0, c.width, h).data;
              let hash = 2166136261;
              for (let i = 0; i < data.length; i += 12) {{
                hash ^= data[i];
                hash = Math.imul(hash, 16777619);
                hash ^= data[i + 1];
                hash = Math.imul(hash, 16777619);
                hash ^= data[i + 2];
                hash = Math.imul(hash, 16777619);
              }}
              return (hash >>> 0).toString(16);
            }}"""
        )
    )


def attach_error_listeners(page: Page) -> tuple[list[str], dict[str, int]]:
    errors: list[str] = []
    state = {"allow_next_403": 0}

    def on_console(msg) -> None:  # noqa: ANN001
        if msg.type == "error":
            text = msg.text
            if "403" in text and state["allow_next_403"] > 0:
                state["allow_next_403"] -= 1
                return
            errors.append(f"console.error: {text}")

    page.on("console", on_console)
    page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
    return errors, state


def launch_browser(p) -> Browser:  # noqa: ANN001
    if Path("/Applications/Google Chrome.app").exists():
        try:
            return p.chromium.launch(channel="chrome", headless=True)
        except Exception:  # noqa: BLE001
            pass
    return p.chromium.launch(headless=True)


def run_hybrid_e2e(browser: Browser, base_url: str, tmp_dir: Path, shot_dir: Path) -> None:
    context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page = context.new_page()
    errors, err_state = attach_error_listeners(page)

    emblem_path = tmp_dir / "gradient_emblem.png"
    create_gradient_emblem_png(emblem_path)
    remote_data_url = "data:image/png;base64," + base64.b64encode(emblem_path.read_bytes()).decode("ascii")

    # Interceptar únicamente una URL pública sintética en /api/fetch-url para probar el flujo UI sin red externa
    def handle_fetch_url_route(route) -> None:  # noqa: ANN001
        post_data = route.request.post_data or ""
        if "public-demo.example" in post_data:
            route.fulfill(
                status=200,
                content_type="application/json",
                body=f'{{"resolvedUrl":"https://public-demo.example/emblem.png","mimeType":"image/png","dataUrl":"{remote_data_url}","filename":"emblem.png","byteLength":{emblem_path.stat().st_size}}}',
            )
            return
        route.continue_()

    page.route("**/api/fetch-url", handle_fetch_url_route)

    page.goto(base_url, wait_until="domcontentloaded")

    assert page.title() == "Fourier Studio", f"Título inesperado: {page.title()!r}"
    header_txt = page.locator(".sidebar-header").inner_text()
    assert "V3" not in header_txt and "Fourier Studio" in header_txt, header_txt
    body_txt = page.locator("body").inner_text()
    assert "ONNX" not in body_txt and "U²-Net" not in body_txt and "Recorte IA" not in body_txt, body_txt

    # 1. Confirmar conexión híbrida FastAPI + C99 (sin IA/ONNX)
    pill = page.locator("#engineModePill")
    pill.wait_for(state="visible", timeout=8000)
    page.wait_for_function(
        "() => document.getElementById('engineModePill')?.classList.contains('is-hybrid')",
        timeout=8000,
    )
    pill_text = pill.inner_text()
    assert "Híbrido · FastAPI + Núcleo C" in pill_text and "ONNX" not in pill_text, pill_text

    # Activar tema Oscuro para capturar vistas dark de referencia (luego se prueba Claro y Mobile)
    page.locator(".theme-btn", has_text="Oscuro").click()
    assert page.evaluate("() => document.documentElement.dataset.theme") == "dark"

    # 2. Probar bloqueo SSRF real en /api/fetch-url y manejo limpio en #urlFeedback
    err_state["allow_next_403"] = 1
    page.fill("#txtImageUrl", "http://127.0.0.1:9/internal-secret.png")
    with page.expect_response(lambda r: "/api/fetch-url" in r.url and r.status == 403, timeout=6000):
        page.click("#btnLoadUrl")
    page.locator("#urlFeedback.is-error").wait_for(state="visible", timeout=6000)
    err_fb = page.locator("#urlFeedback").inner_text()
    assert "privada" in err_fb.lower() or "localhost" in err_fb.lower() or "no" in err_fb.lower(), err_fb
    err_state["allow_next_403"] = 0

    # 3. Probar carga exitosa desde enlace web (desempaquetado via /api/fetch-url)
    page.fill("#txtImageUrl", "https://public-demo.example/page.html")
    page.click("#btnLoadUrl")
    page.locator("#readyBanner").wait_for(state="visible", timeout=10000)
    assert "emblem.png" in page.locator("#readyBannerTitle").inner_text()

    # 4. Subir PNG con fondo degradado -> usar recorte algorítmico automático y probar cuentagotas
    page.select_option("#selBgMode", "auto")
    page.set_input_files("#imageUpload", str(emblem_path))
    page.wait_for_function(
        "() => (document.getElementById('readyBannerTitle')?.textContent || '').includes('gradient_emblem.png') && (document.getElementById('previewSummaryMeta')?.textContent || '').includes('formas')",
        timeout=12000,
    )
    assert "gradient_emblem.png" in page.locator("#readyBannerTitle").inner_text()
    page.screenshot(path=str(shot_dir / "01_desktop_dark_mask.png"))

    # Probar cuentagotas interactivo haciendo clic sobre el centro del lienzo y verificar encuadre 9:16 completo
    box = page.locator("#fourierCanvas").bounding_box()
    tbar = page.locator(".transport-bar").bounding_box()
    assert box is not None and 250 < box["width"] < 600 and 500 < box["height"] <= 820, f"Dimensiones de lienzo inesperadas: {box}"
    assert tbar is not None and tbar["y"] + tbar["height"] <= 902, f"Transport bar fuera de viewport: {tbar}"
    page.mouse.click(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.54)
    page.locator("#btnUndoPickedBg").wait_for(state="visible", timeout=8000)
    page.mouse.click(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.43)
    page.wait_for_function(
        "() => (document.getElementById('btnUndoPickedBg')?.textContent || '').includes('(2)')",
        timeout=8000,
    )
    # Comparar hold sin errores
    page.locator("#btnPeekOriginal").dispatch_event("pointerdown")
    page.wait_for_timeout(100)
    page.locator("#btnPeekOriginal").dispatch_event("pointerup")
    # Deshacer 1 y limpiar semillas
    page.click("#btnUndoPickedBg")
    page.wait_for_function(
        "() => document.getElementById('btnUndoPickedBg')?.textContent === 'Deshacer'",
        timeout=8000,
    )
    page.click("#btnStageClearBg")
    page.locator("#btnUndoPickedBg").wait_for(state="detached", timeout=8000)

    # 5. Probar sonido activo por defecto, selector de estilo, modo Solo Trazos + color personalizado antes de generar
    assert "Sonido On" in page.locator("#btnToggleSound").inner_text()
    assert "Activado" in page.locator("#btnSidebarToggleSound").inner_text()
    page.select_option("#selSoundPreset", "digital_pulse")
    page.click("#btnTestSound")
    page.click("#btnSidebarToggleSound")
    assert "Silenciado" in page.locator("#btnSidebarToggleSound").inner_text()
    assert "Silencio" in page.locator("#btnToggleSound").inner_text()
    page.click("#btnToggleSound")
    assert "Activado" in page.locator("#btnSidebarToggleSound").inner_text()
    assert "Personalizado" in page.locator("#selStrokeColor").inner_text()
    assert page.locator("#btnClearPickedBg").is_visible()
    assert page.locator("#btnClearPickedBg").is_disabled()
    assert page.locator("#rngSpeed").get_attribute("max") == "40"

    page.locator("#renderQuickTabs button", has_text="Solo Trazos").click()
    assert page.input_value("#selRenderMode") == "vectors_only"
    assert "0% (off)" in page.locator("#valFillAlpha").inner_text()

    page.locator("#clrStrokeCustom").fill("#38bdf8")
    page.locator("#clrStrokeCustom").dispatch_event("input")
    assert page.locator("#lblStrokeHex").inner_text().lower() == "#38bdf8"

    page.select_option("#selTraceMode", "single")
    page.locator("#rngSpeed").fill("35")
    page.locator("#rngSpeed").dispatch_event("change")

    page.click("#btnGenerate")
    page.wait_for_function(
        "() => !document.getElementById('loadingOverlay') && !document.getElementById('btnFinishReveal')?.disabled",
        timeout=25000,
    )
    assert "C Nativo" in page.locator(".stage-stats-row").inner_text()
    energy_txt = page.locator("#lblEnergyPct").inner_text()
    m_energy = re.search(r"[\d.]+", energy_txt)
    assert m_energy is not None, f"Texto de energía inesperado: {energy_txt}"
    energy_val = float(m_energy.group(0))
    assert energy_val > 70.0, f"Energía Parseval baja: {energy_txt}"
    assert page.locator("#spectrumCanvas").count() == 0, "spectrumCanvas ya no debe renderizarse"

    page.click("#btnFinishReveal")
    page.wait_for_function("() => document.getElementById('lblProgress')?.textContent === '100%'", timeout=5000)
    assert canvas_nonblack_ratio(page, "fourierCanvas") > 0.015
    page.screenshot(path=str(shot_dir / "02_desktop_dark_vectors_only.png"))

    # 6. Cambiar a Con Relleno + regenerar y comprobar 5 etapas progresivas (20..100%) + fórmula dinámica + pausa
    page.locator("#renderQuickTabs button", has_text="Con Relleno").click()
    assert page.input_value("#selRenderMode") == "tiktok_exact"
    page.click("#btnGenerate")
    page.wait_for_function(
        "() => !document.getElementById('loadingOverlay') && !document.getElementById('btnFinishReveal')?.disabled",
        timeout=25000,
    )
    stats_text = page.locator("#statsInfo").inner_text()
    assert "5 etapas" in stats_text, f"Se esperaban 5 etapas en Escalera: {stats_text}"

    # Verificar que la franja superior de la fórmula cambie dinámicamente tanto dentro de una etapa como entre etapas
    page.locator("#rngScrub").fill("30")
    page.wait_for_timeout(80)
    h_s1_early = canvas_region_hash(page, "fourierCanvas", 0.0, 0.11)

    page.locator("#rngScrub").fill("75")
    page.wait_for_timeout(80)
    h_s1_late = canvas_region_hash(page, "fourierCanvas", 0.0, 0.11)
    assert h_s1_early != h_s1_late, "Los porcentajes de la fórmula no cambiaron dentro de la etapa"

    page.locator("#rngScrub").fill("1360")
    page.wait_for_timeout(80)
    h_s5 = canvas_region_hash(page, "fourierCanvas", 0.0, 0.11)
    assert h_s5 != h_s1_late, "La fórmula/energía Parseval no cambió entre etapas"

    page.click("#btnFinishReveal")
    page.wait_for_function("() => document.getElementById('lblProgress')?.textContent === '100%'", timeout=5000)
    assert canvas_unique_color_samples(page, "fourierCanvas") >= 4
    page.screenshot(path=str(shot_dir / "03_desktop_dark_tiktok_exact.png"))

    # Probar cambio de formato 16:9 -> 1:1 -> 9:16
    page.locator('#aspectGroup button[data-aspect="16:9"]').click()
    page.wait_for_function(
        "() => { const r = document.getElementById('canvasFrame')?.getBoundingClientRect(); return r && r.width > r.height * 1.55 && !document.getElementById('loadingOverlay'); }",
        timeout=20000,
    )
    page.click("#btnFinishReveal")
    page.wait_for_function("() => document.getElementById('lblProgress')?.textContent === '100%'", timeout=5000)
    page.screenshot(path=str(shot_dir / "07_desktop_16_9.png"))

    page.locator('#aspectGroup button[data-aspect="1:1"]').click()
    page.wait_for_function(
        "() => { const r = document.getElementById('canvasFrame')?.getBoundingClientRect(); return r && Math.abs(r.width - r.height) <= 3 && !document.getElementById('loadingOverlay'); }",
        timeout=20000,
    )

    page.locator('#aspectGroup button[data-aspect="9:16"]').click()
    page.wait_for_function(
        "() => { const r = document.getElementById('canvasFrame')?.getBoundingClientRect(); return r && r.height > r.width * 1.55 && !document.getElementById('loadingOverlay'); }",
        timeout=20000,
    )

    # Cambiar a Solo Silueta
    page.locator("#renderQuickTabs button", has_text="Solo Silueta").click()
    page.wait_for_function("() => !document.getElementById('loadingOverlay')", timeout=12000)
    assert page.input_value("#selRenderMode") == "silhouette_only"

    # Volver a Con Relleno para probar tema Claro + Mobile + Exportaciones
    page.locator("#renderQuickTabs button", has_text="Con Relleno").click()
    page.click("#btnGenerate")
    page.wait_for_function(
        "() => !document.getElementById('loadingOverlay') && !document.getElementById('btnFinishReveal')?.disabled",
        timeout=25000,
    )
    page.click("#btnFinishReveal")
    page.wait_for_function("() => document.getElementById('lblProgress')?.textContent === '100%'", timeout=5000)

    # 7. Tema Claro + Móvil (390x844 sin overflow horizontal)
    page.locator(".theme-btn", has_text="Claro").click()
    assert page.evaluate("() => document.documentElement.dataset.theme") == "light"
    btn_bg = page.evaluate("() => getComputedStyle(document.getElementById('btnPlayPause')).backgroundColor")
    assert btn_bg == "rgb(255, 255, 255)", f"Botón en tema claro con fondo incorrecto: {btn_bg}"
    page.screenshot(path=str(shot_dir / "04_desktop_light_theme.png"))

    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_timeout(180)
    overflow_px = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
    assert overflow_px <= 2, f"Overflow horizontal en móvil: {overflow_px}px"
    page.screenshot(path=str(shot_dir / "05_mobile_390x844.png"))

    page.set_viewport_size({"width": 1440, "height": 900})
    page.locator(".theme-btn", has_text="Oscuro").click()
    page.wait_for_timeout(120)

    # 8. Exportar PNG
    with page.expect_download(timeout=15000) as png_dl_info:
        page.click("#btnExportPng")
    png_dl = png_dl_info.value
    png_out = tmp_dir / png_dl.suggested_filename
    png_dl.save_as(str(png_out))
    png_bytes = png_out.read_bytes()
    assert len(png_bytes) > 8_000 and png_bytes[:4] == b"\x89PNG", "PNG exportado inválido"

    # 9. Exportar Video MP4 (1080x1920 WebCodecs ISO-BMFF o fallback MediaRecorder) + inspección ffprobe
    page.select_option("#selVideoFormat", "mp4")
    with page.expect_download(timeout=45000) as vid_dl_info:
        page.click("#btnExportVideo")
    vid_dl = vid_dl_info.value
    vid_out = tmp_dir / vid_dl.suggested_filename
    vid_dl.save_as(str(vid_out))
    assert vid_out.stat().st_size > 15_000, f"Video demasiado pequeño: {vid_out.stat().st_size}"

    if shutil.which("ffprobe"):
        probe = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration:stream=codec_name,width,height",
                "-of",
                "csv=p=0",
                str(vid_out),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        stream_line = probe.stdout.strip()
        assert stream_line and ("h264" in stream_line or "vp" in stream_line), f"ffprobe inesperado: {stream_line}"
        dur_match = re.search(r"(\d+\.\d+)$", stream_line, re.M)
        if dur_match:
            assert float(dur_match.group(1)) >= 8.0, f"Duración de video sin pausas de 1s: {stream_line}"
        print(f"    ffprobe video OK -> {vid_out.name}: {stream_line.replace(chr(10), ' | ')}")

    assert not errors, f"Errores JS/Consola detectados en modo híbrido:\n" + "\n".join(errors)
    context.close()


def run_offline_file_fallback_e2e(browser: Browser, tmp_dir: Path, shot_dir: Path) -> None:
    context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page = context.new_page()
    errors, _ = attach_error_listeners(page)

    file_url = INDEX_HTML.resolve().as_uri()
    page.goto(file_url, wait_until="domcontentloaded")

    page.wait_for_function(
        "() => document.querySelector('#selBgMode')?.value === 'auto'",
        timeout=6000,
    )
    assert page.title() == "Fourier Studio", f"Título inesperado en file://: {page.title()!r}"
    assert page.locator("#engineModePill").count() == 0
    body_text = page.locator("body").inner_text()
    assert "V3" not in body_text and "Modo Navegador" not in body_text and "Fallback Offline" not in body_text
    assert "ONNX" not in body_text and "U²-Net" not in body_text and "Recorte IA" not in body_text
    assert page.input_value("#selBgMode") == "auto"

    # Cargar curva paramétrica π y generar sin servidor Python (JS fallback puro)
    page.click("#btnOverlayCurve")
    page.locator("#readyBanner").wait_for(state="visible", timeout=8000)
    assert "curva_pi" in page.locator("#readyBannerTitle").inner_text()

    page.click("#btnGenerate")
    page.wait_for_function(
        "() => !document.getElementById('loadingOverlay') && !document.getElementById('btnFinishReveal')?.disabled",
        timeout=20000,
    )
    assert "JS Local" in page.locator(".stage-stats-row").inner_text()
    pi_energy_txt = page.locator("#lblEnergyPct").inner_text()
    m_pi_energy = re.search(r"[\d.]+", pi_energy_txt)
    assert m_pi_energy is not None, f"Texto de energía inesperado: {pi_energy_txt}"
    energy_val = float(m_pi_energy.group(0))
    assert energy_val > 75.0, f"Energía Parseval baja en curva π: {pi_energy_txt}"

    page.click("#btnFinishReveal")
    page.wait_for_function("() => document.getElementById('lblProgress')?.textContent === '100%'", timeout=5000)
    assert canvas_nonblack_ratio(page, "fourierCanvas") > 0.01
    page.screenshot(path=str(shot_dir / "06_offline_file_fallback_pi.png"))

    # Probar aviso #staleBanner al modificar ajustes tras generar
    page.select_option("#selRevealMode", "simultaneous")
    page.locator("#staleBanner").wait_for(state="visible", timeout=5000)
    page.select_option("#selRevealMode", "progressive")

    # Probar protección contra reemplazo accidental sin guardar (#confirmReplaceDialog)
    page.click("#btnTestCurve")
    page.locator("#confirmReplaceDialog").wait_for(state="visible", timeout=5000)
    assert "¿Reemplazar la simulación actual?" in page.locator("#confirmReplaceTitle").inner_text()
    page.click("#btnConfirmCancel")
    page.locator("#confirmReplaceDialog").wait_for(state="detached", timeout=5000)
    assert page.locator("#lblProgress").inner_text() == "100%"

    # Probar quitar imagen guardando PNG primero -> descarga PNG y limpia al estado inicial
    page.click("#btnClearImage")
    page.locator("#confirmReplaceDialog").wait_for(state="visible", timeout=5000)
    assert "¿Quitar la simulación actual?" in page.locator("#confirmReplaceTitle").inner_text()
    with page.expect_download(timeout=15000) as guard_png_dl:
        page.click("#btnConfirmSavePng")
    saved_dl = guard_png_dl.value
    saved_png = tmp_dir / f"guard_{saved_dl.suggested_filename}"
    saved_dl.save_as(str(saved_png))
    assert saved_png.read_bytes()[:4] == b"\x89PNG"
    page.locator("#emptyOverlay").wait_for(state="visible", timeout=5000)

    assert not errors, "Errores JS/Consola detectados en modo file://:\n" + "\n".join(errors)
    context.close()


def main() -> None:
    assert INDEX_HTML.is_file(), f"No existe compilación {INDEX_HTML}"
    port = find_free_port()
    base_url = f"http://127.0.0.1:{port}"

    server_proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "backend.server:app", "--host", "127.0.0.1", "--port", str(port), "--log-level", "warning"],
        cwd=str(ROOT_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    try:
        wait_for_health(base_url, timeout_s=15.0)
        with tempfile.TemporaryDirectory() as tmp_raw:
            tmp_dir = Path(tmp_raw)
            env_shot = os.environ.get("E2E_SCREENSHOT_DIR", "").strip()
            shot_dir = Path(env_shot) if env_shot else (tmp_dir / "shots")
            shot_dir.mkdir(parents=True, exist_ok=True)

            with sync_playwright() as p:
                browser = launch_browser(p)
                try:
                    print(f"[1/2] Ejecutando E2E Modo Híbrido ({base_url}) ...")
                    run_hybrid_e2e(browser, base_url, tmp_dir, shot_dir)
                    print("[2/2] Ejecutando E2E Modo Offline file:// ...")
                    run_offline_file_fallback_e2e(browser, tmp_dir, shot_dir)
                finally:
                    browser.close()
        print("ALL PLAYWRIGHT E2E V3 TESTS (HYBRID + OFFLINE FALLBACK) PASSED!")
    finally:
        server_proc.terminate()
        try:
            server_proc.wait(timeout=5.0)
        except subprocess.TimeoutExpired:
            server_proc.kill()


if __name__ == "__main__":
    main()
