import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { codexDeveloperInstructions } from '../src/features/ask-ai/server/research/codexInstructions';
import { CODEX_PUBLIC_RESEARCH_POLICY, hasCitedNativePublicUrl, publicResearchRouteReminder } from '../src/features/ask-ai/server/research/nativeWebPolicy';
import { compileIntelPrompt, intelRoleProfile } from '../src/features/ask-ai/server/research/intelPromptCompiler';
import { INTEL_PROFILE_TOOL_BOUNDARY, INTEL_OPERATING_CONTRACT } from '../src/prompts/alco-v5/intelOperatingContract';
import { defaultIntelWorkflow, INTEL_ROLE_IDS } from '../src/shared/intelWorkflow';
import { LEGACY_BOUNDARY, LEGACY_OPERATING, LEGACY_PATTERNS } from './fixtures/intelSearchBeforeWebRouting';
import { REVIEWED_WEB_ROUTING_REPLACEMENTS } from './fixtures/intelWebRoutingCorrections';
import { INTEL_SEARCH_PATTERNS } from '../src/prompts/alco-v5/intelSearchPatterns';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import { NeuralResearchSources } from '../src/features/ask-ai/server/research/neuralSources';
import type { ResearchEngine, ResearchEngineRun, ResearchEvent } from '../src/shared/externalResearch';

// Inspect the REAL assembled stack, not just a new standalone instruction.
const profiles = INTEL_ROLE_IDS.map(intelRoleProfile);
for (const profile of profiles) {
  assert.match(profile.layers.universal_tool_boundary, /native public web search\/page open\/find/);
  assert.doesNotMatch(profile.stablePrefix, /Only the currently supplied typed host tools exist|There is no native browser\/computer-use tool|Never browse URLs directly/);
  assert.match(profile.layers.agent_soul, /independently of its dynamic host-tool list/);
  assert.match(profile.layers.universal_tool_boundary, /model memory\/state writers are unavailable/);
}
const boundaryParagraphs = INTEL_PROFILE_TOOL_BOUNDARY.split('\n\n');
const oldBoundaryParagraphs = LEGACY_BOUNDARY.split('\n\n');
assert.equal(boundaryParagraphs[2], oldBoundaryParagraphs[2], 'all argument, scope, approval, cancellation and untrusted-source safeguards stay byte-identical');
assert.ok(boundaryParagraphs[1].includes(oldBoundaryParagraphs[1].slice(oldBoundaryParagraphs[1].indexOf('Native system policy'))));
let restored = INTEL_OPERATING_CONTRACT;
for (const [current, previous] of REVIEWED_WEB_ROUTING_REPLACEMENTS) {
  assert.equal(restored.split(current).length-1, 1);
  restored = restored.replace(current, previous);
}
assert.equal(restored, LEGACY_OPERATING, 'only eight reviewed routing/capability paragraphs change; all fieldcraft, curiosity, media and closure instructions remain');
for (const heading of ['INSTITUTION / RECORD', 'THIN PUBLIC FOOTPRINT', 'SURNAME / LOCALITY', 'OBITUARY / MEMORIAL', 'OBSERVED HANDLE', 'SOCIAL THREAD']) {
  const original = LEGACY_PATTERNS.split('\n\n').find(part => part.startsWith(heading));
  assert.ok(original && INTEL_SEARCH_PATTERNS.includes(original));
}
const developer = codexDeveloperInstructions({ allowNativeExperts:false, tools:[], developerInstructions:compileIntelPrompt(defaultIntelWorkflow()).instructions });
assert.equal(developer.split(CODEX_PUBLIC_RESEARCH_POLICY).length-1,1,'one authoritative public routing policy, not ten repeated copies');
assert.ok(developer.indexOf(CODEX_PUBLIC_RESEARCH_POLICY) < developer.indexOf(profiles[0].stablePrefix));
assert.match(CODEX_PUBLIC_RESEARCH_POLICY,/default external evidence route/);
assert.match(CODEX_PUBLIC_RESEARCH_POLICY,/corrections, competing accounts or follow-up/);
assert.match(CODEX_PUBLIC_RESEARCH_POLICY,/explicit source-only or no-browsing/);
assert.match(CODEX_PUBLIC_RESEARCH_POLICY,/private snippets, secrets/);
assert.match(CODEX_PUBLIC_RESEARCH_POLICY,/No compulsory search-count target or output schema/);
assert.doesNotMatch(publicResearchRouteReminder('opencode'),/native public web search is the default/);
for (const url of ['javascript:alert(1)','file:///tmp/a','https://user:secret@example.com/a','http://localhost/a','http://2130706433/a']) assert.equal(hasCitedNativePublicUrl(`[Source](${url})`),false);
assert.equal(hasCitedNativePublicUrl('[Official docs](https://example.com/docs)'),true);

