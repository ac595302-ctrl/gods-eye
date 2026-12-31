import type {WorldMemoryObject,WorldMemorySource,WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';
import type {NewsReference} from '../../../shared/newsHandoff';
import {sourcePolicyExpiry} from './sourcePolicy';

const privateContext=(metadata:Record<string,unknown>)=>Boolean(metadata.privateTurn||metadata.deskScope||metadata.deskPermits||
    [metadata.parentRecords,metadata.parentRecordIds,metadata.parentRecordPins].some(value=>value!=null&&(!Array.isArray(value)||value.length)));

export function liveReaderObject(object:Pick<WorldMemoryObject,'deletedAt'|'quarantineStatus'|'reviewStatus'|'sensitivity'|'metadata'>|null|undefined) {
  return Boolean(object&&!object.deletedAt&&object.quarantineStatus==='clear'&&object.reviewStatus!=='rejected'&&
    ['public','internal'].includes(object.sensitivity)&&!privateContext(object.metadata));
}
/** The existing Global Feed public-News Reader path is a shared producer-owned
 * surface. A generic source's Global Feed grant alone never conveys this right. */
export function liveReaderNewsSource(source:WorldMemorySource|null|undefined,reference:NewsReference,purpose:'display'|'model') {
  if(!source||source.deletedAt||source.quarantineStatus!=='clear'||source.sensitivity!=='public'||source.sourceApp!=='global-feed'||
     source.sourceKind!=='feed_item'||source.metadata.canonicalArticleId!==reference.articleId||source.metadata.canonicalRevisionId!==reference.revisionId||
     privateContext(source.metadata))return false;
  const policy=source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope|undefined;
  if(!policy||policy.version!==1||policy.approvedBy!=='server_policy_v1'||policy.sensitivity!=='public'||
     !Number.isFinite(Date.parse(policy.approvedAt))||!Array.isArray(policy.allowedApplications)||
     !policy.allowedApplications.some(app=>app==='global-feed'||app==='article-reader')||
     !['30_days','1_year','indefinite'].includes(policy.retention)||policy.expiresAt!=null&&!Number.isFinite(Date.parse(policy.expiresAt))||
     purpose==='model'&&policy.modelProcessing!=='allowed')return false;
  const expiry=sourcePolicyExpiry(policy);
  return !expiry||Date.parse(expiry)>Date.now();
}
