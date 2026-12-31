import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import {
  canonicalNewsArticleIdentity,
  canonicalNewsStoryIdentity,
  normalizeCanonicalNewsUrl,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsIdentity';

assert.equal(
  normalizeCanonicalNewsUrl('https://www.example.com/story/?utm_source=x&b=2&a=1#section'),
  'https://example.com/story?a=1&b=2',
);
assert.equal(
  canonicalNewsArticleIdentity({
    url: 'https://www.example.com/story?utm_campaign=x',
    title: 'Ignored title',
    publisher: 'Example News',
  }).identityKey,
  'url:https://example.com/story',
);
assert.equal(
  canonicalNewsStoryIdentity({ title: 'Breaking: Major Port Reopens After Storm', topic: 'world' }),
  canonicalNewsStoryIdentity({ title: 'Major port reopens after storm — latest update', topic: 'world' }),
);

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-news-spine-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));

try {
  const producers = [
    ['global-feed', 'global-feed:world'],
    ['command-center', 'command-center-news'],
    ['sports', 'sports-command'],
    ['flash-wire', 'flash-wire:news'],
    ['world-map', 'world-map:news'],
  ] as const;
  const results = producers.map(([provider, producerId], index) => store.ingestCanonicalNewsObservation({
    provider,
    producerId,
    externalId: `provider-${index}`,
    url: index % 2 === 0
      ? 'https://www.example.com/markets/alpha?utm_source=feed&ref=home'
      : 'https://example.com/markets/alpha',
    title: 'Alpha Markets Rally After Policy Decision',
    summary: 'Markets rallied after the policy decision.',
    content: 'Canonical body version one.',
    publisher: 'Example News Network',
    publishedAt: '2026-07-27T12:00:00.000Z',
    topic: 'markets',
    storyKey: 'alpha-policy-rally',
    metadata: { surface: provider },
  }));

  assert.equal(new Set(results.map((result) => result.article.id)).size, 1);
  assert.equal(new Set(results.map((result) => result.revision.id)).size, 1);
  assert.equal(new Set(results.map((result) => result.story.id)).size, 1);
  assert.equal(new Set(results.map((result) => result.projection.id)).size, 1);
  assert.equal(results.filter((result) => result.created.article).length, 1);
  assert.equal(results.filter((result) => result.created.revision).length, 1);
  assert.equal(results.filter((result) => result.created.story).length, 1);
  assert.equal(results.filter((result) => result.created.projection).length, 1);
  assert.equal(results.filter((result) => result.created.observation).length, 5);
  assert.equal(results.at(-1)?.article.observationCount, 5);
  assert.equal(results.at(-1)?.article.revisionCount, 1);

  const replay = store.ingestCanonicalNewsObservation({
    provider: 'global-feed',
    producerId: 'global-feed:world',
    externalId: 'provider-0',
    url: 'https://example.com/markets/alpha',
    title: 'Alpha Markets Rally After Policy Decision',
    summary: 'Markets rallied after the policy decision.',
    content: 'Canonical body version one.',
    publisher: 'Example News Network',
    publishedAt: '2026-07-27T12:00:00.000Z',
    topic: 'markets',
    storyKey: 'alpha-policy-rally',
  });
  assert.deepEqual(replay.created, {
    observation: false,
    article: false,
    revision: false,
    story: false,
    projection: false,
  });
  assert.equal(replay.article.observationCount, 5);

  const changed = store.ingestCanonicalNewsObservation({
    provider: 'global-feed',
    producerId: 'global-feed:world',
    externalId: 'provider-update',
    url: 'https://example.com/markets/alpha',
    title: 'Alpha Markets Rally After Policy Decision',
    summary: 'Markets rallied after the policy decision and later pared gains.',
    content: 'Canonical body version two with a material update.',
    publisher: 'Example News Network',
    publishedAt: '2026-07-27T12:00:00.000Z',
    topic: 'markets',
    storyKey: 'alpha-policy-rally',
  });
  assert.equal(changed.created.article, false);
  assert.equal(changed.created.revision, true);
  assert.equal(changed.created.projection, true);
  assert.equal(changed.revision.revisionNumber, 2);
  assert.equal(changed.article.revisionCount, 2);

  const related = store.ingestCanonicalNewsObservation({
    provider: 'flash-wire',
    producerId: 'flash-wire:news',
    externalId: 'related-article',
    url: 'https://other.example.com/policy-reaction',
    title: 'Investors React to the Same Policy Decision',
    summary: 'A second publisher covers the same event.',
    content: 'Independent article body.',
    publisher: 'Other Publisher',
    publishedAt: '2026-07-27T12:10:00.000Z',
    topic: 'markets',
    storyKey: 'alpha-policy-rally',
  });
  assert.notEqual(related.article.id, changed.article.id);
  assert.equal(related.story.id, changed.story.id);
  assert.equal(related.story.articleCount, 2);

  const list = store.listCanonicalNewsArticles({ topic: 'markets', limit: 20 });
  assert.equal(list.total, 2);
  assert.equal(list.articles.length, 2);
  assert.equal(list.articles.every((entry) => entry.storyId === changed.story.id), true);

  const pending = store.getCanonicalNewsProjectionQueue({ status: 'pending', limit: 20 });
  assert.equal(pending.projections.length, 3, 'two revisions plus one related article require three projection receipts');
  assert.equal(new Set(pending.projections.map((entry) => entry.projection.revisionId)).size, 3);
  assert.equal(pending.total, 3);
  assert.equal(pending.visible, 3);
  assert.equal(pending.hasNext, false);

  const counts = (table: string) => Number((store as any).db.prepare(`SELECT COUNT(*) AS value FROM ${table}`).get().value || 0);
  assert.equal(counts('intel_news_observations'), 7);
  assert.equal(counts('intel_news_articles'), 2);
  assert.equal(counts('intel_news_article_revisions'), 3);
  assert.equal(counts('intel_news_stories'), 1);
  assert.equal(counts('intel_news_story_members'), 2);
  assert.equal(counts('intel_news_memory_projections'), 3);

  const stableInput = {
    provider: 'rss',
    producerId: 'stable-source',
    externalId: 'stable-source-article',
    url: 'https://stable.example.com/story/one?utm_source=test',
    title: 'Stable source story',
    summary: 'The original stable summary.',
    content: 'The original stable body.',
    publisher: 'Stable Publisher',
    publishedAt: '2026-07-28T00:00:00.000Z',
    topic: 'world',
    storyKey: 'stable-story',
    sourceRevisionKey: 'publisher-revision-1',
    imageUrl: 'https://images.unsplash.com/placeholder-stable',
  } as const;
  const stableInitial = store.ingestCanonicalNewsObservation(stableInput);
  const stableImageUpgrade = store.ingestCanonicalNewsObservation({
    ...stableInput,
    imageUrl: 'https://cdn.example.com/stable-hero.jpg',
  });
  assert.equal(stableImageUpgrade.created.observation, false, 'image-only upgrades reuse the source observation');
  assert.equal(stableImageUpgrade.created.revision, false, 'image-only upgrades reuse the content revision');
  assert.equal(stableImageUpgrade.revision.id, stableInitial.revision.id);
  assert.equal(stableImageUpgrade.revision.imageUrl, 'https://cdn.example.com/stable-hero.jpg');

  const retiredStockImage = 'https://images.pexels.com/photos/373543/pexels-photo-373543.jpeg?auto=compress&w=900';
  const fixtureDb = (store as any).db;
  fixtureDb.prepare('UPDATE intel_news_article_revisions SET image_url = ? WHERE id = ?').run(retiredStockImage, stableInitial.revision.id);
  const clearedLegacyStock = store.ingestCanonicalNewsObservation({ ...stableInput, imageUrl: null });
  assert.equal(clearedLegacyStock.revision.imageUrl, null, 'an old app stock URL is cleared in place on replay');
  assert.equal(clearedLegacyStock.created.revision, false);
  fixtureDb.prepare('UPDATE intel_news_article_revisions SET image_url = ? WHERE id = ?').run(retiredStockImage, stableInitial.revision.id);
  const replacedLegacyStock = store.ingestCanonicalNewsObservation({
    ...stableInput,
    imageUrl: 'https://cdn.example.com/recovered-hero.jpg',
  });
  assert.equal(replacedLegacyStock.revision.imageUrl, 'https://cdn.example.com/recovered-hero.jpg');
  assert.equal(replacedLegacyStock.created.revision, false);
  const legacyStockInput = {
    ...stableInput,
    externalId: 'legacy-stock-article',
    url: 'https://stable.example.com/story/legacy-stock',
    imageUrl: retiredStockImage,
  };
  const stockAdmission = store.ingestCanonicalNewsObservation(legacyStockInput);
  assert.equal(stockAdmission.revision.imageUrl, null, 'known app stock must never enter canonical revisions');
  const realImageUpgrade = store.ingestCanonicalNewsObservation({
    ...legacyStockInput,
    imageUrl: 'https://stable.example.com/media/story.jpg',
  });
  assert.equal(realImageUpgrade.created.revision, false, 'real image upgrade reuses the canonical revision');
  assert.equal(realImageUpgrade.revision.imageUrl, 'https://stable.example.com/media/story.jpg');

  const stableChanged = store.ingestCanonicalNewsObservation({
    ...stableInput,
    sourceRevisionKey: 'publisher-revision-2',
    summary: 'The stable summary now includes a material update.',
    content: 'The stable body now contains a material update.',
    imageUrl: 'https://cdn.example.com/stable-hero.jpg',
  });
  assert.equal(stableChanged.article.id, stableInitial.article.id, 'content revisions keep one article identity');
  assert.equal(stableChanged.created.observation, true);
  assert.equal(stableChanged.created.revision, true, 'changed content creates a new immutable revision');
  assert.equal(stableChanged.revision.revisionNumber, stableInitial.revision.revisionNumber + 1);
  assert.equal(stableChanged.revision.metadata.sourceRevisionKey, 'publisher-revision-2');

  const stableReplay = store.ingestCanonicalNewsObservation({
    ...stableInput,
    sourceRevisionKey: 'publisher-revision-2',
    summary: 'The stable summary now includes a material update.',
    content: 'The stable body now contains a material update.',
    imageUrl: 'https://cdn.example.com/stable-hero.jpg',
  });
  assert.equal(stableReplay.created.observation, false);
  assert.equal(stableReplay.created.revision, false);
  assert.equal(stableReplay.revision.id, stableChanged.revision.id);
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Canonical news spine tests passed.');
