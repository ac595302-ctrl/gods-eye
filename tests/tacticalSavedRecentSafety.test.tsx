import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React,{act} from 'react';
const dom=new JSDOM('<div id="root"></div>',{url:'https://app.example.com'});
for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,Node:dom.window.Node,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
const {createRoot}=await import('react-dom/client');
const {openRecent,openSavedFinding,retryRun,useInvestigations}=await import('../src/features/tactical-tools/ui/investigate/session');
const root=createRoot(document.getElementById('root')!);
let runs:any[]=[];function Observer(){runs=useInvestigations(state=>state.runs);return null;}
let mode='refused',calls:string[]=[];
const ref={recordId:'record-a',sourceId:'source-a',namespace:'investigation-result-0123456789abcdef01234567',tool:'domain' as const,subject:'example.org'};
const result={tool:'domain',subject:'example.org',title:'Saved',summary:'',retrievedAt:'2026-01-01',sections:[],sources:[],failed:[],entities:[],links:[]};
globalThis.fetch=(async(input:any)=>{const url=String(input);calls.push(url);
 if(url.includes('by-ids')){if(mode==='network')throw new TypeError('offline');if(mode==='refused')return Response.json({}, {status:403});if(mode==='empty')return Response.json({objects:[]});if(mode==='bad')return Response.json({objects:[{id:ref.recordId,metadata:{}}]});return Response.json({objects:[{id:ref.recordId,metadata:{originSourceId:ref.sourceId,result:ref.namespace,tool:ref.tool,subject:ref.subject}}]});}
 if(url.includes('/source-data'))return mode==='payload-denied'?Response.json({}, {status:403}):Response.json(result);
 throw Error('Unexpected external request: '+url);
}) as typeof fetch;
const item={key:'domain:example.org',tool:'domain' as const,label:'example.org',subject:'example.org',at:1,savedId:ref.recordId};
try{
 await act(async()=>root.render(<Observer/>));
 for(const kind of ['network','refused','empty','bad','payload-denied']){mode=kind;calls=[];await act(async()=>{await openRecent(item);});assert.equal(runs[0].state,'failed');assert.match(runs[0].error,/saved finding could not be read/i);assert.ok(calls.every(url=>url.startsWith('/api/world-memory/')));}
 mode='ok';calls=[];await act(async()=>{retryRun(runs[0]);await new Promise(resolve=>setTimeout(resolve,20));});assert.equal(runs[0].state,'done');assert.ok(calls[0].includes('record-a'));
 const prior=runs[0].id;mode='refused';calls=[];await act(async()=>{await openRecent({...item,runId:prior});});assert.equal(runs[0].state,'failed');assert.ok(calls[0].includes('by-ids'));
 mode='ok';await act(async()=>{await openSavedFinding(ref);});assert.equal(runs[0].state,'done');mode='payload-denied';calls=[];await act(async()=>{await openSavedFinding(ref);});assert.equal(runs[0].state,'failed');assert.ok(calls[0].includes('/source-data'));
 console.log('Tactical saved recents fail closed and revalidate: ok');
}finally{await act(async()=>root.unmount());dom.window.close();}
