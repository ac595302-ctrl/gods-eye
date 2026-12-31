import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { INTEL_RUNTIME_SCHEMA_VERSION } from '../src/platform/memory/server/intelRuntimeMigrations';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-release-migration-'));
const dbPath = path.join(directory, 'runtime.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');

const initialStore = new IntelRuntimeStore(dbPath);
const canonical = initialStore.ingestCanonicalNewsObservation({
  provider: 'migration-drill',
  producerId: 'migration-drill:provider',
  externalId: 'migration-drill-article',
  url: 'https://example.com/migration-drill?utm_source=test',
  title: 'Migration drill article',
  summary: 'This record must survive backup, replay, and restore.',
  content: 'Immutable migration drill revision body.',
  publisher: 'Migration Drill Desk',
  publishedAt: '2026-07-28T13:00:00.000Z',
  topic: 'release-audit',
  storyKey: 'migration-drill-story',
});
initialStore.close();

try {
  const staged = new Database(dbPath);
  staged.pragma('wal_checkpoint(TRUNCATE)');
  assert.equal(Number((staged.prepare('SELECT MAX(version) AS value FROM intel_schema_migrations').get() as any).value), INTEL_RUNTIME_SCHEMA_VERSION);
  staged.prepare('DELETE FROM intel_schema_migrations WHERE version >= 35').run();
  // Remove the later CREATE-only artifacts as well as their ledger rows:
  // the fixture must actually resemble the old schema, not a current schema
  // pretending its non-idempotent CREATE INDEX migrations never ran.
  staged.exec('DROP TABLE intel_news_memory_projection_events; DROP INDEX idx_news_revision_display; DROP INDEX idx_memory_promotion_batch_target; DROP TABLE intel_reader_analysis_versions;');
  staged.close();

  const backupsBefore = new Set(fs.readdirSync(directory).filter((name) => name.endsWith('.bak')));
  const migratedStore = new IntelRuntimeStore(dbPath);
  migratedStore.close();

  const backupsAfter = fs.readdirSync(directory).filter((name) => name.endsWith('.bak'));
  const newBackups = backupsAfter.filter((name) => !backupsBefore.has(name));
  assert.equal(newBackups.length, 1, 'pending release migrations must create exactly one pre-migration backup');
  const backupPath = path.join(directory, newBackups[0]);
  assert.equal(fs.statSync(backupPath).mode & 0o777, 0o600, 'migration backup must be owner-readable and owner-writable only');

  const migrated = new Database(dbPath, { readonly: true, fileMustExist: true });
  assert.equal(String(migrated.pragma('integrity_check', { simple: true })).toLowerCase(), 'ok');
  assert.equal(Number((migrated.prepare('SELECT MAX(version) AS value FROM intel_schema_migrations').get() as any).value), INTEL_RUNTIME_SCHEMA_VERSION);
  assert.equal(Number((migrated.prepare("SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'table' AND name = 'intel_news_memory_projection_events'").get() as any).value), 1);
  assert.equal(Number((migrated.prepare('SELECT COUNT(*) AS value FROM intel_news_articles WHERE id = ?').get(canonical.article.id) as any).value), 1);
  migrated.close();

  const backup = new Database(backupPath, { readonly: true, fileMustExist: true });
  assert.equal(String(backup.pragma('integrity_check', { simple: true })).toLowerCase(), 'ok');
  assert.equal(Number((backup.prepare('SELECT MAX(version) AS value FROM intel_schema_migrations').get() as any).value), 34);
  assert.equal(Number((backup.prepare("SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'table' AND name = 'intel_news_memory_projection_events'").get() as any).value), 0);
  assert.equal(Number((backup.prepare('SELECT COUNT(*) AS value FROM intel_news_articles WHERE id = ?').get(canonical.article.id) as any).value), 1);
  backup.close();

  const restorePath = path.join(directory, 'restored.sqlite');
  fs.copyFileSync(backupPath, restorePath);
  const restoredStore = new IntelRuntimeStore(restorePath);
  restoredStore.close();
  const restored = new Database(restorePath, { readonly: true, fileMustExist: true });
  assert.equal(String(restored.pragma('integrity_check', { simple: true })).toLowerCase(), 'ok');
  assert.equal(Number((restored.prepare('SELECT MAX(version) AS value FROM intel_schema_migrations').get() as any).value), INTEL_RUNTIME_SCHEMA_VERSION);
  assert.equal(Number((restored.prepare('SELECT COUNT(*) AS value FROM intel_news_articles WHERE id = ?').get(canonical.article.id) as any).value), 1);
  restored.close();

  const corruptPath = path.join(directory, 'corrupt-checksum.sqlite');
  fs.copyFileSync(dbPath, corruptPath);
  const corrupt = new Database(corruptPath);
  corrupt.prepare("UPDATE intel_schema_migrations SET checksum = 'corrupt' WHERE version = ?").run(INTEL_RUNTIME_SCHEMA_VERSION);
  corrupt.close();
  assert.throws(() => new IntelRuntimeStore(corruptPath), /checksum mismatch/i,
    'migration checksum corruption must fail closed before runtime use');
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Unified Intelligence migration drill passed.');
