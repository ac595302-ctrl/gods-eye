import {decodeHtmlText} from '../../../shared/htmlText';
import {useOpenEditorItem} from '../../unified-memory/runtime/entityEditor';
import {useEditorChecks} from '../../unified-memory/ui/add-entity/useEditorChecks';
import {EditorFileArrival} from './EditorFileArrival';
import { launchEntityEditor } from '../../unified-memory/runtime/openEntityEditor';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import {isAutomaticLibraryRecord} from './useLibraryCatalog';
import {groupAutomaticRecords} from './groupAutomaticRecords';
import {MEMORY_LIBRARY_COLLECTIONS,MEMORY_RECORD_TYPES,memoryRecordType,memoryRecordShortLabel,type MemoryLibraryCollection} from '../../../shared/memoryRecordPresentation';
import {isFlag,isText,oneOf,readPlace,useRememberedState,writePlace} from '../../../platform/rememberedPlace';
import {useKeptState} from '../../../platform/keptState';
import {drawnPhoto,notePhoto,photoHints} from '../../../components/media/photoHints';
import {memoryRecordLabel} from '../../../shared/memoryRecordLabel';
import React, { Suspense, useEffect, useMemo, useRef, useState} from 'react';
import { lazy } from '../../../platform/lazyView';
import PublisherMark from '../../global-feed/ui/PublisherMark';
import {memorySourcePresentation} from '../../neural-map/runtime/memorySourcePresentation';
import PredictButton from '../../predictions/ui/PredictButton';
import UniversalHandoffMenu,{preloadHandoffMenu} from '../../unified-memory/ui/UniversalHandoffMenuLazy';
import {Plus, Search, Trash2, RefreshCw, FileText, Library, Network, UserRound, Building2, MapPin, CalendarDays, Hash, X, ArrowUpRight, StickyNote, ScrollText, Lightbulb, TrendingUp, Target, ChevronRight, CheckSquare} from 'lucide-react';
import {useLibraryCatalog} from './useLibraryCatalog';
import {TrashConfirm,TrashResult,useMoveToTrash} from './MoveToTrash';
import {useAppStore} from '../../../store/useAppStore';
import type {WorldMemoryObject} from '../../../types/worldMemory';
import {migrateSavedFiles} from './libraryMigration';
import {appDataSourceId} from '../../../platform/memory/adapter/appDataAdapter';
import type {IdentityPanel} from '../../unified-memory/ui/entities/PeopleIdentityTools';
import {invalidatedSources} from '../../unified-memory/runtime/worldMemoryInvalidation';
import {forgetKeptRecords} from '../../../platform/keptState';
import './library.css';
import {isNodeConstruct} from '../../../shared/nodeConstructLocator';
import {memoryOriginLabel} from '../../../shared/memoryOriginLabel';
import { MemoryControl } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { UnifiedSearch } from '../../unified-memory/ui/search/UnifiedSearchLazy';
import { usePublisherPhoto } from '../../global-feed/runtime/usePublisherPhoto';
import { leadSentences, titleWithin } from '../../../shared/wordLines';
import { textBesideName } from '../../../shared/recordText';
import { useRoomFor } from '../../../platform/windows/useBoxWidth';
import { memoryIdentityPicture } from '../../../shared/memoryIdentityPicture';
import IdentityRowPicture from './IdentityRowPicture';

/** A list row's summary: its whole leading sentences (about 320 characters), without a publisher's feed footer or cut
 * marker. A text without sentences, such as a pasted list or a recording, gives whole clauses or words of that length:
 * printed whole it filled the list (22 Dec 2026). The record's details show the complete text. */
/** The sentence that every name found in the news gets. The open record shows it; under each name of a list it said nothing. */
const STOCK_NAME_NOTE = /^(?:Person|Organization) mentioned in retained reporting\. Source mentions are not verification of article claims\.$/;
const rowSummary = (record: { description?: string; displayLabel: string }) => {
  if (STOCK_NAME_NOTE.test(record.description?.trim() || '')) return '';
  const lead = leadSentences(textBesideName(decodeHtmlText(record.description||''), record.displayLabel), 320);
  return lead.length > 640 ? titleWithin(lead, 320) : lead;
};

const BuildingImport=lazy(()=>import('./BuildingImport'));
const CanonicalRecordDetails = lazy(() => import('../../unified-memory/ui/entities/CanonicalRecordDetails'));
const SemanticLibrarySearch=lazy(()=>import('./SemanticLibrarySearch'));
const PeopleIdentityTools=lazy(()=>import('../../unified-memory/ui/entities/PeopleIdentityTools'));
const LibraryQualityPanels=lazy(()=>import('./LibraryQualityPanels'));
if(typeof window!=='undefined'){void LibraryQualityPanels.preload();preloadHandoffMenu();}
const MoveAllToTrash=lazy(()=>import('./MoveToTrash'));
const MemoryTimeline=lazy(()=>import('./MemoryTimeline'));
const InvestigationFiles=lazy(()=>import('../../investigations/ui/InvestigationFiles'));
let libraryReconciled=false;

