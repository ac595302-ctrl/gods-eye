import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import { useRestingDrawing } from '../../../platform/sessions/restingDrawing';
import { isTag } from '../../../platform/dom/realmSafe';
import ForceGraph3D, { type ForceGraphMethods } from 'react-force-graph-3d';
const GRAPH_RENDERER_CONFIG={antialias:true,alpha:true,stencil:true};
import * as THREE from 'three';
import { useAppLook } from '../../../platform/theme/useAppLook';
import { lookColour } from '../../../platform/theme/appLook';
import { Lock, Maximize2, ScanEye, Unlock, ZoomIn, ZoomOut } from 'lucide-react';
import { finiteVector3 } from './neuralRendererLifecycle';
import { MEMORY_PERF_MARKS, markMemory } from '../../../utils/memoryPerfMarks';
import type { NeuralGraphEngineHandle } from './neuralGraphEngine';
import type { NeuralGraphCanvasProps } from './neuralCanvasTypes';
import { retireDetachedCanvas } from './retireDetachedCanvas';
import { createNeuralRenderLease } from './neuralRenderLease';
import { neuralRenderWidth } from './neuralRenderWidth';
import { createNeuralCameraRecorder } from './neuralViewState';
import NeuralFocusLabels, {type NeuralFocusLabelsHandle} from './NeuralFocusLabels';
import { NeuralTokenLayer, mapBackground, setTokenLook, tokenLead, type NeuralLinkProxy } from './neuralNodeTokens';
import { applyLayoutSpacing } from './neuralLayoutSpacing';
import { fitNameRoom, fitTopInset } from './neuralSearchFrame';
import { memoryGraphRecordType } from '../../../shared/memoryRecordPresentation';
import { neuralNodePicture } from './neuralNodePictures';
import { neuralArrangementHold, type NeuralArrangementHold } from './neuralArrangementHold';
import { glidePlacement, glideWanted, type Glide, type GlideAt, type GlideMove } from './neuralPlacementGlide';
import type { Entity } from '../../../store/useEntityStore';


type LinkEnds = { source?: unknown; target?: unknown };
const endId = (value: unknown) => String(value && typeof value === 'object' ? (value as { id?: unknown }).id : value);
const recordedArrowLength=(link:unknown)=>((link as {connection?:{direction?:string}}).connection?.direction==='directed'?4:0);
const linkTouches = (link: LinkEnds, id: string) => endId(link.source) === id || endId(link.target) === id;

