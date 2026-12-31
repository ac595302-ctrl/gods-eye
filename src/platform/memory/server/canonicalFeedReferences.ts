import { isPlaceQuery, placeRevisionPredicate } from './hierarchy/placeSearch';
import type Database from 'better-sqlite3';
import {coldJson} from './storage/coldJson';
import { newsOrigin } from '../../../shared/newsOrigin';
import { publicSituationUrl } from '../../../features/world-map/contracts/situationFilter';
import {normalizeCanonicalNewsUrl} from '../../../features/global-feed/runtime/canonical-news/canonicalNewsIdentity';
import {retainedFeedPresentation, type RetainedFeedPresentation} from '../../../features/global-feed/runtime/canonical-news/retainedFeedPresentation';

export interface FeedReferenceInput {id:string;url:string;includeMemorySource?:boolean;publicOnly?:boolean}
export interface FeedReferenceSearch {query:string;limit:number;plan?:'sparse'}
export type CanonicalFeedReference={status:'unknown'}|{status:'withdrawn'}|{status:'available';objectId?:string;articleId:string;revisionId:string;title:string;publisher:string;url:string;date:string;summary:string;image:string;topicSnippet:string;presentation:RetainedFeedPresentation;worldMemorySourceId?:string|null;projectionId?:string;projectedSourceApproved?:boolean};

const RECENT_WINDOW = 512;

/** A small store is already cheap to walk. On a heavily edited archive the
 * current-only walk can also win over scanning every old edition. Sample a
 * bounded set for cost only. No record or permission is decided by this probe. */
function preferRevisionScan(db: Database.Database) {
  const sample = db.prepare(`SELECT count(*) AS articles, avg(revision_count) AS editions FROM (
    SELECT revision_count FROM intel_news_articles INDEXED BY idx_news_articles_recent
    ORDER BY last_observed_at DESC LIMIT ?
  )`).get(RECENT_WINDOW + 1) as { articles: number; editions: number | null };
  return sample.articles > RECENT_WINDOW && (sample.editions ?? 0) <= 2;
}

/** A saved area can have several sparse names. Walking every article by recency
 * and opening its revision in that order makes each missing name a random read
 * across the store. Try a small prefix in the exact final order for common names.
 * If it cannot fill the candidate page, filter revision text in storage order and
 * seek only the matching articles. Both reads share the caller's snapshot and
 * the same current-edition, ordering and candidate budget. */
function sparseCandidates(db: Database.Database, predicate: string, terms: string[], budget: number) {
  const order = 'ORDER BY a.last_observed_at DESC, a.id';
  const page = `WHERE ${predicate} ${order} LIMIT ?`;
  const recent = db.prepare(`WITH recent AS MATERIALIZED (
    SELECT a.id, a.normalized_url, a.current_revision_id, a.last_observed_at
    FROM intel_news_articles a INDEXED BY idx_news_articles_recent ${order} LIMIT ${RECENT_WINDOW}
  ) SELECT a.id, a.normalized_url url FROM recent a
    CROSS JOIN intel_news_article_revisions r ON r.id=a.current_revision_id AND r.article_id=a.id
    ${page}`).all(...terms, budget) as FeedReferenceInput[];
  if (recent.length === budget) return recent;
  return db.prepare(`SELECT a.id, a.normalized_url url
    FROM intel_news_article_revisions r NOT INDEXED
    CROSS JOIN intel_news_articles a ON a.id=r.article_id AND a.current_revision_id=r.id
    ${page}`).all(...terms, budget) as FeedReferenceInput[];
}

/** Discovery returns thin, policy-validated references, without a corpus count
 * or serializing full article bodies. Run disk-backed searches in the reader. */
