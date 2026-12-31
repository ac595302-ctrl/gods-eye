import { readPriceBars, type HistoryPacket } from '../../../../../stock-desk/shared/candleEvidence';
import type { WorldMemoryObject } from '../../../../../../types/worldMemory';
import type { IntelRuntimeStore } from '../../../../../../platform/memory/server/intelRuntimeStore';
import { cloudModelMayRead } from '../../../../../../platform/memory/server/worldMemoryReadPolicySql';
import type { AlertEngine } from '../../../../../alerts/server/alertEngine';
import { localAlertRefusal } from '../../../../../alerts/shared/alertTypes';
import { canonicalParentPinSchema } from '../../../../../../shared/canonicalParentPins';
import { createHash, randomUUID } from 'node:crypto';
import { APP_CONNECTION_SCOPE, createAppConnectorDriver, type AppCandleRange, type AppCandles, type AppRecordView, type AppMessageDraft } from './appDriver';
import { checkCitations, type CitationCheckDeps, type CitationReads } from '../../../../../../platform/citations/server/citationCheck';
import { ConnectorError, ConnectorNoEffectError } from '../../types';
import { studioReportSchema, type StudioReport } from '../../../../../report-studio/contracts/report';
import { studioReportFileItem } from '../../../../../report-studio/runtime/reportMemory';
import { planAppMemoryWrite } from '../../../../../../platform/memory/adapter/appDataAdapter';
import { createWorldMemoryIngressEnvelope } from '../../../../../unified-memory/runtime/worldMemoryIngressIdentity';
import type { MapPictureRequests } from '../../../../../world-map/server/mapPictureRequests';

/** The live dependencies of the God's Eye connector: Unified Memory reads under the cloud model rule, the shared alert
 * engine and the citation checks. The connection is the local app itself; its generation changes only with this contract. */
export const APP_CONNECTION = Object.freeze({ accountId: 'local-app', generation: 'godseye-app-v1', scopes: [APP_CONNECTION_SCOPE] });

type PolicyStore = Pick<IntelRuntimeStore, 'listWorldMemoryObjects' | 'getWorldMemoryObjectIdentity' | 'parentRecordPolicies'> & Partial<Pick<IntelRuntimeStore, 'retainLibraryCapture'>>;
/** Stock Desk's chart read (legacyRuntime readChartCandles): the same provider, rules and cache as its chart. */
export type ChartRead = (input: { symbol: string; resolution: string; from: number; to: number }, signal?: AbortSignal) => Promise<HistoryPacket>;
const CANDLE_WINDOWS: Record<AppCandleRange, { resolution: string; days: number }> = { '5m': { resolution: '5', days: 1 }, '1M': { resolution: 'D', days: 31 }, '6M': { resolution: 'D', days: 183 }, '52W': { resolution: 'D', days: 366 }, '5Y': { resolution: 'W', days: 1827 } };

/** An agent's candle request in Stock Desk's terms. The window ends on a five-minute boundary, so repeated calls share
 * Stock Desk's cache. At most the newest 400 candles return. */
export async function readAgentCandles(read: ChartRead, symbol: string, range: AppCandleRange, now = Date.now(), signal?: AbortSignal): Promise<AppCandles> {
  const window = CANDLE_WINDOWS[range], to = Math.floor(now / 300_000) * 300, from = to - window.days * 86_400;
  let raw: Awaited<ReturnType<ChartRead>>;
  try { raw = await read({ symbol, resolution: window.resolution, from, to }, signal); }
  catch (error) {
    signal?.throwIfAborted();
    const known = error as { chart?: string; statusCode?: number; message?: string };
    if (known?.chart === 'intraday' && known.statusCode === 404) return { symbol, range, source: 'Real-time intraday sources', retrievedAt: null, candles: [], note: String(known.message || 'No free real-time intraday source covers this symbol; delayed bars are never used.').slice(0, 400) };
    throw new ConnectorError('provider_error', 'The price source is unavailable. Retry later or choose another range.');
  }
  signal?.throwIfAborted();
  const checked = readPriceBars(raw);
  const candles = checked.rows.slice(-400).map(row => ({ t: row.time, o: row.open, h: row.high, l: row.low, c: row.close, v: row.volume }));
  const note = [checked.reason, checked.invalid ? `${checked.invalid} excluded rows.` : null,
    checked.conflicts ? `${checked.conflicts} conflicting times.` : null,
    checked.rows.length > 400 ? `Newest 400 of ${checked.rows.length} observations.` : null,
    raw?.volumeAvailable === false ? 'Volume unavailable.' : null, raw?.note].filter(Boolean).join(' ');
  return { symbol, range, source: String(raw?.source || 'Stock Desk price source').slice(0, 200), retrievedAt: typeof raw?.retrievedAt === 'string' ? raw.retrievedAt.slice(0, 40) : null,
    candles, note: note.slice(0, 400) || null };
}

