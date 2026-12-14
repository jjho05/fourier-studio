import type { LoadedImageSource } from '../types/fourier';
import { fetchImageViaBackend } from './apiBridge';

const LOGICAL_STAGE_W = 1080;
const LOGICAL_STAGE_H = 1920;
const MAX_READABLE_DIM = 4096;

export function verifyReadablePixels(img: HTMLImageElement, label = 'imagen'): HTMLCanvasElement {
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!Number.isFinite(nw) || !Number.isFinite(nh) || nw <= 0 || nh <= 0) {
    throw new Error(`La ${label} no tiene dimensiones válidas.`);
  }
  const maxSide = Math.max(nw, nh);
  const scale = maxSide > MAX_READABLE_DIM ? MAX_READABLE_DIM / maxSide : 1;
  const w = Math.max(1, Math.round(nw * scale));
  const h = Math.max(1, Math.round(nh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('No se pudo inicializar contexto 2D temporal.');
  }
  ctx.drawImage(img, 0, 0, w, h);
  // Forces security check on cross-origin tainted canvases
  ctx.getImageData(0, 0, 1, 1);
  return canvas;
}

export function loadImageElement(src: string, crossOrigin?: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) {
      img.crossOrigin = crossOrigin;
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo decodificar la imagen desde el origen dado.'));
    img.src = src;
  });
}

export function unwrapClientImageUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host.includes('google.') && (parsed.pathname === '/imgres' || parsed.pathname === '/url')) {
      const candidate =
        parsed.searchParams.get('imgurl') ||
        parsed.searchParams.get('url') ||
        parsed.searchParams.get('q');
      if (candidate) return candidate;
    }
    if (host.includes('bing.com') && parsed.pathname.includes('/images/')) {
      const mediaUrl = parsed.searchParams.get('mediaurl');
      if (mediaUrl) return mediaUrl;
    }
    if (host.includes('duckduckgo.com') && parsed.searchParams.has('uddg')) {
      const target = parsed.searchParams.get('uddg');
      if (target) return target;
    }
  } catch {
    // Not a standard absolute URL; return as-is
  }
  return trimmed;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif|ico)$/i;

export function isSupportedImageFile(file: File | null | undefined): file is File {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return IMAGE_EXT_RE.test(file.name);
}

export function extractUrlFromDataTransfer(dt: DataTransfer | null): string | null {
  if (!dt) return null;
  const htmlData = dt.getData('text/html');
  if (htmlData) {
    const doc = new DOMParser().parseFromString(htmlData, 'text/html');
    const imgEl = doc.querySelector('img[src]') as HTMLImageElement | null;
    if (imgEl && imgEl.getAttribute('src')) {
      return imgEl.getAttribute('src');
    }
  }
  const uriList = dt.getData('text/uri-list');
  if (uriList) {
    const firstLine = uriList
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));
    if (firstLine) return firstLine;
  }
  const plain = dt.getData('text/plain')?.trim();
  if (plain && (/^https?:\/\//i.test(plain) || /^data:image\//i.test(plain))) {
    return plain;
  }
  return null;
}

export function extractDroppedImageFromDataTransfer(
  dt: DataTransfer | null,
): { file?: File; url?: string } {
  if (!dt) return {};
  if (dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i++) {
      if (isSupportedImageFile(dt.files[i])) return { file: dt.files[i] };
    }
  }
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (isSupportedImageFile(f)) return { file: f };
      }
    }
  }
  const url = extractUrlFromDataTransfer(dt);
  if (url) return { url };
  return {};
}

