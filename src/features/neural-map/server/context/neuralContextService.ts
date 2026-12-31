import crypto from 'node:crypto';
import type { AlcoSensitivity, AlcoSourceQuality, VersionedObservation } from '../../../../types/alcoMarket';
import {
  NEURAL_CONTEXT_SCHEMA_VERSION,
  type NeuralContextAuditEvent,
  type NeuralContextAuthorization,
  type NeuralContextComparison,
  type NeuralContextPacket,
  type NeuralContextRequest,
  type NeuralContextSensitivity,
  type NeuralLineagePath,
  type StructuredNeuralEdge,
  type StructuredNeuralNode,
} from '../../../../types/neuralContext';
import { AlcoMarketStore, getAlcoMarketStore } from '../../../stock-desk/server/market/store';
import { getIntelRuntimeStore, type IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';

const MARKET_FEATURE_ID = 'alco-market';
const MEMORY_FEATURE_ID = 'unified-memory';
const HARD_NODE_CAP = 500;
const HARD_EDGE_CAP = 1_000;
const SENSITIVITY_RANK: Record<NeuralContextSensitivity, number> = {
  public: 0,
  internal: 1,
  sensitive: 2,
  confidential: 2,
  restricted: 3,
};

function nowIso() {
  return new Date().toISOString();
}

function uid(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => [key, stable(item)]));
}

function digest(value: unknown) {
  return crypto.createHash('sha256').update(JSON.stringify(stable(value) ?? null)).digest('hex');
}

function contextError(message: string, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function requireText(value: unknown, label: string, max = 240) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw contextError(`${label} is required.`);
  if (text.length > max) throw contextError(`${label} exceeds ${max} characters.`);
  return text;
}

function parseIso(value: unknown, label: string) {
  const text = requireText(value, label, 80);
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp)) throw contextError(`${label} must be an ISO timestamp.`);
  return new Date(timestamp).toISOString();
}

function qualityBreakdown(observations: VersionedObservation[]) {
  return observations.reduce<Partial<Record<AlcoSourceQuality, number>>>((result, observation) => {
    result[observation.sourceQuality] = (result[observation.sourceQuality] || 0) + 1;
    return result;
  }, {});
}

function authorizedObservationData(observation: VersionedObservation, includeRaw: boolean) {
  const data: Record<string, unknown> = {
    kind: observation.kind,
    observedAt: observation.observedAt,
    receivedAt: observation.receivedAt,
    provider: observation.provider,
    freshnessMs: observation.freshnessMs ?? null,
    modelVersion: observation.modelVersion ?? null,
    schemaVersion: observation.schemaVersion,
    contentHash: observation.contentHash,
    provenance: observation.provenance,
    entitlement: observation.entitlement ?? null,
    license: observation.license ?? null,
  };
  if (includeRaw) data.value = observation.value;
  else data.valueDigest = digest(observation.value);
  return data;
}

function marketSensitivity(value: NeuralContextSensitivity): AlcoSensitivity {
  return value === 'sensitive' ? 'confidential' : value;
}

type AuditIdentity = Pick<NeuralContextAuthorization, 'authorizationId' | 'actorId' | 'workspaceId' | 'sessionId'>;

export class NeuralContextService {
  private memoryStoreInstance: IntelRuntimeStore | null;

  constructor(
    readonly marketStore: AlcoMarketStore = getAlcoMarketStore(),
    dependencies: { memoryStore?: IntelRuntimeStore | null } = {},
  ) {
    this.memoryStoreInstance = dependencies.memoryStore ?? null;
  }

  private memoryStore() {
    return this.memoryStoreInstance ||= getIntelRuntimeStore();
  }

