import {recordViews} from './recordViews';
import {MEMORY_RECORD_TYPES,memoryGraphRecordType} from '../../../shared/memoryRecordPresentation';
import type {NodeScene,SceneNode} from '../nodeScene';
import {stackedFormation} from '../nodeScene';
import {readSequence,rnaScene} from './rnaScene';
import {readFormations,tacticsScene} from './soccerScene';

/** Plain requests the app can build exactly, for free. Anything else goes to the model, on request. */
export function routeRequest(text:string):NodeScene|null{
 const sequence=readSequence(text);
 if(sequence)return rnaScene(sequence,'Pasted sequence');
 const formations=readFormations(text);
 if(formations)return tacticsScene(formations[0],formations[1],text);
 return null;
}

export type MapNodeLike={id:string|number;label?:unknown;name?:unknown;displayLabel?:unknown;type?:unknown;kind?:unknown;subtype?:unknown;updatedAt?:unknown;timestamp?:unknown;metadata?:Record<string,unknown>;entity?:{metadata?:Record<string,unknown>};x?:unknown;y?:unknown;z?:unknown};
/** Only an explicit canonical locator can launch the current Memory inspector. */
export const mapRecordObjectId=(node:MapNodeLike):string|undefined=>{const id=node.entity?.metadata?.canonicalObjectId||node.metadata?.canonicalObjectId;return typeof id==='string'&&id.trim()?id:undefined;};
const titleOf=(node:MapNodeLike)=>String(node.displayLabel||node.label||node.name||node.id).slice(0,160);
/** The map's own records as nodes. Each keeps its real id, so it can be traced back to the record. */
export function mapRecordsScene(nodes:readonly MapNodeLike[],links:readonly {source?:unknown;target?:unknown}[],preserveCoordinates=false):NodeScene|null{
 if(!nodes.length)return null;
 const typeOf=(node:MapNodeLike)=>String(node.subtype||node.kind||node.type||'Record');
 const typeCounts=new Map<string,number>(),degrees=new Uint32Array(nodes.length),index=new Map<string,number>();
 const nodeTypes=nodes.map((node,at)=>{
  const type=memoryGraphRecordType(typeOf(node),node.entity?.metadata?.worldMemoryRecordType||node.metadata?.worldMemoryRecordType);
  typeCounts.set(type,(typeCounts.get(type)||0)+1);
  index.set(String(node.id),at);
  return type;
 });
 // Count a self-link once, matching the earlier per-record OR predicate. Keep
 // out-of-view endpoints in degree counts without inventing visible edges.
 const pairs=new Uint32Array(links.length*2);
 let used=0;
 for(const link of links){
  const a=index.get(idOf(link.source)),b=index.get(idOf(link.target));
  if(a!==undefined)degrees[a]++;
  if(b!==undefined&&b!==a)degrees[b]++;
  if(a!==undefined&&b!==undefined){pairs[used++]=a;pairs[used++]=b;}
 }
 const connected=used===pairs.length?pairs:pairs.slice(0,used);
 const types=[...typeCounts.keys()].sort(),typeIndices=new Map(types.map((type,index)=>[type,index]));
 const shown=types.slice(0,12),groupIds=new Map(shown.map(type=>[type,`type-${typeIndices.get(type)}`]));
 const reach=new Array<number>(nodes.length);
 const scene:SceneNode[]=nodes.map((node,at)=>{
  const id=String(node.id),type=nodeTypes[at],count=degrees[index.get(id)!],recordId=mapRecordObjectId(node);
  const size=1+Math.min(1.6,Math.sqrt(count)*.35);
  reach[at]=size;
  return {id,label:titleOf(node),tone:0,size,group:groupIds.get(type),
   ref:recordId?{kind:'record',id:recordId}:{kind:'observation',id},
   details:[['Type',typeOf(node).replace(/_/g,' ')],['Connections shown',String(count)]]};
 });
 const positions=new Float32Array(nodes.length*3);
 const spread=Math.sqrt(nodes.length)*.2+.4;
 nodes.forEach((node,at)=>{
  const angle=at*2.399963,radius=Math.sqrt((at+.5)/nodes.length)*spread;
  const x=Number(node.x),y=Number(node.y),z=Number(node.z);
  positions[at*3]=Number.isFinite(x)?x:Math.cos(angle)*radius;positions[at*3+1]=Number.isFinite(y)?y:Math.sin(angle)*radius;positions[at*3+2]=Number.isFinite(z)?z:0;
 });
 let extent=1e-9;for(let at=0;at<positions.length;at++)extent=Math.max(extent,Math.abs(positions[at]));
 if(!preserveCoordinates)for(let at=0;at<positions.length;at+=1)positions[at]=positions[at]/extent*1.5;
 const byType=new Float32Array(nodes.length*3),seen=new Map<string,number>(),tallest=Math.max(...typeCounts.values()),across=Math.max(1,Math.ceil(Math.sqrt(tallest/4))),slot=4.2/Math.max(1,types.length),gap=Math.min(slot*.8/across,2/Math.max(1,Math.ceil(tallest/across)));
 nodes.forEach((node,at)=>{const type=nodeTypes[at],order=seen.get(type)||0;seen.set(type,order+1);byType[at*3]=(typeIndices.get(type)!+.5)*slot-2.1+((order%across)-(across-1)/2)*gap;byType[at*3+1]=Math.floor(order/across)*gap-1.05;});
 const reachPositions=stackedFormation(reach,{bins:24,width:4.4,height:2.05,across:3});if(preserveCoordinates)for(const formation of [byType,reachPositions])for(let at=0;at<formation.length;at++)formation[at]*=extent/1.5;
 return {version:1,title:`This map: ${nodes.length.toLocaleString()} ${nodes.length===1?'record':'records'}`,space:'abstract',source:'Records loaded on this Neural Map',nodes:scene,links:connected,
  ...(nodes.length<=200?{mapRecordRevisions:nodes.map(node=>{
   const revision=node.entity?.metadata?.graphRevision??node.metadata?.graphRevision;
   return typeof revision==='number'&&Number.isSafeInteger(revision)&&revision>=0?revision:undefined;
  })}:{}),
  groups:shown.map(type=>({id:groupIds.get(type)!,label:MEMORY_RECORD_TYPES[type].label,color:MEMORY_RECORD_TYPES[type].color})),
  legend:'One dot per record on this map, larger when it has more connections shown.',basis:{kind:'source',note:'Every dot is a record loaded on this map. Only the loaded records are included.'},
  formations:[
   {id:'network',label:'As connected',description:'Records where the map placed them. Lines are its recorded links.',positions,axes:[{label:'Placed by the map. Distance is not a measurement'}],links:connected},
   {id:'type',label:'By type',description:'One block for each type of record, so the mix is visible at a glance.',positions:byType,axes:[{label:'Type of record'},{label:'How many'}]},
   {id:'reach',label:'By connections',description:'Stacked by how many links each record has here.',positions:reachPositions,axes:[{label:'Connections',low:'Fewer',high:'More'},{label:'How many'}]},
   ...recordViews(nodes,scene,connected,preserveCoordinates?extent:1),
  ]};
}
const idOf=(value:unknown)=>value&&typeof value==='object'?String((value as {id?:unknown}).id):String(value);
