/** Which SQLite call is slow, or reads the most from disk, and where is it made? NODE_OPTIONS=--require=<this file>.
 *
 * - SQL_SLOW_MS (200): every call longer than this is printed as it happens.
 * - SQL_TOTALS=<file>: at exit, the statements that took or read the most in all (SQL_TOP=25 of them, SQL_WIDTH=220 characters each). Reads are the process's own disk reads. */
const Module = require('module'), fs = require('fs'), load = Module._load;
const slow = Number(process.env.SQL_SLOW_MS || 200), totals = process.env.SQL_TOTALS ? new Map() : null;
const tidy = sql => String(sql).replace(/\s+/g, ' ').trim();
const caller = () => (new Error().stack || '').split('\n').filter(line => /^(?!.*node_modules).*\/src\/|server\.cjs/.test(line)).slice(0, 2).map(line => line.trim()).join(' < ');
const reads = () => process.resourceUsage().fsRead;
function timed(what, sql, run) {
  const from = performance.now(), read = totals ? reads() : 0;
  try { return run(); } finally {
    const ms = performance.now() - from;
    if (ms >= slow) process.stderr.write(`${Math.round(ms)} ms ${what}: ${tidy(sql).slice(0, 170)}\n    ${caller()}\n`);
    if (totals) {
      const key = tidy(sql), row = totals.get(key) || { calls: 0, ms: 0, reads: 0, at: caller() };
      row.calls++; row.ms += ms; row.reads += reads() - read; totals.set(key, row);
    }
  }
}
if (totals) process.on('exit', () => {
  const rows = [...totals].map(([sql, row]) => ({ sql, ...row })), list = by => rows.sort((a, b) => b[by] - a[by]).slice(0, Number(process.env.SQL_TOP || 25)).map(row => `${String(row.reads).padStart(8)} reads ${row.ms.toFixed(0).padStart(7)} ms ${String(row.calls).padStart(6)} calls  ${row.sql.slice(0, Number(process.env.SQL_WIDTH || 220))}\n                                        ${row.at.slice(0, 200)}`).join('\n');
  fs.writeFileSync(process.env.SQL_TOTALS, `by reads\n${list('reads')}\n\nby time\n${list('ms')}\n`);
});
const patched = new WeakSet();
Module._load = function (request, ...rest) {
  const loaded = load.call(this, request, ...rest);
  const proto = typeof loaded === 'function' && loaded.prototype;
  if (!proto || patched.has(loaded) || typeof proto.prepare !== 'function' || typeof proto.pragma !== 'function') return loaded;
  patched.add(loaded);
  const { prepare, exec, pragma } = proto;
  proto.exec = function (sql) { return timed('exec', sql, () => exec.call(this, sql)); };
  proto.pragma = function (sql, options) { return timed('pragma', sql, () => pragma.call(this, sql, options)); };
  proto.prepare = function (sql) {
    const statement = prepare.call(this, sql), kind = Object.getPrototypeOf(statement);
    if (!patched.has(kind)) { patched.add(kind); for (const name of ['run', 'get', 'all']) { const original = kind[name]; kind[name] = function (...values) { return timed(name, this.source, () => original.apply(this, values)); }; } }
    return statement;
  };
  return loaded;
};
