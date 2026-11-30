# AGENTS.md

Edge-Git: Cloudflare Workers git server (`@edge-git/monorepo`, `pnpm@11.2.2`).

- **Git core**: `packages/git-protocol` (pkt-line, v2 upload/v0 receive builders/parsers), `packages/git-service` (`GitService` facade + `IsoGitFs` over `dofs` via `DofsFsAdapter.createDofsFs` + `GitCache` mixin + `isomorphic-git`).
- **Kit**: `@rexezuge/{errors,i18n,shared,d1,runtime,identity,http,web,contracts,tooling,cli,testing}`, consumed from npm through one pnpm catalog in `pnpm-workspace.yaml` (all at the same exact version; see the SDK's [`docs/design-charter.md`](https://github.com/Rexezuge-CloudflareWorkers/SDK/blob/main/docs/design-charter.md) and [`docs/conventions.md`](https://github.com/Rexezuge-CloudflareWorkers/SDK/blob/main/docs/conventions.md)). The API worker is `createApiApp` (`@rexezuge/http/hono`); the cron Durable Object is `CronTasksDurableObject`; the encrypted DAOs extend the kit's `EncryptedDAO`; the SPA's i18n, language and notice state, palette (`@rexezuge/web/styles.css`) and typed calls are the kit's; repo scripts, workflows, ESLint, tsconfig, Prettier and the Pages proxy come from `@rexezuge/tooling` through `rexezuge sync` (`.rexezuge.jsonc` is the manifest; `rexezuge doctor` must stay at 100). Kit properties this repo depends on: `@rexezuge/errors` derives `name` and the wire `Exception.Type` from `new.target.name`, so the minify step must keep `keepNames: true`; `@rexezuge/web` takes `react` as a **peer**, so bump the kit's range before bumping React here; `@rexezuge/http`'s CSP is `script-src 'self'` with no inline script (the Vite shell has none; `rexezuge spa-shell verify` warns if that changes). Edge-Git keeps only what is product logic — see each package's `AGENTS.md`.
- **Storage**: `apps/background` `RepoWorker` facade (one per repo, `getByName(fullName)`, 5GB, `/repo` bare; lifecycle in `RepoLifecycle`, reads in `RepoReadRpc`) + `CronTasksWorker` (the kit's `CronTasksDurableObject`; `*/10 * * * *` and `7 */4 * * *`, one Durable Object instance per schedule); D1 `migrations/0021_squash.sql` (single baseline squashed from 0001–0020: users, repos, PATs, issues, pulls, FTS, webhooks, releases, teams, audit, checks).
- **Auth**: `/user/*` Cloudflare Access (the kit's `accessAuth`: demo→dev→JWT→`ACCESS` binding; the demo and dev bypasses only for `ENVIRONMENT` in `development|dev|local|test`; `AccessAuthService` is the same resolution for the public read paths; never trust `Cf-Access-Authenticated-User-Email`); email login, globally-unique mutable username (`user ↔ org` single namespace); git anon (public fetch) + PAT Basic/Bearer (`TokenService`, sha256 `edge-git-pat:` prefix, `MAX_TOKENS_PER_USER=5`, inherits repo/org permissions).
- **Identity**: `users.id` is the stable account key; email is a mutable attribute, so an address can change without moving repositories, grants, or tokens. Migration `0028_user_identity.sql` adds `users.id` + `users.current_email`, the `user_emails` address registry (`is_verified=1` may authenticate; a changed-from address is kept `is_verified=0` for attribution and released for re-registration), and a `user_id` FK on every user-keyed table (backfilled case-insensitively via the registry; `NULL` = unknown actor, resolved through the legacy string column). `users.email` is now the **frozen anchor** — immutable, and the target of the three surviving foreign keys — because D1 honours neither `PRAGMA foreign_keys = off` nor `PRAGMA legacy_alter_table = on` and `defer_foreign_keys` does not suppress `ON DELETE CASCADE`, so those references cannot be repointed without losing rows. Resolution: login via `user_emails`; permissions/ownership via `user_id` (email fallback for pre-0028 rows); notifications via `user_id`; the realtime inbox shard is `sha256("user:<id>")` (never the address, or a change re-shards the DO); attribution via `*_user_id` → username. The auth middleware publishes the account id as `AuthenticatedUserId` next to the address. `UserIdentityService` is the kit's (`@rexezuge/identity`), re-exported from `packages/backend-services/src/identity/` as a thin subclass that binds this repo's `UserDAO`/`UserEmailDAO` as the defaults; bound once per request scope as `Tokens.UserIdentityService`. It owns `resolveAccount`/`resolveAccountId`/`resolveAccountById`/`resolveOrRegister`/`setPrimaryEmail`/`linkVerifiedEmail` (address → registry → `users.id`, fail-closed, only a _verified_ address resolves); `UserService.upsertUser` is resolve-then-register via the same free functions, so an alias never forks a second account. `setPrimaryEmail` is deliberately **not routed** — Access is the only authenticator, so a self-service change needs a proof-of-control confirm step first. Admins change an address with `scripts/change-email.ts` (claim → move → revoke, refuses a live address, never touches the anchor; `--dry-run` prints the plan).
- **Identity privacy**: the address is no longer the identity; D1 keeps `*_email`/`created_by` store keys untouched as frozen anchors, API responses expose only current usernames via `IdentityResolver` (`Tokens.IdentityResolver`, batch `UserDAO.getByEmails/getByUsernames`, miss → `ghost`) + `presentMany/presentSingle` in `apps/api/src/workers/routes/IdentityPresenter.ts` (`creator/author/actor/username`, `mergedBy/resolvedBy/dismissedBy`, `createdBy` as username; audit `userEmail` → `username`, filters accept `username|email`); only `GET /user/me` returns self email.
- **API**: `apps/api` `EdgeGitWorker` on `createApiApp` (Hono+Chanfana; plain handlers are registered on the raw Hono instance, `GET /user/me` and the token group are `@edge-git/contracts` endpoints) (`/:owner/:repo/info/refs|git-upload-pack|git-receive-pack` + `/user/me|repos|orgs|tokens|issues` + `/users/:username` + `/health`, `/docs`); permissions `admin|write|read` (org `owner|member`, owner+member may create org repos); `apps/api/src/index.ts` re-exports DOs for bindings.
- **Web**: `apps/web` Vite SPA, build embeds `dist/index.html` → `apps/api/src/generated/spa-shell.ts`.
- **Composition**: single scope per request via `scopeMiddleware` (`getScope(c).get(Tokens.X)`; `createRequestScope(env)` is the composition root, table-driven DAO wiring + single `PermissionService` binding); `Container` + `createServiceContext` + `AppConfiguration` + `memoizeAsync`/`NullLogger`/`FixedClock` in `@edge-git/backend-runtime/di+config` are the DI foundation. See `docs/agents/runtime/AGENTS.md`.
- **i18n**: the API answers English messages in the kit's `{Exception:{Type,Message}}` envelope; the SPA translates by `Type` (`apps/web/src/lib/backendErrors.ts`). Web i18n is `createSpaI18n` (`SUPPORTED_LANGUAGES` 12 tags, English eager, the rest one Vite chunk each); English UI text uses Title Case. See `apps/web/AGENTS.md`.

## Commands

```bash
pnpm install
pnpm run checks:all
pnpm --filter @edge-git/web build
pnpm run typegen
pnpm exec wrangler dev --config ./wrangler.jsonc
```

No committed `wrangler.jsonc`. God-file guard 300/400 warn-only.

## Layers

```
shared → 0 deps
contracts → 0 deps (importable by the SPA)
backend-runtime → 0 only
backend-data, git-protocol → 0 only
git-service → 0-2
backend-services → 0-2 (not apps)
background → 0-3
api → 0-3 + contracts + background (no DAO value imports in endpoints)
```

## Import Direction

```
Layer 0: shared                          — zero @edge-git/* deps
Layer 1: backend-runtime                 → layer 0 only
Layer 2: backend-data, git-protocol      → layer 0 only
Layer 2-3: git-service                   → layers 0–2 (not backend-services/apps)
Layer 3: backend-services                → layers 0–2 (not apps)
(no Layer 4 by design)
Layer 5: apps/background                 → layers 0–3 + git-* (not apps/api)
         apps/api                        → layers 0–3 + background (NOT git-service directly; NOT backend-data/dao except type-only)
```

Enforced by ESLint `no-restricted-imports` in `eslint.config.mjs`: `apps/api` blocks `→ @edge-git/git-service` (all imports) and `→ @edge-git/backend-data/dao` (`allowTypeImports: true`). `apps/api → apps/background` re-export is allowed (`src/index.ts` re-exports `CronTasksWorker`, `RepoWorker` for bindings).

## Index

| Area                                            | Guide                                          |
| ----------------------------------------------- | ---------------------------------------------- |
| API worker, auth, routes                        | `apps/api/AGENTS.md`                           |
| Contracts still to convert                      | `docs/agents/contracts-todo.md`                |
| Background worker, cron phases, task visibility | `apps/background/AGENTS.md`                    |
| Web SPA, router, i18n/Title Case conventions    | `apps/web/AGENTS.md`                           |
| Business logic, service domain map              | `packages/backend-services/AGENTS.md`          |
| D1/DAO layer                                    | `packages/backend-data/AGENTS.md`              |
| Git pkt-line/protocol roles                     | `packages/git-protocol/AGENTS.md`              |
| Bindings, wrangler, env vars, DI                | `docs/agents/runtime/AGENTS.md`                |
| Tests, thresholds, mock patterns                | `docs/agents/testing/AGENTS.md`                |
| Feature: git protocol + repos (Facade/Adapter)  | `docs/agents/features/git-protocol/AGENTS.md`  |
| Feature: permissions + visibility (Policy)      | `docs/agents/features/permissions/AGENTS.md`   |
| Feature: collaboration (Observer/Numbering)     | `docs/agents/features/collaboration/AGENTS.md` |
| Feature: automation (Template/Retry/Sandbox)    | `docs/agents/features/automation/AGENTS.md`    |
