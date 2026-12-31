import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { selectCanonicalNewsStoryAuthority } from '../src/features/global-feed/runtime/canonical-news/canonicalNewsStoryAuthority';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-news-story-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));

const title = 'NYC Mayor announces new subway funding';
const summary = 'New York City will expand subway construction and maintenance.';
const url = 'https://gothamist.com/news/subway-funding';

try {
  const gothamist = store.ingestCanonicalNewsObservation({
    provider: 'rss',
    producerId: 'unified-news:gothamist',
    externalId: 'gothamist-subway',
    url,
    title,
    summary,
    content: '',
    publisher: 'Gothamist',
    publishedAt: '2026-09-01T10:00:00.000Z',
    observedAt: '2026-09-01T10:00:00.000Z',
    topic: 'WORLD',
    storyKey: 'gothamist-nyc-subway',
    metadata: {
      coverageClusterId: 'gothamist-nyc-subway',
      publisherDisplayName: 'Gothamist',
      publisherResolution: 'registered-feed',
      rawSourceLabel: 'Gothamist',
      sourceId: 'gothamist',
    },
  });

  const hawaii = store.ingestCanonicalNewsObservation({
    provider: 'rss',
    producerId: 'unified-news:hawaiipublicradio',
    externalId: 'hpr-wildfire',
    url,
    title,
    summary,
    content: '',
    publisher: 'Hawaii Public Radio',
    publishedAt: '2026-09-10T10:00:00.000Z',
    observedAt: '2026-09-10T10:00:00.000Z',
    topic: 'site:hawaiipublicradio.org hawaii wildfire',
    storyKey: 'hpr-hawaii-wildfire',
    metadata: {
      coverageClusterId: 'hpr-hawaii-wildfire',
      publisherDisplayName: 'Hawaiʻi Public Radio',
      publisherResolution: 'item-source',
      rawSourceLabel: 'Hawaii Public Radio',
    },
  });

  assert.equal(gothamist.article.id, hawaii.article.id);
  assert.notEqual(gothamist.story.id, hawaii.story.id);

  const page = store.getCanonicalNewsProjectionQueue({ status: 'pending', limit: 20 });
  const queued = page.projections.find((item) => item.projection.id === gothamist.projection.id);
  assert.ok(queued);
  assert.equal(queued.storyId, gothamist.story.id, 'queue identity must follow Gothamist coverage, not later Hawaiʻi membership');
  assert.equal(queued.storyKey, gothamist.story.storyKey);
  assert.doesNotMatch(queued.storyKey || '', /hpr-hawaii/);
  assert.ok(queued.relatedStoryCount >= 2);
  assert.equal(queued.topic, 'WORLD');
  assert.equal(queued.publisherDisplayName, 'Gothamist');
  assert.equal(queued.bodyStored, false);
  assert.equal(queued.revision.content, '');

  const detail = store.getCanonicalNewsProjectionDetail(gothamist.projection.id);
  assert.ok(detail);
  assert.equal(detail.item.storyId, queued.storyId);
  assert.equal(detail.item.relatedStoryCount, queued.relatedStoryCount);
  assert.equal(detail.item.observationCount >= 1, true);

  const ranked = selectCanonicalNewsStoryAuthority({
    stories: queued.relatedStories,
    observationStoryId: gothamist.story.id,
    observationStoryIds: [gothamist.story.id, hawaii.story.id],
    coverageClusterId: 'gothamist-nyc-subway',
    revisionTitle: title,
  });
  assert.equal(ranked.primary?.id, gothamist.story.id);

  const nyt = store.ingestCanonicalNewsObservation({
    provider: 'google-news',
    producerId: 'unified-news:google-news',
    url: 'https://www.nytimes.com/2026/09/01/world/example.html',
    title: 'Stale metadata publisher resolution',
    summary: 'Snippet only. No article body.',
    publisher: 'Google News',
    topic: 'WORLD',
    metadata: { sourceId: 'google-news' },
  });
  const nytQueue = store.getCanonicalNewsProjectionQueue({ status: 'pending', query: 'Stale metadata' });
  const nytItem = nytQueue.projections.find((item) => item.projection.id === nyt.projection.id);
  assert.ok(nytItem);
  assert.equal(nytItem.publisherDisplayName, 'The New York Times');
  assert.equal(nytItem.publisherDomain, 'nytimes.com');
  assert.equal(nytItem.publisherResolution, 'verified-domain');

  const junkOnly = store.ingestCanonicalNewsObservation({
    provider: 'rss',
    producerId: 'unified-news:gothamist-backlog',
    url: 'https://gothamist.com/news/free-2k-childcare',
    title: "As NYC's free 2-K begins, childcare providers say they're still waiting to get paid - Gothamist",
    summary: 'New York City childcare providers are waiting to get paid.',
    publisher: 'Gothamist',
    topic: 'WORLD',
    storyKey: 'nyc-free-2k',
    metadata: {
      publisherDisplayName: 'Gothamist',
      publisherResolution: 'registered-feed',
      rawSourceLabel: 'Gothamist',
    },
  });
  const db = (store as any).db;
  db.prepare(`
    UPDATE intel_news_stories
    SET story_key = ?, label = ?, topic = ?
    WHERE id = ?
  `).run(
    'explicit:story-site-opensecrets-org-public-companies-markets-federal-lobbying',
    'California Archives | KQED News - Page 241 - KQED',
    'site:opensecrets.org public companies markets federal lobbying campaign finance',
    junkOnly.story.id,
  );
  const junkPage = store.getCanonicalNewsProjectionQueue({ status: 'pending', query: 'free 2-K' });
  const junkItem = junkPage.projections.find((item) => item.projection.id === junkOnly.projection.id);
  assert.ok(junkItem);
  assert.match(junkItem.storyLabel || '', /NYC's free 2-K begins/);
  assert.doesNotMatch(junkItem.storyLabel || '', /KQED/);
  assert.equal(junkItem.topic, null);
  assert.doesNotMatch(junkItem.storyKey || '', /opensecrets/);
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Canonical news story selection tests passed.');
