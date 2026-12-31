import assert from 'node:assert/strict';
import { INTEL_CONVERSATION_CONTRACT } from '../src/prompts/alco-v5/intelConversationContract';
import { INTEL_OPERATING_CONTRACT } from '../src/prompts/alco-v5/intelOperatingContract';
import { compileIntelPrompt, intelRoleProfile } from '../src/features/ask-ai/server/research/intelPromptCompiler';
import { defaultIntelWorkflow } from '../src/shared/intelWorkflow';
const graph = defaultIntelWorkflow();
const compiled = compileIntelPrompt(graph);
assert.equal(compiled.instructions.split(INTEL_CONVERSATION_CONTRACT).length - 1, 1);
for (const node of graph.nodes) {
  const profile = intelRoleProfile(node.role);
  // Text that several roles share is sent once; every paragraph of every role is still there, before the conversation contract.
  const before = new Set(compiled.instructions.slice(0, compiled.instructions.indexOf(INTEL_CONVERSATION_CONTRACT)).split('\n\n'));
  assert.deepEqual(profile.stablePrefix.split('\n\n').filter(part => !before.has(part)), [], 'no original profile shortened to accommodate style');
}
assert(compiled.instructions.indexOf(INTEL_CONVERSATION_CONTRACT) < compiled.instructions.indexOf(INTEL_OPERATING_CONTRACT));
assert.match(INTEL_CONVERSATION_CONTRACT, /no mandatory output schema/);
assert.match(INTEL_CONVERSATION_CONTRACT, /without asserting certainty either way/);
assert.match(INTEL_CONVERSATION_CONTRACT, /every supplied V5 role profile/);
assert.match(INTEL_CONVERSATION_CONTRACT, /does not waive any analytical requirement/);
console.log('Additive conversational guidance preserves complete V5 profiles and existing operating order.');
