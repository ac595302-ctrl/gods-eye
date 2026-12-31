import {MEMORY_RECORD_TYPES,memoryGraphRecordType,memoryRecordShortLabel} from '../../../shared/memoryRecordPresentation';
import {neuralNodeCaption} from './neuralNodeCaption';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { Camera, Vector3 } from 'three';
import { FileText, Network } from 'lucide-react';
import type { Entity } from '../../../store/useEntityStore';
import { neuralNodePreview } from '../runtime/nodePreview';
import './neuralFocusLabels.css';
import { useNeuralOverlayBounds, overlapsOverlay } from './neuralOverlayBounds';
import { useMapUnderNames } from './mapUnderNames';
import {INSIDE_SLOT,placeNeuralLabels,spreadCaptionCandidates,type LabelAnchor} from './neuralLabelPlacement';
import {TOKEN_SIZE,crowdedSmallest,tokenDepth,tokenFar,tokenLead,tokenPictures,tokenRadius,tokenSmallestPx,tokenViewDepth,tokenWeight} from './neuralNodeTokens';
import {NAME_DISC,nameDisc,nameDiscType,type NameDisc} from './neuralNameDisc';
import {neuralNodePicture} from './neuralNodePictures';
import {clusterNameBoxes} from './neuralCommunityNames';
import {missingPicturesVersion,pictureMissing,subscribeMissingPictures} from './neuralTokenAtlas';
import {TOKEN_SIGNS} from './tokenSigns';
import type {MemoryRecordType} from '../../../shared/memoryRecordPresentation';
import type {NeuralStoryLayout,StoryLabelSize,StorySceneNode} from './neuralStoryLayout';

export type StoryNode = { id: string; name?: string; type?: string; color?: string; entity?: Entity; val?:number; x?: number; y?: number; z?: number };
export type NeuralFocusLabelsHandle = { update(camera: Camera): void };
const endpoint = (value: unknown) => String(value && typeof value === 'object' ? (value as {id?: string}).id : value);
type RelationLink = { source?: unknown; target?: unknown; label?: string; isVisualAffinity?: boolean; connection?: { label?: string } };
/** The chosen record's connections that carry a relation name (owner, 12 Dec 2026: connections must read). At most 16. */
const RELATION_NAMES = 16, SAME_NAME = 3;
/** In a crowded view a name goes inside its node when the node is this much of the disc the name needs, and leaves it
 * below the second share (the margin keeps a moving view still). */
