import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isAggregatorWrapperUrl, isSpecificNewsHeadline } from '../src/features/global-feed/runtime/canonical-news/canonicalNewsIdentity';

// One story received through Google News and directly from the publisher is one article with several receipts
// (seen on the operator profile: one Variety story stored three times). Two different direct links never join.
assert.equal(isAggregatorWrapperUrl('https://news.google.com/rss/articles/CBMiiwFBVV95cUxN?oc=5'), true);
assert.equal(isAggregatorWrapperUrl('https://variety.com/2026/sports/news/indian-premier-league'), false);
assert.equal(isSpecificNewsHeadline("Here's the latest."), false);
assert.equal(isSpecificNewsHeadline('Indian Premier League Stands Alone at the Top as Asia Pacific Sports Rights Growth Slows'), true);

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-news-wrapper-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: directory, GODS_EYE_WORLD_MEMORY_DIR: path.join(directory, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
const title = 'Indian Premier League Stands Alone at the Top as Asia Pacific Sports Rights Growth Slows';
const observe = (id: string, url: string, publisher: string, headline = title, publishedAt = '2026-10-09T03:00:00Z') => store.ingestCanonicalNewsObservation({ provider: 'fixture', producerId: 'fixture', externalId: id, url, title: headline, summary: 'Sports rights growth in Asia Pacific slowed this year.', publisher, publishedAt, topic: 'SPORTS' } as never);
try {
  const wrapped = observe('g1', 'https://news.google.com/rss/articles/CBMiiwFBVV95cUxN?oc=5', 'Variety');
  const direct = observe('v1', 'https://variety.com/2026/sports/news/indian-premier-league-leads-apac', 'Variety');
  assert.equal(direct.article.id, wrapped.article.id, 'the direct receipt joins the wrapped article');
  assert.equal(direct.created.article, false);
  const row = (store as any).db.prepare('SELECT normalized_url FROM intel_news_articles WHERE id=?').get(wrapped.article.id);
  assert.match(row.normalized_url, /^https:\/\/variety\.com\//, 'the readable link becomes the publisher URL');
  const wrappedAgain = observe('g2', 'https://news.google.com/rss/articles/CBMirAFBVV95cUxPdjF?oc=5', 'Variety');
  assert.equal(wrappedAgain.article.id, wrapped.article.id, 'a second wrapper link for the same story joins too');
  const otherPublisher = observe('y1', 'https://news.google.com/rss/articles/CBMiOther?oc=5', 'Yahoo Sports');
  assert.notEqual(otherPublisher.article.id, wrapped.article.id, 'another publisher is another publication');
  const generic = observe('g3', 'https://news.google.com/rss/articles/CBMiGeneric1?oc=5', 'Variety', "Here's the latest.");
  const generic2 = observe('g4', 'https://news.google.com/rss/articles/CBMiGeneric2?oc=5', 'Variety', "Here's the latest.");
  assert.notEqual(generic.article.id, generic2.article.id, 'generic recurring titles are not joined');
  const later = observe('g5', 'https://news.google.com/rss/articles/CBMiLater?oc=5', 'Variety', title, '2026-10-20T03:00:00Z');
  assert.notEqual(later.article.id, wrapped.article.id, 'the same headline much later is a separate article');
  const directA = observe('d1', 'https://variety.com/a', 'Variety', 'Studio announces a sweeping reorganization of its film division');
  const directB = observe('d2', 'https://variety.com/b', 'Variety', 'Studio announces a sweeping reorganization of its film division');
  assert.notEqual(directA.article.id, directB.article.id, 'two different direct links are never joined');
} finally { store.close(); fs.rmSync(directory, { recursive: true, force: true }); }
console.log('News wrapper identity tests passed.');
