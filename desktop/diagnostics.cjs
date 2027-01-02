const fs = require('node:fs');
const path = require('node:path');
const PREFIX = '[GodsEyeDiagnostic]';
const MAX_FILE_BYTES = 64 * 1024;
const MAX_LINE_BYTES = 4096;
const names = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'CodexResearchError', 'ResearchError', 'ZodError']);
const kinds = new Set(['backend-start', 'backend-exit', 'backend-crash', 'dictation-failure', 'backend-boot', 'slow-request', 'failed-request', 'wal-checkpoint', 'backend-migrating', 'vector-compaction', 'memory-storage-maintenance', 'world-dataset-run', 'idle-memory', 'world-dataset-intake', 'loop-stall', 'news-photos-older', 'article-places-failed', 'feature-open', 'map-pace', 'slow-action', 'window-memory']);
// World Map dataset intake (27 Nov 2026): catalog IDs and fixed states only.
const datasetIds = new Set(['geonames', 'naturalearth-admin', 'ourairports', 'wri-power-plants', 'ucdp-ged', 'kontur-population', 'wikidata-places', 'place-topics', 'submarine-cables', 'tectonic-plates']);
const datasetFileStates = new Set(['present', 'fetched', 'unchanged', 'off', 'deferred_disk', 'failed', 'query']);
const datasetMemoryStates = new Set(['kept', 'stopped', 'withdrawn', 'waiting', 'failed']);
const datasetIntakeStates = new Set(['not_fetched', 'kept', 'in_progress', 'withdrawn', 'failed', 'waiting', 'versions-folded', 'folding-versions']);
/** A size in MiB (finite, not negative, at most 16 TiB), rounded to 0.1; undefined otherwise. */
const mebibytes = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(Math.min(value, 16 * 1024 * 1024) * 10) / 10 : undefined;
const backgroundWork = new Set(['news-projection', 'news-collection', 'evidence-watch', 'market-rules', 'drive-backup', 'quiet-maintenance', 'news-photos', 'article-places', 'article-records', 'feed-index', 'hierarchy-closure']);
const bootStages = ['uptimeMs', 'pragmaMs', 'vecMs', 'schemaMs', 'migrateMs', 'seedMs', 'mirrorMs', 'reconcileMs', 'leasesMs', 'totalMs'];
const codes = new Set(['ERR_UNHANDLED_REJECTION', 'ERR_OUT_OF_RANGE', 'ERR_INVALID_ARG_TYPE', 'ERR_HTTP_HEADERS_SENT', 'ERR_IPC_CHANNEL_CLOSED', 'ERR_STREAM_WRITE_AFTER_END', 'ERR_WORKER_OUT_OF_MEMORY', 'ERR_CRYPTO_INVALID_AUTH_TAG']);
function cleanRecord(value) {
  if (!value || !kinds.has(value.kind)) return null;
  const record = { kind: value.kind };
  if (Number.isSafeInteger(value.exitCode)) record.exitCode = value.exitCode;
  if (names.has(value.errorName)) record.errorName = value.errorName;
  if (['uncaughtException', 'unhandledRejection'].includes(value.origin)) record.origin = value.origin;
  if (codes.has(value.errorCode)) record.errorCode = value.errorCode;
  if (['kLSRErrorDomain', 'kAFAssistantErrorDomain'].includes(value.errorDomain)) record.errorDomain = value.errorDomain;
  if (Number.isSafeInteger(value.speechCode)) record.speechCode = value.speechCode;
  if (value.kind === 'slow-request' || value.kind === 'failed-request') {
    if (['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(value.method)) record.method = value.method;
    if (typeof value.route === 'string' && /^\/api\/[A-Za-z0-9/_:.-]{0,116}$/.test(value.route)) record.route = value.route;
    if (Number.isSafeInteger(value.ms) && value.ms > 0) record.ms = Math.min(value.ms, 3_600_000);
    if (typeof value.part === 'string' && /^[a-z][a-z-]{1,23}$/.test(value.part)) record.part = value.part;
    if (Number.isSafeInteger(value.workMs) && value.workMs >= 0) record.workMs = Math.min(value.workMs, 3_600_000);
    if (value.kind === 'failed-request' && Number.isSafeInteger(value.status) && value.status >= 500 && value.status <= 599) record.status = value.status;
  }
  // The backend giving memory back (2 Dec 2026): how long it took, what it freed and held, and why it ran. Numbers only.
  if (value.kind === 'idle-memory') {
    for (const field of ['ms', 'freedMB', 'heldMB', 'rssMB', 'footprintMB', 'givenBackMB', 'notTakenMB']) if (Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 1_000_000);
    if (['quiet', 'away'].includes(value.reason)) record.reason = value.reason;
  }
  // The start-up Memory checkpoint (24 Nov 2026): durations and frame counts only, or that it failed; never error text.
  // Since 26 Nov it also keeps how long it waited and why it started (the scheduler's three fixed reasons), so an install
  // log shows whether it ran in a quiet moment or on the deadline.
  if (value.kind === 'wal-checkpoint') {
    for (const field of ['ms', 'waitedMs', 'checkpointMs', 'restartMs', 'log', 'checkpointed', 'busy', 'frames']) if (Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 3_600_000);
    if (['idle', 'deadline', 'wal-cap'].includes(value.reason)) record.reason = value.reason;
    // Whether the run asked the log to start over, and whether it did (17 Dec 2026).
    for (const field of ['restart', 'restarted']) if (typeof value[field] === 'boolean') record[field] = value[field];
    if (value.failed === true) record.failed = true;
  }
  // Memory storage maintenance at quiet moments (27 Nov 2026): counts, sizes and fixed states only, flattened; never
  // error text, space ids or paths. Vector compaction keeps its run, why it started and the summed space usage.
  if (value.kind === 'vector-compaction') {
    for (const field of ['run', 'ms', 'waitedMs']) if (Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 86_400_000);
    if (['idle', 'deadline'].includes(value.reason)) record.reason = value.reason;
    if (value.failed === true) record.failed = true;
    const freeMiB = mebibytes(value.freeMiB); if (freeMiB !== undefined) record.freeMiB = freeMiB;
    const spaces = Array.isArray(value.spaces) ? value.spaces.slice(0, 16).filter(space => space && typeof space === 'object') : [];
    if (spaces.length) {
      const sum = (pick) => Math.round(spaces.reduce((total, space) => total + (mebibytes(pick(space)) ?? 0), 0) * 10) / 10;
      record.spaces = spaces.length;
      record.compacted = spaces.filter(space => space.action === 'compacted').length;
      record.allocatedMiBBefore = sum(space => space.before?.allocatedMiB); record.allocatedMiBAfter = sum(space => space.after?.allocatedMiB);
      record.deadMiBBefore = sum(space => space.before?.deadMiB); record.deadMiBAfter = sum(space => space.after?.deadMiB);
      const relocated = spaces.reduce((total, space) => total + (Number.isSafeInteger(space.relocatedRows) && space.relocatedRows > 0 ? space.relocatedRows : 0), 0);
      if (relocated) record.relocatedRows = Math.min(relocated, 1e9);
      if (spaces.some(space => space.complete === false)) record.complete = false;
    }
    const upgrade = value.upgrade && typeof value.upgrade === 'object' ? value.upgrade : {};
    if (Number.isSafeInteger(upgrade.moved) && upgrade.moved >= 0) record.vectorsMoved = Math.min(upgrade.moved, 1e9);
    if (upgrade.complete === false) record.complete = false;
  }
  if (value.kind === 'memory-storage-maintenance') {
    if (Number.isSafeInteger(value.ms) && value.ms >= 0) record.ms = Math.min(value.ms, 86_400_000);
    if (value.failed === true) record.failed = true;
    const codec = value.stagingCodec && typeof value.stagingCodec === 'object' ? value.stagingCodec : {};
    if (Number.isSafeInteger(codec.converted) && codec.converted >= 0) record.receiptsCompressed = Math.min(codec.converted, 1e9);
    for (const [from, to] of [['plainMiB', 'receiptsPlainMiB'], ['storedMiB', 'receiptsStoredMiB']]) { const size = mebibytes(codec[from]); if (size !== undefined) record[to] = size; }
    if (typeof codec.complete === 'boolean') record.receiptsComplete = codec.complete;
    const graphs = value.sourceGraphs && typeof value.sourceGraphs === 'object' ? value.sourceGraphs : {};
    for (const [from, to] of [['converted', 'graphsCompressed'], ['kept', 'graphsKept'], ['rowsRemoved', 'graphRowsRemoved'], ['checkpoints', 'graphCheckpoints']]) if (Number.isSafeInteger(graphs[from]) && graphs[from] >= 0) record[to] = Math.min(graphs[from], 1e9);
    for (const [from, to] of [['plainMiB', 'graphsPlainMiB'], ['storedMiB', 'graphsStoredMiB']]) { const size = mebibytes(graphs[from]); if (size !== undefined) record[to] = size; }
    if (typeof graphs.complete === 'boolean') record.graphsComplete = graphs.complete;
    const copies = value.sourceCopies && typeof value.sourceCopies === 'object' ? value.sourceCopies : {}, packed = value.coldJson && typeof value.coldJson === 'object' ? value.coldJson : {}, again = value.receipts && typeof value.receipts === 'object' ? value.receipts : {};
    for (const [from, to] of [[copies.trimmed, 'sourcesTrimmed'], [packed.packed, 'valuesPacked'], [again.packed, 'receiptsRepacked']]) if (Number.isSafeInteger(from) && from >= 0) record[to] = Math.min(from, 1e9);
    for (const [from, to] of [[copies.removedMiB, 'sourcesTrimmedMiB'], [packed.plainMiB, 'valuesPlainMiB'], [packed.storedMiB, 'valuesStoredMiB'], [again.beforeMiB, 'receiptsBeforeMiB'], [again.afterMiB, 'receiptsAfterMiB']]) { const size = mebibytes(from); if (size !== undefined) record[to] = size; }
    const apps = value.sourceApps && typeof value.sourceApps === 'object' ? value.sourceApps : {};
    for (const [from, to] of [['slices', 'sourceCountSlices'], ['longestMs', 'sourceCountLongestMs']]) if (Number.isSafeInteger(apps[from]) && apps[from] >= 0) record[to] = Math.min(apps[from], 1e9);
    if (typeof apps.complete === 'boolean') record.sourceCountComplete = apps.complete;
    const saved = value.savedCopies && typeof value.savedCopies === 'object' ? value.savedCopies : {};
    for (const [from, to] of [[saved.packed, 'copiesPacked'], [saved.shared, 'copiesShared'], [saved.longestMs, 'copiesLongestMs']]) if (Number.isSafeInteger(from) && from >= 0) record[to] = Math.min(from, 1e9);
    for (const [from, to] of [[saved.plainMiB, 'copiesPlainMiB'], [saved.storedMiB, 'copiesStoredMiB']]) { const size = mebibytes(from); if (size !== undefined) record[to] = size; }
    const events = value.projectionEvents && typeof value.projectionEvents === 'object' ? value.projectionEvents : null;
    if (value.projectionEvents === 'off') record.retention = 'off';
    else if (events && Number.isSafeInteger(events.removed) && events.removed >= 0) record.eventsRemoved = Math.min(events.removed, 1e9);
    const cold = value.coldTier && typeof value.coldTier === 'object' ? value.coldTier : {};
    if (['off', 'deferred', 'not-connected', 'no-key', 'nothing-to-move', 'offloaded', 'failed'].includes(cold.state)) record.coldTier = cold.state;
    if (Number.isSafeInteger(cold.values) && cold.values >= 0) record.coldValues = Math.min(cold.values, 1e9);
    if (Number.isSafeInteger(cold.segmentKiB) && cold.segmentKiB >= 0) record.coldSegmentKiB = Math.min(cold.segmentKiB, 1e9);
    if (['coldStaging', 'coldPhotos'].includes(cold.kind)) record.coldKind = cold.kind;
    const freeMiB = mebibytes(value.freeMiB); if (freeMiB !== undefined) record.freeMiB = freeMiB;
  }
  // Why a storage run failed: SQLite's own code for it, never its text.
  if ((value.kind === 'vector-compaction' || value.kind === 'memory-storage-maintenance') && typeof value.code === 'string' && /^SQLITE_[A-Z_]{2,40}$/.test(value.code)) record.code = value.code;
  // `record` cleans a record that `consume` already cleaned: keep the flattened storage fields as they are, so cleaning
  // twice gives the same line.
  if (value.kind === 'vector-compaction' || value.kind === 'memory-storage-maintenance') {
    for (const field of ['spaces', 'compacted', 'relocatedRows', 'receiptsCompressed', 'receiptsRepacked', 'graphsCompressed', 'graphsKept', 'graphRowsRemoved', 'graphCheckpoints', 'sourceCountSlices', 'sourceCountLongestMs', 'eventsRemoved', 'coldValues', 'coldSegmentKiB', 'vectorsMoved', 'sourcesTrimmed', 'valuesPacked', 'copiesPacked', 'copiesShared', 'copiesLongestMs'])
      if (record[field] === undefined && Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 1e9);
    for (const field of ['allocatedMiBBefore', 'allocatedMiBAfter', 'deadMiBBefore', 'deadMiBAfter', 'receiptsPlainMiB', 'receiptsStoredMiB', 'receiptsBeforeMiB', 'receiptsAfterMiB', 'graphsPlainMiB', 'graphsStoredMiB', 'sourcesTrimmedMiB', 'valuesPlainMiB', 'valuesStoredMiB', 'copiesPlainMiB', 'copiesStoredMiB'])
      if (record[field] === undefined && mebibytes(value[field]) !== undefined) record[field] = mebibytes(value[field]);
    if (record.complete === undefined && value.complete === false) record.complete = false;
    if (record.receiptsComplete === undefined && typeof value.receiptsComplete === 'boolean') record.receiptsComplete = value.receiptsComplete;
    if (record.graphsComplete === undefined && typeof value.graphsComplete === 'boolean') record.graphsComplete = value.graphsComplete;
    if (record.sourceCountComplete === undefined && typeof value.sourceCountComplete === 'boolean') record.sourceCountComplete = value.sourceCountComplete;
    if (record.retention === undefined && value.retention === 'off') record.retention = 'off';
    if (record.coldTier === undefined && ['off', 'deferred', 'not-connected', 'no-key', 'nothing-to-move', 'offloaded', 'failed'].includes(value.coldTier)) record.coldTier = value.coldTier;
  }
  // World Map dataset intake (27 Nov 2026): a run's duration, why it started, whether work remains and each dataset's
  // fixed file/Memory state; a dataset's state and revision. Never error text, URLs or paths.
  if (value.kind === 'world-dataset-run') {
    if (Number.isSafeInteger(value.ranMs) && value.ranMs >= 0) record.ranMs = Math.min(value.ranMs, 86_400_000);
    if (['idle', 'deadline'].includes(value.reason)) record.reason = value.reason;
    if (typeof value.moreWork === 'boolean') record.moreWork = value.moreWork;
    if (value.failed !== undefined && value.failed !== false && value.failed !== null) record.failed = true;
    if (value.datasets && typeof value.datasets === 'object' && !Array.isArray(value.datasets)) {
      const datasets = {};
      for (const [id, state] of Object.entries(value.datasets)) {
        if (!datasetIds.has(id) || typeof state !== 'string') continue;
        const [files, memory] = state.split('/');
        if (!datasetFileStates.has(files)) continue;
        datasets[id] = memory && datasetMemoryStates.has(memory) ? `${files}/${memory}` : files;
      }
      if (Object.keys(datasets).length) record.datasets = datasets;
    }
  }
  // A feature that took long to show its content (20 Dec 2026): its name and durations only.
  if (value.kind === 'feature-open') {
    if (typeof value.feature === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(value.feature)) record.feature = value.feature;
    for (const field of ['shownMs', 'readyMs']) if (Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 600_000);
    if (value.left === true) record.left = true;
  }
  // A click or key press that took long to show: which kind of control and where the time went.
  if (value.kind === 'slow-action') {
    if (typeof value.feature === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(value.feature)) record.feature = value.feature;
    if (['sidebar', 'text', 'view'].includes(value.on)) record.on = value.on;
    for (const field of ['ms', 'waitMs', 'workMs']) if (Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 600_000);
  }
  // The window after ten quiet minutes (22 Dec 2026): its script memory and what each of its stores held. Sizes only.
  if (value.kind === 'window-memory') {
    for (const field of ['heapMB', 'keptKB']) if (Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 1_000_000);
    if (value.stores && typeof value.stores === 'object') record.stores = Object.fromEntries(Object.entries(value.stores).slice(0, 32).filter(([name, size]) => /^[a-z][a-z-]{1,23}$/.test(name) && Number.isSafeInteger(size) && size >= 0));
  }
  // How smoothly a map moved: the map, its look and counts of frames.
  if (value.kind === 'map-pace') {
    if (value.feature === 'world-map' || value.feature === 'neural-map') record.feature = value.feature;
    if (typeof value.look === 'string' && /^[a-z]{1,16}$/.test(value.look)) record.look = value.look;
    for (const field of ['frames', 'late', 'worstMs']) if (Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 600_000);
    if (Number.isFinite(value.every) && value.every >= 0) record.every = Math.min(value.every, 1_000);
  }
  // Event-loop stalls (28 Nov 2026): how late, and the API requests in flight as method, redacted route and wait only.
  if (value.kind === 'loop-stall') {
    // Named background jobs that ran during the stall (12 Dec 2026): fixed names and durations only.
    if (Array.isArray(value.work)) {
      const work = value.work.slice(0, 6).filter(item => item && backgroundWork.has(item.name) && Number.isSafeInteger(item.ms) && item.ms >= 0).map(item => ({ name: item.name, ms: Math.min(item.ms, 3_600_000) }));
      if (work.length) record.work = work;
    }
    // Database statements that held the server's thread (20 Dec 2026): the verb and table names only.
    if (Array.isArray(value.reads)) {
      const reads = value.reads.slice(0, 4).filter(item => item && typeof item.tables === 'string' && /^[a-z]{3,10}(?: [a-z_][a-z0-9_+]{0,110})?$/.test(item.tables) && Number.isSafeInteger(item.ms) && item.ms >= 0 && Number.isSafeInteger(item.calls) && item.calls > 0)
        .map(item => ({ tables: item.tables, ms: Math.min(item.ms, 3_600_000), calls: Math.min(item.calls, 1e6) }));
      if (reads.length) record.reads = reads;
    }
    if (Number.isSafeInteger(value.ms) && value.ms > 0) record.ms = Math.min(value.ms, 3_600_000);
    if (Number.isSafeInteger(value.cpuMs) && value.cpuMs >= 0) record.cpuMs = Math.min(value.cpuMs, 3_600_000);
    // Garbage collection time and pages read back from disk during the stall (3 Dec 2026).
    if (Number.isSafeInteger(value.gcMs) && value.gcMs >= 0) record.gcMs = Math.min(value.gcMs, 3_600_000);
    if (Number.isSafeInteger(value.majorFaults) && value.majorFaults >= 0) record.majorFaults = Math.min(value.majorFaults, 1e9);
    // Event-loop time outside its wait for events (17 Dec 2026): near ms when work held the loop, near zero when the
    // system delayed the timer.
    if (Number.isSafeInteger(value.activeMs) && value.activeMs >= 0) record.activeMs = Math.min(value.activeMs, 3_600_000);
    if (Array.isArray(value.inFlight)) record.inFlight = value.inFlight.slice(0, 6).filter((entry) => entry && ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(entry.method)
      && typeof entry.route === 'string' && /^\/api\/[A-Za-z0-9/_:.-]{0,116}$/.test(entry.route) && Number.isSafeInteger(entry.ms) && entry.ms >= 0)
      .map((entry) => ({ method: entry.method, route: entry.route, ms: Math.min(entry.ms, 3_600_000) }));
  }
  if (value.kind === 'world-dataset-intake') {
    if (datasetIds.has(value.dataset)) record.dataset = value.dataset;
    if (datasetIntakeStates.has(value.state)) record.state = value.state;
    if (typeof value.revision === 'string' && /^\d{4}-\d{2}-\d{2}(-[0-9a-f]{12})?$/.test(value.revision)) record.revision = value.revision;
    if (value.error !== undefined || value.failed === true) record.failed = true;
    // Repeats of earlier versions folded (20 Dec 2026): counts only.
    for (const field of ['folded', 'rowsRemoved']) if (Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 100_000_000);
    // News place topics joined to registry places (28 Nov 2026): link counts only.
    if (value.dataset === 'place-topics') for (const field of ['linked', 'withdrawn']) if (Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 10_000);
  }
  // Articles kept before article photos were kept in Memory (12 Dec 2026, newsPhotoKeeper.ts): counts only.
  if (value.kind === 'article-places-failed') {
    if (value.part === 'kept' || value.part === 'catalogue') record.part = value.part;
    if (Number.isSafeInteger(value.articles) && value.articles >= 0) record.articles = Math.min(value.articles, 10_000);
  }
  if (value.kind === 'news-photos-older') for (const field of ['articles', 'withPhotoAddress']) if (Number.isSafeInteger(value[field]) && value[field] >= 0) record[field] = Math.min(value[field], 100_000_000);
  // A one-time upgrade of an existing store has started: how many migrations, nothing else (25 Nov 2026).
  if (value.kind === 'backend-migrating' && Number.isSafeInteger(value.pending) && value.pending > 0) record.pending = Math.min(value.pending, 1000);
  for (const stage of bootStages) if (Number.isSafeInteger(value[stage]) && value[stage] >= 0) record[stage] = value[stage];
  if (Array.isArray(value.frames)) record.frames = value.frames.slice(0, 6).filter(frame => frame &&
    ['server.cjs', 'boot.cjs', 'workerBoot.cjs'].includes(frame.file) && Number.isSafeInteger(frame.line) && frame.line > 0 &&
    Number.isSafeInteger(frame.column) && frame.column > 0).map(({file, line, column}) => ({file, line, column}));
  return record;
}
function crashRecord(error, origin) {
  const frames = [];
  // Only bundle-relative line/column coordinates; never exception text or paths.
  const stack = typeof error?.stack === 'string' ? error.stack.slice(0, 8192).split('\n').slice(1, 8).join('\n') : '';
  for (const match of stack.matchAll(/\b(server|boot|workerBoot)\.cjs:(\d{1,8}):(\d{1,6})/g))
    frames.push({file: match[1] + '.cjs', line: Number(match[2]), column: Number(match[3])});
  return cleanRecord({kind: 'backend-crash', errorName: error?.name, errorCode: error?.code, origin, frames});
}
function monitorBackend(processObject = process) {
  // Monitor only: Node still terminates on a genuinely uncaught failure. Never
  // keep a corrupted backend alive by installing an uncaughtException handler.
  const report = (error, origin) => {
    try { processObject.stderr.write(PREFIX + JSON.stringify(crashRecord(error, origin)) + '\n'); } catch {}
  };
  processObject.on('uncaughtExceptionMonitor', report);
  return () => processObject.removeListener('uncaughtExceptionMonitor', report);
}
/** `observe` sees each allowlisted record parsed from the backend's stderr (already cleaned), so the launcher can react
 * to start-up states such as a one-time upgrade without reading raw output. */
function createDiagnostics(profile, observe) {
  const directory = path.join(profile, 'diagnostics');
  const file = path.join(directory, 'backend.jsonl'), previous = file + '.previous';
  function regular(target) {
    try { const stat = fs.lstatSync(target); return stat.isFile() && !stat.isSymbolicLink(); }
    catch (error) { return error.code === 'ENOENT'; }
  }
  function record(value) {
    const safe = cleanRecord(value);
    if (!safe) return false;
    try {
      fs.mkdirSync(directory, {recursive: true, mode: 0o700});
      const stat = fs.lstatSync(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== directory || !regular(file) || !regular(previous)) return false;
      const line = JSON.stringify({at: new Date().toISOString(), ...safe}) + '\n';
      const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
      if (size + Buffer.byteLength(line) > MAX_FILE_BYTES) fs.renameSync(file, previous);
      const descriptor = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW || 0), 0o600);
      try { fs.writeSync(descriptor, line); } finally { fs.closeSync(descriptor); }
      return true;
    } catch { return false; } // Logging/disk failure must not crash the launcher.
  }
  let line = '', oversized = false;
  function consume(chunk) {
    const text = String(chunk);
    for (let start = 0; start < text.length;) {
      const newline = text.indexOf('\n', start), end = newline < 0 ? text.length : newline;
      if (!oversized) {
        if (Buffer.byteLength(line) + Buffer.byteLength(text.slice(start, end)) > MAX_LINE_BYTES) { line = ''; oversized = true; }
        else line += text.slice(start, end);
      }
      if (newline < 0) return;
      if (!oversized && line.startsWith(PREFIX)) { try { const safe = cleanRecord(JSON.parse(line.slice(PREFIX.length))); if (safe) { record(safe); observe?.(safe); } } catch {} }
      line = ''; oversized = false; start = newline + 1;
    }
  }
  return {record, consume};
}
module.exports = {PREFIX, MAX_FILE_BYTES, crashRecord, monitorBackend, createDiagnostics};
