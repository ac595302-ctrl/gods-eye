import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { AgentLinks, codexSetting, jsonSetting } from '../src/features/external-apps/server/hub/agentLinks';
import { registerHubRoutes } from '../src/features/external-apps/server/hub/hubRoutes';
import { createSetupHelp, readHelpAnswer } from '../src/features/external-apps/server/hub/setupHelp';
import { looksLikeSecret, SETUP_GUIDES } from '../src/features/external-apps/shared/setupGuides';
import { desktopRequestGuard, isAgentRequest } from '../src/server/desktopRequestGuard';

// Links for other AI apps, setup help and the one door in the desktop guard. A throwaway home folder; no real settings
// file of this computer is read or written. All keys are SYNTHETIC.
process.env.GODS_EYE_VAULT_KEY ||= 'hub-agents-test-key-only-000000000000';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-agents-')), home = path.join(dir, 'home'), data = path.join(dir, 'data');

// ── The other app's settings file: one entry changes, every other line stays ─────────────────────────────────────
{
  const toml = 'model = "gpt"\n\n[mcp_servers.other]\ncommand = "x"\n\n[mcp_servers.gods-eye]\ncommand = "/old"\n[mcp_servers.gods-eye.env]\nA = "1"\n\n[profiles.fast]\nmodel = "mini"\n';
  const next = codexSetting(toml, '/new path/gods-eye-codex');
  assert.match(next, /\[mcp_servers\.other\]\ncommand = "x"/); assert.match(next, /\[profiles\.fast\]\nmodel = "mini"/); assert.doesNotMatch(next, /\/old|A = "1"/);
  assert.equal(next.match(/\[mcp_servers\.gods-eye\]/g)?.length, 1);
  assert.equal(codexSetting(next, null).includes('gods-eye'), false);
  assert.equal(codexSetting('', '/a'), '[mcp_servers.gods-eye]\ncommand = "/a"\n');
  const claude = JSON.parse(jsonSetting('{\n    "theme": "dark",\n    "mcpServers": {"files": {"command": "f"}}\n}', 'mcpServers', '/a b')!);
  assert.deepEqual(claude, { theme: 'dark', mcpServers: { files: { command: 'f' }, 'gods-eye': { command: '/a b', args: [] } } });
  assert.match(jsonSetting('{\n    "theme": "dark"\n}', 'mcpServers', '/a')!, /^\{\n {4}"theme"/, 'the file keeps its own spacing');
  assert.equal(jsonSetting('{ // my notes\n "a": 1 }', 'mcp', '/a'), null, 'a file with notes is never written');
  assert.deepEqual(JSON.parse(jsonSetting('', 'mcp', '/a')!).mcp['gods-eye'], { type: 'local', command: ['/a'], enabled: true });
}

// ── Adding, allowing and stopping an app ─────────────────────────────────────────────────────────────────────────
const store = new ConnectorStore(path.join(dir, 'connectors.sqlite'));
const bridge = path.join(dir, "it's/bridge.cjs");
const agents = new AgentLinks({ store, places: { data, home, node: '/Apps/God’s Eye/node', bridge, port: () => 3467, platform: 'darwin' } });
const claudeFile = path.join(home, 'Library/Application Support/Claude/claude_desktop_config.json');
fs.mkdirSync(path.dirname(claudeFile), { recursive: true }); fs.writeFileSync(claudeFile, '{"theme":"dark"}', { mode: 0o600 });
{
  assert.deepEqual(agents.states().map(state => [state.app, state.installed, state.added]), [['claude', true, false], ['grok', false, false], ['codex', false, false], ['gemini', false, false], ['opencode', false, false]]);
  assert.throws(() => agents.add('claude', true), /no link program/); assert.equal(fs.readFileSync(claudeFile, 'utf8'), '{"theme":"dark"}', 'a copy without the link program changes no setting');
  fs.mkdirSync(path.dirname(bridge)); fs.writeFileSync(bridge, '');
  const added = agents.add('claude', true);
  assert.equal(added.added, true); assert.deepEqual([added.read, added.prepare, added.send], [true, true, false], 'reading and preparing to start with; sending only when the person turns it on');
  assert.equal(JSON.parse(fs.readFileSync(claudeFile, 'utf8')).theme, 'dark');
  assert.equal(fs.readFileSync(`${claudeFile}.before-gods-eye`, 'utf8'), '{"theme":"dark"}', 'the file as it was is kept once');
  const starter = fs.readFileSync(path.join(data, 'agents/gods-eye-claude'), 'utf8'), key = fs.readFileSync(path.join(data, 'agents/claude.key'), 'utf8');
  assert.match(key, /^gek_v1\.[0-9a-f]{32}\.[A-Za-z0-9_-]{43}$/);
  assert.doesNotMatch(starter, /gek_v1/); assert.doesNotMatch(fs.readFileSync(claudeFile, 'utf8'), /gek_v1/, 'the key is in neither the starter nor the other app’s file');
  assert.doesNotMatch(JSON.stringify(agents.states()), /gek_v1/);
  assert.match(starter, /http:\/\/127\.0\.0\.1:3467/); assert.ok(starter.includes(`it'\\''s/bridge.cjs'`), 'a quote in a folder name cannot end the command');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(data, 'agents/claude.key')).mode & 0o777, 0o600);
  assert.deepEqual(store.authenticateAgentKey(key), { kind: 'agent', grantScope: 'agent:claude', agentLabel: 'Claude' });

  agents.setPermissions('claude', { read: true, prepare: false, send: true });
  assert.deepEqual(agents.permissions('claude'), { read: true, prepare: false, send: true });
  assert.equal(store.getGrant('agent:claude', 'godseye', 'godseye.reports.write'), null);
  assert.equal(store.getGrant('agent:codex', 'godseye', 'godseye.memory.read'), null, 'one app’s choice is not another’s');

  store.appendAudit({ at: new Date().toISOString(), principal: { kind: 'agent', grantScope: 'agent:claude' }, connectorId: 'godseye', operationId: 'godseye.memory.search', kind: 'read', outcome: 'completed' });
  store.appendAudit({ at: new Date(Date.now() + 5).toISOString(), principal: { kind: 'agent', grantScope: 'agent:claude' }, connectorId: 'godseye', operationId: 'godseye.reports.draft', kind: 'write', outcome: 'not_granted' });
  assert.deepEqual(agents.activity().map(entry => entry.text), ['Claude asked for something you do not allow', 'Claude searched your Memory']);

  // Adding again makes a new key and ends the old one; a moved release writes the starter again.
  agents.add('claude', true); assert.equal(store.authenticateAgentKey(key), null);
  fs.rmSync(path.join(data, 'agents/gods-eye-claude')); agents.refresh(); assert.ok(fs.existsSync(path.join(data, 'agents/gods-eye-claude')));
  const second = fs.readFileSync(path.join(data, 'agents/claude.key'), 'utf8');
  agents.stopAll();
  assert.equal(store.authenticateAgentKey(second), null); assert.equal(fs.existsSync(path.join(data, 'agents/claude.key')), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(claudeFile, 'utf8')), { theme: 'dark', mcpServers: {} });

  const open = path.join(home, '.config/opencode'); fs.mkdirSync(open, { recursive: true }); fs.writeFileSync(path.join(open, 'opencode.jsonc'), '{\n  // mine\n  "theme": "x"\n}');
  assert.throws(() => agents.add('opencode', true), /paste it yourself/); assert.equal(store.listAgentKeys().some(entry => !entry.revokedAt), false, 'nothing was made for a file that could not be written');
  assert.equal(agents.add('opencode', false).setting.includes('gods-eye-opencode'), true, 'the setting can be copied instead');
}

