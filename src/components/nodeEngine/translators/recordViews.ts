import type {SceneFormation,SceneNode} from '../nodeScene';
import type {MapNodeLike} from './routeRequest';

/** Local analytical arrangements. Slots always refer to the original node index.
 * These are presentations of the permitted selection, never inferred edges. */
export function recordViews(nodes:readonly MapNodeLike[],scene:SceneNode[],pairs:Uint32Array,scale:number):SceneFormation[]{
 if(nodes.length<3||nodes.length>200)return [];
 const views:SceneFormation[]=[];
 const radius=Math.max(scale,1);
 if(pairs.length>=4&&pairs.length<=8000){
  const neighbours=nodes.map(()=>new Set<number>());
  for(let i=0;i<pairs.length;i+=2){
   const a=pairs[i],b=pairs[i+1];
   if(a!==b){neighbours[a].add(b);neighbours[b].add(a);}
  }
  let hub=0;
  neighbours.forEach((group,i)=>{if(group.size>neighbours[hub].size)hub=i;});
  if(neighbours[hub].size>=2){
   const level=new Int16Array(nodes.length).fill(-1),queue=[hub],rings:number[][]=[[hub]];
   level[hub]=0;
   for(let i=0;i<queue.length;i++){
    const a=queue[i];
    for(const b of neighbours[a])if(level[b]===-1){
     level[b]=level[a]+1;
     (rings[level[b]]??=[]).push(b);queue.push(b);
    }
   }
   const positions=new Float32Array(nodes.length*3);
   const apart:number[]=[];
   level.forEach((depth,i)=>{
    if(depth<0)apart.push(i);
    scene[i].details.push(['Steps from hub',depth<0?'No path here':depth===0?'Hub':String(depth)]);
   });
   rings.forEach((ring,depth)=>ring.forEach((i,k)=>{
    const angle=(k+.28*depth)*2*Math.PI/ring.length,r=radius*depth/(rings.length-1);
    positions[i*3]=Math.sin(angle)*r;
    positions[i*3+1]=Math.cos(angle)*r;
   }));
   apart.forEach((i,k)=>{
    const cols=Math.min(20,apart.length);
    positions[i*3]=radius*2*((k%cols+.5)/cols-.5);
    positions[i*3+1]=radius*(-1.25-Math.floor(k/cols)*.1);
   });
   views.push({id:'steps',label:'Link rings',positions,links:pairs,
    description:`Centre · ${scene[hub].label.slice(0,80)}. Each ring adds one link in either direction. The hub has the most distinct neighbours here.${apart.length?' Rows below have no path to it.':''}`,
    axes:[{label:'Fewest links from the hub',low:'Hub',high:String(rings.length-1)}]});
  }
 }
 // Never substitute retrieval, modification or ingestion time for publication.
 const dates=nodes.map(node=>publication(node.entity?.metadata?.publishedAt??node.metadata?.publishedAt));
 const published=dates.filter(Number.isFinite);
 if(published.length<2)return views;
 const first=Math.min(...published),last=Math.max(...published);
 if(last===first)return views;
 const slots=Math.max(2,Math.min(24,Math.ceil(Math.sqrt(nodes.length)*1.7)));
 const bins=Array.from({length:slots+1},()=>[] as number[]);
 dates.forEach((t,i)=>{
  const known=Number.isFinite(t);
  bins[known?Math.min(slots-1,Math.floor(slots*(t-first)/(last-first))):slots].push(i);
  scene[i].details.push(['Published',known?new Date(t).toISOString():'Unknown']);
 });
 const positions=new Float32Array(nodes.length*3);
 const step=Math.min(.24,1.85/Math.max(...bins.map(b=>b.length)));
 const undated=bins[slots].length;
 bins.forEach((bin,col)=>bin.forEach((i,k)=>{
  positions[i*3]=radius*(col===slots?1.92:3.1*(col/(slots-1)-.5));
  positions[i*3+1]=radius*(-.88+k*step);
 }));
 const stamp=(t:number)=>new Date(t).toISOString().slice(0,16).replace('T',' ');
 views.push({id:'publication',label:'Publication pulse',positions,links:new Uint32Array(),
  description:`Each stack covers an equal time interval. Publication dates in UTC.${undated?' Separate right column · '+undated+' undated.':''}`,
  axes:[{label:'Published · UTC',low:stamp(first),high:stamp(last)},{label:'Records per interval'}]});
 return views;
}

function publication(value:unknown){
 if(typeof value==='number')return Number.isSafeInteger(value)&&value>=1e11&&value<=8640000000000000?value:NaN;
 if(typeof value!=='string'||value.length>45||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value))return NaN;
 const day=Date.parse(value.slice(0,10));
 return Number.isFinite(day)&&new Date(day).toISOString().startsWith(value.slice(0,10))?Date.parse(value):NaN;
}
