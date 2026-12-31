import assert from 'node:assert/strict';
import express from 'express';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {resolveWorldMemoryPolicyEnvelope} from '../src/features/unified-memory/runtime/worldMemoryEngine';
import {parseUnifiedMemorySearchInput,unifiedMemorySearch,registerUnifiedMemorySearchRoute,readModelEligibleMemoryObjects} from '../src/platform/memory/server/search/unifiedMemorySearch';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-model-use-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')),reader=new WorldMemoryReadService(store);
try{
 // An explicit 'prohibited' request on a restricted record is never widened.
 assert.equal(resolveWorldMemoryPolicyEnvelope({sensitivity:'restricted',policy:{modelProcessing:'prohibited'}} as any).modelProcessing,'prohibited');
 assert.equal(resolveWorldMemoryPolicyEnvelope({sensitivity:'restricted',policy:{modelProcessing:'allowed'}} as any).modelProcessing,'local_only');
 assert.equal(resolveWorldMemoryPolicyEnvelope({sensitivity:'internal',policy:{modelProcessing:'local_only'}} as any).modelProcessing,'local_only');

 const source=(id:string,modelProcessing:'allowed'|'local_only'|'prohibited',sensitivity:'internal'|'sensitive'|'restricted'='internal')=>{
  store.ingestWorldMemoryEnvelopeV2({schemaVersion:2,producerId:'research-source-retain',originClass:'raw_observation',idempotencyKey:'model-use:'+id,
   packet:{id,title:'Source '+id,sourceApp:'files',sourceKind:'app_data',scopeKey:'model-use:'+id,sensitivity,text:'Harbor pier evidence '+id,
    metadata:{},policy:{retention:'indefinite',exportPolicy:'restricted',modelProcessing,piiClassification:'possible'}}} as any,{clientSubmission:false});
  return id;
 };
 const record=(id:string,sources:string[],sensitivity='internal')=>{
  store.upsertWorldMemoryObject({id,kind:'evidence',subtype:'memo',displayLabel:'Harbor pier '+id,sensitivity} as any);
  for(const sourceId of sources)store.upsertWorldMemoryObject({id,kind:'evidence',subtype:'memo',displayLabel:'Harbor pier '+id,sensitivity} as any,{sourceId,role:'supports'});
 };
 record('allowed',[source('wm_mu_allowed','allowed')]);
 record('local',[source('wm_mu_local','local_only')]);
 record('private-local',[source('wm_mu_private_local','local_only','sensitive')]);
 record('prohibited',[source('wm_mu_prohibited','prohibited')]);
 record('restricted-source',[source('wm_mu_restricted','allowed','restricted')]);
 record('mixed',['wm_mu_allowed','wm_mu_prohibited']);
 record('operator',[]);
 record('owned-assertion',[]);
 record('held-source',[source('wm_mu_held','allowed')]);
 const db=(store as any).db;
 db.prepare("UPDATE intel_world_memory_objects SET canonical_key='operator-entity:'||id WHERE id='owned-assertion'").run();
 db.prepare("UPDATE intel_world_memory_sources SET quarantine_status='quarantined' WHERE id='wm_mu_held'").run();
 record('restricted-object',[],'restricted');
 const ids=(input:Record<string,unknown>)=>store.listWorldMemoryObjects({subtypes:['memo'],limit:100,policyProfile:'operator-catalog',...input} as any).objects.map(row=>row.id).sort();
 assert.ok(ids({}).includes('prohibited')&&ids({}).includes('restricted-object'),'operator display is unchanged');
 assert.ok(ids({}).includes('owned-assertion'),'local editor records remain browsable by the operator');
 // Owner, 3 Dec 2026: local_only no longer keeps the app's own records from cloud models; a private (sensitive) local_only
 // source still does, and 'prohibited' and restricted sources stay out of every model.
 assert.deepEqual(ids({modelUse:'cloud'}),['allowed','local','operator'],'cloud context reads local_only sources that are not private');
 assert.deepEqual(ids({modelUse:'local'}),['allowed','local','operator','private-local'],'local models also accept private local_only');
 assert.deepEqual((await reader.catalog({subtypes:['memo'],limit:100,policyProfile:'operator-catalog',modelUse:'cloud'} as any)).objects.map(row=>row.id).sort(),['allowed','local','operator'],'read worker forwards the filter');

 // The shared search applies it to both lanes and accepts it from request JSON.
 assert.equal(parseUnifiedMemorySearchInput({query:'pier',modelUse:'cloud'}).modelUse,'cloud');
 assert.equal(parseUnifiedMemorySearchInput({query:'pier',modelUse:'everything'}).modelUse,undefined);
 const seen:Record<string,unknown>[]=[];
 const result=await unifiedMemorySearch({
  catalog:async query=>{seen.push(query);return store.listWorldMemoryObjects(query as any);},
  resolveRedirects:ids=>new Map(ids.map(id=>[id,id])),
  semantic:{enabled:true,search:async()=>['prohibited','private-local','local','allowed'].map(objectId=>({objectId,sourceId:'',score:.9,matches:[]})),similar:()=>[]},
 },{query:'Harbor pier',modelUse:'cloud',policyProfile:'operator-catalog',subtypes:['memo']});
 assert.ok(seen.length>=2&&seen.every(query=>query.modelUse==='cloud'),'keyword and meaning re-reads carry modelUse');
 assert.deepEqual(result.hits.map(hit=>hit.object.id).sort(),['allowed','local','operator'],'meaning hits follow the same rule: private local_only and prohibited stay out');
 // Build parent revalidation uses the real current-policy worker and source/record boundary.
 registerUnifiedMemorySearchRoute(express(),(_q,_s,next)=>next(),{catalog:(query,signal)=>reader.catalog(query as any,signal),resolveRedirects:ids=>new Map(ids.map(id=>[id,id]))});
 const controller=new AbortController();
 assert.deepEqual((await readModelEligibleMemoryObjects(['allowed','prohibited'],controller.signal,{provenance:{apps:['files']},objectIds:['allowed']}))?.map(row=>row.id),['allowed']);
 assert.deepEqual(await readModelEligibleMemoryObjects(['allowed'],controller.signal,{provenance:{apps:['global-feed']}}),[],'wrong origin cannot be a refinement parent');
 assert.deepEqual(await readModelEligibleMemoryObjects(['allowed'],controller.signal,{objectIds:[]}),[],'empty exact boundary cannot reuse an old source');
 // Strict Desk grants apply to model uses only. No user-provided receiver in generic search.
 const grant=db.prepare(`UPDATE intel_world_memory_sources SET scope_key=?,source_app=?,source_kind=?,
   metadata_json=json_set(metadata_json,'$.policyEnvelope.allowedApplications',json(?)) WHERE id=?`);
 record('desk-stock',[source('wm_mu_stock','allowed')]);
 record('desk-sports',[source('wm_mu_sports','allowed')]);
 const stock=(apps:unknown)=>grant.run('stock-desk','stock-desk','market_context',JSON.stringify(apps),'wm_mu_stock');
 stock(['stock-desk','neural-map']);
 grant.run('sports-desk','global-feed','feed_item',JSON.stringify(['global-feed','neural-map','desk-document-display-v1']),'wm_mu_sports');
 const visible=(modelAudience?:string)=>ids({modelUse:'cloud',modelAudience}).filter(id=>id.startsWith('desk-'));
 assert.deepEqual(visible(),[]);
 assert.deepEqual(visible('intel-search'),[]);
 assert.deepEqual(visible('global-feed'),['desk-sports']);
 assert.deepEqual(visible('stock-desk'),['desk-stock']);
 assert.deepEqual(visible('neural-map'),['desk-sports','desk-stock']);
 assert.deepEqual(visible('report-studio'),[]);
 assert.deepEqual(visible('desk-document-display-v1'),[]);
 assert.equal(parseUnifiedMemorySearchInput({query:'pier',modelUse:'cloud',modelAudience:'stock-desk'}).modelAudience,undefined);
 const {NeuralResearchSources}=await import('../src/features/ask-ai/server/research/neuralSources');
 const rootSources=new NeuralResearchSources(store),sports=rootSources.forAudience('global-feed');
 const markets=rootSources.forAudience('stock-desk');
 assert.equal(rootSources.read('desk-stock',{}),null);
 assert.ok(markets.read('desk-stock',{}));
 assert.equal(sports.read('desk-stock',{}),null);
 assert.ok(sports.read('desk-sports',{}));
 assert.equal(markets.read('desk-sports',{}),null);
 // A live Desk citation is a transport-only proof of the published excerpt.
 const {DeskCitationAccess}=await import('../src/features/ask-ai/server/research/deskCitationAccess');
 const {ResearchMemoryRetention}=await import('../src/features/ask-ai/server/research/researchMemory');
 const {ResearchService}=await import('../src/features/ask-ai/server/research/researchService');
 const {rememberDeskAccess,deskCitationRequest}=await import('../src/features/ask-ai/ui/research/deskCitationFrame');
 const retention=new ResearchMemoryRetention(store);
 const held=markets.candidates(['desk-stock'],{})!.objects[0]!;
 const receipt=retention.observeMemoryRead(new Map(),held.id,held.revision);
 assert.ok(receipt);
 const cite={id:'C1',provider:'memory' as const,remoteId:held.id,title:held.displayLabel};
 const event={type:'citation' as const,citation:cite};
 let now=1000;
 const access=new DeskCitationAccess(()=>now);
 const issue=()=>{
   access.publish(cite,held,receipt!,'stock-desk',access.scope({}),'test',true);
   const frame=access.frame(event);
   if(!('deskAccess' in frame))throw Error('missing ticket');
   assert.ok(!('deskAccess' in access.frame(event)),'frame sidecar is emitted once');
   assert.ok(!JSON.stringify(event).includes(frame.deskAccess.key));
   rememberDeskAccess(cite,frame.deskAccess);
   const body={id:held.id,scope:{},...deskCitationRequest(cite)};
   assert.deepEqual(deskCitationRequest(structuredClone(cite)),{},'history never inherits a ticket');
   if(!body.deskAccess)throw Error('missing client sidecar');
   return {...body,deskAccess:body.deskAccess};
 };
 const firstAccess=issue();
 const open=(input=firstAccess,pane:'memory'|'neural'='memory',session='test')=>access.read(input,pane,session,rootSources,retention);
 const page=open();
 assert.ok(page?.deskExcerpt);
 assert.equal(page.object.id,held.id);
 assert.deepEqual(page.peers,[]);
 assert.equal(page.object.sourceUrl,undefined);
 assert.equal(page.textPage.nextOffset,null);
 assert.equal(open({...firstAccess,id:'desk-sports'}),null);
 assert.equal(open({...firstAccess,scope:{objectIds:[held.id]}}),null);
 assert.equal(open({...firstAccess,deskAccess:{...firstAccess.deskAccess,citationId:'C2'}}),null);
 assert.equal(open(firstAccess,'neural'),null);
 assert.equal(open(firstAccess,'memory','other-session'),null);
 now+=300_001;
 assert.equal(open(),null);
 const oldest=issue();
 for(let n=0;n<256;n++)issue();
 assert.equal(open(oldest),null);
 const revoked=issue();
 stock(['stock-desk']); // same app and visible title but a different grant
 assert.equal(open(revoked),null);
 stock(['stock-desk','neural-map']);
 assert.equal(open(revoked),null,'a rejected ticket cannot revive');
 const closed=issue();
 access.clear();
 assert.equal(open(closed),null);

 // Real publication and click with synthetic engine and no network.
 const {FeedResearchSourceIndex}=await import('../src/features/ask-ai/server/research/feedSources');
 const stubFeed=new FeedResearchSourceIndex(':memory:');
 const frames:any[]=[];
 const service=new ResearchService({feedSources:stubFeed,engines:[{id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,
   models:[{id:'fixture',name:'Fixture',efforts:[]}]}),login:async()=>({status:'unsupported'}),dispose:async()=>{},
   run:async run=>{
     const found=await run.callTool('neural_search',{}) as any;
     const object=found.objects.find((item:any)=>item.id===held.id);
     assert.ok(object);
     assert.ok(!JSON.stringify(found).includes('deskAccess'));
     return 'The retained observation is a fixture ['+object.citationId+'].';
   }}],neuralSources:rootSources,memoryRetention:retention,
   scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'session',
   invoke:async()=>{throw Error('No provider access.');}});
 try{
   const scope={objectIds:[held.id]};
   await service.runFeed({surface:'neural',engine:'codex',model:'fixture',requestKey:crypto.randomUUID(),selectedIds:[],
     question:'Inspect this selected record',neuralScope:scope},event=>frames.push(service.citationFrame(event)),new AbortController().signal);
   const frame=frames.find(item=>item.type==='citation'&&item.citation.remoteId===held.id);
   assert.ok(frame?.deskAccess?.key);
   assert.ok(!JSON.stringify(frame.citation).includes(frame.deskAccess.key));
   const raw={id:held.id,scope,deskAccess:{key:frame.deskAccess.key,citationId:frame.citation.id}};
   assert.equal(service.readNeuralCitation(raw,'neural').object.id,held.id);
   assert.throws(()=>service.readNeuralCitation(raw,'memory'));
   assert.throws(()=>service.readNeuralCitation({...raw,textOffset:1},'neural'));
   assert.throws(()=>service.readNeuralCitation({id:held.id,scope},'neural'));
   stock([]);
   assert.throws(()=>service.readNeuralCitation(raw,'neural'));
 }finally{await service.dispose();stubFeed.close();}
 stock(['stock-desk','neural-map']);
 // A retained result can be cited by another analysis. A closed audience
 // must not be widened by this new source or by the MCP identity read.
 const via=(child:string,parent:string,apps?:string[])=>{
   const [current]=store.parentRecordPolicies([parent]);
   if(!current.live)throw Error('missing fixture');
   const pin={objectId:parent,revision:current.revision,sources:current.sources.map(({sourceId,version})=>({sourceId,version}))};
   db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.parentRecords',json(?)) WHERE id=?").run(JSON.stringify([pin]),child);
   if(apps)db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.allowedApplications',json(?)) WHERE id=?").run(JSON.stringify(apps),child);
 };
 record('analysis-1',[source('wm_mu_result_1','allowed')]);
 record('analysis-2',[source('wm_mu_result_2','allowed')]);
 const recipients=['stock-desk','neural-map','external-apps'];
 via('wm_mu_result_1','desk-stock',recipients);
 via('wm_mu_result_2','analysis-1',recipients);
 const analyses=(modelAudience?:string)=>ids({modelUse:'cloud',modelAudience}).filter(id=>id.startsWith('analysis-'));
 assert.deepEqual(analyses(),[]);
 assert.deepEqual(analyses('neural-map'),['analysis-1','analysis-2']);
 assert.deepEqual(analyses('global-feed'),[]);
 assert.equal(store.parentRecordPolicies(['analysis-2'],{completeSourceBudget:2000,cloudAudience:'external-apps'})[0].live,false);
 const nestedAccess=new DeskCitationAccess(()=>now);
 const nested=markets.candidates(['analysis-2'],{})!.objects[0]!;
 const reading=new Map();
 const nestedReceipt=retention.observeMemoryRead(reading,nested.id,nested.revision);
 assert.ok(nestedReceipt,'an allowed derived citation can display its own excerpt');
 const derivedCitation={...cite,remoteId:nested.id,title:nested.displayLabel};
 nestedAccess.publish(derivedCitation,nested,nestedReceipt,'stock-desk',nestedAccess.scope({}),'test',false);
 const output=nestedAccess.frame({type:'citation',citation:derivedCitation});
 if(!('deskAccess' in output))throw Error('missing derived proof');
 const readNested=()=>nestedAccess.read({id:nested.id,scope:{},deskAccess:{key:output.deskAccess.key,citationId:derivedCitation.id}},
    'memory','test',rootSources,retention);
 assert.equal(readNested()?.object.id,nested.id);
 stock(['stock-desk','neural-map','external-apps']);
 assert.equal(readNested(),null,'a different ancestor grant requires a new turn even when it still allows this desk');
 const keepNested=()=>retention.retainCompleted({surface:'stock-desk',modelAudience:'stock-desk',engine:'synthetic',model:'no-network',
   question:'Compare these editions',answer:'A test answer [C1].',observedMemory:reading,evidence:[{citation:derivedCitation,excerpt:'Synthetic fixture.',coverage:'canonical_catalog_preview'}]});
 assert.equal(keepNested().status,'skipped','a changed parent cannot enter a saved answer');
 assert.equal(retention.observeMemoryRead(reading,nested.id,nested.revision),undefined);
 assert.equal(reading.get(nested.id),null,'do not save an analysis over two different parent editions');
 nestedAccess.clear();
 assert.equal(store.parentRecordPolicies(['analysis-2'],{completeSourceBudget:2000,cloudAudience:'external-apps'})[0].live,true);
 db.prepare("DELETE FROM intel_world_memory_object_sources WHERE object_id='desk-stock' AND source_id='wm_mu_stock'").run();
 assert.deepEqual(analyses('neural-map'),[],'detached parent source denies an indirect read');
 store.upsertWorldMemoryObject({id:'desk-stock',kind:'evidence',subtype:'memo',displayLabel:'Harbor pier desk-stock',sensitivity:'internal'} as any,{sourceId:'wm_mu_stock',role:'supports'});
 via('wm_mu_result_1','desk-stock',['neural-map']);
 assert.deepEqual(analyses('stock-desk'),[],'a narrower inherited grant applies throughout');
 assert.deepEqual(analyses('neural-map'),['analysis-1','analysis-2']);
 stock([]);
 assert.deepEqual(analyses('neural-map'),[],'withdrawal with unchanged content');
 stock(['neural-map']);
 db.prepare("UPDATE intel_world_memory_sources SET content_hash='new' WHERE id='wm_mu_stock'").run();
 assert.deepEqual(analyses('neural-map'),[],'old edition');
 const replaceParents=db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.parentRecords',json(?)) WHERE id=?");
 const repeated=(count:number,id:string)=>JSON.stringify(Array.from({length:count},()=>({sources:[{sourceId:id,version:store.getWorldMemorySourceById(id)!.contentHash}]})));
 replaceParents.run(repeated(100,'wm_mu_allowed'),'wm_mu_result_1');
 replaceParents.run(repeated(50,'wm_mu_result_1'),'wm_mu_result_2');
 const started=performance.now();
 assert.deepEqual(analyses('neural-map'),['analysis-1'],'a wide shared graph cannot queue unbounded expansion');
 assert.equal(store.parentRecordPolicies(['analysis-2'],{observeInputs:true})[0].live,false);
 console.log('Shared graph 50 × 100 receipt guard in ms',Math.round(performance.now()-started));
 via('wm_mu_result_2','analysis-1');
 via('wm_mu_result_1','analysis-2');
 assert.deepEqual(analyses('neural-map'),[],'circular receipts fail closed');
 db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.parentRecords',json(?)) WHERE id='wm_mu_result_1'").run(JSON.stringify(['not a receipt']));
 assert.deepEqual(analyses('neural-map'),[],'bad lineage never halts unrelated reads');
 replaceParents.run('{}','wm_mu_result_1');
 assert.equal(store.parentRecordPolicies(['analysis-1'],{observeInputs:true})[0].live,false,'a malformed root is not a source with no inputs');
 assert.deepEqual(analyses('neural-map'),[],'bad nested shape fails closed');
 stock([]);
 assert.equal(markets.read('desk-stock',{}),null,'grant withdrawal applies to an existing reader');
 assert.ok(ids({}).includes('desk-stock'),'ordinary local browsing is unchanged');
 stock(['stock-desk',null]);
 assert.deepEqual(visible('stock-desk'),[],'malformed list does not qualify');
 console.log('Model-context policy filter: restricted, prohibited and private local-only records stay out of cloud model search; other local-only records are read; local and operator reads unchanged.');
}finally{reader.close();store.close();await rm(root,{recursive:true,force:true});}
