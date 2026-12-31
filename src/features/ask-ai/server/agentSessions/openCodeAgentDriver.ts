import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { diffStats, type AgentFileChange, type AgentItem, type AgentUsage } from '../../../../shared/agentSessions';
import { spawnOwned } from '../../../../platform/process/server/ownedProcesses';
import { openCodeEvent, openCodeQuestionReply, openCodeStreamContext } from '../../runtime/agentProtocol/openCodeProtocol';
import { createMcpBridge, markPluginsInstalled, nativeDataHome } from '../research/opencodeEngine';
import { openCodeError, openCodeRetryVerdict, type OpenCodeResearchError } from '../research/opencodeTurn';
import { resolveProgram } from '../programPath';
import { AgentDriverError, type AgentDriver, type AgentDriverContext } from './agentDriver';
import { APP_TOOL_SERVER, commandEnvironment, limitedProgram, macCommandLimit, openCodeConfig } from './agentLimits';
import { openCodeVerdict, readable, type AgentAccess } from './agentPermissions';

/**
 * OpenCode for one chat, over `opencode serve` (interface read from opencode 1.18.30, `GET /doc`).
 *
 * OpenCode has no sandbox of its own and its file tools follow links, so its settings let every file tool and every
 * command ask, and this server answers each one (agentPermissions.ts). On macOS its shell and its search program start
 * inside a system limit: one folder, no network, secret files closed. Settings, plugins and commands in a project are
 * not loaded, and "always" is never sent.
 */
type Json = Record<string, unknown>;
export interface OpenCodeDriverOptions {
  command?: string; home?: string; catalogueRoot?: string; env?: NodeJS.ProcessEnv;
  spawn?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
  fetch?: typeof globalThis.fetch; startMs?: number; requestMs?: number;
}
const obj = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const wait = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });

/** The files and the text of a change that OpenCode asks about. */
/** A used-up limit keeps the time when it ends, so that the page does not offer the same try before. */
const limited = (failure: OpenCodeResearchError) => new AgentDriverError(failure.message, ['free_limit', 'rate_limited', 'no_credits'].includes(failure.code) ? failure.opensAt ?? 0 : undefined);

export function openCodeRequestFiles(rawProps: unknown, access: AgentAccess): AgentFileChange[] {
  const metadata = obj(obj(rawProps).metadata), root = access.root ?? '';
  return text(metadata.diff).split(/^(?=Index: )/m).filter(part => /^@@/m.test(part)).map(part => {
    const name = part.match(/^\+\+\+ ([^\t\n]+)/m)?.[1]?.trim() || part.match(/^Index: (.+)$/m)?.[1]?.trim() || text(metadata.filepath);
    const diff = part.slice(part.search(/^@@/m)).replace(/\n$/, '');
    return { path: path.isAbsolute(name) && root ? path.relative(root, name) : name, change: /^@@ -0,0 /m.test(diff) ? 'add' as const : /^@@ -\d+(?:,\d+)? \+0,0 /m.test(diff) ? 'delete' as const : 'update' as const, diff, ...diffStats(diff) };
  });
}
/** The search program that OpenCode should use, so that it can be started inside the limit. */
function searchProgram(env: NodeJS.ProcessEnv, home: string): string | null {
  const name = process.platform === 'win32' ? 'rg.exe' : 'rg';
  return [...(env.PATH || '').split(path.delimiter).filter(Boolean).map(folder => path.join(folder, name)), path.join(home, '.cache/opencode/bin', name), path.join(nativeDataHome(env), 'opencode/bin', name),
    '/Applications/ChatGPT.app/Contents/Resources/codex-cli/codex-path/rg'].find(file => existsSync(file)) ?? null;
}

