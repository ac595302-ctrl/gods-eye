import {intersectSourcePolicies} from '../../../platform/memory/adapter/sourcePolicy';
import { Type } from '../../../shared/aiSchemaTypes';
import { stableHash } from '../../../utils/stableHash';
import type { WorldMemoryIngestRequest } from '../../../types/worldMemory';
import { articleTopicKnowledgeSlugs, normalizeArticleTopicResult } from '../../global-feed/runtime/canonical-news/canonicalArticleTopics';
import { normalizeCanonicalNewsUrl } from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';
import {
  READER_KNOWLEDGE_SCHEMA_VERSION,
  type KnowledgeExtractionPacket,
  type RawKnowledgeExtractionPacket,
  type ReaderKnowledgeClassifier,
  type ReaderKnowledgeContext,
  type ReaderKnowledgeEntityType,
  type ReaderKnowledgeSourceField,
  type ReaderWorldMemoryProjectionOptions,
} from '../../../types/readerKnowledge';

const LIMITS = {
  synopsis: 1_500,
  classifiers: 20,
  entities: 40,
  events: 30,
  connections: 60,
  causalLinks: 20,
  evidence: 60,
  uncertainties: 20,
} as const;

const ENTITY_TYPES = new Set<ReaderKnowledgeEntityType>([
  'person', 'organization', 'location', 'asset', 'product', 'concept', 'other',
]);
const SOURCE_FIELDS = new Set<ReaderKnowledgeSourceField>(['title', 'body', 'metadata']);
const EVENT_STATUSES = new Set(['reported', 'confirmed', 'planned', 'ongoing', 'completed', 'disputed', 'unknown']);
const CAUSAL_STATUSES = new Set(['asserted', 'inferred', 'disputed']);
const RELATION_MODALITIES = new Set(['asserted', 'alleged', 'predicted', 'denied']);
const CAUSAL_MODALITIES = new Set(['observed', 'alleged', 'predicted', 'counterfactual']);

function text(value: unknown, limit = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function normalizedIdentity(value: unknown) {
  return text(value, 500)
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function confidence(value: unknown, fallback = 0.5) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(1, Math.max(0, parsed));
}

function evidenceAwareConfidence(value: unknown, verifiedEvidenceCount: number, unsupportedCap = 0.45) {
  const score = confidence(value);
  return verifiedEvidenceCount > 0 ? score : Math.min(score, unsupportedCap);
}

function strings(value: unknown, limit = 20, charLimit = 240) {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.map((item) => text(item, charLimit)).filter(Boolean))).slice(0, limit);
}

function classifiers(value: unknown): ReaderKnowledgeClassifier[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((candidate) => {
    const raw = candidate && typeof candidate === 'object' ? candidate as Record<string, unknown> : {};
    const dimension = text(raw.dimension, 80).toLowerCase();
    const classifierValue = text(raw.value, 160);
    const key = `${dimension}:${normalizedIdentity(classifierValue)}`;
    if (!dimension || !classifierValue || seen.has(key)) return [];
    seen.add(key);
    return [{ dimension, value: classifierValue, confidence: confidence(raw.confidence) }];
  }).slice(0, LIMITS.classifiers);
}

function locateEvidence(quote: string, context: ReaderKnowledgeContext, requestedField: ReaderKnowledgeSourceField) {
  const candidates: Array<{ field: ReaderKnowledgeSourceField; value: string }> = requestedField === 'title'
    ? [{ field: 'title', value: context.title }, { field: 'body', value: context.content }]
    : [{ field: 'body', value: context.content }, { field: 'title', value: context.title }];
  for (const candidate of candidates) {
    const direct = candidate.value.indexOf(quote);
    const start = direct >= 0 ? direct : candidate.value.toLocaleLowerCase('en-US').indexOf(quote.toLocaleLowerCase('en-US'));
    if (start >= 0) return { sourceField: candidate.field, start, end: start + quote.length, verified: true };

    // Models commonly collapse line breaks while quoting HTML-derived text.
    // Preserve offsets into the original source while allowing only whitespace
    // normalization; this does not turn paraphrases into verified evidence.
    let normalized = '';
    const originalOffsets: number[] = [];
    let pendingSpace = false;
    for (let index = 0; index < candidate.value.length; index += 1) {
      const character = candidate.value[index];
      if (/\s/.test(character)) {
        pendingSpace = normalized.length > 0;
        continue;
      }
      if (pendingSpace) {
        normalized += ' ';
        originalOffsets.push(index);
        pendingSpace = false;
      }
      normalized += character.toLocaleLowerCase('en-US');
      originalOffsets.push(index);
    }
    const normalizedQuote = quote.replace(/\s+/g, ' ').trim().toLocaleLowerCase('en-US');
    const normalizedStart = normalized.indexOf(normalizedQuote);
    if (normalizedStart >= 0) {
      const originalStart = originalOffsets[normalizedStart];
      const originalEndOffset = originalOffsets[normalizedStart + normalizedQuote.length - 1];
      if (originalStart != null && originalEndOffset != null) {
        return { sourceField: candidate.field, start: originalStart, end: originalEndOffset + 1, verified: true };
      }
    }
  }
  return { sourceField: requestedField, verified: false };
}

