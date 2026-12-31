/** One revision has at most twelve assignments, plus evidence/publisher anchors. */
export const CANONICAL_NEWS_MAX_TOPIC_ASSIGNMENTS = 12;
export const CANONICAL_NEWS_PROMOTION_OBJECT_LIMIT = CANONICAL_NEWS_MAX_TOPIC_ASSIGNMENTS + 2;
export const CANONICAL_NEWS_PROMOTION_RELATION_LIMIT = CANONICAL_NEWS_MAX_TOPIC_ASSIGNMENTS + 1;

export type CanonicalNewsProjectionStatus = 'pending' | 'projected' | 'skipped' | 'failed';
export type CanonicalNewsProjectionReviewStatus = 'pending' | 'approved' | 'rejected';
export type CanonicalNewsProjectionDecision = 'approve' | 'reject' | 'retry' | 'revoke';
export const CANONICAL_NEWS_PROJECTION_DECISIONS = ['approve', 'reject', 'retry', 'revoke'] as const;
export type CanonicalNewsQueueSort = 'oldest' | 'newest';

export function isCanonicalNewsProjectionDecision(value: unknown): value is CanonicalNewsProjectionDecision {
  return typeof value === 'string' && (CANONICAL_NEWS_PROJECTION_DECISIONS as readonly string[]).includes(value);
}

export const CANONICAL_NEWS_APPROVAL_EFFECT = {
  createsEvidenceSource: true,
  createsCatalogObjects: false,
  createsCatalogRelations: false,
  neuralMapRequiresPromotion: true,
} as const;

export type CanonicalNewsRelatedStory = {
  id: string;
  storyKey: string;
  label: string;
  topic?: string | null;
  lastObservedAt?: string | null;
};

export type CanonicalNewsApprovalEffect = typeof CANONICAL_NEWS_APPROVAL_EFFECT;

export interface CanonicalNewsObservationInput {
  provider: string;
  producerId: string;
  externalId?: string | null;
  /**
   * Producer-supplied revision identity. It is deliberately separate from
   * the article identity so a stable source URL/external id can emit a new
   * canonical revision without creating a second article identity.
   */
  sourceRevisionKey?: string | null;
  url?: string | null;
  title: string;
  summary?: string;
  content?: string;
  publisher?: string;
  publishedAt?: string | null;
  observedAt?: string;
  imageUrl?: string | null;
  language?: string;
  topic?: string | null;
  storyKey?: string | null;
  metadata?: Record<string, unknown>;
}

