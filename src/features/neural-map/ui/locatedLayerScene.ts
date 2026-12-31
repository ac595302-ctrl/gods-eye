import {locatedScene,type GeoBox,type LocatedPoint,type OutlineLines,type TerrainGrid,type TownPoint} from '../../../components/nodeEngine/located/locatedScene';
import type {NodeScene} from '../../../components/nodeEngine/nodeScene';
import {LAYER_EDIT_FIELDS,LAYER_EDIT_TITLE,type EditableLayer,type EditedPoint} from '../../../shared/mapLayerEdits';
import {CATEGORY_MODELS} from '../../world-map/runtime/categoryModelSpecs';
import {airportModelCategory,powerPlantModelCategory,type MapModelCategory} from '../../world-map/runtime/categoryModels';
import type {LayerPoint} from './layerEditScene';

/** A World Map layer's points on the land, for editing in Neural Map: the shared located scene
 * (components/nodeEngine/located) with each point as World Map's model for its kind and a ring for each edit. */
export {decodeTerrain,locatedFrame,medianSize,pointFootprint,sceneBox,sizeFactor,type GeoBox,type OutlineLines,type TerrainAnswer,type TerrainGrid,type TownPoint} from '../../../components/nodeEngine/located/locatedScene';
export const RING_COLOURS={updated:'#e3c27a',added:'#8fd6bd',deleted:'#b98585'} as const;

export function modelCategoryFor(layer:EditableLayer,kind:string):MapModelCategory{
 return layer==='airports'?airportModelCategory(kind):layer==='power-plants'?powerPlantModelCategory(kind):'conflict_event';
}

export function locatedLayerScene({layer,rows,terrain,outlines,towns,box,source}:{layer:EditableLayer;rows:ReadonlyArray<EditedPoint<LayerPoint>>;terrain:TerrainGrid|null;
 outlines:ReadonlyArray<OutlineLines>;towns:ReadonlyArray<TownPoint>;box:GeoBox;source:string}):NodeScene|null{
 const fields=LAYER_EDIT_FIELDS[layer],title=LAYER_EDIT_TITLE[layer],sizeField=fields.find(field=>field.key==='size');
 const points=rows.map((row):LocatedPoint=>{
  const category=modelCategoryFor(layer,row.kind),spec=CATEGORY_MODELS[category];
  const details:Array<[string,string]>=[...fields.map((field):[string,string]=>{const value=row[field.key];return [field.label,value===null||value===''?'Not stated':field.type==='year'?String(value):
   `${typeof value==='number'&&field.key!=='lat'&&field.key!=='lng'?value.toLocaleString():value}${field.unit&&field.unit!=='°'?' '+field.unit:''}`];}),
   ['Model',`${spec.title}: a symbol for this kind${sizeField?`, sized by ${sizeField.label.toLowerCase()}`:''}, not the place's own shape`],
   ...(row.edit?[['Edit',row.edit==='updated'?'Changed in Neural Map':row.edit==='added'?'Added in Neural Map':'Removed in Neural Map'] as [string,string]]:[])];
  return {id:row.id,label:row.label||row.id,lat:row.lat,lng:row.lng,size:row.size,model:{key:category,spec},ref:{kind:'observation',id:`${layer}:${row.id}`},details,
   ring:row.edit?RING_COLOURS[row.edit]:null,dim:row.edit==='deleted'};
 });
 return locatedScene({title:`${title} on the land`,points,terrain,outlines,towns,box,source,
  legend:`${rows.length.toLocaleString()} ${title.toLowerCase()} as models of their kind. Rings: gold changed, green added, dim red removed.`,
  note:"Points from the publisher's file with the operator's edits"});
}
