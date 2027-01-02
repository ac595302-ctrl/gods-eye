import { occurredBy, inReplayArea, type ReplayArea } from '../runtime/frontlineReplay';
import { populationColumn } from '../runtime/populationColumns';
import {useEffect,useMemo,useState,useSyncExternalStore} from 'react';
import {distantSites, POINT_DETAIL_RANGE, sitePointStyle} from '../runtime/mapPointStyles';
import {airportModelCategory,powerPlantModelCategory,type CategoryModelRow} from '../runtime/categoryModels';
import type {OverlayLineLayer} from './components/categoryModelRenderer';
import type {MapLayerHealth} from './layerRegistry';
import {useWorldDatasetPoints,useWorldOutlines,viewBox,type WorldDatasetPoint,type WorldPointAnswer,type WorldPointLayerId} from './worldDatasetLayers';
import type {EditedPoint,LayerEdit} from '../../../shared/mapLayerEditBasics';
// Point details and the operator's layer edits load with the first world point layer turned on (not with the map's
// first view): worldPointLayerSupport.ts.
type EditsModule=typeof import('./worldPointLayerSupport');
const noSubscribe=()=>()=>{},noEdits=()=>null;

/** World datasets on the globe: symbol models for the points in view (one instanced draw per category), a few markers
 * as the click targets, outline batches for borders, and each layer's health line (what is shown of what is in view,
 * and the publisher). Only enabled layers fetch; nothing is drawn from a layer that is off. */

/** View range (metres) under which dataset points draw as models; above it, only the largest markers per layer. */
export const MODEL_RANGE_METRES=3_000_000;
const GLOBE_MARKERS=25;
/** The point layers drawn as symbols with click targets and operator edits (population is drawn as columns). */
type SymbolLayer=Exclude<WorldPointLayerId,'population'>;
const LAYER_FOR:Record<SymbolLayer,string>={airports:'worldAirports','power-plants':'worldPowerPlants','conflict-events':'worldConflictEvents'};
export type WorldDatasetMarker={key:string;layer:Exclude<WorldPointLayerId,'population'>;lat:number;lng:number;label:string;glyph:'aircraft'|'records'|'event';color:string;symbol?:number;info:Record<string,unknown>};

const modelCategory=(layer:SymbolLayer,row:WorldDatasetPoint):CategoryModelRow['category']=>layer==='airports'?airportModelCategory(row.kind):layer==='power-plants'?powerPlantModelCategory(row.kind):'conflict_event';
const GLYPH:Record<SymbolLayer,WorldDatasetMarker['glyph']>={airports:'aircraft','power-plants':'records','conflict-events':'event'};
const COLOR:Record<SymbolLayer,string>={airports:'#b9cbe0','power-plants':'#d9c89a','conflict-events':'#d99a8e'};
/** The same colours as Neural Map's layer scene: changed, added, removed. */
const EDIT_COLOR={updated:'#e3c27a',added:'#8fd6bd',deleted:'#8f7373'} as const;

