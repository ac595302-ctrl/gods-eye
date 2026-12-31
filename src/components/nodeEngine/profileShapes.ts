import type {NodeSceneSpec} from '../../shared/nodeSceneSpec';

/** CAD-style shapes shared by the node sampler, interior culling and the CAD export, so the three always
 * agree: revolve (a 2D outline turned around the part's Y axis), extrude (a 2D outline pushed along Y) and
 * fillets (rounded edges on boxes and cylinders). All in the part's own frame, centred, Y up. */
type Part=NodeSceneSpec['parts'][number];
export type Outline=ReadonlyArray<readonly [number,number]>;
/** Zod infers loose tuples; outlines are validated pairs. */
export const outlineOf=(part:Part)=>part.outline as unknown as Outline;
type Emit=(x:number,y:number,z:number,nx:number,ny:number,nz:number)=>void;

/** Shoelace area of a closed outline (the last point joins the first). Positive when counter-clockwise. */
export function signedArea(outline:Outline){
 let area=0;for(let i=0;i<outline.length;i++){const [x1,y1]=outline[i],[x2,y2]=outline[(i+1)%outline.length];area+=x1*y2-x2*y1;}
 return area/2;
}
/** Even-odd rule. */
export function insideOutline(outline:Outline,x:number,y:number){
 let inside=false;
 for(let i=0,j=outline.length-1;i<outline.length;j=i++){const [xi,yi]=outline[i],[xj,yj]=outline[j];
  if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi||1e-30)+xi)inside=!inside;}
 return inside;
}
export function distanceToOutline(outline:Outline,x:number,y:number){
 let best=Infinity;
 for(let i=0;i<outline.length;i++){const [ax,ay]=outline[i],[bx,by]=outline[(i+1)%outline.length],dx=bx-ax,dy=by-ay,length=dx*dx+dy*dy;
  const t=length?Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/length)):0;best=Math.min(best,Math.hypot(x-ax-dx*t,y-ay-dy*t));}
 return best;
}

/** The fillet radius a part can actually take: never more than half its thinnest side. */
export function filletRadius(part:Part){
 const fillet=part.fillet||0;if(fillet<=0)return 0;
 const [sx,sy,sz]=part.size as number[];
 if(part.shape==='box')return Math.min(fillet,sx/2,sy/2,sz/2);
 if(part.shape==='cylinder')return Math.min(fillet,Math.max(sx,sz)/2,sy/2);
 return 0;
}
/** A cylinder with rounded rims, as a revolve outline (radius, height) in a circular frame of radius R;
 * the caller scales X and Z by sx/2R and sz/2R for an elliptical cylinder. */
export function roundedCylinderOutline(part:Part,steps=8):{outline:Array<[number,number]>;radius:number}{
 const [sx,sy,sz]=part.size as number[],radius=Math.max(sx,sz)/2,r=filletRadius(part),h=sy/2,outline:Array<[number,number]>=[[0,-h]];
 for(let k=0;k<=steps;k++){const a=-Math.PI/2+k/steps*Math.PI/2;outline.push([radius-r+r*Math.cos(a),-h+r+r*Math.sin(a)]);}
 for(let k=0;k<=steps;k++){const a=k/steps*Math.PI/2;outline.push([radius-r+r*Math.cos(a),h-r+r*Math.sin(a)]);}
 outline.push([0,h]);
 return {outline,radius};
}

/** Samples a revolve outline's surface by area, with outward normals. */
export function sampleRevolve(outline:Outline,candidates:number,random:()=>number,emit:Emit,scaleX=1,scaleZ=1){
 const sign=signedArea(outline)>=0?1:-1,areas:number[]=[];let total=0;
 for(let i=0;i<outline.length;i++){const [r1,y1]=outline[i],[r2,y2]=outline[(i+1)%outline.length];total+=Math.PI*(Math.abs(r1)+Math.abs(r2))*Math.hypot(r2-r1,y2-y1);areas.push(total);}
 if(total<=0)return;
 for(let index=0;index<candidates;index++){
  const pick=random()*total;let low=0,high=areas.length-1;while(low<high){const middle=(low+high)>>1;if(areas[middle]<pick)low=middle+1;else high=middle;}
  const [r1,y1]=outline[low],[r2,y2]=outline[(low+1)%outline.length],u=random();
  // Area grows with radius along a slanted segment: invert that so the dots stay even.
  const t=Math.abs(r2-r1)>1e-9?(Math.sqrt(r1*r1+u*(r2*r2-r1*r1))-r1)/(r2-r1):u;
  const r=r1+(r2-r1)*t,y=y1+(y2-y1)*t,length=Math.hypot(r2-r1,y2-y1)||1,nr=sign*(y2-y1)/length,ny=-sign*(r2-r1)/length,angle=random()*Math.PI*2,c=Math.cos(angle),s=Math.sin(angle);
  const nx=nr*c/scaleX,nz=nr*s/scaleZ,n=Math.hypot(nx,ny,nz)||1;
  emit(r*c*scaleX,y,r*s*scaleZ,nx/n,ny/n,nz/n);
 }
}

