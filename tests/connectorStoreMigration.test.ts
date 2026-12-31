import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';

process.env.GODS_EYE_VAULT_KEY ||= 'connector-store-migration-test-key';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-connector-migration-'));
const databasePath = path.join(directory, 'connectors.sqlite');
const approvalId = 'approval_00000000-0000-0000-0000-000000000123';
// Store construction applies real-time expiry before test-controlled timestamps.
// Anchor this migration fixture to the run instead of a historical date.
const createdMs = Date.now();
const createdAt = new Date(createdMs).toISOString();
const expiresAt = new Date(createdMs + 30 * 60 * 1000).toISOString();

try {
  const initial = new ConnectorStore(databasePath);
  initial.createApproval({
    id: approvalId,
    connectorId: 'fake',
    operationId: 'fake.send',
    kind: 'write',
    principal: { kind: 'operator' },
    input: { body: 'encrypted migration fixture' },
    preview: { action: 'send', body: 'encrypted migration fixture' },
    previewDigest: 'preview-hash',
    bindingHash: 'binding-hash',
    principalHash: 'principal-hash',
    requestKeyHash: 'request-hash',
    inputHash: 'input-hash',
    summary: 'Send fixture message',
    createdAt,
    expiresAt,
  });
  initial.close();

  // Recreate the already-shipped branch schema, before failed_before_send existed.
  const legacy = new Database(databasePath);
  const schema = (legacy.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'connector_approvals'")
    .get() as { sql: string }).sql;
  const oldSchema = schema.replace(", 'failed_before_send'", '').replace(/\s*failure_code TEXT,/, '');
  assert.notEqual(oldSchema, schema);
  const columns = (legacy.pragma('table_info(connector_approvals)') as Array<{ name: string }>)
    .map((item) => item.name).filter((name) => name !== 'failure_code').join(', ');
  legacy.transaction(() => {
    legacy.exec('ALTER TABLE connector_approvals RENAME TO connector_approvals_old');
    legacy.exec(oldSchema);
    legacy.exec(`INSERT INTO connector_approvals (${columns}) SELECT ${columns} FROM connector_approvals_old`);
    legacy.exec('DROP TABLE connector_approvals_old');
  }).immediate();
  const processStartMs = Date.now() - Math.floor(process.uptime() * 1000);
  legacy.prepare('INSERT INTO connector_runtime_lock (singleton, owner_pid, owner_start_ms, owner_token) VALUES (1, ?, ?, ?)')
    .run(process.pid, processStartMs, 'live-fixture-owner');
  legacy.close();

  assert.throws(() => new ConnectorStore(databasePath), /already open/,
    'a competing opener must fail before it can migrate a live store');
  const inspect = new Database(databasePath);
  const blockedSchema = (inspect.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'connector_approvals'")
    .get() as { sql: string }).sql;
  assert.equal(blockedSchema.includes("'failed_before_send'"), false, 'failed lock acquisition did not rewrite the schema');
  inspect.prepare('DELETE FROM connector_runtime_lock WHERE singleton = 1').run();
  inspect.close();

  const migrated = new ConnectorStore(databasePath);
  const existing = migrated.getApproval(approvalId);
  assert.equal(existing?.status, 'pending');
  assert.deepEqual(existing?.input, { body: 'encrypted migration fixture' });
  const replay = migrated.createApproval({
    id: 'approval_00000000-0000-0000-0000-000000000456',
    connectorId: 'fake', operationId: 'fake.send', kind: 'write', principal: { kind: 'operator' },
    input: { body: 'encrypted migration fixture' }, preview: { action: 'send' },
    previewDigest: 'preview-hash', bindingHash: 'binding-hash', principalHash: 'principal-hash',
    requestKeyHash: 'request-hash', inputHash: 'input-hash', summary: 'Same request', createdAt, expiresAt,
  });
  assert.ok('created' in replay);
  assert.equal(replay.created, false, 'the old idempotency key survives table migration');
  assert.equal(migrated.claimApproval(approvalId, existing?.input, 'preview-hash', 'binding-hash', createdAt).status, 'claimed');
  assert.equal(migrated.markFailedBeforeSend(approvalId, 'provider_error', createdAt), true);
  assert.equal(migrated.getApproval(approvalId)?.failureCode, 'provider_error');
  migrated.close();
  const restarted = new ConnectorStore(databasePath);
  assert.equal(restarted.getApproval(approvalId)?.status, 'failed_before_send');
  restarted.close();
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}

console.log('Connector approval status migration preserves encrypted records and idempotency.');
