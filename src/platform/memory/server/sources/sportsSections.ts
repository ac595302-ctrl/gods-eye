import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { sourcePolicyExpiry, type SourcePolicy } from '../../adapter/sourcePolicy';
import { canonicalObjectId } from '../identity/canonicalObjectId';
import { synchronizeEntitySearchAliases } from '../identity/entityIdentity';

type DB = Database.Database;
type Data = Record<string, unknown>;
export type SportsSlot = 'league' | 'listing' | 'event' | 'summary' | 'profile' | 'roster' | 'statistics' | 'schedule' | `schedule-${number}`;
export type SportsSection = {
  key: string; slot: SportsSlot; checkedAt: string; requestedAt: string; hash: string; payloadHash: string;
  name: string; description: string; fields: Data; links: number;
};
export type SportsProof = {
  sourceId: string; generation: number; contentRevision: string; policyRevision: string;
  slot: SportsSlot; checkedAt: string; objectId: string; revision: number; hash: string;
};
// Event and listing are independent observations. A new score, a party
// change, a restore or policy revision invalidates an older summary even
// if none of the scorer names or numbers changed.
type SectionEdition=Omit<SportsProof,'revision'|'objectId'|'checkedAt'>;
export function summaryEdition(sections:readonly SectionEdition[]):string {
  const pins=['event','listing'].map(slot=>{
    const p=sections.find(value=>value.slot===slot);
    if(!p)throw sectionUnavailable();
    return [p.slot,p.sourceId,p.generation,p.contentRevision,p.policyRevision,p.hash];
  });
  return sportsDigest(pins);
}
type Candidate = {
  id: string; source_app: string; scope_key: string; source_kind: string; sensitivity: string;
  metadata_json: string; content_hash: string; provenance_json: string; generation: number;
  policy_revision: string; content_revision: string; state: string; revision: number;
  project_id?: string; dataset_id?: string; publicReceipt: number;
};
export const sportsDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const sectionPrefix = (key: string, slot: SportsSlot) => `sports-desk:v2:${canonicalObjectId(key)}:${slot}:`;
export const sectionUnavailable = () => Object.assign(Error('The Sports Desk record or its original evidence is unavailable.'), { statusCode: 409 });

/** Source IDs place each section in a contiguous range of the existing
 * (object_id, source_id, role) index. The common case reads one compact
 * contribution. No global index build or article-body reads at startup. */
export const sportsHeadQuery = `SELECT s.id,s.source_app,s.scope_key,s.source_kind,s.sensitivity,s.metadata_json,
    s.content_hash,s.project_id,s.dataset_id,c.provenance_json,l.generation,l.content_revision,l.policy_revision,l.state,
    o.revision,(s.deleted_at IS NULL AND s.quarantine_status='clear' AND b.status='completed'
      AND b.producer_id='sports-desk-project' AND p.sha256=CASE WHEN json_valid(c.provenance_json)
      THEN json_extract(c.provenance_json,'$.section.payloadHash') END) AS publicReceipt
  FROM intel_world_memory_object_sources c
  JOIN intel_world_memory_objects o ON o.id=c.object_id
  JOIN intel_world_memory_sources s ON s.id=c.source_id
  LEFT JOIN intel_world_memory_source_lifecycle l ON l.source_id=c.source_id
  LEFT JOIN intel_world_memory_payloads p ON p.source_id=c.source_id AND p.namespace='sports-v2'
  LEFT JOIN intel_world_memory_staging_batches b ON b.id=CASE WHEN json_valid(c.provenance_json)
    THEN json_extract(c.provenance_json,'$.promotionBatchId') END
  WHERE c.object_id=? AND c.source_id>=? AND c.source_id<? AND c.role='promoted_from'
    AND c.extraction_method='sports-desk-project' AND o.canonical_key=? AND o.deleted_at IS NULL
    AND o.review_status<>'rejected' AND o.quarantine_status='clear'
  ORDER BY c.source_id DESC LIMIT ?`;
