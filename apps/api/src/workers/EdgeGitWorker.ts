import { AbstractEntrypointWorker, dispatchCronToDurableObject } from '@edge-git/backend-runtime/base';
import { ConfigurationManager } from '@edge-git/backend-runtime/config';
import { createLogger } from '@edge-git/backend-runtime/logger';
import { ErrorSanitizationUtil } from '@edge-git/shared/utils';
import { RESERVED_NAMESPACE_NAMES } from '@edge-git/shared/constants';
import { isD1DailyLimitError } from '@rexezuge/d1';
import { errorDocument } from '@rexezuge/http';
import { createApiApp } from '@rexezuge/http/hono';
import type { ApiApp } from '@rexezuge/http/hono';
import { MiddlewareHandlers } from '@/middleware';
import { RATE_LIMIT_RULES } from '@/middleware/rateLimitConfig';
import { scopeMiddleware } from '@/middleware/scopeMiddleware';
import { SPA_HTML } from '@/generated/spa-shell';
import { registerGitRoutes } from './routes/GitRoutes';
import { registerForkRoutes, registerUserForkRoutes } from './routes/ForkRoutes';
import { registerRepoRoutes, registerUserRepoRoutes, registerUserRepoReadModelRoutes } from './routes/RepoRoutes';
import { registerBranchRoutes } from './routes/BranchRoutes';
import { registerRuleRoutes } from './routes/RuleRoutes';
import { registerFileWriteRoutes } from './routes/FileWriteRoutes';
import { registerContractRoutes } from './routes/ContractRoutes';
import { registerIssueRoutes, registerUserIssueRoutes } from './routes/IssueRoutes';
import {
  registerPullRoutes,
  registerUserPullMergeRoutes,
  registerUserPullRoutes,
  registerPullThreadRoutes,
  registerUserPullThreadRoutes,
} from './routes/PullRoutes';
import { registerRealtimePublicRoutes, registerRealtimeUserRoutes } from './routes/RealtimeRoutes';
import { registerUserProfileRoutes, registerUserSettingsRoutes } from './routes/UserRoutes';
import { registerOrgRoutes } from './routes/OrgRoutes';
import { registerTeamRoutes } from './routes/TeamRoutes';
import { registerAuditRoutes } from './routes/AuditRoutes';
import { registerSearchRoutes } from './routes/SearchRoutes';
import { registerUserNotificationRoutes } from './routes/NotificationRoutes';
import { registerSocialRoutes, registerUserSocialRoutes } from './routes/SocialRoutes';
import { registerWebhookRoutes } from './routes/WebhookRoutes';
import { registerCheckPublicRoutes, registerCheckUserRoutes } from './routes/CheckRoutes';
import { registerImportRoutes } from './routes/ImportRoutes';
import { registerMirrorRoutes } from './routes/MirrorRoutes';
import { registerDeployKeyRoutes } from './routes/DeployKeyRoutes';
import { registerSecurityRoutes } from './routes/SecurityRoutes';
import { registerReleaseAssetPublicRoutes, registerReleaseAssetUserRoutes } from './routes/ReleaseAssetRoutes';
import { registerReleasePublicRoutes, registerReleaseUserRoutes } from './routes/ReleaseRoutes';
import { registerProjectPublicRoutes, registerProjectUserRoutes } from './routes/ProjectRoutes';
import { registerDiscussionPublicRoutes, registerDiscussionUserRoutes } from './routes/DiscussionRoutes';
import { registerWikiPublicRoutes, registerWikiUserRoutes } from './routes/WikiRoutes';
import { registerSnippetPublicRoutes, registerSnippetUserRoutes } from './routes/SnippetRoutes';
import { registerCollabPublicRoutes, registerCollabUserRoutes } from './routes/CollabRoutes';


const logger = createLogger('EdgeGitWorker');

