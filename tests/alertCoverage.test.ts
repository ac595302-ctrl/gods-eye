import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { automaticallyProjectUnifiedNewsArticles } from '../src/features/global-feed/server/canonical/canonicalNewsBridge';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { alertStoryLinks, createAlertCoverage } from '../src/features/alerts/server/alertCoverage';
import { createStoryCoverageReader, sharedHeadline } from '../src/features/alerts/server/alertStory';
import { hasCoverage } from '../src/features/alerts/runtime/alertsClient';
import { publisherWords } from '../src/features/alerts/ui/alertFormat';
import { scoreAlertCandidate, sourcePoints } from '../src/features/alerts/shared/alertRanking';
import type { Alert } from '../src/features/alerts/shared/alertTypes';
import { alertFinder, alertStoryGroup, withAlertStory } from '../src/features/global-feed/ui/alertCoverage';
import { buildLocalNewsRouterLayer } from '../src/features/global-feed/runtime/sources-review/newsCoverageLens';
import { coverageStories, openStory } from '../src/features/global-feed/ui/coverageStories';
import type { Article } from '../src/store/useNewsStore';

// Alerts and Coverage Lens (22 Dec 2026): an alert opens its whole story there, a story there leads back to its alert, and an
// alert names publishers as the Feed does. SYNTHETIC reports on the app's own store.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-alert-coverage-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite')), db = (store as unknown as { db: import('better-sqlite3').Database }).db;
const now = Date.now();
const SHARED = 'Synthetic lawsuits start after the harbour files';
const report = (source: string, title: string, minutes: number) => ({ id: `fixture-${source}`, title, link: `https://${source}/news/harbour-files`, source, pubDate: new Date(now - minutes * 60_000).toISOString(),
  contentSnippet: `${source} reports on the harbour files.`, content: `${source} reports on the harbour files.`, category: 'WORLD', topics: [], coverageClusterId: 'event:synthetic-harbour-files' }) as never;
const score = (publishers: Array<{ name: string; firstSeenAt: string; text?: string }>) => scoreAlertCandidate({ title: SHARED, summary: '', url: 'https://kcbx.org/news/harbour-files', publisher: 'kcbx.org', factuality: 'unknown', terms: null,
  story: { publishers, firstSeenAt: new Date(now - 3_600_000 * 5).toISOString() }, now });
