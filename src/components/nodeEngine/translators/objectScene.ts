import {fitPositions,seededRandom,MAX_SCENE_NODES,type NodeScene,type Vec3} from '../nodeScene';
import {cross,normalize,thinEvenly} from '../sampling';

type Triangle=[number,number,number,number,number,number,number,number,number];
export type Mesh={parts:{name:string;triangles:Triangle[]}[]};
export const MAX_MESH_TRIANGLES=2_000_000;

/** Reads a Wavefront OBJ's faces and its named groups. Malformed faces are skipped and counted. */
export function parseObj(text:string):{mesh:Mesh;skipped:number}{
 const vertices:number[][]=[],parts=new Map<string,Triangle[]>();
 let current='Object',skipped=0,total=0;
 for(const line of text.split(/\r?\n/)){
  if(line.startsWith('v ')){const values=line.slice(2).trim().split(/\s+/).map(Number);if(values.length>=3&&values.slice(0,3).every(Number.isFinite))vertices.push(values.slice(0,3));}
  else if(/^[og] /.test(line))current=line.slice(2).trim()||current;
  else if(line.startsWith('f ')){
   const refs=line.slice(2).trim().split(/\s+/).map(token=>{const index=Number(token.split('/')[0]);return index<0?vertices.length+index:index-1;});
   if(refs.length<3||refs.some(index=>!vertices[index])){skipped+=1;continue;}
   for(let fan=1;fan+1<refs.length&&total<MAX_MESH_TRIANGLES;fan+=1){
    const triangle=[...vertices[refs[0]],...vertices[refs[fan]],...vertices[refs[fan+1]]] as Triangle;
    if(!parts.has(current))parts.set(current,[]);
    parts.get(current)!.push(triangle);total+=1;
   }
  }
 }
 return {mesh:{parts:[...parts].map(([name,triangles])=>({name,triangles}))},skipped};
}

/** Reads a binary or text STL. */
export function parseStl(buffer:ArrayBuffer):Mesh{
 const view=new DataView(buffer);
 const count=buffer.byteLength>=84?view.getUint32(80,true):0;
 const triangles:Triangle[]=[];
 if(buffer.byteLength===84+count*50){
  for(let index=0;index<Math.min(count,MAX_MESH_TRIANGLES);index+=1){
   const start=84+index*50+12,triangle=new Array(9) as unknown as Triangle;
   for(let value=0;value<9;value+=1)triangle[value]=view.getFloat32(start+value*4,true);
   if(triangle.every(Number.isFinite))triangles.push(triangle);
  }
 }else{
  const text=new TextDecoder().decode(buffer),found=[...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].map(match=>[Number(match[1]),Number(match[2]),Number(match[3])]);
  for(let index=0;index+2<found.length&&triangles.length<MAX_MESH_TRIANGLES;index+=3){const triangle=[...found[index],...found[index+1],...found[index+2]] as Triangle;if(triangle.every(Number.isFinite))triangles.push(triangle);}
 }
 return {parts:triangles.length?[{name:'Object',triangles}]:[]};
}

const area=(t:Triangle)=>{
 const ax=t[3]-t[0],ay=t[4]-t[1],az=t[5]-t[2],bx=t[6]-t[0],by=t[7]-t[1],bz=t[8]-t[2];
 return Math.hypot(ay*bz-az*by,az*bx-ax*bz,ax*by-ay*bx)/2;
};

const key=(x:number,y:number,z:number)=>`${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`;
const faceNormal=(t:Triangle):Vec3=>normalize(cross([t[3]-t[0],t[4]-t[1],t[5]-t[2]],[t[6]-t[0],t[7]-t[1],t[8]-t[2]]));
/** Edges where the surface turns sharply or ends. Dots placed along them are what make a form read crisply. */
function featureEdges(triangles:readonly Triangle[]){
 const seen=new Map<string,{a:Vec3;b:Vec3;normal:Vec3;shared:boolean;sharp:boolean}>();
 for(const t of triangles){
  const normal=faceNormal(t),corners:Vec3[]=[[t[0],t[1],t[2]],[t[3],t[4],t[5]],[t[6],t[7],t[8]]];
  for(let side=0;side<3;side+=1){
   const a=corners[side],b=corners[(side+1)%3],ka=key(...a),kb=key(...b),id=ka<kb?`${ka}|${kb}`:`${kb}|${ka}`,other=seen.get(id);
   if(!other)seen.set(id,{a,b,normal,shared:false,sharp:false});
   else{other.shared=true;if(other.normal[0]*normal[0]+other.normal[1]*normal[1]+other.normal[2]*normal[2]<.82)other.sharp=true;}
  }
 }
 return [...seen.values()].filter(edge=>edge.sharp||!edge.shared);
}

/** The object's translator: dots spread evenly over the real surface, with extra along its sharp edges, so
 * a part's share of the dots follows its share of the area. Nothing is added where the model has no surface. */
