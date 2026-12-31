import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { ResearchEngine, ResearchEngineRun } from '../src/shared/externalResearch';
// Owner profile, 16 Nov: one publisher that did not answer within 45 s interrupted the whole background batch and blocked
// all automatic news analysis for 30 minutes. A slow or failing publisher must skip only its own article.
const root=await mkdtemp(path.join(os.tmpdir(),'gods-eye-background-slow-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const [{IntelRuntimeStore},{ResearchService},{ResearchMemoryRetention},{ReaderAnalysisStore},{BackgroundReaderAnalysis}]=await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'),import('../src/features/ask-ai/server/research/researchService'),import('../src/features/ask-ai/server/research/researchMemory'),import('../src/features/article-reader/server/analysisStore'),import('../src/features/article-reader/server/backgroundAnalysis')]);
const memory=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
const text='Mira Solano chairs the Harbor Council. The council reopened the eastern pier on October 1, 2026. '+'The public inspection report describes repaired beams and a phased reopening. '.repeat(12);
let calls=0,articlesSent=0,modelAvailable=false;
const engine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:modelAvailable?[{id:'gpt-6-luna',name:'Luna',efforts:['low','medium']}]:[]}),dispose:async()=>{},run:async(input:ResearchEngineRun)=>{
  calls++;const prompt=JSON.parse(input.prompt);articlesSent+=prompt.articles?.length||0;
  const knowledge={synopsis:'Harbor update.',entities:[],events:[],relations:[],evidence:[]};
  return JSON.stringify(prompt.articles?{articles:prompt.articles.map((row:{id:string})=>({id:row.id,knowledge}))}:{knowledge});
}} as unknown as ResearchEngine;
const service=new ResearchService({engines:[engine],memoryRetention:new ResearchMemoryRetention(memory),scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'',invoke:async()=>{throw Error('No tools');}});
const cache=new ReaderAnalysisStore(path.join(root,'analysis.sqlite'));
let fetches=0;
// The second publisher never answers in time: the same error AbortSignal.timeout raises.
const publisherText=async(source:{url:string})=>{fetches++;if(source.url.endsWith('/2')){const error=new DOMException('The operation was aborted due to timeout','TimeoutError');throw error;}return text;};
const runtime=new BackgroundReaderAnalysis({service,memory,cache,publisherText:publisherText as any,resourceAvailable:async()=>true});
service.registerBackgroundSourceWork(runtime);
let n=0;
const publication=()=>{const observed=memory.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-slow-publisher',url:`https://example.com/slow/${++n}`,title:'Harbor council update '+n,summary:'Public pier update.',publisher:'Fixture News '+n,topic:'WORLD'});
  memory.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic slow-publisher qualification.'});memory.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Test source to Memory.'});return observed;};
try{
  for(let i=0;i<3;i++)publication();
  await runtime.configure({enabled:true,model:'gpt-6-luna',effort:'low',dailyCalls:1});
  await runtime.tick();
  assert.equal(cache.usage().calls,0,'missing catalog entry does not consume a batch');
  assert.equal(calls,0);
  assert.equal(runtime.status().counts.queued,2,'prepared work stays queued');
  assert.match(runtime.status().note||'',/unavailable.*queue/i);
  modelAvailable=true;
  await service.status(undefined,'codex',true);
  await runtime.configure(cache.settings());
  const fetchesBeforeResume=fetches;
  await runtime.tick();
  const status=runtime.status();
  assert.equal(fetchesBeforeResume,3,'every article was tried');
  assert.equal(fetches-fetchesBeforeResume,2,'only prepared articles are retried');
  assert.notEqual(status.state,'blocked',`a slow publisher does not block background analysis (${status.note})`);
  assert.equal(calls,1,'the other articles still go to the model, in one batch');assert.equal(articlesSent,2);
  assert.equal(status.counts.completed,2,JSON.stringify(status.counts));
  assert.equal(status.counts.unavailable,1,'only the slow article is skipped');
  assert.equal(status.counts.interrupted||0,0,'no prepared article is thrown away');
  const skipped=status.recent.find(item=>item.state==='unavailable');assert.match(skipped?.error||'',/could not be read.*timeout/);
  console.log('backgroundReaderSlowPublisher ok',JSON.stringify(status.counts));
}finally{await runtime.dispose();await rm(root,{recursive:true,force:true});}
