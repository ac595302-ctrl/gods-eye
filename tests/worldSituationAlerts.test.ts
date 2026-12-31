import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createAlertEngine } from '../src/features/alerts/server/alertEngine';
import { createAlertDelivery, webhookRequest } from '../src/features/alerts/server/alertDelivery';
import { isSituationAlert, matchesAlertRuleId, matchesStoryRuleId } from '../src/features/alerts/shared/alertTypes';
import { alertHandOffText, alertGrokBotText, digestMarkdown } from '../src/features/alerts/runtime/alertsClient';
import { alertRecordContent } from '../src/features/alerts/server/alertMemory';
import { checkedAlertArticles, placeAlertArticles } from '../src/features/alerts/server/alertPlaces';
import { alertRuleInputSchema, matchAlertRule, type AlertArticle } from '../src/features/alerts/server/alertRules';
import type { AlertRuleInput } from '../src/features/alerts/shared/alertTypes';
import { ARTICLE_PLACE_RESOLVER_VERSION, ARTICLE_PLACE_SCHEMA, type ArticlePlaceResult } from '../src/features/world-map/runtime/geographic-data/articlePlace';
import { captureWorldScene, worldSceneChangedAt } from '../src/features/world-map/ui/worldScenes';
import { situationAlertSeed } from '../src/features/world-map/ui/situationAlert';
import { extractNewsGeoPointBatch, mergeNewsGeoPoints } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
import { isSituationStory } from '../src/features/world-map/ui/situation';
import { situationStart } from '../src/features/world-map/contracts/situationStart';

// Fully synthetic canonical News signals, local place service and isolated Alerts file. No provider,
// model, delivery, app profile or real source is involved.
const now = Date.parse('2026-12-27T10:00:00.000Z');
const at = new Date(now).toISOString();
const area = { west: 178, east: -178, south: -19, north: -15 };
const scene = captureWorldScene('Date line harbours', { camera: { lat: -17, lng: 180 }, layers: {}, cameras: [] }, {
  area, createdAt: at, words: ['Port closed', '港'], question: 'Do not copy this operator question', answer: 'yes', checkedAt: at,
  verified: [{ id: 'operator-mark', title: 'Private note stays with the view', at }],
});
const seed = situationAlertSeed(scene);
assert.deepEqual(seed, { name: scene.name, keywords: [], situation: {
  viewId: scene.id, revision: worldSceneChangedAt(scene), area, words: ['Port closed', '港'],
} });
assert.equal(JSON.stringify(seed).includes('operator'), false);
assert.throws(() => situationAlertSeed({ ...scene, watch: undefined }), /Watch a saved/);
const draft: AlertRuleInput = { ...seed, match: 'any', agent: 'intel-search', enabled: true, notifyAt: 'digest',
  sendTo: [], instructions: '', topics: [], publishers: [] };
assert.ok(alertRuleInputSchema.safeParse(draft).success);
for (const invalid of [
  { ...draft, keywords: ['Port closed'] },
  { ...draft, sendTo: [{ channelId: 'webhook', minTier: 'digest' }] },
  { ...draft, situation: { ...seed.situation, area: { ...area, west: 181 } } },
  { ...draft, situation: { ...seed.situation, words: ['!?'] } },
  { ...draft, situation: { ...seed.situation, words: Array(13).fill('Port') } },
  { ...draft, situation: { ...seed.situation, answer: 'yes' } },
  { ...draft, situation: undefined }, // losing the scope can never degrade to an unrestricted rule
]) assert.equal(alertRuleInputSchema.safeParse(invalid).success, false);
const article = (n: number, title = 'Port closed after a storm'): AlertArticle => ({
  articleId: 'news_article_a' + n, revisionId: 'news_revision_r' + n, publisher: 'Synthetic Wire ' + n, topic: 'WORLD',
  url: 'https://news.example/' + n, title, summary: 'Ferries have stopped.', publishedAt: at,
});
const located = (n: number, lng: number, title?: string): AlertArticle => {
  const row = article(n, title);
  return { ...row, place: { articleId: row.articleId, revisionId: row.revisionId, lat: -17, lng, label: 'Island harbour', precision: 'city' } };
};

