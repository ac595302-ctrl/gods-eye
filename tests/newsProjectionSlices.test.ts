import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

// Automatic news projection one article per event-loop turn (23 Nov 2026: a 60-article batch held the server for
// 39.6 s on the owner profile). SYNTHETIC stores; the expected results are the synchronous function's own.
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-projection-slices-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{automaticallyProjectUnifiedNewsArticles,automaticallyProjectUnifiedNewsArticlesInSlices}]=await Promise.all([
 import('../src/platform/memory/server/intelRuntimeStore'),import('../src/features/global-feed/server/canonical/canonicalNewsBridge')]);
const article=(n:number)=>({id:'slice-'+n,title:`Harbour berth ${n} reopens after inspection`,link:`https://example.test/slice-${n}`,url:`https://example.test/slice-${n}`,source:'Qualification News',
 sourceId:'qualification-news',provider:'rss',pubDate:`2026-11-2${n%3}T10:00:00Z`,contentSnippet:`Berth ${n} reopened.`,category:'WORLD',tags:[],image:''} as any);
const sync=new IntelRuntimeStore(path.join(root,'sync.sqlite')),sliced=new IntelRuntimeStore(path.join(root,'sliced.sqlite'));
const shape=(result:any)=>({diagnostics:{...result.diagnostics,errors:result.diagnostics.errors.map((e:any)=>e.stage+':'+e.articleId)},outcomes:result.outcomes.map((o:any)=>o.articleId+':'+o.status)});
try{
 const batch=[1,2,3,4,5,6,7].map(article);
 const expected=automaticallyProjectUnifiedNewsArticles(batch,{topic:'WORLD',limit:5,writer:sync});
 // Other work runs between articles: a callback queued now runs before the sliced batch finishes.
 let between=0;const ticker=setInterval(()=>{between++;},0);
 const run=automaticallyProjectUnifiedNewsArticlesInSlices(batch,{topic:'WORLD',limit:5,writer:sliced});
 const actual=await run;clearInterval(ticker);
 assert.ok(between>0,'the event loop served other callbacks during the batch');
 assert.deepEqual(shape(actual),shape(expected),'same counts, outcomes and order as one synchronous batch');
 assert.equal(actual.diagnostics.attempted,5);assert.equal(actual.diagnostics.skipped,2);
 assert.equal(actual.articles.length,7);

 // A save that a page shows never waits long for a quiet moment (23 Dec 2026: pictures that kept arriving began the wait
 // again before every article). Here a request ends every 60 ms, so there is no quiet moment at all.
 {
  const {foregroundRequestTracker}=await import('../src/server/foregroundPriority'),{EventEmitter}=await import('node:events');
  const busy=setInterval(()=>{const res=new EventEmitter();foregroundRequestTracker({originalUrl:'/api/media/x',url:'/api/media/x',headers:{}} as any,res as any,()=>undefined);res.emit('finish');},60);
  const own=new IntelRuntimeStore(path.join(root,'asked.sqlite')),many=Array.from({length:24},(_,n)=>article(100+n));let worked=-1;
  const began=performance.now(),result=await automaticallyProjectUnifiedNewsArticlesInSlices(many,{topic:'WORLD',limit:60,writer:own,asked:true,onWorked:ms=>{worked=ms;}}),took=performance.now()-began;
  clearInterval(busy);own.close();
  assert.equal(result.outcomes.length,24);assert.equal(result.diagnostics.failed,0);
  assert.ok(worked>=0&&took-worked<3_000,`24 articles waited ${Math.round(took-worked)} ms in all (work ${worked} ms)`);
 }

 // Reconcile in slices: one shared run for concurrent callers, and the same totals as the synchronous reconcile.
 const db=(store:any)=>store.db as import('better-sqlite3').Database;
 for(const store of [sync,sliced])db(store).prepare("UPDATE intel_news_memory_projections SET status='pending',review_status='pending',promotion_batch_id=NULL").run();
 const syncResult=sync.reconcileCurrentCanonicalNewsAutomaticProjection({limit:20});
 const first=sliced.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({limit:20}),second=sliced.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({limit:20});
 assert.equal(first,second,'a call made during a run shares it');
 const slicedResult=await first;
 const totals=(r:any)=>({attempted:r.attempted,projected:r.projected,promoted:r.promoted,reused:r.reused,failed:r.failed,remaining:r.remaining});
 assert.deepEqual(totals(slicedResult),totals(syncResult));
 assert.ok(slicedResult.attempted>0,'the fixture had projections to reconcile');
 const third=sliced.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({limit:20});
 assert.notEqual(third,first,'a later call starts a new run');await third;
 // A given pause runs before every projection (17 Dec 2026: the server passes yieldToForeground, so a view asked for
 // meanwhile is answered before the next projection starts, not only between event-loop turns).
 db(sliced).prepare("UPDATE intel_news_memory_projections SET status='pending',review_status='pending',promotion_batch_id=NULL").run();
 let pauses=0,during=0;const paused=sliced.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({limit:20,pause:async()=>{pauses++;await new Promise(resolve=>setTimeout(resolve,1));during++;}});
 const pausedResult=await paused;
 assert.ok(pausedResult.attempted>1,'the fixture reconciles more than one projection');
 assert.equal(pauses,pausedResult.attempted,'one pause before each projection, the first included');assert.equal(during,pauses);
 assert.deepEqual(totals(pausedResult),totals(syncResult),'pausing changes when, not what');
 // What a run takes: waiting articles first, failed ones last and at most five, so failures never hold up the rest
 // (30 Nov 2026: one article that failed every time kept 3,320 waiting). The plan can come from its own connection.
 const rows=db(sync).prepare('SELECT id FROM intel_news_memory_projections ORDER BY id').all() as Array<{id:string}>;
 const failing=rows.slice(0,2).map(row=>row.id),waiting=rows.slice(2).map(row=>row.id);
 const set=db(sync).prepare("UPDATE intel_news_memory_projections SET status=?,review_status='pending',reviewed_by='server-policy:canonical-news-auto-project-v1',promotion_batch_id=NULL WHERE id=?");
 for(const id of failing)set.run('failed',id);for(const id of waiting)set.run('pending',id);
 const plan=sync.readCanonicalNewsReconcilePlan(20);
 assert.deepEqual(new Set(plan.ids.slice(0,waiting.length)),new Set(waiting),'waiting articles come first');
 assert.deepEqual(new Set(plan.ids.slice(waiting.length)),new Set(failing),'failed ones come last');
 assert.equal(plan.remaining,rows.length);
 assert.equal(sync.readCanonicalNewsReconcilePlan(1).ids.length,1);assert.equal(sync.readCanonicalNewsReconcilePlan(1).remaining,rows.length,'what remains is counted, not only what is taken');
 let asked=0,counts=0;sync.newsReconcilePlan=async(limit,count)=>{asked++;if(count)counts++;return sync.readCanonicalNewsReconcilePlan(limit,count);};
 // 22 Dec 2026: the queue is counted once, not once per call: Global Feed asks four articles at a time.
 const single=await sync.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({limit:1}),two=await sync.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({limit:1});
 assert.deepEqual([single.remaining,two.remaining,asked,counts],[rows.length-1,rows.length-2,2,1]);
 const planned=await sync.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({limit:20});
 assert.equal(asked,3);assert.equal(planned.attempted,rows.length-2);assert.equal(planned.remaining,0);assert.equal(counts,1,'a queue that fits in one plan needs no count');
 // Nothing waits: the next call plans once more, and after that none until a delivery changes.
 assert.equal((await sync.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({limit:20})).attempted,0);assert.equal(asked,4);
 for(let call=0;call<3;call++)assert.deepEqual(totals(await sync.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({limit:20})),{attempted:0,projected:0,promoted:0,reused:0,failed:0,remaining:0});
 assert.equal(asked,4,'no reader is started for an empty queue');
 db(sync).prepare("UPDATE intel_news_memory_projections SET status='pending',review_status='pending',promotion_batch_id=NULL,updated_at=? WHERE id=?").run(new Date(Date.now()+1000).toISOString(),waiting[0]);
 assert.equal((await sync.reconcileCurrentCanonicalNewsAutomaticProjectionInSlices({limit:20})).attempted,1,'a new article that waits is found');
 // Memory already holds the article live but the projection's own record of the delivery was lost (a restore, 26 Nov
 // 2026): a retry takes the earlier receipt instead of colliding with the revision number; nothing is sent twice.
 const one=db(sync).prepare("SELECT id,world_memory_source_id source,ingress_receipt_id receipt FROM intel_news_memory_projections WHERE status='projected' ORDER BY id LIMIT 1").get() as {id:string;source:string;receipt:string};
 assert.ok(one?.source&&one.receipt,'an article is in Memory');
 const sources=()=>(db(sync).prepare('SELECT COUNT(*) n FROM intel_world_memory_sources').get() as {n:number}).n,receipts=()=>(db(sync).prepare('SELECT COUNT(*) n FROM intel_world_memory_ingress_receipts').get() as {n:number}).n;
 const lose=()=>db(sync).prepare("UPDATE intel_news_memory_projections SET status='failed',error='World Memory source revision number was reused for different content.',world_memory_source_id=NULL,ingress_receipt_id=NULL,promotion_batch_id=NULL WHERE id=?").run(one.id);
 const before=[sources(),receipts()];lose();
 const again=sync.reviewCanonicalNewsProjection(one.id,{decision:'retry',deliveryMode:'automatic_policy',operatorLabel:'Automatic Global Feed delivery',reason:'Retry.'});
 assert.equal(again.item.projection.status,'projected');assert.equal(again.worldMemorySourceId,one.source);assert.equal(again.ingressReceiptId,one.receipt);assert.equal(again.replayed,true);
 assert.deepEqual([sources(),receipts()],before,'no second source and no second receipt');
 // A withdrawn source is never taken as delivered.
 lose();db(sync).prepare("UPDATE intel_world_memory_source_lifecycle SET state='deleted' WHERE source_id=?").run(one.source);
 assert.throws(()=>sync.reviewCanonicalNewsProjection(one.id,{decision:'retry',deliveryMode:'automatic_policy',operatorLabel:'Automatic Global Feed delivery',reason:'Retry.'}));
 console.log('newsProjectionSlices: sliced projection and reconcile match the synchronous results, serve other work between articles, and share concurrent runs');
}finally{sync.close();sliced.close();await rm(root,{recursive:true,force:true});}
