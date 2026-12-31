import type { IntelligenceObjectType } from './intelligence/runtime/intelligenceGraph';

export type FeatureHost =
  | 'route'
  | 'window'
  | 'modal'
  | 'embedded'
  | 'background'
  | 'service'
  | 'planned';

export type FeatureStatus =
  | 'stable'
  | 'beta'
  | 'preview'
  | 'experimental'
  | 'planned'
  | 'disabled';

export type FeatureCategory =
  | 'core'
  | 'intel'
  | 'analysis'
  | 'memory'
  | 'operations'
  | 'market'
  | 'media'
  | 'automation'
  | 'connector'
  | 'utility';

export interface FeatureHostBinding {
  host: FeatureHost;
  /** Persisted/runtime host identifier. This may intentionally differ from the canonical feature id. */
  hostId: string;
  routePath?: string;
  parentFeatureId?: string;
}

export interface FeatureGraphContract {
  producedObjectKinds: IntelligenceObjectType[];
  consumedObjectKinds: IntelligenceObjectType[];
  producedEvidenceKinds: string[];
  producedActionKinds: string[];
  producedPacketKinds: string[];
  consumedPacketKinds: string[];
}

export interface FeatureManifestEntry {
  /** Canonical platform id. Existing host ids remain in hostBindings during migration. */
  id: string;
  publicLabel: string;
  internalLabel: string;
  host: FeatureHost;
  hostBindings: FeatureHostBinding[];
  status: FeatureStatus;
  category: FeatureCategory;

  routePath?: string;
  windowAppId?: string;
  modalType?: string;

  enabledByDefault: boolean;
  publicReleaseAllowed: boolean;
  modelLaunchable: boolean;
  acceptsLaunchData: boolean;

  memoryPolicyId: string;
  requiredCapabilityIds: string[];
  producedArtifactKinds: string[];
  consumedArtifactKinds: string[];
  graphContract: FeatureGraphContract;

  capabilitySummary: string;
  publicDescription: string;
  knownLimitations: string[];
}

const emptyGraphContract = (): FeatureGraphContract => ({
  producedObjectKinds: [],
  consumedObjectKinds: [],
  producedEvidenceKinds: [],
  producedActionKinds: [],
  producedPacketKinds: [],
  consumedPacketKinds: [],
});

type FeatureInput = Omit<FeatureManifestEntry, 'graphContract' | 'knownLimitations'> & {
  graphContract?: Partial<FeatureGraphContract>;
  knownLimitations?: string[];
};

function feature(input: FeatureInput): FeatureManifestEntry {
  const graphContract = emptyGraphContract();
  return Object.freeze({
    ...input,
    hostBindings: input.hostBindings.map((binding) => Object.freeze({ ...binding })),
    requiredCapabilityIds: [...input.requiredCapabilityIds],
    producedArtifactKinds: [...input.producedArtifactKinds],
    consumedArtifactKinds: [...input.consumedArtifactKinds],
    graphContract: Object.freeze({
      ...graphContract,
      ...input.graphContract,
      producedObjectKinds: [...(input.graphContract?.producedObjectKinds || [])],
      consumedObjectKinds: [...(input.graphContract?.consumedObjectKinds || [])],
      producedEvidenceKinds: [...(input.graphContract?.producedEvidenceKinds || [])],
      producedActionKinds: [...(input.graphContract?.producedActionKinds || [])],
      producedPacketKinds: [...(input.graphContract?.producedPacketKinds || [])],
      consumedPacketKinds: [...(input.graphContract?.consumedPacketKinds || [])],
    }),
    knownLimitations: [...(input.knownLimitations || [])],
  });
}

const routedWindowBindings = (hostId: string): FeatureHostBinding[] => [
  { host: 'route', hostId, routePath: hostId === 'dashboard' ? '/dashboard' : `/dashboard/${hostId}` },
  { host: 'window', hostId },
];

const routedWindowFeature = (
  input: Omit<FeatureInput, 'host' | 'hostBindings' | 'routePath' | 'windowAppId'> & { hostId: string; compatibilityHostIds?: string[] },
) => feature({
  ...input,
  host: 'route',
  hostBindings: [ ...routedWindowBindings(input.hostId), ...(input.compatibilityHostIds || []).flatMap(routedWindowBindings) ],
  routePath: input.hostId === 'dashboard' ? '/dashboard' : `/dashboard/${input.hostId}`,
  windowAppId: input.hostId,
});

