/** Crease shading (ambient occlusion) for builds of any size, off the main thread. Up to 300,000 nodes every node is
 * baked (as before, now in a worker). Above that, occlusion is worked out on an evenly spread subset of each part's nodes
 * (the builder's dart-throwing order makes any prefix of a part even; see partLod.ts) and every other node takes the
 * value of its nearest subset node in the same part. A sparser subset measures creases over a wider radius, so large
 * builds get softer, broader crease shading; before, they got none (the bake costs ~20 s per million nodes). */
export const OCCLUSION_SAMPLES=300000;

/** Which drawn nodes in [from, to) to bake: the first fraction of every level-of-detail slot (aLod: slot, rank), and all
 * nodes of small parts (slot 0) when they fit, so the subset is spread evenly over every part. */
export function occlusionSubset(lod:ArrayLike<number>,from:number,to:number,target=OCCLUSION_SAMPLES):Int32Array{
 const total=to-from;if(total<=target)return Int32Array.from({length:total},(_,k)=>from+k);
 let small=0;for(let node=from;node<to;node++)if(lod[node*2]<.5)small++;
 const fraction=Math.max(0,(target-Math.min(small,target/2))/Math.max(1,total-small)),smallStep=Math.max(1,Math.ceil(small/(target/2)));
 const chosen:number[]=[];let seen=0;
 for(let node=from;node<to;node++){
  if(lod[node*2]<.5){if(seen++%smallStep===0)chosen.push(node);}
  else if(lod[node*2+1]<fraction)chosen.push(node);
 }
 return Int32Array.from(chosen);
}

/** Gives every node in [from, to) the occlusion of its nearest subset node in the same part, a slice at a time. */
export class OcclusionSpread{
 private grid=new Map<number,number[]>();private next:number;private readonly cell:number;
 constructor(private positions:ArrayLike<number>,private from:number,private to:number,private partOf:(node:number)=>number,private subset:Int32Array,private values:Float32Array,spacing:number,private out:Float32Array){
  this.cell=Math.max(spacing*2,1e-9);this.next=from;
  subset.forEach((node,k)=>{const key=this.key(positions[node*3],positions[node*3+1],positions[node*3+2]);let list=this.grid.get(key);if(!list)this.grid.set(key,list=[]);list.push(k);out[node]=values[k];});
 }
 /** The renderer's buffers were replaced by larger ones (same nodes, same values so far): read and write those. */
 retarget(positions:ArrayLike<number>,out:Float32Array){this.positions=positions;this.out=out;}
 private key(x:number,y:number,z:number){return this.hash(Math.floor(x/this.cell),Math.floor(y/this.cell),Math.floor(z/this.cell));}
 private hash(x:number,y:number,z:number){return ((x*73856093)^(y*19349663)^(z*83492791))|0;}
 /** Returns true when every node has its value. */
 step(budgetMs:number){
  const until=performance.now()+budgetMs,p=this.positions;
  for(;this.next<this.to;this.next++){
   if((this.next&2047)===0&&performance.now()>until)return false;
   const node=this.next,x=p[node*3],y=p[node*3+1],z=p[node*3+2],part=this.partOf(node),cx=Math.floor(x/this.cell),cy=Math.floor(y/this.cell),cz=Math.floor(z/this.cell);
   let best=-1,bestD=Infinity;
   for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++){
    const list=this.grid.get(this.hash(cx+dx,cy+dy,cz+dz));if(!list)continue;
    for(const k of list){const other=this.subset[k];if(this.partOf(other)!==part)continue;const d=(p[other*3]-x)**2+(p[other*3+1]-y)**2+(p[other*3+2]-z)**2;if(d<bestD){bestD=d;best=k;}}
   }
   this.out[node]=best>=0?this.values[best]:1;
  }
  return true;
 }
}
