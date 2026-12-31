import type {NodeScene} from '../../../components/nodeEngine/nodeScene';
import {nodeSceneSpecSchema,type NodeSceneSpec} from '../../../shared/nodeSceneSpec';

/** Presentation only. Originals, identities and grants remain owned by Memory.
 * Match the canonical parent-lineage owner's 200-record bound; never sample a save. */
export const MAX_RECORD_LAYOUT = 200;
export function mapRecordConstruct(scene:NodeScene):{spec:NodeSceneSpec;layoutRecordIds:string[]}{
 if(scene.cloud||!scene.nodes.length||scene.nodes.length>MAX_RECORD_LAYOUT)throw Error('Save a layout of 1–200 loaded records. Narrow this map first; nothing will be omitted.');
 const layoutRecordIds=scene.nodes.map(node=>{
  if(node.ref.kind!=='record'||!node.ref.id)throw Error('Every saved layout node needs a canonical Memory ID. Legacy observations stay on the map, but cannot be saved as canonical records.');
  return node.ref.id;
 });
 if(new Set(layoutRecordIds).size!==layoutRecordIds.length)throw Error('This view repeats a canonical record. Resolve the duplicate presentation before saving.');
 const groups=scene.groups?.map(group=>({...group}))||[];
 if(scene.nodes.some(node=>!node.group))groups.push({id:'ungrouped',label:'Records',color:'#8fa9bb'});
 const pointId=(index:number)=>'record-'+index;
 const pairs=(links?:Uint32Array)=>Array.from({length:(links?.length||0)/2},(_,index)=>[pointId(links![index*2]),pointId(links![index*2+1])]);
 const coordinates=(positions:Float32Array,index:number)=>Array.from(positions.slice(index*3,index*3+3));
 const initial=scene.formations[0];
 const spec=nodeSceneSpecSchema.parse({version:1,title:scene.title.slice(0,120),summary:'Saved arrangement of the loaded canonical records and their recorded connections.',space:'abstract',basis:{kind:'data',note:'Nodes reference existing Memory records. Positions describe this presentation, not measured distances or new relationships.'},groups,parts:[],
  points:scene.nodes.map((node,index)=>({id:pointId(index),label:node.label.slice(0,120),group:node.group||'ungrouped',at:coordinates(initial.positions,index),size:node.size,tone:node.tone,details:node.details,evidenceId:node.ref.id,...(node.color?{color:node.color}:{}),...(node.nodeShape?{nodeShape:node.nodeShape}:{})})),
  links:pairs(scene.links),arrangements:scene.formations.map(formation=>({id:formation.id,label:formation.label,description:formation.description,axes:formation.axes,layout:'as-built',positions:Object.fromEntries(scene.nodes.map((_,index)=>[pointId(index),coordinates(formation.positions,index)])),...(formation.links?{links:pairs(formation.links)}:{})}))});
 return {spec,layoutRecordIds};
}
