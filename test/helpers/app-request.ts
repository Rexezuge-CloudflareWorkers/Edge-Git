/**
 * A request the way the SPA sends it to the worker.
 *
 * The worker's kit guards (`createApiApp` hardening) refuse a `/user/*` mutation that carries no `Origin` (or
 * `Referer`) and one whose body is not declared `application/json`. A browser always sends both, so a suite that drives
 * the worker with a bare `new Request(url, init)` would measure the guards instead of the route. This fills in what a
 * same-origin `fetch` would add and leaves anything the test sets itself alone, so a guard test can still send a
 * hostile `Origin` or `text/plain`.
 */
const MUTATING_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function appRequest(url: string, init: RequestInit = {}): Request {
  const method = (init.method ?? 'GET').toUpperCase();
  if (!MUTATING_METHODS.has(method)) return new Request(url, init);
  const headers = new Headers(init.headers);
  if (!headers.has('origin') && !headers.has('referer')) headers.set('origin', new URL(url).origin);
  if (typeof init.body === 'string' && !headers.has('content-type')) headers.set('content-type', 'application/json');
  // `fetch` declares an empty body as `Content-Length: 0`; a bare `Request` carries no length at all.
  if ((init.body === undefined || init.body === null) && !headers.has('content-length')) headers.set('content-length', '0');
  return new Request(url, { ...init, headers });
}

export { appRequest };
