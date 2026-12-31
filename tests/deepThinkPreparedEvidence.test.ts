import assert from 'node:assert/strict';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import {defaultIntelWorkflow} from '../src/shared/intelWorkflow';
import type {ResearchEngine,ResearchEvent} from '../src/shared/externalResearch';
const index=new FeedResearchSourceIndex(':memory:');
index.register([{id:'basis',title:'Fictional basis',source:'Synthetic fixture',link:'https://example.test/basis',pubDate:'2026-10-01',contentSnippet:'An indexed candidate, not a publisher read.'}]);
index.read=async()=>({text:'Inspected fictional basis: two supplied prototypes passed; no per-prototype identity is supplied.',coverage:'publisher_page_excerpt'});
const graph=defaultIntelWorkflow();graph.deepThink={enabled:true,count:8,model:'gpt-6-luna',effort:'xhigh'};
const order:string[]=[],events:ResearchEvent[]=[];let children=0;
const engine:ResearchEngine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'parent',name:'Parent',efforts:[]},{id:'gpt-6-luna',name:'Luna',efforts:['xhigh']}]}),login:async()=>({status:'unsupported'}),dispose:async()=>{},run:async input=>{
  if(input.developerInstructions?.includes('PARENT EVIDENCE PREPARATION ONLY')){
    assert.equal(input.model,'gpt-6-luna');assert.equal(input.effort,'xhigh');
    order.push('prepare');assert.ok(!input.tools.some(tool=>/research_experts|research_ui|research_plugin/.test(tool.name)));
    await assert.rejects(()=>input.callTool('research_ui',{action:'panel',mode:'expand'}),/only advertised read tools/);
    const search=await input.callTool('feed_search',{query:'Fictional basis'}) as any;
    const read=await input.callTool('feed_read',{id:search.sources[0].id}) as any;
    assert.equal(read.source.coverage,'publisher_page_excerpt');assert.equal(read.source.citationId,'C1');return 'Internal coverage only.';
  }
  if(input.developerInstructions?.includes('HOST EXPERT PLANNING ONLY')){
    order.push('plan');assert.match(input.prompt,/publisher_page_excerpt/);
    await input.callTool('research_experts',{tasks:Array.from({length:8},(_,i)=>({name:'Expert '+i,role:'source-evidence-verifier',mission:'Inspect the supplied fictional source for angle '+i,citationIds:['C1']}))});return 'Plan recorded';
  }
  if(input.model==='gpt-6-luna'){
    order.push('child');children++;assert.match(input.prompt,/Inspected fictional basis/);assert.match(input.prompt,/publisher_page_excerpt/);assert.match(input.prompt,/"id":"C1"/);return 'The fictional source supplies an aggregate, not individual results.';
  }
  order.push('synthesize');assert.match(input.prompt,/HOST-OBSERVED DEEP THINK RESULTS/);assert.match(input.prompt,/Host-inspected parent evidence/);return 'The supplied fictional basis records an aggregate outcome, not individually identified passing prototypes [C1].';
}};
const service=new ResearchService({engines:[engine],feedSources:index,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'prepared-fixture',invoke:async()=>{throw Error('No private actions');}});
let fixtureError:unknown;const exercise=engine.run;engine.run=async input=>{try{return await exercise(input);}catch(error){fixtureError=error;throw error;}};
try{
  await service.runFeed({surface:'intel',engine:'codex',model:'parent',question:'Inspect the fictional basis before preparing my report',selectedIds:[],requestKey:crypto.randomUUID(),intelWorkflow:graph,allowUiControl:true},event=>events.push(event),new AbortController().signal);
  assert.ifError(fixtureError);assert.equal((events.at(-1) as any).state,'completed',JSON.stringify(events.at(-1)));assert.equal(children,8);
  assert.deepEqual(order.slice(0,2),['prepare','plan']);assert.equal(order.at(-1),'synthesize');
  assert.ok(events.some(event=>event.type==='agent'&&event.agent.id==='deep-context'&&event.agent.state==='completed'));
  assert.equal(events.filter(event=>event.type==='ui').length,0);
}finally{await service.dispose();index.close();}
console.log('DeepThink prepares inspected bounded evidence before planning/children, preserves coverage in synthesis, and disallows action/delegation tools during preparation.');
