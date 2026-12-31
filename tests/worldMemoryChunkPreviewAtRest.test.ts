import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// F-085: chunk text was encrypted at rest but its first 240 characters were also written
// to a plaintext preview column, and literal passage search only ever read that preview.
// Encrypted chunks now keep no plaintext preview; previews and passage/provenance text
// matches are derived in process from the whole decrypted chunk, on the writer and on
// the read worker. Existing previews are cleared only where the current key reads them.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-chunk-preview-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: path.join(root, 'data'), GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_ENV_DIR: path.join(root, 'env'), GODS_EYE_WORLD_MEMORY_KEY: 'chunk-preview-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { WorldMemoryReadService } = await import('../src/platform/memory/server/worldMemoryReadService');
const { memoryProvenanceSql } = await import('../src/platform/memory/server/memoryProvenanceSql');
const dbPath = path.join(root, 'memory.sqlite');
const opening = 'Harbor authority minutes record the private lease negotiation with the shipping firm.';
const body = opening + ' ' + 'Routine berth scheduling notes follow. '.repeat(12) + 'The counterparty is registered in Zanzibar.';

let memory = new IntelRuntimeStore(dbPath) as any;
try {
  const source = memory.ingestWorldMemoryPacket({ id: 'wm_preview_fixture', title: 'Harbor minutes', sourceApp: 'files', sourceKind: 'note', scopeKey: 'fixture', text: body, tags: [] });
  const row = memory.db.prepare('SELECT * FROM intel_world_memory_chunks WHERE source_id=?').get(source.source.id);
  assert.ok(row.content_ciphertext, 'the fixture store encrypts chunk text');
  assert.equal(row.preview, '', 'an encrypted chunk keeps no plaintext preview');
  const plaintextColumns = Object.entries(row).filter(([key, value]) => key !== 'title' && typeof value === 'string' && value.includes('lease negotiation'));
  assert.deepEqual(plaintextColumns, [], 'no chunk column other than its title holds the passage in plaintext');
  assert.match(memory.worldChunkFromRow(row).preview, /^Harbor authority minutes/, 'the preview is derived from the decrypted text');

  const graphHits = (query: string) => memory.getWorldMemoryGraph({ query, limit: 200, includeInfrastructure: true }).nodes.map((item: any) => item.sourceId);
  assert.ok(graphHits('zanzibar').includes(source.source.id), 'passage search reads the whole chunk, past the old 240-character preview');
  assert.ok(graphHits('lease negotiation').includes(source.source.id));
  const provenance = (filter: object) => { const params: unknown[] = []; const clause = memoryProvenanceSql(filter as any, 's', params); return memory.db.prepare(`SELECT s.id FROM intel_world_memory_sources s WHERE ${clause}`).all(...params).map((item: any) => item.id); };
  assert.deepEqual(provenance({ containsAll: ['Zanzibar'] }), [source.source.id], 'evidence text filters read the whole encrypted chunk');
  assert.deepEqual(provenance({ containsAll: ['Zanzibar'], excludes: ['berth'] }), [], 'and exclusions see it too');

  const reader = new WorldMemoryReadService(memory);
  try {
    const sources = await reader.worldView('sources', { provenance: { containsAll: ['Zanzibar'] } });
    assert.deepEqual(sources.records.map((item: any) => item.sourceId), [source.source.id], 'the read worker decrypts with the writer key');
  } finally { reader.close(); }

  // A profile written before F-085: one plaintext preview the key reads, one it cannot.
  memory.db.prepare("UPDATE intel_world_memory_chunks SET preview=? WHERE id=?").run(opening, row.id);
  const foreignKey = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', foreignKey, iv);
  const foreign = Buffer.concat([cipher.update('Encrypted under an earlier key.', 'utf8'), cipher.final()]);
  memory.db.prepare(`INSERT INTO intel_world_memory_chunks (id, source_id, chunk_index, title, content_hash, token_count, preview, content_text, content_ciphertext, content_iv, content_tag, embedding_method, embedding_dimensions, embedding_json, vector_rowid, metadata_json, created_at)
    VALUES ('wm_chunk_foreign', ?, 1, NULL, 'h', 5, 'Encrypted under an earlier key.', NULL, ?, ?, ?, 'none', 0, '[]', NULL, '{}', ?)`)
    .run(source.source.id, foreign.toString('base64'), iv.toString('base64'), cipher.getAuthTag().toString('base64'), new Date().toISOString());
  memory.close();

  memory = new IntelRuntimeStore(dbPath) as any;
  assert.deepEqual(memory.lastPreviewRetirement, { cleared: 1, undecryptable: 1 });
  assert.equal(memory.db.prepare('SELECT preview FROM intel_world_memory_chunks WHERE id=?').get(row.id).preview, '', 'a readable legacy preview is cleared');
  assert.equal(memory.db.prepare("SELECT preview FROM intel_world_memory_chunks WHERE id='wm_chunk_foreign'").get().preview, 'Encrypted under an earlier key.', 'an unreadable row keeps its only legible text');
  assert.ok(graphHits('zanzibar').includes(source.source.id), 'search is unchanged after the migration');
  const fileBytes = fs.readFileSync(dbPath);
  assert.equal(fileBytes.includes(Buffer.from('lease negotiation')), false, 'the cleared preview is not left in the database file');
  memory.close();

  memory = new IntelRuntimeStore(dbPath) as any;
  assert.deepEqual(memory.lastPreviewRetirement, { cleared: 0, undecryptable: 1 }, 'reopening is idempotent');
  const previewScan=(memory as any).db.prepare("EXPLAIN QUERY PLAN SELECT id FROM intel_world_memory_chunks WHERE content_ciphertext IS NOT NULL AND preview <> '' LIMIT 1").all().map((row:any)=>row.detail).join(' ');
  assert.match(previewScan,/idx_world_memory_chunks_plaintext_preview/,'the check at every start reads a partial index rather than every chunk');
  console.log('Encrypted chunks keep no plaintext preview; previews and literal text matches are derived from the decrypted chunk.');
} finally {
  memory.close(); fs.rmSync(root, { recursive: true, force: true });
}
