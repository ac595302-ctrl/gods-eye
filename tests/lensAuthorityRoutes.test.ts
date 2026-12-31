import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
import type {LensPicture} from '../src/features/lens/contracts/lens';
import {fileEvidence} from '../src/features/lens/contracts/findingRecord';

const root=await mkdtemp(path.join(os.tmpdir(),'lens-authority-'));
const file=path.join(root,'workspace.sqlite');
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:file,GODS_EYE_VAULT_KEY:'test-only-lens-route-key'});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {OriginalStore}=await import('../src/platform/workspace/server/originalStore');
const {MemoryAdapterSettingsStore}=await import('../src/platform/memory/server/adapter/memoryAdapterRoutes');
const {registerLensRoutes}=await import('../src/features/lens/server/lensRoutes');
const {retainInvestigation}=await import('../src/features/tactical-tools/server/investigationMemory');
const {LensPictures}=await import('../src/features/lens/server/lensPictures');
const {VisionHelper}=await import('../src/features/lens/server/visionHelper');
const store=new IntelRuntimeStore(file),settings=new MemoryAdapterSettingsStore(file),originals=new OriginalStore();
const app=express(),local:express.RequestHandler=(_req,_res,next)=>next();
const bytes=await sharp({create:{width:100,height:80,channels:3,background:'#71848f'}})
 .withExif({IFD0:{Copyright:'synthetic private attribution'}}).jpeg().toBuffer();
let fetched=0,interrupt=false;
const pictures=new LensPictures(new VisionHelper(()=>null),(async(url:string)=>{
 fetched++;
 return {response:new Response(new Uint8Array(bytes)),finalUrl:url};
}) as never);
const runs:any[]=[];
const engine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'luna',name:'Luna',efforts:['low']}]}),
 run:async(input:any)=>{
  runs.push(input);
  if(interrupt)settings.write({features:{lens:{research:false}}});
  return JSON.stringify({summary:'Synthetic image',subjects:[],text:[],place:null,when:null,caution:''});
 }};
const services=registerLensRoutes(app,{pictures,memory:()=>store.lensMemoryOwner(),saveLookup:result=>retainInvestigation(store,result,true),
 read:local,mutate:local,getEnv:()=>'',engine:()=>engine as never});
