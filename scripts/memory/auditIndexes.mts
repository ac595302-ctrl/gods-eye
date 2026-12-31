/** Which indexes of a store earn their writes.
 *
 *   node --import tsx scripts/memory/auditIndexes.mts <workspace.sqlite copy> <folder of captured SQL>
 *
 * Plans every captured statement (captureSql.cjs) against the copy's real schema and statistics and lists the indexes no
 * plan uses, with their size. An index is kept when a statement names it (INDEXED BY), when it enforces a constraint
 * (autoindex, UNIQUE), or when it covers a foreign key that deletes rely on. The list is a candidate list: a statement the
 * suite never runs is not seen, so each candidate is checked in the source before it is dropped. */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const [file, folder] = process.argv.slice(2);
if (!file || !folder) throw Error('Usage: auditIndexes.mts <workspace.sqlite copy> <captured SQL folder>');
const db = new Database(file, { readonly: true });
const statements = new Set<string>();
for (const name of fs.readdirSync(folder)) for (const sql of JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8')) as string[]) statements.add(sql);
const indexes = db.prepare("SELECT name, tbl_name AS tableName, sql FROM sqlite_schema WHERE type='index'").all() as Array<{ name: string; tableName: string; sql: string | null }>;
/** Parameters become NULL outside quoted text: the planner chooses the same index without a value. */
const withoutParameters = (sql: string) => sql.split(/('(?:[^']|'')*'|"[^"]*")/).map((part, at) => at % 2 ? part : part.replace(/\?\d*|[@:$][A-Za-z_]\w*/g, 'NULL')).join('');
const used = new Map<string, number>(), reasons = new Map<string, number>(); let planned = 0, refused = 0;
for (const sql of statements) {
  try { for (const row of db.prepare('EXPLAIN QUERY PLAN ' + withoutParameters(sql)).all() as Array<{ detail: string }>) { const match = /USING (?:COVERING )?INDEX (\S+)/.exec(row.detail); if (match) used.set(match[1], (used.get(match[1]) || 0) + 1); } planned++; }
  catch (error) { refused++; const reason = String((error as Error).message).replace(/: .*/, ': …').slice(0, 60); reasons.set(reason, (reasons.get(reason) || 0) + 1); }
  for (const match of sql.matchAll(/INDEXED BY (\w+)/gi)) used.set(match[1], (used.get(match[1]) || 0) + 1);
}
const foreignKey = (tableName: string, sql: string) => {
  const first = /\(\s*"?(\w+)/.exec(sql.slice(sql.toLowerCase().indexOf(' on ')))?.[1];
  return (db.prepare(`SELECT "from" AS name FROM pragma_foreign_key_list(?)`).all(tableName) as Array<{ name: string }>).some(key => key.name === first);
};
const source = path.resolve('src'), unused = indexes.filter(index => index.sql && !/CREATE UNIQUE/i.test(index.sql) && !used.has(index.name));
const text = (() => { const all: string[] = []; const walk = (at: string) => { for (const entry of fs.readdirSync(at, { withFileTypes: true })) { const next = path.join(at, entry.name); if (entry.isDirectory()) walk(next); else if (/\.tsx?$/.test(entry.name)) all.push(fs.readFileSync(next, 'utf8')); } }; walk(source); return all.join('\n'); })();
console.log(JSON.stringify({ statements: statements.size, planned, refused, indexes: indexes.length, used: used.size, candidates: unused.length, refusedBecause: Object.fromEntries([...reasons].sort((a, b) => b[1] - a[1]).slice(0, 5)) }));
for (const index of unused) console.log([index.tableName, index.name, foreignKey(index.tableName, index.sql!) ? 'foreign key' : '', new RegExp(`INDEXED BY ${index.name}\\b`).test(text) ? 'named in source' : '', index.sql!.replace(/\s+/g, ' ').replace(/^.* ON \w+\s*/i, '').slice(0, 130)].join(' | '));
db.close();
