import assert from 'node:assert/strict';
import express from 'express';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {planAppMemoryWrite,type AdapterItem} from '../src/platform/memory/adapter/appDataAdapter';
import {addToSavedCache,mergeRemovals,removeFromSavedCache,checkSavedArticles,decodeSavedArticles,mergeSavedArticles,readSavedArticlesCache,reconcileSavedArticles,retainSavedArticles,SAVED_ARTICLES_FEATURE,SAVED_ARTICLES_LIMIT,savedArticleRef,savedArticlesItem,validSavedArticles,type SavedArticleRef,type SavedArticlesDeps} from '../src/features/global-feed/ui/savedArticlesMemory';
import {appRecordText} from '../src/platform/memory/server/sources/appRecordText';

// Global Feed's saved articles in Unified Memory (18 Dec 2026): one list record of references through the shared
// adapter, read back and joined with this device's items, sent once, retried after a failure, a newer reference wins,
// 500 at most, missing dates stay missing. Fake transport only; the status route runs on an in-memory store.
const item=(n:number,timestamp:number,article:Record<string,unknown>={})=>({id:'local-'+n,type:'parsed_article',timestamp,scope:'https://example.test/story-'+n,
 content:{article:{id:'feed-'+n,title:'Synthetic harbour story '+n,link:'https://example.test/story-'+n,source:'Synthetic Wire',pubDate:'2026-12-01T10:00:00Z',
  canonicalArticleId:'article-'+n,canonicalRevisionId:'revision-'+n,...article},parsed:{content:'SYNTHETIC PUBLISHER BODY '+n},sourceFrame:{text:'SYNTHETIC FRAME TEXT'},summary:{strategicImpact:['x']}}});

// A saved item becomes a reference: identity, link, title, publisher, date as stored, saved time. No text.
const a=savedArticleRef(item(1,1_000))!,b=savedArticleRef(item(2,2_000,{canonicalObjectId:'wmobj_story_2'}))!;
assert.deepEqual(a,{title:'Synthetic harbour story 1',url:'https://example.test/story-1',articleId:'article-1',revisionId:'revision-1',publisher:'Synthetic Wire',publishedAt:'2026-12-01T10:00:00Z',savedAt:1_000});
assert.equal(b.objectId,'wmobj_story_2');
const undated=savedArticleRef(item(3,3_000,{pubDate:''}))!;
assert.equal('publishedAt' in undated,false,'a missing publication date stays missing (never "now")');
assert.equal(savedArticleRef(item(4,4_000,{sourceType:'email'})),null,'mail stays on this device');
assert.equal(savedArticleRef(item(5,5_000,{title:''})),null);
const noCanonical=savedArticleRef(item(6,6_000,{canonicalArticleId:undefined}))!;
assert.equal('revisionId' in noCanonical,false,'a revision without its article is not kept');

// The record: the shared adapter retains it under one stable source, it decodes back, research reads its sentence.
{
 const plan=planAppMemoryWrite(SAVED_ARTICLES_FEATURE,savedArticlesItem([b,a,undated],9_000));
 assert.equal(plan.mode,'retained');
 if(plan.mode!=='retained')throw Error('unreachable');
 assert.equal(plan.packet.id,'wm_app_data_feed-saved-articles_saved-articles');
 assert.equal(plan.packet.title,'Global Feed saved articles (3)');
 assert.doesNotMatch(plan.packet.text!,/SYNTHETIC PUBLISHER BODY|SYNTHETIC FRAME TEXT/,'no article text is copied');
 const payload=JSON.parse(plan.packet.text!);
 assert.deepEqual(decodeSavedArticles(payload),{entries:[b,a,undated],savedAt:9_000});
 assert.equal(appRecordText('app_snapshot',payload),'Global Feed has 3 saved articles; the newest are “Synthetic harbour story 2” (Synthetic Wire), “Synthetic harbour story 1” (Synthetic Wire) and “Synthetic harbour story 3” (Synthetic Wire).');
 assert.equal(decodeSavedArticles({content:{data:{schema:'other',savedAt:1,entries:[]}}}),null,'another format is not read as the list');
 assert.equal(decodeSavedArticles({content:{data:{schema:'gods-eye.feed-saved-articles.v1',savedAt:1,entries:[{title:'x'}]}}}),null,'a bad entry is refused, not repaired');
}

