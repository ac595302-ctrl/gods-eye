import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access as canOpen, lstat, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AgentCommand, AgentEvent, AgentFileChange, AgentItem, AgentUsage } from '../../../../shared/agentSessions';
import { spawnOwned } from '../../../../platform/process/server/ownedProcesses';
import { codexFileChanges, codexNotification, codexServerRequest } from '../../runtime/agentProtocol/codexProtocol';
import { defaultCodexCommand, executableReadPaths } from '../research/codexEngine';
import { resolveProgram } from '../programPath';
import { AgentDriverError, type AgentDriver, type AgentDriverContext, type AgentTurnInput } from './agentDriver';
import { CODEX_PROFILES, codexConfig, codexFeatures } from './agentLimits';
import { codexVerdict, realPlace } from './agentPermissions';

/**
 * Codex for one chat, over `codex app-server` (types read from codex-cli 0.179.0-alpha.5.1).
 *
 * The limits are held by Codex's own sandbox: a named profile that this server writes (one folder, secret files closed,
 * no network). "Ask me each time" starts in the read-only profile, so every write has to ask. Codex runs an accepted
 * command outside its sandbox unless the request carries bounded permissions of its own, so any other request is
 * answered with no (agentPermissions.ts) before a person could see it. No wider or lasting decision is ever sent.
 */
type Json = Record<string, unknown>;
type ProcessFactory = (command: string, args: string[], options: SpawnOptions) => ChildProcess;
export interface CodexDriverOptions { codexPath?: string; nativeCodexHome?: string; processFactory?: ProcessFactory; requestTimeoutMs?: number; home?: string }
const obj = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const MAX_LINE = 16 * 1024 * 1024, MAX_MESSAGE = 8 * 1024 * 1024;
const LIMITS_FAILED = 'Codex did not confirm the limits of this chat, so nothing was sent. Update Codex, then try again.';

class CodexWire {
  private chunks: Buffer[] = [];
  private size = 0;
  private next = 1;
  private readonly waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout }>();
  ended: Error | null = null;
  constructor(readonly child: ChildProcess, private readonly timeoutMs: number, private readonly onNotice: (method: string, params: Json) => void,
    private readonly onRequest: (method: string, id: string | number, params: Json) => void, private readonly onEnd: (error: Error) => void) {
    child.stdout?.on('data', (chunk: Buffer | string) => this.read(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    for (const pipe of [child.stdin, child.stdout, child.stderr]) pipe?.on('error', () => this.end());
    child.on('error', () => this.end(new AgentDriverError('Codex could not be started on this computer.')));
    child.on('close', () => this.end());
  }
  end(error: Error = new AgentDriverError('Codex stopped. Send your message again.')) {
    if (this.ended) return;
    this.ended = error;
    for (const entry of this.waiting.values()) { clearTimeout(entry.timer); entry.reject(error); }
    this.waiting.clear(); this.chunks = [];
    this.onEnd(error);
  }
  private read(bytes: Buffer) {
    for (let at = 0; at < bytes.length && !this.ended;) {
      const stop = bytes.indexOf(10, at), part = bytes.subarray(at, stop < 0 ? bytes.length : stop);
      this.size += part.length;
      if (this.size > MAX_LINE) { this.end(new AgentDriverError('Codex sent more than this view can hold. The turn was stopped.')); this.child.kill('SIGTERM'); return; }
      this.chunks.push(part);
      if (stop < 0) return;
      const line = Buffer.concat(this.chunks, this.size).toString('utf8').trim();
      this.chunks = []; this.size = 0; at = stop + 1;
      if (!line) continue;
      let message: Json;
      try { message = obj(JSON.parse(line)); } catch { continue; }
      if (typeof message.method === 'string') {
        if (message.id !== undefined && message.id !== null) this.onRequest(message.method, message.id as string | number, obj(message.params));
        else this.onNotice(message.method, obj(message.params));
        continue;
      }
      const entry = this.waiting.get(message.id as number);
      if (!entry) continue;
      clearTimeout(entry.timer); this.waiting.delete(message.id as number);
      if (message.error) entry.reject(new AgentDriverError(text(obj(message.error).message).slice(0, 300) || 'Codex refused this request.')); else entry.resolve(message.result);
    }
  }
  send(message: Json) {
    if (this.ended || !this.child.stdin) throw this.ended ?? new AgentDriverError('Codex is not running.');
    const line = `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`;
    if (Buffer.byteLength(line) > MAX_MESSAGE) throw new AgentDriverError('This message is too large for Codex.');
    this.child.stdin.write(line);
  }
  request(method: string, params: Json): Promise<Json> {
    return new Promise((resolve, reject) => {
      const id = this.next++;
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new AgentDriverError('Codex did not answer in time.')); }, this.timeoutMs);
      this.waiting.set(id, { resolve: value => resolve(obj(value)), reject, timer });
      try { this.send({ id, method, params }); } catch (error) { clearTimeout(timer); this.waiting.delete(id); reject(error); }
    });
  }
}