function refLookupKey(value: unknown) {
  return text(value, 300).toLocaleLowerCase('en-US');
}

export function readerKnowledgePromptContract() {
  return 'Also populate knowledge: a sparse evidence-grounded graph, not prose duplication (max 24 entities, 16 events, 32 connections, 12 causal links, 40 evidence spans). Use localRef values only for in-packet references; include only named entities/material events, strong identifiers when stated, and typed connections/causal claims with polarity, modality, validity time, mechanism, alternatives, and confounders when supported. Every claim must cite evidenceRefs whose quote is verbatim from title/body; one span may support multiple claims. Mark inference/uncertainty instead of inventing facts; confidence is 0..1 and should vary with evidence quality.';
}

const classifierSchema = {
  type: Type.OBJECT,
  properties: {
    dimension: { type: Type.STRING, description: 'Compact classifier dimension, e.g. topic, jurisdiction, sector, risk, verification.' },
    value: { type: Type.STRING },
    confidence: { type: Type.NUMBER },
  },
  required: ['dimension', 'value', 'confidence'],
};

export const READER_KNOWLEDGE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    synopsis: { type: Type.STRING, description: 'Dense 1-3 sentence factual synthesis including the central actors, event, context, and consequence.' },
    classifiers: { type: Type.ARRAY, items: classifierSchema },
    entities: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          localRef: { type: Type.STRING },
          name: { type: Type.STRING },
          type: { type: Type.STRING, enum: ['person', 'organization', 'location', 'asset', 'product', 'concept', 'other'] },
          role: { type: Type.STRING },
          aliases: { type: Type.ARRAY, items: { type: Type.STRING } },
          identifiers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: { scheme: { type: Type.STRING }, value: { type: Type.STRING } },
              required: ['scheme', 'value'],
            },
          },
          classifiers: { type: Type.ARRAY, items: classifierSchema },
          confidence: { type: Type.NUMBER },
          evidenceRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['localRef', 'name', 'type', 'role', 'aliases', 'identifiers', 'classifiers', 'confidence', 'evidenceRefs'],
      },
    },
    events: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          localRef: { type: Type.STRING },
          label: { type: Type.STRING },
          eventType: { type: Type.STRING },
          time: { type: Type.STRING },
          startTime: { type: Type.STRING },
          endTime: { type: Type.STRING },
          timePrecision: { type: Type.STRING },
          status: { type: Type.STRING, enum: ['reported', 'confirmed', 'planned', 'ongoing', 'completed', 'disputed', 'unknown'] },
          description: { type: Type.STRING },
          participantRefs: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: { entityRef: { type: Type.STRING }, role: { type: Type.STRING } },
              required: ['entityRef', 'role'],
            },
          },
          locationRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
          classifiers: { type: Type.ARRAY, items: classifierSchema },
          confidence: { type: Type.NUMBER },
          evidenceRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['localRef', 'label', 'time', 'status', 'description', 'participantRefs', 'locationRefs', 'classifiers', 'confidence', 'evidenceRefs'],
      },
    },
    connections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          localRef: { type: Type.STRING }, sourceRef: { type: Type.STRING }, targetRef: { type: Type.STRING },
          predicate: { type: Type.STRING }, direction: { type: Type.STRING, enum: ['directed', 'symmetric'] },
          polarity: { type: Type.STRING, enum: ['positive', 'negative'] },
          modality: { type: Type.STRING, enum: ['asserted', 'alleged', 'predicted', 'denied'] },
          validFrom: { type: Type.STRING }, validTo: { type: Type.STRING },
          context: { type: Type.STRING }, confidence: { type: Type.NUMBER },
          evidenceRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['localRef', 'sourceRef', 'targetRef', 'predicate', 'direction', 'context', 'confidence', 'evidenceRefs'],
      },
    },
    causalLinks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          localRef: { type: Type.STRING }, causeEventRef: { type: Type.STRING }, effectEventRef: { type: Type.STRING },
          mechanism: { type: Type.STRING }, status: { type: Type.STRING, enum: ['asserted', 'inferred', 'disputed'] },
          modality: { type: Type.STRING, enum: ['observed', 'alleged', 'predicted', 'counterfactual'] },
          alternativeCauses: { type: Type.ARRAY, items: { type: Type.STRING } },
          confounders: { type: Type.ARRAY, items: { type: Type.STRING } },
          confidence: { type: Type.NUMBER }, evidenceRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['localRef', 'causeEventRef', 'effectEventRef', 'mechanism', 'status', 'confidence', 'evidenceRefs'],
      },
    },
    evidence: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          localRef: { type: Type.STRING }, quote: { type: Type.STRING },
          sourceField: { type: Type.STRING, enum: ['title', 'body', 'metadata'] },
          supports: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['localRef', 'quote', 'sourceField', 'supports'],
      },
    },
    uncertainties: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          claim: { type: Type.STRING }, reason: { type: Type.STRING }, impact: { type: Type.STRING, enum: ['low', 'medium', 'high'] },
          evidenceRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['claim', 'reason', 'impact', 'evidenceRefs'],
      },
    },
  },
  required: ['synopsis', 'classifiers', 'entities', 'events', 'connections', 'causalLinks', 'evidence', 'uncertainties'],
};

