import type Database from 'better-sqlite3';

/** Every transaction of this connection takes the write lock when it begins.
 *
 * A worker copies the write-ahead log into the store and now and then starts the log over, which takes the write lock for a
 * moment (walCheckpoint.ts). A transaction that begins with a read and then writes meets that lock half way, and SQLite
 * refuses it at once, "database is locked", whatever the busy timeout: waiting could never help a reader of an older
 * moment. One that asks for the lock first holds nothing yet, so it waits its turn. Found on 1 December 2026: a
 * maintenance slice stopped this way, and any admission could have. Nested transactions are savepoints, as before. */
export function takeWriteLockFirst<T extends Database.Database>(db: T): T {
  const begin = db.transaction.bind(db) as (work: (...args: never[]) => unknown) => Database.Transaction<(...args: never[]) => unknown>;
  db.transaction = ((work: (...args: never[]) => unknown) => begin(work).immediate) as unknown as T['transaction'];
  return db;
}
