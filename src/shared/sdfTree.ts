/** Signed-distance shapes: the JSON expression tree a model writes for an `sdf` part. It is data, never code. The
 * engine evaluates it with its own closures (sdfSurface.ts), samples its surface as the part's nodes and keeps the
 * shape operator (curvature) of every node, like every other part. This file only describes and checks the tree,
 * so the scene schema can refuse a bad tree with readable problems before anything is built.
 *
 * Every node may carry a frame: `at` (offset), `rotate` (degrees, X then Y then Z, like a part) and `scale`
 * (uniform). The frame places that node, and its children, in its parent's coordinates. */

export type SdfVec3=[number,number,number];
export type SdfAxis='x'|'y'|'z';
type Frame={at?:SdfVec3;rotate?:SdfVec3;scale?:number};
export type SdfPrimitive=Frame&(
 |{op:'sphere';r:number}
 |{op:'box';size:SdfVec3;round?:number}
 |{op:'cylinder';r:number;h:number;round?:number}
 |{op:'capsule';r:number;h:number}
 |{op:'torus';R:number;r:number}
 |{op:'cone';r:number;h:number;r2?:number}
 |{op:'ellipsoid';size:SdfVec3}
 |{op:'tube';path:SdfVec3[];r:number;ribs?:{depth:number;pitch:number}}
 // Clay: many spheres [x, y, z, r] or axis-aligned ellipsoids [x, y, z, rx, ry, rz], smooth-blended by one radius.
 |{op:'blobs';blobs:SdfBlob[];blend?:number}
);
export type SdfBlob=[number,number,number,number]|[number,number,number,number,number,number];
export type SdfOperator=Frame&(
 |{op:'union'|'subtract'|'intersect';of:SdfNode[];blend?:number;chamfer?:number}
 |{op:'round';r:number;of:SdfNode[]}
 |{op:'shell';t:number;of:SdfNode[]}
 |{op:'repeat';count:SdfVec3;step:SdfVec3;of:SdfNode[]}
 |{op:'polar';count:number;axis?:SdfAxis;of:SdfNode[]}
 |{op:'mirror';axis:string;of:SdfNode[]}
 |{op:'twist';rate:number;of:SdfNode[]}
 |{op:'bend';rate:number;of:SdfNode[]}
 |{op:'ribs';depth:number;pitch:number;axis?:SdfAxis;of:SdfNode[]}
 |{op:'noise';amount:number;scale:number;seed?:number;of:SdfNode[]}
 // Sculpt brushes as data, applied coarse to fine (largest radius first) to one child shape.
 |{op:'sculpt';strokes:SdfStroke[];of:SdfNode[]}
);
export const SDF_BRUSHES=['grab','draw','inflate','smooth','crease','flatten'] as const;
/** One sculpt stroke: a point `at`, or a line from `at` to `to`, with radius r. grab moves the material near it by
 * strength along dir; draw (a rounded bump) and inflate (a broad, flat-topped swell) raise the surface by strength,
 * negative values push it in; crease cuts a sharp groove of depth strength (negative: a sharp ridge); smooth relaxes
 * the clay underneath (0 to 1); flatten pulls the surface onto the plane through `at` facing dir (0 to 1). */
export type SdfStroke={brush:typeof SDF_BRUSHES[number];at:SdfVec3;to?:SdfVec3;r:number;strength:number;dir?:SdfVec3};
export type SdfNode=SdfPrimitive|SdfOperator;

export const SDF_PRIMITIVES=['sphere','box','cylinder','capsule','torus','cone','ellipsoid','tube','blobs'] as const;
export const SDF_OPERATORS=['union','subtract','intersect','round','shell','repeat','polar','mirror','twist','bend','ribs','noise','sculpt'] as const;
/** Bounds on one tree: its size, nesting, and how many primitive evaluations one distance query may cost
 * (a linear repeat looks at two neighbouring copies per repeated axis, a polar repeat at two sectors). */
export const MAX_SDF_NODES=240,MAX_SDF_DEPTH=16,MAX_SDF_COST=480,MAX_SDF_REPEAT=64,MAX_SDF_POLAR=128,MAX_SDF_TUBE_POINTS=64;
/** Clay: blobs per node, and how elongated one ellipsoid blob may be (its longest radius over its shortest). */
export const MAX_SDF_BLOBS=2048,MAX_BLOB_ASPECT=4;
/** Strokes per sculpt node. A stroke moves the surface by at most half its radius, so the field stays well behaved. */
export const MAX_SDF_STROKES=128;
const STROKE_FIELDS=['brush','at','to','r','strength','dir'];
const LIMIT=100000;

const FIELDS:Record<string,readonly string[]>={
 sphere:['r'],box:['size','round'],cylinder:['r','h','round'],capsule:['r','h'],torus:['R','r'],cone:['r','h','r2'],ellipsoid:['size'],tube:['path','r','ribs'],blobs:['blobs','blend'],
 union:['of','blend','chamfer'],subtract:['of','blend','chamfer'],intersect:['of','blend','chamfer'],round:['r','of'],shell:['t','of'],repeat:['count','step','of'],
 polar:['count','axis','of'],mirror:['axis','of'],twist:['rate','of'],bend:['rate','of'],ribs:['depth','pitch','axis','of'],noise:['amount','scale','seed','of'],sculpt:['strokes','of'],
};
const FRAME_FIELDS=['op','at','rotate','scale'];