  private audit(
    identity: AuditIdentity | null,
    operation: string,
    requestDigest: string,
    status: NeuralContextAuditEvent['status'],
    reason: string | null,
    metrics: Record<string, unknown>,
    packetId: string | null = null,
  ) {
    const event: NeuralContextAuditEvent = {
      id: uid('nctxaudit'),
      authorizationId: identity?.authorizationId || 'unauthorized',
      actorId: identity?.actorId || 'unknown',
      workspaceId: identity?.workspaceId || 'unknown',
      sessionId: identity?.sessionId || 'unknown',
      operation,
      requestDigest,
      packetId,
      status,
      reason,
      metrics,
      createdAt: nowIso(),
    };
    this.marketStore.recordNeuralContextAudit(event);
    return event;
  }

  private authorize(request: NeuralContextRequest, authorization: NeuralContextAuthorization | null, operation: string) {
    const requestDigest = digest(request);
    try {
      if (!authorization) throw contextError('Server-approved Neural Context authorization is required.', 403);
      if (Date.parse(authorization.expiresAt) <= Date.now()) throw contextError('Neural Context authorization has expired.', 403);
      if (request.workspaceId !== authorization.workspaceId) throw contextError('Workspace scope is not authorized.', 403);
      if (!authorization.allowedViews.includes(request.view)) throw contextError(`View "${request.view}" is not authorized.`, 403);
      const defaultFeatureId = MEMORY_FEATURE_ID;
      const featureIds = [...new Set(request.selection?.featureIds?.length ? request.selection.featureIds : [defaultFeatureId])];
      if (featureIds.some((featureId) => !authorization.allowedFeatureIds.includes(featureId))) {
        throw contextError('One or more feature scopes are not authorized.', 403);
      }
      const instrumentIds = [...new Set(request.selection?.instrumentIds || [])];
      if (!authorization.allowAllInstruments && instrumentIds.some((instrumentId) => !authorization.allowedInstrumentIds.includes(instrumentId))) {
        throw contextError('One or more instrument scopes are not authorized.', 403);
      }
      const tokenBudget = Math.floor(Number(request.tokenBudget));
      if (!Number.isFinite(tokenBudget) || tokenBudget < 256 || tokenBudget > authorization.maxTokenBudget) {
        throw contextError(`tokenBudget must be between 256 and ${authorization.maxTokenBudget}.`, 403);
      }
      if (request.includeRawSamples && !authorization.includeRawSamples) {
        throw contextError('Raw samples are not authorized for this session.', 403);
      }
      const from = request.timeWindow?.from ? parseIso(request.timeWindow.from, 'timeWindow.from') : null;
      const to = request.timeWindow?.to ? parseIso(request.timeWindow.to, 'timeWindow.to') : null;
      if (from && to && from > to) throw contextError('timeWindow.from must be before timeWindow.to.');
      const maxNodes = Math.min(
        HARD_NODE_CAP,
        authorization.maxNodes,
        Math.max(1, Math.floor(Number(request.expansion?.maxNodes || authorization.maxNodes))),
      );
      const maxEdges = Math.min(
        HARD_EDGE_CAP,
        authorization.maxEdges,
        Math.max(0, Math.floor(Number(request.expansion?.maxEdges || authorization.maxEdges))),
      );
      return { authorization, requestDigest, featureIds, instrumentIds, tokenBudget, maxNodes, maxEdges, from, to };
    } catch (error) {
      this.audit(authorization, operation, requestDigest, 'denied', error instanceof Error ? error.message : 'Authorization denied.', {});
      throw error;
    }
  }

  private resolveInstrumentIds(request: NeuralContextRequest, authorization: NeuralContextAuthorization, selectedIds: string[], maxNodes: number) {
    let instrumentIds = selectedIds;
    if (!instrumentIds.length && request.query?.trim()) {
      instrumentIds = this.marketStore.searchInstruments({ query: request.query, limit: Math.min(maxNodes, 100) }).instruments.map((item) => item.id);
    }
    if (!instrumentIds.length && !authorization.allowAllInstruments) {
      instrumentIds = authorization.allowedInstrumentIds.slice(0, Math.min(maxNodes, 100));
    }
    if (!authorization.allowAllInstruments) {
      const allowed = new Set(authorization.allowedInstrumentIds);
      instrumentIds = instrumentIds.filter((instrumentId) => allowed.has(instrumentId));
    }
    return [...new Set(instrumentIds)];
  }