const server=app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const url='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api/lens';
const post=(p:string,data:unknown)=>fetch(url+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
const get=(p:string)=>fetch(url+p);
const upload=async()=>(await (await fetch(url+'/pictures?name=user.jpg',{method:'POST',body:new Uint8Array(bytes),
 headers:{'Content-Type':'application/octet-stream'}})).json()) as LensPicture;
const finding=async(p:LensPicture,label:string)=>{
 const read=await (await get('/pictures/'+p.imageId+'/look')).json() as LensPicture;
 return {version:4,...fileEvidence(read,[]),subjects:[{box:[0,0,1,1],label,basis:'operator',rejected:[]}]};
};
try{
 const bare=originals.retain(Buffer.from('unrelated file'),'unrelated','text/plain').original;
 assert.equal((await post('/pictures/open',{originalId:bare.id})).status,409);
 assert.equal((await post('/pictures/open',{url:'https://example.test/photo.jpg',recordId:'missing'})).status,409);
 assert.equal(fetched,0);
 assert.equal((await fetch(url+'/findings',{headers:{Authorization:'Bearer  gek_v1.test'}})).status,403);
 const a=await upload(),b=await upload(),input='/pictures/'+a.imageId;
 const w=await (await post('/pictures/open',{url:'https://example.test/photo.jpg?token=fixture-only'})).json() as LensPicture;
 assert.equal(w.sourceUrl,undefined,'a query never travels on a picture');
 for(const p of [a,b,w])assert.equal((await (await get('/pictures/'+p.imageId+'/finding')).json() as any).status,'none');
 const draft=await finding(a,'Private label');
 for(const changed of [{metadata:{make:'forged'}},{pictureName:'wrong.jpg'},{width:0},{text:['not read']},{file:{}},{cutouts:[{originalId:bare.id,sha256:bare.sha256,bytes:bare.bytes,at:'2026-01-01',box:[0,0,1,1],name:'forged'}]}]){
  assert.equal((await post(input+'/finding',{expected:null,finding:{...draft,...changed}})).status,409);
 }
 assert.equal(originals.list().length,1,'invalid edits retained no staged original');
 settings.write({features:{lens:{contribute:false}}});
 assert.equal((await post(input+'/finding',{expected:null,finding:draft})).status,403);
 settings.write({features:{lens:{research:true}}});
 const lookup={tool:'domain',subject:'example.test',title:'Example',summary:'Example',retrievedAt:'2026-10-01T00:00:00.000Z',sections:[],entities:[],sources:[],failed:[],links:[],extra:null};
 for(const tool of ['username','mail'])assert.equal((await post(input+'/lookup-result',{...lookup,tool})).status,403);
 assert.equal((await post(input+'/lookup-result',{...lookup,tool:'unknown'})).status,400);
 assert.equal((await post(input+'/lookup-result',{...lookup,extra:{oversized:'X'.repeat(900_001)}})).status,409);
 const toolsOnly=retainInvestigation(store,lookup as never);
 assert.equal((await post(input+'/lookup-result',lookup)).status,409);
 assert.equal(store.lensMemoryOwner().canUse(toolsOnly.recordId,toolsOnly.sourceId),false);
 settings.write({features:{lens:{research:true},'tactical-tools':{contribute:false}}});
 assert.equal((await post(input+'/lookup-result',{...lookup,subject:'new.test'})).status,403);
 settings.write({features:{lens:{research:true}}});
 const save=await post(input+'/finding',{expected:null,finding:draft});
 assert.equal(save.status,200);
 const one=await save.json() as any;
 assert.ok(one.pin&&one.recordId&&!one.localOnly);
 assert.equal((await post('/pictures/'+b.imageId+'/finding',{expected:null,finding:await finding(b,'Other draft')})).status,409);
 const web=await post('/pictures/'+w.imageId+'/finding',{expected:null,finding:await finding(w,'Website')});
 assert.equal(web.status,200);
 assert.equal(originals.list().length,2,'two licensed uses share one encrypted picture');
 const cards=await (await get('/findings')).json() as any;
 assert.equal(cards.items.length,2);
 const card=cards.items.find((item:any)=>item.recordId===one.recordId);
 assert.equal((await post('/pictures/open',{originalId:card.originalId})).status,409);
 const thumb='/originals/'+card.originalId+'/thumb?record='+card.recordId+'&pin='+card.pin;
 const response=await get(thumb);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'no-store');
 const opened=await (await post('/pictures/open',{originalId:card.originalId,recordId:card.recordId,expected:card.pin})).json() as LensPicture;
 const reopened='/pictures/'+opened.imageId;
 assert.equal((await (await get(reopened+'/finding')).json() as any).allowModel,true);
 assert.equal((await post(reopened+'/look-up',{model:'luna',web:true})).status,403);
 assert.equal((await post(reopened+'/look-up',{model:'luna',note:'notes',web:false})).status,403);
 assert.equal((await post(reopened+'/references',{query:'anything'})).status,403);
 assert.equal((await get(reopened+'/content?cutout=1')).status,403);
 assert.equal(runs.length,0);
 const reading=await (await post(reopened+'/look-up',{model:'luna',web:false})).text();
 assert.match(reading,/"type":"done"/);
 assert.equal(runs.length,1);
 assert.equal(runs[0].prompt.includes('Private label'),false);
 assert.equal((await sharp(runs[0].attachments[0].data).metadata()).exif,undefined);
 interrupt=true;
 const stopped=await (await post(reopened+'/look-up',{model:'luna',web:false})).text();
 assert.doesNotMatch(stopped,/"type":"done"|"type":"reading"/);
 assert.equal((await post(reopened+'/look-up',{model:'luna',web:false})).status,403);
 assert.equal(runs.length,2);
 settings.write({features:{lens:{receive:false}}});
 assert.equal((await get(thumb)).status,403);
 assert.equal((await get(reopened+'/content')).status,403);
 settings.write({});
 assert.equal((await post('/findings/trash',{recordId:one.recordId,pin:one.pin})).status,200);
 for(const path of [thumb,reopened+'/current',reopened+'/content',input+'/reference']){
  assert.equal((await get(path)).status,409,'withdrawn even with warm caches');
 }
 assert.equal((await get('/pictures/'+w.imageId+'/content')).status,200);
 assert.equal(fetched,1);
 const {answerLine}=await import('../src/features/tactical-tools/contracts/answerLine');
 const approved={...lookup,subject:'fresh.test'};
 const granted=await post('/pictures/'+w.imageId+'/lookup-result',approved);
 assert.equal(granted.status,200);
 const {recordId}=await granted.json() as {recordId:string};
 const retry=()=>post('/pictures/'+w.imageId+'/lookup-result',approved);
 const committed=store.getWorldMemoryObjectIdentity(recordId)!;
 const sourceId=committed.metadata.originSourceId as string;
 const source=store.getWorldMemorySourceById(sourceId)!;
 const replayed=await retry();
 assert.equal(replayed.status,200);
 assert.deepEqual(await replayed.json(),{recordId},'lost response recovers the same live record');
 assert.deepEqual(store.getWorldMemoryObjectIdentity(recordId),committed,'no second promotion');
 assert.deepEqual(store.getWorldMemorySourceById(sourceId),source,'no revision or grant change');
 for(const change of [{summary:'different'},{title:'changed'},{retrievedAt:'2026-12-30T00:00:00.000Z'},{extra:{private:'different'}}]){
  assert.equal((await post('/pictures/'+w.imageId+'/lookup-result',{...approved,...change})).status,409);
 }
 for(const feature of ['lens','tactical-tools']){
  for(const permission of ['receive','contribute']){
   settings.write({features:{[feature]:{[permission]:false}}});
   assert.equal((await retry()).status,403,'replay needs current '+feature+' '+permission);
  }
 }
 settings.write({});
 const {default:Database}=await import('better-sqlite3');
 const isolated=new Database(file);
 const grant=isolated.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id=?').pluck().get(sourceId) as string;
 const revoke=JSON.parse(grant);revoke.policyEnvelope.allowedApplications=['tools'];
 const updateGrant=isolated.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?');
 updateGrant.run(JSON.stringify(revoke),sourceId);
 assert.equal((await retry()).status,409,'no retry through a revoked grant');
 updateGrant.run(grant,sourceId);
 const batch=committed.metadata.promotionBatchId;
 isolated.prepare("UPDATE intel_world_memory_staging_batches SET status='processing' WHERE id=?").run(batch);
 assert.equal((await retry()).status,409,'partial promotion cannot be recovered as complete');
 isolated.prepare("UPDATE intel_world_memory_staging_batches SET status='completed' WHERE id=?").run(batch);
 assert.equal((await retry()).status,200);
 const result={tool:approved.tool,subject:approved.subject,title:approved.title,answer:answerLine(approved as never),at:approved.retrievedAt,recordId};
 const expected=cards.items.find((item:any)=>item.recordId!==one.recordId).pin;
 const revision=await finding(w,'Website');
 const edit=(answer:string)=>post('/pictures/'+w.imageId+'/finding',{expected,finding:{...revision,followUps:[{...result,answer}]}});
 assert.equal((await edit('invented answer')).status,409);
 assert.equal((await edit(result.answer)).status,200);
 assert.equal((await get('/pictures/'+w.imageId+'/content')).status,200);
 const removed=isolated.prepare("DELETE FROM intel_world_memory_payloads WHERE namespace LIKE 'investigation-result-%'").run();
 isolated.close();
 assert.ok(removed.changes>0);
 assert.equal((await post('/pictures/'+b.imageId+'/lookup-result',approved)).status,409,'a new stage cannot recover a deleted lookup payload');
 assert.equal(store.readStructuredMemoryPayload(sourceId,committed.metadata.result as string),null);
 assert.equal((await get('/pictures/'+w.imageId+'/content')).status,409,'withdrawn lookup invalidates warm parent');
 assert.equal((await (await get('/findings')).json() as any).items.length,0);
 console.log('Scoped Lens grants, exact file receipt, same-byte acquisitions, protected model, and withdrawal passed.');
}finally{
 server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
 await services.close();
 settings.close();store.close();
 await rm(root,{recursive:true,force:true});
}
process.exit(0);