function candidate(row: Candidate, key: string, slot: SportsSlot) {
  if (!row.publicReceipt || row.state !== 'live' || row.source_app !== 'global-feed' || row.source_kind !== 'feed_item'
    || row.scope_key !== 'sports-desk' || row.sensitivity !== 'public' || row.project_id || row.dataset_id) return null;
  const metadata = JSON.parse(row.metadata_json);
  const { producerId, section, policyHash, promotionBatchId } = JSON.parse(row.provenance_json) as { producerId:string; section:SportsSection; policyHash:string; promotionBatchId:string };
  const delivery = metadata.worldMemoryDelivery;
  const policy = metadata.policyEnvelope as SourcePolicy & {version?:number;approvedBy?:string};
  if (producerId !== 'sports-desk-project' || section?.key !== key || section.slot !== slot
    || delivery?.producerId !== 'sports-desk-intake' || metadata.sectionHash !== section.hash
    || !row.id.endsWith(':' + section.hash) || row.content_revision !== row.content_hash
    || row.content_revision !== delivery.contentRevision || row.policy_revision !== delivery.policyRevision
    || row.generation !== delivery.generation || !policy || policyHash !== sportsDigest(policy)
    || policy.version!==1 || policy.approvedBy!=='server_policy_v1' || policy.sensitivity!=='public'
    || !['indefinite','1_year','30_days'].includes(String(policy.retention))
    || (policy.expiresAt!=null && !Number.isFinite(Date.parse(policy.expiresAt))) || !Number.isFinite(Date.parse(String(policy.approvedAt)))
    || !Array.isArray(policy.allowedApplications) || !policy.allowedApplications.includes('global-feed')) return null;
  const expiry = sourcePolicyExpiry(policy);
  if (expiry && !(Date.parse(expiry) > Date.now())) return null;
  const proof: SportsProof = { sourceId: row.id, slot, objectId: canonicalObjectId(key), revision: row.revision,
    generation: row.generation, contentRevision: row.content_revision, policyRevision: row.policy_revision,
    checkedAt: section.checkedAt, hash: section.hash };
  return { section, proof, promotionBatchId };
}

// Check the identities from the accepted section. Replacing a home
// participant with a third team does not change a count of three.
function requireSportsLinks(db:DB,section:SportsSection,proof:SportsProof,promotionBatchId:string){
  const match=/^sports-(match|team|athlete):espn:([^:]+):[^:]+$/.exec(section.key);
  if(!match)throw sectionUnavailable();
  const [,kind,endpoint]=match;
  const league=canonicalObjectId('sports-league:espn:'+endpoint);
  const expected=new Set<string>();
  const signature=(from:string,type:string,to:string,side?:string|null)=>JSON.stringify([from,type,to,side??null]);
  const team=(id:unknown)=>{
    if(typeof id!=='string'||!id||id.length>64)throw sectionUnavailable();
    return canonicalObjectId('sports-team:espn:'+endpoint+':'+id);
  };
  if(kind==='match'&&section.slot==='listing'){
    expected.add(signature(proof.objectId,'part_of',league));
    const sides=section.fields.sides as {home:string;away:string}|undefined;
    if(sides)for(const side of ['home','away'] as const)
      expected.add(signature(team(sides[side]),'participates_in',proof.objectId,side));
  }else if(kind==='team'&&section.slot==='listing')expected.add(signature(proof.objectId,'member_of',league));
  else if(kind==='athlete'&&section.slot==='profile')
    expected.add(signature(proof.objectId,'member_of',team((section.fields.listedTeam as {id?:unknown}|undefined)?.id)));
  if(!expected.size||expected.size!==section.links)throw sectionUnavailable();
  const rows=db.prepare(`SELECT r.source_object_id AS src,r.target_object_id AS dst,r.relation_type AS type,
    r.id,r.revision,r.status,
    CASE WHEN r.relation_type='participates_in' THEN (r.validation_status='valid' AND r.epistemic_status='asserted'
      AND r.relation_key='directed:'||r.source_object_id||':participates_in:'||r.target_object_id
      AND json_extract(rs.provenance_json,'$.sourceApp')='global-feed'
      AND json_extract(rs.provenance_json,'$.validationStatus')='valid'
      AND json_extract(rs.provenance_json,'$.epistemicStatus')='asserted'
      AND json_extract(rs.provenance_json,'$.promotionBatchId')=?) END AS participant,
    json_extract(rs.provenance_json,'$.side') AS side
    FROM intel_world_memory_relation_sources rs INDEXED BY idx_world_memory_relation_sources_source
    CROSS JOIN intel_world_memory_relations r ON r.id=rs.relation_id
    CROSS JOIN intel_world_memory_objects a ON a.id=r.source_object_id
    CROSS JOIN intel_world_memory_objects b ON b.id=r.target_object_id
    WHERE rs.source_id=? AND r.deleted_at IS NULL AND r.status IN ('draft','verified') AND r.direction='directed'
      AND r.quarantine_status='clear' AND r.epistemic_status NOT IN ('rejected','disputed','superseded')
      AND json_extract(rs.provenance_json,'$.basis')='sports_listing_v2'
      AND a.deleted_at IS NULL AND a.quarantine_status='clear' AND a.review_status IN ('unreviewed','verified')
      AND b.deleted_at IS NULL AND b.quarantine_status='clear' AND b.review_status IN ('unreviewed','verified')
    LIMIT 4`).all(promotionBatchId??null,proof.sourceId) as {
      src:string;type:string;dst:string;side:string|null;id:string;revision:number;status:string;participant:number|null;
    }[];
  if(rows.length!==expected.size||!rows.every(r=>expected.delete(signature(r.src,r.type,r.dst,r.side))))throw sectionUnavailable();
  // Only this listing's contribution. Never return an aggregated relation label or evidence.
  return rows.filter(r=>r.type==='participates_in'&&r.participant===1);
}

