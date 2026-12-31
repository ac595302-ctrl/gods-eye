import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import express from 'express';
import { AgentSessionHost } from '../src/features/ask-ai/server/agentSessions/agentSessionHost';
import { registerAgentSessionRoutes } from '../src/features/ask-ai/server/agentSessions/routes';

// Every route of the agent chats belongs to the person at this computer: no agent key, and no route without the checks.
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-routes-')));
const home = path.join(base, 'home'), project = path.join(home, 'code/site'); fs.mkdirSync(project, { recursive: true }); fs.writeFileSync(path.join(project, 'page.js'), 'x\n');
const host = new AgentSessionHost({ engines: [{ id: 'codex' }, { id: 'opencode' }], status: async engine => ({ id: engine, installed: true, authenticated: true, models: [] }), dataRoot: path.join(base, 'app'), sessionRoot: path.join(base, 'native'), home,
  drivers: { codex: async () => { throw new Error('No engine starts in this test.'); } } });
const app = express(); app.use(express.json());
const routes: Array<{ method: string; path: string }> = [];
for (const method of ['get', 'post', 'patch', 'delete'] as const) { const own = app[method].bind(app) as (...args: unknown[]) => unknown; (app as unknown as Record<string, unknown>)[method] = (place: string, ...rest: unknown[]) => { if (rest.length) routes.push({ method, path: place }); return own(place, ...rest); }; }
registerAgentSessionRoutes(app, { host, requireRead: (req, res, next) => req.get('x-read') ? next() : void res.status(401).end(), requireMutation: (req, res, next) => req.get('x-change') ? next() : void res.status(401).end(), assertOperator: actor => { if (!(actor as express.Request).get('x-person')) throw new Error('not the person'); } });
const server = http.createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(async () => { server.closeAllConnections(); server.close(); await host.dispose(); fs.rmSync(base, { recursive: true, force: true }); });
const person = { 'x-read': '1', 'x-change': '1', 'x-person': '1', 'Content-Type': 'application/json' };
const call = async (method: string, route: string, body?: unknown, headers: Record<string, string> = person) => { const response = await fetch(`${origin}/api/agent-sessions/codex${route}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: response.status, value: await response.json().catch(() => null) as any }; };
const id = '00000000-0000-4000-8000-000000000000';
const concrete = (route: string) => route.replace(':engine(codex|opencode)', 'codex').replace(':project', id).replace(':replyId', id).replace(':terminal', id).replace(':id', id);

test('each route needs the read or change check, the person, and refuses an agent key', async () => {
  assert.ok(routes.length >= 24);
  for (const route of routes) {
    const ask = (headers: Record<string, string>) => fetch(`${origin}${concrete(route.path)}`, { method: route.method.toUpperCase(), headers }).then(async response => { await response.body?.cancel(); return response.status; });
    assert.equal(await ask({}), 401, `${route.method} ${route.path}`);
    if (route.method !== 'get') assert.equal(await ask({ 'x-read': '1', 'x-person': '1' }), 401, `${route.method} ${route.path} needs the change check`);
    assert.equal(await ask({ 'x-read': '1', 'x-change': '1' }), 403, `${route.method} ${route.path} needs the person`);
    assert.equal(await ask({ ...person, Authorization: 'Bearer gek_v1.some-agent-key' }), 403, `${route.method} ${route.path} refuses an agent key`);
  }
});

test('projects, chats and choices go through the checks of the host, in plain words', async () => {
  for (const folder of ['/', home, path.join(base, 'app'), '../x', '', 5, undefined]) { const refused = await call('POST', '/projects', { path: folder }); assert.equal(refused.status, 400, String(folder)); assert.match(refused.value.error, /^[A-Z][^{}]+\.$/); }
  const added = await call('POST', '/projects', { path: '~/code/site' }); assert.equal(added.status, 201); assert.deepEqual([added.value.name, added.value.path], ['site', project]); assert.match(added.value.copyOff, /git repository/);
  assert.deepEqual((await call('GET', '/projects/folders?path=' + encodeURIComponent('~/code/'))).value.folders, [{ name: 'site', path: project }]);
  assert.equal((await call('POST', '/sessions', { access: 'full' })).status, 400);
  assert.equal((await call('POST', '/sessions', { projectId: added.value.id, access: 'copy' })).status, 409);
  const chat = await call('POST', '/sessions', { projectId: added.value.id }); assert.equal(chat.status, 201); assert.equal(chat.value.access, 'read'); assert.equal(JSON.stringify(chat.value).includes('key'), false, 'the private folder of the chat is not sent');
  const place = `/sessions/${chat.value.id}`;
  assert.equal((await call('PATCH', place, { access: 'ask' })).value.access, 'ask'); assert.equal((await call('PATCH', place, { access: 'ask', root: '/' })).status, 400);
  assert.equal((await call('GET', `${place}/file?path=page.js`)).value.text, 'x\n'); assert.equal((await call('GET', `${place}/file?path=..%2F..%2F..%2Fapp`)).status, 403);
  assert.equal((await call('POST', `${place}/reply/${id}`, { decision: 'approve' })).status, 404); assert.equal((await call('POST', `${place}/reply/${id}`, { decision: 'acceptForSession' })).status, 400);
  assert.deepEqual((await call('GET', `${place}/review`)).value.files, []);
  const list = (await call('GET', '/sessions?search=new')).value; assert.equal(list.sessions.length, 1); assert.equal(list.projects[0].id, added.value.id);
  assert.equal((await fetch(`${origin}/api/agent-sessions/another/sessions`, { headers: person })).status, 404);
  assert.equal((await call('DELETE', place)).status, 200); assert.equal((await call('GET', place)).status, 404);
});

test('the event stream starts with the state, carries the list, and lets go when the view closes', async () => {
  const chat = (await call('POST', '/sessions', {})).value, owner = new AbortController();
  const response = await fetch(`${origin}/api/agent-sessions/codex/sessions/${chat.id}/events`, { headers: person, signal: owner.signal }); assert.match(response.headers.get('content-type')!, /event-stream/);
  const reader = response.body!.getReader(), decoder = new TextDecoder(); let text = '';
  const wait = async (part: string) => { while (!text.includes(part)) { const next = await reader.read(); assert.ok(!next.done); text += decoder.decode(next.value); } };
  await wait('"type":"turn"'); await call('PATCH', `/sessions/${chat.id}`, { title: 'Weather page' }); await wait('"title":"Weather page"');
  const watchers = (host as unknown as { watchers: Set<unknown> }).watchers; assert.equal(watchers.size, 1);
  owner.abort(); await reader.read().catch(() => undefined); for (let index = 0; index < 100 && watchers.size; index++) await new Promise(resolve => setTimeout(resolve, 5)); assert.equal(watchers.size, 0);
  assert.equal((await call('GET', `/sessions/${id}/events`)).status, 404);
});
