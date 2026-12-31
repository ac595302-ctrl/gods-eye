import type {
  CanonicalNewsProjectionDetail,
  CanonicalNewsProjectionQueuePage,
  CanonicalNewsProjectionQueueSummary,
  CanonicalNewsProjectionStatus,
  CanonicalNewsQueueSort,
} from '../../../types/canonicalNews';

/** What Memory Review last showed, per view, so coming back does not load it again. A view-only projection of the
 * canonical queue: in memory, bounded, never a source of truth. Each page carries the status's change counter; a
 * return compares it with the summary and reads the rows again only when it moved. */
export interface MemoryReviewSnapshot {
  page: CanonicalNewsProjectionQueuePage;
  summary: CanonicalNewsProjectionQueueSummary;
  selectedId: string | null;
  detail: CanonicalNewsProjectionDetail | null;
  scrollTop: number;
}

const MAX_VIEWS = 8;
const MAX_ROWS = 400;
const views = new Map<string, MemoryReviewSnapshot>();

export const memoryReviewKey = (status: CanonicalNewsProjectionStatus, query: string, sort: CanonicalNewsQueueSort) =>
  JSON.stringify([status, query.trim(), sort]);

export function readMemoryReview(key: string): MemoryReviewSnapshot | undefined {
  return views.get(key);
}

export function writeMemoryReview(key: string, snapshot: MemoryReviewSnapshot): void {
  views.delete(key);
  if (snapshot.page.projections.length > MAX_ROWS) return;
  views.set(key, snapshot);
  while (views.size > MAX_VIEWS) views.delete(views.keys().next().value as string);
}

export function noteMemoryReviewScroll(key: string, scrollTop: number): void {
  const held = views.get(key);
  if (held) held.scrollTop = scrollTop;
}

/** True when the held rows are still the current ones for their status. */
export function memoryReviewIsCurrent(held: MemoryReviewSnapshot, summary: CanonicalNewsProjectionQueueSummary, status: CanonicalNewsProjectionStatus): boolean {
  return held.page.revision !== undefined && summary.revisions?.[status] === held.page.revision;
}

export function clearMemoryReviewCache(): void {
  views.clear();
}
