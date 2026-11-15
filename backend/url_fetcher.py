"""Descarga de imágenes remotas libre de CORS con desempaquetado y validación SSRF."""

from __future__ import annotations

import base64
import http.client
import ipaddress
import re
import socket
import ssl
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass

MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_REDIRECTS = 5
ALLOWED_SCHEMES = {"http", "https"}
_NAT64_WELL_KNOWN = ipaddress.IPv6Network("64:ff9b::/96")
_NAT64_LOCAL = ipaddress.IPv6Network("64:ff9b:1::/48")
VALID_IMAGE_MIMES = {
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/webp",
    "image/gif",
    "image/bmp",
    "image/svg+xml",
}


class UrlFetchError(Exception):
    """Error diagnosticable al resolver o descargar un enlace remoto."""

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


@dataclass
class FetchedImage:
    resolved_url: str
    mime_type: str
    data_url: str
    filename: str
    byte_length: int


def unwrap_known_image_url(raw_url: str) -> str:
    """Desempaqueta URLs envoltorio frecuentes (Google Imágenes, páginas Wikimedia File)."""
    url = raw_url.strip()
    parsed = urllib.parse.urlparse(url)

    # Google Imágenes: .../imgres?imgurl=https%3A%2F%2F...
    if "google." in (parsed.netloc or "").lower() and parsed.path.startswith("/imgres"):
        qs = urllib.parse.parse_qs(parsed.query)
        target = qs.get("imgurl", [None])[0]
        if target and target.startswith(("http://", "https://")):
            return target

    # Wikimedia Commons ficha de archivo: .../wiki/File:Nombre.png -> Special:FilePath/Nombre.png
    if "wikimedia.org" in (parsed.netloc or "").lower() or "wikipedia.org" in (parsed.netloc or "").lower():
        m = re.match(r"^/wiki/File:(.+)$", parsed.path)
        if m:
            fname = m.group(1)
            return f"{parsed.scheme}://{parsed.netloc}/wiki/Special:FilePath/{fname}"

    return url


def _is_disallowed_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if (
        not ip_obj.is_global
        or ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    ):
        return True
    if isinstance(ip_obj, ipaddress.IPv6Address):
        if ip_obj in _NAT64_WELL_KNOWN or ip_obj in _NAT64_LOCAL:
            return True
        if ip_obj.ipv4_mapped is not None and _is_disallowed_ip(ip_obj.ipv4_mapped):
            return True
        if ip_obj.sixtofour is not None and _is_disallowed_ip(ip_obj.sixtofour):
            return True
        if ip_obj.teredo is not None:
            server_ip, client_ip = ip_obj.teredo
            if _is_disallowed_ip(server_ip) or _is_disallowed_ip(client_ip):
                return True
    return False


def _resolve_public_ips(hostname: str) -> list[str]:
    clean_host = hostname.strip().lower().rstrip(".")
    if not clean_host or clean_host == "localhost":
        raise UrlFetchError("No se permiten direcciones internas o localhost.", 403)

    try:
        infos = socket.getaddrinfo(clean_host, None, type=socket.SOCK_STREAM)
    except socket.gaierror:
        try:
            infos = socket.getaddrinfo(clean_host, None)
        except socket.gaierror as exc:
            raise UrlFetchError(f"No se pudo resolver el dominio '{clean_host}': {exc}", 502) from exc

    public_ips: list[str] = []
    for info in infos:
        ip_str = info[4][0].split("%")[0]
        ip_obj = ipaddress.ip_address(ip_str)
        if _is_disallowed_ip(ip_obj):
            raise UrlFetchError("El dominio resuelve a una IP privada/no pública bloqueada por seguridad.", 403)
        if ip_str not in public_ips:
            public_ips.append(ip_str)

    if not public_ips:
        raise UrlFetchError(f"No se encontraron direcciones públicas para '{clean_host}'.", 502)
    return public_ips


def _validate_public_http_url(url: str) -> urllib.parse.ParseResult:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme.lower() not in ALLOWED_SCHEMES or not parsed.netloc:
        raise UrlFetchError("El enlace debe iniciar con http:// o https://.", 400)
    if parsed.username or parsed.password:
        raise UrlFetchError("No se permiten credenciales incrustadas en la URL.", 400)
    try:
        _ = parsed.port
    except ValueError as exc:
        raise UrlFetchError("Puerto inválido en la URL.", 400) from exc

    hostname = (parsed.hostname or "").strip().lower()
    _resolve_public_ips(hostname)
    return parsed


def _sniff_image_mime(raw: bytes, header_mime: str, url_path: str) -> str | None:
    ct = (header_mime or "").split(";")[0].strip().lower()
    if ct in VALID_IMAGE_MIMES:
        return "image/jpeg" if ct == "image/jpg" else ct

    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    if raw.lstrip()[:60].lower().startswith((b"<svg", b"<?xml")):
        if b"<svg" in raw[:1024].lower():
            return "image/svg+xml"
    if url_path.lower().endswith(".png") and ct == "application/octet-stream":
        return "image/png"
    return None


