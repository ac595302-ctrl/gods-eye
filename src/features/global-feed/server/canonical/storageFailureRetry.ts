import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';

/** Automatic retry of storage-failed deliveries (25 Nov 2026).
 *
 * The operator profile held 15 Global Feed articles that had failed to enter Unified Memory for up to 8 days: 14 stopped
 * on the store itself ("database or disk is full", "unable to open database file") while the Mac was nearly out of disk,
 * and one on a code error. A storage error says nothing about the article, but each one waited for a manual retry.
 *
 * Owner: Global Feed (canonical delivery). Scope: only projections the automatic delivery policy approved
 * (`server-policy:canonical-news-auto-project-v1`), so a retry stays inside the consent that delivered them; operator
 * approvals and every other error still wait in Memory review. Each retry goes through the store's own review path with
 * an exact recovery guard (revision, update time, prior reviewer), so a changed or already-recovered item is left alone.
 * Bounded: a few per run, at least 10 minutes after the last attempt, and at most four attempts in all. No model calls. */
export const STORAGE_FAILURE = /database or disk is full|unable to open database file|database is locked|disk I\/O error|SQLITE_(FULL|CANTOPEN|BUSY|IOERR)/i;
export const AUTOMATIC_POLICY_REVIEWER = 'server-policy:canonical-news-auto-project-v1';
export const RETRY_AFTER_MS = 10 * 60_000, MAX_ATTEMPTS = 4, RETRIES_PER_RUN = 5;

type Writer = Pick<IntelRuntimeStore, 'getCanonicalNewsProjectionQueue' | 'reviewCanonicalNewsProjection'>;
export interface StorageRetryResult { checked: number; retried: number; projected: number; failed: number }

export function retryStorageFailedProjections(store: Writer, now = Date.now()): StorageRetryResult {
  const page = store.getCanonicalNewsProjectionQueue({ status: 'failed', reviewStatus: 'approved', limit: 200 });
  const due = page.projections.map((item) => item.projection).filter((projection) =>
    projection.reviewedBy === AUTOMATIC_POLICY_REVIEWER
    && STORAGE_FAILURE.test(projection.error || '')
    && projection.attemptCount < MAX_ATTEMPTS
    && now - Date.parse(projection.updatedAt) >= RETRY_AFTER_MS).slice(0, RETRIES_PER_RUN);
  let projected = 0, failed = 0;
  for (const projection of due) {
    try {
      const result = store.reviewCanonicalNewsProjection(projection.id, {
        decision: 'retry',
        reason: `Automatic retry: the last attempt stopped on a storage error (${String(projection.error).slice(0, 200)}), not on the article.`,
        expectedRecovery: { revisionId: projection.revisionId, updatedAt: projection.updatedAt, reviewedBy: projection.reviewedBy ?? null },
      });
      if (result.item.projection.status === 'projected') projected += 1; else failed += 1;
    } catch {
      // The store records the new failure on the projection itself; the next run sees its new time and attempt count.
      failed += 1;
    }
  }
  return { checked: page.projections.length, retried: due.length, projected, failed };
}
