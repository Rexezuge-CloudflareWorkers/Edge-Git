import { ServiceError } from '@rexezuge/errors';

class BackendError extends Error {
  readonly errorType: string | null;
  readonly status: number;

  constructor(message: string, errorType: string | null, status: number) {
    super(message);
    this.name = 'BackendError';
    this.errorType = errorType;
    this.status = status;
  }
}

// Two failure shapes reach the views: this module's `BackendError` (the hand-written `apiGet` / `apiPost` helpers) and
// the kit's `ServiceError` (the contract client and the `useCurrentUser` client), which carries the server's
// `Exception.Type` verbatim in `type`. Both answer the same two questions.
function getBackendErrorType(error: unknown): string | null {
  if (error instanceof BackendError) return error.errorType;
  if (error instanceof ServiceError) return error.type || null;
  return null;
}

function getBackendErrorStatus(error: unknown): number | null {
  if (error instanceof BackendError) return error.status;
  if (error instanceof ServiceError) return error.status;
  return null;
}

function extractErrorMessage(payloadText: string, status: number): { message: string; type: string | null } {
  if (!payloadText) return { message: `HTTP ${status}`, type: null };
  const MAX_MESSAGE_CHARS = 500;
  const truncate = (s: string): string => (s.length > MAX_MESSAGE_CHARS ? `${s.slice(0, MAX_MESSAGE_CHARS)}…` : s);
  try {
    const data = JSON.parse(payloadText) as {
      Exception?: { Type?: string; Message?: string };
      error?: string;
      message?: string;
    };
    const type = typeof data?.Exception?.Type === 'string' && data.Exception.Type.length > 0 ? data.Exception.Type : null;
    // AWS envelope first, then legacy `{error,message}`, then raw text.
    const exceptionMessage = data?.Exception?.Message;
    if (typeof exceptionMessage === 'string' && exceptionMessage.length > 0)
      return { message: truncate(exceptionMessage), type };
    const legacy = data?.message ?? data?.error;
    if (typeof legacy === 'string' && legacy.length > 0) return { message: truncate(legacy), type };
    if (type) return { message: `${type} (HTTP ${status})`, type };
  } catch {
    // Plain-text body (git paths, proxies): surface truncated as-is so an
    // Access-login HTML page cannot become an unbounded error string.
  }
  return { message: truncate(payloadText) || `HTTP ${status}`, type: null };
}

export async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const text = await response.text();
    const { message, type } = extractErrorMessage(text, response.status);
    throw new BackendError(message, type, response.status);
  }
  return response.json();
}

function buildQuery(params: Record<string, string | string[] | undefined>): string {
  const p = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    if (Array.isArray(value)) {
      for (const v of value) p.append(key, v);
    } else {
      p.set(key, value);
    }
  }
  return p.toString();
}

export async function apiGet<T>(path: string, params?: Record<string, string | string[] | undefined>): Promise<T> {
  const qs = params ? buildQuery(params) : '';
  return readJson<T>(await fetch(qs ? `${path}?${qs}` : path));
}

export async function apiPost<T>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  return readJson<T>(
    await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

export async function apiDelete<T>(path: string): Promise<T> {
  return readJson<T>(await fetch(path, { method: 'DELETE' }));
}

export async function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  return apiPost<T>(path, body, 'PATCH');
}

export async function apiPut<T>(path: string, body?: unknown): Promise<T> {
  return apiPost<T>(path, body, 'PUT');
}

export { buildQuery };

export { BackendError, getBackendErrorStatus, getBackendErrorType };

export function unwrapList<T>(data: Record<string, T[] | undefined>, key: string): T[] {
  return data[key] ?? [];
}

export async function apiAuthedFirst<T>(authedPath: string, publicPath: string, isAuthed?: boolean | null): Promise<T> {
  // Anonymous viewers hit Cloudflare Access on /user/* (302 → cross-origin
  // login HTML → CORS failure). Skip the wasted authed attempt entirely.
  if (isAuthed === false) {
    return apiGet<T>(publicPath);
  }
  try {
    return await apiGet<T>(authedPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const status = getBackendErrorStatus(error);
    // Fail closed on permission signals: 401/403/404 on the authed path must
    // surface instead of silently falling back to public (which masks denials
    // and doubles latency on every denied request).
    if (
      status === 401 ||
      status === 403 ||
      status === 404 ||
      /HTTP 40[134]/.test(message) ||
      /forbidden|unauthorized|not found/i.test(message)
    )
      throw error;
    return apiGet<T>(publicPath);
  }
}
