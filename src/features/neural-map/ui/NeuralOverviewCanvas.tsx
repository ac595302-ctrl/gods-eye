import {neuralCorpusFrame} from './neuralCorpusFrame';
import {fitTopInset,readerInset} from './neuralSearchFrame';
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { windowOf } from '../../../platform/windows/ownerWindow';
import { useRestingDrawing } from '../../../platform/sessions/restingDrawing';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { lookColour, onAppLookChange, readAppLook } from '../../../platform/theme/appLook';
import { Grid2X2, Lock, Maximize2, Unlock, ScanEye, ZoomIn, ZoomOut } from 'lucide-react';
import type { NeuralGraphEngineHandle } from './neuralGraphEngine';
import type { NeuralGraphCanvasProps } from './neuralCanvasTypes';
import { OVERVIEW_EDGE_LIMIT, OVERVIEW_NODE_LIMIT, DETAILED_BATCH_NODE_LIMIT } from './neuralOverviewLayout';
import { MEMORY_PERF_MARKS, markMemory } from '../../../utils/memoryPerfMarks';
import { createOverviewPointGrid } from './neuralOverviewPicking';
import { retireDetachedCanvas } from './retireDetachedCanvas';
import { createNeuralCameraRecorder } from './neuralViewState';
import { TokenField, mapBackground, setTokenLook, tokenIcon, tokenLead, tokenRadius, tokenWeight } from './neuralNodeTokens';
import { NeuralTokenAtlas } from './neuralTokenAtlas';
import { memoryGraphRecordType } from '../../../shared/memoryRecordPresentation';
import NeuralFocusLabels, {type NeuralFocusLabelsHandle} from './NeuralFocusLabels';
import { neuralArrangementHold, type NeuralArrangementHold } from './neuralArrangementHold';
import { areaNodeType, emphasizeCorpusLinks, projectMapAreas } from './neuralAreaProjection';
import NeuralMapAreas, { NeuralAreaReturn, type AreaSnapshot } from './NeuralMapAreas';
import { componentDraftMask, type CorpusStructure } from './neuralComponentLayout';
import { neuralCorpusMaterial } from './neuralCorpusMaterial';
import type { NeuralCameraPose } from './neuralViewState';

type Node = {
    id: string;
    name?: string;
    color?: string;
    type?: string;
    entity?: { metadata?: Record<string, unknown> };
    val?: number;
    x?: number;
    y?: number;
    z?: number;
};
type Link = {
    source: string | Node;
    target: string | Node;
    isInferred?: boolean;
    isVisualAffinity?: boolean;
    connection?: {
        id?: string;
        status?: string;
    };
};
type Data = {
    nodes: Node[];
    links: Link[];
};
const id = (value: string | Node) => typeof value === 'object' ? String(value.id) : String(value);
const validPosition = (node: Pick<Node,'x'|'y'|'z'>) =>
    Number.isFinite(node.x) && Number.isFinite(node.y) && Number.isFinite(node.z);
