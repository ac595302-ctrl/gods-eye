import React from 'react';
import {createRoot} from 'react-dom/client';
import {useAppStore} from '../../../src/store/useAppStore';
import WindowBase from '../../../src/components/ui/WindowBase';
import './appStyles';
useAppStore.setState({windows:[],activeWindowId:null});
useAppStore.getState().openWindow('global-feed','Fixture Feed',undefined,{width:650,height:700});
useAppStore.getState().openWindow('article-reader','Fixture Reader',undefined,{width:650,height:700});
function Fixture(){const windows=useAppStore(state=>state.windows);return <main style={{height:'100vh',background:'#07121e'}}>{windows.map(window=><WindowBase key={window.id} windowId={window.id}><div style={{padding:24,color:'#aecad9'}}><h2>{window.title} · actual window shell</h2><p>Isolated snapping qualification. No live profile, articles, accounts or model requests.</p><textarea aria-label={window.title+' draft'} defaultValue="Retained fixture draft" style={{marginTop:30,width:'100%',height:120,background:'#0b1e2d',border:'1px solid #7895aa55',padding:12}}/></div></WindowBase>)}</main>}
createRoot(document.getElementById('root')!).render(<Fixture/>);
