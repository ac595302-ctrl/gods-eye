
/** One semantic vocabulary for the canonical Library and map projections.
 * Kind alone is insufficient: topics and people both use kind=entity. */
// Owner, 11 Dec 2026: map nodes looked "cheap … hard to read", and the teal of sources was the Codex hue they dislike.
// Clear, separate hues for subjects; sources, the most numerous, are a quiet slate so the subjects lead.
export const MEMORY_RECORD_TYPES = {
  person: {label:'Person', color:'#4ea8ff'},
  organization: {label:'Organization', color:'#a78bfa'},
  event: {label:'Event', color:'#f2b54a'},
  place: {label:'Place', color:'#5cc77d'},
  topic: {label:'Topic / hashtag', color:'#e67ab8'},
  source: {label:'Source / saved work', color:'#8796ad'},
  note: {label:'Note / memo', color:'#a9bccd'},
  task: {label:'Goal / task', color:'#d6c25c'},
  report: {label:'Report', color:'#7aa2f7'},
  analysis: {label:'Analysis / claim', color:'#f08c7e'},
  instrument: {label:'Market instrument', color:'#b5d35a'},
  other: {label:'Other record', color:'#9ba6b6'},
} as const;
export type MemoryRecordType = keyof typeof MEMORY_RECORD_TYPES;
export const MEMORY_LIBRARY_COLLECTIONS = ['sources','people','events','places','topics','all'] as const;
export type MemoryLibraryCollection = typeof MEMORY_LIBRARY_COLLECTIONS[number];
export const MEMORY_TOPIC_SUBTYPES = ['topic','concept','subject','tag'] as const;
const ANALYSIS_SUBTYPES=new Set(['research_analysis','reader_intel_answer','calculation_receipt','reader_relation_claim','analysis']);
export type RecordShape = {kind:string; subtype?:string|null; metadata?:Record<string,unknown>; displayLabel?:string; label?:string};
export function memoryRecordType(record:RecordShape):MemoryRecordType {
  const subtype=String(record.subtype || record.metadata?.objectType || '').toLowerCase();
  if(record.kind==='location'||subtype==='location'||subtype==='place'||subtype==='article-place')return 'place';
  if(record.kind==='event'||subtype==='event'||subtype==='article-event')return 'event';
  if(record.kind==='tag'||(record.kind==='entity'&&(MEMORY_TOPIC_SUBTYPES as readonly string[]).includes(subtype)))return 'topic';
  if(record.kind==='entity'&&subtype==='person')return 'person';
  if(record.kind==='entity'&&['organization','company'].includes(subtype))return 'organization';
  if(subtype==='node_construct'||record.metadata?.sourceApp==='node-scenes')return 'source';
  if(subtype==='goal'||record.kind==='task')return 'task';
  if(['note','memo'].includes(subtype))return 'note';
  if(subtype==='report')return 'report';
  if(['claim','hypothesis','contradiction'].includes(record.kind)||ANALYSIS_SUBTYPES.has(subtype))return 'analysis';
  if(subtype==='market_instrument'||subtype==='instrument')return 'instrument';
  if(['source','evidence','chunk','investigation_run'].includes(record.kind))return 'source';
  return 'other';
}
/** Explicit retained short labels win; otherwise abbreviate the canonical name
 * for display only. Truncation never creates an alias or an identity decision. */
export function memoryRecordShortLabel(record:RecordShape,limit=32):string {
  const saved=record.metadata?.shortLabel;
  const label=(typeof saved==='string'&&saved.trim()?saved:record.displayLabel||record.label||'').replace(/\s+/g,' ').trim();
  // The retained name in full (no ellipsis); callers wrap it. `limit` stays for callers' layout hints.
  void limit;
  return label;
}


/** Neural graph nodes carry the canonical subtype in their legacy type field. */
export function memoryGraphRecordType(type:string,retainedType?:unknown):MemoryRecordType {
  if(typeof retainedType==='string'&&Object.prototype.hasOwnProperty.call(MEMORY_RECORD_TYPES,retainedType))return retainedType as MemoryRecordType;
  return memoryRecordType({kind:['location','event'].includes(type)?type:type==='document'?'evidence':'entity',subtype:type});
}


const STORAGE_SUBTYPE_LABELS:Record<string,string>={'article-place':'Place mention','article-event':'Reported event',news_article:'Article',article:'Article','ip-address':'IP address',ip_address:'IP address'};
const readableStorageType=(value:string)=>value.replace(/[_-]+/g,' ').replace(/^./,letter=>letter.toUpperCase());
/** Readable type without the saved-work contracts (kept dependency-free for map captions and search rows).
 * memoryRecordLabel adds declared saved-work types on top of this. */
export function memoryRecordFallbackLabel(record:RecordShape):string {
  const subtype=String(record.subtype||'').toLowerCase();
  if(subtype==='news_article'&&record.metadata?.canonicalSourceKind==='web-page')return 'Web page';
  return STORAGE_SUBTYPE_LABELS[subtype]||(memoryRecordType(record)==='topic'?MEMORY_RECORD_TYPES.topic.label:readableStorageType(String(record.subtype||record.kind)));
}
