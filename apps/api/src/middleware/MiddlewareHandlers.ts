import { accessAuth } from '@rexezuge/http/hono';
import type { FamilyMiddleware } from '@rexezuge/http/hono';
import { Tokens } from '@edge-git/backend-services/composition';
import { AuditService } from '@edge-git/backend-services/audit';
import { ConfigurationManager } from '@edge-git/backend-runtime/config';
import { DEMO_USER_EMAIL } from '@edge-git/shared/constants';
import { flushDueWebhookDeliveries } from '@/workers/routes/SocialEmit';
import { getScope } from './GitAuth';
import type { RequestContext } from './GitAuth';

/**
 * Cloudflare Access for `/user/*`, as the kit's `accessAuth`.
 *
 * Resolution order (demo, dev, JWT, `ACCESS` binding), the `email_verified` refusal and the single rejection message
 * are the kit's. The demo and dev bypasses are an allow-list decision (`ConfigurationManager.auth.isBypassAllowed`:
 * only an explicit development `ENVIRONMENT`). The account id is what identifies the caller for anything id-keyed
 * (notifications, realtime inbox), so it is published next to the address; a request whose account cannot be
 * resolved (no id) is refused rather than continued under the address alone.
 */
const userAuthentication: FamilyMiddleware<Env> = accessAuth<Env>({
  teamDomain: (env) => env.TEAM_DOMAIN,
  policyAud: (env) => env.POLICY_AUD,
  devBypass: (env) => ({ allowed: ConfigurationManager.auth.isBypassAllowed(env), email: env.DEV_AUTH_EMAIL }),
  demo: (env) => ({ enabled: ConfigurationManager.auth.isDemoMode(env), email: DEMO_USER_EMAIL }),
  resolveUserId: async (email, c) => (await getScope(c).get(Tokens.UserService).upsertUser(email)).id,
});

const webhookFlushHandler: FamilyMiddleware<Env> = async (c, next) => {
  await next();
  if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return;
  try {
    const waitUntil = (c.executionCtx as ExecutionContext | undefined)?.waitUntil?.bind(c.executionCtx);
    if (typeof waitUntil === 'function') {
      waitUntil(flushDueWebhookDeliveries(c.env).catch(() => undefined));
    }
  } catch {
    // Flush is best-effort; cron covers the gap.
  }
};

// Audit-everything (AccessBridge activityAudit pattern): records every
// request on the mounted prefixes — including reads and the audit readers
// themselves — via `waitUntil`, never failing the request. Must be
// registered BEFORE authentication middleware so denied requests are also
// captured (`AuthenticatedUserEmailAddress` is read in `finally`, after
// downstream auth has run; missing → `unknown`).
const activityAuditHandler: FamilyMiddleware<Env> = async (c, next) => {
  let status = 500;
  try {
    await next();
    try {
      status = c.res.status;
    } catch {
      status = 200;
    }
  } finally {
    try {
      let email = 'unknown';
      try {
        email = c.get('AuthenticatedUserEmailAddress') ?? 'unknown';
      } catch {
        email = 'unknown';
      }
      const event = AuditService.buildRequestEvent(c.req.raw, email, status);
      // Reuse the per-request scope so audit uses the same memoized
      // singletons (no second Secrets Store round-trip). Published through
      // the domain event bus so fan-out stays behind the mediator.
      const scope = getScope(c);
      const record = scope
        .get(Tokens.DomainEventBus)
        .emit({ type: 'audit.record', event })
        .catch(() => undefined);
      const waitUntil = (c.executionCtx as ExecutionContext | undefined)?.waitUntil?.bind(c.executionCtx);
      if (typeof waitUntil === 'function') {
        waitUntil(record);
      } else {
        // No execution context (unit tests): fire-and-forget, never throws.
        void record;
      }
    } catch {
      // Auditing must never fail the request.
    }
  }
};

class MiddlewareHandlers {
  public static userAuthentication(): FamilyMiddleware<Env> {
    return userAuthentication;
  }

  // Immediate webhook dispatch for mutating requests: any handler that
  // enqueued deliveries (issues, PRs, pushes, stars…) gets them POSTed via
  // `waitUntil` right after the response, without adding latency. The cron
  // sweeper retries whatever fails. Reads never trigger a flush.
  public static webhookFlush(): FamilyMiddleware<Env> {
    return webhookFlushHandler;
  }

  public static activityAudit(): FamilyMiddleware<Env> {
    return activityAuditHandler;
  }
}

export { MiddlewareHandlers };

export type { GitAuthResult, RequestContext } from './GitAuth';

export { gitAuthForRepo, unauthorizedGit } from './GitAuth';
