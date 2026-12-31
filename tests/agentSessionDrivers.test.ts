import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { after, test } from 'node:test';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { openCodexDriver } from '../src/features/ask-ai/server/agentSessions/codexAgentDriver';
import { openOpenCodeDriver } from '../src/features/ask-ai/server/agentSessions/openCodeAgentDriver';
import type { AgentAskVerdict, AgentDriverContext } from '../src/features/ask-ai/server/agentSessions/agentDriver';
import type { AgentAccess } from '../src/features/ask-ai/server/agentSessions/agentPermissions';
import type { AgentEvent, AgentFileChange, AgentUsage } from '../src/shared/agentSessions';

// Both drivers against a fake engine that speaks the recorded protocol (codex-cli 0.179.0-alpha.5.1, opencode 1.18.30).
// No real engine, no account and no model is used.
type Json = Record<string, any>;
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-drivers-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const root = path.join(base, 'project'), outside = path.join(base, 'outside'), native = path.join(base, 'native');
for (const folder of [root, outside, native]) fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(path.join(root, 'page.js'), 'one\n'); fs.writeFileSync(path.join(native, 'auth.json'), 'never read by the app');
let count = 0;
const tool = { name: 'memory_search', description: 'Search', inputSchema: { type: 'object' } };
function bench(engine: 'codex' | 'opencode', mode: AgentAccess['mode'], place: string | null = root, holdsCommands = false) {
  const asked: Array<{ request: AgentAskVerdict; files: readonly AgentFileChange[] }> = [], refused: string[] = [], events: AgentEvent[] = [], usage: AgentUsage[] = [], calls: unknown[] = [], threads: string[] = [];
  const state: { answer: (request: AgentAskVerdict) => Promise<boolean> } = { answer: async () => true };
  const directory = path.join(base, `chat-${++count}`); fs.mkdirSync(directory);
  const context: AgentDriverContext = { engine, directory, access: { mode, root: place, readRoots: [], holdsCommands }, title: 'Night colours', tools: [tool], instructions: 'Plain words.', hooks: { emit: batch => events.push(...batch), ask: (request, files) => { asked.push({ request, files }); return state.answer(request); },
    refused: (what, why) => refused.push(`${what}: ${why}`), question: async questions => ({ [questions[0].id]: ['Soft'] }), callTool: async (name, input) => { calls.push([name, input]); return { found: 1 }; }, threadId: id => threads.push(id), usage: next => usage.push(next) } };
  return { context, asked, refused, events, usage, calls, threads, state };
}
const turn = (extra: Json = {}) => ({ text: 'Make it softer', model: 'model-x', effort: 'medium', mode: 'default' as const, files: [], signal: new AbortController().signal, ...extra });
const until = async (check: () => boolean) => { for (let index = 0; index < 400; index++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 5)); } assert.fail('The fake engine did not reach the state.'); };

