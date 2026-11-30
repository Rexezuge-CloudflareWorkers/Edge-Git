import { describe, expect, it } from 'vitest';
import { TokenService } from '@edge-git/backend-services/auth';
import { UserService } from '@edge-git/backend-services/user';
import { ReleaseAssetStore } from '@edge-git/background/ReleaseAssetStore';

describe('TokenService.resolveAccountEmail', () => {
  const resolve = (service: TokenService, token: { userEmail: string; userId?: string | null }): Promise<string> =>
    (service as unknown as { resolveAccountEmail(t: typeof token): Promise<string> }).resolveAccountEmail(token);
  const withIdentity = (resolveAccountById: (id: string) => Promise<{ email: string } | null>): TokenService =>
    new TokenService({ DB: {} as never } as never, { userIdentity: async () => ({ resolveAccountById }) as never });

  it('reports the address the owning account uses now, so a token survives an address change', async () => {
    const service = withIdentity(async () => ({ email: 'new@x.co' }));
    await expect(resolve(service, { userEmail: 'Old@X.co', userId: 'u1' })).resolves.toBe('new@x.co');
  });

  it('falls back to the stored anchor for a row with no account, or an account that is gone', async () => {
    await expect(
      resolve(
        withIdentity(async () => null),
        { userEmail: 'Old@X.co', userId: 'u1' },
      ),
    ).resolves.toBe('old@x.co');
    await expect(
      resolve(
        withIdentity(async () => ({ email: 'never@x.co' })),
        { userEmail: 'Old@X.co', userId: null },
      ),
    ).resolves.toBe('old@x.co');
  });

  it('degrades to the anchor on a missing registry, and refuses on any other fault', async () => {
    const legacy = withIdentity(async () => {
      throw new Error('D1_ERROR: no such table: user_emails');
    });
    await expect(resolve(legacy, { userEmail: 'Old@X.co', userId: 'u1' })).resolves.toBe('old@x.co');
    const outage = withIdentity(async () => {
      throw new Error('D1_ERROR: network connection lost');
    });
    await expect(resolve(outage, { userEmail: 'Old@X.co', userId: 'u1' })).rejects.toThrow('network connection lost');
  });
});

describe('UserService.upsertUser derives a handle from the address', () => {
  function service(taken: ReadonlySet<string> = new Set()): { svc: UserService; ensured: string[] } {
    const ensured: string[] = [];
    const account = (email: string) => ({ id: 'u1', email, current_email: email, username: null });
    const svc = new UserService(
      { DB: {} as never },
      {
        userDAO: async () =>
          ({
            getById: async () => account('a@x.co'),
            getByCurrentEmail: async (email: string) => account(email),
            getByEmail: async (email: string) => account(email),
            getByUsernameCi: async (ci: string) => (taken.has(ci) ? { id: 'other' } : null),
            ensureUsername: async (_id: string, handle: string) => void ensured.push(handle),
          }) as never,
        userEmailDAO: async () => ({ get: async () => null }) as never,
        namespaceDAO: async () => ({ isTaken: async (ci: string) => taken.has(ci), claimIgnore: async () => {} }) as never,
        organizationDAO: async () => ({ getByUsernameCi: async () => null }) as never,
      },
    );
    return { svc, ensured };
  }

  it('sanitizes the local part and falls back when nothing usable is left', async () => {
    for (const [email, expected] of [
      ['Al.ice+tag@x.co', 'al-ice-tag'],
      ['__bob__@x.co', 'bob'],
      // Nothing usable falls back to "user", which is a reserved namespace, so the numbering takes over.
      ['---@x.co', 'user-1'],
      ['éé@x.co', 'user-1'],
    ] as const) {
      const { svc, ensured } = service();
      await svc.upsertUser(email);
      expect(ensured, email).toEqual([expected]);
    }
  });

  it('numbers the handle when the base is taken or reserved', async () => {
    const { svc, ensured } = service(new Set(['alice', 'alice-1']));
    await svc.upsertUser('alice@x.co');
    expect(ensured).toEqual(['alice-2']);
  });
});

describe('ReleaseAssetStore.removeAll', () => {
  const fsWith = (names: string[], failing: Set<string> = new Set()) => {
    const removed: string[] = [];
    const fs = {
      promises: {
        readdir: async () => names,
        unlink: async (path: string) => {
          if (failing.has(path)) throw new Error('EACCES');
          removed.push(path);
        },
        rmdir: async () => {},
      },
    };
    return { fs: fs as never, removed };
  };

  it('deletes every asset of a release and counts only the ones that went', async () => {
    const { fs, removed } = fsWith(['a', 'b', 'c'], new Set(['/release-assets/rel1/b']));
    await expect(new ReleaseAssetStore(fs, {} as Env).removeAll({ releaseId: 'rel1' })).resolves.toEqual({ deleted: 2 });
    expect(removed).toEqual(['/release-assets/rel1/a', '/release-assets/rel1/c']);
  });

  it('refuses a traversal id and tolerates a missing directory', async () => {
    const { fs } = fsWith([]);
    await expect(new ReleaseAssetStore(fs, {} as Env).removeAll({ releaseId: '../evil' })).resolves.toEqual({ deleted: 0 });
    const gone = {
      promises: {
        readdir: async () => {
          throw new Error('ENOENT');
        },
      },
    } as never;
    await expect(new ReleaseAssetStore(gone, {} as Env).removeAll({ releaseId: 'rel1' })).resolves.toEqual({ deleted: 0 });
  });
});
