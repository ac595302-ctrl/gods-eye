import assert from 'node:assert/strict';
import { INTEL_ROLE_IDS } from '../src/shared/intelWorkflow';
import { intelRoleLabels } from '../src/features/intel-search/ui/intelRoleLabels';

assert.deepEqual(Object.keys(intelRoleLabels), [...INTEL_ROLE_IDS]);
for (const role of INTEL_ROLE_IDS) {
  assert.ok(intelRoleLabels[role].trim().length > 3);
  assert.notEqual(intelRoleLabels[role], role, `${role} has a readable presentation label`);
}
assert.equal(intelRoleLabels['alco-executive-orchestrator'], 'Plan and answer');
assert.equal(intelRoleLabels['discovery-search-scout'], 'Find sources');
console.log('Intel presentation labels cover the runtime role IDs without changing them.');
