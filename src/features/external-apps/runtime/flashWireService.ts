import { useFlashWireStore, WireEvent, type FlashWireAssessment } from '../../../store/useFlashWireStore';
import { useTimeStore } from '../../../store/useTimeStore';
import { DEEPSEEK_V4_FLASH_ROUTE } from '../../../platform/ai/runtime/aiModelRoutes';
import { Type } from '../../../platform/ai/runtime/aiProvider';
import { stableHash } from '../../../utils/stableHash';
import { buildProvisionalNewsKnowledge } from '../../global-feed/runtime/sources-review/provisionalNewsKnowledge';
import { buildReaderWorldMemoryPacket } from '../../article-reader/runtime/readerKnowledgePacket';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { marketReadKey, ownStockDeskRetention, retainMarketRead } from '../../stock-desk/ui/lib/retainMarketReads';
import { sentencesWithin } from '../../../shared/wordLines';

const getAI = async () => {
  const { UnifiedAI: GoogleGenAI } = await import('../../../platform/ai/runtime/aiProvider');
  return new GoogleGenAI();
};

const hasConfiguredAIProvider = async () => {
  const { hasServerAIProvider } = await import('../../../platform/ai/runtime/aiAvailability');
  return hasServerAIProvider('openrouter');
};

let assessmentQueue: WireEvent[] = [];
let isProcessingQueue = false;
let warnedMissingAIProvider = false;
let quickAssessmentCooldownUntil = 0;
const QUICK_ASSESSMENT_DEADLINE_MS = 6_000;
const QUICK_ASSESSMENT_COOLDOWN_MS = 5 * 60_000;

const compactAssessmentText = (value: unknown, limit: number) => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? sentencesWithin(text, limit) : text;
};

const buildInstantAssessment = (event: WireEvent): FlashWireAssessment => {
  const development = compactAssessmentText(event.summary || event.title, 280);
  const watch = event.sourceType === 'financial'
    ? 'Watch the next price, volume, filing, or guidance update for confirmation.'
    : event.sourceType === 'twitter' || event.sourceType === 'threads' || event.sourceType === 'reddit'
      ? 'Treat this as an early signal until a primary or independently corroborating source confirms it.'
      : 'Watch for confirmation, official detail, and second-order operational or market effects.';
  const combinedText = `${event.title} ${event.summary}`;
  const highRisk = /\b(war|attack|explosion|killed|emergency|evacuat|cyberattack|breach|default|collapse)\b/i.test(combinedText);
  const mediumRisk = highRisk || /\b(investigation|lawsuit|sanction|strike|outage|recall|warning|risk)\b/i.test(combinedText);
  return {
    strategicImpact: [
      development || compactAssessmentText(event.title, 180),
      watch,
    ],
    entityRadar: [{
      name: event.source || 'Reporting source',
      type: 'organization',
      description: `Initial source for “${compactAssessmentText(event.title, 160)}”.`,
    }],
    chronology: [{
      time: event.timestamp ? new Date(event.timestamp).toLocaleString() : 'Time not given',
      event: compactAssessmentText(event.title, 240),
    }],
    threatMatrix: {
      riskLevel: highRisk ? 'HIGH' : mediumRisk ? 'MEDIUM' : 'LOW',
      primaryVector: highRisk ? 'Potential immediate operational or security impact' : 'Developing information and downstream impact',
      secondaryRisks: ['Incomplete early reporting', 'Material details may change as primary sources update'],
      mitigation: 'Verify against a primary source and monitor for concrete operational, policy, security, or market follow-through.',
    },
  };
};

const formatAssessment = (assessment: FlashWireAssessment) => [
  'STRATEGIC IMPACT',
  ...assessment.strategicImpact.map((item) => `• ${item}`),
  '',
  'ENTITY RADAR',
  ...assessment.entityRadar.map((entity) => `• ${entity.name}: ${entity.description}`),
  '',
  'CHRONOLOGY',
  ...assessment.chronology.map((item) => `• ${item.time}: ${item.event}`),
  '',
  'THREAT MATRIX',
  `Risk: ${assessment.threatMatrix.riskLevel}`,
  `Primary vector: ${assessment.threatMatrix.primaryVector}`,
  ...assessment.threatMatrix.secondaryRisks.map((item) => `• ${item}`),
  `Mitigation: ${assessment.threatMatrix.mitigation}`,
].join('\n');