/** Samples an extruded outline (in X/Z) of the given height along Y: side walls and both caps. */
export function sampleExtrude(outline:Outline,height:number,candidates:number,random:()=>number,emit:Emit){
 const sign=signedArea(outline)>=0?1:-1,area=Math.abs(signedArea(outline)),edges:number[]=[];let perimeter=0;
 for(let i=0;i<outline.length;i++){const [x1,z1]=outline[i],[x2,z2]=outline[(i+1)%outline.length];perimeter+=Math.hypot(x2-x1,z2-z1);edges.push(perimeter);}
 const side=perimeter*height,total=side+2*area;if(total<=0)return;
 let low=[Infinity,Infinity],high=[-Infinity,-Infinity];for(const [x,z] of outline){low=[Math.min(low[0],x),Math.min(low[1],z)];high=[Math.max(high[0],x),Math.max(high[1],z)];}
 for(let index=0;index<candidates;index++){
  if(random()*total<side){
   const pick=random()*perimeter;let edge=0;while(edge<edges.length-1&&edges[edge]<pick)edge++;
   const [x1,z1]=outline[edge],[x2,z2]=outline[(edge+1)%outline.length],t=random(),length=Math.hypot(x2-x1,z2-z1)||1;
   // In the X/Z plane seen from +Y, counter-clockwise in (x,z) puts the outside on the right of each edge's direction.
   emit(x1+(x2-x1)*t,(random()-.5)*height,z1+(z2-z1)*t,sign*(z2-z1)/length,0,-sign*(x2-x1)/length);
  }else{
   let x=0,z=0;for(let attempt=0;attempt<64;attempt++){x=low[0]+random()*(high[0]-low[0]);z=low[1]+random()*(high[1]-low[1]);if(insideOutline(outline,x,z))break;}
   const up=random()<.5?-1:1;emit(x,up*height/2,z,0,up,0);
  }
 }
}
/** Dots evenly spaced along an extrusion's two outline edges, so lettering and brackets keep crisp corners. */
export function extrudeEdgePoints(outline:Outline,height:number,count:number){
 const position:number[]=[],normal:number[]=[],sign=signedArea(outline)>=0?1:-1;let perimeter=0;
 for(let i=0;i<outline.length;i++){const [x1,z1]=outline[i],[x2,z2]=outline[(i+1)%outline.length];perimeter+=Math.hypot(x2-x1,z2-z1);}
 const area=perimeter*height+2*Math.abs(signedArea(outline)),spacing=Math.sqrt(Math.max(area,1e-12)/Math.max(count,1)),budget=Math.floor(count*.15);
 if(count<48||budget<24)return {position,normal};
 const step=Math.max(spacing,2*perimeter/budget);
 for(const up of [-1,1])for(let i=0;i<outline.length;i++){
  const [x1,z1]=outline[i],[x2,z2]=outline[(i+1)%outline.length],length=Math.hypot(x2-x1,z2-z1),n=Math.max(1,Math.floor(length/step)),nx=sign*(z2-z1)/(length||1),nz=-sign*(x2-x1)/(length||1),norm=Math.hypot(nx,1,nz);
  for(let k=0;k<n;k++){const t=(k+.5)/n;position.push(x1+(x2-x1)*t,up*height/2,z1+(z2-z1)*t);normal.push(nx/norm,up/norm,nz/norm);}
 }
 return {position,normal};
}

