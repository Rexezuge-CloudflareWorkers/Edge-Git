import { accessJwksFetch, createMemoryD1, forgeAccessRequest } from '@rexezuge/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EdgeGitWorker } from '@/workers/EdgeGitWorker';
import { AccessAuthService } from '@edge-git/backend-services/auth';
import { appRequest } from './helpers/app-request';

// The worker's hardening is the kit's (`createApiApp`): security headers, request guards, rate limits, the error
// envelope. These tests pin what this repo configured on top of it, through the real worker.

const ORIGIN = 'https://git.example.com';
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

type Callable = { fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response> };

function call(env: unknown, request: Request): Promise<Response> {
  return (new EdgeGitWorker() as unknown as Callable).fetch(request, env, ctx);
}

const production = { ENVIRONMENT: 'production' };
// The dev bypass authenticates `/user/*` without a DB-backed account lookup being reached by the guard tests below.
const development = { ENVIRONMENT: 'development', DEV_AUTH_EMAIL: 'alice@example.com' };

describe('security headers', () => {
  it('stamp every response, errors included, with the cross-origin isolation set', async () => {
    for (const path of ['/health', '/user/me', '/nope/at/all/here']) {
      const res = await call(production, new Request(`${ORIGIN}${path}`));
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res.headers.get('Referrer-Policy')).toBe('same-origin');
      expect(res.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
      expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
      expect(res.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
      expect(res.headers.get('Permissions-Policy')).toContain('camera=()');
      expect(res.headers.get('X-Request-Id')).toBeTruthy();
    }
  });

  it('serves the SPA shell under a strict script policy: self only, no inline script', async () => {
    const res = await call(production, new Request(`${ORIGIN}/`));
    expect(res.headers.get('Content-Type')).toContain('text/html');
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    const scriptSrc = csp.split(';').find((directive) => directive.trimStart().startsWith('script-src')) ?? '';
    expect(scriptSrc.trim()).toBe("script-src 'self'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain('upgrade-insecure-requests');
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('marks account and private-reflection paths no-store, success and failure alike', async () => {
    for (const path of [
      '/user/me',
      '/user/repos/a/b',
      '/user/tokens',
      '/user/repos/o/r/keys',
      '/user/repos/o/r/export',
      '/user/repos/o/r/mirror',
      '/user/collaborators',
      '/user/notifications',
      '/repos/a/b/issues',
      '/alice/demo/pulls/1',
      '/user/orgs/acme/audit',
    ]) {
      const res = await call(production, new Request(`${ORIGIN}${path}`));
      expect(res.headers.get('Cache-Control'), path).toBe('no-store');
    }
    expect((await call(production, new Request(`${ORIGIN}/health`))).headers.get('Cache-Control')).not.toBe('no-store');
    expect((await call(production, new Request(`${ORIGIN}/search?q=tokens`))).headers.get('Cache-Control')).not.toBe('no-store');
    expect((await call(production, new Request(`${ORIGIN}/repos/o/r`))).headers.get('Cache-Control')).not.toBe('no-store');
  });
});

describe('authentication and the error envelope', () => {
  it('answers an unauthenticated /user request with the 401 envelope', async () => {
    const res = await call(production, new Request(`${ORIGIN}/user/me`));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ Exception: { Type: 'Unauthorized' } });
  });

  it('keeps /user (the Access entry point) outside the auth step', async () => {
    const res = await call(production, new Request(`${ORIGIN}/user?welcome=1`, { redirect: 'manual' }));
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/user/?welcome=1');
  });

  it('answers an unmatched path with the NotFound envelope, not a bare text 404', async () => {
    const res = await call(production, new Request(`${ORIGIN}/a/b/c/d/e`));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ Exception: { Type: 'NotFound' } });
  });

  it('masks an account-lookup failure instead of echoing the database error', async () => {
    const env = {
      ...development,
      DB: {
        prepare: () => {
          throw new Error('D1_ERROR: no such table: users (SELECT secret FROM users)');
        },
      },
    };
    const res = await call(env, new Request(`${ORIGIN}/user/me`));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(JSON.stringify(await res.json())).not.toMatch(/D1_ERROR|SELECT|users/);
  });

  it('honours the dev bypass only for an explicit development ENVIRONMENT (an allow-list, not "not production")', async () => {
    const req = new Request(`${ORIGIN}/`);
    for (const environment of ['staging', 'preview', 'prodcution', 'production', undefined]) {
      const svc = new AccessAuthService({ ENVIRONMENT: environment, DEV_AUTH_EMAIL: 'dev@example.com' });
      await expect(svc.getAuthenticatedUserEmail(req), String(environment)).rejects.toThrow();
    }
    for (const environment of ['development', 'dev', 'local', 'test']) {
      const svc = new AccessAuthService({ ENVIRONMENT: environment, DEV_AUTH_EMAIL: 'dev@example.com' });
      await expect(svc.getAuthenticatedUserEmail(req), environment).resolves.toBe('dev@example.com');
    }
  });
});