const normalizeAssessment = (value: any, fallback: FlashWireAssessment): FlashWireAssessment => {
  const riskLevel = String(value?.threatMatrix?.riskLevel || fallback.threatMatrix.riskLevel).toUpperCase();
  return {
    strategicImpact: Array.isArray(value?.strategicImpact) && value.strategicImpact.length
      ? value.strategicImpact.map((item: unknown) => compactAssessmentText(item, 420)).filter(Boolean).slice(0, 5)
      : fallback.strategicImpact,
    entityRadar: Array.isArray(value?.entityRadar) && value.entityRadar.length
      ? value.entityRadar.map((entity: any) => ({
        name: compactAssessmentText(entity?.name, 160) || 'Relevant entity',
        type: ['person', 'organization', 'location', 'concept'].includes(entity?.type) ? entity.type : 'concept',
        description: compactAssessmentText(entity?.description, 320) || 'Relevant to the developing event.',
      })).slice(0, 6)
      : fallback.entityRadar,
    chronology: Array.isArray(value?.chronology) && value.chronology.length
      ? value.chronology.map((item: any) => ({
        time: compactAssessmentText(item?.time, 120) || 'Current report',
        event: compactAssessmentText(item?.event, 360) || 'Event reported.',
      })).slice(0, 5)
      : fallback.chronology,
    threatMatrix: {
      riskLevel: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(riskLevel)
        ? riskLevel as FlashWireAssessment['threatMatrix']['riskLevel']
        : fallback.threatMatrix.riskLevel,
      primaryVector: compactAssessmentText(value?.threatMatrix?.primaryVector, 360) || fallback.threatMatrix.primaryVector,
      secondaryRisks: Array.isArray(value?.threatMatrix?.secondaryRisks) && value.threatMatrix.secondaryRisks.length
        ? value.threatMatrix.secondaryRisks.map((item: unknown) => compactAssessmentText(item, 280)).filter(Boolean).slice(0, 5)
        : fallback.threatMatrix.secondaryRisks,
      mitigation: compactAssessmentText(value?.threatMatrix?.mitigation, 420) || fallback.threatMatrix.mitigation,
    },
  };
};

const isMissingProviderKeyError = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error || '');
  return /api key is not configured|model provider key is configured/i.test(message);
};

const noteMissingAIProvider = () => {
  if (warnedMissingAIProvider) return;
  console.info('AI Flash Wire skipped: add a Gemini, Groq, or OpenRouter key in Settings to enable AI events.');
  warnedMissingAIProvider = true;
};

/** When the source says that it happened, or 0. A report without a date is left out of the wire: the present time in its
 * place put it first, and kept a wrong date with it (22 Dec 2026). */
const parseFinancialTimestamp = (value: unknown) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1_000_000_000_000 ? value : value * 1000;
  }
  const raw = String(value || '').trim();
  const isoDateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    return new Date(Number(isoDateOnly[1]), Number(isoDateOnly[2]) - 1, Number(isoDateOnly[3]), 12, 0, 0).getTime();
  }
  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed) && !/[T:]\d{2}/.test(raw)) {
    const date = new Date(parsed);
    date.setHours(12, 0, 0, 0);
    return date.getTime();
  }
  return Number.isFinite(parsed) ? parsed : 0;
};