class FakeCodex extends EventEmitter {
  readonly stdout = new PassThrough(); readonly stderr = null; exitCode: number | null = null; signalCode: string | null = null;
  readonly stdin: Writable; readonly sent: Json[] = []; readonly replies = new Map<number, Json>();
  private buffer = '';
  constructor(readonly options: SpawnOptions, readonly args: string[], private readonly change: (method: string, result: Json) => Json = (_method, result) => result) {
    super();
    this.stdin = new Writable({ write: (chunk, _encoding, next) => { this.buffer += chunk; for (let at = this.buffer.indexOf('\n'); at >= 0; at = this.buffer.indexOf('\n')) { const line = JSON.parse(this.buffer.slice(0, at)); this.buffer = this.buffer.slice(at + 1); this.take(line); } next(); } });
  }
  write(message: Json) { this.stdout.write(`${JSON.stringify(message)}\n`); }
  notify(method: string, params: Json) { this.write({ method, params: { threadId: 'thr', turnId: 'turn-1', ...params } }); }
  ask(id: number, method: string, params: Json) { this.write({ id, method, params: { threadId: 'thr', turnId: 'turn-1', ...params } }); }
  kill() { if (this.exitCode === null) { this.exitCode = 0; queueMicrotask(() => this.emit('close', 0)); } return true; }
  private take(message: Json) {
    if (!message.method) { this.replies.set(message.id, message); return; }
    this.sent.push(message);
    if (message.id === undefined) return;
    const { params } = message, profile = params?.permissions;
    const opened = { thread: { id: 'thr' }, cwd: params?.cwd, runtimeWorkspaceRoots: params?.runtimeWorkspaceRoots, approvalPolicy: params?.approvalPolicy, approvalsReviewer: params?.approvalsReviewer, activePermissionProfile: { id: profile }, sandbox: { type: profile?.endsWith('copy') ? 'workspaceWrite' : 'readOnly', networkAccess: false } };
    const results: Record<string, Json> = { initialize: {}, 'account/read': { account: { type: 'chatgpt', email: 'person@example.test' } }, 'permissionProfile/list': { data: [{ id: 'gods-eye-chat-read', allowed: true }, { id: 'gods-eye-chat-copy', allowed: true }] }, 'thread/start': opened, 'thread/resume': opened, 'turn/start': { turn: { id: 'turn-1' } } };
    const result = this.change(message.method, results[message.method] ?? {});
    queueMicrotask(() => this.write({ id: message.id, result }));
  }
}
async function codex(mode: AgentAccess['mode'], options: { place?: string | null; change?: (method: string, result: Json) => Json; threadId?: string } = {}) {
  const kit = bench('codex', mode, options.place === undefined ? root : options.place); let fake!: FakeCodex;
  if (options.threadId) kit.context.threadId = options.threadId;
  const opening = openCodexDriver(kit.context, { nativeCodexHome: native, home: path.join(base, 'home'), processFactory: (_command, args, spawn) => { fake = new FakeCodex(spawn, args, options.change); return fake as unknown as ChildProcess; } });
  return { ...kit, driver: await opening, fake };
}
const sentOf = (fake: FakeCodex, method: string) => fake.sent.find(message => message.method === method)?.params as Json;

test('Codex starts with the exact limits of the chat, a linked sign-in and no setting that widens them', async () => {
  for (const [mode, profile, policy] of [['read', 'gods-eye-chat-read', 'never'], ['ask', 'gods-eye-chat-read', 'on-request'], ['copy', 'gods-eye-chat-copy', 'on-request']] as const) {
    const { fake, driver, context } = await codex(mode), start = sentOf(fake, 'thread/start');
    assert.deepEqual([start.permissions, start.approvalPolicy, start.approvalsReviewer, start.cwd, start.runtimeWorkspaceRoots], [profile, policy, 'user', root, [root]]);
    assert.equal(start.sandbox, undefined); assert.doesNotMatch(JSON.stringify(fake.sent), /danger|full-access|fullAccess|bypass/i);
    assert.deepEqual(fake.args, ['app-server']);
    const env = fake.options.env as NodeJS.ProcessEnv; assert.equal(env.HOME, context.directory); assert.equal(env.CODEX_HOME, path.join(context.directory, 'codex-home'));
    assert.deepEqual(Object.keys(env).filter(name => /key|token|secret/i.test(name)), []);
    const link = path.join(env.CODEX_HOME!, 'auth.json'); assert.ok(fs.lstatSync(link).isSymbolicLink()); assert.equal(fs.readlinkSync(link), path.join(native, 'auth.json'));
    assert.match(fs.readFileSync(path.join(env.CODEX_HOME!, 'config.toml'), 'utf8'), new RegExp(`default_permissions = "${profile}"`));
    const done = driver.send(turn(), () => undefined); await until(() => Boolean(sentOf(fake, 'turn/start')));
    const run = sentOf(fake, 'turn/start'); assert.deepEqual([run.permissions, run.approvalPolicy, run.cwd, run.model, run.effort], [profile, policy, root, 'model-x', 'medium']);
    fake.notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } }); assert.deepEqual(await done, { state: 'completed' }); await driver.close();
  }
});

