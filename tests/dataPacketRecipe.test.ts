import assert from 'node:assert/strict';
import { featureDataRegistry } from '../src/platform/featureDataRegistry';
import { compileDataPacketRecipe, createDataPacketRecipe, previewDataPacketRecipe } from '../src/types/dataPacketRecipe';

const ref = (featureId: string, portId: string) => ({
  featureId,
  contractId: `${featureId}.data`,
  contractVersion: 1,
  portId,
});

const recipe = createDataPacketRecipe({
  id: 'global-feed-to-memory', version: 1, label: 'Global Feed to Unified Memory', status: 'published',
  sources: [ref('global-feed', 'news-records')],
  destinations: [ref('unified-memory', 'ingest')],
  fieldMappings: [{ id: 'title', sourcePath: 'title', destinationPath: 'label', required: true }],
  transforms: [{ id: 'normalize-title', version: 1, fieldMappingIds: ['title'], operation: 'normalize_text' }],
  joins: [], aliases: [{ canonical: 'United Nations', aliases: ['UN', 'U.N.'] }],
  ontology: [{ sourceType: 'story', canonicalType: 'event', confidence: 0.9 }],
  filter: { id: 'global-news-quality', version: 1 }, requiredPermissionScopes: ['memory:ingest'], onPolicyFailure: 'quarantine',
});
assert.ok(Object.isFrozen(recipe));
assert.ok(Object.isFrozen(recipe.fieldMappings));
assert.ok(recipe.contentHash.startsWith('recipe:'));

const preview = previewDataPacketRecipe(recipe, featureDataRegistry);
assert.equal(preview.compatible, true);
assert.equal(preview.estimatedFanout, 1);
assert.ok(preview.compatibility[0]?.sharedPacketKinds.includes('global-feed'));

const compiled = compileDataPacketRecipe(recipe, featureDataRegistry, { compiledAt: '2026-07-21T01:00:00.000Z' });
assert.equal(compiled.disposition, 'compiled');
assert.equal(compiled.plan.recipeHash, recipe.contentHash);
assert.deepEqual(compiled.plan.orderedOperations.map((entry) => entry.kind), ['filter', 'map', 'alias', 'ontology', 'transform', 'validate', 'deliver']);
assert.ok(Object.isFrozen(compiled.plan.orderedOperations));

const invalid = createDataPacketRecipe({
  ...recipe,
  id: 'invalid-direction',
  version: 2,
  sources: [ref('global-feed', 'news-records')],
  destinations: [ref('reader', 'reader-knowledge')],
  allowedDestinationFeatureIds: ['reader'],
  contentHash: undefined,
});
const rejected = compileDataPacketRecipe(invalid, featureDataRegistry);
assert.equal(rejected.disposition, 'quarantined');
assert.ok(rejected.reasons.some((entry) => entry.code === 'target_not_input'));

assert.throws(() => createDataPacketRecipe({
  ...recipe, id: 'bad-transform', version: 1, contentHash: undefined,
  transforms: [{ id: 'missing-map', version: 1, fieldMappingIds: ['nope'] }],
}), /unknown mapping/);

console.log('Data packet recipe preview and compilation tests passed.');
