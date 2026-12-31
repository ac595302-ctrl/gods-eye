import type {
  WorldMemoryConfidenceContribution,
  WorldMemoryConfidenceScorecard,
  WorldMemoryConfidenceTargetType,
} from '../../../types/worldMemory';

export const WORLD_MEMORY_CONFIDENCE_CONTRIBUTION_TYPES = [
  'legacy_baseline',
  'source_support',
  'source_contradiction',
  'extraction',
  'identity_resolution',
  'relationship_support',
  'source_reliability',
  'operator_review',
] as const;

const clamp = (value: unknown, minimum = 0, maximum = 1) => (
  Math.max(minimum, Math.min(maximum, Number(value ?? 0)))
);

/** What the scorecard reads of a contribution; its metadata, dates and the name of its group play no part. */
export type ConfidenceEvidence = Pick<WorldMemoryConfidenceContribution, 'id' | 'dependencyGroupId' | 'direction' | 'weight'
  | 'extractionScore' | 'identityResolutionScore' | 'relationshipSupportScore' | 'sourceReliabilityScore'>;

function contributionQuality(contribution: ConfidenceEvidence) {
  const weighted = [
    [contribution.extractionScore, 0.2],
    [contribution.identityResolutionScore, 0.2],
    [contribution.relationshipSupportScore, 0.3],
    [contribution.sourceReliabilityScore, 0.3],
  ] as const;
  const available = weighted.filter(([value]) => Number.isFinite(Number(value)));
  if (!available.length) return 0.5;
  const totalWeight = available.reduce((sum, [, weight]) => sum + weight, 0);
  return available.reduce((sum, [value, weight]) => sum + clamp(value) * weight, 0)
    / Math.max(0.0001, totalWeight);
}

/** The sums behind a scorecard. Every dependency group adds its strongest support, its strongest contradiction and the
 * scores of its strongest contribution, so when one group changes, its old part goes out and its new part comes in: the
 * evidence of the other groups need not be read again (a person in 2,000 articles: 2,000 rows for each further article). */
export interface ConfidenceTotals {
  support: number; contradiction: number; supporting: number; contradicting: number; groups: number; contributions: number;
  weight: number; extraction: number; identity: number; relationship: number; reliability: number;
}
const TOTALS = ['support', 'contradiction', 'supporting', 'contradicting', 'groups', 'contributions', 'weight', 'extraction', 'identity', 'relationship', 'reliability'] as const;
const noTotals = (): ConfidenceTotals => ({ support: 0, contradiction: 0, supporting: 0, contradicting: 0, groups: 0, contributions: 0, weight: 0, extraction: 0, identity: 0, relationship: 0, reliability: 0 });

/** Adds one dependency group that the totals do not hold yet. */
export function addConfidenceGroup(totals: ConfidenceTotals, group: readonly ConfidenceEvidence[]): ConfidenceTotals {
  const magnitude = (item: ConfidenceEvidence) => clamp(item.weight, 0, 2) * contributionQuality(item);
  const strongestOf = (items: readonly ConfidenceEvidence[]) => items.reduce((most, item) => Math.max(most, magnitude(item)), 0);
  const support = strongestOf(group.filter((item) => !(item.direction < 0))), contradiction = strongestOf(group.filter((item) => item.direction < 0));
  const lead = group.reduce((strongest, item) => magnitude(item) > magnitude(strongest) ? item : strongest), weight = clamp(lead.weight, 0, 2);
  return {
    support: totals.support + support, contradiction: totals.contradiction + contradiction,
    supporting: totals.supporting + (support > 0 ? 1 : 0), contradicting: totals.contradicting + (contradiction > 0 ? 1 : 0),
    groups: totals.groups + 1, contributions: totals.contributions + group.length, weight: totals.weight + weight,
    extraction: totals.extraction + clamp(lead.extractionScore) * weight, identity: totals.identity + clamp(lead.identityResolutionScore) * weight,
    relationship: totals.relationship + clamp(lead.relationshipSupportScore) * weight, reliability: totals.reliability + clamp(lead.sourceReliabilityScore) * weight,
  };
}

/** The totals after one group changed: `before` and `after` are its active evidence, and either may be empty. */
export function changeConfidenceGroup(totals: ConfidenceTotals, before: readonly ConfidenceEvidence[], after: readonly ConfidenceEvidence[]): ConfidenceTotals {
  const old = before.length ? addConfidenceGroup(noTotals(), before) : noTotals();
  const rest = Object.fromEntries(TOTALS.map((name) => [name, totals[name] - old[name]])) as unknown as ConfidenceTotals;
  return after.length ? addConfidenceGroup(rest, after) : rest;
}

export function confidenceTotals(active: readonly ConfidenceEvidence[]): ConfidenceTotals {
  const groups = new Map<string, ConfidenceEvidence[]>();
  for (const contribution of active) {
    const key = contribution.dependencyGroupId || `ungrouped:${contribution.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(contribution);
  }
  return [...groups.values()].reduce(addConfidenceGroup, noTotals());
}

/** The totals as kept beside a scorecard: numbers in a fixed order. Anything else reads as none, and is made again. */
export const packConfidenceTotals = (totals: ConfidenceTotals) => TOTALS.map((name) => totals[name]);
export function readConfidenceTotals(value: unknown): ConfidenceTotals | null {
  if (!Array.isArray(value) || value.length !== TOTALS.length || !value.every((item) => typeof item === 'number' && Number.isFinite(item))) return null;
  return Object.fromEntries(TOTALS.map((name, index) => [name, value[index]])) as unknown as ConfidenceTotals;
}

export function confidenceScorecard(input: {
  targetType: WorldMemoryConfidenceTargetType;
  targetId: string;
  totals: ConfidenceTotals;
  fallbackConfidence?: number;
  computedAt?: string;
}): WorldMemoryConfidenceScorecard {
  const { totals } = input;
  const prior = clamp(input.fallbackConfidence ?? 0.5, 0.05, 0.98);
  const supportLift = (1 - prior) * (1 - Math.exp(-0.7 * totals.support));
  const contradictionPenalty = prior * (1 - Math.exp(-0.9 * totals.contradiction));
  const finalConfidence = totals.contributions
    ? clamp(prior + supportLift - contradictionPenalty, 0.05, 0.98)
    : prior;
  const average = (sum: number) => Number((totals.weight ? sum / totals.weight : 0).toFixed(6));
  return {
    targetType: input.targetType,
    targetId: input.targetId,
    finalConfidence: Number(finalConfidence.toFixed(6)),
    extractionScore: average(totals.extraction),
    identityResolutionScore: average(totals.identity),
    relationshipSupportScore: average(totals.relationship),
    sourceReliabilityScore: average(totals.reliability),
    independentDependencyGroups: totals.groups,
    supportingEvidenceCount: totals.supporting,
    contradictingEvidenceCount: totals.contradicting,
    contributionCount: totals.contributions,
    aggregateMethod: 'dependency-group-evidence-v1',
    calibratedProbability: false,
    computedAt: input.computedAt || new Date().toISOString(),
  };
}

export function aggregateWorldMemoryConfidence(input: {
  targetType: WorldMemoryConfidenceTargetType;
  targetId: string;
  contributions: WorldMemoryConfidenceContribution[];
  fallbackConfidence?: number;
  computedAt?: string;
}): WorldMemoryConfidenceScorecard {
  const { contributions, ...rest } = input;
  return confidenceScorecard({ ...rest, totals: confidenceTotals(contributions.filter((contribution) => contribution.isActive !== false)) });
}
