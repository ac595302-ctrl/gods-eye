import assert from 'node:assert/strict';
import { once } from 'node:events';
import express, { type RequestHandler } from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ResearchPluginGateway } from '../src/features/ask-ai/server/research/pluginGateway';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { createIntelPluginAccess } from '../src/features/ask-ai/server/research/intelPluginAccess';
import { registerResearchRoutes } from '../src/features/ask-ai/server/research/routes';
import type { ResearchEngine, ResearchQuestion } from '../src/shared/externalResearch';

let logins = 0, invocations = 0, disposed = false, disabled = false;
const engine: ResearchEngine = { id: 'codex', async status() { return { id: 'codex', installed: true, authenticated: true,
  disabled, models: [{ id: 'fixture', name: 'Fixture model', efforts: [] }] }; }, async login() { logins++; return { status: 'pending', url: 'https://auth.openai.com/fixture', loginId: 'fixture-login' }; },
  async setEnabled(enabled) { disabled = !enabled; return this.status(); },
  async run(run) { await run.callTool('research_search', { provider: 'x', query: 'shipping' }); return 'Source update [C1].'; }, async dispose() { disposed = true; } };
const service = new ResearchService({ engines: [engine], scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: true } }),
  policyBinding: () => 'fixture', async invoke(operation) { invocations++; return { status: 'completed', operationId: operation,
    result: { posts: [{ id: '42', text: 'Source update', createdAt: '2026-09-27T12:00:00Z' }] } }; } });
