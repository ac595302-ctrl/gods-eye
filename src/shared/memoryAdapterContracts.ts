/**
 * The one Unified Memory adapter contract per feature (owner, 20 Nov 2026).
 *
 * Each feature declares what it contributes to Memory and what it receives from it.
 * The operator may switch either direction off for a feature; configuration can only
 * narrow. Grants, sensitivity floors and canonical identity still apply to everything
 * that does flow. This module is shared by the browser and the server and has no I/O.
 */

import { memoryOriginLabel } from './memoryOriginLabel';

export const MEMORY_ADAPTER_CONFIG_VERSION = 1 as const;

export interface MemoryAdapterFeature {
  /** Stable adapter id (Feature Manifest id where one exists). */
  readonly id: string;
  readonly label: string;
  /** What this feature saves into Memory, in the operator's words. */
  readonly contributes: string;
  /** What this feature reads back from Memory, in the operator's words. */
  readonly receives: string;
  /** Client store keys (addAppData features) and server source apps that write for this feature. */
  readonly sources: readonly string[];
  /** The Library itself, and Neural Map (its map is a view of Memory): reading cannot be switched off without hiding
   * Memory entirely. */
  readonly alwaysReads?: boolean;
  /** Writes come only from a server-side canonical owner (for example News), never the client adapter. */
  readonly serverOwned?: boolean;
  /** What it saves is kept to models on this Mac unless the operator says that research models may read it (F-066). */
  readonly localByDefault?: boolean;
}

export const MEMORY_ADAPTER_FEATURES: readonly MemoryAdapterFeature[] = Object.freeze([
  { id: 'global-feed', label: 'Global Feed & Reader', contributes: 'Articles you open, Reader analysis, extracted people, places and events, and your saved-articles list', receives: 'Related records and earlier analysis for the article you are reading, and your saved articles', sources: ['articles', 'reader-intel', 'global-feed', 'secure-reader', 'news', 'notifications', 'feed-saved-articles'] },
  { id: 'market-terminal', label: 'Stock Desk', contributes: 'The assets you follow with their saved figures, valuations and strategy results', receives: 'News, notes and analysis linked to the asset you are viewing', sources: ['alco', 'alco-asset-packets', 'alco-terminal-packets', 'stock-valuations', 'stock-desk', 'alco-v4-agent-memory'], localByDefault: true },
  { id: 'world-map', label: 'World Map', contributes: 'Layers, places and views you save', receives: 'Records with a known place near your selection', sources: ['world-map', 'world-computed-layers', 'osint-mapping-layer', 'world-map-views'], localByDefault: true },
  { id: 'neural-map', label: 'Neural Map', contributes: 'Saved constructs, scenes, map tabs and reviewed graph edits', receives: 'The records and links that the map draws', sources: ['neural-map', 'node-scenes', 'neural-map-timelapses', 'neural-map-tabs'], localByDefault: true, alwaysReads: true },
  { id: 'intel-search', label: 'Intel Search & Ask AI', contributes: 'Research answers with their cited sources', receives: 'Relevant records for each question, on demand', sources: ['research', 'intel-search', 'dossier', 'dossier-inbox'] },
  { id: 'analytics', label: 'Analytics', contributes: 'Datasets, live data, calculations and charts, each with its source', receives: 'Records you choose as inputs', sources: ['analytics', 'live-datasets'], localByDefault: true },
  { id: 'files', label: 'Unified Files', contributes: 'Saved files, uploads and their originals', receives: 'Every record in Memory: this is the Library', sources: ['files', 'unified-memory', 'world-memory-ssd'], localByDefault: true, alwaysReads: true },
  { id: 'notepad', label: 'Notepad', contributes: 'Notes you save to Memory', receives: 'Records related to the note you are writing', sources: ['notepad-notes', 'notepad'], localByDefault: true },
  { id: 'automation', label: 'Automations', contributes: 'Automation outputs and market watches', receives: 'Inputs the automation is set to read', sources: ['automation-artifacts'], localByDefault: true },
  { id: 'timeline', label: 'Timeline', contributes: 'Events you add', receives: 'Dated events for the period you view', sources: ['timeline'], localByDefault: true },
  { id: 'database', label: 'Entity Catalog', contributes: 'Entities you add or edit', receives: 'People, organizations and places', sources: ['database'] },
  { id: 'flash-wire', label: 'External Apps', contributes: 'Mail and posts you save; they stay private', receives: 'Related records for the selected item', sources: ['flash-wire', 'connector-evidence', 'gmail-secure-reader'] },
  { id: 'echo', label: 'Echo Memos', contributes: 'Recordings and transcripts you save', receives: 'People and topics mentioned in the transcript', sources: ['echo', 'echo-memos'], localByDefault: true },
  { id: 'report-studio', label: 'Report Studio', contributes: 'Reports with their cited records', receives: 'Records you cite in a report', sources: ['report-studio', 'reports'], localByDefault: true },
  { id: 'alerts', label: 'Alerts', contributes: 'Alerts at Digest or Interrupt, with their reasons, reports, deliveries and your decisions', receives: 'The articles behind each alert', sources: ['alerts'], serverOwned: true },
  { id: 'predictions', label: 'Predictions', contributes: 'Predictions, their sources and how they ended', receives: 'Records about the question you are asking', sources: ['predictions'] },
  { id: 'tactical-tools', label: 'Tactical Tools', contributes: 'Public-record findings and briefs you save', receives: 'Saved records you choose as inputs', sources: ['tools'], localByDefault: true },
  { id: 'lens', label: 'Lens', contributes: 'Pictures you save with the match you chose, its source and place', receives: 'Records and pictures that look like the one you are viewing', sources: ['lens-findings', 'lens', 'biometric'], localByDefault: true },
]);

