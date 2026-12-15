/**
 * The single connection to the local SQLite database, and the single queue
 * every database operation goes through.
 *
 * ============================================================================
 * TRANSACTIONS ARE ONE CALL (L-473)
 * ============================================================================
 * `tauri-plugin-sql` connects with `sqlx::Pool::connect(...)`, which uses
 * sqlx's default pool: up to TEN connections, created on demand, each retired
 * after 30 minutes. Each `db.execute()` / `db.select()` acquires a connection
 * independently, so `BEGIN;` ... `COMMIT;` sent as separate calls was atomic
 * only while the pool kept handing back the same one. Serialising calls here
 * was not enough: once the app had been open half an hour, the connection
 * holding the `BEGIN` was closed on return and every later statement
 * committed on its own.
 *
 * So a transaction is `db.transaction([...])`: ONE Rust call that holds a real
 * `sqlx::Transaction` on one connection. `BEGIN`, `COMMIT` and `ROLLBACK` are
 * no longer on the approved list, so the old pattern cannot come back.
 *
 * `withDb()` still serialises every operation, so reads never interleave with
 * a multi-step operation's own logic. Anything that reaches the database goes
 * through it.
 * ============================================================================
 */
import Database, { type SqlConnection } from './sqlBridge';

import { err, ok, type Result } from '@cviper/core-types';

import { FOREIGN_KEYS_ON, isApproved } from './approved';
import { DB_URL } from './constants';
import { dbError, describeUnknown, fromThrown, type DbError } from './errors';

/**
 * The in-flight or settled connection attempt. `null` means "not connected and
 * not connecting" — including after a failure, so a user who frees the disk or
 * closes the other copy of the app can simply try again.
 */
let connecting: Promise<SqlConnection> | null = null;

/** The tail of the operation queue. See the note at the top of the file. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Refuse a statement that is not on the approved list (L-243), on THIS side.
 *
 * Rust refuses it too, and Rust is the check that matters. This one exists so
 * the failure lands in a test: every database test reaches its statements
 * through here, so a statement nobody registered with `approved()` fails the
 * suite instead of failing for a user.
 */
function approvedOnly(db: SqlConnection): SqlConnection {
  const check = (query: string): void => {
    if (!isApproved(query)) {
      throw new Error(
        `Not an approved statement (L-243) — register it with approved(): ${query.slice(0, 120)}`,
      );
    }
  };
  return {
    execute: async (query, values) => {
      check(query);
      return db.execute(query, values);
    },
    select: async <T>(query: string, values?: unknown[]) => {
      check(query);
      return db.select<T>(query, values);
    },
    transaction: async (statements) => {
      for (const { sql } of statements) check(sql);
      return db.transaction(statements);
    },
  };
}

async function connect(): Promise<SqlConnection> {
  const db = approvedOnly(await Database.load(DB_URL));

  // Foreign key enforcement is per-CONNECTION in SQLite and is not stored in
  // the database file, which is why it is not in `0001_init.sql`.
  //
  // The real guarantee comes from sqlx-sqlite, which puts
  // `PRAGMA foreign_keys = ON` in the default pragma set it sends on every
  // connection it opens. This statement covers the one connection we are
  // holding, and — more importantly — states the requirement in our own code
  // instead of leaving it inherited from a dependency's defaults, where a
  // version bump could remove it without anything here noticing.
  await db.execute(FOREIGN_KEYS_ON);

  return db;
}

/**
 * The connected database, opened on first use.
 *
 * Prefer `withDb()`. Reach for `getDb()` only when you need the handle itself
 * and have already taken responsibility for ordering.
 */
export async function getDb(): Promise<Result<SqlConnection, DbError>> {
  if (connecting === null) {
    const attempt = connect();
    connecting = attempt;
    // Do not cache a failure. Guarded against clobbering a newer attempt that
    // may already have replaced this one.
    attempt.catch(() => {
      if (connecting === attempt) connecting = null;
    });
  }

  try {
    return ok(await connecting);
  } catch (cause) {
    return err(
      dbError(
        'CONNECTION_FAILED',
        `CViper could not open its local database: ${describeUnknown(cause)}`,
      ),
    );
  }
}

/**
 * Run one database operation, serialised against every other one.
 *
 * Nothing thrown inside `run` escapes: a rejection becomes a `DbError`,
 * classified as `CONSTRAINT_VIOLATION` when the database says a constraint
 * failed and `QUERY_FAILED` otherwise, carrying the original message either
 * way.
 */
export function withDb<T>(
  run: (db: SqlConnection) => Promise<T>,
  table: string | null = null,
): Promise<Result<T, DbError>> {
  const next = queue.then(async (): Promise<Result<T, DbError>> => {
    const db = await getDb();
    if (!db.ok) return db;

    try {
      return ok(await run(db.value));
    } catch (cause) {
      return err(fromThrown(cause, table));
    }
  });

  // The queue must never carry a rejection forward: one poisoned link would
  // fail every operation queued after it, forever.
  queue = next.then(
    () => undefined,
    () => undefined,
  );

  return next;
}
