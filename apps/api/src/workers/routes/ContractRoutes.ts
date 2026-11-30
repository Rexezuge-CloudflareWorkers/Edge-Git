import type { RawRoutes } from '@rexezuge/http/hono';
import { tokensContract, userContract } from '@edge-git/contracts';
import { Tokens } from '@edge-git/backend-services/composition';
import { getScope } from './PublicViewerResolver';

type RegisterContract = RawRoutes<Env>['registerContract'];

/**
 * The endpoints that are `@rexezuge/contracts` definitions: `GET /user/me` and the personal-access-token group.
 *
 * The request is validated and documented by the contract's own schemas (the SPA calls the same objects through
 * `createContractClient`), so a handler here receives validated input and returns the response value. A thrown
 * `ServiceError` leaves through the kit's error boundary: a 4xx keeps its message, a 5xx is masked. The auth step is
 * the kit's `accessAuth` on `/user/*`, so the account address and id are always set (a contract endpoint with
 * `auth: 'access'` answers 401 otherwise).
 */
function registerContractRoutes(registerContract: RegisterContract): void {
  registerContract(userContract, {
    getCurrentUser: async (_input, c) => {
      const email = c.get('AuthenticatedUserEmailAddress');
      try {
        const profile = await getScope(c).get(Tokens.UserService).getProfileByEmail(email);
        return { email: profile.email, username: profile.username };
      } catch {
        // The caller is signed in even when the profile read fails; the SPA falls back to the address.
        return { email };
      }
    },
  });

  registerContract(tokensContract, {
    listTokens: async (_input, c) => {
      const tokens = await getScope(c).get(Tokens.TokenService).listTokens(c.get('AuthenticatedUserEmailAddress'));
      return {
        tokens: tokens.map((t) => ({
          tokenId: t.tokenId,
          name: t.name,
          expiresAt: t.expiresAt,
          lastUsedAt: t.lastUsedAt,
          createdAt: t.createdAt,
          scopes: t.scopes,
          tokenPrefix: t.tokenPrefix,
          repoGrants: t.repoGrants ?? [],
        })),
      };
    },
    createToken: ({ body }, c) =>
      getScope(c)
        .get(Tokens.TokenService)
        .createToken(c.get('AuthenticatedUserEmailAddress'), body.name, body.expiresInDays, body.scopes, body.repoGrants),
    // Rotation mints a fresh secret for the same token identity (name, scopes and repo grants are preserved; the lifetime
    // window restarts from the original duration). The old secret stops working immediately.
    rotateToken: ({ params }, c) =>
      getScope(c).get(Tokens.TokenService).rotateToken(params.tokenId, c.get('AuthenticatedUserEmailAddress')),
    revokeToken: async ({ params }, c) => {
      await getScope(c).get(Tokens.TokenService).deleteToken(params.tokenId, c.get('AuthenticatedUserEmailAddress'));
      return { ok: true };
    },
  });
}

export { registerContractRoutes };
