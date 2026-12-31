import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { cloneSwarmPreset } from '../src/constants/swarmPresets';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import type { SwarmAgentNode } from '../src/types/swarm';

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-swarm-runtime-'));
const databasePath = path.join(temporaryDirectory, 'runtime.sqlite');
const store = new IntelRuntimeStore(databasePath);

try {
  const standard = cloneSwarmPreset('swarm-preset-deep-think');
  const scout = standard.nodes.find((node): node is SwarmAgentNode => node.kind === 'agent' && node.id === 'agent-scout')!;
  scout.config.quantity = { mode: 'competitive', count: 3, selection: 'verifier', maxConcurrency: 3 };
  standard.budget.maxAgentInstances += 2;
  const first = store.saveSwarmManifestVersion({ manifest: standard, createdBy: 'test-operator' });
  assert.equal(first.version, 1);
  assert.equal(first.validation.valid, true);
  assert.match(first.manifestHash, /^swarm-fnv1a-/);
  assert.equal(store.getSwarmManifest(standard.id)?.latestVersionId, first.id);

  const selection = store.setActiveSwarmSelection('intel-search:test', first.id);
  assert.equal(selection.manifestHash, first.manifestHash);

  const run = store.createRun({
    scope: 'general',
    title: 'Frozen Swarm test',
    objective: 'Prove a run keeps the exact immutable Swarm version it started with.',
    mode: first.manifest.runtimeMode,
    modelRoute: 'test:model',
    swarmSelectionKey: selection.selectionKey,
    swarmRunOverrides: {
      browserEnabled: false,
      defaultModelProfile: 'deep-reasoning' as any,
      disabledNodeIds: [],
    },
    swarmBudgetOverrides: { searchBudget: 7, maxConcurrency: 2 },
  });
  const frozen = store.getRunSwarmManifest(run.id);
  assert.deepEqual(
    run.selectedAgents.filter((name) => name.startsWith('Discovery and Search Scout')),
    [
      'Discovery and Search Scout · 1/3',
      'Discovery and Search Scout · 2/3',
      'Discovery and Search Scout · 3/3',
    ],
    'durable runs must persist every server-resolved agent instance',
  );
  assert.equal(frozen?.versionId, first.id);
  assert.equal(frozen?.manifestHash, first.manifestHash);
  assert.deepEqual(frozen?.manifest, first.manifest);
  assert.deepEqual(frozen?.runOverrides, {
    browserEnabled: false,
    defaultModelProfile: 'deep_reasoning',
    disabledNodeIds: [],
    budget: { searchBudget: 7, maxConcurrency: 2 },
  });
  assert.match(frozen?.compilationHash || '', /^[a-f0-9]{64}$/);
  assert.equal(frozen?.compilation.manifestId, first.manifestId);
  assert.equal(frozen?.compilation.runtimeTasks.every((task) => task.modelPolicy.profile === 'deep_reasoning'), true);
  assert.equal(frozen?.compilation.runtimeTasks.every((task) => task.toolReferences.every((tool) => tool.kind !== 'browser')), true);
  assert.equal(frozen?.compilation.tasks.every((task) => task.budget.searchBudget <= 7), true);
  const initializedNodes = store.listRunSwarmNodeExecutions(run.id);
  const persistedResolvedInstances = (frozen?.compilation.runtimeTasks || []).reduce(
    (count, task) => count + ((task.resolvedInstanceCount || 0) > 1 ? task.resolvedInstanceCount : 0),
    0,
  );
  assert.equal(
    initializedNodes.length,
    (frozen?.compilation.executionGraph.nodes.length || 0) + persistedResolvedInstances,
    'the frozen graph template and every resolved execution instance must both remain durable',
  );
  assert.ok(initializedNodes.some((node) => node.nodeKind === 'completion_gate'));
  const scoutInstanceIds = initializedNodes
    .filter((node) => node.nodeId.startsWith('agent-scout::instance:'))
    .map((node) => node.nodeId);
  assert.equal(scoutInstanceIds.length, 3);
  for (const nodeId of scoutInstanceIds) {
    assert.equal(store.transitionRunSwarmNode({ runId: run.id, nodeId, status: 'running', source: 'test' }).status, 'running');
    assert.equal(store.transitionRunSwarmNode({ runId: run.id, nodeId, status: 'completed', output: { ok: true }, source: 'test' }).status, 'completed');
  }
  assert.equal(store.listRunSwarmNodeExecutions(run.id).find((node) => node.nodeId === 'agent-scout')?.status, 'completed');
  assert.throws(
    () => store.transitionRunSwarmNode({ runId: run.id, nodeId: scoutInstanceIds[0]!, status: 'running' }),
    /immutable/i,
  );

  const extended = cloneSwarmPreset('swarm-preset-deep-think-extended');
  const extendedDocuments = extended.nodes.find((node): node is SwarmAgentNode => node.kind === 'agent' && node.id === 'agent-documents')!;
  extendedDocuments.config.quantity = { mode: 'fixed', count: 2 };
  extended.budget.maxAgentInstances += 1;
  const extendedVersion = store.saveSwarmManifestVersion({ manifest: extended, createdBy: 'test-operator' });
  const extendedRun = store.createRun({
    scope: 'general',
    title: 'Approval-gated Swarm',
    objective: 'Investigate and build a bounded evidence artifact.',
    mode: extended.runtimeMode,
    modelRoute: 'test:model',
    swarmManifestVersionId: extendedVersion.id,
  });
  assert.equal(
    store.listRunSwarmNodeExecutions(extendedRun.id).find((node) => node.nodeId === 'approval-plan')?.status,
    'awaiting_approval',
  );
  const approved = store.decideRunSwarmApproval({
    runId: extendedRun.id,
    nodeId: 'approval-plan',
    decision: 'approved',
    actor: 'test-operator',
  });
  assert.equal(approved.nodes.find((node) => node.nodeId === 'approval-plan')?.status, 'pending');
  assert.equal(approved.nodes.find((node) => node.nodeId === 'agent-documents')?.status, 'pending');
  assert.equal(approved.nodes.find((node) => node.nodeId === 'agent-documents::instance:1')?.status, 'pending');
  assert.equal(approved.nodes.find((node) => node.nodeId === 'agent-documents::instance:2')?.status, 'pending');
  for (const nodeId of ['evaluator-quality', 'gate-completion', 'final-answer']) {
    const existing = approved.nodes.find((node) => node.nodeId === nodeId);
    if (!existing) continue;
    const running = store.transitionRunSwarmNode({ runId: extendedRun.id, nodeId, status: 'running', source: 'test-runtime' });
    assert.equal(running.status, 'running');
    const completed = store.transitionRunSwarmNode({ runId: extendedRun.id, nodeId, status: 'completed', source: 'test-runtime', output: { validated: true } });
    assert.equal(completed.status, 'completed');
  }

  assert.throws(
    () => store.createRun({
      scope: 'general', title: 'Bad mode', objective: 'Reject drift.', mode: 'v4_preview', modelRoute: 'test:model', swarmManifestVersionId: first.id,
    }),
    /does not match Swarm runtime mode/i,
  );
  assert.throws(
    () => store.createRun({
      scope: 'general', title: 'Bad override type', objective: 'Reject malformed input.', mode: first.manifest.runtimeMode, modelRoute: 'test:model', swarmManifestVersionId: first.id,
      swarmRunOverrides: { disabledNodeIds: 'agent-x' } as any,
    }),
    /disabledNodeIds must be an array/i,
  );
  assert.throws(
    () => store.createRun({
      scope: 'general', title: 'Unknown override', objective: 'Reject unknown nodes.', mode: first.manifest.runtimeMode, modelRoute: 'test:model', swarmManifestVersionId: first.id,
      swarmRunOverrides: { disabledNodeIds: ['agent-does-not-exist'] },
    }),
    /Unknown disabled Swarm node/i,
  );
  assert.throws(
    () => store.createRun({
      scope: 'general', title: 'Unknown budget', objective: 'Reject silently ignored controls.', mode: first.manifest.runtimeMode, modelRoute: 'test:model', swarmManifestVersionId: first.id,
      swarmBudgetOverrides: { imaginaryBudget: 12 } as any,
    }),
    /Unsupported Swarm budget override/i,
  );
  assert.throws(
    () => store.createRun({
      scope: 'general', title: 'Disconnected override', objective: 'Reject broken graphs.', mode: first.manifest.runtimeMode, modelRoute: 'test:model', swarmManifestVersionId: first.id,
      swarmRunOverrides: { disabledNodeIds: [first.manifest.terminalNodeIds[0]] },
    }),
    /disable a required entry or terminal node/i,
  );

  const revised = cloneSwarmPreset('swarm-preset-deep-think');
  revised.description = 'A deliberately revised manifest description.';
  const second = store.saveSwarmManifestVersion({
    manifest: revised,
    createdBy: 'test-operator',
    expectedLatestVersionId: first.id,
  });
  assert.equal(second.version, 2);
  assert.notEqual(second.manifestHash, first.manifestHash);
  store.setActiveSwarmSelection(selection.selectionKey, second.id);
  assert.equal(store.getRunSwarmManifest(run.id)?.versionId, first.id, 'active selection changes must not mutate a running run');
  assert.throws(
    () => store.saveSwarmManifestVersion({ manifest: revised, expectedLatestVersionId: first.id }),
    /changed since it was opened/i,
    'version writes must use optimistic concurrency when a parent version is supplied',
  );
} finally {
  store.close();
}

