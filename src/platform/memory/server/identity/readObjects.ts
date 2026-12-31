import {liveObjectSourceCountSql} from '../memoryProvenanceSql';
import type Database from 'better-sqlite3';
import type {WorldMemoryObject} from '../../../../types/worldMemory';
import {linkedSituationAlertCurrentSql} from '../linkedSituationAlertPolicy';

export type WorldMemoryObjectIdentityResolution = {
  objectId: string;
  canonicalKey: string;
  row: any;
  redirected: boolean;
};

export type WorldMemoryObjectRedirectRow = {
  source_object_id: string;
  source_canonical_key: string;
  target_object_id: string;
  target_canonical_key: string;
  merge_id: string;
  created_at: string;
  updated_at: string;
};

export type WorldMemoryObjectIdentityReference={objectId?:string|null;canonicalKey?:string|null};
export interface WorldMemoryIdentityReader{db:{prepare(sql:string):Pick<Database.Statement,'all'|'get'>}}
export interface WorldMemoryObjectReader extends WorldMemoryIdentityReader{objectFromRow(row:any):WorldMemoryObject}
/** Read-only identity resolution and object lookups. Caller-owned authorization,
 * store-owned connection/mapping; no writes or redirect path compression. */

export function readWorldMemoryObject(reader:WorldMemoryObjectReader,objectId:string,includeDeleted=false){
    if (!includeDeleted) {
      const resolved = resolveReadWorldMemoryObjectIdentity(reader,{ objectId });
      if (!resolved) return null;
      const row = reader.db.prepare(`
        SELECT o.*, ${liveObjectSourceCountSql('o')} AS source_count
        FROM intel_world_memory_objects o WHERE o.id = ? AND o.deleted_at IS NULL AND ${linkedSituationAlertCurrentSql('o','object')} LIMIT 1
      `).get(resolved.objectId) as any;
      return row ? reader.objectFromRow(row) : null;
    }
    const row = reader.db.prepare(`
      SELECT o.*, ${liveObjectSourceCountSql('o')} AS source_count
      FROM intel_world_memory_objects o WHERE o.id = ? ${includeDeleted ? '' : 'AND o.deleted_at IS NULL'} AND ${linkedSituationAlertCurrentSql('o','object')} LIMIT 1
    `).get(objectId) as any;
    return row ? reader.objectFromRow(row) : null;
  }

export function readWorldMemoryObjectsByIds(reader:WorldMemoryObjectReader,objectIds:string[],includeDeleted=false){
    const ids = [...new Set(objectIds.map((value) => String(value || '').trim()).filter(Boolean))];
    if (!ids.length) return [];
    const resolvedIds = includeDeleted
      ? ids
      : [...new Set(ids.flatMap((objectId) => {
        const resolved = resolveReadWorldMemoryObjectIdentity(reader,{ objectId });
        return resolved ? [resolved.objectId] : [];
      }))];
    if (!resolvedIds.length) return [];
    const found = new Map<string, WorldMemoryObject>();
    for (let index = 0; index < resolvedIds.length; index += 400) {
      const chunk = resolvedIds.slice(index, index + 400);
      const rows = reader.db.prepare(`
        SELECT o.*, ${liveObjectSourceCountSql('o')} AS source_count
        FROM intel_world_memory_objects o INDEXED BY sqlite_autoindex_intel_world_memory_objects_1
        WHERE o.id IN (${chunk.map(() => '?').join(',')}) ${includeDeleted ? '' : 'AND o.deleted_at IS NULL'} AND ${linkedSituationAlertCurrentSql('o','object')}
      `).all(...chunk) as any[];
      rows.forEach((row) => found.set(String(row.id), reader.objectFromRow(row)));
    }
    return resolvedIds.map((id) => found.get(id)).filter((object): object is WorldMemoryObject => Boolean(object));
  }

