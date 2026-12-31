import {RelatedReporting, isEntityRecord, articleAddress} from './RelatedReporting';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import './canonicalRecordDetails.css';
import SourceDownloads from './SourceDownloads';
import type {SourceExportHost} from '../../runtime/sourceExport';
import {requireEditorObject,verifyEditorDelivery} from '../../runtime/editorDelivery';
import type {RecordDossier} from '../../../../shared/recordTypeContract';
import type {EditorDelivery} from '../../../../shared/entityEditing';
import React,{Suspense,useEffect,useState,useRef} from 'react';
import { lazy } from '../../../../platform/lazyView';
import {isNodeConstruct} from '../../../../shared/nodeConstructLocator';
import {forgetKeptRecords,keep,readKept,refusedRead,requestError} from '../../../../platform/keptState';
import {brokenPhoto,drawnPhoto,noteBrokenPhoto,notePhoto,photoHints,wholePhotoDrawn} from '../../../../components/media/photoHints';
import {ANALYTICS_OUTPUT_SOURCE_PREFIX,isCalculationReceipt} from '../../../../shared/analyticsOutputLocator';
import {notifyWorldMemoryRevoked} from '../../runtime/worldMemoryInvalidation';
const BuildingFile=lazy(()=>import('../../../unified-files/ui/BuildingFile'));
const NodeConstructDetails=lazy(()=>import('./NodeConstructDetails'));
// Market context draws only for Stock Desk records, so other records never load its code.
const MarketRecordContext=lazy(()=>import('../MarketRecordContext'));
const CalculationReceiptDetails=lazy(()=>import('./CalculationReceiptDetails'));
const StrategyExperimentDetails=lazy(()=>import('./StrategyExperimentDetails'));
/** A saved Strategy Lab run is a calculation receipt of its own format (18 Dec 2026), drawn by its own view. */
// Keep the reserved toolbar row through the module load as well as the access check.
const EditorAccess=React.lazy(()=>import('../add-entity/EditorAccess'));
const STRATEGY_RUN_SOURCE='wm_app_data_strategy-experiments_';
const GeoLayerSnapshotDetails=lazy(()=>import('./GeoLayerSnapshotDetails'));
// An Intel Search analysis that kept its visuals draws its whole answer (17 Dec 2026); loaded only for such a record.
const RetainedAnswerView=lazy(()=>import('./RetainedAnswerView'));
// Read on demand, so they load after the record and stay out of the inspector's first chunk.
const SimilarRecords=lazy(()=>import('./SimilarRecords'));
const RecordChain=lazy(()=>import('./EventChainDetails'));
// The record's facts, journey, history and attention items: one lazily loaded module that reads them once.
const loadDossier=()=>import('./RecordDossier');
const DossierPart=lazy(loadDossier);
/** When they take longer, the record shows down to their place, and what stands below them comes with them: nothing that was
 * drawn moves. After this time it comes without them. */
const FACTS_MS=4000;
const sourceShown=(data:MemoryRecord,sourceId:string)=>data.selectedSourceRecord||data.sources.find(row=>row.source.id===data.selectedSource)?.source||(!sourceId&&!data.selectedSource?data.sources[0]?.source:undefined);
/** The article's own feed photo kept in Memory (newsPhotos.ts) shows first; the publisher's copy is the fallback. The record
 * of a publisher shows no photo: it was the photo of one of its articles, under the publisher's name. */