describe('request guards on /user/*', () => {
  const body = JSON.stringify({ name: 'demo' });

  it('rejects a mutation with no Origin or Referer, and one from a foreign origin', async () => {
    const bare = await call(
      development,
      new Request(`${ORIGIN}/user/repos`, { method: 'POST', body, headers: { 'Content-Type': 'application/json' } }),
    );
    expect(bare.status).toBe(403);
    const foreign = await call(
      development,
      new Request(`${ORIGIN}/user/repos`, {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      }),
    );
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toMatchObject({ Exception: { Type: 'Forbidden' } });
  });

  it('rejects a non-JSON mutation body with 415 and an oversized one with 413', async () => {
    const text = await call(
      development,
      new Request(`${ORIGIN}/user/repos`, { method: 'POST', body, headers: { 'Content-Type': 'text/plain', Origin: ORIGIN } }),
    );
    expect(text.status).toBe(415);
    const big = await call(
      development,
      appRequest(`${ORIGIN}/user/repos`, { method: 'POST', body, headers: { 'Content-Length': String(1_048_577) } }),
    );
    expect(big.status).toBe(413);
    expect(await big.json()).toMatchObject({ Exception: { Type: 'PayloadTooLarge' } });
  });

  it('rejects a method outside the allow-list with 405 and an Allow header', async () => {
    const res = await call(development, new Request(`${ORIGIN}/user/repos`, { method: 'PROPFIND' }));
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toContain('GET');
  });
});

