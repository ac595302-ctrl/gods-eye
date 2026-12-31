import {CANONICAL_NEWS_PROMOTION_OBJECT_LIMIT, CANONICAL_NEWS_PROMOTION_RELATION_LIMIT} from '../../../types/canonicalNews';

export const WORLD_MEMORY_ORIGIN_CLASSES = [
  'raw_observation',
  'operator_assertion',
  'model_extraction',
  'app_snapshot',
  'migration',
  'scenario_output',
] as const;

export type WorldMemoryOriginClass = typeof WORLD_MEMORY_ORIGIN_CLASSES[number];

export const WORLD_MEMORY_PROJECTION_POLICIES = [
  'observations_only',
  'stage_candidates',
  'promote_reviewed',
  'scenario_only',
] as const;

export type WorldMemoryProjectionPolicy = typeof WORLD_MEMORY_PROJECTION_POLICIES[number];

export interface WorldMemoryProducerPolicy {
  producerId: string;
  originClass: WorldMemoryOriginClass;
  projectionPolicy: WorldMemoryProjectionPolicy;
  allowClientSubmission: boolean;
  maxSourcesPerRequest: number;
  maxCandidateObjectsPerRequest: number;
  maxCandidateRelationsPerRequest: number;
}

const producer = (policy: WorldMemoryProducerPolicy) => Object.freeze({ ...policy });

/**
 * Server-owned authority registry for code paths that intentionally persist to
 * Unified Memory. UI stores and local projections must not invent policy values.
 */
