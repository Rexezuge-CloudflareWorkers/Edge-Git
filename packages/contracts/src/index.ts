/**
 * The endpoints the SPA and the worker share (`@rexezuge/contracts`): one definition validates the request on the
 * worker, documents it at `/docs` and types the call in the SPA.
 *
 * Only `/user/me` and the token group are converted so far; the other routes are plain Hono handlers with hand-copied
 * SPA types. See `docs/agents/contracts-todo.md` for the rest.
 */
export { currentUserSchema, userContract } from './user';
export type { CurrentUserResponse } from './user';
export { createdTokenSchema, rotatedTokenSchema, tokenMetadataSchema, tokenRepoGrantSchema, tokenScopeSchema, tokensContract } from './tokens';
export type { CreatedToken, RotatedToken, TokenMetadata, TokenScope } from './tokens';
