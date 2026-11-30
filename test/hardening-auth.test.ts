import { describe, expect, it } from 'vitest';
import { AccessAuthService } from '@edge-git/backend-services/auth';
import { TokenService } from '@edge-git/backend-services/auth';
import type { D1Queryable } from '@edge-git/backend-data/utils';
import { ReleaseAssetStore } from '@edge-git/background/ReleaseAssetStore';

function tokenDb() {
  const tokens: Array<Record<string, unknown>> = [
    {
      token_id: 't1',
      user_email: 'ALICE@Example.COM',
      token_hash: 'h',
      name: 't',
      expires_at: 9999999999,
      last_used_at: null,
      created_at: 1,
      scopes: '["repo:read"]',
    },
  ];
  const statement = (query: string, params: unknown[]) => {
    const q = query.replace(/\s+/g, ' ').trim();
    return {
      first<T>(): Promise<T | null> {
        return Promise.resolve(null);
      },
      all<T>(): Promise<{ results: T[] }> {
        if (q.includes('FROM user_access_tokens WHERE')) {
          const rows = tokens.filter((t) => String(t.user_email).toLowerCase() === String(params[0]).toLowerCase());
          return Promise.resolve({ results: rows as T[] });
        }
        return Promise.resolve({ results: [] });
      },
      run(): Promise<{ success: boolean }> {
        return Promise.resolve({ success: true });
      },
    };
  };
  const db = { prepare: (q: string) => ({ bind: (...p: unknown[]) => statement(q, p) }) };
  return db as unknown as D1Queryable;
}

describe('access context normalization', () => {
  it('lowercases and rejects malformed ctx emails', async () => {
    const svc = new AccessAuthService({ ENVIRONMENT: 'production' });
    await expect(
      svc.getAuthenticatedUserEmail(new Request('https://x/'), {
        access: { getIdentity: async () => ({ email: '  ALICE@Example.COM  ' }) },
      }),
    ).resolves.toBe('alice@example.com');
    await expect(
      svc.getAuthenticatedUserEmail(new Request('https://x/'), {
        access: { getIdentity: async () => ({ email: 'not-an-email' }) },
      }),
    ).rejects.toThrow();
    await expect(
      svc.getAuthenticatedUserEmail(new Request('https://x/'), {
        access: { getIdentity: async () => ({ email: 'a b@c.com' }) },
      }),
    ).rejects.toThrow();
  });
});

describe('token list normalization', () => {
  it('finds tokens regardless of email case', async () => {
    const svc = new TokenService({ DB: tokenDb() } as never);
    // Grant DAO + repo DAO are only used for enrichment; stub via empty tables
    // by pointing at the same fake (listByToken returns [] on unknown query).
    const tokens = await svc.listTokens('alice@example.com');
    expect(tokens).toHaveLength(1);
    const upper = await svc.listTokens('ALICE@EXAMPLE.COM');
    expect(upper).toHaveLength(1);
  });
});

describe('release asset store hardening', () => {
  function fakeFs() {
    const files = new Map<string, Uint8Array>();
    return {
      promises: {
        mkdir: async () => undefined,
        writeFile: async (p: string, b: Uint8Array) => {
          files.set(p, b);
        },
        readFile: async (p: string) => {
          const v = files.get(p);
          if (!v) throw new Error('ENOENT');
          return v;
        },
        unlink: async (p: string) => {
          files.delete(p);
        },
        readdir: async () => [],
        rmdir: async () => undefined,
      },
    } as never;
  }

  it('rejects traversal ids and masks store failures', async () => {
    const store = new ReleaseAssetStore(fakeFs(), {} as Env);
    await expect(store.store({ releaseId: '../evil', assetId: 'a', bytes: new Uint8Array([1]) })).resolves.toMatchObject({
      ok: false,
      status: 400,
    });
    await expect(store.load({ releaseId: '../evil', assetId: 'a' })).resolves.toBeNull();
    const failingFs = {
      promises: {
        mkdir: async () => undefined,
        writeFile: async () => {
          throw new Error('D1_SECRET_PATH=/tmp/secret');
        },
      },
    } as never;
    const failing = new ReleaseAssetStore(failingFs, {} as Env);
    const res = (await failing.store({ releaseId: 'r1', assetId: 'a1', bytes: new Uint8Array([1]) })) as {
      ok: boolean;
      error: string;
    };
    expect(res.ok).toBe(false);
    expect(res.error).toBe('failed to store asset');
    expect(res.error).not.toContain('SECRET');
  });
});
