import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { createWorldMemoryGraphV2Page } from '../src/platform/memory/server/worldMemoryGraphV2';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-read-policy-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));

try {
  const factA = store.upsertWorldMemoryObject({
    id: 'policy-fact-a', kind: 'entity', subtype: 'organization', displayLabel: 'Policy Fact A',
    reviewStatus: 'verified', epistemicClass: 'reviewed_fact', quarantineStatus: 'clear', confidence: 0.9,
  });
  const factB = store.upsertWorldMemoryObject({
    id: 'policy-fact-b', kind: 'entity', subtype: 'organization', displayLabel: 'Policy Fact B',
    reviewStatus: 'verified', epistemicClass: 'reviewed_fact', quarantineStatus: 'clear', confidence: 0.85,
  });
  const draft = store.upsertWorldMemoryObject({
    id: 'policy-draft', kind: 'entity', subtype: 'organization', displayLabel: 'Policy Draft',
    reviewStatus: 'unreviewed', epistemicClass: 'asserted_claim', quarantineStatus: 'clear', confidence: 0.7,
  });
  const rejected = store.upsertWorldMemoryObject({
    id: 'policy-rejected', kind: 'claim', subtype: 'claim', displayLabel: 'Policy Rejected',
    reviewStatus: 'rejected', epistemicClass: 'disputed_claim', quarantineStatus: 'clear', confidence: 0.4,
  });
  const scenarioA = store.upsertWorldMemoryObject({
    id: 'policy-scenario-a', kind: 'hypothesis', subtype: 'scenario', displayLabel: 'Policy Scenario A',
    reviewStatus: 'unreviewed', epistemicClass: 'hypothesis', quarantineStatus: 'clear', confidence: 0.6,
  });
  const scenarioB = store.upsertWorldMemoryObject({
    id: 'policy-scenario-b', kind: 'hypothesis', subtype: 'scenario', displayLabel: 'Policy Scenario B',
    reviewStatus: 'unreviewed', epistemicClass: 'assumption', quarantineStatus: 'clear', confidence: 0.6,
  });
  const quarantined = store.upsertWorldMemoryObject({
    id: 'policy-quarantined', kind: 'entity', subtype: 'organization', displayLabel: 'Policy Quarantined',
    reviewStatus: 'verified', epistemicClass: 'reviewed_fact', quarantineStatus: 'quarantined', confidence: 0.95,
  });

  store.upsertWorldMemoryRelation({
    id: 'policy-relation-verified', sourceObjectId: factA.id, targetObjectId: factB.id,
    relationType: 'linked_to', status: 'verified', epistemicStatus: 'asserted', validationStatus: 'valid', quarantineStatus: 'clear',
    evidence: [{ text: 'Operator-reviewed support.' }], confidence: 0.9,
  });
  store.upsertWorldMemoryRelation({
    id: 'policy-relation-draft', sourceObjectId: factA.id, targetObjectId: draft.id,
    relationType: 'linked_to', status: 'draft', epistemicStatus: 'asserted', validationStatus: 'valid', quarantineStatus: 'clear',
    evidence: [{ text: 'Draft support.' }], confidence: 0.7,
  });
  store.upsertWorldMemoryRelation({
    id: 'policy-relation-leak-guard', sourceObjectId: factB.id, targetObjectId: draft.id,
    relationType: 'linked_to', status: 'verified', epistemicStatus: 'asserted', validationStatus: 'valid', quarantineStatus: 'clear',
    evidence: [{ text: 'Verified edge to an unreviewed endpoint.' }], confidence: 0.8,
  });
  store.upsertWorldMemoryRelation({
    id: 'policy-relation-scenario', sourceObjectId: scenarioA.id, targetObjectId: scenarioB.id,
    relationType: 'linked_to', status: 'draft', epistemicStatus: 'hypothetical', validationStatus: 'valid', quarantineStatus: 'clear', confidence: 0.6,
  });

  const factual = store.listWorldMemoryObjects({ policyProfile: 'factual-default', limit: 100 });
  assert.deepEqual(new Set(factual.objects.map((object) => object.id)), new Set([factA.id, factB.id]));
  assert.equal(factual.policyProfile, 'factual-default');
  const investigative = store.listWorldMemoryObjects({ policyProfile: 'investigative', limit: 100 });
  assert.equal(investigative.objects.some((object) => object.id === draft.id), true);
  assert.equal(investigative.objects.some((object) => object.id === scenarioA.id), true);
  assert.equal(investigative.objects.some((object) => object.id === rejected.id), false);
  assert.equal(investigative.objects.some((object) => object.id === quarantined.id), false);
  const scenario = store.listWorldMemoryObjects({ policyProfile: 'scenario', limit: 100 });
  assert.deepEqual(new Set(scenario.objects.map((object) => object.id)), new Set([scenarioA.id, scenarioB.id]));
  const review = store.listWorldMemoryObjects({ policyProfile: 'evidence-review', limit: 100 });
  assert.equal(review.objects.some((object) => object.id === rejected.id), true);
  assert.equal(review.objects.some((object) => object.id === quarantined.id), true);

  const factualRelations = store.listWorldMemoryRelations({ policyProfile: 'factual-default', limit: 100 });
  assert.deepEqual(factualRelations.relations.map((relation) => relation.id), ['policy-relation-verified']);
  const investigativeRelations = store.listWorldMemoryRelations({ policyProfile: 'investigative', limit: 100 });
  assert.equal(investigativeRelations.relations.some((relation) => relation.id === 'policy-relation-draft'), true);
  assert.equal(investigativeRelations.relations.some((relation) => relation.id === 'policy-relation-scenario'), true);

  const factualGraph = store.getWorldMemoryGraph({ query: 'Policy', policyProfile: 'factual-default', limit: 100 });
  assert.deepEqual(new Set(factualGraph.nodes.map((node) => node.id)), new Set([factA.id, factB.id]));
  assert.equal(factualGraph.edges.some((edge) => edge.id === 'policy-relation-leak-guard'), false, 'policy-excluded endpoints must not return through context expansion');
  assert.equal(factualGraph.diagnostics.policyProfile, 'factual-default');
  const scenarioGraph = store.getWorldMemoryGraph({ query: 'Policy Scenario', policyProfile: 'scenario', limit: 100 });
  assert.equal(scenarioGraph.nodes.length, 2);
  assert.equal(scenarioGraph.edges.some((edge) => edge.id === 'policy-relation-scenario'), true);

  const graphV2Factual = createWorldMemoryGraphV2Page(store, { query: 'Policy', policyProfile: 'factual-default', limit: 20 });
  const graphV2Investigative = createWorldMemoryGraphV2Page(store, { query: 'Policy', policyProfile: 'investigative', limit: 20 });
  assert.notEqual(graphV2Factual.policyFingerprint, graphV2Investigative.policyFingerprint);
  assert.equal(graphV2Factual.seedNodes.some((node) => node.id === draft.id), false);
  assert.equal(graphV2Investigative.seedNodes.some((node) => node.id === draft.id), true);

  const verifiedSource = store.ingestWorldMemoryPacket({
    id: 'policy-source-verified', title: 'Policy recall verified', sourceApp: 'policy-test', sourceKind: 'app_data',
    text: 'shared recall phrase verified evidence',
  }, { materializeCanonical: false });
  store.upsertWorldMemoryObject({ ...factA, displayLabel: factA.displayLabel }, {
    sourceId: verifiedSource.source.id, role: 'supported_by', extractionMethod: 'test',
  });
  const draftSource = store.ingestWorldMemoryPacket({
    id: 'policy-source-draft', title: 'Policy recall draft', sourceApp: 'policy-test', sourceKind: 'app_data',
    text: 'shared recall phrase unreviewed evidence',
  }, { materializeCanonical: false });
  store.upsertWorldMemoryObject({ ...draft, displayLabel: draft.displayLabel }, {
    sourceId: draftSource.source.id, role: 'supported_by', extractionMethod: 'test',
  });
  // F-002: the retired recall lane's source policy check now runs on canonical
  // reads scoped to the same retained sources.
  const policyScoped = (policyProfile: 'factual-default' | 'investigative') => new Set(store.listWorldMemoryObjects({
    provenance: { app: 'policy-test' }, policyProfile, limit: 50, includeTotal: false,
  }).objects.map((object) => object.id));
  assert.equal(policyScoped('factual-default').has(factA.id), true);
  assert.equal(policyScoped('factual-default').has(draft.id), false, 'factual reads exclude unreviewed evidence-only records');
  assert.equal(policyScoped('investigative').has(draft.id), true);

  assert.throws(
    () => store.listWorldMemoryObjects({ policyProfile: 'invalid-profile' as never }),
    /Unknown World Memory read policy/,
  );
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('World Memory read-policy enforcement tests passed.');