  private buildMarketPacket(
    request: NeuralContextRequest,
    authorization: NeuralContextAuthorization,
    selectedInstrumentIds: string[],
    caps: { maxNodes: number; maxEdges: number; tokenBudget: number; from: string | null; to: string | null },
  ) {
    const nodes: StructuredNeuralNode[] = [];
    const edges: StructuredNeuralEdge[] = [];
    const lineagePaths: NeuralLineagePath[] = [];
    const evidenceRefs = new Set<string>();
    const packetRefs = new Set<string>(request.selection?.packetIds || []);
    const sourceHealth: Array<Record<string, unknown>> = [];
    const observations: VersionedObservation[] = [];
    const omissions: string[] = [];
    const includeRaw = Boolean(request.includeRawSamples && authorization.includeRawSamples);
    let nodeCapped = false;
    let edgeCapped = false;

    const addNode = (node: StructuredNeuralNode) => {
      if (nodes.some((existing) => existing.id === node.id)) return true;
      if (nodes.length >= caps.maxNodes) { nodeCapped = true; return false; }
      nodes.push(node);
      return true;
    };
    const addEdge = (edge: StructuredNeuralEdge) => {
      if (edges.some((existing) => existing.id === edge.id)) return true;
      if (edges.length >= caps.maxEdges) { edgeCapped = true; return false; }
      edges.push(edge);
      return true;
    };

    for (const instrumentId of selectedInstrumentIds) {
      if (nodes.length >= caps.maxNodes) break;
      const state = this.marketStore.getInstrumentState(instrumentId, marketSensitivity(authorization.maxSensitivity));
      const instrumentNodeId = `alco:instrument:${instrumentId}`;
      addNode({
        id: instrumentNodeId,
        kind: 'instrument',
        label: `${state.identity.symbol} · ${state.identity.mic}`,
        featureId: MARKET_FEATURE_ID,
        instrumentId,
        sensitivity: 'internal',
        data: {
          canonicalKey: state.identity.canonicalKey,
          symbol: state.identity.symbol,
          exchange: state.identity.exchange,
          mic: state.identity.mic,
          assetClass: state.identity.assetClass,
          currency: state.identity.currency,
          name: state.identity.name ?? null,
          sector: state.identity.sector ?? null,
          industry: state.identity.industry ?? null,
          country: state.identity.country ?? null,
          listingStatus: state.identity.listingStatus,
          stateRevision: state.stateRevision,
          aliases: state.identity.aliases.map(({ alias, aliasType, validFrom, validTo }) => ({ alias, aliasType, validFrom, validTo })),
        },
        provenance: { store: 'alco-market', schemaVersion: NEURAL_CONTEXT_SCHEMA_VERSION },
      });
      for (const packetId of state.latestPacketIds) packetRefs.add(packetId);
      for (const health of state.sourceHealth) {
        sourceHealth.push({
          provider: health.provider,
          instrumentId: health.instrumentId,
          kind: health.kind,
          status: health.status,
          sourceQuality: health.sourceQuality,
          lastSuccessAt: health.lastSuccessAt,
          staleAfterMs: health.staleAfterMs,
          consecutiveFailures: health.consecutiveFailures,
        });
      }
      for (const observation of Object.values(state.observations)) {
        if (caps.from && observation.observedAt < caps.from) continue;
        if (caps.to && observation.observedAt > caps.to) continue;
        if (SENSITIVITY_RANK[observation.sensitivity] > SENSITIVITY_RANK[authorization.maxSensitivity]) continue;
        observations.push(observation);
        evidenceRefs.add(observation.id);
        const observationNodeId = `alco:observation:${observation.id}`;
        if (!addNode({
          id: observationNodeId,
          kind: `market-${observation.kind}`,
          label: `${state.identity.symbol} ${observation.kind}`,
          featureId: MARKET_FEATURE_ID,
          instrumentId,
          sourceQuality: observation.sourceQuality,
          sensitivity: observation.sensitivity,
          data: authorizedObservationData(observation, includeRaw),
          provenance: { observationId: observation.id, provider: observation.provider, contentHash: observation.contentHash },
        })) continue;
        const edgeId = `alco:edge:${digest([instrumentNodeId, observationNodeId, 'has-observation']).slice(0, 24)}`;
        if (addEdge({
          id: edgeId,
          source: instrumentNodeId,
          target: observationNodeId,
          relation: 'has_observation',
          featureId: MARKET_FEATURE_ID,
          data: { kind: observation.kind, observedAt: observation.observedAt, sourceQuality: observation.sourceQuality },
          provenance: { observationId: observation.id },
        })) {
          lineagePaths.push({ id: `lineage:${observation.id}`, nodeIds: [instrumentNodeId, observationNodeId], edgeIds: [edgeId], explanation: 'Canonical instrument state derived from an immutable provider observation.' });
        }
      }
    }
    if (nodeCapped) omissions.push(`Node cap reached (${caps.maxNodes}).`);
    if (edgeCapped) omissions.push(`Edge cap reached (${caps.maxEdges}).`);
    if (!selectedInstrumentIds.length) omissions.push('No instrument was selected or matched; global market memory was not loaded automatically.');
    if (!includeRaw) omissions.push('Raw observation values omitted by request or authorization; stable value digests were supplied.');

    const filterExplanations = [
      { field: 'workspaceId', rule: 'exact authorization scope', value: request.workspaceId },
      { field: 'view', rule: 'allowed view', value: request.view },
      { field: 'sensitivity', rule: 'maximum sensitivity', value: authorization.maxSensitivity },
      { field: 'instrumentIds', rule: 'explicit selection or bounded query result', count: selectedInstrumentIds.length },
      ...(request.filters || []).map((filter) => ({ ...filter, enforcement: 'reported; feature provider only applies supported fields' })),
    ];
    const createdAt = nowIso();
    const packetBase = {
      schemaVersion: NEURAL_CONTEXT_SCHEMA_VERSION,
      graphRevision: this.marketStore.getMarketRevision(),
      marketRevision: this.marketStore.getMarketRevision(),
      workspaceId: request.workspaceId,
      view: request.view,
      selectedFeatureIds: [MARKET_FEATURE_ID],
      selectedInstrumentIds,
      selectedNodes: nodes,
      selectedEdges: edges,
      lineagePaths,
      packetRefs: [...packetRefs],
      evidenceRefs: [...evidenceRefs],
      sourceHealth,
      filterExplanations,
      observedEstimatedBreakdown: qualityBreakdown(observations),
      budgets: {
        tokenBudget: caps.tokenBudget,
        maxNodes: caps.maxNodes,
        maxEdges: caps.maxEdges,
        expansionDepth: Math.max(0, Math.floor(Number(request.expansion?.depth || 0))),
      },
      omissions,
      provenance: {
        featureId: MARKET_FEATURE_ID,
        authorizationId: authorization.authorizationId,
        actorId: authorization.actorId,
        sessionId: authorization.sessionId,
        includeRawSamples: includeRaw,
        requestedAt: createdAt,
      },
    };
    return { packetBase, createdAt };
  }

