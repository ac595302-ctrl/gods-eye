import type {NodeScene,SceneNode} from '../nodeScene';
import {CLOTH_INPUTS_V1} from '../clothSceneInputs';

export const GRAVITY=9.81;
export type ClothOptions={side?:number;size?:number;frames?:number;seconds?:number;gravity?:number;damping?:number;constrained?:boolean;collide?:boolean};
/** A square of cloth dropped on a sphere, by position-based dynamics in SI units at full gravity. Free fall,
 * stretch and contact are tested on this solver. There's no self-collision or measured material. */
export function clothSimulation({side=CLOTH_INPUTS_V1.side,size=CLOTH_INPUTS_V1.width,frames=CLOTH_INPUTS_V1.frames,seconds=CLOTH_INPUTS_V1.seconds,gravity=GRAVITY,damping=.9992,constrained=true,collide=true}:ClothOptions={}){
 const {center:sphere,radius:sphereRadius,collisionGap}=CLOTH_INPUTS_V1.sphere;
 const count=side*side,spacing=size/(side-1),now=new Float32Array(count*3),before=new Float32Array(count*3),diagonal=spacing*Math.SQRT2;
 for(let row=0;row<side;row+=1)for(let column=0;column<side;column+=1){
  const at=(row*side+column)*3;now[at]=(column/(side-1)-.5)*size;now[at+1]=CLOTH_INPUTS_V1.initialY;now[at+2]=(row/(side-1)-.5)*size;
 }
 before.set(now);
 const links:number[]=[],shear:number[]=[];
 for(let row=0;row<side;row+=1)for(let column=0;column<side;column+=1){
  const index=row*side+column;
  if(column<side-1)links.push(index,index+1);
  if(row<side-1)links.push(index,index+side);
  if(row<side-1&&column<side-1)shear.push(index,index+side+1,index+1,index+side);
 }
 const shots:Float32Array[]=[new Float32Array(now)],subSteps=24,passes=5,dt=seconds/(frames*subSteps),drop=gravity*dt*dt;
 const solve=(pairs:number[],rest:number,stiffness:number)=>{
  for(let link=0;link<pairs.length;link+=2){
   const a=pairs[link]*3,b=pairs[link+1]*3,dx=now[b]-now[a],dy=now[b+1]-now[a+1],dz=now[b+2]-now[a+2],length=Math.hypot(dx,dy,dz)||1e-9,fix=.5*stiffness*(length-rest)/length;
   now[a]+=dx*fix;now[a+1]+=dy*fix;now[a+2]+=dz*fix;now[b]-=dx*fix;now[b+1]-=dy*fix;now[b+2]-=dz*fix;
  }
 };
 // Starting from rest needs half a step of gravity in the previous position, or every fall runs slightly long.
 for(let at=1;at<count*3;at+=3)before[at]-=drop/2;
 for(let frame=1;frame<frames;frame+=1){
  for(let step=0;step<subSteps;step+=1){
   for(let at=0;at<count*3;at+=1){const value=now[at],velocity=(value-before[at])*damping;before[at]=value;now[at]=value+velocity-(at%3===1?drop:0);}
   if(constrained||collide)for(let pass=0;pass<passes;pass+=1){
    if(constrained){solve(links,spacing,1);solve(shear,diagonal,.4);}
    if(collide)for(let at=0;at<count*3;at+=3){
     const dx=now[at]-sphere[0],dy=now[at+1]-sphere[1],dz=now[at+2]-sphere[2],distance=Math.hypot(dx,dy,dz)||1e-9;
     if(distance<sphereRadius+collisionGap){const push=(sphereRadius+collisionGap)/distance;now[at]=sphere[0]+dx*push;now[at+1]=sphere[1]+dy*push;now[at+2]=sphere[2]+dz*push;}
    }
   }
   // Strain limiting: only overstretched links are corrected again, which is what stiff fabric does and costs little.
   if(constrained)for(let pass=0;pass<4;pass+=1)for(let link=0;link<links.length;link+=2){
    const a=links[link]*3,b=links[link+1]*3,dx=now[b]-now[a],dy=now[b+1]-now[a+1],dz=now[b+2]-now[a+2],length=Math.hypot(dx,dy,dz);
    if(length>spacing*1.018){const fix=.5*(length-spacing*1.015)/length;now[a]+=dx*fix;now[a+1]+=dy*fix;now[a+2]+=dz*fix;now[b]-=dx*fix;now[b+1]-=dy*fix;now[b+2]-=dz*fix;}
   }
  }
  shots.push(new Float32Array(now));
 }
 return {side,count,spacing,links:new Uint32Array(links),shots,sphereRadius,sphere,seconds,frames,dt:seconds/frames};
}

export function clothScene():NodeScene{
 const run=clothSimulation(),{side,count,shots,links}=run;
 const contactBand=.02;
 const nodes:SceneNode[]=Array.from({length:count},(_,index)=>{
  const row=Math.floor(index/side),column=index%side,boundary=row===0||row===side-1||column===0||column===side-1;
  return {id:`cloth-${index}`,label:`Point ${row+1}, ${column+1}`,tone:0,group:boundary?'cloth-b':'cloth-a',
   ref:{kind:'calculation',id:`cloth:${index}`},details:[['Row',String(row+1)],['Column',String(column+1)],['Mesh position',boundary?'Perimeter':'Interior'],['Rest spacing',`${(100*run.spacing).toFixed(2)} cm`]]};
 });
 return {version:1,title:`Cloth over a sphere: ${count.toLocaleString()} nodes`,space:'object',source:'Calculated here by a simple solver',nodes,links,
  groups:[{id:'cloth-a',label:'Cloth interior',color:'#7fd4bd'},{id:'cloth-b',label:'Cloth perimeter',color:'#b6d8f3'}],
  legend:`The light border marks the cloth’s perimeter. Each frame is ${run.dt.toFixed(2)} s of simulated time apart. The wireframe is the collision sphere, not extra cloth nodes.`,
  basis:{kind:'calculation',note:'Computed at Earth gravity using position-based dynamics. The example has no measured fabric properties or self-collision.'},
  formations:shots.map((positions,frame)=>{
   let near=0;
   const [sx,sy,sz]=run.sphere;
   for(let at=0;at<positions.length;at+=3){
    if(Math.abs(Math.hypot(positions[at]-sx,positions[at+1]-sy,positions[at+2]-sz)-run.sphereRadius)<=contactBand)near++;
   }
   return {id:`step-${frame}`,label:`Step ${frame+1}`,description:`${(frame*run.dt).toFixed(2)} s · ${near.toLocaleString('en-US')} of ${count.toLocaleString('en-US')} points within 2 cm of the sphere`,positions,
    axes:[{label:'Simulated height (m)'}],links};
  })};
}
