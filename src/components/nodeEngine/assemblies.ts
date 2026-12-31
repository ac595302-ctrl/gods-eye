/** Assemblies: a group of parts, points and strokes that is placed as one, like a person (head, ears, hair, neck,
 * clothes) or an object made of several parts. Everything in an assembly is written in the assembly's own coordinates,
 * lofts and paths included, and the assembly's at, rotate and scale place the whole group in the scene.
 *
 * Owner, 25 Nov 2026: a real Build of two people put both bodies, both hair caps and both pairs of ears at the same
 * spot, because the model moved each person with `at` and lofts and paths ignore `at`. An assembly moves every kind of
 * part the same way, so a person is built once, in one frame, and placed once. */

export type Vec3=[number,number,number];
export type AssemblySpec={id:string;label:string;at:ArrayLike<unknown>;rotate?:ArrayLike<unknown>;scale?:number};
export type AssemblyTransform={id:string;at:Vec3;rotate:Vec3;scale:number;axes:[Vec3,Vec3,Vec3]};

/** The same turn the part builder uses: about X, then Y, then Z, in degrees. */
export function turn([x,y,z]:readonly number[],rotation?:readonly number[]):Vec3{
 if(!rotation||!rotation.some(Boolean))return [x,y,z];
 const [ax,ay,az]=rotation.map(value=>value*Math.PI/180);
 let y1=y*Math.cos(ax)-z*Math.sin(ax),z1=y*Math.sin(ax)+z*Math.cos(ax),x1=x*Math.cos(ay)+z1*Math.sin(ay);
 z1=-x*Math.sin(ay)+z1*Math.cos(ay);
 const x2=x1*Math.cos(az)-y1*Math.sin(az);y1=x1*Math.sin(az)+y1*Math.cos(az);x1=x2;
 return [x1,y1,z1];
}
/** The inverse of turn(). */
export function unturn([x,y,z]:readonly number[],rotation?:readonly number[]):Vec3{
 if(!rotation||!rotation.some(Boolean))return [x,y,z];
 const [ax,ay,az]=rotation.map(value=>value*Math.PI/180);
 const x1=x*Math.cos(az)+y*Math.sin(az),y1=-x*Math.sin(az)+y*Math.cos(az);
 const x0=x1*Math.cos(ay)-z*Math.sin(ay),z1=x1*Math.sin(ay)+z*Math.cos(ay);
 return [x0,y1*Math.cos(ax)+z1*Math.sin(ax),-y1*Math.sin(ax)+z1*Math.cos(ax)];
}

export function assemblyTransform(assembly:AssemblySpec):AssemblyTransform{
 const rotate=[0,1,2].map(axis=>Number(assembly.rotate?.[axis]??0)) as Vec3;
 return {id:assembly.id,at:[0,1,2].map(axis=>Number(assembly.at[axis])||0) as Vec3,rotate,scale:assembly.scale&&assembly.scale>0?assembly.scale:1,
  axes:[turn([1,0,0],rotate),turn([0,1,0],rotate),turn([0,0,1],rotate)]};
}
/** A map from assembly id to its transform, for a spec that may have none. */
export function assemblyTransforms(assemblies:readonly AssemblySpec[]|undefined){
 return new Map((assemblies||[]).map(assembly=>[assembly.id,assemblyTransform(assembly)]));
}
/** Assembly coordinates to scene coordinates. */
export const toScene=(transform:AssemblyTransform,point:readonly number[]):Vec3=>{
 const p=turn([point[0]*transform.scale,point[1]*transform.scale,point[2]*transform.scale],transform.rotate);
 return [p[0]+transform.at[0],p[1]+transform.at[1],p[2]+transform.at[2]];
};
/** Scene coordinates back to assembly coordinates. */
export const toAssembly=(transform:AssemblyTransform,point:readonly number[]):Vec3=>{
 const p=unturn([point[0]-transform.at[0],point[1]-transform.at[1],point[2]-transform.at[2]],transform.rotate);
 return [p[0]/transform.scale,p[1]/transform.scale,p[2]/transform.scale];
};

/** Moves sampled surface nodes (positions, normals and their shape operators, xx yy zz xy xz yz) from assembly
 * coordinates into the scene, in place. A turn rotates the shape operator; a scale divides curvature by it. */
export function placeInAssembly(transform:AssemblyTransform,position:number[],normal:number[],shape:number[]){
 const [ex,ey,ez]=transform.axes,inverse=1/transform.scale;
 for(let index=0;index<position.length;index+=3){
  const p=toScene(transform,[position[index],position[index+1],position[index+2]]),n=turn([normal[index],normal[index+1],normal[index+2]],transform.rotate);
  position[index]=p[0];position[index+1]=p[1];position[index+2]=p[2];normal[index]=n[0];normal[index+1]=n[1];normal[index+2]=n[2];
 }
 for(let at=0;at+5<shape.length;at+=6){
  const [xx,yy,zz,xy,xz,yz]=[shape[at],shape[at+1],shape[at+2],shape[at+3],shape[at+4],shape[at+5]];
  if(!(xx||yy||zz||xy||xz||yz))continue;
  // S' = R S Rᵀ, R's columns being the turned axes.
  const S=[[xx,xy,xz],[xy,yy,yz],[xz,yz,zz]],R=[[ex[0],ey[0],ez[0]],[ex[1],ey[1],ez[1]],[ex[2],ey[2],ez[2]]];
  const RS=R.map(row=>[0,1,2].map(j=>row[0]*S[0][j]+row[1]*S[1][j]+row[2]*S[2][j]));
  const out=RS.map(row=>[0,1,2].map(j=>(row[0]*R[j][0]+row[1]*R[j][1]+row[2]*R[j][2])*inverse));
  shape[at]=out[0][0];shape[at+1]=out[1][1];shape[at+2]=out[2][2];shape[at+3]=out[0][1];shape[at+4]=out[0][2];shape[at+5]=out[1][2];
 }
}
