import type {Vec3} from './nodeScene';

/** Keeps candidates that sit at least a spacing apart, so dots spread evenly instead of clumping at random.
 * Candidates arrive in random order, which makes this dart throwing, tightened until enough are kept. */
export function thinEvenly(positions:ArrayLike<number>,target:number,estimatedArea?:number):Int32Array{
 const total=Math.floor(positions.length/3);
 if(target>=total)return Int32Array.from({length:total},(_,index)=>index);
 let radius=Math.sqrt((estimatedArea??occupiedArea(positions,total))/Math.max(1,target))*.8;
 const bits=Math.min(21,Math.max(10,Math.ceil(Math.log2(total*2)))),mask=(1<<bits)-1;
 const heads=new Int32Array(1<<bits),next=new Int32Array(total);
 const key=(x:number,y:number,z:number)=>((x*73856093)^(y*19349663)^(z*83492791))&mask;
 let best=new Int32Array(0),enough:Int32Array|null=null;
 // Each pass covers the whole surface. Stopping as soon as enough were kept would leave holes where it hadn't reached.
 for(let attempt=0;attempt<3;attempt+=1){
  heads.fill(-1);
  const cell=Math.max(radius,1e-9),limit=radius*radius,chosen:number[]=[];
  for(let index=0;index<total;index+=1){
   const x=positions[index*3],y=positions[index*3+1],z=positions[index*3+2],cx=Math.floor(x/cell),cy=Math.floor(y/cell),cz=Math.floor(z/cell);
   let clear=true;
   for(let dx=-1;dx<=1&&clear;dx+=1)for(let dy=-1;dy<=1&&clear;dy+=1)for(let dz=-1;dz<=1&&clear;dz+=1){
    for(let other=heads[key(cx+dx,cy+dy,cz+dz)];other>=0;other=next[other]){
     const ax=positions[other*3]-x,ay=positions[other*3+1]-y,az=positions[other*3+2]-z;
     if(ax*ax+ay*ay+az*az<limit){clear=false;break;}
    }
   }
   if(clear){const slot=key(cx,cy,cz);next[index]=heads[slot];heads[slot]=index;chosen.push(index);}
  }
  best=Int32Array.from(chosen);
  if(chosen.length>=target)enough=best;
  if(chosen.length>=target&&chosen.length<=target*1.08)break;
  radius*=Math.pow(chosen.length/target,chosen.length>target?.5:.75)*(chosen.length<target?.97:1);
 }
 // A pass that reached the count keeps its spacing, so it's preferred over topping up a sparser one.
 if(enough)best=enough;
 if(best.length<target){const used=new Uint8Array(total),out=new Int32Array(target);out.set(best);best.forEach(index=>{used[index]=1;});let at=best.length;for(let index=0;index<total&&at<target;index+=1)if(!used[index])out[at++]=index;return out;}
 // A few too many: drop an even selection across the kept order, so no patch loses more than another.
 if(best.length===target)return best;
 const out=new Int32Array(target);for(let index=0;index<target;index+=1)out[index]=best[Math.floor(index*best.length/target)];
 return out;
}

/** An order of 0..count-1 in which every prefix is spread evenly over the whole range (golden-ratio keys: the
 * first m entries are the m indices with the smallest fractional parts of index × φ, whose gaps take at most three
 * sizes). The renderer's level of detail draws a prefix of each part, so points that are made in order along a line
 * (edge dots, rims, cables, springs) take this order; otherwise a prefix would be only the start of the line. */
export function spreadOrder(count:number):Int32Array{
 const keys=new Float64Array(count);for(let index=0;index<count;index++){const value=index*0.6180339887498949;keys[index]=value-Math.floor(value);}
 return Int32Array.from({length:count},(_,index)=>index).sort((a,b)=>keys[a]-keys[b]||a-b);
}

function occupiedArea(positions:ArrayLike<number>,count:number){
 let low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
 for(let index=0;index<count;index+=1)for(let axis=0;axis<3;axis+=1){const value=positions[index*3+axis];low[axis]=Math.min(low[axis],value);high[axis]=Math.max(high[axis],value);}
 const span=Math.max(high[0]-low[0],high[1]-low[1],high[2]-low[2],1e-9),cell=span/Math.max(8,Math.min(160,Math.sqrt(count)/1.5)),seen=new Set<number>();
 for(let index=0;index<count;index+=1)seen.add(Math.floor((positions[index*3]-low[0])/cell)*1048576+Math.floor((positions[index*3+1]-low[1])/cell)*1024+Math.floor((positions[index*3+2]-low[2])/cell));
 return seen.size*cell*cell;
}

/** Roughly how far apart dots sit on a surface, in the scene's units, so dots can be sized to close the gaps. */
export function surfaceSpacing(positions:Float32Array,count:number){
 return Math.sqrt(occupiedArea(positions,count)/Math.max(1,count));
}

/** Per-dot "detail" weights, 0 to 1: how small each part is next to the whole build. A fingernail on a
 * finger, or an emblem on its backing, lies almost exactly on a larger surface; without a tie-break their
 * dots interleave at random (speckles). The shader moves detail dots a little toward the camera, like a
 * polygon offset, so the small part wins where the two coincide. Parts above a quarter of the build get 0. */
export function partDetailWeight(positions:Float32Array,count:number,partOf:ArrayLike<number>){
 const weights=new Float32Array(count),boxes=new Map<number,number[]>(),all=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
 for(let index=0;index<count;index+=1){let box=boxes.get(partOf[index]);if(!box){box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];boxes.set(partOf[index],box);}
  for(let axis=0;axis<3;axis+=1){const value=positions[index*3+axis];box[axis]=Math.min(box[axis],value);box[axis+3]=Math.max(box[axis+3],value);all[axis]=Math.min(all[axis],value);all[axis+3]=Math.max(all[axis+3],value);}}
 const diagonal=(box:number[])=>Math.hypot(box[3]-box[0],box[4]-box[1],box[5]-box[2]),whole=Math.max(1e-9,diagonal(all)),weight=new Map<number,number>();
 boxes.forEach((box,part)=>weight.set(part,Math.max(0,Math.min(1,1-diagonal(box)/whole/.25))));
 for(let index=0;index<count;index+=1)weights[index]=weight.get(partOf[index])||0;
 return weights;
}
/** Per-dot size factors so each part's dots are sized from that part's own spacing: a sparse hull
 * part closes up and a dense small part stops overlapping. Parts under 20 dots keep the overall size;
 * factors stay within 0.55 to 2.2 of it so a stray part cannot balloon. */
export function partSpacingScale(positions:Float32Array,count:number,partOf:ArrayLike<number>){
 const factors=new Float32Array(count).fill(1),overall=Math.max(1e-9,surfaceSpacing(positions,count)),members=new Map<number,number[]>();
 for(let index=0;index<count;index+=1){const part=partOf[index];let list=members.get(part);if(!list){list=[];members.set(part,list);}list.push(index);}
 for(const list of members.values()){
  if(list.length<20)continue;
  const local=new Float32Array(list.length*3);list.forEach((node,at)=>{local[at*3]=positions[node*3];local[at*3+1]=positions[node*3+1];local[at*3+2]=positions[node*3+2];});
  const measured=surfaceSpacing(local,list.length)/overall,scale=Number.isFinite(measured)&&measured>0?measured:1;
  for(const node of list)factors[node]=scale;
 }
 return factors;
}

export const cross=(a:Vec3,b:Vec3):Vec3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const normalize=(a:Vec3):Vec3=>{const length=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/length,a[1]/length,a[2]/length];};
