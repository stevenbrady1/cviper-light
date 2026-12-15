/**
 * `wipeAll` deletes every table, children first, in one transaction, then
 * compacts the file — and cannot forget a table.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isErr, isOk } from '@cviper/core-types';

const sql = vi.hoisted(() => {
  const execute = vi.fn<(query: string, values?: unknown[]) => Promise<{ rowsAffected: number }>>();
  const select = vi.fn<(query: string, values?: unknown[]) => Promise<unknown[]>>();
  const load = vi.fn<(url: string) => Promise<unknown>>();
  // Stands in for Rust's `db_transaction`: each statement through `execute`,
  // stopping at the first failure. Atomicity itself is tested in sql_gate.rs.
  const transaction = vi.fn(async (statements: { sql: string; values?: unknown[] }[]) => {
    for (const { sql, values } of statements) await execute(sql, values);
  });
  return { execute, select, load, transaction, db: { execute, select, transaction } };
});

vi.mock('./sqlBridge', () => ({ default: { load: sql.load } }));

const PRAGMA = /^PRAGMA/i;

function statements(): string[] {
  return sql.execute.mock.calls.map((call) => call[0]).filter((query) => !PRAGMA.test(query));
}

beforeEach(() => {
  vi.resetModules();
  sql.execute.mockReset();
  sql.transaction.mockClear();
  sql.select.mockReset();
  sql.load.mockReset();

  sql.execute.mockResolvedValue({ rowsAffected: 1 });
  sql.select.mockResolvedValue([]);
  sql.load.mockResolvedValue(sql.db);
});

describe('WIPE_ORDER covers the whole schema', () => {
  it('names every table in TABLE_COLUMNS exactly once, children before parents', async () => {
    const { WIPE_ORDER } = await import('./wipe');
    const { TABLE_COLUMNS } = await import('./rows');

    // The anti-drift half: a table added to the schema and not to the wipe
    // makes "delete everything" false, and this is where that fails.
    expect([...WIPE_ORDER].sort()).toEqual(Object.keys(TABLE_COLUMNS).sort());
    expect(new Set(WIPE_ORDER).size).toBe(WIPE_ORDER.length);

    // Applications reference jobs; analyses reference CVs. Parents last.
    expect(WIPE_ORDER.indexOf('applications')).toBeLessThan(WIPE_ORDER.indexOf('jobs'));
    expect(WIPE_ORDER.indexOf('analyses')).toBeLessThan(WIPE_ORDER.indexOf('cvs'));
  });
});

describe('wipeAll', () => {
  it('deletes every table inside one immediate transaction, then vacuums', async () => {
    const { wipeAll, WIPE_ORDER } = await import('./wipe');

    const result = await wipeAll();
    expect(isOk(result)).toBe(true);

    // Every delete in ONE Rust transaction call (L-473), then the vacuum.
    expect(sql.transaction).toHaveBeenCalledTimes(1);
    expect(sql.transaction.mock.calls[0]?.[0]).toEqual(
      WIPE_ORDER.map((table) => ({ sql: `DELETE FROM ${table};` })),
    );
    expect(statements()).toEqual([
      ...WIPE_ORDER.map((table) => `DELETE FROM ${table};`),
      'VACUUM;',
    ]);
    // Nothing is read on the way out.
    expect(sql.select).not.toHaveBeenCalled();
  });

  it('reports the original error when a delete fails, and does not vacuum', async () => {
    const { wipeAll } = await import('./wipe');

    sql.execute.mockImplementation(async (query) => {
      if (query.startsWith('DELETE FROM cvs')) throw new Error('database is locked');
      return { rowsAffected: 1 };
    });

    const result = await wipeAll();
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.message).toContain('database is locked');

    const issued = statements();
    // No VACUUM after a failed wipe: compacting a database that still holds
    // the data would only rewrite the file the user was told is gone.
    expect(issued).not.toContain('VACUUM;');
  });
});
