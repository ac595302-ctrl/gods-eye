import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import DataLayersPanel from '../../../src/features/world-map/ui/components/DataLayersPanel';
import LiveGeoFeed from '../../../src/features/world-map/ui/components/LiveGeoFeed';
import {MAP_LAYER_DEFAULTS, layersNeedingAttention, summarizeCameraHealth, type MapLayerHealth} from '../../../src/features/world-map/ui/layerRegistry';
import MapLayerBar from '../../../src/features/world-map/ui/components/MapLayerBar';
import {useMapLayerRequest} from '../../../src/features/world-map/ui/useMapLayerRequest';
import {useCivilAircraft} from '../../../src/features/world-map/ui/useCivilAircraft';
import {useMapTranslation} from '../../../src/features/world-map/ui/components/useMapTranslation';
import { readPersistedLayerSnapshot, writePersistedLayerSnapshot } from '../../../src/features/world-map/ui/mapLayerSnapshotStore';
import {fetchLayerJson} from '../../../src/features/world-map/ui/layerAdapters';
import {reconcilePublicCameraSnapshot} from '../../../src/features/world-map/ui/cameraSnapshot';
import {fetchPublicTrafficCameras} from '../../../src/features/world-map/runtime/geographic-data/publicTrafficCameraApi';
import type {NewsGeoPoint} from '../../../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
import type {MemoryMapLayer} from '../../../src/shared/memoryMapLayer';
import {cameraInsight} from '../../../src/features/world-map/runtime/layerInsights';
import {publishLayerInsights} from '../../../src/features/world-map/ui/layerInsightStore';
import './appStyles';

// Synthetic layers in the shape Neural Map's To World Map saves to Unified Memory.
const yourLayerFixtures:MemoryMapLayer[]=[
  {schema:'gods-eye.memory-map-layer.v1',id:'layer-ports',name:'Harbour research map',createdAt:'2026-11-10T12:00:00Z',from:{feature:'neural-map',scope:'fixture'},color:'#7cc4e4',
   placements:[{id:'a',label:'Port A',type:'place',lat:30,lng:-97,basis:'Coordinate recorded in this record\'s source metadata'},{id:'b',label:'Port B',type:'article',lat:31,lng:-96,basis:'Place mentioned in the article: Waco (region-level)',approximate:true}],
   relations:[{source:'a',target:'b',label:'mentions'}],records:5,unplaced:3},
  {schema:'gods-eye.memory-map-layer.v1',id:'layer-empty',name:'Unplaced people',createdAt:'2026-11-09T12:00:00Z',from:{feature:'neural-map',scope:'fixture'},color:'#d9aa61',placements:[],relations:[],records:4,unplaced:4},
];

function AviationFixture() {
  const [enabled, toggle] = useState(false);
  const [receipt, setReceipt] = useState<MapLayerHealth>({state:'idle'});
  const [check, setCheck] = useState('');
  const [region, setRegion] = useState('22/-79');
  const [stored, setStored] = useState<number>();
  const { data, openSkyAllowed } = useCivilAircraft(enabled, region, React.useCallback((_, health)=>setReceipt(health),[]));
  const readPosition = async () => {
    const kept = await readPersistedLayerSnapshot<{rows:{lng:number}[]}>(`aviation\u0000air4/${openSkyAllowed?'licensed':'regional'}/${region}`,30*60_000);
    setStored(kept?.value.rows[0]?.lng);
  };
  const databaseCheck = async () => {
    const at = Date.now();
    await writePersistedLayerSnapshot('shared', 'current', 1, at);
    await writePersistedLayerSnapshot('shared', 'older', 1, at-1000);
    setCheck((await readPersistedLayerSnapshot<string>('shared', 60000))?.value || 'missing');
  };
  return <section>
    <button onClick={()=>toggle(!enabled)}>Test aircraft</button>
    <button onClick={()=>void databaseCheck()}>Test old reply</button>
    <button onClick={()=>setRegion(region==='22/-79'?'23/-82':'22/-79')}>Move region</button>
    <button onClick={()=>void readPosition()}>Read stored position</button>
    <output data-testid="air-stored">{stored}</output>
    <output data-testid="air-position">{data?.rows[0]?.lng}</output>
    <output data-testid="air-licensed">{String(openSkyAllowed)}</output>
    <output data-testid="air-note">{receipt.message}</output>
    <output data-testid="air-result">{[check,receipt.state,receipt.aircraftSample?.region,data?.rows.length ?? 0].join('|')}</output>
  </section>;
}

