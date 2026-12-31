import type Database from 'better-sqlite3';
import {deskDisplayAudience,deskLeaseMs,deskViewSchema,filingFactsSchema,type DeskSelection,type DeskPreview,type DeskView} from '../../../shared/deskDocument';
import {worldMemoryPolicyRevision} from '../../../features/unified-memory/runtime/worldMemoryEngine';
import {sourcePolicyExpiry} from '../adapter/sourcePolicy';
import type {WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import type {WorldMemoryReadService} from './worldMemoryReadService';
import {verifySportsGraphSelection} from './sportsGraphRead';
import {deskDigest} from './sources/deskFilingFacts';
import {canonicalObjectId} from './identity/canonicalObjectId';

export function requireDesk(value:unknown):asserts value{
  if(!value)throw Error('Desk observation or document permission changed.');
}
type Pin={sourceId:string;objectId:string;revision:number;contentRevision:string;policyRevision:string;generation:number};
function checkedSource(db:Database.Database,store:IntelRuntimeStore,pin:Pin,sports:boolean){
  const item=db.prepare(`SELECT s.id FROM intel_world_memory_sources s
    JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id
    WHERE s.id=? AND s.content_hash=? AND l.content_revision=s.content_hash AND l.policy_revision=?
      AND l.state='live' AND l.generation=? AND s.sensitivity='public' AND s.deleted_at IS NULL
      AND s.quarantine_status='clear' AND s.project_id IS NULL AND s.dataset_id IS NULL
      AND length(CAST(s.metadata_json AS BLOB))<=131072
      AND EXISTS(SELECT 1 FROM intel_world_memory_object_sources
        WHERE object_id=? AND source_id=s.id)`).get(pin.sourceId,pin.contentRevision,pin.policyRevision,pin.generation,pin.objectId);
  requireDesk(item);
  const source=store.getWorldMemorySourceById(pin.sourceId);
  requireDesk(source&&source.sourceApp===(sports?'global-feed':'stock-desk')&&source.originClass==='raw_observation'&&
    source.scopeKey===(sports?'sports-desk':'stock-desk')&&source.sourceKind===(sports?'feed_item':'market_context'));
  const meta=source.metadata,delivery=meta.worldMemoryDelivery as Record<string,unknown>,p=meta.policyEnvelope as WorldMemoryPolicyEnvelope;
  requireDesk(delivery?.producerId===(sports?'sports-desk-intake':'stock-filings-intake')&&
    delivery.contentRevision===pin.contentRevision&&delivery.policyRevision===pin.policyRevision&&delivery.generation===pin.generation&&
    meta.basis===(sports?'sports_provider_listing':'sec_xbrl_facts')&&
    !meta.parentRecords&&!meta.parentRecordPins&&!meta.parentSourceIds&&!meta.originalId&&!meta.originalIds&&
    !meta.privatePositions&&!meta.privateTurn&&!meta.accountId&&!meta.packetId&&!meta.mapParent&&
    p?.version===1&&p.approvedBy==='server_policy_v1'&&p.sensitivity==='public'&&Number.isFinite(Date.parse(p.approvedAt))&&
    p.retention==='indefinite'&&p.expiresAt==null&&!sourcePolicyExpiry(p)&&Array.isArray(p.allowedApplications)&&
    p.allowedApplications.includes(deskDisplayAudience)&&p.allowedApplications.includes(source.sourceApp)&&
    worldMemoryPolicyRevision({scopeKey:source.scopeKey,sourceApp:source.sourceApp,sensitivity:source.sensitivity,
      policy:p,createdAt:p.approvedAt})===pin.policyRevision);
  return meta;
}

function filing(db:Database.Database,store:IntelRuntimeStore,selection:Extract<DeskSelection,{profile:'sec-filed-facts-v1'}>){
  const {pin}=selection;
  const meta=checkedSource(db,store,pin,false);
  const object=store.getWorldMemoryObjectIdentity(pin.objectId);
  requireDesk(object?.id===pin.objectId&&object.canonicalKey==='sec-financials:'+meta.cik&&
    canonicalObjectId(object.canonicalKey)===pin.objectId&&object.kind==='evidence'&&object.subtype==='sec_financials'&&
    object.sensitivity==='public'&&object.revision===pin.revision&&!object.deletedAt&&
    !object.projectId&&!object.datasetId&&!object.metadata.parentRecords&&!object.metadata.privateTurn&&
    object.quarantineStatus==='clear'&&['verified','unreviewed'].includes(object.reviewStatus)&&
    object.metadata.originSourceId===pin.sourceId&&object.metadata.newestAccession===meta.newestAccession);
  const body=filingFactsSchema.parse(meta.deskFacts);
  requireDesk(body.cik===meta.cik&&body.newest===meta.newestAccession&&pin.sourceId==='sec-xbrl:'+body.cik+':'+body.newest&&
    meta.deskFactsHash===pin.factsHash&&deskDigest(body)===pin.factsHash);
  const matches=body.facts.filter(f=>f.view===selection.view&&f.metric===selection.metric&&f.end===selection.end);
  requireDesk(matches.length===1);
  return deskViewSchema.parse({profile:selection.profile,cik:body.cik,sourceId:pin.sourceId,fact:matches[0],review:object.reviewStatus});
}

/** One source-specific worker read, bracketed by fresh reader-independent
 * checks. No lookup by symbol, graph node, old citation or current title. */
export async function readDeskDocument(db:Database.Database,store:IntelRuntimeStore,reads:Pick<WorldMemoryReadService,'sportsGraphSelection'>,
  selection:DeskSelection,signal:AbortSignal):Promise<DeskPreview>{
  signal.throwIfAborted();
  let expiresAt=Date.now()+deskLeaseMs,view:DeskView;
  if(selection.profile==='sports-panels-v1'){
    const {receipt}=selection;
    const check=()=>store.withWorldMemoryReadSnapshot(()=>{
      for(const pin of receipt.sections)checkedSource(db,store,pin,true);
      return verifySportsGraphSelection(store,receipt);
    });
    check();
    const result=await reads.sportsGraphSelection(receipt,signal);
    signal.throwIfAborted();
    const current=check();
    const panels=receipt.sections.filter(s=>s.slot!=='listing'),root=receipt.sections.find(s=>s.slot==='listing')!;
    requireDesk(result.objectId===receipt.objectId&&result.revision===receipt.revision&&
      result.rootSourceId===root.sourceId&&result.rootCheckedAt===root.checkedAt&&
      result.rootReviewStatus===current.rootReviewStatus&&result.exportPolicy===current.exportPolicy&&
      result.panels.length===panels.length&&result.panels.every((p,i)=>p.slot===panels[i].slot&&p.checkedAt===panels[i].checkedAt&&
        p.sourceId===panels[i].sourceId&&p.rows.length>0));
    expiresAt=Math.min(expiresAt,result.expiresAt);
    view=deskViewSchema.parse({profile:selection.profile,title:result.name,checkedAt:result.rootCheckedAt,
      rootSource:result.rootSourceId,review:current.rootReviewStatus,panels:result.panels});
  }else{
    // The SEC receipt is bounded structured source metadata. There is no
    // attachment, unbounded query, external market call or price workspace.
    view=store.withWorldMemoryReadSnapshot(()=>filing(db,store,selection));
  }
  requireDesk(expiresAt>Date.now()&&Buffer.byteLength(JSON.stringify(view))<=256*1024);
  return {view,digest:deskDigest([selection,view]),expiresAt};
}