const DEFAULT_INPUTS: Pick<FeatureInput, 'requiredCapabilityIds' | 'producedArtifactKinds' | 'consumedArtifactKinds'> = {
  requiredCapabilityIds: [],
  producedArtifactKinds: [],
  consumedArtifactKinds: [],
};

export const FEATURE_MANIFEST_VERSION = 1;

export const FEATURE_MANIFEST: readonly FeatureManifestEntry[] = Object.freeze([
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'command-center', hostId: 'dashboard', publicLabel: 'Command Center', internalLabel: 'Command Center', status: 'stable', category: 'core', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: false, memoryPolicyId: 'command-center-default', capabilitySummary: 'Coordinates live workspace state, missions, and cross-feature actions.', publicDescription: 'A central operational view for active intelligence work.', graphContract: { consumedObjectKinds: ['event', 'entity', 'task'], consumedPacketKinds: ['intel-run', 'notification'] } }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'neural-map', hostId: 'neural-map', publicLabel: 'Neural Map', internalLabel: 'Unified Memory Graph and Entity Catalog', status: 'beta', category: 'memory', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'unified-memory-default', capabilitySummary: 'Explores the canonical object, evidence, and relationship store as a graph or entity catalog.', publicDescription: 'Explore connected entities, events, evidence, and relationships from one canonical memory.', producedArtifactKinds: ['graph-snapshot', 'entity'], consumedArtifactKinds: ['memory-graph'], graphContract: { producedObjectKinds: ['entity', 'event', 'location'], consumedObjectKinds: ['entity', 'event', 'location', 'source'], producedPacketKinds: ['graph-edit'] }, knownLimitations: ['Inferred links require review.', 'Large graph updates remain bounded.'] }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'world-map', hostId: 'world-map', publicLabel: 'World Map', internalLabel: 'World Map', status: 'beta', category: 'analysis', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'world-map-default', capabilitySummary: 'Combines geospatial events, sources, pins, routes, and map layers.', publicDescription: 'Analyze events and intelligence in geographic context.', producedArtifactKinds: ['map-layer', 'location'], consumedArtifactKinds: ['event', 'entity'], graphContract: { producedObjectKinds: ['location', 'map-layer', 'event'], consumedObjectKinds: ['location', 'event', 'entity'], producedPacketKinds: ['world-map'] } }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'intel-search', hostId: 'intel-search', publicLabel: 'Intel Search', internalLabel: 'ALCO Intel Search', status: 'beta', category: 'intel', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'intel-search-default', requiredCapabilityIds: ['reasoning', 'search'], capabilitySummary: 'Plans and executes evidence-first research with bounded tools and specialists.', publicDescription: 'Run structured, evidence-first investigations.', producedArtifactKinds: ['intel-run', 'dossier', 'claim'], consumedArtifactKinds: ['source', 'memory'], graphContract: { producedObjectKinds: ['task', 'hypothesis', 'source', 'entity'], consumedObjectKinds: ['source', 'entity', 'event', 'file'], producedEvidenceKinds: ['source-extract'], producedActionKinds: ['intel-run'], producedPacketKinds: ['intel-run'] } }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'global-feed', hostId: 'global-feed', publicLabel: 'Global Feed', internalLabel: 'Global Feed Monitoring Hub', status: 'beta', category: 'intel', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: false, memoryPolicyId: 'global-feed-default', requiredCapabilityIds: ['public-news', 'sports-data'], capabilitySummary: 'Unifies public reporting, coverage analysis, and sports intelligence in selectable surfaces.', publicDescription: 'Monitor current reporting and sports intelligence from one workspace.', producedArtifactKinds: ['article-cluster', 'sports-game'], consumedArtifactKinds: ['source-rule'], graphContract: { producedObjectKinds: ['article', 'event', 'source', 'sports-game'], consumedObjectKinds: ['article', 'event', 'sports-game'], producedPacketKinds: ['global-feed'] }, knownLimitations: ['Sports remains available through a compatibility route while saved windows migrate.'] }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'analytics', hostId: 'analytics', publicLabel: 'Analytics', internalLabel: 'Analytics Engine', status: 'beta', category: 'analysis', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'analytics-dataset-default', capabilitySummary: 'Retains local table/text sources, reviews Codex proposals and admits source-bound records to Memory.', publicDescription: 'Inspect local sources, review extracted identities and read saved reports.', producedArtifactKinds: ['dataset', 'report'], consumedArtifactKinds: ['file'], graphContract: { producedObjectKinds: ['file', 'entity', 'event'], consumedObjectKinds: ['file'], producedPacketKinds: ['analytics-report'] } }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'alerts', hostId: 'alerts', publicLabel: 'Alerts', internalLabel: 'Ranked alerts', status: 'beta', category: 'intel', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: false, acceptsLaunchData: true, memoryPolicyId: 'alerts-default', capabilitySummary: 'Ranks new reporting against your rules and developing stories without a model, groups duplicates, records decisions and sends each alert to the targets you choose.', publicDescription: 'Alerts on substantive changes, ranked Interrupt, Digest or Log, with reasons, reports and one-click hand-offs.', producedArtifactKinds: ['alert'], consumedArtifactKinds: ['article-cluster', 'source-rule'], graphContract: { producedObjectKinds: ['task'], consumedObjectKinds: ['article', 'event', 'source'] }, knownLimitations: ['The score ranks; it is not a probability.', 'Agents, Grok and email are one click: nothing runs or sends unattended.'] }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'predictions', hostId: 'predictions', publicLabel: 'Predictions', internalLabel: 'Predictions and Recommendations', status: 'beta', category: 'analysis', enabledByDefault: true, publicReleaseAllowed: false, modelLaunchable: false, acceptsLaunchData: true, memoryPolicyId: 'predictions-default', capabilitySummary: 'Asks a closed question about one canonical record, freezes the evidence known now, and records a cited, critiqued prediction with optional recommendations and decisions.', publicDescription: 'Predict an outcome from the evidence in Unified Memory, with citations, a critic pass and recorded decisions.', producedArtifactKinds: ['prediction', 'recommendation'], consumedArtifactKinds: ['memory-graph'], graphContract: { producedObjectKinds: ['hypothesis', 'task'], consumedObjectKinds: ['entity', 'event', 'location', 'source'] }, knownLimitations: ['Categorical outcomes only; no probabilities.', 'Local-only private sources stay off cloud models.'] }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'flash-wire', hostId: 'flash-wire', publicLabel: 'External Apps', internalLabel: 'External Apps / Flash Wire Compatibility', status: 'beta', category: 'connector', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: false, memoryPolicyId: 'flash-wire-default', requiredCapabilityIds: ['public-news'], capabilitySummary: 'Manages configured and user-authorized external sources and their incoming activity.', publicDescription: 'Connect external sources and review their activity from one hub.', producedArtifactKinds: ['external-activity', 'event-alert'], consumedArtifactKinds: ['article'], graphContract: { producedObjectKinds: ['event', 'article', 'source'], consumedObjectKinds: ['article', 'source'], producedPacketKinds: ['flash-wire'] }, knownLimitations: ['The canonical feature id remains flash-wire during compatibility migration.', 'Planned connectors remain visibly unavailable until production integrations exist.'] }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'market-terminal', hostId: 'alco', publicLabel: 'Global Feed · Stock Desk', internalLabel: 'Finance Stock Desk Compatibility', status: 'beta', category: 'market', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'market-terminal-default', requiredCapabilityIds: ['market-data'], capabilitySummary: 'Combines market monitoring, calendars, signals, and strategy analysis.', publicDescription: 'Monitor market signals, events, and strategy scenarios.', producedArtifactKinds: ['market-signal', 'strategy'], consumedArtifactKinds: ['market-data'], graphContract: { producedObjectKinds: ['market-asset', 'event', 'hypothesis'], consumedObjectKinds: ['market-asset', 'event'], producedPacketKinds: ['market-analysis'] } }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'sports', hostId: 'sports', publicLabel: 'Sports · Global Feed', internalLabel: 'Global Feed Sports Compatibility Route', status: 'beta', category: 'intel', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: false, memoryPolicyId: 'sports-default', requiredCapabilityIds: ['sports-data'], capabilitySummary: 'Compatibility host that opens the Sports surface inside Global Feed.', publicDescription: 'Open Global Feed directly in its Sports surface.', graphContract: { producedObjectKinds: ['sports-game'], consumedObjectKinds: ['sports-game', 'article'] }, knownLimitations: ['Compatibility route; primary navigation is Global Feed.'] }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'tools', hostId: 'tools', publicLabel: 'Tactical Tools', internalLabel: 'Tactical Tools', status: 'stable', category: 'utility', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'tools-default', capabilitySummary: 'Hosts local notes and saved scene/automation authoring utilities.', publicDescription: 'Use local notes, scenes and automation workflows.' }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'notepad', hostId: 'notepad', publicLabel: 'Notepad', internalLabel: 'Notepad', status: 'stable', category: 'utility', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'notepad-private-default', capabilitySummary: 'Captures notes and sends explicit context to other apps or memory.', publicDescription: 'Capture notes and route selected context into your workspace.', producedArtifactKinds: ['note'], consumedArtifactKinds: ['app-context'], graphContract: { producedObjectKinds: ['file'], consumedObjectKinds: ['article', 'entity', 'event'], producedPacketKinds: ['notepad'] } }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'database', hostId: 'database', publicLabel: 'Entity Catalog', internalLabel: 'Legacy Entity Database Compatibility Route', status: 'beta', category: 'memory', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'unified-memory-default', capabilitySummary: 'Compatibility route that opens Unified Memory in its canonical Entity Catalog view.', publicDescription: 'Browse canonical Unified Memory objects and relationships.', consumedArtifactKinds: ['memory-graph'], graphContract: { consumedObjectKinds: ['entity', 'event', 'location', 'source'] }, knownLimitations: ['Compatibility route; the standalone Entity Database store has been retired.'] }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'files', hostId: 'files', publicLabel: 'Unified Files', internalLabel: 'Unified Files', status: 'beta', category: 'memory', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'files-default', capabilitySummary: 'Organizes workspace files and saved artifacts.', publicDescription: 'Browse and organize saved workspace artifacts.', producedArtifactKinds: ['file'], consumedArtifactKinds: ['file'], graphContract: { producedObjectKinds: ['file'], consumedObjectKinds: ['file'] } }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'timeline', hostId: 'timeline', publicLabel: 'Timeline', internalLabel: 'Timeline', status: 'beta', category: 'analysis', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'timeline-default', capabilitySummary: 'Builds chronological views from events and evidence.', publicDescription: 'Arrange events and supporting evidence chronologically.', producedArtifactKinds: ['timeline'], consumedArtifactKinds: ['event'], graphContract: { producedObjectKinds: ['event'], consumedObjectKinds: ['event', 'source'], producedPacketKinds: ['timeline'] } }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'recycle-bin', hostId: 'recycle-bin', publicLabel: 'Recycle Bin', internalLabel: 'Recycle Bin', status: 'stable', category: 'utility', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: false, acceptsLaunchData: false, memoryPolicyId: 'recycle-bin-default', capabilitySummary: 'Reviews recoverable local items before permanent removal.', publicDescription: 'Review and restore recoverable workspace items.' }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'lens', hostId: 'lens', compatibilityHostIds: ['biometric'], publicLabel: 'Lens', internalLabel: 'Lens', status: 'beta', category: 'intel', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'lens-default', requiredCapabilityIds: ['vision'], capabilitySummary: 'Looks up any picture: subjects read on this computer, reference and web matches compared by likeness, a model reading on request, place candidates with their evidence, and the chosen result kept in Unified Memory with the original file.', publicDescription: 'Look up a picture, choose the right match, and keep it with its source.', producedArtifactKinds: ['image-finding'], consumedArtifactKinds: ['media'], graphContract: { producedObjectKinds: ['media', 'entity'], consumedObjectKinds: ['media', 'entity'] }, knownLimitations: ['Never names a person from a face or body.', 'Searching the web by picture needs the operator’s own Google Vision key.', 'Subjects, printed words and measured likeness are read only where the system has a built-in picture reader.'] }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'report-studio', hostId: 'report-studio', compatibilityHostIds: ['dossier'], publicLabel: 'Report Studio', internalLabel: 'Report Studio', status: 'beta', category: 'intel', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'dossier-default', capabilitySummary: 'Builds context-adaptive, source-linked reports through the signed-in Codex engine.', publicDescription: 'Create interactive reports from research and export their findings.', producedArtifactKinds: ['dossier'], consumedArtifactKinds: ['evidence'], graphContract: { producedObjectKinds: ['dossier', 'entity'], consumedObjectKinds: ['entity', 'source', 'event'], producedPacketKinds: ['dossier'] } }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'echo', hostId: 'echo', publicLabel: 'Echo Memos', internalLabel: 'Echo Memos', status: 'preview', category: 'media', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'echo-default', capabilitySummary: 'Captures and organizes audio memo artifacts.', publicDescription: 'Capture and organize audio memos.', producedArtifactKinds: ['audio-memo'], consumedArtifactKinds: ['media'], graphContract: { producedObjectKinds: ['media'], consumedObjectKinds: ['media'] } }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'terminal', hostId: 'terminal', publicLabel: 'Legacy Terminal', internalLabel: 'Retired Terminal Compatibility Route', status: 'disabled', category: 'utility', enabledByDefault: false, publicReleaseAllowed: false, modelLaunchable: false, acceptsLaunchData: false, memoryPolicyId: 'no-memory', capabilitySummary: 'Compatibility route that redirects users to the Market Terminal.', publicDescription: 'Compatibility route.', knownLimitations: ['Retired; use Market Terminal.'] }),
  routedWindowFeature({ ...DEFAULT_INPUTS, id: 'add-entity', hostId: 'add-entity', publicLabel: 'Add Entity', internalLabel: 'Add Entity Utility', status: 'stable', category: 'utility', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'unified-memory-default', capabilitySummary: 'Creates or updates a canonical Unified Memory entity.', publicDescription: 'Add a structured entity to Unified Memory.', producedArtifactKinds: ['entity'], graphContract: { producedObjectKinds: ['entity'], producedPacketKinds: ['graph-edit'] } }),
  feature({ ...DEFAULT_INPUTS, id: 'settings', publicLabel: 'Settings', internalLabel: 'System Configuration', host: 'modal', hostBindings: [{ host: 'modal', hostId: 'settings' }], modalType: 'settings', status: 'stable', category: 'utility', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: false, acceptsLaunchData: false, memoryPolicyId: 'no-memory', capabilitySummary: 'Configures local product behavior and optional capability adapters.', publicDescription: 'Configure local product behavior and optional capabilities.' }),
  feature({ ...DEFAULT_INPUTS, id: 'reader', publicLabel: 'Article Reader', internalLabel: 'Secure Reader Protocol', host: 'modal', hostBindings: [{ host: 'modal', hostId: 'reader' }], modalType: 'reader', status: 'beta', category: 'intel', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: true, acceptsLaunchData: true, memoryPolicyId: 'reader-default', requiredCapabilityIds: ['safe-fetch'], capabilitySummary: 'Extracts and presents a selected source for focused review.', publicDescription: 'Read and analyze selected sources in a focused view.', producedArtifactKinds: ['source-extract'], consumedArtifactKinds: ['source-url'], graphContract: { producedObjectKinds: ['article', 'source'], consumedObjectKinds: ['source'], producedEvidenceKinds: ['reader-extract'] } }),
  feature({ ...DEFAULT_INPUTS, id: 'mail-reader', publicLabel: 'Gmail Reader', internalLabel: 'Authenticated Mail Reader', host: 'modal', hostBindings: [{ host: 'modal', hostId: 'gmail-reader' }], modalType: 'gmail-reader', status: 'experimental', category: 'connector', enabledByDefault: false, publicReleaseAllowed: false, modelLaunchable: false, acceptsLaunchData: true, memoryPolicyId: 'authenticated-mail-session', requiredCapabilityIds: ['mail', 'explicit-consent'], capabilitySummary: 'Reads explicitly selected authenticated mail in a restricted modal.', publicDescription: 'Review explicitly selected connected mail.', producedArtifactKinds: ['mail-analysis'], consumedArtifactKinds: ['email'], graphContract: { producedObjectKinds: ['email'], consumedObjectKinds: ['email'] } }),
  feature({ ...DEFAULT_INPUTS, id: 'automation', publicLabel: 'Automation', internalLabel: 'Automation Engine', host: 'background', hostBindings: [{ host: 'embedded', hostId: 'automation', parentFeatureId: 'tools' }, { host: 'background', hostId: 'automation-engine' }], status: 'beta', category: 'automation', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: false, acceptsLaunchData: true, memoryPolicyId: 'automation-default', requiredCapabilityIds: ['scheduler'], capabilitySummary: 'Runs persisted, bounded workspace automation workflows.', publicDescription: 'Create and monitor bounded workspace automations.', producedArtifactKinds: ['automation-run', 'notification'], consumedArtifactKinds: ['automation-definition'], graphContract: { producedObjectKinds: ['automation', 'task'], consumedObjectKinds: ['automation', 'event'], producedActionKinds: ['automation-run'], producedPacketKinds: ['automation'] } }),
  feature({ ...DEFAULT_INPUTS, id: 'unified-memory', publicLabel: 'Unified Memory', internalLabel: 'Unified and World Memory Services', host: 'service', hostBindings: [{ host: 'service', hostId: 'world-memory' }, { host: 'embedded', hostId: 'memory-controls', parentFeatureId: 'settings' }], status: 'beta', category: 'memory', enabledByDefault: true, publicReleaseAllowed: true, modelLaunchable: false, acceptsLaunchData: true, memoryPolicyId: 'unified-memory-default', capabilitySummary: 'Stores source-bound memory, graph, dataset, and retrieval records.', publicDescription: 'Connects approved evidence and workspace artifacts across features.', producedArtifactKinds: ['memory-source', 'memory-graph'], consumedArtifactKinds: ['intelligence-packet'], graphContract: { producedObjectKinds: ['source', 'entity', 'event', 'location'], consumedObjectKinds: ['source', 'entity', 'event', 'location'], consumedPacketKinds: ['intel-run', 'world-map', 'dossier', 'analytics-report'] } }),
  feature({ ...DEFAULT_INPUTS, id: 'secure-browser', publicLabel: 'Secure Browser', internalLabel: 'Browser Account Broker', host: 'service', hostBindings: [{ host: 'service', hostId: 'browser-account-broker' }, { host: 'embedded', hostId: 'secure-browser', parentFeatureId: 'intel-search' }], status: 'experimental', category: 'connector', enabledByDefault: false, publicReleaseAllowed: false, modelLaunchable: false, acceptsLaunchData: true, memoryPolicyId: 'browser-capture-sensitive', requiredCapabilityIds: ['browser-account', 'accepted-plan', 'explicit-consent'], capabilitySummary: 'Operator-only browser broker for explicitly authorized account tasks.', publicDescription: 'Experimental controlled browser access.', producedArtifactKinds: ['browser-capture'], consumedArtifactKinds: ['accepted-plan'], knownLimitations: ['Operator-only and disabled by default.'] }),
  feature({ ...DEFAULT_INPUTS, id: 'pipeline-builder', publicLabel: 'Pipeline Builder', internalLabel: 'Scene and Pipeline Builder Foundation', host: 'embedded', hostBindings: [{ host: 'embedded', hostId: 'pipeline-builder', parentFeatureId: 'tools' }], status: 'preview', category: 'automation', enabledByDefault: true, publicReleaseAllowed: false, modelLaunchable: false, acceptsLaunchData: true, memoryPolicyId: 'pipeline-default', capabilitySummary: 'Current scene-builder foundation for composing automation actions.', publicDescription: 'Compose structured workspace actions.', knownLimitations: ['Not yet a standalone governed pipeline runtime.'] }),
  feature({ ...DEFAULT_INPUTS, id: 'calendar', publicLabel: 'Calendar', internalLabel: 'Calendar Capability', host: 'embedded', hostBindings: [{ host: 'embedded', hostId: 'market-calendar', parentFeatureId: 'market-terminal' }], status: 'preview', category: 'connector', enabledByDefault: true, publicReleaseAllowed: false, modelLaunchable: false, acceptsLaunchData: false, memoryPolicyId: 'calendar-session-default', capabilitySummary: 'Market-calendar views exist; a standalone connected calendar does not.', publicDescription: 'Calendar capability preview.', knownLimitations: ['No standalone calendar application.'] }),
  feature({ ...DEFAULT_INPUTS, id: 'session-creator', publicLabel: 'Session Creator', internalLabel: 'Session Creator', host: 'planned', hostBindings: [{ host: 'planned', hostId: 'session-creator' }], status: 'planned', category: 'core', enabledByDefault: false, publicReleaseAllowed: false, modelLaunchable: false, acceptsLaunchData: true, memoryPolicyId: 'session-profile-default', capabilitySummary: 'Planned server-canonical profile and pack configuration surface.', publicDescription: 'Planned workspace profile configuration.' }),
  feature({ ...DEFAULT_INPUTS, id: 'ai-chat', publicLabel: 'AI Chat', internalLabel: 'Standalone AI Chat', host: 'planned', hostBindings: [{ host: 'planned', hostId: 'ai-chat' }], status: 'planned', category: 'intel', enabledByDefault: false, publicReleaseAllowed: false, modelLaunchable: false, acceptsLaunchData: true, memoryPolicyId: 'ai-chat-session-default', requiredCapabilityIds: ['reasoning'], capabilitySummary: 'Planned standalone chat surface with explicit model, tool, and memory controls.', publicDescription: 'Planned controlled AI chat workspace.' }),
  feature({ ...DEFAULT_INPUTS, id: 'media-studio', publicLabel: 'Media Studio', internalLabel: 'Media Studio', host: 'planned', hostBindings: [{ host: 'planned', hostId: 'media-studio' }], status: 'planned', category: 'media', enabledByDefault: false, publicReleaseAllowed: false, modelLaunchable: false, acceptsLaunchData: true, memoryPolicyId: 'generated-media-session', capabilitySummary: 'Planned synthetic-media workspace with provenance controls.', publicDescription: 'Planned synthetic-media creation workspace.' }),
]);

