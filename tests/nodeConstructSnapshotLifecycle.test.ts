import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import Database from 'better-sqlite3';
import {writeAppMemoryItem} from '../src/platform/memory/adapter/appDataAdapter';
import {receiveAppRecord} from '../src/platform/memory/adapter/appDataReceiver';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {readNodeConstruct,nodeConstructSearchText} from '../src/shared/nodeConstruct';
import {packNodeScene,unpackNodeScene} from '../src/shared/nodeSceneSnapshot';
import {clothScene} from '../src/components/nodeEngine/translators/simulationScene';
import {createCanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';
import {restoreWithdrawnAppData} from '../src/platform/memory/server/sources/appDataRestore';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ge-construct-snapshot-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory'),GODS_EYE_WORKSPACE_DB:path.join(root,'memory.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');const file=path.join(root,'memory.sqlite');let store=new IntelRuntimeStore(file);let reader:Database.Database|undefined;
try{
 const scene=clothScene(),snapshot=packNodeScene(scene,{version:1,translator:'cloth'}),content={constructVersion:2,snapshot,title:'Cloth snapshot lifecycle',request:'Preserve every step',evidenceIds:[],memoryRecordIds:[]};
 let originals=0,objectId='',sourceId='';
 await writeAppMemoryItem('node-scenes',{id:'node-scene:lifecycle',type:'node_scene',timestamp:1,content},{memory:{bodyStorage:'source',record:'node_construct'}},{write:async plan=>{assert.equal(plan.mode,'retained');if(plan.mode==='retained'){sourceId=plan.packet.id!;const result=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet))as any;objectId=result.objectId;}},retainOriginal:async()=>{originals++;throw Error('must remain source-bound');},retainLarge:async(source,namespace,text)=>{store.retainLargeMemoryPayload(source,namespace,JSON.parse(text));}});
 assert.equal(originals,0);assert.ok(objectId);store.close();store=new IntelRuntimeStore(file);
 const object=store.getWorldMemoryObject(objectId)!,ref={recordId:objectId,sourceId,namespace:String(object.metadata.payloadNamespace),title:object.displayLabel};let requests=0;
 const deps={list:async()=>({objects:[]}),fetch:(async(url:string)=>{requests++;const ns=new URL(url,'http://fixture').searchParams.get('namespace')!;const data=store.readMemoryRecord({id:objectId,sourceId,payloadNamespace:ns});return new Response(JSON.stringify(data?.sourceData||null),{status:data?.sourceDataAvailable?200:404,headers:{'Content-Type':'application/json'}});})as typeof fetch};
 const saved=await receiveAppRecord(ref,readNodeConstruct,undefined,deps);assert.equal(saved.status,'received');if(saved.status!=='received')throw Error('The retained construct was not received.');assert.ok(saved.value.snapshot);assert.equal(requests,2,'read the exact reference, then its same-source body');assert.deepEqual(unpackNodeScene(saved.value.snapshot!).formations[29].positions,scene.formations[29].positions);
 const text=nodeConstructSearchText({content})!;assert.match(text,/Point 56, 56/);assert.match(text,/Step 30/);assert.ok(!text.includes(snapshot.buffers[0].data.slice(0,200)),'binary geometry is never semantic search text');
 reader=new Database(file);const port=createCanonicalMemoryPort({db:reader,readRecord:query=>store.readMemoryRecord(query)as any,readPayload:(source,namespace)=>store.readLargeMemoryPayload(source,namespace),readOriginal:()=>{throw Error('no original lane');}});
 const page=port.sourceText(sourceId,objectId,{from:0,max:64});assert.ok(page.chunks.length);assert.ok(page.chunks.every(chunk=>chunk.locator?.projection==='node-construct-search/v1'));assert.ok(!page.chunks.map(chunk=>chunk.text).join('').includes(snapshot.buffers[1].data.slice(0,100)));
 assert.equal(port.sourceText(sourceId,'foreign-object',{from:0,max:64}).chunks.length,0,'the search projection cannot bypass the canonical record binding');
 store.deleteWorldMemorySource(sourceId,{reason:'client_source_removed'});assert.equal((await receiveAppRecord(ref,readNodeConstruct,undefined,deps)).status,'unavailable');assert.equal(port.sourceText(sourceId,objectId,{from:0,max:64}).chunks.length,0);
 assert.equal(restoreWithdrawnAppData(store,sourceId).status,'restored');const restored=await receiveAppRecord(ref,readNodeConstruct,undefined,deps);assert.equal(restored.status,'received');if(restored.status==='received')assert.deepEqual(restored.value.snapshot,saved.value.snapshot);
 // A mutated full body must not be accepted under the retained reference hash.
 const corrupt={...deps,fetch:(async(url:string)=>{const response=await deps.fetch(url);const body=await response.json();if(String(url).includes('namespace=large-'))body.content.request='changed';return new Response(JSON.stringify(body),{status:response.status});})as typeof fetch};assert.equal((await receiveAppRecord(ref,readNodeConstruct,undefined,corrupt)).status,'unsupported');
 console.log('Large construct lifecycle: canonical source body, complete restart/reopen, semantic metadata without binary, exact binding, withdraw/restore and corrupt-body rejection pass.');
}finally{reader?.close();store.close();fs.rmSync(root,{recursive:true,force:true});}
