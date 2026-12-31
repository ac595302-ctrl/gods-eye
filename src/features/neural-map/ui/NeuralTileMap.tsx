import {noJson} from '../../../shared/noJson';
import React,{Suspense,useEffect,useRef,useState} from 'react';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import { useRestingDrawing, type RestingDrawing } from '../../../platform/sessions/restingDrawing';
import { lazy } from '../../../platform/lazyView';
import * as THREE from 'three';
import {MapControls} from 'three/examples/jsm/controls/MapControls.js';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {X} from 'lucide-react';
import {MEMORY_RECORD_TYPES,type MemoryRecordType} from '../../../shared/memoryRecordPresentation';
import './neuralTileMap.css';

const CanonicalRecordDetails=lazy(()=>import('../../unified-memory/ui/entities/CanonicalRecordDetails'));

/** Whole Memory, streamed (node roadmap §3 item 4, 22 Nov 2026). Every record has a fixed place from its meaning, so
 * the view asks only for what is on screen: clusters when zoomed out, the records themselves when few enough are in
 * view. Lines are recorded relationships (never meaning distance): counted between clusters, drawn between records.
 * 3D lifts each record by its third meaning direction. Requests follow the camera; the camera never follows
 * requests. Reads only; no model call. */
type Status={state:'empty'|'building'|'ready'|'stale';layoutRevision?:string|null;positioned:number;unpositioned:number;links?:number;progress?:number;basis:string;error?:string;needs?:'vectors';vectorsFound?:number;vectorsNeeded?:number};
type Cell={cx:number;cy:number;x:number;y:number;z:number;count:number;kinds:Record<string,number>;top:{id:string;label:string;kind:string}};
type Rec={id:string;label:string;kind:string;x:number;y:number;z:number};
type CellLink={a:number;b:number;count:number;causal:number};
type RecLink={source:string;target:string;type:string;model?:1};
type Drawn={mode:'cells';cells:Cell[];level:number;links:CellLink[];linksAvailable:boolean}|{mode:'records';records:Rec[];truncated:boolean;links:RecLink[];linksTruncated:boolean};
type Dim='2d'|'3d';
const RECORDS_AT=2500,CAMERA_KEY='ge:whole-memory-camera',CAMERA_3D_KEY='ge:whole-memory-camera-3d',VIEW_KEY='ge:whole-memory-view',CELL_PX=46,MAX_LEVEL=9,Z_SCALE=2.4;
const CLUSTER_LINKS=600,CAUSAL=new Set(['contributes_to','causes']),CAUSAL_COLOR=new THREE.Color('#d9a441'),LINK_COLOR=new THREE.Color('#5a86a8');
const color=(kind:string)=>new THREE.Color((MEMORY_RECORD_TYPES[kind as MemoryRecordType]||MEMORY_RECORD_TYPES.other).color);
const dominant=(kinds:Record<string,number>)=>Object.entries(kinds).sort((a,b)=>b[1]-a[1])[0]?.[0]||'other';
const typeLabel=(kind:string)=>(MEMORY_RECORD_TYPES[kind as MemoryRecordType]||MEMORY_RECORD_TYPES.other).label;
const readView=():{dim:Dim;links:boolean}=>{try{const value=JSON.parse(localStorage.getItem(VIEW_KEY)||'null') as {dim?:string;links?:boolean}|null;return {dim:value?.dim==='3d'?'3d':'2d',links:value?.links!==false};}catch{return {dim:'2d',links:true};}};
const getJson=async<T,>(url:string,signal?:AbortSignal):Promise<T>=>{
 const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal});
 const value=await response.json().catch(noJson);
 if(!response.ok)throw Error((value as {error?:string}).error||`Whole Memory is unavailable (${response.status}).`);
 return value as T;
};
const VERTEX=`attribute float size;attribute vec3 tint;attribute float ring;varying vec3 vTint;varying float vRing;uniform float uDpr;
void main(){vTint=tint;vRing=ring;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=size*uDpr;}`;
const FRAGMENT=`precision mediump float;varying vec3 vTint;varying float vRing;
void main(){vec2 p=gl_PointCoord*2.-1.;float r=length(p);if(r>1.)discard;
float edge=smoothstep(1.,.86,r);float body=mix(1.,.38+.5*smoothstep(.55,.95,r),vRing);gl_FragColor=vec4(vTint*body,edge*(.55+.45*(1.-vRing)));}`;

