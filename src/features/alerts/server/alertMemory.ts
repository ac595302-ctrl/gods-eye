import { withoutMarketReasons } from './alertMarketScope';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import { appDataSourceId, planAppMemoryWrite } from '../../../platform/memory/adapter/appDataAdapter';
import { createWorldMemoryIngressEnvelope } from '../../unified-memory/runtime/worldMemoryIngressIdentity';
import { ALERT_TIER_LABEL, alertTotal, IMPORTANCE_WORDS } from '../shared/alertRanking';
import type { Alert, AlertAction } from '../shared/alertTypes';
import type { AlertEngine } from './alertEngine';
import { datasetAlertLines } from '../shared/datasetAlertText';
import { isSituationAlert, localAlertRefusal } from '../shared/alertTypes';
import type { CanonicalParentPin } from '../../../shared/canonicalParentPins';
import { socialPostPlaceKey } from '../../world-map/runtime/geographic-data/mediaPlaces';

/** Alerts in Unified Memory (7 Dec 2026). Every alert at Digest or Interrupt is retained as one canonical "Alert" record:
 * its tier, score, the signals that fired, the reports it stands on (linked as parents by their canonical article
 * records), the operator's decisions and the deliveries. A change (a new report, a higher tier, a decision) writes a new
 * revision of the same record, so Intel Search, the Library and Neural Map read one alert, not copies.
 * A data rule's alert (F-407 A4) links its dataset's record as its parent and carries the rows it stands on; it takes
 * the dataset's grant: kept from cloud models when the dataset is, kept from every model when it stays on this computer.
 * Bounds: changes are gathered and written at most every 20 seconds, 20 alerts per write, 200 new records a day (more
 * wait for the next day, at most 500); a log entry is never retained. Writes run on the server's Memory writer, the only writer. */
export const ALERTS_FEATURE = 'alerts';
const FLUSH_MS = 20_000, PER_FLUSH = 20, PER_DAY = 200, WAITING_MAX = 500;

/** A policy meet with no Alerts access cannot be advertised as an Alerts
 * Memory record. The checked public-news projection can still drive the local
 * rule; this does not add an application to its source's policy. */
export function alertParentSourcesAllowAlerts(sources: readonly {policy?: unknown}[]): boolean {
  return sources.length > 0 && sources.every(source => {
    const policy = source.policy as {allowedApplications?: unknown} | undefined;
    return Array.isArray(policy?.allowedApplications) && policy.allowedApplications.includes('alerts');
  });
}

export function alertRecordContent(input: Alert, history: AlertAction[]) {
  const alert=withoutMarketReasons(input);
  const tierLabel = ALERT_TIER_LABEL[alert.tier];
  const why = [...alert.signals.slice(0, 3), ...(alert.personal?.signals || []).slice(0, 2)].map(signal => signal.text).join(' ');
  // One model's opinion: marked as that, never as evidence or a report.
  const opinion = alert.judgement ? ` A model's opinion, not evidence (${alert.judgement.model}): ${IMPORTANCE_WORDS[alert.judgement.importance]}. ${alert.judgement.reason}` : '';
  return {
    title: `${tierLabel}: ${alert.title}`.slice(0, 500),
    description: (alert.desk ? `${tierLabel} desk alert. ${alert.desk.reason} · ${alert.desk.provider} · observed ${alert.desk.observedAt}.` : alert.dataset ? `${tierLabel} alert from the data rule “${alert.ruleName}”. ${why}\n${datasetAlertLines(alert, 6).join('\n')}`
      : `${tierLabel} alert${alert.ruleName ? ` from “${alert.ruleName}”` : ''}, score ${alertTotal(alert)} of 100. ${why} ${alert.sourceCount} report${alert.sourceCount === 1 ? '' : 's'}.${opinion}`).slice(0, 2000),
    data: {
      schema: 'gods-eye.alert-record.v1', alertId: alert.id, kind: alert.kind, title: alert.title, tier: alert.tier, tierLabel, score: alert.score,
      rankingVersion: alert.rankingVersion, signals: alert.signals, ruleTier: alert.ruleTier || alert.tier, ...(alert.personal ? { personal: alert.personal } : {}), ...(alert.judgement ? { judgement: { ...alert.judgement, basis: 'model_opinion' } } : {}), ruleName: alert.ruleName, storyId: alert.storyId, topic: alert.topic,
      sources: alert.sources.map(source => ({ articleId: source.articleId, revisionId: source.revisionId, title: source.title, publisher: source.publisher, url: source.url, publishedAt: source.publishedAt,
        ...(source.situation ? { situation: source.situation, terms: source.terms } : {}), ...(source.socialPost ? { socialPost: source.socialPost } : {}) })),
      ...(alert.dataset ? { dataset: alert.dataset } : {}),
      ...(alert.desk ? { desk: alert.desk } : {}),
      ...(alert.situationMatches?.length ? { situationMatches: alert.situationMatches } : {}),
      sourceCount: alert.sourceCount, state: alert.state, feedback: alert.feedback || null, createdAt: alert.createdAt, updatedAt: alert.updatedAt,
      deliveries: alert.deliveries.map(item => ({ channelId: item.channelId, kind: item.kind, at: item.at, outcome: item.outcome })),
      decisions: history.filter(item => item.actor === 'operator').slice(0, 20).map(item => ({ action: item.action, at: item.at, detail: item.detail || null })),
    },
  };
}

