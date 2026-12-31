import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import {
  isExtendedModelEligible,
  parseBenchmarkImport,
} from '../src/features/intel-search/runtime/settings/modelBenchmarkRegistry';

const now = new Date().toISOString();
const record = (score: number, verification: 'verified' | 'estimated' | 'unavailable' = 'verified') => ({
  route: `test:model-${score}-${verification}`,
  provider: 'test',
  model: `model-${score}`,
  displayName: `Model ${score}`,
  artificialAnalysisAlias: `Model ${score}`,
  intelligenceIndexEdition: 'test-edition',
  intelligenceScore: score,
  sourceUrl: 'https://artificialanalysis.ai/',
  retrievedAt: now,
  verification,
  updatedAt: now,
});

assert.equal(isExtendedModelEligible(record(51)), true, 'verified scores above 50 must enable Extended');
assert.equal(isExtendedModelEligible(record(50)), false, 'a score of exactly 50 must remain ineligible');
assert.equal(isExtendedModelEligible(record(80, 'estimated')), false, 'estimated scores must remain ineligible');
assert.equal(isExtendedModelEligible(null), false, 'unmapped routes must remain ineligible');
assert.equal(isExtendedModelEligible({ ...record(80), retrievedAt: '2024-01-01T00:00:00.000Z' }), false, 'stale scores must remain ineligible');

const parsed = parseBenchmarkImport(JSON.stringify([record(63)]));
assert.equal(parsed.length, 1);
assert.equal(parsed[0].route, 'test:model-63-verified');

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-intel-runtime-'));
const databasePath = path.join(temporaryDirectory, 'runtime.sqlite');
const store = new IntelRuntimeStore(databasePath);

