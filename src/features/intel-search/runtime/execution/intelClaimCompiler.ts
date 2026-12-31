import crypto from 'node:crypto';
import type { MeaningState } from '../../../../types/intel';
import type { ClaimValidationReport, CompiledClaim, RunArtifact, SourceAuthorityDecision } from '../../../../types/intelRuntime';
import { isConversationalAnswerSentence, isConversationalIntelTask } from './intelTaskClassification';




function matchText(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}


export function lintFinalAnswer(input: {
  runId: string;
  revision: number;
  claims: CompiledClaim[];
  finalAnswer?: string;
  artifacts?: RunArtifact[];
  objective?: string;
}): ClaimValidationReport {
  const normalizedAnswer = (input.finalAnswer || '')
    .replace(/\b(Inc|Corp|Co|Ltd|LLC|U\.S|U\.K)\./g, (_match, value) => `${value}`);
  const factualSentences = normalizedAnswer
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => (
      sentence.length > 20
      && !/^\s*(maybe|perhaps|i think|in short)/i.test(sentence)
      && !isConversationalAnswerSentence(sentence)
      && !isConversationalIntelTask(input.objective || '')
    ));
  const usedClaims = input.claims.filter((claim) => claim.finalAnswerUsage || factualSentences.some((sentence) => matchText(sentence).includes(matchText(claim.canonicalText).slice(0, 42).trim())));
  const claimsToValidate = usedClaims.length ? usedClaims : input.claims.filter((claim) => claim.classification === 'observed');
  const artifactIds = new Set((input.artifacts || []).map((artifact) => artifact.id));
  const blockedClaimIds = claimsToValidate.filter((claim) => claim.validationStatus === 'blocked' || claim.blockReasons.length > 0 || (claim.classification === 'observed' && claim.citationIds.length === 0)).map((claim) => claim.id);
  const brokenCitationIds = claimsToValidate.flatMap((claim) => claim.citationIds.filter((citationId) => artifactIds.size > 0 && !artifactIds.has(citationId) && !citationId.startsWith('EV') && !citationId.startsWith('evidence')));
  const mappedSentenceCount = factualSentences.length === 0 ? claimsToValidate.length : factualSentences.filter((sentence) => claimsToValidate.some((claim) => matchText(sentence).includes(matchText(claim.canonicalText).slice(0, 42).trim()))).length;
  const factualSentenceCount = Math.max(factualSentences.length, claimsToValidate.length ? mappedSentenceCount : 0);
  const isConversational = isConversationalIntelTask(input.objective || '');
  const claimCoverage = factualSentenceCount
    ? mappedSentenceCount / factualSentenceCount
    : (isConversational ? 1 : 0);
  const totalCitations = claimsToValidate.reduce((sum, claim) => sum + claim.citationIds.length, 0);
  const citationResolution = totalCitations ? Math.max(0, (totalCitations - brokenCitationIds.length) / totalCitations) : (claimsToValidate.length ? 0 : 1);
  return {
    runId: input.runId,
    revision: input.revision,
    passed: blockedClaimIds.length === 0 && brokenCitationIds.length === 0 && claimCoverage >= 0.99 && citationResolution >= 0.99,
    factualSentenceCount,
    mappedSentenceCount,
    claimCoverage,
    citationResolution,
    contestedClaimIds: claimsToValidate.filter((claim) => claim.classification === 'contested').map((claim) => claim.id),
    blockedClaimIds,
    brokenCitationIds,
    generatedAt: new Date().toISOString(),
  };
}
