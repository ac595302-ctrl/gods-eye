import {appDataSourceId} from '../../../platform/memory/adapter/appDataAdapter';
import {findRetainedAppRecord,receiveAppRecord} from '../../../platform/memory/adapter/appDataReceiver';
import {decodeLensFinding,LENS_SOURCE_LABELS,LENS_FINDING_VERSION,LENS_SAVED_ANSWER_CHARS,LENS_SAVED_PAGES,LENS_SAVED_SEARCH_CHARS,LENS_SAVED_SEARCHES,WHOLE_PICTURE,type LensFinding,type LensSavedLookUp} from '../contracts/lens';
import {findingAt,retainFinding} from './lensClient';
import {decisionKey,type LensState} from './lensSession';

/** Keeps a look-up in Unified Memory: the untouched picture file as one original, and one record that says what it shows,
 * which match the operator chose for each region and from where, what was ruled out, the place if one was chosen, and the
 * latest look-up as the model returned it. Saving the same picture again updates the same record; opening the same
 * picture reads that record back (readSavedFinding), so its decisions return and a re-save keeps them. */
import {fileEvidence,LENS_FEATURE,lensRecordId,findingRecord,findingSummary} from '../contracts/findingRecord';
export {LENS_FEATURE,lensRecordId,findingRecord,findingSummary};

/** The latest look-up, bounded (LensSavedLookUp). Only a finished reading is kept; a running one is not yet an answer. */
function savedLookUp(state:Pick<LensState,'regions'|'lookUp'>):LensSavedLookUp|undefined{
 const run=state.lookUp;
 if(!run.reading||run.state!=='done')return undefined;
 const box=state.regions.find(region=>region.id===run.regionId)?.box||WHOLE_PICTURE;
 return {box,model:run.model.slice(0,400),...(run.startedAt?{at:new Date(run.startedAt).toISOString()}:{}),reading:run.reading,
  ...(run.answer?{answer:run.answer.slice(0,LENS_SAVED_ANSWER_CHARS)}:{}),...(run.matches.length?{pages:run.matches.slice(0,LENS_SAVED_PAGES)}:{}),
  ...(run.searches.length?{searches:run.searches.slice(-LENS_SAVED_SEARCHES).map(query=>query.slice(0,LENS_SAVED_SEARCH_CHARS))}:{})};
}
export function lensFinding(state:Pick<LensState,'picture'|'regions'|'decisions'|'lookUp'|'place'|'text'>&Partial<Pick<LensState,'cutouts'|'sun'|'followUps'>>):LensFinding{
 const picture=state.picture!;
 const subjects=state.regions.flatMap(region=>{
  const decision=state.decisions[region.id];
  if(!decision||(!decision.label&&!decision.rejected.length))return [];
  return [{box:region.box,label:decision.label||'Not settled',basis:decision.basis,...(decision.match?{match:decision.match}:{}),rejected:decision.rejected.map(item=>({title:item.title,source:LENS_SOURCE_LABELS[item.source],...(item.url?{url:item.url}:{}),id:item.id,kind:item.source,...(item.ruledOutAt?{at:item.ruledOutAt}:{})}))}];
 });
 const lookUp=savedLookUp(state);
 return {version:LENS_FINDING_VERSION,...fileEvidence(picture,state.text),
  ...(lookUp?.reading.summary?{summary:lookUp.reading.summary}:{}),subjects,
  ...(state.place?{place:{name:state.place.name,lat:state.place.lat,lng:state.place.lng,radiusKm:state.place.radiusKm,basis:state.place.basis,evidence:state.place.evidence,id:state.place.id,certainty:state.place.certainty}}:{}),
  ...(picture.sourceUrl?{sourceUrl:picture.sourceUrl}:{}),...(state.lookUp.model?{model:state.lookUp.model}:{}),...(lookUp?{lookUp}:{}),
  ...(state.cutouts?.length?{cutouts:state.cutouts}:{}),...(state.sun?{sun:state.sun}:{}),...(state.followUps?.length?{followUps:state.followUps}:{})};
}
/** The record kept for one picture, read back from canonical Memory (the receive half of the shared adapter). */
export type SavedFindingRead={status:'none'}|{status:'found';recordId:string;pin?:string;allowModel?:boolean;finding:LensFinding}|{status:'unreadable';message:string};
export interface SavedFindingDeps{find?:typeof findRetainedAppRecord;receive?:typeof receiveAppRecord}
/** The exact retained payload of a Lens record, checked by its versioned format. Anything else answers null. */
export function decodeLensRecord(payload:unknown):LensFinding|null{
 const value=payload&&typeof payload==='object'?payload as {feature?:unknown;type?:unknown;content?:{finding?:unknown}}:null;
 if(value?.feature!==LENS_FEATURE||value.type!=='image_finding')return null;
 return decodeLensFinding(value.content?.finding);
}
/** Reads the finding saved for a picture's exact bytes. Local Memory only: no model, provider or web call. A withdrawn
 * record is gone (none); a record that exists but cannot be read is reported, so nothing overwrites it unread. */