describe('the git smart-HTTP plane', () => {
  const pack = (cfg: Record<string, string> = {}) => ({ ...production, ...cfg });

  it('answers a guard rejection in plain text, which is what a git client prints', async () => {
    const tooLarge = await call(
      pack(),
      new Request(`${ORIGIN}/alice/demo/git-receive-pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-git-receive-pack-request', 'Content-Length': String(52_428_801) },
        body: new Uint8Array([0]),
      }),
    );
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.headers.get('Content-Type')).toContain('text/plain');
    expect(await tooLarge.text()).toMatch(/larger|too large/i);

    const wrongMethod = await call(
      pack(),
      new Request(`${ORIGIN}/alice/demo/git-upload-pack`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/x-git-upload-pack-request' },
        body: new Uint8Array([0]),
      }),
    );
    expect(wrongMethod.status).toBe(404);
  });

  it('lets a pack through up to the configured ceiling, which the route then enforces itself', async () => {
    // 2 MiB is over the 1 MiB default every other path gets, and under the 50 MiB pack ceiling: the kit does not refuse it,
    // so the route's own gate (auth first, then the exact-length check) answers instead.
    const res = await call(
      pack({ MAX_PACK_BYTES: '104857600' }),
      new Request(`${ORIGIN}/alice/demo/git-receive-pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-git-receive-pack-request', 'Content-Length': String(2 * 1_048_576) },
        body: new Uint8Array([0]),
      }),
    );
    expect(res.status).not.toBe(413);
  });

  it('needs no Origin: it is not a cookie-authenticated surface, and the type is what git sends', async () => {
    const res = await call(
      pack(),
      new Request(`${ORIGIN}/alice/demo/git-upload-pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-git-upload-pack-request' },
        body: new Uint8Array([0]),
      }),
    );
    expect([403, 415]).not.toContain(res.status);
  });

  describe('content-type guard (allowByPath, exact types)', () => {
    const post = (path: string, headers: Record<string, string>) =>
      call(pack(), new Request(`${ORIGIN}${path}`, { method: 'POST', headers, body: new Uint8Array([0]) }));
    const UPLOAD = '/alice/demo/git-upload-pack';
    const RECEIVE = '/alice/demo/git-receive-pack';
    const UPLOAD_TYPE = 'application/x-git-upload-pack-request';
    const RECEIVE_TYPE = 'application/x-git-receive-pack-request';

    it.each([
      [UPLOAD, UPLOAD_TYPE],
      [RECEIVE, RECEIVE_TYPE],
    ])('admits the type git sends on %s, with or without Content-Encoding: gzip', async (path, type) => {
      expect([403, 415]).not.toContain((await post(path, { 'Content-Type': type })).status);
      // git compresses a fetch request over 1 KiB; the encoding is not part of the media type the guard reads.
      expect([403, 415]).not.toContain((await post(path, { 'Content-Type': type, 'Content-Encoding': 'gzip' })).status);
    });

    it.each([
      [UPLOAD, 'application/json'],
      [UPLOAD, 'text/plain'],
      [UPLOAD, 'application/x-www-form-urlencoded'],
      [UPLOAD, RECEIVE_TYPE],
      [RECEIVE, 'application/json'],
      [RECEIVE, 'multipart/form-data; boundary=x'],
      [RECEIVE, UPLOAD_TYPE],
    ])('answers 415 in plain text on %s for %s', async (path, type) => {
      const res = await post(path, { 'Content-Type': type });
      expect(res.status).toBe(415);
      expect(res.headers.get('Content-Type')).toContain('text/plain');
    });

    it('answers 415 on both paths when the body declares no type', async () => {
      expect((await post(UPLOAD, {})).status).toBe(415);
      expect((await post(RECEIVE, {})).status).toBe(415);
    });

    it('leaves the advertisement GET alone: it carries no body', async () => {
      const res = await call(pack(), new Request(`${ORIGIN}/alice/demo/info/refs?service=git-upload-pack`));
      expect(res.status).not.toBe(415);
    });

    it('leaves the JSON routes as they were: JSON in, anything else out, and the git types are not admitted there', async () => {
      const body = JSON.stringify({ name: 'demo' });
      const json = await call(
        development,
        new Request(`${ORIGIN}/user/repos`, { method: 'POST', body, headers: { 'Content-Type': 'application/json', Origin: ORIGIN } }),
      );
      expect(json.status).not.toBe(415);
      for (const type of ['text/plain', UPLOAD_TYPE, RECEIVE_TYPE]) {
        const res = await call(
          development,
          new Request(`${ORIGIN}/user/repos`, { method: 'POST', body, headers: { 'Content-Type': type, Origin: ORIGIN } }),
        );
        expect(res.status, type).toBe(415);
      }
    });
  });

  it('throttles by client address before authentication, in plain text with Retry-After', async () => {
    const env = pack();
    // One worker for the whole loop: the in-isolate buckets live on the app instance.
    const worker = new EdgeGitWorker() as unknown as Callable;
    let last: Response | undefined;
    for (let i = 0; i < 61; i += 1) {
      last = await worker.fetch(
        new Request(`${ORIGIN}/alice/demo/git-upload-pack`, {
          method: 'POST',
          headers: { 'CF-Connecting-IP': '203.0.113.7', 'Content-Type': 'application/x-git-upload-pack-request' },
          body: new Uint8Array([0]),
        }),
        env,
        ctx,
      );
    }
    expect(last?.status).toBe(429);
    expect(last?.headers.get('Content-Type')).toContain('text/plain');
    expect(last?.headers.get('Retry-After')).toMatch(/^\d+$/);
  });
});

describe('Cloudflare Access sign-in (a really signed token, verified end to end)', () => {
  const TEAM = 'https://team.example.com';
  const AUD = 'aud-edge-git';
  const account = {
    id: 'usr_alice',
    user_id: 'usr_alice',
    is_verified: 1,
    email: 'alice@example.com',
    current_email: 'alice@example.com',
    username: 'alice',
  };
  const env = (db: ReturnType<typeof createMemoryD1>) => ({ ENVIRONMENT: 'production', TEAM_DOMAIN: TEAM, POLICY_AUD: AUD, DB: db.asD1() });

  beforeEach(() => vi.stubGlobal('fetch', accessJwksFetch(TEAM)));
  afterEach(() => vi.unstubAllGlobals());

  it('signs the caller in and answers GET /user/me through the shared contract', async () => {
    const db = createMemoryD1();
    db.when(/./, { first: account, rows: [account] });
    const request = await forgeAccessRequest(`${ORIGIN}/user/me`, { email: 'alice@example.com', aud: AUD, teamDomain: TEAM });
    const res = await call(env(db), request);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: 'alice@example.com', username: 'alice' });
  });

  it('refuses a token for another audience and one whose email is not verified', async () => {
    const db = createMemoryD1();
    db.when(/./, { first: account, rows: [account] });
    const wrongAud = await forgeAccessRequest(`${ORIGIN}/user/me`, { email: 'alice@example.com', aud: 'someone-else', teamDomain: TEAM });
    expect((await call(env(db), wrongAud)).status).toBe(401);
    const unverified = await forgeAccessRequest(`${ORIGIN}/user/me`, {
      email: 'alice@example.com',
      aud: AUD,
      teamDomain: TEAM,
      emailVerified: false,
    });
    expect((await call(env(db), unverified)).status).toBe(401);
    // Neither reached the account lookup (the denied requests are still audited, by design).
    expect(db.callsMatching(/FROM users|user_emails/)).toHaveLength(0);
  });
});
