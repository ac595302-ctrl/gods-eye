import {Suspense,useEffect,useMemo,useRef,useState} from 'react';
import { lazy } from '../../../../platform/lazyView';
import {ChevronLeft,Upload,X} from 'lucide-react';
import DistributionBars from '../../../../components/visual/DistributionBars';
import {outcomeColor} from '../../../../components/visual/dataVisuals';
import {useAppStore} from '../../../../store/useAppStore';
import {analyticsOriginalUrl,type IncomingLayerTable} from '../../runtime/incomingLayerTable';
import {computedLayerCapture,keptLayerFromRecord,applyLayerRule,defaultLayerRule,detectLayerColumns,layerCsv,layerHistogram,layerRowRange,layerView,parseLayerTable,plainHeader,readLayerRequest,sampleLayerCsv,type KeptLayer,type LayerColumns,type LayerPoint,type LayerResult,type LayerRule,type LayerTable} from '../../runtime/computedLayer';
import {computedLayerScene} from '../../runtime/computedLayerScene';
import {listRetainedAppRecords,receiveAppRecord,type RetainedAppRecordRef} from '../../../../platform/memory/adapter/appDataReceiver';
import {writeAppMemoryItem} from '../../../../platform/memory/adapter/appDataAdapter';
import {appDataUtf8Bytes,MAX_APP_DATA_ITEM_UTF8_BYTES} from '../../../../store/appDataRetention';
import {analyticsLayerSource,computedLayerRecordId,datasetLayerRecordId,liveDatasetLayerSource,newLayerSource,reviseLayerSource,type LayerSourceInstance} from '../../runtime/layerSourceIdentity';
import {carryLayerRule,liveLayerDefaultRule,liveLayerTable} from '../../runtime/liveLayerTable';
import {datasetClient,relativeTime,subscribeDatasetEvents} from '../../../../platform/datasets/client/datasetClient';
import type {DatasetSummary} from '../../../../platform/datasets/shared/datasetContract';
import {COUNTRY_INDICATORS,readCountryIndicator} from '../../runtime/countryIndicators';
import {datasetPeriod,type LayerDataset} from '../../runtime/layerDataset';
import WorldPlaceMemory from './WorldPlaceMemory';
import { CountryComparison } from './CountryComparison';
import './computedLayer.css';

const NodeEngineCanvas=lazy(()=>import('../../../../components/nodeEngine/NodeEngineCanvas'));

export type ComputedLayerView={name:string;sample:boolean;points:LayerPoint[];shownOf:number;unit:string;measureName:string};
/** The globe stays quick by drawing the rule's first results and saying how many that is. They go through the shared
 * overlay (GlobeView), not one map marker each. */
export const MAX_DRAWN_LAYER_POINTS=10_000;
const LIST_ROWS=60;
/** Below the app's local item bound, with room for the envelope the store adds. */
const LOCAL_KEEP_BYTES=MAX_APP_DATA_ITEM_UTF8_BYTES-64*1024;
/** A real, free, keyless table that anyone can try. It goes through the app's existing USGS proxy. */
const PUBLIC_TABLE={name:'USGS earthquakes, past 30 days',path:'/api/usgs/earthquakes/feed/v1.0/summary/all_month.csv',url:'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.csv',measure:'mag',provider:'USGS'};
const format=(value:number,unit='')=>`${Math.abs(value)>=1000?Math.round(value).toLocaleString():Number(value.toFixed(Math.abs(value)<10?1:0)).toLocaleString()}${unit?` ${unit}`:''}`;
const words=(rule:LayerRule,table:LayerTable,result:LayerResult)=>[
 result.measureName,
 rule.min!==undefined?`at least ${format(rule.min,result.unit)}`:'',
 rule.max!==undefined?`at most ${format(rule.max,result.unit)}`:'',
 ...rule.filters.map(filter=>`only ${filter.value}`),
].filter(Boolean).join(', ');

/** Publisher, licence, revision and coverage, so a drawn value is never read without them. */
function DatasetSource({dataset}:{dataset:LayerDataset}){
 const {coverage}=dataset;
 return <p className="computed-layer-note computed-layer-source">{dataset.publisher} · {dataset.licence} · {dataset.unit} · figures from {datasetPeriod(dataset)} · publisher revision {dataset.revision}. {dataset.observed.from!==dataset.observed.to?'Each country shows its latest year, so years differ. ':''}{dataset.geography.placement} {coverage.withValue.toLocaleString()} of {coverage.places.toLocaleString()} countries have a value{coverage.withoutLocation?`; ${coverage.withoutLocation.toLocaleString()} ${coverage.withoutLocation===1?"has no capital coordinates and isn't":"have no capital coordinates and aren't"} drawn`:''}.</p>;
}