export type SdfBox={low:SdfVec3;high:SdfVec3};
export type SdfCheck={ok:boolean;problems:string[];nodes:number;depth:number;cost:number;bounds?:SdfBox};

/** The rotation of a part or node frame (X, then Y, then Z, degrees) as a 3×3 matrix, rows first. */
export function sdfRotation(rotate?:readonly number[]):number[]{
 const [ax,ay,az]=(rotate||[0,0,0]).map(value=>value*Math.PI/180),cx=Math.cos(ax),sx=Math.sin(ax),cy=Math.cos(ay),sy=Math.sin(ay),cz=Math.cos(az),sz=Math.sin(az);
 // R = Rz·Ry·Rx (the builder turns about X first).
 return [cz*cy,cz*sy*sx-sz*cx,cz*sy*cx+sz*sx, sz*cy,sz*sy*sx+cz*cx,sz*sy*cx-cz*sx, -sy,cy*sx,cy*cx];
}

const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=LIMIT;
const positive=(value:unknown):value is number=>finite(value)&&value>0;
const vec=(value:unknown):value is SdfVec3=>Array.isArray(value)&&value.length===3&&value.every(finite);

function boxOfCorners(corners:number[][]):SdfBox{
 const low:SdfVec3=[Infinity,Infinity,Infinity],high:SdfVec3=[-Infinity,-Infinity,-Infinity];
 for(const c of corners)for(let k=0;k<3;k++){low[k]=Math.min(low[k],c[k]);high[k]=Math.max(high[k],c[k]);}
 return {low,high};
}
const corners=({low,high}:SdfBox)=>[0,1,2,3,4,5,6,7].map(i=>[i&1?high[0]:low[0],i&2?high[1]:low[1],i&4?high[2]:low[2]]);
const grow=({low,high}:SdfBox,by:number):SdfBox=>({low:[low[0]-by,low[1]-by,low[2]-by],high:[high[0]+by,high[1]+by,high[2]+by]});
const empty=(box:SdfBox)=>box.low.some((value,k)=>!(value<=box.high[k]));
/** A box in a node's own coordinates, placed by its frame into its parent's coordinates. */
function placeBox(box:SdfBox,node:Frame):SdfBox{
 if(empty(box))return box;
 const s=node.scale??1,R=sdfRotation(node.rotate),at=node.at||[0,0,0];
 return boxOfCorners(corners(box).map(([x,y,z])=>[0,1,2].map(r=>(R[r*3]*x+R[r*3+1]*y+R[r*3+2]*z)*s+at[r])));
}

/** Checks a tree (any JSON) against the language and its bounds. Problems name the node's path, so a model can
 * correct exactly that node: `sdf.of[1].of[0] (cylinder): r must be a positive number`. */
