/** World Map layer edits made in Neural Map: the rules, labels and types without validation schemas, so the app shell
 * and World Map's first view carry only these few functions (the schemas and the Memory read load with the edits;
 * mapLayerEdits.ts). See mapLayerEdits.ts for the contract. */

export const MAP_LAYER_EDITS_FEATURE='world-map-layer-edits';
export const MAP_LAYER_EDITS_SCHEMA='gods-eye.map-layer-edits.v1';
export const MAX_LAYER_EDITS=2000;
import {EDITABLE_LAYERS,type EditableLayer} from './mapLayerEditLaunch';
export {EDITABLE_LAYERS,parseLayerEditLaunch,type EditableLayer,type LayerEditLaunch} from './mapLayerEditLaunch';
import type {LayerEditLaunch} from './mapLayerEditLaunch';

/** The point query's year part for a launch: `&recent=N` or `&from=&to=`, or nothing. Here, not beside the launch check,
 * which loads with the app shell. */
export function layerEditYears(launch:Pick<LayerEditLaunch,'recent'|'from'|'to'>){
 return launch.recent?`&recent=${launch.recent}`:launch.from||launch.to?`${launch.from?`&from=${launch.from}`:''}${launch.to?`&to=${launch.to}`:''}`:'';
}
export type LayerEditMode='original'|'edited'|'compare';
export const LAYER_EDIT_DATASET:Record<EditableLayer,string>={airports:'ourairports','power-plants':'wri-power-plants','conflict-events':'ucdp-ged'};
export const LAYER_EDIT_TITLE:Record<EditableLayer,string>={airports:'Airports','power-plants':'Power plants','conflict-events':'Conflict events'};
/** Dispatched on window when Neural Map applies an edit set, so an open World Map shows it at once. */
export const MAP_LAYER_EDITS_EVENT='gods-eye:map-layer-edits';
/** World Map's switch for each world dataset layer, and the layer it edits. */
export const LAYER_EDIT_SWITCH:Record<EditableLayer,string>={airports:'worldAirports','power-plants':'worldPowerPlants','conflict-events':'worldConflictEvents'};

export type LayerPointValues={label:string;kind:string;size:number|null;year:number|null;lat:number;lng:number};
export type LayerEdit={pointId:string;op:'update'|'delete'|'add';before:LayerPointValues|null;after:LayerPointValues|null;at:string;note?:string};
export type MapLayerEdits={schema:typeof MAP_LAYER_EDITS_SCHEMA;id:string;layer:EditableLayer;datasetId:string;revision:string;name:string;updatedAt:string;from:{feature:'neural-map';workspace?:string};edits:LayerEdit[]};

/** `column`: a shorter table heading, where the label does not fit a narrow column (the full label is its tooltip). */
export type LayerEditField={key:keyof LayerPointValues;label:string;type:'text'|'number'|'year'|'kind';unit?:string;column?:string};
const position:LayerEditField[]=[{key:'lat',label:'Latitude',type:'number',unit:'°'},{key:'lng',label:'Longitude',type:'number',unit:'°'}];
/** The fields an operator can change per layer, in the publisher's terms. */
export const LAYER_EDIT_FIELDS:Record<EditableLayer,LayerEditField[]>={
 airports:[{key:'label',label:'Name',type:'text'},{key:'kind',label:'Type',type:'kind'},...position],
 'power-plants':[{key:'label',label:'Name',type:'text'},{key:'kind',label:'Fuel',type:'kind'},{key:'size',label:'Capacity',type:'number',unit:'MW'},{key:'year',label:'Commissioned',type:'year',column:'Year'},...position],
 'conflict-events':[{key:'label',label:'Name',type:'text'},{key:'kind',label:'Type of violence',type:'kind'},{key:'size',label:'Deaths (best estimate)',type:'number'},{key:'year',label:'Year',type:'year'},...position],
};

/** One edit set per layer: applying again revises the same record (same ID), never a copy. */
export const layerEditsId=(layer:EditableLayer)=>`layer-edits-${layer}`;

export const sameValues=(a:LayerPointValues|null,b:LayerPointValues|null)=>a===b||Boolean(a&&b&&a.label===b.label&&a.kind===b.kind&&a.size===b.size&&a.year===b.year&&a.lat===b.lat&&a.lng===b.lng);