export const WORLD_MEMORY_PRODUCER_POLICIES = Object.freeze({
  'intelligence-packet-reviewed': producer({
    producerId: 'intelligence-packet-reviewed',
    originClass: 'operator_assertion',
    projectionPolicy: 'stage_candidates',
    allowClientSubmission: true,
    maxSourcesPerRequest: 220,
    maxCandidateObjectsPerRequest: 35_200,
    maxCandidateRelationsPerRequest: 70_400,
  }),
  'stock-workspace-intake': producer({producerId:'stock-workspace-intake',originClass:'app_snapshot',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'stock-workspace-project': producer({producerId:'stock-workspace-project',originClass:'app_snapshot',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:9,maxCandidateRelationsPerRequest:8}),
  // SEC filings (24 Nov 2026): one public-domain source per read, then filing evidence and 8-K events on the issuer.
  // Bounds: 40 filings, each with at most a few material 8-K items, plus the relations between them.
  'stock-filings-intake': producer({producerId:'stock-filings-intake',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'global-feed-video-intake': producer({producerId:'global-feed-video-intake',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'global-feed-video-project': producer({producerId:'global-feed-video-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:120,maxCandidateRelationsPerRequest:80}),
  // Sports Desk (owner, 28 Nov 2026: link every Sports Desk feature to and from Unified Memory): one public source per
  // meaningful change in what the provider lists, and records per league, team, match and opened athlete.
  'sports-desk-intake': producer({producerId:'sports-desk-intake',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'sports-desk-project': producer({producerId:'sports-desk-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:300,maxCandidateRelationsPerRequest:400}),
  // Earnings call room (owner, 24 Nov 2026): one source per results release (SEC 8-K item 2.02, public) or per saved
  // transcript (the operator's local capture, internal), then the call event, the release figures and the transcript.
  'stock-earnings-intake': producer({producerId:'stock-earnings-intake',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'stock-earnings-project': producer({producerId:'stock-earnings-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:4,maxCandidateRelationsPerRequest:4}),
  // Bluesky publisher posts (owner, 24 Nov 2026: "yes def unified memory"): one public source per set of posts, then
  // one record per post and per account, linked by produced_by. Bounds: a slice of 30 posts and their accounts.
  'global-feed-social-intake': producer({producerId:'global-feed-social-intake',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'global-feed-social-project': producer({producerId:'global-feed-social-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:80,maxCandidateRelationsPerRequest:40}),
  // Radio stations shown in God's Eye (17 Dec 2026): one public source per set of stations, then one record per station
  // with the directory's listed location. Bounds: a slice of 30 stations; no relations.
  'global-feed-radio-intake': producer({producerId:'global-feed-radio-intake',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'global-feed-radio-project': producer({producerId:'global-feed-radio-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:40,maxCandidateRelationsPerRequest:0}),
  // Public threat indicators (TweetFeed, Feodo Tracker; CC0): one source per slice, a record per indicator and per reporter.
  'investigation-tools': producer({producerId:'investigation-tools',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'investigation-project': producer({producerId:'investigation-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:80,maxCandidateRelationsPerRequest:200}),
  'cyber-indicator-intake': producer({producerId:'cyber-indicator-intake',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'cyber-indicator-project': producer({producerId:'cyber-indicator-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:120,maxCandidateRelationsPerRequest:60}),
  // World Map datasets (27 Nov 2026): one public source per publisher revision, then the dataset-revision record, the
  // places it covers (about 220 countries and their publisher groupings) and one figure per place it describes.
  'world-dataset-intake': producer({producerId:'world-dataset-intake',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'world-dataset-project': producer({producerId:'world-dataset-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:320,maxCandidateRelationsPerRequest:320}),
  // The reviewed table joining news place topics to registry places (src/shared/placeConceptRegistry.ts, 28 Nov 2026): one
  // source per table version, then its refers_to links (at most one per topic). Server only.
  'place-concept-registry': producer({producerId:'place-concept-registry',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'place-concept-links': producer({producerId:'place-concept-links',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:96}),
  'stock-filings-project': producer({producerId:'stock-filings-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:160,maxCandidateRelationsPerRequest:280}),
  'library-source-project': producer({producerId:'library-source-project',originClass:'app_snapshot',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:1,maxCandidateRelationsPerRequest:0}),
  'research-source-retain': producer({producerId:'research-source-retain',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'research-analysis-retain': producer({producerId:'research-analysis-retain',originClass:'model_extraction',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  // One analysis links every cited record (retainCompleted accepts at most 200).
  'research-retention-project': producer({producerId:'research-retention-project',originClass:'model_extraction',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:1,maxCandidateRelationsPerRequest:200}),
  // Live datasets on Neural Map (F-407 A4): one source per node column of a dataset's graph, revised per accepted
  // version, then its nodes, links and per-node figures (describes, from the dataset's record) in slices.
  'live-dataset-graph-intake': producer({producerId:'live-dataset-graph-intake',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'live-dataset-graph-project': producer({producerId:'live-dataset-graph-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:200,maxCandidateRelationsPerRequest:400}),
  'analytics-file-intake': producer({producerId:'analytics-file-intake',originClass:'raw_observation',projectionPolicy:'observations_only',allowClientSubmission:false,maxSourcesPerRequest:1,maxCandidateObjectsPerRequest:0,maxCandidateRelationsPerRequest:0}),
  'analytics-import-review': producer({producerId:'analytics-import-review',originClass:'operator_assertion',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:501,maxCandidateRelationsPerRequest:500}),
  'entity-staging-review': producer({
    producerId: 'entity-staging-review',
    originClass: 'operator_assertion',
    projectionPolicy: 'promote_reviewed',
    allowClientSubmission: true,
    maxSourcesPerRequest: 1,
    maxCandidateObjectsPerRequest: 500,
    maxCandidateRelationsPerRequest: 1_000,
  }),
  'canonical-news-ingest': producer({
    producerId: 'canonical-news-ingest',
    originClass: 'raw_observation',
    projectionPolicy: 'observations_only',
    allowClientSubmission: false,
    maxSourcesPerRequest: 250,
    maxCandidateObjectsPerRequest: 0,
    maxCandidateRelationsPerRequest: 0,
  }),
  'canonical-news-reviewed': producer({
    producerId: 'canonical-news-reviewed',
    originClass: 'operator_assertion',
    projectionPolicy: 'observations_only',
    allowClientSubmission: false,
    maxSourcesPerRequest: 1,
    maxCandidateObjectsPerRequest: 0,
    maxCandidateRelationsPerRequest: 0,
  }),
  'canonical-news-automatic': producer({
    producerId: 'canonical-news-automatic',
    originClass: 'raw_observation',
    projectionPolicy: 'observations_only',
    allowClientSubmission: false,
    maxSourcesPerRequest: 1,
    maxCandidateObjectsPerRequest: 0,
    maxCandidateRelationsPerRequest: 0,
  }),
  'canonical-news-promote': producer({
    producerId: 'canonical-news-promote',
    originClass: 'operator_assertion',
    projectionPolicy: 'promote_reviewed',
    allowClientSubmission: false,
    maxSourcesPerRequest: 0,
    maxCandidateObjectsPerRequest: CANONICAL_NEWS_PROMOTION_OBJECT_LIMIT,
    maxCandidateRelationsPerRequest: CANONICAL_NEWS_PROMOTION_RELATION_LIMIT,
  }),
  'canonical-news-auto-promote': producer({
    producerId: 'canonical-news-auto-promote',
    originClass: 'model_extraction',
    projectionPolicy: 'promote_reviewed',
    allowClientSubmission: false,
    maxSourcesPerRequest: 0,
    maxCandidateObjectsPerRequest: CANONICAL_NEWS_PROMOTION_OBJECT_LIMIT,
    maxCandidateRelationsPerRequest: CANONICAL_NEWS_PROMOTION_RELATION_LIMIT,
  }),
  'canonical-news-actor-project': producer({producerId:'canonical-news-actor-project',originClass:'raw_observation',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:16,maxCandidateRelationsPerRequest:16}),
  'reader-entity-project': producer({producerId:'reader-entity-project',originClass:'model_extraction',projectionPolicy:'promote_reviewed',allowClientSubmission:false,maxSourcesPerRequest:0,maxCandidateObjectsPerRequest:40,maxCandidateRelationsPerRequest:80}),
  'connector-evidence-save': producer({
    producerId: 'connector-evidence-save',
    originClass: 'raw_observation',
    projectionPolicy: 'observations_only',
    allowClientSubmission: false,
    maxSourcesPerRequest: 1,
    maxCandidateObjectsPerRequest: 0,
    maxCandidateRelationsPerRequest: 0,
  }),
  'scenario-workspace': producer({
    producerId: 'scenario-workspace',
    originClass: 'scenario_output',
    projectionPolicy: 'scenario_only',
    allowClientSubmission: true,
    maxSourcesPerRequest: 1,
    maxCandidateObjectsPerRequest: 0,
    maxCandidateRelationsPerRequest: 0,
  }),
  'legacy-client-bridge': producer({
    producerId: 'legacy-client-bridge',
    originClass: 'app_snapshot',
    projectionPolicy: 'observations_only',
    allowClientSubmission: true,
    maxSourcesPerRequest: 250,
    maxCandidateObjectsPerRequest: 0,
    maxCandidateRelationsPerRequest: 0,
  }),
} satisfies Record<string, WorldMemoryProducerPolicy>);

const PROJECTION_RESTRICTIVENESS: Readonly<Record<WorldMemoryProjectionPolicy, number>> = Object.freeze({
  observations_only: 0,
  stage_candidates: 1,
  scenario_only: 1,
  promote_reviewed: 2,
});

export function getWorldMemoryProducerPolicy(producerId: string): WorldMemoryProducerPolicy {
  const normalized = String(producerId || '').trim();
  const policy = WORLD_MEMORY_PRODUCER_POLICIES[normalized as keyof typeof WORLD_MEMORY_PRODUCER_POLICIES];
  if (!policy) throw new Error(`Unknown World Memory producer: ${normalized || '(empty)'}.`);
  return policy;
}

/** A caller may request a stricter policy, but never a more permissive one. */
export function resolveWorldMemoryProjectionPolicy(
  producerPolicy: WorldMemoryProjectionPolicy,
  requestedPolicy?: WorldMemoryProjectionPolicy | null,
): WorldMemoryProjectionPolicy {
  if (!requestedPolicy || requestedPolicy === producerPolicy) return producerPolicy;
  if (producerPolicy === 'scenario_only') {
    if (requestedPolicy !== 'scenario_only') throw new Error('Scenario output cannot be projected into factual memory.');
    return producerPolicy;
  }
  if (requestedPolicy === 'scenario_only') throw new Error('Factual producers cannot relabel writes as scenario output.');
  if (PROJECTION_RESTRICTIVENESS[requestedPolicy] > PROJECTION_RESTRICTIVENESS[producerPolicy]) {
    throw new Error(`Producer policy ${producerPolicy} cannot be elevated to ${requestedPolicy}.`);
  }
  return requestedPolicy;
}

export function assertWorldMemoryProducerMaySubmitFromClient(producerId: string) {
  const policy = getWorldMemoryProducerPolicy(producerId);
  if (!policy.allowClientSubmission) throw new Error(`World Memory producer ${producerId} is server-only.`);
  return policy;
}

export interface WorldMemoryWriteEffects {
  sources: number;
  candidateObjects: number;
  candidateRelations: number;
}

export function assertWorldMemoryWriteEffectsWithinBudget(
  policy: WorldMemoryProducerPolicy,
  effects: WorldMemoryWriteEffects,
) {
  const failures: string[] = [];
  if (effects.sources > policy.maxSourcesPerRequest) failures.push(`sources ${effects.sources}/${policy.maxSourcesPerRequest}`);
  if (effects.candidateObjects > policy.maxCandidateObjectsPerRequest) failures.push(`objects ${effects.candidateObjects}/${policy.maxCandidateObjectsPerRequest}`);
  if (effects.candidateRelations > policy.maxCandidateRelationsPerRequest) failures.push(`relations ${effects.candidateRelations}/${policy.maxCandidateRelationsPerRequest}`);
  if (failures.length) throw new Error(`World Memory write-effect budget exceeded for ${policy.producerId}: ${failures.join(', ')}.`);
}
