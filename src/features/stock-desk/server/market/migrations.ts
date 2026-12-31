import crypto from 'node:crypto';
import type Database from 'better-sqlite3';

type Migration = {
  version: number;
  name: string;
  checksumSeed: string;
  apply: (db: Database.Database) => void;
};

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'canonical_alco_market_fabric',
    checksumSeed: 'canonical-instruments-observations-state-packets-health-outbox-neural-context-v1',
    apply(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS alco_market_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS alco_instruments (
          id TEXT PRIMARY KEY,
          canonical_key TEXT NOT NULL UNIQUE,
          symbol TEXT NOT NULL,
          normalized_symbol TEXT NOT NULL,
          exchange TEXT NOT NULL DEFAULT '',
          mic TEXT NOT NULL,
          asset_class TEXT NOT NULL,
          currency TEXT NOT NULL,
          name TEXT,
          sector TEXT,
          industry TEXT,
          country TEXT,
          identifiers_json TEXT NOT NULL DEFAULT '{}',
          listing_status TEXT NOT NULL DEFAULT 'unknown',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_alco_instruments_symbol ON alco_instruments(normalized_symbol, mic, asset_class);
        CREATE INDEX IF NOT EXISTS idx_alco_instruments_profile ON alco_instruments(sector, industry, exchange, asset_class);

        CREATE TABLE IF NOT EXISTS alco_instrument_aliases (
          id TEXT PRIMARY KEY,
          instrument_id TEXT NOT NULL REFERENCES alco_instruments(id) ON DELETE CASCADE,
          alias TEXT NOT NULL,
          normalized_alias TEXT NOT NULL,
          alias_type TEXT NOT NULL,
          valid_from TEXT,
          valid_to TEXT,
          created_at TEXT NOT NULL,
          UNIQUE(instrument_id, normalized_alias, alias_type, valid_from)
        );
        CREATE INDEX IF NOT EXISTS idx_alco_alias_lookup ON alco_instrument_aliases(normalized_alias, valid_to);

        CREATE TABLE IF NOT EXISTS alco_provider_mappings (
          id TEXT PRIMARY KEY,
          provider TEXT NOT NULL,
          provider_symbol TEXT NOT NULL,
          provider_exchange TEXT NOT NULL DEFAULT '',
          instrument_id TEXT NOT NULL REFERENCES alco_instruments(id) ON DELETE CASCADE,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          valid_from TEXT,
          valid_to TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(provider, provider_symbol, provider_exchange, valid_from)
        );
        CREATE INDEX IF NOT EXISTS idx_alco_provider_mapping_instrument ON alco_provider_mappings(instrument_id, provider, valid_to);

        CREATE TABLE IF NOT EXISTS alco_observations (
          id TEXT PRIMARY KEY,
          instrument_id TEXT NOT NULL REFERENCES alco_instruments(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          observed_at TEXT NOT NULL,
          received_at TEXT NOT NULL,
          provider TEXT NOT NULL,
          source_quality TEXT NOT NULL CHECK(source_quality IN ('observed','estimated','delayed','fallback','entitlement-required')),
          freshness_ms INTEGER,
          model_version TEXT,
          schema_version TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          idempotency_key TEXT NOT NULL UNIQUE,
          provenance_json TEXT NOT NULL DEFAULT '{}',
          entitlement_json TEXT,
          license_json TEXT,
          sensitivity TEXT NOT NULL DEFAULT 'internal' CHECK(sensitivity IN ('public','internal','confidential','restricted')),
          value_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_alco_observations_instrument_kind_time ON alco_observations(instrument_id, kind, observed_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_alco_observations_provider_time ON alco_observations(provider, observed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_alco_observations_quality ON alco_observations(source_quality, observed_at DESC);

        CREATE TABLE IF NOT EXISTS alco_instrument_state (
          instrument_id TEXT NOT NULL REFERENCES alco_instruments(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          observation_id TEXT NOT NULL REFERENCES alco_observations(id) ON DELETE RESTRICT,
          revision INTEGER NOT NULL,
          observed_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY(instrument_id, kind)
        );

        CREATE TABLE IF NOT EXISTS alco_market_packets (
          id TEXT PRIMARY KEY,
          instrument_id TEXT REFERENCES alco_instruments(id) ON DELETE SET NULL,
          kind TEXT NOT NULL,
          revision INTEGER NOT NULL,
          schema_version TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          source_observation_ids_json TEXT NOT NULL DEFAULT '[]',
          source_quality_breakdown_json TEXT NOT NULL DEFAULT '{}',
          provenance_json TEXT NOT NULL DEFAULT '{}',
          payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(instrument_id, kind, content_hash)
        );
        CREATE INDEX IF NOT EXISTS idx_alco_market_packets_instrument_kind ON alco_market_packets(instrument_id, kind, revision DESC);

        CREATE TABLE IF NOT EXISTS alco_source_health (
          id TEXT PRIMARY KEY,
          scope_key TEXT NOT NULL UNIQUE,
          provider TEXT NOT NULL,
          instrument_id TEXT REFERENCES alco_instruments(id) ON DELETE CASCADE,
          kind TEXT,
          status TEXT NOT NULL,
          source_quality TEXT NOT NULL CHECK(source_quality IN ('observed','estimated','delayed','fallback','entitlement-required')),
          last_attempt_at TEXT,
          last_success_at TEXT,
          stale_after_ms INTEGER,
          latency_ms INTEGER,
          consecutive_failures INTEGER NOT NULL DEFAULT 0,
          schema_version TEXT,
          detail_json TEXT NOT NULL DEFAULT '{}',
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_alco_source_health_provider ON alco_source_health(provider, status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_alco_source_health_instrument ON alco_source_health(instrument_id, kind);

        CREATE TABLE IF NOT EXISTS alco_derived_records (
          id TEXT PRIMARY KEY,
          instrument_id TEXT REFERENCES alco_instruments(id) ON DELETE SET NULL,
          kind TEXT NOT NULL,
          source_packet_id TEXT REFERENCES alco_market_packets(id) ON DELETE SET NULL,
          context_packet_id TEXT,
          model TEXT,
          model_version TEXT,
          source_quality_breakdown_json TEXT NOT NULL DEFAULT '{}',
          provenance_json TEXT NOT NULL DEFAULT '{}',
          value_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_alco_derived_records_instrument_kind ON alco_derived_records(instrument_id, kind, created_at DESC);

        CREATE TABLE IF NOT EXISTS alco_memory_outbox (
          id TEXT PRIMARY KEY,
          event_key TEXT NOT NULL UNIQUE,
          instrument_id TEXT REFERENCES alco_instruments(id) ON DELETE SET NULL,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          record_refs_json TEXT NOT NULL DEFAULT '[]',
          payload_json TEXT NOT NULL DEFAULT '{}',
          status TEXT NOT NULL DEFAULT 'pending',
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          published_at TEXT,
          last_error TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_alco_memory_outbox_status ON alco_memory_outbox(status, created_at);

        CREATE TABLE IF NOT EXISTS neural_context_packets (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          view TEXT NOT NULL,
          authorization_id TEXT NOT NULL,
          graph_revision INTEGER NOT NULL,
          market_revision INTEGER NOT NULL,
          digest TEXT NOT NULL,
          packet_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_neural_context_packets_workspace ON neural_context_packets(workspace_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS neural_context_audit (
          id TEXT PRIMARY KEY,
          authorization_id TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          operation TEXT NOT NULL,
          request_digest TEXT NOT NULL,
          packet_id TEXT,
          status TEXT NOT NULL,
          reason TEXT,
          metrics_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_neural_context_audit_workspace ON neural_context_audit(workspace_id, created_at DESC);
      `);
      const now = new Date().toISOString();
      db.prepare(`INSERT OR IGNORE INTO alco_market_meta(key, value, updated_at) VALUES ('market_revision', '0', ?)`).run(now);
    },
  },
  {
    // Additive: reviewed decisions that an unresolved provider instrument is (or is
    // not) a specific listing. Existing instruments and observations are untouched.
    version: 2,
    name: 'reviewed_instrument_listings',
    checksumSeed: 'instrument-listing-reviews-resolve-reject-reverse-v1',
    apply(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS alco_instrument_listing_reviews (
          id TEXT PRIMARY KEY,
          instrument_id TEXT NOT NULL REFERENCES alco_instruments(id),
          listing_instrument_id TEXT NOT NULL REFERENCES alco_instruments(id),
          decision TEXT NOT NULL CHECK(decision IN ('resolve', 'reject')),
          reason TEXT NOT NULL,
          actor TEXT NOT NULL,
          created_at TEXT NOT NULL,
          reversed_at TEXT,
          reversed_reason TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_instrument_listing_reviews_instrument ON alco_instrument_listing_reviews(instrument_id, created_at DESC);
      `);
    },
  },
  {
    // Additive (24 Nov 2026): operator market rules checked on the server (marketRules.ts). A rule's state is its last
    // check; what fired is shown by the attention list, and the operator's decisions stay in Memory's record actions.
    version: 3,
    name: 'market_rules',
    checksumSeed: 'market-rules-quote-filing-news-v1',
    apply(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS alco_market_rules (
          id TEXT PRIMARY KEY,
          version INTEGER NOT NULL DEFAULT 1,
          kind TEXT NOT NULL CHECK(kind IN ('quote', 'filing', 'news')),
          symbol TEXT NOT NULL,
          params_json TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          origin TEXT NOT NULL DEFAULT 'operator',
          created_at TEXT NOT NULL,
          active_since TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          state_json TEXT NOT NULL DEFAULT '{}'
        );
        CREATE INDEX IF NOT EXISTS idx_market_rules_live ON alco_market_rules(deleted_at, symbol);
      `);
    },
  },
  {
    // 24 Nov 2026: screen alerts (marketRules.ts). SQLite cannot widen a CHECK in place, so the rules table is rebuilt
    // with every row and column copied unchanged inside the migration's transaction; nothing else references it.
    version: 4,
    name: 'market_rules_screen_kind',
    checksumSeed: 'market-rules-add-screen-kind-copy-all-rows-v1',
    apply(db) {
      const before = (db.prepare('SELECT count(*) n FROM alco_market_rules').get() as { n: number }).n;
      db.exec(`
        CREATE TABLE alco_market_rules_v4 (
          id TEXT PRIMARY KEY,
          version INTEGER NOT NULL DEFAULT 1,
          kind TEXT NOT NULL CHECK(kind IN ('quote', 'filing', 'news', 'screen')),
          symbol TEXT NOT NULL,
          params_json TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          origin TEXT NOT NULL DEFAULT 'operator',
          created_at TEXT NOT NULL,
          active_since TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          state_json TEXT NOT NULL DEFAULT '{}'
        );
        INSERT INTO alco_market_rules_v4 (id, version, kind, symbol, params_json, enabled, origin, created_at, active_since, updated_at, deleted_at, state_json)
          SELECT id, version, kind, symbol, params_json, enabled, origin, created_at, active_since, updated_at, deleted_at, state_json FROM alco_market_rules;
        DROP TABLE alco_market_rules;
        ALTER TABLE alco_market_rules_v4 RENAME TO alco_market_rules;
        CREATE INDEX IF NOT EXISTS idx_market_rules_live ON alco_market_rules(deleted_at, symbol);
      `);
      const after = (db.prepare('SELECT count(*) n FROM alco_market_rules').get() as { n: number }).n;
      if (after !== before) throw new Error(`Market rules migration copied ${after} of ${before} rules; nothing was changed.`);
    },
  },
  {
    // 20 Dec 2026: chart alerts on daily bars (marketRules.ts). The kind check widens again, so the rules table is rebuilt
    // with every row and column copied unchanged inside the migration's transaction; nothing else references it.
    version: 5,
    name: 'market_rules_technical_kind',
    checksumSeed: 'market-rules-add-technical-kind-copy-all-rows-v1',
    apply(db) {
      const before = (db.prepare('SELECT count(*) n FROM alco_market_rules').get() as { n: number }).n;
      db.exec(`
        CREATE TABLE alco_market_rules_v5 (
          id TEXT PRIMARY KEY,
          version INTEGER NOT NULL DEFAULT 1,
          kind TEXT NOT NULL CHECK(kind IN ('quote', 'filing', 'news', 'screen', 'technical')),
          symbol TEXT NOT NULL,
          params_json TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          origin TEXT NOT NULL DEFAULT 'operator',
          created_at TEXT NOT NULL,
          active_since TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          state_json TEXT NOT NULL DEFAULT '{}'
        );
        INSERT INTO alco_market_rules_v5 (id, version, kind, symbol, params_json, enabled, origin, created_at, active_since, updated_at, deleted_at, state_json)
          SELECT id, version, kind, symbol, params_json, enabled, origin, created_at, active_since, updated_at, deleted_at, state_json FROM alco_market_rules;
        DROP TABLE alco_market_rules;
        ALTER TABLE alco_market_rules_v5 RENAME TO alco_market_rules;
        CREATE INDEX IF NOT EXISTS idx_market_rules_live ON alco_market_rules(deleted_at, symbol);
      `);
      const after = (db.prepare('SELECT count(*) n FROM alco_market_rules').get() as { n: number }).n;
      if (after !== before) throw new Error(`Market rules migration copied ${after} of ${before} rules; nothing was changed.`);
    },
  },
];

function checksum(migration: Migration) {
  return crypto.createHash('sha256').update(`${migration.version}:${migration.name}:${migration.checksumSeed}`).digest('hex');
}

function legacyChecksum(migration: Migration) {
  return crypto.createHash('sha256').update(`${migration.version}:${migration.name}`).digest('hex');
}

/** `throughVersion` is for upgrade tests: it builds a database as an older release left it. */
export function runAlcoMarketMigrations(db: Database.Database, options: { throughVersion?: number } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS alco_market_schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  const integrity = String((db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined)?.integrity_check || '');
  if (integrity.toLowerCase() !== 'ok') throw new Error(`ALCO market database integrity check failed before migration: ${integrity}`);

  const applied = new Map(
    (db.prepare('SELECT version, name, checksum FROM alco_market_schema_migrations ORDER BY version').all() as Array<{ version: number; name: string; checksum: string }>)
      .map((row) => [Number(row.version), row]),
  );
  for (const migration of MIGRATIONS) {
    const existing = applied.get(migration.version);
    if (existing?.checksum === legacyChecksum(migration) && existing.name === migration.name) {
      db.prepare('UPDATE alco_market_schema_migrations SET checksum = ? WHERE version = ?').run(checksum(migration), migration.version);
      existing.checksum = checksum(migration);
    }
    if (existing && (existing.name !== migration.name || existing.checksum !== checksum(migration))) {
      throw new Error(`ALCO market migration checksum mismatch at v${migration.version} (${migration.name}).`);
    }
  }

  const applyMigration = db.transaction((migration: Migration) => {
    migration.apply(db);
    db.prepare('INSERT INTO alco_market_schema_migrations(version, name, checksum, applied_at) VALUES (?, ?, ?, ?)')
      .run(migration.version, migration.name, checksum(migration), new Date().toISOString());
  });
  const appliedNow: number[] = [];
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version) || migration.version > (options.throughVersion ?? Infinity)) continue;
    applyMigration(migration);
    appliedNow.push(migration.version);
  }
  return { latestVersion: MIGRATIONS.at(-1)?.version || 0, appliedNow };
}
