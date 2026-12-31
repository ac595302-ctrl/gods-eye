import {sentencesWithin} from './wordLines';
/** Typed records that app features retain through the Unified Memory adapter.
 * Shared by the client adapter (which names a type) and the server projector
 * (which only accepts a type from this table and owns the canonical kind). A
 * feature cannot invent a kind; an unknown type falls back to a generic snapshot. */
export const APP_MEMORY_RECORD_TYPES = {
  saved_file: {kind:'evidence', label:'Saved file'},
  app_snapshot: {kind:'evidence', label:'Saved work'},
  note: {kind:'evidence', label:'Note'},
  goal: {kind:'task', label:'Goal'},
  memo: {kind:'evidence', label:'Voice memo'},
  report: {kind:'evidence', label:'Report'},
  biometric_assessment: {kind:'evidence', label:'Biometric assessment'},
  // Lens: a picture, the match the operator chose for it and why; the operator's and the sources' claims, kept apart.
  image_finding: {kind:'evidence', label:'Image finding'},
  calculation_receipt: {kind:'evidence', label:'Calculation receipt'},
  node_construct: {kind:'evidence', label:'Node construct'},
  // A derived video or GIF of a construct (backlog Part L): saved work, never evidence or corroboration.
  node_timelapse: {kind:'evidence', label:'Timelapse'},
  market_packet: {kind:'evidence', label:'Market packet'},
  reader_intel_answer: {kind:'claim', label:'Reader answer'},
  research_conversation: {kind:'evidence', label:'Research conversation'},
  // One channel's or chat's messages of one day, only where the person turned it on (external-apps/server/hub).
  conversation_day: {kind:'evidence', label:'Conversation'},
  automation_artifact: {kind:'evidence', label:'Automation output'},
  evidence_bundle: {kind:'evidence', label:'Evidence bundle'},
  search_packet: {kind:'evidence', label:'Search packet'},
  dataset_export: {kind:'dataset', label:'Dataset'},
  geo_layer_snapshot: {kind:'evidence', label:'Map layer snapshot'},
  // A picture of the World Map view (news program pass 4). Stored with the evidence kind like other saved work, but it
  // shows only what the map displayed: it is never evidence about the place or corroboration of the layers' sources.
  map_capture: {kind:'evidence', label:'Map capture'},
  activity_record: {kind:'evidence', label:'Activity record'},
  import_receipt: {kind:'evidence', label:'Import receipt'},
  wire_event: {kind:'evidence', label:'Wire event'},
  dataset_import: {kind:'dataset', label:'Imported dataset'},
  // Predictions (docs/PREDICTIONS_SPEC_2026-11-05.md §4): model claims and the
  // operator's decisions and recorded outcomes, never evidence about the world.
  prediction: {kind:'claim', label:'Prediction'},
  recommendation: {kind:'claim', label:'Recommendation'},
  decision: {kind:'evidence', label:'Decision'},
  outcome: {kind:'evidence', label:'Outcome'},
  // A light outlook (one quick model call over a story's loaded reporting): a model claim,
  // never scored in the track record and never evidence.
  light_outlook: {kind:'claim', label:'Light outlook'},
  // A story's own headline and summary, from what at least two publishers report: a model's wording, checked against the
  // reports, never evidence of its own.
  story_facts: {kind:'claim', label:'Story summary'},
  // The operator's edits to a World Map data layer (shared/mapLayerEdits.ts): their own values for a publisher's
  // points, never the publisher's observations.
  map_layer_edits: {kind:'claim', label:'Map layer edits'},
  // One search the operator made in one feature, how often and the records opened from it (search history, 6 Dec
  // 2026). The operator's own activity: never evidence about the subject, and kept out of map views (dataset kind).
  search_history: {kind:'dataset', label:'Search history'},
  // An alert (7 Dec 2026): the app's fixed-rule ranking of public reporting it points to, with the operator's decisions.
  // A claim about importance, never evidence about the world and never corroboration of its reports.
  alert: {kind:'claim', label:'Alert'},
  // A live dataset (F-407, 7 Dec 2026): a table that keeps updating, described by its columns, key, revision and
  // ranges. Its rows stay in the dataset store; the record is how search, reports and maps find it. Dataset kind, so
  // the record itself is not drawn as a map node.
  live_dataset: {kind:'dataset', label:'Live dataset'},
  // A Sheet made or opened in Report Studio (F-407 C1c): the operator's workbook, its sheets, sizes and headers. The
  // complete document is a referenced original. Dataset kind: tabular saved work, not drawn as a map node.
  workbook: {kind:'dataset', label:'Workbook'},
} as const;
export type AppMemoryRecordType = keyof typeof APP_MEMORY_RECORD_TYPES;
/** Whose record it is (F-465). 'own': the person made it, kept it or did it; it can name their projects, so a research
 * turn about a public topic does not get it. 'public': the app gathered it from public sources. Every new type must say. */
