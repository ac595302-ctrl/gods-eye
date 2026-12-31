import type Database from 'better-sqlite3';
import type {WorldMemorySource} from '../../../../types/worldMemory';
import {linkedSituationAlertCurrentSql} from '../linkedSituationAlertPolicy';

export type WorldMemorySourceListInput = {
    projectId?: string | null;
    sourceApp?: string | null;
    sourceKind?: string | null;
    scopeKey?: string | null;
    datasetId?: string | null;
    includeDeleted?: boolean;
    limit?: number;
  };
export interface WorldMemorySourceReader{
  db:{prepare(sql:string):Pick<Database.Statement,'all'|'get'>};
  sourceFromRow(row:any):WorldMemorySource;
}
/** Caller-owned authorization, store-owned connection/mapping. This seam
 * preserves separate page/count reads and unscoped tombstone detail lookup;
 * it does not introduce a new snapshot, grant or read-policy boundary. */
export function readWorldMemorySources(reader:WorldMemorySourceReader,input:WorldMemorySourceListInput={}){
    const clauses: string[] = [linkedSituationAlertCurrentSql('intel_world_memory_sources','source')];
    const params: unknown[] = [];
    if (!input.includeDeleted) clauses.push('deleted_at IS NULL');
    if (input.projectId) { clauses.push('(project_id = ? OR project_id IS NULL)'); params.push(input.projectId); }
    if (input.sourceApp) { clauses.push('source_app = ?'); params.push(input.sourceApp); }
    if (input.sourceKind) { clauses.push('source_kind = ?'); params.push(input.sourceKind); }
    if (input.scopeKey) { clauses.push('scope_key = ?'); params.push(input.scopeKey); }
    if (input.datasetId) { clauses.push('dataset_id = ?'); params.push(input.datasetId); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(Number(input.limit || 250), 5_000));
    const sources = (reader.db.prepare(`SELECT * FROM intel_world_memory_sources ${where} ORDER BY updated_at DESC LIMIT ?`).all(...params, limit) as any[]).map((row) => reader.sourceFromRow(row));
    const total = Number((reader.db.prepare(`SELECT COUNT(*) AS value FROM intel_world_memory_sources ${where}`).get(...params) as any)?.value || sources.length);
    return { sources, total };
}

export function readWorldMemorySourceById(reader:WorldMemorySourceReader,sourceId:string):WorldMemorySource|null{
    const id = String(sourceId || '').trim();
    if (!id) return null;
    const row = reader.db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(id) as any;
    return row ? reader.sourceFromRow(row) : null;
}
