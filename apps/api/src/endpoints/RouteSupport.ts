import type { Context } from 'hono';
import { errorResponseFromUnknown } from '@rexezuge/http';
import { isD1DailyLimitError } from '@rexezuge/d1';
import { createRequestScope } from '@edge-git/backend-services/composition';
import { tryGetRequestScope, asScopedContext } from '@edge-git/backend-runtime/di';
import { toServiceStatus as toMappedStatus } from '@edge-git/backend-services/errors';
import { readJsonBody } from '../workers/routes/BodyParser';

type JsonContext = Context | { req: { json: () => Promise<unknown>; header?: (name: string) => string | undefined } };

/**
 * Helpers shared by the route modules.
 *
 * Replaces the `BaseRoute` Template Method this repo carried (Otter's `IBaseRoute`): no route here is a class, so its
 * `handle`/`handleRequest` shell was dead code, and the error mapping it owned is the kit's. A class-based route now
 * extends the kit's `FamilyRoute` (see `workers/contracts`); these are the plain-function helpers the Hono handlers
 * use. The wire envelope for a caught failure comes from `@rexezuge/http`'s `errorResponseFromUnknown`, the same
 * mapper the worker's `onError` uses.
 */

/**
 * Single-scope resolution. Prefers the per-request container installed by `scopeMiddleware`; falls back to a fresh
 * scope for call sites outside middleware ordering (tests, git auth helpers).
 *
 * The installed scope is asked for, not caught: the kit's `tryGetRequestScope` answers "no scope" by construction, so
 * the branch cannot drift from the throwing form's notion of a missing scope. A context whose `get` *throws* is a
 * broken context rather than a missing scope, and it is allowed to surface.
 */
function getScope(c: { get(key: string): unknown; env: unknown }): ReturnType<typeof createRequestScope> {
  return tryGetRequestScope(asScopedContext(c)) ?? createRequestScope(c.env as Env);
}

/**
 * Strict JSON body reader. Distinguishes malformed JSON (`malformed: true`) from a valid empty object: callers must
 * return 400 on malformed instead of collapsing to `{}` and surfacing a misleading `required` error.
 */
function readJson<T>(c: JsonContext): Promise<{ malformed: boolean; oversized: boolean; body: T }> {
  return readJsonBody<T>(c);
}

/**
 * Clamped `?limit=` parser. Returns `def` when missing/unparsable, clamped to `[1, max]` otherwise. Trims whitespace
 * so `?limit= 20 ` and `?limit=` both fall back to `def` instead of producing 0/1 via `Number("   ")`.
 */
function parseLimit(url: string, def = 100, max = 100): number {
  try {
    const raw = new URL(url).searchParams.get('limit');
    if (raw === null || raw.trim() === '') return def;
    const n = Number(raw.trim());
    if (!Number.isFinite(n)) return def;
    return Math.min(max, Math.max(1, Math.floor(n)));
  } catch {
    return def;
  }
}

function toServiceStatus(error: unknown): 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 {
  return toMappedStatus(error);
}

/**
 * Mask internal details on 500: callers must use this instead of echoing `error.message` directly, otherwise D1/DO
 * internals leak to clients.
 */
function toSafeErrorMessage(error: unknown, fallback: string): string {
  const status = toServiceStatus(error);
  if (status === 500) return fallback;
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Status to `Exception.Type` for a direct validation return, so a call site that would have written
 * `c.json({ error: msg }, status)` keeps the wire shape `{Exception:{Type,Message}}`. A registry over `switch`: the
 * mapping is data, and an unknown status falls through to `InternalServerError` without a `default:` branch.
 */
const ERROR_TYPE_REGISTRY: Readonly<Record<number, string>> = {
  400: 'BadRequest',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'NotFound',
  409: 'Conflict',
  413: 'PayloadTooLarge',
  429: 'RateLimited',
};

function toErrorType(status: number): string {
  return ERROR_TYPE_REGISTRY[status] ?? 'InternalServerError';
}

function toErrorBody(status: number, message: string): { Exception: { Type: string; Message: string } } {
  return { Exception: { Type: toErrorType(status), Message: message } };
}

function jsonError(c: Context, message: string, status: number): Response;
function jsonError(c: Context, type: string, message: string, status: number): Response;
function jsonError(c: Context, typeOrMessage: string, messageOrStatus: string | number, status = 400): Response {
  if (typeof messageOrStatus === 'number') {
    return c.json({ Exception: { Type: toErrorType(messageOrStatus), Message: typeOrMessage } }, messageOrStatus as 400);
  }
  return c.json({ Exception: { Type: typeOrMessage, Message: messageOrStatus } }, status as 400);
}

/**
 * A caught failure as the family envelope, through the kit mapper: a 4xx keeps its message, a 5xx is masked, a retryable
 * `DatabaseError` is 503 and a spent D1 daily allowance is 503 with `Retry-After`.
 */
function toErrorResponse(error: unknown): Response {
  return errorResponseFromUnknown(
    error,
    (body, status, headers) => Response.json(body, { status, ...(headers !== undefined && { headers }) }),
    { dailyLimit: isD1DailyLimitError },
  );
}

export { getScope, jsonError, parseLimit, readJson, toErrorBody, toErrorResponse, toErrorType, toSafeErrorMessage, toServiceStatus };
