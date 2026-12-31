import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type {NodeScene} from '../../../components/nodeEngine/nodeScene';

/** A line in a solid construct (a drawn stroke, or a path part), in drawn units: its points in order, its colour and its
 * tube radius. */
export type StrokeCurve={part:number;nodes:number[];points:THREE.Vector3[];closed:boolean;radius:number;color:THREE.Color};

/** Strokes are thin real structure (wire frames, brows, cables). Drawn as 1-pixel lines with a lit ball at each vertex they
 * read as beads on a hairline (owner capture NM-03, 25 Nov 2026: "dotted" glasses and brows). In a solid construct each
 * stroke is drawn instead as a smooth tube through its vertices (centripetal Catmull-Rom, so it never overshoots), lit like
 * the surface dots, with a radius a little larger than the vertex balls so the balls sit inside it and only cap its ends.
 * The vertices stay the stroke's nodes for picking, counting and the inspector. */
export function strokeCurves(data:NodeScene,positions:ArrayLike<number>,count:number,scale:number,radiusOf:(node:number)=>number,colorOf:(node:number)=>THREE.Color):StrokeCurve[]{
 const cloud=data.cloud;if(!cloud)return [];
 const byPart=new Map<number,number[]>();
 for(let index=0;index<count;index++){const part=cloud.part[index];if(!cloud.parts[part]?.stroke)continue;let list=byPart.get(part);if(!list){list=[];byPart.set(part,list);}list.push(index);}
 const curves:StrokeCurve[]=[];let chainWork=0;
 for(const [part,nodes] of byPart){
  // A path part's dots are spread along its route in level-of-detail order, not in route order: chain them first.
  const sampled=Boolean(cloud.parts[part].stroke!.sampled);
  // Chaining costs (dots chained)^2; past a fixed budget per scene the remaining paths keep their dots (no stall on load).
  const work=sampled?Math.min(nodes.length,MAX_CHAINED)**2:0;
  if(sampled&&chainWork+work>CHAIN_BUDGET)continue;
  chainWork+=work;
  const ordered=sampled?chainAlongLine(nodes,positions):nodes;
  if(!ordered)continue;
  // Repeated vertices would divide by zero in the centripetal spline: keep a vertex only where the line has moved.
  const points:THREE.Vector3[]=[];
  for(const node of ordered){const point=new THREE.Vector3(positions[node*3]*scale,positions[node*3+1]*scale,positions[node*3+2]*scale);if(!points.length||point.distanceToSquared(points[points.length-1])>1e-12)points.push(point);}
  const closed=Boolean(cloud.parts[part].stroke!.closed)&&points.length>2;
  if(closed&&points[0].distanceToSquared(points[points.length-1])<=1e-12)points.pop();
  const radius=radiusOf(nodes[0]);
  if(points.length<2||!(radius>0)||points.some(point=>!Number.isFinite(point.x+point.y+point.z)))continue;
  curves.push({part,nodes,points,closed,radius,color:colorOf(nodes[0])});
 }
 return curves;
}

/** At most this many of a path's dots are chained into its tube's centre line. The dots come in level-of-detail order,
 * so any prefix is spread evenly over the whole route. */
export const MAX_CHAINED=600;
/** Chaining work allowed per scene, in (dots chained)^2: about 16 full-length (600-dot) paths, roughly 100 ms on the
 * owner's Mac (6.2 ms per 600-dot chain, measured 25 Nov 2026); short paths cost little (a 14-dot hanger is 196). */
export const CHAIN_BUDGET=6_000_000;
/** Orders dots spread evenly along one line (a path part's samples) by growing a chain from both ends, always taking the
 * nearest remaining dot. Returns null when a link would jump more than four median steps (the dots do not trace one
 * clear line, for example a route that crosses itself): the part then keeps its dots and gets no tube. */
