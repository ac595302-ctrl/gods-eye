import type {IntelRuntimeStore} from './intelRuntimeStore';
import type Database from 'better-sqlite3';
import {mapGraphPinSchema,type MapGraphPin} from '../../../shared/graphHandoff';

type Locator={objectId:string;sourceId:string;article?:{id:string;revision:string}};
// Bulk PK lookup for the current review snapshot. It only returns pins. The graph
// reader separately checks every source, original, grant and membership path.
export function worldGraphPins(store:IntelRuntimeStore,rows:Locator[]){
  if(!rows.length)return [];
  if(rows.length>223)throw Error('Choose fewer map records.');
  const db=(store as unknown as {db:Database.Database}).db;
  const result:MapGraphPin[]=[];
  const sql=`SELECT x.key AS seq,o.revision,s.content_hash AS version,l.generation,l.policy_revision AS policy,
      l.updated_at AS changed
    FROM json_each(?) x
    CROSS JOIN intel_world_memory_objects o ON o.id=json_extract(x.value,'$.objectId')
    CROSS JOIN intel_world_memory_sources s ON s.id=json_extract(x.value,'$.sourceId')
    CROSS JOIN intel_world_memory_source_lifecycle l ON l.source_id=s.id
    WHERE l.state='live' AND l.content_revision=s.content_hash
      AND o.deleted_at IS NULL AND o.quarantine_status='clear' AND o.review_status IN ('verified','unreviewed')
      AND s.deleted_at IS NULL AND s.quarantine_status='clear'
      AND s.sensitivity IN ('public','internal') AND o.sensitivity IN ('public','internal')
      AND CASE WHEN json_extract(x.value,'$.article') IS NULL THEN
        EXISTS(SELECT 1 FROM intel_world_memory_object_sources os WHERE os.object_id=o.id AND os.source_id=s.id)
      ELSE EXISTS(
        SELECT 1 FROM intel_news_articles a
        CROSS JOIN intel_news_memory_projections p ON p.revision_id=a.current_revision_id AND p.projection_policy='candidate_only'
        CROSS JOIN intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_batch_target
          ON d.batch_id=p.promotion_batch_id AND d.candidate_type='object' AND d.canonical_target_id=o.id
        WHERE a.id=json_extract(x.value,'$.article.id') AND a.current_revision_id=json_extract(x.value,'$.article.revision')
          AND p.world_memory_source_id=s.id AND p.status='projected' AND p.promoted_at IS NOT NULL
          AND coalesce(p.review_status,'')!='rejected' AND s.sensitivity='public' AND o.kind='evidence'
          AND o.canonical_key='upstream:evidence:canonical-news-article:'||lower(a.id)
          AND json_extract(s.metadata_json,'$.canonicalRevisionId')=a.current_revision_id
          AND json_extract(s.metadata_json,'$.canonicalArticleId')=a.id
      ) END ORDER BY x.key`;
  for(const row of db.prepare(sql).iterate(JSON.stringify(rows)) as Iterable<Record<string,unknown>&{seq:number}>){
    const {seq,...fields}=row;
    const locator=rows[seq];
    const pin=mapGraphPinSchema.safeParse({objectId:locator.objectId,sourceId:locator.sourceId,
      ...(locator.article?{article:locator.article}:{}),...fields});
    if(pin.success)result.push(pin.data);
  }
  return result;
}
