import { createPlaceIndex } from './hierarchy/placeSearch';
import {synchronizeEntitySearchAliases} from './identity/entityIdentity';
import {librarySubtypeSql} from './catalog/librarySubtypeSql';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {rotateMigrationBackups} from './storage/migrationBackups';
import {readStorageSettings} from './storage/storageSettings';
import { RETIRED_INDEXES } from './storage/retiredIndexes';
import { payloadBytesSql } from './storage/sourcePayloads';
import { createSourceAppCounts } from './storage/sourceAppCounts';

type Sqlite = Database.Database;

type Migration = {
  version: number;
  name: string;
  apply: (db: Sqlite) => void;
  /** New tables/indexes only; no existing rows or schema are rewritten. */
  backupPolicy?: 'additive-schema-only';
};

/** Forward-only migrations: no downgrade path is supported; export WM bundles before major upgrades. */

function checksum(migration: Migration) {
  return crypto.createHash('sha256').update(`${migration.version}:${migration.name}`).digest('hex');
}

function hasColumn(db: Sqlite, table: string, column: string) {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((entry) => entry.name === column);
}

function addColumn(db: Sqlite, table: string, column: string, declaration: string) {
  if (!hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration}`);
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'register-integrated-agent-os-baseline',
    apply: () => undefined,
  },
  {
    version: 2,
    name: 'run-control-task-pause-and-atomic-event-sequences',
    apply: (db) => {
      addColumn(db, 'intel_runs', 'control_directive', "TEXT NOT NULL DEFAULT 'run'");
      addColumn(db, 'intel_runs', 'executed_plan_version', 'INTEGER');
      addColumn(db, 'intel_runs', 'accepted_plan_hash', 'TEXT');
      addColumn(db, 'intel_tasks', 'continuation_json', "TEXT NOT NULL DEFAULT '{}'");
      db.exec(`
        CREATE TABLE IF NOT EXISTS intel_run_sequences (
          run_id TEXT PRIMARY KEY,
          next_sequence INTEGER NOT NULL,
          FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
        );
        INSERT OR IGNORE INTO intel_run_sequences (run_id, next_sequence)
        SELECT r.id, COALESCE(MAX(e.sequence), 0) + 1
        FROM intel_runs r LEFT JOIN intel_events e ON e.run_id = r.id
        GROUP BY r.id;
      `);
    },
  },
  {
    version: 3,
    name: 'atomic-budget-reservations-and-usage-ledger',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_budget_reservations (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        task_id TEXT,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        tokens REAL NOT NULL DEFAULT 0,
        searches REAL NOT NULL DEFAULT 0,
        dollars_usd REAL NOT NULL DEFAULT 0,
        wall_clock_sec REAL NOT NULL DEFAULT 0,
        browser_sec REAL NOT NULL DEFAULT 0,
        model_calls REAL NOT NULL DEFAULT 0,
        tool_calls REAL NOT NULL DEFAULT 0,
        actual_json TEXT,
        created_at TEXT NOT NULL,
        settled_at TEXT,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE,
        FOREIGN KEY (task_id) REFERENCES intel_tasks(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_budget_reservations_run
        ON intel_budget_reservations(run_id, status, created_at);
    `),
  },
  {
    version: 4,
    name: 'v4-reasoning-snapshots-and-claim-links',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_reasoning_snapshots (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        stage_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        ir_json TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (run_id, revision),
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS intel_claim_links (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        claim_id TEXT NOT NULL,
        artifact_id TEXT,
        citation_locator TEXT,
        relation TEXT NOT NULL,
        validation_status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (run_id, claim_id, artifact_id, citation_locator, relation),
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE,
        FOREIGN KEY (artifact_id) REFERENCES intel_artifacts(id) ON DELETE SET NULL
      );
    `),
  },
  {
    version: 5,
    name: 'query-attempts-source-atlas-and-evidence-cache',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_query_attempts (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        parent_node_id TEXT,
        query_text TEXT NOT NULL,
        mutation TEXT NOT NULL,
        status TEXT NOT NULL,
        information_gain REAL NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (run_id, node_id),
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS intel_source_atlas (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        claim_type TEXT NOT NULL,
        domain TEXT NOT NULL,
        jurisdiction TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (claim_type, domain, jurisdiction, version)
      );
      CREATE TABLE IF NOT EXISTS intel_evidence_cache (
        id TEXT PRIMARY KEY,
        canonical_entity_key TEXT NOT NULL,
        source_locator TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        authority_score REAL NOT NULL DEFAULT 0,
        sensitivity TEXT NOT NULL,
        authentication_class TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        expires_at TEXT,
        invalidated_at TEXT,
        invalidation_reason TEXT,
        origin_run_id TEXT,
        origin_task_id TEXT,
        UNIQUE (canonical_entity_key, source_locator, content_hash)
      );
      CREATE INDEX IF NOT EXISTS idx_intel_evidence_cache_entity
        ON intel_evidence_cache(canonical_entity_key, expires_at, invalidated_at);
    `),
  },
  {
    version: 6,
    name: 'routing-model-performance-and-evaluation-records',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_routing_decisions (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        specialist TEXT NOT NULL,
        activated INTEGER NOT NULL,
        expected_value REAL NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS intel_model_performance (
        route TEXT NOT NULL,
        task_class TEXT NOT NULL,
        observations INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (route, task_class)
      );
      CREATE TABLE IF NOT EXISTS intel_evaluation_cases (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS intel_evaluation_runs (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        runtime TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (case_id) REFERENCES intel_evaluation_cases(id) ON DELETE CASCADE
      );
    `),
  },
  {
    version: 7,
    name: 'browser-prompt-deduplication-and-adapter-health',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_browser_prompt_attempts (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        run_id TEXT,
        task_id TEXT,
        prompt_hash TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (profile_id, prompt_hash, status)
      );
      CREATE TABLE IF NOT EXISTS intel_browser_adapter_health (
        provider TEXT PRIMARY KEY,
        selector_version TEXT NOT NULL,
        status TEXT NOT NULL,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        last_checked_at TEXT NOT NULL
      );
    `),
  },
  {
    version: 8,
    name: 'cognitive-supervisor-v4-comparison-and-benchmarks',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_cognitive_state_jobs (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        event_id TEXT,
        stage TEXT NOT NULL,
        status TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        result_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE,
        FOREIGN KEY (event_id) REFERENCES intel_events(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_cognitive_state_jobs_run
        ON intel_cognitive_state_jobs(run_id, status, priority DESC, created_at);

      CREATE TABLE IF NOT EXISTS intel_v4_supervisor_snapshots (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (run_id, revision),
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_v4_supervisor_run
        ON intel_v4_supervisor_snapshots(run_id, revision DESC);

      CREATE TABLE IF NOT EXISTS intel_v4_comparisons (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        task_class TEXT NOT NULL,
        recommendation TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_v4_comparisons_task
        ON intel_v4_comparisons(task_class, created_at DESC);

      CREATE TABLE IF NOT EXISTS intel_benchmark_results (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        run_id TEXT,
        comparison_id TEXT,
        status TEXT NOT NULL,
        recommendation TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (case_id) REFERENCES intel_evaluation_cases(id) ON DELETE CASCADE,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE SET NULL,
        FOREIGN KEY (comparison_id) REFERENCES intel_v4_comparisons(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_benchmark_results_case
        ON intel_benchmark_results(case_id, created_at DESC);
    `),
  },
  {
    version: 9,
    name: 'v4-feedback-audits-and-durable-agent-memory',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_feedback_events (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        answer_id TEXT NOT NULL,
        runtime_system TEXT NOT NULL,
        rating TEXT NOT NULL,
        audit_status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_feedback_run
        ON intel_feedback_events(run_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS intel_technical_audits (
        id TEXT PRIMARY KEY,
        feedback_id TEXT NOT NULL UNIQUE,
        run_id TEXT NOT NULL,
        answer_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (feedback_id) REFERENCES intel_feedback_events(id) ON DELETE CASCADE,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS intel_agent_memories (
        id TEXT PRIMARY KEY,
        layer TEXT NOT NULL,
        scope_key TEXT NOT NULL,
        title TEXT NOT NULL,
        domain TEXT,
        claim_type TEXT,
        project_id TEXT,
        confidence REAL NOT NULL DEFAULT 0.5,
        pinned INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        contains_authenticated_content INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_agent_memory_lookup
        ON intel_agent_memories(layer, scope_key, archived, updated_at DESC);

      CREATE TABLE IF NOT EXISTS intel_memory_tombstones (
        id TEXT PRIMARY KEY,
        former_memory_id TEXT NOT NULL,
        layer TEXT NOT NULL,
        scope_key TEXT NOT NULL,
        deletion_reason TEXT NOT NULL,
        deleted_at TEXT NOT NULL
      );
    `),
  },
  {
    version: 10,
    name: 'v4-learning-patches-query-performance-and-prompt-lab',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_query_performance (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        query_node_id TEXT NOT NULL,
        domain TEXT NOT NULL,
        claim_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_query_performance_pattern
        ON intel_query_performance(domain, claim_type, created_at DESC);

      CREATE TABLE IF NOT EXISTS intel_search_world_memories (
        id TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        claim_type TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(domain, claim_type, version)
      );

      CREATE TABLE IF NOT EXISTS intel_learning_patches (
        id TEXT PRIMARY KEY,
        patch_type TEXT NOT NULL,
        target_component TEXT NOT NULL,
        status TEXT NOT NULL,
        scope TEXT NOT NULL,
        reversible INTEGER NOT NULL DEFAULT 1,
        comparable_cases INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_learning_patch_status
        ON intel_learning_patches(status, target_component, updated_at DESC);

      CREATE TABLE IF NOT EXISTS intel_patch_deployments (
        id TEXT PRIMARY KEY,
        patch_id TEXT NOT NULL,
        status TEXT NOT NULL,
        rollout_percent REAL NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        FOREIGN KEY (patch_id) REFERENCES intel_learning_patches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS intel_prompt_module_versions (
        id TEXT PRIMARY KEY,
        module_key TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL,
        model_tier TEXT NOT NULL,
        checksum TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(module_key, version)
      );
      CREATE INDEX IF NOT EXISTS idx_intel_prompt_module_active
        ON intel_prompt_module_versions(module_key, status, version DESC);
    `),
  },
  {
    version: 11,
    name: 'v4-independent-comparison-pairs-and-answer-lineage',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_comparison_pairs (
        id TEXT PRIMARY KEY,
        parent_run_id TEXT NOT NULL,
        v3_run_id TEXT NOT NULL,
        v4_run_id TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        budget_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        human_verdict TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (parent_run_id) REFERENCES intel_runs(id) ON DELETE CASCADE,
        FOREIGN KEY (v3_run_id) REFERENCES intel_runs(id) ON DELETE CASCADE,
        FOREIGN KEY (v4_run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_comparison_pair_parent
        ON intel_comparison_pairs(parent_run_id, created_at DESC);
    `),
  },
  {
    version: 12,
    name: 'unified-memory-materialized-graph-and-vector-records',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_memory_documents (
        memory_id TEXT PRIMARY KEY,
        content_hash TEXT NOT NULL,
        embedding_method TEXT NOT NULL,
        embedding_dimensions INTEGER NOT NULL,
        embedding_json TEXT NOT NULL,
        tokens_json TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (memory_id) REFERENCES intel_agent_memories(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_memory_documents_hash
        ON intel_memory_documents(content_hash);

      CREATE TABLE IF NOT EXISTS intel_memory_nodes (
        id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL,
        node_key TEXT NOT NULL,
        label TEXT NOT NULL,
        kind TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(memory_id, node_key),
        FOREIGN KEY (memory_id) REFERENCES intel_agent_memories(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_memory_nodes_label
        ON intel_memory_nodes(label, kind);
      CREATE INDEX IF NOT EXISTS idx_intel_memory_nodes_memory
        ON intel_memory_nodes(memory_id, kind);

      CREATE TABLE IF NOT EXISTS intel_memory_edges (
        id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL,
        source_node_key TEXT NOT NULL,
        target_node_key TEXT NOT NULL,
        relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(memory_id, source_node_key, target_node_key, relation),
        FOREIGN KEY (memory_id) REFERENCES intel_agent_memories(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_memory_edges_memory
        ON intel_memory_edges(memory_id, relation);
      CREATE INDEX IF NOT EXISTS idx_intel_memory_edges_relation
        ON intel_memory_edges(relation, weight DESC);

      CREATE TABLE IF NOT EXISTS intel_memory_retrieval_events (
        id TEXT PRIMARY KEY,
        query_hash TEXT NOT NULL,
        query_preview TEXT NOT NULL,
        selected_memory_ids_json TEXT NOT NULL,
        ranking_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_memory_retrieval_events_hash
        ON intel_memory_retrieval_events(query_hash, created_at DESC);
    `),
  },
  {
    version: 13,
    name: 'encrypted-world-memory-sources-chunks-graph-and-vector-map',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_world_memory_sources (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source_app TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        scope_key TEXT NOT NULL,
        project_id TEXT,
        sensitivity TEXT NOT NULL,
        encryption_state TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        byte_size INTEGER NOT NULL DEFAULT 0,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        node_count INTEGER NOT NULL DEFAULT 0,
        edge_count INTEGER NOT NULL DEFAULT 0,
        tags_json TEXT NOT NULL DEFAULT '[]',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_world_memory_sources_lookup
        ON intel_world_memory_sources(source_app, scope_key, project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_intel_world_memory_sources_hash
        ON intel_world_memory_sources(content_hash);

      CREATE TABLE IF NOT EXISTS intel_world_memory_chunks (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        title TEXT,
        content_hash TEXT NOT NULL,
        token_count INTEGER NOT NULL DEFAULT 0,
        preview TEXT NOT NULL,
        content_text TEXT,
        content_ciphertext TEXT,
        content_iv TEXT,
        content_tag TEXT,
        embedding_method TEXT NOT NULL,
        embedding_dimensions INTEGER NOT NULL,
        embedding_json TEXT NOT NULL,
        vector_rowid INTEGER,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        UNIQUE(source_id, chunk_index),
        FOREIGN KEY (source_id) REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_world_memory_chunks_source
        ON intel_world_memory_chunks(source_id, chunk_index);
      CREATE INDEX IF NOT EXISTS idx_intel_world_memory_chunks_hash
        ON intel_world_memory_chunks(content_hash);
      CREATE INDEX IF NOT EXISTS idx_intel_world_memory_chunks_vector
        ON intel_world_memory_chunks(vector_rowid);

      CREATE TABLE IF NOT EXISTS intel_world_memory_nodes (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        node_key TEXT NOT NULL,
        label TEXT NOT NULL,
        kind TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_id, node_key),
        FOREIGN KEY (source_id) REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_world_memory_nodes_label
        ON intel_world_memory_nodes(label, kind);
      CREATE INDEX IF NOT EXISTS idx_intel_world_memory_nodes_source
        ON intel_world_memory_nodes(source_id, kind);

      CREATE TABLE IF NOT EXISTS intel_world_memory_edges (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        source_node_key TEXT NOT NULL,
        target_node_key TEXT NOT NULL,
        relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_id, source_node_key, target_node_key, relation),
        FOREIGN KEY (source_id) REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_world_memory_edges_source
        ON intel_world_memory_edges(source_id, relation);
      CREATE INDEX IF NOT EXISTS idx_intel_world_memory_edges_relation
        ON intel_world_memory_edges(relation, weight DESC);

      CREATE TABLE IF NOT EXISTS intel_world_memory_vector_map (
        vector_rowid INTEGER PRIMARY KEY,
        chunk_id TEXT NOT NULL UNIQUE,
        source_id TEXT NOT NULL,
        embedding_method TEXT NOT NULL,
        embedding_dimensions INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (chunk_id) REFERENCES intel_world_memory_chunks(id) ON DELETE CASCADE,
        FOREIGN KEY (source_id) REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS intel_world_memory_retrievals (
        id TEXT PRIMARY KEY,
        query_hash TEXT NOT NULL,
        query_preview TEXT NOT NULL,
        selected_chunk_ids_json TEXT NOT NULL,
        ranking_json TEXT NOT NULL,
        vector_backend_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_world_memory_retrievals_hash
        ON intel_world_memory_retrievals(query_hash, created_at DESC);
    `),
  },
  {
    version: 14,
    name: 'world-memory-schema-parity',
    apply: (db) => {
      addColumn(db, 'intel_world_memory_sources', 'dataset_id', 'TEXT');
      addColumn(db, 'intel_world_memory_sources', 'labels_json', "TEXT NOT NULL DEFAULT '[]'");
      addColumn(db, 'intel_world_memory_sources', 'deleted_at', 'TEXT');
      addColumn(db, 'intel_world_memory_sources', 'deleted_reason', 'TEXT');
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_intel_world_memory_sources_dataset
          ON intel_world_memory_sources(dataset_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_intel_world_memory_sources_deleted
          ON intel_world_memory_sources(deleted_at, updated_at DESC);

        CREATE TABLE IF NOT EXISTS intel_world_memory_datasets (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          project_id TEXT,
          sensitivity TEXT NOT NULL DEFAULT 'internal',
          tags_json TEXT NOT NULL DEFAULT '[]',
          labels_json TEXT NOT NULL DEFAULT '[]',
          metadata_json TEXT NOT NULL DEFAULT '{}',
          source_count INTEGER NOT NULL DEFAULT 0,
          byte_size INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          deleted_reason TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_intel_world_memory_datasets_project
          ON intel_world_memory_datasets(project_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_intel_world_memory_datasets_deleted
          ON intel_world_memory_datasets(deleted_at, updated_at DESC);

        CREATE TABLE IF NOT EXISTS intel_world_memory_tombstones (
          id TEXT PRIMARY KEY,
          former_source_id TEXT NOT NULL,
          former_title TEXT NOT NULL,
          source_app TEXT NOT NULL,
          scope_key TEXT NOT NULL,
          dataset_id TEXT,
          deletion_reason TEXT NOT NULL,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          deleted_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_intel_world_memory_tombstones_source
          ON intel_world_memory_tombstones(former_source_id, deleted_at DESC);
        CREATE INDEX IF NOT EXISTS idx_intel_world_memory_tombstones_dataset
          ON intel_world_memory_tombstones(dataset_id, deleted_at DESC);
      `);
    },
  },
  {
    version: 15,
    name: 'canonical-world-memory-catalog-relations-and-analysis-artifacts',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_world_memory_objects (
        id TEXT PRIMARY KEY,
        canonical_key TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        subtype TEXT NOT NULL DEFAULT '',
        display_label TEXT NOT NULL,
        normalized_label TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        aliases_json TEXT NOT NULL DEFAULT '[]',
        identifiers_json TEXT NOT NULL DEFAULT '{}',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        project_id TEXT,
        dataset_id TEXT,
        sensitivity TEXT NOT NULL DEFAULT 'internal',
        confidence REAL NOT NULL DEFAULT 0.5,
        review_status TEXT NOT NULL DEFAULT 'unreviewed',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        deleted_reason TEXT,
        revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_world_memory_objects_kind
        ON intel_world_memory_objects(kind, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_world_memory_objects_label
        ON intel_world_memory_objects(normalized_label, kind);
      CREATE INDEX IF NOT EXISTS idx_world_memory_objects_dataset
        ON intel_world_memory_objects(dataset_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_world_memory_objects_deleted
        ON intel_world_memory_objects(deleted_at, updated_at DESC);

      CREATE TABLE IF NOT EXISTS intel_world_memory_object_sources (
        object_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        role TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.5,
        extraction_method TEXT NOT NULL DEFAULT 'structured_projection',
        provenance_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (object_id, source_id, role),
        FOREIGN KEY (object_id) REFERENCES intel_world_memory_objects(id) ON DELETE CASCADE,
        FOREIGN KEY (source_id) REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_world_memory_object_sources_source
        ON intel_world_memory_object_sources(source_id, role);

      CREATE TABLE IF NOT EXISTS intel_world_memory_relations (
        id TEXT PRIMARY KEY,
        relation_key TEXT NOT NULL UNIQUE,
        source_object_id TEXT NOT NULL,
        target_object_id TEXT NOT NULL,
        relation_type TEXT NOT NULL,
        direction TEXT NOT NULL DEFAULT 'directed',
        label TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        confidence REAL NOT NULL DEFAULT 0.5,
        status TEXT NOT NULL DEFAULT 'draft',
        evidence_json TEXT NOT NULL DEFAULT '[]',
        origin_source_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        deleted_reason TEXT,
        revision INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (source_object_id) REFERENCES intel_world_memory_objects(id) ON DELETE CASCADE,
        FOREIGN KEY (target_object_id) REFERENCES intel_world_memory_objects(id) ON DELETE CASCADE,
        FOREIGN KEY (origin_source_id) REFERENCES intel_world_memory_sources(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_world_memory_relations_source
        ON intel_world_memory_relations(source_object_id, relation_type, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_world_memory_relations_target
        ON intel_world_memory_relations(target_object_id, relation_type, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_world_memory_relations_deleted
        ON intel_world_memory_relations(deleted_at, updated_at DESC);

      CREATE TABLE IF NOT EXISTS intel_world_memory_object_merges (
        id TEXT PRIMARY KEY,
        primary_object_id TEXT NOT NULL,
        secondary_object_id TEXT NOT NULL,
        actor TEXT NOT NULL DEFAULT 'operator',
        reason TEXT NOT NULL DEFAULT '',
        report_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (primary_object_id) REFERENCES intel_world_memory_objects(id) ON DELETE RESTRICT,
        FOREIGN KEY (secondary_object_id) REFERENCES intel_world_memory_objects(id) ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_world_memory_object_merges_objects
        ON intel_world_memory_object_merges(primary_object_id, secondary_object_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS intel_world_memory_analyses (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        view TEXT NOT NULL,
        objective TEXT NOT NULL DEFAULT '',
        graph_revision INTEGER NOT NULL DEFAULT 0,
        graph_fingerprint TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        summary_markdown TEXT NOT NULL DEFAULT '',
        visible_reasoning_summary TEXT NOT NULL DEFAULT '',
        metrics_json TEXT NOT NULL DEFAULT '{}',
        error_json TEXT,
        supersedes_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        stale_at TEXT,
        FOREIGN KEY (supersedes_id) REFERENCES intel_world_memory_analyses(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_world_memory_analyses_scope
        ON intel_world_memory_analyses(workspace_id, scope, view, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_world_memory_analyses_fingerprint
        ON intel_world_memory_analyses(graph_fingerprint, status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS intel_world_memory_migrations (
        id TEXT PRIMARY KEY,
        migration_key TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        status TEXT NOT NULL,
        report_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        UNIQUE (migration_key, fingerprint)
      );
    `),
  },
  {
    version: 16,
    name: 'world-memory-evidence-relationship-hardening',
    apply: (db) => {
      const at = new Date().toISOString();
      db.prepare(`
        UPDATE intel_world_memory_relations
        SET deleted_at = ?, deleted_reason = 'legacy_static_cooccurrence', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND relation_type = 'co_occurs_with' AND ABS(confidence - 0.32) < 0.000001
      `).run(at, at);
      db.prepare(`
        UPDATE intel_world_memory_objects
        SET deleted_at = ?, deleted_reason = 'placeholder_label', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND (
          lower(display_label) GLOB 'add *api_key'
          OR lower(display_label) = 'name/ticker'
          OR lower(display_label) GLOB '*-scoped'
        )
      `).run(at, at);
      db.prepare(`
        UPDATE intel_world_memory_relations
        SET deleted_at = ?, deleted_reason = 'placeholder_endpoint', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND (
          source_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'placeholder_label')
          OR target_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'placeholder_label')
        )
      `).run(at, at);
    },
  },
  {
    version: 17,
    name: 'world-memory-mention-confidence-calibration',
    apply: (db) => {
      const at = new Date().toISOString();
      db.prepare(`
        UPDATE intel_world_memory_relations
        SET confidence = MIN(0.92, 0.66 + MIN(8, MAX(1, json_array_length(evidence_json))) * 0.025),
            updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND relation_type = 'mentions' AND confidence IN (0.78, 0.8, 0.85)
      `).run(at);
    },
  },
  {
    version: 18,
    name: 'world-memory-sentence-fragment-cleanup',
    apply: (db) => {
      const at = new Date().toISOString();
      db.prepare(`
        UPDATE intel_world_memory_objects
        SET deleted_at = ?, deleted_reason = 'sentence_fragment', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND lower(display_label) IN (
          'first', 'second', 'finally', 'instead', 'then', 'however', 'also', 'defaulting',
          'execute', 'utilize', 'use', 'open', 'close', 'click', 'select', 'enter', 'home', 'news'
        )
      `).run(at, at);
      db.prepare(`
        UPDATE intel_world_memory_relations
        SET deleted_at = ?, deleted_reason = 'sentence_fragment_endpoint', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND (
          source_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'sentence_fragment')
          OR target_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'sentence_fragment')
        )
      `).run(at, at);
    },
  },
  {
    version: 19,
    name: 'world-memory-cross-sentence-entity-cleanup',
    apply: (db) => {
      const at = new Date().toISOString();
      // The legacy capitalization extractor could join the last capitalized
      // token of one sentence to the first token of the next. Archive these
      // endpoints and their relations; future ingestion rejects them before
      // canonicalization.
      const candidates = db.prepare(`
        SELECT id, display_label AS label
        FROM intel_world_memory_objects
        WHERE deleted_at IS NULL
      `).all() as Array<{ id: string; label: string }>;
      const fragment = /[.!?]\s+(?:It|The|Last|Referring|However|Instead|Then|Meanwhile|According|During|After|Before|Following)\b/i;
      const ids = candidates.filter((row) => fragment.test(String(row.label || ''))).map((row) => row.id);
      const archiveObject = db.prepare(`
        UPDATE intel_world_memory_objects
        SET deleted_at = ?, deleted_reason = 'cross_sentence_fragment', updated_at = ?, revision = revision + 1
        WHERE id = ? AND deleted_at IS NULL
      `);
      const archiveRelations = db.prepare(`
        UPDATE intel_world_memory_relations
        SET deleted_at = ?, deleted_reason = 'cross_sentence_fragment_endpoint', updated_at = ?, revision = revision + 1
        WHERE +deleted_at IS NULL AND (source_object_id = ? OR target_object_id = ?)
      `);
      ids.forEach((id) => {
        archiveObject.run(at, at, id);
        archiveRelations.run(at, at, id, id);
      });
    },
  },
  {
    version: 20,
    name: 'world-memory-relation-source-provenance',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_world_memory_relation_sources (
        relation_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.5,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        provenance_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (relation_id, source_id),
        FOREIGN KEY (relation_id) REFERENCES intel_world_memory_relations(id) ON DELETE CASCADE,
        FOREIGN KEY (source_id) REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_world_memory_relation_sources_source
        ON intel_world_memory_relation_sources(source_id, relation_id);
      INSERT OR IGNORE INTO intel_world_memory_relation_sources
        (relation_id, source_id, confidence, evidence_json, provenance_json, created_at, updated_at)
      SELECT id, origin_source_id, confidence, evidence_json, metadata_json, created_at, updated_at
      FROM intel_world_memory_relations
      WHERE origin_source_id IS NOT NULL;
    `),
  },
  {
    version: 21,
    name: 'world-memory-generic-publisher-entity-cleanup',
    apply: (db) => {
      const at = new Date().toISOString();
      db.prepare(`
        UPDATE intel_world_memory_objects
        SET deleted_at = ?, deleted_reason = 'non_analytical_publisher_or_ui_label', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND kind = 'entity' AND (
          lower(display_label) IN ('latest', 'continue', 'beautiful', 'today', 'yesterday', 'tomorrow', 'breaking news', 'read more',
            'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')
          OR lower(display_label) GLOB '*.com'
          OR lower(display_label) GLOB '*.org'
          OR lower(display_label) GLOB '*.net'
          OR lower(display_label) GLOB '*.gov'
          OR lower(display_label) GLOB '*.edu'
          OR lower(display_label) GLOB '*.io'
        )
      `).run(at, at);
      db.prepare(`
        UPDATE intel_world_memory_relations
        SET deleted_at = ?, deleted_reason = 'non_analytical_endpoint', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND (
          source_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'non_analytical_publisher_or_ui_label')
          OR target_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'non_analytical_publisher_or_ui_label')
        )
      `).run(at, at);
    },
  },
  {
    version: 22,
    name: 'world-memory-navigation-label-cleanup',
    apply: (db) => {
      const at = new Date().toISOString();
      db.prepare(`
        UPDATE intel_world_memory_objects
        SET deleted_at = ?, deleted_reason = 'navigation_label', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND kind = 'entity' AND lower(display_label) IN (
          'live', 'photos', 'videos', 'hallo', 'hier', 'latest breaking headlines', 'us news'
        )
      `).run(at, at);
      db.prepare(`
        UPDATE intel_world_memory_relations
        SET deleted_at = ?, deleted_reason = 'navigation_label_endpoint', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND (
          source_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'navigation_label')
          OR target_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'navigation_label')
        )
      `).run(at, at);
    },
  },
  {
    version: 23,
    name: 'world-memory-credit-label-cleanup',
    apply: (db) => {
      const at = new Date().toISOString();
      db.prepare(`
        UPDATE intel_world_memory_objects
        SET deleted_at = ?, deleted_reason = 'credit_label', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND display_label GLOB '©*'
      `).run(at, at);
      db.prepare(`
        UPDATE intel_world_memory_relations
        SET deleted_at = ?, deleted_reason = 'credit_label_endpoint', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND (
          source_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'credit_label')
          OR target_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'credit_label')
        )
      `).run(at, at);
    },
  },
  {
    version: 24,
    name: 'world-memory-discourse-fragment-cleanup',
    apply: (db) => {
      const at = new Date().toISOString();
      db.prepare(`
        UPDATE intel_world_memory_objects
        SET deleted_at = ?, deleted_reason = 'discourse_fragment', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND kind = 'entity' AND lower(display_label) = 'but france'
      `).run(at, at);
      db.prepare(`
        UPDATE intel_world_memory_relations
        SET deleted_at = ?, deleted_reason = 'discourse_fragment_endpoint', updated_at = ?, revision = revision + 1
        WHERE deleted_at IS NULL AND (
          source_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'discourse_fragment')
          OR target_object_id IN (SELECT id FROM intel_world_memory_objects WHERE deleted_reason = 'discourse_fragment')
        )
      `).run(at, at);
    },
  },
  {
    version: 25,
    name: 'world-memory-evidence-observation-assertion-layer',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_world_memory_extraction_runs (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        schema_version TEXT NOT NULL,
        extractor TEXT NOT NULL,
        model_route TEXT,
        content_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_id, schema_version, content_hash),
        FOREIGN KEY (source_id) REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS intel_world_memory_observations (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        extraction_run_id TEXT NOT NULL,
        observation_type TEXT NOT NULL,
        title TEXT NOT NULL,
        published_at TEXT,
        language TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_id, extraction_run_id),
        FOREIGN KEY (source_id) REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE,
        FOREIGN KEY (extraction_run_id) REFERENCES intel_world_memory_extraction_runs(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS intel_world_memory_mentions (
        id TEXT PRIMARY KEY,
        observation_id TEXT NOT NULL,
        extraction_run_id TEXT NOT NULL,
        local_ref TEXT NOT NULL,
        surface TEXT NOT NULL,
        normalized_surface TEXT NOT NULL,
        proposed_type TEXT NOT NULL,
        role TEXT,
        identifiers_json TEXT NOT NULL DEFAULT '{}',
        aliases_json TEXT NOT NULL DEFAULT '[]',
        classifiers_json TEXT NOT NULL DEFAULT '[]',
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        extraction_confidence REAL NOT NULL DEFAULT 0.5,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(observation_id, local_ref),
        FOREIGN KEY (observation_id) REFERENCES intel_world_memory_observations(id) ON DELETE CASCADE,
        FOREIGN KEY (extraction_run_id) REFERENCES intel_world_memory_extraction_runs(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS intel_world_memory_assertions (
        id TEXT PRIMARY KEY,
        observation_id TEXT NOT NULL,
        extraction_run_id TEXT NOT NULL,
        assertion_type TEXT NOT NULL,
        subject_ref TEXT NOT NULL,
        predicate TEXT NOT NULL,
        object_ref TEXT NOT NULL,
        polarity TEXT,
        modality TEXT,
        valid_from TEXT,
        valid_to TEXT,
        confidence REAL NOT NULL DEFAULT 0.5,
        review_status TEXT NOT NULL DEFAULT 'unreviewed',
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(observation_id, subject_ref, predicate, object_ref, assertion_type),
        FOREIGN KEY (observation_id) REFERENCES intel_world_memory_observations(id) ON DELETE CASCADE,
        FOREIGN KEY (extraction_run_id) REFERENCES intel_world_memory_extraction_runs(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS intel_world_memory_assertion_evidence (
        assertion_id TEXT NOT NULL,
        evidence_ref TEXT NOT NULL,
        source_field TEXT NOT NULL,
        start_offset INTEGER,
        end_offset INTEGER,
        quote_hash TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        PRIMARY KEY(assertion_id, evidence_ref),
        FOREIGN KEY (assertion_id) REFERENCES intel_world_memory_assertions(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS intel_world_memory_identity_candidates (
        id TEXT PRIMARY KEY,
        left_mention_id TEXT NOT NULL,
        right_mention_id TEXT NOT NULL,
        blocking_method TEXT NOT NULL,
        feature_json TEXT NOT NULL DEFAULT '{}',
        candidate_score REAL NOT NULL,
        score_model_version TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'review',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(left_mention_id, right_mention_id, blocking_method),
        FOREIGN KEY (left_mention_id) REFERENCES intel_world_memory_mentions(id) ON DELETE CASCADE,
        FOREIGN KEY (right_mention_id) REFERENCES intel_world_memory_mentions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_world_memory_extraction_runs_source
        ON intel_world_memory_extraction_runs(source_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_world_memory_mentions_surface
        ON intel_world_memory_mentions(normalized_surface, proposed_type);
      CREATE INDEX IF NOT EXISTS idx_world_memory_assertions_predicate
        ON intel_world_memory_assertions(predicate, assertion_type, review_status);
      CREATE INDEX IF NOT EXISTS idx_world_memory_identity_candidates_status
        ON intel_world_memory_identity_candidates(status, candidate_score DESC);
    `),
  },
  {
    version: 26,
    name: 'immutable-swarm-manifest-versions-and-run-freezing',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_swarm_manifests (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        latest_version_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS intel_swarm_manifest_versions (
        id TEXT PRIMARY KEY,
        manifest_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        manifest_hash TEXT NOT NULL,
        schema_version TEXT NOT NULL,
        status TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        validation_json TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (manifest_id, version),
        UNIQUE (manifest_id, manifest_hash),
        FOREIGN KEY (manifest_id) REFERENCES intel_swarm_manifests(id) ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_intel_swarm_versions_manifest
        ON intel_swarm_manifest_versions(manifest_id, version DESC);
      CREATE TABLE IF NOT EXISTS intel_swarm_active_selections (
        selection_key TEXT PRIMARY KEY,
        manifest_id TEXT NOT NULL,
        version_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (manifest_id) REFERENCES intel_swarm_manifests(id) ON DELETE RESTRICT,
        FOREIGN KEY (version_id) REFERENCES intel_swarm_manifest_versions(id) ON DELETE RESTRICT
      );
      CREATE TABLE IF NOT EXISTS intel_run_swarm_snapshots (
        run_id TEXT PRIMARY KEY,
        manifest_id TEXT NOT NULL,
        version_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        manifest_hash TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        validation_json TEXT NOT NULL,
        frozen_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE,
        FOREIGN KEY (manifest_id) REFERENCES intel_swarm_manifests(id) ON DELETE RESTRICT,
        FOREIGN KEY (version_id) REFERENCES intel_swarm_manifest_versions(id) ON DELETE RESTRICT
      );
      CREATE TRIGGER IF NOT EXISTS intel_swarm_versions_immutable_update
      BEFORE UPDATE ON intel_swarm_manifest_versions
      BEGIN
        SELECT RAISE(ABORT, 'Swarm manifest versions are immutable');
      END;
      CREATE TRIGGER IF NOT EXISTS intel_swarm_versions_immutable_delete
      BEFORE DELETE ON intel_swarm_manifest_versions
      BEGIN
        SELECT RAISE(ABORT, 'Swarm manifest versions are immutable');
      END;
    `),
  },
  {
    version: 27,
    name: 'freeze-server-compiled-swarm-run-plans',
    apply: (db) => {
      addColumn(db, 'intel_run_swarm_snapshots', 'run_overrides_json', "TEXT NOT NULL DEFAULT '{}'");
      addColumn(db, 'intel_run_swarm_snapshots', 'compilation_json', "TEXT NOT NULL DEFAULT '{}'");
    },
  },
  {
    version: 28,
    name: 'hash-and-seal-frozen-swarm-run-compilations',
    apply: (db) => {
      addColumn(db, 'intel_run_swarm_snapshots', 'compilation_hash', "TEXT NOT NULL DEFAULT ''");
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS intel_run_swarm_snapshots_immutable_update
        BEFORE UPDATE ON intel_run_swarm_snapshots
        BEGIN
          SELECT RAISE(ABORT, 'Frozen Swarm run snapshots are immutable');
        END;
      `);
    },
  },
  {
    version: 29,
    name: 'durable-deterministic-swarm-node-execution',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_swarm_node_executions (
        run_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        node_kind TEXT NOT NULL,
        status TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        selected_edge_ids_json TEXT NOT NULL DEFAULT '[]',
        reached_by_edge_ids_json TEXT NOT NULL DEFAULT '[]',
        attempts INTEGER NOT NULL DEFAULT 0,
        output_json TEXT,
        error_json TEXT,
        started_at TEXT,
        completed_at TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (run_id, node_id),
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_swarm_node_status
        ON intel_swarm_node_executions(run_id, status, node_kind);
      CREATE TABLE IF NOT EXISTS intel_swarm_approvals (
        run_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        decision TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT,
        decided_at TEXT NOT NULL,
        PRIMARY KEY (run_id, node_id),
        FOREIGN KEY (run_id, node_id) REFERENCES intel_swarm_node_executions(run_id, node_id) ON DELETE CASCADE
      );
    `),
  },
  {
    version: 30,
    name: 'governed-world-memory-ingress-receipts-and-epistemic-fields',
    apply: (db) => {
      addColumn(db, 'intel_world_memory_sources', 'origin_class', "TEXT NOT NULL DEFAULT 'legacy'");
      addColumn(db, 'intel_world_memory_sources', 'projection_policy', "TEXT NOT NULL DEFAULT 'legacy_compat'");
      addColumn(db, 'intel_world_memory_sources', 'quarantine_status', "TEXT NOT NULL DEFAULT 'clear'");
      addColumn(db, 'intel_world_memory_sources', 'quarantine_reason', 'TEXT');
      addColumn(db, 'intel_world_memory_objects', 'epistemic_class', "TEXT NOT NULL DEFAULT 'legacy_candidate'");
      addColumn(db, 'intel_world_memory_objects', 'quarantine_status', "TEXT NOT NULL DEFAULT 'clear'");
      addColumn(db, 'intel_world_memory_relations', 'epistemic_status', "TEXT NOT NULL DEFAULT 'provisional'");
      addColumn(db, 'intel_world_memory_relations', 'validation_status', "TEXT NOT NULL DEFAULT 'legacy_unvalidated'");
      addColumn(db, 'intel_world_memory_relations', 'quarantine_status', "TEXT NOT NULL DEFAULT 'clear'");
      db.exec(`
        CREATE TABLE IF NOT EXISTS intel_world_memory_ingress_receipts (
          id TEXT PRIMARY KEY,
          idempotency_key TEXT NOT NULL UNIQUE,
          content_hash TEXT NOT NULL,
          producer_id TEXT NOT NULL,
          origin_class TEXT NOT NULL,
          projection_policy TEXT NOT NULL,
          status TEXT NOT NULL,
          source_ids_json TEXT NOT NULL DEFAULT '[]',
          effect_counts_json TEXT NOT NULL DEFAULT '{}',
          error_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_wm_ingress_receipts_producer
          ON intel_world_memory_ingress_receipts(producer_id, status, updated_at DESC);
        CREATE TABLE IF NOT EXISTS intel_world_memory_mutation_audit (
          id TEXT PRIMARY KEY,
          request_id TEXT NOT NULL,
          producer_id TEXT NOT NULL,
          action TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT,
          before_revision INTEGER,
          after_revision INTEGER,
          payload_hash TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_wm_mutation_audit_request
          ON intel_world_memory_mutation_audit(request_id, created_at);
      `);
    },
  },
  {
    version: 31,
    name: 'transactional-world-memory-promotion-and-relation-candidates',
    apply: (db) => db.exec(`
      CREATE TABLE IF NOT EXISTS intel_world_memory_relation_candidates (
        id TEXT PRIMARY KEY,
        batch_id TEXT,
        client_ref TEXT NOT NULL,
        origin_source_id TEXT,
        source_object_id TEXT NOT NULL,
        target_object_id TEXT NOT NULL,
        requested_relation_type TEXT NOT NULL,
        source_kind TEXT,
        target_kind TEXT,
        validation_reason TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.5,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        payload_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'review',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_wm_relation_candidates_status
        ON intel_world_memory_relation_candidates(status, updated_at DESC);
      CREATE TABLE IF NOT EXISTS intel_world_memory_staging_batches (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        producer_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        expected_graph_revision INTEGER,
        payload_json TEXT NOT NULL,
        result_json TEXT,
        error_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        committed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS intel_world_memory_promotion_decisions (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        candidate_type TEXT NOT NULL,
        candidate_ref TEXT NOT NULL,
        decision TEXT NOT NULL,
        canonical_target_id TEXT,
        actor TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        evidence_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        UNIQUE(batch_id, candidate_type, candidate_ref, decision),
        FOREIGN KEY(batch_id) REFERENCES intel_world_memory_staging_batches(id) ON DELETE CASCADE
      );
    `),
  },
  {
    version: 32,
    name: 'dependency-group-confidence-contribution-ledger',
    apply: (db) => {
      addColumn(db, 'intel_world_memory_objects', 'computed_confidence', 'REAL');
      addColumn(db, 'intel_world_memory_objects', 'confidence_scorecard_json', "TEXT NOT NULL DEFAULT 'null'");
      addColumn(db, 'intel_world_memory_objects', 'confidence_calibrated', 'INTEGER NOT NULL DEFAULT 0');
      addColumn(db, 'intel_world_memory_objects', 'confidence_mode', "TEXT NOT NULL DEFAULT 'shadow'");
      addColumn(db, 'intel_world_memory_relations', 'computed_confidence', 'REAL');
      addColumn(db, 'intel_world_memory_relations', 'confidence_scorecard_json', "TEXT NOT NULL DEFAULT 'null'");
      addColumn(db, 'intel_world_memory_relations', 'confidence_calibrated', 'INTEGER NOT NULL DEFAULT 0');
      addColumn(db, 'intel_world_memory_relations', 'confidence_mode', "TEXT NOT NULL DEFAULT 'shadow'");
      db.exec(`
        CREATE TABLE IF NOT EXISTS intel_world_memory_source_dependency_groups (
          id TEXT PRIMARY KEY,
          group_key TEXT NOT NULL UNIQUE,
          group_type TEXT NOT NULL,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_wm_dependency_groups_type
          ON intel_world_memory_source_dependency_groups(group_type, updated_at DESC);
        CREATE TABLE IF NOT EXISTS intel_world_memory_confidence_contributions (
          id TEXT PRIMARY KEY,
          target_type TEXT NOT NULL CHECK(target_type IN ('object', 'relation')),
          target_id TEXT NOT NULL,
          source_id TEXT,
          dependency_group_id TEXT NOT NULL,
          contribution_type TEXT NOT NULL CHECK(contribution_type IN ('legacy_baseline', 'source_support', 'source_contradiction', 'extraction', 'identity_resolution', 'relationship_support', 'source_reliability', 'operator_review')),
          direction INTEGER NOT NULL CHECK(direction IN (-1, 1)),
          weight REAL NOT NULL DEFAULT 1,
          extraction_score REAL NOT NULL DEFAULT 0.5,
          identity_resolution_score REAL NOT NULL DEFAULT 0.5,
          relationship_support_score REAL NOT NULL DEFAULT 0.5,
          source_reliability_score REAL NOT NULL DEFAULT 0.5,
          evidence_hash TEXT NOT NULL,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(target_type, target_id, dependency_group_id, contribution_type, evidence_hash),
          FOREIGN KEY(source_id) REFERENCES intel_world_memory_sources(id) ON DELETE SET NULL,
          FOREIGN KEY(dependency_group_id) REFERENCES intel_world_memory_source_dependency_groups(id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_wm_confidence_target
          ON intel_world_memory_confidence_contributions(target_type, target_id, is_active, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_wm_confidence_dependency_group
          ON intel_world_memory_confidence_contributions(dependency_group_id, target_type, target_id);
        CREATE INDEX IF NOT EXISTS idx_wm_confidence_source
          ON intel_world_memory_confidence_contributions(source_id, is_active);
      `);
    },
  },
  {
    version: 33,
    name: 'canonical-news-observation-article-revision-story-spine',
    apply: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS intel_news_articles (
          id TEXT PRIMARY KEY,
          identity_key TEXT NOT NULL UNIQUE,
          normalized_url TEXT,
          publisher TEXT NOT NULL,
          current_revision_id TEXT,
          first_observed_at TEXT NOT NULL,
          last_observed_at TEXT NOT NULL,
          observation_count INTEGER NOT NULL DEFAULT 0,
          revision_count INTEGER NOT NULL DEFAULT 0,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_news_articles_recent
          ON intel_news_articles(last_observed_at DESC, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_news_articles_url
          ON intel_news_articles(normalized_url) WHERE normalized_url IS NOT NULL;

        CREATE TABLE IF NOT EXISTS intel_news_article_revisions (
          id TEXT PRIMARY KEY,
          article_id TEXT NOT NULL,
          revision_number INTEGER NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL DEFAULT '',
          content TEXT NOT NULL DEFAULT '',
          publisher TEXT NOT NULL,
          published_at TEXT,
          image_url TEXT,
          language TEXT NOT NULL DEFAULT 'en',
          content_hash TEXT NOT NULL,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          UNIQUE(article_id, content_hash),
          UNIQUE(article_id, revision_number),
          FOREIGN KEY(article_id) REFERENCES intel_news_articles(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_news_revisions_article
          ON intel_news_article_revisions(article_id, revision_number DESC);

        CREATE TABLE IF NOT EXISTS intel_news_stories (
          id TEXT PRIMARY KEY,
          story_key TEXT NOT NULL UNIQUE,
          label TEXT NOT NULL,
          topic TEXT,
          first_observed_at TEXT NOT NULL,
          last_observed_at TEXT NOT NULL,
          article_count INTEGER NOT NULL DEFAULT 0,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_news_stories_recent
          ON intel_news_stories(last_observed_at DESC, updated_at DESC);

        CREATE TABLE IF NOT EXISTS intel_news_story_members (
          story_id TEXT NOT NULL,
          article_id TEXT NOT NULL,
          first_observed_at TEXT NOT NULL,
          last_observed_at TEXT NOT NULL,
          PRIMARY KEY(story_id, article_id),
          FOREIGN KEY(story_id) REFERENCES intel_news_stories(id) ON DELETE CASCADE,
          FOREIGN KEY(article_id) REFERENCES intel_news_articles(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_news_story_members_article
          ON intel_news_story_members(article_id, last_observed_at DESC);

        CREATE TABLE IF NOT EXISTS intel_news_observations (
          id TEXT PRIMARY KEY,
          provider TEXT NOT NULL,
          producer_id TEXT NOT NULL,
          external_id TEXT,
          raw_url TEXT,
          normalized_url TEXT,
          title TEXT NOT NULL,
          publisher TEXT NOT NULL,
          published_at TEXT,
          observed_at TEXT NOT NULL,
          observation_fingerprint TEXT NOT NULL UNIQUE,
          article_id TEXT NOT NULL,
          revision_id TEXT NOT NULL,
          story_id TEXT NOT NULL,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          FOREIGN KEY(article_id) REFERENCES intel_news_articles(id) ON DELETE CASCADE,
          FOREIGN KEY(revision_id) REFERENCES intel_news_article_revisions(id) ON DELETE CASCADE,
          FOREIGN KEY(story_id) REFERENCES intel_news_stories(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_news_observations_provider
          ON intel_news_observations(provider, producer_id, observed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_news_observations_article
          ON intel_news_observations(article_id, observed_at DESC);

        CREATE TABLE IF NOT EXISTS intel_news_memory_projections (
          id TEXT PRIMARY KEY,
          revision_id TEXT NOT NULL,
          projection_policy TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('pending', 'projected', 'skipped', 'failed')),
          world_memory_source_id TEXT,
          error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(revision_id, projection_policy),
          FOREIGN KEY(revision_id) REFERENCES intel_news_article_revisions(id) ON DELETE CASCADE,
          FOREIGN KEY(world_memory_source_id) REFERENCES intel_world_memory_sources(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_news_projections_status
          ON intel_news_memory_projections(status, updated_at DESC);
      `);
    },
  },
  {
    version: 34,
    name: 'structured-neural-analysis-claims-and-references',
    apply: (db) => {
      addColumn(db, 'intel_world_memory_analyses', 'structured_report_json', "TEXT NOT NULL DEFAULT 'null'");
      db.exec(`
        CREATE TABLE IF NOT EXISTS intel_world_memory_analysis_claims (
          id TEXT PRIMARY KEY,
          analysis_id TEXT NOT NULL,
          classification TEXT NOT NULL CHECK(classification IN ('observed', 'inference', 'hypothesis', 'limitation')),
          claim_text TEXT NOT NULL,
          confidence REAL NOT NULL,
          sort_index INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(analysis_id, sort_index),
          FOREIGN KEY(analysis_id) REFERENCES intel_world_memory_analyses(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_wm_analysis_claims_analysis
          ON intel_world_memory_analysis_claims(analysis_id, sort_index);
        CREATE TABLE IF NOT EXISTS intel_world_memory_analysis_references (
          id TEXT PRIMARY KEY,
          analysis_id TEXT NOT NULL,
          claim_id TEXT,
          alias TEXT NOT NULL,
          reference_kind TEXT NOT NULL CHECK(reference_kind IN ('node', 'relation')),
          reference_id TEXT NOT NULL,
          label TEXT NOT NULL,
          sort_index INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(analysis_id, claim_id, alias),
          FOREIGN KEY(analysis_id) REFERENCES intel_world_memory_analyses(id) ON DELETE CASCADE,
          FOREIGN KEY(claim_id) REFERENCES intel_world_memory_analysis_claims(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_wm_analysis_references_analysis
          ON intel_world_memory_analysis_references(analysis_id, sort_index);
        CREATE INDEX IF NOT EXISTS idx_wm_analysis_references_target
          ON intel_world_memory_analysis_references(reference_kind, reference_id);
      `);
    },
  },
  {
    version: 35,
    name: 'reviewed-canonical-news-memory-projection-workflow',
    apply: (db) => {
      addColumn(db, 'intel_news_memory_projections', 'review_status', "TEXT NOT NULL DEFAULT 'pending'");
      addColumn(db, 'intel_news_memory_projections', 'reviewed_by', 'TEXT');
      addColumn(db, 'intel_news_memory_projections', 'review_reason', 'TEXT');
      addColumn(db, 'intel_news_memory_projections', 'reviewed_at', 'TEXT');
      addColumn(db, 'intel_news_memory_projections', 'attempt_count', 'INTEGER NOT NULL DEFAULT 0');
      addColumn(db, 'intel_news_memory_projections', 'last_attempt_at', 'TEXT');
      addColumn(db, 'intel_news_memory_projections', 'ingress_receipt_id', 'TEXT');
      db.exec(`
        UPDATE intel_news_memory_projections
        SET review_status = CASE
          WHEN status = 'projected' THEN 'approved'
          WHEN status = 'skipped' THEN 'rejected'
          ELSE 'pending'
        END
        WHERE review_status = 'pending';

        CREATE TABLE IF NOT EXISTS intel_news_memory_projection_events (
          id TEXT PRIMARY KEY,
          projection_id TEXT NOT NULL,
          sequence INTEGER NOT NULL,
          event_type TEXT NOT NULL CHECK(event_type IN (
            'approved', 'rejected', 'retry_requested', 'projection_started', 'projected', 'failed'
          )),
          actor TEXT NOT NULL,
          reason TEXT NOT NULL DEFAULT '',
          details_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          UNIQUE(projection_id, sequence),
          FOREIGN KEY(projection_id) REFERENCES intel_news_memory_projections(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_news_projection_events_projection
          ON intel_news_memory_projection_events(projection_id, sequence DESC);
        CREATE INDEX IF NOT EXISTS idx_news_projection_review_queue
          ON intel_news_memory_projections(review_status, status, updated_at ASC);
      `);
    },
  },
  {
    version: 36,
    name: 'world-memory-graph-revision-cache',
    apply: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS intel_world_memory_graph_revision_cache (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          value INTEGER NOT NULL
        );
        INSERT OR IGNORE INTO intel_world_memory_graph_revision_cache(id, value)
        SELECT 1,
          COALESCE((SELECT SUM(revision) FROM intel_world_memory_objects WHERE deleted_at IS NULL), 0)
          + COALESCE((SELECT SUM(revision) FROM intel_world_memory_relations WHERE deleted_at IS NULL), 0);

        CREATE TRIGGER IF NOT EXISTS trg_wm_objects_revision_ai
        AFTER INSERT ON intel_world_memory_objects
        WHEN NEW.deleted_at IS NULL
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value + NEW.revision WHERE id = 1;
        END;
        CREATE TRIGGER IF NOT EXISTS trg_wm_objects_revision_au
        AFTER UPDATE OF revision, deleted_at ON intel_world_memory_objects
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache
          SET value = value
            - CASE WHEN OLD.deleted_at IS NULL THEN OLD.revision ELSE 0 END
            + CASE WHEN NEW.deleted_at IS NULL THEN NEW.revision ELSE 0 END
          WHERE id = 1;
        END;
        CREATE TRIGGER IF NOT EXISTS trg_wm_objects_revision_ad
        AFTER DELETE ON intel_world_memory_objects
        WHEN OLD.deleted_at IS NULL
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value - OLD.revision WHERE id = 1;
        END;

        CREATE TRIGGER IF NOT EXISTS trg_wm_relations_revision_ai
        AFTER INSERT ON intel_world_memory_relations
        WHEN NEW.deleted_at IS NULL
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value + NEW.revision WHERE id = 1;
        END;
        CREATE TRIGGER IF NOT EXISTS trg_wm_relations_revision_au
        AFTER UPDATE OF revision, deleted_at ON intel_world_memory_relations
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache
          SET value = value
            - CASE WHEN OLD.deleted_at IS NULL THEN OLD.revision ELSE 0 END
            + CASE WHEN NEW.deleted_at IS NULL THEN NEW.revision ELSE 0 END
          WHERE id = 1;
        END;
        CREATE TRIGGER IF NOT EXISTS trg_wm_relations_revision_ad
        AFTER DELETE ON intel_world_memory_relations
        WHEN OLD.deleted_at IS NULL
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value - OLD.revision WHERE id = 1;
        END;
      `);
    },
  },
  {
    version: 37,
    name: 'world-memory-live-read-indexes',
    apply: (db) => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_world_memory_objects_live_updated
          ON intel_world_memory_objects(updated_at DESC, display_label COLLATE NOCASE, id DESC)
          WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_world_memory_relations_live_updated
          ON intel_world_memory_relations(updated_at DESC, id DESC)
          WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_world_memory_sources_live_id
          ON intel_world_memory_sources(id)
          WHERE deleted_at IS NULL;
      `);
    },
  },
  {
    version: 38,
    name: 'world-memory-monotonic-graph-mutation-epoch',
    apply: (db) => {
      // Migration 36 cached the sum of live row revisions. That value was fast
      // to read, but it could decrease on deletion and two different graph
      // states could produce the same sum. Keep the public graphRevision field
      // and the single-row lookup, but redefine the value as an opaque,
      // transactionally monotonic mutation epoch. SQLite trigger updates roll
      // back with their owning transaction, so clients can safely use exact
      // equality to detect whether independently paged reads belong together.
      db.exec(`
        DROP TRIGGER IF EXISTS trg_wm_objects_revision_ai;
        DROP TRIGGER IF EXISTS trg_wm_objects_revision_au;
        DROP TRIGGER IF EXISTS trg_wm_objects_revision_ad;
        DROP TRIGGER IF EXISTS trg_wm_relations_revision_ai;
        DROP TRIGGER IF EXISTS trg_wm_relations_revision_au;
        DROP TRIGGER IF EXISTS trg_wm_relations_revision_ad;

        UPDATE intel_world_memory_graph_revision_cache
        SET value = MAX(value, 0) + 1
        WHERE id = 1;

        CREATE TRIGGER trg_wm_objects_revision_ai
        AFTER INSERT ON intel_world_memory_objects
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value + 1 WHERE id = 1;
        END;
        CREATE TRIGGER trg_wm_objects_revision_au
        AFTER UPDATE OF revision, deleted_at ON intel_world_memory_objects
        WHEN NEW.revision IS NOT OLD.revision OR NEW.deleted_at IS NOT OLD.deleted_at
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value + 1 WHERE id = 1;
        END;
        CREATE TRIGGER trg_wm_objects_revision_ad
        AFTER DELETE ON intel_world_memory_objects
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value + 1 WHERE id = 1;
        END;

        CREATE TRIGGER trg_wm_relations_revision_ai
        AFTER INSERT ON intel_world_memory_relations
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value + 1 WHERE id = 1;
        END;
        CREATE TRIGGER trg_wm_relations_revision_au
        AFTER UPDATE OF revision, deleted_at ON intel_world_memory_relations
        WHEN NEW.revision IS NOT OLD.revision OR NEW.deleted_at IS NOT OLD.deleted_at
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value + 1 WHERE id = 1;
        END;
        CREATE TRIGGER trg_wm_relations_revision_ad
        AFTER DELETE ON intel_world_memory_relations
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value + 1 WHERE id = 1;
        END;
      `);
    },
  },
  {
    version: 39,
    name: 'world-memory-graph-epoch-noop-update-guard',
    apply: (db) => {
      // SQLite UPDATE OF triggers run when a column appears in SET, even when
      // its value is unchanged (for example revision = revision + 0 in shadow
      // confidence mode). Repair installations that already applied v38 so
      // only graph-visible revision/deletion changes advance the epoch.
      db.exec(`
        DROP TRIGGER IF EXISTS trg_wm_objects_revision_au;
        DROP TRIGGER IF EXISTS trg_wm_relations_revision_au;

        CREATE TRIGGER trg_wm_objects_revision_au
        AFTER UPDATE OF revision, deleted_at ON intel_world_memory_objects
        WHEN NEW.revision IS NOT OLD.revision OR NEW.deleted_at IS NOT OLD.deleted_at
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value + 1 WHERE id = 1;
        END;

        CREATE TRIGGER trg_wm_relations_revision_au
        AFTER UPDATE OF revision, deleted_at ON intel_world_memory_relations
        WHEN NEW.revision IS NOT OLD.revision OR NEW.deleted_at IS NOT OLD.deleted_at
        BEGIN
          UPDATE intel_world_memory_graph_revision_cache SET value = value + 1 WHERE id = 1;
        END;
      `);
    },
  },
  {
    version: 40,
    name: 'canonical-news-projection-queue-keyset-index',
    apply: (db) => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_news_projections_queue_keyset
          ON intel_news_memory_projections(status, review_status, updated_at, id);
      `);
    },
  },
  {
    version: 41,
    name: 'canonical-news-review-identity-and-promotion',
    apply: (db) => {
      addColumn(db, 'intel_news_memory_projections', 'operator_label', 'TEXT');
      addColumn(db, 'intel_news_memory_projections', 'promotion_batch_id', 'TEXT');
      addColumn(db, 'intel_news_memory_projections', 'promoted_at', 'TEXT');
      addColumn(db, 'intel_news_memory_projections', 'promoted_by', 'TEXT');
    },
  },
  {
    version: 42,
    name: 'canonical-news-promotion-event-type',
    apply: (db) => {
      db.exec(`
        CREATE TABLE intel_news_memory_projection_events_v42 (
          id TEXT PRIMARY KEY,
          projection_id TEXT NOT NULL,
          sequence INTEGER NOT NULL,
          event_type TEXT NOT NULL CHECK(event_type IN (
            'approved', 'rejected', 'retry_requested', 'projection_started', 'projected', 'failed', 'promoted'
          )),
          actor TEXT NOT NULL,
          reason TEXT NOT NULL DEFAULT '',
          details_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          UNIQUE(projection_id, sequence),
          FOREIGN KEY(projection_id) REFERENCES intel_news_memory_projections(id) ON DELETE CASCADE
        );
        INSERT INTO intel_news_memory_projection_events_v42
          (id, projection_id, sequence, event_type, actor, reason, details_json, created_at)
        SELECT id, projection_id, sequence, event_type, actor, reason, details_json, created_at
        FROM intel_news_memory_projection_events;
        DROP TABLE intel_news_memory_projection_events;
        ALTER TABLE intel_news_memory_projection_events_v42 RENAME TO intel_news_memory_projection_events;
        CREATE INDEX IF NOT EXISTS idx_news_projection_events_projection
          ON intel_news_memory_projection_events(projection_id, sequence DESC);
      `);
    },
  },
  {
    version: 43,
    name: 'durable-world-memory-object-merge-redirects',
    apply: (db) => {
      // A merged object's id and canonical key remain useful historical
      // references, but neither may regain ownership of a future ingest. Keep
      // both references in one durable row so the server can resolve identity
      // before any object upsert or relationship write.
      db.exec(`
        CREATE TABLE IF NOT EXISTS intel_world_memory_object_redirects (
          source_object_id TEXT PRIMARY KEY,
          source_canonical_key TEXT NOT NULL UNIQUE,
          target_object_id TEXT NOT NULL,
          target_canonical_key TEXT NOT NULL,
          merge_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          CHECK(source_object_id <> target_object_id),
          FOREIGN KEY(source_object_id) REFERENCES intel_world_memory_objects(id) ON DELETE RESTRICT,
          FOREIGN KEY(target_object_id) REFERENCES intel_world_memory_objects(id) ON DELETE RESTRICT,
          FOREIGN KEY(merge_id) REFERENCES intel_world_memory_object_merges(id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_world_memory_object_redirects_target
          ON intel_world_memory_object_redirects(target_object_id);
        CREATE INDEX IF NOT EXISTS idx_world_memory_object_redirects_target_key
          ON intel_world_memory_object_redirects(target_canonical_key);

        INSERT OR IGNORE INTO intel_world_memory_object_redirects
          (source_object_id, source_canonical_key, target_object_id, target_canonical_key, merge_id, created_at, updated_at)
        SELECT
          secondary.id,
          secondary.canonical_key,
          primary_object.id,
          primary_object.canonical_key,
          merge.id,
          merge.created_at,
          merge.created_at
        FROM intel_world_memory_object_merges merge
        JOIN intel_world_memory_objects primary_object ON primary_object.id = merge.primary_object_id
        JOIN intel_world_memory_objects secondary ON secondary.id = merge.secondary_object_id
        WHERE secondary.id <> primary_object.id;
      `);
    },
  },
  {
    version: 44,
    name: 'world-memory-source-local-object-references',
    apply: (db) => {
      addColumn(db, 'intel_world_memory_object_sources', 'local_reference', 'TEXT');
      addColumn(db, 'intel_world_memory_object_sources', 'local_references_json', "TEXT NOT NULL DEFAULT '[]'");
      db.prepare(`
        UPDATE intel_world_memory_object_sources
        SET local_reference = CASE
          WHEN json_type(object.metadata_json, '$.objectId') = 'text' THEN json_extract(object.metadata_json, '$.objectId')
          ELSE local_reference
        END,
        local_references_json = CASE
          WHEN json_type(object.metadata_json, '$.objectId') = 'text'
            THEN json_array(json_extract(object.metadata_json, '$.objectId'))
          ELSE local_references_json
        END
        FROM intel_world_memory_objects object
        WHERE object.id = intel_world_memory_object_sources.object_id
          AND (local_reference IS NULL OR local_reference = '')
      `).run();
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_world_memory_object_sources_local_reference
          ON intel_world_memory_object_sources(source_id, local_reference);
      `);
    },
  },
  {
    version: 45,
    name: 'world-memory-semantic-delivery-identity-and-lifecycle',
    apply: (db) => {
      // A transport idempotency key is not enough: two windows can submit the
      // same semantic revision with different request ids. Keep the durable
      // semantic delivery identity alongside the historical receipt for
      // cross-process deduplication and operator diagnostics.
      addColumn(db, 'intel_world_memory_ingress_receipts', 'delivery_key', 'TEXT');
      addColumn(db, 'intel_world_memory_ingress_receipts', 'source_id', 'TEXT');
      addColumn(db, 'intel_world_memory_ingress_receipts', 'content_revision', 'TEXT');
      addColumn(db, 'intel_world_memory_ingress_receipts', 'policy_revision', 'TEXT');
      addColumn(db, 'intel_world_memory_ingress_receipts', 'source_revision', 'TEXT');
      addColumn(db, 'intel_world_memory_ingress_receipts', 'source_revision_number', 'INTEGER');
      addColumn(db, 'intel_world_memory_ingress_receipts', 'generation', 'INTEGER NOT NULL DEFAULT 0');
      addColumn(db, 'intel_world_memory_ingress_receipts', 'outcome', "TEXT NOT NULL DEFAULT 'created'");
      addColumn(db, 'intel_world_memory_ingress_receipts', 'attempt_count', 'INTEGER NOT NULL DEFAULT 0');
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_wm_ingress_receipts_delivery
          ON intel_world_memory_ingress_receipts(delivery_key)
          WHERE delivery_key IS NOT NULL;

        CREATE TABLE IF NOT EXISTS intel_world_memory_source_lifecycle (
          source_id TEXT PRIMARY KEY,
          generation INTEGER NOT NULL DEFAULT 0,
          state TEXT NOT NULL CHECK(state IN ('live', 'deleted')),
          content_revision TEXT,
          policy_revision TEXT,
          source_revision TEXT,
          source_revision_number INTEGER,
          deleted_reason TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_wm_source_lifecycle_state
          ON intel_world_memory_source_lifecycle(state, generation, updated_at DESC);

        INSERT OR IGNORE INTO intel_world_memory_source_lifecycle
          (source_id, generation, state, content_revision, policy_revision, source_revision, source_revision_number, deleted_reason, updated_at)
        SELECT
          id,
          0,
          CASE WHEN deleted_at IS NULL THEN 'live' ELSE 'deleted' END,
          content_hash,
          CASE
            WHEN json_type(metadata_json, '$.worldMemoryDelivery.policyRevision') = 'text'
              THEN json_extract(metadata_json, '$.worldMemoryDelivery.policyRevision')
            ELSE NULL
          END,
          CASE
            WHEN json_type(metadata_json, '$.worldMemoryDelivery.sourceRevision') = 'text'
              THEN json_extract(metadata_json, '$.worldMemoryDelivery.sourceRevision')
            ELSE NULL
          END,
          CASE
            WHEN json_type(metadata_json, '$.worldMemoryDelivery.sourceRevisionNumber') IN ('integer', 'real')
              THEN CAST(json_extract(metadata_json, '$.worldMemoryDelivery.sourceRevisionNumber') AS INTEGER)
            ELSE NULL
          END,
          deleted_reason,
          updated_at
        FROM intel_world_memory_sources;
      `);
    },
  },
  {
    version: 46,
    name: 'world-memory-durable-ingress-claim-tokens',
    apply: (db) => {
      // A failed materialization is recorded after its transaction rolls
      // back. A per-attempt token lets that recovery update only the claim
      // that actually failed; it cannot overwrite a competing retry that
      // claimed and completed the same receipt in the meantime.
      addColumn(db, 'intel_world_memory_ingress_receipts', 'processing_token', 'TEXT');
    },
  },
  {
    version: 47,
    name: 'retire-legacy-alco-placeholder-memory-seed',
    // The store performs source-owned retirement after migrations so it can
    // use the same tombstone, relation-refresh, and graph-revision authority
    // as every other World Memory deletion. This marker ensures an existing
    // database is backed up before that one-time retirement runs.
    apply: () => undefined,
  },
  {
    version: 48,
    name: 'canonical-news-owned-projection-delivery-snapshots',
    apply: (db) => {
      // Only in-flight/failed delivery payloads. Success removes the duplicate
      // body atomically with projection bookkeeping; ingress receipts retain
      // durable identity/audit history. No historical evidence is rewritten.
      db.exec(`CREATE TABLE IF NOT EXISTS intel_news_projection_deliveries (
        projection_id TEXT PRIMARY KEY REFERENCES intel_news_memory_projections(id) ON DELETE CASCADE,
        envelope_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`);
    },
  },
  {
    version:49,name:'market-instrument-entity-classification',
    apply:db=>{db.exec(`UPDATE intel_world_memory_objects SET kind='entity',subtype='market_instrument',
      description=CASE WHEN description LIKE 'Stock Desk research symbol %This is an application identifier%' THEN 'Market instrument ' || display_label || '. Ticker or index symbol used by Stock Desk providers. Linked observations retain provider identity, dates, units and quality. Issuer and listing details remain provider-sourced attributes.' ELSE description END,
      revision=revision+1 WHERE canonical_key LIKE 'market-symbol:stock-desk:%' AND kind='identifier' AND subtype='market_symbol';`);},
  },

  {
    version:50,name:'quarantine-generated-chart-workspace-projections',
    apply:db=>{db.exec(`UPDATE intel_world_memory_objects SET quarantine_status='quarantined',revision=revision+1,
      metadata_json=json_set(metadata_json,'$.qualityWarning','Legacy generated chart guardrail; not observed market data. Immutable source packet retained for audit.')
      WHERE canonical_key LIKE 'market-workspace:%' AND kind='evidence'
      AND json_extract(metadata_json,'$.marketSnapshot.data.source')='ALCO deterministic chart guardrail';`);},
  },

  {
    version:51,name:'anchored-entity-identity-and-merge-corrections',
    apply:db=>{db.exec(`
      CREATE TABLE IF NOT EXISTS intel_world_memory_identity_anchors (
        object_id TEXT NOT NULL REFERENCES intel_world_memory_objects(id) ON DELETE CASCADE,
        scheme TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(object_id,scheme,value));
      CREATE INDEX IF NOT EXISTS idx_memory_identity_anchor_lookup ON intel_world_memory_identity_anchors(scheme,value,object_id);
      CREATE TABLE IF NOT EXISTS intel_world_memory_identity_admissions (
        admission_key TEXT PRIMARY KEY, object_id TEXT NOT NULL REFERENCES intel_world_memory_objects(id) ON DELETE CASCADE,
        source_id TEXT, local_reference TEXT, original_label TEXT NOT NULL, identifiers_json TEXT NOT NULL,
        policy TEXT NOT NULL, basis TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS intel_world_memory_identity_exclusions (
        left_id TEXT NOT NULL REFERENCES intel_world_memory_objects(id) ON DELETE CASCADE, right_id TEXT NOT NULL REFERENCES intel_world_memory_objects(id) ON DELETE CASCADE,
        actor TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(left_id,right_id));
      CREATE INDEX IF NOT EXISTS idx_memory_promotion_target ON intel_world_memory_promotion_decisions(canonical_target_id,candidate_type,batch_id);
      CREATE INDEX IF NOT EXISTS idx_news_projection_promotion_batch ON intel_news_memory_projections(promotion_batch_id,world_memory_source_id);
      CREATE TABLE IF NOT EXISTS intel_world_memory_merge_corrections (
        merge_id TEXT PRIMARY KEY REFERENCES intel_world_memory_object_merges(id),
        before_json TEXT NOT NULL, after_json TEXT NOT NULL, reversed_at TEXT, actor TEXT, reason TEXT);
    `);
    // Only syntactically namespaced QIDs are indexed here. The runtime validates
    // the complete supported identifier set on each changed entity.
    db.exec(`INSERT OR IGNORE INTO intel_world_memory_identity_anchors(object_id,scheme,value)
      SELECT o.id,'wikidata',upper(j.value) FROM intel_world_memory_objects o,json_each(o.identifiers_json) j
      WHERE o.kind='entity' AND o.deleted_at IS NULL AND o.review_status='verified' AND lower(j.key) IN ('wikidata','wikidataid')
      AND upper(j.value) GLOB 'Q[1-9]*' AND substr(j.value,2) NOT GLOB '*[^0-9]*';`);
    },
  },
  {
    version:52,name:'versioned-news-actor-mention-receipts',
    apply:db=>db.exec(`CREATE TABLE IF NOT EXISTS intel_news_actor_projections(
      projection_id TEXT NOT NULL REFERENCES intel_news_memory_projections(id) ON DELETE CASCADE,
      policy TEXT NOT NULL,source_id TEXT NOT NULL REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE,revision_id TEXT NOT NULL,status TEXT NOT NULL,
      result_json TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(projection_id,policy));
      CREATE TABLE IF NOT EXISTS intel_news_actor_review_decisions(
        id TEXT PRIMARY KEY,projection_id TEXT NOT NULL,policy TEXT NOT NULL,mention_key TEXT NOT NULL,
        source_id TEXT NOT NULL REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE,object_id TEXT REFERENCES intel_world_memory_objects(id) ON DELETE SET NULL,
        decision TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_actor_review_latest ON intel_news_actor_review_decisions(projection_id,policy,mention_key,created_at);
      CREATE INDEX IF NOT EXISTS idx_news_actor_source ON intel_news_actor_projections(source_id,policy);
      CREATE INDEX IF NOT EXISTS idx_news_actor_status ON intel_news_actor_projections(policy,status,projection_id);`),
  },

  {version:53,name:'indexed-lexical-entity-discovery',apply:db=>{
    let after='';while(true){const page=db.prepare("SELECT id FROM intel_world_memory_objects WHERE id>? AND kind='entity' AND deleted_at IS NULL AND subtype IN ('person','organization','company','instrument') ORDER BY id LIMIT 200").all(after) as {id:string}[];if(!page.length)break;for(const row of page)synchronizeEntitySearchAliases(db,row.id);after=page.at(-1)!.id;}
  }},

  {version:54,name:'covering-publication-display-and-receipt-reads',apply:db=>db.exec(`
    DROP INDEX IF EXISTS idx_news_projection_promotion_batch;
    CREATE INDEX idx_news_projection_promotion_batch ON intel_news_memory_projections(promotion_batch_id,world_memory_source_id,status,promoted_at);
    CREATE INDEX idx_news_revision_display ON intel_news_article_revisions(id,article_id,revision_number,published_at,publisher,image_url);
    DROP INDEX IF EXISTS idx_news_projections_status;
    CREATE INDEX idx_news_projections_status ON intel_news_memory_projections(status,updated_at DESC,world_memory_source_id,promoted_at,promotion_batch_id);
    DROP INDEX IF EXISTS idx_news_revisions_article;
    CREATE INDEX idx_news_revisions_article ON intel_news_article_revisions(article_id,revision_number DESC,id);
  `)},
  {version:55,name:'covering-promotion-batch-target-reads',apply:db=>db.exec(`
    CREATE INDEX idx_memory_promotion_batch_target ON intel_world_memory_promotion_decisions(batch_id,candidate_type,canonical_target_id);
  `)},
  {version:56,name:'canonical-reader-analysis-versions',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE TABLE intel_reader_analysis_versions(object_id TEXT PRIMARY KEY REFERENCES intel_world_memory_objects(id),source_id TEXT NOT NULL REFERENCES intel_world_memory_sources(id),revision_id TEXT NOT NULL,cache_key TEXT NOT NULL,depth TEXT NOT NULL,byte_size INTEGER NOT NULL,content_text TEXT,content_ciphertext TEXT,content_iv TEXT,content_tag TEXT,created_at TEXT NOT NULL);
    CREATE INDEX idx_reader_analysis_revision ON intel_reader_analysis_versions(revision_id,depth,created_at DESC);
    CREATE INDEX idx_reader_analysis_cache ON intel_reader_analysis_versions(cache_key,depth,created_at DESC);
  `)},
  {version:57,name:'reader-enrichment-on-existing-article',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE TABLE IF NOT EXISTS intel_world_memory_payloads(payload_id TEXT PRIMARY KEY,source_id TEXT NOT NULL REFERENCES intel_world_memory_sources(id),namespace TEXT NOT NULL,sha256 TEXT NOT NULL,byte_size INTEGER NOT NULL,content_text TEXT,content_ciphertext TEXT,content_iv TEXT,content_tag TEXT,created_at TEXT NOT NULL,UNIQUE(source_id,namespace));
    CREATE INDEX IF NOT EXISTS idx_memory_payload_source ON intel_world_memory_payloads(source_id,namespace);
    CREATE TABLE IF NOT EXISTS intel_reader_article_analysis(version_id TEXT PRIMARY KEY,article_object_id TEXT NOT NULL REFERENCES intel_world_memory_objects(id),source_id TEXT NOT NULL REFERENCES intel_world_memory_sources(id),revision_id TEXT NOT NULL,cache_key TEXT NOT NULL,depth TEXT NOT NULL,byte_size INTEGER NOT NULL,content_text TEXT,content_ciphertext TEXT,content_iv TEXT,content_tag TEXT,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_reader_article_analysis_revision ON intel_reader_article_analysis(revision_id,depth,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reader_article_analysis_cache ON intel_reader_article_analysis(cache_key,depth,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reader_article_analysis_object ON intel_reader_article_analysis(article_object_id,depth,created_at DESC);
  `)},
  {version:58,name:'indexed-library-subtypes-and-source-bindings',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_memory_library_subtype ON intel_world_memory_objects(${librarySubtypeSql()},kind,updated_at DESC,display_label COLLATE NOCASE,id DESC) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_memory_source_record_binding ON intel_world_memory_sources(id,created_at DESC,quarantine_status,json_extract(metadata_json,'$.canonicalRevisionId')) WHERE deleted_at IS NULL;
  `)},
  {version:59,name:'indexed-plaintext-chunk-previews',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_world_memory_chunks_plaintext_preview ON intel_world_memory_chunks(id) WHERE content_ciphertext IS NOT NULL AND preview <> '';
  `)},
  // Row text makes a live-source scan read about a gigabyte. Summaries read this small index instead.
  {version:60,name:'covering-live-source-summaries',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_world_memory_sources_live_summary ON intel_world_memory_sources(source_kind,sensitivity,quarantine_status,source_app,created_at,updated_at,id) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_news_projections_by_source ON intel_news_memory_projections(world_memory_source_id,status,promoted_at);
  `)},
  // Ranked lexical search (BM25 with phrase pairs) over each record's plaintext title, summary and aliases.
  // A derived, rebuildable index over text that is already plaintext in the records table; encrypted passage
  // text is never indexed. Triggers keep it in step with inserts, edits, merges and withdrawals.
  {version:61,name:'ranked-lexical-record-search',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS intel_world_memory_objects_fts USING fts5(display_label, description, aliases_json, content='intel_world_memory_objects', content_rowid='rowid', tokenize='porter unicode61 remove_diacritics 2');
    CREATE TRIGGER IF NOT EXISTS intel_world_memory_objects_fts_insert AFTER INSERT ON intel_world_memory_objects BEGIN
      INSERT INTO intel_world_memory_objects_fts(rowid, display_label, description, aliases_json) VALUES (new.rowid, new.display_label, new.description, new.aliases_json);
    END;
    CREATE TRIGGER IF NOT EXISTS intel_world_memory_objects_fts_delete AFTER DELETE ON intel_world_memory_objects BEGIN
      INSERT INTO intel_world_memory_objects_fts(intel_world_memory_objects_fts, rowid, display_label, description, aliases_json) VALUES ('delete', old.rowid, old.display_label, old.description, old.aliases_json);
    END;
    CREATE TRIGGER IF NOT EXISTS intel_world_memory_objects_fts_update AFTER UPDATE OF display_label, description, aliases_json ON intel_world_memory_objects BEGIN
      INSERT INTO intel_world_memory_objects_fts(intel_world_memory_objects_fts, rowid, display_label, description, aliases_json) VALUES ('delete', old.rowid, old.display_label, old.description, old.aliases_json);
      INSERT INTO intel_world_memory_objects_fts(rowid, display_label, description, aliases_json) VALUES (new.rowid, new.display_label, new.description, new.aliases_json);
    END;
    INSERT INTO intel_world_memory_objects_fts(intel_world_memory_objects_fts) VALUES ('rebuild');
    INSERT INTO intel_world_memory_objects_fts(intel_world_memory_objects_fts, rank) VALUES ('rank', 'bm25(2.0, 1.0, 1.5)');
  `)},
  // Covering reads for article identity: joining an aggregator copy and a direct receipt of one story at ingest,
  // and finding stories already stored twice, without reading whole article rows.
  {version:62,name:'covering-news-article-identity-reads',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_news_articles_publisher_identity ON intel_news_articles(publisher, current_revision_id, normalized_url, identity_key, created_at, id);
    CREATE INDEX IF NOT EXISTS idx_news_revisions_id_title ON intel_news_article_revisions(id, title, published_at);
  `)},
  // Model-use policy of a source answered from an index: scoped meaning search checked every matched passage's
  // source by reading its whole metadata (114 MB on the operator store; seconds with a cold cache). The expressions
  // match worldMemorySourceBlocksModelUseSql exactly, so the check reads only this index (46 ms cold, measured).
  {version:63,name:'covering-source-model-use-policy',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_world_memory_sources_model_policy ON intel_world_memory_sources(id, deleted_at, sensitivity, json_extract(metadata_json,'$.policyEnvelope.modelProcessing'), json_extract(metadata_json,'$.policyEnvelope.expiresAt'));
  `)},
  // News observations by revision: automatic projection reads a revision's receipts about 13 times per article, and
  // the table had no revision index, so each read scanned every receipt with its metadata. On the operator store
  // (28,760 receipts) one cold read took 39.8 s and a projection batch held the server for up to 77 s (23 Nov,
  // native sample: ~82% of the main thread in this scan). With the index the read is under 1 ms; building it takes
  // about 10 s once. Vector-map rows by source get the same index (read and deleted by source on re-projection).
  {version:64,name:'indexed-news-observation-revision-reads',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_news_observations_revision ON intel_news_observations(revision_id, observed_at);
    CREATE INDEX IF NOT EXISTS idx_world_memory_vector_map_source ON intel_world_memory_vector_map(source_id);
  `)},
  // Source scopes find their news promotions from the matched sources without reading projection payloads (25 Nov 2026:
  // the status index walked all 80k projected projections for a scope of one source, 3.1 s cold).
  {version:65,name:'covering-news-projection-by-source',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_news_projections_source_promotion ON intel_news_memory_projections(world_memory_source_id,status,promoted_at,promotion_batch_id);
  `)},
  // Keyword reads of live records scan only the four searched columns (25 Nov 2026: the Library's 'contains' search
  // read the whole records table cold, 12.9-19 s on a clone of the operator store, 16.8 s in the app; this index is
  // 28 MB there and scans cold in under 0.1 s). Owner: the catalog read (readCatalog.ts). A derived, rebuildable
  // index over columns already in the records table (live rows only); no new data, no encrypted text.
  {version:66,name:'covering-live-record-keyword-text',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_wm_objects_search_text ON intel_world_memory_objects(normalized_label, description, aliases_json, identifiers_json, id) WHERE deleted_at IS NULL;
  `)},
  // Memory Review's queue (26 Nov 2026). Opening "In Memory" sorted every projection of the status (no index led with
  // status then the page order) and counted all of them joined to their revisions: 4.1 s cold on a 112,200-projection
  // fixture. The index serves the page order. The counts table is a derived tally of the projections table, kept by
  // triggers in the same transaction as each write; its revision only grows, so a reader can tell whether a status
  // changed without reading rows. Owner: intelRuntimeStore (canonical news projection queue). No evidence is rewritten.
  {version:67,name:'indexed-news-review-queue-order-and-counts',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_news_projections_status_order ON intel_news_memory_projections(status, updated_at, id);
    CREATE INDEX IF NOT EXISTS idx_news_projections_waiting_since ON intel_news_memory_projections(created_at)
      WHERE status = 'pending' AND review_status = 'pending';
    CREATE TABLE IF NOT EXISTS intel_news_projection_queue_counts(
      status TEXT NOT NULL, review_status TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(status, review_status)) WITHOUT ROWID;
    DELETE FROM intel_news_projection_queue_counts;
    INSERT INTO intel_news_projection_queue_counts(status, review_status, n, revision)
      SELECT status, review_status, COUNT(*), 1 FROM intel_news_memory_projections GROUP BY status, review_status;
    CREATE TRIGGER IF NOT EXISTS trg_news_projection_queue_ai AFTER INSERT ON intel_news_memory_projections BEGIN
      INSERT INTO intel_news_projection_queue_counts(status, review_status, n, revision) VALUES (NEW.status, NEW.review_status, 1, 1)
        ON CONFLICT(status, review_status) DO UPDATE SET n = n + 1, revision = revision + 1;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_news_projection_queue_ad AFTER DELETE ON intel_news_memory_projections BEGIN
      UPDATE intel_news_projection_queue_counts SET n = n - 1, revision = revision + 1
        WHERE status = OLD.status AND review_status = OLD.review_status;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_news_projection_queue_au AFTER UPDATE ON intel_news_memory_projections BEGIN
      UPDATE intel_news_projection_queue_counts SET n = n - 1, revision = revision + 1
        WHERE status = OLD.status AND review_status = OLD.review_status;
      INSERT INTO intel_news_projection_queue_counts(status, review_status, n, revision) VALUES (NEW.status, NEW.review_status, 1, 1)
        ON CONFLICT(status, review_status) DO UPDATE SET n = n + 1, revision = revision + 1;
    END;
  `)},
  // Sub-entities (27 Nov 2026, docs/UNIFIED_MEMORY_HIERARCHY_2026-11-27.md). Hierarchy edges stay in the relations
  // owner; three nullable columns add the scheme and validity window. Existing rows keep NULL, so no relation becomes a
  // hierarchy edge by migration. The closure, its work queue and state are a derived, rebuildable index owned by
  // src/platform/memory/server/hierarchy/hierarchyClosure.ts. Triggers record every affected child, whichever writer
  // changed an edge or an endpoint, so the index cannot silently drift from the edges.
  {version:68,name:'hierarchy-relations-and-derived-closure',backupPolicy:'additive-schema-only',apply:db=>{
    addColumn(db,'intel_world_memory_relations','hierarchy_scheme','TEXT');
    addColumn(db,'intel_world_memory_relations','valid_from','TEXT');
    addColumn(db,'intel_world_memory_relations','valid_to','TEXT');
    db.exec(`
    CREATE INDEX IF NOT EXISTS idx_world_memory_relations_hierarchy_child
      ON intel_world_memory_relations(source_object_id, hierarchy_scheme) WHERE hierarchy_scheme IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_world_memory_relations_hierarchy_parent
      ON intel_world_memory_relations(target_object_id, hierarchy_scheme) WHERE hierarchy_scheme IS NOT NULL;
    CREATE TABLE IF NOT EXISTS intel_world_memory_hierarchy_closure(
      family TEXT NOT NULL, ancestor_id TEXT NOT NULL, descendant_id TEXT NOT NULL, depth INTEGER NOT NULL,
      schemes TEXT NOT NULL, valid_from TEXT NOT NULL DEFAULT '', valid_to TEXT NOT NULL DEFAULT '',
      PRIMARY KEY(family, ancestor_id, descendant_id, schemes, valid_from, valid_to)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_world_memory_hierarchy_closure_descendant
      ON intel_world_memory_hierarchy_closure(descendant_id, family, depth);
    CREATE TABLE IF NOT EXISTS intel_world_memory_hierarchy_dirty(
      object_id TEXT PRIMARY KEY, enqueued_at TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS intel_world_memory_hierarchy_state(
      family TEXT PRIMARY KEY, status TEXT NOT NULL, row_count INTEGER NOT NULL DEFAULT 0, built_epoch INTEGER NOT NULL DEFAULT 0,
      contract_version TEXT NOT NULL, detail_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS trg_wm_hierarchy_relation_ai AFTER INSERT ON intel_world_memory_relations
    WHEN NEW.hierarchy_scheme IS NOT NULL BEGIN
      INSERT OR IGNORE INTO intel_world_memory_hierarchy_dirty(object_id, enqueued_at) VALUES (NEW.source_object_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_wm_hierarchy_relation_au AFTER UPDATE ON intel_world_memory_relations
    WHEN (NEW.hierarchy_scheme IS NOT NULL OR OLD.hierarchy_scheme IS NOT NULL) AND (
      NEW.source_object_id IS NOT OLD.source_object_id OR NEW.target_object_id IS NOT OLD.target_object_id
      OR NEW.relation_type IS NOT OLD.relation_type OR NEW.hierarchy_scheme IS NOT OLD.hierarchy_scheme
      OR NEW.valid_from IS NOT OLD.valid_from OR NEW.valid_to IS NOT OLD.valid_to OR NEW.status IS NOT OLD.status
      OR NEW.epistemic_status IS NOT OLD.epistemic_status OR NEW.quarantine_status IS NOT OLD.quarantine_status
      OR NEW.deleted_at IS NOT OLD.deleted_at) BEGIN
      INSERT OR IGNORE INTO intel_world_memory_hierarchy_dirty(object_id, enqueued_at) VALUES (NEW.source_object_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      INSERT OR IGNORE INTO intel_world_memory_hierarchy_dirty(object_id, enqueued_at) VALUES (OLD.source_object_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_wm_hierarchy_relation_ad AFTER DELETE ON intel_world_memory_relations
    WHEN OLD.hierarchy_scheme IS NOT NULL BEGIN
      INSERT OR IGNORE INTO intel_world_memory_hierarchy_dirty(object_id, enqueued_at) VALUES (OLD.source_object_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    END;
    CREATE TRIGGER IF NOT EXISTS trg_wm_hierarchy_object_au AFTER UPDATE OF deleted_at, quarantine_status ON intel_world_memory_objects
    WHEN (NEW.deleted_at IS NOT OLD.deleted_at OR NEW.quarantine_status IS NOT OLD.quarantine_status) AND (
      EXISTS(SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_hierarchy_child WHERE source_object_id = NEW.id AND hierarchy_scheme IS NOT NULL)
      OR EXISTS(SELECT 1 FROM intel_world_memory_relations INDEXED BY idx_world_memory_relations_hierarchy_parent WHERE target_object_id = NEW.id AND hierarchy_scheme IS NOT NULL)) BEGIN
      INSERT OR IGNORE INTO intel_world_memory_hierarchy_dirty(object_id, enqueued_at) VALUES (NEW.id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    END;
  `);}},
  // Lossless GZ1 codec values for completed promotion receipts (storage/stagingBatchPayloads.ts). Existing rows keep
  // their plain text and read unchanged; the bounded maintenance migration converts them later with read-back checks.
  {version:69,name:'staging-batch-payload-codec-columns',backupPolicy:'additive-schema-only',apply:db=>{
    addColumn(db,'intel_world_memory_staging_batches','payload_z','BLOB');
    addColumn(db,'intel_world_memory_staging_batches','result_z','BLOB');
  }},
  // Storage policy switches and maintenance cursors (storage/storageSettings.ts), and the receipts that replace
  // compacted projection lifecycle events (storage/projectionEventRetention.ts; off until the owner turns it on).
  {version:70,name:'memory-storage-settings-and-event-compaction-receipts',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE TABLE IF NOT EXISTS memory_storage_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS intel_news_projection_event_compactions(
      projection_id TEXT PRIMARY KEY REFERENCES intel_news_memory_projections(id) ON DELETE CASCADE,
      first_sequence INTEGER NOT NULL, last_sequence INTEGER NOT NULL, event_count INTEGER NOT NULL,
      first_at TEXT NOT NULL, last_at TEXT NOT NULL, summary_json TEXT NOT NULL, sha256 TEXT NOT NULL, compacted_at TEXT NOT NULL);
  `)},
  // One compressed graph value per source (storage/sourceGraphs.ts). The per-row node/edge tables stay as the legacy
  // home of sources not converted yet; storage maintenance moves them losslessly, a few sources at a time.
  {version:71,name:'per-source-graph-values',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE TABLE IF NOT EXISTS intel_world_memory_source_graphs(
      source_id TEXT PRIMARY KEY REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE,
      graph_z BLOB NOT NULL, node_count INTEGER NOT NULL, edge_count INTEGER NOT NULL, plain_bytes INTEGER NOT NULL, updated_at TEXT NOT NULL);
  `)},
  // Fewer pages per article (docs/MEMORY_STORAGE.md). A record keeps its own starting confidence instead of a ledger row
  // with a dependency group of its own, and indexes that another index already answers, or that no query uses, go: at
  // once in a new store, at quiet moments in one with records (storage/retiredIndexes.ts). No evidence is rewritten.
  {version:72,name:'starting-confidence-on-the-record-and-duplicate-indexes',backupPolicy:'additive-schema-only',apply:db=>{
    for(const table of ['intel_world_memory_objects','intel_world_memory_relations']){
      addColumn(db,table,'starting_confidence','REAL');
      addColumn(db,table,'starting_direction','INTEGER');
    }
    if(!db.prepare('SELECT 1 FROM intel_world_memory_objects LIMIT 1').get())for(const index of RETIRED_INDEXES)db.exec(`DROP INDEX IF EXISTS ${index.name}`);
  }},
  // Dictionaries of the shapes of JSON values (storage/coldJson.ts). One is made from the records themselves at a quiet
  // moment and never changed afterwards; values made with it name it by its id.
  {version:73,name:'codec-dictionaries',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE TABLE IF NOT EXISTS memory_codec_dictionaries(id INTEGER PRIMARY KEY, purpose TEXT NOT NULL, bytes BLOB NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL);
  `)},
  // What SQL reads of an actor receipt, in its own columns (5 Dec 2026; storage/newsReceiptColumns.ts): the resolver
  // coverage the repair query compares and the recorded names the review search looks in, so that the receipt's JSON can
  // be packed (storage/coldJson.ts). Empty on older rows: a reader then looks in the JSON while it is still text, and the
  // packing pass fills both before it packs a row. No row is rewritten.
  {version:74,name:'news-actor-coverage-and-name-columns',backupPolicy:'additive-schema-only',apply:db=>{
    addColumn(db,'intel_news_actor_projections','coverage_version','INTEGER');
    addColumn(db,'intel_news_actor_projections','mention_text','TEXT');
  }},
  // An article's own feed photo, kept in Memory in a small form (owner, 12 Dec 2026: "compressed to the smallest number
  // without ruining quality on large screens"; newsPhotos.ts). One copy per content hash; each revision names the photo
  // it showed, with the source URL and the source's size. Only revisions admitted after this version get one; no older
  // row is rewritten. A revision's link and failure rows go with the revision.
  {version:75,name:'news-revision-photos',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE TABLE IF NOT EXISTS intel_news_photos(sha256 TEXT PRIMARY KEY, mime TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, bytes INTEGER NOT NULL, data BLOB NOT NULL, encoder TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS intel_news_revision_photos(revision_id TEXT PRIMARY KEY REFERENCES intel_news_article_revisions(id) ON DELETE CASCADE, photo_sha256 TEXT NOT NULL, source_url TEXT NOT NULL, source_mime TEXT, source_bytes INTEGER, source_width INTEGER, source_height INTEGER, saved_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_news_revision_photos_photo ON intel_news_revision_photos(photo_sha256);
    CREATE TABLE IF NOT EXISTS intel_news_photo_failures(revision_id TEXT PRIMARY KEY REFERENCES intel_news_article_revisions(id) ON DELETE CASCADE, reason TEXT NOT NULL, retry_after TEXT, attempts INTEGER NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS intel_news_photo_state(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)},
  // The photo keeper adds up what is kept before each pass, every 45 s. The sizes stand in the rows that hold the photos,
  // so the sum read one scattered page for nearly every photo: 6.9 s on 15,000 photos when the system had let the pages go,
  // and every view waited (19 Dec 2026). With the sizes in an index of their own the sum reads only that: 0.4 ms.
  {version:76,name:'news-photo-sizes-index',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_intel_news_photos_bytes ON intel_news_photos(bytes);
  `)},
  // Photo sizes by use (owner, 20 Dec 2026: smaller photos for unopened articles, smaller still after a week, then only a
  // preview; newsPhotos.ts). The size step and the last use stand in a small table of their own, so that marking a photo as
  // used writes a short row and not the photo's record. The start of each photo's clock comes from its links (the photo rows
  // keep their date after the photo itself, and reading it would read every photo).
  {version:77,name:'news-photo-tiers',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE TABLE IF NOT EXISTS intel_news_photo_tiers(sha256 TEXT PRIMARY KEY REFERENCES intel_news_photos(sha256) ON DELETE CASCADE, tier TEXT NOT NULL, clock_at TEXT NOT NULL, used_at TEXT, changed_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_news_photo_tiers_due ON intel_news_photo_tiers(tier, clock_at);
    INSERT OR IGNORE INTO intel_news_photo_tiers(sha256, tier, clock_at)
      SELECT photo_sha256, 'full', MIN(saved_at) FROM intel_news_revision_photos WHERE photo_sha256 IN (SELECT sha256 FROM intel_news_photos) GROUP BY photo_sha256;
  `)},
  // Deleting a source for good asks each table that refers to it whether it still does. These had no index on that column,
  // so every deleted source read the whole relations table (372 ms for 200,000 relations), and Empty Trash deletes 25 at a time.
  {version:78,name:'source-reference-indexes',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_world_memory_relations_origin ON intel_world_memory_relations(origin_source_id) WHERE origin_source_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_reader_analysis_source ON intel_reader_analysis_versions(source_id);
    CREATE INDEX IF NOT EXISTS idx_reader_article_analysis_source ON intel_reader_article_analysis(source_id);
    CREATE INDEX IF NOT EXISTS idx_actor_review_source ON intel_news_actor_review_decisions(source_id);
    CREATE INDEX IF NOT EXISTS idx_actor_review_object ON intel_news_actor_review_decisions(object_id) WHERE object_id IS NOT NULL;
  `)},
  // Each saved content once, and small (storage/sourcePayloads.ts). No row is rewritten here: older copies keep their first
  // form and are repacked at quiet moments. The new columns are read from the row's start for a row in the new form; the
  // compressed body stands last. The count of kept bytes is one row that triggers keep exact, in place of a sum over the
  // whole table on each save; it is made on first use.
  {version:79,name:'saved-copies-once-and-small',backupPolicy:'additive-schema-only',apply:db=>{
    for(const [column,type] of [['body_sha256','TEXT'],['saved_time','TEXT'],['body_in','TEXT'],['body_of','TEXT'],['body_z','BLOB']] as const)addColumn(db,'intel_world_memory_payloads',column,type);
    db.exec(`
    CREATE INDEX IF NOT EXISTS idx_memory_payload_body ON intel_world_memory_payloads(source_id, body_sha256) WHERE body_sha256 IS NOT NULL;
    CREATE TABLE IF NOT EXISTS intel_world_memory_payload_usage(id INTEGER PRIMARY KEY CHECK(id = 1), copies INTEGER NOT NULL, bytes INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS trg_wm_payload_usage_ai AFTER INSERT ON intel_world_memory_payloads BEGIN
      UPDATE intel_world_memory_payload_usage SET copies = copies + 1, bytes = bytes + ${payloadBytesSql('NEW')} WHERE id = 1;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_wm_payload_usage_au AFTER UPDATE OF byte_size, body_in, body_z ON intel_world_memory_payloads BEGIN
      UPDATE intel_world_memory_payload_usage SET bytes = bytes + ${payloadBytesSql('NEW')} - ${payloadBytesSql('OLD')} WHERE id = 1;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_wm_payload_usage_ad AFTER DELETE ON intel_world_memory_payloads BEGIN
      UPDATE intel_world_memory_payload_usage SET copies = copies - 1, bytes = bytes - ${payloadBytesSql('OLD')} WHERE id = 1;
    END;
  `);}},
  // How many live sources each app has (storage/sourceAppCounts.ts). Only the tables and triggers are made here; an existing
  // store is counted afterwards in slices at quiet moments.
  {version:80,name:'live-source-counts-by-app',backupPolicy:'additive-schema-only',apply:db=>createSourceAppCounts(db)},
  {version:81,name:'reported-place-paths',backupPolicy:'additive-schema-only',apply:createPlaceIndex},
  {version:82,name:'identifier-authority-receipts',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE TABLE IF NOT EXISTS intel_world_memory_identifier_receipts (
      admission_key TEXT PRIMARY KEY REFERENCES intel_world_memory_identity_admissions(admission_key) ON DELETE CASCADE,
      source_version TEXT, generation INTEGER, policy_revision TEXT, producer TEXT NOT NULL, basis TEXT NOT NULL,
      proposed INTEGER NOT NULL CHECK(proposed IN (0,1))
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_wm_identifier_proposals ON intel_world_memory_identifier_receipts(admission_key) WHERE proposed=1;
  `)},
  // Personal fields stay out of graph pages, source packets and outward-facing
  // APIs. The FK follows permanent removal; archive is reversible by the owner.
  {version:83,name:'canonical-entity-editor',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE TABLE IF NOT EXISTS intel_world_memory_entity_edits (
      object_id TEXT PRIMARY KEY REFERENCES intel_world_memory_objects(id) ON DELETE CASCADE,
      owned INTEGER NOT NULL CHECK(owned IN(0,1)), version INTEGER NOT NULL, authority TEXT NOT NULL,
      protected_json TEXT NOT NULL, updated_at TEXT NOT NULL, last_operation TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS intel_world_memory_annotation_resets (
      object_id TEXT PRIMARY KEY REFERENCES intel_world_memory_objects(id) ON DELETE CASCADE,
      operation TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS intel_world_memory_annotation_owners (
      object_id TEXT NOT NULL REFERENCES intel_world_memory_entity_edits(object_id) ON DELETE CASCADE,
      source_id TEXT NOT NULL REFERENCES intel_world_memory_sources(id) ON DELETE CASCADE,
      PRIMARY KEY(object_id,source_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_wm_annotation_source ON intel_world_memory_annotation_owners(source_id);
    CREATE TABLE IF NOT EXISTS intel_world_memory_entity_operations (
      id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result_json TEXT NOT NULL, created_at TEXT NOT NULL,
      undone_by TEXT
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS intel_world_memory_entity_inverse (
      object_id TEXT PRIMARY KEY REFERENCES intel_world_memory_objects(id) ON DELETE CASCADE,
      operation_id TEXT NOT NULL REFERENCES intel_world_memory_entity_operations(id) ON DELETE CASCADE,
      protected_json TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_wm_anchor_receipt_object ON intel_world_memory_identity_admissions(object_id,admission_key)
      WHERE policy='anchored-identity/v2' AND identifiers_json<>'{}';
    CREATE INDEX IF NOT EXISTS idx_wm_admission_source ON intel_world_memory_identity_admissions(source_id) WHERE source_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_wm_entity_inverse ON intel_world_memory_entity_inverse(operation_id);
    CREATE TABLE IF NOT EXISTS intel_world_memory_editor_edge_inputs (
      kind TEXT NOT NULL, dependency TEXT NOT NULL,
      relation_id TEXT NOT NULL REFERENCES intel_world_memory_relations(id) ON DELETE CASCADE,
      PRIMARY KEY(kind,dependency,relation_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_editor_edge_relation ON intel_world_memory_editor_edge_inputs(relation_id);
    CREATE TRIGGER IF NOT EXISTS wm_editor_forget_archived AFTER UPDATE OF deleted_at ON intel_world_memory_relations
      WHEN NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL AND
       (NEW.hierarchy_scheme='operator_branch' OR NEW.relation_key GLOB 'operator-link:*') BEGIN
      DELETE FROM intel_world_memory_editor_edge_inputs WHERE relation_id=NEW.id;
      UPDATE intel_world_memory_confidence_contributions SET is_active=0,updated_at=NEW.updated_at
        WHERE target_type='relation' AND target_id=NEW.id AND is_active<>0;
    END;
    ${editorGuardTriggers()}
  `)},
  // Legacy notes used random item IDs. Keep the original scope discoverable
  // after hard removal without scanning unrelated source history.
  {version:84,name:'notebook-withdrawn-scopes',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE INDEX IF NOT EXISTS idx_wm_notebook_withdrawn_scope
      ON intel_world_memory_tombstones(scope_key,former_source_id) WHERE source_app='notepad-notes';
  `)},
  {version:85,name:'automatic-news-retention',backupPolicy:'additive-schema-only',apply:db=>db.exec(`
    CREATE TABLE IF NOT EXISTS feed_retention (
      article TEXT PRIMARY KEY REFERENCES intel_news_articles(id) ON DELETE CASCADE,
      projection TEXT NOT NULL UNIQUE, url_key TEXT NOT NULL, admitted INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('unread','protected','trash')), moved TEXT
    );
    CREATE INDEX IF NOT EXISTS feed_retention_oldest ON feed_retention(state,admitted,article);
    CREATE INDEX IF NOT EXISTS feed_retention_url ON feed_retention(url_key);
    CREATE TABLE IF NOT EXISTS feed_protected_keys (key TEXT PRIMARY KEY) WITHOUT ROWID;
  `)},
];

// An operator assertion is not an extraction from a source. Retire
// only the affected links, and do not reactivate them on source restore.
function editorGuardTriggers(){
 const parts:string[]=[];
 const guard=(name:string,event:string,table:string,condition:string,inputs:string)=>{
   parts.push(`CREATE TRIGGER IF NOT EXISTS wm_editor_guard_${name} AFTER ${event} ON ${table}
    WHEN EXISTS(SELECT 1 FROM intel_world_memory_editor_edge_inputs LIMIT 1) AND EXISTS(${inputs}) AND (${condition}) BEGIN
      UPDATE intel_world_memory_relations SET deleted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
        updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),deleted_reason='editor_authority_changed',
        confidence_scorecard_json='null',revision=revision+1
        WHERE id IN (${inputs}) AND +deleted_at IS NULL;
    END;`);
 };
 const uses=(kind:string,key:string)=>`SELECT relation_id FROM intel_world_memory_editor_edge_inputs WHERE kind='${kind}' AND dependency=${key}`;
 const both=(kind:string,oldKey:string,newKey:string)=>uses(kind,oldKey)+' UNION ALL '+uses(kind,newKey);
 const differs=(fields:string)=>fields.split(' ').map(column=>`OLD.${column} IS NOT NEW.${column}`).join(' OR ');
 guard('source','UPDATE OF content_hash, metadata_json, sensitivity, quarantine_status, deleted_at, project_id, dataset_id','intel_world_memory_sources',differs('content_hash sensitivity quarantine_status deleted_at project_id dataset_id')+` OR
   (OLD.metadata_json IS NOT NEW.metadata_json AND (
    json_extract(OLD.metadata_json,'$.policyEnvelope') IS NOT json_extract(NEW.metadata_json,'$.policyEnvelope') OR
    json_extract(OLD.metadata_json,'$.worldMemoryDelivery.generation') IS NOT json_extract(NEW.metadata_json,'$.worldMemoryDelivery.generation') OR
    json_extract(OLD.metadata_json,'$.worldMemoryDelivery.policyRevision') IS NOT json_extract(NEW.metadata_json,'$.worldMemoryDelivery.policyRevision')))`,uses('source','OLD.id'));
 guard('source_delete','DELETE','intel_world_memory_sources','1',uses('source','OLD.id'));
 guard('endpoint','UPDATE OF review_status, quarantine_status, deleted_at, sensitivity, project_id, dataset_id, canonical_key','intel_world_memory_objects',differs('review_status quarantine_status deleted_at sensitivity project_id dataset_id canonical_key'),uses('object','OLD.id'));
 guard('revision','UPDATE OF revision','intel_world_memory_objects','OLD.revision IS NOT NEW.revision',uses('foreign','OLD.id'));
 const membership='intel_world_memory_object_sources';
 guard('member_add','INSERT',membership,'1',uses('object','NEW.object_id'));
 guard('member_remove','DELETE',membership,'1',uses('object','OLD.object_id'));
 guard('member_change','UPDATE',membership,differs('object_id source_id'),both('object','OLD.object_id','NEW.object_id'));
 const decisions='intel_world_memory_promotion_decisions',projections='intel_news_memory_projections';
 guard('decision_add','INSERT',decisions,"NEW.candidate_type='object'",uses('object','NEW.canonical_target_id'));
 guard('decision_drop','DELETE',decisions,"OLD.candidate_type='object'",uses('object','OLD.canonical_target_id'));
 guard('decision_change','UPDATE',decisions,differs('candidate_type canonical_target_id batch_id'),both('object','OLD.canonical_target_id','NEW.canonical_target_id'));
 const batch=(side:string)=>`SELECT e.relation_id FROM intel_world_memory_promotion_decisions d
    CROSS JOIN intel_world_memory_editor_edge_inputs e ON e.kind='object' AND e.dependency=d.canonical_target_id
    WHERE d.batch_id=${side}.promotion_batch_id AND d.candidate_type='object'`;
 guard('projection_add','INSERT',projections,'NEW.promotion_batch_id IS NOT NULL',batch('NEW'));
 guard('projection_drop','DELETE',projections,'OLD.promotion_batch_id IS NOT NULL',batch('OLD'));
 guard('projection_change','UPDATE',projections,differs('promotion_batch_id world_memory_source_id status promoted_at'),batch('OLD')+' UNION ALL '+batch('NEW'));
 return parts.join('\n');
}

function safeBackup(db: Sqlite, dbPath: string) {
  if (!dbPath || dbPath === ':memory:' || !fs.existsSync(dbPath)) return null;
  const runCount = Number((db.prepare("SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'table' AND name LIKE 'intel_%'").get() as any)?.value || 0);
  if (!runCount) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const destination = path.join(path.dirname(dbPath), `${path.basename(dbPath)}.pre-intel-v4-${stamp}.bak`);
  db.exec(`VACUUM INTO '${destination.replace(/'/g, "''")}'`);
  fs.chmodSync(destination, 0o600);
  return destination;
}

export function runIntelRuntimeMigrations(db: Sqlite, dbPath: string) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS intel_schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Map((db.prepare('SELECT * FROM intel_schema_migrations ORDER BY version').all() as any[]).map((row) => [Number(row.version), row]));
  for (const migration of MIGRATIONS) {
    const expected = checksum(migration);
    const existing = applied.get(migration.version);
    if (existing && existing.checksum !== expected) throw new Error(`Intel migration checksum mismatch at v${migration.version} (${migration.name}).`);
  }
  const pending = MIGRATIONS.filter((migration) => !applied.has(migration.version));
  if (!pending.length) return { applied: [], backupPath: null };
  // Upgrading an existing store (not creating a new one): say so before the work starts, so the desktop launcher waits
  // for a one-time upgrade instead of reporting a start-up failure (nov24y, 25 Nov 2026: one covering index took 48 s on
  // the operator's 7.9 GB store against the launcher's 30 s wait). A structured diagnostic line: counts only.
  if (applied.size) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'backend-migrating', pending: pending.length }));
  const additiveOnly=pending.every(migration=>migration.backupPolicy==='additive-schema-only');
  // A CREATE-only migration never reads or rewrites existing evidence. A full
  // index integrity scan here blocks native startup on large operator stores.
  // Keep that scan for data-changing migrations and verified recovery; SQLite
  // still validates the schema and commits/rolls back the new DDL atomically.
  if(!additiveOnly){
    const integrity = String((db.pragma('integrity_check', { simple: true }) as string) || '');
    if (integrity.toLowerCase() !== 'ok') throw new Error(`Intel database integrity check failed before migration: ${integrity}`);
  }
  // SQLite transaction rollback protects an additive CREATE-only migration.
  // Do not VACUUM/copy a potentially multi-GB evidence store just to create an
  // empty version table. Desktop delivery still takes a verified cold profile
  // snapshot. Data-changing/legacy migrations retain the full backup boundary.
  const backupPath = additiveOnly ? null : safeBackup(db, dbPath);
  const appliedNow: number[] = [];
  for (const migration of pending) {
    db.transaction(() => {
      migration.apply(db);
      db.prepare('INSERT INTO intel_schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)')
        .run(migration.version, migration.name, checksum(migration), new Date().toISOString());
    })();
    appliedNow.push(migration.version);
  }
  if (backupPath) {
    try {
      const copy = new Database(backupPath, {readonly:true,fileMustExist:true});
      try {
        if (copy.pragma('quick_check',{simple:true})==='ok')
          rotateMigrationBackups(dbPath,backupPath,readStorageSettings(db).backupGB*1e9);
      } finally { copy.close(); }
    } catch { console.warn('Migration backup rotation could not complete. Check recovery storage.'); }
  }
  return { applied: appliedNow, backupPath };
}

export const INTEL_RUNTIME_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;
