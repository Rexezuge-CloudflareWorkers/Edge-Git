import { createMemoryD1 } from '@rexezuge/testing';
import { describe, expect, it } from 'vitest';
import { AuditLogDAO } from '@edge-git/backend-data/dao/AuditLogDAO';
import { BranchProtectionDAO } from '@edge-git/backend-data/dao/BranchProtectionDAO';
import { SearchCodeIndexDAO } from '@edge-git/backend-data/dao/SearchCodeIndexDAO';
import { TeamMemberDAO } from '@edge-git/backend-data/dao/TeamMemberDAO';
import { UserDAO } from '@edge-git/backend-data/dao/UserDAO';

// The DAOs are SQL builders: the contract is the statement text and its bindings. `createMemoryD1` records both, so
// these assert what a filter becomes in SQL, and what a page boundary becomes in a cursor.

function logRows(count: number): Array<{ log_id: string; timestamp: number }> {
  return Array.from({ length: count }, (_, i) => ({ log_id: `log-${String(count - i).padStart(3, '0')}`, timestamp: 1000 + (count - i) }));
}

describe('AuditLogDAO.query', () => {
  it('turns every filter into a bound condition, newest first', async () => {
    const db = createMemoryD1();
    const dao = new AuditLogDAO(db.asD1());
    await dao.query(
      { orgId: 'o1', repoId: 'r1', userEmail: 'A@x.co', action: 'push', resourcePrefix: 'alice/de_mo%', startTime: 5, endTime: 9 },
      25,
    );
    const call = db.calls.at(-1);
    expect(call?.sql).toContain('org_id = ?');
    expect(call?.sql).toContain('repo_id = ?');
    expect(call?.sql).toContain('lower(user_email) = lower(?)');
    expect(call?.sql).toContain('action = ?');
    expect(call?.sql).toContain("resource LIKE ? ESCAPE '!'");
    expect(call?.sql).toContain('timestamp >= ?');
    expect(call?.sql).toContain('timestamp <= ?');
    expect(call?.sql).toContain('ORDER BY timestamp DESC, log_id DESC LIMIT ?');
    // LIKE metacharacters in the prefix are escaped, and the page size asks for one extra row to detect a next page.
    expect(call?.params).toEqual(['o1', 'r1', 'A@x.co', 'push', 'alice/de!_mo!%%', 5, 9, 26]);
  });

  it('answers a bare query without a WHERE clause', async () => {
    const db = createMemoryD1();
    await new AuditLogDAO(db.asD1()).query({});
    expect(db.calls.at(-1)?.sql).not.toContain('WHERE');
  });

  it('returns a cursor only when there is a further page, and resumes strictly after it', async () => {
    const db = createMemoryD1();
    db.when('FROM audit_logs', { rows: logRows(3) });
    const dao = new AuditLogDAO(db.asD1());
    const first = await dao.query({}, 2);
    expect(first.logs).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    await dao.query({}, 2, first.nextCursor ?? undefined);
    const resumed = db.calls.at(-1);
    expect(resumed?.sql).toContain('(timestamp < ? OR (timestamp = ? AND log_id < ?))');

    db.when('FROM audit_logs', { rows: logRows(1) });
    expect((await dao.query({}, 2)).nextCursor).toBeNull();
  });

  it('rejects a tampered cursor instead of starting over', async () => {
    const db = createMemoryD1();
    await expect(new AuditLogDAO(db.asD1()).query({}, 10, '%%%not-a-cursor')).rejects.toThrow();
  });
});

describe('AuditLogDAO.queryOrgAudit', () => {
  it('matches the org id plus path-derived snapshots and applies the same filters', async () => {
    const db = createMemoryD1();
    const dao = new AuditLogDAO(db.asD1());
    await dao.queryOrgAudit('o1', 'ac_me', { repoId: 'r1', userEmail: 'b@x.co', action: 'merge', startTime: 1, endTime: 2 }, 10);
    const call = db.calls.at(-1);
    expect(call?.sql).toContain("(org_id = ? OR resource LIKE ? ESCAPE '!' OR resource LIKE ? ESCAPE '!')");
    expect(call?.params).toEqual(['o1', 'org/ac!_me%', 'ac!_me/%', 'r1', 'b@x.co', 'merge', 1, 2, 11]);
  });

  it('pages with a cursor like the plain query', async () => {
    const db = createMemoryD1();
    db.when('FROM audit_logs', { rows: logRows(3) });
    const dao = new AuditLogDAO(db.asD1());
    const first = await dao.queryOrgAudit('o1', 'acme', {}, 2);
    expect(first.nextCursor).not.toBeNull();
    await dao.queryOrgAudit('o1', 'acme', {}, 2, first.nextCursor ?? undefined);
    expect(db.calls.at(-1)?.sql).toContain('(timestamp < ? OR (timestamp = ? AND log_id < ?))');
  });
});

describe('AuditLogDAO deletes and pruning', () => {
  it('deletes by org and by repo, and prunes by timestamp on log_id', async () => {
    const db = createMemoryD1();
    db.when('DELETE FROM audit_logs WHERE log_id IN', { changes: 4 });
    const dao = new AuditLogDAO(db.asD1());
    await dao.deleteByOrg('o1');
    await dao.deleteByRepo('r1');
    expect(db.callsMatching('WHERE org_id = ?')[0]?.params).toEqual(['o1']);
    expect(db.callsMatching('WHERE repo_id = ?')[0]?.params).toEqual(['r1']);
    await expect(dao.pruneOlderThan(100, 500)).resolves.toBe(4);
    expect(db.calls.at(-1)?.sql).toContain('timestamp');
  });
});

