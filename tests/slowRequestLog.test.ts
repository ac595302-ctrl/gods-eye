import assert from 'node:assert/strict';
import { redactedApiPath, slowRequestRecord, failedRequestRecord, installSlowRequestLog, installLoopStallLog, loopStallRecord } from '../src/server/bootstrap/slowRequestLog';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// Slow API requests are named in diagnostics with the path only: no query, body or record ID.
assert.equal(redactedApiPath('/api/world-memory/records/wmobj_7b53a835c86516f67f3426ac?sourceOffset=0'), '/api/world-memory/records/:id');
assert.equal(redactedApiPath('/api/news/reader-bundle'), '/api/news/reader-bundle');
assert.equal(redactedApiPath('/assets/index.js'), null, 'static assets are not logged');
assert.equal(slowRequestRecord('GET', '/api/news/reader-bundle', 400), null, 'fast requests are not logged');
assert.deepEqual(slowRequestRecord('post', '/api/world-memory/search', 7210.4, 1_000_000), { kind: 'slow-request', method: 'POST', route: '/api/world-memory/search', ms: 7210 });
assert.equal(slowRequestRecord('POST', '/api/world-memory/search', 9000, 1_005_000), null, 'one line per path every ten seconds');
assert.equal((slowRequestRecord('GET', '/api/news/feed', 3000, 1_006_000, { part: 'next-page', workMs: 40 }) as { part?: string }).part, 'next-page', 'which of the route\'s reads it was');
assert.equal('part' in slowRequestRecord('GET', '/api/news/reader-bundle', 3000, 1_006_000, { part: 'what somebody typed' })!, false, 'only a plain word of the route');
const lines: string[] = []; const app = { handle: (_req: unknown, res: EventEmitter) => { setTimeout(() => { res.emit("finish"); }, 1100); } };
installSlowRequestLog(app as never, (line) => lines.push(line));
const res = new EventEmitter(); app.handle({ method: 'GET', originalUrl: '/api/news/canonical/articles/news_article_330c4a6a6e98ce18e2a7a55f' }, res);
await new Promise((resolve) => setTimeout(resolve, 1200));
assert.equal(lines.length, 1); assert.match(lines[0], /^\[GodsEyeDiagnostic\]\{"kind":"slow-request","method":"GET","route":"\/api\/news\/canonical\/articles\/:id","ms":1\d{3}\}$/);
// A refused request is named although it was fast; a page's own mistake (4xx) is not.
assert.deepEqual(failedRequestRecord('post', '/api/world-map/article-places?x=1', 503, 4.4, 2_000_000), { kind: 'failed-request', method: 'POST', route: '/api/world-map/article-places', status: 503, ms: 4 });
assert.equal(failedRequestRecord('POST', '/api/world-map/article-places', 503, 4, 2_030_000), null, 'one line per path a minute');
assert.equal(failedRequestRecord('GET', '/api/news/canonical/articles', 404, 4), null);
{
  const said: string[] = [], refused = { handle: (_req: unknown, answer: any) => { answer.statusCode = 503; answer.emit('finish'); } };
  installSlowRequestLog(refused as never, (line) => said.push(line));
  refused.handle({ method: 'GET', originalUrl: '/api/refused?q=secret' }, new EventEmitter());
  assert.deepEqual(said.map(line => { const { ms: _ms, ...rest } = JSON.parse(line.replace('[GodsEyeDiagnostic]', '')); return rest; }), [{ kind: 'failed-request', method: 'GET', route: '/api/refused', status: 503 }]);
}
// A held event loop is named with how late a 250 ms timer ran and the API requests waiting then.
assert.equal(loopStallRecord(600, 10_000, []), null, 'a short delay is not a stall');
assert.deepEqual(loopStallRecord(8123.6, 10_000, [{ method: 'GET', route: '/api/world-map/layers/points/power-plants', started: 2_000 }, { method: 'GET', route: '/api/world-map/layers/points/conflict-events', started: 1_500 }]),
  { kind: 'loop-stall', ms: 8124, inFlight: [{ method: 'GET', route: '/api/world-map/layers/points/conflict-events', ms: 8500 }, { method: 'GET', route: '/api/world-map/layers/points/power-plants', ms: 8000 }] });
{
  const stalls: string[] = [];
  const waiting = new EventEmitter();
  app.handle({ method: 'GET', originalUrl: '/api/world-map/layers/points/conflict-events?bbox=1,2,3,4' }, waiting);
  const stop = installLoopStallLog((line) => stalls.push(line), 20);
  await new Promise((resolve) => setTimeout(resolve, 30));
  let kept: unknown[] = [];
  const until = performance.now() + 1300; while (performance.now() < until) { kept.push({ at: performance.now(), pad: new Array(64).fill(0) }); if (kept.length > 20_000) kept = []; /* hold the loop, collecting */ }
  await new Promise((resolve) => setTimeout(resolve, 60));
  stop();
  waiting.emit('finish');
  assert.equal(stalls.length, 1);
  const stall = JSON.parse(stalls[0].replace('[GodsEyeDiagnostic]', ''));
  assert.ok(stall.cpuMs >= 900, 'a busy loop shows its CPU');
  assert.ok(stall.gcMs > 0, 'garbage collection inside the stall is counted');
  assert.ok(Number.isInteger(stall.majorFaults) && stall.majorFaults >= 0, 'pages read back from disk are counted');
  assert.ok(stall.activeMs >= 900, 'a held loop shows as active, not as a delayed timer');
  assert.ok(stall.ms >= 1000 && stall.inFlight.some((entry: any) => entry.route === '/api/world-map/layers/points/conflict-events'), 'the stall names the waiting request without its query');
}
// The desktop diagnostics allowlist keeps exactly these fields.
const { createDiagnostics } = require('../desktop/diagnostics.cjs');
assert.equal(typeof createDiagnostics, 'function');
{
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-stall-log-')));
  try {
    createDiagnostics(profile).consume('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'loop-stall', ms: 9475, cpuMs: 2100, gcMs: 1800, majorFaults: 41000, activeMs: 9300, inFlight: [], note: 'not kept' }) + '\n');
    const line = JSON.parse(fs.readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8').trim());
    assert.deepEqual([line.ms, line.cpuMs, line.gcMs, line.majorFaults, line.activeMs, line.note], [9475, 2100, 1800, 41000, 9300, undefined], 'the log keeps the stall\'s collection time, page faults and active time');
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
}
{
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-failed-log-')));
  try {
    createDiagnostics(profile).consume('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'failed-request', method: 'POST', route: '/api/world-map/article-places', status: 503, ms: 4, error: 'not kept' }) + '\n');
    const { at: _at, ...line } = JSON.parse(fs.readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8').trim());
    assert.deepEqual(line, { kind: 'failed-request', method: 'POST', route: '/api/world-map/article-places', status: 503, ms: 4 });
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
}
// A stall names the background jobs that ran during it (12 Dec 2026), with fixed names only.
{
  const { namedBackgroundWork, backgroundWorkDuring } = await import('../src/platform/process/server/backgroundWork');
  const stalls: string[] = [];
  const stop = installLoopStallLog((line) => stalls.push(line), 20);
  await new Promise((resolve) => setTimeout(resolve, 30));
  await namedBackgroundWork('news-projection', () => { const until = performance.now() + 1200; while (performance.now() < until) { /* one long slice */ } });
  await new Promise((resolve) => setTimeout(resolve, 60));
  stop();
  const stall = stalls.map(line => JSON.parse(line.replace('[GodsEyeDiagnostic]', ''))).find(record => record.kind === 'loop-stall');
  assert.ok(stall, 'the held loop is logged');
  assert.equal(stall.work?.[0]?.name, 'news-projection', 'the stall names the job that held the loop');
  assert.ok(stall.work[0].ms >= 1100, 'with how long it ran');
  assert.deepEqual(backgroundWorkDuring(performance.now() + 60_000, performance.now() + 60_001), [], 'jobs outside the window are not named');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-stall-work-')));
  try {
    createDiagnostics(profile).consume('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'loop-stall', ms: 2000, cpuMs: 1900, work: [{ name: 'news-projection', ms: 1800 }, { name: 'free text job', ms: 5 }, { name: 'market-rules', ms: -1 }] }) + '\n');
    const line = JSON.parse(fs.readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8').trim());
    assert.deepEqual(line.work, [{ name: 'news-projection', ms: 1800 }], 'the desktop log keeps known job names and valid durations only');
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
}
// A stall names the tables that held the thread (20 Dec 2026), from the statement's text; no value and no text is kept.
{
  const { installDatabaseReadLog, noteDatabaseRead, statementTables, takeDatabaseReads } = await import('../src/platform/process/server/databaseReadLog');
  const { default: Database } = await import('better-sqlite3');
  assert.equal(statementTables("SELECT o.id FROM world_memory_objects o JOIN \"evidence\" e ON e.id=o.id, json_each('[]') WHERE o.title='secret'"), 'select world_memory_objects+evidence');
  assert.equal(statementTables('/* note */ nonsense'), 'other');
  assert.equal(statementTables('INSERT OR REPLACE INTO Cards(id) VALUES (?)'), 'insert cards');
  const db = new Database(':memory:'), other = new Database(':memory:');
  db.exec('CREATE TABLE cards(id INTEGER PRIMARY KEY, title TEXT)'); other.exec('CREATE TABLE notes(id INTEGER)');
  db.function('hold', (ms: number) => { const until = performance.now() + ms; while (performance.now() < until) { /* a slow read */ } return 1; });
  other.function('hold', (ms: number) => { const until = performance.now() + ms; while (performance.now() < until) { /* a slow read */ } return 1; });
  assert.equal(installDatabaseReadLog(db), true);
  assert.equal(installDatabaseReadLog(other), true, 'a second call changes nothing');
  takeDatabaseReads();
  db.prepare('INSERT INTO cards VALUES (?,?)').run(1, 'secret title');
  const statement = db.prepare('SELECT title, hold(20) AS held FROM cards WHERE id=?');
  assert.deepEqual(statement.get(1), { title: 'secret title', held: 1 }, 'answers are unchanged');
  assert.equal(statement.all(1).length, 1);
  assert.equal(other.prepare('SELECT hold(8) AS held, (SELECT count(*) FROM notes) AS n').pluck().get(), 1, 'every open database is timed');
  assert.throws(() => db.prepare('SELECT title FROM cards WHERE id=?').get(1, 2, 3), 'an error still reaches the caller');
  const reads = takeDatabaseReads();
  assert.deepEqual(reads.map(read => [read.tables, read.calls]), [['select cards', 2], ['select notes', 1]]);
  assert.ok(reads[0].ms >= 40);
  assert.deepEqual(takeDatabaseReads(), [], 'taken once');
  const stalls: string[] = [];
  const stop = installLoopStallLog((line) => stalls.push(line), 20);
  await new Promise((resolve) => setTimeout(resolve, 30));
  db.prepare('SELECT hold(1300) FROM cards').get();
  await new Promise((resolve) => setTimeout(resolve, 60));
  stop();
  const stall = stalls.map(line => JSON.parse(line.replace('[GodsEyeDiagnostic]', ''))).find(record => record.kind === 'loop-stall');
  assert.equal(stall?.reads?.[0]?.tables, 'select cards');
  noteDatabaseRead('SELECT 1 FROM a', 1); assert.deepEqual(takeDatabaseReads(), [], 'a short read is not reported alone');
  for (let n = 0; n < 4; n++) noteDatabaseRead('SELECT 1 FROM cards', 2);
  noteDatabaseRead('SELECT 1 FROM cards', 12, true);
  assert.deepEqual(takeDatabaseReads(), [{ tables: 'prepare cards', ms: 12, calls: 1 }, { tables: 'select cards', ms: 8, calls: 4 }], 'aggregate short reads and expensive statement preparation independently');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-stall-reads-')));
  try {
    createDiagnostics(profile).consume('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'loop-stall', ms: 2000, reads: [{ tables: 'select world_memory_objects+evidence', ms: 1800, calls: 3 }, { tables: "select x WHERE name='secret'", ms: 5, calls: 1 }, { tables: 'select a', ms: -1, calls: 1 }] }) + '\n');
    const line = JSON.parse(fs.readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8').trim());
    assert.deepEqual(line.reads, [{ tables: 'select world_memory_objects+evidence', ms: 1800, calls: 3 }], 'the desktop log keeps verbs and table names only');
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
}
console.log('Slow request log tests passed.');