try {
  // ---- The headline that stations of one agency text share.
  assert.equal(sharedHeadline('Lawsuits start - KCBX', 'KCBX'), sharedHeadline('Lawsuits  start | KYUK Public Media', 'KYUK'));
  assert.equal(sharedHeadline('Port strike - what is known', 'KCBX'), 'port strike what is known', 'only the publisher is taken off');

  const admitted = automaticallyProjectUnifiedNewsArticles([report('kcbx.org', SHARED, 40), report('kyuk.org', SHARED, 35), report('kzyx.org', SHARED, 30), report('wvxu.org', SHARED, 20), report('harbour-post.example', 'Judges receive the first harbour claims', 10)], { topic: 'WORLD', writer: store });
  assert.equal(admitted.diagnostics.promoted, 5, JSON.stringify(admitted.diagnostics.errors));
  const [first] = admitted.articles as Array<{ canonicalArticleId?: string }>, articleId = String(first.canonicalArticleId);

  // ---- The names are the publishers' own, and one text in four stations is one source.
  const story = createStoryCoverageReader(() => db)({ articleId, revisionId: 'r', title: SHARED, summary: '', publisher: 'kcbx.org', publishedAt: null, url: '', topic: null })!;
  assert.equal(story.publishers.length, 5);
  assert.deepEqual(story.publishers.map(item => item.name).sort(), ['harbour-post.example', 'kcbx.org', 'kyuk.org', 'kzyx.org', 'wvxu.org'], 'not the store\'s keys (kcbx-org)');
  assert.equal(new Set(story.publishers.map(item => item.text)).size, 2);
  const ranked = score(story.publishers), said = ranked.signals.find(signal => signal.id === 'corroboration')!;
  assert.deepEqual([said.count, said.points], [2, sourcePoints(2)], 'five publishers with two texts count as two sources');
  assert.match(said.text, /^5 publishers carry this story within 1 hour: .*Some print the same text or nearly the same headline, so they count as 2 independent sources\.$/);
  assert.ok(!ranked.signals.some(signal => signal.id === 'velocity'), 'one text in many places is not many reports in an hour');
  assert.notEqual(ranked.tier, 'interrupt');
  const alone = score(story.publishers.filter(item => item.name !== 'harbour-post.example')).signals.find(signal => signal.id === 'corroboration')!;
  assert.match(alone.text, /^4 publishers carry one shared text within 1 hour, which counts as one source: /);
  assert.deepEqual([alone.count, alone.points], [1, sourcePoints(1)]);
  const apart = score(story.publishers.map((item, index) => ({ ...item, text: `headline ${index}` }))).signals.find(signal => signal.id === 'corroboration')!;
  assert.deepEqual([apart.points, /^5 independent publishers carry this story/.test(apart.text)], [sourcePoints(5), true]);

  // ---- An alert that was stored before shows readable names too.
  const alert = { id: 'a1', kind: 'developing', title: SHARED, tier: 'digest', state: 'open', storyId: story.id, sources: [{ articleId, revisionId: 'r', title: SHARED, publisher: 'kcbx.org', url: 'https://kcbx.org/news/harbour-files', publishedAt: null, terms: [], addedAt: '' },
    { articleId: 'gone', revisionId: 'r', title: 'An older synthetic report', publisher: 'Old Post', url: 'https://old.example/1', publishedAt: '2026-12-01T00:00:00.000Z', terms: [], addedAt: '' }] } as unknown as Alert;
  assert.equal(publisherWords('14 independent publishers carry this story within 24 hours: kcbx-org, old-post, wvxu-org and 10 more.', alert.sources), '14 independent publishers carry this story within 24 hours: kcbx.org, Old Post, wvxu.org and 10 more.');
  assert.equal(publisherWords('The headline uses an urgent word (“killed”). Words alone never interrupt.', alert.sources), 'The headline uses an urgent word (“killed”). Words alone never interrupt.');
  assert.deepEqual([hasCoverage(alert), hasCoverage({ ...alert, kind: 'filing' }), hasCoverage({ ...alert, kind: 'dataset' }), hasCoverage({ ...alert, sources: [] })], [true, false, false, false]);

  // ---- The alert's story: its own reports and the others of the story, without a withdrawn one.
  const coverage = createAlertCoverage({ db: () => db, reads: () => ({ feedReferences: async inputs => store.resolveCanonicalFeedReferences(inputs) }) });
  const found = await coverage(alert) as unknown as Article[];
  assert.equal(found.length, 6);
  assert.deepEqual(found.slice(0, 2).map(item => [item.title, item.source]), [[SHARED, 'kcbx.org'], ['An older synthetic report', 'Old Post']], 'a report that the store does not know keeps what the alert holds');
  assert.ok(found.filter(item => item.canonicalRevisionId).length === 5);
  const withdrawn = await createAlertCoverage({ db: () => db, reads: () => ({ feedReferences: async inputs => inputs.map(() => ({ status: 'withdrawn' as const })) }) })(alert);
  assert.deepEqual(withdrawn, []);

  // ---- In Coverage Lens it is one story, in front, under the alert's title; the section's own group of it gives way.
  const group = alertStoryGroup({ alertId: 'a1', title: SHARED }, found);
  assert.equal(group.cluster!.id, 'alert-a1');
  assert.equal(group.cluster!.articleIds.length, 6);
  assert.equal(group.articles[0].title, SHARED, 'the report with the alert\'s title leads');
  const section = [{ id: 'live-1', title: SHARED, link: 'https://www.kcbx.org/news/harbour-files?utm_source=feed', source: 'KCBX', pubDate: new Date(now).toISOString(), contentSnippet: '', image: '' },
    { id: 'live-2', title: 'Orchard growers plan an autumn market', link: 'https://orchard.example/1', source: 'Orchard Daily', pubDate: new Date(now).toISOString(), contentSnippet: '', image: '' }] as Article[];
  const joined = withAlertStory({ layer: buildLocalNewsRouterLayer(section), articles: section }, group), stories = coverageStories(joined.layer, joined.articles);
  assert.deepEqual(stories.map(item => [item.leadTitle, item.publishers.length]), [[SHARED, 6], ['Orchard growers plan an autumn market', 1]]);
  assert.equal(openStory(stories, '', undefined, group.articles[0].id)?.id, 'alert-a1');
  // The feed groups the alert's report with those of other publishers, in a section that is not on screen: they join it.
  const live = (id: string, source: string, title: string): Article => ({ id, title, link: `https://${id}.example/1`, source, pubDate: new Date(now).toISOString(), contentSnippet: '', image: '' }) as Article;
  const pool = [section[0], live('more-1', 'Second Post', 'Harbour files: who sues first'), live('more-2', 'Third Post', 'After the harbour files, the courts'), live('apart', 'Fourth Post', 'A library opens')], base = buildLocalNewsRouterLayer(pool);
  const grouped = { ...base, clusters: [{ ...base.clusters[0], id: 'c1', articleIds: ['live-1', 'more-1', 'more-2'] }, { ...base.clusters[0], id: 'c2', articleIds: ['apart'] }] };
  const fuller = withAlertStory({ layer: buildLocalNewsRouterLayer([section[1]]), articles: [section[1]] }, group, { layer: grouped, articles: pool }), full = coverageStories(fuller.layer, fuller.articles);
  assert.deepEqual(full.map(item => [item.id, item.leadTitle, item.publishers.length]), [['alert-a1', SHARED, 8], [full[1].id, 'Orchard growers plan an autumn market', 1]], 'one story, once, with its other publishers; nothing else of the other section comes along');
  assert.equal(full[0].records.filter(item => item.link.includes('kcbx.org')).length, 1, 'a report under two IDs stands once');
  const empty = withAlertStory({ layer: buildLocalNewsRouterLayer(section), articles: section }, { articles: [], cluster: null });
  assert.equal(empty.layer.clusters.length, 2);

  // ---- The way back: a story shows the alert that stands on one of its reports.
  const links = alertStoryLinks([alert, { ...alert, id: 'log', tier: 'log' }, { ...alert, id: 'gone', state: 'dismissed' }, { ...alert, id: 'data', kind: 'dataset' }] as Alert[]);
  assert.deepEqual(links.map(item => item.id), ['a1']);
  const alertOf = alertFinder(links);
  assert.equal(alertOf([section[0]])?.id, 'a1', 'the same address under another ID');
  assert.equal(alertOf([{ ...section[1], canonicalArticleId: articleId }])?.id, 'a1');
  assert.equal(alertOf([section[1]]), undefined);
  console.log('alertCoverage: ok');
} finally { (store as unknown as { close?(): void }).close?.(); fs.rmSync(directory, { recursive: true, force: true }); }
