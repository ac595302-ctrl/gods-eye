import type { WorldMemoryObjectKind } from '../../../types/worldMemory';

export type WorldMemoryEpistemicStatus =
  | 'observed'
  | 'asserted'
  | 'corroborated'
  | 'disputed'
  | 'inferred'
  | 'predicted'
  | 'provisional'
  | 'rejected'
  | 'superseded';

export type WorldMemoryRelationLens =
  | 'entity'
  | 'logistics:flows'
  | 'logistics:constraints'
  | 'logistics:routes'
  | 'causality:drivers'
  | 'causality:effects'
  | 'causality:confidence';

export type WorldMemoryRelationDefinition = {
  relationType: string;
  direction: 'directed' | 'symmetric';
  cardinality: 'one_to_one' | 'one_to_many' | 'many_to_one' | 'many_to_many';
  inverse?: string;
  endpointKinds?: {
    source?: WorldMemoryObjectKind[];
    target?: WorldMemoryObjectKind[];
  };
  evidenceRequired: boolean;
  temporal: 'none' | 'point' | 'interval';
  epistemicClass: 'structural' | 'observation' | 'assertion' | 'causal_assertion' | 'hypothesis';
  defaultEpistemicStatus: WorldMemoryEpistemicStatus;
  lenses: WorldMemoryRelationLens[];
  factualByDefault: boolean;
};

const definition = (
  relationType: string,
  input: Omit<WorldMemoryRelationDefinition, 'relationType' | 'cardinality'> & Pick<Partial<WorldMemoryRelationDefinition>, 'cardinality'>,
): WorldMemoryRelationDefinition => ({ relationType, cardinality: input.cardinality || 'many_to_many', ...input });

const DIRECT_STRUCTURAL = {
  direction: 'directed' as const,
  evidenceRequired: false,
  temporal: 'none' as const,
  epistemicClass: 'structural' as const,
  defaultEpistemicStatus: 'observed' as const,
  lenses: ['entity'] as WorldMemoryRelationLens[],
  factualByDefault: true,
};

const DIRECT_ASSERTION = {
  direction: 'directed' as const,
  evidenceRequired: true,
  temporal: 'interval' as const,
  epistemicClass: 'assertion' as const,
  defaultEpistemicStatus: 'asserted' as const,
  lenses: ['entity'] as WorldMemoryRelationLens[],
  factualByDefault: true,
};

const CAUSAL_ASSERTION = {
  direction: 'directed' as const,
  evidenceRequired: true,
  temporal: 'interval' as const,
  epistemicClass: 'causal_assertion' as const,
  defaultEpistemicStatus: 'asserted' as const,
  factualByDefault: true,
};

