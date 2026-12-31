import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

// nov24y (25 Nov 2026): migration 65 (one covering index) took 48 s on the operator's 7.9 GB store, longer than the desktop
// launcher's 30 s start-up wait, so the app reported a failed start while the upgrade was still running. Upgrading an
// existing store now announces itself on stderr as a structured diagnostic (counts only) before the work starts; the
// launcher waits for it. A brand-new store and an up-to-date store say nothing.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-upgrade-notice-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const [{ IntelRuntimeStore }, { runIntelRuntimeMigrations, INTEL_RUNTIME_SCHEMA_VERSION }] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'), import('../src/platform/memory/server/intelRuntimeMigrations')]);
const notices: string[] = [];
const original = console.error;
console.error = (...args: unknown[]) => { const line = args.map(String).join(' '); if (line.startsWith('[GodsEyeDiagnostic]')) notices.push(line); else original(...args); };
try {
  const file = path.join(root, 'store.sqlite');
  new IntelRuntimeStore(file).close();
  assert.deepEqual(notices, [], 'creating a new store is not an upgrade');
  const db = new Database(file);
  assert.deepEqual(runIntelRuntimeMigrations(db, file).applied, [], 'up to date');
  assert.deepEqual(notices, [], 'an up-to-date store says nothing');
  // The newest migration is pending again (it is additive and idempotent: CREATE ... IF NOT EXISTS).
  db.prepare('DELETE FROM intel_schema_migrations WHERE version=?').run(INTEL_RUNTIME_SCHEMA_VERSION);
  assert.deepEqual(runIntelRuntimeMigrations(db, file).applied, [INTEL_RUNTIME_SCHEMA_VERSION]);
  assert.equal(notices.length, 1, 'one notice before the upgrade');
  assert.deepEqual(JSON.parse(notices[0].slice('[GodsEyeDiagnostic]'.length)), { kind: 'backend-migrating', pending: 1 }, 'counts only: no paths, names or SQL');
  db.close();
} finally {
  console.error = original;
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('Store upgrades announce themselves before migrating (counts only); new and up-to-date stores stay quiet.');
