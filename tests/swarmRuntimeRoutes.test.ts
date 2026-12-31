import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { cloneSwarmPreset } from '../src/constants/swarmPresets';
import { registerIntelRuntimeRoutes } from '../src/features/intel-search/server/runtime/intelRuntimeRoutes';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-swarm-routes-'));
const store = new IntelRuntimeStore(path.join(temporaryDirectory, 'runtime.sqlite'));
const app = express();
app.use(express.json({ limit: '5mb' }));
const allow: express.RequestHandler = (_request, _response, next) => next();
registerIntelRuntimeRoutes(app, { store, requireLocalMutation: allow, requireSensitiveRead: allow });
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Test server failed to bind.');
const base = `http://127.0.0.1:${address.port}`;

async function body(response: Response) {
  return response.json() as Promise<Record<string, any>>;
}

try {
  const status = await body(await fetch(`${base}/api/intel/runtime/status`));
  assert.equal(status.capabilities.immutableSwarmManifests, true);
  assert.equal(status.capabilities.frozenRunSwarmSnapshots, true);

  const preset = cloneSwarmPreset('swarm-preset-standard');
  const saveResponse = await fetch(`${base}/api/intel/swarms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ manifest: preset, expectedLatestVersionId: null }),
  });
  assert.equal(saveResponse.status, 201);
  const saved = await body(saveResponse);
  assert.equal(saved.version.validation.valid, true);

  const selectionResponse = await fetch(`${base}/api/intel/swarms/selections/intel-search%3Atest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ versionId: saved.version.id }),
  });
  assert.equal(selectionResponse.status, 200);
  assert.equal((await body(selectionResponse)).selection.versionId, saved.version.id);

  const runResponse = await fetch(`${base}/api/intel/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'REST boundary run',
      objective: 'Verify frozen server compilation through public routes.',
      scope: 'general',
      mode: preset.runtimeMode,
      modelRoute: 'test:model',
      swarmSelectionKey: 'intel-search:test',
      swarmRunOverrides: { browserEnabled: false, disabledNodeIds: [] },
      swarmBudgetOverrides: { searchBudget: 4 },
    }),
  });
  assert.equal(runResponse.status, 201);
  const created = await body(runResponse);
  assert.equal(created.swarm.versionId, saved.version.id);
  assert.match(created.swarm.compilationHash, /^[a-f0-9]{64}$/);

  const frozenResponse = await fetch(`${base}/api/intel/runs/${encodeURIComponent(created.run.id)}/swarm`);
  assert.equal(frozenResponse.status, 200);
  const frozen = (await body(frozenResponse)).swarm;
  assert.equal(frozen.compilationHash, created.swarm.compilationHash);
  assert.deepEqual(frozen.runOverrides.budget, { searchBudget: 4 });
  const nodesResponse = await fetch(`${base}/api/intel/runs/${encodeURIComponent(created.run.id)}/swarm/nodes`);
  assert.equal(nodesResponse.status, 200);
  const nodes = (await body(nodesResponse)).nodes;
  assert.equal(nodes.length, frozen.compilation.executionGraph.nodes.length);
  assert.ok(nodes.some((node: any) => node.nodeKind === 'completion_gate'));
  const executableAgent = nodes.find((node: any) => node.nodeKind === 'agent');
  assert.ok(executableAgent);
  const runningResponse = await fetch(`${base}/api/intel/runs/${encodeURIComponent(created.run.id)}/swarm/nodes/${encodeURIComponent(executableAgent.nodeId)}/transition`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'running', source: 'route-test' }),
  });
  assert.equal(runningResponse.status, 200);
  assert.equal((await body(runningResponse)).node.status, 'running');
  const completedResponse = await fetch(`${base}/api/intel/runs/${encodeURIComponent(created.run.id)}/swarm/nodes/${encodeURIComponent(executableAgent.nodeId)}/transition`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'completed', output: { schema: 'swarm-handoff/v1' } }),
  });
  assert.equal(completedResponse.status, 200);
  assert.equal((await body(completedResponse)).node.status, 'completed');

  const badManifest = cloneSwarmPreset('swarm-preset-standard');
  badManifest.entryNodeIds = [];
  const rejected = await fetch(`${base}/api/intel/swarms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ manifest: badManifest }),
  });
  assert.equal(rejected.status, 422);
  assert.equal(Array.isArray((await body(rejected)).detail.errors), true);

  const custom = cloneSwarmPreset('swarm-preset-standard');
  custom.id = 'swarm-custom-route-test';
  custom.name = 'Named route test workflow';
  custom.presetKind = 'custom';
  custom.sourcePresetId = 'swarm-preset-standard';
  const customSave = await fetch(`${base}/api/intel/swarms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ manifest: custom, expectedLatestVersionId: null }),
  });
  assert.equal(customSave.status, 201);
  const customSaved = await body(customSave);
  const beforeArchive = await body(await fetch(`${base}/api/intel/swarms`));
  assert.equal(beforeArchive.manifests.some((manifest: any) => manifest.id === custom.id), true);
  const archiveResponse = await fetch(`${base}/api/intel/swarms/${encodeURIComponent(custom.id)}`, { method: 'DELETE' });
  assert.equal(archiveResponse.status, 200);
  assert.equal((await body(archiveResponse)).archived, true);
  const afterArchive = await body(await fetch(`${base}/api/intel/swarms`));
  assert.equal(afterArchive.manifests.some((manifest: any) => manifest.id === custom.id), false, 'archived workflow systems leave the selectable library');
  assert.equal((await fetch(`${base}/api/intel/swarms/versions/${encodeURIComponent(customSaved.version.id)}`)).status, 200, 'immutable history remains available to existing run snapshots');

  const legacyRun = await fetch(`${base}/api/intel/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Legacy-compatible run',
      objective: 'Verify existing callers remain valid.',
      scope: 'general',
      mode: 'standard',
      modelRoute: 'test:model',
      selectedAgents: ['Vanguard'],
    }),
  });
  assert.equal(legacyRun.status, 201);
  assert.equal((await body(legacyRun)).swarm, null);
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  store.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
}

console.log('Swarm runtime REST boundary tests passed.');