try {
  const run = store.createRun({
    scope: 'general',
    title: 'Durability contract test',
    objective: 'Verify leases, plans, events, checkpoints, and restart recovery.',
    mode: 'deep_think_extended',
    modelRoute: 'openai:fixture-model',
    modelSnapshot: record(60),
    selectedAgents: ['Vanguard', 'Public Records & Registry Specialist'],
    selectedSkillVersions: ['skill-version-1'],
  });
  assert.equal(run.status, 'queued');
  assert.equal(store.getSnapshot(run.id)?.stages.length, 10);

  const budget = { tokenBudget: 4_000, searchBudget: 3, dollarBudgetUsd: 1, wallClockSec: 300, browserSec: 0 };
  const plan = store.savePlan({
    runId: run.id,
    summary: 'A Vanguard-grounded one-task plan.',
    vanguardFindings: 'Seed packet persisted.',
    proposals: [{
      id: 'proposal-1',
      agentName: 'Public Records & Registry Specialist',
      objective: 'Find the authoritative registry entry.',
      evidenceGaps: ['Authoritative identity record'],
      proposedQueries: ['official registry entity'],
      proposedTools: ['search_web_batch'],
      expectedArtifacts: ['Registry evidence packet'],
      dependencies: [],
      risks: ['Identity collision'],
      stopConditions: ['Authoritative record found'],
      budget,
    }],
    tasks: [{
      id: 'plan-task-1',
      agentName: 'Public Records & Registry Specialist',
      stageId: 'specialist_swarm',
      objective: 'Find the authoritative registry entry.',
      evidenceGap: 'Authoritative identity record',
      expectedArtifact: 'Registry evidence packet',
      proposedQueries: ['official registry entity'],
      allowedTools: ['search_web_batch'],
      dependencies: [],
      parallelSafe: true,
      budget,
      stopConditions: ['Authoritative record found'],
    }],
    risks: ['Identity collision'],
    budget,
  });
  assert.equal(plan.status, 'awaiting_approval');
  assert.equal(store.getRun(run.id)?.status, 'awaiting_plan_approval');

  store.approvePlan(run.id, 'test-operator');
  const firstLease = store.claimTask('worker-a', ['hidden_trail'], 60);
  assert.ok(firstLease?.leaseToken, 'the hidden-trail task should be claimable after plan approval');
  const duplicateLease = store.claimTask('worker-b', ['hidden_trail'], 60);
  assert.equal(duplicateLease, null, 'a leased task must not be claimed twice');
  const heartbeat = store.heartbeatTask(firstLease!.id, firstLease!.leaseToken!, 60);
  assert.equal(heartbeat?.directive, 'run');

  const reservation = store.reserveBudget({ runId: run.id, taskId: firstLease!.id, idempotencyKey: `${run.id}:hidden-trail:model-call`, amount: { tokens: 100, modelCalls: 1 } });
  assert.equal(reservation.status, 'reserved');
  assert.throws(
    () => store.settleBudget(reservation.id, { tokens: 101, modelCalls: 2 }),
    /settlement exceeds the amount reserved/i,
    'actual usage must not exceed the atomic pre-execution reservation',
  );
  assert.equal(store.getRun(run.id)?.budget.tokensUsed, 0, 'rejected settlement must not mutate the run ledger');
  assert.equal(store.listBudgetReservations(run.id).find((entry) => entry.id === reservation.id)?.status, 'reserved');
  store.settleBudget(reservation.id, { tokens: 80, modelCalls: 1 });
  assert.equal(store.getRun(run.id)?.budget.tokensUsed, 80);
  assert.throws(() => store.reserveBudget({ runId: run.id, taskId: firstLease!.id, idempotencyKey: `${run.id}:over-budget`, amount: { tokens: 1_000_000 } }), /budget exhausted/i);

  const artifact = store.createArtifact({
    runId: run.id,
    taskId: firstLease!.id,
    kind: 'hidden_trail',
    title: 'Hidden Trail memo',
    summary: 'Structured strategy memo.',
    payload: { hypotheses: ['rival explanation'] },
    citations: [],
    sourceRefs: [{ planId: plan.id }],
    sensitivity: 'internal',
  });
  store.completeTask(firstLease!.id, firstLease!.leaseToken!, [artifact.id]);
  assert.equal(store.getSnapshot(run.id)?.stages.find((stage) => stage.id === 'hidden_trail')?.status, 'completed');
  const specialistLease = store.claimTask('worker-b', ['specialist_swarm'], 60);
  assert.equal(specialistLease?.agentName, 'Public Records & Registry Specialist', 'accepted DAG work should unlock only after Hidden Trail completes');
  store.updateRunStatus(run.id, 'paused', 'Pause test.');
  assert.equal(store.claimTask('worker-c', ['specialist_swarm'], 60), null, 'pausing runs must not issue new leases');
  assert.equal(store.heartbeatTask(specialistLease!.id, specialistLease!.leaseToken!, 60)?.directive, 'pause');
  assert.equal(store.pauseTask(specialistLease!.id, specialistLease!.leaseToken!, { boundary: 'test' })?.status, 'paused');
  assert.equal(store.getRun(run.id)?.status, 'paused');
  store.updateRunStatus(run.id, 'running', 'Resume test.');
  const resumedLease = store.claimTask('worker-b', ['specialist_swarm'], 60);
  assert.equal(resumedLease?.agentName, 'Public Records & Registry Specialist', 'resume should requeue paused work');
  store.completeTask(resumedLease!.id, resumedLease!.leaseToken!, []);

  store.createArtifact({ runId: run.id, kind: 'final_report', title: 'Final report', summary: 'Done.', payload: { answer: 'Done.' }, citations: [], sourceRefs: [], sensitivity: 'internal' });
  store.saveClaimValidationReport({ runId: run.id, revision: 1, passed: true, factualSentenceCount: 0, mappedSentenceCount: 0, claimCoverage: 1, citationResolution: 1, contestedClaimIds: [], blockedClaimIds: [], brokenCitationIds: [] });
  assert.equal(store.getFinalizationBlockers(run.id).length, 0);
  assert.equal(store.completeRun(run.id)?.status, 'succeeded');
  const events = store.listEvents(run.id);
  assert.deepEqual(events.map((event) => event.sequence), events.map((_, index) => index + 1), 'event replay must be ordered and gap-free');
  assert.equal(new Set(events.map((event) => event.sequence)).size, events.length, 'event sequences must be unique');
  assert.equal(store.getSnapshot(run.id)?.artifacts.some((item) => item.id === artifact.id), true);

  const browserProfile = store.upsertBrowserProfile({
    provider: 'chatgpt',
    label: 'Test research account',
    capabilities: ['public_read', 'authenticated_read', 'provider_prompt_send', 'external_write'],
  });
  assert.equal(browserProfile.capabilities.includes('external_write'), false, 'first-release browser profiles must strip write capabilities');
  assert.equal(browserProfile.capabilities.includes('provider_prompt_send'), true);

  const blockedRun = store.createRun({
    scope: 'general',
    title: 'Blocked finalization test',
    objective: 'Ensure finalization cannot paint queued work as completed.',
    mode: 'standard',
    modelRoute: 'test:model-63-verified',
    modelSnapshot: record(63),
  });
  const blockedTask = store.enqueueTask({
    runId: blockedRun.id,
    branchId: 'main',
    stageId: 'specialist_swarm',
    agentName: 'Test Specialist',
    objective: 'Remain queued.',
    evidenceGap: 'Queued work',
    expectedArtifact: 'Queued artifact',
    allowedTools: [],
    modelClass: 'standard',
    budgets: budget,
    dependencies: [],
    stopConditions: ['Never run in this test'],
    priority: 1,
    idempotencyKey: `${blockedRun.id}:queued-task`,
    maxAttempts: 1,
  });
  store.createArtifact({ runId: blockedRun.id, kind: 'final_report', title: 'Premature report', summary: 'Too early.', payload: {}, citations: [], sourceRefs: [], sensitivity: 'internal' });
  store.saveClaimValidationReport({ runId: blockedRun.id, revision: 1, passed: true, factualSentenceCount: 0, mappedSentenceCount: 0, claimCoverage: 1, citationResolution: 1, contestedClaimIds: [], blockedClaimIds: [], brokenCitationIds: [] });
  assert.throws(() => store.completeRun(blockedRun.id), /cannot finalize/i);
  assert.equal(store.getTask(blockedTask.id)?.status, 'queued', 'failed finalization must not alter queued task state');

  const failedBudgetRun = store.createRun({
    scope: 'general',
    title: 'Failed budget cleanup test',
    objective: 'Ensure failed runs release outstanding reservations.',
    mode: 'v4_preview',
    modelRoute: 'test:model-63-verified',
    modelSnapshot: record(63),
  });
  const staleReservation = store.reserveBudget({
    runId: failedBudgetRun.id,
    idempotencyKey: `${failedBudgetRun.id}:model-call`,
    amount: { tokens: 500, modelCalls: 1, wallClockSec: 30 },
  });
  assert.equal(staleReservation.status, 'reserved');
  store.updateRunStatus(failedBudgetRun.id, 'failed', 'Provider failed.');
  assert.equal(
    store.listBudgetReservations(failedBudgetRun.id).every((reservation) => reservation.status !== 'reserved'),
    true,
    'failed runs must not leave stale reserved budget behind',
  );
} finally {
  store.close();
}

const recoveredStore = new IntelRuntimeStore(databasePath);
try {
  assert.equal(recoveredStore.listRuns({ limit: 10 }).length, 3, 'a restart must reconstruct the durable run registry');
  assert.ok(recoveredStore.listRuns({ limit: 10 })[0].updatedAt);
} finally {
  recoveredStore.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
}

console.log('Integrated Intel Agent OS durability tests passed.');
