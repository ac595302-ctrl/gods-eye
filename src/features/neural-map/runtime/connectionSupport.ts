import type {Connection} from '../../../store/useEntityStore';
export const recordedScore=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1?value:undefined;
const label=(value:unknown,max=160)=>typeof value==='string'?value.trim().slice(0,max):'';
const counts=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:undefined;
/** A drawing weight, legacy default or generated reason is not evidence confidence. */
export function connectionSupport(connection:Pick<Connection,'confidence'|'evidence'|'relationType'|'metadata'|'status'|'direction'>){
 const m=connection.metadata||{},canonical=!!m.canonicalRelationId;
 const deterministic=m.basis==='explicit_snapshot_membership'||m.basis==='explicit_citation';
 const score=!deterministic&&(!canonical||m.confidenceOrigin==='supplied')?recordedScore(connection.confidence??m.confidence):undefined;
 const raw=Array.isArray(m.evidence)?m.evidence:[];
 const fragments=raw.flatMap(entry=>{
  if(entry&&typeof entry==='object'){const text=label(entry.text||entry.quote||entry.snippet,1200);return text?[{text,field:label(entry.field||entry.sourceField,80),sourceId:label(entry.sourceId,240)}]:[];}
  return typeof entry==='string'&&entry.trim()?[{text:label(entry,1200),field:'',sourceId:''}]:[];
 }).slice(0,8);
 if(!canonical&&!fragments.length&&connection.evidence?.trim())fragments.push({text:label(connection.evidence,1200),field:'Recorded evidence',sourceId:''});
 const type=connection.relationType||label(m.relationType),affinity=m.factual===false||m.factualByDefault===false||m.epistemicStatus==='inferred'||type==='visual_affinity'||type==='co_occurs_with';
 const association=['tagged_with','uses_framework','in_scope','in_project','in_dataset','from_app','contains','has_identifier','has_pin'].includes(type);
 const explanations:Record<string,string>={tagged_with:'This source record is categorized under the connected topic. The association does not establish an event or causal relationship.',mentions:'This is a recorded mention. Naming an entity does not establish endorsement, involvement or causality.',contains:'The connected record is part of this source.',in_scope:'Both records are joined by their saved scope.',from_app:'This identifies the app that supplied the record.'};
 const supporting=m.confidenceBasis==='dependency_group_evidence_v1'?counts(m.independentSourceCount):undefined;
 // A literal text match (the record's title or summary contains this name) is shown apart from recorded links.
 const textMatch=m.textMatch===true;
 const branch=m.hierarchyScheme==='operator_branch';
 const from=label(m.validFrom,30),until=label(m.validTo,30);
 const period=[from&&'From '+from,until&&'Before '+until].filter(Boolean).join(' · ');
 return {branch,period,score,fragments,association,affinity,type,textMatch,direction:connection.direction||m.direction||'directed',review:connection.status||'draft',validation:label(m.validationStatus,80),
  originSourceId:label(m.originSourceId||m.provenanceSourceId,240),supporting,
  basis:label(m.canonicalTopicEvidenceStrength,80),
  explanation:branch?'You organized these records as a branch. This grouping does not establish legal ownership.':m.basis==='operator'?'You recorded this connection. Review the evidence before relying on it.':textMatch?label(m.description,400)||'The name appears in this record. A text match, not a reviewed link.':affinity?'An exploration hint from shared context; it is not a source-backed factual relationship.':m.relationContext==='publisher_credit'?'The source credits this publisher. This is publication provenance, not an evidence confidence judgment.':explanations[type]||'A recorded relationship. Inspect the retained evidence and review state before treating it as established.',
 };
}
