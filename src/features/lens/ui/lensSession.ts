import {useSyncExternalStore} from 'react';
import {clampBox,isWhole,LENS_SAVED_CUTOUTS,LENS_SAVED_FOLLOW_UPS,rejectedSource,sameBox,sortMatches,WHOLE_PICTURE,type LensBox,type LensCutout,type LensFinding,type LensFollowUp,type LensMatch,type LensPicture,type LensPlace,type LensReading,type LensSunCheck,type LensTextLine} from '../contracts/lens';
import * as client from './lensClient';
import { trackRunningWork } from '../../../platform/sessions/runningWork';
import type {SavedFindingRead} from './lensMemory';

/** The picture being looked at and everything found for it. One visit lives outside the component, so leaving Lens for
 * another feature and coming back keeps the work; it is never persisted. Saving goes to Unified Memory (lensMemory.ts),
 * and opening a picture that was saved before brings its decisions back from there. */
export interface LensSearch{state:'idle'|'running'|'done'|'failed';matches:LensMatch[];error?:string;query?:string;failed?:Array<{source:string;reason:string}>;records?:client.LensRecord[];note?:string}
export interface LensRegion{id:string;box:LensBox;name:string;kind:'whole'|'subject'|'drawn'|'read'}
export interface LensDecision{label:string;basis:'match'|'operator'|'ai';match?:LensMatch;rejected:LensMatch[]}
export interface LensLookUp{state:'idle'|'running'|'done'|'failed';stage:'reading'|'searching'|'comparing';startedAt:number;regionId:string;searches:string[];reading:LensReading|null;model:string;answer:string;matches:LensMatch[];problem:string;error:string;
 /** Set when this reading came back from the saved finding rather than a look-up in this visit. */
 saved?:boolean}
/** The finding Memory keeps for this picture's bytes: being read, read into this visit (loaded), none kept, or not
 * readable. A save writes over a kept record only once it is loaded, so earlier decisions are never erased unread. */
export interface LensStored{state:'idle'|'loading'|'loaded'|'none'|'failed';recordId?:string;pin?:string;allowModel?:boolean;message?:string}
export interface LensState{
 status:client.LensStatus|null;picture:LensPicture|null;looking:boolean;opening:string;error:string;
 regions:LensRegion[];regionId:string;
 text:LensTextLine[]|null;
 memory:Record<string,LensSearch&{same?:client.LensSameFile|null;compared?:client.LensCompared}>;references:Record<string,LensSearch>;web:Record<string,LensSearch&{guesses?:string[]}>;
 lookUp:LensLookUp;decisions:Record<string,LensDecision>;place:LensPlace|null;
 near:LensSearch&{placeId?:string};
 saved:{recordId:string;revisionKey:string}|null;saving:boolean;saveNote:string;stored:LensStored;
 /** Cut-outs kept from this picture, each its own file in Unified Files; saved with the finding, so they are linked. */
 cutouts:LensCutout[];
 /** The sun at the place, and the look-ups in public records that began at something in the picture. */
 sun:LensSunCheck|null;followUps:LensFollowUp[];
 /** Pictures another feature sent together (an article's pictures): any can be opened, or removed from the set. */
 tray:LensTray|null;
}
export interface LensOffer{imageUrl:string;title?:string;recordId?:string}
export interface LensTray{title:string;offers:LensOffer[];current:string}
/** At most this many pictures in one set. */
export const LENS_TRAY_LIMIT=24;
const search=():LensSearch=>({state:'idle',matches:[]});
const noLookUp=():LensLookUp=>({state:'idle',stage:'reading',startedAt:0,regionId:'whole',searches:[],reading:null,model:'',answer:'',matches:[],problem:'',error:''});
const fresh=(status:client.LensStatus|null=null):LensState=>({status,picture:null,looking:false,opening:'',error:'',regions:[],regionId:'whole',text:null,memory:{},references:{},web:{},lookUp:noLookUp(),decisions:{},place:null,near:search(),sun:null,followUps:[],saved:null,saving:false,saveNote:'',stored:{state:'idle'},cutouts:[],tray:null});
/** At most this many regions are added on one picture. Regions brought back from a saved finding are never dropped. */
export const LENS_REGION_LIMIT=24;
const withRegions=(current:LensRegion[],added:LensRegion[])=>[...current,...added].slice(0,Math.max(LENS_REGION_LIMIT,current.length));