const graphPositions = (nodes: Node[]) => {
    const result = new Float32Array(nodes.length * 3);
    nodes.forEach((node, i) => {
        result[i * 3] = node.x!;
        result[i * 3 + 1] = node.y!;
        result[i * 3 + 2] = node.z!;
    });
    return result;
};
const NeuralOverviewCanvas = forwardRef<NeuralGraphEngineHandle, NeuralGraphCanvasProps>(function NeuralOverviewCanvas(props, ref) {
    const root = useRef<HTMLDivElement>(null), callbacks = useRef(props);
    const labels = useRef<NeuralFocusLabelsHandle>(null);
    // Out of sight it is paused as well: new records or pictures that arrive there draw nothing.
    const shown = useScreenShown(), paused = props.paused || !shown;
    callbacks.current = { ...props, paused };
    const savedPose = useRef<unknown>(undefined);
    const runtime = useRef<{
        scene: THREE.Scene;
        camera: THREE.PerspectiveCamera;
        controls: OrbitControls;
        renderer: THREE.WebGLRenderer;
        invalidate(): void;
        dispose(): void;
        update(data: Data, explicitPositions?: boolean): void;
        focus(): void;
        highlight(): void;
        point(id:string): THREE.Vector3|undefined;
    } | null>(null);
    const transition = useRef<{
        from: THREE.Vector3;
        to: THREE.Vector3;
        fromTarget: THREE.Vector3;
        toTarget: THREE.Vector3;
        started: number;
        duration: number;
    } | null>(null);
    const [error, setError] = useState(''), [hover, setHover] = useState('');
    const [updating,setUpdating] = useState(false);
    const [areas, setAreas] = useState<AreaSnapshot>();
    const [showAreas, setShowAreas] = useState(true);
    const [temporary, setTemporary] = useState(false);
    // Only retain the camera and its scope. An edge-only commit may recreate
    // every node object, but it keeps the installed layout and record IDs.
    const pairFit = useRef<{scope?:string; id:string}|undefined>(undefined);
    const fitted = useRef<{scope?: string} | undefined>(undefined);
    const [back, setBack] = useState<{ scope?: string; pose: NeuralCameraPose; fitted:boolean }>();
    const areaMove = useRef<typeof transition.current>(null);
    const corpus = props.graphData.nodes.length > DETAILED_BATCH_NODE_LIMIT && !props.focusedNodeIds?.length;
    const available = corpus && props.densityOverview !== false && !temporary;
    const zoomed = Boolean(back && back.scope === props.areaScopeKey);
    const currentAreas = areas?.nodes === props.graphData.nodes && areas.scope === props.areaScopeKey
        && !(props.corpusIncomplete && areas.view.areas[0]?.component) ? areas : undefined;
    const grouped = available && showAreas && !zoomed && (!currentAreas || currentAreas.view.total > 140);
    const inspecting = Boolean(props.selectedNodeId || props.inspectingConnection);
    const areaCount = grouped && !paused && !inspecting ? currentAreas?.view.total : undefined;
    useEffect(() => { callbacks.current.onAreaCount?.(areaCount); }, [areaCount]);
    useEffect(() => () => {
        callbacks.current.onAreaCount?.(undefined);
        callbacks.current.onLimitedLinks?.(undefined);
    }, []);
    // Large maps can still be sparse after a close zoom or when an isolated
    // branch fills the view. Keep point size and pointer radius in sync.
    const sparse = Boolean(currentAreas && currentAreas.view.total <= 140);
    const directView = useRef(sparse);
    directView.current = sparse;
    const retireAreaMove = () => {
        if (areaMove.current && areaMove.current === transition.current) transition.current = null;
        areaMove.current = null;
        pairFit.current=undefined;
        setBack(undefined);
    };
    useLayoutEffect(() => { retireAreaMove(); }, [props.areaScopeKey, available]);
    // A temporary arrangement is never saved as the map's layout (neuralArrangementHold.ts).
    const arrangementRef = useRef<NeuralArrangementHold | null>(null);
    const arrangement = arrangementRef.current ??= neuralArrangementHold();
    const engine:NeuralGraphEngineHandle = useMemo<NeuralGraphEngineHandle>(() => ({
        // Look across the segment. At equal depth neither caption can hide
        // behind its neighbour and the midpoint can be centred beside the reader.
        fitConnection(duration){
            const {width,height,areaScopeKey,cameraLocked,densityOverview,inspectingConnection:link}=callbacks.current;
            const view=runtime.current, host=root.current;
            if(!view||!host||cameraLocked||!link||densityOverview===false||width<180||height<128)return false;
            const a=view.point(link.source),b=view.point(link.target);
            if(!a||!b||!validPosition(a)||!validPosition(b)||a.equals(b))return false;
            const dx=b.x-a.x,dz=b.z-a.z,span=Math.hypot(dx,dz);
            const back=span>0?new THREE.Vector3(-dz/span,0,dx/span):new THREE.Vector3(0,0,1);
            const position=view.camera.position.clone(),target=view.controls.target.clone();
            if(back.dot(position.clone().sub(target))<0)back.negate();
            const right=new THREE.Vector3(back.z,0,-back.x);
            const inset=width<660?0:readerInset(host), room=width-inset;
            const top=Math.min(height*.4,Math.max(96,fitTopInset(host)+16)),bottom=Math.min(height*.28,width<1080?70:56);
            const tangent=Math.tan(view.camera.fov*Math.PI/360);
            const units=Math.max(span/(room-2*Math.min(134,room*.24)),Math.abs(b.y-a.y)/((height-top-bottom)*.72),96*tangent/height);
            const center=a.lerp(b,.5).addScaledVector(right,inset*units/2);
            center.y+=(top-bottom)*units/2;
            const pose={scope:areaScopeKey,pose:{position,target},fitted:fitted.current?.scope===areaScopeKey&&!!fitted.current};
            setBack(held=>held&&held.scope===areaScopeKey?held:pose);
            engine.cameraPosition(center.clone().addScaledVector(back,units*height/(2*tangent)),center,duration);
            pairFit.current={scope:areaScopeKey,id:link.id};
            areaMove.current=transition.current;
            return true;
        },
        fitCorpus(duration,closingReader=false){
            const {width,height,graphData,areaScopeKey,cameraLocked,densityOverview,focusedNodeIds}=callbacks.current;
            if(!runtime.current || cameraLocked || !root.current || arrangement.active || densityOverview===false ||
                focusedNodeIds?.length || graphData.nodes.length<=DETAILED_BATCH_NODE_LIMIT) return false;
            const frame=neuralCorpusFrame(graphData.nodes,width,height,Math.max(54,fitTopInset(root.current)),
                width<1080?60:0,closingReader?0:readerInset(root.current));
            if(!frame)return false;
            engine.cameraPosition(frame.position,frame.target,duration);
            fitted.current={scope:areaScopeKey};
            return true;
        },
        arrangement,invalidate:()=>runtime.current?.invalidate(),setRenderScale:scale=>{const renderer=runtime.current?.renderer;if(!renderer)return;const target=Math.max(.5,Math.min(devicePixelRatio||1,1.5)*Math.min(1,Math.max(.1,scale)));if(Math.abs(renderer.getPixelRatio()-target)<.01)return;renderer.setPixelRatio(target);const current=runtime.current;if(current&&!renderer.getContext().isContextLost())renderer.render(current.scene,current.camera);current?.invalidate();},camera:()=>runtime.current?.camera,canvas:()=>runtime.current?.renderer.domElement,readFrame:(read,camera)=>{const current=runtime.current;if(!current||current.renderer.getContext().isContextLost())return false;current.renderer.render(current.scene,camera||current.camera);read(current.renderer.domElement);if(camera)current.renderer.render(current.scene,current.camera);return true;},renderAt:(width,height,camera,read)=>{const current=runtime.current;if(!current||current.renderer.getContext().isContextLost())return false;const renderer=current.renderer,ratio=renderer.getPixelRatio(),size=renderer.getSize(new THREE.Vector2());try{renderer.setPixelRatio(1);renderer.setSize(width,height,false);renderer.render(current.scene,camera);read(renderer.domElement);}finally{renderer.setPixelRatio(ratio);renderer.setSize(size.x,size.y,false);renderer.render(current.scene,current.camera);}return true;},applyPositions:(positions,options)=>{const data=callbacks.current.graphData;arrangement.beforeMove(data.nodes as any[],Boolean(options?.temporary));setTemporary(arrangement.active);for(const node of data.nodes as any[]){const id=String(node.entity?.metadata?.canonicalObjectId||node.metadata?.canonicalObjectId||node.id),at=positions.get(id);if(at){[node.x,node.y,node.z]=at;[node.fx,node.fy,node.fz]=at;}}runtime.current?.update(data as Data, true);arrangement.save(()=>callbacks.current.onSaveLayout?.());},scene: () => runtime.current?.scene || null, controls: () => runtime.current?.controls || null, disposeSceneObjects: () => runtime.current?.dispose(), cameraPosition: (...args: unknown[]) => {
            const current = runtime.current;
            if (!current)
                return undefined;
            if (!args.length)
                return { x: current.camera.position.x, y: current.camera.position.y, z: current.camera.position.z };
            const pos = args[0] as THREE.Vector3, target = args[1] as THREE.Vector3 | undefined;
            if (![pos?.x, pos?.y, pos?.z].every(Number.isFinite))
                return current.camera.position;
            fitted.current=undefined;
            pairFit.current=undefined;
            const toTarget = target && [target.x, target.y, target.z].every(Number.isFinite) ? new THREE.Vector3(target.x, target.y, target.z) : current.controls.target.clone();
            const duration = Math.min(5000, Math.max(0, Number(args[2]) || 0));
            if (duration)
                transition.current = { from: current.camera.position.clone(), to: new THREE.Vector3(pos.x, pos.y, pos.z), fromTarget: current.controls.target.clone(), toTarget, started: performance.now(), duration };
            else {
                transition.current = null;
                current.camera.position.set(pos.x, pos.y, pos.z);
                current.controls.target.copy(toTarget);
                current.controls.update();
            }
            current.invalidate();
            return current.camera.position;
        } }), [arrangement]);
    useImperativeHandle(ref, () => engine, [engine]);
    useLayoutEffect(()=>{
        if(pairFit.current && pairFit.current.id!==props.inspectingConnection?.id)pairFit.current=undefined;
    },[props.inspectingConnection?.id]);
    const goTo = (pose: NeuralCameraPose) => {
        const duration = root.current && windowOf(root.current).matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 380;
        engine.cameraPosition(pose.position, pose.target, duration);
        areaMove.current = transition.current;
    };
    const openRecord = (index: number, zoom: boolean) => {
        const current = runtime.current, node = currentAreas?.nodes[index] as Node | undefined;
        if (!current || !node || !validPosition(node)) return;
        (props.onAreaRecord ?? props.onNodeClick)(node);
        if (!zoom || props.cameraLocked) return;
        const position = current.camera.position.clone(), target = current.controls.target.clone();
        setBack({scope:props.areaScopeKey,pose:{position,target},fitted:!!fitted.current && fitted.current.scope===props.areaScopeKey});
        const point = new THREE.Vector3(node.x, node.y, node.z);
        goTo({position: position.clone().sub(target).setLength(48).add(point), target: point});
    };
    // Canvas, controls and camera belong to this renderer generation, not to each
    // connection page. Replacement geometry is installed atomically over the old
    // visible scene; pagination never clears the canvas or resets a user's pose.
    useLayoutEffect(() => {
        const host = root.current;
        if (!host)
            return;
        const hostDoc = host.ownerDocument, hostWin = windowOf(host);
        setError('');
        setHover('');
        setUpdating(false);
        let renderer: THREE.WebGLRenderer;
        try {
            renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, stencil: true, powerPreference: 'high-performance' });
        }
        catch {
            setError('WebGL is unavailable. Choose a smaller view and retry.');
            return;
        }
        renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
        renderer.setSize(callbacks.current.width, callbacks.current.height);
        setTokenLook(readAppLook()); renderer.setClearColor(mapBackground(readAppLook()));
        const stopLook = onAppLookChange(() => { setTokenLook(readAppLook()); renderer.setClearColor(mapBackground(readAppLook())); focus(); });
        host.prepend(renderer.domElement);
        const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, callbacks.current.width / Math.max(1, callbacks.current.height), .1, 100000);
        camera.position.set(0, 0, 850);
        if(callbacks.current.initialCameraPose)camera.position.set(callbacks.current.initialCameraPose.position.x,callbacks.current.initialCameraPose.position.y,callbacks.current.initialCameraPose.position.z);
        // Match the existing ForceGraph node material/light treatment at higher counts.
        scene.add(new THREE.AmbientLight(0xcccccc, Math.PI));
        const light = new THREE.DirectionalLight(0xffffff, .6*Math.PI);
        light.position.set(0, 1, 0);
        scene.add(light);
        const controls = new OrbitControls(camera, renderer.domElement);
        if(callbacks.current.initialCameraPose)controls.target.set(callbacks.current.initialCameraPose.target.x,callbacks.current.initialCameraPose.target.y,callbacks.current.initialCameraPose.target.z);
        const cameraRecorder = createNeuralCameraRecorder(() => ({ position: camera.position, target: controls.target }), pose => { savedPose.current = pose; callbacks.current.onCameraSettled?.(pose); });
        controls.addEventListener('change', cameraRecorder.changed);
        // Wheel, orbit and pan take ownership. Never refit a hand-placed pose.
        const manualCamera=()=>{fitted.current=undefined;pairFit.current=undefined;};
        controls.addEventListener('start',manualCamera);
        hostWin.addEventListener('pagehide', cameraRecorder.flush);
        if(callbacks.current.initialCameraPose)markMemory(MEMORY_PERF_MARKS.cameraRestored,{position:{x:camera.position.x,y:camera.position.y,z:camera.position.z},target:{x:controls.target.x,y:controls.target.y,z:controls.target.z}});
        controls.enableDamping = true;
        controls.dampingFactor = .08;
        controls.enabled = !callbacks.current.cameraLocked;
        let disposed = false, contextLost = false, frame = 0, renderRequested = false, first = false, generation = 0, pointerTime = 0, dataPaintPending=false;
        let structure: CorpusStructure | undefined;
        let pending: {data:Data;edges:Uint32Array;links:Link[];classify:boolean} | null = null;
        let worker: Worker | null = null, nodes: Node[] = [], links: Link[] = [], edges = new Uint32Array(), positions = new Float32Array(), colors = new Float32Array();
        // Keep the old picture until the next layout is ready, but never use
        // its hit targets to select a record or assertion on a different map.
        let installedLinks: Link[] | undefined;
        const currentScene = () => nodes === callbacks.current.graphData.nodes &&
            installedLinks === callbacks.current.graphData.links;
        let updatingTimer: number | undefined;
        let hovered = '', selected = '', inspectingId = '';
        let nodeIndices = new Map<string, number>();
        let pointGrid: ReturnType<typeof createOverviewPointGrid> = null;
        // Keep all projection work out of the frame loop. Retire stale hit targets
        // once at the start of motion and project once when the camera settles.
        const lastProjection = new THREE.Matrix4(), projection = new THREE.Matrix4();
        let areaTimer: number | undefined, snapshot: AreaSnapshot | undefined;
        let areaScope: string | undefined, areaStructure: CorpusStructure | undefined;
        let areaNodes: Node[] | undefined, areaPositions: Float32Array | undefined;
        let areaTypes: AreaSnapshot['types'] = [], areaWidth = 0, areaHeight = 0;
        // A resize changes projected coordinates, but all-visible component
        // membership is unchanged. Preserve the open list, its input and page
        // through a fitted resize. Always discard the old hit-test projection.
        let resizingGroups: AreaSnapshot['view']['areas'] | undefined;
        const cancelAreas = (resizing = false) => {
            hostWin.clearTimeout(areaTimer);
            areaTimer = undefined;
            areaNodes = undefined;
            areaPositions = undefined;
            if (snapshot || resizingGroups) {
                resizingGroups = resizing ? (resizingGroups ?? snapshot?.view.areas) : undefined;
                snapshot = undefined;
                if (!resizingGroups) setAreas(undefined);
            }
        };
        const updateAreas = () => {
            const {width, height, areaScopeKey} = callbacks.current;
            if (!(nodeObject instanceof THREE.Points) || focusedIds || callbacks.current.densityOverview === false || arrangement.active) {
                if (areaNodes) { cancelAreas(); areaTypes = []; }
                return;
            }
            projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
            // On retry, the old edges can stay byte-identical until the first
            // missing page arrives. Only describe the screen during that gap.
            const currentStructure = callbacks.current.corpusIncomplete ? undefined : structure;
            if (areaStructure === currentStructure && areaScope === areaScopeKey && areaNodes === nodes && areaPositions === positions && areaWidth === width && areaHeight === height && lastProjection.equals(projection)) return;
            if (areaNodes !== nodes) areaTypes = [];
            const keepGroups = !!fitted.current && fitted.current.scope === areaScopeKey
                && !!currentStructure && areaStructure === currentStructure
                && areaScope === areaScopeKey && areaNodes === nodes && areaPositions === positions
                && (!!resizingGroups || (!!snapshot?.view.areas[0]?.component && (areaWidth !== width || areaHeight !== height)));
            cancelAreas(keepGroups);
            areaScope = areaScopeKey;
            areaStructure = currentStructure;
            areaNodes = nodes;
            areaPositions = positions;
            areaWidth = width;
            areaHeight = height;
            lastProjection.copy(projection);
            areaTimer = hostWin.setTimeout(() => {
                areaTimer = undefined;
                if (disposed || contextLost || hostDoc.hidden || callbacks.current.paused || callbacks.current.areaScopeKey !== areaScope || nodes !== areaNodes || positions !== areaPositions) {
                    areaNodes = undefined;
                    return;
                }
                if (!areaTypes.length) areaTypes = nodes.map(areaNodeType);
                const view = projectMapAreas(positions, areaTypes, lastProjection.elements, width, height, currentStructure);
                if (resizingGroups && view.areas[0]?.component) {
                    for (const area of view.areas) {
                        const previous = resizingGroups.find(old => old.component?.band === area.component?.band);
                        if (previous && previous.members.length === area.members.length) area.members = previous.members;
                    }
                }
                resizingGroups = undefined;
                snapshot = {scope:areaScope, nodes, types:areaTypes, view};
                setAreas(snapshot);
            }, 145);
        };
        let focusedIds: Set<string> | null = null;
        let nodeObject: TokenField | THREE.Points | null = null, lineObject: THREE.LineSegments | null = null;
        const retireWorker = () => { if (worker) {
            hostWin.clearTimeout(updatingTimer);
            if (!disposed) setUpdating(false);
            worker.onmessage = null;
            worker.onerror = null;
            worker.terminate();
            worker = null;
        } };
        // The type signs the tokens show (this view loads no pictures: it serves maps past the detailed view's size).
        const signs = new NeuralTokenAtlas();
        const retireObject = (object: TokenField | THREE.Points | THREE.LineSegments | null) => { if (!object)
            return; scene.remove(object); object.geometry.dispose(); const materials = Array.isArray(object.material) ? object.material : [object.material]; materials.forEach(material => material.dispose()); };
        const invalidate = () => { if (disposed || contextLost || hostDoc.hidden || callbacks.current.paused || renderRequested)
            return; renderRequested = true; frame = hostWin.requestAnimationFrame(render); };
        let lineOpacity = .55;
        const emphasizeSelection = () => {
            if (!(nodeObject instanceof THREE.Points) || !lineObject) return;
            const color = lineObject.geometry.attributes.color, visible = nodeObject.geometry.attributes.visible;
            const link=callbacks.current.inspectingConnection;
            inspectingId=link?.id??'';
            emphasizeCorpusLinks(edges, links, color.array as Float32Array, visible.array as Float32Array, nodeIndices.get(selected), lineOpacity,
                link?{id:link.id,source:nodeIndices.get(link.source),target:nodeIndices.get(link.target)}:undefined);
            color.needsUpdate = true;
            visible.needsUpdate = true;
        };
        const highlight = (previousHover = hovered) => {
            const previousSelected = selected;
            selected = callbacks.current.selectedNodeId ? String(callbacks.current.selectedNodeId) : '';
            if (previousSelected !== selected || inspectingId!==(callbacks.current.inspectingConnection?.id??'')) emphasizeSelection();
            if (nodeObject instanceof TokenField) {
                for (const key of new Set([previousHover, hovered, previousSelected, selected])) {
                    const index = nodeIndices.get(key);
                    if (index !== undefined) nodeObject.highlight(index, key === selected ? 3 : key === hovered ? 2 : 1);
                }
            }
            invalidate();
        };
        const focus = () => {
            if (!nodeObject)
                return;
            const focused = callbacks.current.focusedNodeIds;
            const ids = focusedIds = focused?.length ? new Set(focused) : null;
            const color = new THREE.Color();
            let priorTone: string | undefined;
            const lead = nodeObject instanceof TokenField ? tokenLead(links) : null;
            selected = callbacks.current.selectedNodeId ? String(callbacks.current.selectedNodeId) : '';
            nodes.forEach((node, i) => {
                const shown = !ids || ids.has(String(node.id));
                const tone = shown ? node.color || '#22d3ee' : '#253a48';
                // Conversion from CSS to the renderer's linear color space is
                // identical for consecutive records of the same retained type.
                if (tone !== priorTone) { color.set(tone); priorTone = tone; }
                if (nodeObject instanceof TokenField) {
                    const type = memoryGraphRecordType(String(node.type || ''), node.entity?.metadata?.worldMemoryRecordType);
                    nodeObject.style(i, color, shown ? tokenRadius(node.val) : 0, tokenIcon(type), String(node.id) === selected ? 3 : String(node.id) === hovered ? 2 : 1, tokenWeight(type) * (lead?.get(String(node.id)) ?? 1));
                } else {
                    (nodeObject!.geometry.attributes.visible.array as Float32Array)[i] = shown ? 1 : 0;
                    color.toArray(colors, i * 3);
                }
            });
            if (nodeObject instanceof TokenField) nodeObject.styled();
            else{nodeObject.geometry.attributes.color.needsUpdate = true;nodeObject.geometry.attributes.visible.needsUpdate=true;}
            if (lineObject) {
                const lineColors = lineObject.geometry.attributes.color.array as Float32Array,linePositions=lineObject.geometry.attributes.position.array as Float32Array;
                const stride = lineObject.geometry.attributes.color.itemSize;
                let visibleLinks = 0;
                const tones = new Map<string, THREE.Color>();
                links.forEach((link, i) => {
                    const muted = ids && (!ids.has(id(link.source)) || !ids.has(id(link.target)));
                    if (!muted) visibleLinks++;
                    const tone = muted ? '#162735' : link.isInferred || link.isVisualAffinity ? '#405e70'
                        : link.connection?.status === 'draft' ? '#7d9ab1' : '#a6c7dc';
                    let ink = tones.get(tone);
                    if (!ink) { ink = new THREE.Color(lookColour(tone)); tones.set(tone, ink); }
                    ink.toArray(lineColors, i * 2 * stride);
                    ink.toArray(lineColors, (i * 2 + 1) * stride);
                    for (let component = 0; component < 3; component++) {
                        linePositions[i * 6 + component] = muted ? 0 : positions[edges[i * 2] * 3 + component];
                        linePositions[i * 6 + 3 + component] = muted ? 0 : positions[edges[i * 2 + 1] * 3 + component];
                    }
                });
                const partial = links.length < callbacks.current.graphData.links.length;
                callbacks.current.onLimitedLinks?.(partial ? visibleLinks : undefined);
                // The drawing stays within the edge budget. Reduce accumulated
                // opacity in dense views and restore contrast on focus.
                if (lineObject.material instanceof THREE.LineBasicMaterial) {
                    lineOpacity = Math.max(.005, Math.min(.55, 360 / Math.max(1, visibleLinks)));
                    lineObject.material.opacity = nodeObject instanceof TokenField ? .55 : 1;
                    emphasizeSelection();
                    lineObject.renderOrder = nodeObject instanceof TokenField ? 0 : -1;
                }
                lineObject.geometry.attributes.color.needsUpdate = true;lineObject.geometry.attributes.position.needsUpdate=true;
                lineObject.geometry.boundingSphere = null;
                lineObject.geometry.boundingBox = null;
            }
            invalidate();
        };
        const updateLines = () => {
            // Focus fills every line position and color. Reuse exact-size
            // geometry if the edge count did not change.
            const stride = nodeObject instanceof THREE.Points ? 4 : 3;
            if (!lineObject || lineObject.geometry.attributes.position.array.length !== edges.length * 3 ||
                lineObject.geometry.attributes.color.itemSize !== stride) {
                const geometry = new THREE.BufferGeometry();
                geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(edges.length * 3), 3));
                geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(edges.length * stride), stride));
                const material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .55, depthWrite: false });
                const next = new THREE.LineSegments(geometry, material);
                retireObject(lineObject);
                lineObject = next;
                scene.add(next);
            }
            dataPaintPending = true;
            focus();
        };
        const install = (data: Data, indices: Map<string, number>, newEdges: Uint32Array, activeLinks: Link[], result: Float32Array, nextStructure?: CorpusStructure) => {
            structure = nextStructure;
            retireAreaMove();
            const detailed = data.nodes.length <= DETAILED_BATCH_NODE_LIMIT;
            const geometry = new THREE.BufferGeometry();
            if (!detailed) {
                geometry.setAttribute('position', new THREE.BufferAttribute(result, 3));
                geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(data.nodes.length * 3), 3));
                geometry.setAttribute('visible',new THREE.BufferAttribute(new Float32Array(data.nodes.length).fill(1),1));
                geometry.computeBoundingSphere();
            }
            const material = detailed ? null : neuralCorpusMaterial();
            const next: TokenField | THREE.Points = detailed ? new TokenField(data.nodes.length, signs.texture) : new THREE.Points(geometry, material!);
            if (next instanceof TokenField) { data.nodes.forEach((_node, i) => next.place(i, result[i * 3], result[i * 3 + 1], result[i * 3 + 2])); next.moved(); }
            const old = nodeObject;
            nodeObject = next;
            scene.add(next);
            retireObject(old);
            nodes = data.nodes;
            installedLinks = data.links;
            nodeIndices = indices;
            links = activeLinks;
            edges = newEdges;
            positions = result;
            pointGrid = next instanceof THREE.Points ? createOverviewPointGrid(result) : null;
            colors = next instanceof THREE.Points ? next.geometry.attributes.color.array as Float32Array : new Float32Array();
            nodes.forEach((node, i) => { node.x = result[i * 3]; node.y = result[i * 3 + 1]; node.z = result[i * 3 + 2]; });
            updateLines();
            if (!first && detailed && !callbacks.current.initialCameraPose) {
                const box=new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(result,3)),center=box.getCenter(new THREE.Vector3());
                const tangent=Math.tan(camera.fov*Math.PI/360),horizontal=tangent*camera.aspect;
                let distance=400;
                for(let i=0;i<result.length;i+=3)distance=Math.max(distance,(result[i+2]-center.z)+Math.max((Math.abs(result[i]-center.x)+8)/horizontal,(Math.abs(result[i+1]-center.y)+8)/tangent));
                controls.target.copy(center);camera.position.copy(center).add(new THREE.Vector3(0,0,distance*1.1));camera.updateProjectionMatrix();controls.update();
            }
            setError('');
            invalidate();
            callbacks.current.onEngineStop();
            markMemory(MEMORY_PERF_MARKS.engineReady, { nodeCount: nodes.length });
        };
        const update = (data: Data, explicitPositions = false) => {
            if (disposed) return;
            if (!currentScene() && (hovered || down || pendingPointer)) pointerLeave();
            if (data.nodes.length > OVERVIEW_NODE_LIMIT) {
                ++generation;
                retireWorker();
                pending=null;
                setError('Overview limit is 100,000 nodes. Narrow the view.');
                return;
            }
            let revision = generation;
            const indices = data.nodes === nodes ? nodeIndices : new Map<string, number>();
            if (indices !== nodeIndices) data.nodes.forEach((node, i) => indices.set(String(node.id), i));
            const endpoints: number[] = [], activeLinks: Link[] = [];
            for (const link of data.links) {
                const a = indices.get(id(link.source)), b = indices.get(id(link.target));
                if (a === undefined || b === undefined)
                    continue;
                if (activeLinks.length === OVERVIEW_EDGE_LIMIT)
                    break;
                endpoints.push(a, b);
                activeLinks.push(link);
            }
            const newEdges = new Uint32Array(endpoints);
            if(callbacks.current.storyLayout || (explicitPositions && data.nodes.every(validPosition))){
                revision=++generation;retireWorker();pending=null;
                install(data,indices,newEdges,activeLinks,graphPositions(data.nodes));return;
            }
            // The final edge read may arrive after node geometry has settled.
            // Only the initial untouched read may move those positions.
            const classify = Boolean(callbacks.current.corpusReadSettled && !callbacks.current.corpusIncomplete && callbacks.current.mayArrangeCorpus?.()
                && data.nodes.length > DETAILED_BATCH_NODE_LIMIT && activeLinks.length > 0 && !arrangement.active
                && activeLinks.length === data.links.length && !activeLinks.some(l => l.isInferred || l.isVisualAffinity));
            const sameEdges = (previous: Uint32Array) => previous.length === newEdges.length
                && previous.every((endpoint, i) => endpoint === newEdges[i]);
            // Incoming edge pages share the in-flight node layout. Retain its
            // worker rather than cancelling a multi-second layout on every read.
            if(worker&&pending&&pending.classify===classify&&(!classify||sameEdges(pending.edges))&&pending.data.nodes.length===data.nodes.length&&pending.data.nodes.every((node,i)=>String(node.id)===String(data.nodes[i].id))){
                pending={data,edges:newEdges,links:activeLinks,classify};return;
            }
            revision=++generation;retireWorker();pending=null;
            const sameNodes = nodes.length === data.nodes.length && nodes.every((node, i) => String(node.id) === String(data.nodes[i].id));
            if (sameNodes && nodeObject && !classify) {
                if (structure && (!sameEdges(edges) || activeLinks.some(l => l.isInferred || l.isVisualAffinity)
                    || activeLinks.length !== data.links.length)) {
                    structure = undefined;
                    cancelAreas();
                } else if (structure) {
                    const mask = componentDraftMask(structure.bands, newEdges, activeLinks);
                    if (mask !== structure.draftMask) {
                        structure.draftMask = mask;
                        cancelAreas();
                    }
                }
                if (nodes.some((node,i) => node.entity?.metadata?.canonicalObjectId !== data.nodes[i].entity?.metadata?.canonicalObjectId)) retireAreaMove();
                nodes = data.nodes;
                installedLinks = data.links;
                setError('');
                nodes.forEach((node, i) => { node.x = positions[i * 3]; node.y = positions[i * 3 + 1]; node.z = positions[i * 3 + 2]; });
                links = activeLinks;
                edges = newEdges;
                updateLines();
                callbacks.current.onEngineStop();
                return;
            }
            if(callbacks.current.layoutRestored&&data.nodes.every(validPosition)){
                install(data,indices,newEdges,activeLinks,graphPositions(data.nodes));return;
            }
            const existing = nodeIndices;
            const seed = new Float32Array(data.nodes.length * 3);
            data.nodes.forEach((node, i) => {
                const old = existing.get(String(node.id));
                if (old !== undefined) {
                    seed[i * 3] = positions[old * 3];
                    seed[i * 3 + 1] = positions[old * 3 + 1];
                    seed[i * 3 + 2] = positions[old * 3 + 2];
                    return;
                }
                if (validPosition(node)) {
                    seed[i * 3] = node.x!;
                    seed[i * 3 + 1] = node.y!;
                    seed[i * 3 + 2] = node.z!;
                    return;
                }
                let hash = 2166136261;
                for (const char of String(node.id))
                    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
                const angle = (hash >>> 0) / 4294967296 * Math.PI * 2, v = ((Math.imul(hash, 2246822519) >>> 0) / 4294967296) * 2 - 1, radius = (80 + ((Math.imul(hash, 3266489917) >>> 0) / 4294967296) * 240) * Math.max(1,Math.cbrt(data.nodes.length/2000));
                seed[i * 3] = Math.cos(angle) * Math.sqrt(1 - v * v) * radius;
                seed[i * 3 + 1] = v * radius;
                seed[i * 3 + 2] = Math.sin(angle) * Math.sqrt(1 - v * v) * radius;
            });
            try {
                worker = new Worker(new URL('./neuralOverview.worker.ts', import.meta.url), { type: 'module' });
            }
            catch {
                setError('Layout worker unavailable. Existing graph is preserved; retry a smaller view.');
                return;
            }
            worker.onmessage = (event: MessageEvent<{
                positions: Float32Array;
                structure?: CorpusStructure;
                error?: string;
            }>) => { if (disposed || revision !== generation)
                return; retireWorker(); if (event.data.error) {
                pending = null;
                setError(event.data.error);
                return;
            }
                const latest=pending;
                pending=null;
                if (classify && (callbacks.current.corpusIncomplete || !callbacks.current.mayArrangeCorpus?.())) {
                    update(latest?.data || data);
                    return;
                }
                const classified = event.data.structure;
                if (classified) classified.draftMask = componentDraftMask(classified.bands, newEdges, latest?.links || activeLinks);
                // Replacement metadata accepted into the pending layout has
                // identical ordered node IDs, so the original index is exact.
                install(latest?.data||data,indices,latest?.edges||newEdges,latest?.links||activeLinks,event.data.positions,classified);
            };
            worker.onerror = () => {
                if (disposed || revision !== generation) return;
                retireWorker();
                pending = null;
                setError('Layout did not finish. Existing graph is preserved.');
            };
            pending={data,edges:newEdges,links:activeLinks,classify};
            if (nodeObject && !currentScene()) {
                setError('');
                updatingTimer = hostWin.setTimeout(() => setUpdating(true), 250);
            }
            worker.postMessage({ seed, edges: newEdges, structure: classify },[seed.buffer]);
        };
        const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2(), identityMatrix = new THREE.Matrix4();
        const pick = (event: PointerEvent, click: boolean) => {
            if (!nodeObject || !currentScene() || disposed || contextLost || hostDoc.hidden || callbacks.current.paused)
                return;
            pointerTime = performance.now();
            const rect = renderer.domElement.getBoundingClientRect();
            pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
            raycaster.setFromCamera(pointer, camera);
            raycaster.params.Points.threshold = 3;
            raycaster.params.Line.threshold = 2;
            const visibleIds = focusedIds;
            const visible = (index: number) => !visibleIds || visibleIds.has(String(nodes[index]?.id));
            let index: number | undefined;
            // The overview's Points geometry is world-space, unindexed, and
            // full-range. Fall back to Three if future rendering changes that.
            if (snapshot && nodeObject instanceof THREE.Points && nodeObject.matrixWorld.equals(identityMatrix)) {
                const view = snapshot.view;
                index = view.pick((pointer.x + 1) * .5 * view.width, (1 - pointer.y) * .5 * view.height,
                    directView.current ? 5 : 2.5, nodeIndices.get(selected), nodeObject.geometry.attributes.visible.array as Float32Array);
            } else if (pointGrid && nodeObject instanceof THREE.Points && nodeObject.matrixWorld.equals(identityMatrix)
                && nodeObject.geometry.index === null && nodeObject.geometry.drawRange.start === 0
                && nodeObject.geometry.drawRange.count >= nodes.length) {
                index = pointGrid.pick(raycaster.ray, raycaster.params.Points.threshold ?? 1, raycaster.near, raycaster.far, visible);
            } else {
                const hit = raycaster.intersectObject(nodeObject, false).find(hit => {
                    const candidate = nodeObject instanceof TokenField ? hit.instanceId : hit.index;
                    return candidate !== undefined && visible(candidate);
                });
                index = nodeObject instanceof TokenField ? hit?.instanceId : hit?.index;
            }
            const node = index === undefined ? undefined : nodes[index];
            if (click) {
                if (node)
                    callbacks.current.onNodeClick(node);
                else if (lineObject) {
                    const link = raycaster.intersectObject(lineObject, false).find(hit=>{const link=hit.index===undefined?undefined:links[Math.floor(hit.index/2)];return link&&(!visibleIds||visibleIds.has(id(link.source))&&visibleIds.has(id(link.target)));});
                    if (link?.index !== undefined)
                        callbacks.current.onLinkClick(links[Math.floor(link.index / 2)]);
                }
            }
            else {
                setHover(node?.name || '');
                const under = node ? String(node.id) : '';
                if (under !== hovered) {
                    const previous = hovered;
                    hovered = under;
                    highlight(previous);
                }
                callbacks.current.onNodeHover(node || null);
            }
        };
        let down: {
            x: number;
            y: number;
        } | null = null;
        let pendingPointer:PointerEvent|null=null,lastPointer:PointerEvent|null=null,pointerTimer:ReturnType<typeof setTimeout>|undefined;
        const clearPointer=()=>{clearTimeout(pointerTimer);pointerTimer=undefined;pendingPointer=null;};
        const pointerDown = (event: PointerEvent) => { clearPointer();transition.current = null; down = { x: event.clientX, y: event.clientY }; };
        const pointerUp = (event: PointerEvent) => { if (down && event.button === 0 && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 4)
            pick(event, true); down = null; };
        const pointerMove = (event: PointerEvent) => {
            lastPointer=event;
            if(down)return;
            const remaining=100-(performance.now()-pointerTime);
            if(callbacks.current.storyLayout||remaining<=0){clearPointer();pick(event,false);return;}
            // Keep the final pointer location. A leading-only throttle dropped
            // a quick arrival and never picked the node once the mouse stopped.
            pendingPointer=event;
            if(pointerTimer===undefined)pointerTimer=setTimeout(()=>{pointerTimer=undefined;const latest=pendingPointer;pendingPointer=null;if(latest&&!disposed&&!down)pick(latest,false);},remaining);
        };
        const pointerLeave = () => { clearPointer();lastPointer=null;down = null; setHover(''); const previous = hovered; hovered = ''; highlight(previous); callbacks.current.onNodeHover(null); };
        const lost = (event: Event) => { event.preventDefault(); contextLost = true; hostWin.cancelAnimationFrame(frame); renderRequested = false; if (!disposed)
            callbacks.current.onRecoveryNeeded(); };
        const restored = () => { contextLost = false; invalidate(); };
        const visibilityChanged = () => { if (hostDoc.hidden) {
            clearPointer();
            cameraRecorder.flush(); arrangement.save(() => callbacks.current.onSaveLayout?.());
            hostWin.cancelAnimationFrame(frame);
            renderRequested = false;
        }
        else
            invalidate(); };
        renderer.domElement.addEventListener('pointerdown', pointerDown);
        renderer.domElement.addEventListener('pointerup', pointerUp);
        renderer.domElement.addEventListener('pointermove', pointerMove);
        renderer.domElement.addEventListener('pointerleave', pointerLeave);
        renderer.domElement.addEventListener('pointercancel', pointerLeave);
        renderer.domElement.addEventListener('webglcontextlost', lost);
        renderer.domElement.addEventListener('webglcontextrestored', restored);
        hostDoc.addEventListener('visibilitychange', visibilityChanged);
        controls.addEventListener('change', invalidate);
        const render = () => {
            renderRequested = false;
            if (disposed || contextLost || hostDoc.hidden || callbacks.current.paused)
                return;
            controls.update();
            const move = transition.current;
            if (move) {
                const t = Math.min(1, (performance.now() - move.started) / move.duration), ease = 1 - Math.pow(1 - t, 3);
                camera.position.lerpVectors(move.from, move.to, ease);
                controls.target.lerpVectors(move.fromTarget, move.toTarget, ease);
                camera.lookAt(controls.target);
                if (t === 1)
                    transition.current = null;
                invalidate();
            }
            if (nodeObject instanceof TokenField) nodeObject.prepare(renderer, camera.position.distanceTo(controls.target));
            if (nodeObject instanceof THREE.Points && nodeObject.material instanceof THREE.ShaderMaterial) {
                const {ratio, crowded, chosen, under} = nodeObject.material.uniforms;
                ratio.value = renderer.getPixelRatio();
                crowded.value = !focusedIds && !directView.current ? 1 : 0;
                chosen.value = nodeIndices.get(selected) ?? -1;
                under.value = nodeIndices.get(hovered) ?? -1;
            }
            renderer.render(scene, camera);
            updateAreas();
            labels.current?.update(camera);
            // A bounded Story can reflow under a stationary pointer. Re-pick
            // only while an already requested frame is drawing; no idle loop.
            if(callbacks.current.storyLayout&&lastPointer&&!down)pick(lastPointer,false);
            if(nodeObject&&dataPaintPending){dataPaintPending=false;markMemory(MEMORY_PERF_MARKS.graphUpdateRendered,{nodeCount:nodes.length,linkCount:links.length,drawCalls:renderer.info.render.calls});}
            if (nodeObject && !first) {
                first = true;
                markMemory(MEMORY_PERF_MARKS.firstRenderedFrame, { nodeCount: nodes.length, linkCount: links.length, drawCalls: renderer.info.render.calls, bufferBytes: positions.byteLength + edges.byteLength + (lineObject?.geometry.attributes.position.array.byteLength || 0) + (lineObject?.geometry.attributes.color.array.byteLength || 0) });
            }
        };
        const dispose = () => { if (disposed)
            return; controls.removeEventListener('start',manualCamera); hostWin.clearTimeout(areaTimer);stopLook();clearPointer();cameraRecorder.flush(); arrangement.save(() => callbacks.current.onSaveLayout?.()); controls.removeEventListener('change', cameraRecorder.changed); hostWin.removeEventListener('pagehide', cameraRecorder.flush); disposed = true; transition.current = null; hostWin.cancelAnimationFrame(frame); retireWorker(); pending = null; lastPointer = null; hostDoc.removeEventListener('visibilitychange', visibilityChanged); controls.removeEventListener('change', invalidate); controls.dispose(); renderer.domElement.remove(); renderer.domElement.removeEventListener('pointerdown', pointerDown); renderer.domElement.removeEventListener('pointerup', pointerUp); renderer.domElement.removeEventListener('pointermove', pointerMove); renderer.domElement.removeEventListener('pointerleave', pointerLeave); renderer.domElement.removeEventListener('pointercancel', pointerLeave); renderer.domElement.removeEventListener('webglcontextlost', lost); renderer.domElement.removeEventListener('webglcontextrestored', restored); nodes = []; links = []; nodeIndices.clear(); focusedIds = null; pointGrid = null; edges = new Uint32Array(); positions = new Float32Array(); colors = new Float32Array(); retireDetachedCanvas(() => { retireObject(nodeObject); retireObject(lineObject); signs.dispose(); scene.clear(); renderer.dispose(); renderer.forceContextLoss(); }, hostWin); };
        runtime.current = { scene, camera, controls, renderer, invalidate, dispose, update, focus, highlight,
            point(key) {
                const index=nodeIndices.get(key);
                return index===undefined?undefined:new THREE.Vector3().fromArray(positions,index*3);
            },
        };
        markMemory(MEMORY_PERF_MARKS.rendererInit, { nodeCount: callbacks.current.graphData.nodes.length, linkCount: callbacks.current.graphData.links.length, renderer: 'batched-overview' });
        markMemory(MEMORY_PERF_MARKS.canvasAttached, { nodeCount: callbacks.current.graphData.nodes.length });
        markMemory(MEMORY_PERF_MARKS.controlsInteractive, { nodeCount: callbacks.current.graphData.nodes.length });
        invalidate();
        return () => { dispose(); runtime.current = null; };
    }, [props.rendererKey]);
    // Its own saved pose is not one to restore: that would stop a zoom or a flight that is under way.
    useEffect(()=>{if(props.initialCameraPose&&props.initialCameraPose!==savedPose.current){const current=runtime.current;if(!current)return;fitted.current=undefined;pairFit.current=undefined;transition.current=null;current.camera.position.set(props.initialCameraPose.position.x,props.initialCameraPose.position.y,props.initialCameraPose.position.z);current.controls.target.set(props.initialCameraPose.target.x,props.initialCameraPose.target.y,props.initialCameraPose.target.z);current.controls.update();current.invalidate();}},[props.initialCameraPose]);
    useRestingDrawing(() => { const current = runtime.current; return current && { renderer: current.renderer, size: () => ({ width: props.width, height: props.height }), draw: () => current.renderer.render(current.scene, current.camera) }; });
    useEffect(() => { runtime.current?.update(props.graphData as Data); }, [props.graphData, props.rendererKey, props.corpusReadSettled]);
    useEffect(() => { runtime.current?.focus(); }, [props.focusedNodeIds]);
    useEffect(() => { runtime.current?.highlight(); }, [props.selectedNodeId,props.inspectingConnection?.id,props.captionNodeIds,grouped,sparse,props.densityOverview,props.areaScopeKey,props.corpusIncomplete]);
    useEffect(() => { if (runtime.current)
        runtime.current.controls.enabled = !props.cameraLocked; }, [props.cameraLocked]);
    useEffect(() => { if (!paused)
        runtime.current?.invalidate(); }, [paused]);
    useEffect(() => { const current = runtime.current; if (current) {
        current.camera.aspect = props.width / Math.max(1, props.height);
        current.camera.updateProjectionMatrix();
        current.renderer.setSize(props.width, props.height);
        current.invalidate();
        // Reuse the actual WebGL projection after a native resize. Collapse a
        // drag or sidebar animation into one bounds check, not one scan per frame.
        const pair=pairFit.current,owner=pair||fitted.current;
        if(!owner || owner.scope!==props.areaScopeKey || props.cameraLocked || !root.current)return;
        const host=windowOf(root.current);
        const timer=host.setTimeout(()=>{
            if(callbacks.current.areaScopeKey!==owner.scope || current!==runtime.current)return;
            if(pair && pair===pairFit.current)engine.fitConnection?.(0);
            else if(owner===fitted.current)engine.fitCorpus?.(0);
        },100);
        return ()=>host.clearTimeout(timer);
    } }, [props.width,props.height,engine]);
    return <div ref={root} className="absolute inset-0" data-renderer="batched-overview" data-detail={props.graphData.nodes.length <= DETAILED_BATCH_NODE_LIMIT ? 'instanced' : 'corpus'}>
  {available && !paused && currentAreas && !zoomed && grouped && !inspecting &&
    <NeuralMapAreas snapshot={currentAreas} locked={props.cameraLocked} onOpen={openRecord}/>}
  {available && !paused && zoomed &&
    <NeuralAreaReturn width={props.width} height={props.height} locked={props.cameraLocked}
      onReopen={props.onReopenConnection} onDismiss={props.onDismissConnection}
      onReturn={() => {
        if(!back || props.cameraLocked)return;
        props.onReturnToAreas?.();
        const duration=root.current && windowOf(root.current).matchMedia('(prefers-reduced-motion: reduce)').matches?0:380;
        if(back.fitted && engine.fitCorpus?.(duration,true)) areaMove.current=transition.current;
        else goTo(back.pose);
        setBack(undefined);
      }}/>}
  <NeuralFocusLabels ref={labels} nodes={props.graphData.nodes} links={props.graphData.links} focusedNodeIds={grouped || zoomed ? props.densityAnchorIds : props.focusedNodeIds||props.captionNodeIds} selectedNodeId={props.selectedNodeId} compactSelectedLabel={props.compactSelectedLabel} compactCaptions={props.compactCaptions} storyLayout={props.storyLayout} onStoryLabelSizes={props.onStoryLabelSizes} width={props.width} height={props.height} onNodeClick={props.onNodeClick} onNodeHover={props.onNodeHover}/>
  {updating && !paused && <div role="status" data-neural-occlusion className="pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 rounded-xl [background:var(--ge-inset)] px-3 py-2 text-xs text-(--ge-ink)">Updating map…</div>}
  {error && <div className="absolute top-16 left-3 rounded-xl border border-amber-200/20 bg-[#101b27] px-3 py-2 text-xs text-amber-100" role="status">{error}</div>}
  {!props.onLimitedLinks && props.graphData.links.length > OVERVIEW_EDGE_LIMIT && <div role="status" data-neural-occlusion className="absolute top-16 left-3 rounded-xl [background:var(--ge-inset)] px-3 py-2 text-xs text-(--ge-ink)">First {OVERVIEW_EDGE_LIMIT.toLocaleString()} links shown · narrow the graph to inspect the remainder</div>}
  {hover && <div className="absolute bottom-4 left-4 rounded-xl [background:var(--ge-inset)] p-3 text-sm text-(--ge-accent) pointer-events-none">{hover}</div>}
  <div data-neural-occlusion className="neural-camera-controls" data-story={props.focusedNodeIds?.length ? 'true' : undefined}>
    {available && !zoomed && !sparse && !inspecting && <button type="button" aria-label="Show group summaries" aria-pressed={showAreas}
      title={showAreas ? 'Show individual records' : 'Show group summaries'} onClick={() => setShowAreas(!showAreas)}><Grid2X2/></button>}
    {[
            { label: props.cameraLocked ? 'Unlock Neural Map navigation' : 'Lock Neural Map navigation', icon: props.cameraLocked ? Lock : Unlock, action: props.onToggleCameraLock },
            { label: props.storyLayout ? 'Return to whole map' : 'Recenter main graph', icon: ScanEye, action: props.onResetView }, ...(props.onFitMap ? [{ label: 'Fit map', icon: Maximize2, action: props.onFitMap, disabled: props.fitDisabled }] : []), { label: 'Zoom In', icon: ZoomIn, action: () => props.onZoom('in') }, { label: 'Zoom Out', icon: ZoomOut, action: () => props.onZoom('out') }
        ].map(item => <button key={item.label} type="button" aria-label={item.label} aria-pressed={item.label.includes('navigation') ? props.cameraLocked : undefined} title={item.label} disabled={'disabled' in item ? item.disabled : undefined} onClick={item.action}><item.icon/></button>)}</div>
 </div>;
});
export default NeuralOverviewCanvas;
