import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ResearchCitation, ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';
import { priorPublicEvidence } from '../src/features/ask-ai/server/research/priorEvidence';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';

const prior: ResearchCitation = {id:'C8',provider:'news',remoteId:'earlier',title:'Earlier public finding',url:'https://example.com/earlier',date:'2026-10-01'};
test('public receipt continuity never revives private sources or ambiguous legacy IDs',()=>{
  const privateSource = {id:'C19',provider:'gmail' as const,remoteId:'private',title:'Private secret'};
  const result=priorPublicEvidence([prior,privateSource]);
  assert.equal(result.highWater,19); assert.deepEqual(result.sources,[prior]);
  assert.deepEqual(priorPublicEvidence([prior,{...prior,remoteId:'other-legacy-record'}]).sources,[]);
  assert.deepEqual(priorPublicEvidence([prior,{...prior,date:'2026-10-02'}]).sources,[],'an earlier legacy ID cannot silently change publication date');
});
test('follow-up source IDs survive, new reads cannot collide, invented citations still fail and scene mode reaches the engine',async()=>{
  const index=new FeedResearchSourceIndex(':memory:');
  index.register([{id:'new-story',title:'New report',source:'Fixture',link:'https://example.com/new',pubDate:'2026-10-09',contentSnippet:'New public finding'}]);
  let response='Earlier finding [C8].', received='',developer='';
  const engine:ResearchEngine={id:'codex',login:async()=>({status:'unsupported'}),dispose:async()=>{},status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:[]}]}),run:async input=>{received=input.prompt;developer=input.developerInstructions||'';return response;}};
  const service=new ResearchService({engines:[engine],feedSources:index,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'fixture',invoke:async()=>{throw Error('No private access.');}});
  const run=async(receipts:ResearchCitation[],sceneMode?:'reconstruct')=>{const events:ResearchEvent[]=[];await service.runFeed({requestKey:crypto.randomUUID(),engine:'codex',model:'fixture',question:'Make a timeline of the earlier finding.',selectedIds:[],sceneMode},event=>events.push(event),new AbortController().signal,undefined,receipts);return events;};
  try{
    let events=await run([prior],'reconstruct');
    assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));
    assert.ok(events.some(event=>event.type==='citation'&&event.citation.id==='C8'));
    assert.ok(events.some(event=>event.type==='trace'&&event.trace.tool==='historical_public_receipts'));
    assert.match(received,/historical, not newly fetched/);assert.match(developer,/SCENE RECONSTRUCTION MODE/);assert.doesNotMatch(received,/SCENE RECONSTRUCTION MODE/,'Native visual instructions are not duplicated in the user context');
    response='Invented finding [C999].';events=await run([prior]);
    assert.ok(events.some(event=>event.type==='completed'&&event.state==='failed'));
    response='Private finding [C8].';events=await run([{...prior,provider:'memory'}]);
    assert.ok(events.some(event=>event.type==='completed'&&event.state==='failed'));
    assert.doesNotMatch(received,/Earlier public finding/);
    engine.run=async input=>{const result=await input.callTool('feed_search',{query:'New report'}) as {sources:Array<{citationId:string}>};assert.equal(result.sources[0]?.citationId,'C9');return 'New report [C9], alongside the earlier finding [C8].';};
    events=await run([prior]);assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));
    assert.deepEqual(events.filter(event=>event.type==='citation').map(event=>event.citation.id).sort(),['C8','C9']);
  }finally{index.close();await service.dispose();}
});