function TranslationFixture() {
  const [origin, change] = useState('public');
  const point:NewsGeoPoint = {id:'one',title:'El puerto',summary:'Informe local',source:'Fixture',timestamp:1,lat:22,lng:-79,
    locationName:'Port',region:'latin-america',priority:'normal',canonicalRevisionId:'same',
    sourceType:origin==='custom'?'custom-layer':'unified-news',
    mergedSourceTypes: origin === 'mixed' ? ['unified-news', 'custom-layer'] : undefined,
    privateSourceType:origin==='private'?'email':undefined,modelGenerated:origin==='generated',synthetic:origin==='synthetic'};
  const translation=useMapTranslation(point,point.title);
  return <section>
    {['public','private','generated','custom','mixed','synthetic'].map(item=><button key={item} onClick={()=>change(item)}>{item}</button>)}
    <output data-testid="display-title">{translation?.title || point.title}</output>
    {translation && <button disabled={translation.pending} onClick={translation.toggle}>{translation.label}</button>}
  </section>;
}

function RequestFixture() {
  const [enabled,setEnabled]=useState(false),[scope,setScope]=useState('first'),[health,setHealth]=useState<MapLayerHealth>({state:'idle'}),[version,setVersion]=useState(0);
  const data=useMapLayerRequest({id:'test-layer',enabled,scope,refreshMs:60_000,timeoutMs:2_000,count:(value:any)=>value.rows.length,onHealth:(_id,value)=>setHealth(value),load:signal=>fetchLayerJson(`/api/fixture/map-layer?scope=${scope}`,signal)});
  return <section><button onClick={()=>setEnabled(value=>!value)}>Toggle request</button><button onClick={()=>setScope(value=>value==='first'?'second':'first')}>Change scope</button><button onClick={()=>setVersion(value=>value+1)}>Unrelated render</button><output data-testid="request-version">{version}</output><output data-testid="request-health">{JSON.stringify(health)}</output><output data-testid="request-data">{JSON.stringify(data)}</output></section>;
}
function CameraRequestFixture() {
  const [enabled,setEnabled]=useState(false),[health,setHealth]=useState<MapLayerHealth>({state:'idle'});
  const data=useMapLayerRequest({id:'test-cameras',enabled,refreshMs:60_000,load:signal=>fetchPublicTrafficCameras({providers:['a','b'],signal}),reconcile:(incoming,previous)=>reconcilePublicCameraSnapshot(incoming,previous,['a','b']),count:value=>value.cameras.length,onHealth:(_id,value)=>setHealth(value),onData:value=>setHealth(summarizeCameraHealth(['a','b'],value.providers))});
  return <section><button onClick={()=>setEnabled(value=>!value)}>Toggle camera request</button><output data-testid="camera-health">{JSON.stringify(health)}</output><output data-testid="camera-data">{JSON.stringify(data)}</output></section>;
}
// The same request with the quick retry on (useMapLayerRequest: a failed provider is asked again after 1 s, 2 s, 4 s here).
function CameraRetryFixture() {
  const [enabled,setEnabled]=useState(false),[health,setHealth]=useState<MapLayerHealth>({state:'idle'});
  useMapLayerRequest({id:'retry-cameras',enabled,refreshMs:60_000,retryBaseMs:1000,load:signal=>fetchPublicTrafficCameras({providers:['r'],signal}),incomplete:value=>value.providers.some(provider=>provider.status==='error'),count:value=>value.cameras.length,onHealth:(_id,next)=>setHealth(next)});
  return <section><button onClick={()=>setEnabled(value=>!value)}>Toggle retrying camera request</button><output data-testid="retry-health">{JSON.stringify(health)}</output></section>;
}
function InspectorFixture() {
  const [active,setActive] = useState({...MAP_LAYER_DEFAULTS,txdot:false,firms:false,worldPowerPlants:false});
  const [action,setAction] = useState('');
  React.useEffect(()=>{
    const now=Date.now(), txdotRows=['a','b','c'].map((id,index)=>{
      const name=index===0?'Northbound State Highway at the Long Memorial Boulevard interchange, northeast approach':index===1?'Westbound highway at Oak Street':'East ramp camera';
      const image=`/api/txdot/DistrictIts/GetCctvSnapshotByIcdId?icdId=${id}&districtCode=AUS`;
      return {id,name,lat:30,lng:-97,image,info:{name,lat:30,lng:-97,image,txdotCamera:{icd_Id:id,districtCode:'AUS',statusDescription:index===2?'Offline':'Active'}}};
    });
    publishLayerInsights({
      txdot:{kind:'built',insight:cameraInsight(txdotRows,'TxDOT')},
      newsBreaking:{kind:'news',points:[
        {id:'latest',title:'An unusually long report headline about negotiations in Austin following the closure of the local rail corridor and the response by regional authorities',source:'North American Regional Reporting Service',locationName:'Austin, Texas',lat:30,lng:-97,timestamp:now-1000,priority:'breaking',image:'https://example.test/photo.jpg'},
        {id:'second',title:'Officials released a subsequent advisory',source:'Fixture News',locationName:'Austin, Texas',lat:30,lng:-97,timestamp:now-2000,priority:'normal',image:'https://example.test/broken.jpg'},
      ],imageOf:image=>image||null},
      worldPowerPlants:{kind:'dataset',layer:'power-plants',rows:[{id:'one',label:'Fixture power installation',lat:1,lng:2,kind:'hydro',size:2105000,year:2021,country:'US'}],inBox:381,sizeUnit:'MW',publisher:'Fixture power data'},
    });
  },[]);
  return <main style={{width:300,height:680,padding:10,display:'flex',flexDirection:'column'}}>
    <DataLayersPanel active={active} onToggle={id=>setActive(current=>({...current,[id]:!current[id]}))}
      counts={{newsBreaking:2,txdot:3,worldPowerPlants:1,firms:0}}
      health={{newsBreaking:{state:'ready',count:2},txdot:{state:'partial',count:3,message:'One provider still is unavailable',updatedAt:Date.now()},firms:{state:'credentials',message:'Requires a server-side FIRMS MAP_KEY'},worldPowerPlants:{state:'ready',count:1}}}
      onInsightItem={(id,item)=>setAction(`${id}:${item.id}`)}/>
    <output data-testid="action">{action}</output>
  </main>;
}
function Fixture() {
  const [active,setActive]=useState(MAP_LAYER_DEFAULTS),[shownLayers,setShownLayers]=useState<Set<string>>(()=>new Set()),[action,setAction]=useState(''),[attentionOnly,setAttentionOnly]=useState(false),[mounted,setMounted]=useState(true),[length,setLength]=useState(125);
  const [loadedLayers, setLoadedLayers] = useState(!location.search.includes('pending-layers'));
  (window as Window & {finishLoadingLayers?: () => void}).finishLoadingLayers = () => setLoadedLayers(true);
  // ?recent-news: stories spread over the last day across regions, for the feed's activity chart.
  const recent=location.search.includes('recent-news'),retryLayers=location.search.includes('retry-layers'),regions=['north-america','europe','middle-east','asia-pacific','africa','latin-america'] as const;
  const points:NewsGeoPoint[]=Array.from({length},(_,index)=>({id:String(index),title:`Story ${index}: reporting in Austin`,summary:'A complete summary remains available through the detail action.',source:'Fixture News',timestamp:recent?Date.now()-((index*7)%23+(index%4)/4)*3_600_000:index===2?1e20:Date.now()-(index===0?1:24*30)*3_600_000,lat:30,lng:-97,locationName:'Austin',region:recent?regions[index%(index%3?6:2)]:'north-america',priority:index===0||(!recent&&index===1)||(recent&&index%9===0)?'breaking':'normal',sourceType:'unified-news',url:`https://example.test/story/${index}`,image:index<2?`https://example.test/${index===0?'photo':'broken'}.jpg`:undefined,tags:['AI','Austin'],geoConfidence:.9}));
  const health:Record<string,MapLayerHealth>={firms:{state:'credentials'},trafficCaliforniaCams:{state:'partial',message:'1 provider unavailable',count:10},earthquakes:{state:'ready',count:12}};
  return <main style={{padding:20,background:'#030c18',minHeight:'100vh',color:'#a8bacb'}}><div style={{display:'flex',gap:20}}><div style={{width:320}}><MapLayerBar open onToggle={()=>{}} layersOn={Object.values(active).filter(Boolean).length} attentionCount={layersNeedingAttention(active,health).length} attentionActive={attentionOnly} onAttention={()=>setAttentionOnly(true)}/><DataLayersPanel active={active} onToggle={id=>setActive(value=>({...value,[id]:!value[id]}))} health={health} attentionOnly={attentionOnly} onShowAll={()=>setAttentionOnly(false)} yourLayers={{layers:loadedLayers ? yourLayerFixtures : [],loading:!loadedLayers,shown:shownLayers,status:retryLayers?'Saved layers are unavailable.':'',canRetry:retryLayers,onRetry:()=>setAction('retry-layers'),onToggle:id=>setShownLayers(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;}),onFocus:layer=>setAction(`goto:${layer.id}`)}}><button onClick={()=>setAction('saved-search')}>Existing saved-search editor</button></DataLayersPanel></div><div style={{width:360}}><LiveGeoFeed points={points} refreshing={false} readerBlocked={false} onRefresh={()=>setAction('refresh')} onSelect={point=>setAction(`detail:${point.id}`)} onFly={point=>setAction(`fly:${point.id}`)} onReader={point=>setAction(`reader:${point.id}`)}/></div></div><output data-testid="action">{action}</output><button onClick={()=>setLength(value=>value+1)}>Append news</button><button onClick={()=>setMounted(value=>!value)}>Mount request</button>{mounted&&<RequestFixture/>}</main>;
}
createRoot(document.getElementById('root')!).render(location.search === '?translation' ? <TranslationFixture/> : location.search === '?air' ? <AviationFixture/> : location.search === '?inspector' ? <InspectorFixture/> : <><Fixture/><CameraRequestFixture/><CameraRetryFixture/></>);
