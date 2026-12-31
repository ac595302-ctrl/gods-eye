import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDebouncedQuotaSafeStorage, createQuotaSafeStorage } from '../src/store/safeStorage';
import { useNewsStore, type ArticleSummary, type ParsedArticle } from '../src/store/useNewsStore';

function source(relativePath: string) {
  return fs.readFileSync(path.resolve(relativePath), 'utf8');
}

class InstrumentedStorage implements Storage {
  readonly values = new Map<string, string>();
  setCalls = 0;
  removeCalls = 0;
  failWrites = false;

  get length() {
    return this.values.size;
  }

  clear() {
    this.values.clear();
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  key(index: number) {
    return Array.from(this.values.keys())[index] ?? null;
  }

  removeItem(key: string) {
    this.removeCalls += 1;
    this.values.delete(key);
  }

  setItem(key: string, value: string) {
    this.setCalls += 1;
    if (this.failWrites) throw new DOMException('quota full', 'QuotaExceededError');
    this.values.set(key, value);
  }
}

function installStorage(storage: Storage) {
  const listeners = new Map<string, Array<() => void>>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: storage,
      addEventListener: (name: string, listener: () => void) => {
        listeners.set(name, [...(listeners.get(name) || []), listener]);
      },
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      visibilityState: 'visible',
      addEventListener: (name: string, listener: () => void) => {
        listeners.set(name, [...(listeners.get(name) || []), listener]);
      },
    },
  });
  return {
    emit(name: string) {
      for (const listener of listeners.get(name) || []) listener();
    },
    uninstall() {
      delete (globalThis as { window?: unknown }).window;
      delete (globalThis as { document?: unknown }).document;
    },
  };
}

const quotaStorage = new InstrumentedStorage();
quotaStorage.values.set('state', JSON.stringify({ state: { entries: ['old'], durable: ['keep'] } }));
const quotaEnvironment = installStorage(quotaStorage);
const compactingStorage = createQuotaSafeStorage((value) => {
  const snapshot = value as { state: { entries: unknown[]; durable: unknown[] } };
  return { ...snapshot, state: { ...snapshot.state, entries: [] } };
});

const compactedRead = compactingStorage.getItem('state');
assert.deepEqual(JSON.parse(compactedRead || '{}').state.entries, []);
assert.equal(quotaStorage.setCalls, 0, 'hydration reads must not write compacted state back');
assert.equal(quotaStorage.removeCalls, 0, 'hydration reads must not remove durable state');

const lastGoodSnapshot = quotaStorage.getItem('state');
quotaStorage.failWrites = true;
const originalWarn = console.warn;
console.warn = () => undefined;
try {
  compactingStorage.setItem('state', JSON.stringify({ state: { entries: ['new'], durable: ['new'] } }));
} finally {
  console.warn = originalWarn;
}
assert.equal(quotaStorage.getItem('state'), lastGoodSnapshot, 'quota failure must retain the last good snapshot');
assert.equal(quotaStorage.removeCalls, 0, 'quota recovery must never delete the last good snapshot');
quotaEnvironment.uninstall();

const debounceStorage = new InstrumentedStorage();
const debounceEnvironment = installStorage(debounceStorage);
const debounced = createDebouncedQuotaSafeStorage(undefined, 20);
debounced.setItem('alpha', 'one');
debounced.setItem('beta', 'two');
assert.equal(debounced.getItem('alpha'), 'one', 'pending values must be visible to immediate reads');
assert.equal(debounced.getItem('beta'), 'two', 'independent keys must retain independent pending values');
assert.equal(debounceStorage.getItem('alpha'), null, 'debounced writes must not flush early');
debounceEnvironment.emit('pagehide');
assert.equal(debounceStorage.getItem('alpha'), 'one', 'pagehide must flush pending writes');
assert.equal(debounceStorage.getItem('beta'), 'two', 'pagehide must flush every pending key');

debounced.setItem('alpha', 'replacement');
assert.equal(debounced.getItem('alpha'), 'replacement');
debounced.removeItem('alpha');
assert.equal(debounced.getItem('alpha'), null, 'remove must hide and cancel a pending replacement');
await new Promise((resolve) => setTimeout(resolve, 35));
assert.equal(debounceStorage.getItem('alpha'), null, 'a cancelled debounce must not resurrect removed data');
debounceEnvironment.uninstall();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-phase0-persistence-'));
process.env.GODS_EYE_WORKSPACE_DB = path.join(tmp, 'workspace.sqlite');
const { getWorkspaceDb, workspaceStore } = await import('../src/platform/workspace/server/workspaceStore');