export async function loadImageFromFile(file: File): Promise<LoadedImageSource> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const canvas = verifyReadablePixels(img, file.name);
    return {
      canvas,
      name: file.name || 'archivo.png',
      width: canvas.width,
      height: canvas.height,
      originType: 'file',
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function loadImageFromClipboardBlob(blob: Blob): Promise<LoadedImageSource> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(objectUrl);
    const canvas = verifyReadablePixels(img, 'portapapeles');
    return {
      canvas,
      name: 'pegado_portapapeles.png',
      width: canvas.width,
      height: canvas.height,
      originType: 'clipboard',
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function loadImageFromRemoteUrl(
  rawUrl: string,
  backendAvailable: boolean,
): Promise<LoadedImageSource> {
  const cleaned = unwrapClientImageUrl(rawUrl);
  if (!cleaned) {
    throw new Error('Ingresa una URL válida de imagen.');
  }

  if (/^data:image\//i.test(cleaned)) {
    const img = await loadImageElement(cleaned);
    const canvas = verifyReadablePixels(img, 'data-url');
    return {
      canvas,
      name: 'imagen_pegada.png',
      width: canvas.width,
      height: canvas.height,
      originType: 'url',
      sourceUrl: cleaned,
    };
  }

  if (!/^https?:\/\//i.test(cleaned)) {
    throw new Error('El enlace debe iniciar con http://, https:// o ser data:image/.');
  }

  // 1) In Hybrid Mode, try the CORS-free Python backend proxy first (resolves redirects + og:image)
  if (backendAvailable) {
    const proxied = await fetchImageViaBackend(cleaned);
    if (!/^data:image\//i.test(proxied.dataUrl)) {
      throw new Error('El servidor devolvió un formato de imagen inválido.');
    }
    const img = await loadImageElement(proxied.dataUrl);
    const canvas = verifyReadablePixels(img, proxied.filename || 'imagen');
    return {
      canvas,
      name: proxied.filename || 'imagen_url.png',
      width: canvas.width,
      height: canvas.height,
      originType: 'url',
      sourceUrl: proxied.resolvedUrl,
    };
  }

  // 2) Fallback in Browser-Only mode: try direct CORS Image load, then fetch()
  try {
    const img = await loadImageElement(cleaned, 'anonymous');
    const canvas = verifyReadablePixels(img, 'imagen remota');
    return {
      canvas,
      name: filenameFromUrl(cleaned),
      width: canvas.width,
      height: canvas.height,
      originType: 'url',
      sourceUrl: cleaned,
    };
  } catch {
    try {
      const resp = await fetch(cleaned, { mode: 'cors' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const loaded = await loadImageFromClipboardBlob(blob);
      return {
        ...loaded,
        name: filenameFromUrl(cleaned),
        originType: 'url',
        sourceUrl: cleaned,
      };
    } catch {
      throw new Error(
        'El servidor de ese enlace bloquea acceso CORS desde el navegador sin backend local. Inicia Fourier Studio con Python o copia/pega la imagen (Cmd/Ctrl + V).',
      );
    }
  }
}

function filenameFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const base = pathname.split('/').filter(Boolean).pop();
    if (base && base.length < 64) return decodeURIComponent(base);
  } catch {
    // ignore
  }
  return 'imagen_remota.png';
}

export function buildParametricPiCanvas(): LoadedImageSource {
  const canvas = document.createElement('canvas');
  canvas.width = LOGICAL_STAGE_W;
  canvas.height = 1200;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('No se pudo crear el lienzo para la curva de prueba Pi.');
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Clean dark background so transparent/auto bg removal handles it crisply too
  ctx.fillStyle = '#07090e';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const cx = canvas.width * 0.5;
  const cy = canvas.height * 0.5;

  // Halo ring around Pi with vibrant geometric contrast
  ctx.save();
  const grad = ctx.createLinearGradient(cx - 320, cy - 320, cx + 320, cy + 320);
  grad.addColorStop(0, '#38bdf8');
  grad.addColorStop(0.5, '#a855f7');
  grad.addColorStop(1, '#ff2d55');

  ctx.strokeStyle = grad;
  ctx.lineWidth = 22;
  ctx.beginPath();
  ctx.arc(cx, cy, 370, 0, Math.PI * 2);
  ctx.stroke();

  // Inner subtle ring
  ctx.strokeStyle = '#0ea5e9';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, 322, 0, Math.PI * 2);
  ctx.stroke();

  // Stylized bold Pi symbol
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 470px "Times New Roman", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('π', cx, cy + 16);
  ctx.restore();

  return {
    canvas,
    name: 'curva_pi_fourier.png',
    width: canvas.width,
    height: canvas.height,
    originType: 'parametric',
  };
}
