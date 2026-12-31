import type { CanonicalNewsProjectionStatus, CanonicalNewsQueueSort } from '../../../../types/canonicalNews';

const STATUSES = new Set<CanonicalNewsProjectionStatus>(['pending', 'projected', 'skipped', 'failed']);

export type CanonicalNewsReviewDeepLink = {
  id: string | null;
  status: CanonicalNewsProjectionStatus;
  query: string;
  sort: CanonicalNewsQueueSort;
  wantsReview: boolean;
};

export function parseCanonicalNewsReviewDeepLink(search: string): CanonicalNewsReviewDeepLink {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const id = String(params.get('memoryReview') || '').trim() || null;
  const statusValue = String(params.get('reviewStatus') || 'pending') as CanonicalNewsProjectionStatus;
  const query = String(params.get('memoryReviewQuery') || '').trim();
  const sort: CanonicalNewsQueueSort = params.get('memoryReviewSort') === 'newest' ? 'newest' : 'oldest';
  return {
    id,
    status: STATUSES.has(statusValue) ? statusValue : 'pending',
    query,
    sort,
    wantsReview: Boolean(id || query || params.has('reviewStatus') || params.has('memoryReviewSort') || params.has('memoryReview')),
  };
}

export function writeCanonicalNewsReviewDeepLink(input: {
  id?: string | null;
  status?: CanonicalNewsProjectionStatus | null;
  query?: string;
  sort?: CanonicalNewsQueueSort;
}): string {
  const url = typeof window === 'undefined'
    ? new URL('https://gods-eye.local/')
    : new URL(window.location.href);
  const id = String(input.id || '').trim();
  if (id) url.searchParams.set('memoryReview', id);
  else url.searchParams.delete('memoryReview');
  if (input.status && input.status !== 'pending') url.searchParams.set('reviewStatus', input.status);
  else url.searchParams.delete('reviewStatus');
  const query = String(input.query || '').trim();
  if (query) url.searchParams.set('memoryReviewQuery', query);
  else url.searchParams.delete('memoryReviewQuery');
  if (input.sort === 'newest') url.searchParams.set('memoryReviewSort', 'newest');
  else url.searchParams.delete('memoryReviewSort');
  return `${url.pathname}${url.search}${url.hash}`;
}
