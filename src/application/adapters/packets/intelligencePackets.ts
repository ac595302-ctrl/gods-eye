import {
  canonicalUrl,
  compactText,
  createEvidence,
  createLink,
  createObject,
  stableHash,
  type ActionRun,
  type EvidenceReliability,
  type IntelligenceLink,
  type IntelligenceObject,
  type IntelligencePacket,
  type IntelligenceProvenance,
} from '../../../platform/intelligence/runtime/intelligenceGraph';
import type { EonetCategory, EonetSource, NormalizedEonetEvent } from '../../../features/world-map/runtime/geographic-data/eonet';

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

type SourceProfileLike = {
  bias?: string;
  factuality?: string;
  owner?: string;
  ownership?: string;
  country?: string;
  notes?: string;
};

export type ArticleLike = {
  id: string;
  title: string;
  link?: string;
  url?: string;
  pubDate?: string;
  source?: string;
  sourceId?: string;
  contentSnippet?: string;
  image?: string;
  category?: string;
  tags?: string[];
  provider?: string;
  biasRating?: string;
  factualityRating?: string;
  ownership?: string;
  owner?: string;
  sourceProfile?: SourceProfileLike;
  coverageClusterId?: string;
};

export type WireEventLike = {
  id: string;
  title: string;
  summary?: string;
  source?: string;
  sourceType: string;
  url?: string;
  timestamp: number;
  aiAssessment?: string;
  metadata?: unknown;
};

export type NewsGeoPointLike = {
  id: string;
  title: string;
  summary?: string;
  source?: string;
  url?: string;
  canonicalArticleId?: string;
  dedupeKey?: string;
  sourceArticleIds?: string[];
  timestamp: number;
  lat: number;
  lng: number;
  locationName: string;
  region: string;
  priority: string;
  sourceType: string;
  image?: string;
  layerName?: string;
  geoConfidence?: number;
  geoEvidence?: string[];
  geoMethod?: string;
  needsAIReview?: boolean;
  category?: string;
};

export type AutomationArtifactLike = {
  id: string;
  appId: string;
  type: string;
  title: string;
  summary?: string;
  content?: unknown;
  transferTargets: string[];
  createdAt: number;
};

function sourceReliability(source = '', provider = ''): EvidenceReliability {
  const key = `${source} ${provider}`.toLowerCase();
  if (/\b(gov|nasa|usgs|noaa|official|league|sec|federal|city|county)\b/.test(key)) return 'official';
  if (/\b(reuters|associated press|ap news|bloomberg|dow jones)\b/.test(key)) return 'wire';
  if (/\b(espn|athletic|bleepingcomputer|krebs|securityweek|dark reading)\b/.test(key)) return 'specialist';
  if (source || provider) return 'secondary';
  return 'unknown';
}

function parseCapturedAt(value: unknown, fallback = Date.now()): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function entityCandidates(text: string) {
  const matches = text.match(/\b[A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*){0,4}\b/g) || [];
  const blocked = new Set([
    'The', 'This', 'That', 'Breaking', 'Live', 'Updated', 'Global Feed', 'Flash Wire',
    'New York', 'Los Angeles', 'San Francisco', 'United States', 'South Korea', 'North Korea',
    'White House', 'Prime Minister', 'World News', 'Market News',
  ]);
  return Array.from(new Set(matches.map((item) => item.trim()).filter((item) => item.length > 2 && !blocked.has(item)))).slice(0, 12);
}

function provenance(input: {
  sourceApp: string;
  sourceType: string;
  sourceId?: string;
  sourceUrl?: string;
  provider?: string;
  confidence?: number;
  method?: string;
  capturedAt?: number;
}): IntelligenceProvenance {
  return {
    sourceApp: input.sourceApp,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    sourceUrl: input.sourceUrl,
    provider: input.provider,
    confidence: input.confidence,
    method: input.method,
    capturedAt: input.capturedAt || Date.now(),
  };
}

