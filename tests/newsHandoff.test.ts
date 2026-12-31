import assert from 'node:assert/strict';
import express from 'express';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {newsHandoffSchema} from '../src/shared/newsHandoff';
import {publisherIconUrl} from '../src/features/global-feed/runtime/sources-review/newsPublisher';
const root=await mkdtemp(path.join(os.tmpdir(),'ge-news-handoff-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{WorldMemoryReadService},{registerNewsHandoffRoute}]=await Promise.all([import('../src/platform/memory/server/intelRuntimeStore'),import('../src/platform/memory/server/worldMemoryReadService'),import('../src/features/global-feed/server/canonical/newsHandoff')]);
const store=new IntelRuntimeStore(':memory:'),reads=new WorldMemoryReadService(store),app=express();app.use(express.json());registerNewsHandoffRoute(app,(_req,_res,next)=>next(),store,reads);
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));const port=(server.address() as any).port;
const admit=(suffix:string)=>{const result=store.ingestCanonicalNewsObservation({provider:'Qualification',producerId:suffix,url:'https://example.test/'+suffix,title:'Harbor flood barrier '+suffix,summary:'Source-backed inspection and repairs.',content:'Source-backed inspection and repairs. '.repeat(30),publisher:'Qualification News',publishedAt:'2026-10-29T15:00:00Z',topic:'WORLD'});store.reviewCanonicalNewsProjection(result.projection.id,{decision:'approve',reason:'Synthetic test.'});store.promoteCanonicalNewsProjection(result.projection.id,{reason:'Synthetic test.'});return result;};
const post=async(records:any[],extra={})=>{const response=await fetch('http://127.0.0.1:'+port+'/api/news/canonical/handoff',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:1,origin:'global-feed',records,...extra})});return{status:response.status,body:await response.json(),cache:response.headers.get('cache-control')};};
try{
 const a=admit('first'),b=admit('second'),ref={articleId:a.article.id,revisionId:a.revision.id};
 const result=await post([ref,{articleId:b.article.id,revisionId:b.revision.id}]);assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.items.length,2);assert.equal(result.body.items[0].article.canonicalArticleId,a.article.id);assert.ok(result.body.items[0].objectId);assert.equal(result.cache,'no-store');
 // What a workflow keeps of a selection, and what a report, Analytics and a later change of a source do with it:
 // tests/flowMemoryLineage.test.ts, with the real services and stores.
 const sourceText='The harbor inspection found three replacement gates. The council approved repairs.';
 const saved=store.retainReaderSourceSnapshot(ref,{title:'Harbor source',content:sourceText,htmlContent:'<p>'+sourceText+'</p>',excerpt:'Harbor',byline:'Reporter',siteName:'Qualification News',length:sourceText.length,extractionMethod:'readability'});
 const passage={...ref,text:'The council approved repairs.'},selected=await post([ref],{origin:'article-reader',passage});
 assert.equal(selected.status,200,JSON.stringify(selected.body));assert.equal(selected.body.items[0].passage.namespace,saved.namespace);assert.equal(selected.body.items[0].passage.sourceId,saved.sourceId);
 assert.equal(sourceText.slice(selected.body.items[0].passage.start,selected.body.items[0].passage.end),passage.text,'server locates the literal quote in the retained source');
 assert.equal((await post([ref],{passage:{...passage,text:'An invented claim.'}})).status,422,'a client-selected quote is not source authority');
 assert.equal((await post([ref],{passage:{...passage,articleId:b.article.id}})).status,400,'passages cannot be attached to another article');
 assert.equal((await post([ref,ref])).status,400,'duplicate publications rejected');assert.equal((await post([ref],{sensitivity:'public'})).status,400,'client cannot nominate grants or sensitivity');assert.equal((await post([{...ref,revisionId:'stale'}])).status,409,'new head is not silently substituted');
 // The 409 names each changed article with its current revision, so the person can choose that version; it is checked again.
 const stale=await post([{...ref,revisionId:'stale'},{articleId:b.article.id,revisionId:b.revision.id}]);
 assert.deepEqual(stale.body.updated,[{articleId:ref.articleId,revisionId:ref.revisionId,title:stale.body.updated[0].title}],'only the changed article is named, with its current revision');
 assert.equal(typeof stale.body.updated[0].title,'string');assert.equal(stale.body.items,undefined,'nothing is resolved for sending from a stale selection');
 assert.equal((await post([{articleId:ref.articleId,revisionId:stale.body.updated[0].revisionId},{articleId:b.article.id,revisionId:b.revision.id}])).status,200,'the chosen current revision resolves');assert.equal((await post([{articleId:'unknown',revisionId:'unknown'}])).status,404);
 const db=(store as any).db;
 const bSource=db.prepare('SELECT world_memory_source_id id FROM intel_news_memory_projections WHERE id=?').get(b.projection.id).id;
 db.prepare("UPDATE intel_world_memory_sources SET sensitivity='private' WHERE id=?").run(bSource);
 assert.equal((await post([{articleId:b.article.id,revisionId:b.revision.id}])).status,404,'private source does not become public via a canonical article ID');
 db.prepare("UPDATE intel_world_memory_sources SET sensitivity='public' WHERE id=?").run(bSource);
 const bRef={articleId:b.article.id,revisionId:b.revision.id};
 const fresh=await post([bRef],{origin:'article-reader'});
 assert.equal(fresh.status,200);
 assert.equal(fresh.body.items[0].readerSource.id,bSource);
 const held=db.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id=?').get(bSource).metadata_json;
 db.prepare("UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.policyEnvelope.allowedApplications',json_array('files')) WHERE id=?").run(bSource);
 assert.equal((await post([bRef],{origin:'article-reader'})).status,404,'Files-only access cannot reopen an exact Reader edition');
 db.prepare('UPDATE intel_world_memory_sources SET metadata_json=? WHERE id=?').run(held,bSource);
 const originalRead=reads.feedReferences.bind(reads);
 reads.feedReferences=async(...args:Parameters<typeof originalRead>)=>{const candidates=await originalRead(...args);db.prepare("UPDATE intel_world_memory_sources SET sensitivity='private' WHERE id=?").run(bSource);return candidates;};
 assert.equal((await post([{articleId:b.article.id,revisionId:b.revision.id}])).status,404,'a receipt that became private while the worker was queued is rechecked');
 reads.feedReferences=originalRead;db.prepare("UPDATE intel_world_memory_sources SET sensitivity='public' WHERE id=?").run(bSource);
 const objectId=result.body.items[0].objectId;store.deleteWorldMemoryObject(objectId);
 assert.equal((await post([ref])).status,404,'withdrawn record cannot be sent');assert.equal((await post([{articleId:b.article.id,revisionId:b.revision.id},ref])).status,404,'mixed batch is atomic, no silent partial selection');
 assert.equal(newsHandoffSchema.safeParse({version:1,origin:'global-feed',records:Array.from({length:61},(_,i)=>({articleId:String(i),revisionId:'r'}))}).success,false);
 // A report that came through a platform shows the publisher that it names, never the platform (20 Dec 2026: The
 // Washington Post and CNN had no mark when MSN carried their reports).
 const carried=(source:string,host:string)=>publisherIconUrl({source,sourceUrl:`https://${host}`,link:`https://${host}/en-us/news/other/a-report`});
 assert.equal(carried('The Washington Post','www.msn.com'),'/api/news/publisher-mark/washingtonpost.com');assert.equal(carried('CNN','www.msn.com'),'/api/news/publisher-mark/cnn.com');
 assert.match(String(carried('CBS News','www.msn.com')),/cbsnews/);assert.equal(carried('Fox News','finance.yahoo.com'),'/api/news/publisher-mark/foxnews.com','not the mark of Yahoo');
 assert.match(String(carried('Yahoo Finance','finance.yahoo.com')),/yahoo/);assert.equal(carried('Invented outlet','www.msn.com'),null,'a name that the app does not know gets no mark');
 assert.equal(publisherIconUrl({source:'Invented outlet',link:'https://unrecognized.example/'}),'/api/news/publisher-mark/unrecognized.example','another publisher: its own site\'s mark, through the app');assert.equal(publisherIconUrl({source:'Invented outlet'}),null,'no report address: no mark');assert.equal(publisherIconUrl({source:'BBC News',link:'https://www.bbc.com/news/a'}),'/publishers/bbc-com.ico');assert.equal(publisherIconUrl({source:'Unknown',link:'https://bbc.com.evil.test/'}),'/api/news/publisher-mark/bbc.com.evil.test','a look-alike host gets its own mark, never the BBC one');
 console.log('Public News handoff: exact revisions, stable Memory IDs, bounded atomic selection, no client grants, withdrawal and publisher-origin icons. No model service constructed.');
}finally{reads.close();store.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(root,{recursive:true,force:true});}
