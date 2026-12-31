import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-promoted-record-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'fixture.sqlite'));
try{
 const publication=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'promoted-detail-fixture',url:'https://example.com/retained-pier',title:'Harbor pier reopens',summary:'The eastern pier reopened after inspection.',imageUrl:'https://example.com/pier.jpg',publisher:'Fixture Gazette',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(publication.projection.id,{decision:'approve',reason:'Synthetic qualification.'});store.promoteCanonicalNewsProjection(publication.projection.id);
 const object=store.listWorldMemoryObjects({query:'Harbor pier reopens',limit:20,policyProfile:'operator-catalog'}).objects.find(row=>row.metadata.canonicalRevisionId===publication.revision.id)!;
 assert.ok(object);
 const record=store.readMemoryRecord({id:object.id})!;
 assert.equal(record.selectedPublication?.id,object.id,'source handoff resolves the exact promoted article, not the selected topic/person');
 assert.equal(record.sources.length,1);assert.equal(record.sources[0].source.id,object.metadata.originSourceId);
 assert.equal(record.sources[0].source.metadata.imageUrl,'https://example.com/pier.jpg');assert.ok(record.chunks.length);
 assert.ok(record.chunks.some(chunk=>(chunk.text||chunk.preview).includes('eastern pier')),'exact retained publisher text is readable');
 assert.equal(store.readMemoryRecord({id:object.id,sourceId:'unrelated-source'})?.chunks.length,0,'source selector cannot bypass the binding');
 const {WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');const worker=new WorldMemoryReadService(store);
 try{const same=await worker.record({id:object.id});assert.equal(same?.selectedSource,record.selectedSource);assert.equal(same?.sources[0].source.metadata.imageUrl,'https://example.com/pier.jpg');}finally{worker.close();}
 store.reviewCanonicalNewsProjection(publication.projection.id,{decision:'revoke',reason:'Synthetic withdrawal.'});
 const revoked=store.readMemoryRecord({id:object.id});assert.ok(revoked,'operator promotion identity is preserved');assert.equal(revoked.sources.length,0);assert.equal(revoked.chunks.length,0,'withdrawn source cannot return through promotion metadata');
 console.log('Promoted News details: exact source/revision binding, publisher text and imagery, worker parity, unrelated-source rejection and withdrawal passed.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