test('Codex: when the engine does not confirm the limits, no message is sent', async () => {
  const widened: Array<[string, (result: Json) => Json]> = [['policy', result => ({ ...result, approvalPolicy: 'never' })], ['reviewer', result => ({ ...result, approvalsReviewer: 'guardian' })], ['profile', result => ({ ...result, activePermissionProfile: { id: 'full' } })], ['no profile', result => ({ ...result, activePermissionProfile: null })],
    ['sandbox', result => ({ ...result, sandbox: { type: 'dangerFullAccess' } })], ['network', result => ({ ...result, sandbox: { type: 'workspaceWrite', networkAccess: true } })], ['folder', result => ({ ...result, cwd: '/' })], ['more folders', result => ({ ...result, runtimeWorkspaceRoots: [root, '/'] })]];
  for (const [name, change] of widened) await assert.rejects(codex('ask', { change: (method, result) => method === 'thread/start' ? change(result) : result }), { name: 'AgentDriverError', message: /did not confirm the limits/ }, name);
  await assert.rejects(codex('ask', { change: (method, result) => method === 'permissionProfile/list' ? { data: [] } : result }), /did not confirm the limits/);
  const resumed = await codex('read', { threadId: 'thr' }); assert.ok(sentOf(resumed.fake, 'thread/resume')); assert.equal(sentOf(resumed.fake, 'thread/resume').approvalPolicy, 'never'); await resumed.driver.close();
});

test('Codex: each request gets one bounded answer; a request of another chat, message or kind is refused without asking', async () => {
  const { fake, driver, asked, refused, state, events } = await codex('ask'), done = driver.send(turn(), () => undefined);
  await until(() => Boolean(sentOf(fake, 'turn/start')));
  fake.notify('turn/started', { turn: { id: 'turn-1' } });
  const change = (id: string, file: string) => fake.notify('item/started', { item: { id, type: 'fileChange', status: 'inProgress', changes: [{ path: file, kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-one\n+two' }] } });
  const answer = async (id: number) => { await until(() => fake.replies.has(id)); return fake.replies.get(id)!; };
  change('f1', path.join(root, 'page.js')); fake.ask(1, 'item/fileChange/requestApproval', { itemId: 'f1' });
  assert.deepEqual((await answer(1)).result, { decision: 'accept' }); assert.deepEqual(asked[0].files.map(file => [file.path, file.additions]), [[path.join(root, 'page.js'), 1]]);
  change('f2', path.join(outside, 'x')); fake.ask(2, 'item/fileChange/requestApproval', { itemId: 'f2' }); assert.deepEqual((await answer(2)).result, { decision: 'decline' });
  fake.ask(3, 'item/fileChange/requestApproval', { itemId: 'never-announced' }); assert.deepEqual((await answer(3)).result, { decision: 'decline' });
  fake.ask(4, 'item/commandExecution/requestApproval', { itemId: 'c1', command: 'npm run build', cwd: root, reason: 'needs more' }); assert.deepEqual((await answer(4)).result, { decision: 'decline' }, 'an unbounded command is never accepted: it would run without the sandbox');
  fake.ask(5, 'item/commandExecution/requestApproval', { itemId: 'c2', command: 'npm run build', cwd: root, additionalPermissions: { fileSystem: { write: [root] } } }); assert.deepEqual((await answer(5)).result, { decision: 'accept' });
  fake.ask(6, 'item/fileChange/requestApproval', { itemId: 'f1', threadId: 'another' }); assert.deepEqual((await answer(6)).result, { decision: 'decline' });
  fake.ask(7, 'item/fileChange/requestApproval', { itemId: 'f1', turnId: 'older' }); assert.deepEqual((await answer(7)).result, { decision: 'decline' });
  for (const [id, method] of [[8, 'item/permissions/requestApproval'], [9, 'mcpServer/elicitation/request'], [10, 'execCommandApproval'], [11, 'account/chatgptAuthTokens/refresh']] as const) { fake.ask(id, method, { permissions: {} }); assert.equal((await answer(id)).error.code, -32601, method); }
  fake.ask(12, 'item/tool/requestUserInput', { itemId: 'q', questions: [{ id: 'k', header: 'Key', question: 'Your password?', isSecret: true, options: [] }] }); assert.ok((await answer(12)).error, 'a password is never collected');
  fake.ask(13, 'item/tool/call', { tool: 'memory_search', arguments: { query: 'x' } }); assert.equal((await answer(13)).result.success, true);
  fake.ask(14, 'item/tool/call', { tool: 'send_mail', arguments: {} }); assert.ok((await answer(14)).error);
  // The yes came, but the file became a link to another place meanwhile: the answer is no.
  state.answer = async () => { fs.unlinkSync(path.join(root, 'page.js')); fs.symlinkSync(path.join(outside, 'x'), path.join(root, 'page.js')); return true; };
  fake.ask(15, 'item/fileChange/requestApproval', { itemId: 'f1' }); assert.deepEqual((await answer(15)).result, { decision: 'decline' });
  fs.unlinkSync(path.join(root, 'page.js')); fs.writeFileSync(path.join(root, 'page.js'), 'one\n');
  // The yes came after the message ended: the answer is no.
  let late!: (yes: boolean) => void; state.answer = () => new Promise(resolve => { late = resolve; });
  fake.ask(16, 'item/fileChange/requestApproval', { itemId: 'f1' }); await until(() => Boolean(late));
  fake.notify('item/completed', { item: { id: 'd1', type: 'dynamicToolCall', tool: 'memory_search', status: 'completed', arguments: {} } });
  fake.notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } }); await done; late(true);
  assert.deepEqual((await answer(16)).result, { decision: 'decline' });
  for (const reply of fake.replies.values()) if (reply.result?.decision) assert.ok(['accept', 'decline'].includes(reply.result.decision), 'never a lasting decision');
  assert.equal(refused.length, 6); assert.ok(!events.some(event => event.type === 'item' && event.item.kind === 'tool'), 'the app shows its own read tools once');
  await driver.close();
});

test('Codex: going back, adding to a message, stopping, usage and the allowance use the native calls', async () => {
  const { fake, driver, usage } = await codex('read'), started: string[] = [], done = driver.send(turn({ mode: 'plan' }), id => started.push(id));
  await until(() => started.length === 1); assert.equal(sentOf(fake, 'turn/start').collaborationMode.mode, 'plan');
  await driver.steer!('also this'); assert.equal(sentOf(fake, 'turn/steer').expectedTurnId, 'turn-1');
  fake.notify('thread/tokenUsage/updated', { tokenUsage: { total: { totalTokens: 90_000 }, last: { totalTokens: 36_000 }, modelContextWindow: 200_000 } });
  fake.write({ method: 'account/rateLimits/updated', params: { rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1_800_000_000 } } } });
  const stopping = driver.interrupt(); fake.notify('turn/completed', { turn: { id: 'turn-1', status: 'interrupted' } }); await stopping;
  assert.deepEqual(await done, { state: 'interrupted' }); assert.deepEqual(usage, [{ used: 36_000, window: 200_000 }, { allowance: [{ usedPercent: 12, minutes: 300, resetsAt: 1_800_000_000_000 }] }]);
  await driver.rewind('turn-1'); assert.deepEqual(sentOf(fake, 'thread/revert'), { threadId: 'thr', beforeTurnId: 'turn-1' });
  const failing = driver.send(turn(), () => undefined); await until(() => fake.sent.filter(message => message.method === 'turn/start').length === 2); fake.kill();
  await assert.rejects(failing, /Codex stopped/); assert.equal(driver.closed, true); await driver.close();
});

