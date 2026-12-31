import * as neuralFixtureCache from '../../../src/features/neural-map/ui/neuralGraphWorkspaceCache';
import {useNativeWindowVisible} from '../../../src/shared/nativeVisibility';
import {applyNeuralLayout,captureNeuralLayout,rememberNeuralLayout,restoreNeuralLayout,clearNeuralLayoutSession} from '../../../src/features/neural-map/ui/neuralLayoutState';
import {Vector3} from 'three';
import NeuralClusterStory, {NeuralClusterHeading} from '../../../src/features/neural-map/ui/NeuralClusterStory';
import NeuralNodeDetails from '../../../src/features/neural-map/ui/NeuralNodeDetails';
import NeuralNodePreview from '../../../src/features/neural-map/ui/NeuralNodePreview';
import NeuralStoryPicker from '../../../src/features/neural-map/ui/NeuralStoryPicker';
import type {Entity} from '../../../src/store/useEntityStore';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import NeuralGraphCanvas from '../../../src/features/neural-map/ui/NeuralGraphCanvas';
import './appStyles';
import '../../../src/features/neural-map/ui/neuralWorkbench.css';
import '../../../src/features/neural-map/ui/neuralControls.css';
import '../../../src/features/neural-map/ui/neuralBar.css';
import type { NeuralGraphEngineHandle } from '../../../src/features/neural-map/ui/neuralGraphEngine';
import { useNeuralSearch } from '../../../src/features/neural-map/ui/useNeuralSearch';
import { useObservedElementSize } from '../../../src/features/neural-map/ui/neuralRendererLifecycle';
import { neuralCaptionNodeIds } from '../../../src/features/neural-map/ui/neuralCaptionNodeIds';

(window as any).neuralFixtureCache = neuralFixtureCache;
(window as any).neuralFixtureLayoutCache = {
  capture: captureNeuralLayout, remember: rememberNeuralLayout,
  restore: restoreNeuralLayout, clear: clearNeuralLayoutSession,
};
(window as any).neuralFixtureSearchWorker = () => new Worker(new URL('../../../src/features/neural-map/ui/neuralSearch.worker.ts', import.meta.url), {type:'module'});
const params = new URLSearchParams(location.search);

// Optional, visible instrumentation for computer-use qualification. This touches
// only the synthetic fixture and adds no render loop to production components.
if(params.has('measureDraws')){
 let draws=0;
 for(const prototype of [WebGLRenderingContext.prototype,WebGL2RenderingContext.prototype]){
  for(const name of ['drawArrays','drawElements'] as const){
   const original=(prototype as any)[name];
   (prototype as any)[name]=function(...args:unknown[]){draws++;return Reflect.apply(original,this,args);};
  }
 }
 const counter=document.createElement('output');
 counter.dataset.testid='renderer-draw-count';counter.setAttribute('aria-label','Renderer draw count');
 counter.style.cssText='position:fixed;right:12px;bottom:12px;z-index:9999;padding:8px;background:#061422;color:#cfdeeb;font:12px monospace';
 document.body.append(counter);
 const timer=setInterval(()=>{counter.textContent='Draw calls: '+draws+' · Engine stops: '+performance.getEntriesByName('memory:engine-stop').length;},250);
 window.addEventListener('pagehide',()=>clearInterval(timer),{once:true});
}
const initialCount = Math.min(100000, Math.max(1, Number(params.get('nodes')) || 100));
const noOp = () => {};
const storyMode=params.get('story')==='2';
const storyMembers=Math.min(80,Math.max(2,Number(params.get('members'))||17));
const photo='https://science.nasa.gov/wp-content/uploads/2023/06/webb-flickr-52259221868-30e1c78f0c-4k-jpg.webp';
const storyNames=['Infrared astronomy','Webb reveals previously hidden regions of star formation','Infrared observation reveals stellar structure','Researchers compare two recorded observations','Instrument sensitivity shapes the evidence','Dust clouds and star formation','Webb telescope','NASA Science','Cosmic Cliffs','Infrared imaging','Star formation','Observation methods','Source lineage','Publications','Research context','Instrument limitations','Unreviewed interpretation'];