export function checkSdfTree(value:unknown):SdfCheck{
 const problems:string[]=[];let nodes=0,deepest=0;
 const say=(path:string,op:string,message:string)=>{if(problems.length<24)problems.push(`${path}${op?` (${op})`:''}: ${message}`);};
 // Returns the node's bounds in its parent's coordinates and its cost in primitive evaluations.
 const visit=(node:unknown,path:string,depth:number):{box:SdfBox;cost:number}|null=>{
  nodes++;deepest=Math.max(deepest,depth);
  if(nodes>MAX_SDF_NODES){if(nodes===MAX_SDF_NODES+1)say(path,'',`a shape is limited to ${MAX_SDF_NODES} nodes`);return null;}
  if(depth>MAX_SDF_DEPTH){say(path,'',`shapes nest at most ${MAX_SDF_DEPTH} deep`);return null;}
  if(!node||typeof node!=='object'||Array.isArray(node)){say(path,'','each node must be an object with an op');return null;}
  const item=node as Record<string,unknown>,op=typeof item.op==='string'?item.op:'';
  if(!(op in FIELDS)){say(path,'',`op must be one of ${[...SDF_PRIMITIVES,...SDF_OPERATORS].join(', ')}`);return null;}
  for(const key of Object.keys(item))if(!FRAME_FIELDS.includes(key)&&!FIELDS[op].includes(key))say(path,op,`unknown field "${key}" (fields: ${FIELDS[op].join(', ')})`);
  if(item.at!==undefined&&!vec(item.at))say(path,op,'at must be three numbers');
  if(item.rotate!==undefined&&!vec(item.rotate))say(path,op,'rotate must be three angles in degrees');
  if(item.scale!==undefined&&!positive(item.scale))say(path,op,'scale must be a positive number');
  const need=(key:string,test:(value:unknown)=>boolean,what:string)=>{if(!test(item[key])){say(path,op,`${key} must be ${what}`);return false;}return true;};
  const optional=(key:string,test:(value:unknown)=>boolean,what:string)=>item[key]===undefined||need(key,test,what);
  const frame=item as Frame;
  const done=(box:SdfBox,cost:number)=>({box:placeBox(box,frame),cost});
  const centred=(x:number,y:number,z:number):SdfBox=>({low:[-x,-y,-z],high:[x,y,z]});
  if((SDF_PRIMITIVES as readonly string[]).includes(op)){
   switch(op){
    case 'sphere':return need('r',positive,'a positive number')?done(centred(item.r as number,item.r as number,item.r as number),1):null;
    case 'box':{const ok=need('size',value=>vec(value)&&value.every(v=>v>0),'three positive numbers');const size=item.size as SdfVec3;
     if(!optional('round',value=>finite(value)&&value>=0,'zero or a positive number'))return null;
     if(ok&&item.round!==undefined&&(item.round as number)*2>Math.min(...size))say(path,op,'round must be at most half the smallest side');
     return ok?done(centred(size[0]/2,size[1]/2,size[2]/2),1):null;}
    case 'cylinder':{const ok=need('r',positive,'a positive number')&&need('h',positive,'a positive number');
     if(!optional('round',value=>finite(value)&&value>=0,'zero or a positive number'))return null;
     if(ok&&item.round!==undefined&&(item.round as number)>Math.min(item.r as number,(item.h as number)/2))say(path,op,'round must be at most the radius and half the height');
     return ok?done(centred(item.r as number,(item.h as number)/2,item.r as number),1):null;}
    case 'capsule':{const ok=need('r',positive,'a positive number')&&need('h',positive,'a positive number (the whole length, caps included)');
     return ok?done(centred(item.r as number,Math.max(item.h as number,2*(item.r as number))/2,item.r as number),1):null;}
    case 'torus':{const ok=need('R',positive,'a positive number (ring radius)')&&need('r',positive,'a positive number (tube radius)');
     return ok?done(centred((item.R as number)+(item.r as number),item.r as number,(item.R as number)+(item.r as number)),1):null;}
    case 'cone':{const ok=need('r',positive,'a positive number (base radius)')&&need('h',positive,'a positive number');
     if(!optional('r2',value=>finite(value)&&value>=0,'zero or a positive number (top radius)'))return null;
     const wide=Math.max(item.r as number,(item.r2 as number|undefined)??0);
     return ok?done(centred(wide,(item.h as number)/2,wide),1):null;}
    case 'ellipsoid':return need('size',value=>vec(value)&&value.every(v=>v>0),'three positive numbers')?done(centred(...((item.size as number[]).map(v=>v/2) as SdfVec3)),1):null;
    case 'tube':{
     const ok=need('path',value=>Array.isArray(value)&&value.length>=2&&value.length<=MAX_SDF_TUBE_POINTS&&value.every(vec),`2 to ${MAX_SDF_TUBE_POINTS} points`)&&need('r',positive,'a positive number');
     if(item.ribs!==undefined){const ribs=item.ribs as Record<string,unknown>;
      if(!ribs||typeof ribs!=='object'||!positive(ribs.pitch)||!positive(ribs.depth)||Object.keys(ribs).some(key=>key!=='depth'&&key!=='pitch'))say(path,op,'ribs must be {depth, pitch} with positive numbers');
      else if((ribs.depth as number)>(ribs.pitch as number)||(ribs.depth as number)>(item.r as number))say(path,op,'ribs depth must be at most the pitch and the tube radius');}
     if(!ok)return null;
     const points=item.path as SdfVec3[],box=boxOfCorners(points),r=(item.r as number)+(((item.ribs as {depth?:number})?.depth)??0);
     return done(grow(box,r),points.length-1);}
    case 'blobs':{
     const list=item.blobs;
     if(!Array.isArray(list)||!list.length||list.length>MAX_SDF_BLOBS){say(path,op,`blobs must list 1 to ${MAX_SDF_BLOBS} blobs, each [x, y, z, r] or [x, y, z, rx, ry, rz]`);return null;}
     if(!optional('blend',value=>finite(value)&&value>=0,'zero or a positive number (smooth blend radius)'))return null;
     const bad=list.findIndex(blob=>!Array.isArray(blob)||(blob.length!==4&&blob.length!==6)||!blob.every(finite)||blob.slice(3).some(radius=>!(radius>0)));
     if(bad>=0){say(path,op,`blobs[${bad}] must be [x, y, z, r] or [x, y, z, rx, ry, rz] with positive radii`);return null;}
     const stretched=list.findIndex(blob=>blob.length===6&&Math.max(blob[3],blob[4],blob[5])>MAX_BLOB_ASPECT*Math.min(blob[3],blob[4],blob[5]));
     if(stretched>=0){say(path,op,`blobs[${stretched}] is more than ${MAX_BLOB_ASPECT} times longer than wide; use more blobs`);return null;}
     const grid=blobGrid(item as Extract<SdfPrimitive,{op:'blobs'}>);
     return done(grid.bounds,grid.cost);}
   }
  }
  // Operators.
  const children=item.of;
  if(!Array.isArray(children)||!children.length){say(path,op,'of must list its child shapes');return null;}
  const single=!['union','subtract','intersect'].includes(op);
  if(single&&children.length!==1){say(path,op,'of must hold exactly one child shape');return null;}
  if(!single&&children.length>48){say(path,op,'of holds at most 48 shapes; nest another union');return null;}
  const results=children.map((child,index)=>visit(child,`${path}.of[${index}]`,depth+1));
  if(results.some(result=>!result))return null;
  const parts=results as {box:SdfBox;cost:number}[],cost=parts.reduce((sum,part)=>sum+part.cost,0),inner=parts[0].box;
  switch(op){
   case 'union':case 'subtract':case 'intersect':{
    if(!optional('blend',value=>finite(value)&&value>=0,'zero or a positive number (smooth blend radius)'))return null;
    if(!optional('chamfer',value=>finite(value)&&value>=0,'zero or a positive number (bevel size)'))return null;
    if((item.blend as number)>0&&(item.chamfer as number)>0)say(path,op,'use blend or chamfer, not both');
    const extra=Math.max((item.blend as number|undefined)??0,(item.chamfer as number|undefined)??0);
    if(op==='union')return done(grow(boxOfCorners(parts.flatMap(part=>empty(part.box)?[]:corners(part.box))),extra/4),cost);
    if(op==='subtract')return done(inner,cost);
    const low=[0,1,2].map(k=>Math.max(...parts.map(part=>part.box.low[k]))) as SdfVec3,high=[0,1,2].map(k=>Math.min(...parts.map(part=>part.box.high[k]))) as SdfVec3;
    if(low.some((value,k)=>value>high[k]))say(path,op,'its shapes do not overlap, so nothing is left');
    return done({low,high},cost);}
   case 'round':return need('r',positive,'a positive number')?done(grow(inner,item.r as number),cost):null;
   case 'shell':return need('t',positive,'a positive number (wall thickness)')?done(inner,cost):null;
   case 'repeat':{
    const ok=need('count',value=>vec(value)&&value.every(v=>Number.isInteger(v)&&v>=1&&v<=MAX_SDF_REPEAT),`three whole numbers from 1 to ${MAX_SDF_REPEAT}`)&&need('step',value=>vec(value)&&value.every(v=>v>=0),'three spacings (zero or positive)');
    if(!ok)return null;const count=item.count as SdfVec3,step=item.step as SdfVec3;
    if(count.some((n,k)=>n>1&&step[k]<=0))say(path,op,'a repeated axis needs a positive step');
    const half=count.map((n,k)=>(n-1)*step[k]/2);
    return done({low:[0,1,2].map(k=>inner.low[k]-half[k]) as SdfVec3,high:[0,1,2].map(k=>inner.high[k]+half[k]) as SdfVec3},cost*2**count.filter(n=>n>1).length);}
   case 'polar':{
    const ok=need('count',value=>Number.isInteger(value)&&(value as number)>=2&&(value as number)<=MAX_SDF_POLAR,`a whole number from 2 to ${MAX_SDF_POLAR}`)&&optional('axis',value=>value==='x'||value==='y'||value==='z','x, y or z');
    if(!ok)return null;const axis='xyz'.indexOf((item.axis as string|undefined)??'y'),others=[0,1,2].filter(k=>k!==axis);
    const radius=Math.max(...corners(inner).map(c=>Math.hypot(c[others[0]],c[others[1]])));
    const low=[0,0,0] as SdfVec3,high=[0,0,0] as SdfVec3;low[axis]=inner.low[axis];high[axis]=inner.high[axis];for(const k of others){low[k]=-radius;high[k]=radius;}
    return done({low,high},cost*2);}
   case 'mirror':{
    if(!need('axis',value=>typeof value==='string'&&/^(x|y|z|xy|xz|yz|xyz)$/.test(value),'x, y, z, xy, xz, yz or xyz'))return null;
    const flips=[...(item.axis as string)].map(letter=>'xyz'.indexOf(letter));
    const low=[...inner.low] as SdfVec3,high=[...inner.high] as SdfVec3;for(const k of flips){const reach=Math.max(Math.abs(inner.low[k]),Math.abs(inner.high[k]));low[k]=-reach;high[k]=reach;}
    return done({low,high},cost);}
   case 'twist':case 'bend':{
    if(!need('rate',value=>finite(value)&&value!==0,'a non-zero turn in degrees per unit'))return null;
    const reach=Math.max(...corners(inner).map(c=>Math.hypot(c[0],c[1],c[2])));
    const along=op==='twist'?Math.max(Math.abs(inner.low[1]),Math.abs(inner.high[1])):Math.max(Math.abs(inner.low[0]),Math.abs(inner.high[0]));
    if(Math.abs(item.rate as number)*along>720)say(path,op,'turns more than two full turns across its shape; lower the rate');
    if(op==='twist'){const r=Math.max(...corners(inner).map(c=>Math.hypot(c[0],c[2])));return done({low:[-r,inner.low[1],-r],high:[r,inner.high[1],r]},cost);}
    return done(centred(reach,reach,Math.max(Math.abs(inner.low[2]),Math.abs(inner.high[2]))),cost);}
   case 'ribs':{
    const ok=need('depth',positive,'a positive number')&&need('pitch',positive,'a positive number')&&optional('axis',value=>value==='x'||value==='y'||value==='z','x, y or z');
    if(!ok)return null;if((item.depth as number)>(item.pitch as number))say(path,op,'depth must be at most the pitch');
    return done(grow(inner,item.depth as number),cost);}
   case 'noise':{
    const ok=need('amount',positive,'a positive number')&&need('scale',positive,'a positive number (feature size)')&&optional('seed',value=>Number.isInteger(value),'a whole number');
    if(!ok)return null;if((item.amount as number)>(item.scale as number))say(path,op,'amount must be at most the scale');
    return done(grow(inner,item.amount as number),cost);}
   case 'sculpt':{
    const strokes=item.strokes;
    if(!Array.isArray(strokes)||!strokes.length||strokes.length>MAX_SDF_STROKES){say(path,op,`strokes must list 1 to ${MAX_SDF_STROKES} strokes {brush, at, r, strength, dir?, to?}`);return null;}
    let valid=true;
    strokes.forEach((stroke,index)=>{const problem=strokeProblem(stroke);if(problem){valid=false;say(`${path}.strokes[${index}]`,typeof (stroke as {brush?:unknown})?.brush==='string'?String((stroke as {brush:string}).brush):'',problem);}});
    if(!valid)return null;
    const plan=sculptPlan(strokes as SdfStroke[],cost);
    return done(sculptBounds(inner,plan),plan.cost);}
  }
  return null;
 };
 const result=visit(value,'sdf',1);
 const cost=result?.cost??0;
 if(result&&cost>MAX_SDF_COST)say('sdf','',`costs ${cost} primitive evaluations per point; the limit is ${MAX_SDF_COST} (fewer repeated or polar copies of complex children)`);
 if(result&&!problems.length&&empty(result.box))say('sdf','','the shape is empty');
 return {ok:!problems.length&&Boolean(result),problems,nodes,depth:deepest,cost,...(result&&!problems.length?{bounds:result.box}:{})};
}

