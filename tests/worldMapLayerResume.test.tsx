import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ScreenShownContext } from '../src/platform/sessions/screenShown';

const dom = new JSDOM('<div id="root"></div>', {url:'http://localhost:3000/',pretendToBeVisual:true});
for (const [key,value] of Object.entries({window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true})) {
  Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
}
const { createRoot } = await import('react-dom/client');
const { useMapLayerRequest, clearMapLayerSnapshots } = await import('../src/features/world-map/ui/useMapLayerRequest');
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
try {
  await show(true);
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
} finally {
  await act(async()=>root.unmount());
  clearMapLayerSnapshots();
  dom.window.close();
}
