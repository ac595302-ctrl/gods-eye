"""Re-import the operator's saved non-news Unified Memory work into a (new) workspace.sqlite (27 Nov 2026).

Usage: python3 -I import_work_export.py EXPORT.jsonl.xz TARGET_DB [--dry-run]
Run only while the app is closed. TARGET_DB must be a database the app has already created (same schema).

Rules (the standards' "upsert or reference an existing canonical record instead of copying it"):
- Canonical rows are inserted with INSERT OR IGNORE by primary key, in dependency order, in one transaction.
- An exported object whose canonical_key already exists in the target becomes a reference to that existing object:
  every object-reference column in the imported rows is rewritten to the existing id (recorded in the receipt).
- Relations are imported only when both ends exist after the import (news articles were not exported).
- Derived or scheduling tables are not imported (vectors, layout, collector schedule, projections, migrations); the
  app rebuilds them. Chunk vector pointers are cleared so the chunks are re-embedded.
- Settings: collector settings and embedding settings are restored over the new defaults; watches are added.
Writes a JSON receipt next to the export. --dry-run rolls the transaction back and reports the same counts.
"""
import base64, json, lzma, sqlite3, sys, time

export, target = sys.argv[1], sys.argv[2]
dry = "--dry-run" in sys.argv
SKIP = {"memory_embedding_item_objects", "memory_embedding_items", "memory_embedding_source_states", "memory_graph_layout",
        "intel_schema_migrations", "intel_world_memory_migrations", "news_collector_sources", "news_collector_sitemaps",
        "news_collector_days", "intel_news_actor_projections", "memory_embedding_spaces"}
REPLACE = {"news_collector_settings", "memory_embedding_settings"}
ORDER = ["intel_world_memory_objects", "intel_world_memory_sources", "intel_world_memory_object_sources",
         "intel_world_memory_payloads", "intel_world_memory_chunks", "intel_world_memory_nodes", "intel_world_memory_edges",
         "intel_world_memory_ingress_receipts", "intel_world_memory_source_lifecycle", "intel_world_memory_relations",
         "intel_world_memory_relation_sources", "intel_world_memory_relation_candidates",
         "intel_world_memory_confidence_contributions", "intel_world_memory_object_merges",
         "intel_world_memory_object_redirects", "intel_world_memory_merge_corrections",
         "intel_world_memory_identity_anchors", "intel_world_memory_identity_exclusions",
         "intel_world_memory_identity_admissions", "intel_reader_article_analysis"]
REF = {"object_id", "subject_object_id", "target_object_id", "source_object_id", "from_object_id", "to_object_id",
       "canonical_object_id", "record_id", "parent_object_id", "evidence_object_id"}


def dec(value):
    return base64.b64decode(value["b64"]) if isinstance(value, dict) and set(value) == {"b64"} else value


rows_by_table, manifest = {}, None
with lzma.open(export, "rt") as f:
    for line in f:
        d = json.loads(line)
        if "manifest" in d:
            manifest = d["manifest"]
        elif "table" in d:
            rows_by_table.setdefault(d["table"], []).append({k: dec(v) for k, v in d["row"].items()})
assert manifest and manifest.get("kind") == "gods-eye-memory-work-export-v1", "not a work export"

db = sqlite3.connect(target, isolation_level=None)
db.execute("PRAGMA foreign_keys=ON")
db.execute("PRAGMA busy_timeout=5000")
existing_tables = {r[0] for r in db.execute("select name from sqlite_master where type='table'")}
# Only the tables this import writes (virtual vector tables need an extension this connection does not load).
cols_of = {t: [(r[1], r[3]) for r in db.execute(f'pragma table_info("{t}")')] for t in rows_by_table if t in existing_tables and t not in SKIP}
receipt = {"export": export, "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "dryRun": dry,
           "inserted": {}, "alreadyPresent": {}, "skippedTables": {}, "rejected": {}, "referencedExisting": 0,
           "relationsWithoutBothEnds": 0, "missingTables": []}
remap = {}
db.execute("BEGIN IMMEDIATE")
try:
    # 1. Objects: same canonical key already present -> reference the existing object.
    for row in rows_by_table.get("intel_world_memory_objects", []):
        hit = db.execute("select id from intel_world_memory_objects where canonical_key=?", (row["canonical_key"],)).fetchone()
        if hit and hit[0] != row["id"]:
            remap[row["id"]] = hit[0]
    receipt["referencedExisting"] = len(remap)

    def write(table, row, mode):
        names = [c for c, _ in cols_of[table] if c in row]
        sql = f'INSERT OR {mode} INTO "{table}"({",".join(chr(34)+n+chr(34) for n in names)}) VALUES({",".join("?"*len(names))})'
        return db.execute(sql, [row[n] for n in names]).rowcount

    tables = ORDER + sorted(t for t in rows_by_table if t not in ORDER and t not in SKIP)
    for table in tables:
        rows = rows_by_table.get(table, [])
        if not rows:
            continue
        if table not in existing_tables:
            receipt["missingTables"].append(table); continue
        if table in SKIP:
            receipt["skippedTables"][table] = len(rows); continue
        notnull = {c for c, nn in cols_of[table] if nn}
        inserted = present = rejected = 0
        for row in rows:
            if table == "intel_world_memory_objects" and row["id"] in remap:
                present += 1; continue
            row = {k: (remap.get(v, v) if k in REF and isinstance(v, str) else v) for k, v in row.items()}
            if table == "intel_world_memory_chunks" and "vector_rowid" not in notnull:
                row["vector_rowid"] = None
            if table == "intel_world_memory_relations":
                ends = [row.get("source_object_id"), row.get("target_object_id")]
                if any(db.execute("select 1 from intel_world_memory_objects where id=?", (e,)).fetchone() is None for e in ends):
                    receipt["relationsWithoutBothEnds"] += 1; continue
            try:
                n = write(table, row, "REPLACE" if table in REPLACE else "IGNORE")
                inserted += n; present += 1 - n
            except sqlite3.IntegrityError:
                rejected += 1
        receipt["inserted"][table] = inserted
        if present: receipt["alreadyPresent"][table] = present
        if rejected: receipt["rejected"][table] = rejected
    fk = db.execute("PRAGMA foreign_key_check").fetchall()
    assert not fk, f"foreign key problems: {fk[:5]}"
    ok = db.execute("PRAGMA quick_check").fetchone()[0]
    assert ok == "ok", ok
    db.execute("ROLLBACK" if dry else "COMMIT")
except Exception:
    db.execute("ROLLBACK")
    raise
finally:
    receipt["remap"] = remap
    receipt["endedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
summary = {k: receipt[k] for k in ("dryRun", "referencedExisting", "relationsWithoutBothEnds", "missingTables")}
summary["inserted"] = sum(receipt["inserted"].values()); summary["rejected"] = sum(receipt["rejected"].values())
summary["objects"] = receipt["inserted"].get("intel_world_memory_objects", 0)
print(json.dumps(summary))
if not dry:
    with open(export.replace(".jsonl.xz", "") + f".import-{int(time.time())}.json", "w") as f:
        json.dump(receipt, f, indent=1)
print(json.dumps({"inserted": receipt["inserted"], "rejected": receipt["rejected"], "skippedTables": receipt["skippedTables"]}))
