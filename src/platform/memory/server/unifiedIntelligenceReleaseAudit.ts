import type Database from 'better-sqlite3';
import { INTEL_RUNTIME_SCHEMA_VERSION } from './intelRuntimeMigrations';

type Sqlite = Database.Database;

export type UnifiedIntelligenceAuditSeverity = 'error' | 'warning';

export interface UnifiedIntelligenceAuditFinding {
  code: string;
  severity: UnifiedIntelligenceAuditSeverity;
  message: string;
  count?: number;
  details?: unknown;
}

export interface UnifiedIntelligenceReleaseAuditResult {
  ok: boolean;
  generatedAt: string;
  schemaVersion: number;
  expectedSchemaVersion: number;
  integrity: string;
  counts: Record<string, number>;
  findings: UnifiedIntelligenceAuditFinding[];
}

const REQUIRED_TABLES = [
  'intel_schema_migrations',
  'intel_news_articles',
  'intel_news_article_revisions',
  'intel_news_stories',
  'intel_news_story_members',
  'intel_news_observations',
  'intel_news_memory_projections',
  'intel_news_memory_projection_events',
  'intel_world_memory_sources',
  'intel_world_memory_objects',
  'intel_world_memory_relations',
] as const;

function tableExists(db: Sqlite, table: string) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
}

function scalar(db: Sqlite, sql: string, ...params: unknown[]) {
  return Number((db.prepare(sql).get(...params) as { value?: number } | undefined)?.value || 0);
}

