import assert from 'node:assert/strict';
import {
  HARNESS_BINDING_DEFINITIONS,
  HARNESS_NODE_DEFINITIONS,
  HARNESS_RESOURCE_DEFINITIONS,
  assertHarnessRegistryComplete,
  resolveHarnessModePolicy,
} from '../src/alco/harness/registry';
import type { HarnessNodeKind } from '../src/alco/harness/types';
import {
  createDefaultHarnessPermissionPolicy,
  decideHarnessPermission,
  quarantineImportedWorkflowPolicy,
} from '../src/alco/harness/permissions';
const allKinds: HarnessNodeKind[] = [
  'agent', 'tool_action', 'app_read', 'app_write', 'router', 'condition', 'parallel', 'join', 'loop', 'timer', 'planning', 'approval',
  'spawn', 'team_coordinator', 'verifier', 'state_commit', 'state_audit', 'artifact_writer', 'synthesizer', 'completion_gate',
  'final_publisher', 'subworkflow', 'stage_transition',
];
assert.doesNotThrow(() => assertHarnessRegistryComplete(allKinds));
assert.equal(new Set(HARNESS_NODE_DEFINITIONS.map((entry) => entry.kind)).size, allKinds.length);
assert.ok(HARNESS_NODE_DEFINITIONS.every((entry) => entry.description && entry.executor));
assert.equal(HARNESS_BINDING_DEFINITIONS.some((entry) => entry.kind === 'tool_grant'), true);
assert.equal(HARNESS_RESOURCE_DEFINITIONS.some((entry) => entry.kind === 'investigation_state'), true);
assert.equal(HARNESS_NODE_DEFINITIONS.some((entry) => (entry.kind as string) === 'tool_grant'), false, 'capability bindings must not masquerade as executable nodes');

const standard = resolveHarnessModePolicy('standard', false);
const standardMax = resolveHarnessModePolicy('standard', true);
const deep = resolveHarnessModePolicy('deep_think', false);
assert.equal(standard.reasoningEffort, 'balanced');
assert.equal(standard.visibleSearchLimit, null);
assert.ok(standardMax.maximumModelTurns > standard.maximumModelTurns);
assert.ok(standardMax.maximumWorkers > standard.maximumWorkers);
assert.equal(standardMax.verification, 'adversarial');
assert.ok(deep.curiosity.contradictionSeeking > standard.curiosity.contradictionSeeking);

const policy = createDefaultHarnessPermissionPolicy({
  grantedScopes: ['models:invoke', 'apps:read:*', 'apps:write:neural-map'],
  externalWritesEnabled: true,
});
assert.equal(decideHarnessPermission({ operation: 'model.invoke', scopes: ['models:invoke'], effect: 'read' }, policy).status, 'allowed');
assert.equal(decideHarnessPermission({ operation: 'read', scopes: ['apps:read:neural-map'], effect: 'read' }, policy).status, 'allowed');
assert.equal(decideHarnessPermission({ operation: 'write', scopes: ['apps:write:neural-map'], effect: 'write' }, policy).status, 'approval_required');
assert.equal(decideHarnessPermission({ operation: 'publish', scopes: ['publish:public'], effect: 'publish' }, policy).status, 'approval_required');
const quarantined = quarantineImportedWorkflowPolicy(policy);
assert.equal(quarantined.dangerousSkipConfirmations, false);
assert.equal(quarantined.personalMemoryEnabled, false);
assert.equal(decideHarnessPermission({ operation: 'write', scopes: ['apps:write:neural-map'], effect: 'write', importedWorkflow: true }, quarantined).status, 'denied');

console.log('ALCO adaptive harness architecture qualification tests passed.');