  private buildKnowledgePacket(
    request: NeuralContextRequest,
    authorization: NeuralContextAuthorization,
    caps: { maxNodes: number; maxEdges: number; tokenBudget: number },
    featureIds: string[],
  ) {
    const store = this.memoryStore();
    const selectedIds = [...new Set(request.selection?.nodeIds || [])];
    const catalog = selectedIds.length
      ? {
          objects: selectedIds.map((objectId) => store.getWorldMemoryObject(objectId)).filter(Boolean),
          relations: store.listWorldMemoryRelations({ limit: Math.min(caps.maxEdges * 4, 2_000) }).relations,
          graphRevision: store.getWorldMemoryGraphRevision(),
        }
      : store.listWorldMemoryObjects({
          query: request.query?.trim() || undefined,
          limit: caps.maxNodes,
          includeRelations: true,
        });
    const allowedObjectIds = new Set<string>();
    const nodes: StructuredNeuralNode[] = [];
    for (const object of catalog.objects) {
      if (!object || nodes.length >= caps.maxNodes) break;
      if (SENSITIVITY_RANK[object.sensitivity] > SENSITIVITY_RANK[authorization.maxSensitivity]) continue;
      const sourceFeatureId = typeof object.metadata?.sourceApp === 'string' ? object.metadata.sourceApp : MEMORY_FEATURE_ID;
      if (!featureIds.includes(MEMORY_FEATURE_ID) && !featureIds.includes(sourceFeatureId)) continue;
      allowedObjectIds.add(object.id);
      nodes.push({
        id: object.id,
        kind: object.kind,
        label: object.displayLabel,
        featureId: sourceFeatureId,
        sensitivity: object.sensitivity,
        data: {
          subtype: object.subtype,
          description: object.description,
          aliases: object.aliases,
          identifiers: object.identifiers,
          confidence: object.confidence,
          reviewStatus: object.reviewStatus,
          sourceCount: object.sourceCount,
          revision: object.revision,
          updatedAt: object.updatedAt,
          ...(request.includeRawSamples && authorization.includeRawSamples ? { metadata: object.metadata } : {}),
        },
        provenance: {
          canonicalKey: object.canonicalKey,
          projectId: object.projectId || null,
          datasetId: object.datasetId || null,
          graphRevision: catalog.graphRevision,
        },
      });
    }
    const selectedEdgeIds = new Set(request.selection?.edgeIds || []);
    const allowedRelationTypes = new Set(request.expansion?.relationTypes || []);
    const edges: StructuredNeuralEdge[] = [];
    for (const relation of catalog.relations || []) {
      if (edges.length >= caps.maxEdges) break;
      if (!allowedObjectIds.has(relation.sourceObjectId) || !allowedObjectIds.has(relation.targetObjectId)) continue;
      if (selectedEdgeIds.size && !selectedEdgeIds.has(relation.id)) continue;
      if (allowedRelationTypes.size && !allowedRelationTypes.has(relation.relationType)) continue;
      edges.push({
        id: relation.id,
        source: relation.sourceObjectId,
        target: relation.targetObjectId,
        relation: relation.relationType,
        featureId: MEMORY_FEATURE_ID,
        data: {
          label: relation.label,
          description: relation.description,
          confidence: relation.confidence,
          status: relation.status,
          revision: relation.revision,
        },
        provenance: {
          originSourceId: relation.originSourceId || null,
          evidence: request.includeEvidence ? relation.evidence : [],
          metadataDigest: digest(relation.metadata),
        },
      });
    }
    const omissions: string[] = [];
    if (catalog.objects.length >= caps.maxNodes) omissions.push(`Knowledge nodes were capped at ${caps.maxNodes}.`);
    if ((catalog.relations || []).length > edges.length) omissions.push(`Relationships were policy-, selection-, or cap-filtered to ${edges.length}.`);
    if (!request.includeRawSamples) omissions.push('Raw source payloads were omitted; canonical objects and provenance references were returned.');
    if (!nodes.length) omissions.push('No authorized Knowledge Map objects matched the explicit selection or query.');
    const packetRefs = [...new Set(request.selection?.packetIds || [])];
    const createdAt = nowIso();
    return {
      packetBase: {
        schemaVersion: NEURAL_CONTEXT_SCHEMA_VERSION,
        graphRevision: catalog.graphRevision,
        marketRevision: this.marketStore.getMarketRevision(),
        workspaceId: request.workspaceId,
        view: request.view,
        selectedFeatureIds: featureIds,
        selectedInstrumentIds: [],
        selectedNodes: nodes,
        selectedEdges: edges,
        lineagePaths: edges.map((edge) => ({
          id: `lineage:${edge.id}`,
          nodeIds: [edge.source, edge.target],
          edgeIds: [edge.id],
          explanation: `Canonical ${edge.relation} relationship with preserved evidence provenance.`,
        })),
        packetRefs,
        evidenceRefs: request.includeEvidence
          ? [...new Set(edges.flatMap((edge) => {
              const evidence = edge.provenance.evidence;
              return Array.isArray(evidence) ? evidence.map((item) => digest(item)) : [];
            }))]
          : [],
        sourceHealth: [],
        filterExplanations: [
          { field: 'workspaceId', rule: 'exact authorization scope', value: request.workspaceId },
          { field: 'featureIds', rule: 'explicit allowed feature scope', value: featureIds },
          { field: 'sensitivity', rule: 'maximum sensitivity', value: authorization.maxSensitivity },
          ...(request.filters || []).map((filter) => ({ ...filter, enforcement: 'reported; unsupported filters do not widen the bounded server query' })),
        ],
        observedEstimatedBreakdown: {},
        budgets: {
          tokenBudget: caps.tokenBudget,
          maxNodes: caps.maxNodes,
          maxEdges: caps.maxEdges,
          expansionDepth: Math.max(0, Math.floor(Number(request.expansion?.depth || 0))),
        },
        omissions,
        provenance: {
          featureId: MEMORY_FEATURE_ID,
          authorizationId: authorization.authorizationId,
          actorId: authorization.actorId,
          sessionId: authorization.sessionId,
          graphRevision: catalog.graphRevision,
          requestedAt: createdAt,
        },
      },
      createdAt,
    };
  }

