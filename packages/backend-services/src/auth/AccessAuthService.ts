import { authenticateAccess } from '@rexezuge/http';
import type { AccessBinding } from '@rexezuge/http';
import { ConfigurationManager } from '@edge-git/backend-runtime/config';
import { DEMO_USER_EMAIL } from '@edge-git/shared/constants';

interface AccessAuthEnv {
  TEAM_DOMAIN?: string;
  POLICY_AUD?: string;
  DEV_AUTH_EMAIL?: string;
  DEMO_MODE?: string;
  ENVIRONMENT?: string;
  /**
   * The Cloudflare Access binding, when the deployment has one. Never a wrangler declaration: the kit reads it off
   * `env.ACCESS`, and its absence is a rejection, never an open door.
   */
  ACCESS?: AccessBinding;
}

/**
 * An identity source handed in by the caller instead of the `ACCESS` binding on `env` (a test double, or a context that
 * carries its own binding). The shape is the binding's: `getIdentity()`.
 */
interface AccessIdentityContext {
  access?: AccessBinding;
}

/**
 * Optional authentication for the public read paths.
 *
 * `/user/*` is authenticated by the kit's `accessAuth` middleware at the worker. This service answers the other
 * question: "is this anonymous request actually carrying an Access identity?", for routes that show a signed-in
 * viewer more than an anonymous one. It is a thin adapter over the kit's `authenticateAccess`, so the resolution
 * order (demo, dev, JWT, binding), the `email_verified` refusal and the single rejection message are the kit's.
 * The demo and dev bypasses are honored only when `ENVIRONMENT` is an explicit development name.
 */
class AccessAuthService {
  constructor(private readonly env: AccessAuthEnv) {}

  public async getAuthenticatedUserEmail(request: Request, accessCtx?: AccessIdentityContext): Promise<string> {
    return authenticateAccess(request, accessCtx?.access ?? this.env.ACCESS, {
      bypassAllowed: ConfigurationManager.auth.isBypassAllowed(this.env),
      isDemoMode: ConfigurationManager.auth.isDemoMode(this.env),
      demoUserEmail: DEMO_USER_EMAIL,
      devAuthEmail: this.env.DEV_AUTH_EMAIL ?? null,
      teamDomain: this.env.TEAM_DOMAIN ?? null,
      policyAud: this.env.POLICY_AUD ?? null,
    });
  }
}

export { AccessAuthService };
export type { AccessAuthEnv, AccessIdentityContext };
