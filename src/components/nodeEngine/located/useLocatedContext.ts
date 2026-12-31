import {useEffect,useState} from 'react';
import {decodeTerrain,type GeoBox,type OutlineLines,type TerrainAnswer,type TerrainGrid,type TownPoint} from './locatedScene';

/** Where a located scene's points are: the ground, state and country borders and the largest towns of its box, read once
 * per box from World Map's dataset routes (terrain tiles, Natural Earth, GeoNames). Each part may be missing; `notes` says
 * which, so the scene never implies ground or borders it does not have. Bounded: four requests, 15 s at most; a newer
 * box cancels the older reads. */
export type LocatedContext={box:GeoBox;terrain:TerrainGrid|null;outlines:OutlineLines[];towns:TownPoint[];notes:string[]};

export function useLocatedContext(box:GeoBox|null):LocatedContext|null{
 const [context,setContext]=useState<LocatedContext|null>(null);
 const key=box?[box.west,box.south,box.east,box.north].map(value=>value.toFixed(4)).join(','):'';
 useEffect(()=>{
  setContext(null);
  if(!box)return;
  const owner=new AbortController(),signal=AbortSignal.any([owner.signal,AbortSignal.timeout(15_000)]);
  const detail=Math.max(box.east-box.west,box.north-box.south)>12?'continent':'country';
  const get=(url:string)=>fetch(url,{signal,credentials:'same-origin'}).then(response=>response.ok?response.json():Promise.reject(Error(`answered ${response.status}`)));
  void Promise.allSettled([get(`/api/world-map/terrain?bbox=${key}&columns=224`),get(`/api/world-map/layers/outlines?level=region&detail=${detail}&bbox=${key}`),
   get(`/api/world-map/layers/outlines?level=country&detail=${detail}&bbox=${key}`),get(`/api/world-map/layers/points/towns?bbox=${key}&limit=40`)]).then(([ground,regions,countries,places])=>{
   if(owner.signal.aborted)return;
   const notes:string[]=[];
   let terrain:TerrainGrid|null=null;
   if(ground.status==='fulfilled'){try{terrain=decodeTerrain(ground.value as TerrainAnswer);if(terrain.missingTiles)notes.push(`${terrain.missingTiles} of ${terrain.tiles} ground tiles could not be read and show flat`);}catch{notes.push('The ground could not be read; points stand on a flat plane');}}
   else notes.push('The ground could not be read; points stand on a flat plane');
   const lines=(answer:PromiseSettledResult<any>,level:'country'|'region'):OutlineLines[]=>answer.status==='fulfilled'&&Array.isArray(answer.value?.features)?answer.value.features.map((feature:any)=>({id:String(feature.id),label:String(feature.name||''),level,
    lines:(feature.rings[detail]||feature.rings.globe||[]).map((ring:number[])=>{const pairs:Array<[number,number]>=[];for(let index=0;index+1<ring.length;index+=2)pairs.push([ring[index],ring[index+1]]);return pairs;})})):[];
   const outlines=[...lines(countries,'country'),...lines(regions,'region')];
   if(regions.status==='rejected')notes.push('Borders could not be read');
   const towns:TownPoint[]=places.status==='fulfilled'&&Array.isArray(places.value?.rows)?places.value.rows.map((row:any)=>({id:String(row.id),label:String(row.label),lat:Number(row.lat),lng:Number(row.lng),population:typeof row.size==='number'?row.size:null})):[];
   if(places.status==='rejected')notes.push('Town names could not be read');
   setContext({box,terrain,outlines,towns,notes});
  });
  return()=>owner.abort();
 },[key]);// eslint-disable-line react-hooks/exhaustive-deps
 return context;
}
