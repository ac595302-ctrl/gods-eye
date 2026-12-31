import { isPlaceQuery } from '../../../shared/placePath';
import {normalizeMemoryGraphSelections} from '../../../shared/memoryGraphSelection';
import { stableHash } from '../../../utils/stableHash';
import {relationSupportMetadata} from '../../../features/unified-memory/runtime/relationSupportMetadata';
import { resolveWorldMemoryReadPolicy, worldMemoryReadPolicyFingerprint } from '../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import { createWorldMemoryReadTimer, logWorldMemoryReadTiming } from './worldMemoryReadTimings';
import type { WorldMemoryEdge, WorldMemoryGraphPageV2, WorldMemoryGraphQueryV2, WorldMemoryGraphResult, WorldMemoryNode, WorldMemoryObject, WorldMemoryRelation } from '../../../types/worldMemory';
import type { IntelRuntimeStore } from './intelRuntimeStore';
import { memoryRecordType } from '../../../shared/memoryRecordPresentation';
import type { WorldMemoryObjectKind } from '../../../types/worldMemory';
/** Object kinds the Neural Map never draws (see isRenderableWorldMemoryNode); exact graph pages leave them out. */
export const GRAPH_INFRASTRUCTURE_KINDS: readonly WorldMemoryObjectKind[] = ['source', 'dataset'];

/** People, organizations and places whose name is specific enough to match in text. */
function textMentionRoot(object: WorldMemoryObject) {
  const type = memoryRecordType(object);
  const name = String(object.displayLabel || '').trim();
  return (type === 'person' || type === 'organization' || type === 'place') && name.replace(/[^\p{L}\p{N}]/gu, '').length >= 4;
}

type CursorPayload = {
  version: 1;
  graphRevision: number;
  queryFingerprint: string;
  policyFingerprint: string;
  offset: number;
};

function encodeCursor(cursor: CursorPayload) {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(value: string): CursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as CursorPayload;
    if (
      parsed.version !== 1
      || !Number.isSafeInteger(parsed.offset)
      || parsed.offset < 0
      || !Number.isSafeInteger(parsed.graphRevision)
      || parsed.graphRevision < 0
      || typeof parsed.queryFingerprint !== 'string'
      || typeof parsed.policyFingerprint !== 'string'
    ) {
      throw new Error('invalid cursor');
    }
    return parsed;
  } catch {
    throw Object.assign(new Error('Invalid World Memory graph cursor.'), { statusCode: 400 });
  }
}

function normalizedLimit(value: unknown) {
  const numeric = Number(value ?? 250);
  if (!Number.isFinite(numeric)) return 250;
  return Math.max(1, Math.min(1_200, Math.floor(numeric)));
}

function queryFingerprint(input: WorldMemoryGraphQueryV2) {
  const selections=normalizeMemoryGraphSelections(input.selections);
  return stableHash({
    ...(selections?{selections,...(selections.some(item=>item.objectId)?{selectionOrdering:'explicit-records-first-v1'}:{})}:{}),
    ...(input.objectIds ? {objectIds:[...new Set(input.objectIds)].sort()} : {}),
    query: String(input.query || '').trim(),
    sourceIds: [...new Set(input.sourceIds || [])].sort(),
    projectId: input.projectId || null,
    sourceApp: input.sourceApp || null,
    provenance: input.provenance || null,
    includeInfrastructure: input.includeInfrastructure === true,
    policyProfile: input.policyProfile || 'investigative',
  });
}

function reviewStatus(node: WorldMemoryNode) {
  const metadata = node.metadata || {};
  return String(metadata.reviewStatus || metadata.status || '').toLowerCase();
}