  query(request: NeuralContextRequest, authorization: NeuralContextAuthorization | null, operation = 'query_neural_context') {
    const authorized = this.authorize(request, authorization, operation);
    try {
      const marketOnly = authorized.featureIds.length === 1 && authorized.featureIds[0] === MARKET_FEATURE_ID;
      const built = marketOnly
        ? this.buildMarketPacket(
            request,
            authorized.authorization,
            this.resolveInstrumentIds(request, authorized.authorization, authorized.instrumentIds, authorized.maxNodes),
            authorized,
          )
        : this.buildKnowledgePacket(request, authorized.authorization, authorized, authorized.featureIds);
      const { packetBase, createdAt } = built;
      let selectedNodes = packetBase.selectedNodes;
      let selectedEdges = packetBase.selectedEdges;
      const omissions = [...packetBase.omissions];
      const initialNodeCount = selectedNodes.length;

      const withinBudget = () => JSON.stringify({ ...packetBase, selectedNodes, selectedEdges, omissions }).length <= authorized.tokenBudget * 4;
      while (!withinBudget() && selectedNodes.length > 1) {
        const removed = selectedNodes.pop();
        if (removed) selectedEdges = selectedEdges.filter((edge) => edge.source !== removed.id && edge.target !== removed.id);
      }
      if (!withinBudget()) throw contextError('Authorized token budget is too small for the minimum context packet.', 413);
      if (selectedNodes.length !== initialNodeCount) omissions.push('Context was trimmed to the authorized token budget.');

      const digestValue = digest({ ...packetBase, selectedNodes, selectedEdges, omissions, createdAt: undefined });
      const packet: NeuralContextPacket = {
        id: `nctx_${digestValue.slice(0, 32)}`,
        ...packetBase,
        selectedNodes,
        selectedEdges,
        omissions,
        digest: digestValue,
        createdAt,
      };
      this.marketStore.saveNeuralContextPacket(packet, authorized.authorization.authorizationId);
      this.audit(authorized.authorization, operation, authorized.requestDigest, 'allowed', null, {
        nodeCount: packet.selectedNodes.length,
        edgeCount: packet.selectedEdges.length,
        evidenceCount: packet.evidenceRefs.length,
        byteCount: JSON.stringify(packet).length,
        tokenBudget: authorized.tokenBudget,
      }, packet.id);
      return packet;
    } catch (error) {
      this.audit(authorized.authorization, operation, authorized.requestDigest, 'failed', error instanceof Error ? error.message : 'Context query failed.', {});
      throw error;
    }
  }

