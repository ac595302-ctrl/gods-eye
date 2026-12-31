import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import express from 'express';import {once} from 'node:events';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-library-routes-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite'),GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {registerIntelRuntimeRoutes}=await import('../src/features/intel-search/server/runtime/intelRuntimeRoutes');
const {createWorldMemoryIngressEnvelope}=await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')),app=express();
app.use(express.json({limit:'1mb'}));
const permit:express.RequestHandler=(req,res,next)=>req.get('x-fixture-operator')==='yes'?next():void res.status(401).end();
registerIntelRuntimeRoutes(app,{store,requireLocalMutation:permit,requireSensitiveRead:permit});
const server=app.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address();assert.ok(address&&typeof address!=='string');const origin='http://127.0.0.1:'+address.port,headers={'Content-Type':'application/json','x-fixture-operator':'yes'};
const payload={feature:'files',content:{name:'Exact source document',data:{summary:'Retained original with exact spacing.',text:'Alpha   beta\nLine two\twith a tab',values:[0,false,null,1.25]}}};
const packet={id:'wm_app_data_files_route-fixture',title:'Exact source document',sourceApp:'files',sourceKind:'app_data' as const,scopeKey:'retained-file:route-fixture',text:JSON.stringify(payload),sensitivity:'internal' as const,metadata:{appDataId:'route-fixture',timestamp:1},policy:{modelProcessing:'prohibited' as const}};
const submit=(value:typeof packet)=>fetch(origin+'/api/world-memory/library/captures',{method:'POST',headers,body:JSON.stringify(createWorldMemoryIngressEnvelope(value))});
try{
 for(const endpoint of ['captures','reconcile']){
  const denied=await fetch(origin+'/api/world-memory/library/'+endpoint,{method:'POST',headers:{...headers,authorization:'Bearer gek_v1.fixture'},body:endpoint==='captures'?JSON.stringify(createWorldMemoryIngressEnvelope(packet)):undefined});
  assert.equal(denied.status,403,'connector credentials cannot trigger local file migration');
 }
 const captured=await submit(packet);assert.equal(captured.status,200);const receipt=await captured.json();assert.ok(receipt.objectId);
 const object=store.getWorldMemoryObject(receipt.objectId)!;const namespace=String(object.metadata.payloadNamespace);
 const url=origin+'/api/world-memory/records/'+object.id+'/source-data?'+new URLSearchParams({sourceId:packet.id,namespace});
 const exact=await fetch(url,{headers});assert.equal(exact.status,200);assert.equal(exact.headers.get('content-disposition'),null,'an internal restore must not offer an attachment');assert.deepEqual(await exact.json(),payload,'overlap/normalization of retrieval chunks never changes structured original values');
 assert.equal((await fetch(url,{headers:{...headers,authorization:'Bearer gek_v1.fixture'}})).status,403);
 assert.equal((await fetch(url+'&download=1',{headers})).status,403);
 assert.equal((await fetch(url,{headers:{...headers,'Sec-Fetch-Dest':'document'}})).status,403);
 assert.equal((await fetch(url.replace('sourceId='+packet.id,'sourceId=unrelated-source'),{headers})).status,404,'payload lookup cannot bypass exact record/source binding');
 const updated=await submit({...packet,text:JSON.stringify({...payload,content:{name:'Exact source document',data:{summary:'Changed.'}}}),metadata:{...packet.metadata,timestamp:2}});assert.equal(updated.status,200);assert.equal((await updated.json()).objectId,object.id);
 const page=await fetch(origin+'/api/world-memory/records/'+object.id,{headers}).then(r=>r.json());assert.equal(page.payloads.length,2,'both original versions remain in canonical history');
 assert.deepEqual(await fetch(url,{headers}).then(r=>r.json()),payload,'earlier exact version remains addressable');
 store.retainStructuredMemoryPayload(packet.id,'boolean-source',false);const primitive=await fetch(origin+'/api/world-memory/records/'+object.id+'/source-data?'+new URLSearchParams({sourceId:packet.id,namespace:'boolean-source'}),{headers});assert.equal(primitive.status,200);assert.equal(await primitive.json(),false);
 store.deleteWorldMemorySource(packet.id,{reason:'Synthetic qualification withdrawal'});
 assert.equal((await fetch(url,{headers})).status,404,'canonical withdrawal blocks retained payload downloads');
 const replay=await fetch(origin+'/api/world-memory/ingest-v2',{method:'POST',headers,body:JSON.stringify(createWorldMemoryIngressEnvelope(packet))});
 assert.equal(replay.status,409,'a skipped saved-file delivery must not masquerade as a typed ingress receipt');
 console.log('Canonical Library HTTP: operator guards, exact lossless originals, same-ID update/version history, worker download, foreign binding rejection, primitive fidelity and withdrawal passed.');
}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));store.close();await rm(root,{recursive:true,force:true});}