export function articleToIntelligencePacket(article: ArticleLike, sourceApp = 'global-feed'): IntelligencePacket {
  const url = canonicalUrl(article.link || article.url);
  const capturedAt = parseCapturedAt(article.pubDate);
  const articleId = stableHash(url || `${article.source}:${article.title}:${article.pubDate}`, 'article');
  const sourceId = stableHash(article.source || article.sourceId || 'unknown-source', 'source');
  const prov = provenance({
    sourceApp,
    sourceType: 'article',
    sourceId: article.id,
    sourceUrl: url,
    provider: article.provider,
    confidence: 0.78,
    method: 'article-ingest',
    capturedAt,
  });
  const evidence = createEvidence({
    id: stableHash(`${sourceApp}:${url || article.id}:${article.title}`, 'evidence'),
    title: article.title,
    sourceApp,
    sourceType: 'article',
    sourceUrl: url,
    capturedAt,
    summary: compactText(article.contentSnippet, 900),
    rawExcerpt: compactText(article.contentSnippet, 1800),
    mediaRefs: article.image ? [article.image] : [],
    reliability: sourceReliability(article.source, article.provider),
    objectIds: [articleId, sourceId],
    data: {
      pubDate: article.pubDate,
      category: article.category,
      tags: article.tags,
      biasRating: article.biasRating,
      factualityRating: article.factualityRating,
      owner: article.owner,
      coverageClusterId: article.coverageClusterId,
    },
  });
  const articleObject = createObject({
    id: articleId,
    type: 'article',
    label: article.title,
    summary: compactText(article.contentSnippet, 900),
    tags: [article.category || '', ...(article.tags || [])].filter(Boolean),
    confidence: 0.8,
    appIds: [sourceApp],
    sourceIds: [article.id, url].filter(Boolean),
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: {
      url,
      pubDate: article.pubDate,
      image: article.image,
      source: article.source,
      sourceProfile: article.sourceProfile,
    },
  });
  const sourceObject = createObject({
    id: sourceId,
    type: 'source',
    label: article.source || 'Unknown source',
    summary: article.sourceProfile?.notes,
    tags: [article.sourceProfile?.bias || article.biasRating || '', article.sourceProfile?.factuality || article.factualityRating || ''].filter(Boolean),
    confidence: article.sourceProfile ? 0.82 : 0.55,
    appIds: [sourceApp],
    sourceIds: [article.sourceId || article.source || 'unknown'],
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: {
      sourceProfile: article.sourceProfile,
      owner: article.owner,
      ownership: article.ownership,
    },
  });

  const objects: IntelligenceObject[] = [articleObject, sourceObject];
  const links = [
    createLink({
      type: 'derived_from',
      sourceObjectId: articleObject.id,
      targetObjectId: sourceObject.id,
      evidenceIds: [evidence.id],
      provenance: [prov],
      confidence: 0.88,
    }),
  ];

  entityCandidates(`${article.title} ${article.contentSnippet}`).forEach((entity) => {
    const entityObject = createObject({
      id: stableHash(`entity:${entity.toLowerCase()}`, 'entity'),
      type: 'entity',
      label: entity,
      confidence: 0.48,
      appIds: [sourceApp],
      sourceIds: [article.id],
      evidenceIds: [evidence.id],
      provenance: [prov],
      data: { extraction: 'headline-snippet-capitalization' },
    });
    objects.push(entityObject);
    links.push(createLink({
      type: 'mentions',
      sourceObjectId: articleObject.id,
      targetObjectId: entityObject.id,
      confidence: 0.52,
      evidenceIds: [evidence.id],
      provenance: [prov],
    }));
  });

  return {
    id: stableHash(`${sourceApp}:article:${articleObject.id}`, 'packet'),
    kind: 'news.article',
    sourceApp,
    title: article.title,
    timestamp: capturedAt,
    objects,
    links,
    evidence: [evidence],
    provenance: [prov],
    diagnostics: { converter: 'articleToIntelligencePacket' },
  };
}

