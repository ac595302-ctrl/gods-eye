import {stackedFormation,MAX_SCENE_NODES,type NodeScene,type SceneNode} from '../../../components/nodeEngine/nodeScene';
import {SCENE_PALETTE} from '../../../components/nodeEngine/buildSceneFromSpec';
import {LAYER_EDIT_FIELDS,LAYER_EDIT_TITLE,type EditableLayer,type EditedPoint} from '../../../shared/mapLayerEdits';

/** A World Map data layer's points as Node Engine nodes, for editing in Neural Map: one node per point, coloured by
 * kind, with edited, added and removed points marked in their own colours. Three arrangements, each from the points'
 * own values: on the map (longitude and latitude, east-west scaled by latitude so shapes are not stretched), by kind,
 * and by size where the layer has one. Presentation only: the publisher's rows and the operator's edits stay the data. */

export type LayerPoint={id:string;label:string;kind:string;size:number|null;year:number|null;lat:number;lng:number};
export const EDIT_COLOURS={updated:'#e3c27a',added:'#8fd6bd',deleted:'#b98585'} as const;
const MAX_KINDS=11;

export function layerEditScene(layer:EditableLayer,rows:ReadonlyArray<EditedPoint<LayerPoint>>,source:string):NodeScene|null{
 const points=rows.slice(0,MAX_SCENE_NODES);
 if(!points.length)return null;
 const fields=LAYER_EDIT_FIELDS[layer],kindLabel=fields.find(field=>field.key==='kind')!.label,sizeField=fields.find(field=>field.key==='size');
 const counts=new Map<string,number>();for(const point of points)counts.set(point.kind,(counts.get(point.kind)||0)+1);
 const kinds=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,MAX_KINDS).map(([kind])=>kind),other=counts.size>MAX_KINDS;
 const groupOf=(kind:string)=>{const at=kinds.indexOf(kind);return at>=0?`k-${at}`:'k-other';};
 const groups=[...kinds.map((kind,index)=>({id:`k-${index}`,label:kind||'Not stated',color:SCENE_PALETTE[index%SCENE_PALETTE.length]})),...(other?[{id:'k-other',label:'Other kinds',color:'#8fa9bb'}]:[])];
 const sizes=points.map(point=>point.size??0),high=Math.max(1e-9,...sizes);
 const nodes:SceneNode[]=points.map(point=>({id:point.id,label:point.label||point.id,group:groupOf(point.kind),tone:(point.size??0)/high*2-1,size:.7+Math.sqrt(Math.max(0,point.size??0)/high)*.9,
  ref:{kind:'observation',id:`${layer}:${point.id}`},...(point.edit?{color:EDIT_COLOURS[point.edit]}:{}),
  details:[...fields.map((field):[string,string]=>[field.label,point[field.key]===null||point[field.key]===''?'Not stated':`${point[field.key]}${field.unit&&field.unit!=='°'?' '+field.unit:''}`]),
   ...(point.edit?[['Edit',point.edit==='updated'?'Changed in Neural Map':point.edit==='added'?'Added in Neural Map':'Removed in Neural Map'] as [string,string]]:[])]}));
 // On the map: a local equirectangular frame around the points' centre.
 let west=Infinity,east=-Infinity,south=Infinity,north=-Infinity;
 for(const point of points){west=Math.min(west,point.lng);east=Math.max(east,point.lng);south=Math.min(south,point.lat);north=Math.max(north,point.lat);}
 const cx=(west+east)/2,cy=(south+north)/2,squeeze=Math.cos(cy*Math.PI/180),span=Math.max((east-west)*squeeze,north-south,1e-6),scale=4.4/span;
 const map=new Float32Array(points.length*3);
 points.forEach((point,index)=>{map[index*3]=(point.lng-cx)*squeeze*scale;map[index*3+1]=(point.lat-cy)*scale;map[index*3+2]=0;});
 const formations:NodeScene['formations']=[{id:'map',label:'On the map',description:'Each point at its longitude and latitude (edited positions where moved).',positions:map,axes:[{label:'West to east'},{label:'South to north'}]}];
 formations.push({id:'kind',label:`By ${kindLabel.toLowerCase()}`,description:`One column per ${kindLabel.toLowerCase()}, so counting dots is reading the chart.`,
  positions:stackedFormation(points.map(point=>{const at=kinds.indexOf(point.kind);return at>=0?at:kinds.length;}),{bins:Math.max(2,kinds.length+(other?1:0)),width:4.4,height:2.05,across:2}),
  axes:[{label:kindLabel},{label:'How many'}]});
 if(sizeField&&points.some(point=>(point.size??0)>0))formations.push({id:'size',label:`By ${sizeField.label.toLowerCase()}`,description:`Stacked by ${sizeField.label.toLowerCase()}${sizeField.unit?` (${sizeField.unit})`:''}.`,
  positions:stackedFormation(sizes,{bins:28,width:4.4,height:2.05,across:3}),axes:[{label:sizeField.label,low:'Lower',high:'Higher'},{label:'How many'}]});
 return {version:1,title:`${LAYER_EDIT_TITLE[layer]} in view`,space:'abstract',nodes,formations,groups,source,
  legend:`${points.length.toLocaleString()} ${LAYER_EDIT_TITLE[layer].toLowerCase()}${rows.length>points.length?` of ${rows.length.toLocaleString()}`:''}. Gold: changed; green: added; dim red: removed.`,
  basis:{kind:'source',note:'Points from the publisher\'s file, with the operator\'s edits marked. Positions are the points\' own coordinates or values.'}};
}
