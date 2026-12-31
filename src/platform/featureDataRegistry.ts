import type { DataFlowPortReference } from '../types/dataFlow';
import type {
  DataFreshnessContract,
  DataPortAction,
  DataPortMultiplicity,
  DataSchemaRef,
  DataSensitivity,
  FeatureDataContract,
  FeatureDataContractInput,
  FeatureDataPort,
  FeaturePortCompatibility,
} from '../types/featureData';
import { assessFeaturePortCompatibility, createFeatureDataContract, immutableDataPlaneValue } from '../types/featureData';
import { FEATURE_MANIFEST } from './featureManifest';

export interface FeatureDataRegistrySnapshot {
  readonly version: 1;
  readonly contracts: readonly FeatureDataContract[];
}

const CONTRACT_VERSION = 1;
const ALL_SENSITIVITY: readonly DataSensitivity[] = ['public', 'internal', 'sensitive', 'restricted'];
const PUBLIC_INTERNAL: readonly DataSensitivity[] = ['public', 'internal'];
const RECORD_SCHEMA: DataSchemaRef = { id: 'gods-eye.intelligence-record', version: 1 };
const EVIDENCE_SCHEMA: DataSchemaRef = { id: 'gods-eye.evidence-record', version: 1, compatibleSchemaIds: ['gods-eye.intelligence-record'] };
const GRAPH_SCHEMA: DataSchemaRef = { id: 'gods-eye.graph-record', version: 1, compatibleSchemaIds: ['gods-eye.intelligence-record', 'gods-eye.evidence-record'] };
const FILE_SCHEMA: DataSchemaRef = { id: 'gods-eye.file-record', version: 1, compatibleSchemaIds: ['gods-eye.evidence-record'] };

function port(input: {
  id: string;
  label: string;
  schema?: DataSchemaRef;
  packetKinds: readonly string[];
  multiplicity?: DataPortMultiplicity;
  maxAgeMs?: number;
  mode?: DataFreshnessContract['mode'];
  sensitivity?: readonly DataSensitivity[];
  defaultSensitivity?: DataSensitivity;
  actions?: readonly DataPortAction[];
  permissions?: readonly string[];
  description?: string;
}): Omit<FeatureDataPort, 'direction'> {
  const sensitivity = input.sensitivity || PUBLIC_INTERNAL;
  return {
    id: input.id,
    label: input.label,
    schema: input.schema || RECORD_SCHEMA,
    acceptedPacketKinds: input.packetKinds,
    multiplicity: input.multiplicity || 'stream',
    freshness: { mode: input.mode || 'stream', maxAgeMs: input.maxAgeMs ?? 86_400_000, staleAfterMs: input.mode === 'snapshot' ? undefined : 300_000 },
    sensitivity: { allowed: sensitivity, default: input.defaultSensitivity || sensitivity[0] },
    actions: input.actions || ['read', 'write', 'subscribe', 'publish'],
    requiredPermissionScopes: input.permissions || [],
    ...(input.description ? { description: input.description } : {}),
  };
}

function contract(input: Omit<FeatureDataContractInput, 'id' | 'version' | 'status'>): FeatureDataContract {
  return createFeatureDataContract({
    ...input,
    id: `${input.featureId}.data`,
    version: CONTRACT_VERSION,
    status: 'published',
    publishedAt: '2026-07-21T00:00:00.000Z',
  });
}

