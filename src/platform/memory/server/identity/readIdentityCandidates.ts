import type Database from 'better-sqlite3';
import type {WorldMemoryIdentityCandidate,WorldMemoryIdentityCandidatePage} from '../../../../types/worldMemory';
import {decodeWorldMemoryIdentityCandidateCursor,encodeWorldMemoryIdentityCandidateCursor} from '../../../../features/unified-memory/runtime/worldMemoryIdentityCandidateCursor';

export type IdentityCandidatePageInput={status?:string;limit?:number;cursor?:string};
export interface IdentityCandidateReader{
  db:{prepare(sql:string):Pick<Database.Statement,'all'|'get'>};
  candidateFromRow(row:any):WorldMemoryIdentityCandidate|null;
}
/** Only read queries live here. The store retains identity mapping, merge and
 * review transactions; cursor/count behavior is unchanged by this extraction. */
export function readWorldMemoryIdentityCandidates(reader:IdentityCandidateReader,input:IdentityCandidatePageInput={}):WorldMemoryIdentityCandidatePage{
    const limit = Math.max(1, Math.min(250, Math.floor(Number(input.limit || 100))));
    const status = String(input.status || 'review').trim() || 'review';
    if (!['review', 'rejected', 'merged'].includes(status)) {
      throw Object.assign(new Error('Unsupported identity candidate status.'), { statusCode: 400 });
    }
    const rawCursor = String(input.cursor || '').trim();
    const cursor = rawCursor ? decodeWorldMemoryIdentityCandidateCursor(rawCursor) : null;
    if (rawCursor && !cursor) throw Object.assign(new Error('Invalid identity candidate cursor.'), { statusCode: 400 });
    const cursorClause = cursor
      ? `AND (
          candidate.candidate_score < ?
          OR (candidate.candidate_score = ? AND candidate.updated_at < ?)
          OR (candidate.candidate_score = ? AND candidate.updated_at = ? AND candidate.id < ?)
        )`
      : '';
    const cursorParams = cursor
      ? [cursor.candidateScore, cursor.candidateScore, cursor.updatedAt, cursor.candidateScore, cursor.updatedAt, cursor.id]
      : [];
    const rows = reader.db.prepare(`
      SELECT
        candidate.*,
        left_mention.local_ref AS left_local_ref,
        left_mention.surface AS left_label,
        left_mention.proposed_type AS left_type,
        left_observation.source_id AS left_source_id,
        right_mention.local_ref AS right_local_ref,
        right_mention.surface AS right_label,
        right_mention.proposed_type AS right_type,
        right_observation.source_id AS right_source_id
      FROM intel_world_memory_identity_candidates candidate
      JOIN intel_world_memory_mentions left_mention ON left_mention.id = candidate.left_mention_id
      JOIN intel_world_memory_mentions right_mention ON right_mention.id = candidate.right_mention_id
      JOIN intel_world_memory_observations left_observation ON left_observation.id = left_mention.observation_id
      JOIN intel_world_memory_observations right_observation ON right_observation.id = right_mention.observation_id
      WHERE candidate.status = ? ${cursorClause}
      ORDER BY candidate.candidate_score DESC, candidate.updated_at DESC, candidate.id DESC
      LIMIT ?
    `).all(status, ...cursorParams, limit + 1) as any[];
    const total = Number((reader.db.prepare('SELECT COUNT(*) AS value FROM intel_world_memory_identity_candidates WHERE status = ?').get(status) as any)?.value || 0);
    const hasNext = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const candidates = pageRows.flatMap((row) => {
      const candidate = reader.candidateFromRow(row);
      return candidate ? [candidate] : [];
    });
    // An excluded or redirected pair still occupies a raw cursor position.
    // Otherwise a page entirely made of retired pairs strands all later ones.
    const last = pageRows[pageRows.length - 1];
    return {
      candidates,
      total,
      hasNext,
      nextCursor: hasNext && last
        ? encodeWorldMemoryIdentityCandidateCursor({ candidateScore: Number(last.candidate_score), updatedAt: String(last.updated_at), id: last.id })
        : null,
    };
}
