import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { worldMemoryPolicyRevision } from '../../../../features/unified-memory/runtime/worldMemoryEngine';
import type { WorldMemorySource } from '../../../../types/worldMemory';
import { sourcePolicyExpiry, intersectSourcePolicies, type SourcePolicy } from '../../adapter/sourcePolicy';

export const legacyPortfolioView = 'market-context:' + createHash('sha256').update(JSON.stringify({view:'portfolio'})).digest('hex');
const listId = 'wm_app_data_stock-desk-lists_';
export const personalLists = new Set([listId + 'holdings', listId + 'paper-account', listId + 'chart-drawings']);
export const personalMarketFloor:SourcePolicy = {
  sensitivity:'sensitive', modelProcessing:'local_only', exportPolicy:'restricted', piiClassification:'possible',
};

export function mayReadPersonalMarket(source:WorldMemorySource|null|undefined, app='stock-desk-lists', at=Date.now()) {
  if (!source || source.sourceApp!== 'stock-desk-lists' || !personalLists.has(source.id) ||
      source.deletedAt || source.quarantineStatus!=='clear' || !['sensitive','restricted'].includes(source.sensitivity)) return false;
  const policy = source.metadata.policyEnvelope as SourcePolicy|undefined;
  if (!policy || source.sensitivity!==policy.sensitivity || !Array.isArray(policy.allowedApplications) ||
      !policy.allowedApplications.includes(app) || !policy.approvedAt || !Number.isFinite(Date.parse(policy.approvedAt)) ||
      !['indefinite','30_days','1_year'].includes(String(policy.retention)) ||
      (policy.expiresAt!=null && !Number.isFinite(Date.parse(policy.expiresAt)))) return false;
  const expiry=sourcePolicyExpiry(policy);
  return !expiry || Date.parse(expiry)>at;
}

/** Historical portfolio snapshots were projected onto shared market symbols.
 * Leave the protected snapshot and its payload intact. Retire just the
 * membership derived from this specific view, keeping independently sourced
 * relationships, verified edits, shared instruments and receipts. */
function splitPortfolio(db:Database.Database, at:string) {
  const members=db.prepare(`SELECT DISTINCT o.id FROM intel_world_memory_object_sources os
    JOIN intel_world_memory_objects o ON o.id=os.object_id
    WHERE os.source_id=? AND os.role='promoted_from' AND os.extraction_method='stock-workspace-project'
      AND o.canonical_key GLOB 'market-symbol:stock-desk:*'`).all(legacyPortfolioView) as {id:string}[];
  const view='market-workspace:'+legacyPortfolioView.slice('market-context:'.length);
  const edges=db.prepare(`SELECT r.id FROM intel_world_memory_relations r
    WHERE r.source_object_id=(SELECT id FROM intel_world_memory_objects WHERE canonical_key=?)
      AND r.relation_type='mentions' AND r.origin_source_id=? AND r.deleted_at IS NULL AND
      json_extract(r.metadata_json,'$.basis')='explicit_snapshot_membership'`).all(view,legacyPortfolioView) as {id:string}[];
  for(const edge of edges){
    db.prepare('DELETE FROM intel_world_memory_relation_sources WHERE relation_id=? AND source_id=?').run(edge.id,legacyPortfolioView);
    const other=db.prepare('SELECT source_id FROM intel_world_memory_relation_sources WHERE relation_id=? LIMIT 1').get(edge.id) as {source_id:string}|undefined;
    db.prepare(`UPDATE intel_world_memory_relations SET origin_source_id=?,deleted_at=?,deleted_reason=?,updated_at=?,revision=revision+1
      WHERE id=?`).run(other?.source_id||null,other?null:at,other?null:'private_membership',at,edge.id);
  }
  for (const member of members) {
    db.prepare(`DELETE FROM intel_world_memory_object_sources WHERE object_id=? AND source_id=?
      AND role='promoted_from' AND extraction_method='stock-workspace-project'`).run(member.id,legacyPortfolioView);
    const alone=!db.prepare('SELECT 1 FROM intel_world_memory_object_sources WHERE object_id=? LIMIT 1').get(member.id);
    db.prepare(`UPDATE intel_world_memory_objects SET updated_at=?,revision=revision+1,
      deleted_at=CASE WHEN ? AND review_status='unreviewed' THEN ? ELSE deleted_at END,
      deleted_reason=CASE WHEN ? AND review_status='unreviewed' THEN 'private_membership' ELSE deleted_reason END
      WHERE id=? AND deleted_at IS NULL`).run(at,Number(alone),at,Number(alone),member.id);
  }
  return members.length+edges.length;
}