// ?news=1: a synthetic map shaped like a loaded news Memory (14 Dec 2026, owner: "really clustered together ... looks
// like a fly's brain"): subjects (topics, places, organisations, people) that many articles share, a few of them very
// busy, articles linked to one to four subjects, and a fifth of the records with no links. Names are on, as in the app.
const newsMode=params.get('news')==='1';
function newsGraph(count:number){
  let seed=20261214;const random=()=>(seed=(seed*1664525+1013904223)>>>0)/4294967296;
  const kinds=['concept','location','organization','person'] as const,kindNames={concept:'topic',location:'place',organization:'organisation',person:'person'};
  const hubCount=Math.max(8,Math.round(count*.07)),looseCount=Math.round(count*.2),articleCount=Math.max(0,count-hubCount-looseCount);
  const hubs=Array.from({length:hubCount},(_,index)=>{const type=kinds[index%4];return {id:`h${index}`,name:`Synthetic ${kindNames[type]} ${Math.floor(index/4)+1}`,color:'#61bdce',val:1,entity:{id:`h${index}`,name:`Synthetic ${kindNames[type]} ${Math.floor(index/4)+1}`,type}};});
  // Zipf weights: the first subjects are shared by many articles.
  const weights=hubs.map((_,index)=>1/Math.pow(index+1,.95)),total=weights.reduce((sum,value)=>sum+value,0);
  const pick=()=>{let r=random()*total;for(let index=0;index<weights.length;index++){r-=weights[index];if(r<=0)return index;}return weights.length-1;};
  const articles=Array.from({length:articleCount},(_,index)=>({id:`a${index}`,name:`Synthetic article ${index+1} about a recorded event`,color:'#8fb7cf',val:1,entity:{id:`a${index}`,name:`Synthetic article ${index+1} about a recorded event`,type:'document'}}));
  const loose=Array.from({length:looseCount},(_,index)=>({id:`l${index}`,name:`Synthetic record ${index+1}`,color:'#7d8b99',val:1,entity:{id:`l${index}`,name:`Synthetic record ${index+1}`,type:'concept'}}));
  const links:{source:string;target:string;strength:number;evidence:string}[]=[];
  for(const article of articles){const k=1+Math.floor(random()*random()*4),chosen=new Set<number>();while(chosen.size<k)chosen.add(pick());for(const hub of chosen)links.push({source:article.id,target:`h${hub}`,strength:.8,evidence:'Synthetic mention'});}
  const degree=new Map<string,number>();for(const link of links)for(const id of [link.source,link.target])degree.set(id,(degree.get(id)||0)+1);
  for(const hub of hubs)hub.val=1+Math.min(6,Math.sqrt(degree.get(hub.id)||0)/2);
  return {nodes:[...hubs,...articles,...loose],links};
}