export function searchCanonicalFeedReferences(db:Database.Database,input:FeedReferenceSearch):CanonicalFeedReference[]{
 if (isPlaceQuery(input.query)) {
   const limit=Math.max(1,Math.min(50,Math.trunc(input.limit)||12));
   return db.transaction(()=>{
     const values:unknown[]=[];
     const predicate=placeRevisionPredicate(values,input.query);
     const rows=db.prepare(`SELECT DISTINCT article.id,article.normalized_url url,article.last_observed_at
       FROM intel_news_place_index geo
       CROSS JOIN intel_news_article_revisions revision INDEXED BY idx_news_revision_display ON revision.id=geo.revision_id
       CROSS JOIN intel_news_articles article ON article.id=revision.article_id AND article.current_revision_id=revision.id
       WHERE ${predicate} ORDER BY article.last_observed_at DESC,article.id LIMIT ?`).all(...values,limit*2) as FeedReferenceInput[];
     return resolveCanonicalFeedReferences(db,rows).filter(row=>row.status==='available'&&row.presentation.articlePlace?.place?.placePath?.length).slice(0,limit);
   })();
 }
 const words=[...new Set(input.query.match(/[\p{L}\p{N}]+/gu)||[])].slice(0,8);
 if(!words.length)return [];
 const limit=Math.max(1,Math.min(50,Math.trunc(input.limit)||12));
 const clauses=words.map(()=>'(lower(r.title) LIKE ? OR lower(r.summary) LIKE ? OR lower(r.publisher) LIKE ?)');
 const params=words.flatMap(word=>Array(3).fill('%'+word.toLowerCase()+'%'));
 return db.transaction(()=>{
  const predicate = clauses.join(' AND ');
  const rows = input.plan === 'sparse' && preferRevisionScan(db)
    ? sparseCandidates(db, predicate, params, limit * 2)
    : db.prepare(`SELECT a.id,a.normalized_url url FROM intel_news_articles a
      JOIN intel_news_article_revisions r ON r.id=a.current_revision_id
      WHERE ${predicate} ORDER BY a.last_observed_at DESC,a.id LIMIT ?`).all(...params,limit*2) as FeedReferenceInput[];
  return resolveCanonicalFeedReferences(db,rows).filter(row=>row.status==='available').slice(0,limit);
 })();
}
/** Candidate indexes are locators, never authority over a known publication.
 * Bounded point reads deliberately avoid the discovery API's LIKE/count scan.
 * Unknown legacy candidates remain explicit migration work for their producer. */
export function resolveCanonicalFeedReferences(db:Database.Database,inputs:FeedReferenceInput[]):CanonicalFeedReference[]{
 if(inputs.length>200)throw Error('Resolve at most 200 Feed references per snapshot.');
 return db.transaction(()=>{
  const read=db.prepare(`SELECT a.id article_id,a.normalized_url,a.last_observed_at,(SELECT id FROM intel_world_memory_objects WHERE canonical_key='upstream:evidence:canonical-news-article:'||lower(a.id)) object_id,r.id revision_id,r.title,substr(r.summary,1,3000) summary,substr(r.content,1,3000) content,r.publisher,r.published_at,r.image_url,
    r.metadata_json revision_details,
    p.id projection_id,p.status projection_status,p.review_status,p.promoted_at,p.world_memory_source_id,
    s.deleted_at,s.quarantine_status,s.sensitivity source_sensitivity,
    coalesce(julianday(json_extract(s.metadata_json,'$.policyEnvelope.expiresAt'))<=julianday('now'),0) source_expired,
    json_extract(s.metadata_json,'$.canonicalRevisionId') source_revision,json_extract(s.metadata_json,'$.policyEnvelope.modelProcessing') model_processing,
    CASE WHEN p.promoted_at IS NULL THEN 1 ELSE EXISTS(
      SELECT 1 FROM intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_batch_target
      CROSS JOIN intel_world_memory_objects o ON o.id=d.canonical_target_id
      WHERE d.batch_id=p.promotion_batch_id AND d.candidate_type='object' AND o.kind='evidence'
       AND (json_extract(o.metadata_json,'$.canonicalRevisionId')=r.id OR json_extract(o.metadata_json,'$.upstreamId')='canonical-news-article:'||a.id)
       AND o.deleted_at IS NULL AND o.review_status!='rejected' AND coalesce(o.quarantine_status,'clear')='clear'
    ) END publication_live
    FROM intel_news_articles a
    JOIN intel_news_article_revisions r ON r.id=a.current_revision_id
    LEFT JOIN intel_news_memory_projections p ON p.revision_id=r.id AND p.projection_policy='candidate_only'
    LEFT JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id
    WHERE a.id=coalesce((SELECT id FROM intel_news_articles WHERE id=?),(SELECT id FROM intel_news_articles WHERE identity_key=?))`);
  const origin = inputs.some(input => input.publicOnly) ? db.prepare('SELECT provider FROM intel_news_observations WHERE article_id=? AND revision_id=? ORDER BY observed_at LIMIT 1') : undefined;
  return inputs.map(input=>{
   const url=normalizeCanonicalNewsUrl(input.url),row=read.get(input.id,url?'url:'+url:'')as any;
   if(!row)return {status:'unknown'};
   if(row.review_status==='rejected'||row.projection_status==='skipped'||!row.publication_live||row.projection_status==='projected'&&(!row.world_memory_source_id||row.deleted_at||row.source_expired||row.source_revision!==row.revision_id||row.quarantine_status!=='clear'||row.source_sensitivity!=='public'||row.model_processing&&row.model_processing!=='allowed'))return {status:'withdrawn'};
   const details=JSON.parse(coldJson(db).text(row.revision_details)||'{}')as Record<string,unknown>;
   if (input.publicOnly) {
     const provider = origin?.get(row.article_id, row.revision_id) as {provider?:string} | undefined;
     const flags = newsOrigin(provider, details, details.article);
     if (!provider?.provider || !publicSituationUrl(row.normalized_url) || flags.privateSourceType || flags.modelGenerated || flags.synthetic)
       return {status:'withdrawn'};
   }
   return {status:'available',...(row.object_id?{objectId:String(row.object_id)}:{}),...(input.includeMemorySource?{worldMemorySourceId:row.world_memory_source_id?String(row.world_memory_source_id):null,projectedSourceApproved:row.projection_status==='projected'&&row.review_status==='approved',...(row.projection_id?{projectionId:String(row.projection_id)}:{})}:{}),articleId:String(row.article_id),revisionId:String(row.revision_id),title:String(row.title),publisher:String(details.publisherDisplayName||details.rawSourceLabel||row.publisher),url:String(row.normalized_url||url||''),date:String(row.published_at||row.last_observed_at),summary:String(row.content||row.summary).slice(0,3000),image:String(row.image_url||''),topicSnippet:String(row.summary||''),presentation:retainedFeedPresentation(details)};
  });
 })();
}

