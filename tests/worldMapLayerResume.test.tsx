import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { MapLayerHealth } from '../src/features/world-map/ui/layerRegistry';
import { ScreenShownContext } from '../src/platform/sessions/screenShown';

const dom = new JSDOM('<div id="root"></div>', {url:'http://localhost:3000/',pretendToBeVisual:true});
for (const [key,value] of Object.entries({window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true})) {
  Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
}
const { createRoot } = await import('react-dom/client');
const { useCivilAircraft } = await import('../src/features/world-map/ui/useCivilAircraft');
const { useMapLayerRequest, clearMapLayerSnapshots, rememberMapLayerSnapshot } = await import('../src/features/world-map/ui/useMapLayerRequest');
const { useMapSpace } = await import('../src/features/world-map/ui/components/useMapSpace');
const root = createRoot(document.getElementById('root')!);
let calls=0;
const projected: string[] = [];
function Layer({scope,enabled}:{scope:string,enabled:boolean}) {
  const rows = useMapLayerRequest({
    id:'example',scope,enabled,load:async()=>{calls++;return {scope};},
    count:()=>1,incomplete:value=>value.scope==='partial',retryBaseMs:30_000,
    onData:(value,_receipt,origin)=>projected.push(value.scope+'/'+origin),
  });
  return <output>{rows?.scope}</output>;
}
const show=(shown:boolean,scope='first',enabled=true)=>act(async()=>{
  root.render(<ScreenShownContext.Provider value={shown}><Layer scope={scope} enabled={enabled}/></ScreenShownContext.Provider>);
});
let receiptCalls=0;
const receiptHealth:string[]=[], receiptJournal:string[]=[], receiptRestored:string[]=[];
function ReceiptLayer({paused}:{paused:boolean}) {
  const rows=useMapLayerRequest({
    id:'receipt-example',enabled:true,paused,refreshMs:240_000,retryBaseMs:30_000,
    load:async()=>{if (++receiptCalls>1) throw Error('provider offline');return {at:Date.now(),row:'kept'};},
    count:()=>1,receiptOf:value=>({updatedAt:value.at}),
    onHealth:(_id,health)=>receiptHealth.push(health.state),
    onData:(value,_receipt,origin)=>receiptJournal.push(value.row+'/'+origin),
    onRestore:(_value,receipt)=>receiptRestored.push(receipt.state),
  });
  return <output>{rows?.row}</output>;
}
const showReceipt=(shown:boolean,paused=false)=>act(async()=>{
  root.render(<ScreenShownContext.Provider value={shown}><ReceiptLayer paused={paused}/></ScreenShownContext.Provider>);
});
const originalFetch=globalThis.fetch;
const aircraftHealth:MapLayerHealth[]=[];
function Aircraft() {
  const {data}=useCivilAircraft(true,'0/0',(_id,health)=>aircraftHealth.push(health));
  return <output>{data?.sample.provider}</output>;
}
const showAircraft=(shown:boolean)=>act(async()=>{
  root.render(<ScreenShownContext.Provider value={shown}><Aircraft/></ScreenShownContext.Provider>);
});
let draws=0, releases=0;
const loadSpace=async()=>({addMapSpace:()=>{draws++;return ()=>{releases++;};}});
const globe={} as NonNullable<Parameters<typeof useMapSpace>[0]>;
function Space({seen,enabled}:{seen:boolean,enabled:boolean}){
  useMapSpace(enabled?globe:null,seen,loadSpace);
  return null;
}
const showSpace=(seen:boolean,enabled=true)=>act(async()=>{
  root.render(<Space seen={seen} enabled={enabled}/>);
});
try {
  await showSpace(false);
  assert.equal(draws,0,'a parked map does not allocate a shader');
  await showSpace(true);
  for(let i=0;i<4;i++){await showSpace(false);await showSpace(true);}
  assert.deepEqual([draws,releases],[1,0],'one background pass survives repeated map switches');
  await showSpace(true,false);
  assert.equal(releases,1,'changing to a native sky releases the material');
  await showSpace(true);
  await show(true);
  assert.deepEqual([draws,releases],[2,2],'unmount frees the last material');
  for (let i=0;i<4;i++) { await show(false); await show(true); }
  assert.equal(calls,1);
  assert.deepEqual(projected,['first/request'],'resuming the same map must not journal an identical reading again');
  assert.equal(document.querySelector('output')?.textContent,'first');
  await show(true,'partial');
  for (let i=0;i<4;i++) { await show(false,'partial'); await show(true,'partial'); }
  assert.deepEqual(projected,['first/request','partial/request'],'a pending retry does not reproject the partial answer');
  assert.equal(calls,2,'each quick return preserves the partial source retry deadline');
  await show(true,'partial',false);
  await show(true,'partial');
  assert.equal(calls,3,'an explicit re-enable can retry a partial source now');
  await show(true,'first');
  assert.equal(projected.at(-1),'first/cache','switching scopes projects the corresponding cached answer');

  await showReceipt(true);
  assert.deepEqual(receiptJournal,['kept/request']);
  // A provider can fail during a resume/online-triggered read even though the
  // last successful provider receipt is still inside its normal refresh pace.
  await act(async()=>document.dispatchEvent(new dom.window.Event('visibilitychange')));
  assert.equal(receiptCalls,2);
  assert.equal(receiptHealth.at(-1),'error');
  await showReceipt(false);
  await showReceipt(true,true);
  assert.equal(document.querySelector('output')?.textContent,'','a paused authorization check exposes no rows');
  await showReceipt(true);
  assert.equal(receiptHealth.at(-1),'error','a cached receipt cannot overwrite the failed refresh while retry is pending');
  assert.equal(receiptCalls,2,'authorization restoration keeps the retry deadline');
  assert.deepEqual(receiptRestored,['error'],'the adapter can restore its state with the original failure');
  assert.deepEqual(receiptJournal,['kept/request'],'resuming must not record the same receipt again');
  assert.equal(document.querySelector('output')?.textContent,'kept');

  // A parked scope restores a fresh sample only after a new access check.
  // The inspector must lose its previous provider receipt in the meantime.
  const fetchedAt=Date.now(), requests:string[]=[];
  rememberMapLayerSnapshot('aviation\u0000air4/licensed/0/0',{
    rows:[{}],fetchedAt,regional:false,stale:false,sample:{provider:'OpenSky',receivedAt:fetchedAt,fetchedAt,earlier:false},
  },1,fetchedAt);
  let resume!:(value:Response)=>void;
  const deferred=new Promise<Response>(resolve=>{resume=resolve;});
  const granted=()=>Response.json({openSkyOperational:true});
  globalThis.fetch=async path=>{
    requests.push(String(path));
    return requests.length===1?granted():deferred;
  };
  await showAircraft(true);
  assert.equal(aircraftHealth.at(-1)?.aircraftSample?.provider,'OpenSky');
  await showAircraft(false);
  await showAircraft(true);
  assert.equal(document.querySelector('output')?.textContent,'');
  assert.equal(aircraftHealth.at(-1)?.state,'loading');
  assert.equal(aircraftHealth.at(-1)?.aircraftSample,undefined);
  await act(async()=>resume(granted()));
  assert.equal(document.querySelector('output')?.textContent,'OpenSky');
  assert.equal(aircraftHealth.at(-1)?.aircraftSample?.provider,'OpenSky');
  assert.deepEqual(requests,['/api/aircraft/provider-access','/api/aircraft/provider-access']);
} finally {
  globalThis.fetch=originalFetch;
  await act(async()=>root.unmount());
  clearMapLayerSnapshots();
  dom.window.close();
}