/** refusal: the operator's Settings › Memory switch for Alerts (serverContributionRefusal); a refused alert stays in the list. */
export function createAlertMemory(deps: { engine: AlertEngine; store: () => IntelRuntimeStore; now?: () => number; refusal?: (sourceApp: string) => string | null; datasetRecord?: (datasetId: string) => string | undefined; perDay?: number }) {
  const now = deps.now || Date.now, perDay = deps.perDay ?? PER_DAY;
  const queued = new Set<string>();
  // New alerts over the day's bound wait for the next day; before 18 Dec 2026 they were never kept. At most the engine's
  // own bound of kept alerts wait; the oldest is let go first and counted.
  const waiting = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null, dayTimer: ReturnType<typeof setTimeout> | null = null;
  let day = '', written = 0, letGo = 0;
  const rollDay = () => {
    const today = new Date(now()).toISOString().slice(0, 10);
    if (today === day) return;
    day = today; written = 0;
    // The alerts that waited go first: they are older than anything queued today.
    const next = [...waiting, ...queued];
    queued.clear(); waiting.clear();
    for (const id of next) queued.add(id);
  };
  const wakeTomorrow = () => {
    if (dayTimer) return;
    const tomorrow = Date.parse(new Date(now()).toISOString().slice(0, 10)) + 86_400_000;
    dayTimer = setTimeout(() => { dayTimer = null; rollDay(); if (queued.size) schedule(); }, Math.max(1_000, tomorrow - now() + 1_000));
    dayTimer.unref?.();
  };
  const parentsOf = (alert: Alert): string[] => {
    if (alert.desk) return alert.desk.objectId ? [alert.desk.objectId] : [];
    if (alert.dataset) { const record = deps.datasetRecord?.(alert.dataset.datasetId); return record ? [record] : []; }
    try {
      const db = (deps.store() as unknown as { db: import('better-sqlite3').Database }).db;
      const read = db.prepare("SELECT id FROM intel_world_memory_objects WHERE canonical_key = ? AND deleted_at IS NULL LIMIT 1");
      return alert.sources.flatMap(source => {
        const key = source.socialPost ? socialPostPlaceKey({ id: source.socialPost.postId }) : `upstream:evidence:canonical-news-article:${source.articleId.toLowerCase()}`;
        const row = read.get(key) as { id?: string } | undefined;
        if (!row?.id) return [];
        if (source.socialPost) {
          const [parent] = deps.store().parentRecordPolicies([row.id]);
          if (!parent?.live || !alertParentSourcesAllowAlerts(parent.sources)) return [];
        }
        return [row.id];
      });
    } catch { return []; }
  };
  const retain = (alert: Alert) => {
    rollDay();
    if (!alert.memory && written >= perDay) {
      waiting.add(alert.id);
      if (waiting.size > WAITING_MAX) { waiting.delete(waiting.values().next().value!); letGo += 1; }
      wakeTomorrow();
      return;
    }
    if (deps.refusal?.(ALERTS_FEATURE)) return;
    const revision = (alert.memory?.revision || 0) + 1;
    const content = alertRecordContent(alert, deps.engine.history(alert.id, 40));
    const situationPins = [...(alert.situationMatches || []).flatMap(match => match.parent ? [match.parent] : []),
      ...alert.sources.flatMap(source => source.situation?.parent ? [source.situation.parent] : [])];
    let pins: CanonicalParentPin[] | undefined;
    if (situationPins.length) {
      const byId = new Map<string, CanonicalParentPin>();
      for (const pin of situationPins) {
        const previous = byId.get(pin.objectId);
        if (previous && JSON.stringify(previous) !== JSON.stringify(pin)) throw Error('Situation revisions require separate retained alerts.');
        byId.set(pin.objectId, pin);
      }
      // A pinned situation alert must not drop a publication parent or replace
      // the edition it actually matched with a newer article projection.
      const ids = parentsOf(alert);
      if (ids.length !== alert.sources.length) throw Error('An alert source has no canonical parent.');
      for (const [index, id] of ids.entries()) {
        const object = deps.store().getWorldMemoryObject(id);
        if (!object || object.metadata.canonicalRevisionId !== alert.sources[index].revisionId) throw Error('An alert article edition changed.');
        const [parent] = deps.store().parentRecordPolicies([id]);
        if (!parent?.live || !parent.sources.length) throw Error('An alert article is unavailable.');
        if (!alertParentSourcesAllowAlerts(parent.sources)) throw Error('An alert article does not grant Alerts access for a retained derivative.');
        const pin = { objectId: id, revision: parent.revision, sources: parent.sources.map(source => ({ sourceId: source.sourceId, version: source.version })) };
        const previous = byId.get(id);
        if (previous && JSON.stringify(previous) !== JSON.stringify(pin)) throw Error('Alert parents conflict.');
        byId.set(id, pin);
      }
      pins = [...byId.values()];
    }
    if (alert.desk?.objectId) {
      const [parent]=deps.store().parentRecordPolicies([alert.desk.objectId],{completeSourceBudget:128});
      if(!parent?.live || !alertParentSourcesAllowAlerts(parent.sources)) return;
      // Retained observations point to the exact provider receipt even as a scoreboard's game record evolves.
      if(alert.desk.sourceId && !parent.sources.some(source=>source.sourceId===alert.desk!.sourceId&&(!alert.desk!.sourceHash||source.version===alert.desk!.sourceHash))) return;
    }
    const plan = planAppMemoryWrite(ALERTS_FEATURE, {
      id: alert.id, type: 'alert', scope: `${ALERTS_FEATURE}:${alert.id}`, timestamp: now(), content,
      memoryContract: { record: 'alert', labels: ['Alerts', content.data.tierLabel, ...(alert.topic ? [alert.topic] : []), ...(alert.dataset ? ['Live dataset'] : []), ...(alert.desk ? [alert.desk.desk==='sports'?'Sports Desk':'Stock Desk'] : [])],
        ...(pins ? { parentRecordPins: pins } : { parentRecordIds: [...new Set(parentsOf(alert))] }),
        ...(alert.dataset && alert.dataset.sensitivity !== 'normal' ? { sensitivity: alert.dataset.sensitivity === 'private' ? 'sensitive' as const : 'restricted' as const } : {}),
        // A copied local filter never inherits a public article's model or export permission.
        ...(localAlertRefusal(alert) ? { sensitivity: 'restricted', policy: { modelProcessing: 'prohibited', exportPolicy: 'prohibited' } }
          : { policy: { modelProcessing: alert.dataset && alert.dataset.sensitivity !== 'normal' ? 'local_only' : 'allowed' } }) },
    } as any);
    if (plan.mode !== 'retained') return; // The operator's Memory setting for Alerts declined it; the alert stays in the list.
    plan.packet.metadata = { ...plan.packet.metadata, personalListFree:true, ...(pins?{linkedSituationAlert:true}:{}) };
    const result = deps.store().retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet, { sourceRevisionNumber: now() })) as { objectId?: string; skipped?: true };
    if ('skipped' in result && result.skipped) return;
    if (!alert.memory) written += 1;
    deps.engine.setMemory(alert.id, { sourceId: plan.packet.id || appDataSourceId(ALERTS_FEATURE, alert.id), ...(result.objectId ? { objectId: String(result.objectId) } : {}), retainedAt: new Date(now()).toISOString(), revision });
  };
  const flush = () => {
    timer = null;
    rollDay();
    for (const id of [...queued].slice(0, PER_FLUSH)) {
      queued.delete(id);
      const alert = deps.engine.rawAlert(id);
      if (!alert || alert.tier === 'log') continue;
      if (!deps.engine.situationAlertAvailable(alert)) continue;
      try { retain(alert); } catch { /* the next change of this alert tries again */ }
    }
    if (queued.size) schedule();
  };
  const schedule = () => { if (!timer) { timer = setTimeout(flush, FLUSH_MS); timer.unref?.(); } };
  const queue = (id: string) => { queued.add(id); schedule(); };
  const stop = deps.engine.onEvent(event => { if (event.alert.tier !== 'log') queue(event.alert.id); });
  return { queue, flushNow: flush, waiting: () => ({ count: waiting.size, letGo }),
    stop: () => { stop(); if (timer) clearTimeout(timer); if (dayTimer) clearTimeout(dayTimer); } };
}
