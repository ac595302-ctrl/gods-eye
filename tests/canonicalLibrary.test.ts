import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-library-canonical-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {createWorldMemoryIngressEnvelope}=await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const packet=(body:string)=>({id:'wm_app_data_files_test-record',title:'Retained pier notes',sourceApp:'files',sourceKind:'app_data' as const,sensitivity:'internal' as const,scopeKey:'retained-file:test-record',text:JSON.stringify({content:{name:'Retained pier notes',data:{summary:body,text:body}}}),metadata:{appDataId:'test-record'},policy:{modelProcessing:'prohibited' as const}});
try{
 store.retainLibraryCapture(createWorldMemoryIngressEnvelope(packet('The eastern pier reopened after inspection.')));
 const first=store.projectLibrarySource(packet('').id)!;assert.ok(first);assert.equal(first.displayLabel,'Retained pier notes');assert.equal(first.kind,'evidence');assert.equal(first.subtype,'saved_file');assert.equal(first.epistemicClass,'application_snapshot');
 const again=store.projectLibrarySource(packet('').id)!;assert.equal(again.id,first.id);
 assert.equal(store.listWorldMemoryObjects({query:'Retained pier notes',policyProfile:'operator-catalog'}).objects.length,1);
 store.retainLibraryCapture(createWorldMemoryIngressEnvelope(packet('The pier closed.')));
 const changed=store.projectLibrarySource(packet('').id)!;assert.equal(changed.id,first.id);assert.equal(changed.description,'The pier closed.');
 const preserved=store.readStructuredMemoryPayload(packet('').id,'saved-file-'+store.getWorldMemorySourceById(packet('').id)!.contentHash)as any;assert.equal(preserved.content.data.text,'The pier closed.');
 const detail=store.readMemoryRecord({id:first.id})!;assert.equal(detail.object.id,first.id);assert.ok(detail.payloads.length);assert.equal(detail.sources[0].source.id,packet('').id);assert.ok(detail.chunks.some(row=>(row.text||'').includes('The pier closed.')));
 const {WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');const reader=new WorldMemoryReadService(store);try{const same=await reader.record({id:first.id});assert.equal(same?.object.id,first.id);assert.equal(same?.selectedSource,detail.selectedSource);}finally{reader.close();}
 const {OriginalStore}=await import('../src/platform/workspace/server/originalStore');const originals=new OriginalStore();const upload=originals.retain(Buffer.from('RIFF1234WAVEsynthetic-original'),'Interview.wav','audio/wav').original;
 store.reconcileLibrarySources();const audio=store.listWorldMemoryObjects({query:'Interview.wav',policyProfile:'operator-catalog'}).objects;
 assert.equal(audio.length,1);assert.equal(store.readMemoryRecord({id:audio[0].id})?.sourceFile?.id,upload.id);store.reconcileLibrarySources();assert.equal(store.listWorldMemoryObjects({query:'Interview.wav',policyProfile:'operator-catalog'}).objects.length,1);
 store.deleteWorldMemoryObject(first.id,{reason:'Qualification removal'});assert.equal(store.projectLibrarySource(packet('').id),null,'opening Library never resurrects a removed source record');
 console.log('Canonical Library: source-to-record stable ID, current shorter update, exact detail/worker parity, original audio reference, replay deduplication and tombstone safety passed.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
