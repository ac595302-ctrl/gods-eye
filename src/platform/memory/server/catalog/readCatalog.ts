import {MEMORY_LIBRARY_COLLECTIONS,MEMORY_TOPIC_SUBTYPES,type MemoryLibraryCollection} from '../../../../shared/memoryRecordPresentation';
import {librarySubtypeSql} from './librarySubtypeSql';
import {currentArticleRevisionSql} from '../currentArticleRevisionSql';
import {normalizeEntityAlias} from '../identity/entityIdentity';
import {objectSourceIdsSql,relationSourceIdsSql,relationProvenanceSql,objectIdsInSourceScopeSql,objectProvenanceSql,liveObjectSourceCountSql} from '../memoryProvenanceSql';
import {normalizeMemoryGraphSelections,type MemoryGraphSelection} from '../../../../shared/memoryGraphSelection';
import {pushMemoryTopicQuery} from './topicDiscovery';
import {isPlaceQuery,pushPlaceQuery} from '../hierarchy/placeSearch';
import {pushWordSearch} from '../../../../utils/wordSearch';
import type Database from 'better-sqlite3';
import type {WorldMemoryCatalogResult,WorldMemoryObject,WorldMemoryObjectKind,WorldMemoryRelation} from '../../../../types/worldMemory';
import type {WorldMemoryReadPolicyProfile} from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import {resolveWorldMemoryReadPolicy,worldMemoryReadPolicyFingerprint} from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import {appendWorldMemoryObjectReadPolicy,appendWorldMemoryRelationReadPolicy,worldMemoryObjectSourceLivenessSql,unavailableModelSource,type MemoryModelAudience,type WorldMemoryModelUse} from '../worldMemoryReadPolicySql';
import {pushWorldMemoryLikeQuery} from '../../../../utils/worldMemoryLikeQuery';
import {createWorldMemoryReadTimer,logWorldMemoryReadTiming} from '../worldMemoryReadTimings';
import {withRevisionPhotos} from './libraryPhotos';

/** Up to this many records in a source or app scope, the catalog reads them by id instead of walking every live record. */
const SMALL_SCOPE=2000;
export type WorldMemoryCatalogInput = {
    provenance?: import("../../../../shared/memoryProvenance").MemoryProvenanceFilter;
    selections?: MemoryGraphSelection[];
    query?: string;
    wordSearch?: boolean;
    objectIds?: string[];
    sourceIds?: string[];
    kinds?: WorldMemoryObjectKind[];
    /** Kinds to leave out (graph pages skip infrastructure records the map never draws). */
    excludeKinds?: WorldMemoryObjectKind[];
    /** Exact record subtypes (e.g. memo, report); applied before ranking/paging. */
    subtypes?: string[];
    /** Record subtypes to leave out (a research turn about a public topic leaves out the person's own records). */
    withoutSubtypes?: readonly string[];
    collection?: MemoryLibraryCollection;
    projectId?: string | null;
    datasetId?: string | null;
    includeDeleted?: boolean;
    limit?: number;
    offset?: number;
    /** Optional keyset continuation in the existing live chronological index. */
    after?: { updatedAt: string; displayLabel: string; id: string };
    /** One-shot search side lane; never changes chronological cursor order. */
    includeExactLabelMatches?: boolean;
    /** Only the exact label and alias matches (with includeExactLabelMatches): no chronological page and no total.
     * The ranked word lane supplies its own hits and discarded the page, whose word-search scan of a cold database took
     * 4.6 s (23 Nov, measured on a clone of the operator store). */
    exactMatchesOnly?: boolean;
    includeRelations?: boolean;
    relationLimit?: number;
    relationOffset?: number;
    /** Continue a relation page below this position (updated_at, id) instead of at an offset, so new relations committed
     * between two pages cannot shift the next page. */
    relationAfter?: { updatedAt: string; id: string };
    /** With includeRelations and objectIds: the links alone, without the records themselves (a graph has those already). */
    relationsOnly?: boolean;
    /** With relationsOnly: only links whose other end is one of these records. `from` reads the links that start at
     * objectIds, `to` those that end there. A map of 1,000 records used to read every link of every shared topic and
     * country, tens of thousands, to keep the few hundred between its own records (24 Dec 2026: 12 to 25 s). */
    relationsWithin?: { side: 'from' | 'to'; ids: string[] };
    /** Graph-only relation projection; full records remain on canonical detail APIs. */
    graphProjection?: boolean;
    compactMetadata?: boolean;
    includeTotal?: boolean;
    /** Only records whose words start with the typed words, as in the Library. Without it a search with fewer matches than
     * `limit` reads every record a second time for parts of words: 5.1 s on the main thread for the name of a company
     * (23 Dec 2026, the owner's store). Parts of words and short words keep the old search when nothing else matches. */
    wordStarts?: boolean;
    policyProfile?: WorldMemoryReadPolicyProfile;
    /** Records that will be placed in model context. Narrows only. */
    modelUse?: WorldMemoryModelUse;
    modelAudience?: MemoryModelAudience;
  };
export type { WorldMemoryModelUse } from '../worldMemoryReadPolicySql';
/** Model-context eligibility. A cloud model needs every live supporting source to
 * allow model processing, or to keep it for local models without being private
 * (owner, 3 Dec 2026); a local model accepts any 'local_only' source. Restricted
 * records never enter model context. Fails closed: one restricting source hides
 * the record (a public entity also named in a private file is withheld too). */
export function worldMemoryModelUseSql(alias: string, use: WorldMemoryModelUse,audience?:MemoryModelAudience) {
  // Exclude the editor's separately owned assertions. Do not suppress
  // ordinary historical records solely because they have no direct receipt.
  return `(COALESCE(${alias}.canonical_key,'') NOT GLOB 'operator-entity:*'
    AND ${alias}.sensitivity<>'restricted' AND NOT EXISTS (
      SELECT 1 FROM (${objectSourceIdsSql(alias+'.id',true)}) AS membership
      LEFT JOIN intel_world_memory_sources src ON src.id=membership.source_id
      WHERE membership.source_id IS NOT NULL AND ${unavailableModelSource('src',use,audience)}
    ))`;
}