export function wireEventToIntelligencePacket(event: WireEventLike, sourceApp = 'flash-wire'): IntelligencePacket {
  const url = canonicalUrl(event.url);
  const capturedAt = parseCapturedAt(event.timestamp);
  const eventId = stableHash(`${event.id}:${url || event.title}`, 'event');
  const prov = provenance({
    sourceApp,
    sourceType: event.sourceType,
    sourceId: event.id,
    sourceUrl: url,
    confidence: 0.74,
    method: 'wire-event-ingest',
    capturedAt,
  });
  const evidence = createEvidence({
    id: stableHash(`${sourceApp}:${event.id}:${event.title}`, 'evidence'),
    title: event.title,
    sourceApp,
    sourceType: event.sourceType,
    sourceUrl: url,
    capturedAt,
    summary: compactText(event.summary, 900),
    rawExcerpt: compactText(event.aiAssessment || event.summary, 1800),
    reliability: sourceReliability(event.source, event.sourceType),
    objectIds: [eventId],
    data: { timestamp: event.timestamp, metadata: event.metadata },
  });
  const eventObject = createObject({
    id: eventId,
    type: event.sourceType === 'email' ? 'email' : 'event',
    label: event.title,
    summary: compactText(event.summary, 900),
    tags: [event.sourceType, event.source].filter((item): item is string => Boolean(item)),
    confidence: 0.76,
    appIds: [sourceApp],
    sourceIds: [event.id, url].filter((item): item is string => Boolean(item)),
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: {
      source: event.source,
      sourceType: event.sourceType,
      timestamp: event.timestamp,
      aiAssessment: event.aiAssessment,
      metadata: event.metadata,
    },
  });
  return {
    id: stableHash(`${sourceApp}:wire:${eventObject.id}`, 'packet'),
    kind: 'wire.event',
    sourceApp,
    title: event.title,
    timestamp: capturedAt,
    objects: [eventObject],
    links: [],
    evidence: [evidence],
    provenance: [prov],
    diagnostics: { converter: 'wireEventToIntelligencePacket' },
  };
}

export function geoPointToIntelligencePacket(point: NewsGeoPointLike, sourceApp = 'world-map'): IntelligencePacket | null {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  const capturedAt = parseCapturedAt(point.timestamp);
  const eventId = stableHash(`${point.canonicalArticleId || point.id}:${point.title}`, 'event');
  const locationId = stableHash(`location:${point.locationName}:${point.lat.toFixed(3)}:${point.lng.toFixed(3)}`, 'loc');
  const prov = provenance({
    sourceApp,
    sourceType: point.sourceType,
    sourceId: point.id,
    sourceUrl: canonicalUrl(point.url),
    confidence: point.geoConfidence,
    method: point.geoMethod || 'deterministic',
    capturedAt,
  });
  const evidence = createEvidence({
    id: stableHash(`${sourceApp}:${point.id}:${point.locationName}`, 'evidence'),
    title: point.title,
    sourceApp,
    sourceType: point.sourceType,
    sourceUrl: canonicalUrl(point.url),
    capturedAt,
    summary: compactText(point.summary, 900),
    rawExcerpt: compactText((point.geoEvidence || []).join('; '), 1200),
    mediaRefs: point.image ? [point.image] : [],
    reliability: sourceReliability(point.source, point.sourceType),
    objectIds: [eventId, locationId],
    data: {
      region: point.region,
      priority: point.priority,
      category: point.category,
      geoConfidence: point.geoConfidence,
      needsAIReview: point.needsAIReview,
      sourceArticleIds: point.sourceArticleIds,
    },
  });
  const eventObject = createObject({
    id: eventId,
    type: 'event',
    label: point.title,
    summary: compactText(point.summary, 900),
    tags: [point.category || '', point.priority, point.region].filter(Boolean),
    confidence: point.geoConfidence || 0.62,
    appIds: [sourceApp, point.sourceType],
    sourceIds: [point.id, ...(point.sourceArticleIds || [])],
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: {
      url: canonicalUrl(point.url),
      source: point.source,
      sourceType: point.sourceType,
      timestamp: point.timestamp,
      canonicalArticleId: point.canonicalArticleId,
      dedupeKey: point.dedupeKey,
    },
  });
  const locationObject = createObject({
    id: locationId,
    type: 'location',
    label: point.locationName,
    summary: `${point.locationName} (${point.region})`,
    tags: [point.region, point.layerName || '', point.category || ''].filter(Boolean),
    confidence: point.geoConfidence || 0.62,
    appIds: [sourceApp],
    sourceIds: [point.id],
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: { lat: point.lat, lng: point.lng, region: point.region },
  });
  return {
    id: stableHash(`${sourceApp}:geo:${point.id}`, 'packet'),
    kind: 'map.news-point',
    sourceApp,
    title: point.title,
    timestamp: capturedAt,
    objects: [eventObject, locationObject],
    links: [
      createLink({
        type: 'located_at',
        sourceObjectId: eventObject.id,
        targetObjectId: locationObject.id,
        confidence: point.geoConfidence || 0.62,
        evidenceIds: [evidence.id],
        provenance: [prov],
        data: { geoEvidence: point.geoEvidence, geoMethod: point.geoMethod },
      }),
    ],
    evidence: [evidence],
    provenance: [prov],
    diagnostics: { converter: 'geoPointToIntelligencePacket' },
  };
}