// The bound: 500 newest. A longer list from Memory is refused.
{
 const many:SavedArticleRef[]=Array.from({length:600},(_,n)=>({title:'Story '+n,url:'https://example.test/bound-'+n,savedAt:n}));
 const merged=mergeSavedArticles(many);
 assert.equal(merged.length,SAVED_ARTICLES_LIMIT);
 assert.equal(merged[0].title,'Story 599');assert.equal(merged.at(-1)!.title,'Story 100');
 assert.equal(validSavedArticles(many.slice(0,501)),null);
}

// Each article once (by canonical ID or link). The newer reference wins; what it lacks comes from the older one.
{
 const older={...b,savedAt:100},newer={title:'Synthetic harbour story 2 (updated)',url:'https://www.example.test/story-2/',savedAt:200};
 assert.deepEqual(mergeSavedArticles([older],[newer]),[{title:'Synthetic harbour story 2 (updated)',url:'https://www.example.test/story-2/',articleId:'article-2',revisionId:'revision-2',objectId:'wmobj_story_2',publisher:'Synthetic Wire',publishedAt:'2026-12-01T10:00:00Z',savedAt:200}]);
}

const RECORD={recordId:'obj_saved',sourceId:'wm_app_data_feed-saved-articles_saved-articles',namespace:'payload',title:'Global Feed saved articles'};
function device(memory:{payload:unknown;commit:boolean;unreadable?:boolean}){
 const values=new Map<string,string>(),writes:AdapterItem[]=[];let clock=10_000,fail=false;
 const deps:SavedArticlesDeps={
  write:async next=>{
   if(fail)throw Error('Memory staging busy; local copy preserved.');
   writes.push(next);const plan=planAppMemoryWrite(SAVED_ARTICLES_FEATURE,next);
   if(plan.mode!=='retained')return {status:plan.mode,reason:plan.reason};
   if(memory.commit)memory.payload=JSON.parse(plan.packet.text!);
   return {status:'stored-pending',sourceId:plan.packet.id};
  },
  list:async input=>{assert.equal(input.topic,'feed-saved-articles');return memory.payload?[RECORD]:[];},
  receive:async(ref,decode)=>{
   if(memory.unreadable)return {status:'unavailable',contract:'unified-memory-receive/v1',ref,message:'This saved record is unavailable. Its source may have been withdrawn.'};
   const value=decode(memory.payload);
   return value?{status:'received',contract:'unified-memory-receive/v1',ref,value}:{status:'unsupported',contract:'unified-memory-receive/v1',ref,message:'no'};
  },
  status:async()=>[],
  storage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>{values.set(key,value);}},
  now:()=>clock+=1_000,
 };
 return {deps,writes,setFail:(value:boolean)=>{fail=value;}};
}

// Write, read back, join with another device's items; a newer Memory list replaces the older device copy.
{
 const memory={payload:null as unknown,commit:true};
 const one=device(memory),two=device(memory);
 const first=await reconcileSavedArticles([a,b],one.deps);
 assert.equal(first.state,'sent','the device items are sent the first time (backfill)');
 assert.deepEqual(first.entries.map(ref=>ref.articleId),['article-2','article-1']);
 assert.equal((await reconcileSavedArticles([a,b],one.deps)).state,'synced','sent once: Memory holds the list, nothing is sent again');
 assert.equal(one.writes.length,1);
 const c=savedArticleRef(item(7,7_000))!;
 const second=await reconcileSavedArticles([c],two.deps);
 assert.equal(second.state,'sent');
 assert.deepEqual(second.entries.map(ref=>ref.articleId),['article-7','article-2','article-1'],'Memory\'s list is joined with this device\'s items');
 // Device one lost its store: its read-back still lists every saved article, from Memory.
 const back=await reconcileSavedArticles([],one.deps);
 assert.equal(back.state,'synced');
 assert.deepEqual(back.entries.map(ref=>ref.articleId),['article-7','article-2','article-1']);
 assert.deepEqual(readSavedArticlesCache(one.deps.storage).entries.map(ref=>ref.articleId),['article-7','article-2','article-1'],'the device copy now matches Memory');
 assert.equal(one.writes.length,1,'reading back sends nothing');
 // A newer reference saved on device two (a new revision) wins over device one's older one.
 const revised={...b,revisionId:'revision-2b',savedAt:8_000};
 assert.equal((await reconcileSavedArticles([revised],two.deps)).state,'sent');
 const again=await reconcileSavedArticles([b],one.deps);
 assert.equal(again.state,'synced');
 assert.equal(again.entries.find(ref=>ref.articleId==='article-2')!.revisionId,'revision-2b');
}

