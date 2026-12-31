import assert from 'node:assert/strict';
import React, { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { useVisibleNewsMedia } from '../src/features/global-feed/runtime/useVisibleNewsMedia';

const dom=new JSDOM('<!doctype html><body><div id="root"></div></body>',{url:'http://localhost:3000',pretendToBeVisual:true});
const calls:{signal:AbortSignal; revision:string}[]=[];
const fixture={window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true,IntersectionObserver:undefined,
 fetch:async (_url:string,init:{signal:AbortSignal;body:string})=>{
  calls.push({signal:init.signal,revision:JSON.parse(init.body).revisions[0].revision});
  return new Promise<Response>((_,reject)=>init.signal.addEventListener('abort',()=>reject(new Error('Cancelled')),{once:true}));
 }};
const previous=new Map(Object.keys(fixture).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
for(const [key,value] of Object.entries(fixture))Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
const root=createRoot(document.getElementById('root')!);
function Row({revision,settle=10}:{revision:string;settle?:number}){
 const ref=useRef<HTMLDivElement>(null);
 const url=useVisibleNewsMedia(ref,'story',true,revision,false,0,settle);
 return <div ref={ref}>{url}</div>;
}
const paint=async(node:React.ReactNode)=>act(async()=>{root.render(node);});
const until=async(check:()=>boolean)=>{
 for(let i=0;i<100&&!check();i++)await new Promise(done=>setTimeout(done,10));
 assert.ok(check());
};
try{
 await paint(<Row revision="one"/>);
 await until(()=>calls.length===1);
 await paint(null);
 await paint(<Row revision="one"/>);
 assert.equal(calls[0].signal.aborted,false,'a row taking a new place can adopt its in-flight photo');
 await new Promise(done=>setTimeout(done,110));
 assert.equal(calls.length,1);
 assert.equal(calls[0].signal.aborted,false);
 await paint(<Row revision="two"/>);
 await until(()=>calls.length===2&&calls[0].signal.aborted);
 assert.equal(calls[1].revision,'two','new editions never adopt an old photo');
 await paint(null);
 await until(()=>calls[1].signal.aborted);
 await paint(<Row revision="three" settle={0}/>);
 await until(()=>calls.length===3);
 await paint(null);
 assert.equal(calls[2].signal.aborted,true,'other callers still cancel immediately');
}finally{
 await act(async()=>root.unmount());
 dom.window.close();
 for(const [key,descriptor] of previous)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);
}
