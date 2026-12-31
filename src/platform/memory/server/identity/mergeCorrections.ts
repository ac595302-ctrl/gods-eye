import type Database from "better-sqlite3";
import { coldJson } from "../storage/coldJson";
type Row = Record<string, any>;
export type MergeSnapshot = {
  objects: Row[];
  sources: Row[];
  relations: Row[];
  relationSources: Row[];
  contributions: Row[];
  redirects: Row[];
  anchors: Row[];
};
const marks = (values: string[]) => values.map(() => "?").join(",");
/** A journal is JSON: a packed column is written into it as its text, and reads the same whether or not it was packed. */
const journalRow = (db: Database.Database, row: Row): Row => ({
  ...row,
  confidence_scorecard_json: coldJson(db).text(row.confidence_scorecard_json),
});
/** Lineage links (a prediction or pack made from one of these records) that came after a merge state nothing about identity:
 * they do not stop its reversal, and they stay. */
export function withoutLaterLineage(current: MergeSnapshot, after: MergeSnapshot): MergeSnapshot {
  const known = new Set(after.relations.map((row) => String(row.id)));
  const later = new Set(current.relations.filter((row) => !known.has(String(row.id)) && row.relation_type === "derived_from" && String(row.metadata_json || "").includes('"basis":"record_parent"')).map((row) => String(row.id)));
  if (!later.size) return current;
  return {
    ...current,
    relations: current.relations.filter((row) => !later.has(String(row.id))),
    relationSources: current.relationSources.filter((row) => !later.has(String(row.relation_id))),
    contributions: current.contributions.filter((row) => !(row.target_type === "relation" && later.has(String(row.target_id)))),
  };
}
/** Bounded before/after contribution journal. Corrections refuse later edits;
 * they never replace a newer snapshot or silently discard new evidence. */
export function captureMergeSnapshot(
  db: Database.Database,
  ids: string[],
): MergeSnapshot {
  const pairs = [...ids, ...ids];
  const relations = db
    .prepare(
      `SELECT * FROM intel_world_memory_relations WHERE source_object_id IN (${marks(ids)}) OR target_object_id IN (${marks(ids)}) ORDER BY id LIMIT 1001`,
    )
    .all(...pairs)
    .map((row) => journalRow(db, row as Row));
  if (relations.length > 1000)
    throw Object.assign(
      new Error(
        "This merge exceeds the bounded correction journal. Review in smaller batches.",
      ),
      { statusCode: 409 },
    );
  const relationIds = relations.map((row) => row.id as string);
  const snapshot: MergeSnapshot = {
    objects: db
      .prepare(
        `SELECT * FROM intel_world_memory_objects WHERE id IN (${marks(ids)}) ORDER BY id`,
      )
      .all(...ids)
      .map((row) => journalRow(db, row as Row)),
    sources: db
      .prepare(
        `SELECT * FROM intel_world_memory_object_sources WHERE object_id IN (${marks(ids)}) ORDER BY object_id,source_id,role`,
      )
      .all(...ids) as Row[],
    relations,
    relationSources: relationIds.length
      ? (db
          .prepare(
            `SELECT * FROM intel_world_memory_relation_sources WHERE relation_id IN (${marks(relationIds)}) ORDER BY relation_id,source_id`,
          )
          .all(...relationIds) as Row[])
      : [],
    contributions: db
      .prepare(
        `SELECT * FROM intel_world_memory_confidence_contributions WHERE (target_type='object' AND target_id IN (${marks(ids)})) ${relationIds.length ? `OR (target_type='relation' AND target_id IN (${marks(relationIds)}))` : ""} ORDER BY id`,
      )
      .all(...ids, ...relationIds) as Row[],
    redirects: db
      .prepare(
        `SELECT * FROM intel_world_memory_object_redirects WHERE source_object_id IN (${marks(ids)}) OR target_object_id IN (${marks(ids)}) ORDER BY source_object_id`,
      )
      .all(...pairs) as Row[],
    anchors: db
      .prepare(
        `SELECT * FROM intel_world_memory_identity_anchors WHERE object_id IN (${marks(ids)}) ORDER BY object_id,scheme,value`,
      )
      .all(...ids) as Row[],
  };
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 4 * 1024 * 1024)
    throw Object.assign(
      new Error(
        "Merge correction journal exceeds 4 MiB; no changes were applied.",
      ),
      { statusCode: 409 },
    );
  return snapshot;
}
function insertRows(db: Database.Database, table: string, rows: Row[]) {
  for (const row of rows) {
    const columns = Object.keys(row);
    db.prepare(
      `INSERT INTO ${table}(${columns.join(",")}) VALUES(${columns.map(() => "?").join(",")})`,
    ).run(...columns.map((column) => row[column]));
  }
}
export function restoreMergeSnapshot(
  db: Database.Database,
  before: MergeSnapshot,
  after: MergeSnapshot,
) {
  const ids = before.objects.map((row) => String(row.id));
  const relationIds = [
    ...new Set(
      [...before.relations, ...after.relations].map((row) => String(row.id)),
    ),
  ];
  if (relationIds.length) {
    db.prepare(
      `DELETE FROM intel_world_memory_confidence_contributions WHERE target_type='relation' AND target_id IN (${marks(relationIds)})`,
    ).run(...relationIds);
    db.prepare(
      `DELETE FROM intel_world_memory_relation_sources WHERE relation_id IN (${marks(relationIds)})`,
    ).run(...relationIds);
    db.prepare(
      `DELETE FROM intel_world_memory_relations WHERE id IN (${marks(relationIds)})`,
    ).run(...relationIds);
  }
  db.prepare(
    `DELETE FROM intel_world_memory_confidence_contributions WHERE target_type='object' AND target_id IN (${marks(ids)})`,
  ).run(...ids);
  db.prepare(
    `DELETE FROM intel_world_memory_object_sources WHERE object_id IN (${marks(ids)})`,
  ).run(...ids);
  db.prepare(
    `DELETE FROM intel_world_memory_object_redirects WHERE source_object_id IN (${marks(ids)}) OR target_object_id IN (${marks(ids)})`,
  ).run(...ids, ...ids);
  db.prepare(
    `DELETE FROM intel_world_memory_identity_anchors WHERE object_id IN (${marks(ids)})`,
  ).run(...ids);
  for (const row of before.objects) {
    const columns = Object.keys(row).filter((column) => column !== "id");
    db.prepare(
      `UPDATE intel_world_memory_objects SET ${columns.map((column) => `${column}=?`).join(",")} WHERE id=?`,
    ).run(...columns.map((column) => row[column]), row.id);
  }
  insertRows(db, "intel_world_memory_object_sources", before.sources);
  insertRows(db, "intel_world_memory_relations", before.relations);
  insertRows(db, "intel_world_memory_relation_sources", before.relationSources);
  insertRows(
    db,
    "intel_world_memory_confidence_contributions",
    before.contributions,
  );
  insertRows(db, "intel_world_memory_object_redirects", before.redirects);
  insertRows(db, "intel_world_memory_identity_anchors", before.anchors);
}
