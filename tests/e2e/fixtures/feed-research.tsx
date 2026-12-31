import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import AskFeedPane from '../../../src/features/global-feed/ui/AskFeedPane';
import AskMapPane from '../../../src/features/world-map/ui/AskMapPane';
import { researchNewsAt, researchTimeNotice } from '../../../src/features/world-map/ui/mapResearchNews';
import { mapSensorPoints } from '../../../src/features/world-map/runtime/mapResearchRows';
import { publicCameraScope } from '../../../src/features/world-map/ui/layerRegistry';
import { indexMapResearchPoints } from '../../../src/shared/mapResearchIndex';
import WorldConditionsPanel from '../../../src/features/world-map/ui/components/WorldConditionsPanel';
import NeuralAnalysisPane from '../../../src/features/neural-map/ui/NeuralAnalysisPane';
import { OverlayPanels } from '../../../src/features/world-map/ui/components/OverlayPanels';
import type { NewsGeoPoint } from '../../../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
import type { Article } from '../../../src/store/useNewsStore';
import './appStyles';
import { useAppStore } from '../../../src/store/useAppStore';
import { requestAskHandoff } from '../../../src/platform/navigation/askHandoff';
(window as any).researchFixtureWindows=()=>useAppStore.getState().windows;
// ?map&handoff: a radio station's text waits for Ask Map, as when Radio's "Ask Map about it" opens World Map.
if(location.search.includes('handoff'))requestAskHandoff('world-map',{text:'Live radio station Sports Talk One (Spain), playing since 2026-12-12T10:00:00.000Z.\nListed by Radio Browser, an open directory. Tags: sports.\n\n'});
const story: Article = { id: 'visible-story', title: 'Visible article', source: 'Fixture News', link: 'https://example.test/visible', pubDate: '2026-09-29', image: '', contentSnippet: 'A visible excerpt.' };
function Fixture() {
  const [open, setOpen] = useState(false), [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<Article[]>([]);
  const [opened, setOpened] = useState<Article|null>(null);
  return <div style={{ display: 'flex', height: '100dvh', padding: 14 }}><output aria-label="Opened source">{opened?.title}</output><div className="ask-feed-layout"><div className="global-feed-scroll" style={{ flex: 1 }}><button type="button" onClick={() => setOpen(value => !value)}>Toggle Ask Feed</button><div draggable onDragStart={event => event.dataTransfer.setData('application/x-gods-eye-feed-article', story.id)}>Visible article card</div></div><div className="ask-feed-pane-slot" data-open={open} data-expanded={expanded} style={{ '--ask-feed-width': '440px' } as React.CSSProperties}><AskFeedPane active={open} expanded={expanded} onToggleExpanded={() => setExpanded(value => !value)} selected={selected} availableStories={[story]} onRemove={id => setSelected(items => items.filter(item => item.id !== id))} onClear={() => setSelected([])} onClose={() => setOpen(false)} onOpenStory={setOpened} onAddStory={article => setSelected(items => items.some(item => item.id === article.id) ? items : [...items, article])}/></div></div></div>;
}
function MapFixture() {
  const [action, setAction] = useState('');
  const fit=location.search.includes('fit');
  const fitPoints=[{id:'north',title:'Synthetic polar research station',lat:90,lng:-180,date:'2026-10-01'},{id:'east',title:'Synthetic dateline report',lat:0,lng:180,date:'2026-10-02',image:'https://fixtures.example.test/short-map-source.svg'},{id:'south',title:'Synthetic southern research station',lat:-90,lng:0,date:'2026-10-03'},...Array.from({length:77},(_,i)=>({id:'record-'+i,title:'Synthetic regional evidence '+(i+1),lat:30+i%20,lng:-97+i, date:'2026-10-04'}))].map(item=>({...item,layerId:'newsWorld',source:'Fictional qualification source',summary:'Supplied synthetic evidence for layout checks. Not live reporting.',approximate:true}));
  const point: NewsGeoPoint = { id:'storm',title:'What we know about Georgia’s recovery from Hurricane Helene two years later',summary:'Communities in Georgia are rebuilding homes and infrastructure after the hurricane. The report follows local recovery efforts and the residents still waiting for support.',source:'Georgia Public Broadcasting',timestamp:Date.parse('2026-09-29T12:00:00Z'),lat:39.1911,lng:-98.1337,locationName:'United States',region:'north-america',priority:'breaking',sourceType:'unified-news',geoConfidence:.28,needsAIReview:true,geoEvidence:['United States: country mentioned in article metadata'],url:'https://example.test/news' };
  const [selection,setSelection] = useState<any>(null);
  const read = location.search.includes('situation-privacy') ? situationFixture(point) : null;
  return <div style={{ position:'relative',height:fit?'calc(100dvh - 64px)':'100dvh',margin:fit?'32px 20px 32px 240px':undefined,background:'radial-gradient(ellipse at 45% 30%,#245888 0%,#112a44 36%,#02070d 70%)' }}><div data-testid="map-action" hidden>{action}</div><AskMapPane renderConditions={location.search.includes('island')?controls=><WorldConditionsPanel location={null} active={{weatherTimeline:true}} onHealth={()=>{}} onTraffic={()=>{}} dock="island" {...controls}/>:undefined} getStories={read ? () => read.stories : undefined} getSnapshot={() => read?.snapshot ?? ({ camera:{lat:30,lng:-97,range:10000}, layers:[{id:'newsWorld',name:'World News',enabled:true,loaded:fit?80:1}], points:fit?fitPoints:[{id:'storm',title:'Storm in Texas',lat:30,lng:-97,layerId:'newsWorld'}],notices:fit?['Synthetic layout qualification. No live provider reads.','Unlocated records are not assigned coordinates.']:[] })} onAction={change=>{ const before=action;setAction(change.action);return()=>setAction(before); }} onCitation={citation=>setAction('source:'+citation.id)} /><OverlayPanels activeLayers={{}} toggleLayer={()=>{}} onSearch={()=>{}} searchedLocationInfo={selection} clearSearch={()=>setSelection(null)} onWireClick={setSelection} onFlyToLocation={()=>setAction('fly')} onPinNewsToLocation={()=>setAction('pin')} newsGeoPoints={[point]}/></div>;
}
function situationFixture(point: NewsGeoPoint) {
  const active = { newsBreaking: true, trafficFlorida511: true, publicTrafficCams: false };
  const at = new Date(point.timestamp + 1000);
  const invalid: Partial<NewsGeoPoint>[] = [{ privateSourceType: 'email' }, { privateSourceType: 'twitter' },
    { modelGenerated: true }, { synthetic: true }, { timestamp: at.getTime() + 1 }];
  const { points, stories } = researchNewsAt([point, ...invalid.map((flags, i) => ({
    ...point, id: 'omitted-' + i, title: 'Omitted fixture ' + i, sourceType: 'flash-wire' as const, ...flags,
  }))], at, active, []);
  const sensors = mapSensorPoints({ active, publicScope: publicCameraScope(active), replay: true }, {
    publicTrafficCams: [{ id: 'east', name: 'East camera', provider: 'fl511', providerLabel: 'Florida 511', latitude: 27, longitude: -82 }],
    earthquakes: [{ id: 'omitted-quake', lat: 40, lng: -73 }],
  });
  const records = indexMapResearchPoints([...points, ...sensors]);
  return { stories, snapshot: { camera: null, points: records.points, mapTime: at.toISOString(), notices: [researchTimeNotice(at)],
    layers: Object.entries(active).map(([id, enabled]) => ({ id, name: id, enabled, loaded: records.counts.get(id) || 0 })) } };
}
function NeuralFixture() {
  const storyFocus=location.search.includes('storyfocus');
  const clean=location.search.includes('clean');const [count,setCount]=useState(2277);const current=location.search.includes('current');
  return <div style={{display:'flex',justifyContent:'end',height:'100dvh'}}>{current&&<button onClick={()=>setCount(3000)}>Load current fixture page</button>}<NeuralAnalysisPane {...(storyFocus?{focusedClusterId:"fixture-story",storyLeadId:"retained-lead",clusters:[{id:"fixture-story",label:"Synthetic source community",nodeIds:["retained-lead","neighbor"],basis:"structural" as const,method:"weighted-community" as const,edgeCount:1,density:1}]}:{})} viewSnapshot={current?{nodeCount:count,linkCount:3263,graphRevision:20563,hasMore:true,nodeIds:['current-a','current-b']}:undefined} isOpen onToggle={()=>{}} workspaceId="fixture-investigation" sourceIds={clean?undefined:['source-a']} selectedNode={clean?null:{id:'object:a',name:'Alpha',type:'person',description:'Selected memory entity',metadata:{canonicalObjectId:'a'},createdAt:0,updatedAt:0}}/></div>;
}
createRoot(document.getElementById('root')!).render(location.search.includes('neural') ? <NeuralFixture/> : location.search.includes('map') ? <MapFixture/> : <Fixture/>);
