import assert from 'node:assert/strict';
import { extractReaderBatch } from '../src/features/article-reader/server/batchExtraction';
import type {ResearchEngine,ResearchEngineRun} from '../src/shared/externalResearch';
const inputs=['Mira Solano chairs Harbor Council.','Daniel Hart founded Cedar Tools.'].map((content,i)=>({title:'Fixture '+i,url:'https://example.com/'+i,publisher:'Fixture',model:'gpt-6-luna',effort:'low',content}));
let calls=0,request:ResearchEngineRun|undefined;
const engine={id:'codex',run:async(run:ResearchEngineRun)=>{calls++;request=run;run.onTokenUsage?.({inputTokens:100,cachedInputTokens:20,outputTokens:40,reasoningOutputTokens:0});return JSON.stringify({articles:inputs.map((input,i)=>({id:String(i),knowledge:{synopsis:input.content,entities:[{localRef:'person',name:i?'Daniel Hart':'Mira Solano',type:'person',evidenceRefs:['quote']},{localRef:'injected',name:i?'Mira Solano':'Daniel Hart',type:'person',evidenceRefs:['foreign']}],evidence:[{localRef:'quote',quote:input.content,sourceField:'body',supports:['person']},{localRef:'foreign',quote:inputs[1-i].content,sourceField:'body',supports:['injected']}]}}))});}} as unknown as ResearchEngine;
const status={id:'codex' as const,installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Luna',efforts:['low','medium']}]};
const batch=await extractReaderBatch(inputs,engine,status,new AbortController().signal);
assert.equal(calls,1);assert.equal(batch.results.length,2);assert.equal(batch.execution.usage?.inputTokens,100);
for(const [i,result]of batch.results.entries()){
 assert.ok(result);assert.equal(result.analysisDepth,'extraction');assert.equal(result.threatMatrix.riskLevel,'UNKNOWN');assert.equal('usage'in result.execution,false,'batch tokens must not be counted once per article');
 assert.ok(result.knowledge.evidence.some(e=>e.verified&&e.quote===inputs[i].content));
 assert.ok(result.knowledge.evidence.filter(e=>e.verified).every(e=>inputs[i].content.includes(e.quote)),'no foreign article span can verify');
 const foreign=result.knowledge.entities.find(e=>e.name===(i?'Mira Solano':'Daniel Hart'));assert.ok(!foreign||foreign.evidenceIds.every(id=>!result.knowledge.evidence.find(e=>e.id===id)?.verified));
}
assert.deepEqual(request?.tools,[]);assert.equal(request?.minimumRemainingPercent,5);
await assert.rejects(extractReaderBatch([...inputs,...inputs,...inputs,...inputs,...inputs],engine,status,new AbortController().signal));
const duplicate={...engine,run:async()=>JSON.stringify({articles:[{id:'0',knowledge:{synopsis:'A'}},{id:'0',knowledge:{synopsis:'B'}}]})}as unknown as ResearchEngine;
await assert.rejects(extractReaderBatch(inputs,duplicate,status,new AbortController().signal),/exactly once/);
console.log('Batch extraction: one call, isolated evidence, aggregate cost accounting, bounds and malformed identity rejection passed.');

const partial={...engine,run:async()=>JSON.stringify({articles:[{id:'0',knowledge:{synopsis:'Valid'}},{id:'1',knowledge:{synopsis:''}}]})} as unknown as ResearchEngine;
const kept=await extractReaderBatch(inputs,partial,status,new AbortController().signal);assert.ok(kept.results[0]);assert.equal(kept.results[1],null,'one malformed result cannot discard valid paid output');
assert.match(kept.rejections[1]||'',/knowledge\.synopsis/,'an unusable article says why');assert.equal(kept.rejections[0],undefined);
// 16 Nov: harmless extras (an echoed title/url) and a long synopsis no longer make an article unusable.
const extras={...engine,run:async()=>JSON.stringify({articles:[{id:'0',title:'Fixture 0',url:'https://example.com/0',knowledge:{synopsis:'x'.repeat(1500)}},{id:'1',knowledge:{synopsis:'Valid'}}]})} as unknown as ResearchEngine;
const tolerant=await extractReaderBatch(inputs,extras,status,new AbortController().signal);
assert.ok(tolerant.results[0]&&tolerant.results[1],'extra fields are ignored');assert.ok((tolerant.results[0]!.knowledge.synopsis||'').length<=1200,'a long synopsis is trimmed');
const missing={...engine,run:async()=>JSON.stringify({articles:[{id:'0',knowledge:{synopsis:'Valid'}}]})} as unknown as ResearchEngine;
assert.equal((await extractReaderBatch(inputs,missing,status,new AbortController().signal)).rejections[1],'The reply had no entry for this article.');
console.log('Batch extraction tolerance and rejection reasons passed.');

// 22 Nov (owner): compact extraction keeps causal links the article itself states, and nothing else.
const storm='The storm closed the port. The closure delayed grain shipments for a week.';
const causal={...engine,run:async(run:ResearchEngineRun)=>{request=run;return JSON.stringify({articles:[{id:'0',knowledge:{synopsis:storm,
 events:[{localRef:'close',label:'Port closed',description:'The storm closed the port.',status:'reported',participantRefs:[],evidenceRefs:['q1']},
  {localRef:'delay',label:'Grain shipments delayed',description:'Shipments delayed for a week.',status:'reported',participantRefs:[],evidenceRefs:['q2']}],
 causalLinks:[{localRef:'c1',causeEventRef:'close',effectEventRef:'delay',mechanism:'The closure delayed shipments.',status:'asserted',modality:'observed',evidenceRefs:['q2']},
  {localRef:'c2',causeEventRef:'delay',effectEventRef:'close',mechanism:'guessed',status:'inferred',modality:'alleged',evidenceRefs:['q2']},
  {localRef:'c3',causeEventRef:'close',effectEventRef:'delay',mechanism:'if it had stayed open',status:'asserted',modality:'counterfactual',evidenceRefs:['q2']},
  {localRef:'c4',causeEventRef:'delay',effectEventRef:'close',mechanism:'no quote',status:'asserted',modality:'observed',evidenceRefs:[]}],
 evidence:[{localRef:'q1',quote:'The storm closed the port.',sourceField:'body',supports:['close']},{localRef:'q2',quote:'The closure delayed grain shipments for a week.',sourceField:'body',supports:['delay','c1']}]}},{id:'1',knowledge:{synopsis:'Valid'}}]});}} as unknown as ResearchEngine;
const withCause=await extractReaderBatch([{...inputs[0],content:storm},inputs[1]],causal,status,new AbortController().signal);
assert.match(String(request?.developerInstructions),/causalLinks:\[\{localRef,causeEventRef,effectEventRef/);assert.match(String(request?.developerInstructions),/Never infer a cause/);
assert.equal(JSON.parse(String(request?.prompt)).policy,'reader-extraction-batch/v2-causal');assert.equal(withCause.execution.policy,'reader-extraction-batch/v1','job identity is unchanged, so nothing is silently re-run');
const links=withCause.results[0]!.knowledge.causalLinks;
assert.equal(links.length,1,'only the stated, quoted, non-counterfactual link is kept: '+JSON.stringify(links));
assert.equal(links[0].status,'asserted');assert.equal(links[0].modality,'observed');assert.ok(links[0].evidenceIds.length);
const [closeEvent,delayEvent]=withCause.results[0]!.knowledge.events;assert.equal(links[0].causeEventId,closeEvent.id);assert.equal(links[0].effectEventId,delayEvent.id);
assert.deepEqual(withCause.results[1]!.knowledge.causalLinks,[],'an article without a stated cause has none');
console.log('Batch extraction keeps only causal links the article states, with quotes.');
