import type {WorldMemoryObject,WorldMemorySource,WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';
import {sourcePolicyExpiry} from '../../../platform/memory/adapter/sourcePolicy';
import {approvedPolicyRevision} from './worldMemoryEngine';

export type SourceExportHost='files'|'neural-map';
type Payload={namespace:string;sha256:string;byteSize:number};
type Details=Pick<WorldMemoryObject,'id'|'revision'|'canonicalKey'|'metadata'|'reviewStatus'|'deletedAt'|'quarantineStatus'|'sensitivity'|'projectId'|'datasetId'>;
const digest=/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/;
const delegated=['privateTurn','privateOriginal','privatePositions','accountId','deskPermits','deskScope','linkedSituationAlert',
 'parentRecords','parentRecordIds','parentRecordPins','parentSourceIds','sourceRecords','mapParent','originalId','originalIds','retainedPayloadOriginalId'];
const supported=(meta:Record<string,unknown>)=>meta&&delegated.every(k=>meta[k]==null||meta[k]===false);

// The client uses this for presentation only. The writer independently derives
// the same fields from current rows at release, including any dated approval.
export function selectedSourceOffer(o:Details,s:WorldMemorySource|null|undefined,host:SourceExportHost,rows:Payload[],now=Date.now()){
 if(!o||!s||o.deletedAt||s.deletedAt||o.quarantineStatus!=='clear'||s.quarantineStatus!=='clear'||
    !['verified','unreviewed'].includes(o.reviewStatus)||!['public','internal'].includes(o.sensitivity)||
    !['public','internal'].includes(s.sensitivity)||!supported(o.metadata)||!supported(s.metadata)||
    o.projectId||o.datasetId||s.projectId||s.datasetId||!digest.test(s.contentHash)||
    !Number.isSafeInteger(o.revision)||!Number.isFinite(Date.parse(s.updatedAt))||
    ['gmail','external-apps','stock-desk','stock-desk-lists'].includes(s.sourceApp)||
    s.metadata.basis==='sports_provider_listing'||o.metadata.feature==='sports-desk')return null;
 const m=o.metadata,a=s.metadata,p=a.policyEnvelope as WorldMemoryPolicyEnvelope|undefined;
 if((m.originSourceId??m.provenanceSourceId)!==s.id||m.librarySourceRevision!=null&&m.librarySourceRevision!==s.contentHash||
    m.canonicalRevisionId!=null&&m.canonicalRevisionId!==a.canonicalRevisionId||
    m.canonicalArticleId!=null&&m.canonicalArticleId!==a.canonicalArticleId)return null;
 if(!p||p.version!==1||p.approvedBy!=='server_policy_v1'||p.sensitivity!==s.sensitivity||
    p.exportPolicy!=='allowed'||!Array.isArray(p.allowedApplications)||!p.allowedApplications.includes(host)||
    !p.allowedApplications.every(v=>typeof v==='string'&&v.length>0&&v.length<=120)||
    !['allowed','local_only','prohibited'].includes(p.modelProcessing)||!['30_days','1_year','indefinite'].includes(p.retention)||
    !['none','possible','confirmed','unknown'].includes(p.piiClassification)||
    !Number.isFinite(Date.parse(p.approvedAt))||Date.parse(p.approvedAt)>now||
    p.expiresAt!=null&&!Number.isFinite(Date.parse(p.expiresAt)))return null;
 const expiry=sourcePolicyExpiry(p);
 if(expiry&&Date.parse(expiry)<=now)return null;
 const d=a.worldMemoryDelivery as Record<string,unknown>|undefined;
 const current={sourceApp:s.sourceApp,scopeKey:s.scopeKey,sensitivity:s.sensitivity,createdAt:p.approvedAt};
 let revision:string;
 try{
  const approved=approvedPolicyRevision(current,p,d?.policyRevision);
  if(!approved)return null;
  revision=approved;
 }catch{return null;}
 if(d!=null&&(d.policyRevision!==revision||d.contentRevision!==s.contentHash||
    typeof d.generation!=='number'||!Number.isSafeInteger(d.generation)||d.generation<0))return null;
 const pin={host,objectRevision:o.revision,sourceId:s.id,contentHash:s.contentHash,sourceUpdatedAt:s.updatedAt,
   generation:d?.generation??null,policyRevision:revision,approvedAt:p.approvedAt,expiresAt:expiry};
 const namespace=m.payloadNamespace;
 const bound=s.sourceKind==='app_data'
  ? o.canonicalKey==='source-record:'+s.id&&m.librarySourceRevision===s.contentHash&&namespace==='saved-file-'+s.contentHash
  : namespace===a.payloadNamespace;
 const payload=d&&bound&&typeof namespace==='string'&&/^[-a-z0-9]{1,80}$/.test(namespace)&&!namespace.startsWith('large-')
  ?rows.find(r=>r.namespace===namespace&&/^[a-f0-9]{64}$/.test(r.sha256)&&
    Number.isSafeInteger(r.byteSize)&&r.byteSize>0&&r.byteSize<=1024*1024):undefined;
 return {pin,payload:payload&&{namespace:payload.namespace,sha256:payload.sha256,byteSize:payload.byteSize}};
}
