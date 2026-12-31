"""Export the operator's non-news Unified Memory work and settings from a CLONE of workspace.sqlite (26 Nov 2026).

Usage: python3 -I export_work.py CLONE_DB OUT_FILE(.jsonl.xz) [--immutable]
Writes one JSON line per row: {"table": ..., "row": {...}}; first line is a manifest, last line the counts.
Kept: every table that holds settings or review decisions (whole table), every live non-news object and, from every
table with an object-reference column, the rows that point at a kept object. Bytes are base64. Never opens the live file.
"""
import base64, hashlib, json, lzma, sqlite3, sys, time

clone, out = sys.argv[1], sys.argv[2]
uri = f"file:{clone}?immutable=1" if "--immutable" in sys.argv else f"file:{clone}"
db = sqlite3.connect(uri, uri=True)
db.row_factory = sqlite3.Row

WHOLE = [
    "news_collector_settings", "news_collector_sources", "news_collector_watch", "news_collector_sitemaps",
    "news_collector_days", "memory_embedding_settings", "memory_embedding_spaces", "intel_memory_adapter_settings",
    "intel_prompt_module_versions", "intel_world_memory_identity_anchors", "intel_world_memory_identity_exclusions",
    "intel_world_memory_merge_corrections", "intel_world_memory_type_overrides", "intel_news_actor_review_decisions",
    "intel_world_memory_record_actions", "intel_world_memory_follows", "intel_reader_article_analysis", "intel_reader_analysis_versions",
    "intel_world_memory_analyses", "intel_world_memory_analysis_claims", "intel_world_memory_analysis_references",
    "intel_world_memory_datasets", "analytics_derived_artifacts", "investigation_evidence_watches",
    "intel_world_memory_object_redirects", "intel_world_memory_object_merges", "intel_schema_migrations",
    "intel_world_memory_migrations",
]
REF_COLUMNS = {"object_id", "subject_object_id", "target_object_id", "source_object_id", "from_object_id",
               "to_object_id", "canonical_object_id", "record_id", "parent_object_id", "evidence_object_id"}
SKIP = {"intel_world_memory_objects", "intel_world_memory_objects_fts", "intel_world_memory_objects_fts_data",
        "intel_world_memory_objects_fts_idx", "intel_world_memory_objects_fts_docsize", "intel_world_memory_objects_fts_config"}


def enc(value):
    return {"b64": base64.b64encode(value).decode()} if isinstance(value, (bytes, bytearray, memoryview)) else value


tables = [r[0] for r in db.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%' "
                                   "and name not like '%vec_%' and name not like 'memory_embedding_vec%'")]
kept_ids = [r[0] for r in db.execute("select id from intel_world_memory_objects where deleted_at is null "
                                     "and coalesce(subtype,'') <> 'news_article'")]
db.execute("create temp table kept(id text primary key)")
db.executemany("insert into kept values (?)", ((i,) for i in kept_ids))
# Evidence is keyed by source: follow kept records to their sources, then sources to observations and assertions.
db.execute("create temp table kept_sources(id text primary key)")
db.execute("insert or ignore into kept_sources select source_id from intel_world_memory_object_sources where object_id in (select id from kept)")
db.execute("create temp table kept_obs(id text primary key)")
db.execute("insert or ignore into kept_obs select id from intel_world_memory_observations where source_id in (select id from kept_sources)")
db.execute("create temp table kept_assertions(id text primary key)")
db.execute("insert or ignore into kept_assertions select id from intel_world_memory_assertions where observation_id in (select id from kept_obs)")
counts, started = {}, time.time()
digest = hashlib.sha256()
with lzma.open(out, "wt", preset=6) as f:
    def emit(table, rows):
        n = 0
        for row in rows:
            line = json.dumps({"table": table, "row": {k: enc(row[k]) for k in row.keys()}}, ensure_ascii=False)
            f.write(line + "\n"); digest.update(line.encode()); n += 1
        if n: counts[table] = counts.get(table, 0) + n
    schema = {r[0]: r[1] for r in db.execute("select name, sql from sqlite_master where sql is not null")}
    f.write(json.dumps({"manifest": {"kind": "gods-eye-memory-work-export-v1", "source": "workspace.sqlite clone",
                                     "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                                     "keptObjects": len(kept_ids), "keptSources": db.execute("select count(*) from kept_sources").fetchone()[0], "wholeTables": WHOLE, "schema": schema}}) + "\n")
    emit("intel_world_memory_objects", db.execute("select o.* from intel_world_memory_objects o join kept k on k.id=o.id"))
    for t in WHOLE:
        if t in tables:
            emit(t, db.execute(f'select * from "{t}"'))
    for t in tables:
        if t in WHOLE or t in SKIP:
            continue
        cols = [r[1] for r in db.execute(f'pragma table_info("{t}")')]
        refs = [c for c in cols if c in REF_COLUMNS]
        clauses = [f'"{c}" in (select id from kept)' for c in refs]
        if "source_id" in cols: clauses.append('"source_id" in (select id from kept_sources)')
        if t == "intel_world_memory_sources": clauses.append('"id" in (select id from kept_sources)')
        if "observation_id" in cols: clauses.append('"observation_id" in (select id from kept_obs)')
        if "assertion_id" in cols: clauses.append('"assertion_id" in (select id from kept_assertions)')
        if not clauses:
            continue
        where = " or ".join(clauses)
        emit(t, db.execute(f'select * from "{t}" where {where}'))
    f.write(json.dumps({"counts": counts, "sha256OfRows": digest.hexdigest(), "seconds": round(time.time() - started, 1)}) + "\n")
print(json.dumps({"keptObjects": len(kept_ids), "tables": len(counts), "rows": sum(counts.values()),
                  "seconds": round(time.time() - started, 1)}))
print("\n".join(f"{v:>8} {k}" for k, v in sorted(counts.items(), key=lambda kv: -kv[1])[:40]))