async function accountOwner(wire: CodexWire, directory: string) {
  const account = obj((await wire.request('account/read', { refreshToken: false })).account), email = text(account.email);
  if (!Object.keys(account).length) throw new AgentDriverError('Codex is not signed in on this computer.');
  if (!email) return;
  const mark = createHash('sha256').update(email.toLowerCase()).digest('hex'), file = path.join(directory, 'account-owner');
  const saved = await readFile(file, 'utf8').catch(() => '');
  if (saved && saved !== mark) throw new AgentDriverError('This chat belongs to another Codex account. Start a new chat.');
  if (!saved) await writeFile(file, mark, { mode: 0o600 });
}

export async function openCodexDriver(context: AgentDriverContext, options: CodexDriverOptions = {}): Promise<AgentDriver> {
  const { access, directory, hooks } = context, home = options.home ?? os.homedir();
  const codeHome = path.join(directory, 'codex-home'), workspace = path.join(directory, 'workspace'), temporary = path.join(directory, 'tmp'), privateHome = path.join(directory, 'home'), pictures = path.join(directory, 'pictures');
  for (const folder of [codeHome, workspace, temporary, privateHome, pictures]) await mkdir(folder, { recursive: true, mode: 0o700 });
  const cwd = access.root ?? realPlace(workspace) ?? workspace;
  const requested = options.codexPath ?? (options.processFactory ? 'codex' : await defaultCodexCommand());
  const program = options.processFactory ? { command: requested, args: [] } : resolveProgram(requested);
  const programs = options.processFactory ? [] : await executableReadPaths(program.args[0] ?? program.command);
  if (!options.processFactory && !programs.length && process.platform !== 'win32') throw new AgentDriverError('Codex is not installed on this computer.');
  // A folder that is already closed by its absence is not named: only what the chat may read is.
  await writeFile(path.join(codeHome, 'config.toml'), codexConfig(access, { home, privateHome, temporary, extraRead: [...programs, pictures] }), { mode: 0o600 });
  const signIn = path.join(codeHome, 'auth.json'), nativeHome = options.nativeCodexHome ?? process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
  // The sign-in stays where Codex keeps it. It is linked, never read or copied here.
  if (!await lstat(signIn).then(() => true, () => false)) await canOpen(nativeHome).then(() => symlink(path.join(nativeHome, 'auth.json'), signIn)).catch(() => undefined);

  let threadId = context.threadId ?? '', title = context.title, stopped = false;
  let turn: { id: string; resolve(value: { state: 'completed' | 'interrupted' }): void; reject(error: Error): void; started(native: string): void; signal: AbortSignal; interrupted: boolean } | null = null;
  const changes = new Map<string, AgentFileChange[]>();
  const finish = (error: Error | null, state: 'completed' | 'interrupted' = 'completed') => { const ended = turn; turn = null; changes.clear(); if (!ended) return; if (error) ended.reject(error); else ended.resolve({ state }); };

  const onNotice = (method: string, params: Json) => {
    if (params.threadId !== undefined && threadId && params.threadId !== threadId) return;
    if (method === 'thread/tokenUsage/updated') {
      const usage = obj(params.tokenUsage), last = obj(usage.last), next: AgentUsage = {};
      if (typeof last.totalTokens === 'number') next.used = last.totalTokens;
      if (typeof usage.modelContextWindow === 'number') next.window = usage.modelContextWindow;
      hooks.usage(next); return;
    }
    if (method === 'account/rateLimits/updated') { const allowance = codexAllowance(params.rateLimits); if (allowance.length) hooks.usage({ allowance }); return; }
    if (method === 'turn/started') { const id = text(obj(params.turn).id); if (turn && !turn.id && id) { turn.id = id; turn.started(id); } return; }
    if (method === 'turn/completed') {
      const ended = obj(params.turn), message = text(obj(ended.error).message);
      if (!turn || turn.id && ended.id !== turn.id) return;
      if (ended.status === 'failed') finish(new AgentDriverError(message || 'Codex could not finish this turn.')); else finish(null, ended.status === 'interrupted' ? 'interrupted' : 'completed');
      return;
    }
    if (method === 'turn/diff/updated' || !turn) return;
    // The app's own read tools show their steps themselves.
    if (obj(params.item).type === 'dynamicToolCall') return;
    if ((method === 'item/started' || method === 'item/completed') && obj(params.item).type === 'fileChange') {
      const item = obj(params.item);
      changes.set(text(item.id), codexFileChanges(item.changes));
    }
    // The person's own message is already in the chat.
    const events = codexNotification(method, params).filter(event => event.type !== 'turn' && !(event.type === 'item' && event.item.kind === 'user'));
    if (events.length) hooks.emit(events as AgentEvent[]);
  };

  const onRequest = (method: string, id: string | number, params: Json) => {
    const reply = (result: unknown) => { if (!wire.ended) try { wire.send({ id, result }); } catch { /* the process ended; the request ended with it */ } };
    const refuse = () => { if (!wire.ended) try { wire.send({ id, error: { code: -32601, message: 'Not available in this chat.' } }); } catch { /* ended */ } };
    const current = turn, mine = Boolean(current) && params.threadId === threadId && (!current!.id || params.turnId === current!.id);
    if (method === 'item/tool/call') {
      if (!mine || !context.tools.some(tool => tool.name === params.tool) || params.namespace) { refuse(); return; }
      void hooks.callTool(text(params.tool), obj(params.arguments), current!.signal).then(value => JSON.stringify(value), () => JSON.stringify({ error: 'This read did not work.' })).then(answer => reply({ contentItems: [{ type: 'inputText', text: answer }], success: !answer.startsWith('{"error"') }));
      return;
    }
    if (method === 'item/tool/requestUserInput') {
      const item = mine ? codexServerRequest(method, id, params) as Extract<AgentItem, { kind: 'question' }> | null : null;
      // A secret answer (a password, a key) is never collected here.
      if (!item || !item.questions.length || item.questions.some(question => question.secret)) { refuse(); return; }
      void hooks.question(item.questions).then(answers => reply({ answers: answers ? Object.fromEntries(Object.entries(answers).map(([key, values]) => [key, { answers: values }])) : {} }), refuse);
      return;
    }
    if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
      const files = changes.get(text(params.itemId)), verdict = () => codexVerdict(method, params, files, access);
      const first: ReturnType<typeof verdict> = mine ? verdict() : { answer: 'no', why: 'This request does not belong to the running message.' };
      if (first.answer !== 'ask') { if (first.answer === 'no') hooks.refused(text(params.command) || (files ?? []).map(file => file.path).join('\n'), first.why); reply({ decision: 'decline' }); return; }
      void hooks.ask(first, files ?? []).catch(() => false).then(yes => {
        // The answer counts only while this same message runs, and only if the files are still in the same real place.
        const again = yes && turn === current && !wire.ended ? verdict() : null;
        reply({ decision: again?.answer === 'ask' && again.paths.join('\n') === first.paths.join('\n') ? 'accept' : 'decline' });
      });
      return;
    }
    // item/permissions/requestApproval, elicitations, the older approval forms and anything new.
    if (method === 'item/permissions/requestApproval') hooks.refused('', 'It asked for more rights than this chat has.');
    refuse();
  };

  const command = program.args.length ? program.command : programs[0] ?? program.command, env: NodeJS.ProcessEnv = { CODEX_HOME: codeHome, HOME: directory, TMPDIR: temporary, TMP: temporary, TEMP: temporary };
  for (const key of ['PATH', 'LANG', 'LC_ALL', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'PATHEXT', 'COMSPEC']) if (process.env[key]) env[key] = process.env[key];
  const child = (options.processFactory ?? spawnOwned)(command, [...program.args, 'app-server'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const wire = new CodexWire(child, options.requestTimeoutMs ?? 30_000, onNotice, onRequest, error => finish(error));
  const stop = async () => {
    if (stopped) return; stopped = true;
    wire.end(new AgentDriverError('Stopped.'));
    child.kill('SIGTERM');
    await new Promise<void>(resolve => { if (child.exitCode !== null || child.signalCode !== null) { resolve(); return; } const late = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1500); child.once('close', () => { clearTimeout(late); resolve(); }); });
    await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
  };

  const profile = access.mode === 'copy' ? CODEX_PROFILES.write : CODEX_PROFILES.read, approval = access.mode === 'read' ? 'never' : 'on-request';
  const bounds = { cwd, runtimeWorkspaceRoots: [cwd], permissions: profile, approvalPolicy: approval, approvalsReviewer: 'user' };
  /** The engine's own words about its limits. Any difference stops the chat before a message is sent. */
  const confirm = (response: Json) => {
    const roots = response.runtimeWorkspaceRoots, sandbox = obj(response.sandbox);
    if (response.approvalPolicy !== approval || response.approvalsReviewer !== 'user' || obj(response.activePermissionProfile).id !== profile || response.cwd !== cwd || !Array.isArray(roots) || roots.length !== 1 || roots[0] !== cwd
      || !['readOnly', 'workspaceWrite'].includes(text(sandbox.type)) || sandbox.networkAccess === true) throw new AgentDriverError(LIMITS_FAILED);
  };
  try {
    await wire.request('initialize', { clientInfo: { name: 'gods-eye-agent-chat', title: "God's Eye", version: '1' }, capabilities: { experimentalApi: true } });
    wire.send({ method: 'initialized', params: {} });
    await accountOwner(wire, directory);
    const profiles = (await wire.request('permissionProfile/list', { cwd })).data;
    if (!Array.isArray(profiles) || !profiles.map(obj).some(entry => entry.id === profile && entry.allowed === true)) throw new AgentDriverError(LIMITS_FAILED);
    const settings = { ...bounds, config: { approval_policy: approval, approvals_reviewer: 'user', web_search: 'disabled', mcp_servers: {}, plugins: {}, project_doc_max_bytes: 0, features: { ...codexFeatures(access), code_mode: { enabled: false } } },
      developerInstructions: context.instructions, dynamicTools: context.tools.map(tool => ({ type: 'function', name: tool.name, description: tool.description, inputSchema: tool.inputSchema })) };
    const response = threadId ? await wire.request('thread/resume', { threadId, ...settings }) : await wire.request('thread/start', { ephemeral: false, ...settings });
    const id = text(obj(response.thread).id);
    if (!id) throw new AgentDriverError('Codex could not open this chat.');
    confirm(response);
    if (!threadId) { threadId = id; hooks.threadId(id); if (title) await wire.request('thread/name/set', { threadId, name: title }).catch(() => undefined); }
  } catch (error) { await stop(); throw error; }

  const attach = async (files: AgentTurnInput['files']) => {
    const parts: Json[] = [];
    for (const file of files) {
      const images = [...(file.kind === 'image' && file.data ? [{ data: file.data, mime: file.mime, label: file.name }] : []), ...(file.frames ?? [])];
      for (const image of images) {
        const place = path.join(pictures, `${randomUUID()}.${image.mime === 'image/jpeg' ? 'jpg' : image.mime === 'image/webp' ? 'webp' : 'png'}`);
        await writeFile(place, image.data, { mode: 0o600, flag: 'wx' });
        parts.push({ type: 'text', text: image.label, text_elements: [] }, { type: 'localImage', path: place });
      }
    }
    return parts;
  };
  return {
    get closed() { return Boolean(wire.ended); },
    async send(input, started) {
      if (turn) throw new AgentDriverError('A message is already running in this chat.');
      const extra = await attach(input.files);
      input.signal.throwIfAborted();
      const done = new Promise<{ state: 'completed' | 'interrupted' }>((resolve, reject) => { turn = { id: '', resolve, reject, started, signal: input.signal, interrupted: false }; });
      done.catch(() => undefined);
      try {
        const response = await wire.request('turn/start', { threadId, input: [{ type: 'text', text: input.text, text_elements: [] }, ...extra], model: input.model, ...(input.effort ? { effort: input.effort } : {}), ...bounds,
            collaborationMode: { mode: input.mode, settings: { model: input.model, reasoning_effort: input.effort ?? null, developer_instructions: null } } });
        const id = text(obj(response.turn).id), open = turn as { id: string; started(native: string): void } | null;
        if (open && !open.id && id) { open.id = id; started(id); }
      } catch (error) { turn = null; throw error; }
      return done;
    },
    async steer(words) {
      if (!turn?.id) throw new AgentDriverError('There is no running message to add to.');
      await wire.request('turn/steer', { threadId, expectedTurnId: turn.id, input: [{ type: 'text', text: words, text_elements: [] }] });
    },
    async interrupt() {
      const running = turn;
      if (!running) return;
      if (running.id) await wire.request('turn/interrupt', { threadId, turnId: running.id }).catch(() => undefined);
      // An engine that does not stop by itself is stopped.
      const late = setTimeout(() => { if (turn === running) { finish(null, 'interrupted'); void stop(); } }, 5000); late.unref?.();
    },
    async compact() {
      const done = new Promise<void>((resolve, reject) => { turn = { id: '', resolve: () => resolve(), reject, started: () => undefined, signal: new AbortController().signal, interrupted: false }; });
      done.catch(() => undefined);
      try { await wire.request('thread/compact/start', { threadId }); } catch (error) { turn = null; throw error; }
      await done;
    },
    async rewind(native) { await wire.request('thread/revert', { threadId, beforeTurnId: native }); },
    async rename(next) { title = next; await wire.request('thread/name/set', { threadId, name: next }); },
    async commands(): Promise<AgentCommand[]> { return []; },
    close: stop,
  };
}

/** The allowance windows of the account, as Codex reports them. */
export function codexAllowance(raw: unknown): NonNullable<AgentUsage['allowance']> {
  const limits = obj(raw);
  return [limits.primary, limits.secondary].map(obj).filter(entry => typeof entry.usedPercent === 'number').map(entry => ({ usedPercent: entry.usedPercent as number,
    ...(typeof entry.windowDurationMins === 'number' ? { minutes: entry.windowDurationMins } : {}), ...(typeof entry.resetsAt === 'number' ? { resetsAt: entry.resetsAt * 1000 } : {}) }));
}