export default function NeuralTileMap(){
 const holder=useRef<HTMLDivElement>(null),labelLayer=useRef<HTMLDivElement>(null);
 const [status,setStatus]=useState<Status|null>(null),[error,setError]=useState(''),[drawn,setDrawn]=useState<Drawn|null>(null);
 const [hover,setHover]=useState<{x:number;y:number;text:string}|null>(null),[selected,setSelected]=useState<{id:string;label:string;kind:string}|null>(null);
 const [onScreen,setOnScreen]=useState<{clusters:number;records:number;links:number}|null>(null);
 const [view,setView]=useState(readView);
 const drawnRef=useRef<Drawn|null>(null);drawnRef.current=drawn;
 const linksRef=useRef(view.links);linksRef.current=view.links;
 const applyLinks=useRef<(visible:boolean)=>void>(()=>{});
 const choose=(next:Partial<{dim:Dim;links:boolean}>)=>setView(current=>{const value={...current,...next};try{localStorage.setItem(VIEW_KEY,JSON.stringify(value));}catch{/* storage optional */}return value;});
 useEffect(()=>{applyLinks.current(view.links);},[view.links]);

 // Status: start or refresh the layout when due, and follow its progress while it builds.
 const shown=useScreenShown(),drawing=useRef<RestingDrawing|null>(null);useRestingDrawing(()=>drawing.current);
 useEffect(()=>{
  if(!shown)return;
  let stopped=false,timer=0;const owner=new AbortController();
  const read=async()=>{
   try{const value=await getJson<Status>('/api/world-memory/graph-tiles/status',owner.signal);if(stopped)return;setStatus(value);
    // Waiting for meaning vectors is a state, not a failure: say what it needs and check again slowly.
    setError(value.needs==='vectors'?'':value.error||'');
    // A layout that is only older than Memory is made again at most every two minutes: looking each second told the map nothing.
    if(value.state==='building'||value.state==='empty'||value.state==='stale')timer=window.setTimeout(read,value.needs==='vectors'||value.state==='stale'&&value.layoutRevision?15_000:1000);}
   catch(reason){if(!stopped&&!owner.signal.aborted)setError(reason instanceof Error?reason.message:'Whole Memory is unavailable.');}
  };
  void read();
  return()=>{stopped=true;owner.abort();window.clearTimeout(timer);};
 },[shown]);
 // A refresh (stale, or building over an existing layout) keeps showing the layout it already has.
 const ready=status?.state==='ready'||(status?.state==='stale'||status?.state==='building')&&Boolean(status.layoutRevision)&&status.positioned>0;
 const dim=view.dim;

 useEffect(()=>{
  const box=holder.current;if(!box||!ready)return;
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});}catch{setError('This view needs WebGL, which is unavailable here.');return;}
  const dpr=Math.min(window.devicePixelRatio||1,2);renderer.setPixelRatio(dpr);box.appendChild(renderer.domElement);renderer.domElement.setAttribute('aria-hidden','true');
  const scene=new THREE.Scene(),three=dim==='3d',lift=three?Z_SCALE:0;
  // 2D: a top-down map. 3D: the same places, lifted by the third meaning direction, under an orbiting camera (z up).
  const ortho=new THREE.OrthographicCamera(-1,1,1,-1,-10,10),perspective=new THREE.PerspectiveCamera(50,1,.0005,60);
  const camera:THREE.OrthographicCamera|THREE.PerspectiveCamera=three?perspective:ortho;
  let controls:MapControls|OrbitControls;
  if(three){
   perspective.up.set(0,0,1);perspective.position.set(0,-1.8,1.35);
   const orbit=new OrbitControls(perspective,renderer.domElement);orbit.zoomToCursor=true;orbit.minDistance=.003;orbit.maxDistance=8;orbit.enableDamping=false;orbit.screenSpacePanning=true;
   try{const saved=JSON.parse(localStorage.getItem(CAMERA_3D_KEY)||'null') as {p:number[];t:number[]}|null;
    if(saved&&[...saved.p,...saved.t].length===6&&[...saved.p,...saved.t].every(Number.isFinite)){perspective.position.set(saved.p[0],saved.p[1],saved.p[2]);orbit.target.set(saved.t[0],saved.t[1],saved.t[2]);}}catch{/* storage optional */}
   orbit.update();controls=orbit;
  }else{
   ortho.position.set(0,0,5);
   const map=new MapControls(ortho,renderer.domElement);map.enableRotate=false;map.screenSpacePanning=true;map.zoomToCursor=true;map.minZoom=.6;map.maxZoom=6000;map.enableDamping=false;
   try{const saved=JSON.parse(localStorage.getItem(CAMERA_KEY)||'null') as {x:number;y:number;zoom:number}|null;
    if(saved&&[saved.x,saved.y,saved.zoom].every(Number.isFinite)){ortho.position.set(saved.x,saved.y,5);map.target.set(saved.x,saved.y,0);ortho.zoom=saved.zoom;}}catch{/* storage optional */}
   controls=map;
  }
  const material=new THREE.ShaderMaterial({vertexShader:VERTEX,fragmentShader:FRAGMENT,transparent:true,depthTest:false,uniforms:{uDpr:{value:dpr}}});
  const points=new THREE.Points(new THREE.BufferGeometry(),material);points.renderOrder=1;scene.add(points);
  const lineMaterial=new THREE.LineBasicMaterial({vertexColors:true,transparent:true,opacity:.75,depthTest:false});
  const lines=new THREE.LineSegments(new THREE.BufferGeometry(),lineMaterial);lines.renderOrder=0;lines.visible=linksRef.current;scene.add(lines);
  // The hovered record's own links, drawn bright over the faded rest.
  const focusMaterial=new THREE.LineBasicMaterial({vertexColors:true,transparent:true,opacity:1,depthTest:false});
  const focus=new THREE.LineSegments(new THREE.BufferGeometry(),focusMaterial);focus.renderOrder=0;scene.add(focus);let focusId='';
  let width=1,height=1,frame=0,debounce=0,request:AbortController|null=null,generation=0;
  // One frame per change, however many events ask for it. The counts of what is on screen follow a move a few times a second.
  const render=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;renderer.render(scene,camera);placeLabels();});};
  let counting=0;const countSoon=()=>{counting||=window.setTimeout(()=>{counting=0;countOnScreen(drawnRef.current);},150);};
  applyLinks.current=visible=>{lines.visible=visible;focus.visible=visible;countOnScreen(drawnRef.current);render();};
  const resize=()=>{width=Math.max(1,box.clientWidth);height=Math.max(1,box.clientHeight);renderer.setSize(width,height,false);const aspect=width/height;
   if(three){perspective.aspect=aspect;perspective.updateProjectionMatrix();}
   else{const half=1.12;ortho.left=-half*Math.max(1,aspect);ortho.right=half*Math.max(1,aspect);ortho.top=half*Math.max(1,1/aspect);ortho.bottom=-half*Math.max(1,1/aspect);ortho.updateProjectionMatrix();}
   render();schedule();};
  // The part of the meaning square on screen. In 3D it is the footprint around the orbit centre at the camera's
  // distance (padded by the request), so the same bounded tiles serve both views.
  const viewBox=()=>{
   if(three){const target=(controls as OrbitControls).target,d=perspective.position.distanceTo(target),half=d*Math.tan(THREE.MathUtils.degToRad(perspective.fov/2))*Math.max(1,perspective.aspect)*1.1;
    return {x0:target.x-half,x1:target.x+half,y0:target.y-half,y1:target.y+half,w:2*half};}
   const w=(ortho.right-ortho.left)/ortho.zoom,h=(ortho.top-ortho.bottom)/ortho.zoom;return {x0:ortho.position.x-w/2,x1:ortho.position.x+w/2,y0:ortho.position.y-h/2,y1:ortho.position.y+h/2,w};};
  const toScreen=(x:number,y:number,z=0)=>{const v=new THREE.Vector3(x,y,z*lift).project(camera);return {sx:(v.x+1)/2*width,sy:(1-v.y)/2*height,behind:v.z>1};};
  const show=(next:Drawn)=>{
   // Denser clusters draw brighter, so structure reads even where one record type dominates.
   const most=next.mode==='cells'?Math.max(1,...next.cells.map(cell=>cell.count)):1;
   const items=next.mode==='cells'?next.cells.map(cell=>({x:cell.x,y:cell.y,z:cell.z,kind:dominant(cell.kinds),size:Math.min(38,7+Math.sqrt(cell.count)*1.6),ring:1,light:.45+.75*Math.sqrt(cell.count/most)}))
    :next.records.map(record=>({x:record.x,y:record.y,z:record.z,kind:record.kind,size:7,ring:0,light:1}));
   const n=items.length,position=new Float32Array(n*3),tint=new Float32Array(n*3),size=new Float32Array(n),ring=new Float32Array(n);
   items.forEach((item,k)=>{position.set([item.x,item.y,item.z*lift],k*3);const c=color(item.kind).multiplyScalar(item.light);tint.set([c.r,c.g,c.b],k*3);size[k]=item.size;ring[k]=item.ring;});
   const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(position,3));geometry.setAttribute('tint',new THREE.BufferAttribute(tint,3));
   geometry.setAttribute('size',new THREE.BufferAttribute(size,1));geometry.setAttribute('ring',new THREE.BufferAttribute(ring,1));
   points.geometry.dispose();points.geometry=geometry;
   // Lines: between clusters, brighter for more relationships; between records, one per relationship. Amber marks
   // a reported cause (most of a cluster pair's links, or the record link itself).
   const segments:number[]=[],colors:number[]=[];
   const segment=(a:{x:number;y:number;z:number},b:{x:number;y:number;z:number},c:THREE.Color)=>{segments.push(a.x,a.y,a.z*lift,b.x,b.y,b.z*lift);colors.push(c.r,c.g,c.b,c.r,c.g,c.b);};
   if(next.mode==='cells'){
    // The strongest pairs only (the server orders them), faint, so clusters stay readable under their links.
    const n2=1<<next.level,byKey=new Map(next.cells.map(cell=>[cell.cx*n2+cell.cy,cell])),shown=next.links.slice(0,CLUSTER_LINKS),strongest=Math.max(1,...shown.map(link=>link.count));
    for(const link of shown){const a=byKey.get(link.a),b=byKey.get(link.b);if(!a||!b)continue;
     const base=link.causal*2>=link.count?CAUSAL_COLOR.clone():color(dominant(a.kinds)).lerp(color(dominant(b.kinds)),.5).lerp(LINK_COLOR,.5);
     segment(a,b,base.multiplyScalar(.1+.55*Math.sqrt(link.count/strongest)));}
   }else{
    // Many records in view: links fade to context (hover a record to see its own); reported causes stay clear.
    const byId=new Map(next.records.map(record=>[record.id,record])),fade=next.records.length>400?.22:next.records.length>150?.42:.75;
    for(const link of next.links){const a=byId.get(link.source),b=byId.get(link.target);if(a&&b)segment(a,b,CAUSAL.has(link.type)?CAUSAL_COLOR.clone().multiplyScalar(link.model?.6:.9):LINK_COLOR.clone().multiplyScalar(link.model?fade*.45:fade));}
   }
   focusId='';focus.geometry.dispose();focus.geometry=new THREE.BufferGeometry();
   const lineGeometry=new THREE.BufferGeometry();lineGeometry.setAttribute('position',new THREE.Float32BufferAttribute(segments,3));lineGeometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
   lines.geometry.dispose();lines.geometry=lineGeometry;
   // The ref is set here, not after React re-renders, so labels placed on the next frame see this data.
   drawnRef.current=next;setDrawn(next);countOnScreen(next);setHover(null);render();
  };
  // Clusters far out, records once few enough are in view; only the newest request may draw.
  const load=async()=>{
   const view=viewBox(),pad=.25,box2={x0:view.x0-view.w*pad,x1:view.x1+view.w*pad,y0:view.y0-view.w*pad,y1:view.y1+view.w*pad};
   const level=Math.max(0,Math.min(MAX_LEVEL,Math.round(Math.log2(2*width/(view.w*CELL_PX)))));
   request?.abort();const owner=new AbortController();request=owner;const mine=++generation;
   const query=(mode:string)=>new URLSearchParams({mode,level:String(level),...Object.fromEntries(Object.entries(box2).map(([k,v])=>[k,String(v)]))});
   try{
    const cells=await getJson<{cells:Cell[];links?:CellLink[];linksAvailable?:boolean}>('/api/world-memory/graph-tiles?'+query('cells'),owner.signal);
    const total=cells.cells.reduce((sum,cell)=>sum+cell.count,0);
    if(total<=RECORDS_AT&&total>0){const records=await getJson<{records:Rec[];truncated:boolean;links?:RecLink[];linksTruncated?:boolean}>('/api/world-memory/graph-tiles?'+query('records'),owner.signal);
     if(mine===generation)show({mode:'records',records:records.records,truncated:records.truncated,links:records.links||[],linksTruncated:Boolean(records.linksTruncated)});}
    else if(mine===generation)show({mode:'cells',cells:cells.cells,level,links:cells.links||[],linksAvailable:cells.linksAvailable!==false});
    setError('');
   }catch(reason){if(!owner.signal.aborted)setError(reason instanceof Error?reason.message:'This part of Memory could not be read.');}
  };
  // What the summary reports is what is on screen, not the padded area requested around it.
  const countOnScreen=(current:Drawn|null)=>{if(!current)return;const v=viewBox(),inside=(x:number,y:number)=>x>=v.x0&&x<=v.x1&&y>=v.y0&&y<=v.y1;
   const shownLinks=lines.visible?(current.mode==='cells'?Math.min(CLUSTER_LINKS,current.links.length):current.links.length):0;
   let clusters=0,records=0;
   if(current.mode==='cells'){for(const cell of current.cells)if(inside(cell.x,cell.y)){clusters+=1;records+=cell.count;}}else for(const record of current.records)if(inside(record.x,record.y))records+=1;
   setOnScreen(old=>old&&old.clusters===clusters&&old.records===records&&old.links===shownLinks?old:{clusters,records,links:shownLinks});};
  const schedule=()=>{window.clearTimeout(debounce);debounce=window.setTimeout(()=>void load(),140);};
  const save=()=>{try{
   if(three){const t=(controls as OrbitControls).target;localStorage.setItem(CAMERA_3D_KEY,JSON.stringify({p:[perspective.position.x,perspective.position.y,perspective.position.z],t:[t.x,t.y,t.z]}));}
   else localStorage.setItem(CAMERA_KEY,JSON.stringify({x:ortho.position.x,y:ortho.position.y,zoom:ortho.zoom}));}catch{/* storage optional */}};
  controls.addEventListener('change',()=>{render();schedule();countSoon();});controls.addEventListener('end',save);
  // Labels: the largest clusters, or the records when few, never overlapping.
  // The names are chosen once for each part that is read; a frame only moves them, and makes one when it first shows.
  let named:Drawn|null=null,candidates:Array<{x:number;y:number;z:number;text:string;sub:string;label?:HTMLElement}>=[];
  const placeLabels=()=>{
   const layer=labelLayer.current,current=drawnRef.current;if(!layer)return;if(!current){layer.replaceChildren();return;}
   if(current!==named){named=current;layer.replaceChildren();candidates=current.mode==='cells'?[...current.cells].sort((a,b)=>b.count-a.count).slice(0,24).map(cell=>({x:cell.x,y:cell.y,z:cell.z,text:cell.top.label,sub:`${cell.count.toLocaleString()} records`}))
    :current.records.length<=80?current.records.map(record=>({x:record.x,y:record.y,z:record.z,text:record.label,sub:typeLabel(record.kind)})):[];}
   const shown=new Set<HTMLElement>();
   const taken:Array<{l:number;t:number;r:number;b:number}>=[];
   for(const item of candidates){
    const {sx,sy,behind}=toScreen(item.x,item.y,item.z);if(behind||sx<0||sy<0||sx>width||sy>height)continue;
    // The name is written in full: past 260 px it goes on in the next line (neuralTileMap.css), so its box is as high as its lines.
    const long=item.text.length*6.2,w=Math.min(260,long+16),rect={l:sx+10,t:sy-10,r:sx+10+w,b:sy+8+14*Math.ceil(long/244)};
    // Spread labels over the map: no overlap, and at least 130 px between the points they name.
    if(taken.some(o=>rect.l<o.r&&rect.r>o.l&&rect.t<o.b&&rect.b>o.t||Math.hypot(o.l-rect.l,o.t-rect.t)<130))continue;taken.push(rect);
    const label=item.label||=((title,sub,box)=>{title.textContent=item.text;sub.textContent=item.sub;box.className='neural-tile-label';box.append(title,sub);return box;})(document.createElement('strong'),document.createElement('small'),document.createElement('div'));
    label.style.transform=`translate(${rect.l}px,${rect.t}px)`;shown.add(label);if(!label.isConnected)layer.append(label);
    if(taken.length>=10)break;
   }
   for(const label of Array.from(layer.children))if(!shown.has(label as HTMLElement))label.remove();
  };
  const nearest=(event:PointerEvent)=>{
   const current=drawnRef.current;if(!current)return null;const bounds=renderer.domElement.getBoundingClientRect(),px=event.clientX-bounds.left,py=event.clientY-bounds.top;
   let best:{d:number;cell?:Cell;record?:Rec}|null=null;
   const consider=(x:number,y:number,z:number,radius:number,hit:{cell?:Cell;record?:Rec})=>{const {sx,sy,behind}=toScreen(x,y,z),d=Math.hypot(sx-px,sy-py);if(!behind&&d<=radius&&(!best||d<best.d))best={d,...hit};};
   if(current.mode==='cells')for(const cell of current.cells)consider(cell.x,cell.y,cell.z,Math.max(8,(7+Math.sqrt(cell.count)*1.6)/2+3),{cell});
   else for(const record of current.records)consider(record.x,record.y,record.z,8,{record});
   return best as {d:number;cell?:Cell;record?:Rec}|null;
  };
  const linksOf=(id:string)=>{const current=drawnRef.current;if(current?.mode!=='records')return {all:0,model:0};const own=current.links.filter(link=>link.source===id||link.target===id);return {all:own.length,model:own.filter(link=>link.model).length};};
  const highlight=(id:string)=>{if(id===focusId)return;focusId=id;const current=drawnRef.current;const segments:number[]=[],colors:number[]=[];
   if(id&&current?.mode==='records'){const byId=new Map(current.records.map(record=>[record.id,record]));
    for(const link of current.links){if(link.source!==id&&link.target!==id)continue;const a=byId.get(link.source),b=byId.get(link.target);if(!a||!b)continue;
     // Model-extracted, unconfirmed links stay dimmer than identifier, membership and confirmed links.
     const c=CAUSAL.has(link.type)?CAUSAL_COLOR.clone().multiplyScalar(link.model?.65:1):new THREE.Color(link.model?'#6f8296':'#9fd0f0');segments.push(a.x,a.y,a.z*lift,b.x,b.y,b.z*lift);colors.push(c.r,c.g,c.b,c.r,c.g,c.b);}}
   const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(segments,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
   focus.geometry.dispose();focus.geometry=geometry;render();};
  const move=(event:PointerEvent)=>{const hit=nearest(event);highlight(hit?.record?.id||'');if(!hit){setHover(null);renderer.domElement.style.cursor='';return;}renderer.domElement.style.cursor='pointer';
   const {all:count,model}=hit.record?linksOf(hit.record.id):{all:0,model:0};
   setHover({x:event.offsetX,y:event.offsetY,text:hit.cell?`${hit.cell.count.toLocaleString()} records · mostly ${typeLabel(dominant(hit.cell.kinds)).toLowerCase()} · e.g. ${hit.cell.top.label}`
    :`${hit.record!.label} · ${typeLabel(hit.record!.kind)}${count?` · ${count} relationship${count===1?'':'s'} in view${model?` (${model} extracted by a model, unconfirmed)`:''}`:''}`});};
  let downAt:number[]=[];
  const down=(event:PointerEvent)=>{downAt=[event.clientX,event.clientY];};
  const up=(event:PointerEvent)=>{if(Math.hypot(event.clientX-downAt[0],event.clientY-downAt[1])>4)return;const hit=nearest(event);if(!hit)return;
   if(hit.record){setSelected({id:hit.record.id,label:hit.record.label,kind:hit.record.kind});return;}
   // A cluster opens closer: the operator asked for it, so this is the one camera move the view makes.
   const cell=hit.cell!;
   if(three){const orbit=controls as OrbitControls,next=new THREE.Vector3(cell.x,cell.y,cell.z*lift),offset=perspective.position.clone().sub(orbit.target).multiplyScalar(.35);
    orbit.target.copy(next);perspective.position.copy(next.clone().add(offset));orbit.update();}
   else{ortho.position.set(cell.x,cell.y,5);(controls as MapControls).target.set(cell.x,cell.y,0);ortho.zoom=Math.min((controls as MapControls).maxZoom,ortho.zoom*3);ortho.updateProjectionMatrix();controls.update();}
   save();render();schedule();};
  const leave=()=>{setHover(null);highlight('');};
  renderer.domElement.addEventListener('pointermove',move);renderer.domElement.addEventListener('pointerdown',down);renderer.domElement.addEventListener('pointerup',up);renderer.domElement.addEventListener('pointerleave',leave);
  const observer=new ResizeObserver(resize);observer.observe(box);resize();
  drawing.current={renderer,size:()=>({width:box.clientWidth,height:box.clientHeight}),draw:()=>renderer.render(scene,camera)};
  return()=>{drawing.current=null;observer.disconnect();request?.abort();window.clearTimeout(debounce);window.clearTimeout(counting);cancelAnimationFrame(frame);controls.dispose();points.geometry.dispose();material.dispose();lines.geometry.dispose();lineMaterial.dispose();focus.geometry.dispose();focusMaterial.dispose();renderer.dispose();renderer.domElement.remove();
   applyLinks.current=()=>{};
   renderer.domElement.removeEventListener('pointermove',move);renderer.domElement.removeEventListener('pointerdown',down);renderer.domElement.removeEventListener('pointerup',up);renderer.domElement.removeEventListener('pointerleave',leave);};
 },[ready,dim]);

 const linkNote=!drawn||!view.links?'':drawn.mode==='cells'?(drawn.linksAvailable?'':' · links between clusters are not shown at this zoom (too many)'):(drawn.linksTruncated?' (more links nearby; zoom in)':'');
 const summary=!drawn||!onScreen?'':(drawn.mode==='cells'?`${onScreen.clusters.toLocaleString()} clusters in view · ${onScreen.records.toLocaleString()} records`
  :`${onScreen.records.toLocaleString()} records in view${drawn.truncated?' (more nearby; zoom in)':''}`)+(view.links?` · ${onScreen.links.toLocaleString()} link${onScreen.links===1?'':'s'}`:'')+linkNote;
 const help=dim==='3d'?'Drag to orbit, right-drag to move, scroll to zoom, click a cluster to open it.':'Drag to move, scroll to zoom, click a cluster to open it.';
 return <div className="neural-tile-map" data-testid="whole-memory-map" data-mode={drawn?.mode} data-dim={dim} data-links={view.links&&drawn?drawn.links.length:0} data-count={drawn?(drawn.mode==='cells'?drawn.cells.length:drawn.records.length):0}>
  <div ref={holder} className="neural-tile-canvas" role="img" aria-label={`Whole Memory map, ${dim==='3d'?'3D':'2D'}. ${summary}`}/>
  <div ref={labelLayer} className="neural-tile-labels" aria-hidden="true"/>
  {ready&&<div className="neural-tile-tools" role="toolbar" aria-label="Whole Memory view">
   <div className="neural-tile-segment" role="group" aria-label="Dimensions">
    <button type="button" aria-pressed={dim==='2d'} onClick={()=>choose({dim:'2d'})}>2D</button>
    <button type="button" aria-pressed={dim==='3d'} onClick={()=>choose({dim:'3d'})}>3D</button>
   </div>
   <button type="button" className="neural-tile-toggle" aria-pressed={view.links} onClick={()=>choose({links:!view.links})} title="Lines are recorded relationships; amber marks a reported cause; dimmer lines were extracted by a model and are not yet confirmed.">Links</button>
  </div>}
  {hover&&<div className="neural-tile-hover" style={{transform:`translate(${hover.x+14}px,${hover.y+14}px)`}}>{hover.text}</div>}
  {!ready&&status?.needs==='vectors'&&!error&&<div className="neural-tile-state neural-tile-waiting" role="status">
   <strong>Whole Memory places records by meaning</strong>
   <span>It needs meaning vectors for at least {status.vectorsNeeded||8} sampled records; {status.vectorsFound?`${status.vectorsFound} found so far`:'none are indexed yet'}. In Unified Files, choose Meaning, open Search settings and turn meaning search on. This view fills in by itself once records are indexed. The graph view works without it.</span>
  </div>}
  {!ready&&!(status?.needs==='vectors'&&!error)&&<div className="neural-tile-state" role="status">{error||(status?.state==='building'||status?.state==='empty'?`Placing ${status?.positioned?status.positioned.toLocaleString()+' ':''}records by meaning${status?.progress?` · ${Math.round(status.progress*100)}%`:'…'}`:'Opening whole Memory…')}</div>}
  {ready&&<p className="neural-tile-summary" role="status">{error||summary||'Reading this part of Memory…'}{status?.unpositioned?` · ${status.unpositioned.toLocaleString()} without a meaning vector are not placed`:''}{status?.state==='building'?' · updating':status?.state==='stale'?' · new records waiting to be placed':''}<span title={status?.basis}> · Position: similar meaning.{view.links?' Lines: recorded relationships (amber: a reported cause).':''}</span><span> · {help}</span></p>}
  {selected&&<aside className="neural-tile-record" aria-label="Selected record"><header><div><small>{typeLabel(selected.kind)}</small><h3>{selected.label}</h3></div><button type="button" aria-label="Close record" onClick={()=>setSelected(null)}><X size={15}/></button></header>
   <Suspense fallback={<p role="status">Reading record…</p>}><CanonicalRecordDetails sourceExportHost="neural-map" key={selected.id} id={selected.id} onNavigate={id=>setSelected({id,label:'Linked record',kind:'other'})}/></Suspense></aside>}
 </div>;
}