/** Initial canonical contracts for the highest-value cross-feature flows. */
const CORE_FEATURE_DATA_CONTRACTS: readonly FeatureDataContract[] = Object.freeze([
  contract({
    featureId: 'global-feed', label: 'Global Feed data',
    inputPorts: [port({ id: 'source-rules', label: 'Source rules', packetKinds: ['source-rule'], mode: 'snapshot', maxAgeMs: 31_536_000_000, actions: ['read'] })],
    outputPorts: [port({ id: 'news-records', label: 'Normalized reporting', packetKinds: ['global-feed', 'article', 'event'], maxAgeMs: 21_600_000, sensitivity: ['public'], defaultSensitivity: 'public' })],
  }),
  contract({
    featureId: 'flash-wire', label: 'External Apps data',
    inputPorts: [port({ id: 'articles', label: 'Article stream', packetKinds: ['global-feed', 'article', 'event'], maxAgeMs: 86_400_000 })],
    outputPorts: [port({ id: 'urgent-events', label: 'Urgent events', packetKinds: ['flash-wire', 'article', 'event'], maxAgeMs: 21_600_000, sensitivity: ['public', 'internal'] })],
  }),
  contract({
    featureId: 'reader', label: 'Article Reader data',
    inputPorts: [port({ id: 'documents', label: 'Reader documents', schema: EVIDENCE_SCHEMA, packetKinds: ['article', 'source', 'file', 'email'], maxAgeMs: 31_536_000_000, sensitivity: ALL_SENSITIVITY, permissions: ['reader:open'] })],
    outputPorts: [port({ id: 'reader-knowledge', label: 'Extracted reader knowledge', schema: EVIDENCE_SCHEMA, packetKinds: ['reader-extract', 'evidence', 'entity', 'event'], maxAgeMs: 31_536_000_000, sensitivity: ALL_SENSITIVITY, permissions: ['reader:analyze'] })],
  }),
  contract({
    featureId: 'mail-reader', label: 'Mail Reader data',
    inputPorts: [port({ id: 'selected-mail', label: 'Selected mail', schema: EVIDENCE_SCHEMA, packetKinds: ['email'], maxAgeMs: 31_536_000_000, sensitivity: ['sensitive', 'restricted'], defaultSensitivity: 'sensitive', permissions: ['mail:read-selected'] })],
    outputPorts: [port({ id: 'mail-evidence', label: 'Mail evidence', schema: EVIDENCE_SCHEMA, packetKinds: ['email', 'evidence'], maxAgeMs: 31_536_000_000, sensitivity: ['sensitive', 'restricted'], defaultSensitivity: 'sensitive', permissions: ['mail:export-selected'] })],
  }),
  contract({
    featureId: 'intel-search', label: 'Intel Search data',
    inputPorts: [port({ id: 'evidence', label: 'Investigation evidence', schema: EVIDENCE_SCHEMA, packetKinds: ['article', 'event', 'entity', 'file', 'evidence'], maxAgeMs: 31_536_000_000, sensitivity: ALL_SENSITIVITY, permissions: ['intel-search:read'] })],
    outputPorts: [port({ id: 'investigation-results', label: 'Investigation results', schema: EVIDENCE_SCHEMA, packetKinds: ['intel-run', 'dossier', 'claim', 'evidence'], maxAgeMs: 31_536_000_000, sensitivity: ALL_SENSITIVITY, permissions: ['intel-search:publish'] })],
  }),
  contract({
    featureId: 'world-map', label: 'World Map data',
    inputPorts: [port({ id: 'geospatial-records', label: 'Geospatial records', packetKinds: ['event', 'entity', 'location', 'world-map'], maxAgeMs: 31_536_000_000, sensitivity: ALL_SENSITIVITY })],
    outputPorts: [port({ id: 'map-observations', label: 'Map observations', packetKinds: ['world-map', 'location', 'event'], maxAgeMs: 31_536_000_000, sensitivity: ALL_SENSITIVITY })],
  }),
  contract({
    featureId: 'market-terminal', label: 'Global Feed · Stock Desk data',
    inputPorts: [port({ id: 'market-context', label: 'Market context', packetKinds: ['market-data', 'event', 'article'], maxAgeMs: 31_536_000_000 })],
    outputPorts: [port({ id: 'market-analysis', label: 'Market analysis', packetKinds: ['market-analysis', 'market-signal', 'event'], maxAgeMs: 31_536_000_000 })],
  }),
  contract({
    featureId: 'sports', label: 'Global Feed · Sports data',
    inputPorts: [port({ id: 'sports-context', label: 'Sports context', packetKinds: ['sports-game', 'article', 'event'], maxAgeMs: 31_536_000_000, sensitivity: ['public'] })],
    outputPorts: [port({ id: 'sports-records', label: 'Sports records', packetKinds: ['sports-game', 'article', 'event'], maxAgeMs: 31_536_000_000, sensitivity: ['public'] })],
  }),
  contract({
    featureId: 'files', label: 'Unified Files data',
    inputPorts: [port({ id: 'workspace-files', label: 'Workspace files', schema: FILE_SCHEMA, packetKinds: ['file', 'evidence'], maxAgeMs: Number.MAX_SAFE_INTEGER, mode: 'snapshot', sensitivity: ALL_SENSITIVITY, permissions: ['files:write'] })],
    outputPorts: [port({ id: 'file-records', label: 'File records', schema: FILE_SCHEMA, packetKinds: ['file', 'evidence'], maxAgeMs: Number.MAX_SAFE_INTEGER, mode: 'snapshot', sensitivity: ALL_SENSITIVITY, permissions: ['files:read'] })],
  }),
  contract({
    featureId: 'notepad', label: 'Notepad data',
    inputPorts: [port({ id: 'note-context', label: 'Note context', schema: EVIDENCE_SCHEMA, packetKinds: ['entity', 'event', 'article', 'file', 'evidence'], maxAgeMs: Number.MAX_SAFE_INTEGER, mode: 'snapshot', sensitivity: ALL_SENSITIVITY })],
    outputPorts: [port({ id: 'notes', label: 'Notes', schema: EVIDENCE_SCHEMA, packetKinds: ['notepad', 'file', 'evidence'], maxAgeMs: Number.MAX_SAFE_INTEGER, mode: 'snapshot', sensitivity: ALL_SENSITIVITY })],
  }),
  contract({
    featureId: 'unified-memory', label: 'Unified Memory data',
    inputPorts: [port({ id: 'ingest', label: 'Governed memory ingest', schema: GRAPH_SCHEMA, packetKinds: ['global-feed', 'flash-wire', 'reader-extract', 'intel-run', 'world-map', 'market-analysis', 'sports-game', 'notepad', 'file', 'article', 'entity', 'event', 'evidence'], maxAgeMs: Number.MAX_SAFE_INTEGER, mode: 'snapshot', sensitivity: ALL_SENSITIVITY, permissions: ['memory:ingest'] })],
    outputPorts: [port({ id: 'canonical-records', label: 'Canonical memory records', schema: GRAPH_SCHEMA, packetKinds: ['entity', 'event', 'article', 'location', 'source', 'evidence', 'file'], maxAgeMs: Number.MAX_SAFE_INTEGER, mode: 'snapshot', sensitivity: ALL_SENSITIVITY, permissions: ['memory:read'] })],
  }),
  contract({
    featureId: 'neural-map', label: 'Neural Map data',
    inputPorts: [port({ id: 'graph-records', label: 'Graph records', schema: GRAPH_SCHEMA, packetKinds: ['entity', 'event', 'article', 'location', 'source', 'evidence', 'file'], maxAgeMs: Number.MAX_SAFE_INTEGER, mode: 'snapshot', sensitivity: ALL_SENSITIVITY, permissions: ['neural-map:read'] })],
    outputPorts: [port({ id: 'graph-edits', label: 'Reviewed graph edits', schema: GRAPH_SCHEMA, packetKinds: ['graph-edit', 'entity', 'event'], maxAgeMs: Number.MAX_SAFE_INTEGER, mode: 'snapshot', sensitivity: ALL_SENSITIVITY, permissions: ['neural-map:write'] })],
  }),
]);

