import {sportsReviewCitation} from './sportsReviewProjection';
import {createHash} from 'node:crypto';
import type {IntelRuntimeStore} from '../intelRuntimeStore';
import {sectionUnavailable} from './sportsSections';

const hash=(data:unknown)=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const key=/^sports:[A-Z0-9]{2,8}:(?:match|team|scoreboard):(?:\d{1,18}|board):(?:current|\d{4}-\d{2}-\d{2}):[a-f0-9]{64}(:home:identity|:away:identity)?$/;
export const sportsObservationNamespace='sports-ask-v2';
export function sportsCitationIdentity(remoteId:string,coverage:string){
  const parsed=key.exec(remoteId);
  return parsed&&coverage===(parsed[1]?'qualified_sports_identity':'qualified_sports_snapshot')
    ?hash([sportsObservationNamespace,remoteId]):null;
}

// A cited Ask observation has its own acquisition and scope. It is never
// resolved through the latest event, team section, article refresh or URL.
export function inspectSportsCitation(store:IntelRuntimeStore,remoteId:string,reuse?:'intel-search'|'global-feed'){
  const coverage=remoteId.endsWith(':identity')?'qualified_sports_identity':'qualified_sports_snapshot';
  const identity=sportsCitationIdentity(remoteId,coverage);
  if(!identity)throw sectionUnavailable();
  const objectId='wmobj_research_'+identity.slice(0,32);
  return store.withWorldMemoryReadSnapshot(()=>{
    const object=store.getWorldMemoryObjectIdentity(objectId);
    if(!object||object.id!==objectId||object.canonicalKey!=='retained-research:'+identity||
      object.subtype!=='research_source_receipt'||object.metadata.observationKey!==remoteId||
      object.metadata.coverage!==coverage||object.deletedAt||object.quarantineStatus!=='clear'||
      !['unreviewed','verified'].includes(object.reviewStatus)||object.sensitivity!=='internal'||
      object.metadata.privateTurn||object.metadata.parentRecords)throw sectionUnavailable();
    const revision=String(object.metadata.retainedContentHash);
    if(!/^[a-f0-9]{64}$/.test(revision))throw sectionUnavailable();
    const ingress=store.getWorldMemoryIngressReceipt('research:'+identity.slice(0,32)+':'+revision);
    const [parent]=store.parentRecordPolicies([objectId],{completeSourceBudget:1});
    if(!ingress||ingress.status!=='completed'||ingress.producerId!=='research-source-retain'||
       !parent?.live||parent.objectId!==objectId||parent.revision!==object.revision||parent.sources.length!==1)throw sectionUnavailable();
    const [{sourceId,version,policy,generation,policyRevision}]=parent.sources;
    if(sourceId!=='wm_research_'+identity.slice(0,24)+'_'+revision.slice(0,24)||
      (ingress.sourceId||ingress.sourceIds[0])!==sourceId||generation!==ingress.generation||
      ingress.contentRevision!==version||policyRevision!==ingress.policyRevision||
      policy.version!==1||policy.approvedBy!=='server_policy_v1'||policy.sensitivity!=='internal'||
      !Number.isFinite(Date.parse(String(policy.approvedAt)))||policy.retention!=='indefinite'||policy.expiresAt!=null||
      !Array.isArray(policy.allowedApplications)||!policy.allowedApplications.includes('files')||
      (reuse&&(!policy.allowedApplications.includes(reuse)||policy.modelProcessing!=='allowed')))throw sectionUnavailable();
    const source=store.getWorldMemorySourceById(sourceId);
    if(!source||source.sourceApp!=='research'||source.sensitivity!=='internal'||source.metadata.observationKey!==remoteId||
      source.metadata.retainedContentHash!==revision||source.metadata.coverage!==coverage||
      source.metadata.privateTurn||source.metadata.parentRecords)throw sectionUnavailable();
    const content=store.readStructuredMemoryPayload(sourceId,sportsObservationNamespace) as {
      title:string;publishedAt:string;coverage:string;excerpt:string}|null;
    if(!content||hash(content)!==revision||content.coverage!==coverage||typeof content.excerpt!=='string'||
       !Number.isFinite(Date.parse(content.publishedAt)))throw sectionUnavailable();
    const result=JSON.parse(content.excerpt);
    if(coverage==='qualified_sports_snapshot'&&(!result.data||result.capturedAt!==Date.parse(content.publishedAt)))throw sectionUnavailable();
    const observations=[{name:content.title.slice(0,500),sourceId,section:coverage==='qualified_sports_snapshot'?'Provider snapshot':'Team identity',
      checkedAt:content.publishedAt,description:coverage==='qualified_sports_snapshot'&&typeof result.note==='string'?result.note.slice(0,4000):'Provider team identity',
      panels:sportsReviewCitation(coverage==='qualified_sports_snapshot'?remoteId.split(':')[2]:'identity',
        coverage==='qualified_sports_snapshot'?result.data:result,remoteId.split(':')[1]).map(panel=>({
          ...panel,sourceId,checkedAt:content.publishedAt,
      }))}];
    return {objectId,revision:object.revision,observations,sportsCitation:remoteId};
  });
}
