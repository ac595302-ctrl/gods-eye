import {useSyncExternalStore} from 'react';
import {EDITABLE_LAYERS,LAYER_EDIT_SWITCH,LAYER_EDIT_TITLE,MAP_LAYER_EDITS_EVENT,type EditableLayer,type LayerEditMode,type MapLayerEdits} from '../../../shared/mapLayerEditBasics';
import {useAppStore} from '../../../store/useAppStore';
import {viewBox} from './worldDatasetLayers';

/** The operator's edits to World Map's dataset layers (made in Neural Map), read once from Unified Memory and kept
 * current by Neural Map's apply event; and how each layer is drawn: as published, edited, or both. One small store
 * shared by the globe and the layer panel. Reading is bounded (20 records) and never starts a model call. The view
 * mode is a per-viewer preference kept in local storage. */
type State={sets:Partial<Record<EditableLayer,MapLayerEdits>>;modes:Partial<Record<EditableLayer,LayerEditMode>>;loaded:boolean;problem:string};
const MODES='world-map-layer-edit-modes-v1';
const readModes=()=>{try{const value=JSON.parse(window.localStorage.getItem(MODES)||'{}');return value&&typeof value==='object'?value:{};}catch{return {};}};
let state:State={sets:{},modes:{},loaded:false,problem:''};
const listeners=new Set<()=>void>();
const emit=()=>{for(const listener of listeners)listener();};
let started=false;
const keepNewer=(set:MapLayerEdits)=>{const held=state.sets[set.layer];if(!held||held.updatedAt<=set.updatedAt)state={...state,sets:{...state.sets,[set.layer]:set}};};

// The validation and the Memory read load with the first read (mapLayerEditsReader.ts), not with the map's first view.
const reader=()=>import('./mapLayerEditsReader');
function start(){
 if(started||typeof window==='undefined')return;
 started=true;
 state={...state,modes:readModes()};
 window.addEventListener(MAP_LAYER_EDITS_EVENT,event=>{void reader().then(module=>{const set=module.decodeMapLayerEdits((event as CustomEvent).detail);if(set){keepNewer(set);emit();}});});
 void reader().then(module=>module.readAllLayerEdits()).then(sets=>{for(const set of sets)keepNewer(set);state={...state,loaded:true};emit();})
  .catch(()=>{state={...state,loaded:true,problem:'Layer edits could not be read from Unified Memory; the layers show as published.'};emit();});
}
export const subscribeLayerEdits=(listener:()=>void)=>{start();listeners.add(listener);return()=>{listeners.delete(listener);};};
export const layerEditsSnapshot=()=>state;
export function useMapLayerEdits(){return useSyncExternalStore(subscribeLayerEdits,layerEditsSnapshot,layerEditsSnapshot);}
export {applyLayerEdits,describeLayerEdit} from '../../../shared/mapLayerEditBasics';

/** How a layer is drawn: the operator's choice, else edited when edits exist. */
export const layerEditMode=(value:State,layer:EditableLayer):LayerEditMode=>value.sets[layer]?.edits.length?value.modes[layer]||'edited':'original';
export function setLayerEditMode(layer:EditableLayer,mode:LayerEditMode){
 state={...state,modes:{...state.modes,[layer]:mode}};
 try{window.localStorage.setItem(MODES,JSON.stringify(state.modes));}catch{/* the choice lasts this session */}
 emit();
}
export const editableLayerFor=(switchId:string)=>EDITABLE_LAYERS.find(layer=>LAYER_EDIT_SWITCH[layer]===switchId)||null;

/** The globe's current view, noted by the dataset scene, so "Edit in Neural Map" opens the points the operator sees. */
const view:{center:{lat:number;lng:number};range:number;year:number|null}={center:{lat:20,lng:0},range:2e7,year:null};
export function noteWorldView(center:{lat:number;lng:number},range:number,year:number|null=null){view.center=center;view.range=range;view.year=year;}
export function openLayerInNeuralMap(layer:EditableLayer){
 const bbox=viewBox(view.center,view.range).bbox.split(',').map(Number) as [number,number,number,number];
 // The same years World Map shows: conflict events default to the last three, or the map time's year.
 const years=layer==='conflict-events'?view.year?{from:view.year,to:view.year}:{recent:3}:{};
 useAppStore.getState().openWindow('neural-map',`Neural Map · Edit ${LAYER_EDIT_TITLE[layer].toLowerCase()}`,{layerEdit:{layer,bbox,...years}},{width:1280,height:820});
}
