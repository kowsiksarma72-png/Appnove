// Optional backend origin for split deployments (e.g. Netlify frontend + external Node backend).
const RUNTIME_API_BASE =
  typeof window !== 'undefined' && typeof (window as { __APPNOVA_API_BASE__?: unknown }).__APPNOVA_API_BASE__ === 'string'
    ? String((window as { __APPNOVA_API_BASE__?: string }).__APPNOVA_API_BASE__)
    : '';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || RUNTIME_API_BASE || '').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  if (!path || /^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

// Session bearer token kept exclusively in JavaScript memory (never localStorage/sessionStorage).
let activeBearerToken: string | null = null;

export function setAuthToken(token: string | null): void {
  activeBearerToken = token;
}

export function getAuthToken(): string | null {
  return activeBearerToken;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function isUnauthorizedError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (activeBearerToken) {
    headers.set('Authorization', `Bearer ${activeBearerToken}`);
  }
  if (options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(apiUrl(url), {
    ...options,
    headers,
  });

  const contentType = resp.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await resp.json() : await resp.text();

  if (!resp.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed (HTTP ${resp.status})`;
    throw new ApiError(errMsg, resp.status);
  }

  return data as T;
}
