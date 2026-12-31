import type { DataFlowPortReference } from './dataFlow';
import type {
  DataCompatibilityIssue,
  DataPlaneJsonValue,
  DataQuarantineReason,
  DataRetention,
  DataSchemaRef,
  DataSensitivity,
  DataPlaneProvenance,
  FeatureDataPort,
  FeaturePortCompatibility,
} from './featureData';
import {
  assessFeaturePortCompatibility,
  dataPlaneDigest,
  immutableDataPlaneValue,
} from './featureData';

export type DataPacketRecipeStatus = 'draft' | 'published' | 'retired';

export interface DataPacketSourceSelector {
  readonly id: string;
  readonly sourceIndex: number;
  readonly path: string;
  readonly operator: 'equals' | 'not_equals' | 'contains' | 'in' | 'exists';
  readonly value?: DataPlaneJsonValue;
  readonly caseSensitive?: boolean;
}

export interface DataPacketFieldMapping {
  readonly id: string;
  readonly sourcePath: string;
  readonly destinationPath: string;
  readonly required: boolean;
  readonly defaultValue?: DataPlaneJsonValue;
}

export interface DataPacketTransformReference {
  readonly id: string;
  readonly version: number;
  readonly fieldMappingIds: readonly string[];
  /** Only these deterministic operations may execute in the host-owned packet runtime. */
  readonly operation?: 'select' | 'rename' | 'normalize_text' | 'coerce' | 'derive' | 'redact' | 'deduplicate';
  readonly config?: Readonly<Record<string, DataPlaneJsonValue>>;
}

export interface DataPacketJoinDefinition {
  readonly id: string;
  readonly sourceIndex: number;
  readonly targetIndex: number;
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly kind: 'inner' | 'left';
  readonly maxMatches: number;
}

export interface DataPacketAliasMapping {
  readonly canonical: string;
  readonly aliases: readonly string[];
}

export interface DataPacketOntologyMapping {
  readonly sourceType: string;
  readonly canonicalType: string;
  readonly confidence: number;
}

export interface DataPacketProvenanceRequirements {
  readonly minimumRecords: number;
  readonly allowedMethods: readonly DataPlaneProvenance['method'][];
  readonly requireEvidenceReferences: boolean;
  readonly requireSourceRecordIds: boolean;
  readonly minimumConfidence: number;
}

export interface DataPacketFreshnessPolicy {
  readonly maxSourceAgeMs: number;
  readonly packetTtlMs: number;
}

export interface DataPacketRecipe {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly status: DataPacketRecipeStatus;
  readonly sources: readonly DataFlowPortReference[];
  readonly sourceSelectors: readonly DataPacketSourceSelector[];
  readonly destinations: readonly DataFlowPortReference[];
  readonly fieldMappings: readonly DataPacketFieldMapping[];
  readonly transforms: readonly DataPacketTransformReference[];
  readonly joins: readonly DataPacketJoinDefinition[];
  readonly aliases: readonly DataPacketAliasMapping[];
  readonly ontology: readonly DataPacketOntologyMapping[];
  readonly filter?: { readonly id: string; readonly version: number };
  readonly outputSchema: DataSchemaRef;
  readonly provenanceRequirements: DataPacketProvenanceRequirements;
  readonly sensitivity: DataSensitivity;
  readonly retention: DataRetention;
  readonly freshness: DataPacketFreshnessPolicy;
  readonly allowedDestinationFeatureIds: readonly string[];
  readonly requiredPermissionScopes: readonly string[];
  /** Governed packet ingress never silently drops policy failures. */
  readonly onPolicyFailure: 'quarantine';
  readonly contentHash: string;
}

export interface DataPacketRecipeInput extends Omit<DataPacketRecipe, 'contentHash' | 'sourceSelectors' | 'outputSchema' | 'provenanceRequirements' | 'sensitivity' | 'retention' | 'freshness' | 'allowedDestinationFeatureIds'> {
  readonly contentHash?: string;
  readonly sourceSelectors?: readonly DataPacketSourceSelector[];
  readonly outputSchema?: DataSchemaRef;
  readonly provenanceRequirements?: DataPacketProvenanceRequirements;
  readonly sensitivity?: DataSensitivity;
  readonly retention?: DataRetention;
  readonly freshness?: DataPacketFreshnessPolicy;
  readonly allowedDestinationFeatureIds?: readonly string[];
}