interface LibraryProps {
  launchData?: unknown;
  initialQuery?: string;
  initialIdentityReview?: boolean;
  onOpenMap?: (record: WorldMemoryObject) => void;
  /** Map picker only: open several chosen records on one map. */
  onOpenMaps?: (records: WorldMemoryObject[]) => void;
  onClose?: () => void;
}
/** `tab` is the short name on the tab; the full name stays as its accessible name and in messages. */
const collections: Array<{id: MemoryLibraryCollection; label: string; tab?: string; description?:string}> = [
  {id:'sources',label:'Sources & saved work',tab:'Sources'},
  {id:'people',label:'People & organizations',tab:'People'},
  {id:'events',label:'Events'},
  {id:'places',label:'Places'},
  {id:'topics',label:'Topics & hashtags',tab:'Topics',description:'Subjects used to organize sources. Shared topic tags show context, not proof that reports describe the same event.'},
  {id:'all',label:'All records'},
];
const recordType=(record: WorldMemoryObject)=>memoryRecordLabel(record);
/** A checked editor delivery already carries the semantic type. An untyped ID opens in All records. */
function arrivalCollection(record:WorldMemoryObject):MemoryLibraryCollection {
  const type=memoryRecordType(record);
  if(type==='person'||type==='organization')return 'people';
  if(type==='event')return 'events';
  if(type==='place')return 'places';
  if(type==='topic')return 'topics';
  return 'all';
}
/** A publication shows its own retained photo or publisher mark; an identified public subject shows its own
 * supported portrait or logo. Unknown or unsupported identities keep the record type's icon. */
function RecordPicture({record}:{record: WorldMemoryObject}) {
  const type=memoryRecordType(record);
  const {image,publication}=memorySourcePresentation(record);
  const {src:photo,anchor,fail}=usePublisherPhoto<HTMLSpanElement>({...publication,image},{small:true,localOnly:true});
  const [there,setThere]=useState(()=>photo&&drawnPhoto(photo)?photo:'');
  const Icon=type==='topic'?Hash:type==='person'?UserRound:type==='organization'?Building2:type==='place'?MapPin:type==='event'?CalendarDays:type==='note'?StickyNote:type==='task'?Target:type==='report'?ScrollText:type==='analysis'?Lightbulb:type==='instrument'?TrendingUp:FileText;
  const identity=memoryIdentityPicture(record);
  if(identity)return <IdentityRowPicture candidate={identity} fallback={<Icon size={16}/>} color={MEMORY_RECORD_TYPES[type].color}/>;
  if(photo)return <img className="unified-library-photo" src={photo} alt="" {...photoHints(photo)} style={there===photo?undefined:{visibility:'hidden'}} onLoad={()=>{notePhoto(photo);setThere(photo);}} onError={fail}/>;
  return <span ref={anchor} className="unified-library-disc" style={{'--type':MEMORY_RECORD_TYPES[type].color} as React.CSSProperties} aria-hidden="true">{record.kind==='source'&&<PublisherMark article={{source:record.displayLabel,link:typeof record.metadata.publisherDomain==='string'?'https://'+record.metadata.publisherDomain+'/':undefined}} missing="none"/>}<Icon size={16}/></span>;
}

/** Library and map picker read the same canonical catalog and exact-ID detail.
 * Browser caches never become a second visible collection. */
