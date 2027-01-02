import { useEffect, useRef, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { briefingList, briefingRecords, briefingTime, distanceFrom, POINT_RADII, validPoint, type BriefingSource } from '../../runtime/pointBriefing';
import { MAP_LAYERS } from '../layerRegistry';
import type { PointRequest, BriefingInputs } from './PointBriefingHost';
import './pointBriefing.css';

type Outline={name:string;objectId?:string|null};
type Place={country?:Outline|null;region?:Outline|null;revision?:string};
const layerScope=(inputs:BriefingInputs)=>JSON.stringify([inputs.time?.getTime(),inputs.allowOpenSky,
  MAP_LAYERS.filter(layer=>inputs.active[layer.id]&&layer.kind!=='private-evidence').map(layer=>layer.id)]);
function capture(request:PointRequest,inputs:BriefingInputs){
  const scope=layerScope(inputs), now=Date.now(), point=request.point;
  const sources=new Map<string,BriefingSource>();
  for(const layer of MAP_LAYERS){
    if(!inputs.active[layer.id]||layer.kind==='private-evidence'||layer.kind==='setting')continue;
    const health=inputs.health[layer.id];
    sources.set(layer.id,{label:layer.label,health});
  }
  const footprint={now,scope,sources};
  if(!validPoint(point))return {...footprint,rows:[]};
  const distance=distanceFrom(point);
  const rows=inputs.read((lat,lng)=>distance(lat,lng)<=POINT_RADII[POINT_RADII.length-1]);
  return {...footprint,rows:briefingRecords(point,rows,sources,inputs.allowOpenSky,now)};
}
const km=(distance:number)=>distance<.1?'<0.1 km':distance.toFixed(distance<10?1:0)+' km';
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(v,max));