export interface DataRecipePortResolver {
  resolvePort(reference: DataFlowPortReference): FeatureDataPort | undefined;
}

export interface DataPacketRecipePreview {
  readonly recipeId: string;
  readonly recipeVersion: number;
  readonly compatible: boolean;
  readonly sourceCount: number;
  readonly destinationCount: number;
  readonly estimatedFanout: number;
  readonly estimatedPayloadBytes: number;
  readonly estimatedExecutionCostUnits: number;
  readonly compatibility: readonly FeaturePortCompatibility[];
  readonly issues: readonly DataCompatibilityIssue[];
  readonly contentHash: string;
}

export interface DataPacketTransformationLineageStep {
  readonly stepId: string;
  readonly kind: 'selector' | 'filter' | 'join' | 'map' | 'transform' | 'alias' | 'ontology' | 'validate' | 'deliver';
  readonly definitionId?: string;
  readonly definitionVersion?: number;
  readonly inputDigest: string;
  readonly outputDigest: string;
  readonly recordedAt: string;
  readonly explanation?: string;
}

export interface DataPacketSourceRecordReference {
  readonly sourceIndex: number;
  readonly sourceFeatureId: string;
  readonly sourcePortId: string;
  readonly sourceRecordId: string;
  readonly contentHash: string;
  readonly observedAt: string;
}

export interface DataPacketDestinationBinding {
  readonly featureId: string;
  readonly contractId: string;
  readonly contractVersion: number;
  readonly portId: string;
  readonly deliveryStatus: 'pending' | 'delivered' | 'failed' | 'quarantined';
}

export interface DataPacketSchemaValidationResult {
  readonly valid: boolean;
  readonly schema: DataSchemaRef;
  readonly checkedAt: string;
  readonly issues: readonly DataQuarantineReason[];
}

export interface GovernedDataPacketInstance {
  readonly schema: 'gods-eye.data-packet-instance';
  readonly schemaVersion: 1;
  readonly id: string;
  readonly packetKind: string;
  readonly recipe: { readonly id: string; readonly version: number; readonly contentHash: string };
  readonly runId: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly scopeEnvelopeId: string;
  readonly sourceRecords: readonly DataPacketSourceRecordReference[];
  readonly evidenceReferences: readonly string[];
  readonly transformationLineage: readonly DataPacketTransformationLineageStep[];
  readonly schemaValidation: DataPacketSchemaValidationResult;
  readonly provenance: readonly DataPlaneProvenance[];
  readonly confidence: number;
  readonly sensitivity: DataSensitivity;
  readonly retention: DataRetention;
  readonly generatedAt: string;
  readonly freshnessDeadline: string;
  readonly destinationBindings: readonly DataPacketDestinationBinding[];
  readonly payload: DataPlaneJsonValue;
  readonly payloadDigest: string;
  readonly contentHash: string;
  readonly idempotencyKey: string;
}

export interface DataPacketRecipeComparison {
  readonly recipeId: string;
  readonly leftVersion: number;
  readonly rightVersion: number;
  readonly compatible: boolean;
  readonly changes: readonly { readonly path: string; readonly kind: 'added' | 'removed' | 'changed'; readonly left?: DataPlaneJsonValue; readonly right?: DataPlaneJsonValue }[];
  readonly issues: readonly DataCompatibilityIssue[];
  readonly contentHash: string;
}

export interface CompiledDataPacketPlan {
  readonly schema: 'gods-eye.compiled-data-packet-plan';
  readonly schemaVersion: 1;
  readonly id: string;
  readonly recipeId: string;
  readonly recipeVersion: number;
  readonly recipeHash: string;
  readonly compiledAt: string;
  readonly sources: readonly DataFlowPortReference[];
  readonly destinations: readonly DataFlowPortReference[];
  readonly orderedOperations: readonly {
    readonly id: string;
    readonly kind: 'selector' | 'join' | 'map' | 'transform' | 'alias' | 'ontology' | 'filter' | 'validate' | 'deliver';
    readonly definitionId?: string;
    readonly definitionVersion?: number;
  }[];
  readonly requiredPermissionScopes: readonly string[];
  readonly contentHash: string;
}

