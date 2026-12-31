import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { once } from 'node:events';
import { registerSituationRoutes } from '../src/features/world-map/server/situationRoutes';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { MemoryRecord } from '../src/platform/memory/server/recordDetail';
import type { WorldMemoryObject } from '../src/types/worldMemory';
import { situationEvidence, type SituationReads } from '../src/features/world-map/server/situationEvidence';

const id = 'a0330807-bb35-4aa5-84bb-6101ff13496b';
const pin = { objectId: 'wmobj_' + 'a'.repeat(24), sourceId: 'wm_app_data_world-map-views_' + id, version: 'b'.repeat(64) };
const date = '2026-01-01T00:00:00Z';
const area = { west: -95, east: -65, north: 40, south: 10 };
const place = { area, label: 'Cuba', country: 'Cuba', countryCode: 'CU', kind: 'country', lat: 22, lng: -78, range: 500_000, aliases: [] };
const watch = { area, place, words: [], additionalPlaces: [{ ...place, label: 'Mexico', country: 'Mexico', countryCode: 'MX', lng: -93 }] };
const source = { id: pin.sourceId, sourceApp: 'world-map-views', sourceKind: 'app_data', sensitivity: 'internal',
  contentHash: pin.version, quarantineStatus: 'clear', metadata: { recordType: 'app_snapshot', policyEnvelope: {
    version: 1, approvedBy: 'server_policy_v1', approvedAt: date, sensitivity: 'internal', exportPolicy: 'restricted',
    retention: 'indefinite', allowedApplications: ['world-map-views'] } } };
const object = { id: pin.objectId, canonicalKey: 'source-record:' + pin.sourceId, subtype: 'app_snapshot',
  quarantineStatus: 'clear', reviewStatus: 'verified', sensitivity: 'internal', metadata: { sourceApp: 'world-map-views',
    originSourceId: pin.sourceId, librarySourceRevision: pin.version, payloadNamespace: 'saved-file-' + pin.version, labels: ['Situation'] } };
const record = { object, selectedSource: pin.sourceId, selectedSourceRecord: source, sources: [{ source }], sourceHasMore: false,
  sourceDataAvailable: true, sourceData: { content: { data: { schema: 'gods-eye.world-map-view.v1',
    scene: { id, version: 2, watch } } } } } as unknown as MemoryRecord;
const articleId = 'news_article_' + 'c'.repeat(24), revisionId = 'news_revision_' + 'd'.repeat(24);
const publication = { status: 'available' as const, articleId, revisionId, title: 'Cuba ferry opens', publisher: 'Fixture',
  date, summary: '', image: '', url: 'https://example.org/ferry', topicSnippet: '', presentation: {}, worldMemorySourceId: 'test-news' };
const post = { id: 'wmobj_' + 'e'.repeat(24), revision: 3, subtype: 'social_post', displayLabel: 'Cuba timetable',
  sensitivity: 'public', reviewStatus: 'unreviewed', quarantineStatus: 'clear',
  metadata: { sourceApp: 'global-feed', originSourceId: 'test-post' } } as unknown as WorldMemoryObject;
const fixture: SituationReads = {
  source: async () => record,
  candidates: async () => [{ ...publication, id: articleId, canonicalArticleId: articleId, canonicalRevisionId: revisionId, retention: 'canonical-news' }],
  references: async () => [publication],
  places: async () => ({}),
  media: async () => [post],
  review: async () => ({ record, articles: [publication], media: [post] }),
};

test('authorized story and media searches share wall time, with one read per worker and one final snapshot', async () => {
  let release!: () => void;
  const waiting = new Promise<void>(resume => { release = resume; });
  const calls: string[] = [];
  const pending = new Set<string>();
  const overlaps: string[] = [];
  const start = async (lane: string, query: string) => {
    calls.push(lane + ' ' + query);
    if (pending.has(lane)) overlaps.push(lane);
    pending.add(lane);
    await waiting;
    await nextTurn();
    pending.delete(lane);
  };
  let snapshots = 0;
  const response = situationEvidence(pin, { ...fixture,
    source: async () => { calls.push('source'); return record; },
    candidates: async (query, signal) => { await start('feed', query); return fixture.candidates(query, signal); },
    media: async (query, signal) => { await start('media', query); return fixture.media(query, signal); },
    places: async () => { calls.push('placement'); return {}; },
    review: async input => {
      snapshots++;
      assert.equal(pending.size, 0);
      assert.ok(calls.includes('placement'));
      assert.deepEqual(input.articles, [articleId]);
      assert.deepEqual(input.media, [post.id]);
      return { record, articles: [{ status: 'withdrawn' }], media: [{ ...post, revision: 4 }] };
    },
  }, new AbortController().signal, [articleId]);
  await nextTurn();
  const first = calls.slice();
  release();
  const result = await response;
  assert.deepEqual(first, ['source', 'feed Cuba', 'media Cuba']);
  assert.deepEqual(overlaps, []);
  assert.equal(snapshots, 1);
  assert.deepEqual(calls.filter(call => call.startsWith('media ')), ['media Cuba', 'media Mexico']);
  assert.deepEqual(calls.filter(call => call.startsWith('feed ')), ['feed Cuba', 'feed Mexico', 'feed Cuban', 'feed Mexican']);
  assert.deepEqual(result?.checked, [{ id: articleId, revision: null }]);
  assert.deepEqual(result?.media, []);
  assert.deepEqual(result?.articles, []);
  assert.equal(result?.incomplete, true);
});