def _extract_og_image(html_bytes: bytes, base_url: str) -> str | None:
    text = html_bytes[:200_000].decode("utf-8", errors="ignore")
    patterns = [
        r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']',
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:image["\']',
        r'<meta[^>]+name=["\']twitter:image["\'][^>]+content=["\']([^"\']+)["\']',
    ]
    for pat in patterns:
        m = re.search(pat, text, flags=re.IGNORECASE)
        if m:
            cand = urllib.parse.urljoin(base_url, m.group(1).strip())
            if cand.startswith(("http://", "https://")):
                return cand
    return None


class _PinnedHTTPConnection(http.client.HTTPConnection):
    def connect(self) -> None:
        ips = _resolve_public_ips(self.host)
        last_err: OSError | None = None
        for ip_str in ips:
            try:
                self.sock = socket.create_connection((ip_str, self.port), self.timeout, self.source_address)
                return
            except OSError as exc:
                last_err = exc
        if last_err is not None:
            raise last_err
        raise OSError(f"No se pudo conectar a {self.host}")


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def connect(self) -> None:
        ips = _resolve_public_ips(self.host)
        last_err: OSError | None = None
        for ip_str in ips:
            sock: socket.socket | None = None
            try:
                sock = socket.create_connection((ip_str, self.port), self.timeout, self.source_address)
                self.sock = self._context.wrap_socket(sock, server_hostname=self.host)
                return
            except OSError as exc:
                if sock is not None:
                    try:
                        sock.close()
                    except OSError:
                        pass
                last_err = exc
        if last_err is not None:
            raise last_err
        raise OSError(f"No se pudo conectar por TLS a {self.host}")


class _PinnedHTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req: urllib.request.Request) -> http.client.HTTPResponse:
        return self.do_open(_PinnedHTTPConnection, req)


class _PinnedHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req: urllib.request.Request) -> http.client.HTTPResponse:
        return self.do_open(
            _PinnedHTTPSConnection,
            req,
            context=self._context,
            check_hostname=self._check_hostname,
        )


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    max_redirections = MAX_REDIRECTS

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        current_hops = len(getattr(req, "redirect_dict", {}))
        if current_hops >= MAX_REDIRECTS:
            raise UrlFetchError(f"Demasiadas redirecciones HTTP (> {MAX_REDIRECTS}).", 502)
        resolved = urllib.parse.urljoin(req.full_url, newurl)
        _validate_public_http_url(resolved)
        return super().redirect_request(req, fp, code, msg, headers, resolved)


def _build_safe_opener() -> urllib.request.OpenerDirector:
    opener = urllib.request.OpenerDirector()
    for handler in (
        urllib.request.ProxyHandler({}),
        _PinnedHTTPHandler(),
        _PinnedHTTPSHandler(context=ssl.create_default_context()),
        _SafeRedirectHandler(),
        urllib.request.HTTPDefaultErrorHandler(),
        urllib.request.HTTPErrorProcessor(),
    ):
        opener.add_handler(handler)
    return opener


def _download_once(url: str) -> tuple[bytes, str, str]:
    _validate_public_http_url(url)
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
            "Accept": "image/avif,image/webp,image/png,image/jpeg,image/svg+xml,image/*;q=0.9,*/*;q=0.5",
        },
    )
    opener = _build_safe_opener()
    try:
        with opener.open(req, timeout=12) as resp:
            final_url = resp.geturl()
            _validate_public_http_url(final_url)
            ctype = resp.headers.get("Content-Type", "")
            raw = resp.read(MAX_IMAGE_BYTES + 1)
            if len(raw) > MAX_IMAGE_BYTES:
                raise UrlFetchError("La imagen remota supera el límite de 15 MB.", 413)
            return raw, ctype, final_url
    except UrlFetchError:
        raise
    except urllib.error.HTTPError as exc:
        raise UrlFetchError(f"El servidor remoto respondió HTTP {exc.code} ({exc.reason}).", 502) from exc
    except urllib.error.URLError as exc:
        raise UrlFetchError(f"No se pudo conectar al servidor remoto: {exc.reason}", 502) from exc


def fetch_remote_image(raw_url: str) -> FetchedImage:
    """Descarga imagen desde URL pública evitando bloqueos CORS del navegador."""
    unwrapped = unwrap_known_image_url(raw_url)
    raw, ctype, final_url = _download_once(unwrapped)
    parsed = urllib.parse.urlparse(final_url)

    mime = _sniff_image_mime(raw, ctype, parsed.path)
    if mime is None and "html" in (ctype or "").lower():
        og_url = _extract_og_image(raw, final_url)
        if og_url:
            raw2, ctype2, final_url2 = _download_once(og_url)
            parsed2 = urllib.parse.urlparse(final_url2)
            mime = _sniff_image_mime(raw2, ctype2, parsed2.path)
            if mime is not None:
                raw, ctype, final_url, parsed = raw2, ctype2, final_url2, parsed2

    if mime is None:
        short_ct = (ctype or "desconocido").split(";")[0].strip()
        raise UrlFetchError(
            f"El enlace devolvió contenido '{short_ct}' en lugar de una imagen directa.",
            415,
        )

    b64 = base64.b64encode(raw).decode("ascii")
    fname = urllib.parse.unquote(parsed.path.rsplit("/", 1)[-1]) or "imagen_remota"
    return FetchedImage(
        resolved_url=final_url,
        mime_type=mime,
        data_url=f"data:{mime};base64,{b64}",
        filename=fname,
        byte_length=len(raw),
    )
