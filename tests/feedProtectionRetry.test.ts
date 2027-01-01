import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const values=new Map<string,string>();
let retry:(()=>void)|undefined;
let online=false;
const sent:any[]=[];
const originalFetch=globalThis.fetch;
try {
  Object.assign(globalThis,{window:{document:{},localStorage:{
    getItem:(key:string)=>values.get(key),setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key),
  },setTimeout:(callback:()=>void)=>{retry=callback;}},
  fetch:async (url:string,init:RequestInit)=>{
    assert.equal(url,'/api/world-memory/storage/protect');
    sent.push(JSON.parse(String(init.body)).items);
    if(!online) throw Error('Offline');
    return new Response(null,{status:204});
  }});
  const {protectArticles}=await import('../src/features/global-feed/runtime/protectArticle');
  protectArticles([{url:'https://example.org/story?utm_campaign=private',articleId:'story'}]);
  for(let i=0;i<100 && !retry;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.ok(retry);
  const persisted=[...values.values()][0];
  assert.ok(!persisted.includes('example.org') && !persisted.includes('private'));
  assert.equal(JSON.parse(persisted)[0].urlKey,createHash('sha256').update('https://example.org/story').digest('hex'));
  online=true;
  retry();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(sent[0],sent[1]);
  assert.equal(values.size,0);
  console.log('Read protection retry persists only IDs and digests until acknowledged.');
} finally {
  Reflect.deleteProperty(globalThis,'window');
  globalThis.fetch=originalFetch;
}