const coreFeatureIds = new Set(CORE_FEATURE_DATA_CONTRACTS.map((entry) => entry.featureId));
const MANIFEST_FEATURE_DATA_CONTRACTS = FEATURE_MANIFEST
  .filter((entry) => !coreFeatureIds.has(entry.id))
  .map((entry) => createFeatureDataContract({
    id: `${entry.id}.data`,
    version: CONTRACT_VERSION,
    featureId: entry.id,
    label: `${entry.publicLabel} data`,
    status: entry.status === 'disabled' ? 'retired' : entry.status === 'planned' ? 'draft' : 'published',
    ...(entry.status !== 'planned' && entry.status !== 'disabled' ? { publishedAt: '2026-07-21T00:00:00.000Z' } : {}),
    inputPorts: [port({
      id: 'feature-input',
      label: `${entry.publicLabel} input`,
      schema: RECORD_SCHEMA,
      packetKinds: [...new Set([
        ...entry.graphContract.consumedPacketKinds,
        ...entry.consumedArtifactKinds,
        ...entry.graphContract.consumedObjectKinds,
        'app-packet',
      ])],
      multiplicity: 'optional',
      maxAgeMs: Number.MAX_SAFE_INTEGER,
      mode: 'snapshot',
      sensitivity: ALL_SENSITIVITY,
      actions: ['read', 'subscribe', 'model_process'],
      permissions: [`feature:${entry.id}:read`, `policy:${entry.memoryPolicyId}:read`],
      description: `Canonical optional input boundary derived from Feature Manifest v${CONTRACT_VERSION}.`,
    })],
    outputPorts: [port({
      id: 'feature-output',
      label: `${entry.publicLabel} output`,
      schema: RECORD_SCHEMA,
      packetKinds: [...new Set([
        ...entry.graphContract.producedPacketKinds,
        ...entry.producedArtifactKinds,
        ...entry.graphContract.producedObjectKinds,
        'app-packet',
      ])],
      multiplicity: 'stream',
      maxAgeMs: Number.MAX_SAFE_INTEGER,
      mode: 'snapshot',
      sensitivity: ALL_SENSITIVITY,
      actions: ['read', 'write', 'publish'],
      permissions: [`feature:${entry.id}:write`, `policy:${entry.memoryPolicyId}:write`],
      description: `Canonical output boundary derived from Feature Manifest v${CONTRACT_VERSION}.`,
    })],
  }));

