import { mapError } from '@rexezuge/http';
import type { ServiceError, ErrorResponse } from '@rexezuge/errors';

// Domain policies over the kit's error mapper. The wire mapping itself (the `{ Exception: { Type, Message } }`
// envelope, the 5xx masking, the spent-D1-allowance 503 + `Retry-After`, zod validation to 400) is the kit's
// `mapError` from `@rexezuge/http`, shared with the API boundary's `onError`, so a typed 5xx cannot leak here while
// being masked there. What stays local is what is domain policy, not wire format: how a status is collapsed to the
// JSON API's known set, and the existence-hiding / fail-closed idioms.
//
// Git smart-http pkt-line paths never serialize this envelope: they keep plain-text / `ERR` packets.

const KNOWN_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 409, 413, 429]);

function buildBody(error: ServiceError): ErrorResponse {
  // The envelope and its 5xx masking both live in the kit, so a new boundary
  // cannot get the disclosure rule subtly wrong.
  return error.toErrorResponse().body;
}

function toServiceStatus(error: unknown): 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 {
  const { status } = mapError(error);
  // Registry over branching: known wire statuses pass through, everything
  // else (including 5xx typed errors) collapses to 500 for the JSON API.
  if (KNOWN_STATUSES.has(status)) return status as 400 | 401 | 403 | 404 | 409 | 413 | 429;
  return 500;
}

// Existence-hiding policy: private/missing resources map to null (caller → 404/401).
async function hideExistence<T>(fn: () => Promise<T | null>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

// Fail-closed policy: auth/permission reads must never degrade to allow.
// Use for `TokenService` grant reads, `gitAuthForRepo` role checks, and
// push-protection resolution — errors propagate instead of becoming null.
async function failClosed<T>(fn: () => Promise<T>): Promise<T> {
  return fn();
}

export { toServiceStatus, hideExistence, failClosed, buildBody };