export function sportsHead(db: DB, key: string, slot: SportsSlot, repair = false) {
  const prefix = sectionPrefix(key, slot);
  const rows = db.prepare(sportsHeadQuery).iterate(canonicalObjectId(key), prefix, prefix + '~', key, repair ? 16 : 1) as IterableIterator<Candidate>;
  let found=false;
  for (const row of rows) {
    found=true;
    try {
      const head = candidate(row, key, slot);
      if (head) {
        const {section,proof,promotionBatchId}=head;
        const participants=!repair&&section.links?requireSportsLinks(db,section,proof,promotionBatchId):[];
        return {section,proof,participants};
      }
    } catch { /* Legacy or damaged contributions carry no authority. */ }
  }
  if (found && !repair) throw sectionUnavailable();
  return null;
}

// The newest revision may be a tombstone. Never use an older surviving
// receipt to justify a late response, or replay a removed observation.
export function sportsWriteBase(db: DB, key:string, slot:SportsSlot, hash:string, requestedAt:string) {
  const prefix=sectionPrefix(key,slot);
  const last=db.prepare(`SELECT l.source_id,l.state,CASE WHEN json_valid(os.provenance_json)
    THEN COALESCE(json_extract(os.provenance_json,'$.confirmedThrough'),json_extract(os.provenance_json,'$.section.requestedAt')) END AS through
    FROM intel_world_memory_source_lifecycle l LEFT JOIN intel_world_memory_object_sources os
      ON os.source_id=l.source_id AND os.object_id=? AND os.role='promoted_from'
    WHERE l.source_id>=? AND l.source_id<? ORDER BY l.source_id DESC LIMIT 1`)
    .get(canonicalObjectId(key),prefix,prefix+'~') as {source_id:string;state:string;through?:string}|undefined;
  const head=sportsHead(db,key,slot,last?.state==='deleted');
  if (!last) return head;
  const repeated=last.source_id.endsWith(':'+hash);
  const order=Number(last.source_id.split(':').at(-2));
  const through=last.through?Date.parse(last.through):Math.floor(order/1000);
  if (last.state!=='live' && repeated) throw sectionUnavailable();
  if (!repeated && Date.parse(requestedAt)<through) throw sectionUnavailable();
  if (repeated && head && head.proof.sourceId===last.source_id && Date.parse(requestedAt)>through) {
    db.prepare(`UPDATE intel_world_memory_object_sources SET provenance_json=json_set(provenance_json,'$.confirmedThrough',?)
      WHERE object_id=? AND source_id=? AND role='promoted_from'`).run(requestedAt,head.proof.objectId,last.source_id);
  }
  return head;
}

export function validateSportsSection(db: DB, sourceId: string, section: SportsSection) {
  const source = db.prepare(`SELECT metadata_json FROM intel_world_memory_sources WHERE id=? AND source_app='global-feed'
    AND source_kind='feed_item' AND scope_key='sports-desk' AND deleted_at IS NULL AND quarantine_status='clear'`).get(sourceId) as {metadata_json:string}|undefined;
  const m = source && JSON.parse(source.metadata_json);
  if (!m || !/^sports-(match|team|athlete|league):espn:/.test(section.key)
    || !/^(league|listing|event|summary|profile|roster|statistics|schedule(-[0-9]{4})?)$/.test(section.slot)
    || !sourceId.startsWith(sectionPrefix(section.key, section.slot)) || m.sectionHash !== section.hash
    || m.worldMemoryDelivery?.producerId !== 'sports-desk-intake' || !m.policyEnvelope) throw sectionUnavailable();
  return { section, policyHash:sportsDigest(m.policyEnvelope) };
}

type SportsRow = { id:string; canonical_key:string; metadata_json:string; display_label:string; kind:string; description:string };
const owned = [
  'originSourceId','knownAt','state','clock','period','status','statusDetail','startTime','timeSet','venue','home','away','phase','race',
  'standing','record','abbreviation','logo','roster','rosterOmitted','seasonYear','schedule','scheduleOmitted','scheduleIssues','scheduleSourceOmitted',
  'quickStats','stats','statsScope','position','jersey','headshot','listedTeam','leaders','sportsSections',
];

/** Compose a read model, never a new source. Each section is replaceable
 * (including explicit zeroes, unknowns and empty lists). A historical
 * schedule is retained separately and may not replace this season. */