/**
 * The git smart-HTTP plane: `info/refs`, `git-upload-pack`, `git-receive-pack`.
 *
 * Its callers are git clients (anonymous, or PAT / deploy-key Basic or Bearer), not browsers. Every option below that
 * is scoped to that plane matches exactly these three suffixes and nothing else.
 */
const GIT_PLANE = /^\/[^/]+\/[^/]+\/(?:info\/refs|git-upload-pack|git-receive-pack)$/;
const GIT_RECEIVE_PACK = /^\/[^/]+\/[^/]+\/git-receive-pack$/;
const GIT_UPLOAD_PACK = /^\/[^/]+\/[^/]+\/git-upload-pack$/;
// The two `/user/*` routes whose JSON body carries base64 content (a file write, a release asset upload).
const FILE_WRITE = /^\/user\/repos\/[^/]+\/[^/]+\/contents$/;
const RELEASE_ASSET_UPLOAD = /^\/user\/repos\/[^/]+\/[^/]+\/releases\/[^/]+\/assets$/;

const DEFAULT_BODY_BYTES = 1_048_576;
const ceiling = (configured: number): number => Math.max(DEFAULT_BODY_BYTES, configured);
// base64 inflates ~4/3x; the routes' own byte-exact checks still enforce the real file and asset caps as 413.
const base64Ceiling = (rawBytes: number): number => Math.ceil(rawBytes * 1.4) + 4096;

/**
 * Paths whose responses must not be cached besides `/user/*`: anything that reflects issues, pulls or the audit log.
 * Public `/repos/*` stays cacheable otherwise. The kit applies `no-store` to every response on a sensitive path, error
 * envelopes and 404s included.
 */
const isReflectedPrivatePath = (path: string): boolean => path.includes('/issues') || path.includes('/pulls') || path.includes('/audit');

/**
 * One cron Durable Object instance per schedule.
 *
 * The kit's default forwards every tick to `idFromName('global')`, whose in-flight guard is one flag for the whole
 * object. This worker has two schedules (the 10-minute tick and the 4-hour code-search tick), and a long search
 * backfill used to answer `already_running` to the fast tick and drop token pruning. Naming the instance after the
 * schedule keeps the per-schedule single-flight the old Durable Object had.
 */
// TODO(sdk): offer a per-schedule instance name on the default `onScheduled` (e.g. a `cronInstanceName(event)` hook) so this override can go.
const cronInstanceName = (cron: string): string => (cron === '' ? 'global' : `cron:${cron}`);

type AppRouter = ApiApp<Env>;

class EdgeGitWorker extends AbstractEntrypointWorker {
  protected readonly app: AppRouter;