const vecNonZero=(value:unknown):value is SdfVec3=>vec(value)&&Math.hypot(value[0],value[1],value[2])>1e-12;
/** Why one stroke is not usable ('' when it is). Strength is bounded by the radius (the field stays well behaved). */
export function strokeProblem(value:unknown):string{
 if(!value||typeof value!=='object'||Array.isArray(value))return 'each stroke must be an object {brush, at, r, strength, dir?, to?}';
 const stroke=value as Record<string,unknown>,unknown=Object.keys(stroke).find(key=>!STROKE_FIELDS.includes(key));
 if(unknown)return `unknown field "${unknown}" (fields: ${STROKE_FIELDS.join(', ')})`;
 if(!(SDF_BRUSHES as readonly unknown[]).includes(stroke.brush))return `brush must be one of ${SDF_BRUSHES.join(', ')}`;
 if(!vec(stroke.at))return 'at must be three numbers';
 if(stroke.to!==undefined&&!vec(stroke.to))return 'to must be three numbers (the end of a line stroke)';
 if(!positive(stroke.r))return 'r must be a positive number (the brush radius)';
 if(!finite(stroke.strength))return 'strength must be a number';
 const r=stroke.r as number,strength=stroke.strength as number,brush=stroke.brush as string;
 if(brush==='grab'||brush==='flatten'){if(!vecNonZero(stroke.dir))return `${brush} needs dir, a direction of three numbers`;}
 else if(stroke.dir!==undefined)return `dir is only for grab and flatten`;
 if(brush==='smooth'||brush==='flatten'){if(!(strength>0&&strength<=1))return 'strength must be from 0 to 1 (how much of the way)';}
 else if(Math.abs(strength)>r/2)return `strength must be at most half the radius (${Number((r/2).toPrecision(4))})`;
 return '';
}
/** Falloffs over t = distance / radius (0 at the stroke, 1 at its edge) and their steepest slope per unit t. */
export const STROKE_SLOPE={draw:1.7174,grab:1.7174,smooth:1.7174,flatten:1.7174,inflate:2.4199,crease:2};
export type SculptPlan={order:SdfStroke[];cost:number;lipschitz:number;growth:number[]};
const strokeOrders=new WeakMap<object,{order:SdfStroke[];growth:number[]}>();
/** The order strokes apply in (largest radius first, written order among equals), what one distance query costs and
 * how fast the sculpted field can change (its Lipschitz factor, from the child's and the strokes that can overlap).
 * smooth reads the clay underneath at 4 more points; every other stroke is a few arithmetic operations. */