// ── The desktop door: two requests with an agent key, nothing else ───────────────────────────────────────────────
{
  const bearer = `Bearer gek_v1.${'a'.repeat(32)}.${'b'.repeat(43)}`, request = (method: string, at: string, headers: Record<string, string> = { authorization: bearer }) => isAgentRequest({ method, path: at, headers });
  assert.equal(request('POST', '/connectors/invoke'), true);
  assert.equal(request('GET', '/connectors/approvals/approval_00000000-0000-4000-8000-000000000000/status'), true);
  for (const [method, at] of [['GET', '/connectors/invoke'], ['POST', '/connectors/invoke/x'], ['GET', '/connectors/approvals'], ['POST', '/connectors/agent-keys'], ['GET', '/hub/inbox'], ['POST', '/hub/send']]) assert.equal(request(method, at), false, `${method} ${at} stays closed`);
  assert.equal(request('POST', '/connectors/invoke', { authorization: bearer, origin: 'https://page.example' }), false, 'a web page never uses this door');
  assert.equal(request('POST', '/connectors/invoke', { authorization: bearer, 'sec-fetch-site': 'cross-site' }), false);
  assert.equal(request('POST', '/connectors/invoke', { authorization: 'Bearer something' }), false);
}

// ── Setup help: the steps and the question only, never a key ─────────────────────────────────────────────────────
{
  for (const secret of ['abcd efgh ijkl mnop', 'is it QWER tyui opas dfgh then', 'my key is xoxb-12345678901-abcdef', '123456789:AAabcdefghijklmnopqrstuvwxyz012345', 'it says MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcdE.abcdefghijklmnopqrstuvwxyz0123']) assert.equal(looksLikeSecret(secret), true, secret);
  for (const words of ['Google says the setting you are looking for is not available for your account', 'What is 2-Step Verification?', 'I do not see the Bot page in my app, where is it', 'this step does that thing when I open it', 'what does this step open']) assert.equal(looksLikeSecret(words), false, words);
  let seen: any = null;
  const engine = { run: async (options: any) => { seen = options; return 'Here it is: {"answer":"Press Generate.","openStep":2}'; } };
  const ready = { id: 'codex', models: [{ id: 'm', efforts: ['low'] }] };
  const help = createSetupHelp(() => ({ status: async () => ({ engines: [ready as any] }), engine: () => engine as any }));
  const signal = new AbortController().signal, ask = (question: string) => help({ app: 'gmail', step: 2, question, engine: 'codex', model: 'm', effort: 'low' }, signal);
  await assert.rejects(ask('abcd efgh ijkl mnop'), /It was not sent/); assert.equal(seen, null);
  await ask('Where do I press?').then(answer => {
    assert.deepEqual(answer, { answer: 'Press Generate.', openStep: 2 });
    assert.deepEqual(seen.tools, []); assert.equal(seen.allowNativeWebSearch, undefined); assert.equal(JSON.parse(seen.prompt).steps.length, SETUP_GUIDES.gmail.steps.length);
  }, error => assert.match(error.message, /not ready/));
  assert.deepEqual(readHelpAnswer('Press the blue button.', 4), { answer: 'Press the blue button.' });
  assert.deepEqual(readHelpAnswer('{"answer":"x","openStep":9}', 4), { answer: 'x' });
  // A question about every app may open one app's steps; a step number means nothing there, and an invented app opens nothing.
  assert.deepEqual(readHelpAnswer('{"answer":"Use Discord.","openApp":"discord","openStep":2}', 0), { answer: 'Use Discord.', openApp: 'discord' });
  assert.deepEqual(readHelpAnswer('{"answer":"x","openApp":"nothing"}', 0), { answer: 'x' });
  assert.deepEqual(readHelpAnswer('{"answer":"x","openApp":"discord"}', 4), { answer: 'x' }, 'inside one app the answer stays with that app');
}

