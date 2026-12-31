import type {IntelRuntimeStore} from '../intelRuntimeStore';

export type LibraryReviewQuery =
  | { view: 'mentions'; input: NonNullable<Parameters<IntelRuntimeStore['getWorldMemoryIdentityCandidatePage']>[0]> }
  | { view: 'names'; input: NonNullable<Parameters<IntelRuntimeStore['listCanonicalNewsActorReview']>[0]> }
  | { view: 'targets'; projectionId: string; query: string };

/** A single snapshot of the existing review owners. Both the read worker and in-memory tests use this path. */
export function readLibraryReview(store: IntelRuntimeStore, query: LibraryReviewQuery) {
  return store.withWorldMemoryReadSnapshot(() => {
    if (query.view === 'mentions') return store.getWorldMemoryIdentityCandidatePage(query.input);
    if (query.view === 'names') return store.listCanonicalNewsActorReview(query.input);
    return { targets: store.listCanonicalNewsActorTargets(query.projectionId, query.query) };
  });
}
