import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAlertEngine } from '../src/features/alerts/server/alertEngine';
import { situationSourceAvailable, situationSourceMatches, situationAlertArticlesAvailable } from '../src/features/alerts/server/alertSituationSource';
import type { AlertSituation } from '../src/features/alerts/shared/alertTypes';
import { readMapSource } from '../src/features/report-studio/runtime/reportMapSource';
import { alertParentSourcesAllowAlerts } from '../src/features/alerts/server/alertMemory';

const id = randomUUID(), sourceId = 'wm_app_data_world-map-views_' + id, objectId = 'wmobj_' + 'a'.repeat(24);
const version = 'b'.repeat(64), at = new Date().toISOString(), revision = Date.parse(at);
const parent = { objectId, revision: 7, sources: [{ sourceId, version }] };
const area = { north: 10, south: 0, west: 0, east: 10 }, words = ['harbour'];
const scope: AlertSituation = { viewId: id, revision, area, words, parent };
const policy = { version: 1, approvedBy: 'server_policy_v1', approvedAt: at, sensitivity: 'internal', exportPolicy: 'restricted',
  retention: 'indefinite', allowedApplications: ['world-map-views', 'alerts'] };
const source = { id: sourceId, sourceApp: 'world-map-views', sourceKind: 'app_data', sensitivity: 'internal',
  contentHash: version, quarantineStatus: 'clear', metadata: { recordType: 'app_snapshot', policyEnvelope: policy } };
const object = { id: objectId, revision: 7, canonicalKey: 'source-record:' + sourceId, subtype: 'app_snapshot',
  quarantineStatus: 'clear', reviewStatus: 'verified', sensitivity: 'internal', metadata: { sourceApp: 'world-map-views',
    originSourceId: sourceId, librarySourceRevision: version, payloadNamespace: 'saved-file-' + version, labels: ['Situation'] } };
const scene = { id, version: 2, name: 'Harbour watch', savedAt: at, watch: { area, words, createdAt: at, verified: [] } };
const record = { object, selectedSource: sourceId, selectedSourceRecord: source, sources: [{ source }], sourceHasMore: false,
  sourceDataAvailable: true, sourceData: { content: { data: { schema: 'gods-eye.world-map-view.v1', scene } } } };
const owner = { parentRecordPolicies: () => [{ objectId, live: true, revision: 7, sensitivity: 'internal', sources: [{ sourceId, version }] }],
  getWorldMemorySourceById: () => source, readMemoryRecord: () => record } as never;
const fetcher = (async () => Response.json(record)) as typeof fetch;
await readMapSource(objectId, 'world-map-views', 'app_snapshot', new AbortController().signal, undefined, fetcher, 'world-map');
await assert.rejects(readMapSource(objectId, 'world-map-views', 'app_snapshot', new AbortController().signal, undefined, fetcher),
  'a World Map + Alerts grant does not silently authorize Report Studio');
assert.equal(situationSourceAvailable(scope, owner), true);
assert.equal(situationSourceMatches(scope, 'Harbour watch', owner), true);
assert.equal(situationSourceMatches({ ...scope, words: ['forged'] }, 'Harbour watch', owner), false);
assert.equal(situationSourceMatches(scope, 'Other name', owner), false);
policy.allowedApplications = ['world-map-views'];
assert.equal(situationSourceAvailable(scope, owner), false, 'a source-app-only grant does not authorize Alerts');
policy.allowedApplications.push('alerts');
assert.equal(alertParentSourcesAllowAlerts([{policy:{allowedApplications:['global-feed','neural-map','intel-search']}}]), false,
  'the public-news projection does not grant an Alerts Memory derivative');
assert.equal(alertParentSourcesAllowAlerts([{policy:{allowedApplications:['global-feed','alerts']}}]), true);
assert.equal(alertParentSourcesAllowAlerts([{policy:{allowedApplications:['alerts']}},{policy:{allowedApplications:[]}}]), false,
  'every parent source must allow the derivative');

const dir = await mkdtemp(path.join(os.tmpdir(), 'situation-alert-parent-'));
let live = true;
const engine = createAlertEngine({ file: path.join(dir, 'alerts.json'), now: () => revision,
  situationAvailable: () => live, situationMatches: () => live,
  story: () => ({ id: 'story', label: 'Harbour report', topic: 'WORLD', firstSeenAt: at,
    publishers: Array.from({ length: 8 }, (_, index) => ({ name: 'Publisher ' + index, firstSeenAt: at })) }) });
const draft = { name: 'Harbour watch', keywords: [], topics: [], publishers: [], match: 'any' as const,
  agent: 'intel-search' as const, instructions: '', enabled: true, notifyAt: 'digest' as const, sendTo: [], situation: scope };
try {
  assert.throws(() => engine.putRule(null, { ...draft, situation: { ...scope, parent: undefined } }), /confirmed situation/);
  const saved = engine.putRule(null, draft);
  const article = { articleId: 'news_article_1', revisionId: 'news_revision_1', title: 'Harbour open', summary: 'Harbour update',
    publisher: 'Synthetic Wire', publishedAt: at, url: 'https://example.org/harbour', topic: 'WORLD',
    place: { articleId: 'news_article_1', revisionId: 'news_revision_1', lat: 5, lng: 5, label: 'Harbour', precision: 'city' as const } };
  engine.evaluate(article);
  const alert = engine.rawAlert(engine.alerts()[0].id)!;
  assert.deepEqual(alert.situationMatches?.[0].parent, parent);
  const current = (refs: readonly import('../src/features/alerts/server/alertRules').AlertArticle[]) => refs.map(ref => ({ ...ref, revisionId:'news_revision_1' }));
  assert.equal(situationAlertArticlesAvailable(alert, current), true);
  assert.equal(situationAlertArticlesAvailable(alert, () => []), false, 'a withdrawn article cannot remain current');
  assert.equal(situationAlertArticlesAvailable(alert, refs => refs.map(ref => ({...ref,revisionId:'news_revision_2'}))), false, 'a later edition is not the matched edition');
  live = false;
  assert.equal(engine.rules()[0].situationBlocked, true);
  assert.doesNotMatch(JSON.stringify(engine.rules()), /Harbour watch|harbour/);
  assert.doesNotMatch(JSON.stringify(engine.alerts()), /Harbour open|Harbour watch|harbour/);
  assert.equal(engine.situationAlertAvailable(alert), false);
  assert.equal(engine.pauseSituationRule(saved.id), true);
  assert.equal(engine.rule(saved.id)?.enabled, false);
  const paused = engine.putRule(saved.id, { ...draft, enabled: false, expectedUpdatedAt: engine.rule(saved.id)!.updatedAt });
  assert.equal(paused.situationBlocked, true, 'the save response must enforce the same source grant as the list');
  assert.doesNotMatch(JSON.stringify(paused), /Harbour watch|harbour/);
  live = true;
  assert.equal(engine.rules()[0].situation?.parent?.objectId, objectId, 'pausing did not discard the saved parent');
} finally {
  engine.flushNow();
  await rm(dir, { recursive: true, force: true });
}
console.log('Situation alert parents require exact current payload and Alerts grants.');