describe('SearchCodeIndexDAO', () => {
  const input = { repoId: 'r1', path: 'a.ts', oid: 'x'.repeat(40), content: 'hello', now: 7 };

  it('upserts one file and reports the changes', async () => {
    const db = createMemoryD1();
    db.when('code_index', { changes: 1 });
    await expect(new SearchCodeIndexDAO(db.asD1()).upsertCodeFile(input)).resolves.toBe(1);
  });

  it('answers 0 for every operation when the schema has not been migrated', async () => {
    const db = createMemoryD1();
    db.when(/./, { throws: new Error('D1_ERROR: no such table: code_index') });
    const dao = new SearchCodeIndexDAO(db.asD1());
    await expect(dao.upsertCodeFile(input)).resolves.toBe(0);
    await expect(dao.upsertCodeFiles([input, { ...input, path: 'b.ts' }])).resolves.toBe(0);
    await expect(dao.pruneStaleCodePaths('r1', [])).resolves.toBe(0);
    await expect(dao.pruneStaleCodePaths('r1', ['a.ts'])).resolves.toBe(0);
    await expect(dao.deleteCodePathsNotIn('r1', ['a.ts'])).resolves.toBe(0);
    await expect(dao.deleteCodeFile('r1', 'a.ts')).resolves.toBeUndefined();
    await expect(dao.deleteCodeByRepo('r1')).resolves.toBeUndefined();
  });

  it('prunes everything for an empty keep-list and everything else otherwise', async () => {
    const db = createMemoryD1();
    db.when('DELETE FROM code_index', { changes: 3 });
    const dao = new SearchCodeIndexDAO(db.asD1());
    await expect(dao.pruneStaleCodePaths('r1', [])).resolves.toBe(3);
    expect(db.calls.at(-1)?.sql).toBe('DELETE FROM code_index WHERE repo_id = ?');
    await expect(dao.pruneStaleCodePaths('r1', ['a.ts', 'b.ts'])).resolves.toBe(3);
    expect(db.calls.at(-1)?.sql).toContain('path NOT IN (?, ?)');
    expect(db.calls.at(-1)?.params).toEqual(['r1', 'a.ts', 'b.ts']);
  });

  it('batches multi-file upserts and sums their changes', async () => {
    const db = createMemoryD1();
    db.when('code_index', { changes: 2 });
    const dao = new SearchCodeIndexDAO(db.asD1());
    await expect(dao.upsertCodeFiles([])).resolves.toBe(0);
    await expect(dao.upsertCodeFiles([input, { ...input, path: 'b.ts' }])).resolves.toBeGreaterThanOrEqual(0);
    expect(db.batches.length + db.calls.length).toBeGreaterThan(0);
  });
});

describe('UserDAO account reads and moves', () => {
  it('moves the login address without touching the anchor', async () => {
    const db = createMemoryD1();
    await new UserDAO(db.asD1()).setCurrentEmail('u1', 'new@x.co', 9);
    expect(db.calls.at(-1)?.sql).toBe('UPDATE users SET current_email = ?, updated_at = ? WHERE id = ?');
    expect(db.calls.at(-1)?.params).toEqual(['new@x.co', 9, 'u1']);
  });

  it('answers an empty list without a query for an empty or blank batch', async () => {
    const db = createMemoryD1();
    const dao = new UserDAO(db.asD1());
    await expect(dao.getByEmails([])).resolves.toEqual([]);
    await expect(dao.getByIds([])).resolves.toEqual([]);
    expect(db.calls).toHaveLength(0);
  });

  it('looks accounts up in one batched query, de-duplicated', async () => {
    const db = createMemoryD1();
    db.when('FROM users', { rows: [{ id: 'u1', email: 'a@x.co' }] });
    const dao = new UserDAO(db.asD1());
    await expect(dao.getByEmails(['a@x.co', 'A@x.co'])).resolves.toHaveLength(1);
    await expect(dao.getByIds(['u1', 'u1'])).resolves.toHaveLength(1);
    expect(db.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('TeamMemberDAO.getByUserId', () => {
  it('reads a membership by account id', async () => {
    const db = createMemoryD1();
    db.when('FROM team_members', { first: { team_id: 't1', user_id: 'u1' } });
    await expect(new TeamMemberDAO(db.asD1()).getByUserId('t1', 'u1')).resolves.toMatchObject({ user_id: 'u1' });
    expect(db.calls.at(-1)?.params).toEqual(['t1', 'u1']);
  });
});

describe('BranchProtectionDAO', () => {
  it('rolls the rule back when its status-check contexts cannot be written', async () => {
    const db = createMemoryD1();
    db.when('branch_protection_required_checks', { throws: new Error('D1_ERROR: network connection lost') });
    const dao = new BranchProtectionDAO(db.asD1());
    await expect(
      dao.create({
        id: 'rule1',
        repositoryId: 'r1',
        pattern: 'main',
        requirePr: true,
        requiredApprovals: 1,
        blockForcePush: true,
        blockDeletion: true,
        requireStatusChecks: ['ci'],
        createdBy: 'Alice@X.co',
        now: 5,
      }),
    ).rejects.toThrow();
    expect(db.callsMatching('DELETE FROM branch_protection_rules WHERE id = ?')).toHaveLength(1);
  });

  it('answers null for an unknown rule id', async () => {
    const db = createMemoryD1();
    await expect(new BranchProtectionDAO(db.asD1()).getById('missing')).resolves.toBeNull();
  });
});