  constructor() {
    super();
    this.app = createApiApp<Env>({
      logger: (env) => createLogger('EdgeGitWorker', undefined, env),
      sensitivePaths: ['/user/', isReflectedPrivatePath],

      hardening: {
        // Scoped ceilings, never a global lift: every JSON body is capped at 1 MiB, and only the routes that carry a
        // pack, a fetch request or base64 file content take their configured ceiling (never below 1 MiB: a lower
        // configured limit is enforced, with its own message, by the route itself).
        maxBodyBytes: (env) => ({
          default: DEFAULT_BODY_BYTES,
          paths: [
            { match: GIT_RECEIVE_PACK, maxBytes: ceiling(ConfigurationManager.repo.getMaxPackBytes(env)) },
            { match: GIT_UPLOAD_PACK, maxBytes: ceiling(ConfigurationManager.repo.getMaxFetchBodyBytes(env)) },
            { match: FILE_WRITE, maxBytes: ceiling(base64Ceiling(ConfigurationManager.repo.getMaxFileBytes(env))) },
            { match: RELEASE_ASSET_UPLOAD, maxBytes: ceiling(base64Ceiling(ConfigurationManager.releases.getMaxAssetBytes(env))) },
          ],
        }),
        // The content-type (JSON only) and origin guards keep their defaults: every `/user/*` mutation. The git plane
        // sits outside both by construction: its POSTs are `application/x-git-*` from a non-browser client with no
        // Origin header, authenticated by a PAT or deploy key rather than an ambient cookie, so there is nothing for a
        // cross-site form to ride on.
        // TODO(sdk): a per-path content-type allow-list would let the git POSTs be pinned to `application/x-git-*-request` instead of being unguarded.
      },

      errors: {
        dailyLimit: isD1DailyLimitError,
        // A git client prints the response body, so a guard rejection or throttle on the git plane (413, 429, 405, 5xx)
        // answers plain text instead of the JSON envelope the SPA decodes. Status, `Retry-After` and the security
        // headers stay the kit's.
        shapes: [{ match: GIT_PLANE, toBody: (error) => errorDocument(error.message, 'text/plain') }],
        // The kit's own log line is static (error class, status, route). This is the open door for diagnosis: the
        // raw error of every 5xx, sanitized before it reaches the sink.
        reportUnhandled: (error, context) => {
          logger.error(
            'Unhandled worker error',
            { route: context.route, requestId: context.requestId },
            ErrorSanitizationUtil.sanitizeErrorForLogging(error),
          );
        },
      },

      auth: { '/user/*': MiddlewareHandlers.userAuthentication() },

      // Per-isolate token buckets (cron/DOs are the cross-isolate backstop). Git and public paths are throttled by
      // client address before authentication, `/user/*` rules by account after it. Table: `middleware/rateLimitConfig.ts`.
      rateLimits: RATE_LIMIT_RULES,

      hooks: {
        beforeAuth: [
          // Single-scope-per-request composition root: every handler, and the account resolver, shares it.
          { path: '*', handler: scopeMiddleware },
          // `/user` is the Cloudflare Access entry point: it redirects into the authenticated app and serves nothing,
          // so it answers before the auth step.
          { path: '/user', handler: (c) => Promise.resolve(c.redirect('/user/' + new URL(c.req.url).search)) },
          // Audit-everything runs BEFORE authentication so denied requests are captured too (email read in `finally`,
          // missing means `unknown`). Fetches stay unaudited: anonymous clone volume would explode D1 writes.
          { path: '/user/*', handler: MiddlewareHandlers.activityAudit() },
          // Immediate webhook dispatch after a push runs through `waitUntil` (cron retries the rest).
          { path: '/:owner/:repo/git-receive-pack', handler: MiddlewareHandlers.webhookFlush() },
          { path: '/:owner/:repo/git-receive-pack', handler: MiddlewareHandlers.activityAudit() },
        ],
        afterAuth: [{ path: '/user/*', handler: MiddlewareHandlers.webhookFlush() }],
      },

      routes: (_app, { hono: app, registerContract }) => {
        // User home (public shell; data is gated per-endpoint).
        app.get('/', (c) => c.html(SPA_HTML));
        app.get('/health', (c) => c.json({ ok: true, service: 'edge-git' }));

        registerGitRoutes(app);
        registerRealtimePublicRoutes(app);
        registerRepoRoutes(app);
        registerForkRoutes(app);
        registerIssueRoutes(app);
        registerPullRoutes(app);
        registerPullThreadRoutes(app);
        registerUserProfileRoutes(app);
        registerSearchRoutes(app);
        registerSocialRoutes(app);
        registerCheckPublicRoutes(app);
        registerReleasePublicRoutes(app);
        registerReleaseAssetPublicRoutes(app);
        registerProjectPublicRoutes(app);
        registerDiscussionPublicRoutes(app);
        registerWikiPublicRoutes(app);
        registerSnippetPublicRoutes(app);
        registerCollabPublicRoutes(app);

        // Protected UI/API surface (behind the `/user/*` auth step).
        // `GET /user/me` and the token group are `@rexezuge/contracts` endpoints (`@edge-git/contracts`).
        registerContractRoutes(registerContract);
        registerUserRepoRoutes(app);
        registerUserSettingsRoutes(app);
        registerOrgRoutes(app);
        registerTeamRoutes(app);
        registerAuditRoutes(app);
        registerUserRepoReadModelRoutes(app);
        registerBranchRoutes(app);
        registerRuleRoutes(app);
        registerFileWriteRoutes(app);
        registerUserForkRoutes(app);
        registerUserIssueRoutes(app);
        registerUserPullRoutes(app);
        registerUserPullMergeRoutes(app);
        registerUserPullThreadRoutes(app);
        registerUserSocialRoutes(app);
        registerUserNotificationRoutes(app);
        registerRealtimeUserRoutes(app);
        registerCollabUserRoutes(app);
        registerProjectUserRoutes(app);
        registerDiscussionUserRoutes(app);
        registerWikiUserRoutes(app);
        registerSnippetUserRoutes(app);
        registerReleaseUserRoutes(app);
        registerReleaseAssetUserRoutes(app);
        registerWebhookRoutes(app);
        registerCheckUserRoutes(app);
        registerImportRoutes(app);
        registerMirrorRoutes(app);
        registerDeployKeyRoutes(app);
        registerSecurityRoutes(app);

        // SPA catch-all — public shell for user home (/), profile home
        // (/:username, GitHub-style), repo home (/:owner/:repo), and the legacy
        // authenticated /user/* app.
        // Git Smart HTTP paths never reach here: they match exact routes above.
        app.get('*', (c) => {
          const path: string = new URL(c.req.url).pathname;
          if (
            path === '/' ||
            path === '/settings' ||
            path === '/new' ||
            path === '/search' ||
            path === '/notifications' ||
            path === '/snippets' ||
            path.startsWith('/user/') ||
            path.startsWith('/snippets/')
          ) {
            return c.html(SPA_HTML);
          }
          if (/^\/[^/]+\/?$/.test(path)) {
            // Single-segment profile shell — never shadow reserved API/UI roots.
            const segment = path.replace(/^\//, '').replace(/\/$/, '').toLowerCase();
            if (!RESERVED_NAMESPACE_NAMES.has(segment)) return c.html(SPA_HTML);
            return c.notFound();
          }
          if (/^\/[^/]+\/[^/]+\/?$/.test(path)) {
            return c.html(SPA_HTML);
          }
          if (/^\/[^/]+\/[^/]+\/issues\/[^/]+\/?$/.test(path)) {
            return c.html(SPA_HTML);
          }
          if (/^\/[^/]+\/[^/]+\/pulls\/[^/]+\/?$/.test(path)) {
            return c.html(SPA_HTML);
          }
          if (/^\/[^/]+\/[^/]+\/commit\/[^/]+\/?$/.test(path)) {
            return c.html(SPA_HTML);
          }
          if (/^\/[^/]+\/[^/]+\/compare\/?$/.test(path)) {
            return c.html(SPA_HTML);
          }
          if (/^\/[^/]+\/[^/]+\/commits\/?$/.test(path)) {
            return c.html(SPA_HTML);
          }
          return c.notFound();
        });
      },
    });
  }

  protected async onRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return this.app.fetch(request, env, ctx);
  }

  /**
   * The sink for an unhandled rejection at this base's boundary.
   *
   * The kit's default logs the class name and a short type/code only, which is safe but blind. This worker's call path
   * can carry a secret (a token, a webhook signing secret, a bearer header), so the message stays the kit's static
   * one and the *value* is redacted here, where the threat model lives.
   */
  protected override reportUnhandled(message: string, error: unknown): void {
    logger.error(message, ErrorSanitizationUtil.sanitizeErrorForLogging(error));
  }

  protected override onScheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(dispatchCronToDurableObject(env.CRON_TASKS, event, { instanceName: cronInstanceName(event.cron), logger }));
    return Promise.resolve();
  }
}

export { EdgeGitWorker };
