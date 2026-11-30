import { BaseDAO as KitBaseDAO, executeWithRetry } from '@rexezuge/d1';
import type { D1PreparedStatement, D1Queryable, D1Result } from '@rexezuge/d1';
import { CursorCodec } from '@rexezuge/shared';
import type { SubrequestMeter } from '@rexezuge/shared';

/**
 * Edge-Git's DAO base.
 *
 * The retry policy, the `success: false` → `DatabaseError` normalization and
 * the sql-first `run`/`first`/`all`/`count`/`batch` helpers are the kit's, so a
 * D1 constraint failure is one typed error everywhere and every read site
 * states its SQL instead of wrapping it in a closure it mostly did not need.
 *
 * What stays here is what is *not* a D1 policy: the opaque-cursor helpers every
 * DAO in this repo reaches for. The by-primary-key lookup (`findRowById`), the
 * bounded prune (`deleteRowsOlderThan`) and the AES-GCM envelope DAO
 * (`EncryptedDAO`) are the kit's.
 * Cursors live in `@rexezuge/shared`'s `CursorCodec` rather than the local
 * `CursorUtil` — same encoding, one copy.
 *
 * The meter is a constructor dependency, not a module singleton: the kit's
 * `BaseDAO` charges every statement it runs against it, and the composition
 * root hands each DAO the counter for the invocation it is serving. A DAO
 * constructed without one runs unmetered, which under-reports silently — it
 * spends a subrequest the ceiling never saw.
 */
abstract class BaseDAO extends KitBaseDAO {
  protected constructor(database: D1Queryable, meter?: SubrequestMeter) {
    super(database, meter);
  }

  /**
   * Escape hatch for the operations the sql-first helpers do not cover — a
   * `Database.batch()` the kit does not own, or a statement whose result shape
   * the caller must inspect itself. Prefer `run`/`first`/`all`.
   */
  protected withRetry(operation: () => Promise<D1Result>, context: string): Promise<D1Result> {
    return executeWithRetry(operation, context);
  }

  /**
   * One prepared statement with its bindings applied. Bindings are always
   * parameters — never interpolation.
   */
  protected prepare(sql: string, bindings: unknown[] = []): D1PreparedStatement {
    return bindings.length > 0 ? this.database.prepare(sql).bind(...bindings) : this.database.prepare(sql);
  }

  // Shared opaque-cursor codec. Per-DAO `encodeCursor/parseCursor` wrappers
  // should delegate here and only add payload validation.
  protected encodeCursor(value: unknown): string {
    return CursorCodec.encode(value);
  }

  protected decodeCursor<T>(cursor: string | undefined): T | undefined {
    return CursorCodec.decode<T>(cursor);
  }

  /**
   * Strict decode for the paginated query DAOs.
   *
   * "OrThrow" is about a cursor the client *sent*: a malformed one is a bug or
   * a tamper attempt and must not silently read as "start from the beginning".
   * An absent cursor is not an error — it is the first page — so it still
   * decodes to `undefined` and the caller keeps its `decoded === undefined`
   * branch. The kit's `decodeOrThrow` takes a `string` and throws on `atob('')`,
   * so the absent case is split off here rather than at each of the four DAOs.
   */
  protected decodeCursorOrThrow<T>(cursor: string | undefined): T | undefined {
    return cursor ? CursorCodec.decodeOrThrow<T>(cursor) : undefined;
  }
}

export { BaseDAO };
export { EncryptedDAO } from '@rexezuge/d1';
export type { D1Queryable, D1Result } from '@rexezuge/d1';
