import {ARTICLE_TOPIC_REGISTRY,normalizeTopicAlias,resolveArticleTopic} from '../../../../features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import type {WorldMemoryCatalogReader} from './readCatalog';
import {appendWorldMemoryObjectReadPolicy,appendWorldMemoryRelationReadPolicy,worldMemoryObjectSourceLivenessSql} from '../worldMemoryReadPolicySql';
import type {ResolvedWorldMemoryReadPolicy} from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';

/** Discovery uses the existing classifier vocabulary, including its hierarchy.
 * It does not create concepts or classify new source content. */
export function topicDescendants(value:string){
 const root=resolveArticleTopic(value);if(!root)return [];
 const ids=new Set([root.id]);let previous=0;
 while(previous!==ids.size){previous=ids.size;for(const item of ARTICLE_TOPIC_REGISTRY)if(item.parentIds.some(id=>ids.has(id)))ids.add(item.id);}
 return ARTICLE_TOPIC_REGISTRY.filter(item=>ids.has(item.id));
}
export function discoverMemoryTopics(query:string){
 const needle=normalizeTopicAlias(query.replace(/^topic:/i,''));if(needle.length<2)return [];
 return ARTICLE_TOPIC_REGISTRY.filter(entry=>entry.facet==='subject').map(entry=>{
  const aliases=[entry.label,entry.slug,...entry.aliases].map(normalizeTopicAlias);
  const exact=aliases.includes(needle),prefix=needle.length>=3&&aliases.some(alias=>alias.split('-').some(word=>word.startsWith(needle))||alias.startsWith(needle));
  return {entry,score:exact?3:needle.length>=3&&aliases.some(alias=>alias.startsWith(needle))?2:prefix?1:0};
 }).filter(item=>item.score).sort((a,b)=>b.score-a.score||a.entry.label.localeCompare(b.entry.label)).slice(0,5).map(({entry})=>({label:entry.label,slug:entry.slug,query:'topic:'+entry.label,related:topicDescendants(entry.slug).filter(item=>item.id!==entry.id).map(item=>item.label)}));
}
/** One explicit topic assertion, never a walk through co-occurrence links. */
export function pushMemoryTopicQuery(reader:WorldMemoryCatalogReader,clauses:string[],params:unknown[],query:string,policy:ResolvedWorldMemoryReadPolicy){
 const topics=topicDescendants(query.slice(6));if(!topics.length){clauses.push('0');return;}
 const topicClauses=['t.deleted_at IS NULL',worldMemoryObjectSourceLivenessSql('t'),`(json_extract(t.metadata_json,'$.canonicalTopicUri') IN (${topics.map(()=>'?').join(',')}) OR (t.subtype IN ('topic','concept') AND t.normalized_label IN (${topics.map(()=>'?').join(',')})))`],topicParams:unknown[]=[...topics.map(t=>t.conceptUri),...topics.map(t=>t.label.toLocaleLowerCase())];
 appendWorldMemoryObjectReadPolicy(topicClauses,topicParams,'t',policy);
 const rows=reader.db.prepare('SELECT t.id FROM intel_world_memory_objects t WHERE '+topicClauses.join(' AND ')).all(...topicParams) as {id:string}[];
 if(!rows.length){clauses.push('0');return;}
 const ids=rows.map(row=>row.id),placeholders=ids.map(()=>'?').join(',');
 const relationClauses=[`r.target_object_id IN (${placeholders})`,`r.relation_type IN ('tagged_with','about')`,'r.deleted_at IS NULL'],relationParams:unknown[]=[...ids];
 appendWorldMemoryRelationReadPolicy(relationClauses,relationParams,'r',policy);
 relationClauses.push('(r.origin_source_id IS NULL OR EXISTS (SELECT 1 FROM intel_world_memory_sources s WHERE s.id=r.origin_source_id AND s.deleted_at IS NULL))');
 clauses.push(`(o.id IN (${placeholders}) OR o.id IN (SELECT r.source_object_id FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_target WHERE ${relationClauses.join(' AND ')}))`);
 params.push(...ids,...relationParams);
}