const app = express(); app.use(express.json({ limit: '32kb' }));
const temp = mkdtempSync(path.join(os.tmpdir(), 'research-route-plugins-')), plugins = new ResearchPluginGateway(path.join(temp, 'plugins.json'));
const guard: RequestHandler = (req, res, next) => { if (req.get('x-fixture-host') !== 'local') { res.status(401).json({ error: 'Local operator required.' }); return; } next(); };
registerResearchRoutes(app, { service, plugins, requireRead: guard, requireMutation: guard, assertOperator: (actor) => {
  if ((actor as express.Request).get('x-fixture-role') !== 'operator') throw new Error('Not operator');
} });
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
const address = server.address(); assert.ok(address && typeof address !== 'string');
const root = `http://127.0.0.1:${address.port}/api/connectors/research`;
const headers = { 'content-type': 'application/json', 'x-fixture-host': 'local', 'x-fixture-role': 'operator' };
try {
  const pluginUrl = root + '/engines/codex/plugin-access';
  assert.equal((await fetch(pluginUrl, { headers })).status, 503);
  let discoveries = 0;
  engine.intelPlugins = createIntelPluginAccess(async () => {
    discoveries++;
    return { owner: 'a'.repeat(64), items: [{ id: 'connector_reports', name: 'Reports', readTools: 2 }] };
  }, path.join(temp, 'intel-access.json'));
  assert.equal((await fetch(pluginUrl)).status, 401);
  const rejected = { ...headers, authorization: 'Bearer gek_v1.fixture' };
  assert.equal((await fetch(pluginUrl + '?catalog=1', { headers: rejected })).status, 403);
  assert.equal((await fetch(pluginUrl, { method: 'POST', headers: rejected, body: '{"enabled":false}' })).status, 403);
  const initial = await fetch(pluginUrl, { headers });
  assert.equal(initial.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await initial.json(), {enabled:false, count:0});
  assert.equal((await fetch(pluginUrl + '?catalog=all', { headers })).status, 400);
  assert.equal(discoveries, 0);
  const list = await (await fetch(pluginUrl + '?catalog=1', { headers })).json();
  assert.equal(discoveries, 1);
  assert.ok(list.ticket && !('owner' in list));
  const save = (input:unknown) => fetch(pluginUrl, { method:'POST', headers, body:JSON.stringify(input) });
  const optIn = { enabled: true, selected:['connector_reports'], ticket:list.ticket };
  assert.equal((await save({ ...optIn, config: { enabled:true } })).status, 400);
  assert.equal((await save({ ...optIn, selected: ['connector_foreign'] })).status, 409);
  assert.deepEqual(await (await save(optIn)).json(), {enabled:true,count:1});
  assert.deepEqual(await (await save({enabled:false})).json(), {enabled:false,count:0});
  assert.equal((await save(optIn)).status, 409);
  assert.equal((await fetch(`${root}/image?url=https://example.com/photo.jpg`)).status, 401);
  assert.equal((await fetch(`${root}/image?url=https://example.com/photo.jpg`, { headers: { ...headers, authorization: 'Bearer gek_v1.fixture' } })).status, 403);
  assert.equal((await fetch(`${root}/image?url=http://127.0.0.1/private`, { headers })).status, 422);
  assert.equal((await fetch(`${root}/image?url=javascript:alert`, { headers })).status, 422);
  // Speech has its own routes now (platform/speech); tests/speechRoutesAccess.test.ts holds the same checks for them.
  assert.equal((await fetch(`${root}/dictation`, { method: 'POST', headers, body: '{}' })).status, 404, 'the old address is gone');
  assert.equal((await fetch(`${root}/engines`)).status, 401);
  assert.equal((await fetch(`${root}/engines`, { headers: { ...headers, 'x-fixture-role': 'agent' } })).status, 403);
  assert.equal((await fetch(`${root}/engines`, { headers: { ...headers, authorization: 'Bearer gek_v1.fixture' } })).status, 403);
  const status = await fetch(`${root}/engines`, { headers }); assert.equal(status.status, 200); assert.equal(status.headers.get('cache-control'), 'no-store');
  const scoped = await fetch(`${root}/engines?engine=codex&refresh=1`, { headers });
  assert.equal(scoped.status, 200); assert.deepEqual((await scoped.json()).engineIds, ['codex']);
  assert.equal((await fetch(`${root}/engines?engine=arbitrary`, { headers })).status, 400);
  assert.equal((await fetch(`${root}/engines?engine=codex&refresh=anything`, { headers })).status, 400);
  assert.equal((await fetch(`${root}/engines?engine=codex`, { headers: { ...headers, authorization: 'Bearer gek_v1.fixture' } })).status, 403);
  assert.equal(invocations, 0); assert.equal(logins, 0);
  assert.equal((await fetch(`${root}/plugins`, { headers: { ...headers, authorization: 'Bearer gek_v1.fixture' } })).status, 403);
  assert.equal((await fetch(`${root}/plugins`, { method: 'POST', headers, body: JSON.stringify({ name: 'Unsafe', url: 'http://remote.example/mcp' }) })).status, 400);
  assert.equal((await fetch(`${root}/plugins`, { method: 'POST', headers, body: JSON.stringify({ name: 'Command', url: 'https://example.invalid/mcp', command: '/bin/sh' }) })).status, 400);
  const registration = await fetch(`${root}/plugins`, { method: 'POST', headers, body: JSON.stringify({ name: 'Synthetic bridge', url: 'https://example.invalid/mcp' }) }); assert.equal(registration.status, 200); const added = await registration.json(); assert.equal(added.servers[0].connected, false); assert.equal(added.tools.length, 0);
  assert.equal((await fetch(`${root}/plugin-approvals/expired`, { method: 'POST', headers: { ...headers, 'x-fixture-role': 'agent' }, body: '{"allow":true}' })).status, 403);
  assert.equal((await fetch(`${root}/plugin-approvals/expired`, { method: 'POST', headers, body: '{"allow":true}' })).status, 400);
  let question: ResearchQuestion | undefined; const asking = service.questions.ask([{ id: 'scope', header: 'Scope', question: 'Synthetic scope?', options: null }], new AbortController().signal, item => { question = item; });
  const answers = JSON.stringify({ scope: { answers: ['Brief'] } });
  assert.equal((await fetch(`${root}/questions/${question!.id}`, { method: 'POST', headers: { ...headers, authorization: 'Bearer gek_v1.fixture' }, body: answers })).status, 403);
  assert.equal((await fetch(`${root}/questions/${question!.id}`, { method: 'POST', headers, body: answers })).status, 200); assert.deepEqual(await asking, { scope: { answers: ['Brief'] } });
  assert.equal((await fetch(`${root}/questions/${question!.id}`, { method: 'POST', headers, body: answers })).status, 400);
  assert.equal((await fetch(`${root}/engines/codex/login`, { method: 'POST', headers, body: JSON.stringify({ command: 'shell' }) })).status, 400);
  const login = await fetch(`${root}/engines/codex/login`, { method: 'POST', headers, body: '{}' }); assert.equal(login.status, 200); assert.equal(logins, 1);
  assert.equal((await fetch(`${root}/engines/arbitrary/login`, { method: 'POST', headers, body: '{}' })).status, 400);
  assert.equal((await fetch(`${root}/engines/codex/connection`, { method: 'POST', headers: { ...headers, authorization: 'Bearer gek_v1.fixture' }, body: '{"enabled":false}' })).status, 403);
  assert.equal(disabled, false, 'agent keys cannot disconnect operator engines');
  assert.equal((await fetch(`${root}/engines/codex/connection`, { method: 'POST', headers, body: '{"enabled":false,"logout":true}' })).status, 400);
  const disconnected = await fetch(`${root}/engines/codex/connection`, { method: 'POST', headers, body: '{"enabled":false}' });
  assert.equal(disconnected.status, 200);
  assert.deepEqual(await disconnected.json(), { enabled: false });
  assert.equal(logins, 1, 'disconnect does not replace native account credentials');
  assert.equal((await (await fetch(`${root}/engines?engine=codex`, { headers })).json()).engines[0].disabled, true, 'connection changes invalidate warm model discovery');
  assert.equal((await fetch(`${root}/engines/codex/connection`, { method: 'POST', headers, body: '{"enabled":true}' })).status, 200);
  const request = { requestKey: 'route-fixture-stable-01', engine: 'codex', model: 'fixture', question: 'Shipping?', scope: {
    providers: ['x'], dateFrom: '2026-09-27', dateTo: '2026-09-27', allowExternalProcessing: true } };
  const response = await fetch(`${root}/run`, { method: 'POST', headers, body: JSON.stringify(request) });
  assert.equal(response.status, 200); assert.match(response.headers.get('content-type') || '', /ndjson/);
  const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(events[0].type, 'started'); assert.equal(events.at(-1).state, 'completed'); assert.equal(invocations, 1);
  const duplicate = await fetch(`${root}/run`, { method: 'POST', headers, body: JSON.stringify(request) }); assert.equal(duplicate.status, 409); assert.equal(invocations, 1);
  const invalid = await fetch(`${root}/run`, { method: 'POST', headers, body: JSON.stringify({ ...request, requestKey: 'bad' }) }); assert.equal(invalid.status, 400);
} finally { await service.dispose(); await plugins.dispose(); await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); rmSync(temp, { recursive: true, force: true }); }
assert.equal(disposed, true);
console.log('External research operator-only routes, native login validation, NDJSON, no read-path provider mutation and replay rejection passed.');
