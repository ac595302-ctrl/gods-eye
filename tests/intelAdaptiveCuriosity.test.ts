import assert from 'node:assert/strict';
import {
  addIntelAdaptiveCuriosity,
  INTEL_DISCOVERY_DYNAMICS,
  INTEL_DISCOVERY_INTAKE,
  INTEL_DISCOVERY_RELEVANCE,
  INTEL_INQUIRY_PRINCIPLE,
  INTEL_ROLE_INQUIRY,
} from '../src/prompts/alco-v5/intelAdaptiveCuriosity';
import { assembleAlcoV5StaticProfile } from '../src/prompts/alco-v5/assembly/assembleStaticProfile';
import { adaptIntelProfileLayers, INTEL_STATIC_PROFILE_VERSION } from '../src/prompts/alco-v5/intelRuntimeProfile';
import { INTEL_OPERATING_CONTRACT } from '../src/prompts/alco-v5/intelOperatingContract';
import { INTEL_SEARCH_PATTERNS } from '../src/prompts/alco-v5/intelSearchPatterns';
import { compileIntelPrompt, intelRoleProfile } from '../src/features/ask-ai/server/research/intelPromptCompiler';
import { defaultIntelWorkflow, INTEL_ROLE_IDS } from '../src/shared/intelWorkflow';
import { stableHash } from '../src/utils/stableHash';
import type { AlcoV5StaticLayerId } from '../src/prompts/alco-v5/promptManifest';
import type { CompiledSwarmTask } from '../src/types/swarm';
import { LEGACY_BOUNDARY } from './fixtures/intelSearchBeforeWebRouting';
import { REVIEWED_WEB_ROUTING_REPLACEMENTS } from './fixtures/intelWebRoutingCorrections';

// Captured before this addition from fe7d6a9. Reconstruction checks EVERY byte
// of EVERY layer, not a list of favored instructions or rewritten snapshots.
const baseline: Array<[typeof INTEL_ROLE_IDS[number], CompiledSwarmTask['roleClass'], string, number]> = [
  ['alco-executive-orchestrator', 'orchestrator', '2b66055674b128fb', 20432],
  ['discovery-search-scout', 'discovery', '46525b8c8b74f965', 20477],
  ['source-evidence-verifier', 'verification', '45c240e176065803', 20318],
  ['data-document-analyst', 'analysis', '282d5cbfe9eb1d9d', 20045],
  ['entity-relationship-mapper', 'mapping', '9db1db92c6facc06', 19915],
  ['chronology-causality-analyst', 'chronology', '39d69eafbfaa9284', 19772],
  ['adaptive-domain-specialist', 'domain_specialist', '1a0997ad27be099c', 20243],
  ['builder-tool-operator', 'builder', '138c02607470fb46', 15696],
  ['red-team-failure-auditor', 'red_team', 'dc5e43bd7bfee877', 20152],
  ['synthesis-deliverable-compiler', 'synthesis', 'abf16b48d0e50b67', 19998],
];
// Three lines that the word translation had garbled, repaired and reviewed on 21 Dec 2026 (Claude, self-review).
// They are restored here, so the captured hashes still prove that nothing else changed.
const REPAIRED_WORDS: ReadonlyArray<readonly [current: string, garbled: string]> = [
  ['not a fictional automatic store of artifacts.', 'not a fictional automatic returned artifact references.'],
  ['MEMORY AND ANALYTICAL METHODS HYGIENE', 'MEMORY AND analytical methods HYGIENE'],
  ['HYPOTHESES, PREDICTION, AND HYPOTHESIS TESTING DISCIPLINE', 'HYPOTHESES, PREDICTION, AND hypothesis testing DISCIPLINE'],
];
const withGarbledWords = (value: string) => REPAIRED_WORDS.reduce((text, [current, garbled]) => text.replace(current, garbled), value);
const occurrences = (value: string, text: string) => value.split(text).length - 1;
function removeExactlyOnce(value: string, text: string): string {
  assert.equal(occurrences(value, text), 1, 'new passages must be injected exactly once per selected profile');
  return value.replace(text, '');
}
function removeOnlyAdditions(source: Record<AlcoV5StaticLayerId, string>): Record<AlcoV5StaticLayerId, string> {
  const layers = { ...source };
  layers.agent_soul = withGarbledWords(layers.agent_soul);
  layers.pro_contract = withGarbledWords(layers.pro_contract);
  // Restore ONLY the explicitly reviewed live-capability corrections before
  // comparing all historical bytes. Archived V5 itself remains unchanged.
  if (layers.universal_tool_boundary.includes('intel-role-boundary.2')) layers.universal_tool_boundary = LEGACY_BOUNDARY;
  layers.agent_soul = layers.agent_soul.replace(
    'Intel Search currently uses the operator-selected Codex model through the restricted host research engine. Native public web search/page open/find come from this runtime and remain available independently of its dynamic host-tool list. Do not imply a silent provider/model substitution or that installed plugins, interactive desktop browser sessions or computer-use permissions are inherited. Report actual operations and live capabilities, not designed future features.',
    "Intel Search currently uses the operator-selected Codex model through the restricted host research engine. Do not imply a silent provider/model substitution or that the desktop app's installed plugins, browser or computer-use permissions are inherited. Report only the supplied live capabilities, not designed future features.");
  layers.agent_soul = removeExactlyOnce(layers.agent_soul, INTEL_INQUIRY_PRINCIPLE);
  const roles = Object.entries(INTEL_ROLE_INQUIRY).filter(([name]) =>
    layers.role_reasoning.includes(`[AGENT REASONING · ${name}]`));
  assert.equal(roles.length, 1);
  const [name, role] = roles[0];
  layers.role_reasoning = removeExactlyOnce(layers.role_reasoning, role.text);
  if (name !== 'BUILDER AND TOOL OPERATOR') {
    layers.role_reasoning = removeExactlyOnce(layers.role_reasoning, INTEL_DISCOVERY_DYNAMICS);
  } else {
    assert.equal(occurrences(layers.role_reasoning, INTEL_DISCOVERY_DYNAMICS), 0);
  }
  return layers;
}

