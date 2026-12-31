export const CANONICAL_NEWS_REVIEW_ACTOR_STORAGE_KEY = 'gods-eye.operator-label';
export const CANONICAL_NEWS_REVIEW_SURFACE_ACTOR = 'global-feed-memory-review';
export const CANONICAL_NEWS_REVIEW_AUTHORITATIVE_ACTOR = 'local-owner';

export type CanonicalNewsReviewIdentity = {
  actor: typeof CANONICAL_NEWS_REVIEW_AUTHORITATIVE_ACTOR;
  operatorLabel: string;
  surface: typeof CANONICAL_NEWS_REVIEW_SURFACE_ACTOR;
};

function normalizeOperatorLabel(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

export function getCanonicalNewsReviewOperatorLabel(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeOperatorLabel(window.localStorage.getItem(CANONICAL_NEWS_REVIEW_ACTOR_STORAGE_KEY));
  } catch {
    return '';
  }
}

/** Untrusted browser label only. Authoritative review actor is always local-owner. */
export function getCanonicalNewsReviewActor(): string {
  return getCanonicalNewsReviewOperatorLabel() || CANONICAL_NEWS_REVIEW_SURFACE_ACTOR;
}

export function resolveCanonicalNewsReviewIdentity(input: {
  operatorLabel?: string | null;
  actor?: string | null;
} = {}): CanonicalNewsReviewIdentity {
  const provided = normalizeOperatorLabel(input.operatorLabel || input.actor);
  const stored = provided ? '' : getCanonicalNewsReviewOperatorLabel();
  const operatorLabel = provided || stored;
  return {
    actor: CANONICAL_NEWS_REVIEW_AUTHORITATIVE_ACTOR,
    operatorLabel,
    surface: CANONICAL_NEWS_REVIEW_SURFACE_ACTOR,
  };
}