const LEADS_ENTER = .8, LEADS_LEAVE = .68;
export function chosenRelationNames(links: readonly unknown[], chosen: string | undefined) {
  const named: { link: RelationLink; text: string }[] = [];
  if (!chosen) return named;
  for (const raw of links) {
    const link = raw as RelationLink;
    if (link.isVisualAffinity || (endpoint(link.source) !== chosen && endpoint(link.target) !== chosen)) continue;
    const text = String(link.connection?.label || link.label || '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    // One relation name repeated on every spoke of a busy record ("mentions" × 19) is noise: each name at most 3 times.
    if (text && named.filter(entry => entry.text === text).length < SAME_NAME) named.push({ link, text });
    if (named.length >= RELATION_NAMES) break;
  }
  return named;
}
/** A name's second line (owner, 12 Dec 2026, with a reference picture: each name with its kind under it): the record's
 * type in one word, or for a source its publisher. */
function labelKind(node: StoryNode) {
  const type = memoryGraphRecordType(String(node.entity?.type || ''), node.entity?.metadata?.worldMemoryRecordType);
  if (node.entity && (type === 'source' || node.entity.type === 'document')) { const publisher = neuralNodePreview(node.entity).publisher; if (publisher) return publisher; }
  return MEMORY_RECORD_TYPES[type].label.split(' / ')[0];
}
/** A line's width in the type a name has inside its node, measured once per text on one shared canvas. */
let measuring: { context: CanvasRenderingContext2D; widths: Map<string, number> } | null | undefined;
function measureDiscLine(text: string) {
  if (measuring === undefined) {
    const context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (context) context.font = `${NAME_DISC.weight} ${NAME_DISC.font}px ${getComputedStyle(document.body).fontFamily}`;
    measuring = context ? { context, widths: new Map() } : null;
  }
  if (!measuring) return Infinity;
  let width = measuring.widths.get(text);
  if (width === undefined) { width = measuring.context.measureText(text).width; if (measuring.widths.size > 4000) measuring.widths.clear(); measuring.widths.set(text, width); }
  return width;
}
/** The name a label shows: the record's caption, or its short form on the map's compact captions. */
function labelCaption(node: StoryNode, compact?: boolean) {
  const full = neuralNodeCaption(node);
  return compact ? memoryRecordShortLabel({ label: full, kind: '', metadata: node.entity?.metadata }, 240) : full;
}
const recordType = (node: StoryNode) => memoryGraphRecordType(String(node.type || node.entity?.type || ''), node.entity?.metadata?.worldMemoryRecordType);
const placedAt = (value: unknown): value is { x: number; y: number; z: number } => Boolean(value && typeof value === 'object' && ['x', 'y', 'z'].every(axis => Number.isFinite((value as Record<string, unknown>)[axis])));

/** Written only when it changed: a map that turns places up to 140 names in each frame, and most of these stay the same. */
const mark = (element: HTMLElement, name: string, value: string) => { if (element.dataset[name] !== value) element.dataset[name] = value; };
const showName = (element: HTMLElement | SVGElement, shown: boolean) => { const value = shown ? 'visible' : 'hidden'; if (element.style.visibility !== value) element.style.visibility = value; };

/** Small DOM labels follow the actual 3D camera; no extra animation loop or photo catalogue. */
export default forwardRef<NeuralFocusLabelsHandle, {
  nodes: unknown[]; links: unknown[]; focusedNodeIds?: readonly string[]; selectedNodeId?: string;
  compactSelectedLabel?: boolean; compactCaptions?:boolean;
  storyLayout?:NeuralStoryLayout;
  onStoryLabelSizes?:(sizes:Record<string,StoryLabelSize>)=>void;
  width: number; height: number; renderWidth?: number; onNodeClick(node: unknown): void; onNodeHover(node: unknown): void;
}>(function NeuralFocusLabels(props, ref) {
  const elements = useRef(new Map<string, HTMLButtonElement>());
  const root = useRef<HTMLDivElement>(null);
  useMapUnderNames(root);
  const exclusions = useNeuralOverlayBounds(root, false, { size: `${props.width}x${props.height}` });
  const sides=useRef(new Map<string,number>());
  // What the last placement showed (each name, and whether it was short), and whether names were inside their nodes.
  const shownBefore=useRef(new Map<string,boolean>()),namesInside=useRef(false),wasInside=useRef(new Set<string>());
  const leaders=useRef(new Map<string,SVGLineElement>());
  const sizes=useRef(new Map<string,{width:number;height:number}>());
  /** Each name's kind line height (its second line), for the one-line form. */
  const kindHeights=useRef(new Map<string,number>());
  const lastCamera = useRef<Camera | null>(null);
  const relationElements = useRef(new Map<number, HTMLSpanElement>());
  const relations = useMemo(() => props.focusedNodeIds?.length && !props.storyLayout ? chosenRelationNames(props.links, props.selectedNodeId) : [],
    [props.links, props.selectedNodeId, props.focusedNodeIds, props.storyLayout]);
  // While a record is chosen, the names of records it is not linked to step back, as their tokens do.
  const linked = useMemo(() => {
    const chosen = props.selectedNodeId;
    if (!chosen || props.storyLayout) return null;
    const ids = new Set([chosen]);
    for (const raw of props.links) { const link = raw as RelationLink, a = endpoint(link.source), b = endpoint(link.target); if (a === chosen) ids.add(b); else if (b === chosen) ids.add(a); }
    return ids;
  }, [props.links, props.selectedNodeId, props.storyLayout]);
  const [failedImage, setFailedImage] = useState('');
  const ranked = useMemo(() => {
    if (!props.focusedNodeIds?.length) return [];
    const ids = new Set(props.focusedNodeIds), rank=new Map(props.focusedNodeIds.map((id,index)=>[id,index])), degree = new Map<string, number>();
    for (const raw of props.links) {
      const link = raw as {source?: unknown; target?: unknown};
      const a = endpoint(link.source), b = endpoint(link.target);
      if (ids.has(a) && ids.has(b)) { degree.set(a, (degree.get(a) || 0) + 1); degree.set(b, (degree.get(b) || 0) + 1); }
    }
    return (props.nodes as StoryNode[]).filter(node => ids.has(String(node.id))).sort((a, b) =>
      Number(b.id === props.selectedNodeId) - Number(a.id === props.selectedNodeId) ||
      // Subjects are named before the sources that mention them.
      Number(a.entity?.type === 'document') - Number(b.entity?.type === 'document') ||
      (rank.get(a.id)!-rank.get(b.id)!) || (degree.get(b.id) || 0) - (degree.get(a.id) || 0) || a.id.localeCompare(b.id));
  }, [props.nodes, props.links, props.focusedNodeIds, props.selectedNodeId]);
  // The map has at most 140 DOM captions. Choose a balanced set of visible
  // candidates after the camera rests, without re-rendering names on each move.
  const [inView, setInView] = useState<{ ranked: StoryNode[]; labels: StoryNode[] } | null>(null);
  const restTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scanTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {clearTimeout(restTimer.current);clearTimeout(scanTimer.current);}, []);
  const labels = useMemo(() => {
    if (ranked.length <= 140 || props.storyLayout || inView?.ranked !== ranked) return ranked.slice(0, 140);
    return inView.labels;
  }, [ranked, inView, props.storyLayout]);
  // Named things with no picture of their own carry their name inside their node (owner, 12 Dec 2026), on a map that
  // shows pictures (a larger map shows type signs only and keeps names beside its nodes). So does one whose picture
  // turned out not to exist; one still loading keeps its sign until the answer comes.
  const missingVersion = useSyncExternalStore(subscribeMissingPictures, missingPicturesVersion, missingPicturesVersion);
  const discs = useMemo(() => {
    const found = new Map<string, NameDisc & { type: MemoryRecordType; color: string }>();
    if (props.storyLayout || !tokenPictures(props.nodes.length)) return found;
    for (const node of labels) {
      const type = recordType(node);
      if (!node.entity || node.entity.type === 'document' || !nameDiscType(type)) continue;
      const picture = neuralNodePicture(node.entity, type);
      if (picture && !pictureMissing(picture.key)) continue;
      const disc = nameDisc(labelCaption(node, props.compactCaptions), measureDiscLine);
      if (disc) found.set(node.id, { ...disc, type, color: node.color || MEMORY_RECORD_TYPES[type].color });
    }
    return found;
    // missingVersion: a picture found missing since.
  }, [labels, props.storyLayout, props.compactCaptions, props.nodes.length, missingVersion]);
  // The size each named record's token has for its kind, its picture and its place in the map, as the token layer draws it.
  const lead = useMemo(() => tokenLead(props.links), [props.links]);
  const weights = useMemo(() => {
    const pictures = tokenPictures(props.nodes.length), found = new Map<string, number>();
    for (const node of labels) {
      const type = recordType(node), picture = pictures ? neuralNodePicture(node.entity, type) : null;
      found.set(node.id, tokenWeight(type, Boolean(picture && !pictureMissing(picture.key))) * (lead.get(String(node.id)) ?? 1));
    }
    return found;
  }, [labels, lead, props.nodes.length, missingVersion]);
  const chooseInView = useCallback((camera: Camera, width: number, height: number) => {
    if (ranked.length <= 140 || props.storyLayout) return;
    const candidates: {id:string;x:number;y:number;node:StoryNode}[] = [], point = new Vector3(), renderWidth = props.renderWidth ?? width;
    const consider=(node:StoryNode)=>{
      if(!Number.isFinite(node.x)||!Number.isFinite(node.y)||!Number.isFinite(node.z))return;
      point.set(node.x!, node.y!, node.z!).project(camera);
      const x = width / 2 + point.x * renderWidth / 2, y = (1 - point.y) * height / 2;
      if (point.z < -1 || point.z > 1 || x < 0 || x > width || y < 0 || y > height)return;
      candidates.push({id:node.id,x,y,node});
    };
    for (const node of ranked)consider(node);
    const publish=()=>{
      const ids=spreadCaptionCandidates(candidates,140,props.selectedNodeId);
      const visible=candidates.filter(candidate=>ids.has(candidate.id)).map(candidate=>candidate.node);
      const selected=ranked.find(node=>node.id===props.selectedNodeId);
      if(selected&&!ids.has(selected.id))visible.unshift(selected);
      const labels=visible.slice(0,140);
      setInView(current=>current?.ranked===ranked&&current.labels.length===labels.length&&current.labels.every((node,i)=>node===labels[i])?current:{ranked,labels});
    };
    if(!props.compactCaptions||ranked.length===props.nodes.length||candidates.length>=140){publish();return;}
    // When zoomed into an overview, less-connected records outside the global
    // rank window must become eligible. Only scan on rest, in cancellable chunks;
    // keep the same 140 DOM labels and a bounded set of nearby candidates.
    const known=new Set(ranked.map(node=>node.id));let cursor=0;
    const scan=()=>{
      const end=Math.min(props.nodes.length,cursor+1500);
      for(;cursor<end&&candidates.length<512;cursor++){
        const node=props.nodes[cursor] as StoryNode;
        if(!known.has(node.id))consider(node);
      }
      if(cursor<props.nodes.length&&candidates.length<512)scanTimer.current=setTimeout(scan,0);
      else publish();
    };
    scan();
  }, [ranked, props.storyLayout, props.renderWidth, props.selectedNodeId,props.compactCaptions,props.nodes]);
  useLayoutEffect(()=>{const live=new Set(labels.map(node=>node.id));for(const id of sides.current.keys())if(!live.has(id))sides.current.delete(id);for(const id of sizes.current.keys())if(!live.has(id))sizes.current.delete(id);for(const id of kindHeights.current.keys())if(!live.has(id))kindHeights.current.delete(id);},[labels]);
  // The measuring below outlives a change of the map's size: it must place the names with the size of now. With the one of
  // its own render, names jumped to the old width's places when a panel opened beside the map (19 Dec 2026).
  const placeNow=useRef<(camera:Camera)=>void>(()=>{});
  useLayoutEffect(()=>{
    // A name shown without its kind line keeps that line out of the flow, still measured: the stored size is always the
    // whole name's, so the choice between the two forms does not change its own input.
    // A name shown inside its node keeps the size measured for it beside its node: the disc's size is its own.
    const measure=()=>{const measured:Record<string,StoryLabelSize>={};for(const [id,element] of elements.current){if(element.dataset.labelInside==='true')continue;const kind=element.querySelector<HTMLElement>('.neural-label-kind'),kindHeight=kind?.offsetHeight||0,compact=element.dataset.labelCompact==='true';
        const size={width:Math.max(element.offsetWidth,compact&&kind?kind.offsetWidth:0),height:element.offsetHeight+(compact?kindHeight:0)};sizes.current.set(id,size);kindHeights.current.set(id,kindHeight);measured[id]=size;}
      for(const [index,element] of relationElements.current)sizes.current.set('relation:'+index,{width:element.offsetWidth,height:element.offsetHeight});
      if(props.storyLayout)props.onStoryLabelSizes?.(measured);if(lastCamera.current)placeNow.current(lastCamera.current);};
    const observer=new ResizeObserver(entries=>{if(!entries.every(entry=>(entry.target as HTMLElement).dataset.labelInside==='true'))measure();});elements.current.forEach(element=>observer.observe(element));relationElements.current.forEach(element=>observer.observe(element));measure();
    return()=>observer.disconnect();
  },[props.storyLayout?.leadId,labels,relations,props.onStoryLabelSizes]);
  const update = useCallback((camera: Camera) => {
    lastCamera.current = camera;
    // The height the map is drawn at, so a name cannot leave its node; the width is the visible stage's (the map may keep a
    // wider buffer while the sidebar moves).
    const width = exclusions.width || props.width, height = props.height || exclusions.height;
    const anchors:LabelAnchor[]=[], point = new Vector3();
    camera.updateMatrixWorld();
    // The tokens' smallest radius as last drawn for this camera: a crowded view draws them smaller (neuralNodeTokens.ts).
    const smallest = crowdedSmallest.get(camera) ?? tokenSmallestPx(props.nodes.length), middle = tokenViewDepth.get(camera) ?? 0;
    for (const node of labels) {
      const element = elements.current.get(node.id);
      if (!element) continue;
      const hide=()=>{showName(element,false);const line=leaders.current.get(node.id);if(line)showName(line,false);};
      if (![node.x, node.y, node.z].every(value => typeof value === 'number' && Number.isFinite(value))){hide();continue;}
      point.set(node.x!, node.y!, node.z!).project(camera);
      if (point.z < -1 || point.z > 1){hide();continue;}
      // The force renderer may retain a wider, centered buffer through sidebar
      // motion. Project in that buffer, then crop into the actual label viewport.
      const anchorX = width / 2 + point.x * (props.renderWidth ?? width) / 2, anchorY = (1 - point.y) * height / 2;
      const measured=sizes.current.get(node.id);if(!measured){hide();continue;}
      const w=measured.width,h=measured.height;
      const slot=(node as StorySceneNode).storyLabel;
      if(props.storyLayout&&slot){
        const depth=-new Vector3(node.x!,node.y!,node.z!).applyMatrix4(camera.matrixWorldInverse).z;
        const scale=height*camera.projectionMatrix.elements[5]/(2*Math.max(1,depth));
        const x=anchorX+slot.dx*scale,y=anchorY+slot.dy*scale;
        // Temporary hover media can cover captions, but never moves the scene.
        // Restore those captions in place when the preview closes.
        if(exclusions.boxes.some(box=>overlapsOverlay({x,y,width:w*scale,height:h*scale},box))){hide();continue;}
        element.style.transform=`translate3d(${x}px,${y}px,0) scale(${scale})`;
        showName(element,true);
        element.dataset.nodeX=String(anchorX);element.dataset.nodeY=String(anchorY);
        continue;
      }
      const e=camera.matrixWorldInverse.elements,depth=-(e[2]*node.x!+e[6]*node.y!+e[10]*node.z!+e[14]);
      const away=middle?depth/middle:1,weight=(weights.get(node.id)??1)*tokenDepth(away),radius=weight*Math.max(smallest,Math.min(TOKEN_SIZE.largestPx,tokenRadius(node.val)*height*camera.projectionMatrix.elements[5]/(2*Math.max(1,depth))))+2;
      // A far record's name steps back with its token, in steps of a tenth so a moving camera writes few styles.
      const far=String(Math.round(tokenFar(away)*10)/10);if(element.dataset.far!==far){element.dataset.far=far;element.style.setProperty('--far',far);}
      const kindHeight=kindHeights.current.get(node.id)||0;
      // A name inside its node: a disc never smaller than the node's own token, even when it is under the pointer (12% larger).
      const disc=discs.get(node.id);
      anchors.push({id:node.id,x:anchorX,y:anchorY,away:depth,radius,width:w,height:h,disc:disc?Math.max(disc.diameter,Math.ceil(2*(radius-2)*1.12)+4):undefined,compactHeight:kindHeight?h-kindHeight:undefined,anyside:node.id===props.selectedNodeId&&element.classList.contains('is-selected'),minor:node.entity?.type==='document'&&node.id!==props.selectedNodeId});
    }
    // The clusters' names are drawn in the map's own canvas, which may be wider than the stage (see above).
    const aside=(width-(props.renderWidth??width))/2,blocked=[...exclusions.boxes,...clusterNameBoxes.read(camera).map(box=>({...box,x:box.x+aside}))];
    // Pictured records keep their captions on an axis or in the disc. In dense,
    // symbol-only views a short leader can disambiguate a diagonal caption.
    const nearbyCorners=!tokenPictures(props.nodes.length);
    let placements=placeNeuralLabels(anchors,width,height,blocked,sides.current,shownBefore.current,{coverSmallDots:true,nearbyCorners});
    // Names go inside their nodes where most of the nodes in view have room for it. In a crowded view (most do not), only
    // the map's main subjects keep theirs: their tokens are already near a disc's size (tokenLead), so the disc reads as
    // the larger token it is. Every other name stays beside its node.
    const inView=(a:LabelAnchor)=>a.disc!==undefined&&a.x-a.disc/2>=8&&a.y-a.disc/2>=8&&a.x+a.disc/2<=width-8&&a.y+a.disc/2<=height-8;
    const wanted=anchors.filter(inView).length;
    // A margin each way (14 Dec 2026, "stuttering"): names move inside their nodes when 60% of those in view have room, and
    // back beside them only below 40%, so a view near the line does not switch every name back and forth.
    const insideShare=wanted?placements.filter(p=>p.inside).length/wanted:0;
    if(wanted&&insideShare<(namesInside.current?.4:.6))placements=placeNeuralLabels(anchors.map(a=>a.disc&&a.radius*2<a.disc*(wasInside.current.has(a.id)?LEADS_LEAVE:LEADS_ENTER)?{...a,disc:undefined}:a),width,height,blocked,sides.current,shownBefore.current,{coverSmallDots:true,nearbyCorners});
    namesInside.current=insideShare>=(namesInside.current?.4:.6);wasInside.current=new Set(placements.filter(p=>p.inside).map(p=>p.id));
    shownBefore.current=new Map(placements.map(p=>[p.id,p.compact]));
    // A name without a place this time goes; one that keeps its place is not hidden first.
    for(const anchor of anchors)if(!shownBefore.current.has(anchor.id)){showName(elements.current.get(anchor.id)!,false);const line=leaders.current.get(anchor.id);if(line)showName(line,false);}
    for(const p of placements){
      // The side, not the inside: a name that leaves its node returns to the side it had.
      if(!p.inside)sides.current.set(p.id,p.slot);
      const element=elements.current.get(p.id)!;
      mark(element,'labelInside',p.inside?'true':'false');
      if(p.inside)element.style.setProperty('--disc',p.width+'px');
      element.style.transform=`translate3d(${Math.round(p.x)}px,${Math.round(p.y)}px,0)`;mark(element,'labelUnder',p.slot===2?'true':'false');
      showName(element,true);mark(element,'labelSide',String(p.slot));mark(element,'labelOver',p.over?'true':'false');mark(element,'labelCompact',p.compact?'true':'false');
      const line=leaders.current.get(p.id),led=p.slot>=4&&p.slot!==INSIDE_SLOT;
      if(line)showName(line,led);
      if(line&&led){const x=Math.max(p.x,Math.min(p.anchorX,p.x+p.width)),y=Math.max(p.y,Math.min(p.anchorY,p.y+p.height));
       line.setAttribute('x1',String(p.anchorX));line.setAttribute('y1',String(p.anchorY));line.setAttribute('x2',String(x));line.setAttribute('y2',String(y));}

    }
    // A relation's name sits along its connection, upright, a little above the line, where the line is long enough and
    // no name or control is there.
    const shownBoxes=placements.map(p=>({x:p.x,y:p.y,width:p.width,height:p.height}));
    // ...and never on a named record's token.
    const tokenBoxes=anchors.map(anchor=>({x:anchor.x-anchor.radius,y:anchor.y-anchor.radius,width:anchor.radius*2,height:anchor.radius*2}));
    const screen=(at:{x:number;y:number;z:number})=>{point.set(at.x,at.y,at.z).project(camera);return point.z<-1||point.z>1?null:{x:width/2+point.x*(props.renderWidth??width)/2,y:(1-point.y)*height/2};};
    // A relation's name is a small level chip on its line (owner, 12 Dec 2026, second pass: connections must read; slanted
    // text is hard to read). It sits at the middle of the line, or nearer either end, where it covers no name, token or
    // control and the line is long enough to show on both sides of it.
    const obstacles=[...shownBoxes,...tokenBoxes,...blocked],taken:{x:number;y:number;width:number;height:number}[]=[];
    const clear=(box:{x:number;y:number;width:number;height:number})=>box.x>=8&&box.y>=8&&box.x+box.width<=width-8&&box.y+box.height<=height-8&&
      !obstacles.some(b=>box.x<b.x+b.width+3&&box.x+box.width+3>b.x&&box.y<b.y+b.height+3&&box.y+box.height+3>b.y)&&
      !taken.some(b=>box.x<b.x+b.width+6&&box.x+box.width+6>b.x&&box.y<b.y+b.height+4&&box.y+box.height+4>b.y);
    relations.forEach(({link},index)=>{
      const element=relationElements.current.get(index),size=sizes.current.get('relation:'+index);
      if(!element)return;
      const hide=()=>{if(element.style.visibility!=='hidden')element.style.visibility='hidden';};
      const from=placedAt(link.source)?screen(link.source):null,to=placedAt(link.target)?screen(link.target):null;
      if(!from||!to||!size){hide();return;}
      const dx=to.x-from.x,dy=to.y-from.y,length=Math.hypot(dx,dy);
      // The chip's extent along the line: the line must show beyond it at both ends.
      const along=Math.abs(dx)/Math.max(1,length)*size.width+Math.abs(dy)/Math.max(1,length)*size.height;
      if(length<along+56){hide();return;}
      let spot:{x:number;y:number;width:number;height:number}|null=null;
      for(const t of [.5,.42,.58,.34,.66]){
        if(t*length-along/2<26||(1-t)*length-along/2<26)continue;
        const box={x:from.x+dx*t-size.width/2,y:from.y+dy*t-size.height/2,width:size.width,height:size.height};
        if(clear(box)){spot=box;break;}
      }
      if(!spot){hide();return;}
      taken.push(spot);
      element.style.transform=`translate3d(${Math.round(spot.x)}px,${Math.round(spot.y)}px,0)`;
      showName(element,true);
    });
    clearTimeout(scanTimer.current);
    clearTimeout(restTimer.current);
    if (ranked.length > 140 && !props.storyLayout) restTimer.current = setTimeout(() => chooseInView(camera, width, height), 180);
  }, [labels, discs, weights, ranked, relations, chooseInView, props.width, props.renderWidth, props.height, props.storyLayout, props.compactCaptions, props.selectedNodeId, exclusions]);
  useImperativeHandle(ref, () => ({ update }), [update]);
  placeNow.current=update;
  useLayoutEffect(() => { if (lastCamera.current) update(lastCamera.current); }, [update]);
  // Cluster names came, moved or went: the records' names make room for them, also on a map at rest.
  useEffect(() => clusterNameBoxes.subscribe(camera => { if (camera === lastCamera.current) placeNow.current(camera as Camera); }), []);
  return <div ref={root} className={`neural-focus-labels ${props.storyLayout?'is-arranged-story':''}`} style={{width:props.width,height:props.height,left:'50%',top:'50%',right:'auto',bottom:'auto',transform:'translate(-50%,-50%)'}} aria-label="Neural Map labels">
    {relations.map(({text},index)=><span key={'relation:'+index+':'+text} className="neural-relation-name" aria-hidden="true" style={{visibility:'hidden'}}
      ref={element=>{if(element)relationElements.current.set(index,element);else relationElements.current.delete(index);}}>{text}</span>)}
    {!props.storyLayout&&<svg className="neural-label-leaders" aria-hidden="true">{labels.map(node=><line key={node.id} ref={line=>{if(line)leaders.current.set(node.id,line);else leaders.current.delete(node.id);}} style={{visibility:'hidden'}}/>)}</svg>}
    {labels.map(node => {
      const selected = node.id === props.selectedNodeId,fullCaption=neuralNodeCaption(node),caption=labelCaption(node,props.compactCaptions);
      const preview = !props.storyLayout && selected && !props.compactSelectedLabel && !props.compactCaptions && node.entity ? neuralNodePreview(node.entity) : null;
      const image = preview?.photo;
      const Icon = node.entity?.type === 'document' ? FileText : Network;
      // The same name in both forms: beside its node it flows as one text; inside its node each line is a block.
      const disc = discs.get(node.id);
      const discStyle = disc ? { '--disc-ring': `color-mix(in srgb, ${disc.color} 64%, #99b0c4)`, '--disc-shift': `${disc.shift}px` } as CSSProperties : {};
      return <button key={node.id} type="button" ref={element => { if (element) elements.current.set(node.id, element); else elements.current.delete(node.id); }}
        data-story-node={node.id} aria-label={`Inspect ${fullCaption}`} aria-pressed={selected}
        className={`${props.compactCaptions?'is-compact-caption':''} ${selected?'is-selected':''} ${selected&&props.compactSelectedLabel&&!props.storyLayout?'is-compact-selected':''} ${linked&&!linked.has(node.id)?'is-aside':''} ${node.entity?.type==='document'?'is-source-label':'is-entity-label'} ${node.id===props.storyLayout?.leadId?'is-story-lead':''} ${disc?'is-name-disc':''}`}
        style={{visibility:'hidden',...discStyle,...(props.storyLayout?{width:(node as StorySceneNode).storyLabel.width}: {})}} title={fullCaption}
        // A pointer press does not move focus to the name: focusing it made the browser scroll the map page to show it
        // (Build and the camera controls moved). Keyboard focus is unchanged.
        onMouseDown={event => { if (!props.storyLayout) event.preventDefault(); }}
        onClick={() => props.onNodeClick(node)} onMouseEnter={() => props.onNodeHover(node)} onMouseLeave={() => props.onNodeHover(null)}
        onFocus={() => props.onNodeHover(node)} onBlur={() => props.onNodeHover(null)}>
        {image && failedImage !== image && <img src={image} alt="Recorded source thumbnail" decoding="async" referrerPolicy="same-origin" onError={() => setFailedImage(image)}/>}
        <span><Icon size={12}/>{disc && <svg className="neural-disc-sign" width={NAME_DISC.sign} height={NAME_DISC.sign} viewBox="0 0 24 24" aria-hidden="true"><path d={TOKEN_SIGNS[disc.type]} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"/></svg>}
          <strong>{disc ? disc.lines.flatMap((line, index) => [...(index ? [' '] : []), <span key={index} className="neural-disc-line">{line}</span>]) : caption}</strong></span>
        {selected && preview?.publisher && <small>{preview.publisher}</small>}
        {!selected && !props.storyLayout && <small className="neural-label-kind">{labelKind(node)}</small>}
      </button>;
    })}
  </div>;
});
