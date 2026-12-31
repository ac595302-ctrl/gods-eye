import React, { Component, forwardRef, memo, Suspense } from 'react';
import { lazy } from '../../../platform/lazyView';
import type { NeuralGraphEngineHandle } from './neuralGraphEngine';
import { neuralRendererMode, type NeuralGraphCanvasProps } from './neuralCanvasTypes';
import {layoutNeuralStory,type NeuralStoryLayout,type StoryLabelSize} from './neuralStoryLayout';
import {useNeuralOverlayBounds,type OverlayBox} from './neuralOverlayBounds';
import type {StoryNode} from './NeuralFocusLabels';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';

export type { NeuralGraphCanvasProps } from './neuralCanvasTypes';

const loaders = {
  force: () => import('./NeuralForceCanvas'),
  overview: () => import('./NeuralOverviewCanvas'),
};
const renderers = { force: lazy(loaders.force), overview: lazy(loaders.overview) };
/** Asked once: a computer whose graphics system has no WebGL cannot draw either renderer, whatever is tried again. */
let drawable: boolean | undefined;
function canDraw() {
  if (drawable === undefined) {
    let context: WebGL2RenderingContext | null = null;
    try { context = document.createElement('canvas').getContext('webgl2'); } catch { /* counts as none */ }
    drawable = Boolean(context);
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return drawable;
}
const finite=(value:unknown):value is {x:number;y:number;z:number}=>!!value&&typeof value==='object'&&['x','y','z'].every(key=>Number.isFinite((value as Record<string,unknown>)[key]));

class RendererBoundary extends Component<{
  children: React.ReactNode;
  onRetry: () => void;
}, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <div role="alert" className="absolute inset-0 flex items-center justify-center bg-[#010813] text-(--ge-ink-2)">
        <div>
          <button type="button" onClick={this.props.onRetry}>Retry Neural Map renderer</button>
          <p className="mt-2 text-sm">Your graph is still loaded. If retry keeps failing after an update, save work before refreshing the page.</p>
        </div>
      </div>
      : this.props.children;
  }
}