/** One article, one knowledge source, whichever producer read it (F-034). Reader, background and batch extraction and
 * the feed's provisional pass key an article by the URL form the canonical news record uses (tracking parameters, the
 * fragment, `www.` and a trailing slash removed), so a Reader opened through a tracked link joins the feed's extraction.
 * A URL already in that form keeps its earlier key. Mail and items without a URL keep their own scope. */
export function readerKnowledgeSourceId(context: Pick<ReaderKnowledgeContext, 'kind' | 'url' | 'publisher' | 'title'>) {
  const articleUrl = context.kind === 'gmail' ? null : normalizeCanonicalNewsUrl(context.url);
  return `knowledge-source:${stableHash(articleUrl || context.url || `${context.kind}:${context.publisher || ''}:${context.title}`)}`;
}

export function normalizeKnowledgeExtractionPacket(rawValue: unknown, context: ReaderKnowledgeContext): KnowledgeExtractionPacket {
  const raw = rawValue && typeof rawValue === 'object' ? rawValue as Partial<RawKnowledgeExtractionPacket> : {};
  const sourceId = readerKnowledgeSourceId(context);
  const evidenceRefMap = new Map<string, string>();
  const seenEvidenceIds = new Set<string>();
  const evidence = (Array.isArray(raw.evidence) ? raw.evidence : []).slice(0, LIMITS.evidence).flatMap((candidate) => {
    const quote = text(candidate?.quote, 600);
    if (!quote) return [];
    const requestedField = SOURCE_FIELDS.has(candidate?.sourceField as ReaderKnowledgeSourceField)
      ? candidate.sourceField as ReaderKnowledgeSourceField
      : 'body';
    const located = locateEvidence(quote, context, requestedField);
    const id = `reader-evidence:${stableHash(`${sourceId}|${located.sourceField}|${normalizedIdentity(quote)}`)}`;
    if (candidate?.localRef) evidenceRefMap.set(refLookupKey(candidate.localRef), id);
    if (seenEvidenceIds.has(id)) return [];
    seenEvidenceIds.add(id);
    return [{
      id,
      quote,
      sourceField: located.sourceField,
      supports: strings(candidate?.supports, 20, 180),
      ...(located.start == null ? {} : { start: located.start, end: located.end }),
      verified: located.verified,
    }];
  });
  const verifiedEvidenceIds = new Set(evidence.filter((item) => item.verified).map((item) => item.id));
  const resolveEvidence = (refs: unknown) => strings(refs, 20, 300)
    .map((ref) => evidenceRefMap.get(refLookupKey(ref)))
    .filter((id): id is string => Boolean(id && verifiedEvidenceIds.has(id)));

  const objectRefMap = new Map<string, string>();
  const entityNameMap = new Map<string, string>();
  const seenEntityIds = new Set<string>();
  const rawEntities = (Array.isArray(raw.entities) ? raw.entities : []).slice(0, LIMITS.entities);
  const nameCounts = new Map<string, number>();
  for(const candidate of rawEntities){const key=String(candidate?.type||'other')+'|'+normalizedIdentity(candidate?.name);nameCounts.set(key,(nameCounts.get(key)||0)+1);}
  const entities = rawEntities.flatMap((candidate) => {
    const name = text(candidate?.name, 220);
    if (!name) return [];
    const type = ENTITY_TYPES.has(candidate?.type as ReaderKnowledgeEntityType) ? candidate.type as ReaderKnowledgeEntityType : 'other';
    // Reader extraction provides source-scoped mentions, not a claim of global
    // identity. Canonical World Memory may merge them later using strong IDs.
    const evidenceIds = resolveEvidence(candidate?.evidenceRefs);
    // Separate same-named people/organizations with different retained contexts.
    // A model localRef routes graph references; it is never global identity.
    const duplicateContext = (nameCounts.get(type+'|'+normalizedIdentity(name))||0)>1
      ? '|context:'+stableHash([text(candidate?.role,360),evidenceIds]) : '';
    const id = `reader-entity:${stableHash(`${sourceId}|${type}|${normalizedIdentity(name)}${duplicateContext}`)}`;
    if (candidate?.localRef) objectRefMap.set(refLookupKey(candidate.localRef), id);
    if((nameCounts.get(type+'|'+normalizedIdentity(name))||0)===1)entityNameMap.set(normalizedIdentity(name), id);
    if (seenEntityIds.has(id)) return [];
    seenEntityIds.add(id);
    return [{
      id,
      identityScope: 'source' as const,
      name,
      type,
      role: text(candidate?.role, 360),
      aliases: strings(candidate?.aliases, 12, 160),
      identifiers: Object.fromEntries((Array.isArray(candidate?.identifiers) ? candidate.identifiers : []).flatMap((identifier) => {
        const scheme = text(identifier?.scheme, 60).toLowerCase();
        const value = text(identifier?.value, 240);
        return scheme && value ? [[scheme, value] as const] : [];
      }).slice(0, 16)),
      classifiers: classifiers(candidate?.classifiers),
      confidence: evidenceAwareConfidence(candidate?.confidence, evidenceIds.length),
      evidenceIds,
    }];
  });

  const seenEventIds = new Set<string>();
  const events = (Array.isArray(raw.events) ? raw.events : []).slice(0, LIMITS.events).flatMap((candidate, eventIndex) => {
    const label = text(candidate?.label, 260);
    if (!label) return [];
    const time = text(candidate?.time, 120) || 'unknown';
    // The first event is the source's primary event candidate. Anchoring it to
    // the stable source URL lets a snippet observation be enriched by Secure
    // Reader without creating a second event merely because the model renders
    // the time or headline differently. Secondary events remain content-keyed.
    const eventIdentity = eventIndex === 0 ? 'primary' : `${normalizedIdentity(time)}|${normalizedIdentity(label)}`;
    const id = `reader-event:${stableHash(`${sourceId}|${eventIdentity}`)}`;
    if (candidate?.localRef) objectRefMap.set(refLookupKey(candidate.localRef), id);
    if (seenEventIds.has(id)) return [];
    seenEventIds.add(id);
    const evidenceIds = resolveEvidence(candidate?.evidenceRefs);
    return [{
      id,
      identityScope: 'source' as const,
      label,
      eventType: text(candidate?.eventType, 120) || undefined,
      time,
      startTime: text(candidate?.startTime, 120) || undefined,
      endTime: text(candidate?.endTime, 120) || undefined,
      timePrecision: text(candidate?.timePrecision, 80) || undefined,
      status: EVENT_STATUSES.has(String(candidate?.status)) ? candidate!.status : 'unknown',
      description: text(candidate?.description, 700),
      participants: (Array.isArray(candidate?.participantRefs) ? candidate.participantRefs : []).flatMap((participant) => {
        const entityId = objectRefMap.get(refLookupKey(participant?.entityRef))
          || entityNameMap.get(normalizedIdentity(participant?.entityRef));
        return entityId ? [{ entityId, role: text(participant?.role, 180) }] : [];
      }).slice(0, 30),
      locationEntityIds: strings(candidate?.locationRefs, 12, 300).map((ref) => (
        objectRefMap.get(refLookupKey(ref)) || entityNameMap.get(normalizedIdentity(ref))
      )).filter((id): id is string => Boolean(id)),
      classifiers: classifiers(candidate?.classifiers),
      confidence: evidenceAwareConfidence(candidate?.confidence, evidenceIds.length),
      evidenceIds,
    }];
  });
  const eventIds = new Set(events.map((event) => event.id));
  const resolveObject = (ref: unknown) => objectRefMap.get(refLookupKey(ref)) || entityNameMap.get(normalizedIdentity(ref));

  // Replace model-local references with stable object IDs. Relationship and
  // causal evidence is carried by each claim's evidenceIds, so the evidence
  // record only needs direct entity/event targets here.
  evidence.forEach((item) => {
    item.supports = Array.from(new Set(item.supports
      .map((ref) => resolveObject(ref))
      .filter((id): id is string => Boolean(id))));
  });

  const seenConnectionIds = new Set<string>();
  const connections = (Array.isArray(raw.connections) ? raw.connections : []).slice(0, LIMITS.connections).flatMap((candidate) => {
    const sourceId = resolveObject(candidate?.sourceRef);
    const targetId = resolveObject(candidate?.targetRef);
    const predicate = text(candidate?.predicate, 120).toLowerCase();
    if (!sourceId || !targetId || sourceId === targetId || !predicate) return [];
    const id = `reader-relation:${stableHash(`${sourceId}|${predicate}|${targetId}`)}`;
    if (seenConnectionIds.has(id)) return [];
    seenConnectionIds.add(id);
    const evidenceIds = resolveEvidence(candidate?.evidenceRefs);
    return [{
      id,
      sourceId,
      targetId,
      predicate,
      direction: candidate?.direction === 'symmetric' ? 'symmetric' as const : 'directed' as const,
      polarity: candidate?.polarity === 'negative' ? 'negative' as const : 'positive' as const,
      modality: RELATION_MODALITIES.has(String(candidate?.modality)) ? candidate!.modality : 'asserted',
      validFrom: text(candidate?.validFrom, 120) || undefined,
      validTo: text(candidate?.validTo, 120) || undefined,
      context: text(candidate?.context, 500),
      confidence: evidenceAwareConfidence(candidate?.confidence, evidenceIds.length, 0.35),
      evidenceIds,
    }];
  });

  const seenCausalIds = new Set<string>();
  const causalLinks = (Array.isArray(raw.causalLinks) ? raw.causalLinks : []).slice(0, LIMITS.causalLinks).flatMap((candidate) => {
    const causeEventId = resolveObject(candidate?.causeEventRef);
    const effectEventId = resolveObject(candidate?.effectEventRef);
    if (!causeEventId || !effectEventId || causeEventId === effectEventId || !eventIds.has(causeEventId) || !eventIds.has(effectEventId)) return [];
    const mechanism = text(candidate?.mechanism, 500);
    const id = `reader-causal:${stableHash(`${causeEventId}|${normalizedIdentity(mechanism)}|${effectEventId}`)}`;
    if (seenCausalIds.has(id)) return [];
    seenCausalIds.add(id);
    const evidenceIds = resolveEvidence(candidate?.evidenceRefs);
    return [{
      id,
      causeEventId,
      effectEventId,
      mechanism,
      status: CAUSAL_STATUSES.has(String(candidate?.status)) ? candidate!.status : 'inferred',
      modality: CAUSAL_MODALITIES.has(String(candidate?.modality)) ? candidate!.modality : 'alleged',
      alternativeCauses: strings(candidate?.alternativeCauses, 8, 300),
      confounders: strings(candidate?.confounders, 8, 300),
      confidence: evidenceAwareConfidence(candidate?.confidence, evidenceIds.length, 0.35),
      evidenceIds,
    }];
  });

  const uncertainties = (Array.isArray(raw.uncertainties) ? raw.uncertainties : []).slice(0, LIMITS.uncertainties).flatMap((candidate) => {
    const claim = text(candidate?.claim, 500);
    if (!claim) return [];
    return [{
      claim,
      reason: text(candidate?.reason, 500),
      impact: ['low', 'medium', 'high'].includes(String(candidate?.impact)) ? candidate!.impact : 'medium',
      evidenceIds: resolveEvidence(candidate?.evidenceRefs),
    }];
  });

  return {
    schemaVersion: READER_KNOWLEDGE_SCHEMA_VERSION,
    source: {
      id: sourceId,
      kind: context.kind,
      title: text(context.title, 500) || 'Untitled reader item',
      ...(context.url ? { url: text(context.url, 2_000) } : {}),
      ...(context.publisher ? { publisher: text(context.publisher, 300) } : {}),
      ...(context.publishedAt ? { publishedAt: text(context.publishedAt, 120) } : {}),
      contentHash: stableHash(context.content),
    },
    synopsis: text(raw.synopsis, LIMITS.synopsis),
    classifiers: classifiers(raw.classifiers),
    entities,
    events,
    connections,
    causalLinks,
    evidence,
    uncertainties,
    provenance: {
      extractionMethod: context.extractionMethod || 'reader-model-structured',
      generatedAt: new Date().toISOString(),
      ...(context.modelRoute ? { modelRoute: context.modelRoute } : {}),
    },
  };
}

