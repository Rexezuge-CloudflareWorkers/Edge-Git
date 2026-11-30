import type { RateLimitRule } from '@rexezuge/http/hono';

/**
 * Table-driven rate-limit rules, handed to `createApiApp({ rateLimits })`.
 *
 * Tune the numbers here, not in the worker. Buckets are per-isolate token buckets (the kit's in-isolate limiter, one
 * bucket map per rule); cron/DOs remain the cross-isolate backstop. The rule's `key` decides its slot:
 *
 * - `'ip'` runs before authentication, so the git smart-HTTP and public read paths (PAT or anonymous callers, no
 *   Access identity) are throttled by client address and the auth step itself is protected.
 * - `'identity'` runs after Access, so a `/user/*` rule is keyed on the account rather than on a shared NAT address.
 *
 * Which rules are git-facing: the first three. A throttled git request answers plain text (see the worker's
 * `errors.shapes`), because a git client prints the response body.
 */
interface RateLimitDef {
  path: string;
  windowMs: number;
  max: number;
  keyPrefix: string;
}

const GIT_RATE_LIMIT_DEFS: readonly RateLimitDef[] = [
  { path: '/:owner/:repo/git-upload-pack', windowMs: 60_000, max: 60, keyPrefix: 'git-fetch' },
  { path: '/:owner/:repo/git-receive-pack', windowMs: 60_000, max: 60, keyPrefix: 'git-push' },
  { path: '/:owner/:repo/info/refs', windowMs: 60_000, max: 120, keyPrefix: 'git-refs' },
];

const PUBLIC_RATE_LIMIT_DEFS: readonly RateLimitDef[] = [
  { path: '/search', windowMs: 60_000, max: 120, keyPrefix: 'search' },
  { path: '/users/*', windowMs: 60_000, max: 120, keyPrefix: 'public-users' },
  { path: '/repos/*', windowMs: 60_000, max: 300, keyPrefix: 'public-repos' },
];

const USER_RATE_LIMIT_DEFS: readonly RateLimitDef[] = [
  { path: '/user/tokens*', windowMs: 60_000, max: 30, keyPrefix: 'tokens' },
  { path: '/user/realtime/*', windowMs: 60_000, max: 60, keyPrefix: 'realtime' },
  { path: '/user/repos', windowMs: 60_000, max: 30, keyPrefix: 'repo-create' },
  { path: '/user/me/username', windowMs: 60_000, max: 10, keyPrefix: 'username-rename' },
  { path: '/user/orgs*', windowMs: 60_000, max: 60, keyPrefix: 'org-mutate' },
  { path: '/user/repos/:owner/:repo/import*', windowMs: 60_000, max: 10, keyPrefix: 'import' },
  { path: '/user/repos/:owner/:repo/mirror*', windowMs: 60_000, max: 20, keyPrefix: 'mirror' },
  { path: '/user/repos/:owner/:repo/hooks*', windowMs: 60_000, max: 30, keyPrefix: 'webhook-mutate' },
  { path: '/user/repos/:owner/:repo/contents*', windowMs: 60_000, max: 60, keyPrefix: 'file-write' },
  { path: '/user/repos/:owner/:repo/issues*', windowMs: 60_000, max: 120, keyPrefix: 'issues' },
  { path: '/user/repos/:owner/:repo/pulls*', windowMs: 60_000, max: 120, keyPrefix: 'pulls' },
  { path: '/user/repos/:owner/:repo/comments*', windowMs: 60_000, max: 120, keyPrefix: 'comments' },
  { path: '/user/audit*', windowMs: 60_000, max: 60, keyPrefix: 'audit-read' },
  { path: '/user/orgs/*/audit*', windowMs: 60_000, max: 60, keyPrefix: 'audit-org' },
  { path: '/user/notifications*', windowMs: 60_000, max: 120, keyPrefix: 'notifications' },
  { path: '/user/repos/:owner/:repo/branches*', windowMs: 60_000, max: 120, keyPrefix: 'branches' },
  { path: '/user/repos/:owner/:repo/rules*', windowMs: 60_000, max: 60, keyPrefix: 'rules' },
  { path: '/user/repos/:owner/:repo/collaborators*', windowMs: 60_000, max: 60, keyPrefix: 'collabs' },
  { path: '/user/repos/:owner/:repo/checks*', windowMs: 60_000, max: 120, keyPrefix: 'checks' },
  { path: '/user/repos/:owner/:repo/keys*', windowMs: 60_000, max: 60, keyPrefix: 'deploy-keys' },
  { path: '/user/repos/:owner/:repo/releases*', windowMs: 60_000, max: 120, keyPrefix: 'releases' },
  { path: '/user/repos/:owner/:repo/projects*', windowMs: 60_000, max: 120, keyPrefix: 'projects' },
  { path: '/user/repos/:owner/:repo/discussions*', windowMs: 60_000, max: 120, keyPrefix: 'discussions' },
  { path: '/user/repos/:owner/:repo/wiki*', windowMs: 60_000, max: 120, keyPrefix: 'wiki' },
  { path: '/user/repos/:owner/:repo/snippets*', windowMs: 60_000, max: 120, keyPrefix: 'snippets' },
  { path: '/user/repos/:owner/:repo/labels*', windowMs: 60_000, max: 120, keyPrefix: 'labels' },
  { path: '/user/repos/:owner/:repo/milestones*', windowMs: 60_000, max: 120, keyPrefix: 'milestones' },
  { path: '/user/repos/:owner/:repo/threads*', windowMs: 60_000, max: 120, keyPrefix: 'threads' },
  { path: '/user/repos/:owner/:repo/reviews*', windowMs: 60_000, max: 120, keyPrefix: 'reviews' },
  { path: '/user/repos/:owner/:repo/fork*', windowMs: 60_000, max: 30, keyPrefix: 'fork' },
  { path: '/user/repos/:owner/:repo/star*', windowMs: 60_000, max: 120, keyPrefix: 'social-star' },
  { path: '/user/repos/:owner/:repo/watch*', windowMs: 60_000, max: 120, keyPrefix: 'social-watch' },
  { path: '/user/stars*', windowMs: 60_000, max: 120, keyPrefix: 'social-stars-read' },
  { path: '/user/watches*', windowMs: 60_000, max: 120, keyPrefix: 'social-watches-read' },
];

/** Every definition, git first: the table the rules below are built from. */
const RATE_LIMIT_DEFS: readonly RateLimitDef[] = [...GIT_RATE_LIMIT_DEFS, ...PUBLIC_RATE_LIMIT_DEFS, ...USER_RATE_LIMIT_DEFS];

/**
 * Every rule, in registration order: git and public paths by client address, `/user/*` by account.
 */
const RATE_LIMIT_RULES: readonly RateLimitRule<Env>[] = [
  ...GIT_RATE_LIMIT_DEFS.map((def): RateLimitRule<Env> => ({ ...def, key: 'ip' })),
  ...PUBLIC_RATE_LIMIT_DEFS.map((def): RateLimitRule<Env> => ({ ...def, key: 'ip' })),
  ...USER_RATE_LIMIT_DEFS.map((def): RateLimitRule<Env> => ({ ...def, key: 'identity' })),
];

export { GIT_RATE_LIMIT_DEFS, PUBLIC_RATE_LIMIT_DEFS, RATE_LIMIT_DEFS, RATE_LIMIT_RULES, USER_RATE_LIMIT_DEFS };
export type { RateLimitDef };