const compactFinancialId = (...parts: unknown[]) => parts
  .map((part) => String(part || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'))
  .filter(Boolean)
  .join('-')
  .slice(0, 160);

async function fetchJsonArray(path: string, signal?: AbortSignal) {
  const response = await fetch(path, { signal });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
  const payload = await response.json();
  // Public market reads shown here are research evidence: retain the complete
  // response through Stock Desk's read retention (content-deduplicated with the
  // same read made in Stock Desk; no extra provider or model call).
  const endpoint = path.replace(/^\/api/, '');
  retainMarketRead(endpoint, payload);
  return {
    items: Array.isArray(payload) ? payload : [],
    // Events keep the identity of the read they came from, so an automation can link its output to that retained read (F-015).
    marketRead: marketReadKey(endpoint, payload),
    fallbackReason: response.headers.get('X-News-Fallback-Reason'),
    fallbackSource: response.headers.get('X-News-Fallback-Source'),
  };
}

async function fetchFinancialWireEvents(signal?: AbortSignal): Promise<WireEvent[]> {
  const [newsResult, earningsResult, ipoResult] = await Promise.allSettled([
    fetchJsonArray('/api/news', signal),
    fetchJsonArray('/api/calendar/earnings', signal),
    fetchJsonArray('/api/calendar/ipo', signal),
  ]);

  const newsPayload = newsResult.status === 'fulfilled' ? newsResult.value : { items: [], fallbackReason: null, fallbackSource: null, marketRead: undefined };
  const news = newsPayload.items;
  const earnings = earningsResult.status === 'fulfilled' ? earningsResult.value.items : [];
  const ipos = ipoResult.status === 'fulfilled' ? ipoResult.value.items : [];
  const earningsRead = earningsResult.status === 'fulfilled' ? earningsResult.value.marketRead : undefined;
  const ipoRead = ipoResult.status === 'fulfilled' ? ipoResult.value.marketRead : undefined;
  const events: WireEvent[] = [];

  news.slice(0, 18).forEach((article: any, index: number) => {
    const timestamp = parseFinancialTimestamp(article.datetime || article.pubDate || article.date);
    if (!timestamp) return;
    events.push({
      id: `alco-fin-news-${compactFinancialId(article.id || article.url || article.headline || index)}`,
      title: article.headline || article.title || 'Market news update',
      summary: article.summary || article.contentSnippet || 'No market summary available from this source.',
      source: article.source || 'ALCO Market News',
      sourceType: 'financial',
      url: article.url || '',
      timestamp,
      metadata: {
        source: 'alco-market-news',
        category: article.category || 'markets',
        article,
        marketRead: newsPayload.marketRead,
        skipAutoAssessment: true,
        ...(newsPayload.fallbackReason ? { newsFallbackReason: newsPayload.fallbackReason } : {}),
        ...(newsPayload.fallbackSource ? { newsFallbackSource: newsPayload.fallbackSource } : {}),
      },
    });
  });

  earnings.slice(0, 28).forEach((item: any) => {
    const symbol = String(item.symbol || item.ticker || '').toUpperCase();
    if (!symbol || item.isFallback) return;
    const timestamp = parseFinancialTimestamp(item.isoDate || item.date);
    if (!timestamp) return;
    events.push({
      id: `alco-earnings-${compactFinancialId(symbol, item.isoDate || item.date)}`,
      title: `Earnings: ${item.name || symbol} (${symbol})`,
      summary: [
        `EPS est: ${item.epsEst || 'TBD'}`,
        item.time ? `time: ${String(item.time).replace(/-/g, ' ')}` : '',
        item.noOfEsts ? `${item.noOfEsts} estimate(s)` : '',
        item.source ? `source: ${item.source}` : '',
      ].filter(Boolean).join(' · '),
      source: item.source || 'ALCO Earnings Calendar',
      sourceType: 'financial',
      url: '',
      timestamp,
      metadata: {
        source: 'alco-earnings-calendar',
        symbol,
        item,
        marketRead: earningsRead,
        skipAutoAssessment: true,
      },
    });
  });

  ipos.slice(0, 28).forEach((item: any) => {
    const symbol = String(item.symbol || item.ticker || '').toUpperCase();
    if (!symbol || item.isFallback) return;
    const timestamp = parseFinancialTimestamp(item.isoDate || item.date);
    if (!timestamp) return;
    events.push({
      id: `alco-ipo-${compactFinancialId(symbol, item.isoDate || item.date, item.status)}`,
      title: `IPO ${String(item.status || 'upcoming').toUpperCase()}: ${item.name || symbol} (${symbol})`,
      summary: [
        `price: ${item.priceRange || 'TBD'}`,
        item.offerAmount ? `offer: ${item.offerAmount}` : '',
        item.sharesOffered ? `shares: ${item.sharesOffered}` : '',
        item.exchange ? `exchange: ${item.exchange}` : '',
        item.source ? `source: ${item.source}` : '',
      ].filter(Boolean).join(' · '),
      source: item.source || 'ALCO IPO Calendar',
      sourceType: 'financial',
      url: '',
      timestamp,
      metadata: {
        source: 'alco-ipo-calendar',
        symbol,
        item,
        marketRead: ipoRead,
        skipAutoAssessment: true,
      },
    });
  });

  return events;
}

async function fetchWithBoundedTimeout<T>(url: string, timeoutMs: number, readResponse: (response: Response) => Promise<T>, headers?: HeadersInit, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(new DOMException(`Request exceeded ${timeoutMs}ms.`, 'TimeoutError')), timeoutMs);
  const abortForCaller = () => controller.abort(signal?.reason);
  if (signal?.aborted) abortForCaller();
  else signal?.addEventListener('abort', abortForCaller, { once: true });
  let rejectOnAbort!: () => void;
  const canceled = new Promise<never>((_, reject) => {
    rejectOnAbort = () => reject(controller.signal.reason);
    controller.signal.addEventListener('abort', rejectOnAbort, { once: true });
  });
  try {
    const result = await Promise.race([canceled, Promise.resolve().then(async () => {
      controller.signal.throwIfAborted();
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'X-Gods-Eye-Feature': 'flash-wire',
          ...headers,
        },
      });
      if (controller.signal.aborted) {
        void response.body?.cancel().catch(() => undefined);
        controller.signal.throwIfAborted();
      }
      try {
        return await readResponse(response);
      } finally {
        if (!response.bodyUsed) void response.body?.cancel().catch(() => undefined);
      }
    })]);
    controller.signal.throwIfAborted();
    return result;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', abortForCaller);
    controller.signal.removeEventListener('abort', rejectOnAbort);
  }
}

async function fetchOpenSecretsWireEvents(signal?: AbortSignal): Promise<{
  events: WireEvent[];
  cache: 'fresh' | 'cached' | 'stale';
  configured: boolean;
}> {
  const payload = await fetchWithBoundedTimeout('/api/opensecrets/feed?limit=14', 8_000, async response => {
    if (!response.ok) throw new Error(`OpenSecrets feed returned HTTP ${response.status}`);
    return response.json();
  }, undefined, signal);
  const articles = Array.isArray(payload?.articles) ? payload.articles : [];
  // F-074: the public feed response is research evidence; retain it complete through the same market read owner.
  retainMarketRead('/opensecrets/feed?limit=14', payload);
  const marketRead = marketReadKey('/opensecrets/feed?limit=14', payload);
  const events = articles.slice(0, 14).map((article: any, index: number) => ({
    id: `opensecrets-${compactFinancialId(article.id || article.url || article.link || article.title || index)}`,
    title: article.title || article.headline || 'OpenSecrets money-in-politics update',
    summary: article.contentSnippet || article.summary || 'OpenSecrets campaign finance, lobbying, or outside-spending signal.',
    source: article.source || 'OpenSecrets',
    sourceType: 'financial' as const,
    url: article.link || article.url || '',
    timestamp: parseFinancialTimestamp(article.pubDate || article.publishedAt || article.date),
    metadata: {
      source: 'opensecrets',
      category: 'money-in-politics',
      article,
      status: payload.status,
      cache: payload.cache || 'fresh',
      marketRead,
      skipAutoAssessment: true,
    },
  })).filter((event: WireEvent) => event.timestamp > 0);
  return {
    events,
    cache: ['fresh', 'cached', 'stale'].includes(payload?.cache) ? payload.cache : 'fresh',
    configured: Boolean(payload?.status?.configured),
  };
}

