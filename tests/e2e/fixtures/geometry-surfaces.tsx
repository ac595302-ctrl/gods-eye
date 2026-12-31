import React,{Profiler,useState}from'react';
import{createRoot}from'react-dom/client';
import ResearchResizeHandle from '../../../src/features/ask-ai/ui/research/ResearchResizeHandle';
import AskMapPane from '../../../src/features/world-map/ui/AskMapPane';
import BeforeResearch from './baseline-research-resize';
import BeforeMap from './baseline-ask-map';
import {OverlayPanels}from'../../../src/features/world-map/ui/components/OverlayPanels';
import './appStyles';
import '../../../src/features/ask-ai/ui/research/research.css';
const baseline=location.search.includes('baseline'),map=location.search.includes('map');
const metrics=(window as any).surfaceAudit={commits:0,snapshots:0,storageWrites:0};
const record=()=>{metrics.commits++;};
const getSnapshot=()=>{metrics.snapshots++;return{camera:{lat:30,lng:-97,range:10000},layers:[{id:'newsWorld',name:'World News',enabled:true,loaded:1}],points:[{id:'fixture',title:'Synthetic map point',lat:30,lng:-97,layerId:'newsWorld'}],notices:[]};};
function Research(){const[width,setWidth]=useState(.4),[active,setActive]=useState(false),[open,setOpen]=useState(true);const Resize=baseline?BeforeResearch:ResearchResizeHandle;return <><button onClick={()=>setOpen(false)}>Close fixture pane</button><div style={{display:'flex',width:900,height:600}}><div style={{flex:1}}><textarea aria-label="Retained source draft" defaultValue="Unsent source draft"/></div><div className="external-research-dock" data-open="true" data-resizing={active} style={{'--research-dock-width':width*100+'%'} as React.CSSProperties}>{open&&<Resize onResize={next=>{setWidth(next);metrics.storageWrites++;localStorage.setItem('godseye.research.sidebar-width',String(next));}} onDragging={setActive}/>}<textarea aria-label="Retained research draft" defaultValue="Unsent research draft"/></div></div></>;}
function Map(){const[open,setOpen]=useState(true);const Pane=baseline?BeforeMap:AskMapPane;return <div style={{position:'relative',width:1200,height:800}}><button onClick={()=>setOpen(false)}>Unmount map pane</button>{open&&<Pane getSnapshot={getSnapshot} onAction={()=>()=>{}} onCitation={()=>{}}/>}</div>;}
function Detail(){const[selected,setSelected]=useState<any>(null),[mounted,setMounted]=useState(true);return <div style={{position:'relative',width:1200,height:800}}><div style={{position:'relative',zIndex:99999}}><button onClick={()=>setSelected({name:'Fixture Location',lat:30,lng:-97,summary:'Synthetic detail only.'})}>Open detail</button><button onClick={()=>setSelected(null)}>Clear detail</button><button onClick={()=>setMounted(false)}>Unmount details</button></div>{mounted&&<OverlayPanels activeLayers={{}} toggleLayer={()=>{}} onSearch={()=>{}} searchedLocationInfo={selected} clearSearch={()=>setSelected(null)} onWireClick={setSelected}/>}</div>;}
createRoot(document.getElementById('root')!).render(<Profiler id="surface" onRender={record}>{location.search.includes('detail')?<Detail/>:map?<Map/>:<Research/>}</Profiler>);
