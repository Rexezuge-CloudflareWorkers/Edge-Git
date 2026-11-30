/**
Pure route-input helpers (no Hono/D1 imports).

Why: `decodeURIComponent` on `:member`/`:reviewer` params threw `URIError`
(500) on malformed escapes, and `Number(limit)` silently coerced `NaN` to a
default. Centralizing fail-closed parsing keeps every route consistent and
unit-testable without a request context.
*/
import { PayloadTooLargeError } from '@rexezuge/errors';
import { readRequestBody } from '@rexezuge/http';

function decodeRouteParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function parseLimitParam(raw: string | null | undefined, fallback: number, max: number): number {
  if (raw == null || raw.trim() === '') return fallback;
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n) || n < 1 || n > max) return fallback;
  return n;
}

function parseContentLength(header: string | null | undefined): number | null {
  if (header == null || header.trim() === '') return null;
  const n = Number(header.trim());
  if (!Number.isSafeInteger(n) || n < 0) return null;
  return n;
}

/**
The body of a git smart-HTTP POST, inflated and capped by the kit's `readRequestBody`.

`git` compresses a fetch request over 1 KiB (`Content-Encoding: gzip`, the media type stays `application/x-git-*-request`)
and neither the platform nor the kit's body cap inflates it, so the pkt-line parser would see gzip bytes. Only `gzip`
(and `x-gzip`) and `identity` are admitted: an unknown coding is a 415 and a body that is not gzip a 400, both thrown to
the kit's error boundary. `maxBytes` caps the *inflated* size, so a gzip bomb never grows past it plus one chunk; past it
the result is `null` and the caller answers git's own `ERR ... too large` 413.
*/
async function readGitBody(request: Request, maxBytes: number): Promise<Uint8Array | null> {
  try {
    return await readRequestBody(request, { maxBytes, encodings: ['gzip'] });
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return null;
    throw error;
  }
}

export { decodeRouteParam, parseLimitParam, parseContentLength, readGitBody };