// Queued is not committed: the same list is not queued again while Memory has not taken it yet.
{
 const memory={payload:null as unknown,commit:false};
 const one=device(memory);
 assert.equal((await reconcileSavedArticles([a],one.deps)).state,'sent');
 assert.equal((await reconcileSavedArticles([a],one.deps)).state,'kept');
 assert.equal(one.writes.length,1);
 assert.equal((await reconcileSavedArticles([a,b],one.deps)).state,'sent','a new saved article is sent');
}

// A failed send stays pending and is sent at the next opening.
{
 const memory={payload:null as unknown,commit:false};
 const one=device(memory);
 one.setFail(true);
 await assert.rejects(reconcileSavedArticles([a],one.deps),/staging busy/);
 assert.ok(readSavedArticlesCache(one.deps.storage).pendingAt!==undefined);
 one.setFail(false);
 assert.equal((await reconcileSavedArticles([a],one.deps)).state,'sent');
 assert.equal(readSavedArticlesCache(one.deps.storage).pendingAt,undefined);
}

// Memory's list cannot be read: this device's copy is shown and nothing is sent over it.
{
 const memory={payload:JSON.parse((planAppMemoryWrite(SAVED_ARTICLES_FEATURE,savedArticlesItem([a],5)) as any).packet.text),commit:true,unreadable:true};
 const one=device(memory);
 const result=await reconcileSavedArticles([b],one.deps);
 assert.equal(result.state,'unavailable');
 assert.deepEqual(result.entries.map(ref=>ref.articleId),['article-2']);
 assert.equal(one.writes.length,0);
}

// Settings › Memory switched off for Global Feed: said, never called saved.
{
 const memory={payload:null as unknown,commit:true};
 const one=device(memory);
 await assert.rejects(retainSavedArticles([a],{...one.deps,write:async()=>({status:'working-state',reason:'Saving to Memory is off for Global Feed.'})}),/off for Global Feed/);
 assert.ok(readSavedArticlesCache(one.deps.storage).pendingAt!==undefined,'the list stays pending');
}

// Nothing saved anywhere: nothing is sent.
{
 const one=device({payload:null,commit:true});
 assert.equal((await reconcileSavedArticles([],one.deps)).state,'kept');
 assert.equal(one.writes.length,0);
}

// Removing (22 Dec 2026): the article leaves the list here and in Memory, another copy of the list does not bring it
// back, and saving it again later does. The last one leaves an empty list, which is sent too.
{
 const memory={payload:undefined as unknown,commit:true},first=device(memory),second=device(memory);
 await reconcileSavedArticles([a,b],first.deps);await reconcileSavedArticles([],second.deps);
 removeFromSavedCache({articleId:'article-1',url:'https://www.example.test/story-1/'},first.deps.storage,5_000);
 const sent=await reconcileSavedArticles([],first.deps);
 assert.equal(sent.state,'sent');assert.deepEqual(sent.entries.map(ref=>ref.articleId),['article-2']);
 const other=await reconcileSavedArticles([],second.deps);
 assert.deepEqual(other.entries.map(ref=>ref.articleId),['article-2'],'the other device still had it');assert.equal(other.state,'synced');
 assert.equal((await reconcileSavedArticles([],first.deps)).state,'synced','nothing is sent twice');
 const again=await reconcileSavedArticles([{...a,savedAt:6_000}],second.deps);
 assert.deepEqual(again.entries.map(ref=>ref.articleId),['article-1','article-2'],'saved again after the removal');
 removeFromSavedCache({articleId:'article-1'},second.deps.storage,7_000);removeFromSavedCache({articleId:'article-2'},second.deps.storage,7_000);
 const empty=await reconcileSavedArticles([],second.deps);assert.equal(empty.state,'sent');assert.deepEqual(empty.entries,[]);
 addToSavedCache(b,second.deps.storage,8_000);
 assert.deepEqual((await reconcileSavedArticles([],second.deps)).entries.map(ref=>ref.savedAt),[8_000],'undo puts it back as saved now');
 assert.deepEqual(mergeRemovals([{key:'article:x',at:1},{key:'article:x',at:3},{key:'bad',at:9},{at:2}],undefined,'no'),[{key:'article:x',at:3}]);
}

