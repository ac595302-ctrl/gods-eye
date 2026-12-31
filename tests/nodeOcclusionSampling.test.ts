import assert from 'node:assert/strict';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {OcclusionSpread,occlusionSubset} from '../src/components/nodeEngine/occlusionSampling';
import {occlusionJob} from '../src/components/nodeEngine/surfaceOcclusion';
import {PartLod} from '../src/features/neural-map/ui/partLod';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// Crease shading on a subset, spread to every node, matches baking every node: a cup handle meeting a body and a
// block sitting in a corner make real creases.
const spec=nodeSceneSpecSchema.parse({version:1,title:'Creases',summary:'x',space:'object',basis:{kind:'illustration',note:'x'},groups:[{id:'g',label:'G'}],points:[],links:[],
 arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'u'}],layout:'as-built'}],
 parts:[{id:'floor',label:'Floor',group:'g',shape:'box',size:[6,.4,6],at:[0,-.2,0],count:60000,details:[]},
  {id:'wall',label:'Wall',group:'g',shape:'box',size:[6,4,.4],at:[0,2,-3],count:50000,details:[]},
  {id:'block',label:'Block',group:'g',shape:'box',size:[1.5,1.5,1.5],at:[0,.75,-2.05],count:40000,details:[]},
  {id:'ball',label:'Ball',group:'g',shape:'sphere',size:[2,2,2],at:[2,1,1],count:40000,details:[]}]});
const scene=buildSceneFromSpec(spec),f=scene.formations[0],part=scene.cloud!.part,hidden=f.hidden;
const keep=[...Array(part.length).keys()].filter(i=>!hidden?.[i]),n=keep.length;
const positions=new Float32Array(n*3),normals=new Float32Array(n*3),parts=new Uint32Array(n);
keep.forEach((i,k)=>{for(let a=0;a<3;a++){positions[k*3+a]=f.positions[i*3+a];normals[k*3+a]=f.normals![i*3+a];}parts[k]=part[i];});
const spacing=Math.sqrt(4*6*6/n)*1.2;
const full=occlusionJob(positions,normals,0,n,spacing,.55,parts);full.step(Infinity);
const lod=new PartLod(),lodData=new Float32Array(n*2);lod.assign(positions,k=>parts[k],0,n,lodData);
const compare=(target:number)=>{
 const subset=occlusionSubset(lodData,0,n,target);
 assert.ok(subset.length>target*.75&&subset.length<=target*1.05,`subset size ${subset.length} for ${target}`);
 const sub=(source:Float32Array,width:number)=>{const out=new Float32Array(subset.length*width);subset.forEach((node,k)=>{for(let a=0;a<width;a++)out[k*width+a]=source[node*width+a];});return out;};
 const sampleSpacing=spacing/Math.sqrt(subset.length/n);
 const sampled=occlusionJob(sub(positions,3),sub(normals,3),0,subset.length,sampleSpacing,.55,Uint32Array.from(subset,node=>parts[node]));sampled.step(Infinity);
 const spread=new Float32Array(n),job=new OcclusionSpread(positions,0,n,node=>parts[node],subset,sampled.result,sampleSpacing,spread);
 while(!job.step(50)){}
 let error=0,dark=0,darkSpread=0;for(let k=0;k<n;k++){error+=Math.abs(spread[k]-full.result[k]);if(full.result[k]<.85){dark++;if(spread[k]<.9)darkSpread++;}}
 return {error:error/n,dark,darkSpread};
};
// Half the nodes: nearly the same shading.
const half=compare(Math.floor(n/2));assert.ok(half.error<.05,`half subset differs by ${half.error.toFixed(4)}`);
// A tenth: broader, softer shading, but every crease is still dark.
const tenth=compare(Math.floor(n/10));assert.ok(tenth.dark>500&&tenth.darkSpread>tenth.dark*.9,`creases stay dark (${tenth.darkSpread}/${tenth.dark})`);
assert.equal(occlusionSubset(lodData,0,1000,300000).length,1000,'small builds bake every node');
console.log('nodeOcclusionSampling ok',half.error.toFixed(4),tenth.error.toFixed(4));