const NeuralGraphCanvas = forwardRef<NeuralGraphEngineHandle, NeuralGraphCanvasProps>(function NeuralGraphCanvas({
  rendererKey,
  width,
  height,
  graphData,
  isLargeGraph,
  neuralScope,
  showRecordedDirections,
  cameraLocked,
  paused,
  focusedNodeIds,
  captionNodeIds,
  selectedNodeId,
  initialCameraPose,
  layoutRestored,
  compactSelectedLabel,
  compactCaptions,
  storyLayout,
  onStoryLabelSizes,
  onSaveLayout,
  onCameraSettled,
  onEngineStop,
  onNodeClick,
  onLinkClick,
  onNodeHover,
  onResetView,
  onToggleCameraLock,
  onZoom,
  onFitMap,
  onArranged,
  fitDisabled,
  onRecoveryNeeded,
}, ref) {
  const ownerWindow = useOwnerWindow();
  // Dark has no blue: the stage, the discs and the links take that look's colours, and the links below are drawn again.
  const look = useAppLook();
  useMemo(() => setTokenLook(look), [look]);
  const fgRef = useRef<ForceGraphMethods | undefined>(undefined);
  const liveGraphData=useRef(graphData);liveGraphData.current=graphData;
  const arranged=useRef(onArranged);arranged.current=onArranged;
  const committedRenderWidth = useRef(0);
  const renderWidth = neuralRenderWidth(width, committedRenderWidth.current);
  useLayoutEffect(() => { committedRenderWidth.current = renderWidth; }, [renderWidth]);
  const renderLease=useRef<ReturnType<typeof createNeuralRenderLease>|null>(null);
  const settled=useRef(Boolean(layoutRestored));
  // Out of sight (a screen kept open while its work runs) draws nothing, like a paused map.
  const screenShown=useScreenShown(),pausedNow=Boolean(paused)||!screenShown;
  const pausedRef=useRef(pausedNow);pausedRef.current=pausedNow;
  useRestingDrawing(()=>{
    const graph=fgRef.current,renderer=graph?.renderer?.();if(!graph||!renderer||renderer.getContext().isContextLost())return null;
    return {renderer,composer:graph.postProcessingComposer?.(),size:()=>({width:renderWidth,height}),draw:()=>renderer.render(graph.scene(),graph.camera())};
  });
  const saveCallbacks = useRef({ onSaveLayout, onCameraSettled });
  saveCallbacks.current = { onSaveLayout, onCameraSettled };
  // A temporary arrangement is never saved as the map's layout (neuralArrangementHold.ts).
  const arrangementRef = useRef<NeuralArrangementHold | null>(null);
  const arrangement = arrangementRef.current ??= neuralArrangementHold();
  const saveLayout = useCallback(() => arrangement.save(() => saveCallbacks.current.onSaveLayout?.()), [arrangement]);
  // A placement shown over a short glide (neuralPlacementGlide.ts); stopped when the map closes.
  const glide=useRef<Glide|null>(null);
  useEffect(()=>()=>{glide.current?.stop();glide.current=null;},[]);
  const visibleCaptionIds=focusedNodeIds||captionNodeIds;
  const labels = useRef<NeuralFocusLabelsHandle>(null);
  const updateLabels = useCallback(() => { const camera=fgRef.current?.camera(); if(camera)labels.current?.update(camera); }, []);
  useEffect(() => {
    if(!visibleCaptionIds?.length)return;
    const controls=fgRef.current?.controls() as {addEventListener(type:string, listener:()=>void):void;removeEventListener(type:string, listener:()=>void):void}|undefined;
    controls?.addEventListener('change',updateLabels);
    // The drawing takes a new size a moment after this render (its own two timers), and a map at rest draws no later frame that
    // would place the names again: they kept the old width's places when a panel opened beside the map (19 Dec 2026).
    let frame=0,waits=0;
    const place=()=>{
      updateLabels();
      const camera=fgRef.current?.camera() as {aspect?:number}|undefined;
      if(camera?.aspect&&Math.abs(camera.aspect-renderWidth/Math.max(1,height))>.002&&++waits<90)frame=requestAnimationFrame(place);
    };
    frame=requestAnimationFrame(place);
    return()=>{cancelAnimationFrame(frame);controls?.removeEventListener('change',updateLabels);};
  },[visibleCaptionIds,selectedNodeId,width,height,renderWidth,updateLabels]);
  // Every record and connection of this canvas, drawn in three calls (neuralNodeTokens.ts). A refresh can replace a datum
  // while preserving its ID; the layer then hands out a new stand-in, so one Object3D never serves two vendor entries.
  const tokens = useRef<NeuralTokenLayer | null>(null);
  if (!tokens.current) tokens.current = new NeuralTokenLayer();
  const readinessMarksRef = useRef({ canvas: false, controls: false, frame: false, engine: false });
  // The pose this canvas saved comes back with the next render. It is not a pose to restore: applying it again would
  // undo a zoom or an orbit that started in the meantime (19 Dec 2026: Zoom In had no effect while a map settled).
  const savedPose=useRef<unknown>(undefined);
  useEffect(()=>{if(initialCameraPose && initialCameraPose!==savedPose.current && fgRef.current){renderLease.current?.wake(600);fgRef.current.cameraPosition(initialCameraPose.position,initialCameraPose.target,0);markMemory(MEMORY_PERF_MARKS.cameraRestored,{position:Reflect.apply(fgRef.current.cameraPosition,fgRef.current,[]),target:initialCameraPose.target});}},[initialCameraPose]);

  useLayoutEffect(() => {
    type Controls={target?:{x:number;y:number;z:number};addEventListener(type:string,listener:()=>void):void;removeEventListener(type:string,listener:()=>void):void};
    let controls:Controls|undefined,frame=0,attempt=0;
    // The lazy force renderer may expose controls after this parent's layout
    // effect. Read the current handle and attach once it exists; a stale null
    // handle otherwise loses every camera receipt until the renderer remounts.
    const recorder = createNeuralCameraRecorder(() => {const graph=fgRef.current;return {position:graph?Reflect.apply(graph.cameraPosition,graph,[]):undefined,target:controls?.target};},pose=>{savedPose.current=pose;saveCallbacks.current.onCameraSettled?.(pose);});
    const attach=()=>{controls=fgRef.current?.controls() as Controls|undefined;if(controls){controls.addEventListener('change',recorder.changed);controls.addEventListener('end',recorder.flush);recorder.changed();}else if(++attempt<120)frame=requestAnimationFrame(attach);};
    attach();
    const onHidden=()=>{if(ownerWindow.document.hidden){recorder.flush();saveLayout();}};
    ownerWindow.document.addEventListener('visibilitychange',onHidden);ownerWindow.addEventListener('pagehide',recorder.flush);
    return()=>{cancelAnimationFrame(frame);recorder.flush();controls?.removeEventListener('change',recorder.changed);controls?.removeEventListener('end',recorder.flush);ownerWindow.document.removeEventListener('visibilitychange',onHidden);ownerWindow.removeEventListener('pagehide',recorder.flush);};
  }, [rendererKey, ownerWindow, saveLayout]);

  const disposeSceneObjects = useCallback(() => { tokens.current?.dispose(); }, []);

  useImperativeHandle(ref, () => ({
    cameraPosition: (...args: unknown[]) => {
      const graph = fgRef.current;
      if (!graph) return undefined;
      if(args.length)renderLease.current?.wake((typeof args[2]==='number'?args[2]:0)+600);
      const result=Reflect.apply(graph.cameraPosition, graph, args);
      // While navigation is locked the vendor only turns the camera (camera.lookAt) and leaves
      // OrbitControls' target where it was. Unlocking then swung the view back to that stale
      // target, which could leave nothing in frame, and the stale target was saved as the
      // camera pose. Keep the target on the requested look-at point (the vendor's default is
      // the origin) so locked moves and the saved pose agree with what is shown.
      const controls=graph.controls?.() as {enabled?:boolean;target?:{set(x:number,y:number,z:number):unknown}}|undefined;
      if(args.length&&finiteVector3(args[0])&&controls?.target&&controls.enabled===false){
        const lookAt=finiteVector3(args[1])?args[1]:{x:0,y:0,z:0};
        controls.target.set(lookAt.x,lookAt.y,lookAt.z);
      }
      return result;
    },
    scene: () => fgRef.current?.scene?.() || null,
    camera:()=>fgRef.current?.camera(),
    canvas:()=>fgRef.current?.renderer().domElement,
    readFrame:(read,camera)=>{const graph=fgRef.current;if(!graph||graph.renderer().getContext().isContextLost())return false;graph.renderer().render(graph.scene(),camera||graph.camera());read(graph.renderer().domElement);if(camera)graph.renderer().render(graph.scene(),graph.camera());return true;},
    renderAt:(width,height,camera,read)=>{const graph=fgRef.current;if(!graph||graph.renderer().getContext().isContextLost())return false;
      const renderer=graph.renderer(),ratio=renderer.getPixelRatio(),size=renderer.getSize(new THREE.Vector2());
      try{renderer.setPixelRatio(1);renderer.setSize(width,height,false);renderer.render(graph.scene(),camera);read(renderer.domElement);}
      finally{renderer.setPixelRatio(ratio);renderer.setSize(size.x,size.y,false);renderer.render(graph.scene(),graph.camera());}
      return true;},
    invalidate:()=>renderLease.current?.wake(650),
    setRenderScale:scale=>{const renderer=fgRef.current?.renderer();if(!renderer)return;const target=Math.max(.5,(window.devicePixelRatio||1)*Math.min(1,Math.max(.1,scale)));if(Math.abs(renderer.getPixelRatio()-target)<.01)return;renderer.setPixelRatio(target);
      // Resizing clears the drawing buffer: draw again in the same task so no empty frame is ever shown.
      const graph=fgRef.current;if(graph&&!renderer.getContext().isContextLost())renderer.render(graph.scene(),graph.camera());renderLease.current?.wake(650);},
    arrangement,
    applyPositions:(positions,options)=>{const graph=fgRef.current;if(!graph)return;
      // A new placement stops a glide where it is; its records leave from there.
      glide.current?.stop();glide.current=null;
      const nodes=liveGraphData.current.nodes as any[];arrangement.beforeMove(nodes,Boolean(options?.temporary));
      const moves:GlideMove<any>[]=[];
      for(const node of nodes){const id=String(node.entity?.metadata?.canonicalObjectId||node.metadata?.canonicalObjectId||node.id),at=positions.get(id);if(at)moves.push({node,from:[Number(node.x)||0,Number(node.y)||0,Number(node.z)||0],to:at});}
      const place=(node:any,at:GlideAt)=>{[node.x,node.y,node.z]=at;[node.fx,node.fy,node.fz]=at;node.vx=node.vy=node.vz=0;};
      if(options?.frame&&moves.length)arranged.current?.(moves.map(move=>({x:move.to[0],y:move.to[1],z:move.to[2]})));
      const settle=()=>{glide.current=null;graph.d3ReheatSimulation();renderLease.current?.wake(900);
        // Fixed nodes give the settled map no tick, so the captions follow the moved nodes here, in the frame that draws them
        // (13 Dec 2026: after By type the names stayed where the nodes had been until the camera moved).
        ownerWindow.requestAnimationFrame(updateLabels);saveLayout();};
      if(options?.animate&&moves.length&&glideWanted(ownerWindow)){
        // The engine draws moved records only when it ticks, and each settled tick saves the layout: the glide moves the
        // records' drawn objects and their links itself, frame by frame, and ticks once at the end (neuralPlacementGlide.ts).
        glide.current=glidePlacement(moves,{now:()=>ownerWindow.performance.now(),requestAnimationFrame:run=>ownerWindow.requestAnimationFrame(run),cancelAnimationFrame:id=>ownerWindow.cancelAnimationFrame(id)},{
          place:(node,at)=>{place(node,at);node.__threeObj?.position?.set(at[0],at[1],at[2]);},
          frame:()=>{const layer=tokens.current;if(layer)for(const link of liveGraphData.current.links as any[]){const from=link.source,to=link.target;if(link.__lineObj&&from&&to&&typeof from==='object'&&typeof to==='object')layer.placed(link.__lineObj as NeuralLinkProxy,from,to);}
            renderLease.current?.wake(160);updateLabels();},
          done:settle,
        });
        return;
      }
      for(const move of moves)place(move.node,move.to);settle();},
    controls: () => fgRef.current?.controls?.() || null,
    disposeSceneObjects,
  }), [arrangement, disposeSceneObjects, ownerWindow, saveLayout, updateLabels]);

  useLayoutEffect(() => {
    const layer = tokens.current!, graph = fgRef.current;
    if (!graph) return;
    layer.target = () => (graph.controls?.() as { target?: THREE.Vector3 } | undefined)?.target;
    // A record's picture arrived: draw it (the map may be resting).
    layer.onPicture = () => renderLease.current?.wake(250);
    layer.attach(graph.scene());
    return () => layer.detach();
  }, [rendererKey]);
  useEffect(() => {
    tokens.current!.retain(new Set((graphData.nodes as Array<{ id?: string; name?: string }>).map((node) => String(node.id || node.name))), new Set(graphData.links as object[]));
  }, [graphData]);

  useEffect(() => {
    readinessMarksRef.current = { canvas: false, controls: false, frame: false, engine: false };
    markMemory(MEMORY_PERF_MARKS.rendererInit, { nodeCount: graphData.nodes.length, linkCount: graphData.links.length });
    let frame = 0;
    let attempts = 0;
    const inspectRenderer = () => {
      attempts += 1;
      const graph = fgRef.current as ForceGraphMethods & { renderer?: () => { domElement?: unknown } } | undefined;
      const renderer = graph?.renderer?.();
      const canvas = renderer?.domElement;
      const canvasAttached = isTag(canvas, 'canvas') && canvas.isConnected && canvas.width > 1 && canvas.height > 1;
      const controlsReady = Boolean(graph?.controls?.());
      const sceneReady = Boolean(graph?.scene?.()?.children?.length);
      if (canvasAttached && !readinessMarksRef.current.canvas) {
        readinessMarksRef.current.canvas = true;
        markMemory(MEMORY_PERF_MARKS.canvasAttached, { nodeCount: graphData.nodes.length, linkCount: graphData.links.length });
      }
      if (controlsReady && !readinessMarksRef.current.controls) {
        readinessMarksRef.current.controls = true;
        markMemory(MEMORY_PERF_MARKS.controlsInteractive, { nodeCount: graphData.nodes.length, linkCount: graphData.links.length });
      }
      if (canvasAttached && controlsReady && sceneReady && !readinessMarksRef.current.engine) {
        readinessMarksRef.current.engine = true;
        markMemory(MEMORY_PERF_MARKS.engineReady, { nodeCount: graphData.nodes.length, linkCount: graphData.links.length });
      }
      if (canvasAttached && sceneReady && !readinessMarksRef.current.frame) {
        readinessMarksRef.current.frame = true;
        frame = requestAnimationFrame(() => {
          markMemory(MEMORY_PERF_MARKS.firstRenderedFrame, { nodeCount: graphData.nodes.length, linkCount: graphData.links.length });
        });
        return;
      }
      if (attempts < 180 && !(readinessMarksRef.current.canvas && readinessMarksRef.current.controls && readinessMarksRef.current.frame)) {
        frame = requestAnimationFrame(inspectRenderer);
      }
    };
    frame = requestAnimationFrame(inspectRenderer);
    return () => {
      if (frame) cancelAnimationFrame(frame);
    };
  }, [disposeSceneObjects, graphData.links.length, graphData.nodes.length]);

  // Cached Three.js resources belong to this canvas generation. Changing a
  // filtered node count must not dispose objects still owned by the live
  // scene; doing so while ForceGraph was reconciling a new subset produced
  // intermittent blank/glitching frames.
  useLayoutEffect(() => {
    // Capture before React clears the child ref during unmount.
    const graph = fgRef.current;
    return () => {
      if (!graph) { disposeSceneObjects(); return; }
      // Installed 3d-force-graph's destructor pauses animation and empties graph
      // data, but does not destroy its three-render-objects runtime. Retire those
      // per-canvas owners here; do NOT traverse the vendor scene/shared meshes.
      saveLayout();
      graph.pauseAnimation?.();
      (graph.controls?.() as { dispose?: () => void } | undefined)?.dispose?.();
      const renderer = graph.renderer?.();
      // Detach while it still has its dark final frame. Losing the context of a
      // visible canvas can briefly expose the compositor's cleared surface.
      renderer?.domElement.remove();
      retireDetachedCanvas(() => {
        graph.postProcessingComposer?.()?.dispose?.();
        disposeSceneObjects();
        renderer?.dispose();
        renderer?.forceContextLoss();
      }, ownerWindow);
    };
  }, [disposeSceneObjects]);

  const handleEngineStop = useCallback(() => {
    settled.current=true;renderLease.current?.settle();
    markMemory(MEMORY_PERF_MARKS.engineStop, { nodeCount: graphData.nodes.length, linkCount: graphData.links.length });
    onEngineStop();
  }, [graphData.links.length, graphData.nodes.length, onEngineStop]);

  useLayoutEffect(()=>{
    // Small settled graphs need the same idle GPU pause as large graphs.
    // The simulation still owns settling; pointer/control changes lease frames.
    const graph=fgRef.current,canvas=graph?.renderer()?.domElement;
    if(!graph||!canvas)return;
    const lease=createNeuralRenderLease(()=>graph.pauseAnimation(),()=>graph.resumeAnimation(),()=>!ownerWindow.document.hidden&&!pausedRef.current);
    renderLease.current=lease;
    if(settled.current)lease.settle();
    const wake=(event?:Event)=>{
      // A standalone construct has no hover highlight (picking happens on pointerup).
      // Waking hundreds of thousands of surfels for every idle mouse move wastes GPU/compositor
      // time. Canonical records still need hover frames; drags, clicks, wheel and controls always wake.
      if(event?.type==='pointermove'&&!liveGraphData.current.nodes.length&&!(event as PointerEvent).buttons)return;
      lease.wake();
    };
    // Resume after the vendor has recorded pointer coordinates on its scene
    // container. resumeAnimation renders synchronously; a canvas listener runs
    // too early and the first click after idle can use the previous hover hit.
    const interactionSurface=canvas.closest('.scene-container')||canvas;
    for(const event of ['pointermove','pointerdown','pointerup','pointerleave','wheel'])interactionSurface.addEventListener(event,wake,{passive:true});
    const controls=graph.controls() as {addEventListener(type:string,listener:()=>void):void;removeEventListener(type:string,listener:()=>void):void};
    controls.addEventListener('change',wake);
    return()=>{lease.dispose();renderLease.current=null;for(const event of ['pointermove','pointerdown','pointerup','pointerleave','wheel'])interactionSurface.removeEventListener(event,wake);controls.removeEventListener('change',wake);};
  },[rendererKey]);
  useEffect(()=>{settled.current=Boolean(layoutRestored);if(layoutRestored)renderLease.current?.settle();else renderLease.current?.start();},[graphData,layoutRestored]);
  // Legible spacing (neuralLayoutSpacing.ts). It faces the camera, and the view's width, as they are while the layout runs.
  const sizeRef=useRef({width,height});sizeRef.current={width,height};
  // The shape Fit frames (18 Dec 2026): the stage less the rows drawn over its top and the room kept for names
  // (neuralSearchFrame.ts). With the Build island open the stage is about 3:1 but Fit's frame about 4:1, and a map
  // shaped for the whole stage was fitted by its height, at half the width. Measured once per stage size.
  const fitShape=useRef({key:'',aspect:1});
  useEffect(()=>{
    const graph=fgRef.current;if(!graph)return;
    const direction=new THREE.Vector3(),up=new THREE.Vector3();
    applyLayoutSpacing(graph,Boolean(isLargeGraph),graphData.links as never,()=>{
      const fitAspect=(graph:{renderer():{domElement:HTMLCanvasElement}})=>{
        const {width:w,height:h}=sizeRef.current,key=w+'x'+h;
        if(fitShape.current.key!==key){const room=fitNameRoom(w),inset=fitTopInset(graph.renderer().domElement);
          fitShape.current={key,aspect:Math.max(1,w-room*2)/Math.max(1,h-Math.max(0,Math.min(inset,h*.4))-Math.min(room,48)*2)};}
        return fitShape.current.aspect;
      };
      const live=fgRef.current,camera=live?.camera();
      if(!camera)return null;
      camera.getWorldDirection(direction);up.set(0,1,0).applyQuaternion(camera.quaternion);
      // Only a large map takes Fit's frame. A small map keeps the stage's shape (measured 16 Dec 2026): Fit's frame with
      // the Build island expanded and the inspector open is about 7:1, and a 50-record map laid out for it was a thin
      // strip that kept that shape after the panels closed (installed-app check, 18 Dec 2026).
      return finiteVector3(direction)&&finiteVector3(up)?{direction,up,aspect:isLargeGraph?fitAspect(live):sizeRef.current.width/Math.max(1,sizeRef.current.height)}:null;
    });
  },[rendererKey,graphData,isLargeGraph]);
  useEffect(()=>{renderLease.current?.wake(650);},[width,height,focusedNodeIds,captionNodeIds,selectedNodeId,cameraLocked]);
  useEffect(() => {
    const sync = () => {
      const graph = fgRef.current;
      if (ownerWindow.document.hidden || pausedNow) {if(renderLease.current)renderLease.current.suspend();else graph?.pauseAnimation();}
      else if(renderLease.current)renderLease.current.wake();
      else graph?.resumeAnimation();
    };
    sync();
    ownerWindow.document.addEventListener('visibilitychange', sync);
    return () => ownerWindow.document.removeEventListener('visibilitychange', sync);
  }, [pausedNow, ownerWindow]);

  // three-forcegraph rebuilds every link object and reheats the engine when an
  // accessor prop changes identity, so these must stay stable across renders.
  const focusIds = React.useMemo(()=>focusedNodeIds?.length?new Set(focusedNodeIds):null,[focusedNodeIds]);
  const visibleNode=useCallback((node:{id?:string})=>!focusIds||focusIds.has(String(node.id)),[focusIds]);
  const visibleLink=useCallback((link:{source?:string|{id:string};target?:string|{id:string}})=>!focusIds||(focusIds.has(String(typeof link.source==='object'?link.source.id:link.source))&&focusIds.has(String(typeof link.target==='object'?link.target.id:link.target))),[focusIds]);
  const focusedNodeColor = useCallback((node:{id?:string;color?:string})=>focusIds&&!focusIds.has(String(node.id))?'#263a48':node.color||'#22d3ee',[focusIds]);
  const nodeToken = useCallback((node:{id?:string;name?:string;color?:string;val?:number;type?:string;entity?:Entity})=>{
    const type=memoryGraphRecordType(String(node.type||''),node.entity?.metadata?.worldMemoryRecordType);
    return tokens.current!.node(String(node.id||node.name),node,focusedNodeColor(node),node.val,type,neuralNodePicture(node.entity,type));
  },[focusedNodeColor]);
  const linkToken = useCallback((link: object) => tokens.current!.link(link), []);
  const placeLink = useCallback((object: unknown, { start, end }: { start: THREE.Vector3Like; end: THREE.Vector3Like }) => { tokens.current!.placed(object as NeuralLinkProxy, start, end); return true; }, []);
  // Choosing a record lights its own connections and quiets the others (owner, 30 Nov 2026: "show PROPER connections").
  // A record without a connection on the map changes nothing.
  const litId = React.useMemo(() => {
    const chosen = selectedNodeId ? String(selectedNodeId) : '';
    return chosen && (graphData.links as Array<LinkEnds & { isVisualAffinity?: boolean }>).some(link => !link.isVisualAffinity && linkTouches(link, chosen)) ? chosen : null;
  }, [selectedNodeId, graphData.links]);
  const linkColor = useCallback((link: { source?:string|{id:string}; target?:string|{id:string}; isVisualAffinity?: boolean; isInferred?: boolean; connection?: { status?: string } }) => {
    const source=typeof link.source==='object'?link.source.id:link.source,target=typeof link.target==='object'?link.target.id:link.target;
    if (litId && !link.isVisualAffinity) return linkTouches(link, litId) ? 'rgba(150, 220, 252, 1)' : 'rgba(120, 152, 178, 0.24)';
    if(focusIds&&(!focusIds.has(String(source))||!focusIds.has(String(target))))return 'rgba(47, 65, 78, 0.12)';
    if (link.isVisualAffinity) return 'rgba(34, 211, 238, 0.18)';
    if (link.isInferred) return 'rgba(226, 232, 240, 0.24)';
    // Links are unreviewed until someone reviews them, which is most of them: quieter, not alarming.
    if (link.connection?.status === 'draft') return 'rgba(132, 166, 192, 0.4)';
    if (neuralScope === 'causality') return 'rgba(216, 174, 108, 0.6)';
    if (neuralScope === 'logistics') return 'rgba(104, 214, 198, 0.55)';
    if (neuralScope === 'appdata') return 'rgba(125, 190, 226, 0.5)';
    return 'rgba(150, 186, 212, 0.5)';
  }, [neuralScope,focusIds,litId]);
  useEffect(() => {
    const layer = tokens.current!, kept = litId ? new Set([litId]) : null;
    layer.lead = tokenLead(graphData.links);
    for (const link of graphData.links as Array<LinkEnds & { isVisualAffinity?: boolean; isInferred?: boolean }>) {
      const lit = Boolean(litId && !link.isVisualAffinity && linkTouches(link, litId));
      if (lit) { kept!.add(endId(link.source)); kept!.add(endId(link.target)); }
      // Only ordinary recorded links lean toward their records' colours; a chosen record, a story focus, visual
      // affinity and inferred links keep their single colours so those states stay distinct.
      layer.styleLink(link, lookColour(linkColor(link as never), 'ink', look), lit, !litId && !focusIds && !link.isVisualAffinity && !link.isInferred);
    }
    layer.choose(selectedNodeId ? String(selectedNodeId) : null, kept);
    renderLease.current?.wake(650);
  }, [graphData.links, linkColor, litId, selectedNodeId, focusIds, look]);
  const hoverNode = useCallback((node: unknown, previous?: unknown) => {
    if (tokens.current!.hover(node ? String((node as { id?: string; name?: string }).id || (node as { name?: string }).name) : null)) renderLease.current?.wake(250);
    (onNodeHover as (node: unknown, previous?: unknown) => void)(node, previous);
  }, [onNodeHover]);

  const handleZoom = (direction: 'in' | 'out') => {
    if (!fgRef.current) return;
    const currentPos = Reflect.apply(fgRef.current.cameraPosition, fgRef.current, []);
    if (!finiteVector3(currentPos)) {
      onRecoveryNeeded();
      return;
    }
    onZoom(direction);
  };

  // A single record only needs its initial position. Two endpoints have
  // one distance to settle, so use the existing faster cooling schedule.
  const loneRecord = graphData.nodes.length === 1 && !graphData.links.length;
  const fastLayout = isLargeGraph || graphData.nodes.length === 2;
  const cooldown = layoutRestored ? 0 : loneRecord ? 1 : fastLayout ? 110 : 210;

  return (
    <>
      <div className="absolute inset-0" style={{'--neural-render-width':renderWidth+'px'} as React.CSSProperties}>
      <ForceGraph3D
        key={rendererKey}
        ref={fgRef}
        // Stencil lets see-through glass in Build constructs blend exactly one layer per pixel.
        rendererConfig={GRAPH_RENDERER_CONFIG}
        controlType="orbit"
        showNavInfo={false}
        width={renderWidth}
        height={height}
        graphData={graphData}
        nodeLabel=""
        nodeVisibility={visibleNode}
        linkVisibility={visibleLink}
        nodeColor={focusedNodeColor}
        enableNodeDrag={false}
        // Paint immediately; settle the same tick budget over visible frames
        // rather than blocking the main thread on 30–60 invisible dry runs.
        warmupTicks={0}
        cooldownTicks={cooldown}
        d3AlphaDecay={fastLayout ? 0.08 : 0.045}
        d3VelocityDecay={0.42}
        linkDirectionalArrowLength={showRecordedDirections ? recordedArrowLength : neuralScope === 'causality' || neuralScope === 'logistics' ? 4 : 0}
        linkDirectionalArrowRelPos={0.82}
        linkDirectionalArrowColor={linkColor}
        linkThreeObject={linkToken}
        linkPositionUpdate={placeLink as never}
        enableNavigationControls={!cameraLocked}
        onEngineStop={handleEngineStop}
        onEngineTick={updateLabels}
        onNodeClick={onNodeClick}
        onLinkClick={onLinkClick}
        onNodeHover={hoverNode as never}
        backgroundColor={mapBackground(look)}
        nodeThreeObject={nodeToken as never}
      />
      </div>

      <NeuralFocusLabels ref={labels} nodes={graphData.nodes} links={graphData.links} focusedNodeIds={visibleCaptionIds} selectedNodeId={selectedNodeId} compactSelectedLabel={compactSelectedLabel} compactCaptions={compactCaptions} storyLayout={storyLayout} onStoryLabelSizes={onStoryLabelSizes} width={width} renderWidth={renderWidth} height={height} onNodeClick={onNodeClick} onNodeHover={onNodeHover}/>
      <div data-neural-occlusion className="neural-camera-controls" data-story={focusedNodeIds?.length ? 'true' : undefined}>
        <button
          type="button"
          onClick={onToggleCameraLock}
          aria-label={cameraLocked ? 'Unlock Neural Map navigation' : 'Lock Neural Map navigation'}
          aria-pressed={cameraLocked}
          title={cameraLocked ? 'Unlock camera navigation' : 'Lock camera pose'}
        >
          {cameraLocked ? <Lock /> : <Unlock />}
        </button>
        <button
          onClick={onResetView}
          type="button"
          aria-label={storyLayout ? "Return to whole map" : "Recenter main graph"}
          title={storyLayout ? "Return to whole map · clear node and cluster focus" : "Recenter main graph · keep a readable scale"}
        >
          <ScanEye />
        </button>
        {onFitMap && <button type="button" onClick={onFitMap} disabled={fitDisabled} aria-label="Fit map" title="Fit the whole map in view"><Maximize2 /></button>}
        <button
          onClick={() => handleZoom('in')}
          title="Zoom In"
        >
          <ZoomIn />
        </button>
        <button
          onClick={() => handleZoom('out')}
          title="Zoom Out"
        >
          <ZoomOut />
        </button>
      </div>
    </>
  );
});

export default NeuralGraphCanvas;
