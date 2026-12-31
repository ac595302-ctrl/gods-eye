import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import { defaultIntelWorkflow } from '../src/shared/intelWorkflow';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';
import { CodexResearchError } from '../src/features/ask-ai/server/research/codexEngine';
const graph = defaultIntelWorkflow(); graph.deepThink = { enabled:true,count:8,model:'gpt-6-luna',effort:'xhigh' };
let execute = false, children = 0;
const engine: ResearchEngine = { id:'codex', status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Parent fixture',efforts:['low']},{id:'gpt-6-luna',name:'Luna fixture',efforts:['xhigh']}] }),login:async()=>({status:'unsupported'}),dispose:async()=>{},run:async input=>{
  if(input.developerInstructions?.includes('PARENT EVIDENCE PREPARATION ONLY'))return 'No applicable source evidence was found in this fixture.';
  if(input.developerInstructions?.includes('HOST EXPERT PLANNING ONLY')){
    assert.equal(input.model,'gpt-6-luna');assert.equal(input.effort,'xhigh');
    if(execute)await input.callTool('research_experts',{tasks:Array.from({length:8},(_,index)=>({name:'Fixture expert '+index,role:'discovery-search-scout',mission:'Inspect distinct synthetic angle '+index,citationIds:[]}))});
    return 'Planning fixture, not a child result.';
  }
  if(input.model==='gpt-6-luna'){children++;return 'This child found no additional fixture evidence.';}
  if(execute) await input.callTool('research_experts',{tasks:Array.from({length:8},(_,index)=>({name:'Fixture expert '+index,role:'discovery-search-scout',mission:'Inspect distinct synthetic angle '+index,citationIds:[]}))});
  return execute ? 'Eight host-observed fixture missions completed; there is no source evidence in this synthetic test.' : 'I claimed to use eight experts but did not call them.';
} };
const index = new FeedResearchSourceIndex();
const service = new ResearchService({engines:[engine],feedSources:index,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'fixture',invoke:async()=>{throw Error('No private tools.');}});
try {
  for(const shouldExecute of [false,true]) {
    execute=shouldExecute; const events:ResearchEvent[]=[];
    await service.runFeed({surface:'intel',engine:'codex',model:'fixture',effort:'low',requestKey:randomUUID(),question:'Create a synthetic report',selectedIds:[],intelWorkflow:graph},event=>events.push(event),new AbortController().signal);
    const last=events.at(-1);assert.equal(last?.type,'completed'); assert.equal((last as {state:string}).state,execute?'completed':'failed');
    if(!execute) assert.match((last as {error:string}).error,/host-observed expert batch/);
    else {assert.equal(events.filter(event=>event.type==='agent'&&event.agent.state==='completed'&&/^D\d+$/.test(event.agent.id)).length,8);assert.equal(events.filter(event=>event.type==='agent'&&event.agent.state==='completed'&&event.agent.id==='deep-plan').length,1);}
  }
  assert.equal(children,8);
  let prepared=0;const order:string[]=[];
  engine.prepareGoal=async(session,objective)=>{prepared++;order.push('goal');session.threadId='private-fixture-thread';session.onThreadId(session.threadId);return {objective,status:'paused',tokenBudget:null,tokensUsed:12,timeUsedSeconds:3};};
  const originalRun=engine.run;engine.run=async input=>{order.push(input.model==='gpt-6-luna'?'child':'parent');if(input.model==='gpt-6-luna')assert.equal(input.goalObjective,undefined,'Experts never inherit the saved parent goal');return originalRun(input);};
  execute=true;const events:ResearchEvent[]=[];
  await service.runFeed({surface:'intel',engine:'codex',model:'fixture',effort:'low',requestKey:randomUUID(),question:'Create a saved DeepThink objective before planning',selectedIds:[],intelWorkflow:graph},event=>events.push(event),new AbortController().signal,()=>({key:randomUUID(),onThreadId(){}}));
  assert.equal(prepared,1);assert.equal(order[0],'goal');assert.ok(events.findIndex(event=>event.type==='goal')<events.findIndex(event=>event.type==='agent'));assert.ok(events.some(event=>event.type==='goal'&&event.goal?.status==='paused'));assert.equal((events.at(-1) as any).state,'completed');assert.ok(!JSON.stringify(events).includes('private-fixture-thread'));
  const beforeFailure=children;engine.run=async input=>{if(input.developerInstructions?.includes('HOST EXPERT PLANNING ONLY'))throw new CodexResearchError('native_rate_limit');return originalRun(input);};
  const failed:ResearchEvent[]=[];await service.runFeed({surface:'intel',engine:'codex',model:'fixture',effort:'low',requestKey:randomUUID(),question:'Observe a classified planning failure',selectedIds:[],intelWorkflow:graph},event=>failed.push(event),new AbortController().signal);
  assert.equal((failed.at(-1) as any).state,'failed');assert.match((failed.at(-1) as any).error,/Too many requests were sent/);assert.doesNotMatch((failed.at(-1) as any).error,/could not prepare/);assert.equal(children,beforeFailure,'A failed planner launches no children');
} finally { await service.dispose();index.close(); }
console.log('Deep Think gateway refuses invented/omitted parallel execution and forwards eight actual child receipts on completion.');