workspaceStore.createArtifact({
  id: 'artifact_backup_redaction',
  appId: 'phase0-test',
  kind: 'test',
  title: 'Backup redaction fixture',
  payload: {
    apiKey: 'api-secret-value',
    nested: { authorization: 'Bearer private-token', safeLabel: 'retain-me' },
    records: [
      { cookie: 'session-cookie', publicValue: 7 },
      [{ credential: 'deeply-nested-credential' }],
    ],
  },
});
workspaceStore.upsertWebhook({
  id: 'webhook_backup_redaction',
  name: 'Backup webhook fixture',
  url: 'https://user:password@example.test/hook?token=webhook-url-secret',
  headers: {
    Authorization: 'Bearer webhook-secret',
    Cookie: 'tracking-cookie',
    'X-Correlation-Id': 'safe-correlation',
  },
});
workspaceStore.createApiToken({ name: 'must-survive-import' });

const database = getWorkspaceDb();
database.prepare(`
  INSERT INTO workspace_vault_secrets
  (id, owner_id, secret_key, label, secret_group, ciphertext, iv, tag, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`).run('vault_fixture', 'local-owner', 'TEST_SECRET', 'Fixture', 'test', 'ciphertext', 'iv', 'tag', new Date().toISOString(), new Date().toISOString());

const backup = workspaceStore.exportBackup() as {
  omittedTables: string[];
  databasePath?: string;
  tables: Record<string, Array<Record<string, unknown>>>;
};
assert.equal(backup.databasePath, undefined, 'portable backups must not expose an absolute host database path');
assert.ok(backup.omittedTables.includes('workspace_api_tokens'));
assert.ok(backup.omittedTables.includes('workspace_vault_secrets'));
assert.ok(backup.omittedTables.includes('workspace_webhooks'));
assert.equal(Object.hasOwn(backup.tables, 'workspace_api_tokens'), false, 'token hashes must not be exported');
assert.equal(Object.hasOwn(backup.tables, 'workspace_vault_secrets'), false, 'encrypted vault material must not be exported');
assert.equal(Object.hasOwn(backup.tables, 'workspace_webhooks'), false, 'credential-bearing webhook endpoints must not be exported');

const artifactRow = backup.tables.workspace_artifacts.find((row) => row.id === 'artifact_backup_redaction');
assert.ok(artifactRow);
const artifactPayload = JSON.parse(String(artifactRow.payload_json));
assert.equal(artifactPayload.apiKey, '[redacted]');
assert.equal(artifactPayload.nested.authorization, '[redacted]');
assert.equal(artifactPayload.nested.safeLabel, 'retain-me');
assert.equal(artifactPayload.records[0].cookie, '[redacted]');
assert.equal(artifactPayload.records[0].publicValue, 7);
assert.equal(artifactPayload.records[1][0].credential, '[redacted]');

const serializedBackup = JSON.stringify(backup);
for (const secret of [
  'api-secret-value',
  'private-token',
  'session-cookie',
  'deeply-nested-credential',
  'webhook-secret',
  'tracking-cookie',
  'webhook-url-secret',
  'user:password',
]) {
  assert.equal(serializedBackup.includes(secret), false, `backup leaked secret value: ${secret}`);
}

workspaceStore.importBackup({
  tables: {
    workspace_api_tokens: [],
    workspace_vault_secrets: [],
    workspace_webhooks: [],
  },
}, { replace: true });
assert.equal(database.prepare('SELECT COUNT(*) AS count FROM workspace_api_tokens').get().count, 1,
  'redacted token tables must not be restorable or replaceable');
assert.equal(database.prepare('SELECT COUNT(*) AS count FROM workspace_vault_secrets').get().count, 1,
  'redacted vault tables must not be restorable or replaceable');
assert.equal(database.prepare('SELECT COUNT(*) AS count FROM workspace_webhooks').get().count, 1,
  'credential-bearing webhook tables must not be restorable or replaceable');

workspaceStore.upsertDocument({ id: 'replace_fixture', title: 'Delete on explicit empty replacement', body: 'old' });
assert.equal(workspaceStore.listDocuments().length, 1);
workspaceStore.importBackup({ tables: { workspace_documents: [] } }, { replace: true });
assert.equal(workspaceStore.listDocuments().length, 0,
  'an explicitly supplied empty table must clear existing rows in replace mode');