export function eonetEventToIntelligencePacket(event: NormalizedEonetEvent, sourceApp = 'world-map'): IntelligencePacket | null {
  if (!Number.isFinite(event.lat) || !Number.isFinite(event.lng)) return null;
  const capturedAt = parseCapturedAt(event.latestDate);
  const eventId = stableHash(`eonet:event:${event.id}`, 'event');
  const locationId = stableHash(`eonet:location:${event.id}:${event.lat.toFixed(3)}:${event.lng.toFixed(3)}`, 'loc');
  const categoryId = stableHash(`eonet:category:${event.categoryId}:${event.categoryTitle}`, 'source');
  const prov = provenance({
    sourceApp,
    sourceType: 'nasa-eonet',
    sourceId: event.id,
    sourceUrl: event.url,
    provider: 'NASA EONET',
    confidence: 0.92,
    method: 'official-eonet-v3-normalization',
    capturedAt,
  });
  const evidence = createEvidence({
    id: stableHash(`${sourceApp}:eonet:${event.id}:${event.latestDate || ''}`, 'evidence'),
    title: event.title,
    sourceApp,
    sourceType: 'nasa-eonet',
    sourceUrl: event.url,
    capturedAt,
    summary: compactText(`${event.categoryTitle} (${event.status}) near ${event.lat.toFixed(3)}, ${event.lng.toFixed(3)}. Latest observation: ${event.latestDate || 'unknown'}.`, 1000),
    rawExcerpt: compactText(JSON.stringify(event.raw), 2400),
    reliability: 'official',
    objectIds: [eventId, locationId, categoryId],
    data: {
      eventId: event.id,
      status: event.status,
      categoryId: event.categoryId,
      categoryTitle: event.categoryTitle,
      latestDate: event.latestDate,
      latestMagnitude: event.latestMagnitude,
      geometryType: event.geometryType,
      sourceIds: event.sourceIds,
      sources: event.sources,
      geometry: event.geometry,
    },
  });
  const eventObject = createObject({
    id: eventId,
    type: 'event',
    label: event.title,
    summary: evidence.summary,
    tags: ['nasa-eonet', event.status, event.categoryTitle, event.geometryType].filter(isNonEmptyString),
    confidence: 0.9,
    appIds: [sourceApp, 'world-map', 'neural-map', 'intel-search', 'unified-memory'],
    sourceIds: [event.id, event.url].filter(isNonEmptyString),
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: {
      provider: 'NASA EONET',
      eventId: event.id,
      status: event.status,
      categoryId: event.categoryId,
      categoryTitle: event.categoryTitle,
      latestDate: event.latestDate,
      latestMagnitude: event.latestMagnitude,
      geometryType: event.geometryType,
      raw: event.raw,
    },
  });
  const locationObject = createObject({
    id: locationId,
    type: 'location',
    label: `${event.categoryTitle} centroid (${event.lat.toFixed(3)}, ${event.lng.toFixed(3)})`,
    summary: `Normalized EONET ${event.geometryType} centroid for ${event.title}.`,
    tags: ['nasa-eonet', 'earth-observation', event.categoryTitle],
    confidence: event.geometryType === 'Point' ? 0.9 : 0.72,
    appIds: [sourceApp, 'world-map', 'neural-map', 'unified-memory'],
    sourceIds: [event.id],
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: {
      lat: event.lat,
      lng: event.lng,
      geometryType: event.geometryType,
      geometry: event.geometry,
      centroidDerived: event.geometryType !== 'Point',
    },
  });
  const categoryObject = createObject({
    id: categoryId,
    type: 'source',
    label: `NASA EONET / ${event.categoryTitle}`,
    summary: `Official NASA EONET category ${event.categoryId}.`,
    tags: ['nasa-eonet', 'official', 'environment'],
    confidence: 0.9,
    appIds: [sourceApp, 'world-map', 'neural-map', 'intel-search', 'unified-memory'],
    sourceIds: [event.categoryId],
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: { categoryId: event.categoryId, categoryTitle: event.categoryTitle },
  });

  const objects: IntelligenceObject[] = [eventObject, locationObject, categoryObject];
  const links: IntelligenceLink[] = [
    createLink({
      type: 'located_at',
      sourceObjectId: eventObject.id,
      targetObjectId: locationObject.id,
      evidenceIds: [evidence.id],
      provenance: [prov],
      confidence: event.geometryType === 'Point' ? 0.9 : 0.72,
      data: { geometryType: event.geometryType, centroidDerived: event.geometryType !== 'Point' },
    }),
    createLink({
      type: 'derived_from',
      sourceObjectId: eventObject.id,
      targetObjectId: categoryObject.id,
      evidenceIds: [evidence.id],
      provenance: [prov],
      confidence: 0.88,
    }),
  ];

  event.sources.slice(0, 5).forEach((source) => {
    const sourceId = stableHash(`eonet:source:${source.id}:${source.url || source.title}`, 'source');
    const sourceObject = createObject({
      id: sourceId,
      type: 'source',
      label: source.title || source.id,
      summary: source.url,
      tags: ['nasa-eonet-source'],
      confidence: 0.82,
      appIds: [sourceApp, 'world-map', 'neural-map', 'intel-search', 'unified-memory'],
      sourceIds: [source.id, source.url].filter(isNonEmptyString),
      evidenceIds: [evidence.id],
      provenance: [prov],
      data: source as unknown as Record<string, unknown>,
    });
    objects.push(sourceObject);
    links.push(createLink({
      type: 'derived_from',
      sourceObjectId: eventObject.id,
      targetObjectId: sourceObject.id,
      evidenceIds: [evidence.id],
      provenance: [prov],
      confidence: 0.78,
    }));
  });

  return {
    id: stableHash(`${sourceApp}:eonet:${event.id}:${event.latestDate || ''}`, 'packet'),
    kind: 'map.nasa-eonet-event',
    sourceApp,
    title: event.title,
    timestamp: capturedAt,
    objects,
    links,
    evidence: [evidence],
    provenance: [prov],
    diagnostics: { converter: 'eonetEventToIntelligencePacket', source: 'NASA EONET v3' },
  };
}

