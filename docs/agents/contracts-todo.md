# Contracts: what is converted, what is left

`@edge-git/contracts` (`packages/contracts`) holds the endpoints the SPA and the worker share, as `@rexezuge/contracts` definitions. The worker registers them with `registerContract` (`apps/api/src/workers/routes/ContractRoutes.ts`); the SPA calls them through `createContractClient` (`apps/web/src/services/*`).

This API has about 225 endpoints, so only a slice is converted. The rest are plain Hono handlers on the raw instance (`apps/api/src/workers/AppTypes.ts`) with hand-copied SPA types in `apps/web/src/*Types.ts`, which is the drift the contracts remove.

## Converted

| Group         | Endpoints                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| Current user  | `GET /user/me`                                                                                               |
| Access tokens | `GET /user/tokens`, `POST /user/tokens`, `POST /user/tokens/:tokenId/rotate`, `DELETE /user/tokens/:tokenId` |

## To convert, one group per change

Each group is one `defineContract` in `packages/contracts/src`, one `registerContract` block in `ContractRoutes.ts` (delete the old handler in the route module), and the matching SPA service moved to `createContractClient`. Suggested order, smallest and most self-contained first:

1. `PATCH /user/me/username`: the handler also moves Durable Objects; keep that logic in a service and leave the route a thin handler.
2. Deploy keys, repo security settings, mirror and import (`DeployKeyRoutes`, `SecurityRoutes`, `MirrorRoutes`, `ImportRoutes`).
3. Org, team and audit (`OrgRoutes`, `TeamRoutes`, `AuditRoutes`).
4. Repository CRUD and the read model (`RepoRoutes`, `RepoReadModelRoutes`), then issues and pulls (the largest groups; several handlers return `Response` objects with their own headers, which a contract handler may do).
5. Releases, assets, projects, discussions, wiki, snippets, social, notifications, realtime tickets.

Not contract candidates: the git smart-HTTP plane (`info/refs`, `git-upload-pack`, `git-receive-pack`: binary pkt-line bodies, PAT or deploy-key auth), the SPA shell routes, `/health`, and the `/realtime` WebSocket upgrade.

## Behaviour to expect when converting

- Request validation errors become the kit's 400 (chanfana's message) instead of the handler's hand-written one.
- A handler that returns a status other than 200/201/202/203/204 (for example a 426) cannot be declared in a contract; keep it a plain handler.
- `status: 201` is declared per endpoint; `DELETE` answers a body unless `response: null` (204), which changes what the SPA service reads.
- Response schemas are not parsed on the server; turn on `validateResponses` in the client during development to catch drift.