class FakeOpenCode {
  readonly calls: Array<{ method: string; route: string; body: Json }> = []; readonly child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null as number | null, signalCode: null, kill: () => { if (this.child.exitCode === null) { this.child.exitCode = 0; queueMicrotask(() => this.child.emit('close', 0)); } return true; } });
  private push!: (event: Json) => void; options!: SpawnOptions; args!: string[]; config!: Json;
  constructor(private readonly change: (route: string, value: unknown) => unknown = (_route, value) => value) {}
  spawn = (_command: string, args: string[], options: SpawnOptions) => { this.args = args; this.options = options; this.config = JSON.parse(fs.readFileSync(path.join((options.env as Json).OPENCODE_CONFIG_DIR, 'opencode.json'), 'utf8')); queueMicrotask(() => this.child.stdout.write('opencode server listening on http://127.0.0.1:4999\n')); return this.child as unknown as ChildProcess; };
  fetch = (async (input: URL, init: RequestInit = {}) => {
    const url = new URL(input), route = url.pathname, method = init.method ?? 'GET', body = init.body ? JSON.parse(String(init.body)) : undefined;
    assert.equal(url.hostname, '127.0.0.1'); assert.match(String((init.headers as Json).Authorization), /^Basic /);
    this.calls.push({ method, route, body });
    if (route === '/event') return new Response(new ReadableStream({ start: controller => { const encoder = new TextEncoder(); this.push = event => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); init.signal?.addEventListener('abort', () => { try { controller.close(); } catch { /* closed */ } }); } }), { status: 200 });
    const values: Record<string, unknown> = { '/global/health': { healthy: true }, '/config': this.config, '/path': { directory: url.searchParams.get('directory'), worktree: url.searchParams.get('directory') }, '/config/providers': { providers: [{ id: 'openrouter', models: { 'free/one': { limit: { context: 200_000 } } } }] }, '/session': { id: 'ses' }, '/command': [{ name: 'init', source: 'command', description: 'Guide' }, { name: 'helper', source: 'skill' }] };
    return new Response(JSON.stringify(this.change(route, values[route] ?? {})), { status: 200 });
  }) as typeof globalThis.fetch;
  emit(type: string, properties: Json) { this.push({ type, properties: { sessionID: 'ses', ...properties } }); }
  reply(id: string) { return this.calls.find(call => call.route === `/permission/${id}/reply`)?.body; }
}
async function openCode(mode: AgentAccess['mode'], options: { place?: string | null; held?: boolean; change?: (route: string, value: unknown) => unknown } = {}) {
  const kit = bench('opencode', mode, options.place === undefined ? root : options.place, options.held), fake = new FakeOpenCode(options.change);
  return { ...kit, fake, driver: await openOpenCodeDriver(kit.context, { spawn: fake.spawn, fetch: fake.fetch, home: path.join(base, 'home'), env: { PATH: '/usr/bin:/bin', XDG_DATA_HOME: path.join(base, 'data') }, command: 'opencode' }) };
}

