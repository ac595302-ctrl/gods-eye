import type Database from 'better-sqlite3';
import { recordsInMergeJournals } from './foldStartingConfidence';

/** Several versions of one registry dataset are one source that said the same thing again (20 December 2026).
 *
 * Until that day each weekly version of the place names wrote a support row and a source link for every place and parent
 * link, changed or not: 406,000 rows and about 260 MB a week on the operator's store, and "4 independent sources" for what one
 * registry states. This folds such repeats: a record keeps the row of the newest version that names it, and that row says since
 * which version the dataset has listed the record (`listedSince`) and in how many versions (`versionsListed`).
 *
 * Only a plain repeat goes: same role, same scores, same provenance, and evidence that differs at most in its line number
 * in the file. Anything else stays, and so does every record in a merge journal (undoing a merge compares the rows with it).
 * The records themselves, their parents and the dataset versions' own sources do not change. The place in the work is the
 * caller's (worldDatasetIntake.ts): small slices at quiet moments, restartable. */
export type DatasetVersionTarget = 'object' | 'relation';
export type DatasetVersionFold = { folded: number; rowsRemoved: number; kept: number };

const LINKS = {
  object: { table: 'intel_world_memory_object_sources', id: 'object_id', bySource: 'idx_world_memory_object_sources_source' },
  relation: { table: 'intel_world_memory_relation_sources', id: 'relation_id', bySource: 'idx_world_memory_relation_sources_source' },
} as const;

/** The dataset a version's source belongs to (`world-dataset:geonames`), or null for any other source. */
export const datasetOfSource = (sourceId: unknown) => typeof sourceId === 'string' && sourceId.startsWith('world-dataset:') ? sourceId.slice(0, sourceId.lastIndexOf(':')) : null;

/** The live sources of a dataset's versions, oldest first (version names start with the publication date).
 * `+deleted_at`: with a plain term the planner walked the deleted-at index, that is every live source (13.7 s on the
 * operator's store, 20 Dec 2026), instead of the few ids in the key range. */
export function datasetVersionSources(db: Database.Database, datasetId: string): string[] {
  const prefix = `world-dataset:${datasetId}:`;
  return db.prepare('SELECT id FROM intel_world_memory_sources WHERE id > ? AND id < ? AND +deleted_at IS NULL ORDER BY id').pluck().all(prefix, `world-dataset:${datasetId};`) as string[];
}

/** The next records that this version names, in the order their links were written. */
export function datasetVersionTargets(db: Database.Database, input: { sourceId: string; target: DatasetVersionTarget; after: number; limit: number }): { ids: string[]; next: number | null } {
  const { table, id, bySource } = LINKS[input.target];
  const last = db.prepare(`SELECT MAX(rowid) FROM ${table} INDEXED BY ${bySource} WHERE source_id = ?`).pluck().get(input.sourceId) as number | null;
  if (last === null || input.after >= last) return { ids: [], next: null };
  const rows = db.prepare(`SELECT rowid, ${id} id FROM ${table} NOT INDEXED WHERE rowid > ? AND rowid <= ? AND source_id = ? ORDER BY rowid LIMIT ?`)
    .all(input.after, last, input.sourceId, input.limit) as Array<{ rowid: number; id: string }>;
  return { ids: rows.map(row => row.id), next: rows.length === input.limit ? rows[rows.length - 1].rowid : null };
}

type Link = { rowid: number; source_id: string; role: string; confidence: number; extraction_method: string; evidence_json: string; provenance_json: string; local_reference: string | null; local_references_json: string };
type Support = { rowid: number; source_id: string; direction: number; weight: number; extraction_score: number; identity_resolution_score: number; relationship_support_score: number; source_reliability_score: number; is_active: number; metadata_json: string };

const parsed = (text: string): Record<string, unknown> => { try { const value = JSON.parse(text || '{}') as unknown; return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; } catch { return {}; } };
const withoutSpan = (text: string) => { const { listedSince: _since, versionsListed: _versions, ...rest } = parsed(text); return JSON.stringify(rest); };
const withoutLine = (text: string) => { try { return JSON.stringify(JSON.parse(text || '[]'), (key, value) => key === 'line' ? undefined : value as unknown); } catch { return text; } };
const sameLink = (a: Link, b: Link) => a.role === b.role && a.confidence === b.confidence && a.extraction_method === b.extraction_method && withoutSpan(a.provenance_json) === withoutSpan(b.provenance_json)
  && withoutLine(a.evidence_json) === withoutLine(b.evidence_json) && a.local_reference === b.local_reference && a.local_references_json === b.local_references_json;
const sameSupport = (a: Support, b: Support) => a.is_active === 1 && b.is_active === 1 && a.direction === b.direction && a.weight === b.weight && a.extraction_score === b.extraction_score
  && a.identity_resolution_score === b.identity_resolution_score && a.relationship_support_score === b.relationship_support_score && a.source_reliability_score === b.source_reliability_score
  && withoutSpan(a.metadata_json) === withoutSpan(b.metadata_json);

/** Folds the repeats of these records, in one transaction. `versions`: datasetVersionSources, oldest first.
 * `recalculate` writes the record's score from the support that is left. */