test('neither a denied watch nor an aborted discovery can start more reads or publish', async () => {
  let started = 0, finished = 0;
  const controller = new AbortController();
  const wait = (_query: string, signal: AbortSignal) => new Promise<never>((_, reject) => {
    started++;
    signal.addEventListener('abort', () => { finished++; reject(signal.reason); }, { once: true });
  });
  let reviews = 0;
  const reads: SituationReads = { ...fixture, candidates: wait, media: wait, review: async () => { reviews++; return null; } };
  assert.equal(await situationEvidence(pin, { ...reads, source: async () => null }, controller.signal), null);
  assert.equal(started, 0);
  const inFlight = situationEvidence(pin, reads, controller.signal);
  await nextTurn();
  controller.abort(new Error('map closed'));
  await assert.rejects(inFlight, /map closed/);
  assert.equal(started, 2);
  assert.equal(finished, started);
  assert.equal(reviews, 0);
  let reopened = 0;
  await assert.rejects(situationEvidence(pin, { ...reads, source: async () => { reopened++; return null; } }, controller.signal), /map closed/);
  assert.equal(reopened, 0);
});

test('a failed term remains partial, a failed snapshot fails closed and a retry checks again', async () => {
  const signal = new AbortController().signal;
  let snapshots = 0;
  const reads: SituationReads = { ...fixture,
    candidates: async (term, signal) => {
      if (term === 'Cuba') throw Error('index unavailable');
      return fixture.candidates(term, signal);
    },
    media: async () => { throw Error('media unavailable'); },
    review: async (input, signal) => {
      snapshots++;
      if (snapshots === 1) throw Error('review unavailable');
      if (snapshots === 2) return null;
      return fixture.review(input, signal);
    },
  };
  await assert.rejects(situationEvidence(pin, reads, signal), /review unavailable/);
  assert.equal(await situationEvidence(pin, reads, signal), null);
  const retry = await situationEvidence(pin, reads, signal);
  assert.equal(snapshots, 3);
  assert.equal(retry?.incomplete, true);
  assert.deepEqual(retry?.media, []);
  assert.equal(retry?.articles[0]?.article.canonicalRevisionId, revisionId);
});

test('the local route exposes a failed review, rejects a changed watch and recovers on a fresh read', async () => {
  const app = express();
  let snapshots = 0, reads = 0;
  registerSituationRoutes(app, (_req, _res, next) => next(), { ...fixture,
    mutate: () => { throw Error('unexpected mutation'); },
    owner: () => { throw Error('unexpected write owner'); },
    editions: async () => [],
    source: async () => { reads++; return record; },
    review: async (input, signal) => {
      snapshots++;
      if (snapshots === 1) throw Error('private fault detail');
      if (snapshots === 2) return null;
      return fixture.review(input, signal);
    },
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const post = (body: unknown, authorization = '') =>
      fetch(`http://127.0.0.1:${address.port}/api/world-map/situation-evidence`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', authorization }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
      });
    assert.equal((await post(pin, 'Bearer gek_v1.test')).status, 403);
    assert.equal((await post({ ...pin, words: ['forged'] })).status, 400);
    assert.equal(reads, 0);
    const fault = await post(pin);
    assert.equal(fault.status, 503);
    assert.equal(fault.headers.get('Cache-Control'), 'private, no-store');
    assert.doesNotMatch(await fault.text(), /private fault detail|Cuba|news_article/);
    assert.equal((await post(pin)).status, 409);
    const retry = await post({ ...pin, visible: [articleId] });
    assert.equal(retry.status, 200);
    const answer = await retry.json();
    assert.equal(answer.checked[0].revision, revisionId);
    assert.equal(answer.incomplete, false);
    assert.equal(reads, 3);
    assert.equal(snapshots, 3);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