export function sculptPlan(strokes:readonly SdfStroke[],childCost:number,childLipschitz=1):SculptPlan{
 let known=strokeOrders.get(strokes as unknown as object);
 if(!known){
  const order=strokes.map((stroke,index)=>({stroke,index})).sort((a,b)=>b.stroke.r-a.stroke.r||a.index-b.index).map(item=>item.stroke);
  // How far each stroke can raise the surface (or move it, for grab).
  const growth=order.map(stroke=>stroke.brush==='grab'?Math.abs(stroke.strength):stroke.brush==='draw'||stroke.brush==='inflate'?Math.max(0,stroke.strength):stroke.brush==='crease'?Math.max(0,-stroke.strength):stroke.brush==='smooth'?stroke.strength*stroke.r/3:0);
  known={order,growth};strokeOrders.set(strokes as unknown as object,known);
 }
 return {order:known.order,growth:known.growth,cost:sculptCost(known.order,childCost),lipschitz:sculptLipschitz(known.order,childLipschitz)};
}
/** Bounding sphere of a stroke's reach: the middle of its line, half its length plus its radius (and its movement). */
const reachOf=(stroke:SdfStroke)=>{const to=stroke.to||stroke.at,centre=[0,1,2].map(k=>(stroke.at[k]+to[k])/2);
 return {centre,radius:Math.hypot(to[0]-stroke.at[0],to[1]-stroke.at[1],to[2]-stroke.at[2])/2+stroke.r+Math.abs(stroke.brush==='grab'?stroke.strength:0)};};