function parseMetadata(value: unknown) {
  try {
    const parsed = JSON.parse(String(value || '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

export function auditUnifiedIntelligenceRelease(db: Sqlite): UnifiedIntelligenceReleaseAuditResult {
  const findings: UnifiedIntelligenceAuditFinding[] = [];
  const counts: Record<string, number> = {};
  const integrity = String(db.pragma('integrity_check', { simple: true }) || 'unknown');

  if (integrity.toLowerCase() !== 'ok') {
    findings.push({
      code: 'database_integrity_failed',
      severity: 'error',
      message: `SQLite integrity_check returned ${integrity}.`,
    });
  }

  const missingTables = REQUIRED_TABLES.filter((table) => !tableExists(db, table));
  if (missingTables.length) {
    findings.push({
      code: 'required_tables_missing',
      severity: 'error',
      message: 'Required Unified Intelligence release tables are missing.',
      count: missingTables.length,
      details: missingTables,
    });
  }

  const schemaVersion = tableExists(db, 'intel_schema_migrations')
    ? scalar(db, 'SELECT COALESCE(MAX(version), 0) AS value FROM intel_schema_migrations')
    : 0;
  if (schemaVersion !== INTEL_RUNTIME_SCHEMA_VERSION) {
    findings.push({
      code: 'schema_version_mismatch',
      severity: 'error',
      message: `Runtime schema is v${schemaVersion}; release expects v${INTEL_RUNTIME_SCHEMA_VERSION}.`,
    });
  }

  const countTables: Record<string, string> = {
    newsArticles: 'intel_news_articles',
    newsRevisions: 'intel_news_article_revisions',
    newsStories: 'intel_news_stories',
    newsObservations: 'intel_news_observations',
    newsProjections: 'intel_news_memory_projections',
    newsProjectionEvents: 'intel_news_memory_projection_events',
    worldMemorySources: 'intel_world_memory_sources',
    worldMemoryObjects: 'intel_world_memory_objects',
    worldMemoryRelations: 'intel_world_memory_relations',
  };
  for (const [label, table] of Object.entries(countTables)) {
    counts[label] = tableExists(db, table) ? scalar(db, `SELECT COUNT(*) AS value FROM ${table}`) : 0;
  }

  if (missingTables.length === 0) {
    const checks: Array<{
      code: string;
      message: string;
      sql: string;
    }> = [
      {
        code: 'orphan_news_observations',
        message: 'Canonical News observations reference missing article, revision, or story records.',
        sql: `
          SELECT COUNT(*) AS value
          FROM intel_news_observations o
          LEFT JOIN intel_news_articles a ON a.id = o.article_id
          LEFT JOIN intel_news_article_revisions r ON r.id = o.revision_id
          LEFT JOIN intel_news_stories s ON s.id = o.story_id
          WHERE a.id IS NULL OR r.id IS NULL OR s.id IS NULL
        `,
      },
      {
        code: 'orphan_news_revisions',
        message: 'Canonical News revisions reference missing articles.',
        sql: `
          SELECT COUNT(*) AS value
          FROM intel_news_article_revisions r
          LEFT JOIN intel_news_articles a ON a.id = r.article_id
          WHERE a.id IS NULL
        `,
      },
      {
        code: 'orphan_news_projections',
        message: 'Canonical News projection receipts reference missing revisions.',
        sql: `
          SELECT COUNT(*) AS value
          FROM intel_news_memory_projections p
          LEFT JOIN intel_news_article_revisions r ON r.id = p.revision_id
          WHERE r.id IS NULL
        `,
      },
      {
        code: 'duplicate_revision_projection_receipts',
        message: 'More than one projection receipt exists for a revision and policy.',
        sql: `
          SELECT COUNT(*) AS value FROM (
            SELECT revision_id, projection_policy
            FROM intel_news_memory_projections
            GROUP BY revision_id, projection_policy
            HAVING COUNT(*) > 1
          )
        `,
      },
      {
        code: 'projection_event_sequence_gaps',
        message: 'Projection audit events do not form a contiguous monotonic sequence.',
        // Retention (storage/projectionEventRetention.ts) may replace a contiguous prefix with one receipt; the
        // remaining events then start right after the receipt's range and stay contiguous.
        sql: tableExists(db, 'intel_news_projection_event_compactions') ? `
          SELECT COUNT(*) AS value FROM (
            SELECT e.projection_id, COUNT(*) AS remaining_events, MIN(e.sequence) AS lowest, MAX(e.sequence) AS highest,
              MAX(c.first_sequence) AS compacted_from, MAX(c.last_sequence) AS compacted_through
            FROM intel_news_memory_projection_events e
            LEFT JOIN intel_news_projection_event_compactions c ON c.projection_id = e.projection_id
            GROUP BY e.projection_id
            HAVING COALESCE(compacted_from, 1) <> 1 OR lowest <> COALESCE(compacted_through + 1, 1) OR highest - lowest + 1 <> remaining_events
          )
        ` : `
          SELECT COUNT(*) AS value FROM (
            SELECT projection_id, COUNT(*) AS event_count, MIN(sequence) AS minimum, MAX(sequence) AS maximum
            FROM intel_news_memory_projection_events
            GROUP BY projection_id
            HAVING minimum <> 1 OR maximum <> event_count
          )
        `,
      },
      {
        code: 'projected_receipts_without_sources',
        message: 'Projected receipts are missing their governed World Memory source.',
        sql: `
          SELECT COUNT(*) AS value
          FROM intel_news_memory_projections p
          LEFT JOIN intel_world_memory_sources s ON s.id = p.world_memory_source_id
          WHERE p.status = 'projected'
            AND (p.review_status <> 'approved' OR p.world_memory_source_id IS NULL OR s.id IS NULL OR s.deleted_at IS NOT NULL)
        `,
      },
      {
        code: 'skipped_receipts_with_active_sources',
        message: 'Rejected or revoked receipts still point to active World Memory sources.',
        sql: `
          SELECT COUNT(*) AS value
          FROM intel_news_memory_projections p
          JOIN intel_world_memory_sources s ON s.id = p.world_memory_source_id
          WHERE p.status = 'skipped' AND s.deleted_at IS NULL
        `,
      },
      {
        code: 'pending_receipts_with_review_decisions',
        message: 'Pending receipts contain a non-pending review decision.',
        sql: `
          SELECT COUNT(*) AS value
          FROM intel_news_memory_projections
          WHERE status = 'pending' AND review_status <> 'pending'
        `,
      },
      {
        code: 'projection_events_without_receipts',
        message: 'Projection audit events reference missing projection receipts.',
        sql: `
          SELECT COUNT(*) AS value
          FROM intel_news_memory_projection_events e
          LEFT JOIN intel_news_memory_projections p ON p.id = e.projection_id
          WHERE p.id IS NULL
        `,
      },
    ];

    for (const check of checks) {
      const count = scalar(db, check.sql);
      if (count > 0) {
        findings.push({
          code: check.code,
          severity: 'error',
          message: check.message,
          count,
        });
      }
    }

    const governedSources = db.prepare(`
      SELECT id, deleted_at, metadata_json
      FROM intel_world_memory_sources
      WHERE source_app = 'global-feed'
        AND source_kind = 'feed_item'
        AND origin_class = 'operator_assertion'
        AND projection_policy = 'observations_only'
    `).all() as Array<{ id: string; deleted_at: string | null; metadata_json: string }>;

    const malformedSourceIds: string[] = [];
    for (const source of governedSources) {
      const metadata = parseMetadata(source.metadata_json);
      if (
        typeof metadata.canonicalProjectionId !== 'string'
        || typeof metadata.canonicalRevisionId !== 'string'
        || metadata.operatorReviewed !== true
      ) {
        malformedSourceIds.push(source.id);
      }
    }
    if (malformedSourceIds.length) {
      findings.push({
        code: 'governed_news_source_provenance_missing',
        severity: 'error',
        message: 'Reviewed News evidence sources are missing canonical projection provenance.',
        count: malformedSourceIds.length,
        details: malformedSourceIds.slice(0, 50),
      });
    }

    if (tableExists(db, 'intel_world_memory_object_sources')) {
      const materializedObjects = scalar(db, `
        SELECT COUNT(*) AS value
        FROM intel_world_memory_object_sources os
        JOIN intel_world_memory_sources s ON s.id = os.source_id
        WHERE s.source_app = 'global-feed'
          AND s.source_kind = 'feed_item'
          AND s.origin_class = 'operator_assertion'
          AND s.projection_policy = 'observations_only'
      `);
      if (materializedObjects > 0) {
        findings.push({
          code: 'reviewed_news_materialized_objects',
          severity: 'error',
          message: 'Reviewed News evidence sources are linked to canonical objects despite observations-only authority.',
          count: materializedObjects,
        });
      }
    }

    if (tableExists(db, 'intel_world_memory_relation_sources')) {
      const materializedRelations = scalar(db, `
        SELECT COUNT(*) AS value
        FROM intel_world_memory_relation_sources rs
        JOIN intel_world_memory_sources s ON s.id = rs.source_id
        WHERE s.source_app = 'global-feed'
          AND s.source_kind = 'feed_item'
          AND s.origin_class = 'operator_assertion'
          AND s.projection_policy = 'observations_only'
      `);
      if (materializedRelations > 0) {
        findings.push({
          code: 'reviewed_news_materialized_relations',
          severity: 'error',
          message: 'Reviewed News evidence sources are linked to canonical relations despite observations-only authority.',
          count: materializedRelations,
        });
      }
    }
  }

  return {
    ok: findings.every((finding) => finding.severity !== 'error'),
    generatedAt: new Date().toISOString(),
    schemaVersion,
    expectedSchemaVersion: INTEL_RUNTIME_SCHEMA_VERSION,
    integrity,
    counts,
    findings,
  };
}
