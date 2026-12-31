// Records every distinct SQL statement a process prepares, for scripts/memory/auditIndexes.mts.
//   SQL_CAPTURE=<folder> NODE_OPTIONS="--require <this file>" npm test
// One file per process, statements only (never bound values).
const folder = process.env.SQL_CAPTURE;
if (folder) {
  const Module = require('node:module'), fs = require('node:fs'), path = require('node:path'), load = Module._load, seen = new Set();
  Module._load = function (request, ...rest) {
    const value = load.call(this, request, ...rest);
    // By shape, not by name: an ES import reaches here with the package's file path.
    if (typeof value === 'function' && value.prototype?.prepare && value.prototype?.pragma && !value.__captured) {
      value.__captured = true;
      const prepare = value.prototype.prepare;
      value.prototype.prepare = function (sql) { if (typeof sql === 'string') seen.add(sql); return prepare.call(this, sql); };
    }
    return value;
  };
  process.on('exit', () => { if (seen.size) try { fs.writeFileSync(path.join(folder, `${process.pid}-${Date.now()}.json`), JSON.stringify([...seen])); } catch { /* the audit says how many files it read */ } });
}