/** A record an outside agent may read: public or internal itself, live, and every live source readable by a cloud
 * model (never restricted, never "no model", never private-and-local-only, never an expired grant). */
type Candidate = Pick<WorldMemoryObject,'id'|'sensitivity'> & Partial<Pick<WorldMemoryObject,'revision'|'canonicalKey'|'reviewStatus'|'quarantineStatus'|'deletedAt'>>;
function allowedParent(store: Pick<PolicyStore,'parentRecordPolicies'>, object:Candidate, observeInputs=false) {
  if (!['public','internal'].includes(object.sensitivity) || object.canonicalKey?.startsWith('operator-entity:') ||
      object.deletedAt || object.reviewStatus==='rejected' || (object.quarantineStatus && object.quarantineStatus!=='clear')) return null;
  try {
    const [parent]=store.parentRecordPolicies([object.id],{completeSourceBudget:2000,cloudAudience:'external-apps',observeInputs});
    if(!parent?.live || parent.objectId!==object.id || (object.revision!==undefined && parent.revision!==object.revision))return null;
    for(const source of parent.sources){
      const envelope=source.policy;
      if(source.deskScope && (!Array.isArray(envelope.allowedApplications)||!envelope.allowedApplications.includes('external-apps')))return null;
      if(envelope.expiresAt!=null && (typeof envelope.expiresAt!=='string' ||
         !Number.isFinite(Date.parse(envelope.expiresAt)) || Date.parse(envelope.expiresAt)<=Date.now()))return null;
      if(!cloudModelMayRead({modelProcessing:typeof envelope.modelProcessing==='string'?envelope.modelProcessing:undefined,sensitivity:source.sensitivity}))return null;
    }
    return parent;
  }catch(error){
    if((error as {statusCode?:number}).statusCode===422)return null;
    throw error;
  }
}
export function agentMayReadRecord(store: Pick<PolicyStore,'parentRecordPolicies'>,object:Candidate) {
  return !!allowedParent(store,object);
}
function readReceipt(store:PolicyStore,id:string) {
  const object=store.getWorldMemoryObjectIdentity(id);
  if(!object || object.id!==id)return null;
  const parent=allowedParent(store,object,true);
  if(!parent)return null;
  const sources=[...parent.sources].sort((a,b)=>a.sourceId.localeCompare(b.sourceId));
  const witness=createHash('sha256').update(JSON.stringify([object.id,object.revision,object.sensitivity,
    object.displayLabel,object.reviewStatus,sources,parent.inputReceipt])).digest('hex');
  return {object,witness,sources,deskInput:parent.deskInput};
}

const view = (object: Omit<WorldMemoryObject,'sourceCount'>): AppRecordView => ({ objectId: object.id, revision: object.revision, kind: String(object.kind), subtype: object.subtype || null,
  title: String(object.displayLabel || '').slice(0, 400), description: String(object.description || '').slice(0, 4000), updatedAt: object.updatedAt });

export type AppMessages = {
  places(): Promise<Array<{ app: string; placeId: string; place: string; group: string }>>;
  describe(draft: { app: string; placeId: string }): { app: string; placeId: string; place: string; group: string; owner: string } | null;
  send(draft: AppMessageDraft): Promise<{ messageId: string }>;
};