const featureById = new Map(FEATURE_MANIFEST.map((entry) => [entry.id, entry]));

export function getFeatureManifestEntry(id: string): FeatureManifestEntry | undefined {
  return featureById.get(id === 'dossier' ? 'report-studio' : id === 'biometric' ? 'lens' : id);
}

export function getFeatureByHostId(hostId: string, host?: FeatureHost): FeatureManifestEntry | undefined {
  return FEATURE_MANIFEST.find((entry) => entry.hostBindings.some((binding) => (
    binding.hostId === hostId && (!host || binding.host === host)
  )));
}

export const WINDOW_FEATURE_ENTRIES = FEATURE_MANIFEST.filter((entry) => entry.windowAppId);
export const MODAL_FEATURE_ENTRIES = FEATURE_MANIFEST.filter((entry) => entry.modalType);
export const ROUTED_FEATURE_ENTRIES = FEATURE_MANIFEST.filter((entry) => entry.routePath);
export const MODEL_LAUNCHABLE_FEATURE_ENTRIES = FEATURE_MANIFEST.filter((entry) => entry.modelLaunchable);

export interface FeatureManifestIssue {
  code: string;
  featureId?: string;
  detail: string;
}

export function validateFeatureManifestEntries(entries: readonly FeatureManifestEntry[]): FeatureManifestIssue[] {
  const issues: FeatureManifestIssue[] = [];
  const ids = new Set<string>();
  const routePaths = new Set<string>();
  const hostKeys = new Set<string>();
  const entryIds = new Set(entries.map((entry) => entry.id));
  const interactiveHosts = new Set<FeatureHost>(['route', 'window', 'modal']);

  const addIssue = (code: string, entry: FeatureManifestEntry, detail: string) => {
    issues.push({ code, featureId: entry.id, detail });
  };

  for (const entry of entries) {
    if (ids.has(entry.id)) issues.push({ code: 'duplicate_feature_id', featureId: entry.id, detail: entry.id });
    ids.add(entry.id);

    if (entry.routePath) {
      if (routePaths.has(entry.routePath)) issues.push({ code: 'duplicate_route', featureId: entry.id, detail: entry.routePath });
      routePaths.add(entry.routePath);
    }

    for (const binding of entry.hostBindings) {
      if (!binding.hostId.trim()) addIssue('empty_host_binding_id', entry, binding.host);

      const key = `${binding.host}:${binding.hostId}`;
      if (hostKeys.has(key)) issues.push({ code: 'duplicate_host_binding', featureId: entry.id, detail: key });
      hostKeys.add(key);

      if (binding.parentFeatureId) {
        if (binding.parentFeatureId === entry.id) addIssue('self_parent_feature', entry, binding.parentFeatureId);
        else if (!entryIds.has(binding.parentFeatureId)) addIssue('unknown_parent_feature', entry, binding.parentFeatureId);
      }

      if (binding.host === 'route' && !binding.routePath) {
        addIssue('route_binding_missing_path', entry, binding.hostId);
      }
      if (binding.host !== 'route' && binding.routePath) {
        addIssue('non_route_binding_has_path', entry, `${binding.host}:${binding.routePath}`);
      }
    }

    if (entry.status === 'planned' && (entry.enabledByDefault || entry.publicReleaseAllowed || entry.modelLaunchable)) {
      addIssue('planned_feature_exposed', entry, 'Planned features must remain unavailable.');
    }
    if (entry.status === 'disabled' && (entry.enabledByDefault || entry.publicReleaseAllowed || entry.modelLaunchable)) {
      addIssue('disabled_feature_exposed', entry, 'Disabled features must remain unavailable.');
    }
    if (entry.status === 'planned' && entry.host !== 'planned') {
      addIssue('planned_status_host_mismatch', entry, 'Planned features must use the planned host.');
    }
    if (entry.host === 'planned' && entry.status !== 'planned') {
      addIssue('planned_host_status_mismatch', entry, 'The planned host requires planned status.');
    }
    if (entry.host === 'planned' && entry.hostBindings.some((binding) => binding.host !== 'planned')) {
      addIssue('planned_host_has_runtime_binding', entry, 'Planned features cannot declare runtime host bindings.');
    }
    if (entry.host === 'modal' && (entry.windowAppId || entry.routePath)) {
      addIssue('modal_has_normal_host', entry, 'Modal-only features cannot declare route/window compatibility fields.');
    }
    if (entry.modelLaunchable && !entry.hostBindings.some((binding) => interactiveHosts.has(binding.host))) {
      addIssue('launchable_without_host', entry, 'Model-launchable features require an interactive host.');
    }
    if (!entry.hostBindings.length) {
      addIssue('missing_host_binding', entry, 'At least one host binding is required.');
      continue;
    }

    if (!entry.hostBindings.some((binding) => binding.host === entry.host)) {
      addIssue('primary_host_without_binding', entry, entry.host);
    }

    const routeBindings = entry.hostBindings.filter((binding) => binding.host === 'route');
    if (entry.host === 'route' && !entry.routePath) {
      addIssue('route_host_missing_path', entry, 'Route-hosted features require routePath.');
    }
    if (entry.routePath && !routeBindings.length) {
      addIssue('route_path_without_binding', entry, entry.routePath);
    }
    if (entry.routePath && routeBindings.length && !routeBindings.some((binding) => binding.routePath === entry.routePath)) {
      addIssue('route_binding_path_mismatch', entry, entry.routePath);
    }

    const windowBindings = entry.hostBindings.filter((binding) => binding.host === 'window');
    if (entry.host === 'window' && !entry.windowAppId) {
      addIssue('window_host_missing_app_id', entry, 'Window-hosted features require windowAppId.');
    }
    if (entry.windowAppId && !windowBindings.length) {
      addIssue('window_app_id_without_binding', entry, entry.windowAppId);
    }
    if (entry.windowAppId && windowBindings.length && !windowBindings.some((binding) => binding.hostId === entry.windowAppId)) {
      addIssue('window_binding_id_mismatch', entry, entry.windowAppId);
    }

    const modalBindings = entry.hostBindings.filter((binding) => binding.host === 'modal');
    if (entry.host === 'modal' && !entry.modalType) {
      addIssue('modal_host_missing_type', entry, 'Modal-hosted features require modalType.');
    }
    if (entry.modalType && !modalBindings.length) {
      addIssue('modal_type_without_binding', entry, entry.modalType);
    }
    if (entry.modalType && modalBindings.length && !modalBindings.some((binding) => binding.hostId === entry.modalType)) {
      addIssue('modal_binding_id_mismatch', entry, entry.modalType);
    }
  }

  return issues;
}
