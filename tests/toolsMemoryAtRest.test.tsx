import {registerHooks} from 'node:module';
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);}});
import assert from 'node:assert/strict';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';
import type {ToolResult} from '../src/features/tactical-tools/contracts/investigate';

// 22 Dec 2026: when Tactical Tools closes, only its last place stays in memory. What still runs is not stopped.
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'http://localhost/',pretendToBeVisual:true});
for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,localStorage:dom.window.localStorage,sessionStorage:dom.window.sessionStorage,HTMLElement:dom.window.HTMLElement,Node:dom.window.Node,CustomEvent:dom.window.CustomEvent,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
let answerSlow=()=>{};
Object.defineProperty(globalThis,'fetch',{configurable:true,writable:true,value:(url:string,init?:RequestInit)=>{
 if(!String(url).startsWith('/api/tools/'))return Promise.resolve(new Response('{}',{status:404}));
 const tool=String(url).split('/').at(-1)!,subject=init?.body?JSON.parse(String(init.body)).subject??'x':'x';
 const result:ToolResult<any>={tool:tool as any,subject,title:subject,summary:'An answer.',retrievedAt:'2026-12-22T10:00:00.000Z',sections:[],sources:[],failed:[],entities:[],links:[],extra:null};
 const reply=()=>new Response(JSON.stringify(result),{status:200});
 return tool==='wallet'?new Promise<Response>(resolve=>{answerSlow=()=>resolve(reply());}):Promise.resolve(reply());
}});
const [{createRoot},session]=await Promise.all([import('react-dom/client'),import('../src/features/tactical-tools/ui/investigate/session')]);
const {lookUp,setDraft,toolsOpened,useInvestigations,whenToolsClose}=session;
let held:any;const Probe=()=>{held=useInvestigations(state=>state);return null;};
const root=createRoot(dom.window.document.getElementById('root')!);
await act(async()=>root.render(<Probe/>));
const settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
let emptied=0;whenToolsClose(()=>{emptied++;});

const first=toolsOpened(()=>'domain');
await act(async()=>{lookUp('domain','example.com');lookUp('host','93.184.216.34');lookUp('wallet','1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa');setDraft('username','typed');setDraft('domain','example.co');});
await settle();
assert.equal(held.runs.length,3);
// The feature moves to a window of its own: one closes, the other opens in the same moment, and everything stays.
first();const second=toolsOpened(()=>'domain');await settle();
assert.equal(held.runs.length,3);assert.equal(emptied,0);
second();await settle();
assert.equal(emptied,1);
assert.deepEqual(held.runs.map((run:any)=>[run.tool,run.state]).sort(),[['domain','done'],['wallet','running']],'the open result and what still runs');
assert.deepEqual(Object.keys(held.open),['domain']);assert.deepEqual(held.drafts,{domain:'example.co'});
answerSlow();await settle();
assert.equal(held.runs.find((run:any)=>run.tool==='wallet').state,'done','closing the feature stopped nothing');
await act(async()=>root.unmount());
console.log('toolsMemoryAtRest ok');
// The search history keeps a timer for its own delivery; it is not under test here.
process.exit(0);