function compactGraphMetadata(metadata: Record<string, unknown>) {
  const allowedKeys = [
    'shortLabel', 'canonicalTopicSlug', 'canonicalTopicFacet', 'eventId', 'canonicalEventKey', 'coverageClusterId', 'storyClusterId', 'eventKey', 'publishedAt', 'url', 'sourceUrl', 'source', 'provider',
    'originalSourceApp', 'sourceApp', 'sourceKind', 'sourceTitle', 'marketPacketId', 'marketEndpoint', 'marketView', 'symbols', 'symbol', 'canonicalArticleId', 'canonicalRevisionId', 'canonicalRevisionNumber', 'canonicalStoryId', 'upstreamId',
    'capturedAt', 'bridge', 'extractionStage', 'enrichmentStatus', 'imageUrl', 'image', 'publisher', 'mediaBasis', 'publicSourceImageUrl', 'savedPhotoRevisionId',
    'identityScope', 'sourceField', 'spanStart', 'spanEnd', 'verified',
    'supports', 'extractionMethod', 'provenanceSourceId', 'originSourceId',
  ];
  return Object.fromEntries(allowedKeys
    .filter((key) => !['eventId','canonicalEventKey','coverageClusterId','storyClusterId','eventKey','canonicalStoryId'].includes(key) || typeof metadata[key]==='string' && (metadata[key] as string).trim().length>0 && (metadata[key] as string).length<=512)
    .filter((key) => metadata[key] !== undefined && (!['imageUrl','image','publicSourceImageUrl'].includes(key)||typeof metadata[key]==='string'&&(metadata[key] as string).length<=4000))
    .map((key) => [key, metadata[key]]));
}

function compactGraphRelationMetadata(metadata: Record<string, unknown>) {
  const allowedKeys = [
    'canonicalTopicUri', 'canonicalTopicFacet', 'canonicalTopicRelation',
    'canonicalTopicEvidenceIds', 'canonicalTopicEvidenceStrength',
    'canonicalTopicClassifierVersion', 'canonicalTopicTaxonomyVersion',
    'basis', 'confidenceOrigin', 'automaticPolicyId', 'operatorReviewed', 'originSourceId', 'validFrom', 'validTo', 'relationContext', 'confidenceBasis', 'independentSourceCount',
  ];
  return Object.fromEntries(allowedKeys
    .filter((key) => metadata[key] !== undefined)
    .map((key) => [key, metadata[key]]));
}

function graphNodeFromObject(object: WorldMemoryObject, policyProfile: string, policyFingerprint: string): WorldMemoryNode {
  return {
    id: object.id,
    sourceId: String(object.metadata.provenanceSourceId || object.metadata.originSourceId || 'canonical-unified-memory'),
    nodeKey: `object:${object.id}`,
    label: object.displayLabel,
    kind: object.kind,
    weight: object.confidence,
    metadata: {
      ...compactGraphMetadata(object.metadata),
      sensitivity:object.sensitivity,
      canonicalObjectId: object.id,
      canonicalKey: object.canonicalKey,
      objectType: object.subtype,
      summary: object.description,
      aliases: object.aliases,
      identifiers: object.identifiers,
      sourceCount: object.sourceCount,
      recordType: object.kind,
      graphRevision: object.revision,
      reviewStatus: object.reviewStatus,
      epistemicClass: object.epistemicClass,
      quarantineStatus: object.quarantineStatus,
      policyProfile,
      policyFingerprint,
    },
  };
}

export function graphEdgeFromRelation(relation: WorldMemoryRelation, policyProfile: string, policyFingerprint: string): WorldMemoryEdge {
  return { id: relation.id, sourceId: relation.originSourceId || 'canonical-unified-memory',
    sourceNodeKey: `object:${relation.sourceObjectId}`, targetNodeKey: `object:${relation.targetObjectId}`,
    relation: relation.relationType as WorldMemoryEdge['relation'], weight: relation.confidence,
    metadata: { ...compactGraphRelationMetadata(relation.metadata), ...relationSupportMetadata(relation), canonicalRelationId: relation.id,
      relationRevision:relation.revision,direction: relation.direction,
      ...(relation.hierarchy?{hierarchyScheme:relation.hierarchy.scheme,validFrom:relation.hierarchy.validFrom,validTo:relation.hierarchy.validTo}:{}),
      evidence: relation.evidence, label: relation.label, description: relation.description, status: relation.status,
      epistemicStatus: relation.epistemicStatus, validationStatus: relation.validationStatus, quarantineStatus: relation.quarantineStatus,
      policyProfile, policyFingerprint } };
}

