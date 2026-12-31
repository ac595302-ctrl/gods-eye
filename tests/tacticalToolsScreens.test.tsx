import {registerHooks} from 'node:module';
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);}});
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

// Faults found by testing the Tactical Tools screens (21 Dec 2026).
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'http://localhost/',pretendToBeVisual:true});
for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,localStorage:dom.window.localStorage,sessionStorage:dom.window.sessionStorage,HTMLElement:dom.window.HTMLElement,Node:dom.window.Node,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
const posts:string[]=[];
Object.defineProperty(globalThis,'fetch',{configurable:true,writable:true,value:async(url:string,init?:RequestInit)=>{
  if(init?.method!=='POST')return new Response('{}',{status:404});
  posts.push(String(url));
  return new Promise<Response>((_,reject)=>init.signal?.addEventListener('abort',()=>reject(Error('aborted'))));
}});
const [{createRoot},{default:Investigate}]=await Promise.all([import('react-dom/client'),import('../src/features/tactical-tools/ui/investigate/Investigate')]);

// Stop must stop: it is not the Look up button changed in place, so its click submits nothing.
const host=dom.window.document.getElementById('root')!,root=createRoot(host);
await act(async()=>root.render(<Investigate pane="domain" onPane={()=>{}} strip={false}/>));
const input=host.querySelector('input')!;
await act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value')!.set!.call(input,'example.org');input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});
const button=(text:string)=>[...host.querySelectorAll('button')].find(item=>item.textContent===text)!;
await act(async()=>button('Look up').click());
assert.equal(posts.length,1);
const stop=button('Stop');
await act(async()=>stop.click());
// A window redraws between a click and its default action; test clicks do not, so the node itself is checked:
// were Stop reused for Look up, that click would submit the form.
assert.notEqual(button('Look up'),stop,'Stop is not turned into the submit button');
assert.equal(stop.isConnected,false);
assert.equal(posts.length,1,'Stop starts no new look-up');
assert.match(host.textContent||'',/You stopped this look-up/);
await act(async()=>root.unmount());

// Workflows and automations (22 Dec 2026): a workflow of the former builder stays one row after an edit, the work in hand
// comes back, and a deleted one can be taken back.
Object.assign(dom.window.HTMLElement.prototype,{scrollIntoView(){},scrollTo(){},showPopover(){},hidePopover(){}});
class NoObserver{observe(){}unobserve(){}disconnect(){}}
for(const [key,value] of Object.entries({ResizeObserver:NoObserver,CustomEvent:dom.window.CustomEvent,Event:dom.window.Event}))Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
Object.assign(dom.window,{ResizeObserver:NoObserver});
const kept=new Map<string,any>();
globalThis.fetch=async(url:any,init?:RequestInit)=>{
  const path=String(url),json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status}),one=path.match(/^\/api\/tools\/flows\/([^/?]+)$/)?.[1];
  if(path==='/api/tools/flows')return json({flows:[...kept.values()]});
  if(path.startsWith('/api/tools/flows/runs'))return json({runs:[]});
  if(path==='/api/tools/flows/preview')return json({items:[],found:0});
  if(one&&init?.method==='PUT'){const flow={...JSON.parse(String(init.body)),updatedAt:Date.now(),nextRunAt:null,lastRun:null,waiting:[]};kept.set(decodeURIComponent(one),flow);return json({flow});}
  if(one&&init?.method==='DELETE'){kept.delete(decodeURIComponent(one));return json({ok:true});}
  return json({},404);
};
const [{default:Flows},{useAppStore}]=await Promise.all([import('../src/features/automation/ui/Flows'),import('../src/store/useAppStore')]);
useAppStore.getState().addAppData('tactical-scenes',{type:'scene',content:{id:'old-one',name:'Harbor report',repeatMode:'manual',nodes:[{id:'one',appId:'global-feed',role:'source',prompt:'',enabled:true,automation:{engine:'global-feed-news-reader',globalFeed:{query:'harbor',recencyHours:72}}},{id:'two',appId:'dossier',role:'target',prompt:'',enabled:true,automation:{engine:'dossier-assembly'}}],edges:[]}});
const screen=dom.window.document.createElement('div');dom.window.document.body.append(screen);
const settle=(ms=30)=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,ms));});
const click=async(element:Element|null|undefined)=>{assert.ok(element);await act(async()=>(element as HTMLElement).click());await settle();};
const named=(label:string)=>screen.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const rows=()=>screen.querySelectorAll('.flow-yours li').length;
const show=async()=>{const view=createRoot(screen);await act(async()=>view.render(<Flows slot={null}/>));await settle();return view;};
let view=await show();
assert.equal(rows(),1);assert.equal(kept.size,0,'looking at the list keeps nothing');
await click(named('Open Harbor report'));
assert.equal(kept.size,0,'opening it changes nothing');
const name=named('Name')! as HTMLTextAreaElement;
await act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype,'value')!.set!.call(name,'Harbor report, mine');name.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});
await settle(1200);
assert.equal(kept.size,1);assert.deepEqual([...kept.values()][0].steps.map((step:{kind:string})=>step.kind),['find-news','report']);assert.equal([...kept.values()][0].name,'Harbor report, mine');
await act(async()=>view.unmount());
view=await show();
assert.equal((named('Name') as HTMLTextAreaElement).value,'Harbor report, mine','the open workflow comes back');
await click(named('Delete'));
assert.equal(rows(),0);assert.equal(kept.size,0);
await click([...screen.querySelectorAll('button')].find(item=>item.textContent==='Undo'));await settle(80);
assert.equal(kept.size,1,'Undo takes it back');
await act(async()=>view.unmount());

// A refused saved-chat request shows the server's reason.
const {conversationClient}=await import('../src/features/ask-ai/ui/research/conversationClient');
globalThis.fetch=async()=>new Response(JSON.stringify({error:'Research is switched off.'}),{status:403});
await assert.rejects(conversationClient.list(),/^Error: Research is switched off\.$/);
globalThis.fetch=async()=>new Response('nope',{status:500});
await assert.rejects(conversationClient.list(),/^Error: Saved chats could not be updated\.$/);
console.log('tacticalToolsScreens ok');
process.exit(0);