export interface WorldMemoryCatalogReader{
  db:Database.Database;
  getGraphRevision():number;
  objectFromRow(row:any):WorldMemoryObject;
  relationFromRow(row:any):WorldMemoryRelation;
}
/** Read-only catalog composition. The store owns its connection and mappers;
 * this module owns one bounded snapshot query, not writes or a second store. */
/** Full-text pre-filter for a plain word query (27 Nov 2026). The catalog's keyword search is a substring LIKE over
 * label, description, aliases and identifiers, which reads every record: measured on a copy of the operator store
 * after the World Map registry import (124,378 records), 3.8 s cold for "Texas county" against 0.04 s for the same
 * words in the records' full-text index. For a one-page read without totals, the words first select candidates from
 * the full-text index (word prefixes) and the unchanged LIKE conditions then apply to those candidates only. If that
 * returns fewer records than asked (an identifier, a fragment inside a word, a filtered-out candidate), the read runs
 * again exactly as before, so a sparse result is never cut short.
 *
 * A read with a total (the Library) counts whole-word matches (owner decision, 27 Nov 2026: "Yes, speed it up"): every
 * page and the total take only records whose indexed words start with each query word, so "austin" finds Austin and
 * Austintown but no longer "Kaustinen". The LIKE conditions and every filter still apply to those records. A query
 * with a digit (an identifier) keeps the substring search. Measured before on the operator
 * store copy: 5.4 s for "Texas" with its total. */
