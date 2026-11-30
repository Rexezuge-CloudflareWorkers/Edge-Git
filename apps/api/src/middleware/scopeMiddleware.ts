import type { FamilyMiddleware } from '@rexezuge/http/hono';
import { setRequestScope as kitSetRequestScope } from '@rexezuge/runtime';
import { createServiceContext, setServiceContext, asScopedContext } from '@edge-git/backend-runtime/di';
import { createRequestScope } from '@edge-git/backend-services/composition';

/**
 * Single-scope-per-request middleware (composition-root pattern).
 *
 * Creates one `Container` + one `ServiceContext` per request and stores them on the Hono context. Handlers resolve
 * via `getScope(c)` instead of calling `createRequestScope(c.env)` per handler (which minted N scopes per request and
 * defeated singleton memoization). Mounted by the worker as the first `beforeAuth` hook, so the auth step's account
 * resolver and the audit hook share it.
 */
const scopeMiddleware: FamilyMiddleware<Env> = async (c, next) => {
  const scoped = asScopedContext(c);
  kitSetRequestScope(scoped, createRequestScope(c.env));
  setServiceContext(scoped, createServiceContext(c.env));
  await next();
};

export { scopeMiddleware };
