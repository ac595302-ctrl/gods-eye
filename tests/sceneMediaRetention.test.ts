import assert from 'node:assert/strict';
import {sceneMedia} from '../src/features/ask-ai/runtime/sceneMedia';
import type {ResearchCitation} from '../src/shared/externalResearch';
const original=globalThis.fetch;let reads=0;
globalThis.fetch=async()=>{reads++;return new Response(new Uint8Array([1,2,3,4]),{headers:{'content-type':'image/jpeg'}});};
try{
  const citations:ResearchCitation[]=[{id:'C1',provider:'news',remoteId:'a',title:'Source A',image:'https://example.test/a.jpg'},{id:'C2',provider:'news',remoteId:'b',title:'Source B',image:'https://example.test/b.jpg'}];
  const signal=new AbortController().signal;
  const first=await sceneMedia('<img data-scene-media="C1">',citations,signal);
  const textOnly=await sceneMedia('<p>Different development</p>',citations,signal,first);
  const returned=await sceneMedia('<img data-scene-media="C1">',citations,signal,textOnly);
  assert.equal(reads,1,'returning to a visited source image does not refetch');assert.equal(returned.C1,first.C1);
  assert.deepEqual(await sceneMedia('<p>New turn</p>',[],signal,returned),{},'source media never carries into an unauthorized citation set');
  const large='data:image/jpeg;base64,'+'A'.repeat(1300000);
  const bounded=await sceneMedia('',citations,signal,{C1:large,C2:large,C3:large});assert.ok(Object.keys(bounded).length<=2);assert.ok(Object.values(bounded).reduce((n,x)=>n+Math.ceil(x.length*.75),0)<=2*1024*1024);
  assert.deepEqual(await sceneMedia('',citations,signal,{C1:'https://example.test/unchecked.jpg'}),{});
  console.log('Scene media retention: no repeated image read on text-only/return selection; same-turn citation authority, 3-image/2-MB ceilings and no model URL cache passed.');
}finally{globalThis.fetch=original;}
