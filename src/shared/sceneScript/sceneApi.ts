import {Builtin,Closure,Evaluator,describe,isObject,newObject,toNumber,toText,type Value} from './evaluate';
import {NODE_GLYPHS,NODE_LAYOUTS,NODE_MATERIALS,MODEL_NODE_SHAPES,nodeScenePartSchema,nodeScenePointSchema} from '../nodeSceneSpec';

/** The scene functions a scene script calls (scene, group, assembly, box … sdf, point, stroke, link, arrangement,
 * param, keep) and its helpers (vec, range, section, ring, mirrored, …). Each call is checked when it runs, so a
 * mistake is reported with its line; the result is the same scene data a JSON reply carries, built and drawn by the
 * Node Engine like any other construct. Part counts left out are spread over the parts by surface area. */

/** value: the current value; initial: the value the script itself wrote (what Reset returns to). */
export type SceneParam={id:string;label:string;value:number|boolean|string;initial:number|boolean|string;min?:number;max?:number;step?:number;unit?:string;choices?:string[]};
export type ParamValues=Record<string,number|boolean|string>;
export type Json=null|boolean|number|string|Json[]|{[key:string]:Json};
type Part=Record<string,Json>&{id:string;shape:string};
export const SCRIPT_DEFAULT_NODES=80_000;
const MIN_AUTO_COUNT=40,MAX_PART_COUNT=120_000;
const PART_KEYS=new Set(Object.keys(nodeScenePartSchema.shape));
const POINT_KEYS=new Set(Object.keys(nodeScenePointSchema.shape));
const ID=/^[A-Za-z0-9][\w.:-]{0,79}$/;

