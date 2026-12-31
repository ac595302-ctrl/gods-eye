import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { ResearchEngine, ResearchEngineRun } from '../src/shared/externalResearch';
const root=await mkdtemp(path.join(os.tmpdir(),'gods-eye-reader-selection-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const [{IntelRuntimeStore},{ResearchService},{ResearchMemoryRetention},{ReaderAnalysisStore,readerAnalysisKey},{BackgroundReaderAnalysis},{sourceJobQuotaAvailable}]=await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'),import('../src/features/ask-ai/server/research/researchService'),import('../src/features/ask-ai/server/research/researchMemory'),import('../src/features/article-reader/server/analysisStore'),import('../src/features/article-reader/server/backgroundAnalysis'),import('../src/features/ask-ai/server/research/sourceJobQuota')]);
const memory=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
const text='Mira Solano chairs the Harbor Council. The council reopened the eastern pier on October 1, 2026. '+ 'The public inspection report describes repaired beams and a phased reopening. '.repeat(12);
const blocked=new Set<string>();
let calls=0,fetches=0,held=false,cancelled=false,quota:boolean|undefined;let release:(()=>void)|undefined;
const engine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Luna',efforts:['low','medium']}]}),dispose:async()=>{},run:async(input:ResearchEngineRun)=>{
  calls++;quota=input.minimumRemainingPercent===5;
  if(held)await new Promise<void>((resolve,reject)=>{release=resolve;input.signal.addEventListener('abort',()=>{cancelled=true;reject(Error('cancelled'));},{once:true});});
  const full={strategicImpact:['Reopening could shorten deliveries; inference.'],entityRadar:[{name:'Mira Solano',type:'person',description:'Reported chair.'}],chronology:[],threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Not assessed.',secondaryRisks:[],mitigation:'Verify the report.'},knowledge:{synopsis:'The council reopened the pier.',entities:[{localRef:'council',name:'Harbor Council',type:'organization',role:'Port authority',evidenceRefs:['e1']},{localRef:'mira',name:'Mira Solano',type:'person',role:'Harbor Council chair',identifiers:[{scheme:'wikidata',value:'Q999999998'}],evidenceRefs:['e1'],confidence:.99},{localRef:'invented',name:'Fictional Stranger',type:'person',evidenceRefs:['e1']}],events:[{localRef:'opening',label:'Eastern pier reopening',description:'The council reopened the eastern pier.',time:'October 1, 2026',status:'reported',participantRefs:[{entityRef:'mira',role:'chair'}],evidenceRefs:['e2']}],connections:[{localRef:'chairs',sourceRef:'mira',targetRef:'council',predicate:'chairs',direction:'directed',context:'The source identifies the council chair.',evidenceRefs:['e1']}],evidence:[{localRef:'e2',quote:'The council reopened the eastern pier on October 1, 2026.',sourceField:'body',supports:['opening']},{localRef:'e1',quote:'Mira Solano chairs the Harbor Council.',sourceField:'body',supports:['mira']}]}};
  const prompt=JSON.parse(input.prompt);return JSON.stringify(prompt.articles?{articles:prompt.articles.map((row:{id:string})=>({id:row.id,knowledge:full.knowledge}))}:full);
}} as unknown as ResearchEngine;
const service=new ResearchService({engines:[engine],memoryRetention:new ResearchMemoryRetention(memory),scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'',invoke:async()=>{throw Error('No tools');}});
let cache=new ReaderAnalysisStore(path.join(root,'analysis.sqlite'));
let runtime=new BackgroundReaderAnalysis({service,memory,cache,publisherText:async(source:{url:string})=>{fetches++;if(blocked.has(source.url))return '';return text;},resourceAvailable:async()=>true});
service.registerBackgroundSourceWork(runtime);
let n=0;
function publication() {
  const observed=memory.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-background-reader',url:`https://example.com/background/${++n}`,title:'Harbor council update '+n,summary:'Public pier update.',publisher:'Fixture News',topic:'WORLD'});
  memory.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic background qualification.'});
  memory.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Test source to Reader to Memory.'});
  return observed;
}
try {
  const reference=(item:any)=>item.revision.id as string;
  const a=publication(),b=publication(),other=publication();
  const ids=[reference(a),reference(b)];
  // Background analysis stays off throughout.
  assert.equal(runtime.status().settings.enabled,false);
  await runtime.tick();assert.equal(calls,0,'nothing runs without an explicit send');

  // The preview is free.
  const preview=runtime.selectionPreview(ids);
  assert.deepEqual({total:preview.total,toAnalyse:preview.toAnalyse,alreadyAnalysed:preview.alreadyAnalysed,unavailable:preview.unavailable,batches:preview.batches},{total:2,toAnalyse:2,alreadyAnalysed:0,unavailable:0,batches:1});
  assert.equal(preview.withinDailyBudget,true);
  assert.equal(calls,0);assert.equal(fetches,0,'a preview reads no publisher and calls no model');
  assert.equal(runtime.selectionPreview(['news_revision_missing']).unavailable,1);

  // The send analyses exactly the selection, with background analysis still off.
  assert.equal(runtime.selectionStart(ids).queued,2);
  await runtime.tick();
  assert.equal(calls,1,'one batch for the selection');assert.equal(fetches,2,'only selected articles are read');
  const done=runtime.selectionProgress(ids);assert.equal(done.done,2);assert.equal(done.active,false);
  assert.ok(memory.readReaderAnalysis({revisionId:ids[0]}),'results are retained on the canonical revision');
  assert.ok(memory.listWorldMemoryObjects({query:'Mira Solano',limit:20,policyProfile:'investigative'}).objects.some(row=>row.kind==='entity'),'and projected for the map');
  assert.equal(memory.readReaderAnalysis({revisionId:reference(other)}),null,'an unselected article is untouched');
  await runtime.tick();assert.equal(calls,1,'nothing further runs');

  // No repeat spend.
  assert.equal(runtime.selectionPreview(ids).toAnalyse,0);
  assert.equal(runtime.selectionStart(ids).done,2);await runtime.tick();assert.equal(calls,1);

  // One blocked publisher costs nothing and does not sink the rest.
  const c=publication(),d=publication();blocked.add(memory.readerAnalysisSources({revisionId:reference(c)})[0].url);
  runtime.selectionStart([reference(c),reference(d)]);await runtime.tick();assert.equal(calls,2);
  const partial=runtime.selectionProgress([reference(c),reference(d)]);assert.equal(partial.done,1);assert.equal(partial.unavailable,1);

  // Cancel stops queued work.
  const e=publication();runtime.selectionStart([reference(e)]);
  const stopped=await runtime.selectionCancel([reference(e)]);assert.equal(stopped.active,false);assert.equal(stopped.queued,0);
  await runtime.tick();assert.equal(calls,2,'a cancelled article is not analysed');

  // A restart never resumes spending by itself.
  const f=publication();runtime.selectionStart([reference(f)]);
  await runtime.dispose();
  cache=new ReaderAnalysisStore(path.join(root,'analysis.sqlite'));
  runtime=new BackgroundReaderAnalysis({service,memory,cache,publisherText:async()=>{fetches++;return text;},resourceAvailable:async()=>true});
  await runtime.tick();assert.equal(calls,2,'queued selection does not run after a restart without a new click');
  assert.equal(runtime.selectionProgress([reference(f)]).queued,1,'it stays visible');
  runtime.selectionStart([reference(f)]);await runtime.tick();assert.equal(calls,3,'a new explicit send runs it');

  // Daily budget holds for explicit sends too.
  cache.configure({...cache.settings(),dailyCalls:cache.usage().calls});
  const g=publication();
  assert.equal(runtime.selectionPreview([reference(g)]).withinDailyBudget,false,'the preview warns before spending');
  runtime.selectionStart([reference(g)]);await runtime.tick();
  assert.equal(calls,3,'an exhausted budget blocks the batch');assert.equal(runtime.selectionProgress([reference(g)]).queued,1);
  assert.match(runtime.status().note,/budget/i);
  console.log('Explicit selection enrichment: free preview, selected articles only, budgets, cancel, no restart spend, partial failure.');
} finally { await service.dispose(); memory.close(); await rm(root,{recursive:true,force:true}); }
