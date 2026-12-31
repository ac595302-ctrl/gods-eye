import crypto from 'node:crypto';
import {appDataSourceId} from '../../../platform/memory/adapter/appDataAdapter';
import {sourcePolicyExpiry,type SourcePolicy} from '../../../platform/memory/adapter/sourcePolicy';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import type {EvidencePack} from '../../../platform/memory/server/evidence/asOfEvidencePack';
import type {PriceHistory,PriceSelection} from '../../../shared/priceHistory';
import {sessionDay,sessionClose} from '../../stock-desk/shared/chartIndicators';
import {onOrBeforeTradingDay} from '../../stock-desk/shared/marketCalendar';
import {inferAlcoMic} from '../../stock-desk/ui/lib/canonicalMarket';
import {PREDICTION_SCHEMA,priceReceiptProofSchema,type PredictionQuestion,type PriceReceiptProof} from '../contracts/prediction';
import type {ListingDecisions} from './predictionEngine';

type Store=Pick<IntelRuntimeStore,'getWorldMemoryObject'|'getWorldMemorySourceById'|'parentRecordPolicies'|'readStructuredMemoryPayload'|'predictionPriceSourceCurrent'>;
const denied=(reason:string)=>Object.assign(Error('Required price history: '+reason),{statusCode:409});
export const priceReceiptId=({edition,horizon,level}:PriceSelection)=>'price-history-'+crypto.createHash('sha256').update(JSON.stringify({edition,horizon,level})).digest('hex');
const latestSession=(at:number,symbol:string)=>{
 const day=sessionDay(at/1000);
 return onOrBeforeTradingDay(sessionClose(at/1000,symbol)*1000<=at?day:
  new Date(Date.parse(day)-86_400_000).toISOString().slice(0,10));
};
const sha=(value:unknown)=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Resolve only the producer-owned calculation, never another source with a similar title. */
export function priceReceiptWitness(store:Store,recordId:string,selection:PriceSelection,now:Date,listings?:ListingDecisions){
 const appDataId=priceReceiptId(selection),sourceId=appDataSourceId('predictions',appDataId);
 const object=store.getWorldMemoryObject(recordId),source=store.getWorldMemorySourceById(sourceId);
 if(!object||object.id!==recordId||object.deletedAt||object.quarantineStatus!=='clear'||
    ['rejected','merged'].includes(object.reviewStatus)||object.kind!=='evidence'||object.subtype!=='calculation_receipt'||
    object.canonicalKey!=='source-record:'+sourceId||object.metadata?.originSourceId!==sourceId||
    !source||source.id!==sourceId||source.deletedAt||source.quarantineStatus!=='clear'||source.sourceApp!=='predictions'||
    source.sourceKind!=='app_data'||source.scopeKey!=='predictions:'+appDataId||source.metadata?.appDataId!==appDataId||
    source.metadata?.type!=='price_history'||source.metadata?.recordType!=='calculation_receipt'||
    source.metadata?.predictionPriceOwnerVersion!==1||
    (Array.isArray(source.metadata?.parentRecords)&&source.metadata.parentRecords.length>0))
  throw denied('the exact calculation receipt is unavailable.');
 const [parent]=store.parentRecordPolicies([recordId],{completeSourceBudget:1});
 const member=parent?.live&&parent.sources.length===1?parent.sources[0]:null;
 if(!parent?.live||!member||parent.revision!==object.revision||member.sourceId!==sourceId||member.version!==source.contentHash||
    member.deskScope||typeof member.policyRevision!=='string'||!member.policyRevision||
    typeof member.generation!=='number'||!Number.isSafeInteger(member.generation)||
    !store.predictionPriceSourceCurrent(sourceId,member.version,member.policyRevision,member.generation))
  throw denied('the record and its sole current source could not be verified.');
 const policy=member.policy as SourcePolicy & {version?:number;approvedBy?:string};
 const expires=sourcePolicyExpiry(policy);
 if(policy.version!==1||policy.approvedBy!=='server_policy_v1'||!policy.approvedAt||
    !Number.isFinite(Date.parse(policy.approvedAt))||(policy.expiresAt!=null&&!Number.isFinite(Date.parse(policy.expiresAt)))||
    !Array.isArray(policy.allowedApplications)||!policy.allowedApplications.includes('predictions')||
    !['allowed','local_only'].includes(String(policy.modelProcessing))||
    policy.retention==='session'||(expires&&Date.parse(expires)<=now.getTime()))
  throw denied('the current source policy does not permit this use.');
 const namespace='saved-file-'+source.contentHash;
 const payload=store.readStructuredMemoryPayload(sourceId,namespace) as {feature?:string;id?:string;type?:string;
  content?:{data?:{schema?:string;kind?:string;edition?:string;summary?:string;mic?:string;exchange?:string;zone?:string;measured?:PriceHistory}}}|null;
 const data=payload?.content?.data,measured=data?.measured;
 if(payload?.feature!=='predictions'||payload.id!==appDataId||payload.type!=='price_history'||
    data?.schema!==PREDICTION_SCHEMA||data.kind!=='price_history'||data.edition!==selection.edition||
    !measured||measured.symbol!==selection.symbol||measured.currency!==selection.currency||
    measured.level!==selection.level||measured.horizon!==selection.horizon||measured.calendar!=='us-equity'||
    !data.mic||data.mic==='XXXX'||inferAlcoMic(data.exchange,selection.symbol)!==data.mic||data.zone!=='America/New_York'||
    !measured.source?.trim()||/^ALCO deterministic chart guardrail/i.test(measured.source)||
    !Number.isFinite(Date.parse(measured.retrievedAt))||Date.parse(measured.retrievedAt)>now.getTime()||
    latestSession(Date.parse(measured.retrievedAt),selection.symbol)!==measured.to||typeof data.summary!=='string'||!data.summary.trim()||data.summary.length>1900)
  throw denied('the retained measurement does not match the selected edition, level or settle date.');
 if(latestSession(now.getTime(),selection.symbol)!==measured.to)
  throw denied('a new equity session has completed. Review refreshed daily closes before starting this prediction.');
 const listing=listings?.(selection.symbol);
 if(listing?.status!=='reviewed'||listing.mic!==data.mic||listing.currency!==selection.currency)
  throw denied('review the matching listing in Stock Desk before predicting about its price.');
 const proof=priceReceiptProofSchema.parse({
  ...selection,recordId,recordRevision:object.revision,sourceId,sourceVersion:source.contentHash,
  sourceGeneration:member.generation,policyRevision:member.policyRevision,payloadSha256:sha(payload),
  mic:data.mic,reviewId:listing.reviewId,listingInstrumentId:listing.listingInstrumentId
 });
 return {proof,summary:data.summary};
}