export function buildReaderWorldMemoryPacket(options: ReaderWorldMemoryProjectionOptions): WorldMemoryIngestRequest {
  const privateCapture=options.packet.source.kind==='gmail'||options.sourceApp==='gmail-secure-reader'||['email','twitter'].includes(String(options.metadata?.sourceType));
  const inheritedPolicy=intersectSourcePolicies(options.policy,privateCapture?{sensitivity:'sensitive',retention:'30_days',exportPolicy:'prohibited',modelProcessing:'prohibited',allowedApplications:[options.sourceApp||'gmail-secure-reader'],piiClassification:'confirmed'}:undefined);

  const { packet } = options;
  const articleTopics = options.articleTopicSource
    ? normalizeArticleTopicResult(options.articleTopicSource.articleTopics, {
      title: options.articleTopicSource.title,
      snippet: options.articleTopicSource.snippet,
    })
    : undefined;
  const canonicalTopicSlugs = articleTopics ? articleTopicKnowledgeSlugs(articleTopics) : [];
  const topicTags = options.articleTopicSource
    ? canonicalTopicSlugs
    : [
      'reader', packet.source.kind, packet.source.publisher || '',
      ...packet.classifiers.filter((item) => item.dimension === 'topic' || item.dimension === 'sector').map((item) => item.value),
      ...(options.tags || []),
    ];
  const technicalLabels = options.articleTopicSource
    ? ['reader', packet.source.kind, packet.source.publisher || '', ...(options.tags || [])].filter(Boolean)
    : [];
  const verifiedEvidence = packet.evidence.filter((item) => item.verified);
  const entityNames = packet.entities.map((entity) => entity.name);
  const objectLabels = new Map<string, string>([
    ...packet.entities.map((entity) => [entity.id, entity.name] as const),
    ...packet.events.map((event) => [event.id, event.label] as const),
    ...verifiedEvidence.map((evidence) => [evidence.id, evidence.quote] as const),
  ]);
  const evidenceById = new Map(verifiedEvidence.map((evidence) => [evidence.id, evidence]));
  const evidenceSpans = (ids: string[]) => ids
    .map((id) => evidenceById.get(id)?.quote)
    .filter((quote): quote is string => Boolean(quote))
    .slice(0, 8);
  const graphObjects: Array<Record<string, unknown>> = [
    {
      id: packet.source.id,
      type: 'document_observation',
      // This node represents the captured document, while the publisher is a
      // separate evidence object. Reusing the publisher label made both map to
      // one graph key and silently removed their citation edge.
      label: packet.source.title,
      summary: packet.source.title,
      confidence: 1,
      identityScope: 'source',
      identifiers: packet.source.url ? { url: packet.source.url } : {},
      sourceUrl: packet.source.url,
      contentHash: packet.source.contentHash,
      extractionMethod: packet.provenance.extractionMethod,
    },
    ...packet.entities.map((entity) => ({
      id: entity.id,
      type: entity.type,
      label: entity.name,
      summary: entity.role,
      aliases: entity.aliases,
      identifiers: entity.identifiers,
      classifiers: entity.classifiers,
      confidence: entity.confidence,
      identityScope: entity.identityScope,
      evidenceIds: entity.evidenceIds,
      evidenceSpans: evidenceSpans(entity.evidenceIds),
      epistemicStatus: entity.evidenceIds.length ? 'reported' : 'unverified',
      extractionMethod: packet.provenance.extractionMethod,
    })),
    ...packet.events.map((event, eventIndex) => ({
      id: event.id,
      type: 'event',
      label: event.label,
      summary: event.description,
      confidence: event.confidence,
      identityScope: event.identityScope,
      primaryEvent: eventIndex === 0,
      occurredAt: event.time,
      observationStatus: event.status,
      participants: event.participants,
      locationEntityIds: event.locationEntityIds,
      classifiers: event.classifiers,
      evidenceIds: event.evidenceIds,
      evidenceSpans: evidenceSpans(event.evidenceIds),
      epistemicStatus: event.evidenceIds.length ? event.status : 'unverified',
      sourceUrl: packet.source.url,
      extractionMethod: packet.provenance.extractionMethod,
    })),
    ...verifiedEvidence.map((evidence) => ({
      id: evidence.id,
      type: 'mention_evidence',
      label: text(evidence.quote, 140),
      summary: evidence.quote,
      confidence: evidence.verified ? 1 : 0.2,
      identityScope: 'source',
      sourceField: evidence.sourceField,
      spanStart: evidence.start,
      spanEnd: evidence.end,
      verified: evidence.verified,
      supports: evidence.supports,
      sourceUrl: packet.source.url,
      extractionMethod: packet.provenance.extractionMethod,
    })),
  ];
  const graphLinks: Array<Record<string, unknown>> = [];
  const pushEvidenceLinks = (targetId: string, ids: string[]) => {
    ids.forEach((evidenceId) => {
      const evidence = evidenceById.get(evidenceId);
      if (!evidence) return;
      graphLinks.push({
        sourceId: evidenceId,
        targetId,
        type: 'supports',
        label: 'supports',
        confidence: evidence.verified ? 0.98 : 0.25,
        evidenceIds: [evidenceId],
        evidenceSpans: [evidence.quote],
        evidence: evidence.quote,
        status: evidence.verified ? 'verified' : 'draft',
        epistemicStatus: evidence.verified ? 'observed' : 'unverified',
        modality: 'asserted',
      });
    });
  };

  packet.entities.forEach((entity) => pushEvidenceLinks(entity.id, entity.evidenceIds));
  packet.events.forEach((event) => {
    graphLinks.push({
      sourceId: packet.source.id,
      targetId: event.id,
      sourceType: 'evidence',
      targetType: 'event',
      type: 'reports_on',
      label: 'reports on',
      confidence: event.confidence,
      evidenceIds: event.evidenceIds,
      evidenceSpans: evidenceSpans(event.evidenceIds),
      status: 'draft',
      epistemicStatus: event.status,
      modality: 'asserted',
    });
    pushEvidenceLinks(event.id, event.evidenceIds);
    event.participants.forEach((participant) => {
      graphLinks.push({
        sourceId: participant.entityId,
        targetId: event.id,
        sourceType: 'entity',
        targetType: 'event',
        type: 'participates_in',
        label: participant.role || 'participates in',
        confidence: event.confidence,
        evidenceIds: event.evidenceIds,
        evidenceSpans: evidenceSpans(event.evidenceIds),
        status: 'draft',
        epistemicStatus: event.status,
        modality: 'asserted',
      });
    });
    event.locationEntityIds.forEach((locationId) => {
      graphLinks.push({
        sourceId: event.id,
        targetId: locationId,
        sourceType: 'event',
        targetType: 'location',
        type: 'located_at',
        label: 'located at',
        confidence: event.confidence,
        evidenceIds: event.evidenceIds,
        evidenceSpans: evidenceSpans(event.evidenceIds),
        status: 'draft',
        epistemicStatus: event.status,
        modality: 'asserted',
      });
    });
  });

  packet.connections.forEach((connection) => {
    const claimId = `reader-claim:${stableHash(connection.id)}`;
    const sourceLabel = objectLabels.get(connection.sourceId) || 'Source object';
    const targetLabel = objectLabels.get(connection.targetId) || 'Target object';
    graphObjects.push({
      id: claimId,
      type: 'relationship_claim',
      label: text(`${sourceLabel} ${connection.predicate} ${targetLabel}`, 140),
      summary: connection.context,
      confidence: connection.confidence,
      identityScope: 'source',
      subjectId: connection.sourceId,
      objectId: connection.targetId,
      predicate: connection.predicate,
      direction: connection.direction,
      evidenceIds: connection.evidenceIds,
      evidenceSpans: evidenceSpans(connection.evidenceIds),
      epistemicStatus: connection.evidenceIds.length ? 'reported' : 'unverified',
      modality: 'asserted',
      status: 'draft',
      extractionMethod: packet.provenance.extractionMethod,
    });
    pushEvidenceLinks(claimId, connection.evidenceIds);
    graphLinks.push({
      sourceId: connection.sourceId,
      targetId: connection.targetId,
      type: connection.predicate,
      label: connection.predicate,
      evidence: connection.context,
      confidence: connection.confidence,
      direction: connection.direction,
      evidenceIds: connection.evidenceIds,
      evidenceSpans: evidenceSpans(connection.evidenceIds),
      claimObjectId: claimId,
      status: 'draft',
      epistemicStatus: connection.evidenceIds.length ? 'reported' : 'unverified',
      modality: 'asserted',
    });
  });

  packet.causalLinks.forEach((causalLink) => {
    const claimId = `reader-causal-claim:${stableHash(causalLink.id)}`;
    const causeLabel = objectLabels.get(causalLink.causeEventId) || 'Cause event';
    const effectLabel = objectLabels.get(causalLink.effectEventId) || 'Effect event';
    graphObjects.push({
      id: claimId,
      type: 'causal_claim',
      label: text(`${causeLabel} → ${effectLabel}`, 140),
      summary: causalLink.mechanism,
      confidence: causalLink.confidence,
      identityScope: 'source',
      causeEventId: causalLink.causeEventId,
      effectEventId: causalLink.effectEventId,
      mechanism: causalLink.mechanism,
      evidenceIds: causalLink.evidenceIds,
      evidenceSpans: evidenceSpans(causalLink.evidenceIds),
      epistemicStatus: causalLink.status,
      modality: causalLink.status,
      polarity: causalLink.status === 'disputed' ? 'negative' : 'positive',
      status: 'draft',
      extractionMethod: packet.provenance.extractionMethod,
    });
    pushEvidenceLinks(claimId, causalLink.evidenceIds);
    graphLinks.push({
      sourceId: causalLink.causeEventId,
      targetId: causalLink.effectEventId,
      sourceType: 'event',
      targetType: 'event',
      type: 'causes',
      label: 'causes',
      evidence: causalLink.mechanism,
      mechanism: causalLink.mechanism,
      confidence: causalLink.confidence,
      evidenceIds: causalLink.evidenceIds,
      evidenceSpans: evidenceSpans(causalLink.evidenceIds),
      claimObjectId: claimId,
      status: 'draft',
      epistemicStatus: causalLink.status,
      modality: causalLink.status,
      polarity: causalLink.status === 'disputed' ? 'negative' : 'positive',
    });
  });

  packet.uncertainties.forEach((uncertainty) => {
    const claimId = `reader-uncertainty:${stableHash(`${packet.source.id}|${normalizedIdentity(uncertainty.claim)}`)}`;
    graphObjects.push({
      id: claimId,
      type: 'hypothesis',
      label: text(uncertainty.claim, 140),
      summary: uncertainty.reason,
      confidence: uncertainty.impact === 'high' ? 0.35 : uncertainty.impact === 'medium' ? 0.45 : 0.55,
      identityScope: 'source',
      impact: uncertainty.impact,
      evidenceIds: uncertainty.evidenceIds,
      evidenceSpans: evidenceSpans(uncertainty.evidenceIds),
      epistemicStatus: 'uncertain',
      modality: 'inferred',
      status: 'draft',
      extractionMethod: packet.provenance.extractionMethod,
    });
    pushEvidenceLinks(claimId, uncertainty.evidenceIds);
  });

  const projection = {
    schemaVersion: packet.schemaVersion,
    source: packet.source,
    synopsis: packet.synopsis,
    classifiers: packet.classifiers,
    entities: packet.entities,
    events: packet.events,
    connections: packet.connections,
    causalLinks: packet.causalLinks,
    // A model quote that cannot be located in the source is useful for local
    // diagnostics, but it must never enter canonical memory as evidence.
    evidence: verifiedEvidence,
    uncertainties: packet.uncertainties,
    ...(options.assessment ? { assessment: options.assessment } : {}),
  };
  return {
    id: options.worldMemoryId || `wm_${packet.source.id.replace(/[^a-z0-9_-]/gi, '_')}`,
    title: `Reader · ${packet.source.title}`,
    sourceApp: options.sourceApp || (packet.source.kind === 'gmail' ? 'gmail-secure-reader' : 'secure-reader'),
    sourceKind: options.sourceKind || 'feed_item',
    scopeKey: options.scopeKey || packet.source.publisher || packet.source.kind,
    sensitivity: intersectSourcePolicies({sensitivity:options.sensitivity||'internal'},inheritedPolicy).sensitivity,
    policy: inheritedPolicy,
    text: JSON.stringify(projection),
    tags: Array.from(new Set([
      ...topicTags,
    ].filter(Boolean))),
    labels: [packet.schemaVersion, 'knowledge-extraction', ...technicalLabels],
    entities: entityNames,
    metadata: {
      ...(options.metadata || {}),
      knowledgeExtractionVersion: packet.schemaVersion,
      knowledgeExtraction: {
        schemaVersion: packet.schemaVersion,
        source: packet.source,
        provenance: packet.provenance,
      },
      readerSourceId: packet.source.id,
      contentHash: packet.source.contentHash,
      modelRoute: packet.provenance.modelRoute,
      ...(articleTopics ? { articleTopics } : {}),
      counts: {
        entities: packet.entities.length,
        events: packet.events.length,
        connections: packet.connections.length,
        causalLinks: packet.causalLinks.length,
        verifiedEvidence: packet.evidence.filter((item) => item.verified).length,
      },
      objects: graphObjects,
      links: graphLinks,
    },
  };
}