export default function PointBriefing({request,inputs,close}:{request:PointRequest;inputs:BriefingInputs;close():void}) {
  const panel=useRef<HTMLElement>(null);
  const [snapshot]=useState(()=>capture(request,inputs));
  const [radius,setRadius]=useState(request.range<20_000?1:request.range<300_000?10:50);
  const [place,setPlace]=useState<Place|null|'unavailable'>(null);
  const {map,point,basis}=request;
  const allowed=snapshot.scope===layerScope(inputs);
  useEffect(()=>{
    if(!allowed){close();return;}
    const node=panel.current, doc=map.ownerDocument;
    node?.focus({preventScroll:true});
    const outside=(event:Event)=>{if(!node?.contains(event.target as Node))close();};
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){
      event.stopPropagation();close();map.closest<HTMLElement>('.world-globe-frame')?.focus({preventScroll:true});
    }};
    const moved=()=>close();
    const changes=['gmp-centerchange','gmp-rangechange','gmp-headingchange','gmp-tiltchange'];
    for(const event of changes)map.addEventListener(event,moved);
    doc.addEventListener('pointerdown',outside,true);
    doc.addEventListener('keydown',key,true);
    doc.defaultView?.addEventListener('resize',moved);
    return ()=>{
      for(const event of changes)map.removeEventListener(event,moved);
      doc.removeEventListener('pointerdown',outside,true);
      doc.removeEventListener('keydown',key,true);
      doc.defaultView?.removeEventListener('resize',moved);
    };
  },[map,allowed,close]);
  useEffect(()=>{
    if(!validPoint(point)||!allowed)return;
    const controller=new AbortController();
    const timeout=setTimeout(()=>{controller.abort();setPlace('unavailable');},4500);
    fetch('/api/world-map/places/at?'+new URLSearchParams({lat:String(point.lat),lng:String(point.lng)}),
      {credentials:'same-origin',signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw Error();
        const outline=await response.json() as Place;
        if(!controller.signal.aborted)setPlace(outline);
      }).catch(()=>{if(!controller.signal.aborted)setPlace('unavailable');}).finally(()=>clearTimeout(timeout));
    return ()=>{clearTimeout(timeout);controller.abort();};
  },[point,allowed]);
  if(!allowed)return null;
  const list=briefingList(snapshot.rows,radius);
  const width=Math.max(150,Math.min(352,request.width-20)),maxHeight=Math.max(120,Math.min(468,request.height-20));
  const left=clamp(request.x+width+24<request.left+request.width?request.x+14:request.x-width-14,request.left+10,request.left+request.width-width-10);
  const top=clamp(request.y-40,10,request.height-maxHeight-10);
  const boundary=place&&place!=='unavailable'?place:null;
  const name=[boundary?.region?.name,boundary?.country?.name].filter(Boolean).join(', ');
  const record=boundary?.region?.objectId?boundary.region:boundary?.country;
  const coords=validPoint(point)?point.lat.toFixed(4)+', '+point.lng.toFixed(4):'';
  const unavailable=[...snapshot.sources.values()].filter(({health})=>health&&['error','partial','credentials','unavailable'].includes(health.state));
  return <>
    {coords&&<span className="wm-brief-pin" aria-hidden="true" style={{left:request.x,top:request.y}}/>}
    <section ref={panel} tabIndex={-1} role="dialog" aria-label="Point briefing" className="world-map-glass wm-point-brief" style={{width,maxHeight,left,top}}>
      <header><strong>Point briefing</strong><button type="button" aria-label="Close point briefing" onClick={close}><X size={16}/></button></header>
      {!validPoint(point)?<p>Choose a point on the Earth’s surface.</p>:<>
        <strong>{name||coords}</strong>
        <p>{name&&coords+' · '}{basis}</p>
        <p>{place===null?'Checking local outlines…':place==='unavailable'?'Local outlines unavailable.':name?
          'Natural Earth'+(boundary?.revision?' · '+boundary.revision:''):'Outside the available Natural Earth outlines.'}</p>
        <div className="wm-brief-actions">
          <button type="button" onClick={()=>{close();inputs.openPoint({...point,name:coords,summary:basis+(name?' · '+name:'')});}}>Open point</button>
          {record?.objectId&&<button type="button" onClick={()=>{close();inputs.openPoint({...point,name:record.name,summary:'Natural Earth outline',placeObjectId:record.objectId!});}}>Open {record===boundary?.region?'region':'country'}</button>}
        </div>
        <div className="wm-brief-scope"><strong>Nearby records</strong><select aria-label="Nearby radius" value={radius} onChange={event=>setRadius(Number(event.target.value))}>{POINT_RADII.map(r=><option key={r} value={r}>Within {r} km</option>)}</select></div>
        <p>{inputs.time?'Replay · '+briefingTime(inputs.time.toISOString()):'Snapshot · '+briefingTime(new Date(snapshot.now).toISOString())}</p>
        <p>{list.total?list.items.length+' of '+list.total+' across '+list.layers+(list.layers===1?' layer.':' layers.'):'No matching records in the loaded layers.'} Coverage may be incomplete.</p>
        {!!unavailable.length&&<p title={unavailable.map(item=>item.label).join(', ')}>{unavailable.length} enabled {unavailable.length===1?'layer has':'layers have'} limited coverage.</p>}
        {list.items.map(({record:item,source,distance,date})=>{
          const retained=source.health?.retained||['partial','error','loading'].includes(source.health?.state||'');
          const update=source.health?.updatedAt;
          const when=date?briefingTime(date):update&&update>0&&update<=snapshot.now?'Layer updated '+briefingTime(new Date(update).toISOString()):'Time unknown';
          return <button type="button" className="wm-brief-row" key={item.layerId+'-'+item.id}
            onClick={()=>{close();inputs.openRecord(item);}}>
            <span>{source.label} · {item.approximate?'Approx. ':''}{km(distance)}{item.layerId.startsWith('satellites')?' to ground track':''}</span>
            <b>{item.title}</b>
            <span>{item.source||source.label} · {when}{retained?' · Cached':''}</span>
            <ChevronRight size={14}/>
          </button>;
        })}
      </>}
    </section>
  </>;
}