export type DataPacketRecipeCompileDecision =
  | {
      readonly disposition: 'compiled';
      readonly recipe: DataPacketRecipe;
      readonly preview: DataPacketRecipePreview;
      readonly plan: CompiledDataPacketPlan;
      readonly reasons: readonly [];
    }
  | {
      readonly disposition: 'quarantined';
      readonly recipe: DataPacketRecipe;
      readonly preview: DataPacketRecipePreview;
      readonly plan?: undefined;
      readonly reasons: readonly DataQuarantineReason[];
    };

function requiredText(value: string, path: string) {
  if (!value?.trim()) throw new TypeError(`${path} is required.`);
}

function positiveVersion(value: number, path: string) {
  if (!Number.isInteger(value) || value < 1) throw new TypeError(`${path} must be a positive integer.`);
}

function referenceKey(reference: DataFlowPortReference) {
  return `${reference.featureId}:${reference.contractId}@${reference.contractVersion}:${reference.portId}`;
}

function issue(severity: DataCompatibilityIssue['severity'], code: string, message: string, sourcePath?: string, targetPath?: string): DataCompatibilityIssue {
  return { severity, code, message, ...(sourcePath ? { sourcePath } : {}), ...(targetPath ? { targetPath } : {}) };
}

export function createDataPacketRecipe(input: DataPacketRecipeInput): DataPacketRecipe {
  requiredText(input.id, 'id');
  requiredText(input.label, 'label');
  positiveVersion(input.version, 'version');
  if (!input.sources.length) throw new TypeError('A packet recipe requires at least one source.');
  if (!input.destinations.length) throw new TypeError('A packet recipe requires at least one destination.');

  const sourceSelectors = input.sourceSelectors || [];
  const destinationPorts = input.destinations.map((destination) => destination.featureId);
  const outputSchema = input.outputSchema || { id: 'gods-eye.graph-record', version: 1 };
  const provenanceRequirements = input.provenanceRequirements || {
    minimumRecords: 1,
    allowedMethods: ['direct', 'imported', 'derived', 'model', 'operator', 'legacy_adapter'] as const,
    requireEvidenceReferences: true,
    requireSourceRecordIds: true,
    minimumConfidence: 0,
  };
  const freshness = input.freshness || { maxSourceAgeMs: Number.MAX_SAFE_INTEGER, packetTtlMs: 31_536_000_000 };
  const allowedDestinationFeatureIds = Array.from(new Set(input.allowedDestinationFeatureIds || destinationPorts)).sort();
  if (!outputSchema.id?.trim() || !Number.isInteger(outputSchema.version) || outputSchema.version < 1) throw new TypeError('outputSchema requires an id and positive version.');
  if (!Number.isInteger(provenanceRequirements.minimumRecords) || provenanceRequirements.minimumRecords < 1) throw new TypeError('provenanceRequirements.minimumRecords must be positive.');
  if (!provenanceRequirements.allowedMethods.length) throw new TypeError('provenanceRequirements.allowedMethods cannot be empty.');
  if (!Number.isFinite(provenanceRequirements.minimumConfidence) || provenanceRequirements.minimumConfidence < 0 || provenanceRequirements.minimumConfidence > 1) throw new TypeError('provenanceRequirements.minimumConfidence must be between 0 and 1.');
  if (!Number.isFinite(freshness.maxSourceAgeMs) || freshness.maxSourceAgeMs < 0 || !Number.isFinite(freshness.packetTtlMs) || freshness.packetTtlMs < 1) throw new TypeError('freshness values must be finite non-negative durations and packetTtlMs must be positive.');
  if (!allowedDestinationFeatureIds.length || input.destinations.some((destination) => !allowedDestinationFeatureIds.includes(destination.featureId))) throw new TypeError('Every destination feature must be explicitly allowed.');
  if (input.onPolicyFailure !== 'quarantine') throw new TypeError('Policy failures must be quarantined; silent drops are not allowed.');

  const selectorIds = sourceSelectors.map((selector) => selector.id);
  if (new Set(selectorIds).size !== selectorIds.length) throw new TypeError('Source selector ids must be unique.');
  sourceSelectors.forEach((selector, index) => {
    requiredText(selector.id, `sourceSelectors.${index}.id`);
    requiredText(selector.path, `sourceSelectors.${index}.path`);
    if (!input.sources[selector.sourceIndex]) throw new TypeError(`sourceSelectors.${index}.sourceIndex is invalid.`);
    if (selector.operator !== 'exists' && typeof selector.value === 'undefined') throw new TypeError(`sourceSelectors.${index}.value is required.`);
  });

  const mappingIds = input.fieldMappings.map((mapping) => mapping.id);
  const transformIds = input.transforms.map((transform) => `${transform.id}@${transform.version}`);
  const joinIds = input.joins.map((join) => join.id);
  if (new Set(mappingIds).size !== mappingIds.length) throw new TypeError('Field mapping ids must be unique.');
  if (new Set(transformIds).size !== transformIds.length) throw new TypeError('Transform references must be unique.');
  if (new Set(joinIds).size !== joinIds.length) throw new TypeError('Join ids must be unique.');
  input.transforms.forEach((transform, index) => {
    positiveVersion(transform.version, `transforms.${index}.version`);
    transform.fieldMappingIds.forEach((id) => {
      if (!mappingIds.includes(id)) throw new TypeError(`Transform ${transform.id} references unknown mapping ${id}.`);
    });
  });
  input.joins.forEach((join, index) => {
    if (!input.sources[join.sourceIndex] || !input.sources[join.targetIndex] || join.sourceIndex === join.targetIndex) throw new TypeError(`joins.${index} references invalid source indexes.`);
    if (!Number.isInteger(join.maxMatches) || join.maxMatches < 1) throw new TypeError(`joins.${index}.maxMatches must be positive.`);
  });
  input.ontology.forEach((mapping, index) => {
    if (!Number.isFinite(mapping.confidence) || mapping.confidence < 0 || mapping.confidence > 1) throw new TypeError(`ontology.${index}.confidence must be between 0 and 1.`);
  });
  if (input.filter) positiveVersion(input.filter.version, 'filter.version');

  const draft = {
    ...input,
    sourceSelectors,
    outputSchema,
    provenanceRequirements,
    sensitivity: input.sensitivity || 'internal',
    retention: input.retention || '30_days',
    freshness,
    allowedDestinationFeatureIds,
  } as DataPacketRecipeInput & { contentHash?: string };
  delete draft.contentHash;
  return immutableDataPlaneValue({ ...draft, contentHash: input.contentHash || `recipe:${dataPlaneDigest(draft)}` }) as DataPacketRecipe;
}