const overlap=(a:SdfStroke,b:SdfStroke)=>{const p=reachOf(a),q=reachOf(b);return Math.hypot(p.centre[0]-q.centre[0],p.centre[1]-q.centre[1],p.centre[2]-q.centre[2])<=p.radius+q.radius;};
function sculptCost(order:readonly SdfStroke[],childCost:number){
 const smooth=order.filter(stroke=>stroke.brush==='smooth');let stack=0;
 for(const stroke of smooth)stack=Math.max(stack,smooth.filter(other=>overlap(stroke,other)).length);
 return childCost*(1+4*stack)+Math.ceil(order.length/8);
}
/** An upper bound on the sculpted field's slope: at any point only strokes that overlap one another act, so the
 * worst case is the stack around one stroke. grab multiplies (a domain warp), the others add their falloff's slope. */
function sculptLipschitz(order:readonly SdfStroke[],L:number){
 let worst=L;
 for(const stroke of order){
  const near=order.filter(other=>overlap(stroke,other));let warp=1,add=0,smooth=0;
  for(const other of near){const slope=STROKE_SLOPE[other.brush]/other.r;
   if(other.brush==='grab')warp*=1+Math.abs(other.strength)*slope;
   else if(other.brush==='smooth')smooth+=other.strength*(slope*other.r/3+2);
   else if(other.brush==='flatten')add+=other.strength*(slope*other.r/2+1);
   else add+=Math.abs(other.strength)*slope;}
  worst=Math.max(worst,warp*(L*(1+smooth)+add));
 }
 return worst;
}
/** Bounds after sculpting: the child's, plus every stroke's reach grown by how far the strokes there can raise it. */
function sculptBounds(inner:SdfBox,plan:SculptPlan):SdfBox{
 const low=[...inner.low] as SdfVec3,high=[...inner.high] as SdfVec3;
 plan.order.forEach(stroke=>{
  const raise=plan.order.reduce((sum,other,at)=>sum+(overlap(stroke,other)?plan.growth[at]:0),0);if(!(raise>0))return;
  const {centre,radius}=reachOf(stroke);
  for(let k=0;k<3;k++){low[k]=Math.min(low[k],Math.max(inner.low[k]-raise,centre[k]-radius));high[k]=Math.max(high[k],Math.min(inner.high[k]+raise,centre[k]+radius));}
 });
 return {low,high};
}

/** A blobs node's spatial grid, built once per node. Each cell lists, in the written order, the blobs that can change
 * the field inside it: a blob whose own box lies further than `reach` from the cell cannot (its distance there is
 * more than reach, and the blend only reaches blend further). A distance query then visits one cell's list, so its
 * cost is the longest list, not the number of blobs. Beyond the lists the field is clamped to reach − blend, which
 * keeps its sign and stays at most the true value, so the empty-space test of the surface sampler stays honest.
 * rawLow/rawHigh hold the blobs themselves; bounds add the blend (a chain of smooth minimums swells by at most it). */
export type BlobGrid={count:number;cx:Float64Array;cy:Float64Array;cz:Float64Array;rx:Float64Array;ry:Float64Array;rz:Float64Array;
 blend:number;reach:number;low:SdfVec3;cell:number;nx:number;ny:number;nz:number;start:Int32Array;items:Int32Array;rawLow:SdfVec3;rawHigh:SdfVec3;bounds:SdfBox;cost:number;lipschitz:number};
