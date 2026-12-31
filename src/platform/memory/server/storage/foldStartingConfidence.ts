import type Database from 'better-sqlite3';
import { dependencyGroupId, isPlainStartingConfidence, STARTING_CONFIDENCE_TYPE, startingGroupKey } from '../confidence/startingConfidence';

/** Moves the starting confidences of older records from the ledger to the records (confidence/startingConfidence.ts): the
 * same number in two columns of a row that exists, instead of a ledger row and a dependency group of its own in seven
 * indexes (325,000 pairs on the operator's store). Only a plain pair moves: everything in it follows from its record,
 * and its group holds nothing else. Whatever does not fit stays in the ledger and is read from there, and so does every
 * record in a merge journal: undoing a merge compares the rows with that journal and puts them back.
 *
 * For a closed store: each pair touches ten places in the file, so small steps in a running app would write
 * gigabytes. `rows` is the size of one transaction. */
export type StartingConfidenceFold = { read: number; folded: number; kept: number };

type Pair = {
  rowid: number; target_type: 'object' | 'relation'; target_id: string; source_id: string | null; dependency_group_id: string;
  direction: number; weight: number; extraction_score: number; identity_resolution_score: number; relationship_support_score: number;
  source_reliability_score: number; evidence_hash: string; metadata_json: string; is_active: number;
  group_key: string; group_type: string; relation_key: string | null; relation_type: string | null; present: number | null; starting: number | null;
};

export function foldStartingConfidence(db: Database.Database, options: { rows?: number; onProgress?: (fold: StartingConfidenceFold) => void } = {}): StartingConfidenceFold {
  const result: StartingConfidenceFold = { read: 0, folded: 0, kept: 0 };
  const columns = db.prepare('PRAGMA table_info(intel_world_memory_objects)').all() as Array<{ name: string }>;
  if (!columns.some(column => column.name === 'starting_confidence')) return result;
  // Which rows share a group, and whether a group may go (its foreign key), is asked once for each pair. The store keeps no
  // index for that (retiredIndexes.ts), and without one each question reads the whole ledger.
  db.exec('CREATE INDEX IF NOT EXISTS fold_dependency_group ON intel_world_memory_confidence_contributions(dependency_group_id)');
  try { return foldPairs(db, options, result); } finally { db.exec('DROP INDEX IF EXISTS fold_dependency_group'); }
}

function foldPairs(db: Database.Database, options: { rows?: number; onProgress?: (fold: StartingConfidenceFold) => void }, result: StartingConfidenceFold): StartingConfidenceFold {
  const page = db.prepare(`SELECT c.rowid, c.target_type, c.target_id, c.source_id, c.dependency_group_id, c.direction, c.weight, c.extraction_score, c.identity_resolution_score,
      c.relationship_support_score, c.source_reliability_score, c.evidence_hash, c.metadata_json, c.is_active, g.group_key, g.group_type,
      r.relation_key, r.relation_type, COALESCE(o.rowid, r.rowid) present, COALESCE(o.starting_confidence, r.starting_confidence) starting
    FROM intel_world_memory_confidence_contributions c NOT INDEXED JOIN intel_world_memory_source_dependency_groups g ON g.id = c.dependency_group_id
    LEFT JOIN intel_world_memory_objects o ON c.target_type = 'object' AND o.id = c.target_id
    LEFT JOIN intel_world_memory_relations r ON c.target_type = 'relation' AND r.id = c.target_id
    WHERE c.rowid > ? AND c.contribution_type = '${STARTING_CONFIDENCE_TYPE}' ORDER BY c.rowid LIMIT ?`);
  const shares = db.prepare('SELECT COUNT(*) n FROM intel_world_memory_confidence_contributions WHERE dependency_group_id = ?').pluck();
  const starts = db.prepare(`SELECT COUNT(*) n FROM intel_world_memory_confidence_contributions WHERE target_type = ? AND target_id = ? AND contribution_type = '${STARTING_CONFIDENCE_TYPE}'`).pluck();
  const onto = {
    object: db.prepare('UPDATE intel_world_memory_objects SET starting_confidence = ?, starting_direction = ? WHERE rowid = ?'),
    relation: db.prepare('UPDATE intel_world_memory_relations SET starting_confidence = ?, starting_direction = ? WHERE rowid = ?'),
  };
  const drop = db.prepare('DELETE FROM intel_world_memory_confidence_contributions WHERE rowid = ?'), dropGroup = db.prepare('DELETE FROM intel_world_memory_source_dependency_groups WHERE id = ?');
  const journalled = recordsInMergeJournals(db);
  const plain = (pair: Pair) => !journalled.has(pair.target_id) && pair.present !== null && pair.starting === null && pair.is_active === 1 && pair.group_type === 'manual'
    && pair.group_key === startingGroupKey(pair.target_type, pair.target_id) && pair.dependency_group_id === dependencyGroupId(pair.group_key)
    && (pair.direction === 1 || pair.direction === -1)
    && isPlainStartingConfidence({
      targetType: pair.target_type, targetId: pair.target_id, contributionType: STARTING_CONFIDENCE_TYPE, sourceId: pair.source_id, weight: pair.weight,
      extractionScore: pair.extraction_score, identityResolutionScore: pair.identity_resolution_score, relationshipSupportScore: pair.relationship_support_score,
      sourceReliabilityScore: pair.source_reliability_score, evidenceHash: pair.evidence_hash, metadata: JSON.parse(pair.metadata_json || '{}'),
    }, { relation_key: pair.relation_key ?? undefined, relation_type: pair.relation_type ?? undefined })
    && shares.get(pair.dependency_group_id) === 1 && starts.get(pair.target_type, pair.target_id) === 1;
  const slice = db.transaction((after: number, rows: number) => {
    const pairs = page.all(after, rows) as Pair[];
    for (const pair of pairs) {
      result.read++;
      if (!plain(pair)) { result.kept++; continue; }
      onto[pair.target_type].run(pair.source_reliability_score, pair.direction, pair.present);
      drop.run(pair.rowid);
      dropGroup.run(pair.dependency_group_id);
      result.folded++;
    }
    return pairs.length ? pairs[pairs.length - 1].rowid : 0;
  });
  for (let after = 0; (after = slice(after, options.rows ?? 20_000)) > 0;) options.onProgress?.({ ...result });
  return result;
}

const journals = new WeakMap<Database.Database, { stamp: string; ids: Set<string> }>();
/** Every record a merge journal holds; read again only when a journal was added or removed. */
export function recordsInMergeJournals(db: Database.Database): ReadonlySet<string> {
  const ids = new Set<string>();
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='intel_world_memory_merge_corrections'").get()) return ids;
  const stamp = db.prepare("SELECT COUNT(*) || ':' || COALESCE(MAX(rowid), 0) FROM intel_world_memory_merge_corrections").pluck().get() as string, known = journals.get(db);
  if (known?.stamp === stamp) return known.ids;
  journals.set(db, { stamp, ids });
  for (const row of db.prepare('SELECT before_json, after_json FROM intel_world_memory_merge_corrections').iterate() as Iterable<{ before_json: string; after_json: string }>)
    for (const text of [row.before_json, row.after_json]) {
      const snapshot = JSON.parse(text || '{}') as { objects?: Array<{ id: string }>; relations?: Array<{ id: string }> };
      for (const record of [...(snapshot.objects || []), ...(snapshot.relations || [])]) ids.add(String(record.id));
    }
  return ids;
}