const east = located(1, 179), west = located(2, -179);
assert.deepEqual(matchAlertRule(draft, east), ['Port closed']);
assert.deepEqual(matchAlertRule(draft, west), ['Port closed']);
assert.deepEqual(matchAlertRule(draft, located(3, -180, '港')), ['港']);
assert.deepEqual(matchAlertRule(draft, located(4, 180)), ['Port closed']);
for (const excluded of [
  article(1), located(3, 10), located(3, 181), located(3, NaN), located(3, 179, 'Reported today'),
  { ...east, title: 'Port', summary: 'closed' },
  { ...east, revisionId: 'news_revision_later' }, { ...east, articleId: 'news_article_another' },
  { ...east, privateSourceType: 'email' }, { ...east, privateSourceType: 'twitter' }, { ...east, modelGenerated: true },
  { ...east, url: 'https://news.example/read?redirect=%2Fpath%3Fcode%3Dsynthetic' },
  { ...east, url: '' }, { ...east, articleId: 'connector_post' },
]) assert.equal(matchAlertRule(draft, excluded), null);
const regional = { ...draft, situation: { ...seed.situation!, words: [] } };
assert.deepEqual(matchAlertRule(regional, located(3, 179, 'Weather report')), []);
assert.equal(matchAlertRule(regional, located(3, 10, 'Weather report')), null);
assert.deepEqual(matchAlertRule({ ...draft, situation: { ...seed.situation!, words: ['Island harbour'] } }, east), ['Island harbour']);

// The same place service that supplies World Map must resolve the exact article edition. No older,
// ambiguous, unrelated or private inputs can create evidence. Only canonical revision keys are sent.
const placed: ArticlePlaceResult = {
  schemaVersion: ARTICLE_PLACE_SCHEMA, resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION, inputDigest: 'fixture',
  basis: 'source_supported_place_mention', eventLocation: false, status: 'resolved',
  place: { lat: -17, lng: 179, region: 'asia-pacific', precision: 'city', confidence: 0.82, label: 'Island harbour',
    evidence: ['title'], spans: [], method: 'deterministic' },
};
const candidates = [article(1), article(2), article(3), article(4), { ...article(5), privateSourceType: 'email' }];
const answers = await placeAlertArticles(candidates, async requests => {
  assert.deepEqual(requests.map(item => [item.key, item.revisionId]), candidates.slice(0, 4).map(item => [item.revisionId, item.revisionId]));
  return {
    [article(1).revisionId]: placed,
    [article(2).revisionId]: { ...placed, status: 'needs-review' },
    [article(3).revisionId]: { ...placed, resolverVersion: 'obsolete' },
    [article(4).revisionId]: { ...placed, status: 'unresolved', place: undefined },
  };
});
assert.deepEqual(answers.map(row => row.place), [east.place, undefined, undefined, undefined, undefined]);

// Wire provenance survives the map projection and independent merging in either order.
const wires = [
  { id: 'private', sourceType: 'twitter' as const },
  { id: 'generated', sourceType: 'news' as const, metadata: { generatedBy: 'model', epistemicStatus: 'model_generated' } },
  { id: 'fixture', sourceType: 'news' as const, metadata: { fixture: true } },
  { id: 'clean', sourceType: 'news' as const },
].map(item => ({ ...item, title: east.title, source: item.id, timestamp: now, url: east.url, summary: item.id + ' details' }));
const points = extractNewsGeoPointBatch({ flashEvents: wires, places: new Map(wires.map(item => ['flash:' + item.id, placed])) });
assert.equal(points.length, 4);
for (const order of [points, [...points].reverse()]) {
  const merged = mergeNewsGeoPoints([], order);
  assert.deepEqual(merged.filter(isSituationStory).map(point => point.summary), ['clean details']);
  for (const point of merged.filter(point => !isSituationStory(point))) {
    assert.equal(situationStart('story', { lat: -17, lng: 179, label: 'Island harbour' }, point), null);
  }
}