export async function readSavedFinding(sha256:string,signal?:AbortSignal,deps:SavedFindingDeps={}):Promise<SavedFindingRead>{
 // Legacy migration fixtures only. The active application never looks up a
 // finding by bytes, even if the exact v5 acquisition has no saved record.
 if(!deps.find)return {status:'unreadable',message:'Open the existing finding from its saved record.'};
 let ref;
 try{ref=await (deps.find||findRetainedAppRecord)(appDataSourceId(LENS_FEATURE,lensRecordId(sha256)),signal);}
 catch(error){signal?.throwIfAborted();return {status:'unreadable',message:error instanceof Error?error.message:'Memory could not be read.'};}
 if(!ref)return {status:'none'};
 const received=await (deps.receive||receiveAppRecord)(ref,decodeLensRecord,signal).catch(error=>{signal?.throwIfAborted();return {status:'unavailable' as const,message:error instanceof Error?error.message:'Memory could not be read.'};});
 if(received.status==='received'){
  if(received.value.imageSha256!==sha256)return {status:'unreadable',message:'The saved finding is for another picture.'};
  return {status:'found',recordId:ref.recordId,finding:received.value};
 }
 // The receiver's answer when Memory has no source data for the record (404: withdrawn since it was listed): there is
 // nothing left to keep. Any other failure, and a format this build cannot read, holds the save.
 if(received.status==='unavailable'&&received.message.startsWith('This saved record is unavailable.'))return {status:'none'};
 return {status:'unreadable',message:received.message};
}
export const UNREAD_FINDING='Lens could not read the finding already saved for this picture, so it was not saved again: that could erase earlier decisions. Nothing was changed. Try again in a moment.';

function confirmed(raw:unknown,sha:string){
 const body=raw as {localOnly?:boolean;allowModel?:boolean;status?:string;finding?:unknown;pin?:string;recordId?:string}|null;
 const finding=decodeLensFinding(body?.finding);
 if(body?.status!=='found'||!finding||finding.imageSha256!==sha||typeof body.recordId!=='string'||!body.recordId||
   typeof body.pin!=='string'||!/^[0-9a-f]{64}$/.test(body.pin))throw Error('Memory could not verify this exact finding. Reopen the picture before retrying.');
 return {status:'found' as const,finding,pin:body.pin,recordId:body.recordId,allowModel:body.allowModel===true,localOnly:body.localOnly!==false};
}
export async function readAcquiredFinding(picture:Pick<NonNullable<LensState['picture']>,'imageId'|'sha256'>,signal:AbortSignal):Promise<SavedFindingRead>{
 const reply=await findingAt(picture.imageId,signal);
 if((reply as {status?:string}|null)?.status==='none')return {status:'none'};
 return confirmed(reply,picture.sha256);
}
export async function saveFinding(state:LensState,signal:AbortSignal,deps:{save?:typeof retainFinding}={}){
 const picture=state.picture;
 if(!picture)throw Error('Open a picture first.');
 // A record already kept for this picture is written over only once its decisions are in this visit (or none exists).
 if(state.stored.state!=='loaded'&&state.stored.state!=='none')throw Error(state.stored.state==='failed'?UNREAD_FINDING:'Lens is still reading the finding saved for this picture. Save again in a moment.');
 if(state.lookUp.state==='running'||state.looking||state.text===null)throw Error('Wait for this reading to finish before saving.');
 const revisionKey=decisionKey(state),finding=lensFinding(state);
 // The host retains the staged original only after checking the edit.
 signal.throwIfAborted();
 const expected=state.stored.state==='none'?null:state.stored.pin;
 if(expected===undefined)throw Error(UNREAD_FINDING);
 const reply=await (deps.save||retainFinding)(picture.imageId,{finding,expected},signal);
 signal.throwIfAborted();
 const result=confirmed(reply,picture.sha256);
 const sent=decodeLensFinding(finding);
 if(sent)delete sent.sourceUrl;
 if(!sent||JSON.stringify(sent)!==JSON.stringify(result.finding)||state.stored.recordId&&result.recordId!==state.stored.recordId)
  throw Error('The saved finding differs from this edit. Reopen its current record in Unified Files.');
 if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('world-memory:invalidated'));
 return {recordId:result.recordId,revisionKey,pin:result.pin,localOnly:result.localOnly,allowModel:result.allowModel};
}
/** What the next feature is told: the same sentences that are saved, marked as the operator's and sources' claims. */
export function lensBrief(state:LensState){
 const finding=lensFinding(state),places=state.lookUp.reading?.place?.candidates||[];
 return [`Picture: ${finding.pictureName}${finding.width?` (${finding.width} × ${finding.height})`:''}.`,findingSummary(finding),
  state.lookUp.reading?.subjects.length?`Model reading of subjects: ${state.lookUp.reading.subjects.map(item=>`${item.label} (${item.certainty})`).join('; ')}.`:'',
  !finding.place&&places.length?`Place candidates from the model: ${places.map(item=>`${item.name} (${item.certainty})`).join('; ')}.`:'',
  state.lookUp.matches.length?`Pages found: ${state.lookUp.matches.slice(0,6).map(item=>`${item.title} ${item.url}`).join('; ')}`:''].filter(Boolean).join('\n').slice(0,2800);
}