/** Every canonical Feature Manifest entry has exactly one versioned data contract. */
export const FEATURE_DATA_CONTRACTS: readonly FeatureDataContract[] = Object.freeze([
  ...CORE_FEATURE_DATA_CONTRACTS,
  ...MANIFEST_FEATURE_DATA_CONTRACTS,
]);

export class FeatureDataRegistry {
  private readonly versions = new Map<string, Map<number, FeatureDataContract>>();

  constructor(contracts: readonly FeatureDataContract[] = []) {
    contracts.forEach((entry) => this.register(entry));
  }

  register(contractValue: FeatureDataContract): FeatureDataContract {
    const versionMap = this.versions.get(contractValue.id) || new Map<number, FeatureDataContract>();
    const existing = versionMap.get(contractValue.version);
    if (existing && existing.contentHash !== contractValue.contentHash) throw new Error(`Contract ${contractValue.id}@${contractValue.version} already exists with different content.`);
    if (!existing) {
      const immutableContract = Object.isFrozen(contractValue)
        ? contractValue
        : immutableDataPlaneValue(contractValue) as FeatureDataContract;
      versionMap.set(contractValue.version, immutableContract);
      this.versions.set(contractValue.id, versionMap);
      return immutableContract;
    }
    return existing;
  }

  get(contractId: string, version: number): FeatureDataContract | undefined {
    return this.versions.get(contractId)?.get(version);
  }

  latest(contractId: string, options: { readonly includeDrafts?: boolean } = {}): FeatureDataContract | undefined {
    return Array.from(this.versions.get(contractId)?.values() || [])
      .filter((entry) => options.includeDrafts || entry.status === 'published')
      .sort((left, right) => right.version - left.version)[0];
  }

  list(options: { readonly featureId?: string; readonly status?: FeatureDataContract['status'] } = {}): readonly FeatureDataContract[] {
    return Object.freeze(Array.from(this.versions.values()).flatMap((versions) => Array.from(versions.values()))
      .filter((entry) => !options.featureId || entry.featureId === options.featureId)
      .filter((entry) => !options.status || entry.status === options.status)
      .sort((left, right) => left.featureId.localeCompare(right.featureId) || right.version - left.version));
  }

  knownFeatureIds(): ReadonlySet<string> {
    return new Set(this.list().map((entry) => entry.featureId));
  }

  resolvePort(reference: DataFlowPortReference): FeatureDataPort | undefined {
    const contractValue = this.get(reference.contractId, reference.contractVersion);
    if (!contractValue || contractValue.featureId !== reference.featureId) return undefined;
    return [...contractValue.inputPorts, ...contractValue.outputPorts].find((candidate) => candidate.id === reference.portId);
  }

  previewConnection(source: DataFlowPortReference, target: DataFlowPortReference): FeaturePortCompatibility | undefined {
    const sourcePort = this.resolvePort(source);
    const targetPort = this.resolvePort(target);
    if (!sourcePort || !targetPort) return undefined;
    return assessFeaturePortCompatibility({ sourceFeatureId: source.featureId, sourcePort, targetFeatureId: target.featureId, targetPort });
  }

  snapshot(): FeatureDataRegistrySnapshot {
    return Object.freeze({ version: 1 as const, contracts: this.list() });
  }
}

export const featureDataRegistry = new FeatureDataRegistry(FEATURE_DATA_CONTRACTS);

export function getFeatureDataContract(featureId: string): FeatureDataContract | undefined {
  return featureDataRegistry.list({ featureId, status: 'published' })[0];
}

export function previewFeatureDataConnection(source: DataFlowPortReference, target: DataFlowPortReference): FeaturePortCompatibility | undefined {
  return featureDataRegistry.previewConnection(source, target);
}