export function eonetCatalogToIntelligencePacket(
  categories: EonetCategory[] = [],
  sources: EonetSource[] = [],
  sourceApp = 'world-map',
): IntelligencePacket {
  const capturedAt = Date.now();
  const catalogId = stableHash('nasa-eonet:v3:catalog', 'source');
  const prov = provenance({
    sourceApp,
    sourceType: 'nasa-eonet-catalog',
    sourceId: 'nasa-eonet-v3-catalog',
    sourceUrl: 'https://eonet.gsfc.nasa.gov/api/v3',
    provider: 'NASA EONET',
    confidence: 0.94,
    method: 'official-eonet-v3-catalog-normalization',
    capturedAt,
  });
  const evidence = createEvidence({
    id: stableHash(`nasa-eonet:v3:catalog:${categories.length}:${sources.length}`, 'evidence'),
    title: 'NASA EONET v3 source and category catalog',
    sourceApp,
    sourceType: 'nasa-eonet-catalog',
    sourceUrl: 'https://eonet.gsfc.nasa.gov/docs/v3',
    capturedAt,
    summary: `NASA EONET catalog normalized for world map, neural map, Intel Search, and unified memory use (${categories.length} categories, ${sources.length} sources).`,
    rawExcerpt: compactText(JSON.stringify({ categories, sources }), 2400),
    reliability: 'official',
    objectIds: [catalogId],
    data: { categories, sources },
  });
  const catalogObject = createObject({
    id: catalogId,
    type: 'source',
    label: 'NASA EONET v3 Catalog',
    summary: evidence.summary,
    tags: ['nasa-eonet', 'official', 'source-atlas', 'earth-observation'],
    confidence: 0.94,
    appIds: [sourceApp, 'world-map', 'neural-map', 'intel-search', 'unified-memory'],
    sourceIds: ['nasa-eonet-v3'],
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: { categories, sources },
  });
  const objects: IntelligenceObject[] = [catalogObject];
  const links: IntelligenceLink[] = [];

  categories.forEach((category) => {
    const categoryId = stableHash(`nasa-eonet:category:${category.id}`, 'source');
    const categoryObject = createObject({
      id: categoryId,
      type: 'source',
      label: `EONET category: ${category.title}`,
      summary: category.description || `NASA EONET category ${category.id}.`,
      tags: ['nasa-eonet-category', 'earth-observation', category.title],
      confidence: 0.91,
      appIds: [sourceApp, 'world-map', 'neural-map', 'intel-search', 'unified-memory'],
      sourceIds: [category.id, category.link].filter(isNonEmptyString),
      evidenceIds: [evidence.id],
      provenance: [prov],
      data: category as unknown as Record<string, unknown>,
    });
    objects.push(categoryObject);
    links.push(createLink({
      type: 'derived_from',
      sourceObjectId: categoryObject.id,
      targetObjectId: catalogObject.id,
      evidenceIds: [evidence.id],
      provenance: [prov],
      confidence: 0.9,
    }));
  });

  sources.forEach((source) => {
    const sourceId = stableHash(`nasa-eonet:catalog-source:${source.id}`, 'source');
    const sourceObject = createObject({
      id: sourceId,
      type: 'source',
      label: `EONET source: ${source.title || source.id}`,
      summary: source.url || source.source || `NASA EONET source ${source.id}.`,
      tags: ['nasa-eonet-source', 'official-upstream-source'],
      confidence: 0.86,
      appIds: [sourceApp, 'world-map', 'neural-map', 'intel-search', 'unified-memory'],
      sourceIds: [source.id, source.url].filter(isNonEmptyString),
      evidenceIds: [evidence.id],
      provenance: [prov],
      data: source as unknown as Record<string, unknown>,
    });
    objects.push(sourceObject);
    links.push(createLink({
      type: 'derived_from',
      sourceObjectId: sourceObject.id,
      targetObjectId: catalogObject.id,
      evidenceIds: [evidence.id],
      provenance: [prov],
      confidence: 0.82,
    }));
  });

  return {
    id: stableHash(`nasa-eonet:v3:catalog:${categories.length}:${sources.length}`, 'packet'),
    kind: 'map.nasa-eonet-catalog',
    sourceApp,
    title: 'NASA EONET v3 Catalog',
    timestamp: capturedAt,
    objects,
    links,
    evidence: [evidence],
    provenance: [prov],
    diagnostics: { converter: 'eonetCatalogToIntelligencePacket', source: 'NASA EONET v3' },
  };
}

