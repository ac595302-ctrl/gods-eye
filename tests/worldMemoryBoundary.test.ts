import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string) => fs.readFileSync(path.join(repoRoot, file), 'utf8');

const newsStore = read('src/store/useNewsStore.ts');
for (const forbidden of [
  'worldMemoryIngestBridge',
  'queueWorldMemoryIngest',
  'ingestIntelligencePackets',
  'articleToIntelligencePacket',
  'projectArticleToWorldMemory',
  'scheduleNewsGraphIngest',
]) {
  assert.equal(newsStore.includes(forbidden), false, `news cache must not contain ${forbidden}`);
}
assert.match(newsStore, /bounded client cache and presentation projection/);

const entityStore = read('src/store/useEntityStore.ts');
assert.equal(entityStore.includes("reviewStatus: 'verified'"), false, 'entity writes must not auto-verify');
assert.equal(entityStore.includes("status: draft.confidence && draft.confidence < 0.7 ? 'draft' : 'verified'"), false);
assert.match(entityStore, /planEntityDraftCommit/);
assert.match(entityStore, /commitWorldMemoryPromotionBatch/);
assert.match(entityStore, /const retainedDrafts = \[\.\.\.plan\.stagedConnections, \.\.\.serverStaged\]/);
assert.match(entityStore, /Transactional Entity staging commit failed; drafts were retained/);
assert.doesNotMatch(entityStore, /plan\.entityUpserts\.forEach\(\(\{ entity, action \}\) => queueEntityMemory/);
assert.doesNotMatch(entityStore, /plan\.connectionUpserts\.forEach\(\(connection\) => queueConnectionMemory/);

console.log('World Memory boundary contract tests passed.');
