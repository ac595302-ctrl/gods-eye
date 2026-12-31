import type Database from 'better-sqlite3';

/** One tracked status for each identity decision between two records (owner, 23 Nov 2026: "merges tracked as one
 * status from start to finish: suggested, merged, undone, merged again"). The steps already exist, spread over five
 * owners: the candidate that suggested the pair (identity candidates), each merge (object merges), its undo (merge
 * corrections, reversed_at), reviewed splits (the merge report), and keep-separate decisions (identity exclusions).
 * This reader joins them per pair, in time order, and names the current state. It writes nothing.
 * An undo also records keep-separate (reverseWorldMemoryMerge), so an exclusion written with an undo is part of that
 * step, not a separate decision. */
export type MergeStage = 'suggested' | 'merged' | 'merged-again' | 'undone' | 'split' | 'kept-separate';
export interface MergeStep { stage: MergeStage; at: string; actor?: string; reason?: string; mergeId?: string; score?: number;
  /** False when the time was not recorded (a record pair suggested by Possible duplicates before it was merged). */
  timeKnown?: boolean }
export interface MergeLifecycle {
  /** Stable for the pair, whichever side is read. */
  key: string;
  other: { id: string; label: string; live: boolean };
  state: MergeStage;
  /** "Merged into Apple Inc.", "Undone; kept separate", ... */
  summary: string;
  steps: MergeStep[];
  /** The latest merge, for Undo or Merge again in Identity correction history. */
  latestMergeId?: string;
}
const pairKey = (a: string, b: string) => [a, b].sort().join('|');
const hasTable = (db: Database.Database, name: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const parse = (value: unknown) => { try { return JSON.parse(String(value || '{}')) as Record<string, any>; } catch { return {}; } };
/** An exclusion written within this many ms of an undo belongs to that undo. */
const SAME_STEP_MS = 5_000;

/** An open suggestion from Possible duplicates (record pairs are computed when that list is read, not stored). */
export interface OpenSuggestion { otherId: string; at: string; score: number }
export function readMergeLifecycles(db: Database.Database, objectId: string, limit = 20, open: OpenSuggestion[] = []): MergeLifecycle[] {
  if (!hasTable(db, 'intel_world_memory_object_merges')) return [];
  const pairs = new Map<string, { other: string; steps: MergeStep[]; latestMergeId?: string }>();
  const pairFor = (other: string) => { const key = pairKey(objectId, other); let pair = pairs.get(key); if (!pair) { pair = { other, steps: [] }; pairs.set(key, pair); } return pair; };
  const corrections = hasTable(db, 'intel_world_memory_merge_corrections');
  const merges = db.prepare(`SELECT m.id,m.primary_object_id p,m.secondary_object_id s,m.actor,m.reason,m.report_json report,m.created_at at${corrections ? ',c.reversed_at reversed,c.actor ractor,c.reason rreason' : ''}
    FROM intel_world_memory_object_merges m${corrections ? ' LEFT JOIN intel_world_memory_merge_corrections c ON c.merge_id=m.id' : ''}
    WHERE m.primary_object_id=@id OR m.secondary_object_id=@id ORDER BY m.created_at,m.id LIMIT 200`).all({ id: objectId }) as Array<{ id: string; p: string; s: string; actor: string; reason: string; report: string; at: string; reversed?: string | null; ractor?: string; rreason?: string }>;
  const candidateAt = hasTable(db, 'intel_world_memory_identity_candidates') ? db.prepare('SELECT created_at at,candidate_score score FROM intel_world_memory_identity_candidates WHERE id=?') : null;
  for (const row of merges) {
    const other = row.p === objectId ? row.s : row.p, pair = pairFor(other), report = parse(row.report);
    // The suggestion that led to the merge, when the merge came from a candidate.
    const candidate = report.candidateId && candidateAt ? candidateAt.get(String(report.candidateId)) as { at: string; score: number } | undefined : undefined;
    if (candidate && !pair.steps.some((step) => step.stage === 'suggested')) pair.steps.push({ stage: 'suggested', at: candidate.at, score: Number(candidate.score) || undefined });
    // A record pair merged from Possible duplicates was suggested first; that list is computed, so its time is not kept.
    else if (row.reason === 'identity_review_queue' && !pair.steps.some((step) => step.stage === 'suggested')) pair.steps.push({ stage: 'suggested', at: row.at, timeKnown: false });
    const again = pair.steps.some((step) => step.stage === 'merged' || step.stage === 'merged-again');
    pair.steps.push({ stage: again ? 'merged-again' : 'merged', at: row.at, actor: row.actor, reason: row.reason || undefined, mergeId: row.id });
    pair.latestMergeId = row.id;
    if (row.reversed) pair.steps.push({ stage: report.splitDecision ? 'split' : 'undone', at: row.reversed, actor: row.ractor || undefined, reason: row.rreason || undefined, mergeId: row.id });
  }
  if (hasTable(db, 'intel_world_memory_identity_exclusions')) {
    const exclusions = db.prepare('SELECT left_id l,right_id r,actor,reason,created_at at FROM intel_world_memory_identity_exclusions WHERE left_id=@id OR right_id=@id ORDER BY created_at LIMIT 200').all({ id: objectId }) as Array<{ l: string; r: string; actor: string; reason: string; at: string }>;
    for (const row of exclusions) {
      const pair = pairFor(row.l === objectId ? row.r : row.l);
      const withUndo = pair.steps.some((step) => (step.stage === 'undone' || step.stage === 'split') && Math.abs(Date.parse(step.at) - Date.parse(row.at)) <= SAME_STEP_MS);
      if (!withUndo) pair.steps.push({ stage: 'kept-separate', at: row.at, actor: row.actor, reason: row.reason || undefined });
    }
  }
  // Pairs suggested now and not yet decided (only from the last Possible duplicates read; never computed here).
  for (const suggestion of open) { const pair = pairFor(suggestion.otherId); if (!pair.steps.length) pair.steps.push({ stage: 'suggested', at: suggestion.at, score: suggestion.score }); }
  if (!pairs.size) return [];
  const labels = db.prepare(`SELECT id,display_label label,deleted_at,deleted_reason FROM intel_world_memory_objects WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify([...pairs.values()].map((pair) => pair.other))) as Array<{ id: string; label: string; deleted_at: string | null; deleted_reason: string | null }>;
  const byId = new Map(labels.map((row) => [row.id, row]));
  return [...pairs.entries()].map(([key, pair]) => {
    const steps = pair.steps.sort((a, b) => a.at.localeCompare(b.at) || order(a.stage) - order(b.stage));
    const last = steps[steps.length - 1], other = byId.get(pair.other), label = other?.label || 'a record no longer in Memory';
    const mergedIntoThis = other?.deleted_reason?.startsWith('merged_into:') && other.deleted_reason.slice('merged_into:'.length) === objectId;
    const summary = last.stage === 'merged' || last.stage === 'merged-again'
      ? (mergedIntoThis ? `${label} was merged into this record` : `This record was merged into ${label}`) + (last.stage === 'merged-again' ? ' again, after an undo' : '')
      : last.stage === 'undone' ? `Merge with ${label} undone; kept separate`
      : last.stage === 'split' ? `Merge with ${label} split after review`
      : last.stage === 'kept-separate' ? `Kept separate from ${label}`
      : `Suggested as the same as ${label}`;
    return { key, other: { id: pair.other, label, live: Boolean(other && !other.deleted_at) }, state: last.stage, summary, steps, ...(pair.latestMergeId ? { latestMergeId: pair.latestMergeId } : {}) };
  }).sort((a, b) => b.steps[b.steps.length - 1].at.localeCompare(a.steps[a.steps.length - 1].at)).slice(0, Math.max(1, Math.min(50, limit)));
}
const order = (stage: MergeStage) => ['suggested', 'merged', 'undone', 'split', 'kept-separate', 'merged-again'].indexOf(stage);