export function automationArtifactToIntelligencePacket(artifact: AutomationArtifactLike, sourceApp = 'automation-engine'): IntelligencePacket {
  const capturedAt = Date.now();
  const artifactId = stableHash(`${artifact.appId}:${artifact.id}:${artifact.title}`, 'artifact');
  const prov = provenance({
    sourceApp,
    sourceType: artifact.type,
    sourceId: artifact.id,
    confidence: 0.82,
    method: 'automation-artifact',
    capturedAt,
  });
  const evidence = createEvidence({
    id: stableHash(`${sourceApp}:${artifact.id}`, 'evidence'),
    title: artifact.title,
    sourceApp,
    sourceType: artifact.type,
    capturedAt,
    summary: compactText(artifact.summary, 1000),
    rawExcerpt: compactText(artifact.content, 2400),
    reliability: 'user-provided',
    objectIds: [artifactId],
    data: { transferTargets: artifact.transferTargets, appId: artifact.appId },
  });
  const object = createObject({
    id: artifactId,
    type: 'automation',
    label: artifact.title,
    summary: artifact.summary,
    tags: [artifact.appId, artifact.type, ...artifact.transferTargets].filter(Boolean),
    confidence: 0.82,
    appIds: [artifact.appId, sourceApp],
    sourceIds: [artifact.id],
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: { content: artifact.content, transferTargets: artifact.transferTargets },
  });
  const action: ActionRun = {
    id: stableHash(`${sourceApp}:action:${artifact.id}`, 'action'),
    type: artifact.type,
    sourceApp,
    targetApp: artifact.transferTargets[0],
    status: 'completed',
    startedAt: artifact.createdAt,
    finishedAt: capturedAt,
    inputObjectIds: [],
    outputObjectIds: [object.id],
    inputEvidenceIds: [],
    outputEvidenceIds: [evidence.id],
    logs: [{ timestamp: capturedAt, level: 'success', message: `Automation artifact captured: ${artifact.title}` }],
    data: { appId: artifact.appId, transferTargets: artifact.transferTargets },
  };
  return {
    id: stableHash(`${sourceApp}:artifact:${artifact.id}`, 'packet'),
    kind: 'automation.artifact',
    sourceApp,
    title: artifact.title,
    timestamp: capturedAt,
    objects: [object],
    links: [],
    evidence: [evidence],
    actions: [action],
    provenance: [prov],
    diagnostics: { converter: 'automationArtifactToIntelligencePacket' },
  };
}