export const APP_MEMORY_RECORD_OWNER: Readonly<Record<AppMemoryRecordType, 'own' | 'public'>> = {
  saved_file: 'own', app_snapshot: 'own', note: 'own', goal: 'own', memo: 'own', report: 'own', biometric_assessment: 'own',
  image_finding: 'own', calculation_receipt: 'own', node_construct: 'own', node_timelapse: 'own', research_conversation: 'own',
  conversation_day: 'own', automation_artifact: 'own', evidence_bundle: 'own', dataset_export: 'own', map_capture: 'own',
  activity_record: 'own', import_receipt: 'own', prediction: 'own', recommendation: 'own', decision: 'own', outcome: 'own',
  map_layer_edits: 'own', search_history: 'own', alert: 'own', workbook: 'own',
  market_packet: 'public', reader_intel_answer: 'public', search_packet: 'public', geo_layer_snapshot: 'public', wire_event: 'public',
  // A table's record says its columns and ranges; a private table is marked sensitive and stays out by its grants.
  dataset_import: 'public', light_outlook: 'public', story_facts: 'public', live_dataset: 'public',
};
/** The record types that are the person's own, with the type of a file they attached to a research turn. */
export const OWN_RECORD_TYPES: readonly string[] = [...Object.entries(APP_MEMORY_RECORD_OWNER).filter(([, owner]) => owner === 'own').map(([type]) => type), 'research_attachment'];
export const APP_MEMORY_RECORD_CONTRACT = 'unified-memory-record/v1';

export function appMemoryRecordType(value:unknown):AppMemoryRecordType|null {
  return typeof value==='string'&&Object.prototype.hasOwnProperty.call(APP_MEMORY_RECORD_TYPES,value)?value as AppMemoryRecordType:null;
}

/** Up to 12 short, readable labels (topics/hashtags/feature tags); never identities. */
export function normalizeMemoryRecordLabels(labels:unknown):string[] {
  if(!Array.isArray(labels))return [];
  const seen=new Set<string>();
  const out:string[]=[];
  for(const value of labels){
    const label=String(value??'').replace(/\s+/g,' ').trim().slice(0,60);
    const key=label.toLowerCase();
    if(!label||seen.has(key))continue;
    seen.add(key);out.push(label);
    if(out.length>=12)break;
  }
  return out;
}

/** Feature captures that are not app_data records still need one canonical,
 * source-backed record, or only the legacy token-hash recall can reach them
 * (F-083). Each source kind has an explicit disposition:
 * - a record type: projected as one record per source (never inferred people/events);
 * - null: another canonical owner projects it (news articles, market packets,
 *   research runs, app_data records) and a generic record would duplicate it.
 * Kinds missing here are not projected and stay reported as a coverage gap. */
export const SOURCE_CAPTURE_RECORD_TYPES:Readonly<Record<string,AppMemoryRecordType|null>> = {
  geo_location:'geo_layer_snapshot',
  session_event:'activity_record',
  file_import:'import_receipt',
  flash_wire:'wire_event',
  dataset_import:'dataset_import',
  // Research retention commits its own record with the source; the zero-linked
  // gate leaves those alone, so this covers bridge-sent runs such as dossiers.
  intel_run:'report',
  app_data:null,
  feed_item:null,
  market_context:null,
};
/** Mission runs are automation output rather than generic activity. */
const SOURCE_CAPTURE_APP_TYPES:Readonly<Record<string,AppMemoryRecordType>> = {'mission-control':'automation_artifact'};
/** Only public/internal captures are projected automatically. Sensitive and
 * restricted captures carry application grants that the catalog does not yet
 * enforce, so they wait for grant lineage (F-043/F-076) instead of widening access. */
export const SOURCE_CAPTURE_SENSITIVITIES:readonly string[] = ['public','internal'];

export function sourceCaptureRecordType(source:{sourceKind:string;sourceApp:string;sensitivity:string}):AppMemoryRecordType|null {
  if(!SOURCE_CAPTURE_SENSITIVITIES.includes(source.sensitivity))return null;
  const declared=SOURCE_CAPTURE_RECORD_TYPES[source.sourceKind];
  if(!declared)return null;
  return SOURCE_CAPTURE_APP_TYPES[source.sourceApp]||declared;
}

/** Readable record description for a captured source: the prose lines before
 * any structured payload, bounded for presentation. The complete text stays in
 * the source chunks, which detail views and the embedding index read. */
export function sourceCaptureSummary(text:string,limit=2_000):string {
  const lines:string[]=[];
  for(const line of text.split('\n')){
    const trimmed=line.trim();
    if(/^[[{]/.test(trimmed)||/^[^:]{1,60}:\s*[[{]/.test(trimmed))break;
    if(trimmed)lines.push(trimmed);
  }
  const summary=lines.join('\n');
  return summary.length>limit?sentencesWithin(summary,limit):summary;
}
