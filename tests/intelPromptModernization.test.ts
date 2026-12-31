import assert from 'node:assert/strict';
import { assembleAlcoV5StaticProfile } from '../src/prompts/alco-v5/assembly/assembleStaticProfile';
import { adaptIntelProfileLayers, INTEL_RETIRED_PROMPT_TERMS, INTEL_STATIC_PROFILE_VERSION } from '../src/prompts/alco-v5/intelRuntimeProfile';
import { INTEL_OPERATING_CONTRACT } from '../src/prompts/alco-v5/intelOperatingContract';
import { INTEL_SEARCH_PATTERNS } from '../src/prompts/alco-v5/intelSearchPatterns';
import { compileIntelPrompt, intelRoleProfile } from '../src/features/ask-ai/server/research/intelPromptCompiler';
import { RESEARCH_LIMITS, ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { defaultIntelWorkflow } from '../src/shared/intelWorkflow';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import type { CompiledSwarmTask } from '../src/types/swarm';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

// Captured from untouched 59be2073: changing Intel's dialect must not rewrite
// other V5 consumers or the preserved original prompt lineage.
const legacy: Array<[string, CompiledSwarmTask['roleClass'], string]> = [
  ['alco-executive-orchestrator', 'orchestrator', '8676c26cc576e75a'],
  ['discovery-search-scout', 'discovery', '618750824da60334'],
  ['source-evidence-verifier', 'verification', '6b2409b25efa977d'],
  ['data-document-analyst', 'analysis', '9571610986190f2c'],
  ['entity-relationship-mapper', 'mapping', '6db9505f3dad6100'],
  ['chronology-causality-analyst', 'chronology', '053d16e034967a18'],
  ['adaptive-domain-specialist', 'domain_specialist', '47416d1891731e20'],
  ['builder-tool-operator', 'builder', '1a580dc8abbd148d'],
  ['red-team-failure-auditor', 'red_team', 'ccfa54085a5f334b'],
  ['synthesis-deliverable-compiler', 'synthesis', 'a0d7c9be4f23f746'],
];
for (const [blueprintId, roleClass, hash] of legacy) {
  const original = assembleAlcoV5StaticProfile({ blueprintId, roleClass });
  assert.equal(original.staticPrefixHash, hash, 'legacy/default V5 must remain byte-for-byte stable');
  const adapted = assembleAlcoV5StaticProfile({ blueprintId, roleClass }, { transformLayers: adaptIntelProfileLayers, staticProfileVersion: INTEL_STATIC_PROFILE_VERSION });
  assert.equal(adapted.staticProfileVersion, INTEL_STATIC_PROFILE_VERSION);
  assert.notEqual(adapted.staticPrefixHash, hash);
  assert.deepEqual(adapted.orderedLayers, original.orderedLayers);
  assert.ok(adapted.metrics.estimatedTokens >= 6000 && adapted.metrics.estimatedTokens <= 22000);
  for (const layer of adapted.layerManifest) assert.doesNotMatch(layer.content, INTEL_RETIRED_PROMPT_TERMS, `all injected ${blueprintId}/${layer.id} layers are audited`);
  assert.match(adapted.layers.agent_soul, /Plan: native plan items/);
  assert.match(adapted.layers.agent_soul, /not automatically supplied as model context/);
  assert.match(adapted.layers.memory_policy, /no canonical-memory or investigation-annotation writer/);
  assert.match(adapted.layers.memory_policy, /if not available, do not invent an external store/);
  assert.match(adapted.layers.memory_policy, /an unavailable checkpoint must not be invented/);
  assert.doesNotMatch(adapted.layers.memory_policy, /Store generated artifacts externally|Store derived tables|Store counter-hypotheses|Store the final deliverable|last verified plan and completion checkpoint/);
  if (['data-document-analyst', 'builder-tool-operator', 'synthesis-deliverable-compiler'].includes(blueprintId)) {
    assert.match(adapted.layers.memory_policy, /authorized host operation and returned success receipt/);
    assert.match(adapted.layers.memory_policy, /missing, failed or unknown outcomes/);
    assert.match(adapted.layers.memory_policy, /This never grants a canonical-memory or annotation write/);
  }
  assert.doesNotMatch(adapted.layers.memory_policy, /COMPILED MEMORY AND DATA SCOPES|\nnone\n/);
  assert.match(adapted.layers.role_reasoning, /not database schemas, automatic persistence/);
  assert.match(adapted.layers.pro_contract, /QUANTITATIVE RELATION INTEGRITY/);
  assert.match(adapted.layers.universal_tool_boundary, /Native public web search and text-page open\/find are separate available capabilities/);
  assert.match(adapted.layers.universal_tool_boundary, /Interactive desktop browser\/computer control.*unavailable/);
  assert.match(adapted.layers.temporal_authority, /timezone is not supplied/);
  assert.ok(adapted.layers.role_reasoning.includes(original.layers.role_reasoning.split('\n\n')[1]), 'keep role-specific cognitive center, not a generic replacement');
}
const original = assembleAlcoV5StaticProfile({ blueprintId: legacy[0][0], roleClass: legacy[0][1] });
assert.throws(() => adaptIntelProfileLayers({ ...original.layers, agent_soul: original.layers.agent_soul.replace('STATE, MEMORY, AND REPRESENTATION', 'UNKNOWN STATE HEADER') }), /lost section/);
const compiled = compileIntelPrompt(defaultIntelWorkflow(), new Date('2026-10-02T12:00:00Z'), 90000);
assert.equal(compiled.promptVersion, 'intel-codex/v4');
assert.doesNotMatch(compiled.instructions, INTEL_RETIRED_PROMPT_TERMS);
assert.equal(compiled.instructions.split(INTEL_OPERATING_CONTRACT).length - 1, 1, 'shared playbook is injected once, not repeated for every expert');
assert.equal(compiled.instructions.split(INTEL_SEARCH_PATTERNS).length - 1, 1);
const verifierSection = compiled.instructions.indexOf('[ALCO V5 ROLE · source-evidence-verifier]');
assert.ok(verifierSection > 0 && verifierSection < compiled.instructions.indexOf(INTEL_OPERATING_CONTRACT));
assert.ok(compiled.instructions.indexOf(INTEL_OPERATING_CONTRACT) < compiled.instructions.indexOf('[ALCO V5 PROMPT CACHE BOUNDARY]'));
assert.ok(compiled.instructions.indexOf('[ALCO V5 PROMPT CACHE BOUNDARY]') < compiled.instructions.indexOf('Host turn ceilings'));
assert.match(compiled.instructions, /"toolCalls":60,"sourceBytes":240000,"seriesBytes":480000,"durationMs":90000/);
assert.match(compiled.instructions, /CURRENT user requests a model\/effort change.*research_ui.*NEXT turn/);
assert.match(compiled.instructions, /plugin responses use separate existing gateway\/native-envelope limits/);
assert.match(compiled.instructions, /They do not consume the news\/memory source counter/);
for (const recipe of ['NEWS / PRODUCT', 'INSTITUTION / RECORD', 'THIN PUBLIC FOOTPRINT', 'SURNAME / LOCALITY', 'OBITUARY / MEMORIAL', 'OBSERVED HANDLE', 'SOCIAL THREAD']) assert.ok(compiled.instructions.includes(recipe));
for (const rule of [/first eight unique lexical terms/, /strict AND by default/, /not supported operators/, /No supplied route means a named capability gap/, /not a three-route quota/, /no account/i, /N[ée]e|née/, /GENERATED rather than OBSERVED/, /not proof of no relationship/, /Interactive desktop browser\/computer control.*unavailable/]) assert.match(compiled.instructions, rule);

const feed = new FeedResearchSourceIndex(':memory:');
const originalSearch = feed.search.bind(feed);
// Exercise actual lexical matching without ever opening the live canonical DB.
feed.search = (query, limit, _canonical, broaden) => originalSearch(query, limit, false, broaden);
feed.register([
  { id: 'argon', title: 'Gemini Argon product release', link: 'https://example.invalid/argon', source: 'Original fixture', contentSnippet: 'Distinctive version and official announcement.' },
  { id: 'noise', title: 'World championship model awards', link: 'https://example.invalid/noise', source: 'Unrelated fixture', contentSnippet: 'Different event.' },
]);
let publisherReads = 0;
feed.read = async source => { publisherReads++; return { text: source.summary, coverage: 'feed_excerpt_only' }; };
assert.deepEqual((await feed.search('Gemini Argon', 12, false, false)).map(source => source.id), ['argon']);
assert.deepEqual((await feed.search('Different named product', 12, false, false)), []);
let intel = true, inspect = false, handledError: unknown;
const engine: ResearchEngine = { id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }), login: async () => ({ status: 'unsupported' }), dispose: async () => {}, run: async input => {
  try {
    if (!intel) { const result = await input.callTool('feed_search', { query: 'Gemini Argon' }) as any; assert.equal(result.hostBudget, undefined, 'other research surfaces keep original response shape'); return `A fixture candidate [${result.sources[0].citationId}].`; }
    assert.match(input.developerInstructions!, /"durationMs":90000/);
    assert.ok(input.tools.every(tool => !/browser|computer|shell/.test(tool.name)));
    assert.equal(publisherReads, 0, 'new prompt recipes do not eagerly fetch evidence');
    if (!inspect) return 'Hello. What would you like to investigate?';
    const result = await input.callTool('feed_search', { query: 'Gemini Argon' }) as any;
    assert.deepEqual(result.sources.map((source: any) => source.id), ['argon']);
    assert.equal(result.hostBudget.remainingToolCalls, RESEARCH_LIMITS.toolCalls - 1);
    assert.equal(result.hostBudget.sourceCounterScope, 'news_and_canonical_memory');
    assert.equal(result.hostBudget.remainingItems, undefined, 'Source counts are no longer a research limit');
    assert.ok(result.hostBudget.remainingSourceBytes < RESEARCH_LIMITS.sourceBytes);
    assert.ok(result.hostBudget.remainingDurationMs > 0 && result.hostBudget.remainingDurationMs <= 90000);
    const read = await input.callTool('feed_read', { id: 'argon' }) as any;
    assert.equal(read.source.coverage, 'feed_excerpt_only');
    assert.equal(read.hostBudget.remainingToolCalls, RESEARCH_LIMITS.toolCalls - 2);
    assert.ok(read.hostBudget.remainingSourceBytes < result.hostBudget.remainingSourceBytes);
    const invalid = await input.callTool('feed_read', { id: 'invented' }) as any;
    assert.match(invalid.error, /ID returned by this run/);
    assert.equal(invalid.hostBudget.remainingToolCalls, RESEARCH_LIMITS.toolCalls - 3, 'failed attempts still cost a call');
    for (let i = 3; i < RESEARCH_LIMITS.toolCalls; i++) {
      const empty = await input.callTool('feed_search', { query: 'No relevant match' }) as any;
      assert.equal(empty.sources.length, 0);
      assert.equal(empty.hostBudget.remainingToolCalls, RESEARCH_LIMITS.toolCalls - i - 1);
    }
    await assert.rejects(input.callTool('feed_search', { query: 'Over budget' }), /retrieval limit/);
    return `Fixture excerpt only [${result.sources[0].citationId}]. Further retrieval is budget-blocked.`;
  } catch (error) { handledError = error; throw error; }
} };
const service = new ResearchService({ engines: [engine], feedSources: feed, durationMs: 90000, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('Private providers must remain unavailable.'); } });
const request = { surface: 'intel', engine: 'codex', model: 'fixture', question: 'Hello', requestKey: crypto.randomUUID(), selectedIds: [] };
try {
  await service.runFeed(request, () => {}, new AbortController().signal);
  assert.equal(publisherReads, 0);
  inspect = true; const events: ResearchEvent[] = [];
  await service.runFeed({ ...request, requestKey: crypto.randomUUID(), question: 'Inspect this product' }, event => events.push(event), new AbortController().signal);
  assert.ifError(handledError);
  assert.equal(publisherReads, 1);
  assert.ok(events.some(event => event.type === 'completed' && event.state === 'completed'));
  intel = false;
  await service.runFeed({ ...request, surface: 'feed', requestKey: crypto.randomUUID() }, () => {}, new AbortController().signal);
  assert.ifError(handledError);
} finally { await service.dispose(); feed.close(); }
console.log('All ten adapted profiles, legacy hashes, precise query dialect, recovered recipes, lazy reads and Intel-only live budget receipts pass.');
