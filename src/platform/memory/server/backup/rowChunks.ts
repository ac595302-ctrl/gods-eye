import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { encodeRows, type CellValue } from './rowCodec';

/** A store as groups of rows, independent of how its pages lie.
 *
 * Rows are grouped by row number (rows 0 to 1023, 1024 to 2047, ...), so a changed row changes one group, a new row the
 * last one, and a rewrite of the file none at all. Tables without row numbers are cut where the key says so. What can be
 * made again from the rows is left out: indexes, free pages, and the tables behind the vector index. */
export type TablePlan = { name: string; columns: string[]; key: 'rowid' | 'integer' | 'key'; order: string; span: number; where?: string };
export type ExcludedTable = { name: string; reason: 'made again from the stored vectors' | 'credentials stay on this computer' };
export type SchemaObject = { type: string; name: string; tbl_name: string; sql: string | null };
const TARGET = 256 * 1024, LARGEST = 4 * 1024 * 1024;
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

export function storeSchema(db: Database.Database): SchemaObject[] {
  return db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY rowid').all() as SchemaObject[];
}

/** Which tables are stored, and in what groups. `spans` keeps the groups of an earlier snapshot, so that they compare. */
export function planStore(db: Database.Database, options: { spans?: Readonly<Record<string, number>>; withoutCredentials?: readonly string[] } = {}) {
  const schema = storeSchema(db), tables: TablePlan[] = [], excluded: ExcludedTable[] = [];
  const vectors = schema.filter(object => /USING\s+vec0/i.test(object.sql || '')).map(object => object.name);
  for (const { type, name, sql } of schema) {
    if (type !== 'table' || /^CREATE VIRTUAL/i.test(sql || '')) continue;
    if (vectors.some(vector => name.startsWith(vector + '_'))) { excluded.push({ name, reason: 'made again from the stored vectors' }); continue; }
    if (options.withoutCredentials?.includes(name)) { excluded.push({ name, reason: 'credentials stay on this computer' }); continue; }
    // SQLite's own counters. Those of the vector tables start again with them, and a store without other counters has no such table.
    const counters = name === 'sqlite_sequence';
    if (counters && !schema.some(object => object.type === 'table' && /AUTOINCREMENT/i.test(object.sql || '') && !vectors.some(vector => object.name.startsWith(vector + '_')))) {
      excluded.push({ name, reason: 'made again from the stored vectors' });
      continue;
    }
    const where = counters && vectors.length ? vectors.map(vector => `name NOT GLOB '${vector}_*'`).join(' AND ') : undefined;
    const info = db.prepare(`PRAGMA table_xinfo(${quoted(name)})`).all() as Array<{ name: string; type: string; pk: number; hidden: number }>;
    const columns = info.filter(column => !column.hidden).map(column => column.name), keys = info.filter(column => column.pk).sort((a, b) => a.pk - b.pk);
    const withoutRowid = /WITHOUT\s+ROWID/i.test(sql || ''), alias = !withoutRowid && keys.length === 1 && /^integer$/i.test(keys[0].type) ? keys[0].name : undefined;
    const key = withoutRowid ? 'key' as const : alias ? 'integer' as const : 'rowid' as const;
    const order = key === 'key' ? keys.map(column => quoted(column.name)).join(', ') : alias ? quoted(alias) : 'rowid';
    tables.push({ name, columns, key, order, span: options.spans?.[name] ?? spanOf(db, name, columns), ...(where ? { where } : {}) });
  }
  return { schema, tables, excluded };
}

/** Rows per group, a power of two, from the size of the first rows. */
function spanOf(db: Database.Database, name: string, columns: string[]) {
  const size = columns.map(column => `length(CAST(coalesce(${quoted(column)}, '') AS BLOB))`).join(' + ');
  const row = db.prepare(`SELECT avg(size) AS size FROM (SELECT ${size} AS size FROM ${quoted(name)} LIMIT 400)`).get() as { size: number | null };
  return 2 ** Math.max(4, Math.min(14, Math.round(Math.log2(TARGET / Math.max(16, Number(row.size) || 64)))));
}

export const storedColumns = (table: TablePlan) => (table.key === 'rowid' ? ['rowid', ...table.columns] : table.columns);

/** The table's rows in groups. Read inside one transaction, so that all tables are of one moment. */
export function* chunksOf(db: Database.Database, table: TablePlan): Generator<{ rows: number; bytes: Buffer }> {
  const list = table.columns.map(quoted).join(', ');
  const statement = db.prepare(`SELECT ${table.key === 'rowid' ? 'rowid, ' : ''}${list} FROM ${quoted(table.name)}${table.where ? ` WHERE ${table.where}` : ''} ORDER BY ${table.order}`).raw().safeIntegers();
  const width = storedColumns(table).length, position = table.key === 'integer' ? table.columns.findIndex(column => quoted(column) === table.order) : 0;
  let group: CellValue[][] = [], bytes = 0, bucket: bigint | undefined;
  const take = () => { const chunk = { rows: group.length, bytes: encodeRows(width, group) }; group = []; bytes = 0; return chunk; };
  for (const row of statement.iterate() as Iterable<CellValue[]>) {
    if (table.key === 'key') {
      // A cut comes before a row whose key says so: the same rows are cut at the same places wherever they begin.
      if (group.length && (cutsBefore(row[0], table.span) || bytes > LARGEST)) yield take();
    } else {
      const own = BigInt(row[position] as bigint) / BigInt(table.span);
      if (group.length && (own !== bucket || bytes > LARGEST)) yield take();
      bucket = own;
    }
    for (const value of row) bytes += value === null ? 1 : typeof value === 'string' ? value.length : typeof value === 'object' ? value.length : 8;
    group.push(row);
  }
  if (group.length) yield take();
}

const cutsBefore = (key: CellValue, span: number) => createHash('sha1').update(String(key)).digest().readUInt32LE(0) % span === 0;