/** `within`: only links whose other end is one of these records; `from` starts at objectIds, `to` ends there. */
export type WorldMemoryGraphEdgeQuery = { within?: { side: 'from' | 'to'; ids: string[] }; provenance?:import("../../../shared/memoryProvenance").MemoryProvenanceFilter; objectIds: string[]; sourceIds?: string[]; offset?: number; after?: { updatedAt: string; id: string }; graphRevision: number };
export function createWorldMemoryGraphEdgePage(store: WorldMemoryGraphV2Store, input: WorldMemoryGraphEdgeQuery) {
  return store.withWorldMemoryReadSnapshot(() => {
    // Background intake commits to Memory many times a minute (owner, 26 Nov 2026: "Connection loading did not
    // finish ... happening a lot"; 30 Nov: connections still never finished while news was collected). A continuation
    // therefore names the last relation it read (its updated_at and id) and the next page starts below it: relations
    // committed between two pages cannot shift it, so nothing is refused. The page reports the revision it read. A
    // reader that still pages by offset keeps the older revision check.
    const current = store.getWorldMemoryGraphRevision();
    if (!input.after && (input.offset || 0) > 0 && current !== input.graphRevision) throw Object.assign(new Error('Unified Memory changed while loading connections.'), { statusCode: 409, detail: { graphRevision: current } });
    const page = store.listWorldMemoryObjects({ objectIds: input.objectIds, sourceIds: input.sourceIds, provenance:input.provenance, limit: 200,
      includeTotal: false, includeRelations: true, relationsOnly: true, relationsWithin: input.within, relationLimit: input.within ? 5_000 : 500, relationOffset: input.after ? 0 : input.offset || 0, relationAfter: input.after,
      compactMetadata: true, graphProjection: true, policyProfile: 'investigative' });
    return { edges: page.relations.map((edge) => graphEdgeFromRelation(edge, page.policyProfile, page.policyFingerprint)),
      nextOffset: page.relationsHasMore ? (input.offset || 0) + page.relations.length : undefined,
      next: page.relationsHasMore && page.relations.length ? { updatedAt: page.relations.at(-1)!.updatedAt, id: page.relations.at(-1)!.id } : undefined,
      graphRevision: page.graphRevision };
  });
}

type WorldMemoryGraphV2Store = Pick<IntelRuntimeStore,
  | 'getWorldMemoryGraph'
  | 'getWorldMemoryGraphRevision'
  | 'getWorldMemoryObject'
  | 'listWorldMemoryObjects'
  | 'withWorldMemoryReadSnapshot'
>;