// This wrapper owns no GPU resources. The selected child owns its handle and
// cleanup; mode/key changes retire it without a second traversal of shared
// vendor geometries, textures or materials.
export default memo(forwardRef<NeuralGraphEngineHandle, NeuralGraphCanvasProps>(function AdaptiveNeuralCanvas(props, ref) {
  const mode = neuralRendererMode(props.graphData.nodes.length);
  const engine=React.useRef<NeuralGraphEngineHandle|null>(null),previousMode=React.useRef(mode),pose=React.useRef<NeuralGraphCanvasProps['initialCameraPose']>(props.initialCameraPose);
  const [labelSizes,setLabelSizes]=React.useState<Record<string,StoryLabelSize>>({});
  const rememberLabelSizes=React.useCallback((sizes:Record<string,StoryLabelSize>)=>{
    const sorted=Object.fromEntries(Object.entries(sizes).sort(([a],[b])=>a.localeCompare(b)));
    setLabelSizes(previous=>JSON.stringify(previous)===JSON.stringify(sorted)?previous:sorted);
  },[]);
  // Lasting panels inside the stage (not hover media) shape the Story layout. Measured only while a Story shows, so
  // sidebar motion and hover previews on the ordinary map add no renders here.
  const storyShown=Boolean(props.storyLeadId&&props.focusedNodeIds?.length);
  const surface=React.useRef<HTMLDivElement>(null),overlays=useNeuralOverlayBounds(surface,false,{enabled:storyShown,lastingOnly:true});
  const reservedKey=storyShown?JSON.stringify(overlays.boxes):'[]';
  const reserved=React.useMemo(()=>JSON.parse(reservedKey) as OverlayBox[],[reservedKey]);
  const storyMemberKey=props.storyLeadId?props.focusedNodeIds?.join('\u001f'):undefined;
  const story=React.useMemo(()=>{
    if(!props.storyLeadId||!props.focusedNodeIds?.length)return;
    const ids=new Set(props.focusedNodeIds);
    return layoutNeuralStory((props.graphData.nodes as StoryNode[]).filter(node=>ids.has(String(node.id))),props.graphData.links,props.storyLeadId,props.width,props.height,labelSizes,reserved,props.storyReaderInset);
  },[props.graphData,storyMemberKey,props.storyLeadId,props.width,props.height,labelSizes,reserved,props.storyReaderInset]);
  const storyIds=React.useMemo(()=>story?.nodes.map(node=>node.id),[story]);
  const previousStory=React.useRef<NeuralStoryLayout|undefined>(undefined);
  const storyPose=React.useMemo(()=>{
    if(!story)return;
    const position=engine.current?.cameraPosition(),target=(engine.current?.controls() as {target?:unknown}|null)?.target;
    if(previousStory.current?.leadId===story.leadId&&finite(position)&&finite(target)){
      const ratio=story.camera.position.z/previousStory.current.camera.position.z;
      return {position:{x:position.x*ratio,y:position.y*ratio,z:position.z*ratio},target:{x:target.x*ratio,y:target.y*ratio,z:target.z*ratio}};
    }
    if(finite(position)&&finite(target))pose.current={position:{x:position.x,y:position.y,z:position.z},target:{x:target.x,y:target.y,z:target.z}};
    if(props.initialStoryCamera){
      const factor=props.initialStoryDistance?story.camera.position.z/props.initialStoryDistance:1,p=props.initialStoryCamera;
      return {position:{x:p.position.x*factor,y:p.position.y*factor,z:p.position.z*factor},target:{x:p.target.x*factor,y:p.target.y*factor,z:p.target.z*factor}};
    }
    return story.camera;
  },[story,props.initialStoryCamera,props.initialStoryDistance]);
  const saveCamera=React.useCallback((camera:NonNullable<NeuralGraphCanvasProps['initialCameraPose']>)=>props.onCameraSettled?.(camera,story?.camera.position.z),[props.onCameraSettled,story]);
  const returningFromStory=!story&&Boolean(previousStory.current);
  // Story exit restores the already settled overview. Keep that restoration
  // through subsequent Analysis/resize/status renders; a one-render flag
  // re-enables ForceGraph's cooldown and reheats the whole graph on the next
  // update. A replacement dataset owns its own layout and clears this latch.
  const returnedLayout=React.useRef<NeuralGraphCanvasProps['graphData']|null>(null);
  if(returnedLayout.current!==props.graphData)returnedLayout.current=null;
  if(returningFromStory&&props.graphData.nodes.every(finite))returnedLayout.current=props.graphData;
  React.useLayoutEffect(()=>{previousStory.current=story;},[story]);
  const initialPose = React.useRef(props.initialCameraPose);
  const restoring = Boolean(props.initialCameraPose && props.initialCameraPose !== initialPose.current);
  if (restoring) { pose.current = props.initialCameraPose; initialPose.current = props.initialCameraPose; }
  if(previousMode.current!==mode){
    const position=engine.current?.cameraPosition(),target=(engine.current?.controls() as {target?:unknown}|null)?.target;
    if(!restoring&&finite(position)&&finite(target))pose.current={position:{x:position.x,y:position.y,z:position.z},target:{x:target.x,y:target.y,z:target.z}};
    previousMode.current=mode;
  }
  const bindEngine=React.useCallback((handle:NeuralGraphEngineHandle|null)=>{engine.current=handle;if(typeof ref==='function')ref(handle);else if(ref)ref.current=handle;},[ref]);
  const [retry, setRetry] = React.useState(0);
  const [retryRenderer, setRetryRenderer] = React.useState<{ mode: typeof mode; component: typeof renderers.force } | null>(null);
  const Renderer = retryRenderer?.mode === mode ? retryRenderer.component : renderers[mode];
  const rendererKey = `${mode}:${props.rendererKey}:${retry}`;
  if (!canDraw()) return <div role="alert" className="absolute inset-0 flex items-center justify-center bg-[#010813] p-6 text-(--ge-ink-2)">
    <p className="max-w-md text-center text-sm">This computer cannot draw the 3D map: its graphics system does not offer WebGL. Your records are loaded and can be read in Unified Files.</p>
  </div>;
  return <div ref={surface} className="neural-canvas-surface absolute inset-0 overflow-hidden" style={{'--neural-frame-height':props.height+'px'} as React.CSSProperties}><style>{`
    .neural-canvas-surface .scene-container { width: var(--neural-render-width, 100%) !important; height: var(--neural-frame-height) !important; position: relative; left: 50%; transform: translateX(-50%); }
    .neural-canvas-surface canvas { width: auto !important; height: var(--neural-frame-height) !important; position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); }
  `}</style><RendererBoundary key={rendererKey} onRetry={() => {
    // React.lazy caches rejected imports. A retry needs a new lazy owner.
    setRetryRenderer({ mode, component: lazy(loaders[mode]) });
    setRetry((value) => value + 1);
    props.onRecoveryNeeded();
  }}>
    <Suspense fallback={<div className="absolute inset-0 grid place-items-center bg-[#010813] p-8"><LoadingSkeleton label="Loading Neural Map renderer" shape="graph" height={320} className="max-w-[560px]" /></div>}>
      <Renderer {...props} graphData={story||props.graphData} storyLayout={story} onStoryLabelSizes={rememberLabelSizes}
        focusedNodeIds={story?storyIds:props.focusedNodeIds}
        useDetailedNodeObjects={story?false:props.useDetailedNodeObjects}
        useCompactNodeObjects={story?props.useDetailedNodeObjects||props.useCompactNodeObjects:props.useCompactNodeObjects}
        onCameraSettled={saveCamera}
        layoutRestored={Boolean(story)||returnedLayout.current===props.graphData||props.layoutRestored}
        initialCameraPose={story?storyPose:pose.current} key={rendererKey} ref={bindEngine} />
    </Suspense>
  </RendererBoundary></div>;
}));
