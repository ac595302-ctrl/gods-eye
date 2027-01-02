import assert from 'node:assert/strict';
import React, {act} from 'react';
import {JSDOM} from 'jsdom';
import {ScreenShownContext} from '../src/platform/sessions/screenShown';
import {useWorldDatasetPoints, useWorldOutlines, keptViewAnswer} from '../src/features/world-map/ui/worldDatasetLayers';

const dom = new JSDOM('<div id="root"></div>', {url:'http://localhost/',pretendToBeVisual:true});
for (const [key,value] of Object.entries({window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true})) {
  Object.defineProperty(globalThis,key,{value, configurable:true, writable:true});
}
const {createRoot}=await import('react-dom/client');
const root=createRoot(document.getElementById('root')!);
const original=globalThis.fetch;
const requests: {url:string;signal:AbortSignal;answer:(r:Response)=>void}[]=[];
globalThis.fetch=(url,init)=>new Promise<Response>(resolve=>requests.push({url:String(url),signal:init!.signal!,answer:resolve}));
const identities=new Set<number[][]>();
function Example({lng}:{lng:number}) {
  const center={lat:12,lng};
  const {answer,state}=useWorldDatasetPoints('conflict-events',true,center,30000,{limit:5});
  identities.add(useWorldOutlines('country',false,center,30000).rings);
  return <output>{answer?.revision??state.status}</output>;
}
const show=(visible:boolean,lng=10)=>act(async()=>root.render(<ScreenShownContext.Provider value={visible}><Example lng={lng}/></ScreenShownContext.Provider>));
const wait=(ms:number)=>act(async()=>{await new Promise(r=>setTimeout(r,ms));});
const finish=(i:number,revision:string)=>act(async()=>{requests[i].answer(Response.json({revision,rows:[]}));});
try {
  await show(false);await wait(25);assert.equal(requests.length,0);
  await show(true);await wait(25);assert.equal(requests.length,1);
  await show(false);assert.ok(requests[0].signal.aborted);
  await finish(0,'aborted');assert.equal(keptViewAnswer(requests[0].url),undefined);
  await show(true);await wait(410);assert.equal(requests.length,2);
  await finish(1,'resolved');assert.equal(document.body.textContent,'resolved');
  await show(false);await show(true);await wait(410);
  assert.equal(requests.length,2,'warm return reuses the ready dataset');
  await show(true,40);assert.equal(document.body.textContent,'loading');
  await show(false,40);await wait(410);assert.equal(requests.length,2,'leaving during pan cancels the pending read');
  await show(true,40);await wait(410);assert.equal(requests.length,3);
  await finish(2,'current');assert.equal(document.body.textContent,'current');
  assert.equal(identities.size,1,'disabled outlines do not invalidate the scene on each render');
}finally{await act(async()=>root.unmount());globalThis.fetch=original;dom.window.close();}
