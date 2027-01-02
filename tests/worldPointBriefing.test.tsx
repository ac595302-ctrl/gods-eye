import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {test} from 'node:test';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';
import {groundAtScreen,mapProjector} from '../src/features/world-map/runtime/mapProjection';
import {briefingRecords,briefingList,distanceFrom} from '../src/features/world-map/runtime/pointBriefing';
import type {MapResearchPoint} from '../src/shared/mapResearch';

registerHooks({load(url,ctx,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,ctx);}});
const center={lat:40,lng:-75};
const quake:MapResearchPoint={...center,id:'quake-1',source:'USGS',layerId:'earthquakes',title:'Synthetic earthquake',date:'2026-12-10'};
const story:MapResearchPoint={...center,lat:40.01,id:'news-1',source:'Fixture Journal',layerId:'newsBreaking',title:'Synthetic report',approximate:true};
const locked={...quake,id:'air-1',layerId:'aviation',source:'OpenSky',title:'Withdrawn sample'};
const hidden={...story,id:'private',layerId:'gmailEvidence',title:'Private mail'};

test('the point ray reverses the map camera at different headings and rejects the sky',()=>{
  for(const range of [8000,2_000_000,20_000_000])for(const heading of [0,120,275]){
    const view={center,range,heading,tilt:30,fov:35};
    const target={lat:center.lat+.002,lng:center.lng+.003};
    const p=mapProjector(view,1000,700)!(target.lat,target.lng)!;
    const recovered=groundAtScreen(view,1000,700,p.x,p.y)!;
    assert.ok(Math.abs(recovered.lat-target.lat)<1e-7&&Math.abs(recovered.lng-target.lng)<1e-7);
  }
  assert.equal(groundAtScreen({center,range:20_000_000},1000,700,0,0),null);
  assert.equal(groundAtScreen({center,range:NaN},1000,700,500,350),null);
  assert.ok(distanceFrom({lat:0,lng:179.9})(0,-179.9)<23);
});

test('briefing restricts sources and URLs, keeps date precision and represents more than one layer',()=>{
  const sources=new Map(['earthquakes','newsBreaking','aviation'].map(id=>[id,{label:id}]));
  const rows=briefingRecords(center,[quake,{...quake,id:'quake-2'},quake,{...story,date:'2099-01-01',url:'javascript:alert(1)'},locked,hidden,
    {...story,id:'far',lat:-10},{...story,id:'invalid',lng:NaN}],sources,false,Date.parse('2026-12-14'));
  const selected=briefingList(rows,10,2);
  assert.equal(selected.total,3);
  assert.deepEqual(selected.items.map(item=>item.record.id),['quake-1','news-1']);
  assert.equal(selected.items[0].date,'2026-12-10');
  assert.equal(selected.items[1].date,null);
  assert.equal(selected.items[1].record.url,undefined);
  assert.equal(briefingList(rows,1,2).total,2);
});

test('right-click and keyboard open a local briefing, leave controls alone and retire late replies',async()=>{
  const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost',pretendToBeVisual:true});
  const calls:Array<{url:string;signal:AbortSignal;resolve(value:Response):void}>=[];
  const mocks={window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true,
    fetch:(url:string,init:RequestInit)=>new Promise<Response>(resolve=>calls.push({url,signal:init.signal!,resolve}))};
  const originals=new Map(Object.keys(mocks).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  for(const [k,value] of Object.entries(mocks))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value});
  const [{createRoot},{default:Host}]=await Promise.all([import('react-dom/client'),import('../src/features/world-map/ui/components/PointBriefingHost')]);
  const rootElement=document.getElementById('root')!,root=createRoot(rootElement);
  let reads=0;
  const opened:string[]=[];
  const render=(enabled=true)=>act(async()=>root.render(<main>
    <div className="world-globe-frame" tabIndex={0}>{React.createElement('gmp-map-3d')}<button>Control</button></div>
    <Host root={{current:rootElement}} active={{earthquakes:enabled,newsBreaking:true,gmailEvidence:true,aviation:true}}
      health={{earthquakes:{state:'partial',retained:true}}} time={null} allowOpenSky={false}
      read={()=>{reads++;return [quake,story,hidden,locked];}} openRecord={item=>opened.push(item.id)} openPoint={item=>opened.push(item.name)}/>
  </main>));
  const context=(el:Element,x=500,y=350)=>{
    const e=new dom.window.MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:x,clientY:y});el.dispatchEvent(e);return e.defaultPrevented;
  };
  const flush=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  const dialog=()=>document.querySelector('[role=dialog]');
  try{
    await render();
    const map=document.querySelector('gmp-map-3d')!;
    Object.assign(map,{center,range:2_000_000});
    map.getBoundingClientRect=map.closest('main')!.getBoundingClientRect=()=>new dom.window.DOMRect(0,0,1000,700);
    assert.equal(context(document.querySelector('button')!),false);
    assert.equal(calls.length,0);
    assert.equal(reads,0);
    await act(async()=>{assert.equal(context(map),true);});
    for(let i=0;i<30&&!dialog();i++)await flush();
    assert.ok(dialog());
    assert.equal(calls.length,1);
    assert.match(calls[0].url,/^\/api\/world-map\/places\/at\?lat=/);
    assert.match(dialog()!.textContent!,/WGS84 estimate/);
    assert.match(dialog()!.textContent!,/Cached/);
    assert.match(dialog()!.textContent!,/Approx\./);
    assert.doesNotMatch(dialog()!.textContent!,/Private mail|Withdrawn sample/);
    await act(async()=>{document.querySelector('.world-globe-frame')!.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true}));});
    assert.equal(calls[0].signal.aborted,true);
    await act(async()=>{calls[0].resolve(Response.json({country:{name:'Wrong place'}}));calls[1].resolve(Response.json({country:{name:'Test coast',objectId:'test-id'},revision:'r42'}));});
    assert.match(dialog()!.textContent!,/Test coast/);
    assert.match(dialog()!.textContent!,/Map center/);
    assert.doesNotMatch(dialog()!.textContent!,/Wrong place/);
    await act(async()=>document.querySelector<HTMLButtonElement>('.wm-brief-row')!.click());
    assert.deepEqual(opened,['quake-1']);
    assert.equal(dialog(),null);
    Object.assign(map,{range:20_000_000});
    await act(async()=>{context(map,0,0);});
    assert.match(dialog()!.textContent!,/Earth’s surface/);
    assert.equal(calls.length,2,'no lookup for a ray into space');
    await act(async()=>{document.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));});
    assert.equal(dialog(),null);
    await act(async()=>{context(map);});
    await render(false);
    assert.equal(dialog(),null,'switching an enabled layer removes the old snapshot');
    assert.equal(calls[2].signal.aborted,true);
  }finally{
    await act(async()=>root.unmount());dom.window.close();
    for(const [k,d] of originals){if(d)Object.defineProperty(globalThis,k,d);else Reflect.deleteProperty(globalThis,k);}
  }
});