/** Plain JSON from a script value (functions refused, objects copied without prototype tricks). */
function json(value:Value,run:Evaluator,at:number,where:string):Json{
 if(value===undefined)return null;
 if(value===null)return null;
 if(typeof value==='boolean'||typeof value==='string')return value as boolean|string;
 if(typeof value==='number'){if(!Number.isFinite(value))throw run.error(`${where} is ${value}, not a finite number.`,at);return value;}
 if(Array.isArray(value))return value.map((item,index)=>json(item,run,at,`${where}[${index}]`));
 if(value instanceof Closure||value instanceof Builtin)throw run.error(`${where} is a function; a number, text, array or object was expected.`,at);
 const object=value as {[key:string]:Value},out:{[key:string]:Json}={};for(const key of Object.keys(object))if(object[key]!==undefined)out[key]=json(object[key],run,at,`${where}.${key}`);return out;
}
const humanise=(id:string)=>{const words=id.replace(/[._:-]+/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').trim();return (words.charAt(0).toUpperCase()+words.slice(1).toLowerCase()).slice(0,120)||id;};
const vec3=(value:Json|undefined):value is [number,number,number]=>Array.isArray(value)&&value.length===3&&value.every(v=>typeof v==='number');
const length3=(a:readonly number[],b:readonly number[])=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const ellipsePerimeter=(a:number,b:number)=>{a=Math.abs(a);b=Math.abs(b);const h=((a-b)/(a+b||1))**2;return Math.PI*(a+b)*(1+3*h/(10+Math.sqrt(4-3*h)));};

/** Surface area of a part in scene units² (estimates are enough: counts are shared out by it). */
export function partArea(part:Part):number{
 const size=vec3(part.size)?part.size:[1,1,1],[x,y,z]=size.map(Math.abs);
 const sections=Array.isArray(part.sections)?part.sections as Array<{center:number[];across:number[];up:number[]}>:[];
 const outline=Array.isArray(part.outline)?part.outline as number[][]:[];
 const path=Array.isArray(part.path)?part.path as number[][]:[];
 switch(part.shape){
  case 'box':case 'mesh':case 'sdf':return 2*(x*y+y*z+z*x);
  case 'sphere':{const a=x/2,b=y/2,c=z/2,p=1.6075;return 4*Math.PI*(((a*b)**p+(a*c)**p+(b*c)**p)/3)**(1/p);}
  case 'cylinder':{const r=(x+z)/4;return 2*Math.PI*r*y+2*Math.PI*r*r;}
  case 'cone':{const r=(x+z)/4;return Math.PI*r*Math.hypot(r,y)+Math.PI*r*r;}
  case 'capsule':{const r=(x+z)/4;return 2*Math.PI*r*Math.max(0,y-2*r)+4*Math.PI*r*r;}
  case 'torus':{const r=y/2,R=Math.max(r,(x+z)/4-r);return 4*Math.PI*Math.PI*R*r;}
  case 'disc':return Math.PI*x*z/4;
  case 'plane':{const [a,b]=[x,y,z].sort((p,q)=>q-p);return a*b;}
  case 'helix':{const [radius,length,turns]=size;const along=Math.abs(turns)*Math.hypot(2*Math.PI*radius,length/Math.max(1e-9,Math.abs(turns)));return along*Math.max(1e-6,Math.abs(radius)*.3);}
  case 'path':{let along=0;for(let i=1;i<path.length;i++)along+=length3(path[i-1],path[i]);const lo=[0,1,2].map(k=>Math.min(...path.map(p=>p[k]))),hi=[0,1,2].map(k=>Math.max(...path.map(p=>p[k])));return along*Math.max(1e-6,length3(lo,hi)*.03);}
  case 'loft':{
   let area=0;const perimeter=(s:{across:number[];up:number[]})=>ellipsePerimeter(Math.hypot(...s.across),Math.hypot(...s.up));
   for(let i=1;i<sections.length;i++)area+=(perimeter(sections[i-1])+perimeter(sections[i]))/2*length3(sections[i-1].center,sections[i].center);
   if(part.capped&&sections.length)for(const s of [sections[0],sections[sections.length-1]])area+=Math.PI*Math.hypot(...s.across)*Math.hypot(...s.up);
   return area;
  }
  case 'revolve':{let area=0;for(let i=0;i<outline.length;i++){const a=outline[i],b=outline[(i+1)%outline.length];area+=Math.PI*(Math.abs(a[0])+Math.abs(b[0]))*Math.hypot(a[0]-b[0],a[1]-b[1]);}return area;}
  case 'extrude':{let perimeter=0,doubled=0;for(let i=0;i<outline.length;i++){const a=outline[i],b=outline[(i+1)%outline.length];perimeter+=Math.hypot(a[0]-b[0],a[1]-b[1]);doubled+=a[0]*b[1]-b[0]*a[1];}return perimeter*y+Math.abs(doubled);}
 }
 return 2*(x*y+y*z+z*x);
}
/** The part's extent in its own frame (its assembly's, when it has one): rotation is applied to the box corners. */
export function partBounds(part:Part):{min:[number,number,number];max:[number,number,number]}{
 const size=vec3(part.size)?part.size:[1,1,1],at=vec3(part.at)?part.at:[0,0,0];
 const grow=(points:number[][])=>{const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(const p of points)for(let k=0;k<3;k++){min[k]=Math.min(min[k],p[k]);max[k]=Math.max(max[k],p[k]);}return {min:min as [number,number,number],max:max as [number,number,number]};};
 if(part.shape==='loft'&&Array.isArray(part.sections)){const points:number[][]=[];for(const s of part.sections as Array<{center:number[];across:number[];up:number[]}>)for(const a of [-1,1])for(const b of [-1,1])points.push([0,1,2].map(k=>s.center[k]+a*s.across[k]+b*s.up[k]));return grow(points);}
 if(part.shape==='path'&&Array.isArray(part.path))return grow(part.path as number[][]);
 let half:[number,number,number]=[size[0]/2,size[1]/2,size[2]/2];
 if(part.shape==='revolve'&&Array.isArray(part.outline)){const outline=part.outline as number[][];const r=Math.max(...outline.map(p=>Math.abs(p[0]))),lo=Math.min(...outline.map(p=>p[1])),hi=Math.max(...outline.map(p=>p[1]));return transformBox(part,[-r,lo,-r],[r,hi,r],at);}
 if(part.shape==='extrude'&&Array.isArray(part.outline)){const outline=part.outline as number[][];return transformBox(part,[Math.min(...outline.map(p=>p[0])),-size[1]/2,Math.min(...outline.map(p=>p[1]))],[Math.max(...outline.map(p=>p[0])),size[1]/2,Math.max(...outline.map(p=>p[1]))],at);}
 if(part.shape==='helix')half=[Math.abs(size[0]),Math.abs(size[1])/2,Math.abs(size[0])];
 return transformBox(part,half.map(v=>-v),half,at);
}
function transformBox(part:Part,lo:number[],hi:number[],at:readonly number[]){
 const [rx,ry,rz]=(vec3(part.rotate)?part.rotate:[0,0,0]).map(d=>d*Math.PI/180);
 const turn=(p:number[])=>{let [x,y,z]=p;[y,z]=[y*Math.cos(rx)-z*Math.sin(rx),y*Math.sin(rx)+z*Math.cos(rx)];[x,z]=[x*Math.cos(ry)+z*Math.sin(ry),-x*Math.sin(ry)+z*Math.cos(ry)];[x,y]=[x*Math.cos(rz)-y*Math.sin(rz),x*Math.sin(rz)+y*Math.cos(rz)];return [x+at[0],y+at[1],z+at[2]];};
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(const a of [lo[0],hi[0]])for(const b of [lo[1],hi[1]])for(const c of [lo[2],hi[2]]){const p=turn([a,b,c]);for(let k=0;k<3;k++){min[k]=Math.min(min[k],p[k]);max[k]=Math.max(max[k],p[k]);}}
 return {min:min as [number,number,number],max:max as [number,number,number]};
}

/** What a script has written so far. The streamed preview reads `parts` as they are added. */
export class SceneBuilder{
 header:Record<string,Json>={};groups:Record<string,Json>[]=[];assemblies:Record<string,Json>[]=[];
 parts:Part[]=[];autoCount=new Set<string>();points:Record<string,Json>[]=[];strokes:Record<string,Json>[]=[];
 links:[string,string][]=[];arrangements:Record<string,Json>[]=[];keepParts:Json[]=[];params:SceneParam[]=[];
 notes:string[]=[];nodeTotal:number|undefined;
 private ids=new Set<string>();private within:string[]=[];
 /** Groups and assemblies the host supplies (for example a measured person's skin group and assembly). A script may
  * use them without declaring them, or declare them to set its own label and colour. */
 private seeded=new Set<string>();
 constructor(readonly maxNodes:number,readonly overrides:ParamValues={},provided:{groups?:ReadonlyArray<Record<string,Json>>;assemblies?:ReadonlyArray<Record<string,Json>>}={}){
  for(const group of provided.groups||[]){this.groups.push({...group});this.seeded.add(`group:${String(group.id)}`);}
  for(const assembly of provided.assemblies||[]){this.assemblies.push({...assembly});this.seeded.add(`assembly:${String(assembly.id)}`);}
 }
 /** The groups the script declared itself (a part with no group joins the only one). */
 private ownGroups(){return this.groups.filter(group=>!this.seeded.has(`group:${String(group.id)}`));}

 /** The scene functions and helpers, as the script's global names. */
 globals(seed=1):Record<string,Value>{
  const b=(name:string,call:(args:Value[],run:Evaluator,at:number)=>Value)=>new Builtin(name,call);
  const shape=(kind:string)=>b(kind,(args,run,at)=>this.part(kind,args[0],args[1],run,at));
  const out:Record<string,Value>={
   scene:b('scene',([props],run,at)=>{this.scene(props,run,at);return undefined;}),
   group:b('group',([id,props],run,at)=>this.group(id,props,run,at)),
   assembly:b('assembly',([id,props],run,at)=>this.assembly(id,props,run,at)),
   within:b('within',([id,body],run,at)=>{const name=this.idOf(id,run,at,'within');if(!this.assemblies.some(item=>item.id===name))throw run.error(`within("${name}") names an assembly that does not exist; call assembly("${name}", {…}) first.`,at);
    if(!(body instanceof Closure||body instanceof Builtin))throw run.error('within(assembly, () => { … }) needs a function as its second value.',at);
    this.within.push(name);try{return run.call(body,[],at);}finally{this.within.pop();}}),
   part:b('part',([kind,id,props],run,at)=>this.part(toText(kind),id,props,run,at)),
   point:b('point',([id,props],run,at)=>this.point(id,props,run,at)),
   stroke:b('stroke',([id,props],run,at)=>this.stroke(id,props,run,at)),
   link:b('link',([a,c],run,at)=>{this.links.push([this.idOf(a,run,at,'link'),this.idOf(c,run,at,'link')]);return undefined;}),
   arrangement:b('arrangement',([id,props],run,at)=>this.arrangement(id,props,run,at)),
   keep:b('keep',([id,props],run,at)=>{const name=this.idOf(id,run,at,'keep');const offset=isObject(props)?json(props.offset,run,at,'keep offset'):null;if(offset!==null&&!vec3(offset))throw run.error('keep(id, {offset:[x, y, z]}) needs three numbers.',at);this.keepParts.push(offset?{id:name,offset}:name);this.ids.add(name);return name;}),
   param:b('param',([id,value,props],run,at)=>this.param(id,value,props,run,at)),
   nodes:b('nodes',([total],run,at)=>{const n=Math.round(toNumber(total));if(!(n>=100))throw run.error('nodes(total) needs a whole number of at least 100.',at);this.nodeTotal=Math.min(n,this.maxNodes);return this.nodeTotal;}),
   bounds:b('bounds',([id],run,at)=>{const name=this.idOf(id,run,at,'bounds');const part=this.parts.find(item=>item.id===name);if(!part)throw run.error(`bounds("${name}"): there is no part with that id yet.`,at);
    const {min,max}=partBounds(part);return newObject([['min',[...min]],['max',[...max]],['center',min.map((v,k)=>(v+max[k])/2)],['size',min.map((v,k)=>max[k]-v)]]);}),
   console:newObject([['log',b('log',(args)=>{if(this.notes.length<40)this.notes.push(args.map(item=>typeof item==='string'?item:toText(item)).join(' ').slice(0,300));return undefined;})]]),
  };
  for(const kind of MODEL_NODE_SHAPES)out[kind]=shape(kind);
  return {...out,...helpers(seed)};
 }

 idOf(value:Value,run:Evaluator,at:number,where:string){if(typeof value!=='string'||!ID.test(value))throw run.error(`${where} needs an id: up to 80 letters, digits and . _ : - (starting with a letter or digit), not ${describe(value)}.`,at);return value;}
 private props(value:Value,run:Evaluator,at:number,where:string):Record<string,Json>{if(value===undefined)return {};if(!isObject(value))throw run.error(`${where} needs its settings as an object { … }, not ${describe(value)}.`,at);return json(value,run,at,where) as Record<string,Json>;}
 private claim(id:string,run:Evaluator,at:number){if(this.ids.has(id))throw run.error(`The id "${id}" is used twice; every part, point and stroke needs its own id.`,at);this.ids.add(id);}

 private scene(value:Value,run:Evaluator,at:number){
  const props=this.props(value,run,at,'scene');
  const known=new Set(['title','summary','space','units','basis']);
  for(const key of Object.keys(props))if(!known.has(key))throw run.error(`scene() has no setting "${key}"; it takes title, summary, space, units and basis.`,at);
  const basis=typeof props.basis==='string'?{kind:'illustration',note:props.basis}:props.basis;
  this.header={version:1,title:String(props.title??'Scene'),summary:String(props.summary??props.title??'A scene written as a scene script.'),space:(props.space as string)??'object',...(props.units!==undefined?{units:props.units}:{}),
   basis:basis&&typeof basis==='object'?basis as Json:{kind:'illustration',note:'Written as a scene script; shapes and sizes are estimates, not measurements.'}};
 }
 private group(idValue:Value,value:Value,run:Evaluator,at:number){
  const id=this.idOf(idValue,run,at,'group'),props=this.props(value,run,at,`group "${id}"`);
  const supplied=this.seeded.delete(`group:${id}`);
  if(!supplied&&this.groups.some(group=>group.id===id))throw run.error(`group "${id}" is declared twice.`,at);
  if(supplied)this.groups=this.groups.filter(group=>group.id!==id);
  if(this.groups.length>=16)throw run.error('A scene has at most 16 groups (materials); reuse a group or set color on a part.',at);
  const known=new Set(['label','color','material','roughness','metalness','wear','grime','softAspect']);
  for(const key of Object.keys(props))if(!known.has(key))throw run.error(`group "${id}" has no setting "${key}"; groups take ${[...known].join(', ')}.`,at);
  if(props.material!==undefined&&!(NODE_MATERIALS as readonly string[]).includes(String(props.material)))throw run.error(`group "${id}": material must be one of ${NODE_MATERIALS.join(', ')}.`,at);
  const {label,...rest}=props;this.groups.push({id,label:String(label??humanise(id)).slice(0,60),...rest});
  return id;
 }
 private assembly(idValue:Value,value:Value,run:Evaluator,at:number){
  const id=this.idOf(idValue,run,at,'assembly'),props=this.props(value,run,at,`assembly "${id}"`);
  const supplied=this.seeded.delete(`assembly:${id}`);
  if(!supplied&&this.assemblies.some(item=>item.id===id))throw run.error(`assembly "${id}" is declared twice.`,at);
  if(supplied)this.assemblies=this.assemblies.filter(item=>item.id!==id);
  const known=new Set(['label','at','rotate','scale']);
  for(const key of Object.keys(props))if(!known.has(key))throw run.error(`assembly "${id}" has no setting "${key}"; assemblies take label, at, rotate and scale.`,at);
  this.assemblies.push({id,label:String(props.label??humanise(id)).slice(0,80),at:props.at??[0,0,0],...(props.rotate!==undefined?{rotate:props.rotate}:{}),...(props.scale!==undefined?{scale:props.scale}:{})});
  return id;
 }
 private needGroup(group:Json|undefined,where:string,run:Evaluator,at:number){
  if(group===undefined||group===null){const own=this.ownGroups();if(own.length===1)return String(own[0].id);throw run.error(`${where} needs a group (its material and colour)${this.groups.length?`: one of ${this.groups.map(g=>`"${g.id}"`).join(', ')}`:'; declare one with group("id", {color, material}) first'}.`,at);}
  if(!this.groups.some(item=>item.id===group))throw run.error(`${where} names group "${String(group)}", which is not declared; call group("${String(group)}", {…}) first.`,at);
  return String(group);
 }
 part(kind:string,idValue:Value,value:Value,run:Evaluator,at:number){
  if(!(MODEL_NODE_SHAPES as readonly string[]).includes(kind)&&kind!=='mesh')throw run.error(`"${kind}" is not a shape; use one of ${MODEL_NODE_SHAPES.join(', ')}.`,at);
  const id=this.idOf(idValue,run,at,kind),where=`${kind} "${id}"`,props=this.props(value,run,at,where);
  // Friendly names a model reaches for, mapped to the scene format's own fields.
  if(props.points!==undefined&&kind==='path'){props.path=props.points;delete props.points;}
  if(props.tree!==undefined&&kind==='sdf'){props.sdf=props.tree;delete props.tree;}
  if(props.thickness!==undefined&&kind==='extrude'){const t=Number(props.thickness);props.size=[1,t,1];delete props.thickness;}
  if(props.position!==undefined&&props.at===undefined){props.at=props.position;delete props.position;}
  if(props.rotation!==undefined&&props.rotate===undefined){props.rotate=props.rotation;delete props.rotation;}
  for(const key of Object.keys(props))if(!PART_KEYS.has(key)||key==='id'||key==='shape'||key==='mesh')throw run.error(`${where} has no setting "${key}". Parts take: label, group, size, at, rotate, count, fillet, sections, capped, outline, path, sdf, repeat, mirror, cut, assembly, color, nodeShape, details${kind==='extrude'?', thickness':''}.`,at);
  if(props.nodeShape!==undefined&&!(NODE_GLYPHS as readonly string[]).includes(String(props.nodeShape)))throw run.error(`${where}: nodeShape must be one of ${NODE_GLYPHS.join(', ')}.`,at);
  const group=this.needGroup(props.group,where,run,at);
  const assembly=props.assembly??this.within[this.within.length-1];
  if(assembly!==undefined&&!this.assemblies.some(item=>item.id===assembly))throw run.error(`${where} names assembly "${String(assembly)}", which is not declared; call assembly("${String(assembly)}", {at:[0,0,0]}) first.`,at);
  const auto=props.count===undefined;
  const part:Part={id,label:String(props.label??humanise(id)).slice(0,120),group,shape:kind,size:props.size??null,at:props.at??[0,0,0],count:auto?1:props.count as Json,details:props.details??[],
   ...Object.fromEntries(Object.entries(props).filter(([key])=>!['label','group','size','at','count','details','assembly'].includes(key))),...(assembly!==undefined?{assembly:assembly as Json}:{})};
  if(part.size===null){if(kind==='loft'||kind==='path')part.size=[1,1,1];else throw run.error(`${where} needs size: [x, y, z] in the scene's units.`,at);}
  if(typeof part.count==='number')part.count=Math.round(part.count);
  const checked=nodeScenePartSchema.safeParse(part);
  if(!checked.success){const issue=checked.error.issues[0];throw run.error(`${where}: ${issue.path.length?`${issue.path.join('.')} `:''}${issue.message.replace(/^Invalid input: /,'')}.`,at);}
  if(kind==='loft'&&!part.sections)throw run.error(`${where} needs sections: an array of section(center, across, up) or ring(center, width, height).`,at);
  if((kind==='revolve'||kind==='extrude')&&!part.outline)throw run.error(`${where} needs outline: an array of [${kind==='revolve'?'radius, height':'x, z'}] points.`,at);
  if(kind==='path'&&!part.path)throw run.error(`${where} needs points: an array of [x, y, z].`,at);
  if(kind==='sdf'&&!part.sdf)throw run.error(`${where} needs tree: an sdf shape tree.`,at);
  this.claim(id,run,at);this.parts.push(part);if(auto)this.autoCount.add(id);
  return id;
 }
 private point(idValue:Value,value:Value,run:Evaluator,at:number){
  const id=this.idOf(idValue,run,at,'point'),where=`point "${id}"`,props=this.props(value,run,at,where);
  for(const key of Object.keys(props))if(!POINT_KEYS.has(key)||key==='id')throw run.error(`${where} has no setting "${key}". Points take label, group, at, size, tone, details, evidenceId, assembly, color and nodeShape.`,at);
  const assembly=props.assembly??this.within[this.within.length-1];
  const point={id,label:String(props.label??humanise(id)).slice(0,120),group:this.needGroup(props.group,where,run,at),at:props.at??[0,0,0],details:props.details??[],
   ...Object.fromEntries(Object.entries(props).filter(([key])=>!['label','group','at','details','assembly'].includes(key))),...(assembly!==undefined?{assembly:assembly as Json}:{})};
  const checked=nodeScenePointSchema.safeParse(point);
  if(!checked.success){const issue=checked.error.issues[0];throw run.error(`${where}: ${issue.path.length?`${issue.path.join('.')} `:''}${issue.message.replace(/^Invalid input: /,'')}.`,at);}
  if(this.points.length>=2000)throw run.error('A scene has at most 2,000 points.',at);
  this.claim(id,run,at);this.points.push(point);return id;
 }
 private stroke(idValue:Value,value:Value,run:Evaluator,at:number){
  const id=this.idOf(idValue,run,at,'stroke'),where=`stroke "${id}"`,props=this.props(value,run,at,where);
  if(props.points!==undefined&&props.path===undefined){props.path=props.points;delete props.points;}
  const known=new Set(['label','group','color','path','closed','details','assembly','nodeShape']);
  for(const key of Object.keys(props))if(!known.has(key))throw run.error(`${where} has no setting "${key}". Strokes take label, group, color, path, closed, details and assembly.`,at);
  const path=props.path;if(!Array.isArray(path)||path.length<2||path.length>200||!path.every(p=>vec3(p as Json)))throw run.error(`${where} needs path: 2 to 200 points [x, y, z].`,at);
  if(this.strokes.length>=400)throw run.error('A scene has at most 400 strokes.',at);
  const assembly=props.assembly??this.within[this.within.length-1];
  this.claim(id,run,at);this.strokes.push({id,label:String(props.label??humanise(id)).slice(0,120),group:this.needGroup(props.group,where,run,at),...Object.fromEntries(Object.entries(props).filter(([key])=>!['label','group','assembly'].includes(key))),...(assembly!==undefined?{assembly:assembly as Json}:{})});
  return id;
 }
 private arrangement(idValue:Value,value:Value,run:Evaluator,at:number){
  const id=this.idOf(idValue,run,at,'arrangement'),props=this.props(value,run,at,`arrangement "${id}"`);
  if(props.layout!==undefined&&!(NODE_LAYOUTS as readonly string[]).includes(String(props.layout)))throw run.error(`arrangement "${id}": layout must be one of ${NODE_LAYOUTS.join(', ')}.`,at);
  this.arrangements.push({id,label:String(props.label??humanise(id)).slice(0,40),description:String(props.description??'Each part at its own placement.').slice(0,280),axes:props.axes??[{label:'Scene units'}],layout:props.layout??'as-built',...Object.fromEntries(Object.entries(props).filter(([key])=>!['label','description','axes','layout'].includes(key)))});
  return id;
 }
 private param(idValue:Value,value:Value,optionsValue:Value,run:Evaluator,at:number){
  const id=this.idOf(idValue,run,at,'param'),options=this.props(optionsValue,run,at,`param "${id}"`);
  if(this.params.some(item=>item.id===id))throw run.error(`param "${id}" is declared twice.`,at);
  if(this.params.length>=32)throw run.error('A scene script has at most 32 params.',at);
  const label=String(options.label??humanise(id)).slice(0,60),override=this.overrides[id];
  if(typeof value==='number'){
   if(!Number.isFinite(value))throw run.error(`param "${id}" needs a finite number.`,at);
   const min=options.min===undefined?undefined:Number(options.min),max=options.max===undefined?undefined:Number(options.max);
   if(min===undefined||max===undefined||!(min<max))throw run.error(`param "${id}" needs {min, max} with min below max, so the operator can adjust it.`,at);
   if(value<min||value>max)throw run.error(`param "${id}" starts at ${value}, outside its range ${min} to ${max}.`,at);
   const step=options.step===undefined?undefined:Math.abs(Number(options.step))||undefined;
   const current=typeof override==='number'&&Number.isFinite(override)?Math.min(max,Math.max(min,override)):value;
   this.params.push({id,label,value:current,initial:value,min,max,...(step?{step}:{}),...(options.unit!==undefined?{unit:String(options.unit).slice(0,12)}:{})});return current;
  }
  if(typeof value==='boolean'){const current=typeof override==='boolean'?override:value;this.params.push({id,label,value:current,initial:value});return current;}
  if(typeof value==='string'){
   const choices=Array.isArray(options.choices)?options.choices.map(String).slice(0,12):[];
   if(!choices.includes(value))throw run.error(`param "${id}" is text, so it needs {choices:[…]} including "${value}".`,at);
   const current=typeof override==='string'&&choices.includes(override)?override:value;this.params.push({id,label,value:current,initial:value,choices});return current;
  }
  throw run.error(`param "${id}" needs a number, true/false or a text choice as its value.`,at);
 }

 /** Spreads the node budget over the parts written without a count, by their surface area (counts are per copy). */
 counted(total=this.nodeTotal??Math.min(this.maxNodes,SCRIPT_DEFAULT_NODES)):Part[]{
  const copies=(part:Part)=>((part.repeat as {times?:number}|undefined)?.times??1)*(part.mirror?2:1);
  const fixed=this.parts.filter(part=>!this.autoCount.has(part.id)).reduce((sum,part)=>sum+(part.count as number)*copies(part),0)+this.points.length+this.strokes.reduce((sum,s)=>sum+(s.path as Json[]).length,0);
  const auto=this.parts.filter(part=>this.autoCount.has(part.id));
  const weights=auto.map(part=>Math.max(1e-9,partArea(part))*copies(part)),sum=weights.reduce((a,c)=>a+c,0);
  const left=Math.max(auto.length*MIN_AUTO_COUNT,total-fixed);
  const counts=new Map(auto.map((part,index)=>[part.id,Math.max(MIN_AUTO_COUNT,Math.min(MAX_PART_COUNT,Math.floor(left*weights[index]/sum/copies(part))))]));
  return this.parts.map(part=>counts.has(part.id)?{...part,count:counts.get(part.id)!}:part);
 }
 /** The scene value, in the scene format's field order (the reply reader checks it like a JSON reply). */
 value(){
  return {...(Object.keys(this.header).length?this.header:{version:1,title:'Scene',summary:'A scene written as a scene script.',space:'object',basis:{kind:'illustration',note:'Written as a scene script; shapes and sizes are estimates, not measurements.'}}),
   groups:this.groups,...(this.assemblies.length?{assemblies:this.assemblies}:{}),parts:this.counted(),...(this.strokes.length?{strokes:this.strokes}:{}),points:this.points,links:this.links,
   arrangements:this.arrangements.length?this.arrangements:[{id:'built',label:'As built',description:'Each part at its own placement.',axes:[{label:'Scene units'}],layout:'as-built'}],
   ...(this.keepParts.length?{keepParts:this.keepParts}:{})};
 }
}

/** Seeded random numbers (mulberry32): the same script always builds the same scene. */
export function seededRandom(seed:number){let a=(Math.floor(seed)>>>0)||1;return ()=>{a=(a+0x6d2b79f5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};}

/** The language's standard names (Math, Array, Object, Number, vec, range, section, …), without the scene functions. */
export function helpers(seed:number):Record<string,Value>{
 const b=(name:string,call:(args:Value[],run:Evaluator,at:number)=>Value)=>new Builtin(name,call);
 const num=(value:Value,run:Evaluator,at:number,where:string)=>{if(typeof value!=='number'||!Number.isFinite(value))throw run.error(`${where} needs a number, not ${describe(value)}.`,at);return value;};
 const v3=(value:Value,run:Evaluator,at:number,where:string):number[]=>{if(!Array.isArray(value)||value.length!==3||!value.every(item=>typeof item==='number'))throw run.error(`${where} needs a vector [x, y, z], not ${describe(value)}.`,at);return value as number[];};
 const v2list=(value:Value,run:Evaluator,at:number,where:string):number[][]=>{if(!Array.isArray(value)||!value.every(p=>Array.isArray(p)&&p.length===2&&p.every(n=>typeof n==='number')))throw run.error(`${where} needs a list of [x, z] points.`,at);return value as number[][];};
 const random=seededRandom(seed);
 const math=newObject();
 for(const name of ['abs','acos','acosh','asin','asinh','atan','atan2','atanh','cbrt','ceil','cos','cosh','exp','expm1','floor','fround','hypot','log','log10','log1p','log2','max','min','pow','round','sign','sin','sinh','sqrt','tan','tanh','trunc'] as const){
  const f=Math[name] as (...args:number[])=>number;math[name]=b(name,args=>f(...args.map(toNumber)));
 }
 for(const name of ['PI','E','SQRT2','SQRT1_2','LN2','LN10','LOG2E','LOG10E'] as const)math[name]=Math[name];
 math.random=b('random',()=>random());
 const rotate=(axis:0|1|2)=>b(['rotateX','rotateY','rotateZ'][axis],([v,deg],run,at)=>{const [x,y,z]=v3(v,run,at,'vec.rotate'),a=num(deg,run,at,'vec.rotate degrees')*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  return axis===0?[x,y*c-z*s,y*s+z*c]:axis===1?[x*c+z*s,y,-x*s+z*c]:[x*c-y*s,x*s+y*c,z];});
 const vec=newObject([
  ['add',b('add',(args,run,at)=>{const out=[0,0,0];for(const item of args){const v=v3(item,run,at,'vec.add');for(let k=0;k<3;k++)out[k]+=v[k];}return out;})],
  ['sub',b('sub',([a,c],run,at)=>{const x=v3(a,run,at,'vec.sub'),y=v3(c,run,at,'vec.sub');return [x[0]-y[0],x[1]-y[1],x[2]-y[2]];})],
  ['scale',b('scale',([a,s],run,at)=>{const x=v3(a,run,at,'vec.scale');if(Array.isArray(s)){const y=v3(s,run,at,'vec.scale');return x.map((v,k)=>v*y[k]);}const k=num(s,run,at,'vec.scale');return x.map(v=>v*k);})],
  ['dot',b('dot',([a,c],run,at)=>{const x=v3(a,run,at,'vec.dot'),y=v3(c,run,at,'vec.dot');return x[0]*y[0]+x[1]*y[1]+x[2]*y[2];})],
  ['cross',b('cross',([a,c],run,at)=>{const x=v3(a,run,at,'vec.cross'),y=v3(c,run,at,'vec.cross');return [x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]];})],
  ['length',b('length',([a],run,at)=>Math.hypot(...v3(a,run,at,'vec.length')))],
  ['normalize',b('normalize',([a],run,at)=>{const x=v3(a,run,at,'vec.normalize'),l=Math.hypot(...x)||1;return x.map(v=>v/l);})],
  ['lerp',b('lerp',([a,c,t],run,at)=>{const x=v3(a,run,at,'vec.lerp'),y=v3(c,run,at,'vec.lerp'),k=num(t,run,at,'vec.lerp t');return x.map((v,i)=>v+(y[i]-v)*k);})],
  ['distance',b('distance',([a,c],run,at)=>{const x=v3(a,run,at,'vec.distance'),y=v3(c,run,at,'vec.distance');return Math.hypot(x[0]-y[0],x[1]-y[1],x[2]-y[2]);})],
  ['mirror',b('mirror',([a,axis],run,at)=>{const x=[...v3(a,run,at,'vec.mirror')],k='xyz'.indexOf(toText(axis??'x'));if(k<0)throw run.error('vec.mirror axis must be "x", "y" or "z".',at);x[k]=-x[k];return x;})],
  ['rotateX',rotate(0)],['rotateY',rotate(1)],['rotateZ',rotate(2)],
 ]);
 const range=b('range',(args,run,at)=>{const [a,c,s]=args.map(item=>num(item,run,at,'range'));const [start,end,step]=args.length===1?[0,a,1]:[a,c,s??1];
  if(!step||(end-start)/step>250_000)throw run.error('range(start, end, step) would make too many numbers (or step is 0).',at);const out:number[]=[];if(step>0)for(let v=start;v<end-1e-12;v+=step)out.push(v);else for(let v=start;v>end+1e-12;v+=step)out.push(v);return out;});
 const linspace=b('linspace',([a,c,n],run,at)=>{const start=num(a,run,at,'linspace'),end=num(c,run,at,'linspace'),count=Math.round(num(n,run,at,'linspace count'));if(count<2||count>250_000)throw run.error('linspace(start, end, count) needs a count from 2 to 250,000.',at);return Array.from({length:count},(_,i)=>start+(end-start)*i/(count-1));});
 const section=b('section',([center,across,up,options],run,at)=>{const s=newObject([['center',v3(center,run,at,'section center')],['across',v3(across,run,at,'section across')],['up',v3(up,run,at,'section up')]]);if(isObject(options)){if(options.profile!==undefined)s.profile=options.profile;if(options.power!==undefined)s.power=options.power;}return s;});
 const ring=b('ring',([center,width,height,options],run,at)=>{
  const c=v3(center,run,at,'ring center'),w=num(width,run,at,'ring width')/2,h=num(height,run,at,'ring height')/2,axis=isObject(options)&&options.axis!==undefined?toText(options.axis):'z';
  const [across,up]=axis==='z'?[[w,0,0],[0,h,0]]:axis==='x'?[[0,0,-w],[0,h,0]]:axis==='y'?[[w,0,0],[0,0,h]]:(()=>{throw run.error('ring axis must be "x", "y" or "z" (the direction the loft runs).',at);})();
  const s=newObject([['center',c],['across',across],['up',up]]);if(isObject(options)){if(options.profile!==undefined)s.profile=options.profile;if(options.power!==undefined)s.power=options.power;}return s;});
 const arc=b('arc',([center,radius,from,to,steps,plane],run,at)=>{const c=v3(center,run,at,'arc center'),r=num(radius,run,at,'arc radius'),a=num(from,run,at,'arc start')*Math.PI/180,e=num(to,run,at,'arc end')*Math.PI/180,n=Math.round(num(steps??24,run,at,'arc steps')),p=toText(plane??'xz');
  if(n<1||n>2000)throw run.error('arc steps must be 1 to 2,000.',at);return Array.from({length:n+1},(_,i)=>{const t=a+(e-a)*i/n,u=Math.cos(t)*r,v=Math.sin(t)*r;return p==='xy'?[c[0]+u,c[1]+v,c[2]]:p==='yz'?[c[0],c[1]+u,c[2]+v]:[c[0]+u,c[1],c[2]+v];});});
 const bezier=b('bezier',([points,steps],run,at)=>{if(!Array.isArray(points)||points.length<2)throw run.error('bezier(points, steps) needs at least two control points.',at);const control=points.map(p=>{if(!Array.isArray(p)||!p.every(n=>typeof n==='number'))throw run.error('bezier control points must be lists of numbers.',at);return p as number[];});const n=Math.round(num(steps??24,run,at,'bezier steps'));if(n<1||n>2000)throw run.error('bezier steps must be 1 to 2,000.',at);
  return Array.from({length:n+1},(_,i)=>{const t=i/n;let level=control.map(p=>[...p]);while(level.length>1)level=level.slice(1).map((p,k)=>p.map((v,d)=>level[k][d]+(v-level[k][d])*t));return level[0];});});
 const mirrored=b('mirrored',([points],run,at)=>{const half=v2list(points,run,at,'mirrored');const back=[...half].reverse().filter(p=>Math.abs(p[0])>1e-9).map(p=>[-p[0],p[1]]);return [...half,...back];});
 const rect=b('rect',([w,h],run,at)=>{const x=num(w,run,at,'rect width')/2,z=num(h,run,at,'rect depth')/2;return [[-x,-z],[x,-z],[x,z],[-x,z]];});
 const circle=b('circle',([r,steps],run,at)=>{const radius=num(r,run,at,'circle radius'),n=Math.round(num(steps??48,run,at,'circle steps'));if(n<3||n>200)throw run.error('circle steps must be 3 to 200.',at);return Array.from({length:n},(_,i)=>{const t=i/n*Math.PI*2;return [Math.cos(t)*radius,Math.sin(t)*radius];});});
 const star=b('star',([points,outer,inner],run,at)=>{const n=Math.round(num(points,run,at,'star points')),o=num(outer,run,at,'star outer radius'),i=num(inner,run,at,'star inner radius');if(n<3||n>50)throw run.error('star needs 3 to 50 points.',at);return Array.from({length:n*2},(_,k)=>{const t=Math.PI/2+k*Math.PI/n,r=k%2?i:o;return [Math.cos(t)*r,-Math.sin(t)*r];});});
 return {
  Math:math,vec,range,linspace,section,ring,arc,bezier,mirrored,rect,circle,star,
  lerp:b('lerp',([a,c,t],run,at)=>{const x=num(a,run,at,'lerp'),y=num(c,run,at,'lerp');return x+(y-x)*num(t,run,at,'lerp t');}),
  clamp:b('clamp',([x,lo,hi],run,at)=>Math.min(num(hi,run,at,'clamp'),Math.max(num(lo,run,at,'clamp'),num(x,run,at,'clamp')))),
  smoothstep:b('smoothstep',([e0,e1,x],run,at)=>{const a=num(e0,run,at,'smoothstep'),c=num(e1,run,at,'smoothstep'),t=Math.min(1,Math.max(0,(num(x,run,at,'smoothstep')-a)/(c-a||1)));return t*t*(3-2*t);}),
  radians:b('radians',([d],run,at)=>num(d,run,at,'radians')*Math.PI/180),degrees:b('degrees',([r],run,at)=>num(r,run,at,'degrees')*180/Math.PI),
  random:b('random',([s],run,at)=>{const next=seededRandom(num(s??1,run,at,'random seed'));return b('random',()=>next());}),
  Number:new Builtin('Number',([x])=>toNumber(x),{isFinite:b('isFinite',([x])=>typeof x==='number'&&Number.isFinite(x)),isInteger:b('isInteger',([x])=>typeof x==='number'&&Number.isInteger(x)),isNaN:b('isNaN',([x])=>typeof x==='number'&&Number.isNaN(x)),
   parseFloat:b('parseFloat',([x])=>parseFloat(toText(x))),parseInt:b('parseInt',([x,r])=>parseInt(toText(x),r===undefined?10:toNumber(r))),EPSILON:Number.EPSILON,MAX_SAFE_INTEGER:Number.MAX_SAFE_INTEGER,MIN_SAFE_INTEGER:Number.MIN_SAFE_INTEGER,MAX_VALUE:Number.MAX_VALUE,MIN_VALUE:Number.MIN_VALUE,POSITIVE_INFINITY:Infinity,NEGATIVE_INFINITY:-Infinity}),
  String:b('String',([x])=>toText(x)),Boolean:b('Boolean',([x])=>x!==undefined&&x!==null&&x!==false&&x!==0&&x!==''&&!Number.isNaN(x)),
  parseFloat:b('parseFloat',([x])=>parseFloat(toText(x))),parseInt:b('parseInt',([x,r])=>parseInt(toText(x),r===undefined?10:toNumber(r))),
  isNaN:b('isNaN',([x])=>Number.isNaN(toNumber(x))),isFinite:b('isFinite',([x])=>Number.isFinite(toNumber(x))),
  Infinity,NaN,
  Array:newObject([
   ['isArray',b('isArray',([x])=>Array.isArray(x))],
   ['from',b('from',([source,map],run,at)=>{
    let items:Value[];
    if(Array.isArray(source))items=[...source];else if(typeof source==='string')items=Array.from(source);
    else if(isObject(source)&&typeof source.length==='number'){const n=Math.floor(source.length);if(!(n>=0)||n>run.limits.arrayLength)throw run.error(`Array.from({length}) needs a length from 0 to ${run.limits.arrayLength.toLocaleString('en-US')}.`,at);items=new Array(n).fill(undefined);}
    else throw run.error(`Array.from needs an array, a string or {length: n}, not ${describe(source)}.`,at);
    if(map===undefined)return items;return items.map((item,index)=>run.call(map,[item,index],at));})],
   ['of',b('of',args=>[...args])],
  ]),
  Object:newObject([
   ['keys',b('keys',([o])=>isObject(o)?Object.keys(o):Array.isArray(o)?o.map((_,i)=>String(i)):[])],
   ['values',b('values',([o])=>isObject(o)?Object.keys(o).map(k=>o[k]):Array.isArray(o)?[...o]:[])],
   ['entries',b('entries',([o])=>isObject(o)?Object.keys(o).map(k=>[k,o[k]]):Array.isArray(o)?o.map((v,i)=>[String(i),v]):[])],
   ['assign',b('assign',([target,...sources],run,at)=>{if(!isObject(target))throw run.error('Object.assign needs an object to copy into.',at);for(const s of sources)if(isObject(s))for(const k of Object.keys(s)){if(k==='__proto__'||k==='constructor'||k==='prototype')continue;target[k]=s[k];}return target;})],
   ['fromEntries',b('fromEntries',([entries],run,at)=>{if(!Array.isArray(entries))throw run.error('Object.fromEntries needs a list of [key, value] pairs.',at);const out=newObject();for(const entry of entries){if(!Array.isArray(entry))throw run.error('Object.fromEntries needs [key, value] pairs.',at);const key=toText(entry[0]);if(key==='__proto__'||key==='constructor'||key==='prototype')throw run.error(`“${key}” cannot be used as a property name.`,at);out[key]=entry[1];}return out;})],
  ]),
  JSON:newObject([['stringify',b('stringify',([x],run,at)=>run.text(JSON.stringify(json(x,run,at,'JSON.stringify'))??'undefined',at))]]),
 };
}
