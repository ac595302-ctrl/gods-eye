import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import type { EditorMatch } from '../src/shared/entityEditing';

const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost',pretendToBeVisual:true});
const requests:Array<{signal:AbortSignal;resolve(value:Response):void;refs:unknown[]}>=[];
let showNative:((value:boolean)=>void)|undefined;
Object.defineProperty(dom.window,'desktopVisibility',{configurable:true,value:{
  current:async()=>true,subscribe:(listener:(value:boolean)=>void)=>{showNative=listener;return()=>{showNative=undefined;}}
}});
const globals={window:dom.window,document:dom.window.document,navigator:dom.window.navigator,localStorage:dom.window.localStorage,IS_REACT_ACT_ENVIRONMENT:true,
 fetch:(_url:string,init:{signal:AbortSignal;body:string})=>new Promise<Response>(resolve=>requests.push({signal:init.signal,resolve,refs:JSON.parse(init.body).refs}))};
const previous=new Map(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
for(const [key,value]of Object.entries(globals))Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
const {useEditorChecks}=await import('../src/features/unified-memory/ui/add-entity/useEditorChecks');
const root=createRoot(document.getElementById('root')!);
const item:EditorMatch={id:'record-a',name:'Synthetic record A',type:'person',kind:'entity',revision:1,updatedAt:'2026-12-29T00:00:00Z',owned:false,review:'verified',stamp:'a'.repeat(64)};
const invalid:string[][]=[],pending:boolean[]=[];
function View(){useEditorChecks([item],set=>invalid.push([...set]),value=>pending.push(value));return null;}
const wait=async(ms:number)=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,ms));});
const until=async(predicate:()=>boolean)=>{for(let i=0;i<40&&!predicate();i++)await wait(25);assert.ok(predicate());};
const emit=async(detail:Record<string,unknown>)=>act(async()=>{window.dispatchEvent(new dom.window.CustomEvent('world-memory:invalidated',{detail:{type:'invalidated',version:1,at:Date.now(),...detail}}));});
const resolve=async(index:number,valid:boolean)=>act(async()=>{requests[index].resolve(new Response(JSON.stringify({valid:[valid]}),{headers:{'Content-Type':'application/json'}}));});
try {
  await act(async()=>root.render(<View/>));
  await emit({scope:'feed-media',kind:'seen'});
  await emit({kind:'entity-edit',complete:true,recordIds:['unrelated'],undo:false});
  await wait(350);assert.equal(requests.length,0,'known unrelated notifications do not start proof reads');
  await emit({kind:'entity-edit',complete:true,recordIds:[item.id],undo:false});
  await until(()=>requests.length===1);
  for(let i=0;i<8;i++)await emit({kind:'policy',scope:'sources',sourceIds:['private-fixture']});
  await wait(400);assert.equal(requests.length,1);assert.equal(requests[0].signal.aborted,false,'ongoing proof is not superseded');
  await resolve(0,true);
  await until(()=>requests.length===2);
  assert.equal(requests[1].refs.length,1);
  await resolve(1,false);
  await until(()=>invalid.length===1);
  assert.deepEqual(invalid,[[item.stamp]]);
  assert.ok(pending.includes(true));
  await act(async()=>{showNative?.(false);});
  await emit({kind:'policy',sourceIds:['private-fixture']});await wait(350);
  assert.equal(requests.length,2,'hidden editor issues no background proof');
  await act(async()=>{showNative?.(true);});
  await until(()=>requests.length===3);
  await act(async()=>root.render(null));
  assert.equal(requests[2].signal.aborted,true);
  const {readEditorRecord}=await import('../src/features/unified-memory/runtime/entityEditor');
  const opening = readEditorRecord(item.id, new AbortController().signal);
  const refusal = assert.rejects(opening, /changed while opening/);
  await emit({kind:'policy',sourceIds:['private-fixture']});
  requests[3].resolve(Response.json({...item,personal:{},evidence:[]}));
  await until(()=>requests.length===5);
  assert.deepEqual(requests[4].refs,[{id:item.id,stamp:item.stamp}]);
  requests[4].resolve(Response.json({valid:[false]}));
  await refusal;
}finally{
  await act(async()=>root.unmount());dom.window.close();
  for(const[key,descriptor]of previous)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);
}
console.log('Editor proof checks coalesce and respect visible owner lifecycle.');
