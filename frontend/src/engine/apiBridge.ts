import type {
  BackendHealth,
  BatchComputeResponse,
  FftTaskPayload,
  TspTaskPayload,
  UrlFetchResponse,
} from '../types/fourier';

const DEFAULT_OFFLINE_HEALTH: BackendHealth = {
  available: false,
  checking: false,
  mode: 'browser_only',
  version: '3.0.0',
  cNativeLoaded: false,
  cNativeLib: '',
};

function apiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  if (window.location.protocol === 'file:') return '';
  return '';
}

export function isFileProtocol(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:';
}

export async function probeBackendHealth(timeoutMs = 950): Promise<BackendHealth> {
  if (isFileProtocol()) {
    return {
      ...DEFAULT_OFFLINE_HEALTH,
      error: 'Abierto desde file:// (modo autónomo navegador)',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${apiBaseUrl()}/api/health`, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const raw = (await resp.json()) as {
      ok?: boolean;
      version?: string;
      cNative?: { loaded?: boolean; lib?: string };
    };
    const available = Boolean(raw.ok);
    return {
      available,
      checking: false,
      mode: available ? 'hybrid' : 'browser_only',
      version: raw.version ?? '3.0.0',
      cNativeLoaded: Boolean(raw.cNative?.loaded),
      cNativeLib: raw.cNative?.lib ?? '',
    };
  } catch (err) {
    return {
      ...DEFAULT_OFFLINE_HEALTH,
      error: err instanceof Error ? err.message : 'Backend no disponible',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchImageViaBackend(url: string, timeoutMs = 15000): Promise<UrlFetchResponse> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${apiBaseUrl()}/api/fetch-url`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    if (!resp.ok) {
      let detail = `Error HTTP ${resp.status}`;
      try {
        const body = (await resp.json()) as { detail?: string };
        if (body.detail) detail = body.detail;
      } catch {
        // Ignore parse failure
      }
      throw new Error(detail);
    }
    return (await resp.json()) as UrlFetchResponse;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function batchComputeViaBackend(
  tspTasks: TspTaskPayload[],
  fftTasks: FftTaskPayload[],
  timeoutMs = 30000,
): Promise<BatchComputeResponse> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${apiBaseUrl()}/api/compute/batch`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tspTasks, fftTasks }),
    });
    if (!resp.ok) {
      let detail = `Compute C HTTP ${resp.status}`;
      try {
        const body = (await resp.json()) as { detail?: string };
        if (body.detail) detail = body.detail;
      } catch {
        // Ignore parse failure
      }
      throw new Error(detail);
    }
    return (await resp.json()) as BatchComputeResponse;
  } finally {
    window.clearTimeout(timer);
  }
}