// Connected Gmail/X are presentation reads, not implicit model or memory intake.
// An explicit Analyze/Save flow will own their future evidence lifecycle.
export function isConnectedProviderWireEvent(event: WireEvent) {
  return event.sourceType === 'email' || event.sourceType === 'twitter';
}

export function queueBackgroundAssessment(event: WireEvent) {
  if (isConnectedProviderWireEvent(event)) return;
  if (Date.now() < quickAssessmentCooldownUntil) return;
  if ((!event.aiAssessment || event.aiAssessmentStatus === 'instant') && !assessmentQueue.find(e => e.id === event.id)) {
    assessmentQueue.push(event);
    processAssessmentQueue();
  }
}

export function prioritizeBackgroundAssessment(event: WireEvent) {
  if (isConnectedProviderWireEvent(event)) return;
  if (Date.now() < quickAssessmentCooldownUntil) return;
  if (!event.aiAssessment || event.aiAssessmentStatus === 'instant') {
    if (!event.aiAssessment) {
      const instant = buildInstantAssessment(event);
      useFlashWireStore.getState().updateAssessment(event.id, formatAssessment(instant), instant, 'instant');
    }
    assessmentQueue = assessmentQueue.filter(e => e.id !== event.id);
    assessmentQueue.unshift(event);
    processAssessmentQueue();
  }
}

let assessmentFailureStreak = 0;
let assessmentSuccessCount = 0;

export function getFlashWireAssessmentHealth() {
  return {
    failureStreak: assessmentFailureStreak,
    successCount: assessmentSuccessCount,
    degraded: assessmentFailureStreak >= 3,
  };
}