export function previewDataPacketRecipe(recipe: DataPacketRecipe, resolver: DataRecipePortResolver): DataPacketRecipePreview {
  const issues: DataCompatibilityIssue[] = [];
  const sourcePorts = recipe.sources.map((reference, index) => {
    const port = resolver.resolvePort(reference);
    if (!port) issues.push(issue('error', 'missing_source_port', `Source port ${referenceKey(reference)} does not exist.`, `sources.${index}`));
    else if (port.direction !== 'output') issues.push(issue('error', 'source_not_output', `Source port ${referenceKey(reference)} is not an output.`, `sources.${index}`));
    return port;
  });
  const destinationPorts = recipe.destinations.map((reference, index) => {
    const port = resolver.resolvePort(reference);
    if (!port) issues.push(issue('error', 'missing_destination_port', `Destination port ${referenceKey(reference)} does not exist.`, undefined, `destinations.${index}`));
    else if (port.direction !== 'input') issues.push(issue('error', 'destination_not_input', `Destination port ${referenceKey(reference)} is not an input.`, undefined, `destinations.${index}`));
    return port;
  });

  const compatibility: FeaturePortCompatibility[] = [];
  recipe.sources.forEach((sourceReference, sourceIndex) => {
    const sourcePort = sourcePorts[sourceIndex];
    if (!sourcePort) return;
    recipe.destinations.forEach((targetReference, targetIndex) => {
      const targetPort = destinationPorts[targetIndex];
      if (!targetPort) return;
      const result = assessFeaturePortCompatibility({
        sourceFeatureId: sourceReference.featureId,
        sourcePort: {
          ...sourcePort,
          schema: recipe.outputSchema,
          sensitivity: { allowed: [recipe.sensitivity], default: recipe.sensitivity },
        },
        targetFeatureId: targetReference.featureId,
        targetPort,
      });
      compatibility.push(result);
      result.issues.forEach((entry) => issues.push(entry));
    });
  });
  if (recipe.sources.length > 1 && recipe.joins.length === 0) issues.push(issue('warning', 'implicit_multi_source_union', 'Multiple sources have no explicit join; records will be unioned.'));
  if (!recipe.requiredPermissionScopes.length) issues.push(issue('warning', 'no_permission_scopes', 'Recipe declares no permission scopes; publish review should confirm this is intentional.'));
  if (!recipe.outputSchema.schema) issues.push(issue('warning', 'schema_definition_unavailable', 'The output schema reference has no embedded validation schema; runtime validation is limited to identity and version checks.'));
  if (recipe.transforms.some((transform) => !transform.operation)) issues.push(issue('error', 'transform_operation_missing', 'Every executable transform must declare a deterministic operation.'));
  const normalized = {
    recipeId: recipe.id,
    recipeVersion: recipe.version,
    compatible: !issues.some((entry) => entry.severity === 'error'),
    sourceCount: recipe.sources.length,
    destinationCount: recipe.destinations.length,
    estimatedFanout: recipe.sources.length * recipe.destinations.length,
    estimatedPayloadBytes: Math.max(512, recipe.fieldMappings.length * 96 + recipe.transforms.length * 128 + recipe.destinations.length * 64),
    estimatedExecutionCostUnits: Math.max(1, recipe.sources.length + recipe.sourceSelectors.length + recipe.joins.length * 2 + recipe.transforms.length * 2 + recipe.destinations.length),
    compatibility,
    issues,
  };
  return immutableDataPlaneValue({ ...normalized, contentHash: `preview:${dataPlaneDigest(normalized)}` }) as DataPacketRecipePreview;
}