// A failed place read or partial reply retries only missing editions. A definite no-place
// is final. Even if the service stays down, each text rule gets one copy of each report.
{
  const read = (batch: readonly AlertArticle[]) => batch.map(({ place: _, ...item }) => item);
  let attempts = 0;
  const checked = await checkedAlertArticles([east, west], { read, places: async requests => {
    attempts++;
    if (attempts === 1) throw Error('transient');
    if (attempts === 3) return {};
    return Object.fromEntries(requests.map(item => [item.key, placed]));
  } });
  assert.deepEqual([checked.articles.map(item => item.place?.revisionId), checked.missed, attempts], [[east.revisionId, west.revisionId], 0, 4]);
  let negatives = 0;
  const absent = await checkedAlertArticles([east], { read, places: async () => {
    negatives++;
    return { [east.revisionId]: { ...placed, status: 'unresolved', place: undefined } };
  } });
  assert.deepEqual([negatives, absent.missed, absent.articles[0].place], [1, 0, undefined]);
  const missed = await checkedAlertArticles([east], { read, places: async () => ({}) });
  assert.deepEqual([missed.missed, missed.articles], [1, [article(1)]]);
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'world-map-alerts-'));
try {
  const make = () => createAlertEngine({ file: path.join(directory, 'fixture.json'), now: () => now, story: () => ({
    id: 'story-one', label: 'Storm delays ferries', topic: 'WORLD', firstSeenAt: at,
    publishers: [{ name: 'Example Wire', firstSeenAt: at }],
  }) });
  const engine = make();
  const { RulesPage } = await import('../src/features/alerts/ui/AlertRulesView');
  const render = () => renderToStaticMarkup(createElement(RulesPage, {
    view: 'new', seed, dataSeed: null, snapshot: engine.snapshot(), openWindow: () => undefined,
    market: { data: null, error: '', refresh() {} }, onView() {},
  }));
  const html = render();
  assert.match(html, /Save and enable rule/);
  assert.match(html, /across the date line/);
  assert.match(html, /Port closed/);
  assert.doesNotMatch(html, /Do not copy this operator question|Private note stays/);
  assert.equal(engine.rules().length, 0, 'opening the composer creates no rule');
  const calls: string[] = [];
  engine.onEvent(event => { calls.push(event.type); assert.deepEqual(event.sendTo, []); });
  const saved = engine.putRule(null, draft);
  assert.equal(engine.hasSituationRules(), true);
  assert.deepEqual(calls, []);
  assert.match(render(), /saved rule is on/);
  assert.throws(() => engine.putRule(null, draft), /already watches/);
  assert.throws(() => engine.putRule(saved.id, { ...draft, situation: undefined, keywords: ['Port closed'] }), /different situation/);
  assert.equal(engine.preview(draft, [east, west, located(4, 0), article(1)]).matched, 2);
  assert.equal(engine.alerts().length, 0, 'preview never creates an alert');
  assert.deepEqual(engine.evaluate(located(4, 0)), []);
  assert.equal(engine.evaluate(east).length, 1);
  assert.deepEqual(engine.evaluate(east), []);
  engine.evaluate(west);
  assert.equal(engine.alerts().length, 1, 'one alert for one canonical story');
  const alert = engine.alerts()[0];
  assert.equal(alert.sourceCount, 2);
  const record = alertRecordContent(alert, []);
  assert.deepEqual(record.data.sources.map(source => source.revisionId), [west.revisionId, east.revisionId]);
  assert.deepEqual(record.data.sources[0].situation, { viewId: scene.id, revision: worldSceneChangedAt(scene), place: west.place });
  assert.deepEqual(record.data.sources[0].terms, ['Port closed']);
  assert.deepEqual(calls, ['created', 'updated']);
  engine.flushNow();
  const restored = make();
  assert.deepEqual(restored.rules()[0].situation, seed.situation);
  assert.deepEqual(restored.alerts()[0].sources[0].situation?.place, west.place);
  const disabled = restored.putRule(saved.id, { ...draft, expectedUpdatedAt: saved.updatedAt, enabled: false });
  assert.equal(restored.hasSituationRules(), false);
  assert.notEqual(disabled.updatedAt, saved.updatedAt, 'settings version advances even within one clock tick');
  for (const stale of [{ ...draft, notifyAt: 'off' as const }, { ...draft, enabled: true }]) {
    assert.throws(() => restored.putRule(saved.id, { ...stale, expectedUpdatedAt: saved.updatedAt }), /settings changed/);
  }
  assert.equal(restored.rule(saved.id)?.enabled, false);
  assert.deepEqual(restored.evaluate(located(6, 179)), []);
  const next = restored.putRule(saved.id, { ...draft, expectedUpdatedAt: disabled.updatedAt,
    situation: { ...seed.situation!, words: ['Storm'], revision: seed.situation!.revision + 1 } });
  assert.equal(next.id, saved.id);
  assert.equal(restored.rules().length, 1);
  assert.throws(() => restored.putRule(saved.id, draft), /changed in another window/);
  assert.equal(restored.deleteRule(saved.id), true);
  assert.deepEqual(restored.alerts(), [], 'a single publisher never triggered the developing rule');
  restored.flushNow();

  // Only an actual independent match keeps an alert alive after the first trigger is deleted.
  for (const storyFirst of [false, true]) {
    const file = path.join(directory, 'shared-story-' + storyFirst + '.json');
    const grouped = () => createAlertEngine({ file, now: () => now, story: () => ({
      id: 'shared', label: 'Storm delays', topic: 'WORLD', firstSeenAt: at,
      publishers: Array.from({ length: 5 }, (_, i) => ({ name: 'Publisher ' + i, firstSeenAt: at })),
    }) });
    const original = grouped();
    if (storyFirst) original.evaluate(east);
    const scope = original.putRule(null, draft);
    original.evaluate(west);
    const [before] = original.alerts();
    assert.equal(before.kind, storyFirst ? 'developing' : 'rule');
    const page = renderToStaticMarkup(createElement(RulesPage, {
      view: 'story:developing', seed: null, dataSeed: null, snapshot: original.snapshot(), openWindow: () => undefined,
      market: { data: null, error: '', refresh() {} }, onView() {},
    }));
    assert.equal(page.match(/Last alert /g)?.length, 2, 'both rules show activity before either one is deleted');
    const legacy = { ...before, matchedStoryRuleIds: undefined, storyRuleId: undefined };
    assert.equal(matchesStoryRuleId(legacy, 'developing'), storyFirst, 'only legacy developing alerts fall back to the original rule');
    assert.equal(matchesStoryRuleId(legacy, 'other'), false);
    original.flushNow();

    const reopened = grouped(), events: string[] = [];
    reopened.onEvent(event => { events.push(event.type); });
    assert.equal(storyFirst ? reopened.deleteStoryRule('developing') : reopened.deleteRule(scope.id), true);
    assert.deepEqual(events, [], 'deleting a rule does not reannounce a shared alert');
    const surviving = reopened.alert(before.id)!;
    assert.equal(surviving.kind, storyFirst ? 'rule' : 'developing');
    assert.equal(surviving.ruleId, storyFirst ? scope.id : null);
    assert.equal(surviving.storyRuleId, storyFirst ? undefined : 'developing');
    assert.equal(surviving.ruleName, storyFirst ? scope.name : 'Developing story');
    assert.deepEqual(surviving.situationMatches, before.situationMatches);
    assert.ok(isSituationAlert(surviving));
    assert.deepEqual(reopened.matches(), []);
    assert.deepEqual(reopened.rankable(0, 20), []);
    reopened.evaluate(located(3, 179));
    assert.deepEqual(reopened.alerts().map(alert => alert.id), [before.id]);
    assert.equal(storyFirst ? reopened.deleteRule(scope.id) : reopened.deleteStoryRule('developing'), true);
    reopened.flushNow();
    assert.deepEqual(grouped().alerts(), [], 'deleting the final trigger removes its alert');
  }

  // Both insertion orders. The operator's confidential filter is an inferred place name
  // absent from the publication. Only the unrelated public rule can authorize its own hook.
  for (const localFirst of [false, true]) {
    const file = path.join(directory, 'merged-' + localFirst + '.json');
    const grouped = () => createAlertEngine({ file, now: () => now, seal: text => text, open: text => text,
      story: () => ({ id: 'shared', label: 'Storm delays', topic: 'WORLD', firstSeenAt: at,
        publishers: Array.from({ length: 8 }, (_, i) => ({ name: 'Publisher ' + i, firstSeenAt: at })) }) });
    const owner = grouped(), sent: string[] = [];
    const dispatcher = createAlertDelivery({ engine: owner, now: () => now, fetch: (async (url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return { response: new Response(null, { status: 204 }), finalUrl: url };
    }) as never });
    const hook = owner.addChannel({ kind: 'webhook', format: 'json', label: 'Ordinary', url: 'https://hooks.example/fixture' });
    const route = { channelId: hook.id, minTier: 'digest' as const };
    const ordinary = () => owner.putRule(null, { ...draft, situation: undefined, name: 'Public rule', keywords: ['storm'], sendTo: [route] });
    if (!localFirst) ordinary();
    const one = owner.putRule(null, { ...draft, name: 'Confidential rule one', situation: { ...seed.situation!, words: ['Island harbour'] } });
    const two = owner.putRule(null, { ...regional, name: 'Confidential rule two', situation: { ...regional.situation, viewId: crypto.randomUUID() } });
    if (localFirst) ordinary();
    owner.evaluate(east);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(sent.length, 1);
    assert.match(sent[0], /Public rule/);
    const joined = owner.alerts()[0];
    const body = JSON.parse(sent[0]);
    const { id, ...fields } = body.alert;
    // A public UUID can contain "-179". Check it against the alert, then inspect the rest
    // for coordinates of either sign, including the actual eastern fixture longitude.
    assert.equal(id, joined.id);
    assert.doesNotMatch(JSON.stringify({ ...body, alert: fields }), /179|-17\b/);
    for (const secret of ['Confidential', 'Island harbour', one.id, two.id, scene.id, east.articleId, east.revisionId]) {
      assert.equal(sent[0].includes(secret), false, 'local Situation details must stay out of the public webhook');
    }
    assert.equal(owner.alerts().length, 1);
    assert.ok(isSituationAlert(joined));
    assert.ok(matchesAlertRuleId(joined, one.id) && matchesAlertRuleId(joined, two.id));
    assert.equal(joined.situationMatches?.length, 2);
    assert.deepEqual(owner.matches(), [], 'the agent connector excludes local rules');
    assert.deepEqual(owner.rankable(0, 20), [], 'the model and personal ranking queue excludes local rules');
    assert.throws(() => alertHandOffText(joined), /this computer/);
    assert.throws(() => alertGrokBotText(joined), /this computer/);
    assert.throws(() => webhookRequest('json', 'https://hooks.example/fixture', joined), /this computer/);
    assert.equal(digestMarkdown([joined], new Date(now), { forModels: true }).count, 0);
    assert.equal(digestMarkdown([joined], new Date(now)).count, 0);
    await dispatcher.deliver(joined.id, hook.id, 'operator');
    assert.equal(sent.length, 1);
    const nextEdition = { ...east, revisionId: 'news_revision_edition2',
      place: { ...east.place!, revisionId: 'news_revision_edition2', label: 'Another town' } };
    owner.evaluate(nextEdition);
    owner.evaluate(nextEdition);
    owner.flushNow();
    const loaded = grouped().alerts()[0];
    assert.equal(loaded.sourceCount, 1);
    const matches = loaded.situationMatches!;
    assert.equal(matches.length, 3, 'one matching edition for first rule and two for second');
    assert.equal(matches.find(item => item.ruleId === one.id)?.place.revisionId, east.revisionId);
    assert.ok(matches.some(item => item.ruleId === two.id && item.place.revisionId === nextEdition.revisionId));
    assert.equal(sent.length, 1);
    dispatcher.stop();
  }
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
console.log('Situation Alerts composer, source gating, area, matching, grouping and lifecycle passed.');