export function readWorldMemoryObjectRedirect(reader:WorldMemoryIdentityReader,input:WorldMemoryObjectIdentityReference):WorldMemoryObjectRedirectRow|null{
    const objectId = String(input.objectId || '').trim();
    const canonicalKey = String(input.canonicalKey || '').trim();
    const clauses: string[] = [];
    const params: string[] = [];
    if (objectId) {
      clauses.push('source_object_id = ?');
      params.push(objectId);
    }
    if (canonicalKey) {
      clauses.push('source_canonical_key = ?');
      params.push(canonicalKey);
    }
    if (!clauses.length) return null;
    const rows = reader.db.prepare(`
      SELECT source_object_id, source_canonical_key, target_object_id, target_canonical_key, merge_id, created_at, updated_at
      FROM intel_world_memory_object_redirects
      WHERE ${clauses.join(' OR ')}
    `).all(...params) as WorldMemoryObjectRedirectRow[];
    if (!rows.length) return null;
    const targetIds = new Set(rows.map((row) => String(row.target_object_id)));
    if (targetIds.size !== 1) {
      throw Object.assign(new Error('World Memory identity redirects disagree for the supplied object reference.'), { statusCode: 409 });
    }
    return rows[0];
  }

export function resolveReadWorldMemoryObjectIdentity(reader:WorldMemoryIdentityReader,input:WorldMemoryObjectIdentityReference):WorldMemoryObjectIdentityResolution|null{
    const requestedId = String(input.objectId || '').trim();
    const requestedKey = String(input.canonicalKey || '').trim();
    if (!requestedId && !requestedKey) return null;

    const rowById = requestedId
      ? reader.db.prepare('SELECT * FROM intel_world_memory_objects WHERE id = ? LIMIT 1').get(requestedId) as any
      : null;
    const rowByKey = requestedKey
      ? reader.db.prepare('SELECT * FROM intel_world_memory_objects WHERE canonical_key = ? LIMIT 1').get(requestedKey) as any
      : null;
    const inputRedirect = readWorldMemoryObjectRedirect(reader,{ objectId: requestedId, canonicalKey: requestedKey });

    if (!inputRedirect && rowById && rowByKey && String(rowById.id) !== String(rowByKey.id)) {
      throw Object.assign(new Error('Object id and canonical key refer to different Unified Memory objects.'), { statusCode: 409 });
    }
    if (inputRedirect) {
      const unrelatedIdRow = rowById
        && String(rowById.id) !== String(inputRedirect.source_object_id)
        && String(rowById.id) !== String(inputRedirect.target_object_id)
        ? rowById
        : null;
      const unrelatedKeyRow = rowByKey
        && String(rowByKey.id) !== String(inputRedirect.source_object_id)
        && String(rowByKey.id) !== String(inputRedirect.target_object_id)
        ? rowByKey
        : null;
      if (unrelatedIdRow || unrelatedKeyRow) {
        throw Object.assign(new Error('Object id and canonical key resolve to different Unified Memory identities.'), { statusCode: 409 });
      }
    }

    let currentId = inputRedirect?.target_object_id || String(rowById?.id || rowByKey?.id || requestedId || '');
    let currentKey = inputRedirect?.target_canonical_key || String(rowByKey?.canonical_key || rowById?.canonical_key || requestedKey || '');
    let redirected = Boolean(inputRedirect);
    const visited = new Set<string>();

    for (let depth = 0; depth < 64; depth += 1) {
      const redirect = readWorldMemoryObjectRedirect(reader,{ objectId: currentId, canonicalKey: currentKey });
      if (!redirect) break;
      const marker = `${redirect.source_object_id}|${redirect.source_canonical_key}`;
      if (visited.has(marker)) {
        throw Object.assign(new Error('World Memory identity redirect cycle detected.'), { statusCode: 409 });
      }
      visited.add(marker);
      redirected = true;
      currentId = String(redirect.target_object_id);
      currentKey = String(redirect.target_canonical_key);
    }
    if (visited.size >= 64) {
      throw Object.assign(new Error('World Memory identity redirect chain exceeds the supported depth.'), { statusCode: 409 });
    }

    const row = currentId
      ? reader.db.prepare('SELECT * FROM intel_world_memory_objects WHERE id = ? LIMIT 1').get(currentId) as any
      : currentKey
        ? reader.db.prepare('SELECT * FROM intel_world_memory_objects WHERE canonical_key = ? LIMIT 1').get(currentKey) as any
        : null;
    if (!row) {
      if (redirected) throw Object.assign(new Error('World Memory redirect target is missing.'), { statusCode: 409 });
      return null;
    }
    if (redirected && row.deleted_at) {
      throw Object.assign(new Error('World Memory redirect target is no longer active.'), { statusCode: 409 });
    }
    return {
      objectId: String(row.id),
      canonicalKey: String(row.canonical_key),
      row,
      redirected,
    };
  }