export interface CanonicalNewsObservation {
  id: string;
  provider: string;
  producerId: string;
  externalId?: string | null;
  rawUrl?: string | null;
  normalizedUrl?: string | null;
  title: string;
  publisher: string;
  publishedAt?: string | null;
  observedAt: string;
  observationFingerprint: string;
  articleId: string;
  revisionId: string;
  storyId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface CanonicalNewsArticleRevision {
  id: string;
  articleId: string;
  revisionNumber: number;
  title: string;
  summary: string;
  content: string;
  publisher: string;
  publishedAt?: string | null;
  imageUrl?: string | null;
  language: string;
  contentHash: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface CanonicalNewsArticle {
  id: string;
  identityKey: string;
  normalizedUrl?: string | null;
  publisher: string;
  currentRevisionId: string;
  firstObservedAt: string;
  lastObservedAt: string;
  observationCount: number;
  revisionCount: number;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CanonicalNewsStory {
  id: string;
  storyKey: string;
  label: string;
  topic?: string | null;
  firstObservedAt: string;
  lastObservedAt: string;
  articleCount: number;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CanonicalNewsProjectionReceipt {
  id: string;
  revisionId: string;
  projectionPolicy: string;
  status: CanonicalNewsProjectionStatus;
  worldMemorySourceId?: string | null;
  error?: string | null;
  reviewStatus: CanonicalNewsProjectionReviewStatus;
  reviewedBy?: string | null;
  operatorLabel?: string | null;
  reviewReason?: string | null;
  reviewedAt?: string | null;
  attemptCount: number;
  lastAttemptAt?: string | null;
  ingressReceiptId?: string | null;
  promotionBatchId?: string | null;
  promotedAt?: string | null;
  promotedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CanonicalNewsIngestResult {
  observation: CanonicalNewsObservation;
  article: CanonicalNewsArticle;
  revision: CanonicalNewsArticleRevision;
  story: CanonicalNewsStory;
  projection: CanonicalNewsProjectionReceipt;
  created: {
    observation: boolean;
    article: boolean;
    revision: boolean;
    story: boolean;
    projection: boolean;
  };
}

/** Result returned by an explicit, durable canonical-admission command. */
export interface CanonicalNewsAdmissionResult extends CanonicalNewsIngestResult {
  status: 'durable';
  reused: boolean;
}

export interface CanonicalNewsFanInDiagnostics {
  attempted: number;
  created: number;
  reused: number;
  projectionPending: number;
  failed: number;
  skipped: number;
  errors: Array<{ articleId: string; message: string }>;
}

export type CanonicalNewsAutomaticProjectionOutcomeStatus =
  | 'promoted'
  | 'reused'
  | 'excluded'
  | 'failed';

export interface CanonicalNewsAutomaticProjectionOutcome {
  articleId: string;
  projectionId?: string | null;
  status: CanonicalNewsAutomaticProjectionOutcomeStatus;
  message?: string;
}

export interface CanonicalNewsAutomaticProjectionDiagnostics {
  attempted: number;
  admissionCreated: number;
  admissionReused: number;
  approved: number;
  reviewReused: number;
  promoted: number;
  promotionReused: number;
  excluded: number;
  failed: number;
  skipped: number;
  errors: Array<{ articleId: string; stage: 'admission' | 'review' | 'promotion'; message: string }>;
}

export interface CanonicalNewsAutomaticProjectionResult<TArticle = Record<string, unknown>> {
  articles: TArticle[];
  outcomes: CanonicalNewsAutomaticProjectionOutcome[];
  diagnostics: CanonicalNewsAutomaticProjectionDiagnostics;
}

export interface CanonicalNewsAutomaticReconciliationResult {
  attempted: number;
  projected: number;
  promoted: number;
  reused: number;
  failed: number;
  remaining: number;
  errors: Array<{ projectionId: string; stage: 'review' | 'promotion'; message: string }>;
}

export interface CanonicalNewsListResult {
  articles: Array<CanonicalNewsArticle & {
    revision: CanonicalNewsArticleRevision;
    storyId: string;
    storyLabel: string;
  }>;
  total: number;
}



export interface CanonicalNewsProjectionQueueSummary {
  total: number;
  pending: number;
  projected: number;
  skipped: number;
  failed: number;
  awaitingReview: number;
  approved: number;
  rejected: number;
  oldestPendingAt?: string | null;
  /** Per status, a counter that only grows when a projection in that status is added, changed or removed. */
  revisions?: Record<CanonicalNewsProjectionStatus, number>;
  rollout: {
    mode: 'operator_review';
    automaticProjectionEnabled: false;
    legacyClientProjectionEnabled: false;
  };
}

export interface CanonicalNewsProjectionQueueItem {
  projection: CanonicalNewsProjectionReceipt;
  articleId: string;
  identityKey: string;
  normalizedUrl?: string | null;
  revision: CanonicalNewsArticleRevision;
  storyId?: string | null;
  storyKey?: string | null;
  storyLabel?: string | null;
  topic?: string | null;
  publisherDisplayName?: string | null;
  publisherResolution?: string | null;
  rawSourceLabel?: string | null;
  publisherDomain?: string | null;
  sourceUrl?: string | null;
  sourceId?: string | null;
  bodyStored: boolean;
  biasRating?: string | null;
  factualityRating?: string | null;
  sourceRatingBasis?: string | null;
  sourceRatingStatus?: 'rated' | 'unrated' | null;
  sourceRatingConfidence?: number | null;
  relatedStories: CanonicalNewsRelatedStory[];
  relatedStoryCount: number;
  observationCount: number;
  observationProviders: string[];
  approvalEffect: CanonicalNewsApprovalEffect;
}

export interface CanonicalNewsProjectionQueuePage {
  projections: CanonicalNewsProjectionQueueItem[];
  total: number;
  visible: number;
  hasNext: boolean;
  nextCursor: string | null;
  sort: CanonicalNewsQueueSort;
  /** The status counter this page was read at (see the summary's revisions). */
  revision?: number;
  /** A search matched more than the counted bound; total is the bound. */
  totalCapped?: boolean;
}

export interface CanonicalNewsTopicBackfillResult {
  dryRun: boolean;
  scanned: number;
  updated: number;
  unchanged: number;
  skipped: number;
  hasMore: boolean;
  nextCursor: string | null;
  complete: boolean;
}

export interface CanonicalNewsProjectionEvent {
  id: string;
  projectionId: string;
  sequence: number;
  eventType: 'approved' | 'rejected' | 'retry_requested' | 'projection_started' | 'projected' | 'failed' | 'promoted';
  actor: string;
  reason: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface CanonicalNewsProjectionDetail {
  item: CanonicalNewsProjectionQueueItem;
  events: CanonicalNewsProjectionEvent[];
  /** Earlier automatic lifecycle events replaced by a retention receipt (present only after retention ran). */
  eventCompaction?: {
    firstSequence: number; lastSequence: number; eventCount: number; firstAt: string; lastAt: string; sha256: string; compactedAt: string;
    events: unknown[];
  };
}

export interface CanonicalNewsProjectionReviewInput {
  decision: CanonicalNewsProjectionDecision;
  actor?: string;
  operatorLabel?: string;
  reason?: string;
  /** Optional optimistic guard for bounded recovery; never grants authority. */
  expectedRecovery?: { revisionId: string; updatedAt: string; reviewedBy: string | null };
  /** Server-internal provenance. HTTP review routes never accept this field. */
  deliveryMode?: 'operator_review' | 'automatic_policy';
}

export interface CanonicalNewsProjectionReviewResult extends CanonicalNewsProjectionDetail {
  decision: CanonicalNewsProjectionDecision;
  replayed: boolean;
  worldMemorySourceId?: string | null;
  ingressReceiptId?: string | null;
}

export interface CanonicalNewsPromotionResult extends CanonicalNewsProjectionDetail {
  actorProjection?: {policy:string;resolved:number;pending:number;status:string;replayed:boolean};
  replayed: boolean;
  promotionBatchId: string;
  objectCount: number;
  relationCount: number;
}
