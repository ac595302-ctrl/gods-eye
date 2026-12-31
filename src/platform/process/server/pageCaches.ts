import type Database from 'better-sqlite3';

/** Page caches of the server's own small database files (22 Dec 2026: the server held 186 MB outside the JavaScript heap).
 *
 * The database library gives each connection up to 16 MB, and the server keeps about ten open for its whole life: tiles,
 * workflows, connectors, packets, market data, the feed index and others. Their tables are small or read by key, and the
 * operating system's file cache serves a page that is not here, so a few megabytes do the same work. Nobody closes these
 * connections while the app runs, so their pages also go when the person has left (server/power/idleMemory.ts).
 * Owner: the store that opens the connection. Bound: `megabytes` each. Nothing here is data: a dropped page is read again. */
const open = new Set<WeakRef<Database.Database>>();

export function smallPageCache<T extends Database.Database>(db: T, megabytes = 2): T {
  db.pragma(`cache_size = -${Math.max(1, Math.round(megabytes * 1024))}`);
  for (const ref of open) if (!ref.deref()?.open) open.delete(ref);
  open.add(new WeakRef(db));
  return db;
}

/** The person has left: every page these connections hold goes back. */
export function releasePageCaches(): number {
  let released = 0;
  for (const ref of open) {
    const db = ref.deref();
    if (!db?.open) { open.delete(ref); continue; }
    // A connection in the middle of a statement keeps its pages; the next absence takes them.
    try { db.pragma('shrink_memory'); released++; } catch { /* busy */ }
  }
  return released;
}