/** A box with rounded edges and corners (the inner box grown by a sphere of radius r), sampled by area. */
export function sampleRoundedBox(size:readonly number[],r:number,candidates:number,random:()=>number,emit:Emit){
 const [sx,sy,sz]=size,a=sx/2-r,b=sy/2-r,c=sz/2-r,A=2*a,B=2*b,C=2*c;
 const faces=[B*C,B*C,A*C,A*C,A*B,A*B],edges=[A,A,A,A,B,B,B,B,C,C,C,C].map(length=>length*Math.PI*r/2),corners=4*Math.PI*r*r;
 const total=faces.reduce((s,v)=>s+v,0)+edges.reduce((s,v)=>s+v,0)+corners;if(total<=0)return;
 for(let index=0;index<candidates;index++){
  let pick=random()*total;
  // Faces: a flat face pushed out by r.
  let chosen=-1;for(let f=0;f<6;f++){if(pick<faces[f]){chosen=f;break;}pick-=faces[f];}
  if(chosen>=0){const u=random()*2-1,v=random()*2-1,side=chosen%2?1:-1;
   if(chosen<2)emit(side*(a+r),u*b,v*c,side,0,0);else if(chosen<4)emit(u*a,side*(b+r),v*c,0,side,0);else emit(u*a,v*b,side*(c+r),0,0,side);continue;}
  let edge=-1;for(let e=0;e<12;e++){if(pick<edges[e]){edge=e;break;}pick-=edges[e];}
  if(edge>=0){const angle=random()*Math.PI/2,ca=Math.cos(angle),sa=Math.sin(angle),s1=edge%2?1:-1,s2=(edge>>1)%2?1:-1,t=random()*2-1;
   // Quarter cylinders along X, Y, then Z edges.
   if(edge<4)emit(t*a,s1*(b+r*ca),s2*(c+r*sa),0,s1*ca,s2*sa);
   else if(edge<8)emit(s1*(a+r*ca),t*b,s2*(c+r*sa),s1*ca,0,s2*sa);
   else emit(s1*(a+r*ca),s2*(b+r*sa),t*c,s1*ca,s2*sa,0);
   continue;}
  // Corners: an eighth of a sphere at each.
  const z=random()*2-1,ring=Math.sqrt(1-z*z),angle=random()*Math.PI*2,nx=ring*Math.cos(angle),ny=z,nz=ring*Math.sin(angle);
  emit(Math.sign(nx||1)*a+r*nx,Math.sign(ny||1)*b+r*ny,Math.sign(nz||1)*c+r*nz,nx,ny,nz);
 }
}
/** Signed distance to a rounded box (negative inside). */
export function roundedBoxDistance(size:readonly number[],r:number,x:number,y:number,z:number){
 const qx=Math.abs(x)-(size[0]/2-r),qy=Math.abs(y)-(size[1]/2-r),qz=Math.abs(z)-(size[2]/2-r);
 return Math.hypot(Math.max(qx,0),Math.max(qy,0),Math.max(qz,0))+Math.min(Math.max(qx,qy,qz),0)-r;
}

/** Strictly inside a revolve, extrude or filleted part, at least `margin` from its surface (part frame). */
export function insideProfileSolid(part:Part,x:number,y:number,z:number,margin:number){
 if(part.shape==='revolve'&&part.outline){const r=Math.hypot(x,z),outline=outlineOf(part);return insideOutline(outline,r,y)&&distanceToOutline(outline,r,y)>margin;}
 if(part.shape==='extrude'&&part.outline){const h=(part.size as number[])[1]/2;const outline=outlineOf(part);return Math.abs(y)<h-margin&&insideOutline(outline,x,z)&&distanceToOutline(outline,x,z)>margin;}
 if(part.shape==='box')return roundedBoxDistance(part.size as number[],filletRadius(part),x,y,z)<-margin;
 if(part.shape==='cylinder'){const {outline,radius}=roundedCylinderOutline(part),[sx,,sz]=part.size as number[],px=x*2*radius/Math.max(sx,1e-9),pz=z*2*radius/Math.max(sz,1e-9),r=Math.hypot(px,pz);
  return insideOutline(outline,r,y)&&distanceToOutline(outline,r,y)>margin;}
 return false;
}