/** A bounded current-publication read for the live surfaces. The recent
 * observation index limits the work regardless of archive size. The actual
 * publisher date selects and orders the candidates, never the observation date. */
export function readLiveCanonicalFeedReferences(db: Database.Database, now = Date.now()) {
  return db.transaction(() => {
    const recent = db.prepare(`WITH recent AS MATERIALIZED (
      SELECT id, normalized_url, current_revision_id FROM intel_news_articles INDEXED BY idx_news_articles_recent
      ORDER BY last_observed_at DESC LIMIT 512
    ) SELECT a.id, a.normalized_url url, r.published_at date
      FROM recent a CROSS JOIN intel_news_article_revisions r ON r.id=a.current_revision_id`).all() as Array<FeedReferenceInput & { date: string | null }>;
    const current = recent.flatMap(({id,url,date}) => {
      const published = Date.parse(date || '');
      return Number.isFinite(published) && published <= now && published >= now - 3 * 86_400_000
        ? [{ id, url: url || '', published, date: date!, publicOnly: true }] : [];
    }).sort((a,b) => b.published - a.published || a.id.localeCompare(b.id));
    // Withdrawals and private revisions must not crowd permitted reports out of the window.
    const visible: Extract<CanonicalFeedReference, { status: 'available' }>[] = [];
    for (let offset = 0; offset < current.length && visible.length < 160; offset += 160) {
      const batch = current.slice(offset, offset + 160);
      const resolved = resolveCanonicalFeedReferences(db, batch);
      for (const [index, ref] of resolved.entries()) {
        if (ref.status === 'available') visible.push({ ...ref, date: batch[index].date });
        if (visible.length === 160) break;
      }
    }
    return visible;
  })();
}

/** One indexed read for transient display caches. The server supplies the current
 * article ID for each still-public revision. No bodies, previews or pin authority
 * are returned, and no older version is substituted for a requested edition. */
export function availableFeedEditions(db: Database.Database, revisionIds: readonly string[]) {
  if (revisionIds.length > 2400) throw Error('Too many editions in a display check.');
  if (!revisionIds.length) return [];
  return db.prepare(`SELECT r.id revisionId, a.id articleId
    FROM json_each(?) wanted
    CROSS JOIN intel_news_article_revisions r ON r.id = wanted.value
    CROSS JOIN intel_news_articles a ON a.id = r.article_id AND a.current_revision_id = r.id
    CROSS JOIN intel_news_memory_projections p ON p.revision_id=r.id AND p.projection_policy='candidate_only'
    LEFT JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id
    WHERE coalesce(p.review_status,'')!='rejected' AND (p.status='pending' OR
      (p.status='projected' AND s.deleted_at IS NULL AND s.quarantine_status='clear' AND s.sensitivity='public'
        AND json_extract(s.metadata_json,'$.canonicalRevisionId')=r.id
        AND coalesce(json_extract(s.metadata_json,'$.policyEnvelope.modelProcessing'),'allowed')='allowed'
        AND coalesce(julianday(json_extract(s.metadata_json,'$.policyEnvelope.expiresAt'))<=julianday('now'),0)=0))
      AND (p.promoted_at IS NULL OR EXISTS (
        SELECT 1 FROM intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_batch_target
        CROSS JOIN intel_world_memory_objects o ON o.id=d.canonical_target_id
        WHERE d.batch_id=p.promotion_batch_id AND d.candidate_type='object' AND o.kind='evidence'
          AND (json_extract(o.metadata_json,'$.canonicalRevisionId')=r.id OR json_extract(o.metadata_json,'$.upstreamId')='canonical-news-article:'||a.id)
          AND o.deleted_at IS NULL AND o.review_status!='rejected' AND coalesce(o.quarantine_status,'clear')='clear'
      ))`).all(JSON.stringify([...new Set(revisionIds)])) as {revisionId:string;articleId:string}[];
}
