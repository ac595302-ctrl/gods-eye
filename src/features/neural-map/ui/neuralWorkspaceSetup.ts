import { z } from 'zod';
import { normalizeMemoryGraphSelections } from '../../../shared/memoryGraphSelection';
import { normalizeMemoryProvenance } from '../../../shared/memoryProvenance';
import { MAX_NEURAL_IMPORT_TEXT_BYTES } from './neuralFileImport';
import { NEURAL_SCOPE_TAB_COPY, type NeuralScope } from './neuralScopeCopy';
import type { NeuralViewState } from './neuralViewState';

// A setup replays a scoped read. A graph page, stream cursor, permission
// receipt, automatic record label or raw source is never a view preference.
const id = z.string().min(1).max(256).refine(value => value.trim() === value);
const sources = z.array(id).max(800);
const vector = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() });
const pose = z.object({ position: vector, target: vector });
const presentation = z.object({
  camera: pose.optional(), overviewCamera: pose.optional(), nodeLimit: z.number().int().min(1).max(100000).optional(),
  visibility: z.enum(['connected', 'high-signal', 'entities-events', 'evidence', 'all']).optional(),
  visualAffinities: z.boolean().optional(), selectedNodeId: id.nullish(), focusedClusterId: id.nullish(),
  storyLayoutVersion: z.literal(1).optional(), storyDistance: z.number().positive().finite().optional(),
});
const settings = z.object({
  name: z.string().trim().min(1).max(160), autoEntityName: z.boolean().optional(),
  scope: z.enum(['entity','logistics','causality','appdata']).default('entity'),
  tabs: z.record(z.string(), z.string()).optional(), searchQuery: z.string().max(300).default(''),
  loadedGraphQuery: z.string().max(300).optional(), isIsolated: z.boolean().default(false),
  cleared: z.boolean().optional(), sourceIds: sources.default([]), rootObjectIds: z.array(id).max(64).optional(),
  includeNeighbours: z.boolean().optional(), excludedRecordIds: z.array(id).max(100000).optional(),
  provenance: z.unknown().optional(),
  selections: z.array(z.object({ objectId: id.optional(), query: z.string().optional() })).max(8).optional(),
});

function workspaceSettings(raw: unknown) {
  const data = settings.safeParse(raw);
  if (!data.success) throw Error('Check the map name, searches and filter limits before restoring this setup.');
  const { autoEntityName, provenance, selections, ...rest } = data.data;
  const tabs = {} as Record<NeuralScope, string>;
  for (const scope of Object.keys(NEURAL_SCOPE_TAB_COPY) as NeuralScope[]) {
    const allowed = NEURAL_SCOPE_TAB_COPY[scope];
    tabs[scope] = allowed.find(tab => tab.id === rest.tabs?.[scope])?.id ?? allowed[0].id;
  }
  return { ...rest, name: autoEntityName ? 'Record map' : rest.name, tabs,
    provenance: normalizeMemoryProvenance(provenance),
    selections: selections?.length ? normalizeMemoryGraphSelections(selections) : undefined };
}

export function exportNeuralSetup(input: {
  workspace: unknown; view: Partial<NeuralViewState>;
  visible: readonly { id: string }[]; nodes: readonly { id: string; nodeKey: string }[];
}) {
  const workspace = workspaceSettings(input.workspace);
  const view = presentation.parse(input.view);
  // Never serialize a large graph or issue an unreadable backup. The small
  // ID inventory is informational only and cannot widen a restored query.
  const budget = MAX_NEURAL_IMPORT_TEXT_BYTES;
  const json = (nodes: {id: string}[] | null) => JSON.stringify({
    kind: 'neural-map-workspace', version: 2, exportedAt: new Date().toISOString(), workspace, view,
    graph: { referencesIncluded: nodes !== null, nodes: nodes ?? [], visibleCount: input.visible.length },
  });
  if (input.visible.length <= 12000 && input.nodes.length <= 12000) {
    const keys = new Set(input.visible.map(node => String(node.id)));
    const rows = input.nodes.filter(node => keys.has(node.nodeKey));
    if (rows.every(node => typeof node.id === 'string' && /^[A-Za-z0-9_.:-]{1,180}$/.test(node.id))) {
      const text = json(rows.map(node => ({ id: node.id })));
      if (new TextEncoder().encode(text).length <= budget) return { text, inventory: true };
    }
  }
  const text = json(null);
  if (new TextEncoder().encode(text).length > budget) throw Error('The map settings exceed the 2 MB import limit. Reduce exclusions before saving.');
  return { text, inventory: false };
}

export function readNeuralSetup(raw: unknown) {
  const data = z.object({ kind: z.literal('neural-map-workspace'), version: z.union([z.literal(1), z.literal(2)]),
    workspace: z.unknown(), view: z.unknown().optional(), graph: z.unknown().optional() }).safeParse(raw);
  if (!data.success) throw Error('Choose a supported Neural Map setup.');
  const { workspace, version, graph, view } = data.data;
  const saved = workspaceSettings(workspace);
  if (version === 1) {
    // Legacy files also used source references from the embedded rows.
    // Treat these solely as a narrowing constraint. Never stage graph bodies.
    const old = z.object({ nodes: z.array(z.object({ sourceId: id.nullish() })).optional() }).safeParse(graph ?? {});
    if (!old.success) throw Error('Invalid legacy map sources.');
    if (!saved.sourceIds.length) saved.sourceIds = [...new Set(old.data.nodes?.flatMap(node => node.sourceId ? [node.sourceId] : []))];
    if (saved.sourceIds.length > 800) throw Error('This legacy map has over 800 sources. Narrow it before importing.');
  }
  return { workspace: { ...saved, isIsolated: saved.isIsolated || saved.sourceIds.length > 0,
    selections: saved.selections?.map((item, index) => ({ ...item,
      key: item.objectId ? 'record:' + item.objectId : 'filter:' + item.query,
      label: item.query || 'Record ' + (index + 1) })) }, view: presentation.parse(version === 2 ? view ?? {} : {}) };
}

export function retainedBundleSources(rows: unknown[]) {
  const parsed = z.array(z.object({ id })).min(1).max(800).safeParse(rows);
  if (!parsed.success) throw Error('Choose a Memory bundle with 1–800 source IDs.');
  return [...new Set(parsed.data.map(row => row.id))];
}
