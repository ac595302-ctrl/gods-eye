import React,{Profiler,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import WindowBase from '../../../src/components/ui/WindowBase';
import Sidebar from '../../../src/components/layout/Sidebar';
import {useAppStore} from '../../../src/store/useAppStore';
import {useCompactViewport} from '../../../src/hooks/useCompactViewport';
import './appStyles';
// The window mark's styles load in App.tsx (shared components under unit tests import no CSS).
const metrics=(window as any).interactionAudit={commits:{} as Record<string,number>,durations:{} as Record<string,number>,geometryWrites:0,place:(id:string,position:any,size:any)=>useAppStore.setState(state=>({windows:state.windows.map(w=>w.id===id?{...w,position,size}:w)})),focus:(id:string)=>useAppStore.getState().focusWindow(id),getWindow:(id:string)=>useAppStore.getState().windows.find(w=>w.id===id),close:(id:string)=>useAppStore.getState().closeWindow(id),minimize:(id:string)=>useAppStore.getState().minimizeWindow(id)};
useAppStore.setState({windows:[1,2,3].map(n=>({id:'audit-'+n,type:'notepad',title:'Audit '+n,position:{x:280+(n-1)*35,y:75+(n-1)*35},size:{width:1000,height:550},isMinimized:false,isMaximized:false,zIndex:10+n})),activeWindowId:'audit-1'} as any);
useAppStore.subscribe((state,previous)=>{
  if(state.windows.some(w=>{const old=previous.windows.find(v=>v.id===w.id);return old&&(old.position!==w.position||old.size!==w.size);}))metrics.geometryWrites++;
});
function record(id:string,_phase:string,duration:number){metrics.commits[id]=(metrics.commits[id]||0)+1;metrics.durations[id]=(metrics.durations[id]||0)+duration;}
function Body({id}:{id:string}){const compact=useCompactViewport();const [draft,setDraft]=useState('Unsent fixture draft');return <div style={{height:'100%',overflow:'auto'}}><input aria-label={'Draft '+id} value={draft} onChange={event=>setDraft(event.target.value)}/><output data-testid={'compact-'+id}>{String(compact)}</output>{Array.from({length:100},(_,i)=><p key={i}>Synthetic retained content {i}</p>)}</div>;}
function Fixture(){const [mounted,setMounted]=useState(true),Shell=WindowBase;return <BrowserRouter><button style={{position:'fixed',right:5,top:5,zIndex:99999}} onClick={()=>setMounted(false)}>Unmount audit windows</button><Profiler id="sidebar" onRender={record}><Sidebar/></Profiler>{mounted&&[1,2,3].map(n=><Profiler id={'window-'+n} onRender={record} key={n}><Shell windowId={'audit-'+n}><Body id={String(n)}/></Shell></Profiler>)}</BrowserRouter>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
