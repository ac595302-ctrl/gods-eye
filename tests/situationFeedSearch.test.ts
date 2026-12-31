import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CanonicalFeedReference } from '../src/platform/memory/server/canonicalFeedReferences';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'situation-feed-search-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory'), GODS_EYE_WORLD_MEMORY_KEY: 'disposable-situation-feed' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { FeedResearchSourceIndex } = await import('../src/features/ask-ai/server/research/feedSources');
const { searchCanonicalFeedReferences } = await import('../src/platform/memory/server/canonicalFeedReferences');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
const index = new FeedResearchSourceIndex(path.join(root, 'feed.sqlite'), () => store);
const db = (store as unknown as { db: import('better-sqlite3').Database }).db;
const date = '2026-01-01T00:00:00.000Z';
const observe = (key: string, title: string, summary = '') => {
  const row = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'fixture', externalId: key,
    url: 'https://example.org/' + key, title, summary, publisher: 'Synthetic Journal', publishedAt: date, observedAt: date });
  store.reviewCanonicalNewsProjection(row.projection.id, { decision: 'approve', reason: 'Synthetic fixture' });
  store.promoteCanonicalNewsProjection(row.projection.id);
  return row;
};
const ids = (refs: CanonicalFeedReference[]) => refs.flatMap(r => r.status === 'available' ? [r.articleId] : []);
const signal = new AbortController().signal;
const mapSearch = (query: string) => index.search(query, 32, true, false, signal, 'sparse');
try {
  const port = observe('port', 'Havana opens the harbour corridor');
  assert.deepEqual(ids(searchCanonicalFeedReferences(db, { query: 'corridor', limit: 32, plan: 'sparse' })), [port.article.id]);
  const ferry = observe('ferry', 'New ferries scheduled', 'The corridor carries supplies.');
  const retired = observe('retired', 'Road corridor update');
  const changed = observe('revision', 'Cuban corridor maintenance');
  const moved = observe('revision', 'Revised bridge timetable');
  assert.equal(changed.article.id, moved.article.id);
  assert.notEqual(changed.revision.id, moved.revision.id);
  const removed = observe('removed', 'Rail corridor in service');
  const hidden = observe('private', 'Corridor water levels');
  assert.deepEqual(await mapSearch('place:Havana'), [], 'text alone cannot qualify an indexed geographic selection');
  const { recomputeCanonicalNewsRevisionPlaces } = await import('../src/platform/memory/server/articlePlaceMaintenance');
  await recomputeCanonicalNewsRevisionPlaces(store, { dryRun: false, limit: 20 });
  assert.deepEqual((await mapSearch('place:Havana')).map(row => row.canonicalArticleId), [port.article.id]);
  store.reviewCanonicalNewsProjection(retired.projection.id, { decision: 'revoke', reason: 'Withdrawn for test' });
  const object = store.readerAnalysisSources({ revisionId: removed.revision.id })[0].articleObjectId;
  store.deleteWorldMemoryObject(object, { reason: 'Deleted for test' });
  db.prepare(`UPDATE intel_world_memory_sources SET sensitivity='private' WHERE id=(
    SELECT world_memory_source_id FROM intel_news_memory_projections WHERE id=?)`).run(hidden.projection.id);

  // More recent than every sparse hit, with one date for the whole page and
  // IDs inserted backwards. The first dense page must still break ties by ID.
  db.transaction(() => {
    const article = db.prepare(`INSERT INTO intel_news_articles
      (id,identity_key,normalized_url,publisher,current_revision_id,first_observed_at,last_observed_at,created_at,updated_at)
      VALUES (?,?,?,'Synthetic Wire',?,?,?,?,?)`);
    const revision = db.prepare(`INSERT INTO intel_news_article_revisions
      (id,article_id,revision_number,title,publisher,published_at,content_hash,created_at)
      VALUES(?,?,1,'Local briefing','Synthetic Wire',?,'synthetic',?)`);
    const recent = '2026-02-01T00:00:00.000Z';
    for (let n = 620; n > 0; n--) {
      const key = n.toString(16).padStart(24, '0'), url = 'https://example.org/dense/' + key;
      article.run('news_article_' + key, 'url:' + url, url, 'news_revision_' + key, recent, recent, recent, recent);
      revision.run('news_revision_' + key, 'news_article_' + key, recent, recent);
    }
  })();

  const explain = (query: string) => {
    const prepare = db.prepare.bind(db);
    const statements: string[] = [];
    db.prepare = ((sql: string) => { statements.push(sql); return prepare(sql); }) as typeof db.prepare;
    try {
      const refs = searchCanonicalFeedReferences(db, { query, limit: 32, plan: 'sparse' });
      const plans = statements.filter(sql => /\bLIKE\b/i.test(sql)).map(sql =>
        (prepare('EXPLAIN QUERY PLAN ' + sql).all(...Array((sql.match(/\?/g) || []).length).fill(null)) as
          { detail: string }[]).map(step => step.detail));
      return { refs, plans };
    } finally { db.prepare = prepare; }
  };
  const dense = explain('briefing');
  assert.deepEqual(ids(dense.refs), Array.from({ length: 32 }, (_, i) => 'news_article_' + (i + 1).toString(16).padStart(24, '0')));
  const sparse = explain('CORRIDOR');
  const live = [port.article.id, ferry.article.id].sort();
  assert.deepEqual(ids(sparse.refs), live);
  for (const query of ['corridor', 'corridor journal', 'Revised bridge', 'briefing', 'unmatched', 'place:Havana', 'place-exact:Cuba']) {
    const original = searchCanonicalFeedReferences(db, { query, limit: 32 });
    assert.deepEqual(explain(query).refs, original, query);
  }
  assert.deepEqual((await mapSearch('corridor')).map(row => row.canonicalArticleId), live);
  index.register(['cache-a', 'cache-b'].map(id => ({ id, title: 'Cached corridor update',
    link: 'https://example.org/port', source: 'Fixture', pubDate: date })));
  const found = await mapSearch('corridor');
  assert.deepEqual(found.map(row => row.canonicalArticleId).sort(), live, 'aliases collapse into one current publication');
  store.reviewCanonicalNewsProjection(port.projection.id, { decision: 'revoke', reason: 'Withdraw between reads' });
  assert.deepEqual((await mapSearch('corridor')).map(row => row.canonicalArticleId), [ferry.article.id]);
  assert.deepEqual(await mapSearch('place:Havana'), [], 'withdrawal invalidates the place lookup as well');
  assert.equal(dense.plans.length, 1, 'a full recent page skips older revisions');
  assert.equal(sparse.plans.length, 2, 'a sparse page searches beyond the recent window');
  assert.match(sparse.plans[1][0], /^SCAN r\b/, 'older text is filtered sequentially before seeking the matching article');
  assert.match(sparse.plans[1][1], /SEARCH a USING INDEX .*\(id=\?\)/);
  // Multiple retained editions per recent article favor the current-only
  // plan again. None of the superseded headlines can supply a current hit.
  db.transaction(() => {
    for (const n of [2, 3]) {
      db.prepare(`INSERT INTO intel_news_article_revisions
        (id,article_id,revision_number,title,publisher,published_at,content_hash,created_at)
        SELECT id || ?, article_id, ?, 'Corridor retired', publisher, published_at, ?, created_at
        FROM intel_news_article_revisions WHERE publisher='Synthetic Wire' AND revision_number=1`)
        .run('-old-' + n, n, 'old-' + n);
    }
    db.prepare("UPDATE intel_news_articles SET revision_count=3 WHERE publisher='Synthetic Wire'").run();
  })();
  const history = explain('corridor');
  assert.equal(history.plans.length, 1);
  assert.deepEqual(ids(history.refs), [ferry.article.id]);
  assert.deepEqual(history.refs, searchCanonicalFeedReferences(db, { query: 'corridor', limit: 32 }));
} finally {
  index.close();
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
}
