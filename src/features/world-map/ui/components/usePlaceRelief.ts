import {useEffect,useState} from 'react';
import {decodeTerrain,type OutlineLines,type TerrainAnswer,type TownPoint} from '../../../../components/nodeEngine/located/terrainGrid';
import type {WorldPlaceView} from '../../contracts/worldPlaceView';
import {RELIEF_ASPECT,paintPlaceRelief,reliefBox,type ReliefPlace} from '../placeRelief';

/** The relief picture for a place card with no photo (placeRelief.ts): three bounded reads (ground, borders, towns of
 * the box; 15 s at most, cancelled when the card changes place), painted once and kept for the session (at most 40). */
export type PlaceRelief={src:string;raised:number;attribution:string;missingTiles:number;tiles:number};
const kept=new Map<string,PlaceRelief>();
const WIDTH=760,HEIGHT=Math.round(WIDTH/RELIEF_ASPECT);
const number=(text:string|undefined)=>{const value=Number(String(text||'').replace(/[^\d.]/g,''));return Number.isFinite(value)&&value>0?value:null;};

export function reliefPlace(view:WorldPlaceView):ReliefPlace|null{
 const fact=(key:string)=>view.facts?.find(item=>item.key===key)?.value;
 const centre=view.point||view.groundCentre;
 if(!centre)return null;
 return {lat:centre.lat,lng:centre.lng,level:view.level,subtype:view.subtype,areaKm2:number(fact('area')),population:number(fact('population')),
  spreadKm:view.point?null:view.groundCentre?.spreadKm??null};
}

export function usePlaceRelief(view:WorldPlaceView|null,wanted:boolean):PlaceRelief|'failed'|null{
 const id=view?.objectId||'';
 const [relief,setRelief]=useState<PlaceRelief|'failed'|null>(()=>kept.get(id)||null);
 useEffect(()=>{
  setRelief(kept.get(id)||null);
  if(!view||!wanted||kept.has(id))return;
  const place=reliefPlace(view);
  if(!place){setRelief('failed');return;}
  const owner=new AbortController(),signal=AbortSignal.any([owner.signal,AbortSignal.timeout(15_000)]);
  const box=reliefBox(place),bbox=[box.west,box.south,box.east,box.north].map(value=>value.toFixed(4)).join(','),detail=box.east-box.west>12?'continent':'country';
  const get=(url:string)=>fetch(url,{signal,credentials:'same-origin'}).then(response=>response.ok?response.json():Promise.reject(Error(String(response.status))));
  void Promise.allSettled([get(`/api/world-map/terrain?bbox=${bbox}&columns=256`),get(`/api/world-map/layers/outlines?level=country&detail=${detail}&bbox=${bbox}`),
   get(`/api/world-map/layers/outlines?level=region&detail=${detail}&bbox=${bbox}`),get(`/api/world-map/layers/points/towns?bbox=${bbox}&limit=14`)]).then(([ground,countries,regions,places])=>{
   if(owner.signal.aborted)return;
   if(ground.status!=='fulfilled'){setRelief('failed');return;}
   try{
    const grid=decodeTerrain(ground.value as TerrainAnswer);
    const lines=(answer:PromiseSettledResult<any>,level:'country'|'region'):OutlineLines[]=>answer.status==='fulfilled'&&Array.isArray(answer.value?.features)?answer.value.features.map((feature:any)=>({id:String(feature.id),label:String(feature.name||''),level,
     lines:(feature.rings?.[detail]||feature.rings?.globe||[]).map((ring:number[])=>{const pairs:Array<[number,number]>=[];for(let index=0;index+1<ring.length;index+=2)pairs.push([ring[index],ring[index+1]]);return pairs;})})):[];
    const towns:TownPoint[]=places.status==='fulfilled'&&Array.isArray(places.value?.rows)?places.value.rows.map((row:any)=>({id:String(row.id),label:String(row.label),lat:Number(row.lat),lng:Number(row.lng),population:typeof row.size==='number'?row.size:null})):[];
    const canvas=document.createElement('canvas');canvas.width=WIDTH;canvas.height=HEIGHT;
    const raised=paintPlaceRelief(canvas,{grid,place,label:view.label,towns,outlines:[...lines(regions,'region'),...lines(countries,'country')]});
    const made:PlaceRelief={src:canvas.toDataURL('image/webp',.86),raised,attribution:String((ground.value as TerrainAnswer).attribution||''),missingTiles:grid.missingTiles,tiles:grid.tiles};
    kept.set(id,made);if(kept.size>40)kept.delete(kept.keys().next().value as string);
    setRelief(made);
   }catch{setRelief('failed');}
  });
  return()=>owner.abort();
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[id,wanted]);
 return relief;
}