const recovered = new IntelRuntimeStore(databasePath);
try {
  assert.equal(recovered.listSwarmManifestVersions('swarm-preset-deep-think').length, 2, 'manifest history must survive restart');
  assert.equal(recovered.getActiveSwarmSelection('intel-search:test')?.versionId, recovered.getSwarmManifest('swarm-preset-deep-think')?.latestVersionId);
  assert.ok(recovered.listRuns({ limit: 10 }).some((run) => recovered.getRunSwarmManifest(run.id)?.version === 1));
} finally {
  recovered.close();
}

const raw = new Database(databasePath);
try {
  const row = raw.prepare('SELECT id FROM intel_swarm_manifest_versions ORDER BY version LIMIT 1').get() as { id: string };
  assert.throws(
    () => raw.prepare("UPDATE intel_swarm_manifest_versions SET status = 'retired' WHERE id = ?").run(row.id),
    /immutable/i,
    'database triggers must reject mutation of a persisted Swarm version',
  );
  assert.throws(
    () => raw.prepare('DELETE FROM intel_swarm_manifest_versions WHERE id = ?').run(row.id),
    /immutable/i,
    'database triggers must reject deletion of a persisted Swarm version',
  );
  const frozenRow = raw.prepare('SELECT run_id FROM intel_run_swarm_snapshots LIMIT 1').get() as { run_id: string };
  assert.throws(
    () => raw.prepare("UPDATE intel_run_swarm_snapshots SET run_overrides_json = '{}' WHERE run_id = ?").run(frozenRow.run_id),
    /immutable/i,
    'database triggers must reject mutation of a frozen run compilation',
  );
} finally {
  raw.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
}

console.log('Immutable Swarm runtime persistence tests passed.');