test('OpenCode starts closed: a private folder and password, project settings off, everything else denied', async () => {
  const { fake, driver, context } = await openCode('ask'), env = fake.options.env as Json;
  assert.deepEqual(fake.args, ['serve', '--hostname', '127.0.0.1', '--port', '0', '--pure']);
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, '1'); assert.equal(env.HOME, context.directory); assert.equal(env.OPENCODE_DB, path.join(context.directory, 'chat.db')); assert.ok(env.OPENCODE_SERVER_PASSWORD.length > 30);
  assert.equal(fake.config.permission['*'], 'deny'); assert.equal(fake.config.permission.edit, 'ask'); assert.equal(fake.config.permission.bash, 'ask'); assert.equal(fake.config.share, 'disabled');
  await driver.close(); assert.equal(fake.child.exitCode, 0);
  await assert.rejects(openCode('ask', { change: (route, value) => route === '/config' ? { ...(value as Json), permission: { ...(value as Json).permission, bash: 'allow' } } : value }), /did not confirm the limits/);
  await assert.rejects(openCode('ask', { change: (route, value) => route === '/path' ? { directory: '/', worktree: '/' } : value }), /opened another folder/);
});

test('OpenCode: the server answers each permission once, with the real place of the file, and never "always"', async () => {
  const { fake, driver, asked, refused, state, events, usage } = await openCode('ask'), started: string[] = [], done = driver.send(turn({ model: 'openrouter/free/one' }), id => started.push(id));
  await until(() => fake.calls.some(call => call.route === '/session/ses/prompt_async'));
  fake.emit('message.updated', { info: { id: 'msg_1', role: 'user', sessionID: 'ses' } }); await until(() => started.length === 1); assert.deepEqual(started, ['msg_1']);
  const request = (id: string, permission: string, patterns: string[], metadata: Json = {}, extra: Json = {}) => fake.emit('permission.asked', { id, permission, patterns, metadata, ...extra });
  const answer = async (id: string) => { await until(() => Boolean(fake.reply(id))); return fake.reply(id)!.reply; };
  request('p1', 'read', ['page.js']); assert.equal(await answer('p1'), 'once'); assert.equal(asked.length, 0);
  fs.symlinkSync(outside, path.join(root, 'out')); request('p2', 'read', ['out/x']); assert.equal(await answer('p2'), 'reject');
  request('p3', 'edit', ['page.js'], { filepath: path.join(root, 'page.js'), diff: `Index: ${path.join(root, 'page.js')}\n===\n--- ${path.join(root, 'page.js')}\n+++ ${path.join(root, 'page.js')}\n@@ -1 +1 @@\n-one\n+two\n` }); assert.equal(await answer('p3'), 'once');
  assert.deepEqual(asked[0].files.map(file => [file.path, file.change, file.additions, file.deletions]), [['page.js', 'update', 1, 1]]);
  request('p4', 'bash', ['npm test'], { command: 'npm test' }); assert.equal(await answer('p4'), 'once'); assert.equal(asked[1].request.request, 'command');
  state.answer = async () => false; request('p5', 'bash', ['rm -r x'], { command: 'rm -r x' }); assert.equal(await answer('p5'), 'reject'); assert.match(fake.reply('p5')!.message, /said no/);
  state.answer = async () => true; request('p6', 'webfetch', ['https://example.test']); assert.equal(await answer('p6'), 'reject'); request('p7', 'external_directory', ['/']); assert.equal(await answer('p7'), 'reject');
  request('p8', 'bash', ['ls'], { command: 'ls' }, { sessionID: 'another' }); assert.equal(await answer('p8'), 'reject');
  let late!: (yes: boolean) => void; state.answer = () => new Promise(resolve => { late = resolve; }); request('p9', 'edit', ['page.js'], {}); await until(() => Boolean(late));
  fake.emit('message.updated', { info: { id: 'msg_2', role: 'assistant', sessionID: 'ses', providerID: 'openrouter', modelID: 'free/one', tokens: { input: 30_000, output: 1000, reasoning: 0, cache: { read: 5000, write: 0 } } } });
  fake.emit('session.updated', { info: { id: 'ses', cost: 0.01 } });
  fake.emit('question.asked', { id: 'q1', questions: [{ header: 'Tone', question: 'Which?', options: [{ label: 'Soft', description: '' }] }] }); await until(() => fake.calls.some(call => call.route === '/question/q1/reply' || call.route === '/question/q1/reject'));
  fake.emit('session.idle', {}); assert.deepEqual(await done, { state: 'completed' }); late(true); assert.equal(await answer('p9'), 'reject', 'a yes after the end is a no');
  assert.deepEqual(usage, [{ used: 36_000, window: 200_000 }, { cost: 0.01 }]);
  assert.ok(fake.calls.filter(call => call.route.startsWith('/permission/')).every(call => ['once', 'reject'].includes(call.body.reply))); assert.ok(refused.length >= 3); assert.ok(Array.isArray(events));
  fs.unlinkSync(path.join(root, 'out')); await driver.close();
});