let state=fresh();
const listeners=new Set<()=>void>();
let owner=new AbortController(),lookUpOwner:AbortController|null=null;
const referenceOwners=new Map<string,AbortController>();
const memoryOwners=new Map<string,AbortController>();
let memoryPollTimer:ReturnType<typeof setTimeout>|undefined,memoryPollGeneration=0;
function stopMemoryPolling(){if(memoryPollTimer)clearTimeout(memoryPollTimer);memoryPollTimer=undefined;memoryPollGeneration++;}
export const getLens=()=>state;
/** The same lifetime owns the save, linked lookups and any deferred handoff. */
export const pictureSignal=(timeout:number)=>AbortSignal.any([owner.signal,AbortSignal.timeout(timeout)]);
/** The look-up keeps running while the person moves around the app; the sidebar shows it on Lens. */
function reportLensWork(){const {state:now,problem,error,answer}=state.lookUp;trackRunningWork('lens-look-up',now==='running',{feature:'lens',label:'Lens look-up',life:'app',host:{kind:'app',feature:'lens'},stop:()=>lookUpOwner?.abort()},
 // Its end is told to a person who left it; one that they stopped says nothing.
 now==='failed'?{title:'The Lens look-up did not finish',message:error||problem,failed:true}:now==='done'&&!/^You stopped/.test(problem)?{title:'The Lens look-up is ready',message:/^.+?[.!?](?=\s|$)/.exec(answer.replace(/[*_#[\]]/g,'').trim())?.[0]}:null);}
export function setLens(change:Partial<LensState>|((current:LensState)=>Partial<LensState>)){
 queueMicrotask(reportLensWork);
 state={...state,...(typeof change==='function'?change(state):change)};
 for(const listener of listeners)listener();
}
const subscribeLens=(listener:()=>void)=>{
 listeners.add(listener);
 if(listeners.size===1&&state.picture&&state.memory[state.regionId]?.compared?.reading&&!memoryOwners.has(state.regionId))
  watchMemory(state.regionId,state.picture.imageId,owner.signal);
 return()=>{listeners.delete(listener);if(!listeners.size)stopMemoryPolling();};
};
export function useLens<T>(select:(value:LensState)=>T):T{
 return useSyncExternalStore(subscribeLens,()=>select(state));
}
const message=(error:unknown)=>error instanceof Error?error.message:'Lens could not finish this.';
export const activeRegion=(value:LensState=state)=>value.regions.find(region=>region.id===value.regionId)||value.regions[0];
/** What was decided, as one key: the saved record is current only while this is unchanged. */
export const decisionKey=(value:LensState)=>JSON.stringify([value.picture?.imageId,value.picture?.sha256,value.picture?.name,value.picture?.metadata,value.picture?.file,value.picture?.width,value.picture?.height,value.picture?.codes,value.text,value.lookUp.regionId,value.lookUp.startedAt,value.decisions,value.place,value.lookUp.reading,value.lookUp.answer,value.lookUp.model,value.lookUp.searches,value.lookUp.matches,value.regions.map(region=>region.box),value.cutouts,value.sun||null,value.followUps]);
/** Memory does not have the open picture as it stands now. */
export const isUnsaved=(value:LensState=state)=>Boolean(value.picture)&&value.saved?.revisionKey!==decisionKey(value);
/** Something was done with the open picture that leaving it would lose: a decision, a place, a look-up, a part drawn or
 * cut out. A picture that was only opened is no work. */
export const hasWork=(value:LensState=state)=>isUnsaved(value)&&(Object.values(value.decisions).some(item=>item.label||item.match||item.rejected.length)||value.place!==null
 ||value.lookUp.state!=='idle'&&!value.lookUp.saved||value.cutouts.length>0||Boolean(value.sun)||value.followUps.length>0||value.regions.some(region=>region.kind==='drawn'&&!region.id.startsWith('saved')));
/** Asks before the open picture is left; the Lens page sets it, because the question belongs in its window. */
let leaveGuard:((go:()=>void,always:boolean)=>void)|null=null;
export const setLeaveGuard=(guard:typeof leaveGuard)=>{leaveGuard=guard;};
/** Every way to another picture goes through here (owner, 23 Dec 2026: "New picture" dropped unsaved work without a word).
 * `always` asks for each picture that is not in Memory; the other ways ask only when there is work to lose. */
export function leavePicture(go:()=>void,always=false){if(leaveGuard&&(always?isUnsaved():hasWork()))leaveGuard(go,always);else go();}
/** A cut-out kept in Unified Files joins its own picture's finding; it is linked when the finding is saved. False when
 * another picture is open by now: the file is kept, but it does not belong to that picture. */
export function addCutout(imageId:string,cutout:LensCutout):boolean{
 if(state.picture?.imageId!==imageId)return false;
 setLens(current=>({cutouts:[...current.cutouts.filter(item=>item.originalId!==cutout.originalId),cutout].slice(-LENS_SAVED_CUTOUTS)}));
 return true;
}

export async function loadStatus(){try{setLens({status:await client.lensStatus()});}catch{/* shown as unknown; opening a picture reports its own failure */}}

function begin(opening:string){
 owner.abort();lookUpOwner?.abort();for(const search of referenceOwners.values())search.abort();referenceOwners.clear();
 stopMemoryPolling();for(const search of memoryOwners.values())search.abort();memoryOwners.clear();
 owner=new AbortController();
 // The set of sent pictures stays while a picture opens; which one is open is marked again by openOffered.
 setLens({...fresh(state.status),tray:state.tray&&{...state.tray,current:''},opening});
 return owner.signal;
}
export function closePicture(){const id=state.picture?.imageId;begin('');if(id)void fetch(`/api/lens/pictures/${encodeURIComponent(id)}`,{method:'DELETE',credentials:'same-origin'}).catch(()=>{});}

async function open(label:string,load:(signal:AbortSignal)=>Promise<LensPicture>){
 const preceding=state.picture?.imageId;
 const signal=begin(label);
 if(preceding)void fetch('/api/lens/pictures/'+encodeURIComponent(preceding),{method:'DELETE',credentials:'same-origin'}).catch(()=>{});
 try{
  const picture=await load(signal);
  if(signal.aborted){
   void fetch('/api/lens/pictures/'+encodeURIComponent(picture.imageId),{method:'DELETE',credentials:'same-origin'}).catch(()=>{});
   return;
  }
  // The picture first; what this Mac reads in it follows.
  setLens({picture,opening:'',regions:[{id:'whole',box:WHOLE_PICTURE,name:'Whole',kind:'whole'}],regionId:'whole',looking:picture.reader,stored:{state:'loading'}});
  // Your Memory is compared at once; it does not wait for the reading (15 s the first time after an update, 21 Dec 2026).
  if(!picture.localOnly)void searchMemory('whole');
  // The finding kept for these exact bytes, read from local Memory alongside (no model or web call).
  const kept=readStored(picture,signal);
  const looked=client.lookAt(picture.imageId,signal).then(read=>{
   if(signal.aborted)return;
   const subjects:LensRegion[]=read.subjects.map((subject,index)=>({id:`subject-${index}`,box:subject.box,name:subject.kind==='area'?`Area ${index+1}`:`Subject ${index+1}`,kind:'subject'}));
   setLens(current=>({picture:{...read,...(current.picture?.localOnly?{localOnly:true}:{}),...(current.picture?.recordId?{recordId:current.picture.recordId}:{})},looking:false,regions:[current.regions[0],...subjects,...current.regions.slice(1)]}));
  },()=>{if(!signal.aborted)setLens({looking:false});});
  // Saved regions are placed once the lifted subjects are known, so a saved box joins its subject instead of doubling it.
  void Promise.all([kept,looked]).then(([read])=>{
   if(!signal.aborted&&state.stored.state==='loading'&&!state.saving)applyStored(read,picture);
  });
  if(picture.reader)void client.readText(picture.imageId,signal).then(({text})=>{if(!signal.aborted)setLens({text});},()=>{if(!signal.aborted)setLens({text:[]});});
  else setLens({text:[]});
 }catch(error){if(!signal.aborted)setLens({opening:'',error:message(error)});}
}
/** Reads the kept finding through lensMemory, imported when called: lensMemory imports this module, so a static import
 * would make the two load each other. */
async function readStored(picture:LensPicture,signal:AbortSignal):Promise<SavedFindingRead>{
 try{const {readAcquiredFinding}=await import('./lensMemory');return await readAcquiredFinding(picture,signal);}
 catch(error){return {status:'unreadable',message:message(error)};}
}
function applyStored(read:SavedFindingRead,picture:LensPicture){
 if(state.stored.state!=='loading')return;
 if(state.picture?.imageId!==picture.imageId||state.picture.sha256!==picture.sha256)return;
 if(read.status==='found')applySavedFinding(read.finding,read.recordId,read.pin,read.allowModel);
 else setLens({stored:read.status==='none'?{state:'none'}:{state:'failed',message:read.message}});
}
/** Before a save: a kept finding that was not read into this visit is read now, and its decisions join the visit. */
export async function ensureStoredFinding(signal:AbortSignal){
 const picture=state.picture;
 if(!picture||state.stored.state==='loaded'||state.stored.state==='none')return;
 setLens({stored:{state:'loading'}});
 applyStored(await readStored(picture,AbortSignal.any([signal,owner.signal])),picture);
}
const rejectedMatch=(item:LensFinding['subjects'][number]['rejected'][number]):LensMatch=>({id:item.id||`saved:${item.url||item.title}`,source:rejectedSource(item),title:item.title,...(item.url?{url:item.url}:{}),...(item.at?{ruledOutAt:item.at}:{})});
/** Puts a saved finding back on the open picture: its regions, decisions, ruled-out pictures, place and latest look-up.
 * What the operator already decided in this visit wins for that region; everything else saved is kept, so a re-save
 * writes it again. Never starts a search or a model run. */
export function applySavedFinding(finding:LensFinding,recordId:string,pin?:string,allowModel?:boolean){
 if(!state.picture||state.picture.sha256!==finding.imageSha256)return;
 const before=state,worked=Object.keys(before.decisions).length>0||before.place!==null||before.lookUp.state!=='idle'||before.cutouts.length>0||Boolean(before.sun)||before.followUps.length>0;
 const regions=[...before.regions],decisions={...before.decisions},placed=new Set<string>();
 finding.subjects.forEach((subject,index)=>{
  let region=regions.find(item=>sameBox(item.box,subject.box)&&!placed.has(item.id));
  if(region&&decisions[region.id]&&!placed.has(region.id))return; // decided again in this visit: the operator's choice stands
  if(!region){region={id:`saved-${index}`,box:subject.box,name:subject.label!=='Not settled'?subject.label.slice(0,80):`Saved region ${index+1}`,kind:'drawn'};regions.push(region);}
  placed.add(region.id);
  decisions[region.id]={label:subject.label==='Not settled'?'':subject.label,basis:subject.basis,...(subject.match?{match:subject.match}:{}),rejected:subject.rejected.map(rejectedMatch)};
 });
 const saved=finding.lookUp;
 let lookUp=before.lookUp;
 if(saved&&before.lookUp.state==='idle'&&!before.lookUp.reading){
  let region=regions.find(item=>sameBox(item.box,saved.box));
  if(!region){region={id:'saved-look-up',box:saved.box,name:'Looked-up region',kind:'drawn'};regions.push(region);}
  lookUp={...noLookUp(),state:'done',regionId:region.id,startedAt:Date.parse(saved.at||'')||0,reading:saved.reading,model:saved.model,answer:saved.answer||'',matches:saved.pages||[],searches:saved.searches||[],saved:true};
 }
 const kept=finding.place;
 const place=before.place||(kept?{id:kept.id||`saved:${kept.basis}`,name:kept.name,lat:kept.lat,lng:kept.lng,radiusKm:kept.radiusKm,basis:kept.basis,certainty:kept.certainty||'possible',evidence:kept.evidence}:null);
 // Cut-outs kept before the record arrived stay; saved ones return.
 const cutouts=[...(finding.cutouts||[]).filter(item=>!before.cutouts.some(other=>other.originalId===item.originalId)),...before.cutouts].slice(-LENS_SAVED_CUTOUTS);
 const followUps=[...before.followUps,...(finding.followUps||[]).filter(item=>!before.followUps.some(other=>other.tool===item.tool&&other.subject===item.subject))].slice(0,LENS_SAVED_FOLLOW_UPS);
 setLens({...(pin?{picture:{...state.picture,localOnly:true}}:{}),regions,decisions,place,lookUp,cutouts,sun:before.sun||finding.sun||null,followUps,stored:{state:'loaded',recordId,pin,allowModel},saveNote:before.saveNote||'Reopened with the decisions saved in Memory.'});
 // The record is current until something changes; work done before it arrived still needs saving.
 setLens(current=>({saved:{recordId,revisionKey:worked?'':decisionKey(current)}}));
}
export const openFile=(file:File)=>open(file.name||'Picture',signal=>client.addPicture(file,signal));
export const openAddress=(url:string,title?:string,recordId?:string,expected?:string)=>open(title||'Picture from the web',signal=>client.openPicture({url,expected,...(title?{title}:{}),...(recordId?{recordId}:{})},signal));
/** Pictures sent together: the set is shown, and the first opens. Nothing is looked up on the web or saved by sending. */
export async function offerPictures(title:string,offers:LensOffer[]){
 const seen=new Set<string>(),ambiguous=new Set(offers.filter(o=>offers.some(other=>other.imageUrl===o.imageUrl&&other.recordId!==o.recordId)).map(o=>o.imageUrl)),kept=offers.filter(offer=>/^https?:\/\//i.test(offer.imageUrl)&&offer.imageUrl.length<=4000&&!ambiguous.has(offer.imageUrl)&&!seen.has(offer.imageUrl)&&Boolean(seen.add(offer.imageUrl))).slice(0,LENS_TRAY_LIMIT);
 if(!kept.length){if(ambiguous.size)setLens({error:'This address belongs to more than one record. Open the picture directly from its source.'});return;}
 const tray:LensTray={title:title.slice(0,200)||'Sent pictures',offers:kept,current:''};
 setLens({tray});
 // A publisher picture can be gone: open the next one, at most OPEN_ATTEMPTS, while this set is still the one shown and
 // the operator has not picked a picture themselves.
 for(const offer of kept.slice(0,OPEN_ATTEMPTS)){
  await openOffered(offer.imageUrl);
  const now=state.tray;
  if(state.picture||!now||now.title!==tray.title||now.offers[0]?.imageUrl!==kept[0].imageUrl||now.current!==offer.imageUrl||!state.error)return;
 }
}
/** How many pictures of a sent set are tried when the first ones cannot be opened. */
export const OPEN_ATTEMPTS=3;
export function openOffered(imageUrl:string){
 const tray=state.tray,offer=tray?.offers.find(item=>item.imageUrl===imageUrl);
 if(!tray||!offer)return;
 const opening=openAddress(offer.imageUrl,offer.title||tray.title,offer.recordId); // begins at once and clears the mark
 setLens(current=>current.tray?{tray:{...current.tray,current:imageUrl}}:{});
 return opening;
}
export function removeOffered(imageUrl:string){const tray=state.tray;if(!tray)return;const offers=tray.offers.filter(item=>item.imageUrl!==imageUrl);setLens({tray:offers.length?{...tray,offers}:null});}
export function clearOffered(){setLens({tray:null});}
export const openOriginal=(originalId:string,name?:string,recordId?:string,expected?:string)=>open(name||'Saved picture',signal=>client.openPicture({originalId,expected,...(recordId?{recordId}:{})},signal));

export function selectRegion(regionId:string){
 stopMemoryPolling();setLens({regionId});
 if(state.picture?.localOnly)return;
 const found=state.memory[regionId];
 if(!found)void searchMemory();
 else if(found.compared?.reading&&!memoryOwners.has(regionId)&&state.picture)watchMemory(regionId,state.picture.imageId,owner.signal);
}
export function addRegion(box:LensBox,name='Drawn region'){
 const next=clampBox(box),known=state.regions.find(region=>sameBox(region.box,next));
 if(known)return selectRegion(known.id);
 const count=state.regions.filter(region=>region.kind==='drawn').length+1,region:LensRegion={id:`drawn-${Date.now()}`,box:next,name:name==='Drawn region'?`Region ${count}`:name,kind:'drawn'};
 setLens(current=>({regions:withRegions(current.regions,[region]),regionId:region.id}));
 if(!state.picture?.localOnly)void searchMemory();
}
export function removeRegion(id:string){if(id==='whole')return;memoryOwners.get(id)?.abort();memoryOwners.delete(id);const active=state.regionId===id;if(active)stopMemoryPolling();setLens(current=>({regions:current.regions.filter(region=>region.id!==id),regionId:active?'whole':current.regionId}));if(active&&state.memory.whole?.compared?.reading&&state.picture)watchMemory('whole',state.picture.imageId,owner.signal);}

/** Progress checks never compare pictures. Revalidate once after the first scan before settling its matches. */
function watchMemory(regionId:string,pictureId:string,signal:AbortSignal,attempt=0,revalidate=true){
 if(attempt>=90||!listeners.size||signal.aborted||state.regionId!==regionId||state.picture?.imageId!==pictureId)return;
 const generation=memoryPollGeneration;
 memoryPollTimer=setTimeout(async()=>{
  memoryPollTimer=undefined;
  const current=()=>!signal.aborted&&generation===memoryPollGeneration&&state.regionId===regionId&&state.picture?.imageId===pictureId;
  try{
   const compared=await client.memoryProgress(signal);
   if(!current()||!state.memory[regionId])return;
   if(!compared){void searchMemory(regionId,true,attempt+1,revalidate);return;}
   if(compared.reading)watchMemory(regionId,pictureId,signal,attempt+1,revalidate);
   else void searchMemory(regionId,true,attempt+1,revalidate);
  }catch{if(current())watchMemory(regionId,pictureId,signal,attempt+1,revalidate);}
 },4_000);
}

/** Every picture kept in Memory, compared on this computer. The picture is not sent anywhere. */
export async function searchMemory(regionId=activeRegion()?.id,refreshing=false,attempt=0,revalidate=false){
 const picture=state.picture,region=state.regions.find(item=>item.id===regionId);
 if(!picture||!region||memoryOwners.has(region.id)||!refreshing&&state.memory[region.id]?.state==='running')return;
 if(state.regionId===region.id)stopMemoryPolling();
 const mine=new AbortController(),signal=AbortSignal.any([owner.signal,mine.signal]);memoryOwners.set(region.id,mine);
 if(!refreshing)setLens(current=>({memory:{...current.memory,[region.id]:{...search(),state:'running'}}}));
 try{
  const found=await client.memoryMatches(picture.imageId,region.box,signal,!refreshing||revalidate);
  if(signal.aborted)return;
  setLens(current=>({memory:{...current.memory,[region.id]:{state:'done',matches:found.matches,same:found.same,compared:found.compared}}}));
  if(found.compared?.reading&&state.regionId===region.id)watchMemory(region.id,picture.imageId,signal,attempt,!refreshing);
 }catch(error){if(!signal.aborted)setLens(current=>({memory:{...current.memory,[region.id]:{...(current.memory[region.id]||search()),state:'failed',error:message(error)}}}));}
 finally{if(memoryOwners.get(region.id)===mine)memoryOwners.delete(region.id);}
}
/** Public reference pictures for a phrase. Only the phrase is sent. */
export async function searchReferences(query:string,regionId=state.regionId){
 const picture=state.picture,region=state.regions.find(item=>item.id===regionId),phrase=query.trim();
 if(!picture||!region||!phrase)return;
 // One search for each region: a new search for a second region does not stop the first one.
 referenceOwners.get(regionId)?.abort();
 const mine=new AbortController(),signal=AbortSignal.any([owner.signal,mine.signal]);
 referenceOwners.set(regionId,mine);
 setLens(current=>({references:{...current.references,[regionId]:{state:'running',query:phrase,matches:current.references[regionId]?.query===phrase?current.references[regionId].matches:[]}}}));
 try{
  const found=await client.referenceMatches(picture.imageId,phrase,region.box,signal);
  if(signal.aborted)return;
  const put=(matches:LensMatch[],state:LensSearch['state'])=>setLens(current=>({references:{...current.references,[regionId]:{state,query:phrase,matches,failed:found.failed,records:found.records}}}));
  // Shown in the sources' own order first, then once by measured likeness: the list does not keep moving.
  put(found.matches,'running');
  const {distances}=await client.measure(picture.imageId,found.matches.flatMap(match=>match.thumb||[]),region.box,signal).catch(()=>({distances:{} as Record<string,Pick<LensMatch,'distance'|'hashDistance'|'alignment'>>}));
  if(!signal.aborted)put(found.matches.map(match=>match.thumb&&distances[match.thumb]?{...match,...distances[match.thumb]}:match),'done');
 }catch(error){if(!signal.aborted)setLens(current=>({references:{...current.references,[regionId]:{...search(),state:'failed',query:phrase,error:message(error)}}}));}
}
/** Google Web Detection with the operator's own key: this one sends the region to Google. */
export async function searchWeb(){
 const picture=state.picture,region=activeRegion();
 if(!picture||!region)return;
 const signal=owner.signal;
 setLens(current=>({web:{...current.web,[region.id]:{...search(),state:'running'}}}));
 try{
  const found=await client.webDetection(picture.imageId,region.box,signal);
  if(!signal.aborted)setLens(current=>({web:{...current.web,[region.id]:{state:'done',matches:found.matches,guesses:[...found.guesses,...found.entities.map(item=>item.label)].slice(0,8)}}}));
 }catch(error){if(!signal.aborted)setLens(current=>({web:{...current.web,[region.id]:{...search(),state:'failed',error:message(error)}}}));}
}
export async function searchNear(place:LensPlace,radiusMetres:number){
 const picture=state.picture;
 if(!picture)return;
 const signal=owner.signal;
 setLens({near:{state:'running',matches:[],placeId:place.id}});
 try{const found=await client.photosNear(picture.imageId,{lat:place.lat,lng:place.lng,radiusMetres},WHOLE_PICTURE,signal);if(!signal.aborted)setLens({near:{state:'done',matches:found.matches,placeId:place.id}});}
 catch(error){if(!signal.aborted)setLens({near:{...search(),state:'failed',placeId:place.id,error:message(error)}});}
}

/** One look-up with the chosen model: read the picture, then (if on) search the web, with public reference pictures for
 * the main subject alongside. Started only by the operator. */
export async function startLookUp(input:{model:string;effort?:string;web:boolean;note:string}){
 const picture=state.picture,region=activeRegion();
 if(!picture||!region||state.lookUp.state==='running')return;
 lookUpOwner?.abort();
 const mine=lookUpOwner=new AbortController(),signal=AbortSignal.any([owner.signal,mine.signal]);
 const change=(value:Partial<LensLookUp>)=>setLens(current=>({lookUp:{...current.lookUp,...value}}));
 setLens({lookUp:{...noLookUp(),state:'running',startedAt:Date.now(),regionId:region.id}});
 try{
  let failed='';
  await client.streamLookUp(picture.imageId,{box:region.box,...input},event=>{
   if(signal.aborted)return;
   if(event.type==='stage')change({stage:event.stage});
   else if(event.type==='reading'){
    // Regions the model read that are not already on the picture become selectable.
    const added:LensRegion[]=event.reading.subjects.flatMap((subject,index)=>isWhole(subject.box)||state.regions.some(item=>sameBox(item.box,subject.box))?[]:[{id:`read-${index}`,box:subject.box,name:subject.label,kind:'read' as const}]);
    setLens(current=>({regions:withRegions(current.regions,added)}));
    change({reading:event.reading,model:event.model});
    // The short name finds reference pictures; the model's longer phrases are for the web search.
    // Wait for a terminal receipt before dispatching another search.
   }
   else if(event.type==='search')setLens(current=>({lookUp:{...current.lookUp,searches:[...current.lookUp.searches,event.query].slice(-40)}}));
   else if(event.type==='web')change({answer:event.answer,matches:event.matches});
   else if(event.type==='problem')change({problem:event.message});
   else if(event.type==='error')failed=event.message;
  },signal);
  if(signal.aborted)return;
  if(failed)throw Error(failed);
  change({state:'done'});
  const main=getLens().lookUp.reading?.subjects[0];
  if(main&&!getLens().picture?.localOnly)void searchReferences(main.label,region.id);
 }catch(error){
  if(!signal.aborted)change({state:'failed',reading:null,model:'',matches:[],answer:'',error:message(error)});
 }
}
export function stopLookUp(){lookUpOwner?.abort();setLens(current=>({lookUp:{...current.lookUp,state:current.lookUp.reading?'done':'idle',problem:current.lookUp.reading?'You stopped the web search.':''}}));}

export function chooseMatch(match:LensMatch,regionId=state.regionId){
 setLens(current=>({decisions:{...current.decisions,[regionId]:{label:match.title,basis:'match',match,rejected:(current.decisions[regionId]?.rejected||[]).filter(item=>item.id!==match.id)}}}));
}
export function chooseLabel(label:string,basis:'operator'|'ai',regionId=state.regionId){
 const text=label.replace(/\s+/g,' ').trim().slice(0,160);
 if(text)setLens(current=>({decisions:{...current.decisions,[regionId]:{label:text,basis,rejected:current.decisions[regionId]?.rejected||[]}}}));
}
export function rejectMatch(match:LensMatch,regionId=state.regionId){
 setLens(current=>{
  const decision=current.decisions[regionId],rejected=decision?.rejected||[];
  const without=rejected.some(item=>item.id===match.id)?rejected.filter(item=>item.id!==match.id):[...rejected,{...match,ruledOutAt:new Date().toISOString()}].slice(-40);
  return {decisions:{...current.decisions,[regionId]:decision&&decision.match?.id!==match.id?{...decision,rejected:without}:{label:'',basis:'operator',rejected:without}}};
 });
}
export function clearDecision(regionId=state.regionId){setLens(current=>{const {[regionId]:removed,...rest}=current.decisions;return {decisions:removed?.rejected.length?{...rest,[regionId]:{label:'',basis:'operator',rejected:removed.rejected}}:rest};});}
/** The pictures kept in Memory for a region: the same picture first, then the nearest. */
export const keptMatches=(value:LensState,regionId:string)=>value.memory[regionId]?.matches||[];
/** Every match for a region, nearest first, from every search that ran. */
export function matchesFor(value:LensState,regionId:string){
 // Pages that a look-up of the whole picture found belong to each part of it.
 const fromLookUp=value.lookUp.regionId===regionId||value.lookUp.regionId==='whole'?value.lookUp.matches:[];
 return sortMatches([...(value.memory[regionId]?.matches||[]),...(value.web[regionId]?.matches||[]),...fromLookUp,...(value.references[regionId]?.matches||[])]);
}
/** Only for tests and the end of a session. */
export function resetLens(){begin('');setLens(fresh());}
