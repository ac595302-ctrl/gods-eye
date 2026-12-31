import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { useEditorChanges } from '../src/features/neural-map/ui/useEditorChanges';

const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true };
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key,value] of Object.entries(globals)) Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
const root = createRoot(document.getElementById('root')!);
let reads = 0, stale = 0;
const defaults = { workspace:'w',requestKey:'query-a',active:true,busy:false,visible:true,singlePage:true,
  includes:(id:string)=>id==='related', onChange:()=>{reads++;},markStale:()=>{stale++;} };
function View(props:typeof defaults){useEditorChanges(props);return null;}
const show = async (overrides:Partial<typeof defaults>={}) => act(async()=>root.render(<View {...defaults} {...overrides}/>));
async function event(recordIds:string[],undo=false){
  await act(async()=>{window.dispatchEvent(new dom.window.CustomEvent('world-memory:invalidated',{detail:{type:'invalidated',version:1,kind:'entity-edit',at:Date.now(),recordIds,undo,complete:true}}));});
}
try {
  await show({singlePage:false}); await event(['related']); assert.equal(reads,0); assert.equal(stale,1);
  await show(); await event(['unrelated'],true); assert.equal(reads,0); assert.equal(stale,2,'unrelated undo can mark stale but cannot re-read');
  await show({visible:false}); await event(['related']); assert.equal(reads,0);
  await show({busy:true}); assert.equal(reads,0);
  await show(); assert.equal(reads,1,'one related edit is reconciled after the view becomes visible and idle');
  await show({busy:true}); await event(['related']); await event(['related']);
  await show({requestKey:'query-b'}); assert.equal(reads,1,'a changed query cannot inherit another graph refresh');
  await show(); await event(['related'],true); assert.equal(reads,2,'undo with an affected endpoint reloads its one-page view');
} finally {
  await act(async()=>root.unmount()); dom.window.close();
  for(const [key,descriptor] of previous)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);
}
console.log('Editor refresh is scoped to the loaded request and respects renderer ownership.');