test('OpenCode: a used-up free allowance ends the turn with the reason, and OpenCode stops asking', async () => {
  // Owner, 21 Dec 2026: "opencode also doesnt reply". OpenCode tried again for ever and the chat said only "Working".
  const { fake, driver } = await openCode('read'), done = driver.send(turn({ model: 'opencode/free-one' }), () => undefined);
  await until(() => fake.calls.some(call => call.route === '/session/ses/prompt_async'));
  fake.emit('session.status', { status: { type: 'retry', attempt: 1, message: 'Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going', next: Date.now() + 3_600_000 } });
  await assert.rejects(done, (error: Error & { limitUntil?: number }) => /free models reached their limit until/.test(error.message) && !/https?:/.test(error.message) && Math.abs(error.limitUntil! - Date.now() - 3_600_000) < 60_000);
  await until(() => fake.calls.some(call => call.route === '/session/ses/abort'));
  await driver.close();
});

test('OpenCode: in a chat that only reads nothing can be changed, and only commands the engine has are run', async () => {
  const { fake, driver, asked } = await openCode('read'), done = driver.send(turn({ model: 'openrouter/free/one', command: 'init' }), () => undefined);
  assert.equal(fake.config.permission.bash, undefined); assert.equal(fake.config.permission.edit, undefined);
  await until(() => fake.calls.some(call => call.route === '/session/ses/command'));
  for (const [id, permission] of [['r1', 'edit'], ['r2', 'bash']] as const) { fake.emit('permission.asked', { id, permission, patterns: ['page.js'], metadata: { command: 'ls' } }); await until(() => Boolean(fake.reply(id))); assert.equal(fake.reply(id)!.reply, 'reject'); }
  assert.equal(asked.length, 0);
  fake.emit('session.status', { status: { type: 'busy' } }); fake.emit('session.status', { status: { type: 'idle' } }); await done;
  await assert.rejects(driver.send(turn({ model: 'openrouter/free/one', command: 'helper' }), () => undefined), /has no \/helper/);
  assert.deepEqual((await driver.commands()).map(command => command.name), ['init']);
  await driver.close();
});
