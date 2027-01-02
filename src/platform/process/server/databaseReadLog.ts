/** Names the tables that held the server's thread (20 Dec 2026). The operator's log shows pauses of 1 to 3 s with almost
 * no CPU: the thread waits for the disk, and the line could not say which statement waited. Every synchronous statement on
 * this thread is timed here. Accumulate sub-5 ms statements too: thousands of small steps can hold the loop for seconds.
 * Report totals over 5 ms as table names from the statement's own text (never its values, and never the text). */
export type DatabaseRead = { tables: string; ms: number; calls: number };
const NOTED_MS = 5, SAMPLE_MS = 0.25, MOST = 160;
const noted = new Map<string, DatabaseRead>();
const names = new Map<string, string>();

/** "SELECT … FROM world_memory_objects o JOIN evidence e" -> "select world_memory_objects+evidence". */
export function statementTables(sql: string): string {
  const known = names.get(sql);
  if (known !== undefined) return known;
  const verb = /^\s*(?:--[^\n]*\n\s*)*(\w+)/.exec(sql)?.[1]?.toLowerCase() || '';
  const tables = new Set<string>();
  for (const match of sql.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:main\.)?["`[]?([A-Za-z_][A-Za-z0-9_]{0,59})/gi)) {
    const table = match[1].toLowerCase();
    if (!['select', 'json_each', 'set', 'or'].includes(table)) tables.add(table);
    if (tables.size === 4) break;
  }
  const name = [/^(select|with|insert|update|delete|replace|pragma|vacuum|analyze|commit|begin|create|drop|alter)$/.test(verb) ? verb : 'other', [...tables].join('+')].filter(Boolean).join(' ').slice(0, 120);
  if (names.size > 2000) names.clear();
  names.set(sql, name);
  return name;
}

export function noteDatabaseRead(sql: string, ms: number, preparing = false) {
  if (ms < SAMPLE_MS) return;
  const name = statementTables(sql), tables = preparing ? name.replace(/^\w+/, 'prepare') : name, held = noted.get(tables);
  if (held) { held.ms += ms; held.calls++; } else if (noted.size < MOST) noted.set(tables, { tables, ms, calls: 1 });
}

/** The statements since the last call that took longest together, at most four. */
export function takeDatabaseReads(): DatabaseRead[] {
  if (!noted.size) return [];
  const reads = [...noted.values()].filter(read => read.ms >= NOTED_MS).sort((a, b) => b.ms - a.ms).slice(0, 4).map(read => ({ ...read, ms: Math.round(read.ms) }));
  noted.clear();
  return reads;
}

type Method = (...args: unknown[]) => unknown;
/** Times every statement of the database library on this thread. `sample` is any open database. */
export function installDatabaseReadLog(sample: { prepare(sql: string): object }): boolean {
  try {
    const statement = Object.getPrototypeOf(sample.prepare('SELECT 1')) as Record<string, Method> & { geTimed?: boolean };
    if (statement.geTimed) return true;
    for (const name of ['get', 'all', 'run'] as const) {
      const original = statement[name];
      if (typeof original !== 'function') return false;
      Object.defineProperty(statement, name, { configurable: true, writable: true, value(this: { source?: string }, ...args: unknown[]) {
        const started = performance.now();
        try { return original.apply(this, args); } finally {
          const ms = performance.now() - started;
          if (ms >= SAMPLE_MS) noteDatabaseRead(String(this.source || ''), ms);
        }
      } });
    }
    Object.defineProperty(statement, 'geTimed', { value: true });
    const database = Object.getPrototypeOf(sample) as Record<string, Method>;
    for (const name of ['exec', 'pragma', 'prepare'] as const) {
      const original = database[name];
      if (typeof original !== 'function') continue;
      Object.defineProperty(database, name, { configurable: true, writable: true, value(this: unknown, ...args: unknown[]) {
        const started = performance.now();
        try { return original.apply(this, args); } finally {
          const ms = performance.now() - started;
          if (ms >= SAMPLE_MS) noteDatabaseRead(name === 'pragma' ? 'pragma' : String(args[0] || ''), ms, name === 'prepare');
        }
      } });
    }
    return true;
  } catch { return false; }
}