const emptySummary: ArticleSummary = {
  strategicImpact: [],
  entityRadar: [],
  chronology: [],
  threatMatrix: { riskLevel: 'none', primaryVector: 'none', secondaryRisks: [], mitigation: 'none' },
};
useNewsStore.setState({ articleCache: {} });
for (let index = 0; index < 22; index += 1) {
  const parsed: ParsedArticle = {
    title: `Article ${index}`,
    content: index === 21
      ? `${'<script>tracker()</script>'}${'x'.repeat(70_000)}`
      : `Plain cached article ${index}`,
    htmlContent: '<p onclick="track()">Publisher copy</p><img src="https://tracker.example/pixel" onerror="steal()">',
    excerpt: 'e'.repeat(2_000),
    byline: 'Reporter',
    siteName: 'Example',
    length: 70_000,
  };
  useNewsStore.getState().cacheArticle(`https://example.test/${index}`, parsed, emptySummary);
}
const articleCache = useNewsStore.getState().articleCache;
assert.equal(Object.keys(articleCache).length, 20, 'live article cache must remain bounded');
assert.equal(articleCache['https://example.test/0'], undefined, 'oldest cache entries must be evicted');
assert.equal(articleCache['https://example.test/1'], undefined, 'cache eviction must honor the configured cap');
const latestCached = articleCache['https://example.test/21'].parsed;
assert.ok(latestCached.content.length <= 60_003, 'cached article text must be compacted');
assert.ok(latestCached.excerpt.length <= 1_203, 'cached article excerpts must be compacted');
assert.equal(latestCached.htmlContent.includes('<img'), false, 'cached publisher images must be removed');
assert.equal(latestCached.htmlContent.includes('tracker.example'), false, 'cached remote tracking URLs must be removed');
assert.equal(latestCached.htmlContent.includes('onclick='), false, 'cached event handlers must be removed');
assert.ok(latestCached.htmlContent.includes('&lt;script&gt;tracker()&lt;/script&gt;'),
  'plain text that resembles markup must remain escaped');

const newsPartialize = useNewsStore.persist.getOptions().partialize;
const persistedNews = (newsPartialize
  ? newsPartialize(useNewsStore.getState())
  : useNewsStore.getState()) as { articleCache: Record<string, unknown> };
assert.deepEqual(persistedNews.articleCache, {}, 'article bodies must not be written to durable news storage');

const worldMemoryBridgeSource = source('src/features/unified-memory/runtime/worldMemoryIngestBridge.ts');
// F-002: the bridge no longer sends captures to a paid embedding API; producer
// vectors have no versioned space and are not retained.
assert.doesNotMatch(worldMemoryBridgeSource, /\/api\/ai\/embed|semanticEmbeddingScheduler|SemanticEmbeddingScheduler/,
  'captures are never sent to an embedding API before retention');
assert.match(worldMemoryBridgeSource, /export async function cancelQueuedWorldMemoryIngest\(sourceId: string\)/);
assert.match(worldMemoryBridgeSource, /queue = queue\.filter\(\(packet\) => packet\.id !== sourceId\)/,
  'deleting app data must cancel queued ingestion before deleting the durable source');
// Recovery semantics now use the encrypted transactional delivery journal.
// The real browser suite qualifies crash/reload, token-qualified ACK, bounded
// capacity and legacy migration; retired array-replay helpers are not shipped.
assert.doesNotMatch(worldMemoryBridgeSource, /mergeDeadLetterReplayQueue|reconcileDeadLettersAfterReplay|queue = queue\.slice\(-MAX_QUEUE_ITEMS\)/);
assert.match(worldMemoryBridgeSource, /await deliveryJournal\.stage\(packet,token\)/);
assert.match(worldMemoryBridgeSource, /deliveryJournal\.complete\(packet\.id,ref\.token\)/);
assert.match(worldMemoryBridgeSource, /export async function recoverWorldMemoryDeliveries/);

const gmailReaderSource = source('src/components/modals/GmailReaderModal.tsx');
assert.match(gmailReaderSource, /\['src', 'srcset', 'poster', 'background', 'xlink:href'\]/);
assert.match(gmailReaderSource, /Remote image blocked to prevent email tracking/);
const readerSanitizerSource = source('src/utils/sanitizeHtml.ts');
assert.match(readerSanitizerSource, /Remote image blocked to prevent source tracking/);
assert.match(readerSanitizerSource, /node\.removeAttribute\('src'\)/);

database.close();
fs.rmSync(tmp, { recursive: true, force: true });

console.log('phase0Persistence.test.ts passed');