async function processAssessmentQueue() {
  if (isProcessingQueue || assessmentQueue.length === 0) return;
  isProcessingQueue = true;
  
  while (assessmentQueue.length > 0) {
    const event = assessmentQueue.shift();
    if (event) {
      const store = useFlashWireStore.getState();
      const currentEvent = store.events.find(e => e.id === event.id);
      if (currentEvent && !isConnectedProviderWireEvent(currentEvent) && currentEvent.aiAssessmentStatus !== 'complete') {
        try {
          const assessment = await getQuickAssessmentPacket(currentEvent);
          useFlashWireStore.getState().updateAssessment(
            event.id,
            formatAssessment(assessment),
            assessment,
            'complete',
          );
          assessmentSuccessCount += 1;
          assessmentFailureStreak = 0;
          void import('../../unified-memory/runtime/worldMemoryIngestBridge').then(({ queueWorldMemoryIngest }) => {
            const knowledgeExtraction = buildProvisionalNewsKnowledge({
              id: currentEvent.id,
              title: currentEvent.title,
              link: currentEvent.url,
              pubDate: currentEvent.timestamp ? new Date(currentEvent.timestamp).toISOString() : '',
              source: currentEvent.source,
              contentSnippet: currentEvent.summary,
              image: '',
              category: 'FLASH_WIRE',
              tags: [currentEvent.sourceType],
              provider: 'flash-wire',
            });
            const eventObjectId = knowledgeExtraction.events[0]?.id || `flash-event:${stableHash(currentEvent.id).slice(0, 18)}`;
            const sourceObjectId = knowledgeExtraction.source.id;
            const knowledgeProjection = buildReaderWorldMemoryPacket({
              packet: knowledgeExtraction,
              worldMemoryId: `wm_flash_wire_${event.id}`,
              sourceApp: 'flash-wire',
              sourceKind: 'flash_wire',
              scopeKey: currentEvent.sourceType || 'wire',
              sensitivity: currentEvent.sourceType === 'email' ? 'sensitive' : 'public',
              tags: ['flash-wire', currentEvent.sourceType, currentEvent.source].filter(Boolean),
            });
            const knowledgeObjects = Array.isArray(knowledgeProjection.metadata?.objects)
              ? knowledgeProjection.metadata.objects as Array<Record<string, unknown>>
              : [];
            const knowledgeLinks = Array.isArray(knowledgeProjection.metadata?.links)
              ? knowledgeProjection.metadata.links as Array<Record<string, unknown>>
              : [];
            const entityObjects = assessment.entityRadar.map((entity, index) => ({
              id: `flash-entity:${stableHash(`${currentEvent.id}|${entity.name}|${index}`).slice(0, 18)}`,
              type: entity.type || 'entity',
              label: entity.name,
              summary: entity.description,
              confidence: 0.62,
              identityScope: 'source',
              epistemicStatus: 'inferred',
              extractionMethod: 'flash-wire-model-assessment',
            }));
            const chronologyObjects = assessment.chronology.map((item, index) => ({
              id: `flash-chronology:${stableHash(`${currentEvent.id}|${item.time}|${index}`).slice(0, 18)}`,
              type: 'event_occurrence',
              label: `${item.time}: ${compactAssessmentText(item.event, 130)}`,
              summary: item.event,
              confidence: 0.64,
              epistemicStatus: 'asserted',
              extractionMethod: 'flash-wire-model-assessment',
            }));
            const objects = [
              ...knowledgeObjects.map((object) => object.id === eventObjectId ? {
                ...object,
                type: 'flash_wire_event',
                confidence: 0.86,
                epistemicStatus: 'reported',
                observationStatus: 'reported',
              } : object),
              ...entityObjects,
              ...chronologyObjects,
              {
                id: `flash-risk:${stableHash(currentEvent.id).slice(0, 18)}`,
                type: 'risk_claim',
                label: `${assessment.threatMatrix.riskLevel} · ${assessment.threatMatrix.primaryVector}`,
                summary: [...assessment.threatMatrix.secondaryRisks, assessment.threatMatrix.mitigation].join(' '),
                confidence: 0.55,
                epistemicStatus: 'inferred',
                factual: false,
                extractionMethod: 'flash-wire-model-assessment',
              },
            ];
            const links = [
              ...knowledgeLinks,
              {
                sourceId: eventObjectId,
                targetId: sourceObjectId,
                type: 'cites',
                label: 'reported by',
                evidence: `${currentEvent.source} is the recorded source for this Flash Wire item.`,
                confidence: 0.98,
                epistemicStatus: 'observed',
                modality: 'asserted',
              },
              ...entityObjects.map((entity) => ({
                sourceId: eventObjectId,
                targetId: entity.id,
                type: 'mentions',
                label: 'model-identified relevance',
                evidence: entity.summary,
                confidence: entity.confidence,
                epistemicStatus: 'inferred',
                modality: 'inferred',
                factual: false,
                extractionMethod: 'flash-wire-model-assessment',
              })),
              ...chronologyObjects.map((chronology) => ({
                sourceId: chronology.id,
                targetId: eventObjectId,
                type: 'derived_from',
                label: 'chronology of',
                evidence: chronology.summary,
                confidence: chronology.confidence,
                epistemicStatus: 'asserted',
                modality: 'asserted',
              })),
              {
                sourceId: `flash-risk:${stableHash(currentEvent.id).slice(0, 18)}`,
                targetId: eventObjectId,
                type: 'supported_by',
                label: 'risk assessed from',
                evidence: 'The risk claim is a model assessment derived from this developing event, not an independently verified fact.',
                confidence: 0.55,
                epistemicStatus: 'inferred',
                modality: 'predicted',
                factual: false,
                extractionMethod: 'flash-wire-model-assessment',
              },
            ];
            queueWorldMemoryIngest({
              id: `wm_flash_wire_${event.id}`,
              title: `Flash Wire · ${compactAssessmentText(currentEvent.title, 120)}`,
              sourceApp: 'flash-wire',
              sourceKind: 'flash_wire',
              scopeKey: currentEvent.sourceType || 'wire',
              text: JSON.stringify({
                eventId: currentEvent.id,
                title: currentEvent.title,
                summary: currentEvent.summary,
                source: currentEvent.source,
                url: currentEvent.url,
                assessment,
              }, null, 2),
              tags: ['flash-wire', currentEvent.sourceType, currentEvent.source].filter(Boolean) as string[],
              entities: assessment.entityRadar.map((entity) => entity.name),
              metadata: {
                eventId: currentEvent.id,
                assessmentStatus: 'complete',
                source: currentEvent.source,
                sourceType: currentEvent.sourceType,
                url: currentEvent.url,
                riskLevel: assessment.threatMatrix.riskLevel,
                extractionStage: 'model_assessment',
                epistemicStatus: 'inferred',
                extractionMethod: 'flash-wire-model-assessment',
                knowledgeExtraction,
                knowledgeExtractionVersion: knowledgeExtraction.schemaVersion,
                objects,
                links,
              },
            });
          }).catch((error) => {
            console.warn('Flash Wire world-memory ingest failed', { eventId: event.id, error });
          });
        } catch (e) {
          assessmentFailureStreak += 1;
          console.error("Background assessment failed for", event.id);
          useFlashWireStore.getState().updateAssessment(
            event.id,
            'Assessment unavailable. Retry on next refresh.',
            undefined,
            'failed',
          );
          if (assessmentFailureStreak >= 3) {
            console.warn(`Flash Wire assessment health degraded: ${assessmentFailureStreak} consecutive failures (${assessmentSuccessCount} successes total)`);
          }
        }
      }
    }
    // Yield briefly so the event loop and UI can update without imposing a multi-second queue penalty.
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  
  isProcessingQueue = false;
}

export type FlashWireSource = 'financial' | 'opensecrets' | 'ai';
type FlashWireRequest = {
  controller: AbortController;
  promise: Promise<void>;
  consumers: Set<symbol>;
  settled: boolean;
  unsubscribeSource: () => void;
};
const flashWireRequests = new Map<FlashWireSource, FlashWireRequest>();
const flashWireSourceGenerations = new Map<FlashWireSource, number>();
let activeFlashWireSourceRequests = 0;

function isFlashWireSourceEnabled(source: FlashWireSource) {
  const store = useFlashWireStore.getState();
  if (source === 'financial' || source === 'opensecrets') return store.connectedSources[source];
  return Object.entries(store.connectedSources)
    .some(([candidate, enabled]) => enabled && !['email', 'twitter', 'news'].includes(candidate));
}

const publishAcceptedEvents = (events: WireEvent[]) => {
  const accepted = useFlashWireStore.getState().addEvents(events);
  accepted
    .filter((event) => !event.metadata?.skipAutoAssessment && !isConnectedProviderWireEvent(event))
    .slice(0, 2)
    .forEach((event) => queueBackgroundAssessment(event));
  return accepted;
};

async function executeFlashWireSource(source: FlashWireSource, signal: AbortSignal, publicationBarrier?: Promise<void>) {
  const store = useFlashWireStore.getState();
  const generation = (flashWireSourceGenerations.get(source) || 0) + 1;
  flashWireSourceGenerations.set(source, generation);
  const isCurrent = () => generation === flashWireSourceGenerations.get(source)
    && !signal.aborted
    && isFlashWireSourceEnabled(source);
  activeFlashWireSourceRequests += 1;
  if (activeFlashWireSourceRequests === 1) store.setFetching(true);
  
  let wireEvents: WireEvent[] = [];

  // Public news has one canonical owner: Global Feed. Live Wire is a cache-only
  // projection of that store, so this connector service must never fetch or copy
  // `/api/news/feed` records into useFlashWireStore.

  // Deterministic market feed: ALCO news plus earnings/IPO calendars.
  try {
    if (source === 'financial' && store.connectedSources.financial && !signal.aborted) {
      const financialEvents = await fetchFinancialWireEvents(signal);
      if (isCurrent()) {
        // Financial content is useful on its own; publish it before slower enrichment begins.
        publishAcceptedEvents(financialEvents);
      }
    }
  } catch (error) {
    if (!signal.aborted) console.warn('Flash Wire financial feed skipped:', error);
  }

  // OpenSecrets money-in-politics source for market/policy connection mapping.
  try {
    if (source === 'opensecrets' && store.connectedSources.opensecrets && !signal.aborted) {
      store.setOpenSecretsStatus({ state: 'loading', checkedAt: store.openSecretsStatus.checkedAt });
      const openSecrets = await fetchOpenSecretsWireEvents(signal);
      // Start the slower transport concurrently, but preserve the established
      // financial-first presentation contract for a refresh that owns both.
      await publicationBarrier;
      if (isCurrent()) {
        // Do not let a stale or disabled OpenSecrets request overwrite newer wire state.
        publishAcceptedEvents(openSecrets.events);
        useFlashWireStore.getState().setOpenSecretsStatus({
          state: openSecrets.configured ? openSecrets.cache : 'config-missing',
          checkedAt: Date.now(),
          message: openSecrets.configured
            ? `OpenSecrets enrichment ${openSecrets.cache}.`
            : 'Public OpenSecrets-scoped results loaded; the official API key is not configured.',
        });
      }
    }
  } catch (error) {
    if (source === 'opensecrets' && isCurrent()) {
      useFlashWireStore.getState().setOpenSecretsStatus({
        state: 'unavailable',
        checkedAt: Date.now(),
        message: error instanceof Error ? error.message : 'OpenSecrets enrichment is unavailable.',
      });
    }
    if (!signal.aborted) console.warn('Flash Wire OpenSecrets feed skipped:', error);
  }

  // AI event synthesis is opt-in. Scheduled and ordinary refreshes remain deterministic and quota-free.
  if (source === 'ai' && !signal.aborted) try {
    const sources = Object.entries(store.connectedSources)
      // Public news is owned by Global Feed. Keeping it out of this legacy
      // generator prevents a second, synthetic copy from entering Flash Wire.
      .filter(([source, isConnected]) => isConnected && !['email', 'twitter', 'news'].includes(source))
      .map(([source]) => source)
      .join(', ');

    if (sources.length > 0) {
      if (await hasConfiguredAIProvider()) {
      const timeContext = useTimeStore.getState().getTimeContext();
      const prompt = `CURRENT DATE/TIME: ${timeContext}

You are an intelligence monitor. Use your built-in capabilities to identify breaking news events from TODAY.
Do NOT output any <tool_code> or perform manual searches. Rely on your native grounding and knowledge.
Identify events that are actively breaking or reported within the last 24-48 hours.

Focus on sources like: ${sources}.

Return a JSON object with an "events" array. Each event in the array must have:
- title: A very short, punchy title (under 10 words)
- summary: A 1-2 sentence summary of what is happening (must be current)
- source: The name of the source (e.g., "Reuters", "WSJ", "Twitter")
- sourceType: One of "news", "twitter", "threads", "reddit", "email", "telegram", "discord", "financial", "local", "github", "other"
- url: A valid URL to the real news article or source
- timestamp: The approximate Unix timestamp in milliseconds for when this occurred

IMPORTANT: Return strictly valid JSON containing the "events" array. Do not include markdown blocks or any other text.`;

      const response = await (await getAI()).models.generateContent({
        model: DEEPSEEK_V4_FLASH_ROUTE,
        contents: prompt,
        signal,
        config: {
          tools: [{ googleSearch: {} }],
          responseMimeType: 'application/json'
        }
      });

      let text = response.text || '';
      if (!text && response.candidates?.[0]?.content?.parts) {
        for (const part of response.candidates[0].content.parts) {
          if (part.text) {
            text += part.text;
          }
        }
      }
      
      if (text) {
        let events: any[] = [];
        try {
          let cleaned = text.trim();
          // Extract JSON from markdown or mixed text
          const jsonMatch = cleaned.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
          if (jsonMatch) {
             cleaned = jsonMatch[0];
          }
          const parsed = JSON.parse(cleaned);
          events = Array.isArray(parsed) ? parsed : (parsed.events || []);
        } catch (e) {
          console.error('Failed to parse Flash Wire events JSON:', e, text);
        }
        
        const aiEvents = events.map(e => ({
          id: Math.random().toString(36).substring(2, 15),
          title: e.title,
          summary: e.summary,
          source: e.source,
          sourceType: e.sourceType as any,
          url: e.url,
          timestamp: parseFinancialTimestamp(e.timestamp),
          // A model wrote this event from its own search; it is not a source observation until its link is checked.
          metadata: { generatedBy: 'model', model: DEEPSEEK_V4_FLASH_ROUTE, epistemicStatus: 'model_generated' },
        })).filter(event => event.timestamp > 0);
        wireEvents = [...wireEvents, ...aiEvents];
      }
      }
    }
  } catch (error: any) {
    if (signal.aborted) {
      // Source/caller cancellation is an expected lifecycle transition.
    } else if (isMissingProviderKeyError(error)) {
      noteMissingAIProvider();
    } else if (
      [401, 402, 403, 429, 503].includes(Number(error?.status)) ||
      error?.message?.includes('RESOURCE_EXHAUSTED') ||
      error?.code === 'PROVIDER_COOLDOWN'
    ) {
      console.info('AI Flash Wire is temporarily paused; deterministic feeds remain active.');
    } else {
      console.error('Failed to fetch AI flash wire updates:', error);
    }
  }

  try {
    if (wireEvents.length > 0 && isCurrent()) {
      publishAcceptedEvents(wireEvents);
      
      // Flash Wire is a bounded presentation/intake cache. It must not create
      // Entity Store or Blackboard facts as a hidden side effect. Governed
      // persistence starts from a server-issued canonical review receipt.

      // Public financial and explicit AI events remain separate from connector reads.
    }
  } catch (error) {
    if (!signal.aborted) console.error('Failed to process flash wire updates:', error);
  } finally {
    activeFlashWireSourceRequests = Math.max(0, activeFlashWireSourceRequests - 1);
    if (activeFlashWireSourceRequests === 0) useFlashWireStore.getState().setFetching(false);
  }
}

function acquireFlashWireSource(source: FlashWireSource, signal?: AbortSignal, publicationBarrier?: Promise<void>) {
  if (signal?.aborted) return Promise.resolve();
  const existing = flashWireRequests.get(source);
  if (existing?.controller.signal.aborted) {
    existing.unsubscribeSource();
    flashWireRequests.delete(source);
  }
  if (!flashWireRequests.has(source)) {
    const controller = new AbortController();
    const previousOpenSecretsStatus = useFlashWireStore.getState().openSecretsStatus;
    const request: FlashWireRequest = {
      controller,
      promise: Promise.resolve(),
      consumers: new Set(),
      settled: false,
      unsubscribeSource: () => undefined,
    };
    request.unsubscribeSource = useFlashWireStore.subscribe(() => {
      if (!isFlashWireSourceEnabled(source) && !controller.signal.aborted) {
        controller.abort(new DOMException(`${source} Flash Wire source was disabled.`, 'AbortError'));
      }
    });
    request.promise = Promise.resolve().then(() => executeFlashWireSource(source, controller.signal, publicationBarrier)).finally(() => {
      request.settled = true;
      request.unsubscribeSource();
      if (flashWireRequests.get(source) === request) {
        flashWireRequests.delete(source);
        if (source === 'opensecrets' && useFlashWireStore.getState().openSecretsStatus.state === 'loading') {
          useFlashWireStore.getState().setOpenSecretsStatus(previousOpenSecretsStatus);
        }
      }
    });
    flashWireRequests.set(source, request);
  }
  const request = flashWireRequests.get(source)!;
  const token = Symbol('flash-wire-consumer');
  request.consumers.add(token);
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const release = () => {
      signal?.removeEventListener('abort', onAbort);
      request.consumers.delete(token);
      if (!request.settled && request.consumers.size === 0) {
        request.controller.abort(new DOMException(`No ${source} Flash Wire consumers remain.`, 'AbortError'));
      }
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      release();
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    request.promise.then(() => {
      if (settled) return;
      settled = true;
      release();
      resolve();
    }, (error) => {
      if (settled) return;
      settled = true;
      release();
      reject(error);
    });
  });
}

