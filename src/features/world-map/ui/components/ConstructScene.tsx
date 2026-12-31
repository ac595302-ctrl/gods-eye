import {useEffect,useMemo,useRef,useState} from 'react';
import './satelliteDetails.css';
import type {LoadedConstructModel,PlacedConstruct} from './constructModelRenderer';

/** Placed constructs drawn as themselves on the globe, with a quiet caption saying when one is enlarged to be seen. */
export default function ConstructScene({map,layers}:{map:any;layers:ReadonlyArray<{placements:ReadonlyArray<{id:string;label:string;type:string;lat:number;lng:number}>}>}){
 const placements=useMemo<PlacedConstruct[]>(()=>layers.flatMap(layer=>layer.placements.filter(point=>point.type==='construct').map(point=>({id:point.id,label:point.label,lat:point.lat,lng:point.lng}))),[layers]);
 const status=useRef<HTMLSpanElement>(null),scene=useRef<ReturnType<typeof import('./constructModelRenderer').createConstructScene>|null>(null);
 const [models,setModels]=useState<Record<string,LoadedConstructModel|{error:string}>>({}),[scales,setScales]=useState<Record<string,number>>({});
 const key=placements.map(item=>item.id).join('|');
 useEffect(()=>{if(!map||!status.current||!placements.length)return;const owner=new AbortController();
  void import('./constructModelRenderer').then(module=>{if(owner.signal.aborted)return;scene.current=module.createConstructScene(module.mapOverlay(map),status.current!,owner.signal,setScales);
   for(const item of placements)module.loadConstructModel(item.id,owner.signal).then(model=>{if(!owner.signal.aborted)setModels(current=>({...current,[item.id]:model}));},
    error=>{if(!owner.signal.aborted)setModels(current=>({...current,[item.id]:{error:error instanceof Error?error.message:'The construct could not be read.'}}));});});
  return()=>{owner.abort();scene.current=null;setModels({});};
 },[map,key]);
 useEffect(()=>{scene.current?.set(placements.flatMap(at=>{const model=models[at.id];return model&&'object' in model?[{at,model}]:[];}));},[models,key]);
 const captions=placements.flatMap(at=>{const model=models[at.id];if(!model)return [];if('error' in model)return [{id:at.id,text:`${at.label}: ${model.error}`}];
  const factor=scales[at.id]||1;return [{id:at.id,text:factor<1.05?`${at.label} · true size`:`${at.label} · shown ${Math.round(factor).toLocaleString()}× true size so it can be seen`}];});
 if(!placements.length)return null;
 return <>
  <span ref={status} className="world-overlay-status" role="img" aria-label="Placed constructs" data-testid="construct-scene"/>
  {captions.length>0&&<ul className="world-construct-captions" aria-label="Placed constructs on the map">{captions.map(item=><li key={item.id}>{item.text}</li>)}</ul>}
 </>;
}