export const WORLD_MEMORY_RELATION_ONTOLOGY: Record<string, WorldMemoryRelationDefinition> = {
  contains: definition('contains', { ...DIRECT_STRUCTURAL }),
  mentions: definition('mentions', { ...DIRECT_STRUCTURAL, epistemicClass: 'observation', defaultEpistemicStatus: 'observed' }),
  tagged_with: definition('tagged_with', { ...DIRECT_STRUCTURAL }),
  from_app: definition('from_app', { ...DIRECT_STRUCTURAL }),
  in_scope: definition('in_scope', { ...DIRECT_STRUCTURAL }),
  in_project: definition('in_project', { ...DIRECT_STRUCTURAL }),
  supports_strategy: definition('supports_strategy', { ...DIRECT_ASSERTION }),
  uses_framework: definition('uses_framework', { ...DIRECT_STRUCTURAL }),
  in_dataset: definition('in_dataset', { ...DIRECT_STRUCTURAL }),
  describes_event: definition('describes_event', { ...DIRECT_STRUCTURAL }),
  // A dataset revision's published figure for the record it describes (World Map datasets, 27 Nov 2026). The value,
  // unit and period travel on the relation; the record keeps its own identity (hierarchy contract section 6).
  describes: definition('describes', { ...DIRECT_STRUCTURAL, epistemicClass: 'observation', defaultEpistemicStatus: 'observed', endpointKinds: { source: ['dataset'] } }),
  // A news place topic -> the registry place it names (owner, 28 Nov 2026: sub-entities form their own connections).
  // An identity link between two records, by stable identifier from a reviewed table (src/shared/placeConceptRegistry.ts);
  // never a merge, an alias or a name match.
  refers_to: definition('refers_to', { ...DIRECT_STRUCTURAL, epistemicClass: 'observation', defaultEpistemicStatus: 'observed', endpointKinds: { target: ['location'] } }),
  reports_on: definition('reports_on', { ...DIRECT_STRUCTURAL, evidenceRequired: true, endpointKinds: { target: ['event'] } }),
  shares_entity: definition('shares_entity', { ...DIRECT_ASSERTION, direction: 'symmetric' }),
  shares_location: definition('shares_location', { ...DIRECT_ASSERTION, direction: 'symmetric' }),
  issued_by: definition('issued_by', { ...DIRECT_ASSERTION, endpointKinds: {source:['entity'],target:['entity']} }),
  linked_to: definition('linked_to', { ...DIRECT_ASSERTION }),
  has_pin: definition('has_pin', { ...DIRECT_STRUCTURAL }),
  cites: definition('cites', { ...DIRECT_STRUCTURAL, evidenceRequired: true, endpointKinds: { source: ['event', 'claim', 'evidence'], target: ['evidence'] } }),
  derived_from: definition('derived_from', { ...DIRECT_STRUCTURAL, evidenceRequired: true }),
  supported_by: definition('supported_by', {
    ...DIRECT_ASSERTION,
    inverse: 'supports',
    endpointKinds: { source: ['claim', 'hypothesis', 'event'], target: ['evidence', 'claim', 'event'] },
    lenses: ['entity', 'causality:confidence'],
  }),
  supports: definition('supports', {
    ...DIRECT_ASSERTION,
    inverse: 'supported_by',
    endpointKinds: { source: ['evidence', 'claim', 'event'], target: ['entity', 'event', 'location', 'identifier', 'claim', 'hypothesis'] },
    lenses: ['entity', 'causality:confidence'],
  }),
  contradicts: definition('contradicts', {
    ...DIRECT_ASSERTION,
    direction: 'symmetric',
    endpointKinds: { source: ['claim', 'hypothesis', 'event'], target: ['claim', 'hypothesis', 'event'] },
    lenses: ['entity', 'causality:confidence'],
  }),
  located_at: definition('located_at', { ...DIRECT_ASSERTION, endpointKinds: { target: ['location'] }, lenses: ['entity', 'logistics:routes'] }),
  has_identifier: definition('has_identifier', { ...DIRECT_STRUCTURAL, endpointKinds: { target: ['identifier'] } }),
  same_event_as: definition('same_event_as', { ...DIRECT_ASSERTION, direction: 'symmetric', endpointKinds: { source: ['event'], target: ['event'] } }),
  part_of_run: definition('part_of_run', { ...DIRECT_STRUCTURAL }),
  produced_by: definition('produced_by', { ...DIRECT_STRUCTURAL }),
  assigned_to: definition('assigned_to', { ...DIRECT_ASSERTION }),
  participates_in: definition('participates_in', { ...DIRECT_ASSERTION }),
  acts_on: definition('acts_on', { ...DIRECT_ASSERTION }),
  precedes: definition('precedes', { ...DIRECT_ASSERTION, temporal: 'point' }),

  // Hierarchy (docs/UNIFIED_MEMORY_HIERARCHY_2026-11-27.md): child -> parent. A row is a hierarchy edge only when
  // it carries a registered hierarchy_scheme; the scheme sets the parent rule, family and roll-up eligibility
  // (src/shared/memoryHierarchy.ts). Endpoint kinds are checked per scheme by the hierarchy writer.
  part_of: definition('part_of', { ...DIRECT_ASSERTION, cardinality: 'many_to_one' }),
  located_within: definition('located_within', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:routes'] }),
  member_of: definition('member_of', { ...DIRECT_ASSERTION }),
  subsidiary_of: definition('subsidiary_of', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:flows'] }),
  classified_under: definition('classified_under', { ...DIRECT_ASSERTION, cardinality: 'many_to_one' }),

  moves_from: definition('moves_from', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:flows', 'logistics:routes'] }),
  moves_to: definition('moves_to', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:flows', 'logistics:routes'] }),
  supplies: definition('supplies', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:flows'] }),
  depends_on: definition('depends_on', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:flows', 'logistics:constraints'] }),
  operates: definition('operates', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:flows'] }),
  owns: definition('owns', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:flows'] }),
  controls: definition('controls', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:flows'] }),
  stored_at: definition('stored_at', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:routes'] }),
  transited: definition('transited', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:flows', 'logistics:routes'] }),
  scheduled_for: definition('scheduled_for', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:routes'] }),
  delayed_by: definition('delayed_by', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:constraints'] }),
  disrupted_by: definition('disrupted_by', { ...DIRECT_ASSERTION, lenses: ['entity', 'logistics:constraints'] }),
  nearby: definition('nearby', { ...DIRECT_ASSERTION, direction: 'symmetric', lenses: ['entity', 'logistics:routes'] }),
  // Infrastructure and physical geography from World Map datasets (owner, 28 Nov 2026): a submarine cable and a station
  // the publisher lists it landing at; two tectonic plates that meet along a boundary. Observations of the source's
  // listing, not inferred links.
  lands_at: definition('lands_at', { ...DIRECT_STRUCTURAL, epistemicClass: 'observation', defaultEpistemicStatus: 'observed', endpointKinds: { source: ['entity'], target: ['location'] }, lenses: ['entity', 'logistics:routes'] }),
  borders: definition('borders', { ...DIRECT_STRUCTURAL, direction: 'symmetric', epistemicClass: 'observation', defaultEpistemicStatus: 'observed', endpointKinds: { source: ['location'], target: ['location'] } }),

  causes: definition('causes', { ...CAUSAL_ASSERTION, inverse: 'caused_by', endpointKinds: { source: ['event'], target: ['event'] }, lenses: ['entity', 'causality:effects'] }),
  caused_by: definition('caused_by', { ...CAUSAL_ASSERTION, inverse: 'causes', endpointKinds: { source: ['event'], target: ['event'] }, lenses: ['entity', 'causality:drivers'] }),
  contributes_to: definition('contributes_to', { ...CAUSAL_ASSERTION, endpointKinds: { source: ['event'], target: ['event'] }, lenses: ['entity', 'causality:drivers', 'causality:effects'] }),
  results_in: definition('results_in', { ...CAUSAL_ASSERTION, endpointKinds: { source: ['event'], target: ['event'] }, lenses: ['entity', 'causality:effects'] }),
  enables: definition('enables', { ...CAUSAL_ASSERTION, endpointKinds: { source: ['event'], target: ['event'] }, lenses: ['entity', 'causality:drivers', 'causality:effects'] }),
  prevents: definition('prevents', { ...CAUSAL_ASSERTION, endpointKinds: { source: ['event'], target: ['event'] }, lenses: ['entity', 'causality:drivers', 'causality:effects'] }),
  mitigates: definition('mitigates', { ...CAUSAL_ASSERTION, endpointKinds: { source: ['event'], target: ['event'] }, lenses: ['entity', 'causality:drivers', 'causality:effects'] }),

  co_occurs_with: definition('co_occurs_with', {
    direction: 'symmetric',
    evidenceRequired: true,
    temporal: 'none',
    epistemicClass: 'hypothesis',
    defaultEpistemicStatus: 'inferred',
    lenses: [],
    factualByDefault: false,
  }),
  visual_affinity: definition('visual_affinity', {
    direction: 'symmetric',
    evidenceRequired: false,
    temporal: 'none',
    epistemicClass: 'hypothesis',
    defaultEpistemicStatus: 'inferred',
    lenses: [],
    factualByDefault: false,
  }),
};

const RELATION_ALIASES: Record<string, string> = {
  cause: 'causes',
  caused: 'causes',
  caused_by: 'caused_by',
  contributes: 'contributes_to',
  contributed_to: 'contributes_to',
  leads_to: 'results_in',
  led_to: 'results_in',
  results_in: 'results_in',
  resulted_in: 'results_in',
  supply: 'supplies',
  supplied: 'supplies',
  depends: 'depends_on',
  dependent_on: 'depends_on',
  located: 'located_at',
  located_in: 'located_at',
  reported_by: 'cites',
  co_occurs: 'co_occurs_with',
};

export function normalizeWorldMemoryRelationType(value: unknown) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return RELATION_ALIASES[normalized] || normalized;
}

export function getWorldMemoryRelationDefinition(value: unknown) {
  return WORLD_MEMORY_RELATION_ONTOLOGY[normalizeWorldMemoryRelationType(value)] || null;
}

export function worldMemoryRelationMatchesLens(value: unknown, scope: string, tabId: string) {
  const definition = getWorldMemoryRelationDefinition(value);
  if (!definition || !definition.factualByDefault) return false;
  if (scope === 'entity' || scope === 'appdata') return true;
  return definition.lenses.includes(`${scope}:${tabId}` as WorldMemoryRelationLens);
}

export function validateWorldMemoryRelationEndpoints(
  value: unknown,
  sourceKind: WorldMemoryObjectKind,
  targetKind: WorldMemoryObjectKind,
) {
  const definition = getWorldMemoryRelationDefinition(value);
  if (!definition) return { valid: false, reason: 'unknown_relation_type' as const };
  if (definition.endpointKinds?.source && !definition.endpointKinds.source.includes(sourceKind)) {
    return { valid: false, reason: 'invalid_source_kind' as const };
  }
  if (definition.endpointKinds?.target && !definition.endpointKinds.target.includes(targetKind)) {
    return { valid: false, reason: 'invalid_target_kind' as const };
  }
  return { valid: true, reason: null };
}
