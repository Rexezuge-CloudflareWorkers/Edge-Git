import { DatabaseError } from '@rexezuge/errors';
import { describe, expect, it } from 'vitest';
import { PermissionService } from '@edge-git/backend-services/permission';
import type { RepositoryRow } from '@edge-git/backend-data/dao';

// `getRole` is the authorization decision. A database failure inside it must never read as "no grant, public read":
// strict mode fails closed with a DatabaseError, and only a missing table (a database that predates a migration) may
// degrade, and only outside strict mode.

const missing = new Error('D1_ERROR: no such table: repo_collaborators');
const outage = new Error('D1_ERROR: network connection lost');

const orgRepo = { id: 'r1', is_private: 1, org_id: 'org1', owner: 'acme', owner_ci: 'acme', owner_type: 'org' } as unknown as RepositoryRow;
const userRepo = {
  id: 'r2',
  is_private: 0,
  owner: 'alice',
  owner_ci: 'alice',
  owner_type: 'user',
  owner_email: 'alice@x.co',
} as unknown as RepositoryRow;
const privateUserRepo = { ...userRepo, id: 'r3', is_private: 1 } as unknown as RepositoryRow;

const identity = { resolveAccountId: async () => null };

function service(overrides: Record<string, unknown>, strictSchema: boolean): PermissionService {
  const empty = { get: async () => null, getByUserId: async () => null, listByRepo: async () => [], getById: async () => null };
  return new PermissionService({ DB: {} as never }, {
    userIdentity: async () => identity as never,
    organizationDAO: async () => ({ getByUsernameCi: async () => ({ id: 'org1' }) }) as never,
    organizationMemberDAO: async () => empty as never,
    repoCollaboratorDAO: async () => empty as never,
    namespaceDAO: async () => ({}) as never,
    teamDAO: async () => empty as never,
    teamMemberDAO: async () => empty as never,
    teamGrantDAO: async () => empty as never,
    strictSchema,
    ...overrides,
  } as never);
}

const throwing = (error: Error) => async () =>
  ({
    get: async () => {
      throw error;
    },
    getByUserId: async () => {
      throw error;
    },
  }) as never;

describe('PermissionService fails closed on a database fault', () => {
  it('refuses the org membership check, the collaborator grant and the team grant list', async () => {
    await expect(service({ organizationMemberDAO: throwing(outage) }, true).getRole('bob@x.co', orgRepo)).rejects.toThrow(/org membership/);
    await expect(service({ repoCollaboratorDAO: throwing(outage) }, true).getRole('bob@x.co', orgRepo)).rejects.toThrow(
      /collaborator grant/,
    );
    await expect(
      service(
        {
          teamGrantDAO: async () =>
            ({
              listByRepo: async () => {
                throw outage;
              },
            }) as never,
        },
        true,
      ).getRole('bob@x.co', orgRepo),
    ).rejects.toThrow(/team grants/);
  });

  it('refuses the collaborator grant on a user-owned repository', async () => {
    const strict = service({ repoCollaboratorDAO: throwing(outage) }, true);
    await expect(strict.getRole('bob@x.co', privateUserRepo)).rejects.toBeInstanceOf(DatabaseError);
  });

  it('refuses a team role lookup that fails after the grant list loaded', async () => {
    const grants = { listByRepo: async () => [{ team_id: 't1', role: 'write' }] };
    const faulty = service(
      {
        teamGrantDAO: async () => grants as never,
        teamDAO: async () =>
          ({
            getById: async () => {
              throw outage;
            },
          }) as never,
        teamMemberDAO: async () => ({ get: async () => null, getByUserId: async () => null }) as never,
      },
      true,
    );
    await expect(faulty.getRole('bob@x.co', orgRepo)).rejects.toThrow(/team role/);
  });

  it('rethrows an identity registry fault that is not a missing table', async () => {
    const faulty = service(
      {
        userIdentity: async () =>
          ({
            resolveAccountId: async () => {
              throw outage;
            },
          }) as never,
      },
      true,
    );
    await expect(faulty.getRole('bob@x.co', userRepo)).rejects.toThrow();
  });
});

describe('PermissionService degrades only on a missing table, and only outside strict mode', () => {
  it('falls through to the visibility default when a legacy database lacks the grant tables', async () => {
    const lenient = service(
      {
        organizationMemberDAO: throwing(missing),
        repoCollaboratorDAO: throwing(missing),
        teamGrantDAO: async () =>
          ({
            listByRepo: async () => {
              throw missing;
            },
          }) as never,
        userIdentity: async () =>
          ({
            resolveAccountId: async () => {
              throw missing;
            },
          }) as never,
      },
      false,
    );
    // Private org repo: no grant found means no access; a public user repo stays readable.
    await expect(lenient.getRole('bob@x.co', orgRepo)).resolves.toBeNull();
    await expect(lenient.getRole('bob@x.co', userRepo)).resolves.toBe('read');
    await expect(lenient.getRole('bob@x.co', privateUserRepo)).resolves.toBeNull();
  });

  it('treats the same missing table as an outage in strict mode', async () => {
    const strict = service({ organizationMemberDAO: throwing(missing) }, true);
    await expect(strict.getRole('bob@x.co', orgRepo)).rejects.toBeInstanceOf(DatabaseError);
  });
});
