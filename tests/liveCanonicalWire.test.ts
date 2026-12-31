import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import type Database from 'better-sqlite3';
import type { Article } from '../src/store/useNewsStore';

const dir = await mkdtemp(path.join(os.tmpdir(), 'canonical-live-wire-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: dir, GODS_EYE_WORKSPACE_DB: path.join(dir, 'workspace.sqlite'),
  GODS_EYE_WORLD_MEMORY_DIR: path.join(dir, 'memory'), GODS_EYE_ENV_DIR: path.join(dir, 'env') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { onNewsRevisionCreated } = await import('../src/platform/memory/server/newsRevisionSignal');
const { committedAlertArticles } = await import('../src/features/alerts/server/alertPlaces');
const { createAlertEngine } = await import('../src/features/alerts/server/alertEngine');
const { createAlertMemory } = await import('../src/features/alerts/server/alertMemory');
const { BREAKING_RULE_ID, matchesAlertRuleId } = await import('../src/features/alerts/shared/alertTypes');
const { readLiveCanonicalFeedReferences } = await import('../src/platform/memory/server/canonicalFeedReferences');
const { mergeLiveWireArticles, buildGlobalFeedWireArticles } = await import('../src/features/global-feed/runtime/for-you/globalFeedWire');
const now = Date.now();
const before = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const owner = new IntelRuntimeStore(path.join(dir, 'workspace.sqlite'));
const db = (owner as unknown as { db: Database.Database }).db;
const signals: Parameters<Parameters<typeof onNewsRevisionCreated>[0]>[0][] = [];
const unsubscribe = onNewsRevisionCreated(article => signals.push(article));
const alerts = createAlertEngine({ file: path.join(dir, 'alerts.json'), now: () => now, factuality: () => 'very-high' });
const memory = createAlertMemory({ engine: alerts, store: () => owner, now: () => now });
const observe = (id: string, date: string | null, title: string, metadata: Record<string, unknown> = {}) =>
  owner.ingestCanonicalNewsObservation({ title, summary: 'Authorities reported damaged buildings in the Eastmoor region after the earthquake.',
    publisher: 'Example News', publishedAt: date, topic: 'WORLD', provider: 'rss', producerId: 'rss:fixture',
    url: 'https://example.test/report/' + id, metadata });

try {
  const freshest = observe('a', before(2), 'Breaking: authorities report earthquake damage in Eastmoor region');
  const revision = observe('a', before(1), 'Breaking: authorities confirm earthquake damage in Eastmoor region');
  const older = observe('b', before(45), 'Earlier report on damage to buildings');
  observe('missing', null, 'Undated article');
  observe('future', before(-60), 'Future publisher date');
  observe('private', before(0), 'Private report', { sourceType: 'email' });
  observe('generated', before(0), 'Generated report', { generatedBy: 'model' });
  observe('fixture', before(0), 'Fixture report', { fixture: true });
  const rejected = observe('withdrawn', before(0), 'Withdrawn report');
  owner.reviewCanonicalNewsProjection(rejected.projection.id, { decision: 'reject', reason: 'Synthetic fixture' });
  assert.throws(db.transaction(() => { observe('rollback', before(0), 'Uncommitted report'); throw Error('rollback'); }), /rollback/);
  owner.reviewCanonicalNewsProjection(revision.projection.id, { decision: 'approve' });
  owner.promoteCanonicalNewsProjection(revision.projection.id, {});
  const live = readLiveCanonicalFeedReferences(db, now);
  assert.deepEqual(live.map(ref => [ref.articleId, ref.revisionId, ref.date]), [
    [freshest.article.id, revision.revision.id, before(1)], [older.article.id, older.revision.id, before(45)],
  ], 'only current public dates, not observation time, private/fixture content or withheld editions');

  const candidates = committedAlertArticles(db, signals);
  for (const candidate of candidates) alerts.evaluate(candidate);
  const alert = alerts.alerts().find(item => item.sources.some(source => source.articleId === revision.article.id));
  assert.ok(alert && matchesAlertRuleId(alert, BREAKING_RULE_ID), 'the existing breaking rule evaluates the newest canonical article');
  assert.equal(alert.sources.filter(source => source.articleId === revision.article.id).length, 1);
  assert.equal(alert.sources.find(source => source.articleId === revision.article.id)?.revisionId, revision.revision.id);
  alerts.evaluate(candidates.find(item => item.revisionId === revision.revision.id)!);
  assert.equal(alerts.alerts().filter(item => item.sources.some(source => source.articleId === revision.article.id)).length, 1);
  memory.flushNow();
  assert.ok(alerts.alert(alert.id)?.memory?.objectId, 'an eligible alert is retained through the existing Alert Memory path');

  const card = (id: string, pubDate: string, link = 'https://example.test/' + id): Article =>
    ({ id, title: id, pubDate, link, source: 'Example', contentSnippet: '', image: '' });
  const stale = { ...card('stale', before(-500)), canonicalArticleId: revision.article.id };
  const canonical = { ...card('current', before(1), stale.link), canonicalArticleId: revision.article.id, canonicalRevisionId: revision.revision.id };
  const duplicate = { ...card('dup', before(0), stale.link) };
  const unrelated = card('unrelated', before(2));
  assert.deepEqual(mergeLiveWireArticles([stale, duplicate, unrelated], [canonical], [canonical]).map(article=>article.id), ['current', 'unrelated']);
  assert.deepEqual(mergeLiveWireArticles([stale, duplicate, unrelated], [canonical], []).map(article=>article.id), ['unrelated'], 'old copy cannot satisfy a changed scope');
  assert.deepEqual(buildGlobalFeedWireArticles([card('future', before(-60)), unrelated, card('undated', '')]).map(article=>article.id), ['unrelated', 'future', 'undated']);
  for (let i = 0; i < 160; i++) observe('private-'+i, before(0), 'Private admission '+i, { sourceType: 'email' });
  assert.deepEqual(readLiveCanonicalFeedReferences(db, now), live, 'policy exclusions do not displace eligible reporting');
  console.log('Live canonical wire: true date order, public current revision, exclusion, deduplication, existing breaking rule and retained alert.');
} finally {
  unsubscribe(); memory.stop(); alerts.flushNow(); owner.close(); await rm(dir, { recursive: true, force: true });
}