export function requirePriceEvidence(store:Store,question:PredictionQuestion,now:Date,listings?:ListingDecisions){
 const requested=question.requiredPriceEvidence;
 if(!requested)return null;
 const {symbol,currency,edition,level,horizon,recordId}=requested;
 const displayLevel=(currency==='USD'?'$':currency+' ')+level;
 const yes='The closing price of '+symbol+' on the settle date (or the last trading day before it) is above '+displayLevel+'.';
 const no='That closing price is '+displayLevel+' or lower.';
 if(question.horizon.slice(0,10)!==horizon||question.outcomes.length!==2||
    (question.form!==undefined&&question.form!=='categorical')||
    !question.outcomes.some(outcome=>outcome.id==='yes'&&outcome.criterion===yes&&outcome.resolvingSourceKind==='reported closing price')||
    !question.outcomes.some(outcome=>outcome.id==='no'&&outcome.criterion===no&&outcome.resolvingSourceKind==='reported closing price'))
  throw denied('the question no longer matches the measured threshold and settle date.');
 const current=priceReceiptWitness(store,recordId,{symbol,currency,edition,level,horizon},now,listings);
 if(JSON.stringify(current.proof)!==JSON.stringify(requested))throw denied('the calculation, listing or permission edition changed.');
 const matches=[question.subjectId,...(question.relatedSubjectIds||[])].map(id=>({id,object:store.getWorldMemoryObject(id)}))
  .filter(({id,object})=>object?.id===id&&!object.deletedAt&&object.quarantineStatus==='clear'&&
    !['rejected','merged'].includes(object.reviewStatus)&&object.kind==='entity'&&object.subtype==='market_instrument'&&
    object.canonicalKey==='market-symbol:stock-desk:'+symbol&&object.metadata?.symbol===symbol&&
    ['public','internal'].includes(object.sensitivity));
 if(matches.length!==1)throw denied('include the reviewed '+symbol+' market instrument among the selected subjects.');
 return current;
}

/** Use exact membership rather than merely finding a matching citation in the pack. */
export function requirePricePack(pack:EvidencePack,proof:PriceReceiptProof){
 const subject=pack.subjects.find(item=>item.objectId===proof.recordId);
 const member=pack.members.find(item=>item.subjectId===proof.recordId&&item.sourceId===proof.sourceId);
 if(subject?.revisionAtFreeze!==proof.recordRevision||!member||
    member.sourceApp!=='predictions'||member.sourceKind!=='app_data'||
    member.revision.contentHash!==proof.sourceVersion||member.revision.payloadNamespace!=='saved-file-'+proof.sourceVersion||
    member.revision.payloadSha256!==proof.payloadSha256)
  throw denied('the exact calculation was excluded from the evidence pack. Check the evidence window and selection.');
}
