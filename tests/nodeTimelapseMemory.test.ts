import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {checkTimelapseSources} from '../src/features/neural-map/ui/timelapseAccess';
import {saveTimelapse,TIMELAPSE_FEATURE,timelapseRecord} from '../src/features/neural-map/ui/timelapseMemory';
import {timelapseProvenance} from '../src/components/nodeEngine/timelapse/provenance';
import {memoryOriginLabel} from '../src/shared/memoryOriginLabel';
import {memoryRecordLabel} from '../src/shared/memoryRecordLabel';

// A disposable store only: nothing here touches a real profile.
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-timelapse-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite'),GODS_EYE_WORLD_MEMORY_KEY:'timelapse-disposable-world-memory-key'});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {OriginalStore,mediaType}=await import('../src/platform/workspace/server/originalStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
try{
 // The originals store recognizes both formats, so Unified Files can show them.
 const gifBytes=Buffer.concat([Buffer.from('GIF89a'),Buffer.alloc(40,1)]);
 const mp4Bytes=Buffer.concat([Buffer.from([0,0,0,32]),Buffer.from('ftypisom'),Buffer.alloc(40,2)]);
 assert.equal(mediaType(gifBytes,'image/gif'),'image/gif');
 assert.equal(mediaType(gifBytes,'text/html'),'image/gif','the bytes decide, not the declared type');
 assert.equal(mediaType(mp4Bytes,'video/mp4'),'video/mp4');
 const originals=new OriginalStore(),original=originals.retain(mp4Bytes,'Lamp-construction-timelapse.mp4','video/mp4').original;
 assert.equal(original.mimeType,'video/mp4');

 const save=(feature:string,id:string,content:unknown,memory:any={})=>{
  const plan=planAppMemoryWrite(feature,{id,type:'fixture',timestamp:Date.now(),content},{memory:{titleFields:['content.title'],...memory}});
  if(plan.mode!=='retained')throw Error('not retained: '+plan.mode);
  const saved=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any;
  assert.ok(saved.objectId,'saved');return {objectId:saved.objectId as string,sourceId:plan.packet.id!};
 };
 const construct=save('node-scenes','node-scene:lamp',{title:'Node scene, Lamp'},{record:'node_construct'});
 const provenance=timelapseProvenance({method:'construction-arrival',construct:{id:'lamp',title:'Lamp',saved:true,recordId:construct.objectId,sourceId:construct.sourceId,revision:1,nodes:16500},sources:[],
  timeRange:{start:'2026-11-26T08:00:00.000Z',end:'2026-11-26T08:00:06.000Z'},output:{format:'mp4',codec:'avc1.64001f',width:640,height:360,fps:24,frames:72,seconds:3},camera:{position:[0,0,10],target:[0,0,0],fov:50},createdAt:'2026-11-26T08:01:00.000Z'});

 const record=timelapseRecord('timelapse:one',{name:original.name,provenance,type:'video/mp4'},original);
 assert.deepEqual(record.parents,[construct.objectId]);
 const plan=planAppMemoryWrite(TIMELAPSE_FEATURE,record.item,record.options);
 assert.equal(plan.mode,'retained');if(plan.mode!=='retained')throw Error('unreachable');
 const saved=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any;
 const read=store.readMemoryRecord({id:saved.objectId})!;
 assert.equal(read.object.subtype,'node_timelapse');
 assert.equal(read.object.displayLabel,'Timelapse, Lamp (construction, MP4)');
 assert.equal(memoryRecordLabel(read.object),'Timelapse');
 assert.equal(memoryOriginLabel(String(read.object.metadata.sourceApp)),'Neural Map timelapses');
 assert.notEqual(read.object.epistemicClass,'raw_observation','a rendering is never a source observation');
 // The record reaches its bytes (what Unified Files plays) and names the construct it was made from.
 assert.deepEqual(read.sourceFiles.map(file=>[file.id,file.mimeType]),[[original.id,'video/mp4']]);
 assert.deepEqual((read.object.metadata.parentRecords as Array<{objectId:string}>).map(parent=>parent.objectId),[construct.objectId]);
 assert.match(read.object.description,/Derived rendering/);assert.match(read.object.description,/Not evidence/);
 // The full provenance is retained with the record's source.
 const retained=JSON.parse(read.chunks.map(chunk=>chunk.text).join(''));
 assert.equal(retained.content.timelapse.schema,'gods-eye.timelapse/v1');
 assert.deepEqual(retained.content.timelapse.timeRange,provenance.timeRange);

 // Withdrawing the construct withdraws what was derived from it.
 store.deleteWorldMemorySource(construct.sourceId,{reason:'client_source_removed'});
 assert.equal(store.readMemoryRecord({id:saved.objectId}),null,'a derived video does not outlive its parent');
}finally{store.close();await rm(root,{recursive:true,force:true});}