export interface MemoryAdapterFeatureSetting {
  readonly contribute: boolean;
  readonly receive: boolean;
  /** Research models may read what the feature saves from now on. Absent or false: only models on this Mac. */
  readonly research?: boolean;
  /** Declared parts (sources) of this feature that do not save while the feature itself saves (F-175). The operator
   * narrows the contract; a part cannot be switched on while the whole feature is off. */
  readonly pausedSources?: readonly string[];
}
export interface MemoryAdapterConfig {
  readonly version: typeof MEMORY_ADAPTER_CONFIG_VERSION;
  readonly features: Readonly<Record<string, MemoryAdapterFeatureSetting>>;
  readonly updatedAt?: string;
}

const FEATURE_BY_ID = new Map(MEMORY_ADAPTER_FEATURES.map((feature) => [feature.id, feature]));
const FEATURE_BY_SOURCE = new Map(MEMORY_ADAPTER_FEATURES.flatMap((feature) => feature.sources.map((source) => [source, feature] as const)));

export function memoryAdapterFeature(id: string): MemoryAdapterFeature | undefined {
  return FEATURE_BY_ID.get(id);
}

/** The declared source key a store key or source app belongs to: the exact key, else the longest declared prefix
 * ("alco-asset-packets-1" belongs to "alco-asset-packets", not "alco"). */
export function memoryAdapterSourceKey(source: string): string | undefined {
  if (FEATURE_BY_SOURCE.has(source)) return source;
  let best: string | undefined;
  for (const key of FEATURE_BY_SOURCE.keys()) if (source.startsWith(`${key}-`) && (!best || key.length > best.length)) best = key;
  return best;
}

/** The adapter feature that owns a client store key or server source app (unknown → undefined). */
export function memoryAdapterFeatureForSource(source: string): MemoryAdapterFeature | undefined {
  if (FEATURE_BY_SOURCE.has(source)) return FEATURE_BY_SOURCE.get(source);
  // Per-workspace and per-run store keys keep a known prefix (for example "dossier-inbox-<id>").
  for (const [key, feature] of FEATURE_BY_SOURCE) if (source.startsWith(`${key}-`)) return feature;
  return undefined;
}

export function defaultMemoryAdapterConfig(): MemoryAdapterConfig {
  return { version: MEMORY_ADAPTER_CONFIG_VERSION, features: Object.fromEntries(MEMORY_ADAPTER_FEATURES.map((feature) => [feature.id, { contribute: true, receive: true }])) };
}

