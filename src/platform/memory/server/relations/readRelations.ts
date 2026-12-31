import {objectProvenanceSql,relationProvenanceSql} from '../memoryProvenanceSql';
import type Database from 'better-sqlite3';
import type {WorldMemoryRelation} from '../../../../types/worldMemory';
import type {WorldMemoryReadPolicyProfile} from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import {resolveWorldMemoryReadPolicy,worldMemoryReadPolicyFingerprint} from '../../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import {appendWorldMemoryObjectReadPolicy,appendWorldMemoryRelationReadPolicy,worldMemoryObjectSourceLivenessSql} from '../worldMemoryReadPolicySql';
import {pushWorldMemoryLikeQuery} from '../../../../utils/worldMemoryLikeQuery';
import {createWorldMemoryReadTimer,logWorldMemoryReadTiming} from '../worldMemoryReadTimings';

export type WorldMemoryRelationReadInput={objectIds?:string[];provenance?:import("../../../../shared/memoryProvenance").MemoryProvenanceFilter;query?:string;limit?:number;offset?:number;includeTotal?:boolean;policyProfile?:WorldMemoryReadPolicyProfile};
export interface WorldMemoryRelationReader{
  db:{prepare(sql:string):Pick<Database.Statement,'all'|'get'>;transaction:Database.Database['transaction']};
  getGraphRevision():number;
  relationFromRow(row:any):WorldMemoryRelation;
}
/** Store-owned connection/mappers, query-owned policy and snapshot. No write
 * SQL or migration lives here. Revision cache fallback remains store-owned. */
export function readWorldMemoryRelations(reader:WorldMemoryRelationReader,input:WorldMemoryRelationReadInput={}){
    // See listWorldMemoryObjects: every independently paged response carries
    // the epoch from the same read transaction as its rows.
    return reader.db.transaction(() => {
    const policy = resolveWorldMemoryReadPolicy(input.policyProfile || 'legacy-compatible');
    const policyFingerprint = worldMemoryReadPolicyFingerprint(policy);
    const timer = createWorldMemoryReadTimer();
    const clauses = [
      'r.deleted_at IS NULL',
      'source.deleted_at IS NULL',
      'target.deleted_at IS NULL',
      worldMemoryObjectSourceLivenessSql('source'),
      worldMemoryObjectSourceLivenessSql('target'),
    ];
    const params: unknown[] = [];
    let hub=false;
    if(input.objectIds?.length){
      const ids=[...new Set(input.objectIds)].slice(0,100),marks=ids.map(()=>'?').join(',');
      // A country can have thousands of incoming articles. Intersect the two
      // endpoint indexes with the ordered live index by SQLite rowid. The
      // membership check then needs no evidence, JSON or endpoint records for
      // unrelated rows, and the unchanged policy checks stop at the page.
      if(ids.length===1&&input.includeTotal===false&&!input.query&&!input.provenance){
        const threshold=4*(Math.min(2000,Math.max(1,Number(input.limit||500)))+Math.max(0,Number(input.offset||0)));
        const degree=reader.db.prepare(`SELECT count(*) n FROM (
          SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_source WHERE source_object_id=?
          UNION ALL SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target WHERE target_object_id=? LIMIT ?
        )`).get(ids[0],ids[0],threshold+1) as {n:number};
        hub=degree.n>threshold;
      }
      // Seek incident IDs before evaluating endpoint liveness/policy. The
      // deleted-at index otherwise walks every unrelated relationship even
      // when inspecting a record with only one or two connections.
      if(hub)clauses.unshift(`r.rowid IN (SELECT rowid FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_source WHERE source_object_id=?
        UNION ALL SELECT rowid FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target WHERE target_object_id=?)`);
      else clauses.push(`r.id IN (SELECT id FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_source WHERE source_object_id IN (${marks}) UNION SELECT id FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_target WHERE target_object_id IN (${marks}))`);
      params.push(...ids,...ids);
    }
    appendWorldMemoryRelationReadPolicy(clauses, params, 'r', policy);
    appendWorldMemoryObjectReadPolicy(clauses, params, 'source', policy);
    appendWorldMemoryObjectReadPolicy(clauses, params, 'target', policy);
    if(input.provenance){clauses.push(objectProvenanceSql(input.provenance,'source',params));clauses.push(objectProvenanceSql(input.provenance,'target',params));clauses.push(relationProvenanceSql(input.provenance,'r',params));}
    const likeStatus = pushWorldMemoryLikeQuery(clauses, params, input.query, [
      'lower(r.label)',
      'lower(r.relation_type)',
      'lower(r.description)',
      'source.normalized_label',
      'target.normalized_label',
    ]);
    if (likeStatus === 'empty') {
      const graphRevision = timer.stage('revisionMs', () => reader.getGraphRevision());
      return {
        relations: [],
        total: 0,
        hasMore: false,
        graphRevision,
        policyProfile: policy.profile,
        policyFingerprint,
      };
    }
    const where = `WHERE ${clauses.join(' AND ')}`;
    const limit = Math.max(1, Math.min(Number(input.limit || 500), 2_000));
    const offset = Math.max(0, Number(input.offset || 0));
    const from = hub ? `FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_live_updated
      CROSS JOIN intel_world_memory_objects source INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ON source.id = r.source_object_id
      CROSS JOIN intel_world_memory_objects target INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ON target.id = r.target_object_id`
      : `FROM intel_world_memory_relations r ${input.objectIds?.length?'INDEXED BY sqlite_autoindex_intel_world_memory_relations_1':''}
      JOIN intel_world_memory_objects source ON source.id = r.source_object_id
      JOIN intel_world_memory_objects target ON target.id = r.target_object_id`;
    const rows = timer.stage('pageMs', () => reader.db.prepare(`SELECT r.* ${from} ${where} ORDER BY r.updated_at DESC, r.id DESC LIMIT ? OFFSET ?`).all(...params, limit + 1, offset) as any[]);
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const includeTotal = input.includeTotal !== false;
    const total = includeTotal
      ? timer.stage('countMs', () => Number((reader.db.prepare(`SELECT COUNT(*) AS value ${from} ${where}`).get(...params) as any)?.value || 0))
      : offset + pageRows.length + (hasMore ? 1 : 0);
    const result = {
      relations: pageRows.map((row) => reader.relationFromRow(row)),
      total,
      hasMore,
      graphRevision: timer.stage('revisionMs', () => reader.getGraphRevision()),
      policyProfile: policy.profile,
      policyFingerprint,
    };
    logWorldMemoryReadTiming('world_memory_relations_read', {
      limit,
      offset,
      includeTotal,
      rowCount: result.relations.length,
      hasMore,
      graphRevision: result.graphRevision,
      policyProfile: policy.profile,
      timings: timer.finish(),
    });
    return result;
    })();
}

/** Compatibility detail lookup retains its original live-by-ID semantics;
 * caller admission is deliberately not replaced with a new implicit policy. */
export function readWorldMemoryRelation(reader:Pick<WorldMemoryRelationReader,'db'|'relationFromRow'>,relationId:string,includeDeleted=false):WorldMemoryRelation|null{
    const row = reader.db.prepare(`SELECT * FROM intel_world_memory_relations WHERE id = ?${includeDeleted?'':' AND deleted_at IS NULL'}`).get(relationId) as any;
    return row ? reader.relationFromRow(row) : null;
}