function upgradedPolicy(old:any, sensitivity:WorldMemorySource['sensitivity'], at:string) {
  try {
    if (!old || !old.approvedAt || !Number.isFinite(Date.parse(old.approvedAt)) ||
        !['indefinite','session','1_year','30_days'].includes(old.retention) ||
        (old.expiresAt!=null && !Number.isFinite(Date.parse(old.expiresAt)))) throw Error('Incomplete grant');
    return {...old,...intersectSourcePolicies(old,{sensitivity},personalMarketFloor),
      allowedApplications:Array.isArray(old.allowedApplications)?old.allowedApplications:[]};
  } catch {
    return {version:1 as const, sensitivity:'restricted' as const, modelProcessing:'prohibited' as const,
      exportPolicy:'prohibited' as const, piiClassification:'confirmed' as const, allowedApplications:[],
      approvedAt:at, approvedBy:'server_policy_v1', retention:'indefinite' as const, expiresAt:at};
  }
}

/** Old builds saved personal lists and a transient public-looking
 * portfolio view. Restrict the original grants in place. Bounded primary key
 * lookups, no catalog scan, no payload copying and no new application grants.
 * Include trashed rows to keep their policy intact on a later restore. */
export function protectPersonalMarkets(db:Database.Database) {
  const keys = [...personalLists,legacyPortfolioView];
  const rows = db.prepare(`SELECT id, source_app, scope_key, sensitivity, metadata_json
    FROM intel_world_memory_sources WHERE id IN (${keys.map(()=>'?').join(',')}) AND
    (sensitivity NOT IN ('sensitive','restricted') OR
     coalesce(json_extract(metadata_json,'$.policyEnvelope.modelProcessing'),'allowed')='allowed' OR
     coalesce(json_extract(metadata_json,'$.policyEnvelope.exportPolicy'),'allowed')='allowed')`);
  if (!rows.get(...keys) && !db.prepare('SELECT 1 FROM intel_world_memory_sources WHERE id=?').get(legacyPortfolioView)) return;
  db.transaction(() => {
    const at = new Date().toISOString();
    const detached=splitPortfolio(db,at);
    const selected = rows.all(...keys) as PersonalRow[];
    for (const row of selected) protectOriginal(db,row,at);
    if (detached) {
      const receipt='private-membership-'+randomUUID();
      db.prepare(`INSERT INTO intel_world_memory_mutation_audit
        (id,request_id,producer_id,action,target_type,target_id,before_revision,after_revision,payload_hash,created_at)
        VALUES(?,?,?,'policy_reclassification','source',?,NULL,NULL,?,?)`)
        .run('wm_audit_'+randomUUID(),receipt,'private-membership-v1',legacyPortfolioView,
          createHash('sha256').update(String(detached)).digest('hex'),at);
    }
    if (selected.length || detached) db.prepare('UPDATE intel_world_memory_graph_revision_cache SET value=value+1 WHERE id=1').run();
  })();
}

