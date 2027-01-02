import assert from 'node:assert/strict';
import React, {act} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {JSDOM} from 'jsdom';
import {test} from 'node:test';
import {GPS_DATA, GPS_LICENSE, GPS_SOURCE, GPS_URL, GPS_PATH, GPS_REFRESH_MS} from '../src/features/world-map/contracts/gpsInterference';
import {gpsReader, parseGpsDay} from '../src/features/world-map/server/gpsInterference';
import {gpsAtTime, gpsMemory, gpsProjection, useGpsInterference} from '../src/features/world-map/ui/useGpsInterference';
import {GpsCredit} from '../src/features/world-map/ui/components/GpsCredit';
import {MAP_LAYER_DEFAULTS} from '../src/features/world-map/ui/layerRegistry';
import {useLayerInsightInput} from '../src/features/world-map/ui/layerInsightStore';
import {clearMapLayerSnapshots,rememberMapLayerSnapshot} from '../src/features/world-map/ui/useMapLayerRequest';
import {ScreenShownContext} from '../src/platform/sessions/screenShown';

const date='2026-12-30', updated='2026-12-31T03:47:00.000Z', now=Date.parse(updated)+1000;
const data={type:'FeatureCollection',date,updated,masked_regions:['UA','RU','IR','IL'],
  features:['green','yellow','red','purple','red'].map((colour,i)=>({
    type:'Feature',properties:{date,colour,source:'GPSInterference.com',cell:i+'_4',good:25,bad:25,percent:50},
    geometry:{type:'Polygon',coordinates:[[[i,1],[i+.5,1],[i,2],[i,1]]]},
  }))};
const day=parseGpsDay(data,now);

test('daily observations preserve source geometry and classifications, suppression and source links',()=>{
  assert.equal(MAP_LAYER_DEFAULTS.gpsInterference,false);
  const {lines, insight}=gpsProjection(day);
  assert.deepEqual(lines.map(l=>[l.key,l.rings.length]),[['gps-yellow',1],['gps-red',2],['gps-purple',1]]);
  assert.deepEqual(lines[0].rings[0],[1,1,1.5,1,1,2]);
  assert.equal(day.green,1);
  assert.match(JSON.stringify(insight),/UA, RU, IR, IL/);
  assert.match(insight.note,/Cause unknown/);
  const markup=renderToStaticMarkup(<GpsCredit/>);
  for(const url of [GPS_DATA,GPS_LICENSE,GPS_SOURCE])assert.ok(markup.includes('href="'+url+'"'));
  const packet=gpsMemory(day);
  assert.equal(packet.metadata.updated,updated);
  assert.equal(packet.metadata.endpoint,GPS_URL);
  assert.equal(packet.idOf(packet.records[0]),date+'/1_4');
  assert.deepEqual(packet.records[0].ring,lines[0].rings[0]);
});

test('replay requires both the exact UTC day and publication by the selected instant',()=>{
  assert.equal(gpsAtTime(day,new Date(date+'T19:00Z')),null);
  assert.equal(gpsAtTime(day,new Date(now)),null);
  assert.equal(gpsAtTime(day,null),day);
  const same={...day,updated:date+'T17:00Z'};
  assert.equal(gpsAtTime(same,new Date(date+'T17:00Z')),same);
  for(const bad of [{masked_regions:undefined},{masked_regions:['masked']},{updated:'n/a'},{updated:'2030-01-02T01:02Z'},
    {features:[data.features[1],data.features[1]]},{features:[]}]){
    assert.throws(()=>parseGpsDay({...data,...bad},now));
  }
  const broken=structuredClone(data);
  broken.features[1].geometry.coordinates[0][0][0]=null as any;
  assert.throws(()=>parseGpsDay(broken,now));
});

test('one fixed, bounded read per cache window with cooldown on throttling',async()=>{
  let clock=now,calls=0;
  const load=gpsReader(async(url,init,options)=>{
    assert.equal(url,GPS_URL);assert.equal(options?.maxRedirects,0);assert.equal(options?.retries,0);
    assert.ok(init?.signal);
    calls++;
    return {finalUrl:url,response:calls===2?new Response('',{status:429,headers:{'Retry-After':'7200'}}):Response.json(data)};
  },()=>clock);
  assert.equal(calls,0);
  const [a,b]=await Promise.all([load(),load()]);
  assert.equal(a,b);assert.equal(await load(),a);assert.equal(calls,1);
  clock+=GPS_REFRESH_MS;await assert.rejects(load);
  clock+=GPS_REFRESH_MS;await assert.rejects(load);assert.equal(calls,2);
  clock+=GPS_REFRESH_MS;await load();assert.equal(calls,3);
  const huge=gpsReader(async url=>({finalUrl:url,response:new Response('x',{headers:{'Content-Length':'20000000'}})}));
  await assert.rejects(huge,/too large/);
});

test('off, hidden, replay and cached map views stay local, and stale outlines retire immediately',async()=>{
  const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/',pretendToBeVisual:true});
  const calls:string[]=[];
  const mocks={window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true,
    fetch:async(url:string)=>{calls.push(url);return Response.json({error:'offline'},{status:503});}};
  const originals=new Map(Object.keys(mocks).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  for(const [key,value] of Object.entries(mocks))Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
  const {createRoot}=await import('react-dom/client');
  const root=createRoot(document.getElementById('root')!);
  function Layer({enabled,time}:{enabled:boolean;time:Date|null}){
    const gps=useGpsInterference(enabled,time);
    const insight=useLayerInsightInput('gpsInterference');
    return <output>{gps.lines.length}/{insight?.kind || 'none'}</output>;
  }
  const show=(enabled=true,shown=true,time:Date|null=null)=>act(async()=>root.render(
    <ScreenShownContext.Provider value={shown}><Layer enabled={enabled} time={time}/></ScreenShownContext.Provider>));
  try {
    await show(false);await show(true,false);await show(true,true,new Date(now));
    assert.equal(calls.length,0);
    await show();assert.deepEqual(calls,[GPS_PATH]);await show(false);
    const at=Date.now();
    rememberMapLayerSnapshot('gpsInterference\u0000',{...day,fetchedAt:at},day.cells.length,at);
    await show();assert.equal(document.body.textContent,'3/built');
    await show(true,true,new Date(now));assert.equal(document.body.textContent,'0/none');
    await show();assert.equal(document.body.textContent,'3/built');
    await show(false);assert.equal(document.body.textContent,'0/none');
    assert.equal(calls.length,1);
  } finally {
    await act(()=>root.unmount());dom.window.close();clearMapLayerSnapshots();
    for(const [k,descriptor] of originals)if(descriptor)Object.defineProperty(globalThis,k,descriptor);else Reflect.deleteProperty(globalThis,k);
  }
});