function recordPhotos(data:MemoryRecord,sourceId:string){
 if(data.object.kind==='source'||(isEntityRecord(data)&&(!sourceId||sourceId!==data.selectedSource)))return {image:'',sources:[]};
 const source=sourceShown(data,sourceId),object=data.object,publication=data.selectedPublication;
 const media=source?.metadata?.imageUrl||publication?.metadata.imageUrl||(source&&object.kind==='evidence'?object.metadata.imageUrl:undefined);
 const named=researchOutputUrl(typeof media==='string'?media.replace(/&(?:amp|#0*38|#x0*26);/gi,'&'):media)||'',image=isOtherFile(named)?'':named;
 const keptRevision=[source?.metadata.canonicalRevisionId,publication?.metadata.canonicalRevisionId,object.kind==='evidence'?object.metadata.canonicalRevisionId:undefined].find((value):value is string=>typeof value==='string'&&/^[A-Za-z0-9_:.-]{1,200}$/.test(value));
 return {image,sources:[keptRevision?'/api/news/canonical/revisions/'+encodeURIComponent(keptRevision)+'/photo':'',image?'/api/connectors/research/image?url='+encodeURIComponent(image):''].filter(Boolean)};
}
const within=(work:Promise<unknown>,ms:number)=>Promise.race([work.catch(()=>undefined),new Promise(resolve=>setTimeout(resolve,ms))]);
// Loaded on use: it keeps the Unified Files first view inside its route budget (4 Dec 2026).
const FollowControl=lazy(()=>import('../attention/FollowControl'));
import {useAppStore} from '../../../../store/useAppStore';
import {groupHierarchyLinks} from '../../../../shared/memoryHierarchy';
import {graphValidity} from '../../../../shared/graphValidity';
import type {MemoryRecord} from '../../../../platform/memory/server/recordDetail';
import {researchOutputUrl} from '../../../../shared/researchOutputUrl';
import {isOtherFile} from '../../../../shared/newsStoryImage';
import {savedContentText} from './savedContentText';
import {readableRecordText} from '../../../../shared/recordText';
import {appMemoryRecordType} from '../../../../shared/memoryRecordContracts';

function SavedContentSpan({text,index,structured}:{text:string;index:number;structured:boolean}){
 const readableText=savedContentText(text,structured);
 return <article><small>Saved content · {index+1}</small>{readableText!==null&&<p>{readableText}</p>}<details><summary>{readableText===null?'Read the saved text':'Source structure and receipt'}</summary><pre>{text}</pre></details></article>;
}

function SourceFileMedia({source}:{source:NonNullable<MemoryRecord['sourceFile']>}){
 const url='/api/workspace/originals/'+encodeURIComponent(source.id)+'/content';
 if(source.mimeType.startsWith('image/'))return <img src={url} alt={source.name} loading="lazy" decoding="async"/>;
 if(source.mimeType.startsWith('audio/'))return <audio controls preload="none" src={url}/>;
 if(source.mimeType.startsWith('video/'))return <video controls preload="none" src={url} aria-label={source.name}/>;
 return null;
}

function PrivateResearchInputs({recordId,navigate}:{recordId:string;navigate(id:string):void}){
 const [state,setState]=useState<{originals?:Array<{objectId:string;title:string}>;error?:string}>({});
 useEffect(()=>{
  const owner=new AbortController();
  void fetch('/api/world-memory/records/'+encodeURIComponent(recordId)+'/private-originals',{
   signal:owner.signal,credentials:'same-origin',cache:'no-store',redirect:'error',
  }).then(async response=>{
   const value=await response.json();
   if(!response.ok)throw Error(value.error||'Private research originals could not be verified.');
   if(!owner.signal.aborted)setState({originals:value.originals});
  }).catch(reason=>{
   if(!owner.signal.aborted)setState({error:reason instanceof Error?reason.message:'Private research originals could not be verified.'});
  });
  return()=>owner.abort();
 },[recordId]);
 if(state.error)return <p role="alert">{state.error}</p>;
 if(!state.originals)return <p role="status">Checking saved private originals…</p>;
 if(!state.originals.length)return <p>No attachment or plugin original is available from this turn.</p>;
 return <ul>{state.originals.map(original=><li key={original.objectId}><button type="button" onClick={()=>navigate(original.objectId)}>{original.title}</button></li>)}</ul>;
}

const readable=(value:string)=>typeof value!=='string'||!value?'Unrecorded':({raw_observation:'Source observation',model_inference:'Model inference',legacy_candidate:'Unclassified',evidence:'Publication evidence',derived_classification:'Topic classification',application_snapshot:'Saved work'}[value]||value.replace(/_/g,' ').replace(/^./,letter=>letter.toUpperCase()));
/** One exact-ID detail reader for Library and expanded map nodes. */
const RECEIPT_SURFACE:Record<string,string>={rss:'RSS feed','google-news':'Google News','yahoo-finance':'Yahoo Finance',espn:'ESPN','web-discovery':'Web discovery',custom:'Custom source'};
/** One article record keeps every receipt (F-095, F-099): name each by its version,
 * the surface that admitted it and when, and mark the version the record presents. */
function newsReceipt(metadata:Record<string,unknown>,headRevisionId:unknown,recordArticleId:unknown,title:string){
 const revision=Number(metadata.canonicalRevisionNumber);if(!Number.isFinite(revision)||!metadata.canonicalRevisionId)return null;
 const first=(Array.isArray(metadata.observations)?metadata.observations[0]:null) as {provider?:string;observedAt?:string;metadata?:{category?:string}}|null;
 const surface=first?.metadata?.category==='reader'?'Article Reader':RECEIPT_SURFACE[String(first?.provider||'')]||'Global Feed';
 const observed=first?.observedAt?new Date(first.observedAt).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
 // "Version N" names a revision of this record's own article. On a publisher, person or
 // topic the receipts belong to different articles: name each by its headline instead.
 const ownArticle=Boolean(recordArticleId)&&metadata.canonicalArticleId===recordArticleId;
 if(!ownArticle)return {heading:title,detail:['Version '+revision,surface,observed&&'received '+observed].filter(Boolean).join(' · ')};
 return {heading:'Version '+revision+(metadata.canonicalRevisionId===headRevisionId?' · shown':''),detail:[surface,observed&&'received '+observed].filter(Boolean).join(' · ')};
}

/** The reply is checked before it is drawn: an incomplete reply shows an error here instead of stopping the whole
 * view (3 Dec 2026: a reply without its record blanked Neural Map's library). */
function readMemoryRecord(value:unknown):MemoryRecord{
 const record=value as Partial<MemoryRecord>|null;
 const lists=['sources','relations','neighbours','chunks'] as const;
 if(!record||typeof record!=='object'||typeof record.object?.id!=='string'||typeof record.object.displayLabel!=='string'||lists.some(key=>!Array.isArray(record[key])))throw Error('The record reply was incomplete. Refresh to read it again.');
 return record as MemoryRecord;
}

/** `onRefused`: the server said that the record is gone or may not be read, so the host takes its name and words away too. */
export default function CanonicalRecordDetails({id,delivery,sourceExportHost,onNavigate,refreshKey=0,focus,onRefused,hostRefresh=false,editorControls=true,buildingTools=false}:{buildingTools?:boolean;id:string;delivery?:EditorDelivery;sourceExportHost?:SourceExportHost;hostRefresh?:boolean;editorControls?:boolean;onNavigate?:(id:string)=>void;refreshKey?:number;focus?:string;onRefused?:(id:string,reason:string)=>void}){
 const refused=useRef(onRefused);refused.current=onRefused;
 const [data,setData]=useState<MemoryRecord|null>(()=>delivery?null:readKept<MemoryRecord>('record:'+id)||null),[failedImage,setFailedImage]=useState(''),[openedAt]=useState(Date.now),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [page,setPage]=useState({sourceOffset:0,relationOffset:0,chunkOffset:0,payloadOffset:0,sourceId:''});
 const [privateInputsOpen,setPrivateInputsOpen]=useState(false);
 // A kept photo smaller than this view needs shows at once; the view then asks once for the sharp copy (newsPhotos.ts).
 const [sharpPhoto,setSharpPhoto]=useState('');
 // The picture's box is there before the picture; a picture of a very different shape is shown whole inside it.
 const [wholePhoto,setWholePhoto]=useState(''),[photoThere,setPhotoThere]=useState('');
 const openWindow=useAppStore(state=>state.openWindow);
 // The record whose facts were read, or given up: only then is there something below their place.
 const [deliveredFacts,setDeliveredFacts]=useState<RecordDossier|null>(null);
 const [factsOf,setFactsOf]=useState(()=>!delivery&&readKept('dossier:'+id)?id:'');
 // Another record: its own content from the first frame (read a moment ago, or being read), never the last one's.
 const [shownId,setShownId]=useState(id);
 if(shownId!==id){setShownId(id);setFailedImage('');setPage({sourceOffset:0,relationOffset:0,chunkOffset:0,payloadOffset:0,sourceId:''});setPrivateInputsOpen(false);setError('');setData(delivery?null:readKept<MemoryRecord>('record:'+id)||null);setDeliveredFacts(null);setFactsOf(!delivery&&readKept('dossier:'+id)?id:'');}
 useEffect(()=>{
  const owner=new AbortController();setBusy(true);setError('');
  const facts=delivery
    ? loadDossier().then(module=>module.readDeliveredDossier(id,owner.signal)).catch(()=>null)
    : Promise.all([loadDossier().then(module=>module.readDossierAhead(id,refreshKey,owner.signal)),DossierPart.preload(),FollowControl.preload()]).then(()=>null);

  if(!delivery)void within(facts,FACTS_MS).then(()=>{if(!owner.signal.aborted)setFactsOf(id);});
  void fetch('/api/world-memory/records/'+encodeURIComponent(id)+'?'+new URLSearchParams(Object.entries(page).map(([key,value])=>[key,String(value)])),{signal:owner.signal,credentials:'same-origin',cache:'no-store',redirect:'error'})
   .then(async response=>{const value=await response.json();if(!response.ok)throw requestError(value.error||'Record unavailable.',response.status);return readMemoryRecord(value);})
   .then(async value=>{
    if(delivery){
      try{
        requireEditorObject(delivery,value.object.id,value.object.revision);
        const dossier=await facts;
        await verifyEditorDelivery(delivery,owner.signal);
        if(owner.signal.aborted)return;
        setDeliveredFacts(dossier);setFactsOf(id);
      }catch{
        throw requestError('This record changed or access expired. Open the current record from the editor.',403);
      }

    }
    if(owner.signal.aborted)return;
    setData(value);if(!delivery&&Object.values(page).every(part=>!part))keep('record:'+id,value);})
   .catch(reason=>{if(!owner.signal.aborted){
    // Gone, withdrawn or not permitted: nothing of it stays, here or for the next opening. A read that only failed keeps
    // what is on the screen, beside the reason.
    if(refusedRead(reason)){forgetKeptRecords();setData(null);refused.current?.(id,reason.message);}
    setError(reason.message);}})
   .finally(()=>{if(!owner.signal.aborted)setBusy(false);});
  return()=>owner.abort();
 },[id,page,refreshKey,delivery]);
 useEffect(()=>{
  if(hostRefresh)return;
  const refresh=()=>setPage(current=>({...current}));
  window.addEventListener('world-memory:invalidated',refresh);
  return()=>window.removeEventListener('world-memory:invalidated',refresh);
 },[hostRefresh]);
 // Reader code loads while a record is shown (GlobalModals), so Read article opens at once.
 useEffect(()=>{if(!data)return;const t=setTimeout(()=>dispatchEvent(new Event('ge:warm-reader')),1200);return()=>clearTimeout(t);},[!!data]);
 if(!data)return error?<p role="alert">{error}</p>:<><p role="status" className="ge-late">Reading record…</p><LoadingSkeleton label="Reading record" shape="lines" decorative /></>;
 const selectedSource=sourceShown(data,page.sourceId);
 const savedBody=data.sourceFile?.role==='record-body'?data.sourceFile:null;
 const sourceMetadata=selectedSource?.metadata||{};
 const historical=data.object.subtype==='market_workspace_snapshot' && !!selectedSource &&
   selectedSource.id!==(data.object.metadata.marketHeadSourceId || data.object.metadata.descriptionSourceId);
 const object=historical?{...data.object,displayLabel:String(sourceMetadata.marketTitle||selectedSource.title),
   description:String(sourceMetadata.marketSummary||'Earlier observation. Read the saved source for this edition.')} : data.object;
 // A saved World Map view opens again in World Map (18 Dec 2026): its own record is read there; an older record carries
 // the view in its source. World Map checks either before the map changes.
 const viewSource=object.metadata.originSourceId,viewNamespace=object.metadata.payloadNamespace;
 // A note or goal saved from Notepad opens again in Notepad, which reads its record (18 Dec 2026).
 const notepadNote=typeof viewSource==='string'&&viewSource.startsWith('wm_app_data_notepad-notes_')&&typeof viewNamespace==='string'&&viewNamespace?{recordId:object.id,sourceId:viewSource,namespace:viewNamespace,title:object.displayLabel}:null;
 const echoMemo=object.subtype==='memo'&&typeof viewSource==='string'&&viewSource.startsWith('wm_app_data_files_')&&typeof viewNamespace==='string'?{recordId:object.id,sourceId:viewSource,namespace:viewNamespace}:null;
 // A Neural Map tab opens again in Neural Map, which reads its record and selects the tab (18 Dec 2026).
 const neuralTab=typeof viewSource==='string'&&viewSource.startsWith('wm_app_data_neural-map-tabs_')&&typeof viewNamespace==='string'&&viewNamespace?{recordId:object.id,sourceId:viewSource,namespace:viewNamespace}:null;
 const worldView=typeof viewSource==='string'&&viewSource.startsWith('wm_app_data_world-map-views_')&&typeof viewNamespace==='string'&&viewNamespace?{record:{recordId:object.id,sourceId:viewSource,namespace:viewNamespace,title:object.displayLabel}}
  :selectedSource?.sourceApp==='world-map'&&sourceMetadata.worldScene&&typeof sourceMetadata.worldScene==='object'?sourceMetadata.worldScene:null;
 const captureReceipt=sourceMetadata.referencedCapture;
 const completeCapture=!!data.sourceFile&&sourceMetadata.originalId===data.sourceFile.id&&typeof captureReceipt==='object'&&captureReceipt!==null&&(captureReceipt as Record<string,unknown>).format==='gods-eye.capture-original/v1';
 const publication=data.selectedPublication;
 const related=isEntityRecord(data);
 const explicit=!!page.sourceId&&selectedSource?.id===page.sourceId&&data.selectedSource===page.sourceId;
 const publicationTitle=(related?selectedSource?.title:undefined)||publication?.displayLabel||selectedSource?.title||object.displayLabel;
 const {image,sources:photoSources}=recordPhotos(data,page.sourceId);
 const photo=photoSources.find(src=>drawnPhoto(src)&&!failedImage.split('\n').includes(src))||photoSources.find(src=>!failedImage.split('\n').includes(src)&&!brokenPhoto(src,openedAt))||'';
 const name=(value:string)=>data.neighbours.find(row=>row.id===value)?.displayLabel||value;
 const publicationUrl=selectedSource?articleAddress(selectedSource)||researchOutputUrl(publication?.metadata.sourceUrl||(object.kind==='evidence'?object.metadata.sourceUrl:undefined))||'':'';
 const readerSource={id:publication?.id||(object.kind==='evidence'?object.id:selectedSource?.id),title:publicationTitle,link:publicationUrl,source:String(sourceMetadata.publisherDisplayName||sourceMetadata.publisher||publication?.metadata.publisher||(object.kind==='evidence'?object.metadata.publisher:'')||''),pubDate:String(sourceMetadata.publishedAt||publication?.metadata.publishedAt||''),image};
 const analysisVersion=data.analysis?.memoryRetention?.analysisVersionId||data.analysis?.memoryRetention?.objectId;
 const selectedPayload=selectedSource?.metadata.payload as Record<string,unknown>|undefined;
 const marketMetadata=object.subtype==='market_workspace_snapshot'&&selectedPayload?{...object.metadata,
   symbols:sourceMetadata.symbols, view:sourceMetadata.view,payloadNamespace:sourceMetadata.payloadNamespace,
   marketHeadSourceId:selectedSource?.id,marketHeadRevision:selectedSource?.contentHash,
   marketSnapshot:selectedPayload,marketView:selectedPayload.marketView,marketPacketId:selectedPayload.marketPacketId}:object.metadata;
 const saved=appMemoryRecordType(object.subtype)!==null||object.subtype==='market_workspace_snapshot';
 const navigate=(target:string)=>onNavigate?onNavigate(target):openWindow('files','Unified Files',{objectId:target});
 // The record's saved source material; behind a disclosure when a readable map-layer view is shown above it.
 /** Parent and child links are shown once, under Hierarchy (F-280). */
 const hierarchyLinks=new Set([...(data.hierarchy?.parents?.links||[]),...(data.hierarchy?.children?.links||[])].map(link=>link.relationId));
 const connections=data.relations.filter(relation=>!hierarchyLinks.has(relation.id));
 const sourceFigure=photo?<figure><div className="canonical-record-photo"><img {...photoHints(photo,'eager')} style={photoThere===photo||drawnPhoto(photo)?undefined:{visibility:'hidden'}} data-whole={wholePhoto===photo||wholePhotoDrawn(photo)||undefined} src={sharpPhoto===photo?photo+'?sharp=1':photo} alt={'Source image: '+publicationTitle} onLoad={event=>{const {naturalWidth:wide,naturalHeight:tall}=event.currentTarget,whole=tall>0&&(wide/tall<1.25||wide/tall>2.3);notePhoto(photo,whole);setPhotoThere(photo);if(whole)setWholePhoto(photo);if(photo.startsWith('/api/news/')&&photoThere!==photo&&sharpPhoto!==photo&&event.currentTarget.naturalWidth<600)setSharpPhoto(photo);}} onError={()=>{if(sharpPhoto===photo){setSharpPhoto('');return;}noteBrokenPhoto(photo);setFailedImage(previous=>previous+'\n'+photo);}}/></div><figcaption>Source image · {publicationTitle}</figcaption></figure>
   :null;
 const readerActions=<>
  {publicationUrl&&<button type="button" disabled={busy||!!error} onClick={()=>openWindow('reader','Article Reader',{...readerSource,retainedReaderRecord:{recordId:object.id,...(selectedSource?{sourceId:selectedSource.id,sourceHash:selectedSource.contentHash}:{}),recordRevision:object.revision},readerAccess:'retained-display/v1'},{width:1000,height:750})}>Read article</button>}
  {publicationUrl&&data.readerBody?.text&&analysisVersion&&selectedSource&&<button type="button" disabled={busy||!!error} onClick={()=>openWindow('reader','Article Reader',{...readerSource,savedReaderRecord:{id:object.id,sourceId:selectedSource.id,analysisVersion}},{width:1000,height:750})}>Read saved analysis</button>}
 </>;
 const sourceSection=<section><h4>{saved?'Saved source material':'Sources'}</h4>
   {data.sources.map(({source,role})=>{const receipt=newsReceipt(source.metadata,object.metadata.canonicalRevisionId,object.metadata.canonicalArticleId,source.title);return <button type="button" key={source.id} aria-pressed={data.selectedSource===source.id} disabled={busy} onClick={()=>setPage(current=>({...current,sourceId:source.id,chunkOffset:0,payloadOffset:0}))}><strong>{receipt?receipt.heading:source.title}</strong><small>{receipt?receipt.detail+' · ':readable(role)+' · '}{source.chunkCount} {source.chunkCount===1?'passage':'passages'}</small></button>;})}
   {(page.sourceOffset>0||data.sourceHasMore)&&<div className="canonical-record-pages"><button type="button" disabled={busy||!page.sourceOffset} onClick={()=>setPage(current=>({...current,sourceOffset:Math.max(0,current.sourceOffset-10),sourceId:'',chunkOffset:0}))}>Previous sources</button><button type="button" disabled={busy||!data.sourceHasMore} onClick={()=>setPage(current=>({...current,sourceOffset:current.sourceOffset+10,sourceId:'',chunkOffset:0}))}>More sources</button></div>}
   {data.sharedTable&&<p className="canonical-record-shared-table">This source is a published table that lists every {readable(object.subtype||object.kind)}. Its rows are not this record’s own text: the values for {object.displayLabel} are under Connections.</p>}
   {data.chunks.map(chunk=>saved?<SavedContentSpan key={chunk.id} text={chunk.text||chunk.preview||'Text unavailable.'} index={chunk.chunkIndex} structured={typeof marketMetadata.payloadNamespace==='string'}/>:<article key={chunk.id}><small>{(chunk.title||'Source text').replace(/\s*·\s*\d+$/,'')} · {chunk.chunkIndex+1}</small><p>{chunk.text||chunk.preview||'Text unavailable.'}</p><details><summary>Source locator</summary><pre>{JSON.stringify(chunk,null,2)}</pre></details></article>)}
   {!!data.selectedSource&&(page.chunkOffset>0||data.chunkHasMore)&&<div className="canonical-record-pages"><button type="button" disabled={busy||!page.chunkOffset} onClick={()=>setPage(current=>({...current,chunkOffset:Math.max(0,current.chunkOffset-10)}))}>Previous passages</button><button type="button" disabled={busy||!data.chunkHasMore} onClick={()=>setPage(current=>({...current,chunkOffset:current.chunkOffset+10}))}>More passages</button></div>}
  </section>;
 // Analytics and strategy runs have a view of their own; a receipt of World Map, a valuation or a price history is read as any record.
 const receiptView=isCalculationReceipt(object)&&(!selectedSource||[ANALYTICS_OUTPUT_SOURCE_PREFIX,STRATEGY_RUN_SOURCE].some(prefix=>selectedSource.id.startsWith(prefix)));
 return <div className="canonical-record-details" aria-busy={busy}>
  {editorControls&&!historical&&<Suspense fallback={<div aria-hidden="true" style={{minHeight:36}}/>}><EditorAccess key={object.id} id={object.id} from={hostRefresh?'unified-files':'library'}/></Suspense>}

  {!related&&sourceFigure}
  {!isNodeConstruct(object)&&!receiptView&&!data.geoSnapshot&&object.description&&<p className="canonical-record-description">{readableRecordText(object.description)}</p>}
  {!isNodeConstruct(object)&&!receiptView&&!data.geoSnapshot&&(object.description||"").length>420&&<details><summary>Read full description</summary><p>{readableRecordText(object.description)}</p></details>}
  {object.subtype==='research_analysis'&&object.metadata.answerBody==='research-answer'&&<Suspense fallback={null}><RetainedAnswerView objectId={object.id} title={object.displayLabel||'Intel Search analysis'}/></Suspense>}
  {/* A consolidated publication record is publication evidence (F-060), whatever class its pre-F-060 projection stored. */}
  <small>{readable(object.epistemicClass==='legacy_candidate'&&String(object.metadata.upstreamId||'').startsWith('canonical-news-article:')?'evidence':object.epistemicClass)} · {readable(object.reviewStatus)} · Updated {new Date(object.updatedAt).toLocaleDateString()}</small>
  {/* The retained Reader input is the fallback text, so an unreachable publisher still shows what was analyzed (F-097). */}
  {related?<RelatedReporting data={data} source={publicationUrl?selectedSource:undefined}
    chosen={explicit} disabled={busy} choose={sourceId=>setPage(current=>({...current,sourceId,chunkOffset:0,payloadOffset:0}))}>
    {readerActions}
    {sourceFigure}
  </RelatedReporting>:readerActions}
  {/* A saved Tactical Tools finding opens again in its tool as it was saved, with its visuals (18 Dec 2026). */}
  {object.subtype==='investigation_finding'&&typeof object.metadata.result==='string'&&typeof object.metadata.originSourceId==='string'&&<p className="canonical-record-tool-open"><button type="button" className="ge-btn ge-btn-small" onClick={()=>openWindow('tools','Tactical Tools',{finding:{recordId:object.id,sourceId:object.metadata.originSourceId,namespace:object.metadata.result,tool:object.metadata.tool,subject:object.metadata.subject}},{width:1240,height:820})}>Open in Tactical Tools</button>{typeof object.metadata.visualsOmitted==='string'&&<small> {object.metadata.visualsOmitted}</small>}</p>}
  {echoMemo&&<p className="canonical-record-tool-open"><button type="button" className="ge-btn ge-btn-small" onClick={()=>openWindow('echo','Echo Memos',{memoryMemo:echoMemo},{width:980,height:680})}>Open in Echo Memos</button></p>}
  {notepadNote&&<p className="canonical-record-tool-open"><button type="button" className="ge-btn ge-btn-small" onClick={()=>openWindow('notepad','Notepad',{memoryNote:notepadNote},{width:1100,height:760})}>Open in Notepad</button></p>}
  {neuralTab&&<p className="canonical-record-tool-open"><button type="button" className="ge-btn ge-btn-small" onClick={()=>openWindow('neural-map','Neural Map',{memoryTab:neuralTab},{width:1400,height:850})}>Open in Neural Map</button></p>}
  {worldView&&<p className="canonical-record-tool-open"><button type="button" className="ge-btn ge-btn-small" onClick={()=>openWindow('world-map','World Map',{scene:worldView},{width:1400,height:850})}>Open in World Map</button></p>}
  <Suspense fallback={null}><FollowControl objectId={object.id} label={object.displayLabel} onNavigate={navigate} autoFocus={focus==='following'}/></Suspense>
  <Suspense fallback={null}><DossierPart delivered={delivery?deliveredFacts:undefined} part="top" id={object.id} refreshKey={refreshKey} onNavigate={navigate} focus={focus}/></Suspense>
  {factsOf!==id?<LoadingSkeleton label="Reading the facts of this record" shape="lines"/>:<>
  {buildingTools&&!delivery&&!busy&&!error&&object.id===id&&data.sourceFile&&/\.(?:geojson|json)$/i.test(data.sourceFile.name)&&
    selectedSource?.id==='wm_original:'+data.sourceFile.id&&object.subtype==='saved_file'&&
    <Suspense fallback={null}><BuildingFile id={object.id} revision={object.revision} source={selectedSource} file={data.sourceFile}/></Suspense>}
  {savedBody&&!savedBody.trashedAt&&<section><h4>Saved document</h4>
    <p>Open the saved document in its editor. Its stored data is part of the document and cannot be downloaded separately.</p>
  </section>}
  {data.sourceFile&&(!savedBody||data.sourceFile.trashedAt)&&<section><h4>Source file</h4>
    {!data.sourceFile.trashedAt&&<><SourceFileMedia source={data.sourceFile}/>{data.sourceFile.role==='map-picture'?<p>This map picture stays with its saved situation. Open it here or in its report.</p>:data.sourceFile.mimeType.startsWith('image/')&&<p><button type="button" className="ge-btn ge-btn-small" onClick={()=>openWindow('lens','Lens',{originalId:data.sourceFile!.id,title:data.sourceFile!.name,recordId:object.id},{width:1240,height:820})}>Look up in Lens</button></p>}<p>{data.sourceFile.name} · {(data.sourceFile.bytes/1024).toLocaleString(undefined,{maximumFractionDigits:1})} KB</p>{completeCapture&&<p>The complete source is attached. The text shown here is an excerpt.</p>}{data.sourceFile.buildingView?<p>View this footprint file in Files. Its import permission excludes downloads and AI processing.</p>:<a href={'/api/workspace/originals/'+encodeURIComponent(data.sourceFile.id)+'/content?download=1'} download>{completeCapture?'Download complete source':'Download source file'}</a>}</>}
    <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={async()=>{try{setBusy(true);const response=await fetch('/api/workspace/originals/'+encodeURIComponent(data.sourceFile!.id)+(data.sourceFile!.trashedAt?'/restore':'/trash'),{method:'POST',credentials:'same-origin',...(data.sourceFile!.trashedAt?{headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedTrashAt:data.sourceFile!.trashedAt})}:{})});if(!response.ok)throw Error('Source file action failed.');
   // The record that is this file leaves the library with it; one that only attaches the file stays open.
   const {records}=await response.json().catch(()=>({records:0})) as {records?:number};
   if(records){forgetKeptRecords();notifyWorldMemoryRevoked();onNavigate?.('');}else setPage(current=>({...current}));}catch(reason){setError(reason instanceof Error?reason.message:'Source file action failed.');setBusy(false);}}}>{data.sourceFile.trashedAt?'Restore source file':'Move source file to Trash'}</button>{data.sourceFile.trashedAt&&<small>Source file is in Trash. Retained research remains available.</small>}</section>}
  {object.metadata.originalId&&!data.sourceFile&&<p role="status">The attached source file is unavailable. Retained research is still shown below.</p>}
  {error&&<p role="alert">{error}</p>}
  {isNodeConstruct(object)&&selectedSource&&typeof object.metadata.payloadNamespace==='string'&&<Suspense fallback={<LoadingSkeleton label="Reading saved construct" shape="block" />}><NodeConstructDetails key={selectedSource.id+String(refreshKey)} recordId={object.id} sourceId={selectedSource.id} namespace={object.metadata.payloadNamespace}/></Suspense>}
  {receiptView&&selectedSource&&typeof object.metadata.payloadNamespace==='string'&&(selectedSource.id.startsWith(STRATEGY_RUN_SOURCE)?<Suspense fallback={<LoadingSkeleton label="Reading the saved run" shape="lines" />}><StrategyExperimentDetails key={selectedSource.id+String(refreshKey)} recordId={object.id} sourceId={selectedSource.id} namespace={object.metadata.payloadNamespace} summary={object.description||''}/></Suspense>:<Suspense fallback={<LoadingSkeleton label="Reading calculation receipt" shape="lines" />}><CalculationReceiptDetails key={selectedSource.id+String(refreshKey)} recordId={object.id} sourceId={selectedSource.id} namespace={object.metadata.payloadNamespace}/></Suspense>)}
  {historical&&<small>Earlier observation · Connections show the full record history.</small>}
  {marketMetadata.sourceApp==='stock-desk'&&<Suspense fallback={null}><MarketRecordContext key={data.selectedSource||object.id} metadata={{...marketMetadata,canonicalObjectId:object.id}}/></Suspense>}
  {data.geoSnapshot&&<Suspense fallback={<LoadingSkeleton label="Reading map layer records" count={3} height={36} />}><GeoLayerSnapshotDetails view={data.geoSnapshot} onNavigate={navigate}/></Suspense>}
  {data.reportedPlace?.place?.placePath && <section>
    <h4>Reported place</h4>
    <p>{data.reportedPlace.place.placePath.map(step=>step.label).join(' › ')}</p>
    <small>{data.reportedPlace.status==='needs-review'?'Approximate area · needs review':'Representative place'} · The article mentions this location. The event location is unconfirmed.</small>
    <details><summary>Place evidence</summary>
      {data.reportedPlace.place.spans.map((span,index)=><p key={index}>“{span.text}” · {span.field} · {span.start}–{span.end}</p>)}
      <p>{data.reportedPlace.place.evidence.join(' · ')}</p>
      <small>GeoNames · {data.reportedPlace.resolverVersion}</small>
    </details>
  </section>}
  {data.analysis&&<section><h4>{data.analysis.analysisDepth==='extraction'?'Article extraction':'Article analysis'}</h4><p>{data.analysis.knowledge.synopsis}</p><small>{data.analysis.knowledge.provenance.modelRoute} · {data.analysis.execution?.effort} · Model output grounded in this article</small><details><summary>Analysis and supporting passages</summary><pre>{JSON.stringify(data.analysis,null,2)}</pre></details></section>}
  {!!data.sources.length&&(data.geoSnapshot?<details className="geo-snapshot-source"><summary>Provider data and source text</summary>{sourceSection}</details>:sourceSection)}
  {!busy&&!error&&!delivery&&id===object.id&&object.metadata.privateTurn!==true&&
    <SourceDownloads record={data} host={sourceExportHost}/>}
  {object.metadata.privateTurn!==true&&!!data.payloads?.length&&<section><h4>Retained versions</h4>
   <small>Only the current approved source can be downloaded.</small>
   {(data.payloads.length>1||data.payloadHasMore||page.payloadOffset>0)&&<details><summary>Source data versions</summary>{data.payloads.map(row=><p key={row.namespace}>{new Date(row.createdAt).toLocaleString()} · {(row.byteSize/1024).toLocaleString(undefined,{maximumFractionDigits:1})} KB</p>)}<div className="canonical-record-pages"><button type="button" disabled={busy||!page.payloadOffset} onClick={()=>setPage(current=>({...current,payloadOffset:Math.max(0,current.payloadOffset-20)}))}>Newer versions</button><button type="button" disabled={busy||!data.payloadHasMore} onClick={()=>setPage(current=>({...current,payloadOffset:current.payloadOffset+20}))}>Earlier versions</button></div></details>}
  </section>}
  {data.readerSource&&<details><summary>Saved publisher text</summary><p>{data.readerSource.text}</p>{data.readerSource.publisherCanonicalUrl&&<p>The address that the publisher gives: <span style={{overflowWrap:'anywhere'}}>{data.readerSource.publisherCanonicalUrl}</span></p>}<small>Retained Reader extraction · {data.readerSource.extractionMethod}. Publisher access can limit what Reader recovers.</small></details>}
  {data.readerBody&&<details><summary>Publisher text used for this analysis</summary><p>{data.readerBody.text}</p><small>Exact retained input for this revision; it may cover part of the publisher article.</small></details>}
  {object.metadata.privateOriginal===true&&<details>
   <summary>Inspect private original</summary>
   <p>The exact file is retained under this record’s private access rules.</p>
   <iframe loading="lazy" sandbox="" title="Private original" src={'/api/world-memory/records/'+encodeURIComponent(object.id)+'/private-original'} />
  </details>}
  {object.subtype==='research_analysis'&&object.metadata.privateTurn===true&&<details onToggle={event=>setPrivateInputsOpen(event.currentTarget.open)}>
   <summary>Private originals used in this turn</summary>
   {privateInputsOpen&&<PrivateResearchInputs key={object.id} recordId={object.id} navigate={navigate}/>}
  </details>}
  {(object.kind==='event'||object.canonicalKey?.includes('analysis-chains_'))&&<Suspense fallback={null}><RecordChain key={String(refreshKey)} record={object} onNavigate={navigate}/></Suspense>}
  <RecordHierarchy id={object.id} hierarchy={data.hierarchy} navigate={navigate}/>
  {(connections.length>0||data.relationHasMore||page.relationOffset>0)&&<section><h4>Connections</h4>{connections.map(relation=>{
   const peer=relation.sourceObjectId===object.id?relation.targetObjectId:relation.sourceObjectId;
   const direction=relation.direction==='symmetric'?'Both ways':relation.direction==='directed'?(relation.sourceObjectId===object.id?'Outgoing':'Incoming'):'Direction unrecorded';
   const from=typeof relation.metadata?.validFrom==='string'?relation.metadata.validFrom:'',until=typeof relation.metadata?.validTo==='string'?relation.metadata.validTo:'';
   return <article key={relation.id}><button type="button" className="canonical-related-record" onClick={()=>navigate(peer)}><strong>{name(peer)}</strong><small>{readable(relation.label||relation.relationType)} · {direction} · {readable(relation.status)} · {relation.evidence.length} supporting {relation.evidence.length===1?'passage':'passages'}</small>{(from||until)&&<small>{graphValidity({validFrom:from,validTo:until})}</small>}{relation.basis&&<small className="canonical-related-reason" data-deterministic={relation.basis.deterministic}>Why linked: {relation.basis.text}</small>}</button>{relation.description&&<p>{relation.description}</p>}{relation.evidence.map((evidence,index)=><blockquote key={index}>{String(evidence.text||evidence.quote||'Evidence locator')}<details><summary>Evidence details</summary><pre>{JSON.stringify(evidence,null,2)}</pre></details></blockquote>)}</article>;
  })}
   {(page.relationOffset>0||data.relationHasMore)&&<div className="canonical-record-pages"><button type="button" disabled={busy||!page.relationOffset} onClick={()=>setPage(current=>({...current,relationOffset:Math.max(0,current.relationOffset-30)}))}>Previous relationships</button><button type="button" disabled={busy||!data.relationHasMore} onClick={()=>setPage(current=>({...current,relationOffset:current.relationOffset+30}))}>More relationships</button></div>}
  </section>}
  <Suspense fallback={null}><DossierPart delivered={delivery?deliveredFacts:undefined} part="bottom" id={object.id} refreshKey={refreshKey} onNavigate={navigate}/></Suspense>
  <Suspense fallback={null}><SimilarRecords id={object.id} onNavigate={navigate}/></Suspense>
  <details><summary>Record metadata and receipt</summary><dl><dt>Type</dt><dd>{readable(object.kind)} · {readable(object.subtype||object.kind)}</dd><dt>Access</dt><dd>{readable(object.sensitivity)}</dd></dl>{!!object.aliases.length&&<p>Also known as: {object.aliases.join(' · ')}</p>}<pre>{JSON.stringify({object,graphRevision:data.graphRevision},null,2)}</pre><small>Complete recovery backups are available in Settings.</small></details>
  </>}
 </div>;
}

/** The record's current parents and children, one row per relation in the shared wording (Part of, Member of,
 * Contains, ...), so a sub-entity such as a state shows its country and a country its states in every host. */
function RecordHierarchy({id,hierarchy,navigate}:{id:string;hierarchy:MemoryRecord['hierarchy']|undefined;navigate:(id:string)=>void}){
 const parents=groupHierarchyLinks(hierarchy?.parents?.links||[],'parents'),children=groupHierarchyLinks(hierarchy?.children?.links||[],'children');
 const derived=hierarchy?.derivedConnections?.connections||[];
 // People who belong to this record (affiliation or government office), whose stories fall under it.
 const people=(hierarchy?.children?.links||[]).filter(link=>PEOPLE_SCHEMES.has(link.scheme));
 if(!parents.length&&!children.length&&!derived.length)return null;
 const rows=[...parents.map(group=>({group,side:'parents' as const})),...children.map(group=>({group,side:'children' as const}))];
 return <section className="canonical-record-hierarchy" aria-label="Hierarchy"><h4>Hierarchy</h4>
  {rows.map(({group,side})=><article key={side+':'+group.label}><small>{group.label}</small><div>{group.links.map(link=>{
   const id=side==='parents'?link.parentId:link.childId,label=side==='parents'?link.parentLabel:link.childLabel;
   const period=link.validFrom||link.validTo?graphValidity({validFrom:link.validFrom,validTo:link.validTo,validFromPrecision:link.validityPrecision?.from??undefined,validToPrecision:link.validityPrecision?.to??undefined}):'';
   return <button type="button" key={link.relationId} className="canonical-related-record" onClick={()=>navigate(id)}><strong>{label}</strong>{(link.scheme==='operator_branch'||link.disputed||period)&&<small>{[link.scheme==='operator_branch'?'Your branch':'',link.disputed?'Disputed':'',period].filter(Boolean).join(' · ')}</small>}</button>;
  })}</div></article>)}
  {derived.length>0&&<article className="canonical-derived-connections"><small>Connected through people</small><div>{derived.map(connection=>{
   return <div key={connection.objectId} className="canonical-derived-connection">
    <button type="button" className="canonical-related-record" onClick={()=>navigate(connection.objectId)}><strong>{connection.label}</strong><small>Derived</small></button>
    {/* The recorded person-to-person relations it rests on: each opens its person. */}
    <span>through {connection.via.map((via,index)=><span key={via.relationId}>{index>0&&', '}<button type="button" className="canonical-derived-person" onClick={()=>navigate(via.memberId)}>{via.memberLabel}</button>{' '}{via.relationLabel||via.relationType.replace(/_/g,' ')}{' '}<button type="button" className="canonical-derived-person" onClick={()=>navigate(via.peerId)}>{via.peerLabel}</button></span>)}{connection.viaCount>connection.via.length&&` and ${connection.viaCount-connection.via.length} more`}</span>
   </div>;
  })}</div></article>}
  {derived.length>0&&<small className="canonical-derived-note">Derived connections are read from relations between people recorded in Memory. They are not relations between the organisations.</small>}
  {(hierarchy?.parents?.hasMore||hierarchy?.children?.hasMore)&&<small>More are recorded than shown here.</small>}
  {people.length>0&&<MemberStories key={id} id={id} members={people} navigate={navigate}/>}
 </section>;
}

const PEOPLE_SCHEMES=new Set(['affiliation','government_office']);
type ScopedStory={objectId:string;label:string;kind:string;links:Array<{memberId:string;relationType:string;relationId:string}>};
const STORY_PAGE=8;
/** Stories under a parent record: those linked to it or to any of its members (owner, 4 Dec 2026: every story about a
 * company's people falls under the company). Read once when the record opens, from the hierarchy scope route; each
 * names the member it came through. No model call. */
function MemberStories({id,members,navigate}:{id:string;members:NonNullable<MemoryRecord['hierarchy']>['children']['links'];navigate:(id:string)=>void}){
 const [state,setState]=useState<{stories:ScopedStory[];hasMore:boolean;status:'loading'|'ready'|'failed'}>({stories:[],hasMore:false,status:'loading'});
 const [limit,setLimit]=useState(STORY_PAGE);
 useEffect(()=>{
  const controller=new AbortController();
  setState(current=>({...current,status:'loading'}));
  fetch('/api/world-memory/hierarchy/scope/records',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
   body:JSON.stringify({objectId:id,includeDescendants:true,kinds:['evidence','event'],limit})})
   .then(response=>response.ok?response.json():Promise.reject(Error(String(response.status))))
   .then((result:{records?:ScopedStory[];hasMore?:boolean})=>setState({stories:result.records||[],hasMore:Boolean(result.hasMore),status:'ready'}))
   .catch(()=>{if(!controller.signal.aborted)setState(current=>({...current,status:'failed'}));});
  return()=>controller.abort();
 },[id,limit]);
 const memberName=new Map(members.map(link=>[link.childId,link.childLabel]));
 // Nothing is drawn until the first answer, so an organisation without stories never flickers a block.
 if(state.status!=='failed'&&!state.stories.length)return null;
 return <article className="canonical-member-stories" aria-label="Stories about it and its people"><small>Stories</small>
  {state.status==='failed'&&!state.stories.length?<p className="canonical-derived-note">Stories could not be read. Open the record again to retry.</p>:
  <div>{state.stories.map(story=>{
   const via=[...new Set(story.links.map(link=>link.memberId===id?'':memberName.get(link.memberId)||''))].filter(Boolean);
   return <button type="button" key={story.objectId} className="canonical-related-record" onClick={()=>navigate(story.objectId)}>
    <strong>{story.label}</strong><small>{via.length?'Through '+via.join(', '):'Directly'}</small></button>;
  })}</div>}
  {state.hasMore&&<button type="button" className="ge-btn ge-btn-small" disabled={state.status==='loading'} onClick={()=>setLimit(value=>value+STORY_PAGE)}>Show more stories</button>}
 </article>;
}