type PersonalRow = {id:string;source_app:string;scope_key:string;sensitivity:WorldMemorySource['sensitivity'];metadata_json:string};
function protectOriginal(db:Database.Database, row:PersonalRow, at:string){
  const metadata = JSON.parse(row.metadata_json);
  const old = metadata.policyEnvelope;
  const floor=upgradedPolicy(old,row.sensitivity,at);
  const next = row.source_app==='alerts' ? {...floor,modelProcessing:'prohibited' as const,exportPolicy:'prohibited' as const,
    allowedApplications:floor.allowedApplications.filter((app:string)=>app==='alerts')}:row.id===listId+'chart-drawings'
    ? {...floor,allowedApplications:floor.allowedApplications.filter((app:string)=>app==='stock-desk-lists')} : floor;
  const policyRevision = worldMemoryPolicyRevision({sourceApp:row.source_app,scopeKey:row.scope_key,
    sensitivity:next.sensitivity,policy:next,createdAt:next.approvedAt});
  const receipt = 'private-market-' + randomUUID();
  metadata.policyEnvelope = next;
  metadata.worldMemoryDelivery = {...metadata.worldMemoryDelivery,policyRevision};
  metadata.policyHistory = [...(Array.isArray(metadata.policyHistory)?metadata.policyHistory:[]),
    {migration:'personal-markets-v1',receiptId:receipt,action:'apply',at,before:old,priorSensitivity:row.sensitivity}];
  db.prepare('UPDATE intel_world_memory_sources SET sensitivity=?,metadata_json=?,updated_at=? WHERE id=?')
    .run(next.sensitivity,JSON.stringify(metadata),at,row.id);
  db.prepare('UPDATE intel_world_memory_source_lifecycle SET policy_revision=?,updated_at=? WHERE source_id=?')
    .run(policyRevision,at,row.id);
  // Only the owner's record may be relabelled. An instrument that happens
  // to occur in the list does not become someone's private asset.
  db.prepare(`UPDATE intel_world_memory_objects SET sensitivity=?,revision=revision+1,updated_at=?
    WHERE canonical_key IN (?,?) AND sensitivity IN ('internal','public')`)
    .run(next.sensitivity,at,'source-record:'+row.id,'market-workspace:'+row.id.slice('market-context:'.length));
  db.prepare(`INSERT INTO intel_world_memory_mutation_audit
    (id,request_id,producer_id,action,target_type,target_id,before_revision,after_revision,payload_hash,created_at)
    VALUES(?,?,?,'policy_reclassification','source',?,NULL,NULL,?,?)`)
    .run('wm_audit_'+randomUUID(),receipt,'personal-markets-v1',row.id,policyRevision,at);
}

type PriorAlert={content?:{data?:{personal?:{signals?:Array<{id:string}>};judgement?:{reason?:string;matters?:string}}}};
export function hasPrivateMarketTie(value:unknown) {
  const data=(value as PriorAlert)?.content?.data;
  const signals=data?.personal?.signals;
  return (Array.isArray(signals)&&signals.some(signal=>signal?.id==='you-hold'||signal?.id==='you-watch')) ||
    /\byou (?:own|hold|are invested in)\b|\byour (?:holdings?|positions?|portfolio|watch\s?list)\b/i.test(
      (data?.judgement?.reason||'')+' '+(data?.judgement?.matters||''));
}

/** A prior build embedded personal ranking in some ordinary saved alerts.
 * Route only the affected originals to local review, preserving their raw
 * historical bodies. One pass by app-data primary key, never the news table. */
export function protectPriorAlertReasons(db:Database.Database,read:(id:string,namespace:string)=>unknown) {
  const find=db.prepare(`SELECT id, source_app, scope_key, sensitivity,metadata_json,content_hash
    FROM intel_world_memory_sources INDEXED BY sqlite_autoindex_intel_world_memory_sources_1
    WHERE id GLOB 'wm_app_data_alerts_*' AND id>? AND source_app='alerts'
      AND coalesce(json_extract(metadata_json,'$.personalListFree'),0)<>1
      AND (sensitivity IN ('public','internal') OR
        coalesce(json_extract(metadata_json,'$.policyEnvelope.modelProcessing'),'allowed')<>'prohibited' OR
        coalesce(json_extract(metadata_json,'$.policyEnvelope.exportPolicy'),'allowed')<>'prohibited')
    ORDER BY id LIMIT 32`);
  let after='',count=0;
  const at=new Date().toISOString();
  for(;;){
    const rows=find.all(after) as (PersonalRow&{content_hash:string})[];
    if(!rows.length)break;
    for(const row of rows){
      after=row.id;
      let body:unknown;
      try {body=read(row.id,'saved-file-'+row.content_hash);} catch {body=null;}
      if(body && !hasPrivateMarketTie(body))continue;
      protectOriginal(db,row,at);
      count++;
    }
  }
  if(count)db.prepare('UPDATE intel_world_memory_graph_revision_cache SET value=value+1 WHERE id=1').run();
  return count;
}
