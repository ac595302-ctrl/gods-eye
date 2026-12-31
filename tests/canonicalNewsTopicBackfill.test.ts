import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { ARTICLE_TOPIC_VERSION } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import {
  decodeCanonicalNewsRevisionCursor,
  encodeCanonicalNewsRevisionCursor,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsRevisionCursor';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-news-backfill-'));
const priorMemoryDir = process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'news.sqlite'));
const db = (store as any).db;

try {
  const stale = store.ingestCanonicalNewsObservation({
    provider: 'rss',
    producerId: 'unified-news:backfill',
    url: 'https://example.com/backfill/climate',
    title: 'Middle East climate briefing',
    summary: 'Regional climate developments and data privacy rules.',
    content: 'ORIGINAL BODY MUST NOT CHANGE',
    publisher: 'Example Wire',
    topic: 'WORLD',
  });
  const placeholder = store.ingestCanonicalNewsObservation({
    provider: 'rss',
    producerId: 'unified-news:empty',
    url: 'https://example.com/backfill/empty',
    title: 'Empty placeholder',
    summary: 'will be cleared',
    publisher: 'Example Wire',
    topic: 'WORLD',
  });

  db.prepare('UPDATE intel_news_article_revisions SET metadata_json = ? WHERE id = ?').run(
    JSON.stringify({ articleTopics: { schemaVersion: 1, assignments: [], displayConceptUris: [], status: 'unavailable' } }),
    stale.revision.id,
  );
  db.prepare('UPDATE intel_news_article_revisions SET title = ?, summary = ?, metadata_json = ? WHERE id = ?').run(
    '',
    '',
    JSON.stringify({}),
    placeholder.revision.id,
  );

  const beforeContent = db.prepare('SELECT content FROM intel_news_article_revisions WHERE id = ?').get(stale.revision.id).content;
  const beforeMetadata = db.prepare('SELECT metadata_json FROM intel_news_article_revisions WHERE id = ?').get(stale.revision.id).metadata_json;

  const dry = store.recomputeCanonicalNewsRevisionTopics();
  assert.equal(dry.dryRun, true);
  assert.ok(dry.updated >= 1);
  assert.equal(
    db.prepare('SELECT metadata_json FROM intel_news_article_revisions WHERE id = ?').get(stale.revision.id).metadata_json,
    beforeMetadata,
    'dry-run must not write revision metadata',
  );
  assert.equal(db.prepare('SELECT content FROM intel_news_article_revisions WHERE id = ?').get(stale.revision.id).content, beforeContent);

  const written = store.recomputeCanonicalNewsRevisionTopics({ dryRun: false });
  assert.equal(written.dryRun, false);
  assert.ok(written.updated >= 1);
  assert.ok(written.skipped >= 1, 'revisions without title or snippet are skipped');
  const after = db.prepare('SELECT content, metadata_json FROM intel_news_article_revisions WHERE id = ?').get(stale.revision.id);
  assert.equal(after.content, 'ORIGINAL BODY MUST NOT CHANGE');
  const metadata = JSON.parse(after.metadata_json);
  assert.equal(metadata.articleTopics.version, ARTICLE_TOPIC_VERSION);
  assert.ok(Array.isArray(metadata.articleTopics.assignments));
  assert.equal(Object.prototype.hasOwnProperty.call(metadata, 'content'), false);

  const emptyAfter = JSON.parse(db.prepare('SELECT metadata_json FROM intel_news_article_revisions WHERE id = ?').get(placeholder.revision.id).metadata_json);
  assert.equal(emptyAfter.articleTopics, undefined);

  const again = store.recomputeCanonicalNewsRevisionTopics({ dryRun: false });
  assert.equal(again.updated, 0, 'current-version topic results stay idempotent');
  assert.equal(again.complete, true);
  assert.equal(again.hasMore, false);
  assert.equal(again.nextCursor, null);

  const cursorRoundtrip = encodeCanonicalNewsRevisionCursor({ createdAt: '2026-09-01T00:00:00.000Z', id: 'rev-1' });
  assert.deepEqual(decodeCanonicalNewsRevisionCursor(cursorRoundtrip), {
    createdAt: '2026-09-01T00:00:00.000Z',
    id: 'rev-1',
  });
  assert.equal(decodeCanonicalNewsRevisionCursor('not-a-cursor'), null);

  const batchIds: string[] = [];
  for (let index = 0; index < 3; index += 1) {
    const extra = store.ingestCanonicalNewsObservation({
      provider: 'rss',
      producerId: `unified-news:batch-${index}`,
      url: `https://example.com/backfill/batch-${index}`,
      title: `Middle East climate briefing ${index}`,
      summary: 'Regional climate developments and data privacy rules.',
      publisher: 'Example Wire',
      topic: 'WORLD',
    });
    db.prepare('UPDATE intel_news_article_revisions SET metadata_json = ? WHERE id = ?').run(
      JSON.stringify({ articleTopics: { schemaVersion: 1, assignments: [], displayConceptUris: [], status: 'unavailable' } }),
      extra.revision.id,
    );
    batchIds.push(extra.revision.id);
  }

  const firstBatch = store.recomputeCanonicalNewsRevisionTopics({ dryRun: false, limit: 1 });
  assert.equal(firstBatch.scanned, 1);
  assert.equal(firstBatch.hasMore, true);
  assert.equal(firstBatch.complete, false);
  assert.ok(firstBatch.nextCursor);

  const secondBatch = store.recomputeCanonicalNewsRevisionTopics({
    dryRun: false,
    limit: 1,
    cursor: firstBatch.nextCursor || undefined,
  });
  assert.equal(secondBatch.scanned, 1);
  assert.equal(secondBatch.hasMore, true);
  assert.ok(secondBatch.nextCursor);
  assert.notEqual(secondBatch.nextCursor, firstBatch.nextCursor);

  let cursor = secondBatch.nextCursor;
  let last = secondBatch;
  while (cursor) {
    last = store.recomputeCanonicalNewsRevisionTopics({ dryRun: false, limit: 1, cursor });
    cursor = last.nextCursor;
  }
  assert.equal(last.complete, true);
  assert.equal(last.hasMore, false);
  assert.equal(last.nextCursor, null);
  for (const revisionId of batchIds) {
    const topics = JSON.parse(db.prepare('SELECT metadata_json FROM intel_news_article_revisions WHERE id = ?').get(revisionId).metadata_json).articleTopics;
    assert.equal(topics.version, ARTICLE_TOPIC_VERSION);
    assert.equal(topics.assignments.length, 3);
  }
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  if (priorMemoryDir === undefined) delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
  else process.env.GODS_EYE_WORLD_MEMORY_DIR = priorMemoryDir;
}

console.log('Canonical news topic backfill tests passed.');
