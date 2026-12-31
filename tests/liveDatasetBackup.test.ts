import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Live datasets survive a backup and a restore into a separate profile (F-407 scenario 7). SYNTHETIC port files in a
// temporary workspace. The backup is the same row-group snapshot the Drive backup writes; the restored copy is read by
// a separate process that has only the restored file and the vault key the backup carries, as a restored profile would.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-backup-'));
const restoredDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-dataset-restored-'));
process.on('exit', () => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(restoredDir, { recursive: true, force: true }); });
const VAULT_KEY = 'isolated-dataset-backup-test-key';
process.env.GODS_EYE_DATA_DIR = dir;
process.env.GODS_EYE_WORKSPACE_DB = path.join(dir, 'workspace.sqlite');
process.env.GODS_EYE_VAULT_KEY = VAULT_KEY;

const { liveDatasets } = await import('../src/platform/datasets/server/datasetStore');
const { LiveDatasetIngest } = await import('../src/platform/datasets/server/datasetIngest');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');
const { repositoryKeys } = await import('../src/platform/memory/server/backup/repository');
const { createSnapshot, restoreSnapshot } = await import('../src/platform/memory/server/backup/storeSnapshot');

const csv = (rows: string[]) => Buffer.from(rows.join('\n') + '\n', 'utf8');
const header = 'Port code,Date,Calls';
const v1 = csv([header, 'NLRTM,2026-12-01,41', 'NLRTM,2026-12-02,39', 'SGSIN,2026-12-01,88']);
const v2 = csv([header, 'NLRTM,2026-12-01,41', 'NLRTM,2026-12-02,27', 'SGSIN,2026-12-01,88', 'SGSIN,2026-12-02,90']);

const store = liveDatasets();
const ingest = new LiveDatasetIngest(store);
const staged = await ingest.stage(v1, 'ports.csv', 'text/csv');
const preview = await ingest.preview({ original: staged.sha256 });
const columns = preview.columns.map(column => ({ ...column, confirmed: true }));
const created = await ingest.create({ name: 'Port calls (synthetic backup)', original: staged.sha256, read: preview.read, transaction: 'snapshot', columns, key: ['c1', 'c2'], source: { kind: 'upload' }, checks: [], sensitivity: 'private' }).work;
const id = created.dataset.id;
const s2 = await ingest.stage(v2, 'ports.csv', 'text/csv');
const r2 = await ingest.revise(id, s2.sha256, { actor: 'source', observedAt: '2026-12-07T10:00:00.000Z', background: false });
assert.equal(r2.revision?.status, 'accepted');
const binding = store.bind(id, { consumer: { feature: 'report-studio', id: 'report-backup-1', label: 'Weekly port brief (synthetic)' }, mode: 'pinned', pinnedRevision: 1, columns: ['c3'] });
getWorkspaceDb().pragma('wal_checkpoint(TRUNCATE)');

// The Drive backup leaves these credential tables on this computer; the dataset must not depend on them.
const keys = repositoryKeys('ABCDE-FGHJK-LMNPQ', Buffer.alloc(16, 3));
const packs = new Map<string, Buffer>();
const snapshot = await createSnapshot({
  file: process.env.GODS_EYE_WORKSPACE_DB!, keys, packBytes: 200_000,
  withoutCredentials: ['workspace_api_tokens', 'workspace_vault_secrets', 'workspace_webhooks', 'workspace_auth_sessions'],
  writePack: async bytes => { const name = `pack-${packs.size}`; packs.set(name, bytes); return name; },
});
const tables = new Set(snapshot.snapshot.tables.map(table => table.plan.name));
for (const table of ['live_datasets', 'live_dataset_revisions', 'live_dataset_rows', 'live_dataset_bindings', 'live_dataset_originals', 'live_dataset_events']) assert.ok(tables.has(table), `${table} is in the backup`);
assert.ok(![...packs.values()].some(bytes => bytes.includes('NLRTM') || bytes.includes('Port calls')), 'nothing readable leaves in the backup');

const restoredFile = path.join(restoredDir, 'workspace.sqlite');
await restoreSnapshot({ snapshot: snapshot.snapshot, keys, target: restoredFile, readPack: async name => packs.get(name)! });

// A separate process opens only the restored copy.
const reader = `
const { liveDatasets } = await import('./src/platform/datasets/server/datasetStore.ts');
const store = liveDatasets();
const out = {};
try {
  out.list = store.list().map(item => ({ id: item.id, name: item.name, accepted: item.acceptedRevision }));
  const id = out.list[0]?.id;
  const dataset = store.get(id);
  const rows = revision => store.rowsPage(id, revision, 0, 100).rows.map(row => row.key.replace('\\u001f', ' ') + ' ' + row.values.c3).sort();
  const original = await store.original(store.revision(id, 2).sha256);
  out.dataset = { sensitivity: dataset.grants.sensitivity, agentsMayRead: dataset.grants.agentsMayRead, columns: dataset.columns.map(column => column.name), revisions: store.revisions(id).map(r => r.revision + ':' + r.status) };
  out.rows = { 1: rows(1), 2: rows(2) };
  out.bindings = store.bindings(id).map(b => b.consumer.label + ' ' + b.mode + ' ' + (b.pinnedRevision ?? ''));
  out.original = original.bytes.toString('utf8');
} catch (error) { out.error = String(error && error.message || error); }
process.stdout.write(JSON.stringify(out));
`;
const read = (vaultKey: string) => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', reader], {
    cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, GODS_EYE_DATA_DIR: restoredDir, GODS_EYE_WORKSPACE_DB: restoredFile, GODS_EYE_VAULT_KEY: vaultKey },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim().split('\n').pop()!);
};

const restored = read(VAULT_KEY);
assert.equal(restored.error, undefined, restored.error);
assert.deepEqual(restored.list, [{ id, name: 'Port calls (synthetic backup)', accepted: 2 }]);
assert.equal(restored.dataset.sensitivity, 'private', 'the grant comes back with the dataset');
assert.equal(restored.dataset.agentsMayRead, created.dataset.grants.agentsMayRead);
assert.deepEqual(restored.dataset.columns, ['Port code', 'Date', 'Calls']);
assert.deepEqual(restored.dataset.revisions, ['2:accepted', '1:accepted']);
assert.deepEqual(restored.rows[1], ['NLRTM 2026-12-01 41', 'NLRTM 2026-12-02 39', 'SGSIN 2026-12-01 88'], 'version 1 reads as it was');
assert.deepEqual(restored.rows[2], ['NLRTM 2026-12-01 41', 'NLRTM 2026-12-02 27', 'SGSIN 2026-12-01 88', 'SGSIN 2026-12-02 90'], 'version 2 reads as it was');
assert.deepEqual(restored.bindings, [`${binding.consumer.label} pinned 1`], 'the pinned use comes back');
assert.equal(restored.original, v2.toString('utf8'), 'the original file comes back byte for byte');

// Without the vault key the backup carries, the rows stay sealed: the restore fails closed, it does not read garbage.
const wrongKey = read('another-key');
assert.ok(wrongKey.error, 'rows are not readable with another key');
assert.doesNotMatch(JSON.stringify(wrongKey.rows ?? ''), /NLRTM 2026/);

getWorkspaceDb().close();
console.log('live dataset backup: tables in the snapshot, sealed packs, restore in a separate process, revisions, rows by version, grant, pinned binding, original bytes, wrong key fails closed');