export function meshScene(mesh:Mesh,name:string,count=60000):NodeScene|null{
 const parts=mesh.parts.filter(part=>part.triangles.length);
 if(!parts.length)return null;
 const random=seededRandom(20261101),raw:number[]=[],facing:number[]=[],owner:number[]=[];
 const areas=parts.map(part=>part.triangles.map(area)),totals=areas.map(list=>list.reduce((sum,value)=>sum+value,0)),whole=totals.reduce((sum,value)=>sum+value,0);
 if(!(whole>0))return null;
 const budget=Math.min(count,MAX_SCENE_NODES);
 parts.forEach((part,partIndex)=>{
  const quota=Math.max(1,Math.round(budget*totals[partIndex]/whole)),edges=part.triangles.length<=300000?featureEdges(part.triangles):[],edgeQuota=edges.length?Math.round(quota*.1):0,surfaceQuota=quota-edgeQuota;
  const running=new Float64Array(part.triangles.length);
  let sum=0;areas[partIndex].forEach((value,index)=>{sum+=value;running[index]=sum;});
  const candidates=surfaceQuota>=24?surfaceQuota*3:surfaceQuota,localP=new Float32Array(candidates*3),localN=new Float32Array(candidates*3);
  for(let index=0;index<candidates;index+=1){
   const pick=random()*sum;let low=0,high=running.length-1;
   while(low<high){const middle=(low+high)>>1;if(running[middle]<pick)low=middle+1;else high=middle;}
   const t=part.triangles[low],normal=faceNormal(t);let u=random(),v=random();if(u+v>1){u=1-u;v=1-v;}
   localP[index*3]=t[0]+u*(t[3]-t[0])+v*(t[6]-t[0]);localP[index*3+1]=t[1]+u*(t[4]-t[1])+v*(t[7]-t[1]);localP[index*3+2]=t[2]+u*(t[5]-t[2])+v*(t[8]-t[2]);localN.set(normal,index*3);
  }
  for(const index of thinEvenly(localP,surfaceQuota,totals[partIndex])){raw.push(localP[index*3],localP[index*3+1],localP[index*3+2]);facing.push(localN[index*3],localN[index*3+1],localN[index*3+2]);owner.push(partIndex);}
  if(edgeQuota){
   const lengths=edges.map(edge=>Math.hypot(edge.a[0]-edge.b[0],edge.a[1]-edge.b[1],edge.a[2]-edge.b[2])),span=lengths.reduce((total,value)=>total+value,0)||1;
   edges.forEach((edge,at)=>{
    const dots=Math.max(0,Math.round(edgeQuota*lengths[at]/span));
    for(let dot=0;dot<dots;dot+=1){const t=(dot+.5)/dots;raw.push(edge.a[0]+(edge.b[0]-edge.a[0])*t,edge.a[1]+(edge.b[1]-edge.a[1])*t,edge.a[2]+(edge.b[2]-edge.a[2])*t);facing.push(edge.normal[0],edge.normal[1],edge.normal[2]);owner.push(partIndex);}
   });
  }
 });
 const total=owner.length;
 const built=fitPositions(Float32Array.from(raw),2.6),normals=Float32Array.from(facing);
 const sums=parts.map(()=>[0,0,0,0]);
 owner.forEach((who,index)=>{const sum=sums[who];sum[0]+=built[index*3];sum[1]+=built[index*3+1];sum[2]+=built[index*3+2];sum[3]+=1;});
 const centres=sums.map(sum=>[sum[0]/Math.max(1,sum[3]),sum[1]/Math.max(1,sum[3]),sum[2]/Math.max(1,sum[3])]);
 const apart=new Float32Array(built.length);
 owner.forEach((who,index)=>{for(let axis=0;axis<3;axis+=1)apart[index*3+axis]=built[index*3+axis]+centres[who][axis]*.75;});
 const heights=new Float32Array(built);
 owner.forEach((_,index)=>{heights[index*3+2]=0;});
 const palette=['#7fd4bd','#7fb6e8','#c6b1e6','#e89a7c','#d8c48f','#9fc7d8','#b7d78b','#e0a8c0'];
 const formations:NodeScene['formations']=[{id:'object',label:'The object',description:'Dots spread evenly over the real surface, with more along sharp edges. Drag to turn, scroll to zoom.',positions:built,normals,axes:[{label:`${total.toLocaleString()} surface samples`}]}];
 if(parts.length>1)formations.push({id:'apart',label:'Pulled apart',description:'Each named part moved away from the centre, to show what it\'s made of.',positions:apart,normals,axes:[{label:`${parts.length} parts`}]});
 formations.push({id:'flat',label:'Seen flat',description:'Every dot pressed onto one plane, which leaves the silhouette.',positions:heights,axes:[{label:'Silhouette'}]});
 const groups=parts.length<=16?parts.map((part,index)=>({id:`part-${index}`,label:part.name,color:palette[index%palette.length]})):[{id:'part-0',label:'Object',color:palette[0]}];
 return {version:1,title:`${name}: ${total.toLocaleString()} surface nodes`,space:'object',source:name,nodes:[],solid:true,formations,groups,
  cloud:{part:Uint32Array.from(owner),parts:parts.map((part,index)=>({id:`part-${index}`,label:part.name,tone:0,group:groups.length>1||parts.length===1?`part-${index}`:'part-0',ref:{kind:'observation',id:`${name}:${part.name}`},details:[['Part',part.name],['Share of surface',`${(totals[index]/whole*100).toFixed(1)}%`],['Triangles',part.triangles.length.toLocaleString()]]}))},
  legend:'One dot per surface sample.',basis:{kind:'source',note:`Sampled from the geometry in ${name}. Hidden or missing surfaces aren't invented.`}};
}