/** Combine a set's edits with new ones: the newest edit per point wins, keeping the first `before` (the published
 * values); an update back to the published values, or an added point then deleted, leaves no edit. */
export function mergeLayerEdits(existing:readonly LayerEdit[],incoming:readonly LayerEdit[]):LayerEdit[]{
 const byPoint=new Map(existing.map(edit=>[edit.pointId,edit]));
 for(const edit of incoming){
  const held=byPoint.get(edit.pointId);
  if(!held){if(!(edit.op==='update'&&sameValues(edit.before,edit.after)))byPoint.set(edit.pointId,edit);continue;}
  if(held.op==='add'){if(edit.op==='delete')byPoint.delete(edit.pointId);else byPoint.set(edit.pointId,{...edit,op:'add',before:null});continue;}
  const merged:LayerEdit={...edit,before:held.before,op:edit.op==='add'?'update':edit.op};
  if(merged.op==='update'&&sameValues(merged.before,merged.after))byPoint.delete(edit.pointId);else byPoint.set(edit.pointId,merged);
 }
 return [...byPoint.values()].slice(-MAX_LAYER_EDITS);
}

export type EditedPoint<T>=T&{edit?:'updated'|'added'|'deleted';original?:LayerPointValues|null;stale?:boolean};
type PointRow={id:string;label:string;kind:string;size:number|null;year:number|null;lat:number;lng:number};
export const pointValues=(row:PointRow):LayerPointValues=>({label:row.label,kind:row.kind,size:row.size??null,year:row.year||null,lat:row.lat,lng:row.lng});

/** The layer's rows as the mode shows them. `original`: as published. `edited`: edits applied, deleted points gone,
 * added points (inside `box`) included. `compare`: the edited rows plus deleted points kept and marked, each changed
 * row carrying its published values. A point whose published values no longer match the edit's `before` is `stale`. */
export function applyLayerEdits<T extends PointRow>(rows:readonly T[],edits:readonly LayerEdit[],mode:LayerEditMode,box?:{west:number;south:number;east:number;north:number}):Array<EditedPoint<T>>{
 if(mode==='original'||!edits.length)return rows as Array<EditedPoint<T>>;
 const byPoint=new Map(edits.map(edit=>[edit.pointId,edit]));
 const inside=(lat:number,lng:number)=>!box||(lat>=box.south&&lat<=box.north&&(box.west<=box.east?lng>=box.west&&lng<=box.east:lng>=box.west||lng<=box.east));
 const out:Array<EditedPoint<T>>=[];
 for(const row of rows){
  const edit=byPoint.get(row.id);
  if(!edit||edit.op==='add'){out.push(row);continue;}
  const stale=!sameValues(edit.before,pointValues(row));
  if(edit.op==='delete'){if(mode==='compare')out.push({...row,edit:'deleted',original:pointValues(row),...(stale?{stale}:{})});continue;}
  out.push({...row,...edit.after!,edit:'updated',original:pointValues(row),...(stale?{stale}:{})});
 }
 const template=rows[0];
 for(const edit of edits)if(edit.op==='add'&&edit.after&&inside(edit.after.lat,edit.after.lng))out.push({...(template||{}),id:edit.pointId,...edit.after,edit:'added',original:null} as EditedPoint<T>);
 return out;
}

/** Plain words for one edit, for the review list. */
export function describeLayerEdit(layer:EditableLayer,edit:LayerEdit){
 if(edit.op==='add')return `Added ${edit.after!.label||'a point'}`;
 if(edit.op==='delete')return `Removed ${edit.before!.label||edit.pointId}`;
 const changed=LAYER_EDIT_FIELDS[layer].filter(field=>edit.before![field.key]!==edit.after![field.key]);
 const show=(value:unknown,field:LayerEditField)=>value===null||value===''?'none':`${typeof value==='number'?field.type==='year'?String(value):Number(value).toLocaleString('en-US',{maximumFractionDigits:5}):value}${field.unit&&field.unit!=='°'?' '+field.unit:field.unit||''}`;
 return changed.map(field=>`${field.label}: ${show(edit.before![field.key],field)} → ${show(edit.after![field.key],field)}`).join('; ')||'No change';
}
