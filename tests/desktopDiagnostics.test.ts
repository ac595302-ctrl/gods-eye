import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, realpathSync, readFileSync, statSync, readdirSync, mkdirSync, symlinkSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const {PREFIX, MAX_FILE_BYTES, crashRecord, monitorBackend, createDiagnostics} = require('../desktop/diagnostics.cjs');
const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'gods-eye-diagnostics-test-')));
try {
  {
    const bootProfile = path.join(root, 'boot-profile');
    mkdirSync(bootProfile);
    const boot = createDiagnostics(bootProfile);
    boot.consume(PREFIX + JSON.stringify({kind: 'backend-boot', uptimeMs: 9000, migrateMs: 2500, secret: 'not kept', pragmaMs: 'not a number', schemaMs: -1}) + '\n');
    const line = readFileSync(path.join(bootProfile, 'diagnostics', 'backend.jsonl'), 'utf8');
    assert.match(line, /"uptimeMs":9000/);
    assert.match(line, /"migrateMs":2500/);
    assert.doesNotMatch(line, /not kept|not a number|schemaMs/, 'boot timing keeps allowlisted durations only');
  }
  {
    // The start-up checkpoint records durations and frame counts, or that it failed; never error text (24 Nov 2026).
    const profile = path.join(root, 'checkpoint-profile');
    mkdirSync(profile);
    const diagnostics = createDiagnostics(profile);
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'wal-checkpoint', ms: 41250, checkpointMs: 41190, log: 345, checkpointed: 345, busy: 0, path: '/private/operator-path'}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'wal-checkpoint', ms: 900, failed: true, reason: 'fixture-secret-token'}) + '\n');
    // The scheduler's wait and reason are kept only as a number and one of its three fixed reasons.
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'wal-checkpoint', ms: 114746, waitedMs: 21800, reason: 'idle', checkpointMs: 113852, log: 467, checkpointed: 467, busy: 0}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'wal-checkpoint', ms: 20, waitedMs: -5, reason: 'IDLE'}) + '\n');
    const lines = readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8').trim().split('\n').map((entry) => JSON.parse(entry));
    assert.deepEqual(lines.map(({at: _at, ...rest}) => rest), [
      {kind: 'wal-checkpoint', ms: 41250, checkpointMs: 41190, log: 345, checkpointed: 345, busy: 0},
      {kind: 'wal-checkpoint', ms: 900, failed: true},
      {kind: 'wal-checkpoint', ms: 114746, waitedMs: 21800, checkpointMs: 113852, log: 467, checkpointed: 467, busy: 0, reason: 'idle'},
      {kind: 'wal-checkpoint', ms: 20},
    ]);
  }
  {
    // Storage maintenance (27 Nov 2026): flattened counts, sizes and fixed states; never message text or space ids.
    const profile = path.join(root, 'storage-profile');
    mkdirSync(profile);
    const diagnostics = createDiagnostics(profile);
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'vector-compaction', run: 1, reason: 'deadline', waitedMs: 1200000, ms: 5400, freeMiB: 158.14,
      spaces: [{space: 'sp_secret_space_id', action: 'compacted', before: {allocatedMiB: 105, deadMiB: 52.5}, after: {allocatedMiB: 60, deadMiB: 7.5}, relocatedRows: 900, complete: true},
        {space: 'sp_other', action: 'below-threshold', before: {allocatedMiB: 3, deadMiB: 0.4}, after: {allocatedMiB: 3, deadMiB: 0.4}}]}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'vector-compaction', run: 2, reason: 'idle', ms: 10, failed: true, code: 'SQLITE_BUSY', message: '/private/operator-path is locked'}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'vector-compaction', run: 3, reason: 'idle', ms: 20, upgrade: {moved: 64, complete: false, space: 'sp_secret'}}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'memory-storage-maintenance', ms: 9100, stagingCodec: {converted: 28185, plainMiB: 301.2, storedMiB: 61.7, complete: true},
      sourceGraphs: {converted: 4100, kept: 2, rowsRemoved: 150000, checkpoints: 5, plainMiB: 73.24, storedMiB: 7.06, complete: false, source: 'sp_secret_source'},
      sourceApps: {slices: 51, longestMs: 2, complete: true, app: 'sp_secret'},
      sourceCopies: {trimmed: 12, removedMiB: 3.21, source: 'sp_secret'}, coldJson: {packed: 90, plainMiB: 40.04, storedMiB: 9},
      projectionEvents: 'off', coldTier: {state: 'off', message: 'fixture-secret-token'}, freeMiB: 126.3}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'memory-storage-maintenance', failed: true, code: '/secret', message: 'SqliteError: fixture-secret-token'}) + '\n');
    const text = readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8');
    assert.doesNotMatch(text, /secret|operator-path|sp_/, 'no message text, path or space id is kept');
    assert.deepEqual(text.trim().split('\n').map((entry) => JSON.parse(entry)).map(({at: _at, ...rest}) => rest), [
      {kind: 'vector-compaction', run: 1, ms: 5400, waitedMs: 1200000, reason: 'deadline', freeMiB: 158.1, spaces: 2, compacted: 1, allocatedMiBBefore: 108, allocatedMiBAfter: 63, deadMiBBefore: 52.9, deadMiBAfter: 7.9, relocatedRows: 900},
      {kind: 'vector-compaction', run: 2, ms: 10, reason: 'idle', failed: true, code: 'SQLITE_BUSY'},
      {kind: 'vector-compaction', run: 3, ms: 20, reason: 'idle', vectorsMoved: 64, complete: false},
      {kind: 'memory-storage-maintenance', ms: 9100, receiptsCompressed: 28185, receiptsPlainMiB: 301.2, receiptsStoredMiB: 61.7, receiptsComplete: true,
        graphsCompressed: 4100, graphsKept: 2, graphRowsRemoved: 150000, graphCheckpoints: 5, graphsPlainMiB: 73.2, graphsStoredMiB: 7.1, graphsComplete: false, sourceCountSlices: 51, sourceCountLongestMs: 2, sourceCountComplete: true, sourcesTrimmed: 12, valuesPacked: 90, sourcesTrimmedMiB: 3.2, valuesPlainMiB: 40, valuesStoredMiB: 9, retention: 'off', coldTier: 'off', freeMiB: 126.3},
      {kind: 'memory-storage-maintenance', failed: true},
    ]);
  }
  {
    // World Map's stories (22 Dec 2026): why their places did not come, as a fixed word and a count.
    const profile = path.join(root, 'places-profile');
    mkdirSync(profile);
    const diagnostics = createDiagnostics(profile);
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'article-places-failed', part: 'kept', articles: 113, message: 'fixture-secret-token'}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'article-places-failed', part: 'fixture-secret-part', articles: -1}) + '\n');
    assert.deepEqual(readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8').trim().split('\n').map((entry) => JSON.parse(entry)).map(({at: _at, ...rest}) => rest),
      [{kind: 'article-places-failed', part: 'kept', articles: 113}, {kind: 'article-places-failed'}]);
  }
  {
    // World Map dataset intake (27 Nov 2026): catalog IDs and fixed states only; never error text, URLs or paths.
    const profile = path.join(root, 'dataset-profile');
    mkdirSync(profile);
    const diagnostics = createDiagnostics(profile);
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'world-dataset-run', ranMs: 300120, reason: 'idle', moreWork: true,
      datasets: {geonames: 'fetched/stopped', 'naturalearth-admin': 'present', '/private/operator-path': 'fetched', ourairports: 'https://secret.example/x'}}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'world-dataset-run', ranMs: 12, reason: 'deadline', failed: 'SqliteError: fixture-secret-token'}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'world-dataset-intake', dataset: 'ucdp-ged', revision: '2026-11-27-cb743c159c89', state: 'failed', error: 'fetch https://secret.example failed'}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'world-dataset-intake', dataset: 'unknown-set', revision: '../../etc', state: 'kept'}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'world-dataset-intake', dataset: 'place-topics', state: 'kept', revision: 'v1', linked: 55, withdrawn: 0, topic: 'secret'}) + '\n');
    const text = readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8');
    assert.doesNotMatch(text, /secret|operator-path|\.\.\//, 'no error text, URL or path is kept');
    assert.deepEqual(text.trim().split('\n').map((entry) => JSON.parse(entry)).map(({at: _at, ...rest}) => rest), [
      {kind: 'world-dataset-run', ranMs: 300120, reason: 'idle', moreWork: true, datasets: {geonames: 'fetched/stopped', 'naturalearth-admin': 'present'}},
      {kind: 'world-dataset-run', ranMs: 12, reason: 'deadline', failed: true},
      {kind: 'world-dataset-intake', dataset: 'ucdp-ged', state: 'failed', revision: '2026-11-27-cb743c159c89', failed: true},
      {kind: 'world-dataset-intake', state: 'kept'},
      {kind: 'world-dataset-intake', dataset: 'place-topics', state: 'kept', linked: 55, withdrawn: 0},
    ]);
  }
  {
    // Event-loop stalls (28 Nov 2026): how late, and in-flight requests as method, redacted route and wait only.
    const profile = path.join(root, 'stall-profile');
    mkdirSync(profile);
    const diagnostics = createDiagnostics(profile);
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'loop-stall', ms: 8124, cpuMs: 7900, stack: 'at /private/operator-path', inFlight: [
      {method: 'GET', route: '/api/world-map/layers/points/conflict-events', ms: 8500, query: 'bbox=secret'},
      {method: 'GET', route: '/api/world-memory/objects?q=secret', ms: 10},
      {method: 'TRACE', route: '/api/x', ms: 1}, 'not an entry']}) + '\n');
    const text = readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8');
    assert.doesNotMatch(text, /secret|operator-path|TRACE/);
    assert.deepEqual(text.trim().split('\n').map((entry) => JSON.parse(entry)).map(({at: _at, ...rest}) => rest),
      [{kind: 'loop-stall', ms: 8124, cpuMs: 7900, inFlight: [{method: 'GET', route: '/api/world-map/layers/points/conflict-events', ms: 8500}]}]);
  }
  {
    // A one-time store upgrade announces itself: the record keeps the count only, and the launcher's observer sees it (25 Nov 2026).
    const profile = path.join(root, 'upgrade-profile');
    mkdirSync(profile);
    const seen: unknown[] = [];
    const diagnostics = createDiagnostics(profile, (record: unknown) => seen.push(record));
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'backend-migrating', pending: 2, path: '/private/operator-path'}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'backend-migrating', pending: 'many'}) + '\n');
    diagnostics.consume(PREFIX + JSON.stringify({kind: 'untrusted', pending: 3}) + '\n');
    diagnostics.consume('plain stderr text, never parsed\n');
    assert.deepEqual(seen, [{kind: 'backend-migrating', pending: 2}, {kind: 'backend-migrating'}], 'only allowlisted records reach the launcher, cleaned');
    const lines = readFileSync(path.join(profile, 'diagnostics', 'backend.jsonl'), 'utf8').trim().split('\n').map((entry) => JSON.parse(entry));
    assert.deepEqual(lines.map(({at: _at, ...rest}) => rest), [{kind: 'backend-migrating', pending: 2}, {kind: 'backend-migrating'}]);
    assert.doesNotThrow(() => createDiagnostics(profile).consume(PREFIX + JSON.stringify({kind: 'backend-migrating', pending: 1}) + '\n'), 'no observer is fine');
  }
  const secret = 'fixture-secret-token query and transcript';
  const error = Object.assign(Error(secret), {code: 'ERR_UNHANDLED_REJECTION'});
  error.stack = `Error: ${secret}\n at work (/private/operator-path/server.cjs:12:34)\n at ${secret} (/private/path/unknown.ts:4:5)`;
  const safe = crashRecord(error, 'unhandledRejection');
  assert.deepEqual(safe.frames, [{file: 'server.cjs', line: 12, column: 34}]);
  assert.equal(safe.errorCode, 'ERR_UNHANDLED_REJECTION');
  assert.ok(!JSON.stringify(safe).includes(secret)); assert.ok(!JSON.stringify(safe).includes('private'));
  const emitted: string[] = [];
  const processFixture = Object.assign(new EventEmitter(), {stderr: {write(line: string) { emitted.push(line); }}});
  const stop = monitorBackend(processFixture);
  assert.equal(processFixture.listenerCount('uncaughtException'), 0, 'monitor must not suppress fatal Node exit');
  processFixture.emit('uncaughtExceptionMonitor', error, 'uncaughtException'); stop();
  assert.equal(emitted.length, 1); assert.ok(!emitted[0].includes(secret));
  const crashed = spawnSync(process.execPath, ['--unhandled-rejections=strict', '-e',
    `require(${JSON.stringify(path.resolve('desktop/diagnostics.cjs'))}).monitorBackend(); Promise.reject(Error('fixture-private-material'));`], {encoding:'utf8', timeout:5000});
  assert.equal(crashed.status, 1, 'unknown fatal failure must still terminate, not silently continue');
  const diagnostics = createDiagnostics(root);
  diagnostics.consume('raw exception ' + secret + '\n');
  diagnostics.consume(PREFIX.slice(0, 8)); diagnostics.consume(PREFIX.slice(8) + JSON.stringify({...safe, token: secret, transcript: secret}) + '\n');
  diagnostics.consume('x'.repeat(100000) + '\n' + PREFIX + '{"kind":"backend-exit","exitCode":1}\n');
  const file = path.join(root, 'diagnostics/backend.jsonl');
  const values = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(values.length, 2); assert.equal(values[1].exitCode, 1);
  diagnostics.consume(crashed.stderr);
  assert.ok(readFileSync(file, 'utf8').includes('unhandledRejection'));
  assert.ok(!readFileSync(file, 'utf8').includes('fixture-private-material'));
  assert.ok(!readFileSync(file, 'utf8').includes(secret)); assert.equal(statSync(file).mode & 0o777, 0o600);
  for (let i = 0; i < 2000; i++) assert.equal(diagnostics.record(safe), true);
  for (const name of readdirSync(path.dirname(file))) assert.ok(statSync(path.join(path.dirname(file), name)).size <= MAX_FILE_BYTES);
  const redirected = path.join(root, 'redirected'); mkdirSync(redirected);
  symlinkSync(path.join(root, 'diagnostics'), path.join(redirected, 'diagnostics'));
  assert.equal(createDiagnostics(redirected).record({kind:'backend-start'}), false);
  assert.equal(diagnostics.record({kind:'untrusted', text:secret}), false);
  console.log('Desktop diagnostics: bounded metadata-only rotation, monitor-only fatal handling, split/oversized stderr and symlink refusal passed.');
} finally { rmSync(root, {recursive: true, force: true}); }