export function createAppConnector(options: { store: () => PolicyStore; alerts: () => AlertEngine; mapPictures: () => MapPictureRequests; chart: () => ChartRead;
  /** Refreshes an alert's Unified Memory record after a decision (the alert Memory writer's queue). */
  alertDecided?: (alertId: string) => void;
  /** The Memory read worker, for citation checks; each record read is limited to records an agent may read. */
  memoryReads?: () => CitationReads;
  /** The citation link check's fetcher (tests stub it). */
  citationFetch?: CitationCheckDeps['fetch'];
  /** The operator's own bots (external-apps/server/hub). Absent in tests and before any app is connected. */
  messages?: () => AppMessages | null;
  /** Why the operator's Memory adapter settings refuse a contribution from this app source; null when allowed. */
  contributionRefusal: (sourceApp: string) => string | null;
  /** Whether the operator lets research models read what this feature saves (Settings > Memory, F-066). */
  researchAllowed?: (featureId: string) => boolean }) {
  const readableSources = (sourceIds: string[]) => {
    const store = options.store();
    let remaining=2000;
    return [...new Set(sourceIds)].map(objectId => {
      const held=readReceipt(store,objectId);
      if(!held || !held.sources.length || held.sources.length>remaining ||
        (held.deskInput && !store.parentRecordPolicies([objectId],{completeSourceBudget:remaining,cloudAudience:'report-studio'})[0]?.live) ||
        held.sources.some(source=>source.deskScope&&(!Array.isArray(source.policy.allowedApplications)||
          !source.policy.allowedApplications.includes('report-studio'))))
        throw new ConnectorError('invalid_input','A report source is unavailable or outside its permission.');
      remaining-=held.sources.length;
      const pin=canonicalParentPinSchema.safeParse({objectId,revision:held.object.revision,
        sources:held.sources.map(({sourceId,version})=>({sourceId,version}))});
      if(!pin.success)throw new ConnectorError('invalid_input','This record lacks a complete versioned receipt.');
      return {objectId,title:String(held.object.displayLabel||objectId).slice(0,400),witness:held.witness,pin:pin.data};
    });
  };
  const driver = createAppConnectorDriver({
    searchRecords({ query, subtypes, limit }) {
      const store = options.store();
      const page = store.listWorldMemoryObjects({ query, ...(subtypes ? { subtypes: [...subtypes] } : {}), limit: Math.min(60, limit * 3), includeRelations: false, includeTotal: false, wordStarts: true, policyProfile: 'investigative', modelUse:'cloud',modelAudience:'external-apps' });
      // Only pay for a complete permission check on candidates still needed to fill the page.
      const records:AppRecordView[]=[];
      for(const object of page.objects){
        if(records.length>=limit)break;
        if(agentMayReadRecord(store,object))records.push(view(object));
      }
      return records;
    },
    readRecord(objectId,expectedRevision) {
      const store = options.store(), object = store.getWorldMemoryObjectIdentity(objectId);
      if (!object || object.id!==objectId || (expectedRevision!==undefined && expectedRevision!==object.revision) ||
          !agentMayReadRecord(store,object)) return null;
      return { ...view(object), text: String(object.description || '').slice(0, 12_000) };
    },
    alertMatches(limit) {
      const engine = options.alerts(), states = new Map(engine.alerts(limit).map(alert => [alert.id, alert.state]));
      return engine.matches(limit).map(match => ({ ruleName: match.ruleName, title: match.title, publisher: match.publisher, url: match.url, publishedAt: match.publishedAt,
        articleId: match.articleId, revisionId: match.revisionId, terms: match.terms, matchedAt: match.matchedAt, tier: match.tier, score: match.score, why: match.why, sourceCount: match.sourceCount,
        alertId: match.id, state: states.get(match.id) || 'open',
        // What was decided, by whom and when; the operator's notes stay in the app.
        decisions: engine.history(match.id, 5).map(item => ({ action: item.action, actor: item.actor, at: item.at })) }));
    },
    describeAlertDecisions(decisions) {
      const engine = options.alerts();
      return decisions.map(decision => {
        const alert = engine.alert(decision.alertId);
        if (!alert || localAlertRefusal(alert)) throw new ConnectorError('invalid_input', `The alert ${decision.alertId.slice(0, 80)} does not exist.`);
        return { alertId: alert.id, title: alert.title.slice(0, 500), ruleName: alert.ruleName.slice(0, 80), tier: alert.tier, action: decision.action, until: decision.action === 'snoozed' ? decision.until || null : null, note: decision.note.slice(0, 300) };
      });
    },
    decideAlerts(decisions) {
      // An alert removed since the proposal is counted, not an error; a snooze time that has passed refuses before
      // anything is applied, so the approval records "failed, nothing changed".
      const engine = options.alerts(), now = Date.now();
      if (decisions.some(decision => decision.action === 'snoozed' && !(Date.parse(decision.until || '') > now))) throw new ConnectorNoEffectError('invalid_input');
      let applied = 0, missing = 0;
      for (const decision of decisions) {
        const current = engine.alert(decision.alertId);
        if (current && localAlertRefusal(current)) { missing++; continue; }
        const done = engine.act(decision.alertId, decision.action, { actor: 'agent', ...(decision.until ? { until: decision.until } : {}), ...(decision.note ? { note: decision.note } : {}) });
        if (!done) { missing += 1; continue; }
        applied += 1;
        options.alertDecided?.(decision.alertId);
      }
      return { applied, missing };
    },
    async messagePlaces() { return await options.messages?.()?.places() || []; },
    describeMessage(draft) {
      const where = options.messages?.()?.describe(draft);
      if (!where) throw new ConnectorError('invalid_input', 'This channel or chat is not one your bot may write in.');
      return where;
    },
    async sendMessage(draft) {
      const messages = options.messages?.();
      if (!messages) throw new ConnectorNoEffectError('not_connected');
      const current = messages.describe(draft), expected = draft.destination;
      if (!current || !expected || current.owner !== expected.owner || current.placeId !== expected.placeId ||
        current.app !== expected.app || current.group !== expected.group || current.place !== expected.place) throw new ConnectorNoEffectError('permission_changed');
      return messages.send(draft);
    },
    async checkCitations(input, signal) {
      const reads = options.memoryReads?.();
      if (!reads) throw new ConnectorError('not_connected', 'Citation checks are unavailable.');
      // The quote check reads retained text only from records an agent may read; any other record is absent to it.
      const used = new Map<string,string>();
      const guarded: CitationReads = {
        async record(id, readSignal) {
          const before=readReceipt(options.store(),id);
          if(!before)return null;
          const detail=await reads.record(id,readSignal);
          if(readSignal?.aborted || detail?.object?.id!==id || detail.object.revision!==before.object.revision ||
             readReceipt(options.store(),id)?.witness!==before.witness)return null;
          // A merged article can page through historical receipts under a different record.
          // Only the selected, current, approved edition can contribute source text.
          const selected=detail.selectedSourceRecord, selectedId=detail.selectedSource;
          const revision=selected?.metadata?.canonicalRevisionId;
          const article=String(before.object.metadata?.upstreamId||'').startsWith('canonical-news-article:');
          if(article && (!selected || !revision || revision!==before.object.metadata.canonicalRevisionId))return null;
          if(selectedId || selected || detail.chunks?.length || detail.readerSource){
            if(!selected || selected.id!==selectedId || typeof selected.contentHash!=='string' ||
               !before.sources.some(source=>source.sourceId===selectedId && source.version===selected.contentHash) ||
               (detail.chunks||[]).some((chunk:{sourceId?:string})=>chunk?.sourceId!==selectedId) ||
               (detail.readerSource && (!revision || detail.readerSource.revisionId!==revision)))return null;
          }
          if(used.has(id)&&used.get(id)!==before.witness)return null;
          used.set(id,before.witness);
          // Analysis input can belong to another retained derivative, with independent permissions.
          return {object:detail.object,chunks:detail.chunks,readerSource:detail.readerSource};
        },
        feedReferences: (inputs, readSignal) => reads.feedReferences(inputs, readSignal),
      };
      const result = await checkCitations({ citations: input.citations.map((citation, index) => ({ key: String(index + 1), url: citation.url, quotes: citation.quotes })), links: input.links },
        { reads: () => guarded, ...(options.citationFetch ? { fetch: options.citationFetch } : {}) }, signal);
      signal?.throwIfAborted();
      for(const [id,witness] of used)if(readReceipt(options.store(),id)?.witness!==witness)
        throw new ConnectorError('permission_changed','The evidence changed during citation checks.');
      // Verdicts only: no quote context, no character range, no reason text from the remote site.
      return { checkedAt: result.checkedAt, summary: result.summary, checks: result.checks.map(check => ({ url: String(check.url || ''), quote: check.quote.verdict, link: check.link.verdict,
        status: typeof check.link.status === 'number' ? check.link.status : null, finalUrl: check.link.finalUrl ? String(check.link.finalUrl).slice(0, 4000) : null })) };
    },
    createAlert(proposal) {
      // An approved agent rule notifies like the operator's own default and sends nowhere until the operator adds a target.
      const rule = options.alerts().putRule(null, { ...proposal, agent: 'intel-search', enabled: true, notifyAt: 'interrupt', sendTo: [] });
      return { id: rule.id, name: rule.name };
    },
    checkReportSources: readableSources,
    /** An approved draft becomes a Report Studio report: its canonical record in Unified Memory, which Report Studio's
     * library reads back, cited to its sources and with them as its parent records (their grants apply to it). */
    draftReport(draft) {
      // After approval every refusal happens before anything is written, so the approval records "failed, nothing
      // saved" rather than an unknown outcome.
      const refused = options.contributionRefusal('files') || options.contributionRefusal('report-studio');
      if (refused) throw new ConnectorNoEffectError('capability_disabled');
      let sources: ReturnType<typeof readableSources>;
      try { sources = readableSources(draft.sourceIds); } catch { throw new ConnectorNoEffectError('permission_changed'); }
      if(!draft.sourceProof || draft.sourceProof.length!==sources.length ||
        sources.some((row,i)=>row.witness!==draft.sourceProof![i]?.witness||row.title!==draft.sourceProof![i]?.title))throw new ConnectorNoEffectError('permission_changed');
      const store = options.store(), now = Date.now();
      if (!store.retainLibraryCapture) throw new ConnectorNoEffectError('not_connected');
      const report: StudioReport = studioReportSchema.parse({ version: 1, id: randomUUID(), title: draft.title, question: draft.question, answer: draft.body,
        citations: sources.map(source => ({ id: source.objectId, provider: 'memory', remoteId: source.objectId, title: source.title })),
        agents: [{ id: 'godseye-connector', name: 'Outside agent', task: 'Drafted through the God\'s Eye connector and approved by the operator. Not reviewed beyond that approval.', state: 'completed' }],
        createdAt: now, updatedAt: now });
      const item = studioReportFileItem(report);
      item.memoryContract = { ...item.memoryContract, ...(sources.length ? { parentRecordIds: sources.map(source => source.objectId), parentRecordPins:sources.map(s=>s.pin) } : {}) };
      const plan = planAppMemoryWrite('files', item, options.researchAllowed?.('report-studio') ? { memory: { policy: { modelProcessing: 'allowed' } } } : {});
      if (plan.mode !== 'retained') throw new ConnectorNoEffectError('capability_disabled');
      const result = store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet, { sourceRevisionNumber: now }));
      if ('skipped' in result) throw new ConnectorNoEffectError('provider_error');
      if(!('objectId' in result)||!result.objectId)throw new ConnectorError('provider_error','Report persistence could not be verified.');
      return { reportId: report.id, title: report.title };
    },
    requestMapPicture(request) {
      // A full queue refuses before anything is added (20 waiting at most).
      try { return { requestId: options.mapPictures().add(request).id }; }
      catch (error) { if ((error as { statusCode?: number }).statusCode === 409) throw new ConnectorNoEffectError('rate_limited'); throw error; }
    },
    mapPictureRequests(limit) {
      return options.mapPictures().list(limit).map(row => ({ requestId: row.id, label: row.label, status: row.status, recordId: row.recordId, requestedAt: row.requestedAt, settledAt: row.settledAt }));
    },
    candles({ symbol, range }, signal) { return readAgentCandles(options.chart(), symbol, range, Date.now(), signal); },
  });
  return { driver, connection: () => APP_CONNECTION };
}