const FTS_WORD=/^[\p{L}\p{N}]{3,}$/u;
const FULL_TEXT_SCOPE=5_000;
export const JOINED_SCRIPT=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Arabic}\p{Script=Hebrew}]/u;
export function catalogFullTextQuery(query:unknown,longWordsOnly=false){
  const text=String(query||'').trim();
  if(!text||/^(text|topic):/.test(text)||isPlaceQuery(text))return null;
  // The LIKE conditions test every word again, so the index can leave out the short ones.
  const words=text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word=>longWordsOnly?FTS_WORD.test(word):Boolean(word));
  if(!words.length||words.length>8||!words.every(word=>FTS_WORD.test(word)))return null;
  return words.map(word=>`"${word}"*`).join(' AND ');
}
export function readWorldMemoryCatalog(reader:WorldMemoryCatalogReader,input:WorldMemoryCatalogInput={}):WorldMemoryCatalogResult{
  // Scripts that write no spaces between words are found anywhere in a name.
  const wordStarts=Boolean(input.wordStarts)&&!JOINED_SCRIPT.test(String(input.query)),fullText=catalogFullTextQuery(input.query,wordStarts);
  const eligible=Boolean(fullText)&&!input.includeDeleted&&!input.wordSearch&&!input.objectIds;
  // Identifiers (words with a digit: Q1439, 4736286) are not in the full-text index: they keep the substring search.
  // A word with no whole-word match finds nothing (a substring rescan of every record took 12 s for an empty tab).
  if(eligible&&(input.includeTotal!==false||wordStarts)&&!/\d/.test(String(input.query)))return readWorldMemoryCatalogOnce(reader,input,fullText,true);
  if(eligible&&input.includeTotal===false&&!input.after&&!input.offset){
    const limit=Math.max(1,Math.min(Number(input.limit||250),2_000));
    const fast=readWorldMemoryCatalogOnce(reader,input,fullText,false);
    if(fast.objects.length>=limit||(wordStarts&&(fast.objects.length||!/\d/.test(String(input.query)))))return fast;
  }
  return readWorldMemoryCatalogOnce(reader,input,null,false);
}
/** The links between `objectIds` (first list) and `within` (second list), from the side with fewer links to look at. */
function withinSql(db:Database.Database,within:NonNullable<WorldMemoryCatalogInput['relationsWithin']>,objectIds:string[]){
  const most=Math.max(1_000,within.ids.length*20);
  // A country or a broad topic has many thousands of links; the records of the map have a few each.
  const hub=within.side==='to'&&(db.prepare(`SELECT COUNT(*) n FROM (SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target WHERE target_object_id IN (SELECT value FROM json_each(?)) LIMIT ${most+1})`).get(JSON.stringify(objectIds)) as {n:number}).n>most;
  const [own,other]=within.side==='from'?['source','target']:['target','source'];
  return `r.id IN (WITH own(id) AS MATERIALIZED (SELECT value FROM json_each(?)), others(id) AS MATERIALIZED (SELECT value FROM json_each(?))
    SELECT link.id FROM ${hub?'others':'own'} start CROSS JOIN intel_world_memory_relations link INDEXED BY idx_world_memory_relations_${hub?other:own} ON link.${hub?other:own}_object_id=start.id
    WHERE link.${hub?own:other}_object_id IN (SELECT id FROM ${hub?'own':'others'}))`;
}
const FULL_TEXT_IDS='o.id IN (SELECT k.id FROM intel_world_memory_objects k WHERE k.rowid IN (SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ?))';
function readWorldMemoryCatalogOnce(reader:WorldMemoryCatalogReader,input:WorldMemoryCatalogInput,fullText:string|null,wholeWords:boolean):WorldMemoryCatalogResult{
    // Keep rows, relation expansion, counts, and the reported mutation epoch in
    // one SQLite read snapshot. Exact client-side epoch equality is meaningful
    // only when a response cannot label pre-mutation rows with a later epoch.
    return reader.db.transaction(() => {
    const policy = resolveWorldMemoryReadPolicy(input.policyProfile || 'legacy-compatible');
    const policyFingerprint = worldMemoryReadPolicyFingerprint(policy);
    const timer = createWorldMemoryReadTimer();
    const clauses: string[] = [];
    const params: unknown[] = [];
    // A Library word page needs only the first 50 admitted results. Probe the narrow FTS
    // rowids before touching any object JSON, receipts or source policy. The live time
    // index already contains rowids, so a common word needs no conversion of thousands
    // of matches to string IDs. A rare word is cheaper to seek directly by rowid.
    const wordPage=Boolean(wholeWords&&fullText&&input.includeTotal===false&&input.wordStarts);
    const placeQuery=isPlaceQuery(input.query);
    const requestedTypes=input.subtypes?.slice(0,40) ?? [];
    const wantedTypes=requestedTypes.map(value=>String(value).toLowerCase());
    const typedScope=wantedTypes.length
      ? `SELECT k.id FROM intel_world_memory_objects k INDEXED BY idx_memory_library_subtype WHERE k.deleted_at IS NULL AND ${librarySubtypeSql('k')} IN (${wantedTypes.map(()=>'?').join(',')})`
      : '';
    let sparseTypes: boolean | undefined;
    const isSparseTypeScope=()=>sparseTypes ??= (reader.db.prepare(
      `SELECT count(*) n FROM (${typedScope} LIMIT ${SMALL_SCOPE+1})`
    ).get(...wantedTypes) as {n:number}).n<=SMALL_SCOPE;
    // Exact IDs and sparse subtype sets should seek their own receipts. Building
    // the whole app's provenance set to recheck a few World Map media records
    // otherwise visits every Feed source, twice on a sparse text search.
    const broadProvenance=Boolean(input.provenance&&!input.provenance.sourceId&&!input.sourceIds);
    const scopedTypes=broadProvenance&&!input.objectIds&&!input.includeDeleted&&!input.collection&&
      !input.relationsOnly&&!(input.exactMatchesOnly&&input.includeExactLabelMatches)&&!wordPage&&!placeQuery&&
      Boolean(typedScope)&&requestedTypes.every(value=>/^[a-z0-9_-]+$/i.test(value));
    const provenanceByType=scopedTypes&&isSparseTypeScope();
    const provenanceByObject=broadProvenance&&Boolean(input.objectIds&&input.objectIds.length<=SMALL_SCOPE);
    let provenanceClause=-1;
    let dense=false;
    if(input.collection){
      if(!(MEMORY_LIBRARY_COLLECTIONS as readonly string[]).includes(input.collection))throw Object.assign(Error('Unknown Library collection.'),{statusCode:400});
      const subtype=librarySubtypeSql('o');
      const expressions:Partial<Record<MemoryLibraryCollection,string>>={
        // Sheets and tables a person made are dataset kind; search history and imported public datasets stay out.
        sources:"o.kind IN ('evidence','source','investigation_run','dataset') AND (o.kind<>'dataset' OR o.subtype IN ('workbook','live_dataset','dataset_import','dataset_export'))",
        people:"o.kind='entity' AND "+subtype+" IN ('person','organization','company')",
      };
      if(['topics','events','places'].includes(input.collection)){
        const wanted=input.collection==='topics'?MEMORY_TOPIC_SUBTYPES:input.collection==='events'?['event','article-event']:['location','place','article-place'];
        const kind=input.collection==='topics'?'tag':input.collection==='events'?'event':'location';
        const live=input.includeDeleted?'':'candidate.deleted_at IS NULL AND ';
        const subtypeIndex=input.includeDeleted?'':'INDEXED BY idx_memory_library_subtype';
        // Sparse type tabs must seek subtype/kind IDs before touching wide
        // object bodies. A chronological scan was still expensive on a cold
        // store when only two Events existed among thousands of publications.
        // A whole-word read lets its full-text ids drive the seek and tests each candidate's type in the row: building
        // the whole type set first (about 100k places after the registry import) took 17-20 s per Places search on a
        // clone of the operator store (27 Nov 2026). Same records: o.deleted_at is checked below.
        // A large type (more than 5,000 live records of its kind: places after the registry import, 87,000) is walked
        // newest first and tested per record, stopping at the page: building the whole type set first took 5.8 s warm
        // and 22.8 s cold for the unfiltered Places tab (28 Nov 2026). A sparse type keeps the id-set seek below.
        // This is a cost estimate only. The kind index covers this probe without
        // fetching 5,001 full records. The actual page still checks live rows.
        dense=!input.includeDeleted&&!wholeWords&&!placeQuery&&(reader.db.prepare(`SELECT count(*) n FROM (SELECT 1 FROM intel_world_memory_objects INDEXED BY idx_world_memory_objects_kind WHERE kind=? LIMIT 5001)`).get(kind) as {n:number}).n>5000;
        if(wholeWords||dense||placeQuery)expressions[input.collection]=`(o.kind='${kind}' OR ${librarySubtypeSql('o')} IN (${wanted.map(()=>'?').join(',')}) ${input.collection==='topics'?"AND o.kind='entity'":''})`;
        else expressions[input.collection]=`o.id IN (
          SELECT candidate.id FROM intel_world_memory_objects candidate ${subtypeIndex}
          WHERE ${live}${librarySubtypeSql('candidate')} IN (${wanted.map(()=>'?').join(',')}) ${input.collection==='topics'?"AND candidate.kind='entity'":''}
          UNION SELECT candidate.id FROM intel_world_memory_objects candidate INDEXED BY idx_world_memory_objects_kind WHERE ${live}candidate.kind='${kind}'
        )`;
        params.push(...wanted);
      }
      if(expressions[input.collection])clauses.push('('+expressions[input.collection]+')');
    }
    if (!input.includeDeleted) {
      clauses.push('o.deleted_at IS NULL');
      clauses.push(worldMemoryObjectSourceLivenessSql('o'));
    }
    appendWorldMemoryObjectReadPolicy(clauses, params, 'o', policy);
    if (input.modelUse) clauses.push(worldMemoryModelUseSql('o', input.modelUse,input.modelAudience));
    // Revisions remain addressable by exact ID. Ordinary discovery presents one
    // latest admitted revision per article, not one publication per feed receipt.
    if(!input.objectIds) clauses.push("NOT (o.subtype='research_analysis' AND coalesce(json_extract(o.metadata_json,'$.policy'),'')='canonical-reader-analysis/v1')");
    if(!input.objectIds && !input.provenance?.sourceId) clauses.push(currentArticleRevisionSql('o',{policy,params,provenance:input.provenance,sourceIds:input.sourceIds}));

    if (input.objectIds) {
      const ids = [...new Set(input.objectIds)];
      clauses.push(ids.length ? `o.id IN (${ids.map(() => '?').join(',')})` : '0');
      params.push(...ids);
    }
    if(input.provenance&&(provenanceByObject||provenanceByType))
      clauses.push(objectProvenanceSql(input.provenance,'o',params));
    else if(input.sourceIds||input.provenance){
      provenanceClause=clauses.length;
      clauses.push(`o.id IN (${objectIdsInSourceScopeSql(input.provenance,input.sourceIds,params)})`);
    }
    if (input.projectId) { clauses.push('(o.project_id = ? OR o.project_id IS NULL)'); params.push(input.projectId); }
    if (input.datasetId) { clauses.push('o.dataset_id = ?'); params.push(input.datasetId); }
    if (input.subtypes?.length) {
      const wanted = input.subtypes.slice(0, 40);
      clauses.push(`o.subtype IN (${wanted.map(() => '?').join(',')})`);
      params.push(...wanted);
    }
    if (input.withoutSubtypes?.length) {
      clauses.push("(o.subtype IS NULL OR o.subtype NOT IN (SELECT value FROM json_each(?)))");
      params.push(JSON.stringify(input.withoutSubtypes.slice(0, 60)));
    }
    if (input.kinds?.length) {
      clauses.push(`o.kind IN (${input.kinds.map(() => '?').join(',')})`);
      params.push(...input.kinds);
    }
    if (input.excludeKinds?.length) {
      clauses.push(`o.kind NOT IN (${input.excludeKinds.map(() => '?').join(',')})`);
      params.push(...input.excludeKinds);
    }
    const selections=normalizeMemoryGraphSelections(input.selections);
    if(selections){
      const alternatives:string[]=[];
      for(const selection of selections){
        const parts:string[]=[],values:unknown[]=[];
        if(selection.objectId){parts.push('o.id = ?');values.push(selection.objectId);}
        else if(selection.query?.startsWith('topic:'))pushMemoryTopicQuery(reader,parts,values,selection.query,policy);
        else if(isPlaceQuery(selection.query))pushPlaceQuery(parts,values,selection.query);
        else pushWordSearch(parts,values,selection.query!.slice(5),['o.normalized_label','lower(o.description)','lower(o.aliases_json)','lower(o.identifiers_json)']);
        alternatives.push('('+ (parts.join(' AND ')||'0') +')');params.push(...values);
      }
      clauses.push('('+alternatives.join(' OR ')+')');
    }
    const scopeClauses = [...clauses], scopeParams = [...params];
    const searchColumns = ['o.normalized_label','lower(o.description)','lower(o.aliases_json)','lower(o.identifiers_json)'];
    let likeStatus:'none'|'match'|'empty'='none';
    if(input.query?.startsWith('text:'))pushWordSearch(clauses,params,input.query.slice(5),searchColumns);
    else if(input.query?.startsWith('topic:'))pushMemoryTopicQuery(reader,clauses,params,input.query,policy);
    else if(isPlaceQuery(input.query))pushPlaceQuery(clauses,params,input.query);
    else if(input.wordSearch&&input.query)pushWordSearch(clauses,params,input.query,searchColumns);
    else likeStatus=pushWorldMemoryLikeQuery(clauses,params,input.query,searchColumns);
    if (likeStatus === 'empty') {
      const graphRevision = timer.stage('revisionMs', () => reader.getGraphRevision());
      logWorldMemoryReadTiming('world_memory_objects_read', {
        limit: Math.max(1, Math.min(Number(input.limit || 250), 2_000)),
        offset: Math.max(0, Number(input.offset || 0)),
        includeTotal: input.includeTotal !== false,
        rowCount: 0,
        hasMore: false,
        graphRevision,
        policyProfile: policy.profile,
        timings: timer.finish(),
      });
      return {
        objects: [],
        total: 0,
        hasMore: false,
        relations: [],
        graphRevision,
        policyProfile: policy.profile,
        policyFingerprint,
      };
    }
    // Whole-word reads: the same full-text scope bounds every page and the total.
    if(wordPage&&fullText&&likeStatus==='match'){
      clauses.unshift('o.rowid IN (SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ?)');
      params.unshift(fullText);
    }else if(wholeWords&&fullText&&likeStatus==='match'){clauses.push(FULL_TEXT_IDS);params.push(fullText);}
    const countWhere = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const countParams = [...params];
    if (input.after) {
      if (input.offset) throw new Error('Choose cursor or offset paging, not both.');
      const after = input.after;
      // Mixed ASC/DESC ordering must exactly match the existing index. The
      // leading bound lets SQLite seek rather than walk every earlier page.
      clauses.push(`o.updated_at <= ? AND (o.updated_at < ? OR (o.updated_at = ? AND
        (o.display_label COLLATE NOCASE > ? OR (o.display_label COLLATE NOCASE = ? AND o.id < ?))))`);
      params.push(after.updatedAt, after.updatedAt, after.updatedAt, after.displayLabel, after.displayLabel, after.id);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(Number(input.limit || 250), 2_000));
    const offset = Math.max(0, Number(input.offset || 0));
    const metadataProjection = input.compactMetadata ? `json_object(
      'eventId', CASE WHEN json_type(o.metadata_json, '$.eventId') = 'text' AND length(json_extract(o.metadata_json, '$.eventId')) <= 512 THEN json_extract(o.metadata_json, '$.eventId') ELSE NULL END,
      'canonicalEventKey', CASE WHEN json_type(o.metadata_json, '$.canonicalEventKey') = 'text' AND length(json_extract(o.metadata_json, '$.canonicalEventKey')) <= 512 THEN json_extract(o.metadata_json, '$.canonicalEventKey') ELSE NULL END,
      'coverageClusterId', CASE WHEN json_type(o.metadata_json, '$.coverageClusterId') = 'text' AND length(json_extract(o.metadata_json, '$.coverageClusterId')) <= 512 THEN json_extract(o.metadata_json, '$.coverageClusterId') ELSE NULL END,
      'storyClusterId', CASE WHEN json_type(o.metadata_json, '$.storyClusterId') = 'text' AND length(json_extract(o.metadata_json, '$.storyClusterId')) <= 512 THEN json_extract(o.metadata_json, '$.storyClusterId') ELSE NULL END,
      'eventKey', CASE WHEN json_type(o.metadata_json, '$.eventKey') = 'text' AND length(json_extract(o.metadata_json, '$.eventKey')) <= 512 THEN json_extract(o.metadata_json, '$.eventKey') ELSE NULL END,
      'publishedAt', coalesce(json_extract(o.metadata_json, '$.publishedAt'), (SELECT r.published_at FROM intel_news_article_revisions r INDEXED BY idx_news_revision_display WHERE r.id = json_extract(o.metadata_json, '$.canonicalRevisionId'))),
      'imageUrl', substr(coalesce(json_extract(o.metadata_json, '$.imageUrl'), json_extract(o.metadata_json, '$.image'), json_extract(o.metadata_json, '$.article.imageUrl'), json_extract(o.metadata_json, '$.article.image'), (CASE WHEN o.kind='evidence' AND json_extract(o.metadata_json, '$.upstreamId') IN ('canonical-news-revision:' || json_extract(o.metadata_json, '$.canonicalRevisionId'), 'canonical-news-article:' || json_extract(o.metadata_json, '$.canonicalArticleId')) THEN (SELECT r.image_url FROM intel_news_article_revisions r INDEXED BY idx_news_revision_display WHERE r.id = json_extract(o.metadata_json, '$.canonicalRevisionId')) ELSE NULL END)), 1, 4000),
      'publisher', substr(coalesce(json_extract(o.metadata_json, '$.publisher'), json_extract(o.metadata_json, '$.article.source'), (SELECT r.publisher FROM intel_news_article_revisions r INDEXED BY idx_news_revision_display WHERE r.id = json_extract(o.metadata_json, '$.canonicalRevisionId'))), 1, 160),
      'url', coalesce(json_extract(o.metadata_json, '$.url'), (SELECT a.normalized_url FROM intel_news_articles a WHERE a.id = json_extract(o.metadata_json, '$.canonicalArticleId'))),
      'mediaBasis', CASE WHEN json_extract(o.metadata_json, '$.canonicalRevisionId') IS NOT NULL THEN 'retained_canonical_revision' ELSE NULL END,
      'publicSourceImageUrl', CASE WHEN o.kind = 'evidence' AND json_extract(o.metadata_json, '$.upstreamId') IN ('canonical-news-revision:' || json_extract(o.metadata_json, '$.canonicalRevisionId'), 'canonical-news-article:' || json_extract(o.metadata_json, '$.canonicalArticleId')) THEN substr((SELECT r.image_url FROM intel_news_article_revisions r INDEXED BY idx_news_revision_display WHERE r.id = json_extract(o.metadata_json, '$.canonicalRevisionId')), 1, 4000) ELSE NULL END,
      -- The article's own feed photo kept in Memory (newsPhotos.ts): its revision, when one is kept.
      'savedPhotoRevisionId', CASE WHEN o.kind = 'evidence' AND json_extract(o.metadata_json, '$.upstreamId') IN ('canonical-news-revision:' || json_extract(o.metadata_json, '$.canonicalRevisionId'), 'canonical-news-article:' || json_extract(o.metadata_json, '$.canonicalArticleId')) AND EXISTS (SELECT 1 FROM intel_news_revision_photos p WHERE p.revision_id = json_extract(o.metadata_json, '$.canonicalRevisionId')) THEN json_extract(o.metadata_json, '$.canonicalRevisionId') ELSE NULL END,
      'sourceUrl', json_extract(o.metadata_json, '$.sourceUrl'),
      'source', json_extract(o.metadata_json, '$.source'),
      'provider', json_extract(o.metadata_json, '$.provider'),
      'sourceApp', json_extract(o.metadata_json, '$.sourceApp'),
      'sourceKind', json_extract(o.metadata_json, '$.sourceKind'),
      'sourceTitle', json_extract(o.metadata_json, '$.sourceTitle'),
      'provenanceSourceId', json_extract(o.metadata_json, '$.provenanceSourceId'),
      'marketPacketId', json_extract(o.metadata_json, '$.marketSnapshot.marketPacketId'),
      'marketEndpoint', json_extract(o.metadata_json, '$.marketSnapshot.endpoint'),
      'marketView', json_extract(o.metadata_json, '$.marketView'),
      'symbols', json_extract(o.metadata_json, '$.symbols'),
      'symbol', json_extract(o.metadata_json, '$.symbol'),
      'canonicalArticleId', json_extract(o.metadata_json, '$.canonicalArticleId'),
      'upstreamId', json_extract(o.metadata_json, '$.upstreamId'),
      'canonicalStoryId', ${input.graphProjection ? `CASE WHEN o.kind = 'evidence' AND json_extract(o.metadata_json, '$.upstreamId') IN ('canonical-news-revision:' || json_extract(o.metadata_json, '$.canonicalRevisionId'), 'canonical-news-article:' || json_extract(o.metadata_json, '$.canonicalArticleId')) THEN (SELECT CASE WHEN MIN(story_id) = MAX(story_id) THEN MIN(story_id) END FROM intel_news_observations INDEXED BY idx_news_observations_revision WHERE revision_id = json_extract(o.metadata_json, '$.canonicalRevisionId') AND article_id = json_extract(o.metadata_json, '$.canonicalArticleId')) ELSE NULL END` : 'NULL'},
      'canonicalRevisionId', json_extract(o.metadata_json, '$.canonicalRevisionId'),
      'canonicalRevisionNumber', coalesce(json_extract(o.metadata_json, '$.canonicalRevisionNumber'), (SELECT r.revision_number FROM intel_news_article_revisions r INDEXED BY idx_news_revision_display WHERE r.id=json_extract(o.metadata_json, '$.canonicalRevisionId'))),
      'shortLabel', substr(json_extract(o.metadata_json, '$.shortLabel'),1,80),
      'canonicalTopicSlug', json_extract(o.metadata_json, '$.canonicalTopicSlug'),
      'canonicalTopicFacet', json_extract(o.metadata_json, '$.canonicalTopicFacet'),
      'originSourceId', json_extract(o.metadata_json, '$.originSourceId')
    )` : 'o.metadata_json';
    // A selective keyword's candidate ids bound both the page and the total.
    let keywordScope='';const keywordParams:unknown[]=[];
    const rows = input.relationsOnly || input.exactMatchesOnly && input.includeExactLabelMatches ? [] as any[] : timer.stage('pageMs', () => {
      const anchors=selections?.flatMap(item=>item.objectId?[item.objectId]:[])||[];
      if(anchors.length&&input.after)throw Object.assign(Error('Record comparisons use the bounded graph cursor, not a chronological catalog cursor.'),{statusCode:400});
      const select=`SELECT o.*, ${metadataProjection} AS projection_metadata_json,
        ${liveObjectSourceCountSql('o')} AS source_count`;
      const order='ORDER BY o.updated_at DESC, o.display_label COLLATE NOCASE, o.id DESC';
      let index='';
      if(wordPage){
        const found=reader.db.prepare('SELECT count(*) n FROM (SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ? LIMIT 513)').get(fullText) as {n:number};
        index=found.n<=512?'NOT INDEXED':'INDEXED BY idx_world_memory_objects_live_updated';
      }else if(placeQuery||input.objectIds||input.collection&&['topics','events','places'].includes(input.collection))index=dense?'INDEXED BY idx_world_memory_objects_live_updated':'INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';
      else if(input.collection==='people'&&!input.includeDeleted)index='INDEXED BY idx_memory_library_subtype';
      else if(!input.includeDeleted&&(!input.collection||['all','sources'].includes(input.collection)))index='INDEXED BY idx_world_memory_objects_live_updated';
      if(provenanceByType&&index==='INDEXED BY idx_world_memory_objects_live_updated'){
        index='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';
        keywordScope=` AND o.id IN (${typedScope})`;
        keywordParams.push(...wantedTypes);
      }
      // A small source or app scope drives the read by record id (25 Nov 2026: Predictions' scope of one source made the
      // newest-first index walk all 62k live records, evaluating every admission check on each, 22 s cold or warm). The
      // scope set is index-only to count; a broad scope keeps the newest-first walk, which stops at the page limit.
      if(index==='INDEXED BY idx_world_memory_objects_live_updated'&&(input.sourceIds||input.provenance)){
        const scopeParams:unknown[]=[];
        const scope=reader.db.prepare(`SELECT count(*) n FROM (${objectIdsInSourceScopeSql(input.provenance,input.sourceIds,scopeParams,SMALL_SCOPE+1)})`).get(...scopeParams) as {n:number};
        if(scope.n<=SMALL_SCOPE)index='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';
      }
      // A rare record type does too (30 Nov 2026: Timeline's 589 videos and 369 posts walked all 160,000 live records
      // newest first, 23 s and 30 s on a clone of the operator store, and the read held the whole server for 57 s in the
      // app). The type index counts and lists the candidates; every filter above still applies to them, in the same order.
      if(index==='INDEXED BY idx_world_memory_objects_live_updated'&&typedScope&&isSparseTypeScope()){
        index='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';
        keywordScope=` AND o.id IN (${typedScope})`;
        keywordParams.push(...wantedTypes);
      }
      // A selective keyword drives the read by record id as well (25 Nov 2026: 'SPHEREx' matched one record, yet the
      // newest-first walk ran every admission and source check on all 64k live records first: 8.6-19 s cold on a clone
      // of the operator store; the Library search took 16.8 s in the app). The keyword alone is counted on the bare
      // records, with no checks; when few match, the page reads only those ids and still applies every filter above
      // (same results, same order). A broad keyword keeps the newest-first walk, which stops at the page limit.
      // Full-text candidates (27 Nov 2026): counting them takes milliseconds, where the covering-index count reads the
      // whole index (3.3 s cold after the registry import). Up to FULL_TEXT_SCOPE candidates, the page reads only
      // those ids; the LIKE conditions and every filter still apply, so a match is still a substring match.
      if(fullText&&!wordPage&&index==='INDEXED BY idx_world_memory_objects_live_updated'&&likeStatus==='match'){
        const found=reader.db.prepare(`SELECT count(*) n FROM (SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ? LIMIT ${FULL_TEXT_SCOPE+1})`).get(fullText) as {n:number};
        if(found.n<=FULL_TEXT_SCOPE){index='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';
          if(!wholeWords){keywordScope=` AND ${FULL_TEXT_IDS}`;keywordParams.push(fullText);}}
      }
      // A broad whole-word read keeps the newest-first walk: its full-text scope is already in the conditions.
      if(!keywordScope&&!wholeWords&&index==='INDEXED BY idx_world_memory_objects_live_updated'&&likeStatus==='match'){
        const bare:string[]=[],bareParams:unknown[]=[];
        pushWorldMemoryLikeQuery(bare,bareParams,input.query,searchColumns.map(column=>column.replace(/\bo\./g,'k.')));
        // Through the covering keyword index (migration 66): only the searched columns are read, never whole rows.
        const candidates=`SELECT k.id FROM intel_world_memory_objects k INDEXED BY idx_wm_objects_search_text WHERE k.deleted_at IS NULL AND ${bare.join(' AND ')}`;
        const found=reader.db.prepare(`SELECT count(*) n FROM (${candidates} LIMIT ${SMALL_SCOPE+1})`).get(...bareParams) as {n:number};
        if(found.n<=SMALL_SCOPE){index='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';keywordScope=` AND o.id IN (${candidates})`;keywordParams.push(...bareParams);}
      }
      // Dense media types can still have a sparse indexed text match. Keep
      // the same candidate and fallback selection, but validate each candidate's
      // receipts directly instead of rematerializing the full Feed scope.
      const provenanceByKeyword=scopedTypes&&!provenanceByType&&provenanceClause>=0&&
        input.includeTotal===false&&Boolean(keywordScope)&&index==='INDEXED BY sqlite_autoindex_intel_world_memory_objects_1';
      const pageClauses=provenanceByKeyword?clauses.map((clause,i)=>i===provenanceClause
        ? objectProvenanceSql(input.provenance!,'o',[]) : clause):clauses;
      // Both provenance predicates bind the same source filter in the same order.
      const pageWhere=provenanceByKeyword?`WHERE ${pageClauses.join(' AND ')}`:where;
      const scoped=pageWhere?`${pageWhere}${keywordScope}`:keywordScope?`WHERE 1${keywordScope}`:'';
      if(!anchors.length&&input.collection&&!input.includeDeleted&&!input.compactMetadata&&input.includeTotal===false&&limit<=50){
        // A Library listing does not need wide bodies and exact source counts
        // for rows skipped by the offset or dropped while sorting by date.
        // Choose IDs with all the original gates first. Keep ordering and
        // hydration in the same read snapshot, including one lookahead row.
        const keys=`SELECT o.rowid AS n,o.updated_at AS stamp,o.display_label AS label,o.id AS key
          FROM intel_world_memory_objects o ${index} ${scoped}`;
        const values=[...params,...keywordParams];
        // An unfiltered People tab has three individually time-ordered index
        // ranges. Merge their heads instead of sorting the entire collection.
        const mergeTypes=input.collection==='people'&&!input.query&&!input.provenance&&!input.sourceIds&&!input.objectIds&&!selections&&!input.subtypes;
        const ranges=mergeTypes?['person','organization','company'].map(type=>`${keys} AND ${librarySubtypeSql('o')}='${type}'`):[keys];
        return reader.db.prepare(`WITH page AS MATERIALIZED (
          ${ranges.join(' UNION ALL ')}
          ORDER BY stamp DESC,label COLLATE NOCASE,key DESC LIMIT ? OFFSET ?
        ) SELECT o.*, ${liveObjectSourceCountSql('o')} AS source_count
          FROM page CROSS JOIN intel_world_memory_objects o ON o.rowid=page.n
          ORDER BY page.stamp DESC,page.label COLLATE NOCASE,page.key DESC`)
          .all(...ranges.flatMap(()=>values),limit+1,offset) as any[];
      }
      if(!anchors.length)return reader.db.prepare(`${select} FROM intel_world_memory_objects o ${index} ${scoped} ${order} LIMIT ? OFFSET ?`).all(...params,...keywordParams,limit+1,offset) as any[];
      // At most eight indexed lookups precede the ordinary chronological scan.
      // Never CASE-sort/materialize a whole broad topic to promote its records.
      const marks=anchors.map(()=>'?').join(','),first=reader.db.prepare(`${select} FROM intel_world_memory_objects o INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ${scoped} AND o.id IN (${marks}) ${order}`).all(...params,...keywordParams,...anchors) as any[];
      const preferred=first.slice(offset,offset+limit+1),remaining=limit+1-preferred.length;
      if(!remaining)return preferred;
      return [...preferred,...reader.db.prepare(`${select} FROM intel_world_memory_objects o ${index} ${scoped} AND o.id NOT IN (${marks}) ${order} LIMIT ? OFFSET ?`).all(...params,...keywordParams,...anchors,remaining,Math.max(0,offset-first.length))] as any[];
    });
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const includeTotal = input.includeTotal !== false;
    // Equality seeks the label index and shares the ordinary page's admission
    // and scope filters in this same read snapshot. Do not CASE-rank the page:
    // Neural's chronological cursor comparator must remain unchanged.
    let exactRows = input.includeExactLabelMatches && !placeQuery && !input.after && offset === 0 && input.query?.trim()
      ? reader.db.prepare(
        'SELECT o.*, '+metadataProjection+' AS projection_metadata_json, '+
        liveObjectSourceCountSql('o')+' AS source_count '+
        'FROM intel_world_memory_objects o INDEXED BY idx_world_memory_objects_label WHERE '+
        [...scopeClauses, 'o.normalized_label = lower(?)'].join(' AND ')+
        ' LIMIT ?'
      ).all(...scopeParams, input.query.trim().slice(0,256), Math.min(8,limit)) as any[]
      : [];
    if(input.includeExactLabelMatches&&!input.after&&offset===0&&input.query?.trim()&&!/^(text|topic):/.test(input.query)&&!placeQuery){
      const aliasRows=reader.db.prepare('SELECT o.*, '+metadataProjection+' AS projection_metadata_json, '+
        liveObjectSourceCountSql('o')+' AS source_count '+
        'FROM intel_world_memory_identity_anchors a INDEXED BY idx_memory_identity_anchor_lookup JOIN intel_world_memory_objects o ON o.id=a.object_id WHERE '+
        [...scopeClauses,"a.scheme IN ('approved_alias','search_alias')",'a.value=?'].join(' AND ')+' LIMIT ?')
        .all(...scopeParams,normalizeEntityAlias(input.query),Math.min(8,limit)) as any[];
      exactRows=[...new Map([...exactRows,...aliasRows].map(row=>[row.id,row])).values()];
    }
    const total = includeTotal && !(input.exactMatchesOnly && input.includeExactLabelMatches)
      // A whole-word count seeks its full-text ids; left to the planner it walked every record (14 s on a clone of the
      // operator store for 11 matches, 27 Nov 2026); so does a small substring candidate set (an identifier: 13 s).
      ? timer.stage('countMs', () => {
        // Likewise a sparse type tab or a list of ids: the count seeks those ids instead of walking every live record.
        const byId=(wholeWords&&likeStatus==='match')||keywordScope.trim()||input.objectIds||(!dense&&!wholeWords&&input.collection&&['topics','events','places'].includes(input.collection))?'INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ':'';
        const scopedCount=keywordScope?(countWhere?`${countWhere}${keywordScope}`:`WHERE 1${keywordScope}`):countWhere;
        return Number((reader.db.prepare(`SELECT COUNT(*) AS value FROM intel_world_memory_objects o ${byId}${scopedCount}`).get(...countParams,...keywordParams) as any)?.value || 0);
      })
      : offset + pageRows.length + (hasMore ? 1 : 0);
    const objectIds = [...new Set(input.relationsOnly ? input.objectIds || [] : [...exactRows,...pageRows].map((row) => String(row.id)))], within = input.relationsWithin;
    let relations: WorldMemoryRelation[] = [];
    let relationsHasMore = false;
    if (input.includeRelations && objectIds.length) {
      const relationLimit = Math.max(1, Math.min(Number(input.relationLimit || 5_000), 5_000));
      const placeholders = objectIds.map(() => '?').join(',');
      const hubThreshold = (relationLimit + (input.relationOffset || 0)) * 4;
      // This is only a query-plan heuristic, not a result cap. Probe at most
      // threshold+1 entries per endpoint index instead of counting every edge
      // of a cold high-degree hub before returning its first connection page.
      const degree = within ? { n: 0 } : reader.db.prepare(`SELECT
        (SELECT COUNT(*) FROM (SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_source WHERE source_object_id IN (${placeholders}) LIMIT ?)) +
        (SELECT COUNT(*) FROM (SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target WHERE target_object_id IN (${placeholders}) LIMIT ?)) AS n`).get(...objectIds, hubThreshold + 1, ...objectIds, hubThreshold + 1) as { n: number };
      // Sparse neighborhoods benefit from endpoint lookups. Large hubs benefit
      // from walking the live chronological index and stopping at the page
      // boundary instead of sorting/materializing thousands of incident rows.
      // In a source scope, a shared hub can have many unrelated links while
      // fewer than one page are eligible. A global ordered scan would then
      // inspect the entire corpus; retain indexed endpoint candidates there.
      const orderedHubRead = !input.sourceIds && !input.provenance && degree.n > hubThreshold;
      const relationClauses = [
        'r.deleted_at IS NULL',
        'source_object.deleted_at IS NULL',
        'target_object.deleted_at IS NULL',
        worldMemoryObjectSourceLivenessSql('source_object'),
        worldMemoryObjectSourceLivenessSql('target_object'),
        orderedHubRead ? `(r.source_object_id IN (${placeholders}) OR r.target_object_id IN (${placeholders}))` : within ? withinSql(reader.db, within, objectIds) : `r.id IN (
          SELECT id FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_source WHERE source_object_id IN (${objectIds.map(() => '?').join(',')})
          UNION
          SELECT id FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target WHERE target_object_id IN (${objectIds.map(() => '?').join(',')})
        )`,
      ];
      const relationParams: unknown[] = within ? [JSON.stringify(objectIds), JSON.stringify(within.ids)] : [...objectIds, ...objectIds];
      appendWorldMemoryRelationReadPolicy(relationClauses, relationParams, 'r', policy);
      appendWorldMemoryObjectReadPolicy(relationClauses, relationParams, 'source_object', policy);
      appendWorldMemoryObjectReadPolicy(relationClauses, relationParams, 'target_object', policy);
      if(input.sourceIds || input.provenance){
        for(const alias of ['source_object','target_object']) relationClauses.push(`${alias}.id IN (${objectIdsInSourceScopeSql(input.provenance,input.sourceIds,relationParams)})`);
      }
      if(input.graphProjection){relationClauses.push(currentArticleRevisionSql('source_object',{policy,params:relationParams,provenance:input.provenance,sourceIds:input.sourceIds}),currentArticleRevisionSql('target_object',{policy,params:relationParams,provenance:input.provenance,sourceIds:input.sourceIds}));}
      // A shared pair of endpoints isn't a source receipt for the link between them.
      if (input.sourceIds || input.provenance) {
        relationClauses.push(relationProvenanceSql(input.provenance ?? {}, 'r', relationParams, input.sourceIds));
      }
      if (input.modelUse) {
        // Receipts can originate in a different source from either endpoint.
        relationClauses.push(worldMemoryModelUseSql('source_object', input.modelUse,input.modelAudience),
          worldMemoryModelUseSql('target_object', input.modelUse,input.modelAudience),
          "COALESCE(r.relation_key,'') NOT GLOB 'operator-link:*'",
          "COALESCE(r.relation_key,'') NOT GLOB 'hierarchy:operator_branch:*'",
          "COALESCE(r.hierarchy_scheme,'')<>'operator_branch'",
          `NOT EXISTS (
            SELECT 1 FROM (${relationSourceIdsSql('r')}) AS support
            LEFT JOIN intel_world_memory_sources s ON s.id=support.source_id
            WHERE support.source_id IS NOT NULL AND ${unavailableModelSource('s',input.modelUse,input.modelAudience)}
          )`);
      }
      if(input.relationAfter){relationClauses.push('(r.updated_at < ? OR (r.updated_at = ? AND r.id < ?))');relationParams.push(input.relationAfter.updatedAt,input.relationAfter.updatedAt,input.relationAfter.id);}
      const relationProjection = input.graphProjection ? `r.id, r.relation_key, r.source_object_id, r.target_object_id,
        r.relation_type, r.direction, r.label, r.description, r.confidence, r.computed_confidence,
        r.confidence_mode, r.status, r.evidence_json, r.origin_source_id,
        r.epistemic_status, r.validation_status, r.quarantine_status,
        r.created_at, r.updated_at, r.deleted_at, r.deleted_reason, r.revision, r.hierarchy_scheme, r.valid_from, r.valid_to,
        json_object(${['basis', 'confidenceOrigin', 'canonicalTopicUri', 'canonicalTopicFacet', 'canonicalTopicRelation', 'canonicalTopicEvidenceIds', 'canonicalTopicEvidenceStrength', 'canonicalTopicClassifierVersion', 'canonicalTopicTaxonomyVersion', 'automaticPolicyId', 'operatorReviewed', 'originSourceId','validFrom','validTo'].map((key) => `'${key}', json_extract(r.metadata_json, '$.${key}')`).join(',')}) AS metadata_json` : 'r.*';
      const relationRows = reader.db.prepare(`
        SELECT ${relationProjection}
        FROM intel_world_memory_relations r INDEXED BY ${orderedHubRead ? 'idx_world_memory_relations_live_updated' : 'sqlite_autoindex_intel_world_memory_relations_1'}
        CROSS JOIN intel_world_memory_objects source_object INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ON source_object.id = r.source_object_id
        CROSS JOIN intel_world_memory_objects target_object INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ON target_object.id = r.target_object_id
        WHERE ${relationClauses.join(' AND ')}
        ORDER BY r.updated_at DESC, r.id DESC LIMIT ? OFFSET ?
      `).all(...relationParams, relationLimit + 1, Math.max(0, input.relationOffset || 0)) as any[];
      relationsHasMore = relationRows.length > relationLimit;
      relations = relationRows.slice(0, relationLimit).map((row) => reader.relationFromRow(row));
    }
    const result = {
      ...(input.includeExactLabelMatches ? {exactMatches: exactRows.map(row => reader.objectFromRow(input.compactMetadata ? {...row,metadata_json:row.projection_metadata_json} : row))} : {}),
      objects: input.collection && !input.compactMetadata
        ? withRevisionPhotos(reader.db, pageRows.map((row) => reader.objectFromRow(row)))
        : pageRows.map((row) => reader.objectFromRow(input.compactMetadata
          ? { ...row, metadata_json: row.projection_metadata_json }
          : row)),
      total,
      hasMore,
      relations,
      relationsHasMore,
      graphRevision: timer.stage('revisionMs', () => reader.getGraphRevision()),
      policyProfile: policy.profile,
      policyFingerprint,
    };
    logWorldMemoryReadTiming('world_memory_objects_read', {
      limit,
      offset,
      includeTotal,
      rowCount: result.objects.length,
      hasMore,
      graphRevision: result.graphRevision,
      policyProfile: policy.profile,
      timings: timer.finish(),
    });
    return result;
    })();
}
