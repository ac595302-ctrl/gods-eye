import assert from 'node:assert/strict';
import {scheduleArticleRecordConsolidation} from '../src/platform/memory/server/articleRecordConsolidation';

// F-095: the running app consolidates legacy per-revision records in small paged
// batches, stops on shutdown, and a failed batch never crashes the server.
const page=(articles:number,next:string|null)=>({dryRun:false,articles,consolidated:articles,mergedRecords:articles,skipped:0,nextAfterArticleId:next,articleReports:[]});
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const calls:Array<string|undefined>=[];const logs:string[]=[];
const pages=[page(20,'a20'),page(20,'a40'),page(5,null)];
const run=scheduleArticleRecordConsolidation({consolidateCanonicalNewsArticleRecords:(input:any)=>{calls.push(input.afterArticleId);assert.equal(input.dryRun,undefined);return pages.shift()!;}} as any,{startDelayMs:0,pauseMs:0,log:message=>logs.push(message)});
await wait(50);
assert.deepEqual(calls,[undefined,'a20','a40'],'pages resume after the last article of each batch');
assert.deepEqual(run.totals,{articles:45,mergedRecords:45,skipped:0,batches:3});
assert.match(logs[0],/45 articles, 45 records merged/);

let stoppedCalls=0;
const stopped=scheduleArticleRecordConsolidation({consolidateCanonicalNewsArticleRecords:()=>{stoppedCalls++;return page(20,'next');}} as any,{startDelayMs:0,pauseMs:20});
await wait(5);stopped.stop();await wait(60);
assert.equal(stoppedCalls,1,'stop prevents further batches');

const failing:string[]=[];
scheduleArticleRecordConsolidation({consolidateCanonicalNewsArticleRecords:()=>{throw Error('database busy');}} as any,{startDelayMs:0,log:message=>failing.push(message)});
await wait(20);
assert.match(failing[0],/paused: database busy/,'a failure is reported and retried on the next start');
let idle=0;
scheduleArticleRecordConsolidation({consolidateCanonicalNewsArticleRecords:()=>{idle++;return page(0,null);}} as any,{startDelayMs:0,log:()=>assert.fail('nothing to report')});
await wait(20);
assert.equal(idle,1,'with nothing left a start costs one query');
// The boot freeze: with no work, the main-thread scan never runs.
let scans=0;
scheduleArticleRecordConsolidation({articleRecordsPending:async()=>false,consolidateCanonicalNewsArticleRecords:()=>{scans++;return page(0,null);}} as any,{startDelayMs:0,log:()=>assert.fail('nothing to report')});
await wait(20);
assert.equal(scans,0,'no pending records means no main-thread scan');
scheduleArticleRecordConsolidation({articleRecordsPending:async()=>true,consolidateCanonicalNewsArticleRecords:()=>{scans++;return page(1,null);}} as any,{startDelayMs:0,log:()=>undefined});
await wait(20);
assert.equal(scans,1,'pending records still consolidate');
const checkFailed:string[]=[];let scansAfterFailure=0;
scheduleArticleRecordConsolidation({articleRecordsPending:async()=>{throw Error('worker unavailable');},consolidateCanonicalNewsArticleRecords:()=>{scansAfterFailure++;return page(0,null);}} as any,{startDelayMs:0,log:message=>checkFailed.push(message)});
await wait(20);
assert.equal(scansAfterFailure,0,'a failed check does not fall back to scanning on the main thread');
assert.match(checkFailed[0],/worker unavailable/);
const stoppedBeforeCheck=scheduleArticleRecordConsolidation({articleRecordsPending:async()=>true,consolidateCanonicalNewsArticleRecords:()=>{scansAfterFailure++;return page(0,null);}} as any,{startDelayMs:5,log:()=>undefined});
stoppedBeforeCheck.stop();await wait(20);assert.equal(scansAfterFailure,0,'stop cancels a pending start');
// 22 Dec 2026: the check itself read the metadata of every record at each start. It goes on after the last checked record.
{
  const [fs,os,path]=await Promise.all([import('node:fs'),import('node:os'),import('node:path')]);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-article-check-'));
  Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
  const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
  const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
  try{
    const add=(key:string,metadata:Record<string,unknown>={})=>store.upsertWorldMemoryObject({canonicalKey:key,kind:'evidence',subtype:'note',displayLabel:key,description:'A record.',metadata} as any);
    const from:number[]=[];store.articleRecordsReader=async after=>{from.push(after);return store.hasArticleRecordsToConsolidate(after);};
    add('fx:one');add('fx:two');
    assert.equal(await store.articleRecordsPending(),false);assert.equal(await store.articleRecordsPending(),false);
    assert.deepEqual(from,[0],'nothing new: the reader is not asked');
    add('fx:three');assert.equal(await store.articleRecordsPending(),false);assert.deepEqual(from,[0,2]);
    add('fx:old-shape',{upstreamId:'canonical-news-revision:r1',canonicalArticleId:'a1'});
    assert.equal(await store.articleRecordsPending(),true);assert.equal(await store.articleRecordsPending(),true,'it waits until it is done');
  }finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
}
console.log('Article record consolidation pages, stops and fails safely.');
