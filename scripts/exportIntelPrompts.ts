import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { INTEL_ROLE_IDS, defaultIntelWorkflow } from '../src/shared/intelWorkflow';
import { compileIntelPrompt, intelRoleProfile } from '../src/features/ask-ai/server/research/intelPromptCompiler';
import { codexDeveloperInstructions } from '../src/features/ask-ai/server/research/codexInstructions';
import { INTEL_MEMORY_ACCESS_CONTRACT } from '../src/features/ask-ai/server/research/intelMemoryContract';
import { researchMediaInstruction } from '../src/features/ask-ai/server/research/researchService';
import { INTEL_OPERATING_CONTRACT } from '../src/prompts/alco-v5/intelOperatingContract';
import { INTEL_SEARCH_PATTERNS } from '../src/prompts/alco-v5/intelSearchPatterns';

// Mechanical export of code-owned text only: no accounts, history, files,
// database reads, credentials, or model calls. Never export native system text.
const destination = process.argv[2];
if (!destination) throw new Error('Provide an output directory for the prompt snapshot.');
const root = path.resolve(destination), manifest: Array<{ file: string; bytes: number; sha256: string }> = [];
const output = async (file: string, content: string) => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), content);
  manifest.push({ file, bytes: Buffer.byteLength(content), sha256: createHash('sha256').update(content).digest('hex') });
};
const all: string[] = ['# Full Intel Search / ALCO V5 app-owned prompts', '', 'Complete code-generated snapshot of the current Intel-adapted profiles, not the retired runtime dialect. V5 is a version, not a count of five prompts. Default investigations inject only distinct selected roles, plus the shared operating contract once.', ''];
for (const role of INTEL_ROLE_IDS) {
  const profile = intelRoleProfile(role);
  await output(`experts/${role}.md`, profile.stablePrefix + '\n');
  all.push(`## ${role}`, '', profile.stablePrefix, '');
}
const coordinator = intelRoleProfile('alco-executive-orchestrator');
for (const layer of coordinator.layerManifest) await output(`layers/${layer.id}.md`, layer.content + '\n');
await output('ALL_EXPERT_PROMPTS.md', all.join('\n'));
await output('ON_DEMAND_MEMORY.md', INTEL_MEMORY_ACCESS_CONTRACT + '\n');
await output('SEARCH_OPERATING_CONTRACT.md', INTEL_OPERATING_CONTRACT + '\n');
await output('RECOVERED_SEARCH_PATTERNS.md', INTEL_SEARCH_PATTERNS + '\n');
await output('MEDIA_MODES.md', ['# Exact per-turn media instructions', '## Standard', researchMediaInstruction('standard'), '## Rich', researchMediaInstruction('rich')].join('\n\n') + '\n');
const clock = new Date('2026-10-02T12:00:00Z');
const tools = ['neural_search', 'neural_read', 'feed_search', 'feed_read'].map(name => ({ name }));
for (const nativeExperts of [false, true]) {
  const compiled = compileIntelPrompt({ ...defaultIntelWorkflow(), nativeExperts }, clock);
  await output(`DEFAULT_DEVELOPER_${nativeExperts ? 'EXPERTS_ON' : 'EXPERTS_OFF'}.md`, codexDeveloperInstructions({ tools, allowNativeExperts: nativeExperts, developerInstructions: compiled.instructions }) + '\n');
}
await output('README.md', `# Prompt snapshot and actual injection order

Generated from the current assembler, not manually abbreviated. The sample host
clock is fixed to ${clock.toISOString()}; runtime uses the actual host UTC.
No operator instructions, private data, credentials, history or model calls are exported.

## Files

- ALL_EXPERT_PROMPTS.md: all ten complete expert profiles in one file.
- experts/: each complete profile separately, including its shared layers.
- layers/: the coordinator's seven complete layers. Role reasoning, memory and
  blueprint layers differ per expert; use experts/ for those exact variants.
- DEFAULT_DEVELOPER_EXPERTS_OFF.md / DEFAULT_DEVELOPER_EXPERTS_ON.md: exact
  app-controlled native developer instruction examples for the default graph,
  with news/memory tools and no optional plugins/UI tools or workspace overrides.
- ON_DEMAND_MEMORY.md: app-wide lazy memory access contract.
- SEARCH_OPERATING_CONTRACT.md: shared tool-aware search/social/browser boundary,
  injected once after the selected role profiles and before the cache boundary.
- RECOVERED_SEARCH_PATTERNS.md: task-conditional V2/V3 Pro/V4 lineage recipes,
  included in that shared operating contract (not injected a second time).
- MEDIA_MODES.md: exact standard/rich per-turn media instruction.
- manifest.json: byte lengths and SHA-256 for verification.

## Injection order

The Codex runtime owns its native system instructions; they are neither supplied
by this app nor included here. The app sends the following via thread/start or
thread/resume developerInstructions, in this literal concatenation order:

1. Mandatory restricted God’s Eye host boundary.
2. Native expert collaboration boundary (disabled, or three direct children / depth one).
3. Names of the actually supplied host dynamic tools (separately typed in dynamicTools).
4. The subordinate custom-instructions envelope, containing:
   - COMPLETE selected static profiles in first-occurrence, topological dependency
     order. Default: ALCO executive orchestrator → discovery scout → source verifier.
     Repeated roles reuse one full profile; unselected profiles are not injected.
   - Within EACH profile: agent_soul → role_reasoning (reasoning + curiosity) →
     memory_policy → pro_contract → universal_tool_boundary → temporal_authority →
     static_blueprint_policy. V5 means version 5, not five independent prompts.
   - Shared Intel operating contract, including recovered task-conditional search
     patterns, ONCE. Tool schemas override examples; unsupported browser access
     is not granted. No automatic model writes to operator annotations or memory.
   - ALCO V5 PROMPT CACHE BOUNDARY.
   - Host run contract: graph hash, actual UTC, on-demand memory contract,
     actual scoped retrieval ceilings, procedural/authority limits, expert
     delegation instructions, ordered node missions. Each Intel tool response
     includes host-owned remaining call/source-byte/item/time capacity. Source
     byte/item counters cover news/canonical memory; plugin responses have the
     separate existing gateway/native-envelope limits, not a shared 24KB cap.
   - Enabled operator workspace instructions, when present, subordinate to host limits.

Then turn/start carries the current user-turn payload in this order:
Intel identity; canonical memory scope/instructions if available; map contract
(Ask Map only, not Intel); validated procedure; evidence/citation/coverage rules;
explicitly selected story reads (normally empty in Intel); explicitly attached
Reader excerpt; focused search/relevance rules; selected media-mode instruction;
news-index/untrusted-source rules; enabled workspace instructions; explicit file
excerpts; selected plugin metadata/approval rules; Plan mode; reversible UI-control
rules; server-owned prior chat; CURRENT question. Native image/file inputs follow
the text when explicitly attached and supported. Built-in collaboration mode is
configured separately, not another app-owned V5 prompt.

There is NO startup memory dump. Source excerpts enter a turn only through an
explicit attachment/selection or a model-requested, host-validated retrieval.
Existing native chat history is still context until compacted. The model is
instructed not to retrieve unrelated context; prompt wording cannot guarantee
perfect model compliance, but the host never prefetches canonical memory.

Experts receive their corresponding full profile, mission, dependencies, host
restrictions and bounded retrieved evidence according to the parent instruction.
The parent model constructs the exact spawn message. The host enforces child
limits but does not yet deterministically assemble/audit every child prompt;
configured role nodes alone are not proof an expert ran. Child dynamic source
tools are not inherited.

The current profiles use the Intel dialect and preserve original role reasoning
and quality criteria without obsolete state-engine names. Legacy/default V5
assemblers and historical source prompts remain unchanged for other consumers.
The old assembleDynamicContract/assemblePromptEnvelope Swarm path is RETIRED
and is not the current Intel injection pipeline. Prompts do not grant arbitrary
native desktop capabilities, private accounts or canonical memory writes.

App-wide access covers policy-eligible canonical Unified Memory; unsaved/raw app
data and ungranted private services are not silently added. Excluded/deleted/
quarantined/rejected content remains excluded.

Regenerate: node --import tsx scripts/exportIntelPrompts.ts <output-directory>
`);
await writeFile(path.join(root, 'manifest.json'), JSON.stringify({ format: 'intel-prompt-export/v1', files: manifest }, null, 2) + '\n');
console.log(JSON.stringify({ directory: root, files: manifest.length + 1, totalBytes: manifest.reduce((sum, item) => sum + item.bytes, 0) }));