function createWorldMemoryGraphV2PageInSnapshot(
  store: WorldMemoryGraphV2Store,
  input: WorldMemoryGraphQueryV2 = {},
): WorldMemoryGraphPageV2 {
  const timer = createWorldMemoryReadTimer();
  const graphRevision = store.getWorldMemoryGraphRevision();
  const policy = resolveWorldMemoryReadPolicy(input.policyProfile || 'investigative');
  const policyFingerprint = worldMemoryReadPolicyFingerprint(policy),selections=normalizeMemoryGraphSelections(input.selections);
  if(selections&&(input.sourceApp||input.includeInfrastructure))throw Object.assign(Error('Comparison selections require the canonical investigative graph.'),{statusCode:400});
  const fingerprint = queryFingerprint({ ...input, policyProfile: policy.profile });
  const cursor = input.cursor ? decodeCursor(input.cursor) : null;
  if (cursor && (
    cursor.graphRevision !== graphRevision
    || cursor.queryFingerprint !== fingerprint
    || cursor.policyFingerprint !== policyFingerprint
  )) {
    throw Object.assign(new Error('World Memory graph cursor is stale.'), {
      statusCode: 409,
      detail: { code: 'graph_cursor_stale', currentGraphRevision: graphRevision },
    });
  }

  const limit = normalizedLimit(input.limit);
  const offset = cursor?.offset || 0;
  const exactSeedClassification = !input.sourceApp && input.includeInfrastructure !== true;
  // 4 Dec 2026: the map never draws source or dataset records (isRenderableWorldMemoryNode), so an exact page must not
  // spend its node budget on them. Before, a page of 100 held up to 14 hidden records: the header showed 86, and a
  // narrower filter whose page held fewer of them showed MORE nodes (86 -> 95), with "At limit" under the cap.
  const excludeKinds: WorldMemoryObjectKind[] | undefined = exactSeedClassification ? [...GRAPH_INFRASTRUCTURE_KINDS] : undefined;
  const readCatalogPage = (exclude: WorldMemoryObjectKind[] | undefined) => store.listWorldMemoryObjects({
    objectIds: input.objectIds,
    selections,
    query: input.query,
    sourceIds: input.sourceIds,
    provenance: input.provenance,
    projectId: input.projectId || null,
    includeDeleted: false,
    includeRelations: exactSeedClassification,
    relationLimit: Math.max(100, Math.min(500, limit * 3)),
    graphProjection: true,
    compactMetadata: exactSeedClassification,
    includeTotal: false,
    limit,
    offset,
    policyProfile: policy.profile,
    excludeKinds: exclude,
  });
  let catalog = readCatalogPage(excludeKinds);
  // A store that holds only source records (older runtimes) still shows them rather than a false-empty map.
  if (excludeKinds && offset === 0 && catalog.objects.length === 0) catalog = readCatalogPage(undefined);

  // Exact pages have a strict total-node budget. If a relation crosses the
  // current seed page, reserve part of that budget for canonical endpoints
  // rather than returning `limit` seeds and letting the client slice every
  // context node away. Cursor advancement uses only returned seeds, so the
  // reserved seed rows are not skipped; they become candidates on the next page.
  const catalogSeedIds = new Set(catalog.objects.map((object) => object.id));
  const hasCrossPageRelation = exactSeedClassification && catalog.relations.some((relation) => (
    !catalogSeedIds.has(relation.sourceObjectId) || !catalogSeedIds.has(relation.targetObjectId)
  ));
  const contextBudget = hasCrossPageRelation && limit > 1
    ? input.objectIds?.length ? Math.max(0,limit-catalog.objects.length) : Math.min(limit - 1, Math.max(1, Math.floor(limit * 0.3)))
    : 0;
  const anchorIds=new Set(selections?.flatMap(item=>item.objectId?[item.objectId]:[])||[]);
  const anchorsOnPage=catalog.objects.filter(object=>anchorIds.has(object.id)).length;
  const seedBudget = Math.max(1, limit - contextBudget,anchorsOnPage);
  let exactSeedObjects = exactSeedClassification ? catalog.objects.slice(0, seedBudget) : catalog.objects;
  const exactSeedIds = new Set(exactSeedObjects.map((object) => object.id));

  const graph: WorldMemoryGraphResult = exactSeedClassification
    ? (() => {
      // listWorldMemoryObjects already applies the selected read policy to the
      // relation and to both endpoint objects. Therefore an endpoint referenced
      // by catalog.relations is policy-cleared even when it falls on a later
      // seed page.
      let relevantRelations = catalog.relations.filter((relation) => (
        exactSeedIds.has(relation.sourceObjectId) || exactSeedIds.has(relation.targetObjectId)
      ));
      const neighborIds: string[] = [];
      const seenNeighborIds = new Set<string>();
      for (const relation of contextBudget>0?relevantRelations:[]) {
        const candidates = [relation.sourceObjectId, relation.targetObjectId];
        for (const candidate of candidates) {
          if (exactSeedIds.has(candidate) || seenNeighborIds.has(candidate)) continue;
          seenNeighborIds.add(candidate);
          neighborIds.push(candidate);
          if (neighborIds.length >= contextBudget) break;
        }
        if (neighborIds.length >= contextBudget) break;
      }
      // A topic filter is an explicit classification scope. A generic mention
      // of its hub must not reintroduce unrelated records through context.
      const topicQuery=input.query?.startsWith('topic:')||isPlaceQuery(input.query)?input.query:undefined;
      const topicSelections=selections?.every(item=>item.query?.startsWith('topic:')||isPlaceQuery(item.query))?selections:undefined;
      // Context and seed publications must use the same exact-revision
      // projection, including retained photos and news story membership.
      const contextObjects = timer.stage('contextMs', () => {
        if (!neighborIds.length) return [];
        const rows = store.listWorldMemoryObjects({ objectIds: neighborIds, sourceIds: input.sourceIds, provenance: input.provenance, query:topicQuery,
          selections:topicSelections, limit: neighborIds.length, includeTotal: false, compactMetadata: true, graphProjection: true, policyProfile: policy.profile }).objects;
        if(input.provenance||input.sourceIds||topicQuery||topicSelections)return rows;
        const byId=new Map(rows.map(object=>[object.id,object]));
        return neighborIds.flatMap(id=>{const object=byId.get(id);return object?[object]:[];});
      }).filter((object) => !excludeKinds?.includes(object.kind));
      // F-315: a discovered page reserves room for neighbours. Room they leave unused goes back to seeds from the same
      // page, so the map never draws fewer records than its budget while more are available. Explicit roots keep their rule:
      // every root is drawn and the rest of the budget goes to neighbours.
      if (!input.objectIds?.length) {
        const spare = contextBudget - contextObjects.length;
        if (spare > 0 && catalog.objects.length > exactSeedObjects.length) {
          const extra = catalog.objects.slice(exactSeedObjects.length, exactSeedObjects.length + spare);
          exactSeedObjects = [...exactSeedObjects, ...extra];
          for (const object of extra) exactSeedIds.add(object.id);
          relevantRelations = catalog.relations.filter((relation) => exactSeedIds.has(relation.sourceObjectId) || exactSeedIds.has(relation.targetObjectId));
        }
      }
      // A map opened around a person, organization or place also shows the records that name it in their text.
      // 23 Nov 2026: "Jensen Huang" matched 327 articles in the library, but the person had one recorded link (article
      // analysis was paused), so the map around him showed two nodes. These are literal text matches, not identity
      // decisions or reviewed relations: they are labelled so, they never persist, and namesakes stay possible.
      const textMentionObjects: WorldMemoryObject[] = [];
      const textMentionEdges: WorldMemoryEdge[] = [];
      if (input.objectIds?.length && offset === 0) {
        const taken = new Set([...exactSeedObjects, ...contextObjects].map((object) => object.id));
        let budget = Math.max(0, limit - taken.size);
        for (const root of exactSeedObjects.filter((object) => input.objectIds!.includes(object.id) && textMentionRoot(object)).slice(0, 4)) {
          if (budget <= 0) break;
          const named = timer.stage('contextMs', () => store.listWorldMemoryObjects({
            query: root.displayLabel, sourceIds: input.sourceIds, provenance: input.provenance, includeTotal: false,
            compactMetadata: true, graphProjection: true, limit: Math.min(240, budget + 8), policyProfile: policy.profile,
          }).objects).filter((object) => object.kind === 'evidence' && !taken.has(object.id)).slice(0, budget);
          for (const object of named) {
            taken.add(object.id); textMentionObjects.push(object); budget -= 1;
            textMentionEdges.push({
              id: `text-mention:${root.id}:${object.id}`, sourceId: 'canonical-unified-memory',
              sourceNodeKey: `object:${object.id}`, targetNodeKey: `object:${root.id}`, relation: 'mentions', weight: 0,
              metadata: {
                textMatch: true, support: 'text_match', reviewStatus: 'unreviewed', confidenceOrigin: 'unassessed', calibratedProbability: false,
                label: `Names ${root.displayLabel}`,
                description: `“${root.displayLabel}” appears in this record's title or summary. A text match, not a reviewed link: it may name someone else with the same name.`,
                policyProfile: policy.profile, policyFingerprint,
              },
            });
          }
        }
      }
      const nodes = [...exactSeedObjects, ...contextObjects, ...textMentionObjects]
        .map((object) => graphNodeFromObject(object, policy.profile, policyFingerprint));
      const nodeKeys = new Set(nodes.map((node) => node.nodeKey));
      const incidentEdges = relevantRelations.map(relation => graphEdgeFromRelation(relation,policy.profile,policyFingerprint));
      const edges = [...incidentEdges.filter((edge) => nodeKeys.has(edge.sourceNodeKey) && nodeKeys.has(edge.targetNodeKey)), ...textMentionEdges];
      const connected = new Set(edges.flatMap((edge) => [edge.sourceNodeKey, edge.targetNodeKey]));
      const kindCounts = Object.fromEntries(nodes.reduce<Map<string, number>>((counts, node) => {
        counts.set(node.kind, (counts.get(node.kind) || 0) + 1);
        return counts;
      }, new Map()));
      const unconsumedOnPage = catalog.objects.length > exactSeedObjects.length;
      const pageHasMore = catalog.hasMore || unconsumedOnPage;
      return {
        nodes,
        edges,
        incidentEdges,
        offset,
        nextOffset: pageHasMore ? offset + exactSeedObjects.length : undefined,
        totalEligible: 0,
        hasMore: pageHasMore,
        truncated: pageHasMore,
        diagnostics: {
          integrity: nodes.length === 0 ? 'empty' : edges.length === 0 ? 'sparse' : 'healthy',
          countsExact: false,
          includeInfrastructure: false,
          sourceCount: new Set(nodes.map((node) => node.sourceId).filter(Boolean)).size,
          totalCandidateNodes: catalog.objects.length,
          totalEligibleNodes: catalog.objects.length,
          returnedNodes: nodes.length,
          totalCandidateEdges: relevantRelations.length,
          returnedEdges: edges.length,
          orphanNodeCount: nodes.filter((node) => !connected.has(node.nodeKey)).length,
          rejectedInvalidLabelCount: 0,
          kindCounts,
          policyProfile: policy.profile,
          policyFingerprint,
        },
      };
    })()
    : store.getWorldMemoryGraph({
      query: input.query,
      sourceIds: input.sourceIds,

      projectId: input.projectId,
      sourceApp: input.sourceApp,
      limit: Math.min(1_200, Math.max(limit, limit * 2)),
      offset,
      includeInfrastructure: input.includeInfrastructure,
      policyProfile: policy.profile,
    });

  const seedIds = exactSeedClassification ? exactSeedIds : new Set(catalog.objects.map((object) => object.id));
  const seedNodes = exactSeedClassification
    ? graph.nodes.filter((node) => seedIds.has(node.id)).slice(0, seedBudget)
    : graph.nodes.slice(0, limit);
  const seedNodeIds = new Set(seedNodes.map((node) => node.id));
  const contextNodes = graph.nodes.filter((node) => !seedNodeIds.has(node.id)).slice(0, Math.max(0, limit - seedNodes.length));
  const returnedNodeKeys = new Set([...seedNodes, ...contextNodes].map((node) => node.nodeKey));
  const edges = graph.edges.filter((edge) => returnedNodeKeys.has(edge.sourceNodeKey) && returnedNodeKeys.has(edge.targetNodeKey));
  const consumedSeedRows = seedNodes.length;
  const nextOffset = offset + consumedSeedRows;
  const unconsumedOnPage = exactSeedClassification && catalog.objects.length > exactSeedObjects.length;
  const hasMore = consumedSeedRows > 0 && (
    exactSeedClassification
      ? (catalog.hasMore || unconsumedOnPage)
      : Boolean(graph.hasMore)
  );
  const totalMatchingSeeds = exactSeedClassification ? null : graph.totalEligible;
  const remainingSeeds = totalMatchingSeeds == null ? null : Math.max(0, totalMatchingSeeds - nextOffset);
  const nextCursor = hasMore ? encodeCursor({
    version: 1,
    graphRevision,
    queryFingerprint: fingerprint,
    policyFingerprint,
    offset: nextOffset,
  }) : undefined;
  const reviewed = [...seedNodes, ...contextNodes].filter((node) => /^(verified|reviewed)$/.test(reviewStatus(node))).length;
  const returnedNodes = seedNodes.length + contextNodes.length;
  const evidenceOnlyRecords = edges.length === 0
    ? [...seedNodes, ...contextNodes].filter((node) => /^(?:source|chunk|evidence|claim|hypothesis)$/.test(node.kind))
    : [];

  logWorldMemoryReadTiming('world_memory_graph_v2', {
    limit,
    offset,
    graphRevision,
    returnedSeeds: seedNodes.length,
    returnedContext: contextNodes.length,
    timings: timer.finish({ contextCount: contextNodes.length }),
  });
  return {
    connectionsIncomplete: catalog.relationsHasMore || false,
    incidentEdges: 'incidentEdges' in graph ? graph.incidentEdges as WorldMemoryEdge[] : undefined,
    graphRevision,
    queryFingerprint: fingerprint,
    policyFingerprint: policyFingerprint,
    cursor: nextCursor,
    seedNodes,
    contextNodes,
    edges,
    evidenceOnlyRecords,
    counts: {
      totalMatchingSeeds,
      returnedSeeds: seedNodes.length,
      returnedContext: contextNodes.length,
      returnedNodes,
      returnedEdges: edges.length,
      remainingSeeds,
      hasMore,
      supportingSources: new Set([...seedNodes, ...contextNodes].map((node) => node.sourceId).filter(Boolean)).size,
      seedClassificationExact: exactSeedClassification,
    },
    quality: {
      dataQuality: graph.diagnostics.integrity === 'degraded' ? 'degraded' : graph.diagnostics.integrity === 'healthy' ? 'healthy' : 'warning',
      connectivity: edges.length === 0 ? (returnedNodes ? 'disconnected' : 'empty') : edges.length < Math.max(1, returnedNodes - 1) ? 'sparse' : 'connected',
      reviewCoverage: returnedNodes ? reviewed / returnedNodes : 0,
      unresolvedEndpointCount: graph.diagnostics.orphanNodeCount,
      quarantinedCount: [...seedNodes, ...contextNodes].filter((node) => String(node.metadata?.quarantineStatus || 'clear') !== 'clear').length,
      candidateCount: Math.max(0, returnedNodes - reviewed),
    },
    diagnostics: graph.diagnostics,
  };
}

export function createWorldMemoryGraphV2Page(
  store: WorldMemoryGraphV2Store,
  input: WorldMemoryGraphQueryV2 = {},
): WorldMemoryGraphPageV2 {
  // Cursor validation, seed rows, context expansion, relations, and the
  // response epoch must describe one SQLite snapshot. The store owns this
  // boundary so page assembly cannot accidentally outlive the transaction.
  return store.withWorldMemoryReadSnapshot(() => createWorldMemoryGraphV2PageInSnapshot(store, input));
}