export function chainAlongLine(nodes:readonly number[],positions:ArrayLike<number>):number[]|null{
 const pick=nodes.slice(0,MAX_CHAINED),count=pick.length;if(count<3)return count===2?[...pick]:null;
 const at=(k:number,axis:number)=>positions[pick[k]*3+axis],gap=(a:number,b:number)=>Math.hypot(at(a,0)-at(b,0),at(a,1)-at(b,1),at(a,2)-at(b,2));
 const used=new Uint8Array(count),chain=[0];used[0]=1;let head=0,tail=0;const links:number[]=[];
 for(let step=1;step<count;step++){
  let best=-1,bestGap=Infinity,atHead=true;
  for(let k=0;k<count;k++){if(used[k])continue;const toHead=gap(head,k),toTail=gap(tail,k);
   if(toHead<bestGap){bestGap=toHead;best=k;atHead=true;}if(toTail<bestGap){bestGap=toTail;best=k;atHead=false;}}
  used[best]=1;links.push(bestGap);
  if(atHead){chain.unshift(best);head=best;}else{chain.push(best);tail=best;}
 }
 const sorted=[...links].sort((a,b)=>a-b),median=sorted[Math.floor(sorted.length/2)]||0;
 if(!(median>0)||sorted[sorted.length-1]>4*median)return null;
 return chain.map(k=>pick[k]);
}

/** How many steps a tube takes along its curve: enough that a turn reads round, bounded per stroke and in total. */
export function tubeSegments(curve:Pick<StrokeCurve,'points'|'closed'>){return Math.max(8,Math.min(480,(curve.points.length-(curve.closed?0:1))*6));}

/** The centre line each tube follows, as line-segment pairs: the hairline drawn with it when the tube is thinner than a
 * pixel follows the same curve, so it never pokes outside the tube on a bend. */
export function tubeCentreSegments(curve:StrokeCurve):number[]{
 const spline=new THREE.CatmullRomCurve3(curve.points,curve.closed,'centripetal'),steps=tubeSegments(curve),out:number[]=[];
 let previous=spline.getPoint(0);
 for(let step=1;step<=steps;step++){const next=spline.getPoint(step/steps);out.push(previous.x,previous.y,previous.z,next.x,next.y,next.z);previous=next;}
 return out;
}

const TUBE_VERTEX=`attribute vec3 color;varying vec3 vTint;varying vec3 vNormal;
void main(){vTint=color;vNormal=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
// Same key, fill, rim and highlight as the surface dots (NODE_POINT_FRAGMENT, surface branch), so a tube shades like the parts it meets.
const TUBE_FRAGMENT=`varying vec3 vTint;varying vec3 vNormal;
void main(){vec3 n=normalize(vNormal);if(!gl_FrontFacing)n=-n;
vec3 key=normalize(vec3(-.45,.72,.62));vec3 fill=normalize(vec3(.7,-.15,.5));vec3 h=normalize(key+vec3(0.,0.,1.));
float diffuse=max(dot(n,key),0.);float soft=max(dot(n,fill),0.);float rim=pow(1.-max(n.z,0.),2.6);float spec=pow(max(dot(n,h),0.),64.);
vec3 color=vTint*(.42+.72*diffuse+.24*soft)+mix(vTint,vec3(1.),.5)*rim*.2+vec3(1.)*spec*.28;
gl_FragColor=linearToOutputTexel(vec4(color,1.));}`;

/** One mesh for every stroke tube of a chunk (one draw call), or null when there is none. Radial detail is modest because
 * a stroke is thin on screen; the curve gets the detail. */
export function strokeTubeMesh(curves:readonly StrokeCurve[]):THREE.Mesh|null{
 if(!curves.length)return null;
 const parts=curves.map(curve=>{
  const geometry=new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curve.points,curve.closed,'centripetal'),tubeSegments(curve),curve.radius,8,curve.closed);
  geometry.deleteAttribute('uv');
  const colors=new Float32Array(geometry.getAttribute('position').count*3);
  for(let index=0;index<colors.length;index+=3){colors[index]=curve.color.r;colors[index+1]=curve.color.g;colors[index+2]=curve.color.b;}
  geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
  return geometry;
 });
 const merged=parts.length===1?parts[0]:mergeGeometries(parts,false);
 if(parts.length>1)parts.forEach(part=>part.dispose());
 if(!merged)return null;
 const mesh=new THREE.Mesh(merged,new THREE.ShaderMaterial({vertexShader:TUBE_VERTEX,fragmentShader:TUBE_FRAGMENT,side:THREE.DoubleSide}));
 mesh.userData.strokeTubes=true;
 return mesh;
}