  getFeatureDataPacket(request: NeuralContextRequest, authorization: NeuralContextAuthorization | null) {
    return this.query(request, authorization, 'get_feature_data_packet');
  }

  getAlcoMarketContext(request: NeuralContextRequest, authorization: NeuralContextAuthorization | null) {
    return this.query({ ...request, selection: { ...(request.selection || {}), featureIds: [MARKET_FEATURE_ID] } }, authorization, 'get_alco_market_context');
  }

  expand(request: NeuralContextRequest, authorization: NeuralContextAuthorization | null) {
    return this.query(request, authorization, 'expand_neural_context');
  }

  compare(input: { workspaceId: string; leftPacketId: string; rightPacketId: string }, authorization: NeuralContextAuthorization | null): NeuralContextComparison {
    const request: NeuralContextRequest = {
      workspaceId: input.workspaceId,
      view: 'knowledge',
      selection: { packetIds: [input.leftPacketId, input.rightPacketId], featureIds: [MARKET_FEATURE_ID] },
      tokenBudget: 256,
    };
    const authorized = this.authorize(request, authorization, 'compare_context_packets');
    try {
      const left = this.marketStore.getNeuralContextPacket(requireText(input.leftPacketId, 'leftPacketId', 200));
      const right = this.marketStore.getNeuralContextPacket(requireText(input.rightPacketId, 'rightPacketId', 200));
      if (left.workspaceId !== authorized.authorization.workspaceId || right.workspaceId !== authorized.authorization.workspaceId) {
        throw contextError('Context packets do not belong to the authorized workspace.', 403);
      }
      const leftNodes = new Map(left.selectedNodes.map((node) => [node.id, node]));
      const rightNodes = new Map(right.selectedNodes.map((node) => [node.id, node]));
      const leftEdges = new Set(left.selectedEdges.map((edge) => edge.id));
      const rightEdges = new Set(right.selectedEdges.map((edge) => edge.id));
      const qualities = new Set<AlcoSourceQuality>([
        ...Object.keys(left.observedEstimatedBreakdown) as AlcoSourceQuality[],
        ...Object.keys(right.observedEstimatedBreakdown) as AlcoSourceQuality[],
      ]);
      const result: NeuralContextComparison = {
        leftPacketId: left.id,
        rightPacketId: right.id,
        addedNodeIds: [...rightNodes.keys()].filter((nodeId) => !leftNodes.has(nodeId)),
        removedNodeIds: [...leftNodes.keys()].filter((nodeId) => !rightNodes.has(nodeId)),
        addedEdgeIds: [...rightEdges].filter((edgeId) => !leftEdges.has(edgeId)),
        removedEdgeIds: [...leftEdges].filter((edgeId) => !rightEdges.has(edgeId)),
        changedNodeIds: [...rightNodes.keys()].filter((nodeId) => leftNodes.has(nodeId) && digest(leftNodes.get(nodeId)) !== digest(rightNodes.get(nodeId))),
        sourceQualityDelta: Object.fromEntries([...qualities].map((quality) => [quality, (right.observedEstimatedBreakdown[quality] || 0) - (left.observedEstimatedBreakdown[quality] || 0)])),
      };
      this.audit(authorized.authorization, 'compare_context_packets', authorized.requestDigest, 'allowed', null, {
        addedNodes: result.addedNodeIds.length,
        removedNodes: result.removedNodeIds.length,
        changedNodes: result.changedNodeIds.length,
      });
      return result;
    } catch (error) {
      this.audit(authorized.authorization, 'compare_context_packets', authorized.requestDigest, 'failed', error instanceof Error ? error.message : 'Context comparison failed.', {});
      throw error;
    }
  }
}