// Remove and Undo before the list was ever synced (a first start, or Memory not available): only the device's own item
// knows the article. Undo brings it back to the list, and the next sync keeps it: also when the clock went back in
// between, and when the full store does not take the item back.
{
 const {useAppStore}=await import('../src/store/useAppStore'),{removeSavedArticle,localSavedArticleRefs}=await import('../src/features/global-feed/ui/useSavedArticles');
 const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,String(value));},removeItem:(key:string)=>{values.delete(key);}};
 const before={window:(globalThis as any).window,localStorage:(globalThis as any).localStorage,fetch:globalThis.fetch,warn:console.warn,now:Date.now};
 Object.assign(globalThis,{localStorage:storage,window:Object.assign(new EventTarget(),{localStorage:storage,setTimeout,clearTimeout}),fetch:async()=>{throw Error('Memory is not available.');}});console.warn=()=>{};
 try{
  useAppStore.setState({storage:{articles:[item(1,1_000),item(2,2_000)]} as any,archivedStorage:{}});
  const memory={payload:undefined as unknown,commit:false,unreadable:true},{deps}=device(memory),list=async()=>(await reconcileSavedArticles(localSavedArticleRefs(useAppStore.getState()),{...deps,storage})).entries.map(ref=>ref.articleId);
  assert.deepEqual(readSavedArticlesCache(storage).entries,[],'the list was never synced');
  Date.now=()=>50_000;const undo=removeSavedArticle({articleId:'article-1',url:'https://example.test/story-1'});
  assert.deepEqual(await list(),['article-2']);
  Date.now=()=>40_000;undo();
  assert.deepEqual(await list(),['article-1','article-2'],'Undo keeps the article after the next sync too');
  assert.equal(useAppStore.getState().storage.articles.length,2);
  const refused=removeSavedArticle({articleId:'article-2',url:'https://example.test/story-2'});useAppStore.setState({archivedStorage:{}});refused();
  assert.deepEqual((await list()).sort(),['article-1','article-2'],'the list keeps the reference without the device item');
  await new Promise(done=>setTimeout(done,20));
 }finally{Object.assign(globalThis,{localStorage:before.localStorage,window:before.window,fetch:before.fetch});console.warn=before.warn;Date.now=before.now;}
}

// The status check asks in batches of 200 and only for articles with a canonical ID.
{
 const calls:number[]=[];
 const refs:SavedArticleRef[]=[...Array.from({length:450},(_,n)=>({title:'S'+n,articleId:'article-'+n,revisionId:'r',savedAt:n})),{title:'No ID',url:'https://example.test/x',savedAt:1}];
 const found=await checkSavedArticles(refs,{status:async ids=>{calls.push(ids.length);return ids.map(articleId=>({articleId,status:'withdrawn' as const}));}});
 assert.deepEqual(calls,[200,200,50]);
 assert.equal(found.size,450);
}

// The status route: an article kept, one withdrawn by review, one unknown. Status only, no text.
{
 const root=await mkdtemp(path.join(os.tmpdir(),'ge-feed-saved-'));
 Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
 const [{IntelRuntimeStore},{WorldMemoryReadService},{registerNewsHandoffRoute}]=await Promise.all([import('../src/platform/memory/server/intelRuntimeStore'),import('../src/platform/memory/server/worldMemoryReadService'),import('../src/features/global-feed/server/canonical/newsHandoff')]);
 const store=new IntelRuntimeStore(':memory:'),reads=new WorldMemoryReadService(store),app=express();app.use(express.json());
 registerNewsHandoffRoute(app,(_req,_res,next)=>next(),store,reads);
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
 const post=async(body:unknown)=>{const response=await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/news/canonical/references/status`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:response.status,body:await response.json()};};
 try{
  const admit=(suffix:string)=>store.ingestCanonicalNewsObservation({provider:'Qualification',producerId:suffix,url:'https://example.test/saved-'+suffix,title:'Synthetic saved story '+suffix,summary:'Synthetic summary.',content:'Synthetic content. '.repeat(30),publisher:'Synthetic Wire',publishedAt:'2026-12-01T10:00:00Z',topic:'WORLD'});
  const kept=admit('kept'),withdrawn=admit('withdrawn');
  store.reviewCanonicalNewsProjection(withdrawn.projection.id,{decision:'reject',reason:'Synthetic withdrawal.'});
  const result=await post({articleIds:[kept.article.id,withdrawn.article.id,'article-unknown']});
  assert.equal(result.status,200,JSON.stringify(result.body));
  assert.deepEqual(result.body.items,[{articleId:kept.article.id,status:'available',revisionId:kept.revision.id},{articleId:withdrawn.article.id,status:'withdrawn'},{articleId:'article-unknown',status:'unknown'}]);
  assert.equal((await post({articleIds:Array.from({length:201},(_,n)=>'a'+n)})).status,400);
  assert.equal((await post({articleIds:[],extra:true})).status,400);
 }finally{server.close();store.close?.();await rm(root,{recursive:true,force:true});}
}
console.log('Global Feed saved articles Memory tests passed.');