const index = new FeedResearchSourceIndex(':memory:');
index.register([{ id:'prior-report',title:'Prior selected report',source:'Fixture publisher',link:'https://example.com/prior',contentSnippet:'Selected reporting context.' }]);
index.read = async source => ({ text:source.summary,coverage:'feed_excerpt_only' });
const memory = new NeuralResearchSources({ withWorldMemoryReadSnapshot:work=>work(), listWorldMemoryObjects:()=>{ throw Error('No startup memory scan is authorized'); } });
let behavior:(input:ResearchEngineRun)=>Promise<string> = async ()=>'Source-local answer';
const makeEngine=(id:'codex'|'opencode'):ResearchEngine=>({id,status:async()=>({id,installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:[]}]}),login:async()=>({status:'unsupported'}),dispose:async()=>{},run:input=>behavior(input)});
const service = new ResearchService({engines:[makeEngine('codex'),makeEngine('opencode')],feedSources:index,neuralSources:memory,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'fixture',invoke:async()=>{throw Error('Private providers are unavailable');}});
const mapContextId = service.mapContexts.put({camera:null,layers:[],points:[],notices:[]});
try {
  for (const surface of ['feed','map','neural','intel'] as const) {
    behavior=async input=>{
      if(surface==='neural'){assert.equal(input.publicResearchMode,'neural_first');assert.match(input.prompt,/current map receipts and canonical records first/);}
      else if(surface==='map'){assert.equal(input.publicResearchMode,'map_first');assert.match(input.prompt,/current captured map and layer state first/);}
      else assert.match(input.prompt,/native public web search is the default for public non-news research and relevant news enrichment/);
      assert.doesNotMatch(input.prompt,/Never browse URLs directly|Cite every factual paragraph with returned IDs/);
      if(surface==='intel') assert.ok(input.developerInstructions?.includes(INTEL_OPERATING_CONTRACT));
      return 'A source-local transformation needs no forced search.';
    };
    const events:ResearchEvent[]=[];
    await service.runFeed({surface,engine:'codex',model:'fixture',requestKey:randomUUID(),question:'Research official product documentation',selectedIds:[],...(surface==='map'?{mapContextId}:{})},event=>events.push(event),new AbortController().signal);
    assert.equal((events.at(-1) as {state:string}).state,'completed',surface);
  }
  // Selected app context is not a mandate to cite it in an unrelated public answer.
  for (const test of [
    {receipt:true,state:'completed',answer:'External facts [Official docs](https://example.com/docs)',expected:'completed'},
    {receipt:false,state:'completed',answer:'Claim [Official docs](https://example.com/docs)',expected:'failed'},
    {receipt:true,state:'failed',answer:'Claim [Official docs](https://example.com/docs)',expected:'failed'},
    {receipt:true,state:'completed',answer:'Unknown app citation [C999] [Source](https://example.com/docs)',expected:'failed'},
    {receipt:true,state:'completed',answer:'A claim without any citation.',expected:'failed'},
  ]) {
    behavior=async input=>{if(test.receipt)input.onNativeWebSearch?.({id:'native-fixture',tool:'codex_web_search',summary:'Public query',state:test.state as 'completed'|'failed'});return test.answer;};
    const events:ResearchEvent[]=[];
    await service.runFeed({surface:'intel',engine:'codex',model:'fixture',requestKey:randomUUID(),question:'Find governing public documentation',selectedIds:['prior-report']},event=>events.push(event),new AbortController().signal);
    assert.equal((events.at(-1) as {state:string}).state,test.expected);
  }
  behavior=async input=>{assert.match(input.prompt,/No connected-account sources/);assert.match(input.prompt,/native public web search remains available/);return 'Fixture answer.';};
  const events:ResearchEvent[]=[];
  await service.run({engine:'codex',model:'fixture',requestKey:'external-public-'+randomUUID(),question:'Research an outside topic',scope:{providers:[],dateFrom:'2026-10-01',dateTo:'2026-10-06',allowExternalProcessing:true}},event=>events.push(event),new AbortController().signal);
  assert.equal((events.at(-1) as {state:string}).state,'completed','External Apps Research shares the public routing policy');
} finally {await service.dispose();index.close();}
console.log('Native web routing reconciles all ten profiles and five Ask surfaces; original fieldcraft, private scope, unknown-ID and real-native-receipt checks pass.');

for(const [mode,marker,other]of [['feed_first','GLOBAL FEED RESEARCH ROUTING','NEURAL MAP RESEARCH ROUTING'],['neural_first','NEURAL MAP RESEARCH ROUTING','GLOBAL FEED RESEARCH ROUTING'],['map_first','WORLD MAP RESEARCH ROUTING','GLOBAL FEED RESEARCH ROUTING']]as const){const text=codexDeveloperInstructions({publicResearchMode:mode,tools:[]});assert.match(text,/commentary for brief meaningful progress updates/,`${mode} narrates extended work`);assert.ok(text.includes(marker));assert.ok(!text.includes(other));assert.ok(!text.includes(CODEX_PUBLIC_RESEARCH_POLICY),'A feature does not inherit a conflicting generic starting route.');}