export function fetchFlashWireUpdates(options: { includeAI?: boolean; signal?: AbortSignal } = {}) {
  if (options.signal?.aborted) return Promise.resolve();
  const sourceConsumers: Promise<void>[] = [];
  const store = useFlashWireStore.getState();
  let financialPublication: Promise<void> | undefined;
  if (store.connectedSources.financial) {
    sourceConsumers.push(acquireFlashWireSource('financial', options.signal));
    financialPublication = flashWireRequests.get('financial')?.promise;
  }
  if (store.connectedSources.opensecrets) {
    sourceConsumers.push(acquireFlashWireSource('opensecrets', options.signal, financialPublication));
  }
  if (options.includeAI && isFlashWireSourceEnabled('ai')) sourceConsumers.push(acquireFlashWireSource('ai', options.signal));
  return Promise.all(sourceConsumers).then(() => undefined);
}

async function getQuickAssessmentPacket(event: WireEvent): Promise<FlashWireAssessment> {
  const instant = event.aiAssessmentData || buildInstantAssessment(event);
  try {
    if (!(await hasConfiguredAIProvider())) {
      return instant;
    }

    const timeContext = useTimeStore.getState().getTimeContext();
    const prompt = `${timeContext}
Return only compact JSON intelligence for this event in English, even when the source title or summary is in another language. Strategic impact, entity descriptions, chronology, threat vectors, risks, and mitigation must all be written in clear English. Discuss the event, not the outlet. Do not browse. Use explicit dates only when present.
Title: ${compactAssessmentText(event.title, 240)}
Summary: ${compactAssessmentText(event.summary, 900)}
Source: ${compactAssessmentText(event.source, 160)}
Source type: ${event.sourceType}
Shape: {"strategicImpact":[""],"entityRadar":[{"name":"","type":"person|organization|location|concept","description":""}],"chronology":[{"time":"","event":""}],"threatMatrix":{"riskLevel":"LOW|MEDIUM|HIGH|CRITICAL","primaryVector":"","secondaryRisks":[""],"mitigation":""}}`;

    const response = await (await getAI()).models.generateContent({
      model: DEEPSEEK_V4_FLASH_ROUTE,
      contents: prompt,
      signal: AbortSignal.timeout(QUICK_ASSESSMENT_DEADLINE_MS),
      config: {
        temperature: 0.1,
        maxOutputTokens: 650,
        reasoning: { effort: 'none', exclude: true },
        providerPreferences: {
          sort: { by: 'throughput' },
          preferred_max_latency: { p90: 2 },
        },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            strategicImpact: { type: Type.ARRAY, items: { type: Type.STRING } },
            entityRadar: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  type: { type: Type.STRING, enum: ['person', 'organization', 'location', 'concept'] },
                  description: { type: Type.STRING },
                },
                required: ['name', 'type', 'description'],
              },
            },
            chronology: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  time: { type: Type.STRING },
                  event: { type: Type.STRING },
                },
                required: ['time', 'event'],
              },
            },
            threatMatrix: {
              type: Type.OBJECT,
              properties: {
                riskLevel: { type: Type.STRING, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
                primaryVector: { type: Type.STRING },
                secondaryRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
                mitigation: { type: Type.STRING },
              },
              required: ['riskLevel', 'primaryVector', 'secondaryRisks', 'mitigation'],
            },
          },
          required: ['strategicImpact', 'entityRadar', 'chronology', 'threatMatrix'],
        },
      }
    });

    let text = response.text || '';
    if (!text && response.candidates?.[0]?.content?.parts) {
      for (const part of response.candidates[0].content.parts) {
        if (part.text) {
          text += part.text;
        }
      }
    }
    const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    return cleaned ? normalizeAssessment(JSON.parse(cleaned), instant) : instant;
  } catch (error: any) {
    const serializedError = JSON.stringify(error);
    const temporarilyUnavailable = (
      error?.name === 'AbortError'
      || error?.name === 'TimeoutError'
      || error?.message?.includes('signal timed out')
      || error?.message?.includes('429')
      || error?.message?.includes('RESOURCE_EXHAUSTED')
      || serializedError.includes('429')
    );
    if (temporarilyUnavailable) {
      quickAssessmentCooldownUntil = Date.now() + QUICK_ASSESSMENT_COOLDOWN_MS;
      console.info('Flash Wire AI assessments paused for five minutes after a provider timeout or rate limit; instant assessments remain active.');
    } else {
      console.error('Failed to get assessment:', error);
    }
    return instant;
  }
}

