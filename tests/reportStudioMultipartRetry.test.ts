import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {studioReportSchema} from '../src/features/report-studio/contracts/report';
import {readRetainedStudioReport,retainStudioReport} from '../src/features/report-studio/runtime/reportMemory';
import {createReportStudioStore,REPORT_LIBRARY_KEY} from '../src/features/report-studio/runtime/reportStore';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';

const root=mkdtempSync(join(tmpdir(),'studio-parts-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(join(root,'workspace.sqlite'));
const previous=globalThis.fetch;
try{
 const id=randomUUID(),marker=String.fromCharCode(96).repeat(3);
 const report=studioReportSchema.parse({id,version:1,title:'Day one',question:'What changed?',createdAt:20,updatedAt:24,
   answer:marker+'godseye-graph-ref-v1\nchart\n'+marker,
   graphReferences:[{kind:'report',documentId:id,elementId:'chart',version:1,sealed:'q'.repeat(48)}],
   citations:Array.from({length:440},(_,i)=>({id:'C'+i,remoteId:'N'+i,provider:'news',title:'界'.repeat(900)}))});
 let initial='',namespace='',headers=0,uploads=0;
 await assert.rejects(()=>retainStudioReport(report,{
   write:async plan=>{
    assert.ok(plan.mode==='retained');
    headers++;
    return store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));
   },
   retainOriginal:async()=>{throw Error('unexpected original');},
   retainLarge:async(_id,key,body)=>{initial=body;namespace=key;throw Error('quota');},
 }),/quota/);
 const status=store.studioReportStatus(id);
 assert.ok(status.state==='available');
 const {sourceId,pin}=status;
 const hash=createHash('sha256').update(initial).digest('hex');
 const bytes=Buffer.byteLength(initial);
 assert.ok(bytes>1024*1024);
 assert.equal(store.hasPayloadManifest(sourceId,namespace),false);
 const payload=JSON.parse(initial);
 assert.throws(()=>store.retainLargeMemoryPayload(sourceId,namespace,payload,'0'.repeat(64)));
 assert.throws(()=>store.retainLargeMemoryPayload(sourceId,namespace,{...payload,id:'another'}));
 assert.equal(store.hasPayloadManifest(sourceId,namespace),false);
 let refusal=false;
 globalThis.fetch=async (url,init)=>{
   const path=String(url);
   if(path.endsWith('/studio/status'))return Response.json(store.studioReportStatus(id));
   if(path.endsWith('/studio/open')){
     if(refusal)return Response.json({error:'access withdrawn'},{status:403});
     if(!store.hasPayloadManifest(sourceId,namespace))
       return Response.json({code:'studio_body_pending',pin,sha256:hash,bytes},{status:409});
     const body=store.readLargeMemoryPayload(sourceId,namespace);
     return Response.json({pin,body,witnessSources:[sourceId],expiresAt:null});
   }
   assert.equal(path,'/api/world-memory/sources/'+sourceId+'/large-payload?namespace='+namespace);
   assert.equal(new Headers(init?.headers).get('if-match'),'"'+pin+'"');
   assert.ok(init?.body instanceof Blob);
   const text=await init.body.text();
   assert.equal(text,initial);
   ++uploads;
   store.retainLargeMemoryPayload(sourceId,namespace,JSON.parse(text),pin);
   return Response.json({namespace},{status:201});
 };
 const restart=async (draft:typeof report)=>{
   let value=JSON.stringify({version:0,state:{selected:id,reports:[draft]}});
   const controller=createReportStudioStore(()=>({
     getItem:key=>key===REPORT_LIBRARY_KEY?value:null,setItem:(key,next)=>{assert.equal(key,REPORT_LIBRARY_KEY);value=next;},
   })).getState();
   const result=await controller.retryMemory(controller.reports[0]);
   if(result.state==='committed')assert.equal(JSON.parse(value).state.bases[id].pin,pin);
   return result.state;
 };
 await assert.rejects(()=>readRetainedStudioReport(id),/missing its body/);
 assert.equal(await restart({...report,title:'Day two'}),'unconfirmed');
 refusal=true;
 assert.equal(await restart(report),'unconfirmed');
 assert.equal(uploads,0,'display, denial or mismatched draft cannot repair');
 refusal=false;
 assert.equal(await restart(report),'committed');
 assert.equal(await restart(report),'committed');
 assert.equal(headers,1);assert.equal(uploads,1);
 assert.deepEqual(store.studioReportStatus(id),status,'no new edition or grant');
 assert.throws(()=>store.retainLargeMemoryPayload(sourceId,namespace,payload,pin),/already has a body/);
 store.deleteWorldMemorySource(sourceId,{reason:'withdraw-fixture',hard:false});
 assert.throws(()=>store.retainLargeMemoryPayload(sourceId,namespace,payload,pin));
}finally{globalThis.fetch=previous;store.close();rmSync(root,{recursive:true,force:true});}