// Policy: what may be exported as a file, and what may be kept in the originals store.
const policy=(floor:Record<string,string>,objects:any[]=[{id:'a',revision:3,sourceCount:1},{id:'b',revision:1,sourceCount:2}])=>(async(url:string,init?:RequestInit)=>{
 if(String(url).startsWith('/api/world-memory/objects/by-ids'))return {ok:true,status:200,json:async()=>({objects})} as Response;
 const records=JSON.parse(String(init?.body)).records as Array<{objectId:string}>;
 return {ok:true,status:200,json:async()=>({items:records,policyFloor:floor})} as Response;
}) as typeof fetch;
const signal=new AbortController().signal;
assert.deepEqual(await checkTimelapseSources(['a','b','a'],'export',signal,policy({sensitivity:'internal',exportPolicy:'restricted'})),[{recordId:'a',revision:3},{recordId:'b',revision:1}],'each record once, with its revision');
assert.deepEqual(await checkTimelapseSources([],'export',signal,(()=>{throw Error('no request for an illustration');}) as any),[]);
await assert.rejects(checkTimelapseSources(['a','b'],'export',signal,policy({sensitivity:'restricted',exportPolicy:'allowed'})),/does not allow exporting/);
await assert.rejects(checkTimelapseSources(['a','b'],'export',signal,policy({sensitivity:'internal',exportPolicy:'prohibited'})),/does not allow exporting/);
await checkTimelapseSources(['a','b'],'export',signal,policy({sensitivity:'sensitive',exportPolicy:'allowed'}));
await assert.rejects(checkTimelapseSources(['a','b'],'save',signal,policy({sensitivity:'sensitive',exportPolicy:'allowed'})),/was not saved to Memory/);
await assert.rejects(checkTimelapseSources(['a','b'],'export',signal,policy({sensitivity:'internal',exportPolicy:'allowed'},[{id:'a',revision:3,sourceCount:1},{id:'b',revision:1,sourceCount:0}])),/no longer available/);
await assert.rejects(checkTimelapseSources(Array.from({length:201},(_,i)=>`r${i}`),'export',signal),/up to 200/);

// Saving needs a saved construct, uploads nothing when policy refuses, and claims success only once the record exists.
const file=(saved:boolean)=>({blob:new Blob([Uint8Array.of(1,2,3)],{type:'image/gif'}),name:'x.gif',provenance:timelapseProvenance({method:'arrangements',construct:{id:'c',title:'C',saved,...(saved?{recordId:'a'}:{}),nodes:10},sources:[{recordId:'b',revision:1}],timeRange:null,output:{format:'gif',codec:'gif89a',width:64,height:64,fps:10,frames:30,seconds:3},camera:{position:[0,0,1],target:[0,0,0],fov:50},createdAt:'2026-11-26T08:00:00.000Z'})});
let uploads=0;const writes:any[]=[];
const deps={retain:async()=>{uploads++;return {id:'orig-1',name:'x.gif',mimeType:'image/gif',bytes:3,sha256:'0'.repeat(64),createdAt:''};},write:{write:async(plan:any)=>{writes.push(plan);return {status:'queued'};},retainOriginal:async()=>{throw Error('unused');}},request:policy({sensitivity:'internal',exportPolicy:'restricted'}),waitMs:0};
await assert.rejects(saveTimelapse(file(false),signal,deps),/Save the construct/);
await assert.rejects(saveTimelapse(file(true),signal,{...deps,request:policy({sensitivity:'sensitive',exportPolicy:'restricted'})}),/restricted in ways/);
assert.equal(uploads,0,'nothing is uploaded when the policy cannot be kept');
const pending=await saveTimelapse(file(true),signal,{...deps,find:async()=>null});
assert.ok('pending' in pending,'queued is not saved');
const done=await saveTimelapse(file(true),signal,{...deps,find:async()=>({recordId:'rec-1',sourceId:'s',namespace:'n',title:'t'})});
assert.deepEqual('recordId' in done&&done.recordId,'rec-1');
assert.deepEqual(writes.at(-1).packet.metadata.parentRecordIds,['a','b']);
assert.equal(writes.at(-1).packet.metadata.originalId,'orig-1');
assert.equal(writes.at(-1).packet.sourceApp,'neural-map-timelapses');
console.log('nodeTimelapseMemory: ok');
