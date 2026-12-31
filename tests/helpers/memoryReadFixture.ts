import type Database from 'better-sqlite3';

// The list and object readers check the same parent records for linked situation alerts.
// Keep their minimal schemas together, including both direct and promoted receipts.
export function makeMemoryReadTables(db: Database.Database) {
  db.exec(`CREATE TABLE intel_world_memory_objects(
    id TEXT PRIMARY KEY, canonical_key TEXT UNIQUE, deleted_at TEXT,
    metadata_json TEXT DEFAULT '{}', revision INTEGER DEFAULT 1,
    review_status TEXT DEFAULT 'unreviewed', quarantine_status TEXT DEFAULT 'clear');
  CREATE TABLE intel_world_memory_sources(
    id TEXT PRIMARY KEY, project_id TEXT, source_app TEXT, source_kind TEXT,
    scope_key TEXT, dataset_id TEXT, deleted_at TEXT, updated_at TEXT,
    metadata_json TEXT DEFAULT '{}', content_hash TEXT, quarantine_status TEXT DEFAULT 'clear',
    sensitivity TEXT DEFAULT 'internal');
  CREATE INDEX idx_world_memory_sources_live_id ON intel_world_memory_sources(id) WHERE deleted_at IS NULL;
  CREATE TABLE intel_world_memory_promotion_decisions(candidate_type TEXT,canonical_target_id TEXT,batch_id TEXT);
  CREATE TABLE intel_news_memory_projections(promotion_batch_id TEXT,world_memory_source_id TEXT,status TEXT,promoted_at TEXT);
  CREATE INDEX idx_memory_promotion_target ON intel_world_memory_promotion_decisions(canonical_target_id,candidate_type,batch_id);
  CREATE INDEX idx_news_projection_promotion_batch ON intel_news_memory_projections(promotion_batch_id,world_memory_source_id);
  CREATE TABLE intel_world_memory_object_sources(object_id TEXT,source_id TEXT);
  CREATE TABLE intel_world_memory_object_redirects(source_object_id TEXT,source_canonical_key TEXT,target_object_id TEXT,target_canonical_key TEXT,merge_id TEXT,created_at TEXT,updated_at TEXT);`);
}