/** Raw table, then one rule, then the map and a list you can act on. Nothing here calls a model. */
/** How a live dataset's codes were placed (F-407 B2): the list and its version, then what has no point and why. */
const placedWords=(placed:NonNullable<NonNullable<LayerTable['liveDataset']>['placed']>)=>{
 const count=(n:number,one:string,many:string)=>`${n.toLocaleString()} ${n===1?one:many}`;
 const parts=[`Points from “${placed.name}” (version ${placed.revision}), matched by ${placed.column}: ${count(placed.matched,'row has','rows have')} a point.`];
 if(placed.unmatched)parts.push(`${count(placed.unmatched,'row has','rows have')} no point${placed.missing.length?`, such as ${placed.missing.join(', ')}, which the list does not have`:''}.`);
 if(placed.ambiguous)parts.push(`${count(placed.ambiguous,'code is','codes are')} at two different points in the list, so ${placed.ambiguous===1?'it is':'they are'} not placed.`);
 return parts.join(' ');
};

export default function ComputedLayerPanel({onBuildings,onClose,onChange,onFocus,onFit,picked,incoming}:{onBuildings?():void;onClose():void;onChange(view:ComputedLayerView|null):void;onFocus(point:LayerPoint,range:number):void;onFit?(view:{lat:number;lng:number;range:number}):void;picked?:LayerPoint|null;incoming?:IncomingLayerTable|null}){
 const addAppData=useAppStore(state=>state.addAppData);
 const [table,setTable]=useState<LayerTable|null>(null),[columns,setColumns]=useState<LayerColumns|null>(null),[rule,setRule]=useState<LayerRule|null>(null);
 const [problem,setProblem]=useState(''),[request,setRequest]=useState(''),[reply,setReply]=useState(''),[opened,setOpened]=useState<LayerPoint|null>(null),[kept,setKept]=useState(''),[asNodes,setAsNodes]=useState(false),[retrieved,setRetrieved]=useState(''),[fetching,setFetching]=useState(false);
 const [keptList,setKeptList]=useState<RetainedAppRecordRef[]>([]),[shown,setShown]=useState<KeptLayer|null>(null);
 useEffect(()=>{
  // The list comes from Unified Memory itself, so a layer kept in another session is here too.
  const owner=new AbortController();
  void listRetainedAppRecords('world-computed-layers',{limit:50,signal:owner.signal}).then(refs=>{
   if(!owner.signal.aborted)setKeptList(refs);
  }).catch(()=>{});
  return()=>owner.abort();
 },[kept]);
 const showKept=async(item:RetainedAppRecordRef)=>{
  setProblem('');
  try{
   const received=await receiveAppRecord(item,keptLayerFromRecord);
   if(received.status!=='received')throw Error(received.status==='unsupported'?'This record has no usable places.':received.message);
   const layer=received.value;
   setShown(layer);setOpened(null);
   onChange({name:layer.title,sample:false,points:layer.points.slice(0,MAX_DRAWN_LAYER_POINTS),shownOf:layer.matched,unit:layer.unit,measureName:layer.measureName});
   const view=layerView(layer.points);if(view)onFit?.(view);
  }catch(reason){setProblem(`That layer couldn't be read back. ${reason instanceof Error?reason.message:''}`);}
 };
 const picker=useRef<HTMLInputElement>(null),source=useRef<LayerSourceInstance|null>(null);
 useEffect(()=>{if(picked)setOpened(picked);},[picked]);
 const result=useMemo(()=>table&&columns&&rule?applyLayerRule(table,columns,rule):null,[table,columns,rule]);
 const scene=useMemo(()=>asNodes&&table&&columns&&result&&result.points.length?computedLayerScene(table,columns,result):null,[asNodes,table,columns,result]);
 const [countrySearch,setCountrySearch]=useState('');
 const countries=table?.dataset?.datasetId.startsWith('worldbank:');
 const bins=useMemo(()=>result&&!countries?layerHistogram(result.values):[],[result,countries]);
 const publish=(nextTable:LayerTable,nextColumns:LayerColumns,nextRule:LayerRule)=>{
  const next=applyLayerRule(nextTable,nextColumns,nextRule);
  onChange({name:nextTable.name,sample:nextTable.sample,points:next.points.slice(0,MAX_DRAWN_LAYER_POINTS),shownOf:next.matched,unit:next.unit,measureName:next.measureName});
 };
 const load=(next:LayerTable,measure?:string)=>{
  // A live dataset brings its own place and measure columns (confirmed in Analytics); a file's are read from its headers.
  const detected=next.liveDataset?next.liveDataset.columns:detectLayerColumns(next);
  if('problem' in detected){setProblem(detected.problem);return;}
  const measureColumn=measure?next.headers.indexOf(measure):-1;
  const start:LayerRule=detected.numeric.includes(measureColumn)?{measure:measureColumn,mode:'value',filters:[],order:'desc'}:next.liveDataset?liveLayerDefaultRule(detected):defaultLayerRule(detected);
  if(!next.liveDataset)releaseBinding();
  setRetrieved('');setLiveNote('');source.current=next.liveDataset?liveDatasetLayerSource({...next,liveDataset:next.liveDataset}):next.analyticsSourceId?analyticsLayerSource({...next,analyticsSourceId:next.analyticsSourceId}):newLayerSource(next);
  setCountrySearch('');setProblem('');setTable(next);setColumns(detected);setRule(start);setOpened(null);setKept('');setReply('');publish(next,detected,start);
  const view=layerView(applyLayerRule(next,detected,start).points);if(view)onFit?.(view);
 };
 const readPublic=async()=>{
  setFetching(true);setProblem('');
  try{
   const response=await fetch(PUBLIC_TABLE.path);
   if(!response.ok)throw Error(`${PUBLIC_TABLE.provider} answered ${response.status}`);
   const next=parseLayerTable(await response.text(),PUBLIC_TABLE.name),detected=detectLayerColumns(next);
   if('problem' in detected)throw Error(detected.problem);
   // Refreshing keeps the operator's rule: only the data underneath it changes.
   if(table?.name===next.name&&rule&&source.current){source.current=reviseLayerSource(source.current,next);setTable(next);setColumns(detected);setOpened(null);setKept('');publish(next,detected,rule);}
   else load(next,PUBLIC_TABLE.measure);
   setRetrieved(new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}));
  }catch(reason){setProblem(`${PUBLIC_TABLE.provider} couldn't be read. ${reason instanceof Error?reason.message:''} Nothing was changed.`);}
  finally{setFetching(false);}
 };
 const [indicator,setIndicator]=useState<string>(COUNTRY_INDICATORS[0].code);
 const countryRead=useRef<AbortController|null>(null);
 useEffect(()=>()=>countryRead.current?.abort(),[]);
 const readCountries=async()=>{
  const chosen=COUNTRY_INDICATORS.find(item=>item.code===indicator)??COUNTRY_INDICATORS[0];
  const owner=new AbortController();countryRead.current?.abort();countryRead.current=owner;
  setFetching(true);setProblem('');
  try{
   const next=await readCountryIndicator(chosen,owner.signal);
   if(!owner.signal.aborted)load(next.table,next.measureHeader);
  }catch(reason){if(!owner.signal.aborted)setProblem(`World Bank couldn't be read. ${reason instanceof Error?reason.message:''} Nothing was changed.`);}
  finally{if(!owner.signal.aborted)setFetching(false);}
 };
 const change=(next:LayerRule)=>{if(!table||!columns)return;setRule(next);setKept('');publish(table,columns,next);};
 // ---------- live datasets (F-407 A4) ----------
 // A live dataset follows its new accepted versions on the map, unless pinned to one. The operator's rule is carried to
 // each new version by column ID. While the layer is drawn, the dataset lists it under Used in, so a version that removes
 // a column the layer draws waits for the operator in Analytics instead of breaking the map.
 const live=table?.liveDataset;
 const [liveList,setLiveList]=useState<DatasetSummary[]>([]),[liveNote,setLiveNote]=useState('');
 const liveRead=useRef<AbortController|null>(null),tableRef=useRef(table),ruleRef=useRef(rule);
 tableRef.current=table;ruleRef.current=rule;
 useEffect(()=>{
  const owner=new AbortController();
  void datasetClient.list(owner.signal).then(value=>{if(!owner.signal.aborted)setLiveList(value.datasets.filter(item=>item.status!=='withdrawn'&&item.acceptedRevision>0));}).catch(()=>{});
  return()=>owner.abort();
 },[live?.datasetId]);
 const bindingRef=useRef<{datasetId:string;id:string}|null>(null);
 const releaseBinding=()=>{const previous=bindingRef.current;bindingRef.current=null;if(previous)void datasetClient.unbind(previous.datasetId,previous.id).catch(()=>{});};
 useEffect(()=>{
  // A use left behind by a window that closed without cleaning up is removed when the panel opens again.
  void datasetClient.bindings({feature:'world-map',consumer:'computed-layer'}).then(list=>{for(const binding of list)if(binding.datasetId!==bindingRef.current?.datasetId)void datasetClient.unbind(binding.datasetId,binding.id).catch(()=>{});}).catch(()=>{});
  return()=>{liveRead.current?.abort();releaseBinding();};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 const openLive=async(target:{datasetId?:string;record?:string},options:{pin?:number}={})=>{
  const owner=new AbortController();liveRead.current?.abort();liveRead.current=owner;
  setFetching(true);setProblem('');
  try{
   const datasetId=target.datasetId??await datasetClient.byRecord(target.record||'',owner.signal);
   const answer=await datasetClient.layer(datasetId,options.pin,owner.signal);
   if(owner.signal.aborted)return;
   const current=tableRef.current,same=current?.liveDataset?.datasetId===datasetId;
   if(!answer.columns){
    // The layer can no longer be drawn (withdrawn, or its place columns lost their meaning): it leaves the map with the reason.
    if(same){releaseBinding();setTable(null);setColumns(null);setRule(null);setOpened(null);onChange(null);}
    setProblem(`${answer.name}: ${answer.problem}`);return;
   }
   const next=liveLayerTable(answer,answer.columns,Boolean(options.pin));
   const currentRule=ruleRef.current;
   if(same&&current&&currentRule&&source.current){
    const carried=carryLayerRule(currentRule,current,next,liveLayerDefaultRule(answer.columns));
    source.current=reviseLayerSource(source.current,next);
    setTable(next);setColumns(answer.columns);setRule(carried.rule);setOpened(null);setKept('');publish(next,answer.columns,carried.rule);
    setLiveNote(carried.dropped.join(' '));
   }else load(next);
  }catch(reason){
   if(owner.signal.aborted)return;
   const status=(reason as {status?:number}).status;
   setProblem(status===404?'That live dataset is not on this device, or it was withdrawn.':status===410?'The version this layer was pinned to is no longer kept.':`The live dataset couldn't be read. ${reason instanceof Error?reason.message:''} Nothing was changed.`);
  }finally{if(!owner.signal.aborted)setFetching(false);}
 };
 const liveId=live?.datasetId,livePinned=live?.pinned??false,liveRevision=live?.revision,livePlaces=live?.placed?.from;
 useEffect(()=>{
  if(!liveId)return;
  let timer:ReturnType<typeof setTimeout>|null=null;
  const stop=subscribeDatasetEvents(event=>{
   // The places list's new version moves points, pinned or not: the pin holds this dataset's own rows.
   if(livePlaces&&event.datasetId===livePlaces){
    if(event.kind!=='revision-accepted'&&event.kind!=='dataset-updated'&&event.kind!=='dataset-withdrawn')return;
    if(!timer)timer=setTimeout(()=>{timer=null;void openLive({datasetId:liveId},livePinned&&liveRevision?{pin:liveRevision}:{});},400);
    return;
   }
   if(event.datasetId!==liveId)return;
   // A pinned layer stays on its version and only learns that a newer one exists.
   if(event.kind==='revision-accepted'&&livePinned){const latest=event.revision;if(latest)setTable(value=>value?.liveDataset?{...value,liveDataset:{...value.liveDataset,latestRevision:Math.max(value.liveDataset.latestRevision,latest)}}:value);return;}
   if(event.kind!=='revision-accepted'&&event.kind!=='dataset-updated'&&event.kind!=='dataset-withdrawn')return;
   if(timer)return;
   timer=setTimeout(()=>{timer=null;void openLive({datasetId:liveId},livePinned&&liveRevision?{pin:liveRevision}:{});},400);
  });
  return()=>{stop();if(timer)clearTimeout(timer);};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[liveId,livePinned,liveRevision,livePlaces]);
 const boundIds=live&&columns&&rule?[...new Set([columns.lat,columns.lng,rule.measure,...rule.filters.map(filter=>filter.column)].map(index=>live.columnIds[index]).filter(Boolean))]:[];
 const bindKey=live?[live.datasetId,live.pinned?live.revision:0,...boundIds].join('|'):'';
 useEffect(()=>{
  if(!live)return;
  const datasetId=live.datasetId;
  void datasetClient.bind(datasetId,{consumer:{feature:'world-map',id:'computed-layer',label:'World Map layer'},mode:live.pinned?'pinned':'latest',...(live.pinned?{pinnedRevision:live.revision}:{}),...(boundIds.length?{columns:boundIds}:{})}).then(binding=>{
   // The layer left the map (or moved to another dataset) while the use was being recorded: remove it at once.
   if(tableRef.current?.liveDataset?.datasetId!==datasetId){void datasetClient.unbind(datasetId,binding.id).catch(()=>{});return;}
   const previous=bindingRef.current;bindingRef.current={datasetId,id:binding.id};
   if(previous&&previous.datasetId!==datasetId)void datasetClient.unbind(previous.datasetId,previous.id).catch(()=>{});
  }).catch(()=>{if(tableRef.current?.liveDataset?.datasetId===datasetId)setLiveNote('The dataset could not record this layer as a use, so a new version that drops its columns will not wait for it.');});
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[bindKey]);

 // A table sent from Analytics: its retained original, read once per hand-off. Nothing is guessed when it cannot be read.
 useEffect(()=>{
  if(!incoming)return;
  if(incoming.liveDatasetId||incoming.liveDatasetRecord){void openLive({datasetId:incoming.liveDatasetId,record:incoming.liveDatasetRecord});return;}
  const analyticsSourceId=incoming.analyticsSourceId;if(!analyticsSourceId)return;
  const owner=new AbortController();setFetching(true);setProblem('');
  void (async()=>{
   try{
    const response=await fetch(analyticsOriginalUrl(analyticsSourceId),{credentials:'same-origin',signal:owner.signal});
    if(!response.ok)throw Error(`Analytics answered ${response.status}`);
    const text=await response.text();
    if(owner.signal.aborted)return;
    load({...parseLayerTable(text,incoming.name),analyticsSourceId});
   }catch(reason){if(!owner.signal.aborted)setProblem(`The Analytics table couldn't be read. ${reason instanceof Error?reason.message:''} Nothing was changed.`);}
   finally{if(!owner.signal.aborted)setFetching(false);}
  })();
  return()=>owner.abort();
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[incoming]);
 const read=async(file?:File)=>{
  if(!file)return;
  if(file.size>25_000_000){setProblem('This file is over 25 MB. Filter it first and try again.');return;}
  if(!/\.(csv|tsv|txt)$/i.test(file.name)){setProblem('This reads CSV and TSV files. Save a spreadsheet as CSV first.');return;}
  load(parseLayerTable(await file.text(),file.name));
 };
 const ask=()=>{
  if(!table||!columns||!rule||!request.trim())return;
  const answer=readLayerRequest(request,table,columns,rule);
  if(answer.understood){change(answer.rule);setReply(answer.changes.join(' · '));setRequest('');}
  else{const example=columns.categories.map(column=>table.rows.find(row=>row[column])?.[column]).find(Boolean);setReply(`That isn't a rule this can run. Try ${rule.mode==='age'?'"older than 15 years"':'"at least 100"'}${example?`, "only ${example}"`:''} or "top 50".`);}
 };
 const download=()=>{
  if(!table||!result)return;
  const link=document.createElement('a'),url=URL.createObjectURL(new Blob([layerCsv(table,result.points,result.unit?`${result.measureName} (${result.unit})`:result.measureName)],{type:'text/csv'}));
  link.href=url;link.download=`${table.name.replace(/\.[^.]+$/,'')}-matches.csv`;link.click();URL.revokeObjectURL(url);
 };
 const keep=()=>{
  if(!table||!rule||!result||table.sample)return;
  if(!source.current)return;
  const recordId=table.dataset?datasetLayerRecordId(table.dataset):computedLayerRecordId(source.current);
  const item={id:recordId,type:'geo_layer_snapshot',scope:recordId,content:{
   sourceInstance:{...source.current},
   ...computedLayerCapture(table,rule,result,`${result.matched.toLocaleString()} of ${result.total.toLocaleString()} rows match: ${words(rule,table,result)}.`),
   ...(retrieved?{sourceUrl:PUBLIC_TABLE.url,retrievedAt:new Date().toISOString()}:{}),
  }};
  const memory={record:'calculation_receipt' as const,labels:['World Map','Computed layer',table.name],titleFields:['content.title']};
  // A large table (over the app's local 1 MiB item bound, about 6,000 rows or more) goes straight to Unified Memory, its
  // complete body kept in parts under the record's own source (F-163). Before 7 Dec it was refused.
  if(appDataUtf8Bytes(item)>LOCAL_KEEP_BYTES){
   setKept('Saving to Unified Memory…');
   void writeAppMemoryItem('world-computed-layers',{...item,timestamp:Date.now()},{memory:{...memory,bodyStorage:'source'}}).then(answer=>{
    const status=(answer as {status?:string;reason?:string}|undefined)?.status;
    setKept(status==='working-state'||status==='canonical-owner'||status==='not-in-browser'?`Unified Memory did not accept this${(answer as {reason?:string}).reason?`: ${(answer as {reason?:string}).reason}`:'.'}`:'Kept in Unified Memory with the complete table. Keeping again updates this record.');
   },error=>setKept(`Unified Memory refused this: ${error instanceof Error?error.message:'unknown error'}`));
   return;
  }
  const receipt=addAppData('world-computed-layers',item,{memory,onDelivered:error=>setKept(error?`Unified Memory refused this: ${error.message}`:'Kept, and on its way to Unified Memory. Keeping again updates this record.')});
  setKept(receipt.status==='rejected'?'Unified Memory refused this.':'Saving to Unified Memory…');
 };
 const leave=()=>{releaseBinding();setLiveNote('');setAsNodes(false);setTable(null);setColumns(null);setRule(null);setOpened(null);onChange(null);};

 return <section className="world-map-glass computed-layer" data-country={countries&&!scene||undefined} data-wide={scene?true:undefined} aria-label="Your data on the map">
  <header><h3>{countries?table?.dataset?.measure:table?table.name:shown?shown.title:'Put your data on the map'}</h3><button type="button" aria-label="Close" onClick={onClose}><X size={15}/></button></header>
  {shown&&!table&&<div className="computed-layer-body">
   <button type="button" className="computed-layer-back" onClick={()=>{setShown(null);onChange(null);}}><ChevronLeft size={14}/>Take it off the map</button>
   <p className="computed-layer-answer"><strong>{shown.points.length.toLocaleString()}</strong> kept {shown.points.length===1?'place':'places'}</p>
   <p className="computed-layer-rule">{shown.summary}</p>
   {shown.dataset&&<DatasetSource dataset={shown.dataset}/>}
   <p className="computed-layer-note">As kept, from Unified Memory. It isn't reread from its source, and only the kept places return, so the rule can't be changed here.</p>
   {shown.points.length>MAX_DRAWN_LAYER_POINTS&&<p className="computed-layer-note">The map draws the first {MAX_DRAWN_LAYER_POINTS.toLocaleString()}. Unified Memory retains all {shown.points.length.toLocaleString()} kept places.</p>}
   <ol className="computed-layer-list">{shown.points.slice(0,LIST_ROWS).map(point=><li key={point.id}><button type="button" onClick={()=>onFocus(point,layerRowRange(layerView(shown.points)?.range??3000))}><i style={{background:outcomeColor(point.tone)}}/><span>{point.label}</span><b>{format(point.value,shown.unit)}</b></button></li>)}</ol>
   {shown.points.length>LIST_ROWS&&<p className="computed-layer-note">Showing the first {LIST_ROWS} kept places in this list.</p>}
  </div>}
  {!table&&!shown&&<div className="computed-layer-start">
   <p>Start with a table that has latitude and longitude. Pick one rule, watch the map answer, and leave with a list.</p>
   <input ref={picker} type="file" accept=".csv,.tsv,.txt" hidden aria-label="Choose a table" onChange={event=>{void read(event.target.files?.[0]);event.target.value='';}}/>
   <button type="button" className="computed-layer-primary" onClick={()=>picker.current?.click()}><Upload size={14}/>Choose a CSV</button>
   {onBuildings&&<button type="button" onClick={onBuildings}>Building footprints · Unified Files</button>}
   <button type="button" disabled={fetching} onClick={()=>void readPublic()}>{fetching?'Reading…':'Use real earthquakes from USGS'}</button>
   <div className="computed-layer-countries"><select aria-label="Country figure" value={indicator} onChange={event=>setIndicator(event.target.value)}>{COUNTRY_INDICATORS.map(item=><option key={item.code} value={item.code}>{item.label}</option>)}</select><button type="button" disabled={fetching} onClick={()=>void readCountries()}>Map by country</button></div>
   <button type="button" onClick={()=>load(parseLayerTable(sampleLayerCsv(),'Made-up sample',{sample:true}))}>Try made-up sample data</button>
   {problem&&<p role="alert" className="computed-layer-problem">{problem}</p>}
   {liveList.length>0&&<div className="computed-layer-kept"><h4>Live data</h4>{liveList.filter(item=>item.mapReady).map(item=><button type="button" key={item.id} disabled={fetching} onClick={()=>void openLive({datasetId:item.id})}>{item.name}</button>)}
    {liveList.some(item=>!item.mapReady)&&<p className="computed-layer-note">{(()=>{const waiting=liveList.filter(item=>!item.mapReady).length;return `${waiting.toLocaleString()} ${waiting===1?'dataset needs':'datasets need'} a latitude and a longitude column, or a places list for ${waiting===1?'its':'their'} codes, before ${waiting===1?'it goes':'they go'} on the map: choose them in Analytics, Live data, Columns.`;})()}</p>}</div>}
   {keptList.length>0&&<div className="computed-layer-kept"><h4>Kept layers</h4>{keptList.map(item=><button type="button" key={item.recordId} onClick={()=>void showKept(item)}>{item.title}</button>)}</div>}
  </div>}
  {scene&&<div className="computed-layer-body">
   <button type="button" className="computed-layer-back" onClick={()=>setAsNodes(false)}><ChevronLeft size={14}/>Back to the list</button>
   <Suspense fallback={<p role="status">Building the nodes…</p>}><NodeEngineCanvas scene={scene}/></Suspense>
  </div>}
  {table&&result&&rule&&columns&&!opened&&!scene&&<div className="computed-layer-body">
   {table.sample&&<p className="computed-layer-sample">Made-up data for trying this out. These places aren't real, so this can't be kept.</p>}
   {table.dataset&&(countries?<details className="country-source">
    <summary>{table.dataset.publisher} · {datasetPeriod(table.dataset)} · {table.dataset.unit}</summary>
    <DatasetSource dataset={table.dataset}/>
   </details>:<DatasetSource dataset={table.dataset}/>)}
   {live&&<p className="computed-layer-note">{live.pinned?`Pinned to version ${live.revision}${live.latestRevision>live.revision?` · version ${live.latestRevision} is newer`:''}`:`Live dataset · version ${live.revision}${live.acceptedAt?` · accepted ${relativeTime(live.acceptedAt)}`:''} · follows new versions`}. <button type="button" className="computed-layer-inline" disabled={fetching} onClick={()=>void openLive({datasetId:live.datasetId},live.pinned?{}:{pin:live.revision})}>{live.pinned?'Follow new versions':'Keep this version'}</button></p>}
   {live?.placed&&<p className="computed-layer-note">{placedWords(live.placed)}</p>}
   {liveNote&&<p className="computed-layer-note" role="status">{liveNote}</p>}
   {retrieved&&<p className="computed-layer-note">{PUBLIC_TABLE.provider} public feed, read at {retrieved}. <button type="button" className="computed-layer-inline" disabled={fetching} onClick={()=>void readPublic()}>{fetching?'Reading…':'Refresh'}</button></p>}
   {problem&&<p role="alert" className="computed-layer-problem">{problem}</p>}
   <p className="computed-layer-answer"><strong>{result.matched.toLocaleString()}</strong> of {result.total.toLocaleString()} {countries?'countries mapped':'rows match'}</p>
   {countries&&<p className="computed-layer-rule">National figures at capital cities. {table.dataset?.observed.from!==table.dataset?.observed.to?'Years vary by country.':''}</p>}
   <details className="computed-filter" open={countries?undefined:true}>
   <summary hidden={!countries}>Filter map and list</summary>
   <p className="computed-layer-rule">{words(rule,table,result)}{rule.limit?`, top ${rule.limit}`:''}</p>
   <form onSubmit={event=>{event.preventDefault();ask();}}>
    <input value={request} onChange={event=>setRequest(event.target.value)} aria-label="Change the rule in plain words" placeholder={rule.mode==='age'?'Older than 15 years, only one area, top 50…':'At least 5, only one group, top 50…'}/>
   </form>
   {reply&&<p className="computed-layer-reply" role="status">{reply}</p>}
   <div className="computed-layer-controls">
    <label>Measure<select value={rule.measure} onChange={event=>{const measure=Number(event.target.value);change({...rule,measure,mode:columns.dates.includes(measure)?'age':'value',min:undefined,max:undefined});}}>
     {columns.dates.map(column=><option key={column} value={column}>Age of {plainHeader(table.headers[column]).toLowerCase()}</option>)}
     {columns.numeric.map(column=><option key={column} value={column}>{plainHeader(table.headers[column])}</option>)}
    </select></label>
    <label>At least<input inputMode="decimal" value={rule.min??''} onChange={event=>change({...rule,min:event.target.value===''||!Number.isFinite(Number(event.target.value))?undefined:Number(event.target.value)})}/></label>
    <label>At most<input inputMode="decimal" value={rule.max??''} onChange={event=>change({...rule,max:event.target.value===''||!Number.isFinite(Number(event.target.value))?undefined:Number(event.target.value)})}/></label>
   </div>
   {rule.filters.length>0&&<div className="computed-layer-filters">{rule.filters.map(filter=><button type="button" key={filter.column} aria-label={`Remove ${filter.value}`} onClick={()=>change({...rule,filters:rule.filters.filter(item=>item!==filter)})}>{filter.value}<X size={11}/></button>)}</div>}
   </details>
   {bins.length>1&&<DistributionBars bins={bins} tone={result.toneOf} format={value=>format(value,result.unit)} ariaLabel={`How ${result.measureName} is spread across the matches`}/>}
   {result.matched>MAX_DRAWN_LAYER_POINTS&&<p className="computed-layer-note">The map draws the first {MAX_DRAWN_LAYER_POINTS.toLocaleString()} in this order. The download and kept Memory record include all matches; the kept record also includes the full input table text.</p>}
   {(result.unplaced>0||result.unmeasured>0)&&<p className="computed-layer-note">Left out: {[result.unplaced?`${result.unplaced.toLocaleString()} without usable coordinates`:'',result.unmeasured?`${result.unmeasured.toLocaleString()} without a value to measure`:''].filter(Boolean).join(', ')}. Nothing was filled in.</p>}
   {table.truncated&&<p className="computed-layer-note">{live?`This version has ${live.total.toLocaleString()} rows; the map reads the first ${table.rows.length.toLocaleString()}.`:`This file is longer than the first ${table.rows.length.toLocaleString()} rows read here.`}</p>}
   {countries?<CountryComparison table={table} points={result.points} query={countrySearch} onSearch={setCountrySearch}
    onPick={point=>{setOpened(point);onFocus(point,layerRowRange(layerView(result.points)?.range??3000));}}/>:
   <ol className="computed-layer-list">{result.points.slice(0,LIST_ROWS).map(point=><li key={point.id}><button type="button" onClick={()=>{setOpened(point);onFocus(point,layerRowRange(layerView(result.points.slice(0,MAX_DRAWN_LAYER_POINTS))?.range??3000));}}><i style={{background:outcomeColor(point.tone)}}/><span>{point.label}</span><b>{format(point.value,result.unit)}</b></button></li>)}</ol>}
   {!countries&&result.matched>LIST_ROWS&&<p className="computed-layer-note">Showing the first {LIST_ROWS}. The download has all {result.matched.toLocaleString()}.</p>}
   <footer>
    {!table.sample&&<button type="button" className="computed-layer-primary" disabled={!result.matched} onClick={keep}>Keep this list</button>}
    <button type="button" disabled={!result.matched} onClick={()=>setAsNodes(true)}>See as nodes</button>
    <button type="button" disabled={!result.matched} onClick={download}>Download</button>
    <button type="button" onClick={leave}>New table</button>
   </footer>
   {kept&&<p className="computed-layer-reply" role="status">{kept}</p>}
  </div>}
  {table&&opened&&!scene&&<div className="computed-layer-body">
   <button type="button" className="computed-layer-back" onClick={()=>setOpened(null)}><ChevronLeft size={14}/>Back to the list</button>
   <p className="computed-layer-answer"><strong>{format(opened.value,result?.unit)}</strong></p>
   <p className="computed-layer-rule">{result?.measureName} · {opened.label}</p>
   <dl className="computed-layer-row">{table.headers.map((header,index)=><div key={header+index}><dt>{plainHeader(header)}</dt><dd>{table.rows[opened.row]?.[index]||'Not in the table'}</dd></div>)}</dl>
   <p className="computed-layer-note">{live?`Row ${opened.row+1} of version ${live.revision} of ${table.name}.`:`Row ${opened.row+2} of ${table.name}${table.sample?', made-up sample':''}.`}</p>
   {table.dataset?.datasetId.startsWith('worldbank:')&&table.rows[opened.row]?.[1]&&<WorldPlaceMemory code={table.rows[opened.row][1]} shown={{measure:table.dataset.datasetId.slice('worldbank:'.length),revision:table.dataset.revision}}/>}
  </div>}
 </section>;
}
