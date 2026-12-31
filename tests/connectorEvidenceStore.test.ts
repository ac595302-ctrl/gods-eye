import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { createConnectorEvidenceService, type ConnectorEvidenceItem } from '../src/features/external-apps/server/connectors/connectorEvidenceService';
import { worldMemorySourceBlocksModelUseSql } from '../src/platform/memory/server/worldMemoryReadPolicySql';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-connector-evidence-'));
const dbPath = path.join(root, 'runtime.sqlite');
const previousMemoryDirectory = process.env.GODS_EYE_WORLD_MEMORY_DIR;
const previousMemoryKey = process.env.GODS_EYE_WORLD_MEMORY_KEY;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'world-memory');
process.env.GODS_EYE_WORLD_MEMORY_KEY = 'connector-evidence-disposable-world-memory-key';

const item: ConnectorEvidenceItem = {
  connectorId: 'gmail',
  accountId: 'operator@example.test',
  connectionGeneration: 'fixture-connection-1',
  remoteId: 'fixture-message-1',
  title: 'Private fixture subject',
  text: 'Private fixture body with no requested graph extraction.',
  contentFormat: 'text/plain',
  observedAt: '2026-09-25T12:00:00.000Z',
  sourceRevisionNumber: 1,
};
const operator = { kind: 'operator' as const };
let store = new IntelRuntimeStore(dbPath);

try {
  const makeService = () => createConnectorEvidenceService({
    identityKey: 'connector-evidence-disposable-identity-key',
    worldMemory: store,
    authorizeConnection: ({ accountId, connectionGeneration }) =>
      [item.accountId, 'x-fixture-account', 'reddit-fixture-account'].includes(accountId) && connectionGeneration === item.connectionGeneration,
  });
  let service = makeService();
  const preview = service.preview({ principal: operator, item, retention: '30_days' });
  assert.equal(store.getWorldMemoryStatus().sourceCount, 0, 'preview never writes');
  const first = service.save({ principal: operator, item, retention: '30_days', previewDigest: preview.previewDigest, confirmed: true });
  assert.equal(first.state, 'created');
  assert.equal(store.getWorldMemoryStatus().sourceCount, 1);
  assert.equal(store.getWorldMemoryStatus().objectCount, 0);
  assert.equal(store.getWorldMemoryStatus().relationCount, 0);

  store.close();
  const db = new Database(dbPath, { readonly: true });
  try {
    const source = db.prepare('SELECT title, metadata_json, encryption_state FROM intel_world_memory_sources WHERE id = ?')
      .get(first.sourceId) as { title: string; metadata_json: string; encryption_state: string };
    assert.equal(source.title, 'Saved gmail evidence');
    assert.equal(source.encryption_state, 'encrypted');
    assert.equal(source.metadata_json.includes(item.title), false, 'private title must not enter plaintext metadata');
    assert.equal(source.metadata_json.includes(item.accountId), false, 'private account must not enter plaintext metadata');
    const chunks = db.prepare('SELECT content_text, content_ciphertext FROM intel_world_memory_chunks WHERE source_id = ?')
      .all(first.sourceId) as Array<{ content_text: string | null; content_ciphertext: Buffer | null }>;
    assert.ok(chunks.length > 0, 'saved evidence has encrypted source chunks');
    assert.ok(chunks.every((chunk) => chunk.content_text === null && chunk.content_ciphertext != null));
  } finally {
    db.close();
  }

  store = new IntelRuntimeStore(dbPath);
  service = makeService();
  const replay = service.save({ principal: operator, item, retention: '30_days', previewDigest: preview.previewDigest, confirmed: true });
  assert.equal(replay.state, 'reused', 'restart preserves the semantic receipt');
  assert.equal(replay.receiptId, first.receiptId);
  assert.equal(store.getWorldMemoryStatus().sourceCount, 1);
  const revoked = service.revokeItem({
    principal: operator,
    identity: { connectorId: item.connectorId, accountId: item.accountId,
      connectionGeneration: item.connectionGeneration, remoteId: item.remoteId },
    reason: 'operator_revoked',
  });
  assert.equal(revoked.state, 'revoked');
  assert.equal(store.getWorldMemoryStatus().sourceCount, 0);
  assert.equal(store.getWorldMemoryStatus().deletedSourceCount, 1);
  const delayed = service.save({ principal: operator, item, retention: '30_days', previewDigest: preview.previewDigest, confirmed: true });
  assert.equal(delayed.state, 'revoked', 'a delayed save cannot revive tombstoned evidence');
  assert.equal(store.getWorldMemoryStatus().sourceCount, 0);

  // Owner, 24 Nov 2026: a saved public X post passes the rule that gates cloud model context (Codex), with the research
  // surfaces granted; a saved public Reddit post stays out of model use. Same SQL rule the retrieval readers use.
  const social = (connectorId: 'x' | 'reddit', accountId: string): ConnectorEvidenceItem => ({ ...item, connectorId, accountId, remoteId: `${connectorId}-post-1`,
    title: 'Public post', text: 'A public post saved as evidence.', sensitivity: 'public', sourceUrl: `https://${connectorId === 'x' ? 'x.com/a/status/1' : 'www.reddit.com/r/a/comments/1'}` });
  const saveSocial = (socialItem: ConnectorEvidenceItem) => {
    const socialPreview = service.preview({ principal: operator, item: socialItem, retention: '30_days' });
    assert.equal(socialPreview.policy.automaticModelProcessing, false, 'saving never starts a model run');
    return service.save({ principal: operator, item: socialItem, retention: '30_days', previewDigest: socialPreview.previewDigest, confirmed: true }).sourceId;
  };
  const xSource = saveSocial(social('x', 'x-fixture-account'));
  const redditSource = saveSocial(social('reddit', 'reddit-fixture-account'));
  const reader = new Database(dbPath, { readonly: true });
  const readable = (sourceId: string) => Boolean(reader.prepare(`SELECT 1 FROM intel_world_memory_sources s WHERE s.id = ? AND NOT ${worldMemorySourceBlocksModelUseSql('s', 'cloud')}`).get(sourceId));
  assert.equal(readable(xSource), true, 'Codex can read a saved public X post');
  assert.equal(readable(redditSource), false, 'a saved Reddit post stays out of model use');
  const envelope = JSON.parse((reader.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id = ?').get(xSource) as { metadata_json: string }).metadata_json).policyEnvelope;
  reader.close();
  assert.equal(envelope.exportPolicy, 'prohibited', 'a saved X post is never exported');
  assert.ok(['intel-search', 'stock-desk', 'global-feed'].every((surface) => envelope.allowedApplications.includes(surface)), JSON.stringify(envelope.allowedApplications));
  console.log('connectorEvidenceStore: disposable encrypted ingress, restart, and revocation passed');
} finally {
  store.close();
  if (previousMemoryDirectory === undefined) delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
  else process.env.GODS_EYE_WORLD_MEMORY_DIR = previousMemoryDirectory;
  if (previousMemoryKey === undefined) delete process.env.GODS_EYE_WORLD_MEMORY_KEY;
  else process.env.GODS_EYE_WORLD_MEMORY_KEY = previousMemoryKey;
  fs.rmSync(root, { recursive: true, force: true });
}
