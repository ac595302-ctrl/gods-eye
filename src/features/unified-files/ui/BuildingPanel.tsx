import {useTemporaryPanel} from '../../world-map/ui/useTemporaryPanel';
import {memo,useLayoutEffect,useState} from 'react';
import type {BuildingPlan} from '../../../shared/buildingFootprints';
import {useAppStore} from '../../../store/useAppStore';
import {useBuildingRead,type ReadSession} from '../runtime/useBuildingRead';
import {buildingTicket,retireBuilding} from '../runtime/buildingTicket';
import {buildingOutline,type BuildingMap} from '../runtime/buildingOutline';
import {unavailable} from '../runtime/buildingRead';
import './buildingPanel.css';

const Plan=memo(function Plan({plan,session,map}:{plan:BuildingPlan;session:ReadSession;map?:BuildingMap}){
  const {features}=plan,{pin}=session;
  const [selected,select]=useState(0), [model,setModel]=useState(false);
  const [outline,draw]=useState<ReturnType<typeof buildingOutline>>(),[compact,collapse]=useState(false);
  const {install,surface}=map||{};
  useLayoutEffect(()=>{
    if(!outline||!install)return;
    install(outline);
    return ()=>install(undefined);
  },[outline,install]);
  const pick=(index:number)=>{
    if(index===selected)return;
    select(index);draw(undefined);collapse(false);setModel(false);
  };
  const item=features[selected], volume=model&&item.model;
  const credit=[item.source||pin.name,item.license].filter(Boolean).join(' · ');
  const cue=surface==='off'?'Globe unavailable. The local plan is still available.':
    surface==='away'?'The footprint may be outside the current view.':
    surface==='small'?'Zoom in to see the footprint.':'Terrain and viewing angle can obscure the outline.';
  return <>
    {outline&&map&&<div className="bld-controls" data-compact={compact||undefined}>
      <span role="status">{cue}</span>
      {!compact&&surface!=='off'&&<>
        <span>Going there requests map imagery and saves this camera position. Enabled layers may request local data for the area.</span>
        <button type="button" onClick={()=>{map.go(outline.target);collapse(true);}}>Go to selection</button>
      </>}
      <button type="button" onClick={()=>{draw(undefined);collapse(false);}}>Remove outline</button>
      <button type="button" onClick={()=>collapse(!compact)}>{compact?'Show plan':'Minimize plan'}</button>
    </div>}
    {!compact&&<>
      <div className="bld-controls">
        <strong>{features.length.toLocaleString()} {features.length===1?'building':'buildings'}</strong>
        <span>Local plan · North up</span>
      </div>
      <svg viewBox={plan.frame} className="bld-map" role="img" aria-label="Building footprints. Choose a building below or on the plan.">
        {features.map((f,index)=><path key={f.id} fillRule="evenodd" vectorEffect="non-scaling-stroke"
          data-active={index===selected||undefined} d={f.plan} onClick={()=>pick(index)}/>)}
      </svg>
      <div className="bld-controls">
        <button type="button" aria-label="Previous building" disabled={!selected} onClick={()=>pick(selected-1)}>←</button>
        <select aria-label="Building" title={item.name||item.id} value={selected} onChange={e=>pick(Number(e.target.value))}>
          {features.map((f,index)=><option key={f.id} value={index}>{index+1} · {f.name||f.id}</option>)}
        </select>
        <button type="button" aria-label="Next building" disabled={selected+1===features.length} onClick={()=>pick(selected+1)}>→</button>
      </div>
    </>}
    {compact&&<strong>{selected+1} of {features.length} · {item.name||'Feature '+item.id}</strong>}
    {!compact&&<>
      <div className="bld-controls">
        <span>≈ {item.area.toLocaleString(undefined,{maximumFractionDigits:1})} m² footprint</span>
        {item.height ? <span>Height · {item.height.original} ({item.height.basis})</span>:<span>No supported measured height · Plan only</span>}
        {item.model&&<button type="button" aria-pressed={model} onClick={()=>setModel(!model)}>3D schematic</button>}
      </div>
      {map&&!outline&&(surface==='off'?<span>{cue}</span>:<>
        <span>Let Maps draw the perimeter without moving the camera.</span>
        <button type="button" onClick={()=>draw(buildingOutline(item))}>Outline on globe</button>
      </>)}
      <svg className="bld-detail" role="img" aria-label={volume?'Height schematic':'Selected footprint'} viewBox={volume?volume.frame:item.frame}>
        {volume?<>
          {volume.walls.map((wall,i)=><path key={i} d={wall.d} fill={wall.bright?'#518ba8':'#335670'}/>)}
          <path fillRule="evenodd" d={volume.roof} fill="#afe7ed"/>
        </>:<path d={item.plan} fillRule="evenodd" fill="#91dfdc"/>}
      </svg>
      {volume&&<span>Flat cap illustrates reported height. Roof shape and terrain are unknown.</span>}
    </>}
    <span>Source · {credit}</span>
    {!compact&&<details>
      <summary>Source and limits</summary>
      <p>{item.name&&item.name+' · '}Feature {item.id} · {item.observed?'Reported observation '+item.observed:'Observation date unknown'}</p>
      <p>WGS84 · Local planar area estimate with courtyards subtracted. Accuracy unknown. Measurements and credits come from this file.</p>
      {!item.license&&<p>Licence unspecified. Local inspection only.</p>}
      <p>{pin.name} · Saved {pin.createdAt}</p>
      <p>Original {pin.originalId} · SHA-256 {pin.sha256}</p>
      <p>Record {pin.objectId} · Revision {pin.revision} · Source {pin.sourceId} · Version {pin.version} · Generation {pin.generation}</p>
      <p>Local display only · This view grants no AI or export access.</p>
      {map&&<button type="button" onClick={()=>useAppStore.getState().openWindow('files','Unified Files',{objectId:pin.objectId})}>Open source in Files</button>}
    </details>}
  </>;
});

export function BuildingRead({session,ticket,map,close}:{session:ReadSession;ticket?:string;map?:BuildingMap;close:()=>void}){
  const result=useBuildingRead(session,ticket?'world-map':'files',ticket);
  const panel=useTemporaryPanel(!!ticket);
  return <section ref={panel} data-map-obstruction={ticket?'left':undefined} data-visible={ticket?true:undefined} aria-label="Building footprints" className={'bld-view'+(ticket?' bld-float world-map-glass':'')}>
    <header><strong>Footprints · Temporary</strong><button type="button" onClick={close}>Close</button></header>
    {result?.plan?<Plan plan={result.plan} session={session} map={map}/>:result?.error?
      <p role="alert">{result.error} Check the source in Unified Files.</p>:<span role="status">Verifying local file…</span>}
  </section>;
}

export default function BuildingArrival({ticket,map}:{ticket:unknown;map?:BuildingMap}){
  const session=buildingTicket(ticket);
  if(!session)return <section className="bld-view bld-float world-map-glass"><p role="status">{unavailable}</p>
    <button type="button" onClick={()=>retireBuilding(ticket)}>Dismiss</button></section>;
  return <BuildingRead key={session.ticket} ticket={session.ticket} session={session} map={map} close={()=>retireBuilding(ticket)}/>;
}