export function foldDatasetVersions(db: Database.Database, input: { versions: readonly string[]; target: DatasetVersionTarget; ids: readonly string[] },
  recalculate: (target: DatasetVersionTarget, id: string) => unknown): DatasetVersionFold {
  const result: DatasetVersionFold = { folded: 0, rowsRemoved: 0, kept: 0 }, { table, id: column } = LINKS[input.target];
  if (input.versions.length < 2 || !input.ids.length) return result;
  const place = new Map(input.versions.map((source, index) => [source, index])), marks = input.versions.map(() => '?').join(',');
  const links = db.prepare(`SELECT rowid, source_id, confidence, provenance_json, ${input.target === 'object'
    ? "role, extraction_method, '[]' evidence_json, local_reference, local_references_json" : "'' role, '' extraction_method, evidence_json, NULL local_reference, '[]' local_references_json"}
    FROM ${table} WHERE ${column} = ? AND source_id IN (${marks})`);
  const supports = db.prepare(`SELECT rowid, source_id, direction, weight, extraction_score, identity_resolution_score, relationship_support_score, source_reliability_score, is_active, metadata_json
    FROM intel_world_memory_confidence_contributions WHERE target_type = ? AND target_id = ? AND contribution_type = 'source_support' AND source_id IN (${marks})`);
  const dropLink = db.prepare(`DELETE FROM ${table} WHERE rowid = ?`), dropSupport = db.prepare('DELETE FROM intel_world_memory_confidence_contributions WHERE rowid = ?');
  const span = db.prepare(`UPDATE ${table} SET provenance_json = ? WHERE rowid = ?`);
  const versionName = (source: string) => source.slice(source.lastIndexOf(':') + 1);
  const oldestFirst = <T extends { source_id: string }>(rows: T[]) => rows.sort((a, b) => place.get(a.source_id)! - place.get(b.source_id)!);
  return db.transaction(() => {
    const journalled = recordsInMergeJournals(db);
    for (const id of new Set(input.ids)) {
      const rows = oldestFirst(links.all(id, ...input.versions) as Link[]), support = oldestFirst(supports.all(input.target, id, ...input.versions) as Support[]);
      const newest = rows.at(-1)?.source_id, backing = support.filter(row => row.source_id === newest);
      const earlier = rows.filter(row => row.source_id !== newest);
      if (!newest || !earlier.length) continue;
      // Every row of an earlier version must have its like in the newest one; a record that differs in one stays whole.
      const like = earlier.map(row => rows.find(other => other.source_id === newest && sameLink(row, other)));
      const older = support.filter(row => row.source_id !== newest);
      if (journalled.has(id) || like.some(row => !row) || older.some(row => !backing.some(other => sameSupport(row, other)))) { result.kept++; continue; }
      for (const row of rows.filter(entry => entry.source_id === newest)) {
        const same = [...earlier.filter((_, index) => like[index] === row), row].map(entry => ({ ...parsed(entry.provenance_json), source: entry.source_id }) as { listedSince?: unknown; versionsListed?: unknown; source: string });
        if (same.length < 2) continue;
        const since = same.map(entry => typeof entry.listedSince === 'string' ? entry.listedSince : versionName(entry.source)).sort()[0];
        const versions = same.reduce((sum, entry) => sum + (typeof entry.versionsListed === 'number' ? entry.versionsListed : 1), 0);
        span.run(JSON.stringify({ ...parsed(row.provenance_json), listedSince: since, versionsListed: versions }), row.rowid);
      }
      for (const row of earlier) dropLink.run(row.rowid);
      for (const row of older) dropSupport.run(row.rowid);
      if (input.target === 'relation') restateRelation(db, id, newest, input.versions);
      recalculate(input.target, id);
      result.folded++; result.rowsRemoved += earlier.length + older.length;
    }
    return result;
  })();
}

/** The link's own evidence and source count, from the rows that are left (as intelRuntimeStore states them after an admission). */
function restateRelation(db: Database.Database, id: string, newest: string, versions: readonly string[]) {
  const evidence = new Map<string, unknown>();
  for (const text of db.prepare(`SELECT rs.evidence_json FROM intel_world_memory_relation_sources rs JOIN intel_world_memory_sources s ON s.id = rs.source_id
    WHERE rs.relation_id = ? AND s.deleted_at IS NULL ORDER BY rs.updated_at DESC`).pluck().all(id) as string[])
    for (const entry of JSON.parse(text || '[]') as unknown[]) evidence.set(JSON.stringify(entry), entry);
  const groups = db.prepare(`SELECT COUNT(DISTINCT dependency_group_id) FROM intel_world_memory_confidence_contributions
    WHERE target_type = 'relation' AND target_id = ? AND contribution_type = 'source_support' AND is_active = 1`).pluck().get(id) as number;
  const kept = [...evidence.values()].slice(0, 256);
  const row = db.prepare('SELECT metadata_json, origin_source_id FROM intel_world_memory_relations WHERE id = ?').get(id) as { metadata_json: string; origin_source_id: string | null } | undefined;
  if (!row) return;
  db.prepare('UPDATE intel_world_memory_relations SET evidence_json = ?, metadata_json = ?, origin_source_id = ? WHERE id = ?')
    .run(JSON.stringify(kept), JSON.stringify({ ...parsed(row.metadata_json), independentSourceCount: groups, evidenceCount: kept.length }),
      row.origin_source_id && versions.includes(row.origin_source_id) ? newest : row.origin_source_id, id);
}