export function alcoMarketPacketToIntelligencePacket(args: {
  title: string;
  symbols: string[];
  summary: string;
  sourceApp?: string;
  data?: Record<string, unknown>;
}): IntelligencePacket {
  const sourceApp = args.sourceApp || '$ALCO';
  const capturedAt = Date.now();
  const prov = provenance({
    sourceApp,
    sourceType: 'market-packet',
    sourceId: args.title,
    confidence: 0.78,
    method: 'alco-market-packet',
    capturedAt,
  });
  const evidence = createEvidence({
    title: args.title,
    sourceApp,
    sourceType: 'market-packet',
    capturedAt,
    summary: compactText(args.summary, 1000),
    rawExcerpt: compactText(args.summary, 2400),
    reliability: 'secondary',
    data: args.data,
  });
  const objects = args.symbols.map((symbol) => createObject({
    id: stableHash(`market-asset:${symbol.toUpperCase()}`, 'asset'),
    type: 'market-asset',
    label: symbol.toUpperCase(),
    summary: args.summary,
    tags: ['market', 'alco'],
    confidence: 0.76,
    appIds: [sourceApp],
    sourceIds: [symbol.toUpperCase()],
    evidenceIds: [evidence.id],
    provenance: [prov],
    data: args.data,
  }));
  evidence.objectIds = objects.map((object) => object.id);
  return {
    id: stableHash(`${sourceApp}:market:${args.title}:${args.symbols.join(',')}`, 'packet'),
    kind: 'alco.market-packet',
    sourceApp,
    title: args.title,
    timestamp: capturedAt,
    objects,
    links: [],
    evidence: [evidence],
    provenance: [prov],
    diagnostics: { converter: 'alcoMarketPacketToIntelligencePacket' },
  };
}