function Graph({ count, dense }: { count: number; dense: boolean }) {
  const nativeVisible=useNativeWindowVisible();
  const graph = useMemo(() => {
    if(newsMode)return newsGraph(count) as any;
    const nodes = Array.from({ length: count }, (_, index) => ({ id: `n${index}`, name: params.has('story')?(index%100===0?`Topic ${Math.floor(index/100)+1}`:`Source record ${index}`):`Event ${index}`,
      color: params.has('story')?(index%100===0?'#d9aa42':'#61bdce'):index % 2 ? '#00d9ff' : '#a78bfa', val: params.has('story')&&index%100===0?3:1, entity: { description: 'Storm Texas', aliases: ['Cyclone', 'Windrunner'] } }));
    const links = nodes.slice(1).flatMap((node, index) => Array.from({ length: dense ? 4 : 1 }, (_, edge) => ({
      source: params.has('story')?`n${Math.floor(Number(node.id.slice(1))/100)*100}`:`n${index}`, target: node.id, strength: .8, evidence: `Assertion ${edge}`,
    })));
    if(storyMode){for(let i=0;i<storyMembers&&i<nodes.length;i++){
      nodes[i].name=storyNames[i]||`Additional retained source ${i} with a complete publication caption`;nodes[i].color=i>0&&i<6?'#61bdce':'#cda74a';
      nodes[i].entity={id:nodes[i].id,name:nodes[i].name,type:i>0&&(i<6||i>=17)?'document':'concept',description:i===1?'The source image records Webb’s observation of the Cosmic Cliffs. The retained source links this document to infrared astronomy. This fixture demonstrates source inspection; its additional publications and relations are synthetic.':'Illustrative qualification record. Its topic and mention links describe classification, not independent corroboration.',metadata:{publisher:i<6?'NASA Science · qualification fixture':undefined,publishedAt:i>0&&i<6?`2022-07-${11+i}T12:00:00Z`:undefined,...(i===1?{imageUrl:photo,url:'https://science.nasa.gov/mission/webb/webbs-first-images/'}:{})},createdAt:1,updatedAt:1} as any;
    }}
    const data={ nodes, links:links.filter((edge,i)=>edge.source!==edge.target&&(!params.has('coverageFixture')||dense||i%3===0)) };
    if(params.has('restore'))applyNeuralLayout((window as any).fixtureLayout,'fixture-request',data.nodes,data.links);
    return data;
  }, [count, dense]);
  const restored=Boolean(params.has('restore')&&(window as any).fixtureLayout?.ids.length===count);
  // The saved camera is read once, when this map mounts, as the app does (NeuralGraphCanvas keeps it in a ref): a later
  // render (a hover) must not hand the canvas an older pose than the one the camera now has.
  const [incomplete,setIncomplete]=useState(false);
  const [limited,setLimited]=useState<number>();
  const [cameraAtMount]=useState(()=>restored?(window as any).fixtureCamera:params.has('coverageFixture')
    ?{position:{x:0,y:0,z:1800},target:{x:0,y:0,z:0}}:undefined);
  const saveLayout=useCallback(()=>{if(params.has('restore')){const value=captureNeuralLayout('fixture','fixture-request',graph.nodes,graph.links);if(value){(window as any).fixtureLayout=value;void rememberNeuralLayout(value);}}},[graph]);
  const newsCaptions=useMemo(()=>newsMode?neuralCaptionNodeIds(graph.nodes as any,graph.links as any):undefined,[graph]);
  const [extraLinks,setExtraLinks]=useState(false),[focus,setFocus]=useState(false),[hovered,setHovered]=useState<Entity|null>(null),[storyPicker,setStoryPicker]=useState(false);
  const displayedGraph=useMemo(()=>extraLinks?{nodes:params.has('areaPaging')?graph.nodes.map(node=>({...node})):graph.nodes,links:[...graph.links,...graph.nodes.slice(2).map((node,index)=>({source:'n'+index,target:node.id,strength:.8,evidence:'Additional recorded fixture relation'}))]}:graph,[graph,extraLinks]);
  const [locked, setLocked] = useState(false), [selected, setSelected] = useState(''), [query, setQuery] = useState('');
  const { ref: viewportRef, size } = useObservedElementSize<HTMLDivElement>();
  const [sidebar, setSidebar] = useState(false), [covered, setCovered] = useState(false);
  const engine = useRef<NeuralGraphEngineHandle | null>(null);
  const search = useNeuralSearch(graph.nodes, query);
  useEffect(() => {
    (window as any).neuralFixtureNodes = graph.nodes;
    (window as any).neuralFixtureHover = (index: number) => setHovered(graph.nodes[index].entity as unknown as Entity);
    (window as any).neuralFixtureEngine = engine;
    (window as any).neuralFixtureTransition=(story:boolean,covered:boolean)=>{setFocus(story);setCovered(covered);};
    (window as any).neuralFixtureProject=(index:number)=>{const node=graph.nodes[index] as typeof graph.nodes[number]&{x:number;y:number;z:number};const camera=(engine.current?.controls() as any)?.object;const p=new Vector3(node.x,node.y,node.z).project(camera);const rect=document.querySelector('canvas')!.getBoundingClientRect();return {x:(p.x+1)*rect.width/2,y:(1-p.y)*rect.height/2};};
    return () => { delete (window as any).neuralFixtureNodes; delete (window as any).neuralFixtureEngine; delete (window as any).neuralFixtureTransition; };
  }, [graph,size]);
  useEffect(() => {
    (window as any).neuralFixtureSizeCommits = [...((window as any).neuralFixtureSizeCommits || []), size];
  }, [size]);
  const zoom = useCallback((direction: 'in' | 'out') => {
    const position = engine.current?.cameraPosition() as { x: number; y: number; z: number } | undefined;
    if (!position) return;
    const factor = direction === 'in' ? .5 : 2;
    engine.current?.cameraPosition({ x: position.x * factor, y: position.y * factor, z: position.z * factor }, { x: 0, y: 0, z: 0 }, 0);
  }, []);
  const reset = useCallback(() => engine.current?.cameraPosition({ x: 0, y: 0, z: 400 }, { x: 0, y: 0, z: 0 }, 0), []);
  const toggle = useCallback(() => setLocked((value) => !value), []);
  const click = useCallback((node: unknown) => setSelected(String((node as { id: string }).id)), []);
  const cluster={id:'fixture-cluster',label:'Infrared astronomy & source interpretation',nodeIds:graph.nodes.slice(0,storyMembers).map(node=>node.id),representativeNodeIds:['n1'],edgeCount:storyMembers-1,density:.1,basis:'structural' as const,method:'weighted-community' as const};
  return <><div className={storyMode?'neural-story-stage':''} style={{ position: 'absolute', top: 0, bottom: 0, right: storyMode&&selected&&window.innerWidth>=1200 ? 456 : 0, left: sidebar ? 224 : 76, transition: 'left 300ms cubic-bezier(0.22,1,0.36,1)', overflow: 'hidden' }}>
    {storyMode&&<div style={{padding:'8px 16px',fontSize:11,color:'#9bb7c9'}}>Actual components · synthetic cluster / dates · captured NASA photo</div>}
    {storyMode&&focus&&<div className="neural-active-story-bar" style={{position:'relative',flexShrink:0,height:66}}><NeuralClusterHeading compact cluster={cluster} nodes={graph.nodes.slice(0,storyMembers) as any} onClear={()=>setFocus(false)}/></div>}
    <div ref={viewportRef} data-neural-stage data-testid="fixture-neural-viewport" className="neural-graph-viewport" style={{position:'relative',flex:1,height:storyMode?undefined:'100%'}}>
    {size.width > 1 && size.height > 1 && <NeuralGraphCanvas ref={engine} rendererKey="fixture" width={size.width} height={size.height} graphData={displayedGraph} compactCaptions={newsMode||undefined} focusedNodeIds={focus?graph.nodes.slice(0,storyMode?storyMembers:100).map(node=>node.id):undefined} captionNodeIds={newsCaptions||(params.has('captions')?graph.nodes.slice(0,2).map(node=>node.id):undefined)} selectedNodeId={selected||undefined} storyLeadId={storyMode&&focus?'n1':undefined}
      corpusReadSettled={params.has('coverageFixture')} corpusIncomplete={incomplete}
      mayArrangeCorpus={()=>params.has('coverageFixture')} onLimitedLinks={params.has('coverageFixture')?setLimited:undefined}
      initialCameraPose={cameraAtMount} layoutRestored={restored} onSaveLayout={saveLayout} onCameraSettled={pose=>{if(params.has('restore'))(window as any).fixtureCamera=pose;}}
      isLargeGraph={count > 120} useCompactNodeObjects={params.has('custom') && count > 140 && count <= 2000} useDetailedNodeObjects={params.has('custom') && count <= 140}
      neuralScope="entity" cameraLocked={locked} paused={!nativeVisible||covered} onEngineStop={saveLayout} onNodeClick={click} areaScopeKey={params.has('areaPaging') ? query : undefined} onAreaRecord={node=>{(window as any).neuralFixtureAreaClick=(node as {id:string}).id;click(node);}} onReturnToAreas={()=>setSelected('')} onLinkClick={noOp}
      onNodeHover={node=>{(window as any).neuralFixtureCanvasHover=(node as {id?:string}|null)?.id;setHovered((node as {entity?:Entity}|null)?.entity||null);}} onResetView={reset} onToggleCameraLock={toggle} onZoom={zoom} onRecoveryNeeded={noOp} />}
    {storyMode&&hovered&&!selected&&<NeuralNodePreview entity={hovered} color="#61bdce" story={focus} viewportHeight={size.height}/>}
    {storyMode&&storyPicker&&<NeuralStoryPicker clusters={[{id:'fixture-cluster',label:'Infrared astronomy & source interpretation',nodeIds:graph.nodes.slice(0,storyMembers).map(node=>node.id),edgeCount:16,density:.1,basis:'structural',method:'weighted-community'}]} nodes={graph.nodes as any} onSelect={()=>{setFocus(true);setStoryPicker(false);setSelected('n1');}} onClose={()=>setStoryPicker(false)}/>}
    <div data-fixture-controls style={{ visibility:storyMode&&focus?'hidden':'visible', position: 'absolute', top: 50, right: 20, zIndex: 90, background: '#010813' }}>
      <input aria-label="Fixture search" value={query} onChange={(event) => setQuery(event.target.value)} />
      {params.has('coverageFixture')&&<><button onClick={()=>setIncomplete(v=>!v)}>Toggle scan</button>
        <output data-testid="limited-links">{limited}</output></>}
      <button onClick={() => setSidebar(value => !value)}>Toggle fixture sidebar</button>
      <button onClick={()=>setStoryPicker(value=>!value)}>Story</button>
      <button aria-pressed={covered} onClick={() => setCovered(value => !value)}>Toggle covering AI workspace</button>
      <output data-testid="search-count">{search ? search.ids.length : 'pending'}</output>
      <output data-testid="selection">{selected}</output>
      <button aria-pressed={extraLinks} onClick={()=>setExtraLinks(value=>!value)}>Add recorded fixture links</button>
      <button aria-pressed={focus} onClick={()=>setFocus(value=>!value)}>Focus fixture cluster</button>
      <output data-testid="edge-count">{displayedGraph.links.length}</output>
    </div>
  </div>{storyMode&&focus&&<NeuralClusterStory showHeading={false} cluster={cluster} nodes={graph.nodes.slice(0,storyMembers) as any} selectedNodeId={selected} onSelect={click} onClear={()=>setFocus(false)}/>}
  </div>{storyMode&&selected&&<NeuralNodeDetails entity={(graph.nodes.find(n=>n.id===selected) as any).entity} totalConnections={1} relations={[{related:graph.nodes[0].entity as unknown as Entity,connection:{id:'fixture-tag',source:selected,target:'n0',label:'tagged with',relationType:'tagged_with',status:'draft',createdAt:1}}]} onClose={()=>setSelected('')} onInspectNode={id=>setSelected(id)} onInspectConnection={noOp}/>}</>;
}

function Fixture() {
  const [count, setCount] = useState(initialCount), [mounted, setMounted] = useState(true);
  const [dense, setDense] = useState(params.get('dense') === '1');
  return <div style={{ height: '100dvh', position: 'relative' }}>
    {mounted && <Graph count={count} dense={dense} />}
    <div style={{ display:storyMode?'none':undefined, position: 'absolute', top: 8, right: 8, zIndex: 90, background: '#010813' }}>
      {[100, 1200, 2000, 2001, 5000].map((value) => <button key={value} onClick={() => setCount(value)}>Fixture {value}</button>)}
      <button onClick={() => setDense((value) => !value)}>Toggle fixture density</button>
      <button onClick={() => setMounted((value) => !value)}>{mounted ? 'Unmount fixture' : 'Mount fixture'}</button>
    </div>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