// ── The routes: the person's own; keys go in and never come out ──────────────────────────────────────────────────
{
  const app = express(), connected: any[] = [], drafted: any[] = [];
  app.use('/api', desktopRequestGuard('window-session'));
  const owner = '00000000-0000-4000-8000-000000000006', other = '00000000-0000-4000-8000-000000000007';
  const calls: unknown[] = [];
  const hub = {
    state: () => ({ owner }),
    groups: async () => { calls.push('places'); return []; },
    messages: async () => { calls.push('messages'); return {}; },
    send: async (...args: unknown[]) => { calls.push(args); return {}; },
    setRoute: (...args: unknown[]) => { calls.push(args); return {}; },
    markRead: (input: unknown) => { calls.push(input); return {}; },
    connect: async (name: string, input: any) => { connected.push([name, input]); return { account: 'desk-bot' }; }, states: () => [], inbox: () => ({ rows: [] }) } as any;
  registerHubRoutes(app, { read: (_req, _res, next) => next(), mutate: (_req, _res, next) => next(), hub: () => hub, agents: () => agents, connectGmail: async () => { throw Object.assign(new Error('secret detail'), { status: 500 }); }, disconnectGmail: async () => {}, connectBluesky: async account => ({ account }), disconnectBluesky: async () => {}, draft: async (input: any) => { drafted.push(input); return { text: 'A draft.' }; }, help: async () => ({ answer: 'x' }) });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const at = `http://127.0.0.1:${(server.address() as any).port}`, session = { 'x-gods-eye-desktop': 'window-session', 'content-type': 'application/json' };
  const call = (route: string, init: RequestInit = {}) => fetch(at + route, { ...init, headers: { ...session, ...init.headers as any } });
  assert.equal((await fetch(`${at}/api/hub/inbox`)).status, 401, 'no window session, no answer');
  assert.equal((await call('/api/hub/inbox', { headers: { authorization: `Bearer gek_v1.${'a'.repeat(32)}.${'b'.repeat(43)}` } })).status, 403, 'an agent key reads no inbox');
  assert.equal((await call('/api/hub/inbox')).status, 200);
  const post = (action: string, body: object) => call('/api/hub/' + action, { method: 'POST', body: JSON.stringify(body) });
  assert.equal((await call('/api/hub/places/discord?owner=' + other)).status, 409);
  assert.equal((await call('/api/hub/messages/discord/c1')).status, 400);
  assert.equal((await call('/api/hub/messages/discord/c1?owner=' + other)).status, 409);
  const message = { app: 'discord', placeId: 'c1', text: 'Synthetic' };
  const route = { feed: false, memory: true, notify: false };
  assert.equal((await post('send', message)).status, 400);
  assert.equal((await post('route/discord/c1', route)).status, 400);
  assert.equal((await post('read', { all: true })).status, 400);
  assert.deepEqual(calls, [], 'no unbound request reached the owner');
  assert.deepEqual(await (await call('/api/hub/places/discord')).json(), { groups: [], owner });
  assert.equal((await call('/api/hub/messages/discord/c1?owner=' + owner)).status, 200);
  assert.equal((await post('send', { ...message, owner })).status, 200);
  assert.equal((await post('route/discord/c1', { ...route, owner })).status, 200);
  assert.equal((await post('read', { all: true, owners: { discord: owner } })).status, 200);
  assert.deepEqual(calls, ['places', 'messages', ['discord', { placeId: 'c1', text: 'Synthetic' }, owner], ['discord', 'c1', route, owner], { all: true, owners: { discord: owner } }]);
  const reply = await call('/api/hub/connect', { method: 'POST', body: JSON.stringify({ app: 'discord', token: 'synthetic-discord-token' }) });
  assert.equal(reply.status, 200); assert.doesNotMatch(await reply.text(), /synthetic-discord-token/); assert.deepEqual(connected, [['discord', { token: 'synthetic-discord-token' }]]);
  const failed = await call('/api/hub/connect', { method: 'POST', body: JSON.stringify({ app: 'gmail', account: 'a@example.org', token: 'abcd efgh ijkl mnop' }) });
  assert.equal(failed.status, 500); assert.doesNotMatch(await failed.text(), /secret detail/, 'an unexpected error shows no detail');
  assert.equal((await call('/api/hub/connect', { method: 'POST', body: JSON.stringify({ app: 'discord', token: 'x' }) })).status, 400);
  // "Help me write" gives words back to the write box; it has no way to send them.
  const ask = { engine: 'codex', model: 'model-a', effort: 'low', app: 'discord', notes: 'Say yes.', message: { from: 'Sample Person', text: 'Is 19:05 right?' } };
  assert.deepEqual(await (await call('/api/hub/draft', { method: 'POST', body: JSON.stringify(ask) })).json(), { text: 'A draft.' });
  assert.deepEqual(drafted, [ask]); assert.equal(connected.length, 1);
  assert.equal((await call('/api/hub/draft', { method: 'POST', body: JSON.stringify({ ...ask, send: true }) })).status, 400, 'nothing but words can be asked for');
  assert.equal((await call('/api/hub/draft', { method: 'POST', body: JSON.stringify(ask), headers: { authorization: `Bearer gek_v1.${'a'.repeat(32)}.${'b'.repeat(43)}` } })).status, 403);
  server.close();
}
// Gemini: the app and the terminal command read different files, so both hold the setting and both lose it.
{
  const files = ['.gemini/config/mcp_config.json', '.gemini/settings.json'].map(file => path.join(home, file));
  fs.mkdirSync(path.dirname(files[0]!), { recursive: true }); fs.writeFileSync(files[0]!, ''); fs.writeFileSync(files[1]!, '{"ui":{"theme":"dark"}}');
  assert.equal(agents.add('gemini', true).added, true);
  for (const file of files) assert.match(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers['gods-eye'].command, /gods-eye-gemini$/);
  agents.remove('gemini');
  assert.equal(JSON.parse(fs.readFileSync(files[1]!, 'utf8')).ui.theme, 'dark'); for (const file of files) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /gods-eye/);
}
// Grok in a terminal window: its other settings stay, and the test of the link starts the real starter.
{
  const file = path.join(home, '.grok/config.toml'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '[ui]\ntheme = "dark"\n');
  const real = new AgentLinks({ store, places: { data, home, node: process.execPath, bridge, port: () => 3467, platform: 'darwin' } });
  assert.throws(() => real.check('grok'), /Add God’s Eye to Grok first/);
  const grok = real.add('grok', true);
  assert.deepEqual([grok.added, grok.types, grok.opens], [true, 'grok', undefined]);
  assert.match(fs.readFileSync(file, 'utf8'), /\[ui\]\ntheme = "dark"\n\n\[mcp_servers\.gods-eye\]\ncommand = /);
  if (process.platform !== 'win32') {
    fs.writeFileSync(bridge, `require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const ask=JSON.parse(line);if(ask.method==='tools/list')console.log(JSON.stringify({jsonrpc:'2.0',id:ask.id,result:{tools:[1,2,3]}}));});`);
    assert.deepEqual(await real.check('grok'), { actions: 3 });
    fs.writeFileSync(bridge, 'process.exit(1)');
    await assert.rejects(real.check('grok'), /did not answer/);
  }
  assert.throws(() => real.open('grok'), /not found on this computer/);
  real.remove('grok'); assert.equal(fs.readFileSync(file, 'utf8'), '[ui]\ntheme = "dark"\n');
}
store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log('hub agents ok');
process.exit(0);