assert.deepEqual(baseline.map(([id]) => id), [...INTEL_ROLE_IDS]);
assert.match(INTEL_DISCOVERY_DYNAMICS, /retain their full force and applicable obligations/);
assert.match(INTEL_DISCOVERY_DYNAMICS, /preserving required rival tests, continuation pressure and closure proof/);
assert.match(INTEL_DISCOVERY_DYNAMICS, /proposed relationship as an observed fact/);
for (const [blueprintId, roleClass, hash, oldTokens] of baseline) {
  const task = { blueprintId, roleClass };
  const profile = intelRoleProfile(blueprintId);
  assert.equal(profile.staticProfileVersion, 'alco-v5-intel-static-profile.3');
  const restored = assembleAlcoV5StaticProfile(task, {
    transformLayers: source => removeOnlyAdditions(adaptIntelProfileLayers(source)),
    staticProfileVersion: 'alco-v5-intel-static-profile.1',
  });
  assert.equal(restored.staticPrefixHash, hash, `${blueprintId}: no pre-existing V5/Intel instruction may be removed or rewritten`);
  assert.equal(restored.metrics.estimatedTokens, oldTokens);
  assert.notEqual(profile.staticPrefixHash, hash, 'new prompts need distinct cache identities');
  assert.ok(profile.metrics.estimatedTokens > oldTokens && profile.metrics.estimatedTokens <= 22000, 'preserve the existing ceiling without truncation');
  assert.deepEqual(profile.orderedLayers, restored.orderedLayers);
  for (const layer of ['memory_policy', 'pro_contract', 'temporal_authority', 'static_blueprint_policy'] as const) {
    assert.equal(withGarbledWords(profile.layers[layer]), restored.layers[layer], `${blueprintId}/${layer} remains byte-for-byte intact`);
  }
  for (const [current] of REPAIRED_WORDS) assert.equal(occurrences(profile.stablePrefix, current), 1, `${blueprintId}: ${current}`);
  assert.ok(profile.layers.agent_soul.indexOf(INTEL_INQUIRY_PRINCIPLE) < profile.layers.agent_soul.indexOf('STRUCTURAL REASONING\n'));
  if (roleClass !== 'builder') {
    assert.ok(profile.layers.role_reasoning.indexOf(INTEL_DISCOVERY_DYNAMICS) < profile.layers.role_reasoning.indexOf('0. EPISTEMIC TENSION'));
    assert.match(profile.layers.role_reasoning, /CLOSURE PROOF GATE/);
    assert.match(profile.layers.role_reasoning, /MATERIAL ROUTE DIVERSITY/);
    assert.match(profile.layers.role_reasoning, /CURIOSITY MOMENTUM RULE/);
  } else {
    assert.match(profile.layers.role_reasoning, /Artifact construction does not grant acquisition authority/);
  }
  // Default/archived V5 is still untouched; only the Intel assembler adds this.
  const archived = assembleAlcoV5StaticProfile(task);
  assert.equal(occurrences(archived.stablePrefix, INTEL_INQUIRY_PRINCIPLE), 0);
  const sourceCopy = structuredClone(archived.layers);
  const augmented = addIntelAdaptiveCuriosity(archived.layers);
  assert.deepEqual(archived.layers, sourceCopy, 'augmentation never mutates shared source layers');
  assert.deepEqual(removeOnlyAdditions(augmented), sourceCopy, 'the additive operation is exactly reversible before dialect translation too');
  assert.throws(() => addIntelAdaptiveCuriosity(augmented), /already injected/);
}