export function useWorldDatasetScene({historyArea,activeLayers,center,range,performanceMode,mapTime,onLayerHealth,compactPoints=false}:{historyArea?:ReplayArea;compactPoints?:boolean;activeLayers:Record<string,boolean>;center:{lat:number;lng:number};range:number;
 performanceMode:boolean;mapTime:Date|null;onLayerHealth?:(id:string,health:MapLayerHealth)=>void}){
 const limit=performanceMode?400:1_200;
 const airports=useWorldDatasetPoints('airports',Boolean(activeLayers.worldAirports),center,range,{limit});
 const plants=useWorldDatasetPoints('power-plants',Boolean(activeLayers.worldPowerPlants),center,range,{limit,year:mapTime?mapTime.getUTCFullYear():null});
 const replayDay=mapTime?.toISOString().slice(0,10);
 const conflictSource=useWorldDatasetPoints('conflict-events',Boolean(activeLayers.worldConflictEvents),center,range,{limit,area:historyArea,year:mapTime?mapTime.getUTCFullYear():null});
 const datedAnswer=useMemo(()=>{
  const answer=conflictSource.answer;
  if(!replayDay||!answer)return answer;
  const rows=answer.rows.filter(row=>inReplayArea(row,historyArea)&&occurredBy(row.detail,replayDay));
  return {...answer,rows,shown:rows.length};
 },[conflictSource.answer,replayDay,historyArea]);
 const conflict={...conflictSource,answer:datedAnswer};
 const population=useWorldDatasetPoints('population',Boolean(activeLayers.worldPopulation),center,range,{limit:performanceMode?400:1_000});
 const countries=useWorldOutlines('country',Boolean(activeLayers.worldCountryBorders),center,range);
 const regions=useWorldOutlines('region',Boolean(activeLayers.worldRegionBorders),center,range);
 const points:Array<[SymbolLayer,ReturnType<typeof useWorldDatasetPoints>]>=[['airports',airports],['power-plants',plants],['conflict-events',conflict]];
 // The operator's edits (made in Neural Map), drawn as the layer's mode says: as published, edited, or both.
 const [editsModule,setEditsModule]=useState<EditsModule|null>(null);
 const pointLayerOn=Boolean(activeLayers.worldAirports||activeLayers.worldPowerPlants||activeLayers.worldConflictEvents);
 useEffect(()=>{if(pointLayerOn&&!editsModule)void import('./worldPointLayerSupport').then(setEditsModule).catch(()=>undefined);},[pointLayerOn,editsModule]);
 const edits=useSyncExternalStore(editsModule?.subscribeLayerEdits??noSubscribe,editsModule?.layerEditsSnapshot??noEdits,editsModule?.layerEditsSnapshot??noEdits);
 const mapYear=mapTime?mapTime.getUTCFullYear():null;
 useEffect(()=>{editsModule?.noteWorldView(center,range,mapYear);},[editsModule,center.lat,center.lng,range,mapYear]);// eslint-disable-line react-hooks/exhaustive-deps
 const shown=useMemo(()=>{
  const [west,south,east,north]=viewBox(center,range).bbox.split(',').map(Number),box={west,south,east,north};
  const out={} as Record<SymbolLayer,{rows:Array<EditedPoint<WorldDatasetPoint>>;mode:string;byPoint:Map<string,LayerEdit>;edited:number}>;
  for(const [layer,{answer}] of points){
   // A replay is a dated publisher sample. Current map edits have no historical timestamp.
   const published=layer==='conflict-events'&&Boolean(replayDay);
   const set=published?undefined:edits?.sets[layer],mode=!published&&editsModule&&edits?editsModule.layerEditMode(edits,layer):'original',rows=answer?.rows||[];
   const applied=set&&editsModule?editsModule.applyLayerEdits(rows,set.edits,mode,box):rows;
   out[layer]={rows:applied as Array<EditedPoint<WorldDatasetPoint>>,mode,byPoint:new Map((set?.edits||[]).map(edit=>[edit.pointId,edit])),edited:(applied as Array<EditedPoint<WorldDatasetPoint>>).filter(row=>row.edit).length};
  }
  return out;
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[airports.answer,plants.answer,conflict.answer,replayDay,edits,editsModule,center.lat,center.lng,range]);

 // Health per layer: shown of in view, and the publisher, so the panel never implies global coverage.
 useEffect(()=>{
  if(!onLayerHealth)return;
  for(const [layer,{state,answer}] of points){
   const id=LAYER_FOR[layer];
   if(!activeLayers[id])continue;
   if(state.status==='failed')onLayerHealth(id,{state:'error',message:state.message});
   else if(state.status==='missing')onLayerHealth(id,{state:'unavailable',message:'Not fetched yet: the app fetches approved datasets at a quiet moment.'});
   else if(answer){const view=shown[layer],built=layer==='power-plants'&&answer.years?.to?` · commissioned by ${answer.years.to}${answer.undatedInBox?`, ${answer.undatedInBox.toLocaleString()} with no stated year`:''}; plants retired before the list are absent`:'',note=view.edited?` · ${view.edited.toLocaleString()} ${view.mode==='compare'?'compared':'edited'} in view`:edits?.sets[layer]?.edits.length&&view.mode==='original'?' · as published':'';
    if(layer==='conflict-events'&&replayDay){
     onLayerHealth(id,{state:answer.shown?'ready':'empty',count:answer.shown,updatedAt:Date.now(),
      message:answer.shown.toLocaleString()+' events ended by '+replayDay+' UTC in this year’s loaded sample · '+(answer.publisher||'UCDP GED')});
     continue;
    }
    onLayerHealth(id,{state:answer.shown?'ready':'empty',count:answer.shown,updatedAt:Date.now(),
    message:`${answer.shown.toLocaleString()} shown of ${answer.inBox.toLocaleString()} in view${built}${answer.years?.from?` (${answer.years.from}${answer.years.to&&answer.years.to!==answer.years.from?`-${answer.years.to}`:''})`:''} · ${answer.publisher||answer.attribution.split(/[,(]/)[0].trim()}${note}`});}
   else onLayerHealth(id,{state:'loading'});
  }
  if(activeLayers.worldPopulation){const {state,answer}=population;
   if(state.status==='failed')onLayerHealth('worldPopulation',{state:'error',message:state.message});
   else if(state.status==='missing')onLayerHealth('worldPopulation',{state:'unavailable',message:'Not fetched yet: the app fetches approved datasets at a quiet moment.'});
   else if(answer)onLayerHealth('worldPopulation',{state:answer.shown?'ready':'empty',count:answer.shown,updatedAt:Date.now(),message:`${answer.shown.toLocaleString()} of ${answer.inBox.toLocaleString()} hexagons in view · Kontur 2023`});
   else onLayerHealth('worldPopulation',{state:'loading'});}
  for(const [id,outline,level] of [['worldCountryBorders',countries,'country'],['worldRegionBorders',regions,'region']] as const){
   if(!activeLayers[id])continue;
   if(outline.state.status==='failed')onLayerHealth(id,{state:'error',message:outline.state.message});
   else if(outline.state.status==='missing')onLayerHealth(id,{state:'unavailable',message:'Not fetched yet: the app fetches approved datasets at a quiet moment.'});
   else if(level==='region'&&range>=6_500_000)onLayerHealth(id,{state:'idle',message:'Shown from a continental zoom in.'});
   else if(outline.answer)onLayerHealth(id,{state:outline.answer.truncated?'partial':'ready',count:outline.answer.features.length,updatedAt:Date.now(),message:`${outline.answer.features.length.toLocaleString()} outlines in view${outline.answer.truncated?' (first part)':''} · ${outline.answer.attribution}`});
  }
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[replayDay,airports.state,plants.state,conflict.state,population.state,shown,countries.state,regions.state,activeLayers.worldPopulation,activeLayers.worldAirports,activeLayers.worldPowerPlants,activeLayers.worldConflictEvents,activeLayers.worldCountryBorders,activeLayers.worldRegionBorders,range>=6_500_000]);

 // Regional and orbital views share compact airport and plant symbols. At close range keep the original models.
 const regional=range>0&&range<MODEL_RANGE_METRES;
 const symbols=compactPoints&&range>=POINT_DETAIL_RANGE;
 const modelRows=useMemo<CategoryModelRow[]>(()=>!regional?[]:points.flatMap(([layer,{answer}])=>(!symbols||layer==='conflict-events')&&activeLayers[LAYER_FOR[layer]]&&answer?shown[layer].rows.filter(row=>row.edit!=='deleted').map(row=>({id:`wd-${row.id}`,category:modelCategory(layer,row),lat:row.lat,lng:row.lng})):[]),
 // eslint-disable-next-line react-hooks/exhaustive-deps
  [regional,symbols,shown,activeLayers.worldAirports,activeLayers.worldPowerPlants,activeLayers.worldConflictEvents]);
 // Population columns at every zoom, on one fixed scale so views compare: height grows with people^0.75 (10,000 people
 // about 2.8 km, a million about 79 km), slim 16 km columns on the 45 km hexagons, shaded against the most populated in
 // view. Native check (27 Nov 2026): square-root heights on 26 km footprints read as uniform grey cans.
 const columns=useMemo<CategoryModelRow[]>(()=>{
  const rows=activeLayers.worldPopulation?population.answer?.rows||[]:[];
  let top=1;for(const row of rows)top=Math.max(top,row.size||0);
  return rows.filter(row=>(row.size||0)>0).map(row=>{const people=row.size||0;return {id:`pop-${row.id}`,category:'population_column' as const,lat:row.lat,lng:row.lng,
   ...populationColumn(people,top)};});
 },[activeLayers.worldPopulation,population.answer]);
 // Keep original priority targets (the server sorts by size) and add pickable symbols in open cells.
 // Edited points first (the operator looks for them), then the largest; a removed point in compare mode is a dim marker.
 const markers=useMemo<WorldDatasetMarker[]>(()=>points.flatMap(([layer,{answer}])=>{
  if(!activeLayers[LAYER_FOR[layer]]||!answer||!editsModule)return [];
  const {rows,byPoint}=shown[layer],ordered=[...rows.filter(row=>row.edit),...rows.filter(row=>!row.edit)];
  const priority=regional?(performanceMode?60:150):GLOBE_MARKERS;
  const drawn=symbols&&layer!=='conflict-events'?distantSites(ordered,range,priority):ordered.slice(0,priority);
  return drawn.map(row=>{
   const style=symbols&&layer!=='conflict-events'?sitePointStyle(layer,row.kind,row.size):undefined;
   // In particular, formatting a power plant's capacity twice per record is
   // expensive. Only a click or an explicit research read needs the details.
   let info:Record<string,unknown>|undefined;
   return {key:`wd-${row.id}`,layer,lat:row.lat,lng:row.lng,label:row.edit==='deleted'?`Removed: ${row.label}`:row.label,glyph:GLYPH[layer],symbol:style?.symbol,color:row.edit?EDIT_COLOR[row.edit]:style?.color??COLOR[layer],
    get info(){
     if(info)return info;
     const details=editsModule.worldPointDetails(layer,row,answer),edit=row.edit?byPoint.get(row.id):undefined;
     const note=edit?`${row.edit==='deleted'?'Removed':row.edit==='added'?'Added':'Edited'} in Neural Map${row.edit==='updated'?` (${editsModule.describeLayerEdit(layer,edit)})`:''}${row.stale?'; the publisher has changed this point since':''}. `:'';
     return info={name:row.label,lat:row.lat,lng:row.lng,...details,summary:note+details.summary,spots:row.edit?[row.edit==='updated'?'Edited':row.edit==='added'?'Added':'Removed',...details.spots]:details.spots,
     source:answer.publisher||answer.attribution.split(/[,(]/)[0].trim(),worldDatasetPoint:{layer,id:row.id,revision:answer.revision},...(row.edit?{layerEdit:{state:row.edit,original:row.original||null}}:{})};
    }};
  });
 }),
 // eslint-disable-next-line react-hooks/exhaustive-deps
  [regional,symbols,range,shown,editsModule,performanceMode,activeLayers.worldAirports,activeLayers.worldPowerPlants,activeLayers.worldConflictEvents]);
 // Compare mode: a gold line from each moved point's published position to its edited one.
 const moves=useMemo(()=>points.flatMap(([layer])=>activeLayers[LAYER_FOR[layer]]&&shown[layer].mode==='compare'?shown[layer].rows.flatMap(row=>row.edit==='updated'&&row.original&&(row.original.lat!==row.lat||row.original.lng!==row.lng)?[[row.original.lng,row.original.lat,row.lng,row.lat]]:[]):[]),
 // eslint-disable-next-line react-hooks/exhaustive-deps
  [shown,activeLayers.worldAirports,activeLayers.worldPowerPlants,activeLayers.worldConflictEvents]);
 const lines=useMemo<OverlayLineLayer[]>(()=>[
  ...(countries.rings.length?[{key:'country-borders',color:'#e1f1ff',opacity:.98,rings:countries.rings}]:[]),
  ...(regions.rings.length?[{key:'region-borders',color:'#87e2f0',opacity:.88,rings:regions.rings}]:[]),
  ...(moves.length?[{key:'layer-edit-moves',color:EDIT_COLOR.updated,opacity:.8,rings:moves}]:[]),
 ],[countries.rings,regions.rings,moves]);
 // Inputs for each layer's Data layers view: the points in view as shown (edits applied, removals left out).
 const insightInputs=useMemo(()=>({
  points:points.flatMap(([layer,{answer}])=>activeLayers[LAYER_FOR[layer]]&&answer?[{layer,id:LAYER_FOR[layer],rows:shown[layer].rows.filter(row=>row.edit!=='deleted'),inBox:answer.inBox,sizeUnit:answer.sizeUnit,publisher:answer.publisher||answer.attribution.split(/[,(]/)[0].trim()}]:[]),
  population:activeLayers.worldPopulation&&population.answer?{rows:population.answer.rows,inBox:population.answer.inBox}:null,
 }),
 // eslint-disable-next-line react-hooks/exhaustive-deps
 [shown,population.answer,activeLayers.worldAirports,activeLayers.worldPowerPlants,activeLayers.worldConflictEvents,activeLayers.worldPopulation]);
 return {countries,regions,modelRows:columns.length?[...modelRows,...columns]:modelRows,markers,lines,insightInputs};
}
