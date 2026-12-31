import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { automaticallyProjectUnifiedNewsArticles } from '../src/features/global-feed/server/canonical/canonicalNewsBridge';
import { findAnchoredEntity } from '../src/platform/memory/server/identity/entityIdentity';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

// What one article reads when it joins Memory (21 Dec 2026). The owner's log had pauses of 0.2 to 2.3 s here, almost all of
// it waiting for the disk: these reads must start from the few rows that can match, on a store without statistics.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-admission-reads-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite')), db = (store as unknown as { db: import('better-sqlite3').Database }).db;
let read: string[] = []; const prepare = db.prepare.bind(db);
(db as any).prepare = (sql: string) => { read.push(sql); return prepare(sql); };
const plan = (sql: string) => (prepare('EXPLAIN QUERY PLAN ' + sql.replace(/\?/g, 'NULL')).all() as Array<{ detail: string }>).map((row) => row.detail);
const now = Date.now();
const article = (id: number, more: Record<string, unknown> = {}) => ({ id: `fixture-${id}`, title: `Harbour council approves transport plan ${id}`, link: `https://example.org/fixture/${id}`, source: 'Reuters', pubDate: new Date(now - id * 60_000).toISOString(),
  contentSnippet: `Mara Lindqvist joined the council after talks ${id}.`, content: `Mara Lindqvist joined the council after talks over the harbour budget. Report ${id}.`, category: 'WORLD', topics: [], ...more }) as never;
const deliver = (...articles: never[]) => { read = []; return automaticallyProjectUnifiedNewsArticles(articles, { topic: 'WORLD', writer: store }); };
try {
  assert.equal((prepare("SELECT count(*) n FROM sqlite_schema WHERE name = 'sqlite_stat1'").get() as { n: number }).n, 0, 'as in the app, there are no statistics');
  const person = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:mara', kind: 'entity', subtype: 'person', displayLabel: 'Mara Lindqvist', identifiers: { wikidata: 'Q900001', isni: '000000012146438X' }, sensitivity: 'internal' });
  store.approveWorldMemoryEntityAlias(person.id, 'Mara Lindqvist');

  // A new article.
  const first = deliver(article(1), article(2));
  assert.equal(first.diagnostics.promoted, 2, JSON.stringify(first.diagnostics.errors));
  const twin = read.find((sql) => /FROM intel_news_articles a INDEXED BY idx_news_articles_publisher_identity/.test(sql))!;
  assert.match(plan(twin)[0], /SEARCH a USING .*idx_news_articles_publisher_identity \(publisher=\?/);
  assert.match(twin, /a\.created_at >= \?/, 'an old article is passed over in the index, before its headline is opened');
  const names = read.find((sql) => /a\.scheme='approved_alias' AND a\.value IN/.test(sql))!;
  const namesPlan = plan(names).join(' | ');
  assert.match(namesPlan, /SEARCH a USING COVERING INDEX idx_memory_identity_anchor_lookup \(scheme=\? AND value=\?\)/);
  assert.match(namesPlan, /SEARCH o USING INDEX sqlite_autoindex_intel_world_memory_objects_1 \(id=\?\)/);
  assert.ok(!read.some((sql) => /AS source_count/.test(sql) && /UNION/.test(sql)), 'admission does not count the sources of the records it links to');
  assert.equal(store.getWorldMemoryObject(person.id)!.sourceCount, 2, 'the full record still has the number');
  assert.equal('sourceCount' in store.getWorldMemoryObjectIdentity(person.id)!, false);

  // The same article under another address is still found, and one from last month is not taken for it.
  const again = deliver(article(1, { id: 'other', link: 'https://news.google.com/rss/articles/fixture-1' }));
  assert.equal(again.articles[0].canonicalArticleId, first.articles[0].canonicalArticleId, 'one article, one record');
  // A page received ten days ago that its publisher dated anew is still the same article.
  prepare('UPDATE intel_news_articles SET created_at = ? WHERE id = ?').run(new Date(now - 10 * 86_400_000).toISOString(), first.articles[0].canonicalArticleId);
  const dated = deliver(article(1, { id: 'dated', link: 'https://news.google.com/rss/articles/fixture-1-again' }));
  assert.equal(dated.articles[0].canonicalArticleId, first.articles[0].canonicalArticleId);
  prepare("UPDATE intel_news_articles SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(first.articles[1].canonicalArticleId);
  const later = deliver(article(2, { id: 'later', link: 'https://news.google.com/rss/articles/fixture-2' }));
  assert.notEqual(later.articles[0].canonicalArticleId, first.articles[1].canonicalArticleId);

  // The same feed again: nothing is written to Memory, and no article is opened.
  const revisions = () => (prepare('SELECT count(*) n FROM intel_world_memory_relations').get() as { n: number }).n, before = revisions();
  const repeat = deliver(article(1));
  assert.deepEqual([repeat.diagnostics.admissionReused, repeat.diagnostics.reviewReused, repeat.diagnostics.promotionReused, repeat.outcomes[0].status], [1, 1, 1, 'reused']);
  assert.equal(revisions(), before);
  assert.ok(!read.some((sql) => /intel_news_memory_projection_events|AS body_stored/.test(sql)), 'its text and history stay closed');
  // A name that a person rejected in between is still noticed.
  prepare("UPDATE intel_world_memory_objects SET review_status = 'rejected' WHERE id = ?").run(person.id);
  deliver(article(1));
  assert.ok(read.some((sql) => /AS body_stored/.test(sql)), 'then the article is read again');

  // A mention with several identifiers starts from the identifiers, not from every entity.
  read = []; prepare("UPDATE intel_world_memory_objects SET review_status = 'unreviewed' WHERE id = ?").run(person.id);
  const found = findAnchoredEntity(db, { kind: 'entity', subtype: 'person', displayLabel: 'Mara Lindqvist', identifiers: { wikidata: 'Q900001', isni: '000000012146438X' } });
  assert.equal((found as { id: string } | null)?.id, person.id);
  const anchors = plan(read.find((sql) => /WITH wanted/.test(sql))!).join(' | ');
  assert.match(anchors, /SEARCH a USING COVERING INDEX idx_memory_identity_anchor_lookup \(scheme=\? AND value=\?\)/);
  assert.ok(!/idx_world_memory_objects_kind|SCAN o/.test(anchors), anchors);
  console.log('articleAdmissionReads: a new article, a repeated one and a named person read only the rows that can match.');
} finally { store.close(); fs.rmSync(directory, { recursive: true, force: true }); }