export async function getQuickAssessment(event: WireEvent): Promise<string> {
  return formatAssessment(await getQuickAssessmentPacket(event));
}

// Background poller
let pollerScheduler: ReturnType<typeof startVisibilityOwnedInterval> | null = null;
let pollerTimeout: number | null = null;
let pollerSubscribers = 0;
let pollerController: AbortController | null = null;

const runVisibleFlashWireFetch = () => {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  const sources = useFlashWireStore.getState().connectedSources;
  if (!sources.financial && !sources.opensecrets) return;
  void fetchFlashWireUpdates({ signal: pollerController?.signal });
};

let releaseReadRetention: (() => void) | null = null;

export function startFlashWirePoller() {
  pollerSubscribers += 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    stopFlashWirePoller();
  };
  if (pollerScheduler) return release;
  pollerController = new AbortController();
  releaseReadRetention = ownStockDeskRetention();
  const ownedController = pollerController;
  
  if (pollerSubscribers > 0 && !ownedController.signal.aborted && pollerController === ownedController) {
    pollerTimeout = window.setTimeout(() => {
      pollerTimeout = null;
      runVisibleFlashWireFetch();
    }, 5_000);
  }
  
  // Background sync is intentionally slower than manual refreshes to keep the shell responsive.
  pollerScheduler = startVisibilityOwnedInterval(runVisibleFlashWireFetch, 10 * 60 * 1000, { appWide: true });
  return release;
}

function stopFlashWirePoller() {
  pollerSubscribers = Math.max(0, pollerSubscribers - 1);
  if (pollerSubscribers > 0) return;
  pollerController?.abort(new DOMException('No Flash Wire subscribers remain.', 'AbortError'));
  pollerController = null;
  if (pollerTimeout) {
    clearTimeout(pollerTimeout);
    pollerTimeout = null;
  }
  pollerScheduler?.stop();
  pollerScheduler = null;
  releaseReadRetention?.();
  releaseReadRetention = null;
}
