import assert from 'node:assert/strict';
import {mock} from 'node:test';
import React, {act} from 'react';
import {JSDOM} from 'jsdom';
import type {Article} from '../src/store/useNewsStore';

const dom = new JSDOM('<div id="root"></div>', {url:'http://localhost:3000/',pretendToBeVisual:true});
for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true})){
  Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
}
const calls:{query:URLSearchParams; signal:AbortSignal; finish:(response:Response)=>void}[]=[];
const realFetch=globalThis.fetch;
globalThis.fetch=(input,options)=>new Promise<Response>(finish=>{
  const url=new URL(String(input),dom.window.location.href);
  assert.equal(url.pathname,'/api/connectors/research/reader-analysis/cache');
  assert.equal(options?.cache,'no-store');
  calls.push({query:url.searchParams,signal:options!.signal!,finish});
});
const {createRoot}=await import('react-dom/client');
const {default:Brief}=await import('../src/features/global-feed/ui/ProgressiveNewsBrief');
const el=document.getElementById('root')!,root=createRoot(el);
const article={id:'local',title:'Fixture',canonicalArticleId:'article-1',canonicalRevisionId:'revision-1',
  contentSnippet:'Publisher preview.',link:'https://example.test/report'} as Article;
const render=(current:Article)=>act(async()=>{root.render(<Brief article={current} onOpenReader={()=>{}}/>);});
const invalidate=()=>act(async()=>{window.dispatchEvent(new dom.window.Event('world-memory:invalidated'));});
const finish=(index:number,synopsis:string,status=200)=>act(async()=>{
  calls[index].finish(Response.json({analysis:{
    memoryRetention:{status:'retained',objectId:'object-id',analysisVersionId:'analysis-id'},
    knowledge:{schemaVersion:'reader-knowledge/v1',synopsis,entities:[],provenance:{modelRoute:'synthetic'}},
  }},{status}));
});
const advance=(ms:number)=>act(async()=>{mock.timers.tick(ms);});
const refresh=()=>el.querySelector<HTMLButtonElement>('[aria-label="Refresh saved analysis"]');
mock.timers.enable({apis:['setTimeout']});
try{
  await render(article);
  assert.deepEqual([calls[0].query.get('articleId'),calls[0].query.get('revisionId')],['article-1','revision-1']);
  await invalidate();
  await finish(0,'Withdrawn edition.');
  assert.doesNotMatch(el.textContent||'',/Withdrawn/,'response ignored even if transport does not stop');
  assert.ok(calls[0].signal.aborted);
  await invalidate();
  await advance(149);
  assert.equal(calls.length,1);
  assert.match(el.textContent||'',/Checking saved analysis/,'an aborted finalizer cannot end the check');
  await advance(1);
  assert.equal(calls.length,2,'one restart for the burst');
  await finish(1,'Current edition.');
  assert.match(el.textContent||'',/Current edition/);
  await invalidate();
  assert.doesNotMatch(el.textContent||'',/Current edition/,'revocation removes the completed edition immediately');
  await advance(150);
  await invalidate();
  await advance(150);
  await finish(3,'Rejected.',403);
  await finish(2,'Withdrawn late edition.');
  assert.match(el.textContent||'',/cannot be read now/);
  assert.doesNotMatch(el.textContent||'',/Withdrawn|Rejected|No analysis is saved/);
  await act(async()=>{refresh()!.click();});
  await render({...article,canonicalRevisionId:'revision-2'});
  assert.ok(calls[4].signal.aborted);
  assert.equal(calls[5].query.get('revisionId'),'revision-2');
  await finish(5,'Later revision.');
  await finish(4,'Old revision.');
  assert.match(el.textContent||'',/Later revision/);
  assert.doesNotMatch(el.textContent||'',/Old revision/);
  await invalidate();
  for(const missing of ['canonicalArticleId','canonicalRevisionId'] as const){
    await render({...article,[missing]:undefined});
    assert.equal(refresh(),null);
    await invalidate();
    await advance(150);
    assert.equal(calls.length,6,'an incomplete identity cannot initiate or retry a Reader check');
    assert.match(el.textContent||'',/Publisher preview/);
  }
  console.log('Saved briefs clear synchronously, coalesce invalidation and require the exact current article and revision.');
}finally{
  await act(async()=>{root.unmount();});
  mock.timers.reset();
  globalThis.fetch=realFetch;
  dom.window.close();
}
