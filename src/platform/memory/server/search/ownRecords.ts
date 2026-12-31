import type Database from 'better-sqlite3';
import { OWN_RECORD_TYPES } from '../../../../shared/memoryRecordContracts';

const own = JSON.stringify(OWN_RECORD_TYPES);
/** Which of these records are the person's own (F-465). Read only, by record ID, at most 200 at once. A record is own when
 * its declared type says so (shared/memoryRecordContracts.ts), when it is an analysis that was made from an own record, or
 * when nothing but own records names it (a project that stands only in the person's notes). */
export function ownRecordIds(db: Database.Database, ids: readonly string[]): Set<string> {
  if (!ids.length) return new Set();
  const rows = db.prepare(`WITH own(type) AS (SELECT value FROM json_each(?))
    SELECT o.id FROM intel_world_memory_objects o WHERE o.id IN (SELECT value FROM json_each(?)) AND (
      o.subtype IN (SELECT type FROM own)
      OR (o.subtype='research_analysis' AND (json_extract(o.metadata_json,'$.ownContext')=1 OR EXISTS(
        SELECT 1 FROM json_each(o.metadata_json,'$.evidence') cited JOIN intel_world_memory_objects s ON s.id=json_extract(cited.value,'$.id') WHERE s.subtype IN (SELECT type FROM own))))
      OR (COALESCE(o.subtype,'')<>'research_analysis' AND EXISTS(SELECT 1 FROM intel_world_memory_object_sources link WHERE link.object_id=o.id) AND NOT EXISTS(
        SELECT 1 FROM intel_world_memory_object_sources link JOIN intel_world_memory_sources s ON s.id=link.source_id WHERE link.object_id=o.id
          AND NOT (s.source_kind='notepad' OR (s.source_kind='app_data' AND COALESCE(json_extract(s.metadata_json,'$.recordType'),'app_snapshot') IN (SELECT type FROM own)))))
    )`).all(own, JSON.stringify(ids.slice(0, 200))) as Array<{ id: string }>;
  return new Set(rows.map(row => row.id));
}

/** Fewer public records than this say nothing about which names the public knows. */
const PUBLIC_RECORDS_NEEDED = 500, NAMED_ROWS = 200;
/** Whether a public record in Memory carries this word. True (treat it as public) when the store cannot tell. One full-text
 * read of at most 200 matches; the news index is counted only up to the number needed. */
export function knownInPublic(db: Database.Database, word: string): boolean {
  const term = word.replace(/["\s]+/g, ' ').trim();
  if (!term) return true;
  try {
    const articles = db.prepare(`SELECT count(*) n FROM (SELECT 1 FROM intel_news_articles LIMIT ${PUBLIC_RECORDS_NEEDED})`).get() as { n: number };
    if (articles.n < PUBLIC_RECORDS_NEEDED) return true;
    const ids = (db.prepare(`SELECT o.id FROM (SELECT rowid AS found FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ? LIMIT ${NAMED_ROWS}) hit
      JOIN intel_world_memory_objects o ON o.rowid=hit.found WHERE o.deleted_at IS NULL`).all(`"${term}"`) as Array<{ id: string }>).map(row => row.id);
    return ids.length >= NAMED_ROWS || ownRecordIds(db, ids).size < ids.length;
  } catch { return true; }
}