export default function Files(props:LibraryProps) {
  const seed=props.launchData;
  if(seed&&typeof seed==='object'&&'editorTicket' in seed){
    return <EditorFileArrival raw={seed.editorTicket} id={'objectId' in seed?seed.objectId:undefined}>
      {(record,ticket)=><LibraryContent {...props} arrival={record} ticket={ticket}/>}
    </EditorFileArrival>;
  }
  return <LibraryContent {...props}/>;
}
function LibraryContent({arrival,ticket,launchData, initialQuery, initialIdentityReview: identityReviewProp, onOpenMap, onOpenMaps, onClose}: LibraryProps&{arrival?:WorldMemoryObject;ticket?:import('../../../shared/entityEditing').EditorDelivery}) {
  const seed=launchData && typeof launchData==='object' ? launchData as {query?: string; objectId?: string; origin?:string; focus?:string; identityReview?:boolean; panel?:string; coverage?:{type?:string;key?:string}} : {};
  // Attention items open here: a record (focused on what needs doing), identity review, or a quality panel.
  const initialIdentityReview=identityReviewProp||seed.identityReview===true;
  const seedPanel=['attention','health','removed'].includes(String(seed.panel))?String(seed.panel):'';
  const [recordFocus,setRecordFocus]=useState<{id:string;focus?:string}>({id:seed.objectId||'',focus:typeof seed.focus==='string'?seed.focus:undefined});
  // The Library returns to its search, collection, view and open record after another feature was open (owner, 6 Dec
  // 2026). A launch that brings a record, a query or a panel starts there; a picker inside another feature keeps its own.
  const place=onOpenMap?null:'unified-files';
  // "Open in Library" names the app whose records to show: it starts on every collection, not the remembered one.
  const seedOrigin=typeof seed.origin==='string'&&seed.origin.length<=100?seed.origin:'';
  const explicit=Boolean(initialQuery||seed.query||seedOrigin||seed.objectId||seed.panel||seed.identityReview||(seed as {collection?:string}).collection||initialIdentityReview);
  const [query,setQuery]=useRememberedState(place&&place+':query',initialQuery || seed.query || '',isText,explicit);
  const [searchMode,setSearchMode]=useRememberedState<'keyword'|'meaning'>(place&&place+':mode','keyword',oneOf(['keyword','meaning'] as const),explicit);
  const [view,setView]=useRememberedState<'list'|'timeline'>(place&&place+':view','list',oneOf(['list','timeline'] as const),explicit);
  const [semanticSubmit,setSemanticSubmit]=useState(0);
  // The full hint does not fit the search field of a smaller library, in a small app window or in a window of its own.
  const box=useRef<HTMLElement>(null),fullHint=useRoomFor(box,1060);
  const [openGroups,setOpenGroups]=useState<string[]>([]);
  const [selectMode,setSelectMode]=useState(false),[checkedMap,setCheckedMap]=useState<Record<string,WorldMemoryObject>>({});
  const [chosenRecord,setChosenRecord]=useRememberedState(place&&place+':record',seed.objectId||'',isText,explicit);
  // Investigations are records too; their tab shows what each one collected instead of a list of rows.
  const [investigating,setInvestigating]=useRememberedState(place&&place+':investigations',!onOpenMap&&(seed as {collection?:string}).collection==='investigations',isFlag,explicit);
  const launchInvestigation=String((seed as {investigationId?:unknown}).investigationId||'');
  useEffect(()=>{if((seed as {collection?:string}).collection==='investigations')setInvestigating(true);},[launchData]);
  const [collection,setCollection]=useRememberedState<MemoryLibraryCollection>(place&&place+':collection',initialIdentityReview?'people':seedPanel?'sources':arrival?arrivalCollection(arrival):initialQuery||seed.query||seedOrigin||seed.objectId?'all':'sources',oneOf(MEMORY_LIBRARY_COLLECTIONS),explicit);
  const [paging,setPaging]=useState({offset:0,epoch:0});
  const [migrationRun,setMigrationRun]=useState(0);
  const [buildingImport,showBuildingImport]=useState(false);
  useEffect(()=>{
    if(!onOpenMap && !ticket && (launchData as {buildingFiles?:unknown}|undefined)?.buildingFiles===true)showBuildingImport(true);
  },[launchData,onOpenMap,ticket]);
  const closeBuildingImport=()=>{
    showBuildingImport(false);
    // Files has independent windows. Only consume this launch, preserving
    // the originating map and any superseding or unrelated file requests.
    const store=useAppStore.getState();
    const win=store.windows.find(w=>w.type==='files' && w.data===launchData && w.data?.buildingFiles===true);
    if(win){const {buildingFiles:_,...data}=win.data;store.updateWindow(win.id,{data});}
  };
  const [migrationError,setMigrationError]=useState('');
  const [identityOpen,setIdentityOpen]=useState<IdentityPanel>(initialIdentityReview?'review':null);
  const reviewingIdentity=collection==='people'&&!investigating&&identityOpen!==null;
  const closeReview=()=>setIdentityOpen(null);
  const switchMode=(mode:'keyword'|'meaning')=>{
    closeReview();
    if(mode===searchMode)return;
    setSemanticSubmit(0);
    setSearchMode(mode);
    setPaging(current=>({offset:0,epoch:current.epoch+1}));
  };
  // The overview reuses an open window, so a panel asked for later has to show too, not only at the first launch.
  useEffect(()=>{if(!seedPanel||onOpenMap)return;setInvestigating(false);if(collection!=='sources'){setCollection('sources');setPaging(current=>({offset:0,epoch:current.epoch+1}));}},[launchData]);
  const refreshed=async()=>{forgetKeptRecords();setPaging(current=>({offset:0,epoch:current.epoch+1}));};
  const [origin,setOrigin]=useState(seedOrigin),[origins,setOrigins]=useKeptState<string[]>('library:origins',[]);
  const [heldSelection]=useState(()=>place&&!explicit?readPlace(place+':selected',isText):undefined);
  const {records,active,received,select:setSelected,refuse,hasMore,busy,error,notice}=useLibraryCatalog(collection,query,paging,seed.objectId||undefined,searchMode==='keyword',origin,heldSelection,investigating||reviewingIdentity,arrival);
  useEditorChecks(received&&ticket?[{...ticket.ref,expiresAt:ticket.expiresAt}]:[],()=>{
    if(received)refuse(received.id,'This record changed or access expired. Open the current record from the editor.');
  },undefined,'files');
  const more=()=>setPaging(current=>({...current,offset:error?current.offset:current.offset+50}));
  useEffect(()=>{if(place&&active?.id)writePlace(place+':selected',active.id);},[place,active?.id]);
  // A saved file opened from an investigation's source references ({fileId, query: its name}). The migration below retains
  // each browser file as source-record:wm_app_data_files_<id>; the name narrows the list and only that exact key opens it.
  const fileKey=typeof (seed as {fileId?:unknown}).fileId==='string'&&(seed as {fileId:string}).fileId.length<=200?'source-record:'+appDataSourceId('files',(seed as {fileId:string}).fileId):'';
  useEffect(()=>{if(!fileKey||chosenRecord)return;const found=records.find(record=>record.canonicalKey===fileKey);if(found){setChosenRecord(found.id);setSelected(found.id);}},[records,fileKey]);
  useEffect(()=>{
    const owner=new AbortController();
    void fetch('/api/world-memory/library/origins',{credentials:'same-origin',signal:owner.signal}).then(response=>response.ok?response.json():{origins:[]}).then(result=>{if(!owner.signal.aborted)setOrigins(Array.isArray(result.origins)?result.origins:[]);}).catch(()=>undefined);
    return()=>owner.abort();
  },[migrationRun]);
  const openWindow=useAppStore(state=>state.openWindow);
  // Source-only snapshots are indexed in bounded server-owned transactions.
  // The collection paints independently; migration never hydrates UI caches.
  useEffect(()=>{
    // Once per session unless the operator refreshes: opening the library must not repeat this work.
    if(migrationRun===0&&libraryReconciled)return;
    libraryReconciled=true;
    const owner=new AbortController();
    let changed=false,finished=false;
    setMigrationError('');
    void (async()=>{
      const migrated=await migrateSavedFiles(owner.signal);
      if(!owner.signal.aborted&&(migrated.omitted||migrated.remaining)){
        setMigrationError([
          migrated.omitted&&`${migrated.omitted} local ${migrated.omitted===1?'file needs':'files need'} review for size, permissions or version conflicts. Local copies are intact.`,
          migrated.remaining&&`Refresh to check the next ${Math.min(400,migrated.remaining)} of ${migrated.remaining} remaining.`,
        ].filter(Boolean).join(' '));
      }
      const reconciledOutputs=await fetch('/api/analytics/outputs/reconcile',{method:'POST',signal:owner.signal,credentials:'same-origin'}).then(response=>response.ok?response.json():{projected:0}).catch(()=>({projected:0}));
      if(migrated.retained||reconciledOutputs.projected)changed=true;
      for(let page=0;page<20&&!owner.signal.aborted;page++){
        const response=await fetch('/api/world-memory/library/reconcile',{method:'POST',signal:owner.signal,credentials:'same-origin'});
        if(!response.ok)throw Error('Some saved sources could not be read. Refresh to try again.');
        const result=await response.json();
        if(result.objects?.length||result.linkedFiles)changed=true;
        if(!result.hasMore){finished=true;return;}
        await new Promise(resolve=>setTimeout(resolve,80));
      }
    })().catch(reason=>{if(!owner.signal.aborted)setMigrationError(reason.message);}).finally(()=>{
      if(!owner.signal.aborted&&changed)void refreshed();
    });
    return()=>{owner.abort();if(!finished)libraryReconciled=false;};
  },[migrationRun]);
  // A stream of new receipts must not repeatedly abort the first page before
  // it paints. Recheck once after it settles. A policy change or withdrawal
  // still retires the in-flight page at once, even during a long ingestion.
  const pendingRefresh=useRef(false);
  useEffect(()=>{
    if(!busy&&pendingRefresh.current){pendingRefresh.current=false;void refreshed();}
    const refresh=(event:Event)=>{
      if(busy&&invalidatedSources(event)&&(event as CustomEvent).detail?.kind!=='policy'){
        pendingRefresh.current=true;
        return;
      }
      pendingRefresh.current=false;
      void refreshed();
    };
    window.addEventListener('world-memory:invalidated',refresh);
    return()=>window.removeEventListener('world-memory:invalidated',refresh);
  },[busy]);
  const search=(value:string)=>{closeReview();setSemanticSubmit(0);setQuery(value);setPaging(current=>({offset:0,epoch:current.epoch+1}));setSelected('');};
  const forwardEditorItem=useOpenEditorItem(received ? ticket?.nonce : undefined);
  const openMap=(record:WorldMemoryObject)=>{
    // While the editor delivery is pinned, forward its exact stamp, not
    // whatever now lives at that ID. The map checks the stamp on receipt.
    if(received && ticket && record.id===received.id){
      void forwardEditorItem('neural-map',{...ticket.ref,revision:ticket.revision,expiresAt:ticket.expiresAt});
      return;
    }
    if(onOpenMap)onOpenMap(record);
    else openWindow('neural-map','Neural Map',{initialEntityId:record.id,initialEntityLabel:record.displayLabel,initialIncludeNeighbours:true},{width:1200,height:800});
  };

  const checkedList=Object.values(checkedMap);
  // Saved work can go to Trash from here: the records chosen, the open one, or everything (owner, 21 Dec 2026).
  const [trashing,setTrashing]=useState<'chosen'|'open'|'all'|null>(null);
  const removed=()=>{setCheckedMap({});setChosenRecord('');setSelected('');void refreshed();};
  const trash=useMoveToTrash(removed);
  const toTrash=(list:WorldMemoryObject[])=>{setTrashing(null);void trash.move(list);};
  const toggleCheck=(record:WorldMemoryObject)=>setCheckedMap(current=>{if(current[record.id]){const {[record.id]:_removed,...rest}=current;return rest;}if(Object.keys(current).length>=60)return current;return {...current,[record.id]:record};});
  const renderRow=(record:WorldMemoryObject)=>selectMode
    ?<div className="unified-library-row-select" key={record.id}><input type="checkbox" aria-label={`Select ${record.displayLabel}`} checked={Boolean(checkedMap[record.id])} onChange={()=>toggleCheck(record)}/><button type="button" className="unified-library-row" aria-pressed={active?.id===record.id} onClick={()=>{setChosenRecord(record.id);setSelected(record.id);}}><RecordPicture record={record}/><span><small>{recordType(record)}{typeof record.metadata.publisher==='string'?' · '+record.metadata.publisher:''}</small><strong>{record.displayLabel}</strong>{typeof record.metadata.shortLabel==='string'&&record.metadata.shortLabel!==record.displayLabel&&<small>Map name: {memoryRecordShortLabel(record)}</small>}{rowSummary(record)&&<p>{rowSummary(record)}</p>}</span><time>{new Date(record.updatedAt).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</time></button></div>
    :<button type="button" className="unified-library-row" key={record.id} aria-pressed={active?.id===record.id} onClick={()=>{setChosenRecord(record.id);setSelected(record.id);}}><RecordPicture record={record}/><span><small>{recordType(record)}{typeof record.metadata.publisher==='string'?' · '+record.metadata.publisher:''}</small><strong>{record.displayLabel}</strong>{typeof record.metadata.shortLabel==='string'&&record.metadata.shortLabel!==record.displayLabel&&<small>Map name: {memoryRecordShortLabel(record)}</small>}{rowSummary(record)&&<p>{rowSummary(record)}</p>}</span><time>{new Date(record.updatedAt).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</time></button>;
  const viewToggle=searchMode==='keyword'?<div className="unified-library-view" role="group" aria-label="Show records as"><button type="button" aria-pressed={view==='list'} onClick={()=>setView('list')}>List</button><button type="button" aria-pressed={view==='timeline'} onClick={()=>setView('timeline')}>Timeline</button></div>:null;
  const checks=collection==='sources'&&!onOpenMap;
  // One state at a time: the list is being read, could not be read, is empty, or shows its records.
  const unread=searchMode==='keyword'&&Boolean(error)&&!busy&&!records.length;
  const readAgain=()=>{setMigrationRun(value=>value+1);setPaging(current=>({offset:0,epoch:current.epoch+1}));};
  const shownCollection=collections.find(row=>row.id===collection);
  const outsidePage=searchMode==='keyword'&&!busy&&!unread&&active&&!records.some(record=>record.id===active.id);
  const returnToList=()=>{
    const first=(records.find(record=>!isAutomaticLibraryRecord(record))||records[0])?.id||'';
    setChosenRecord(first);setSelected(first);
  };
  const count=<div className="unified-library-count" role="status">{busy&&!records.length?'Loading '+(shownCollection?(shownCollection.tab||shownCollection.label).toLowerCase():'records')+'…':(query.trim()?records.length+(records.length===1?' match':' matches')+' for “'+query.trim()+'”':records.length+' record'+(records.length===1?'':'s'))+(hasMore?' · more available':'')}</div>;
  return <main ref={box} className={'unified-library'+(reviewingIdentity?' is-reviewing-identity':'')+(onOpenMap?' is-picker':'')} data-testid="canonical-library">
    {buildingImport&&!ticket&&!onOpenMap&&<Suspense fallback={null}><BuildingImport close={closeBuildingImport} refresh={readAgain}
      find={name=>{setInvestigating(false);setCollection('sources');setOrigin('');setSearchMode('keyword');search(name);
        closeBuildingImport();}}/></Suspense>}
    {/* Two rows (owner, 22-23 Nov): collections beside Memory, Select and Refresh, then search with the library checks.
        When the collections need the full width, the actions move beside the search. */}
    <header className="unified-library-header" data-checks={(checks&&!investigating)||undefined} data-tabs-only={investigating||undefined}>
      {onOpenMap?<div className="unified-library-title"><Library size={21}/><div><h1>Choose from your library</h1><p>Open one record with its connections, or select several to map together.</p></div></div>:<h1 className="sr-only">Unified Files</h1>}
      <nav className="unified-library-collections ge-tabs" aria-label="Library collection">{collections.map(item=><button type="button" className="ge-tab" key={item.id} aria-label={item.label} aria-pressed={!investigating&&collection===item.id} onClick={()=>{const left=investigating;closeReview();setSemanticSubmit(0);setInvestigating(false);if(!left&&collection===item.id&&searchMode==='keyword')return;setSearchMode('keyword');setCollection(item.id);setPaging(current=>({offset:0,epoch:current.epoch+1}));}}>{item.tab||item.label}</button>)}{!onOpenMap&&<button type="button" className="ge-tab" aria-pressed={investigating} onClick={()=>{closeReview();setSemanticSubmit(0);setInvestigating(true);}}>Investigations</button>}</nav>
      <div className="unified-library-actions">
        {!ticket&&!onOpenMap&&!investigating&&<button type="button" title="Building footprints" aria-label="Building footprints"
          onClick={()=>showBuildingImport(true)}><Building2 size={15} aria-hidden="true"/></button>}
        {!onOpenMap&&!investigating&&<button type="button" title="New entity" onClick={()=>launchEntityEditor({from:'unified-files'})}><Plus size={15} aria-hidden="true"/><span className="unified-library-action-label">New entity</span></button>}
        <MemoryControl featureId="files" />{!investigating&&(!onOpenMap||onOpenMaps)&&<button type="button" aria-pressed={selectMode} title={selectMode?'Done selecting':'Select records'} onClick={()=>{setSelectMode(v=>!v);setCheckedMap({});setTrashing(null);}}><CheckSquare size={15} aria-hidden="true"/><span className="unified-library-action-label">{selectMode?'Done selecting':'Select'}</span></button>}<button type="button" onClick={readAgain} disabled={busy} title="Refresh"><RefreshCw size={15} aria-hidden="true"/><span className="unified-library-action-label">Refresh</span></button>{onClose&&<button type="button" onClick={onClose} aria-label="Close library"><X size={17}/></button>}</div>
      {!investigating&&<div className="unified-library-tools">
        <div className="unified-library-search"><UnifiedSearch host="files" className="library-unified-search" ariaLabel="Search your library" clearLabel="Clear library search"
        placeholder={searchMode==='meaning'?fullHint?'Describe what to find in all of Unified Memory…':'Describe it':fullHint&&(collection==='sources'||collection==='all')?'Search your library or use place:Cuba for reporting':'Search your library…'} value={query} onChange={search}
        memoryResults={false} submitRow={false} onSubmit={()=>{closeReview();if(searchMode==='meaning')setSemanticSubmit(value=>value+1);}} />{searchMode==='meaning'&&<button type="button" disabled={!query.trim()} onClick={()=>{closeReview();setSemanticSubmit(value=>value+1);}}>Search</button>}
        <div className="unified-library-method" role="group" aria-label="Search method"><button type="button" aria-pressed={searchMode==='keyword'} onClick={()=>switchMode('keyword')}>Keywords</button><button type="button" aria-pressed={searchMode==='meaning'} title="Search all of Unified Memory by meaning, not only this collection" onClick={()=>switchMode('meaning')}>Meaning</button></div>
        </div>
        {/* Always there, so the search beside it keeps its width while the apps are read. */}<label className="unified-library-origin"><span>From</span><select aria-label="Filter by the app a record came from" disabled={origins.length<2&&!origin} value={origin} onChange={event=>{closeReview();setOrigin(event.target.value);setPaging(current=>({offset:0,epoch:current.epoch+1}));setSelected('');}}><option value="">All apps</option>{origins.map(app=><option key={app} value={app}>{memoryOriginLabel(app)}</option>)}</select></label>
      </div>}
      {!investigating&&checks&&<Suspense fallback={null}><LibraryQualityPanels launch={launchData} initial={seedPanel} coverage={seed.coverage&&typeof seed.coverage==='object'?seed.coverage:undefined} onRestored={refreshed} onSelect={(id,focus)=>{setRecordFocus({id,focus});setChosenRecord(id);setSelected(id);}}/></Suspense>}
    </header>
    {investigating&&<Suspense fallback={<LoadingSkeleton label="Opening investigations" shape="block" height={320} />}><InvestigationFiles initialId={launchInvestigation||undefined}/></Suspense>}
    {!investigating&&<>
    {collections.find(row=>row.id===collection)?.description&&<p className="unified-library-collection-help">{collections.find(row=>row.id===collection)?.description}</p>}
    {collection==='people'&&<Suspense fallback={null}><PeopleIdentityTools open={identityOpen} initialQuery={query} onChanged={refreshed} onOpenRecord={id=>{setChosenRecord(id);setSelected(id);}} onReviewingChange={panel=>{setSemanticSubmit(0);setIdentityOpen(panel);}}/></Suspense>}
    {selectMode&&<div className="unified-library-batch-bar" role="region" aria-label="Selected library records"><span><strong>{checkedList.length}</strong> selected{checkedList.length>=60?' · the limit is 60':''}</span><div className="unified-library-batch-actions"><button type="button" disabled={!records.length||records.every(row=>checkedMap[row.id])} onClick={()=>{const next={...checkedMap};for(const row of records){if(Object.keys(next).length>=60)break;next[row.id]=row;}setCheckedMap(next);}}>Select all shown</button>{checkedList.length>0&&<button type="button" onClick={()=>setCheckedMap({})}>Clear</button>}{onOpenMaps?<button type="button" className="is-primary" disabled={!checkedList.length} onClick={()=>onOpenMaps(checkedList)}><Network size={15} aria-hidden="true"/>{checkedList.length>1?`Open ${checkedList.length} on one map`:'Open on a map'}</button>:checkedList.length>0&&<UniversalHandoffMenu records={checkedList} origin="files" label="Handoff selected"/>}{!onOpenMap&&(trashing==='chosen'&&checkedList.length>0?<TrashConfirm key={checkedList.map(record=>record.id).join()} records={checkedList} label={count=>`Yes, move ${count} to Trash`} onConfirm={()=>toTrash(checkedList)} onCancel={()=>setTrashing(null)}/>:<><button type="button" disabled={!checkedList.length||trash.busy} onClick={()=>setTrashing('chosen')}><Trash2 size={15} aria-hidden="true"/>{trash.busy?'Moving to Trash':'Move to Trash'}</button><button type="button" aria-expanded={trashing==='all'} onClick={()=>setTrashing(current=>current==='all'?null:'all')}>All saved work</button></>)}</div></div>}
    {trashing==='all'&&selectMode&&<Suspense fallback={null}><MoveAllToTrash onMoved={removed}/></Suspense>}
    <TrashResult trash={trash}/>
    {!busy&&!unread&&(error||notice||migrationError)&&<p className="unified-library-error" role="alert">{error?'The list could not be read again. These are the records it had.':notice||migrationError}</p>}
    {!reviewingIdentity&&<div className="unified-library-content" data-empty={!busy&&!records.length&&(!active||unread)&&searchMode==='keyword'?'':undefined}>
      <section aria-label="Library results" data-pictures={['people','places','topics'].includes(collection)?'none':undefined} aria-busy={searchMode==='keyword'&&busy}>{searchMode==='keyword'&&(busy||records.length>0||view==='timeline'&&!unread)&&<div className="unified-library-list-head">{view==='list'&&count}{viewToggle}</div>}{outsidePage&&<div className="unified-library-outside"><span role="status">The open record is outside the results shown.</span><button type="button" className="unified-library-empty-action" onClick={returnToList}>Return to this list</button></div>}{searchMode==='keyword'&&view==='timeline'&&!unread?<Suspense fallback={<LoadingSkeleton label="Placing records in time" shape="block" height={220} />}><MemoryTimeline records={records} activeId={active?.id} onSelect={id=>{setChosenRecord(id);setSelected(id);}} checked={selectMode?checkedMap:undefined} onToggle={toggleCheck} hasMore={hasMore} busy={busy} onMore={more}/></Suspense>:searchMode==='meaning'?<Suspense fallback={<><p role="status" className="unified-library-status">Opening meaning search…</p><LoadingSkeleton label="Opening meaning search" decorative /></>}><SemanticLibrarySearch origin={origin} query={query} submit={semanticSubmit} onSelect={setSelected} onKeywords={()=>switchMode('keyword')}/></Suspense>:<>
        {busy&&!records.length&&<LoadingSkeleton label="Loading records" count={6} height={52} />}
        {unread&&<div className="unified-library-empty ge-start" role="alert"><h2>The library could not be read</h2><p>{error}</p><button type="button" className="unified-library-empty-action" onClick={readAgain}>Try again</button></div>}
        {!records.length&&!busy&&!unread&&<div className="unified-library-empty ge-start"><h2>{query?'No matching records':'No records in this collection yet'}</h2><p>{query?(collection==='all'?'Try a name, article title or another spelling.':`Nothing in ${collections.find(item=>item.id===collection)?.label||'this collection'} matches. Other records may mention it.`):{people:'People and organizations that your articles and notes name appear here.',events:'Events from what you keep appear here.',places:'Places from what you keep appear here.',topics:'Topics from what you keep appear here.'}[collection as string]||'Articles you keep, notes, searches and saved work appear here.'}</p>{query&&collection!=='all'&&<button type="button" className="unified-library-empty-action" onClick={()=>{setCollection('all');setPaging(current=>({offset:0,epoch:current.epoch+1}));}}>Search all records for “{query.trim()}”</button>}</div>}
        {groupAutomaticRecords(records,isAutomaticLibraryRecord).map(item=>{
          if(item.kind==='record')return renderRow(item.record);
          const open=openGroups.includes(item.key)||item.records.some(record=>record.id===chosenRecord);
          return <React.Fragment key={item.key}><button type="button" className="unified-library-group" aria-expanded={open} onClick={()=>setOpenGroups(current=>current.includes(item.key)?current.filter(key=>key!==item.key):[...current,item.key])}><ChevronRight size={15} aria-hidden="true" data-open={open||undefined}/><span><strong>{item.records.length} saved automatically</strong><small>{item.records.slice(0,3).map(record=>record.displayLabel.replace(/^Stock Desk · /,'')).join(', ')}{item.records.length>3?', and more':''}</small></span><time>{new Date(item.records[0].updatedAt).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</time></button>{open&&item.records.map(renderRow)}</React.Fragment>;
        })}
        {hasMore&&<button className="unified-library-more" type="button" disabled={busy} onClick={more}>{busy?'Loading more…':error?'Try again':'Load more'}</button>}</> }
      </section>
      <aside aria-label="Selected library record" aria-busy={busy&&!active||undefined}>{active?<><header><small>{recordType(active)}</small><h2>{active.displayLabel}</h2>{/* A saved map tab has its own Open in Neural Map below. */}{!isNodeConstruct(active)&&!String(active.metadata?.originSourceId||'').startsWith('wm_app_data_neural-map-tabs_')&&<button type="button" onClick={()=>openMap(active)}><Network size={15}/>{onOpenMap?'Open this map':'Show in Neural Map'}<ArrowUpRight size={14}/></button>}{!onOpenMap&&['entity','event','location','place'].includes(active.kind)&&<PredictButton subjectId={active.id} subjectLabel={active.displayLabel}/>}{!onOpenMap&&<UniversalHandoffMenu records={[active]} origin="files" label="Handoff"/>}{!onOpenMap&&String(active.canonicalKey||'').startsWith('source-record:')&&(trashing==='open'?<TrashConfirm key={active.id} records={[active]} label={()=>'Yes, move to Trash'} onConfirm={()=>toTrash([active])} onCancel={()=>setTrashing(null)}/>:<button type="button" disabled={trash.busy} onClick={()=>setTrashing('open')}><Trash2 size={15}/>Move to Trash</button>)}</header><Suspense fallback={<LoadingSkeleton label="Opening record" shape="block" height={220} />}><CanonicalRecordDetails buildingTools={!onOpenMap&&!ticket} hostRefresh sourceExportHost="files" delivery={received?ticket:undefined} key={received&&ticket?ticket.nonce:active.id} id={active.id} refreshKey={paging.epoch} onNavigate={setSelected} onRefused={refuse} focus={recordFocus.id===active.id?recordFocus.focus:undefined}/></Suspense></>:!busy&&<div className="unified-library-empty"><p>Select a record to read its evidence and connections.</p></div>}</aside>
    </div>}
    </>}
  </main>;
}