/** Validate untrusted configuration. Unknown features are dropped, missing ones stay on,
 * and a feature that always reads (the Library) cannot have reading switched off. */
export function normalizeMemoryAdapterConfig(value: unknown): MemoryAdapterConfig {
  const base = defaultMemoryAdapterConfig();
  const input = value && typeof value === 'object' ? (value as { features?: unknown; updatedAt?: unknown }) : {};
  const features = input.features && typeof input.features === 'object' ? (input.features as Record<string, unknown>) : {};
  const out: Record<string, MemoryAdapterFeatureSetting> = {};
  for (const feature of MEMORY_ADAPTER_FEATURES) {
    const raw = features[feature.id] && typeof features[feature.id] === 'object' ? (features[feature.id] as Record<string, unknown>) : {};
    out[feature.id] = {
      contribute: typeof raw.contribute === 'boolean' ? raw.contribute : base.features[feature.id].contribute,
      receive: feature.alwaysReads ? true : typeof raw.receive === 'boolean' ? raw.receive : base.features[feature.id].receive,
      ...(feature.localByDefault && raw.research === true ? { research: true } : {}),
      ...pausedPartsOf(feature, raw.pausedSources),
    };
  }
  return { version: MEMORY_ADAPTER_CONFIG_VERSION, features: out, ...(typeof input.updatedAt === 'string' ? { updatedAt: input.updatedAt } : {}) };
}

/** Only declared parts of the feature, once each, in declared order; a feature with one part has no part switches. */
function pausedPartsOf(feature: MemoryAdapterFeature, value: unknown): { pausedSources?: readonly string[] } {
  if (!Array.isArray(value) || feature.sources.length < 2) return {};
  const paused = feature.sources.filter((source) => value.includes(source));
  return paused.length ? { pausedSources: paused } : {};
}

export type MemoryAdapterDecision = { allowed: true } | { allowed: false; reason: string; featureId: string };

/** Whether a write from this store key / source app may reach Memory under the configuration. */
export function memoryContributionDecision(config: MemoryAdapterConfig | null | undefined, source: string): MemoryAdapterDecision {
  const feature = memoryAdapterFeatureForSource(source);
  if (!config || !feature) return { allowed: true };
  if (config.features[feature.id]?.contribute === false) {
    return { allowed: false, featureId: feature.id, reason: `Saving to Memory is off for ${feature.label}. Turn it on in Settings › Memory.` };
  }
  const part = memoryAdapterSourceKey(source);
  if (part && config.features[feature.id]?.pausedSources?.includes(part)) {
    return { allowed: false, featureId: feature.id, reason: memoryPartPausedReason(feature, part) };
  }
  return { allowed: true };
}

export function memoryPartPausedReason(feature: MemoryAdapterFeature, part: string) {
  return `Saving to Memory is off for ${memoryOriginLabel(part)} in ${feature.label}. Turn it on in Settings › Memory.`;
}

/** Whether a feature may read Memory back under the configuration. */
export function memoryReceiveDecision(config: MemoryAdapterConfig | null | undefined, featureId: string): MemoryAdapterDecision {
  const feature = memoryAdapterFeature(featureId);
  if (!feature) return { allowed: false, featureId, reason: 'Unknown Memory feature.' };
  if (feature.alwaysReads || !config) return { allowed: true };
  if (config.features[feature.id]?.receive === false) {
    return { allowed: false, featureId: feature.id, reason: `Reading from Memory is off for ${feature.label}. Turn it on in Settings › Memory.` };
  }
  return { allowed: true };
}

/** Group per-source record counts into per-feature totals; unmapped sources are reported apart. */
export function memoryAdapterCounts(counts: Readonly<Record<string, number>>) {
  const byFeature: Record<string, number> = Object.fromEntries(MEMORY_ADAPTER_FEATURES.map((feature) => [feature.id, 0]));
  const unmapped: Record<string, number> = {};
  for (const [source, count] of Object.entries(counts)) {
    const feature = memoryAdapterFeatureForSource(source);
    if (feature) byFeature[feature.id] += count;
    else unmapped[source] = count;
  }
  return { byFeature, unmapped };
}
