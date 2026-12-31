import assert from 'node:assert/strict';
import express from 'express';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createCanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';
import {keptReaderSource,readerSourceKey,retainReaderSource} from '../src/shared/readerSourceClient';
import {registerReaderSourceSnapshotRoute} from '../src/features/article-reader/server/sourceSnapshotRoute';
const root=await mkdtemp(path.join(os.tmpdir(),'ge-reader-source-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
let store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
const observed=store.ingestCanonicalNewsObservation({provider:'qualification',producerId:'fixture',url:'https://example.test/harbor',title:'Harbor repair',summary:'A short feed preview.',publisher:'Fixture',topic:'WORLD'});
store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve'});store.promoteCanonicalNewsProjection(observed.projection.id);
const reference={articleId:observed.article.id,revisionId:observed.revision.id};
const text='Exact publisher-only detail absent from the feed. '+'The harbor council approved the flood barrier repairs. '.repeat(30);
const parsed={title:'Harbor repair',content:text,htmlContent:'<p>'+text+'</p>',excerpt:'Exact publisher-only detail',siteName:'Fixture',byline:'Reporter',length:text.length,sourceUrl:'https://example.test/harbor',publisherCanonicalUrl:'https://example.test/video/harbor',extractionMethod:'readability',media:{videos:[{kind:'source' as const,url:'https://example.test/video',source:'publisher'}]}};
let captures=0,afterCapture=()=>{},captureArticle=parsed;
const app=express();app.use(express.json());registerReaderSourceSnapshotRoute(app,{memory:store,mutate:(_req,_res,next)=>next(),capture:async()=>{captures++;afterCapture();return captureArticle;}});
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
const url='http://127.0.0.1:'+(server.address()as any).port+'/api/news/canonical/reader-source';
const post=async(body:unknown,query='')=>{const response=await fetch(url+query,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:response.status,body:await response.json()};};
try{
 const before=store.listCanonicalNewsArticles().total;
 // The client keeps each receipt for the session, so a reopened story still shows as saved.
 const network=globalThis.fetch,key=readerSourceKey({articleId:'a',revisionId:'r'});
 globalThis.fetch=async()=>new Response(JSON.stringify({objectId:'kept'}));
 try{assert.equal(keptReaderSource(key),null);await retainReaderSource({articleId:'a',revisionId:'r'});assert.equal(keptReaderSource(key)?.objectId,'kept');}finally{globalThis.fetch=network;}
 // An article that opens asks whether it is saved; asking neither reads the publisher nor saves.
 assert.deepEqual((await post(reference,'?check=1')).body,{saved:false});assert.equal(captures,0);
 const first=await post(reference);assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.replayed,false);assert.ok(first.body.sha256);assert.equal(captures,1);
 const asked=await post(reference,'?check=1');assert.equal(asked.body.objectId,first.body.objectId,'a saved article says so after a restart');assert.equal(captures,1);
 const second=await post(reference);assert.equal(second.status,200);assert.equal(second.body.replayed,true);assert.equal(captures,1,'an existing source is reused without publisher or model work');assert.equal(second.body.sha256,first.body.sha256);
 assert.equal(store.listCanonicalNewsArticles().total,before,'saving the full text does not create another article');
 const record=store.readMemoryRecord({id:first.body.objectId})!;assert.equal(record.readerSource?.text,text.trim());assert.equal(record.readerSource?.publisherCanonicalUrl,parsed.publisherCanonicalUrl);assert.equal(record.readerSource?.sourceUrl,parsed.sourceUrl);assert.equal(record.readerSource?.media?.videos?.[0].url,parsed.media.videos[0].url);assert.equal(record.analysis,null,'free source retention does not invent an analysis');
 const db=(store as any).db,port=createCanonicalMemoryPort({db,readRecord:query=>store.readMemoryRecord(query),readOriginal:()=>{throw Error('No file originals');}});
 assert.match(port.sourceText(first.body.sourceId,first.body.objectId).chunks.map(row=>row.text).join(' '),/publisher-only detail absent from the feed/,'semantic input includes the original, not only the feed preview');
 assert.equal((await post({...reference,content:'client-forged source'})).status,400,'the route cannot take a posted body');
 assert.equal((await post({...reference,revisionId:'stale'})).status,409);
 const {exportMemoryArchive,restoreMemoryArchive}=await import('../src/platform/memory/server/memoryArchive');
 const backup=path.join(root,'backup');await mkdir(backup);
 await exportMemoryArchive({databasePath:store.path,directory:backup,passphrase:'Fixture source recovery',memoryKey:store.worldMemoryRecallReaderContext().key!.toString('base64')});
 const recovered=await restoreMemoryArchive({archive:path.join(backup,'memory.gememory'),directory:path.join(root,'restored'),passphrase:'Fixture source recovery'});
 const world=process.env.GODS_EYE_WORLD_MEMORY_DIR;process.env.GODS_EYE_WORLD_MEMORY_DIR=recovered.worldMemoryRoot;
 const restored=new IntelRuntimeStore(recovered.databasePath);try{assert.deepEqual(restored.readReaderSourceSnapshot(reference)?.payload,record.readerSource,'archive restore retains the complete source and media under the same IDs');}finally{restored.close();process.env.GODS_EYE_WORLD_MEMORY_DIR=world;}
 store.deleteWorldMemorySource(first.body.sourceId,{reason:'Fixture withdrawal'});assert.equal((await post(reference)).status,404);assert.equal(port.activeSourceIds([first.body.sourceId]).size,0);assert.throws(()=>store.readReaderSourceSnapshot(reference),/available|withdrawn/);
 // A restricted publisher description remains a preview; it is never saved
 // as a full article under the canonical revision, and withdrawal stays final.
 const gated=store.ingestCanonicalNewsObservation({provider:'qualification',producerId:'fixture',url:'https://example.test/gated',title:'Gated report',summary:'Feed preview.',publisher:'Fixture',topic:'FINANCE'});
 store.reviewCanonicalNewsProjection(gated.projection.id,{decision:'approve'});const gatedPromotion=store.promoteCanonicalNewsProjection(gated.projection.id);
 captureArticle={...parsed,title:'Gated report',content:'Public publisher description.',sourceUrl:'https://example.test/gated',extractionMethod:'publisher-preview-fallback'};
 const gatedRef={articleId:gated.article.id,revisionId:gated.revision.id};
 assert.equal((await post(gatedRef)).status,422);
 const gatedSource=gatedPromotion.item.projection.worldMemorySourceId!;
 assert.equal(db.prepare('SELECT count(*) n FROM intel_world_memory_payloads WHERE source_id=?').get(gatedSource).n,0);
 store.deleteWorldMemorySource(gatedSource,{reason:'Fixture withdrawal'});
 assert.equal((await post(gatedRef)).status,404);
 captureArticle=parsed;
 // A source revoked during a publisher read must not gain a payload afterwards.
 const next=store.ingestCanonicalNewsObservation({provider:'qualification',producerId:'fixture',url:'https://example.test/second',title:'Second source',summary:'Preview.',publisher:'Fixture',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(next.projection.id,{decision:'approve'});const promoted=store.promoteCanonicalNewsProjection(next.projection.id);
 afterCapture=()=>store.deleteWorldMemorySource(promoted.item.projection.worldMemorySourceId!,{reason:'Withdrawal during capture'});
 assert.equal((await post({articleId:next.article.id,revisionId:next.revision.id})).status,404);
 assert.equal(db.prepare('SELECT count(*) n FROM intel_world_memory_payloads WHERE source_id=?').get(promoted.item.projection.worldMemorySourceId).n,0);
 console.log('Reader source: exact canonical ownership, free idempotent capture, semantic text, complete media, restore, stale identity and withdrawal/race passed.');
}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));store.close();await rm(root,{recursive:true,force:true});}
