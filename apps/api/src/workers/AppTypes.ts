import type { RawRoutes } from '@rexezuge/http/hono';

/**
 * The Hono app the route modules register on: the raw instance `createApiApp` hands `routes` as `{ hono }`.
 *
 * Raw rather than the chanfana router (`ApiApp`) because these are plain handlers, not schema-driven `FamilyRoute`
 * classes: the raw instance keeps Hono's path-typed `c.req.param('owner')` (a `string`), the chanfana router widens
 * it to `string | undefined`. Raw routes sit at the same slot as every other route, after each guard, limiter and
 * auth step and inside the same error boundary; they are simply not in the OpenAPI document (they never were).
 */
type EdgeGitApp = RawRoutes<Env>['hono'];

export type { EdgeGitApp };