export async function openOpenCodeDriver(context: AgentDriverContext, options: OpenCodeDriverOptions = {}): Promise<AgentDriver> {
  const { directory, hooks } = context, home = options.home ?? os.homedir(), inherited = options.env ?? process.env, fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  const at = (...parts: string[]) => path.join(directory, ...parts);
  const workspace = at('workspace'), temporary = at('tmp'), privateHome = at('home'), config = at('config'), ownConfig = at('xdg-config', 'opencode'), bin = at('bin');
  for (const folder of [workspace, temporary, privateHome, config, ownConfig, bin, at('xdg-state')]) await mkdir(folder, { recursive: true, mode: 0o700 });
  const cwd = context.access.root ?? await realpath(workspace), places = { home, privateHome, temporary, extraRead: [] as string[] };

  // The limit for commands and for searches. Without it every command, and every search, waits for the person.
  const held = context.access.holdsCommands && Boolean(context.access.root), environment = commandEnvironment(home, privateHome, temporary);
  let shell: string | undefined, searchHeld = false;
  if (held) {
    const limit = at('limit.sb'), search = searchProgram(inherited, home);
    if (search) places.extraRead.push(await realpath(search));
    await writeFile(limit, macCommandLimit(context.access, places), { mode: 0o600 });
    shell = path.join(bin, 'zsh');
    await writeFile(shell, limitedProgram(limit, '/bin/zsh'), { mode: 0o700 }); await chmod(shell, 0o700);
    if (search) { await writeFile(path.join(bin, 'rg'), limitedProgram(limit, places.extraRead[0]), { mode: 0o700 }); await chmod(path.join(bin, 'rg'), 0o700); searchHeld = true; }
  }
  const access = context.access, searching: AgentAccess = { ...access, holdsCommands: searchHeld };
  const notes = [at('config', 'chat.md')];
  await writeFile(notes[0], context.instructions, { mode: 0o600 });
  if (access.root) for (const name of ['AGENTS.md', 'CLAUDE.md']) { const place = readable(access, name); if ('path' in place && existsSync(place.path)) { notes.push(place.path); break; } }

  const password = randomBytes(32).toString('base64url'), life = new AbortController();
  let turn: { resolve(value: { state: 'completed' | 'interrupted' }): void; reject(error: Error): void; started(native: string): void; native: string; busy: boolean; aborted: boolean; signal: AbortSignal } | null = null;
  const bridge = context.tools.length ? await createMcpBridge([...context.tools], (name, input) => { if (!turn) throw new Error('No message is running.'); return hooks.callTool(name, input, turn.signal); }, life.signal) : undefined;
  let child: ChildProcess | undefined, ended = false, stopped = false, sessionId = context.threadId ?? '', base = '', worktree = cwd, said = '';
  const finish = (error: Error | null, state: 'completed' | 'interrupted' = 'completed') => { const open = turn; turn = null; if (!open) return; if (error) open.reject(error); else open.resolve({ state }); };
  const stop = async () => {
    if (stopped) return; stopped = true; ended = true;
    life.abort(); finish(new AgentDriverError('Stopped.'));
    await bridge?.close().catch(() => undefined);
    if (child && child.exitCode === null && child.signalCode === null) {
      const gone = new Promise<void>(resolve => { child!.once('close', () => resolve()); });
      child.kill('SIGTERM');
      await Promise.race([gone, wait(1500).then(() => { child!.kill('SIGKILL'); })]);
    }
    await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
  };

  const call = async (route: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<unknown> => {
    if (ended) throw new AgentDriverError('OpenCode stopped. Send your message again.');
    const url = new URL(route, base); url.searchParams.set('directory', cwd);
    const response = await fetcher(url, { method: init.method ?? 'GET', headers: { Authorization: `Basic ${Buffer.from(`godseye:${password}`).toString('base64')}`, ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }), signal: AbortSignal.any([life.signal, AbortSignal.timeout(init.timeoutMs ?? options.requestMs ?? 20_000)]) })
      .catch(error => { throw ended ? new AgentDriverError('OpenCode stopped. Send your message again.') : error instanceof Error && error.name === 'TimeoutError' ? new AgentDriverError('OpenCode did not answer in time.') : new AgentDriverError('OpenCode could not be reached.'); });
    const body = await response.text();
    let value: unknown = body; try { value = JSON.parse(body); } catch { /* an empty or plain answer */ }
    if (!response.ok) throw openCodeError(value) ?? new AgentDriverError(text(obj(obj(value).data).message).slice(0, 300) || 'OpenCode refused this request.');
    return value;
  };
  const windows = new Map<string, number>();
  let stream = openCodeStreamContext(sessionId);

  const onPermission = (props: Json) => {
    const id = text(props.id), mine = props.sessionID === sessionId, current = turn;
    const reply = (yes: boolean, why = 'The person said no.') => void call(`/permission/${encodeURIComponent(id)}/reply`, { method: 'POST', body: yes ? { reply: 'once' } : { reply: 'reject', message: why } }).catch(() => undefined);
    if (!id) return;
    if (!mine || !current) { reply(false, 'This request does not belong to the running message.'); return; }
    const rules = props.permission === 'grep' || props.permission === 'glob' ? searching : access, verdict = () => openCodeVerdict(props, rules, worktree), first = verdict();
    if (first.answer === 'yes') { reply(true); return; }
    if (first.answer === 'no') { hooks.refused(text(obj(props.metadata).command) || (Array.isArray(props.patterns) ? props.patterns.join('\n') : ''), first.why); reply(false, first.why); return; }
    void hooks.ask(first, openCodeRequestFiles(props, access)).catch(() => false).then(yes => {
      // The answer counts only while this same message runs, and only if the files are still in the same real place.
      const again = yes && turn === current && !ended ? verdict() : null;
      reply(again?.answer === 'ask' && again.paths.join('\n') === first.paths.join('\n'));
    });
  };
  const onEvent = (event: Json) => {
    const props = obj(event.properties), type = text(event.type);
    if (type === 'permission.asked') { onPermission(props); return; }
    if (type === 'question.asked') {
      const id = text(props.id), item = openCodeEvent(event, stream).map(entry => entry.type === 'item' ? entry.item : null).find((entry): entry is Extract<AgentItem, { kind: 'question' }> => entry?.kind === 'question');
      const refuse = () => void call(`/question/${encodeURIComponent(id)}/reject`, { method: 'POST', body: {} }).catch(() => undefined);
      if (!item || !turn) { if (id) refuse(); return; }
      void hooks.question(item.questions).then(answers => { if (answers) void call(`/question/${encodeURIComponent(id)}/reply`, { method: 'POST', body: openCodeQuestionReply(item, answers) }).catch(() => undefined); else refuse(); }, refuse);
      return;
    }
    const info = obj(props.info), owner = text(props.sessionID) || text(info.sessionID) || text(obj(props.part).sessionID);
    if (type === 'session.updated' && info.id === sessionId && typeof info.cost === 'number') { hooks.usage({ cost: info.cost }); return; }
    if (owner !== sessionId || !sessionId) return;
    if (type === 'message.updated') {
      if (turn && info.role === 'user' && !turn.native) { turn.native = text(info.id); turn.busy = true; turn.started(turn.native); }
      if (info.role === 'assistant') {
        const tokens = obj(info.tokens), cache = obj(tokens.cache), used = [tokens.input, tokens.output, tokens.reasoning, cache.read, cache.write].reduce<number>((sum, value) => sum + (typeof value === 'number' ? value : 0), 0);
        const window = windows.get(`${text(info.providerID)}/${text(info.modelID)}`), next: AgentUsage = {};
        if (used > 0) next.used = used; if (window) next.window = window;
        if (used > 0) hooks.usage(next);
        if (Object.keys(obj(info.error)).length && obj(info.error).name !== 'MessageAbortedError') { openCodeEvent(event, stream); return; }
      }
    }
    if (type === 'session.status' && obj(props.status).type === 'busy' && turn) { turn.busy = true; return; }
    if (type === 'session.status' && obj(props.status).type === 'retry' && turn) {
      // OpenCode tries again without end; a refusal such as a used-up free allowance is told and the turn stops (owner, 21 Dec 2026).
      const verdict = openCodeRetryVerdict(props.status);
      if (verdict && 'stop' in verdict) { void call(`${session()}/abort`, { method: 'POST', body: {} }).catch(() => undefined); finish(limited(verdict.stop)); return; }
      hooks.emit([{ type: 'item', item: { id: `retry:${turn.native || 'now'}`, kind: 'notice', tone: 'info', text: 'The model did not answer. OpenCode tries again.' } }]); return;
    }
    if (type === 'session.error') { const error = obj(props.error); if (error.name === 'MessageAbortedError') { finish(null, 'interrupted'); return; } const known = openCodeError(error); finish(known ? limited(known) : new AgentDriverError(text(obj(error.data).message).slice(0, 400) || 'OpenCode could not finish this turn.')); return; }
    if (type === 'session.idle' || type === 'session.status' && obj(props.status).type === 'idle') { if (turn?.busy) finish(null, turn.aborted ? 'interrupted' : 'completed'); return; }
    if (!turn) return;
    if (type === 'message.part.updated' && text(obj(props.part).tool).startsWith(`${APP_TOOL_SERVER}_`)) return;
    const events = openCodeEvent(event, stream).filter(entry => entry.type === 'delta' || entry.type === 'item' && !['user', 'approval', 'question', 'fileChange'].includes(entry.item.kind));
    if (events.length) hooks.emit(events);
  };

  try {
    const env: NodeJS.ProcessEnv = { HOME: directory, TMPDIR: temporary, TMP: temporary, TEMP: temporary, XDG_CONFIG_HOME: at('xdg-config'), XDG_STATE_HOME: at('xdg-state'), XDG_DATA_HOME: nativeDataHome(inherited), XDG_CACHE_HOME: options.catalogueRoot ?? at('cache'),
      OPENCODE_CONFIG_DIR: config, OPENCODE_DB: at('chat.db'), OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_LSP_DOWNLOAD: '1', OPENCODE_SERVER_USERNAME: 'godseye', OPENCODE_SERVER_PASSWORD: password,
      PATH: [...(held ? [bin] : []), environment.PATH, inherited.PATH || ''].filter(Boolean).join(path.delimiter), LANG: environment.LANG, CI: '1' };
    for (const key of ['LC_ALL', 'TZ', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'PATHEXT', 'COMSPEC']) if (inherited[key]) env[key] = inherited[key];
    await writeFile(path.join(config, 'opencode.json'), JSON.stringify(openCodeConfig(access, { tools: context.tools.map(tool => tool.name), shell, notes, ...(bridge ? { bridge } : {}) })), { mode: 0o600 });
    await Promise.all([config, ownConfig].map(markPluginsInstalled));
    const program = resolveProgram(options.command ?? 'opencode', inherited);
    child = (options.spawn ?? spawnOwned)(program.command, [...program.args, 'serve', '--hostname', '127.0.0.1', '--port', '0', '--pure'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let missing = false;
    const listen = (chunk: Buffer | string) => { if (!base) { said = `${said}${String(chunk)}`.slice(-16_384); const port = said.match(/https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})/)?.[1]; if (port) base = `http://127.0.0.1:${port}`; } };
    child.stdout?.on('data', listen); child.stderr?.on('data', listen);
    child.once('error', error => { missing = (error as NodeJS.ErrnoException).code === 'ENOENT'; ended = true; });
    child.once('close', () => { ended = true; finish(new AgentDriverError('OpenCode stopped. Send your message again.')); });
    const late = Date.now() + (options.startMs ?? 20_000);
    for (;;) {
      if (ended) throw new AgentDriverError(missing ? 'OpenCode is not installed on this computer.' : 'OpenCode could not start.');
      if (base && await call('/global/health', { timeoutMs: 1500 }).then(value => obj(value).healthy === true, () => false)) break;
      if (Date.now() > late) throw new AgentDriverError('OpenCode did not start in time.');
      await wait(60);
    }
    // The limits as OpenCode itself reads them. Any difference stops the chat before a message is sent.
    const [active, where] = await Promise.all([call('/config').then(obj), call('/path').then(obj)]);
    const permission = obj(active.permission), wanted = obj(openCodeConfig(access, { tools: context.tools.map(tool => tool.name) }).permission);
    if (Object.keys(permission).length !== Object.keys(wanted).length || Object.entries(wanted).some(([name, rule]) => permission[name] !== rule) || held && active.shell !== shell) throw new AgentDriverError('OpenCode did not confirm the limits of this chat, so nothing was sent. Update OpenCode, then try again.');
    if (text(where.directory) !== cwd) throw new AgentDriverError('OpenCode opened another folder, so nothing was sent.');
    worktree = text(where.worktree) || cwd;
    for (const provider of (obj(await call('/config/providers').catch(() => ({}))).providers as unknown[] ?? []).map(obj)) for (const [key, raw] of Object.entries(obj(provider.models))) { const context = obj(obj(raw).limit).context; if (typeof context === 'number' && context > 0) windows.set(`${text(provider.id)}/${key}`, context); }

    const events = new URL('/event', base); events.searchParams.set('directory', cwd);
    const response = await fetcher(events, { headers: { Authorization: `Basic ${Buffer.from(`godseye:${password}`).toString('base64')}`, Accept: 'text/event-stream' }, signal: life.signal });
    if (!response.ok || !response.body) throw new AgentDriverError('OpenCode did not open its event stream.');
    void (async () => {
      const reader = response.body!.getReader(), decoder = new TextDecoder(); let buffer = '';
      for (;;) {
        const next = await reader.read(); if (next.done) break;
        buffer += decoder.decode(next.value, { stream: true });
        if (buffer.length > 16 * 1024 * 1024) throw new AgentDriverError('OpenCode sent more than this view can hold.');
        for (let split = buffer.search(/\r?\n\r?\n/); split >= 0; split = buffer.search(/\r?\n\r?\n/)) {
          const block = buffer.slice(0, split); buffer = buffer.slice(split).replace(/^\r?\n\r?\n/, '');
          const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
          if (data) { let event: Json | null = null; try { event = obj(JSON.parse(data)); } catch { /* not for this view */ } if (event) onEvent(event); }
        }
      }
      throw new AgentDriverError('OpenCode stopped. Send your message again.');
    })().catch(error => { if (!stopped) { finish(error instanceof AgentDriverError ? error : new AgentDriverError('OpenCode stopped. Send your message again.')); void stop(); } });

    if (sessionId) { if (text(obj(await call(`/session/${encodeURIComponent(sessionId)}`)).id) !== sessionId) throw new AgentDriverError('OpenCode could not open this chat.'); }
    else {
      sessionId = text(obj(await call('/session', { method: 'POST', body: { title: context.title || 'Chat' } })).id);
      if (!sessionId) throw new AgentDriverError('OpenCode could not open this chat.');
      hooks.threadId(sessionId);
    }
    stream = openCodeStreamContext(sessionId);
  } catch (error) { await stop(); throw error; }

  const session = () => `/session/${encodeURIComponent(sessionId)}`;
  const choice = (model: string) => { const slash = model.indexOf('/'); if (slash < 1) throw new AgentDriverError('Choose a model first.'); return { providerID: model.slice(0, slash), modelID: model.slice(slash + 1) }; };
  return {
    get closed() { return ended; },
    async send(input, started) {
      if (turn) throw new AgentDriverError('A message is already running in this chat.');
      const model = choice(input.model), agent = input.mode === 'plan' ? 'plan' : 'build';
      const files = input.files.flatMap(file => [...(file.kind === 'image' && file.data ? [{ data: file.data, mime: file.mime, label: file.name }] : []), ...(file.frames ?? [])]
        .map(image => ({ type: 'file', mime: image.mime, filename: image.label, url: `data:${image.mime};base64,${Buffer.from(image.data).toString('base64')}` })));
      const done = new Promise<{ state: 'completed' | 'interrupted' }>((resolve, reject) => { turn = { resolve, reject, started, native: '', busy: false, aborted: false, signal: input.signal }; });
      done.catch(() => undefined);
      try {
        if (input.command) {
          const known = (await call('/command') as unknown[]).map(obj);
          if (!known.some(entry => entry.name === input.command && entry.source === 'command')) throw new AgentDriverError(`This version of OpenCode has no /${input.command}.`);
          // This call answers when the work is done; the events carry the work.
          void call(`${session()}/command`, { method: 'POST', timeoutMs: 60 * 60_000, body: { command: input.command, arguments: input.text, agent, model: input.model, ...(input.effort ? { variant: input.effort } : {}) } }).catch(error => finish(error instanceof Error ? error : new AgentDriverError('OpenCode could not run this command.')));
        } else await call(`${session()}/prompt_async`, { method: 'POST', body: { model, agent, ...(input.effort ? { variant: input.effort } : {}), parts: [{ type: 'text', text: input.text }, ...files] } });
      } catch (error) { turn = null; throw error; }
      return done;
    },
    async interrupt() {
      const running = turn; if (!running) return;
      running.aborted = true;
      await call(`${session()}/abort`, { method: 'POST', body: {} }).catch(() => undefined);
      const late = setTimeout(() => { if (turn === running) { finish(null, 'interrupted'); void stop(); } }, 5000); late.unref?.();
    },
    async compact(selection) { await call(`${session()}/summarize`, { method: 'POST', timeoutMs: 5 * 60_000, body: choice(selection.model) }); },
    async rewind(native) { await call(`${session()}/revert`, { method: 'POST', body: { messageID: native } }); },
    async rename(title) { await call(session(), { method: 'PATCH', body: { title } }); },
    async commands() { return (await call('/command') as unknown[]).map(obj).filter(entry => entry.source === 'command').map(entry => ({ name: text(entry.name), text: text(entry.description), source: 'engine' as const })); },
    close: stop,
  };
}