export function compileDataPacketRecipe(
  recipe: DataPacketRecipe,
  resolver: DataRecipePortResolver,
  options: { readonly compiledAt?: string } = {},
): DataPacketRecipeCompileDecision {
  const preview = previewDataPacketRecipe(recipe, resolver);
  if (!preview.compatible) {
    const reasons = preview.issues.filter((entry) => entry.severity === 'error').map((entry) => ({
      code: entry.code,
      message: entry.message,
      path: entry.sourcePath || entry.targetPath,
      severity: 'error' as const,
    }));
    return immutableDataPlaneValue({ disposition: 'quarantined', recipe, preview, reasons }) as DataPacketRecipeCompileDecision;
  }

  const compiledAt = options.compiledAt || new Date().toISOString();
  if (!Number.isFinite(new Date(compiledAt).getTime())) throw new TypeError('compiledAt must be an ISO-compatible timestamp.');
  const orderedOperations: CompiledDataPacketPlan['orderedOperations'] = [
    ...recipe.sourceSelectors.map((selector) => ({ id: `selector:${selector.id}`, kind: 'selector' as const })),
    ...(recipe.filter ? [{ id: `filter:${recipe.filter.id}@${recipe.filter.version}`, kind: 'filter' as const, definitionId: recipe.filter.id, definitionVersion: recipe.filter.version }] : []),
    ...recipe.joins.map((join) => ({ id: `join:${join.id}`, kind: 'join' as const })),
    ...recipe.fieldMappings.map((mapping) => ({ id: `map:${mapping.id}`, kind: 'map' as const })),
    ...recipe.aliases.map((_, index) => ({ id: `alias:${index}`, kind: 'alias' as const })),
    ...recipe.ontology.map((_, index) => ({ id: `ontology:${index}`, kind: 'ontology' as const })),
    ...recipe.transforms.map((transform) => ({ id: `transform:${transform.id}@${transform.version}`, kind: 'transform' as const, definitionId: transform.id, definitionVersion: transform.version })),
    { id: `validate:${recipe.outputSchema.id}@${recipe.outputSchema.version}`, kind: 'validate' as const, definitionId: recipe.outputSchema.id, definitionVersion: recipe.outputSchema.version },
    ...recipe.destinations.map((destination) => ({ id: `deliver:${referenceKey(destination)}`, kind: 'deliver' as const })),
  ];
  const planDraft = {
    schema: 'gods-eye.compiled-data-packet-plan' as const,
    schemaVersion: 1 as const,
    id: `plan:${recipe.id}@${recipe.version}`,
    recipeId: recipe.id,
    recipeVersion: recipe.version,
    recipeHash: recipe.contentHash,
    compiledAt,
    sources: recipe.sources,
    destinations: recipe.destinations,
    orderedOperations,
    requiredPermissionScopes: Array.from(new Set(recipe.requiredPermissionScopes)).sort(),
  };
  const plan = immutableDataPlaneValue({ ...planDraft, contentHash: `plan:${dataPlaneDigest(planDraft)}` }) as CompiledDataPacketPlan;
  return immutableDataPlaneValue({ disposition: 'compiled', recipe, preview, plan, reasons: [] }) as DataPacketRecipeCompileDecision;
}