const blobGrids=new WeakMap<object,BlobGrid>();
export const MAX_BLOB_GRID_SIDE=48;
export function blobGrid(node:{blobs:readonly (readonly number[])[];blend?:number}):BlobGrid{
 const cached=blobGrids.get(node);if(cached)return cached;
 const count=node.blobs.length,blend=node.blend??0,cx=new Float64Array(count),cy=new Float64Array(count),cz=new Float64Array(count),rx=new Float64Array(count),ry=new Float64Array(count),rz=new Float64Array(count);
 const rawLow:SdfVec3=[Infinity,Infinity,Infinity],rawHigh:SdfVec3=[-Infinity,-Infinity,-Infinity],radii:number[]=[];let lipschitz=1;
 node.blobs.forEach((blob,index)=>{
  cx[index]=blob[0];cy[index]=blob[1];cz[index]=blob[2];rx[index]=blob[3];ry[index]=blob.length===6?blob[4]:blob[3];rz[index]=blob.length===6?blob[5]:blob[3];
  const reachOf=[rx[index],ry[index],rz[index]],centre=[cx[index],cy[index],cz[index]];
  for(let k=0;k<3;k++){rawLow[k]=Math.min(rawLow[k],centre[k]-reachOf[k]);rawHigh[k]=Math.max(rawHigh[k],centre[k]+reachOf[k]);}
  const longest=Math.max(...reachOf),shortest=Math.min(...reachOf);radii.push(shortest);
  if(longest>shortest)lipschitz=Math.max(lipschitz,Math.sqrt(longest/shortest));
 });
 radii.sort((a,b)=>a-b);
 const span=Math.max(rawHigh[0]-rawLow[0],rawHigh[1]-rawLow[1],rawHigh[2]-rawLow[2],1e-9),median=radii[radii.length>>1];
 // Cells about a typical blob across, but never more than MAX_BLOB_GRID_SIDE along the longest side.
 const cell=Math.max(span/MAX_BLOB_GRID_SIDE,.75*median),reach=2*blend+cell;
 const low:SdfVec3=[rawLow[0]-reach,rawLow[1]-reach,rawLow[2]-reach];
 const nx=Math.max(1,Math.ceil((rawHigh[0]-rawLow[0]+2*reach)/cell)),ny=Math.max(1,Math.ceil((rawHigh[1]-rawLow[1]+2*reach)/cell)),nz=Math.max(1,Math.ceil((rawHigh[2]-rawLow[2]+2*reach)/cell));
 const counts=new Int32Array(nx*ny*nz+1),index=(i:number,j:number,k:number)=>i+nx*(j+ny*k);
 // A blob is listed in every cell its own box, grown by reach, overlaps (two passes: count, then fill in order).
 const visit=(blob:number,each:(cell:number)=>void)=>{
  const lo=[cx[blob]-rx[blob]-reach,cy[blob]-ry[blob]-reach,cz[blob]-rz[blob]-reach],hi=[cx[blob]+rx[blob]+reach,cy[blob]+ry[blob]+reach,cz[blob]+rz[blob]+reach];
  const i0=Math.max(0,Math.floor((lo[0]-low[0])/cell)),i1=Math.min(nx-1,Math.floor((hi[0]-low[0])/cell)),j0=Math.max(0,Math.floor((lo[1]-low[1])/cell)),j1=Math.min(ny-1,Math.floor((hi[1]-low[1])/cell)),k0=Math.max(0,Math.floor((lo[2]-low[2])/cell)),k1=Math.min(nz-1,Math.floor((hi[2]-low[2])/cell));
  for(let k=k0;k<=k1;k++)for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++)each(index(i,j,k));
 };
 for(let blob=0;blob<count;blob++)visit(blob,at=>{counts[at+1]++;});
 const start=new Int32Array(nx*ny*nz+1);let cost=0;
 for(let at=0;at<nx*ny*nz;at++){start[at+1]=start[at]+counts[at+1];cost=Math.max(cost,counts[at+1]);}
 const items=new Int32Array(start[nx*ny*nz]),fill=start.slice(0,nx*ny*nz);
 for(let blob=0;blob<count;blob++)visit(blob,at=>{items[fill[at]++]=blob;});
 const grid:BlobGrid={count,cx,cy,cz,rx,ry,rz,blend,reach,low,cell,nx,ny,nz,start,items,rawLow,rawHigh,bounds:grow({low:rawLow,high:rawHigh},blend),cost:Math.max(1,cost),lipschitz};
 blobGrids.set(node,grid);return grid;
}

/** Values a model sets just outside a shape's limits, corrected instead of refusing the whole reply (27 Nov 2026: one
 * noise amount above its scale discarded a 75-second gas-mask build). Only limits with one safe correction are touched:
 * noise amount above its scale, rib depth above its pitch (or a tube's radius), blend with chamfer on one boolean
 * (the blend is kept), a sculpt stroke stronger than its bound, a box or cylinder rounding larger than the shape allows
 * (lowered to the largest it allows), a frame scale written as one or three equal values (that uniform scale), and
 * repeat, polar or mirror given several children (copied together as their union). A scale that differs per axis has no
 * exact equivalent and is still refused. Every correction is named; anything else stays a problem for checkSdfTree. Never mutates. */