const source = assembleAlcoV5StaticProfile({ blueprintId: baseline[0][0], roleClass: baseline[0][1] }).layers;
assert.throws(() => addIntelAdaptiveCuriosity({ ...source, agent_soul: source.agent_soul.replace('STRUCTURAL REASONING\n', 'CHANGED SECTION\n') }), /lost unique section/);
assert.throws(() => addIntelAdaptiveCuriosity({ ...source, agent_soul: source.agent_soul + '\nSTRUCTURAL REASONING\n' }), /lost unique section/);
assert.throws(() => addIntelAdaptiveCuriosity({ ...source, role_reasoning: source.role_reasoning.replace('[AGENT REASONING · ALCO EXECUTIVE ORCHESTRATOR]', '[AGENT REASONING · UNKNOWN]') }), /one known role/);
assert.throws(() => addIntelAdaptiveCuriosity({ ...source, role_reasoning: source.role_reasoning + '\n[AGENT REASONING · DISCOVERY AND SEARCH SCOUT]' }), /one known role/);
assert.throws(() => addIntelAdaptiveCuriosity({ ...source, role_reasoning: source.role_reasoning.replace('1. INTAKE AND OBJECTIVE COMPILATION\n', 'CHANGED INTAKE\n') }), /lost unique section/);

const graph = defaultIntelWorkflow();
for (const nativeExperts of [false, true]) {
  const compiled = compileIntelPrompt({ ...graph, nativeExperts }, new Date('2026-10-04T12:00:00Z'));
  assert.equal(occurrences(compiled.instructions, INTEL_INQUIRY_PRINCIPLE), 1, 'shared text is sent once for all roles');
  assert.equal(occurrences(compiled.instructions, INTEL_DISCOVERY_DYNAMICS), 1);
  assert.equal(occurrences(compiled.instructions, INTEL_DISCOVERY_INTAKE), 1);
  assert.equal(occurrences(compiled.instructions, INTEL_DISCOVERY_RELEVANCE), 1);
  assert.equal(occurrences(compiled.instructions, INTEL_OPERATING_CONTRACT), 1);
  assert.equal(occurrences(compiled.instructions, INTEL_SEARCH_PATTERNS), 1, 'all recovered techniques remain complete and are not duplicated');
  assert.ok(compiled.instructions.indexOf(INTEL_DISCOVERY_INTAKE) < compiled.instructions.indexOf('[ALCO V5 PROMPT CACHE BOUNDARY]'));
  assert.match(compiled.instructions, nativeExperts ? /complete corresponding ALCO V5 static role profile/ : /do not spawn agents/);
  assert.match(compiled.instructions, /No canonical memory writes, shell, interactive browser\/computer control, filesystem access, or native plugin execution/);
  assert.match(compiled.instructions, /Codex native public web search is available alongside supplied host tools/);
  assert.match(compiled.instructions, /Read only relevant evidence lazily/);
}
// Selecting the same role twice must still inject only one complete profile.
const repeated = compileIntelPrompt({ ...graph, nodes: [...graph.nodes, { ...graph.nodes[1], id: 'research-again', dependsOn: ['verify'] }] });
assert.equal(repeated.profileHashes.length, 3);
assert.equal(occurrences(repeated.instructions, INTEL_INQUIRY_PRINCIPLE), 1);
assert.equal(INTEL_STATIC_PROFILE_VERSION, 'alco-v5-intel-static-profile.3');

let capabilityRestored = INTEL_OPERATING_CONTRACT;
for (const [current, legacy] of REVIEWED_WEB_ROUTING_REPLACEMENTS) {
  assert.equal(occurrences(capabilityRestored, current), 1, 'each reviewed correction must occur exactly once');
  capabilityRestored = capabilityRestored.replace(current, legacy);
}
const restoredOperatingContract = removeExactlyOnce(
  removeExactlyOnce(capabilityRestored, INTEL_DISCOVERY_INTAKE),
  INTEL_DISCOVERY_RELEVANCE,
).replace(/^- Codex native web search is the public-web route[^\n]*\n/m, '').replace('[INTEL SEARCH SHARED OPERATING CONTRACT · v2]', '[INTEL SEARCH SHARED OPERATING CONTRACT · v1]');
assert.equal(stableHash(restoredOperatingContract), '2723f3a69919b6bc', 'every existing shared search, browser, media and stopping instruction remains intact');

// These are integration/preservation tests, not a claim that a scripted fake
// engine demonstrates model ingenuity. Live behavior needs paired trace evals.
console.log('All ten Intel V5 profiles preserve every pre-change layer and add integrated adaptive curiosity within the existing budgets.');
