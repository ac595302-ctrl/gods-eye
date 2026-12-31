import { stableHash } from '../../../utils/stableHash';

export type WorldMemoryReadPolicyProfile =
  | 'legacy-compatible'
  | 'factual-default'
  | 'investigative'
  | 'evidence-review'
  | 'scenario'
  | 'operator-catalog';

export interface ResolvedWorldMemoryReadPolicy {
  profile: WorldMemoryReadPolicyProfile;
  objectReviewStatuses: readonly string[];
  objectEpistemicClasses: readonly string[];
  relationStatuses: readonly string[];
  relationEpistemicStatuses: readonly string[];
  includeQuarantined: boolean;
  includeRejected: boolean;
  includeUnresolvedMentions: boolean;
}

const profile = (policy: ResolvedWorldMemoryReadPolicy) => Object.freeze({
  ...policy,
  objectReviewStatuses: Object.freeze([...policy.objectReviewStatuses]),
  objectEpistemicClasses: Object.freeze([...policy.objectEpistemicClasses]),
  relationStatuses: Object.freeze([...policy.relationStatuses]),
  relationEpistemicStatuses: Object.freeze([...policy.relationEpistemicStatuses]),
});

export const WORLD_MEMORY_READ_POLICY_PROFILES = Object.freeze({
  'legacy-compatible': profile({
    profile: 'legacy-compatible',
    objectReviewStatuses: ['*'],
    objectEpistemicClasses: ['*'],
    relationStatuses: ['*'],
    relationEpistemicStatuses: ['*'],
    includeQuarantined: false,
    includeRejected: false,
    includeUnresolvedMentions: false,
  }),
  'factual-default': profile({
    profile: 'factual-default',
    objectReviewStatuses: ['verified'],
    objectEpistemicClasses: ['observed_evidence', 'reviewed_fact', 'asserted_claim', 'disputed_claim'],
    relationStatuses: ['verified'],
    relationEpistemicStatuses: ['observed', 'asserted', 'corroborated', 'disputed'],
    includeQuarantined: false,
    includeRejected: false,
    includeUnresolvedMentions: false,
  }),
  investigative: profile({
    profile: 'investigative',
    objectReviewStatuses: ['unreviewed', 'verified'],
    objectEpistemicClasses: ['*'],
    relationStatuses: ['draft', 'verified'],
    relationEpistemicStatuses: ['*'],
    includeQuarantined: false,
    includeRejected: false,
    includeUnresolvedMentions: true,
  }),
  'evidence-review': profile({
    profile: 'evidence-review',
    objectReviewStatuses: ['unreviewed', 'verified', 'rejected'],
    objectEpistemicClasses: ['*'],
    relationStatuses: ['draft', 'verified', 'rejected'],
    relationEpistemicStatuses: ['*'],
    includeQuarantined: true,
    includeRejected: true,
    includeUnresolvedMentions: true,
  }),
  scenario: profile({
    profile: 'scenario',
    objectReviewStatuses: ['unreviewed', 'verified'],
    objectEpistemicClasses: ['hypothesis', 'assumption'],
    relationStatuses: ['draft', 'verified'],
    relationEpistemicStatuses: ['hypothetical', 'assumed'],
    includeQuarantined: false,
    includeRejected: false,
    includeUnresolvedMentions: false,
  }),
  'operator-catalog': profile({
    profile: 'operator-catalog',
    objectReviewStatuses: ['*'],
    objectEpistemicClasses: ['*'],
    relationStatuses: ['*'],
    relationEpistemicStatuses: ['*'],
    includeQuarantined: true,
    includeRejected: true,
    includeUnresolvedMentions: true,
  }),
} satisfies Record<WorldMemoryReadPolicyProfile, ResolvedWorldMemoryReadPolicy>);

export const FEATURE_WORLD_MEMORY_READ_POLICIES = Object.freeze({
  'gods-eye': 'factual-default',
  'neural-map': 'investigative',
  'entity-catalog': 'operator-catalog',
  'intel-search': 'investigative',
  'evidence-review': 'evidence-review',
  'scenario-workspace': 'scenario',
} satisfies Record<string, WorldMemoryReadPolicyProfile>);

export function resolveWorldMemoryReadPolicy(
  profileName: WorldMemoryReadPolicyProfile = 'legacy-compatible',
) {
  const policy = WORLD_MEMORY_READ_POLICY_PROFILES[profileName];
  if (!policy) throw new Error(`Unknown World Memory read policy: ${profileName}.`);
  return policy;
}

export function worldMemoryReadPolicyFingerprint(policy: ResolvedWorldMemoryReadPolicy) {
  return stableHash(JSON.stringify({
    profile: policy.profile,
    objectReviewStatuses: [...policy.objectReviewStatuses].sort(),
    objectEpistemicClasses: [...policy.objectEpistemicClasses].sort(),
    relationStatuses: [...policy.relationStatuses].sort(),
    relationEpistemicStatuses: [...policy.relationEpistemicStatuses].sort(),
    includeQuarantined: policy.includeQuarantined,
    includeRejected: policy.includeRejected,
    includeUnresolvedMentions: policy.includeUnresolvedMentions,
  }));
}