export function repairSportsRecord(db:DB, id:string, incoming?: {section:SportsSection; sourceId:string}, bump=false) {
  const row = db.prepare(`SELECT id,canonical_key,display_label,kind,description,metadata_json
    FROM intel_world_memory_objects WHERE id=? AND deleted_at IS NULL AND quarantine_status='clear'
    AND review_status<>'rejected'`).get(id) as SportsRow|undefined;
  if (!row || !/^sports-(team|match|league|athlete):espn:/.test(row.canonical_key) || canonicalObjectId(row.canonical_key)!==id) {
    if (incoming) throw sectionUnavailable();
    return;
  }
  const metadata = JSON.parse(row.metadata_json) as Data;
  const key = row.canonical_key;
  const slots: SportsSlot[] = key.startsWith('sports-team:') ? ['listing','profile','roster','statistics','schedule']
    : key.startsWith('sports-match:') ? ['event','listing','summary'] : key.startsWith('sports-athlete:') ? ['profile','statistics'] : ['league'];
  const witnesses:SportsProof[]=[];
  const active = slots.flatMap(slot => {
    if (incoming?.section.slot === slot) return [incoming];
    const head = sportsHead(db, key, slot, true);
    if(head)witnesses.push(head.proof);
    return head ? [{ section: head.section, sourceId: head.proof.sourceId }] : [];
  });
  if (key.startsWith('sports-match:')) {
    const event=active.find(item=>item.section.slot==='event');
    const listing=active.find(item=>item.section.slot==='listing');
    if (event && (!listing || sportsDigest([event.section.fields.sides])!==sportsDigest([listing.section.fields.sides]))) {
      if (incoming?.section.slot==='event') throw sectionUnavailable();
      active.splice(active.indexOf(event),1);
    }
    const summary=active.find(item=>item.section.slot==='summary');
    if(summary&&(!event||!listing||!active.includes(event)||
       incoming?.section.slot==='event'||incoming?.section.slot==='listing'||
       summary.section.fields.edition!==summaryEdition(witnesses))){
      if(incoming?.section.slot==='summary')throw sectionUnavailable();
      active.splice(active.indexOf(summary),1);
    }
  }
  const primary = active.find(item=>item.section.slot==='profile') ?? active[0];
  const earlier=metadata.sportsSections as Record<string,{sourceId:string}>|undefined;
  for (const name of owned) delete metadata[name];
  const refs: Record<string,{sourceId:string;checkedAt:string;hash:string}> = {};
  for (const {section,sourceId} of active) {
    refs[section.slot] = {sourceId, checkedAt:section.checkedAt, hash:section.hash};
    for (const name of owned) if (Object.hasOwn(section.fields,name)) metadata[name]=section.fields[name];
  }
  metadata.sportsSections=refs;
  if (primary) {
    metadata.originSourceId=primary.sourceId;
    metadata.knownAt=primary.section.checkedAt;
  }
  let label=row.display_label;
  const ownedLabel = metadata.sportsLabelHash === sportsDigest(label) ||
    (incoming && !metadata.sportsLabelHash && row.display_label === incoming.section.name);
  if (ownedLabel) {
    label=primary?.section.name || `ESPN · ${key.split(':').at(-1)}`;
    metadata.sportsLabelHash=sportsDigest(label);
  }
  const operator=metadata.descriptionBasis==='operator';
  if (!operator) {
    metadata.descriptionBasis='source';
    if (primary) metadata.descriptionSourceId=primary.sourceId;
    else delete metadata.descriptionSourceId;
  }
  const description=operator ? row.description : primary?.section.description || '';
  const material=JSON.stringify(metadata);
  if (material!==row.metadata_json || label!==row.display_label || description!==row.description) {
    db.prepare(`UPDATE intel_world_memory_objects SET display_label=?,normalized_label=lower(?),description=?,
      metadata_json=?,revision=revision+?,updated_at=? WHERE id=?`)
      .run(label,label,description,material,bump?1:0,new Date().toISOString(),id);
    if (row.kind==='entity' && label!==row.display_label) synchronizeEntitySearchAliases(db,id);
  }
  const changed=new Set<string>();
  for (const slot of ['listing','profile'] as const) {
    const before=earlier?.[slot]?.sourceId, after=refs[slot]?.sourceId;
    if (before!==after) for (const source of [before,after]) if (source && source.startsWith(sectionPrefix(key,slot))) changed.add(source);
  }
  return changed;
}

export function repairSportsSource(db: DB, sourceId:string, linkedIds:string[], onChange:(ids?:Set<string>)=>void, bump=false) {
  if (!sourceId.startsWith('sports-desk:v2:')) return;
  for (const id of new Set(linkedIds)) onChange(repairSportsRecord(db,id,undefined,bump));
}