function comparableJson(value: unknown): DataPlaneJsonValue | undefined {
  if (typeof value === 'undefined') return undefined;
  return JSON.parse(JSON.stringify(value)) as DataPlaneJsonValue;
}

export function compareDataPacketRecipes(left: DataPacketRecipe, right: DataPacketRecipe): DataPacketRecipeComparison {
  if (left.id !== right.id) throw new TypeError('Recipe comparison requires the same recipe id.');
  const changes: Array<{ path: string; kind: 'added' | 'removed' | 'changed'; left?: DataPlaneJsonValue; right?: DataPlaneJsonValue }> = [];
  const walk = (a: unknown, b: unknown, path: string) => {
    if (dataPlaneDigest(a) === dataPlaneDigest(b)) return;
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      const keys = Array.from(new Set([...Object.keys(a as object), ...Object.keys(b as object)])).sort();
      keys.filter((key) => key !== 'contentHash' && key !== 'status' && key !== 'version').forEach((key) => walk((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], path ? `${path}.${key}` : key));
      return;
    }
    changes.push({ path, kind: typeof a === 'undefined' ? 'added' : typeof b === 'undefined' ? 'removed' : 'changed', ...(typeof a === 'undefined' ? {} : { left: comparableJson(a)! }), ...(typeof b === 'undefined' ? {} : { right: comparableJson(b)! }) });
  };
  walk(left, right, '');
  const issues: DataCompatibilityIssue[] = [];
  if (left.outputSchema.id !== right.outputSchema.id || left.outputSchema.version !== right.outputSchema.version) issues.push(issue('warning', 'output_schema_changed', 'Output schema changed and downstream compatibility must be revalidated.', 'outputSchema', 'outputSchema'));
  const removedDestinations = left.destinations.filter((candidate) => !right.destinations.some((next) => referenceKey(candidate) === referenceKey(next)));
  removedDestinations.forEach((destination) => issues.push(issue('warning', 'destination_removed', `Destination ${referenceKey(destination)} was removed.`)));
  const normalized = { recipeId: left.id, leftVersion: left.version, rightVersion: right.version, compatible: !issues.some((entry) => entry.severity === 'error'), changes, issues };
  return immutableDataPlaneValue({ ...normalized, contentHash: `recipe-compare:${dataPlaneDigest(normalized)}` }) as DataPacketRecipeComparison;
}

export function createGovernedDataPacketInstance(input: Omit<GovernedDataPacketInstance, 'schema' | 'schemaVersion' | 'payloadDigest' | 'contentHash'> & { readonly payloadDigest?: string; readonly contentHash?: string }): GovernedDataPacketInstance {
  requiredText(input.id, 'packet.id');
  requiredText(input.runId, 'packet.runId');
  requiredText(input.workspaceId, 'packet.workspaceId');
  requiredText(input.sessionId, 'packet.sessionId');
  requiredText(input.scopeEnvelopeId, 'packet.scopeEnvelopeId');
  requiredText(input.idempotencyKey, 'packet.idempotencyKey');
  if (!input.sourceRecords.length) throw new TypeError('Packets require at least one source record.');
  if (!input.destinationBindings.length) throw new TypeError('Packets require at least one destination binding.');
  if (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1) throw new TypeError('Packet confidence must be between 0 and 1.');
  if (!Number.isFinite(new Date(input.generatedAt).getTime()) || !Number.isFinite(new Date(input.freshnessDeadline).getTime())) throw new TypeError('Packet timestamps must be ISO-compatible.');
  if (new Date(input.freshnessDeadline).getTime() < new Date(input.generatedAt).getTime()) throw new TypeError('freshnessDeadline cannot precede generatedAt.');
  const payloadDigest = input.payloadDigest || `payload:${dataPlaneDigest(input.payload)}`;
  const draft = { schema: 'gods-eye.data-packet-instance' as const, schemaVersion: 1 as const, ...input, payloadDigest } as Omit<GovernedDataPacketInstance, 'contentHash'> & { contentHash?: string };
  delete draft.contentHash;
  return immutableDataPlaneValue({ ...draft, contentHash: input.contentHash || `packet:${dataPlaneDigest(draft)}` }) as GovernedDataPacketInstance;
}