export function repairSdfSoftLimits(value:unknown,owner:string):{tree:unknown;notes:string[]}{
 const notes:string[]=[];
 const num=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
 const round=(v:number)=>Number(v.toPrecision(4));
 const visit=(node:unknown,path:string):unknown=>{
  if(!node||typeof node!=='object'||Array.isArray(node))return node;
  let item=node as Record<string,unknown>;
  const set=(key:string,next:unknown)=>{item={...item,[key]:next};};
  if(Array.isArray(item.of))set('of',(item.of as unknown[]).map((child,index)=>visit(child,`${path}.of[${index}]`)));
  // A copying operator given several children copies them together: exactly their union, copied.
  if((item.op==='repeat'||item.op==='polar'||item.op==='mirror')&&Array.isArray(item.of)&&item.of.length>1&&item.of.length<=48){
   notes.push(`${owner} ${path} ${item.op} had ${item.of.length} children; they are copied together as one union`);set('of',[{op:'union',of:item.of}]);}
  // A frame scale written as a list of one value, or three equal values, is that uniform scale. A scale that differs
  // per axis has no exact uniform equivalent and stays a problem.
  if(Array.isArray(item.scale)&&(item.scale.length===1||item.scale.length===3)&&item.scale.every(value=>num(value)&&value>0&&value===item.scale![0])){
   notes.push(`${owner} ${path} ${String(item.op)} scale [${(item.scale as number[]).map(round).join(', ')}] written as the single uniform scale ${round(item.scale[0] as number)}`);set('scale',item.scale[0]);}
  // A rounding larger than the shape allows is the largest rounding it allows: half the box's smallest side, or the
  // cylinder's radius and half height.
  if(item.op==='box'&&num(item.round)&&Array.isArray(item.size)&&item.size.length===3&&item.size.every(value=>num(value)&&value>0)){
   const cap=Math.min(...(item.size as number[]))/2;if(item.round>cap){notes.push(`${owner} ${path} box round ${round(item.round)} lowered to half its smallest side (${round(cap)})`);set('round',cap);}}
  if(item.op==='cylinder'&&num(item.round)&&num(item.r)&&item.r>0&&num(item.h)&&item.h>0){
   const cap=Math.min(item.r,item.h/2);if(item.round>cap){notes.push(`${owner} ${path} cylinder round ${round(item.round)} lowered to ${round(cap)} (at most its radius and half its height)`);set('round',cap);}}
  if(item.op==='noise'&&num(item.amount)&&num(item.scale)&&item.scale>0&&item.amount>item.scale){
   notes.push(`${owner} ${path} noise amount ${round(item.amount)} lowered to its scale ${round(item.scale)}`);set('amount',item.scale);}
  if(item.op==='ribs'&&num(item.depth)&&num(item.pitch)&&item.pitch>0&&item.depth>item.pitch){
   notes.push(`${owner} ${path} rib depth ${round(item.depth)} lowered to its pitch ${round(item.pitch)}`);set('depth',item.pitch);}
  if(item.op==='tube'&&item.ribs&&typeof item.ribs==='object'&&!Array.isArray(item.ribs)&&num(item.r)&&item.r>0){
   const ribs=item.ribs as Record<string,unknown>;
   if(num(ribs.depth)&&num(ribs.pitch)&&ribs.pitch>0){const cap=Math.min(ribs.pitch,item.r);
    if(ribs.depth>cap){notes.push(`${owner} ${path} tube rib depth ${round(ribs.depth)} lowered to ${round(cap)} (at most its pitch and radius)`);set('ribs',{...ribs,depth:cap});}}}
  // A sculpt stroke stronger than its bound (half its radius; 1 for smooth and flatten) is lowered to the bound.
  if(item.op==='sculpt'&&Array.isArray(item.strokes)){let changed=false;
   const strokes=(item.strokes as unknown[]).map((stroke,index)=>{
    if(!stroke||typeof stroke!=='object'||Array.isArray(stroke))return stroke;const value=stroke as Record<string,unknown>;
    if(!num(value.strength)||!num(value.r)||value.r<=0)return stroke;
    const fraction=value.brush==='smooth'||value.brush==='flatten',cap=fraction?1:value.r/2;
    if(Math.abs(value.strength)<=cap)return stroke;
    changed=true;const next=Math.sign(value.strength)*cap;
    notes.push(`${owner} ${path}.strokes[${index}] ${String(value.brush)} strength ${round(value.strength)} lowered to ${fraction?'1':`half its radius (${round(next)})`}`);
    return {...value,strength:next};
   });
   if(changed)set('strokes',strokes);}
  if((item.op==='union'||item.op==='subtract'||item.op==='intersect')&&num(item.blend)&&item.blend>0&&num(item.chamfer)&&item.chamfer>0){
   notes.push(`${owner} ${path} ${item.op} had both blend and chamfer; kept the blend`);const {chamfer:_dropped,...rest}=item;item=rest;}
  return item;
 };
 const tree=visit(value,'sdf');
 return {tree,notes};
}

/** The same correction for every sdf part of a scene-shaped value (a reply, or one streamed part). */
export function repairSceneSdfParts(parts:unknown):{parts:unknown;notes:string[]}{
 if(!Array.isArray(parts))return {parts,notes:[]};
 const notes:string[]=[];
 const next=parts.map(part=>{
  if(!part||typeof part!=='object'||Array.isArray(part)||(part as {shape?:unknown}).shape!=='sdf'||!('sdf' in part))return part;
  const repaired=repairSdfSoftLimits((part as {sdf:unknown}).sdf,String((part as {id?:unknown}).id??'part'));
  if(!repaired.notes.length)return part;notes.push(...repaired.notes);return {...part,sdf:repaired.tree};
 });
 return {parts:notes.length?next:parts,notes};
}
