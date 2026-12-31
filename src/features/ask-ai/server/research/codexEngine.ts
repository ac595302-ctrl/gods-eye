import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { ownFolder, spawnOwned } from '../../../../platform/process/server/ownedProcesses';
import { createIntelPluginAccess } from './intelPluginAccess';
import { intelPluginPolicy, checkIntelPluginScope, intelPluginEvent, type IntelPluginPolicy } from './intelPluginPolicy';
import { ResearchError } from './researchError';
import type { EngineAccessSwitch } from './engineAccess';
import { nativeSessionDirectory } from './nativeSessionDirectory';
import { ENGINE_TOOLS } from './engineTools';
import { NativeAgents } from './nativeAgents';
import { cachedCodexPlugins } from './extensionCatalog';
import { createHash, randomUUID } from 'node:crypto';
import { resolveProgram } from '../programPath';
import { constants as fsConstants } from 'node:fs';
import { access, mkdir, mkdtemp, open as openFile, readdir, realpath, rm, symlink, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ResearchEngine, ResearchEngineRun, ResearchEngineStatus, ResearchLogin, ResearchModel, ResearchTool, ResearchNativeSession } from '../../../../shared/externalResearch';
import type { ResearchDiscoveryStatus } from '../../../../shared/researchDiscovery';
import { titleWithin } from '../../../../shared/wordLines';
import { researchQuestionsSchema } from './questions';
import { RESEARCH_MESSAGE_CHARS, ResearchMessageBudgetError } from '../../../../shared/researchMessages';
import { codexDeveloperInstructions } from './codexInstructions';
import { nativeWebTraceSummary } from './nativeWebPolicy';
import { PLUGIN_IMAGE_TOOL, splitPluginImages } from './pluginResultImages';
import { toolFailureText } from './researchError';
import { nativeTurnFailureCode } from './nativeTurnFailure';
import { readNativeGeneratedImage, readNativeInlineImage, retireNativeGeneratedImage } from './generatedImages';
import {researchGoalCommandSchema,publicNativeGoal,type ResearchGoalCommand} from '../../../../shared/researchGoalSchema';
import { sourceJobQuotaAvailable, sourceJobTokenUsage, sourceJobPrimaryQuota } from './sourceJobQuota';

const PROFILE = 'gods-eye-research-read';
/** One event carries a whole message, and an answer has no limit. These two stop a broken program. */
const MAX_LINE_BYTES = 128 * 1024 * 1024;
const MAX_TOTAL_OUTPUT_BYTES = 1024 * 1024 * 1024;
// Full operator-editable V5 graphs have a 7 MB host input ceiling. Preserve
// them intact across local RPC; tool-result/output budgets remain unchanged.
const MAX_REQUEST_BYTES = 8_388_608;
const SAFE_FAILURE = 'Codex Research could not complete safely. Refresh engine status and try again.';
const AUTH_FAILURE = 'Codex Research needs file-backed native ChatGPT sign-in. If your account is keychain-only, complete sign-in here once.';
const PROFILE_FAILURE = 'Codex Research could not verify its restricted, no-network permission profile.';
const ALLOWED_TOOLS = ENGINE_TOOLS;
/** Tools only the root research thread may call; native child agents never inherit them. */
const PARENT_ONLY_TOOLS: ReadonlySet<string> = new Set(['public_source_media', 'live_search', 'live_map', 'feed_search', 'feed_read', 'neural_search', 'neural_read', 'memory_search', 'memory_read', 'map_context', 'market_read', 'market_history', 'market_bars', 'run_program', 'market_fundamentals', 'market_strategy', 'dataset_read', 'sports_read', 'research_ui', 'research_plugin', 'research_plugin_image', 'research_gmail_action', 'research_experts']);
const INFORMATIONAL_NOTIFICATIONS = new Set([
  'deprecationNotice', 'configWarning',
  'account/updated', 'account/rateLimits/updated', 'remoteControl/status/changed',
  // Installed app-server emits this read/unread lifecycle marker just before
  // turn/completed, without a turnId. It carries no answer or tool authority.
  'thread/readState/changed',
  'thread/status/changed', 'thread/tokenUsage/updated', 'thread/name/updated', 'thread/settings/updated',
  'thread/goal/cleared','thread/goal/updated',
]);

type JsonObject = Record<string, unknown>;
type ProcessFactory = (command: string, args: string[], options: SpawnOptions) => ChildProcess;
export interface CodexResearchEngineOptions {
  accessSwitch?: EngineAccessSwitch;
  intelPluginSettings?: { file?: string };
  codexPath?: string;
  nativeCodexHome?: string;
  tempRoot?: string;
  sessionRoot?: string;
  processFactory?: ProcessFactory;
  requestTimeoutMs?: number;
  loginTimeoutMs?: number;
  runTimeoutMs?: number;
  maxLineBytes?: number;
  maxTotalOutputBytes?: number;
  maxRequestBytes?: number;
  killGraceMs?: number;
}

export class CodexResearchError extends Error {
  constructor(readonly code: string, message = SAFE_FAILURE) { super(message); this.name = 'CodexResearchError'; }
}
/** What the window or the store refused: an answer that is too long says so; all else stays the general fault. */
const callbackFault = (error: unknown) => new CodexResearchError(error instanceof ResearchMessageBudgetError ? 'protocol_message_budget' : 'host_callback');
const failed = () => new CodexResearchError('protocol');
const CODEX_NOT_INSTALLED = 'Codex is not installed on this computer. Install the Codex app or the Codex CLI, sign in, then retry.';
const obj = (value: unknown): JsonObject => value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
const isText = (value: unknown): value is string => typeof value === 'string';
const safeJson = (value: unknown) => {
  try { return JSON.stringify(value); } catch { throw failed(); }
};

/** The tool names in the first line of a thread's own record; null when that line does not name any. */
async function firstLineTools(file: string): Promise<ReadonlySet<string> | null> {
  const handle = await openFile(file, 'r');
  try {
    const parts: Buffer[] = [];
    for (let at = 0, end = -1; end < 0 && at < 4_000_000;) {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(262_144), 0, 262_144, at); if (!bytesRead) break;
      const part = buffer.subarray(0, bytesRead); end = part.indexOf(10); parts.push(end < 0 ? part : part.subarray(0, end)); at += bytesRead;
    }
    const tools = obj(obj(JSON.parse(Buffer.concat(parts).toString('utf8'))).payload).dynamic_tools;
    return Array.isArray(tools) ? new Set(tools.map(tool => String(obj(tool).name || ''))) : null;
  } catch { return null; } finally { await handle.close(); }
}
function requestFailure(method: string, errorValue: unknown): CodexResearchError {
  const rpcError = obj(errorValue);
  const detail = isText(rpcError.message) ? rpcError.message : '';
  if (method === 'account/read' || method === 'model/list') {
    if (/\b401\b|unauthenticated|unauthorized|authentication required/i.test(detail)) return new CodexResearchError('discovery_auth', 'Native account verification was refused. Verify sign-in before retrying.');
    if (/\b403\b|forbidden|permission denied/i.test(detail)) return new CodexResearchError('discovery_denied', 'Native model discovery permission was refused. Review access before retrying.');
    if (/\b400\b|invalid request/i.test(detail)) return new CodexResearchError('discovery_invalid', 'Native discovery rejected the request. Check runtime compatibility.');
    if (/\b404\b|not found/i.test(detail)) return new CodexResearchError('discovery_missing', 'Native discovery is unavailable in this runtime. Check runtime compatibility.');
  }
  if (method === 'app/list') {
    const reason = /401|unauth|token|sign.in/i.test(detail) ? 'catalog_auth' : /403|forbidden|permission/i.test(detail) ? 'catalog_denied' : /fetch|network|connect|request|http/i.test(detail) ? 'catalog_network' : 'catalog_runtime';
    return new CodexResearchError(reason);
  }
  if (method === 'thread/start' && /sandbox|failed to initialize session|execvp/i.test(detail)) {
    return new CodexResearchError('sandbox_setup', 'Codex could not initialize its restricted local sandbox. Verify the installed Codex executable is available to the sandbox.');
  }
  if (method === 'thread/start') return new CodexResearchError('thread_start', 'Codex could not create the restricted research thread.');
  if (method === 'turn/start') return new CodexResearchError('turn_start', 'Codex could not start the research turn.');
  if (method === 'permissionProfile/list') return new CodexResearchError('permissions', PROFILE_FAILURE);
  return failed();
}

export async function executableReadPaths(command: string): Promise<string[]> {
  const candidates = path.isAbsolute(command) || command.includes(path.sep)
    ? [path.resolve(command)]
    : (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((directory) => path.join(directory, command));
  for (const candidate of candidates) {
    try {
      await access(candidate, fsConstants.X_OK);
      // execvp resolves the symlink before launching the sandboxed helper.
      // The binary alone is insufficient for path traversal: grant read only
      // to that resolved file and its immediate install directory.
      const resolved = await realpath(candidate);
      return [...new Set([resolved, path.dirname(resolved)])];
    } catch { /* keep resolving PATH entries */ }
  }
  return [];
}

/** True when the command can be started: found and executable, or on Windows found with one of PATHEXT's extensions
 * (an npm-installed CLI is codex.cmd). A missing program is "not installed", never a temporary discovery failure. */
async function codexCommandPresent(command: string, executablePaths: string[]): Promise<boolean> {
  if (executablePaths.length) return true;
  if (process.platform !== 'win32') return false;
  const extensions = (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean);
  const bases = path.isAbsolute(command) || command.includes(path.sep) ? [path.resolve(command)]
    : (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((directory) => path.join(directory, command));
  for (const base of bases) for (const candidate of [base, ...extensions.map((extension) => base + extension)]) {
    try { await access(candidate, fsConstants.F_OK); return true; } catch { /* keep looking */ }
  }
  return false;
}

export async function defaultCodexCommand(): Promise<string> {
  const override = process.env.GODS_EYE_CODEX_PATH?.trim();
  if (override) return override;
  // Prefer the already installed desktop runtime so its model catalog and
  // protocol track the app. This neither updates the global CLI nor installs it.
  if (process.platform === 'darwin') {
    for (const candidate of [
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
      '/Applications/Codex.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
    ]) {
      try { await access(candidate, fsConstants.X_OK); return candidate; } catch { /* fallback to PATH */ }
    }
  }
  return 'codex';
}

function makeConfig(executablePaths: string[] = [], sourceStructuring = false): string {
  // This is deliberately generated only inside the disposable CODEX_HOME. The
  // named profile is checked again via app-server before any thread is started.
  return `approval_policy = "never"
cli_auth_credentials_store = "file"
web_search = "${sourceStructuring ? 'disabled' : 'live'}"
default_permissions = "${PROFILE}"
project_doc_max_bytes = 0

[permissions.${PROFILE}]
description = "Read-only temporary research workspace; no network"

[permissions.${PROFILE}.filesystem]
":minimal" = "read"
${executablePaths.map((entry) => `${JSON.stringify(entry)} = "read"`).join('\n')}

[permissions.${PROFILE}.filesystem.":workspace_roots"]
"." = "read"

[permissions.${PROFILE}.network]
enabled = false

[features]
apps = false
plugins = false
image_generation = false
shell_tool = false
unified_exec = false
multi_agent = ${sourceStructuring ? 'false' : 'true'}
hooks = false
skill_mcp_dependency_install = false
browser_use = false
computer_use = false

[features.code_mode]
enabled = false

[tools]
view_image = false

[memories]
use_memories = false
generate_memories = false

[agents]
enabled = true
max_concurrent_threads_per_session = 3
max_threads = 3
max_depth = 1

[mcp_servers]

[plugins]
`;
}

function threadConfig(nativeExperts = true, nativeImages = false, sourceStructuring = false, policy?: IntelPluginPolicy): JsonObject {
  return {
    approval_policy: 'never', web_search: sourceStructuring ? 'disabled' : 'live', mcp_servers: {}, plugins: {},
    ...(policy ? { apps: policy.apps } : {}),
    // These are app-owned evidence workspaces, not coding projects. Parent
    // AGENTS.md scans are outside this sandbox and must not supply instructions.
    project_doc_max_bytes: 0,
    features: {
      apps: Boolean(policy?.items.length), plugins: false, shell_tool: false, unified_exec: false, multi_agent: nativeExperts, image_generation:nativeImages,
      hooks: false, skill_mcp_dependency_install: false,
      browser_use: false, computer_use: false, code_mode: { enabled: false },
    },
    tools: { view_image: false }, memories: { use_memories: false, generate_memories: false },
    agents: { enabled: nativeExperts, max_concurrent_threads_per_session: 3, max_threads: 3, max_depth: 1 },
  };
}

function cleanEnvironment(codeHome: string, tempHome: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { CODEX_HOME: codeHome, HOME: tempHome, TMPDIR: path.join(tempHome, 'tmp'), TMP: path.join(tempHome, 'tmp'), TEMP: path.join(tempHome, 'tmp') };
  for (const key of ['PATH', 'LANG', 'LC_ALL', 'TERM', 'NO_COLOR']) if (process.env[key]) env[key] = process.env[key];
  return env;
}

class AppServerClient {
  readonly root: string;
  readonly cwd: string;
  readonly codeHome: string;
  readonly child: ChildProcess;
  private lineChunks: Buffer[] = [];
  private lineBytes = 0;
  private totalOutputBytes = 0;
  private ordinaryOutputBytes = 0;
  private nextId = 1;
  private readonly pending = new Map<number, { method: string; resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout }>();
  private readonly notifications = new Set<(method: string, params: JsonObject) => void>();
  private readonly serverRequests = new Set<(method: string, id: unknown, params: JsonObject) => void>();
  private readonly fatalListeners = new Set<(error: CodexResearchError) => void>();
  private fatalError: CodexResearchError | null = null;
  private exited = false;
  private resolveExit!: () => void;
  private readonly exitPromise = new Promise<void>((resolve) => { this.resolveExit = resolve; });
  private disposed = false;

  private constructor(root: string, cwd: string, codeHome: string, child: ChildProcess, private readonly options: CodexResearchEngineOptions, private readonly durable = false, private readonly imageOutput = false) {
    this.root = root; this.cwd = cwd; this.codeHome = codeHome; this.child = child;
    for (const pipe of [child.stdin, child.stdout, child.stderr]) pipe?.on('error', () => { if (!this.disposed) this.fail(); });
    child.stdout?.on('data', (chunk: Buffer | string) => this.consume(chunk));
    child.on('error', () => this.fail());
    child.on('exit', () => { this.exited = true; this.resolveExit(); if (!this.disposed) this.fail(); });
    child.on('close', () => { this.exited = true; this.resolveExit(); if (!this.disposed) this.fail(); });
  }

  static async create(options: CodexResearchEngineOptions, mode: 'isolated' | 'native-login' | 'account-catalog' = 'isolated', session?: ResearchNativeSession, imageOutput = false, sourceStructuring = false, accountApps = false): Promise<AppServerClient> {
    const root = session && mode === 'isolated' ? await nativeSessionDirectory('codex', session.key, session.directory ?? options.sessionRoot) : await mkdtemp(path.join(options.tempRoot ?? os.tmpdir(), 'gods-eye-codex-research-'));
    const cwd = path.join(root, 'workspace');
    if (!(session && mode === 'isolated')) ownFolder(root);
    const nativeHome = options.nativeCodexHome ?? process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
    const codeHome = mode === 'native-login' ? nativeHome : path.join(root, 'codex-home');
    const requestedCommand = options.codexPath ?? (options.processFactory ? 'codex' : await defaultCodexCommand());
    let child: ChildProcess | null = null;
    let client: AppServerClient | null = null;
    try {
      const program = options.processFactory ? { command: requestedCommand, args: [] } : resolveProgram(requestedCommand);
      const executablePaths = await executableReadPaths(program.args[0] ?? program.command);
      if (!options.processFactory && !await codexCommandPresent(requestedCommand, executablePaths)) throw new CodexResearchError('not_installed', CODEX_NOT_INSTALLED);
      // The macOS helper re-execs argv[0]. Launch the real executable rather
      // than a PATH symlink, without widening its filesystem permissions.
      const command = options.processFactory ? requestedCommand : program.args.length ? program.command : executablePaths[0] ?? program.command;
      await mkdir(cwd, { recursive: true, mode: 0o700 });
      await mkdir(path.join(root, 'tmp'), { recursive: true, mode: 0o700 });
      if (mode !== 'native-login') {
        await mkdir(codeHome, { recursive: true, mode: 0o700 });
        const config = makeConfig(executablePaths, sourceStructuring);
        await writeFile(path.join(codeHome, 'config.toml'), mode === 'account-catalog' || accountApps ? config.replace('apps = false', 'apps = true') : config, { mode: 0o600 });
        // A missing CODEX_HOME/auth.json is normal before first login. Link
        // only this path when its parent exists; never read or copy its bytes.
        try { await access(nativeHome); await symlink(path.join(nativeHome, 'auth.json'), path.join(codeHome, 'auth.json')); } catch { /* unauthenticated status must remain available */ }
      } else {
        // Native login must target the durable auth path. In particular, do
        // not symlink auth.json into a disposable CODEX_HOME: Codex may commit
        // auth atomically by replacing that pathname, which would strand the
        // successful login in the temporary directory.
        await mkdir(codeHome, { recursive: true, mode: 0o700 });
      }
      const factory = options.processFactory ?? spawnOwned;
      const loginOverrides = mode === 'native-login' ? [
        '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'multi_agent', '--disable', 'apps', '--disable', 'plugins',
        '--disable', 'web_search', '--disable', 'browser_use', '--disable', 'computer_use', '--config', 'mcp_servers={}', '--config', 'plugins={}',
        '--config', 'cli_auth_credentials_store="file"',
        '--disable', 'hooks', '--disable', 'skill_mcp_dependency_install',
      ] : [];
      child = factory(command, [...program.args, 'app-server', ...loginOverrides, ...(sourceStructuring ? ['--disable','web_search','--disable','multi_agent','--config','web_search="disabled"'] : [])], {
        cwd, env: cleanEnvironment(codeHome, root), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
      });
      client = new AppServerClient(root, cwd, codeHome, child, options, Boolean(session), imageOutput);
      await client.request('initialize', { clientInfo: { name: 'gods-eye-research', title: 'Gods Eye Research', version: '1' }, capabilities: { experimentalApi: true } });
      client.notify('initialized', {});
      return client;
    } catch (error) {
      if (client) await client.terminate();
      else child?.kill('SIGTERM');
      if (!session) await rm(root, { recursive: true, force: true }).catch(() => undefined);
      if (error instanceof CodexResearchError) throw error;
      throw new CodexResearchError('start');
    }
  }

  private consume(chunk: Buffer | string) {
    if (this.disposed || this.fatalError) return;
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.totalOutputBytes += bytes.byteLength;
    if (this.totalOutputBytes > (this.imageOutput ? 64 * 1024 * 1024 : this.options.maxTotalOutputBytes ?? MAX_TOTAL_OUTPUT_BYTES)) { this.fail(); return; }
    const lineLimit = this.imageOutput ? 24 * 1024 * 1024 : this.options.maxLineBytes ?? MAX_LINE_BYTES;
    for (let offset=0;offset<bytes.length;) {
      const end=bytes.indexOf(0x0a,offset);
      const segment=bytes.subarray(offset,end<0?bytes.length:end);
      if(this.lineBytes+segment.length>lineLimit){this.fail(new CodexResearchError('protocol_output_budget'));return;}
      this.lineChunks.push(segment);this.lineBytes+=segment.length;
      if(end<0)return;
      const newline=this.lineBytes;
      // One bounded allocation per complete record, not one full-copy per pipe
      // chunk. Large raster JSON events otherwise create quadratic copy pressure.
      const line=Buffer.concat(this.lineChunks,this.lineBytes).toString('utf8').trim();
      this.lineChunks=[];this.lineBytes=0;offset=end+1;
      if (!line) continue;
      let message: JsonObject;
      try { message = obj(JSON.parse(line)); } catch { this.fail(new CodexResearchError('protocol_frame')); return; }
      const params=obj(message.params),turn=obj(params.turn);
      const mediaItems=this.imageOutput&&!Object.hasOwn(message,'id')?(['item/started','item/completed'].includes(String(message.method))?[obj(params.item)]:message.method==='turn/completed'&&Array.isArray(turn.items)?turn.items.map(obj):[]):[];
      const images=mediaItems.filter(item=>item.type==='imageGeneration');
      if(images.length>2){this.fail();return;}
      let mediaBytes=0;
      for(const item of images){if(typeof item.result==='string'&&item.result.length){if(item.result.length>Math.ceil(8*1024*1024/3)*4||!/^[A-Za-z0-9+/]*={0,2}$/.test(item.result)){this.fail();return;}mediaBytes+=item.result.length;}}
      const ordinaryBytes=newline+1-mediaBytes;
      this.ordinaryOutputBytes+=ordinaryBytes;
      if(ordinaryBytes>(this.options.maxLineBytes??MAX_LINE_BYTES)||this.ordinaryOutputBytes>(this.options.maxTotalOutputBytes??MAX_TOTAL_OUTPUT_BYTES)){this.fail(new CodexResearchError('protocol_output_budget'));return;}
      if (Object.hasOwn(message, 'method')) {
        const method = isText(message.method) ? message.method : '';
        const params = obj(message.params);
        if (Object.hasOwn(message, 'id')) {
          let handled = false;
          try {
            for (const listener of this.serverRequests) { listener(method, message.id, params); handled = true; }
          } catch { this.fail(new CodexResearchError('host_callback', 'Research event handling failed. This turn was stopped safely; existing evidence is retained.')); return; }
          if (!handled) this.replyError(message.id, -32601, 'Unsupported request.');
        } else {
          // These listeners run on the child's pipe, outside run()'s awaited
          // try/catch. Source-budget and late cancellation errors must fail this
          // client/turn, never escape as an uncaught backend exception.
          try {
            for (const listener of this.notifications) listener(method, params);
          } catch { this.fail(new CodexResearchError('host_callback', 'Research event handling failed. This turn was stopped safely; existing evidence is retained.')); return; }
        }
      } else if (Object.hasOwn(message, 'id')) {
        const id = message.id;
        if (typeof id !== 'number') { this.fail(new CodexResearchError('protocol_frame')); return; }
        const pending = this.pending.get(id);
        if (!pending) continue;
        clearTimeout(pending.timer); this.pending.delete(id);
        if (Object.hasOwn(message, 'error')) pending.reject(requestFailure(pending.method, message.error)); else pending.resolve(message.result);
      } else { this.fail(new CodexResearchError('protocol_frame')); return; }
    }
  }

  private fail(error: CodexResearchError = failed()) {
    if (this.fatalError) return;
    this.fatalError = error;
    this.lineChunks=[];this.lineBytes=0;
    for (const [, pending] of this.pending) { clearTimeout(pending.timer); pending.reject(this.fatalError); }
    this.pending.clear();
    for (const listener of this.fatalListeners) listener(this.fatalError);
    if (!this.exited) this.child.kill('SIGTERM');
  }

  onNotification(listener: (method: string, params: JsonObject) => void) { this.notifications.add(listener); return () => this.notifications.delete(listener); }
  onServerRequest(listener: (method: string, id: unknown, params: JsonObject) => void) { this.serverRequests.add(listener); return () => this.serverRequests.delete(listener); }
  onFatal(listener: (error: CodexResearchError) => void) { this.fatalListeners.add(listener); return () => this.fatalListeners.delete(listener); }

  private write(message: JsonObject) {
    if (this.fatalError || this.exited || !this.child.stdin) throw failed();
    const line = `${safeJson(message)}\n`;
    if (Buffer.byteLength(line) > (this.options.maxRequestBytes ?? MAX_REQUEST_BYTES)) throw new CodexResearchError('request_size');
    this.child.stdin.write(line, (error) => { if (error) this.fail(); });
  }
  notify(method: string, params: JsonObject) { this.write({ jsonrpc: '2.0', method, params }); }
  reply(id: unknown, result: unknown) { this.write({ jsonrpc: '2.0', id, result }); }
  replyError(id: unknown, code: number, message: string) { this.write({ jsonrpc: '2.0', id, error: { code, message } }); }

  request(method: string, params: JsonObject): Promise<unknown> {
    if (this.fatalError || this.exited) return Promise.reject(failed());
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.pending.delete(id); reject(new CodexResearchError('timeout')); }, this.options.requestTimeoutMs ?? 15_000);
      this.pending.set(id, { method, resolve, reject, timer: timeout });
      try { this.write({ jsonrpc: '2.0', id, method, params }); }
      catch { clearTimeout(timeout); this.pending.delete(id); reject(failed()); }
    });
  }

  async terminate(graceMs = this.options.killGraceMs ?? 700): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    for (const [, pending] of this.pending) { clearTimeout(pending.timer); pending.reject(failed()); }
    this.pending.clear();
    if (!this.exited) {
      this.child.kill('SIGTERM');
      await Promise.race([this.exitPromise, new Promise((resolve) => setTimeout(resolve, graceMs))]);
      if (!this.exited) { this.child.kill('SIGKILL'); await Promise.race([this.exitPromise, new Promise((resolve) => setTimeout(resolve, graceMs))]); }
    }
    if (!this.durable) await rm(this.root, { recursive: true, force: true }).catch(() => undefined);
  }
}

function toolsFromResponse(response: unknown): ResearchModel[] {
  const rows = obj(response).data;
  if (!Array.isArray(rows)) throw failed();
  return rows.map((raw): ResearchModel | null => {
    const model = obj(raw);
    const id = isText(model.id) ? model.id : isText(model.model) ? model.model : '';
    if (!id || !isText(model.displayName)) return null;
    const effortRows = Array.isArray(model.supportedReasoningEfforts) ? model.supportedReasoningEfforts : [];
    const efforts = effortRows.map((entry) => obj(entry).reasoningEffort).filter((entry): entry is string => isText(entry));
    const requestedDefault = isText(model.defaultReasoningEffort) ? model.defaultReasoningEffort : undefined;
    const defaultEffort = requestedDefault && efforts.includes(requestedDefault) ? requestedDefault : undefined;
    return { id, name: model.displayName, provider: 'codex', efforts, ...(defaultEffort ? { defaultEffort } : {}) };
  }).filter((model): model is ResearchModel => model !== null);
}

async function readModels(client: AppServerClient): Promise<ResearchModel[]> {
  const all: ResearchModel[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const response = obj(await client.request('model/list', { limit: 100, includeHidden: true, ...(cursor ? { cursor } : {}) }));
    all.push(...toolsFromResponse(response));
    cursor = isText(response.nextCursor) ? response.nextCursor : undefined;
    if (!cursor) return all;
  }
  if (cursor) throw failed();
  return all;
}

async function readAccountState(client: AppServerClient): Promise<{ authenticated: boolean; identity?: string }> {
  const response = obj(await client.request('account/read', { refreshToken: false }));
  if (!Object.hasOwn(response, 'account') || response.account !== null && !['chatgpt', 'apiKey'].includes(String(obj(response.account).type))) throw failed();
  const account = obj(response.account);
  return { authenticated: account.type === 'chatgpt', identity: account.type === 'chatgpt' && isText(account.email) && account.email.trim()
    ? createHash('sha256').update(JSON.stringify([account.email.trim().toLowerCase(),
      isText(account.workspaceName) ? account.workspaceName.trim() : ''])).digest('hex') : undefined };
}

function finalAnswer(turnValue: unknown, completedItems: Map<string, JsonObject>, planMode = false): string {
  const turn = obj(turnValue);
  // Completed notifications can carry the result while turn/completed has an
  // empty items array. Use only completed, root-bound streams—not deltas.
  const items = [...completedItems.values(), ...(Array.isArray(turn.items) ? turn.items.map(obj) : [])];
  const messages = items.filter((item) => item.type === 'agentMessage' && isText(item.text) && item.text.trim());
  const plan = planMode ? [...items].reverse().find(item => item.type === 'plan' && isText(item.text) && item.text.trim()) : undefined;
  const final = [...messages].reverse().find((item) => item.phase === 'final_answer') ?? plan ?? messages.at(-1);
  return final && isText(final.text) ? final.text : '';
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number, onTimeout = () => failed()): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(onTimeout()), timeoutMs); })])
    .finally(() => clearTimeout(timer!));
}

export type CodexResearchStatus = ResearchDiscoveryStatus & { disabled: boolean };
export type CodexResearchEngine = ResearchEngine & { setEnabled(enabled: boolean): Promise<CodexResearchStatus> };

export function createCodexResearchEngine(options: CodexResearchEngineOptions = {}): CodexResearchEngine {
  let activeLogin: { client: AppServerClient; loginId: string; result: ResearchLogin; timer: NodeJS.Timeout } | null = null;
  let lastLogin: { loginId: string; result: ResearchLogin } | null = null;
  const activeRuns = new Set<{ abort(): Promise<void> }>();
  const activeClients = new Set<AppServerClient>();
  let disposed = false;
  let enabled = options.accessSwitch?.read() ?? true;
  let modelCatalog: { models: ResearchModel[]; at: number; identity: string } | null = null;
  let catalogRevision = 0;
  const invalidateMetadata = () => { modelCatalog = null; catalogRevision++; };
  const startClient = async (mode: 'isolated' | 'native-login' | 'account-catalog' = 'isolated', session?: ResearchNativeSession, imageOutput = false, sourceStructuring = false, accountApps = false) => {
    const client = await AppServerClient.create(options, mode, session, imageOutput, sourceStructuring, accountApps);
    if (disposed) { await client.terminate(); throw new CodexResearchError('disposed'); }
    activeClients.add(client);
    return client;
  };
  const stopClient = async (client: AppServerClient) => { activeClients.delete(client); await client.terminate(); };

  // Do not touch Codex on launch. An explicit visit to the selector loads installed, callable tools only.
  let discovering = false;
  const intelPlugins = options.intelPluginSettings && createIntelPluginAccess(async signal => {
    if (!enabled || disposed) throw new ResearchError('codex_disabled', 'Connect Codex in Engines to choose plugins.', 409);
    if (discovering) throw new ResearchError('plugin_busy', 'A Codex plugin check is already running. Try again shortly.', 409);
    discovering = true;
    let client: AppServerClient | undefined;
    const abort = () => { void client?.terminate(); };
    signal.addEventListener('abort', abort, { once: true });
    try {
      client = await startClient('account-catalog');
      signal.throwIfAborted();
      client.onServerRequest((_method, id) => client?.replyError(id, -32601, 'No actions during discovery.'));
      const account = await readAccountState(client);
      if (!account.identity) throw new ResearchError('codex_sign_in', 'Sign in to Codex in Engines to see your plugins.', 409);
      const { items } = await intelPluginPolicy(client);
      if (!enabled || disposed || signal.aborted) throw failed();
      return { items, owner: account.identity };
    } catch (error) {
      if (error instanceof ResearchError) throw error;
      throw new ResearchError('codex_plugins', 'Could not read connected plugins. Check your Codex sign-in and runtime, then try again.', 503);
    } finally {
      signal.removeEventListener('abort', abort);
      discovering = false;
      if (client) await stopClient(client);
    }
  }, options.intelPluginSettings.file);
  const status = async (signal?: AbortSignal): Promise<CodexResearchStatus> => {
    let removeAbort: (() => void) | undefined;
    let verifiedAccount: { authenticated: boolean; identity?: string } | undefined;
    let catalogIdentity: string | undefined;
    if (signal?.aborted) throw new CodexResearchError('cancelled', 'Codex status request cancelled.');
    let client: AppServerClient | null = null;
    try {
      client = await startClient();
      if (signal?.aborted) throw new CodexResearchError('cancelled', 'Codex status request cancelled.');
      const abort = () => { void client?.terminate(); };
      signal?.addEventListener('abort', abort, { once: true });
      removeAbort = () => signal?.removeEventListener('abort', abort);
      // Model names/effort metadata are not account authority. Avoid a cold
      // catalog network lookup on every pane entry; native run() below still
      // re-reads BOTH account and models before starting a turn.
      const account = await readAccountState(client);
      verifiedAccount = account;
      // Account identity is checked BEFORE warm metadata is used; unknown identity
      // never authorizes cross-account reuse. No credential bytes are read here.
      const nativeHome = options.nativeCodexHome ?? process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
      // Isolated codeHome changes for each process, so use the durable home namespace.
      catalogIdentity = account.identity ? createHash('sha256').update(`${nativeHome}\0${account.identity}`).digest('hex') : undefined;
      if (!account.authenticated || !catalogIdentity || modelCatalog?.identity !== catalogIdentity) invalidateMetadata();
      if (!account.authenticated) return { id: 'codex', installed: true, authenticated: false, models: [], disabled: !enabled,
        health: 'healthy', validatedAt: Date.now(), error: AUTH_FAILURE };
      const revision = catalogRevision;
      const warmModels = modelCatalog && Date.now() - modelCatalog.at < 5 * 60_000 ? modelCatalog.models : null;
      const models = warmModels ?? await readModels(client);
      const providerCapabilities=await client.request('modelProvider/capabilities/read',{}).then(obj).catch(()=>({} as JsonObject));
      if (account.authenticated && catalogIdentity && !warmModels && revision === catalogRevision) modelCatalog = { models, at: Date.now(), identity: catalogIdentity };
      removeAbort(); removeAbort = undefined;
      if (signal?.aborted) throw new CodexResearchError('cancelled', 'Codex status request cancelled.');
      return { id: 'codex', installed: true, authenticated: account.authenticated, models, disabled: !enabled,
        capabilities: { nativeWebSearch: true, nativeImageGeneration:providerCapabilities.imageGeneration===true, browser: false, computerUse: false, note: 'Native public web search is configured. Generated illustrations require explicit opt-in and native capability support. Interactive browser/computer control is not connected.' },
        catalogIdentity, health: 'healthy', validatedAt: Date.now(), ...(!account.authenticated ? { error: AUTH_FAILURE } : {}) };
    } catch (error) {
      if (signal?.aborted) throw new CodexResearchError('cancelled', 'Codex status request cancelled.');
      // A missing program is a plain answer, not a discovery failure to retry: Intel Search says to install it.
      if (error instanceof CodexResearchError && error.code === 'not_installed') return { id: 'codex', installed: false, authenticated: false, models: [],
        disabled: !enabled, health: 'healthy', validatedAt: Date.now(), error: CODEX_NOT_INSTALLED };
      if (verifiedAccount) {
        // Propagate a verified account switch even when the subsequent catalog
        // fails, so the browser can retire the old account's display metadata.
        const code = error instanceof CodexResearchError && ['discovery_auth', 'discovery_denied', 'discovery_invalid', 'discovery_missing'].includes(error.code)
          ? error.code : 'discovery_transient';
        return { id: 'codex', installed: true, authenticated: verifiedAccount.authenticated, disabled: !enabled,
          catalogIdentity, models: modelCatalog?.identity === catalogIdentity ? modelCatalog?.models || [] : [],
          health: 'unavailable', displayOnly: true, errorCode: code,
          error: code === 'discovery_transient' ? 'Codex model discovery is temporarily unavailable. Retry discovery; native sign-in has not been changed.' : (error as CodexResearchError).message };
      }
      if (error instanceof CodexResearchError && ['discovery_auth', 'discovery_denied', 'discovery_invalid', 'discovery_missing'].includes(error.code)) throw error;
      // Transport/protocol failure is not evidence of uninstall or logout.
      throw new CodexResearchError('discovery_transient', 'Codex model discovery is temporarily unavailable. Retry discovery; native sign-in has not been changed.');
    } finally { removeAbort?.(); if (client) await stopClient(client); }
  };

  const login = async (input?: { provider?: string; method?: number; code?: string; loginId?: string }): Promise<ResearchLogin> => {
    invalidateMetadata();
    if (!enabled) return { status: 'unsupported', message: 'Codex Research is disconnected in this app. Re-enable it before signing in.' };
    if (input?.provider && !['codex', 'chatgpt'].includes(input.provider)) return { status: 'unsupported', message: 'Codex login supports the native ChatGPT account only.' };
    if (disposed) return { status: 'unsupported', message: SAFE_FAILURE };
    if (input?.loginId && activeLogin?.loginId === input.loginId) return activeLogin.result;
    if (input?.loginId && lastLogin?.loginId === input.loginId) return lastLogin.result;
    if (input?.loginId) return { status: 'unsupported', message: 'That Codex sign-in request is no longer active.' };
    if (activeLogin) return activeLogin.result;
    let client: AppServerClient;
    try { client = await startClient('native-login'); } catch { return { status: 'unsupported', message: SAFE_FAILURE }; }
    try {
      const response = obj(await client.request('account/login/start', { type: 'chatgpt', useHostedLoginSuccessPage: true, appBrand: 'chatgpt' }));
      const loginId = isText(response.loginId) ? response.loginId : '';
      const url = isText(response.authUrl) ? response.authUrl : '';
      if (response.type !== 'chatgpt' || !loginId || !/^https:\/\//i.test(url)) { await stopClient(client); return { status: 'unsupported', message: 'Codex did not provide a supported ChatGPT sign-in URL.' }; }
      const result: ResearchLogin = { status: 'pending', loginId, url };
      const timer = setTimeout(() => { if (activeLogin?.loginId === loginId) void cancelLogin(); }, options.loginTimeoutMs ?? 5 * 60_000);
      activeLogin = { client, loginId, result, timer };
      lastLogin = { loginId, result };
      client.onNotification((method, params) => {
        if (method !== 'account/login/completed' || params.loginId !== loginId || !activeLogin) return;
        invalidateMetadata();
        clearTimeout(activeLogin.timer);
        activeLogin.result = params.success === true
          ? { status: 'completed', loginId, message: 'ChatGPT sign-in completed.' }
          : { status: 'unsupported', loginId, message: 'ChatGPT sign-in failed or was not completed. Try again.' };
        lastLogin = { loginId, result: activeLogin.result };
        const owned = activeLogin; activeLogin = null; void stopClient(owned.client);
      });
      client.onFatal(() => {
        if (activeLogin?.loginId !== loginId) return;
        clearTimeout(activeLogin.timer);
        lastLogin = { loginId, result: { status: 'unsupported', loginId, message: 'ChatGPT sign-in was interrupted. Try again.' } };
        const owned = activeLogin; activeLogin = null; void stopClient(owned.client);
      });
      return result;
    } catch { await stopClient(client); return { status: 'unsupported', message: SAFE_FAILURE }; }
  };

  const cancelLogin = async () => {
    const current = activeLogin;
    if (!current) return;
    activeLogin = null; clearTimeout(current.timer);
    try { await current.client.request('account/login/cancel', { loginId: current.loginId }); } catch { /* terminate below */ }
    lastLogin = { loginId: current.loginId, result: { status: 'unsupported', loginId: current.loginId, message: 'ChatGPT sign-in was cancelled.' } };
    await stopClient(current.client);
  };

  const run = async (input: ResearchEngineRun, compact = false): Promise<string> => {
    if (compact && !input.session?.threadId) throw new CodexResearchError('missing_thread', 'This chat has no native thread to compact yet.');
    if (!enabled) throw new CodexResearchError('disabled', 'Codex Research is disconnected in this app. Re-enable it before starting research.');
    if (disposed || input.signal.aborted) throw new CodexResearchError('cancelled', 'Codex Research was cancelled.');
    if (options.runTimeoutMs !== undefined && input.runTimeoutMs !== undefined && (!Number.isSafeInteger(input.runTimeoutMs) || input.runTimeoutMs < 1 || input.runTimeoutMs > 600000)) throw new CodexResearchError('budget', 'Invalid host-owned research deadline.');
    if (input.tools.length > ALLOWED_TOOLS.size || input.tools.some((tool) => !ALLOWED_TOOLS.has(tool.name)) || new Set(input.tools.map((tool) => tool.name)).size !== input.tools.length) throw new CodexResearchError('tools', 'Codex Research accepts only the supplied scoped gateway and UI tools.');
    if (input.synthesisReserveMs !== undefined && (!Number.isSafeInteger(input.synthesisReserveMs) || input.synthesisReserveMs < 1 || input.synthesisReserveMs > 90_000)) throw new CodexResearchError('budget', 'Invalid host-owned synthesis reserve.');
    if(input.publicResearchMode!==undefined&&!['feed_first','neural_first','map_first'].includes(input.publicResearchMode))throw new CodexResearchError('budget','Invalid host research routing.');
    if(input.synthesisReminderKind!==undefined&&!['report','research'].includes(input.synthesisReminderKind))throw new CodexResearchError('budget','Invalid host-owned synthesis purpose.');
    const sourceVision=input.capabilityProfile==='source-transcription';
    const sourceStructuring = input.capabilityProfile === 'source-structuring'||sourceVision;
    // Node scene building: no tools, sessions or delegation; bounded reference/scene images; native public web
    // search only when the host enables it (never with private Memory evidence in the request).
    const sceneBuilding = input.capabilityProfile === 'scene-building';
    // Lens picture lookup: the same isolation as scene building, with the picture and up to three of its regions.
    const imageLookup = input.capabilityProfile === 'image-lookup';
    // Report Studio AI Assist: the same isolation as scene building, without images; public web search only when the
    // person turned it on and the request holds no private Memory evidence or live dataset values.
    const studioAssist = input.capabilityProfile === 'studio-assist';
    const webDisabled = sourceStructuring || ((sceneBuilding || imageLookup || studioAssist) && input.allowNativeWebSearch !== true);
    if (input.capabilityProfile !== undefined && !sourceStructuring && !sceneBuilding && !imageLookup && !studioAssist) throw new CodexResearchError('capabilities');
    if (input.allowNativeWebSearch !== undefined && !sceneBuilding && !imageLookup && !studioAssist) throw new CodexResearchError('capabilities', 'Web search for scene building is a scene-building option only.');
    if (studioAssist && (input.tools.length || input.session || input.goalObjective || input.attachments?.length || input.allowNativeImageGeneration || input.allowNativeExperts !== false)) throw new CodexResearchError('capabilities', 'AI Assist runs without tools, saved sessions, attachments, image generation or delegation.');
    if (imageLookup){
      if (input.tools.length || input.session || input.goalObjective || input.allowNativeImageGeneration || input.allowNativeExperts !== false) throw new CodexResearchError('capabilities', 'Picture lookup runs without tools, saved sessions, image generation or delegation.');
      const images=input.attachments||[];
      if (!images.length||images.length>4||images.some(file=>file.kind!=='image'||!file.data||file.frames||file.audio||file.data.byteLength>6*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.mime))) throw new CodexResearchError('capabilities','Picture lookup accepts one to four bounded images.');
    }
    if (sceneBuilding){
      // A Build job keeps its own conversation in its own folder, so that an interrupted run can go on (21 Dec 2026);
      // the folder goes when the job ends. It never opens a saved chat.
      if (input.tools.length || input.session && !input.session.directory || input.goalObjective || input.allowNativeImageGeneration || input.allowNativeExperts !== false) throw new CodexResearchError('capabilities', 'Scene building runs without tools, saved chats, image generation or delegation.');
      const images=input.attachments||[];
      if (images.length>2||images.some(file=>file.kind!=='image'||!file.data||file.frames||file.audio||file.data.byteLength>6*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.mime))) throw new CodexResearchError('capabilities','Scene building accepts at most two bounded images.');
    }
    if (sourceStructuring && (input.tools.length || input.session || input.goalObjective || (!sourceVision&&input.attachments?.length) || input.allowNativeImageGeneration || input.allowNativeExperts !== false)) throw new CodexResearchError('capabilities', 'Source operations expose only bounded retained content, without tools, saved research sessions or delegation.');
    if(sourceVision){
      const images=input.attachments||[];
      if(images.length!==1||images.some(file=>file.kind!=='image'||!file.data||file.frames||file.audio||file.data.byteLength>6*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.mime)))throw new CodexResearchError('capabilities','Source transcription accepts one bounded original image only.');
    }
    const suppliedTools = new Set(input.tools.map((tool) => tool.name));
    // Plugin images reach a script only through this engine-local tool (pluginResultImages.ts).
    const offeredTools = suppliedTools.has('research_plugin') && !suppliedTools.has(PLUGIN_IMAGE_TOOL.name) ? [...input.tools, PLUGIN_IMAGE_TOOL] : input.tools;
    if (offeredTools !== input.tools) suppliedTools.add(PLUGIN_IMAGE_TOOL.name);
    const pluginImages = new Map<string, { imageUrl: string; reads: number }>();
    const operations = { client: null as AppServerClient | null, threadId: '', turnId: '' };
    const imagePaths: string[] = [];
    const generatedPaths = new Set<string>();
    const runStartedAt = Date.now();
    const cancellation = new AbortController();
    let synthesisTimer: ReturnType<typeof setTimeout> | undefined;
    let turnFinished = false;
    // Production turns are owned by caller cancellation, disconnect and engine shutdown.
    // An explicitly bounded engine is used by qualification fixtures.
    const effectiveTimeoutMs = options.runTimeoutMs === undefined ? undefined : Math.min(options.runTimeoutMs, input.runTimeoutMs ?? options.runTimeoutMs);
    let interruptStarted = false;
    const interrupt = async () => {
      if (interruptStarted) return; interruptStarted = true;
      const client = operations.client;
      if (client && operations.threadId && operations.turnId) {
        void client.request('turn/interrupt', { threadId: operations.threadId, turnId: operations.turnId }).catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      await client?.terminate();
    };
    const cancelRun = () => { cancellation.abort(new CodexResearchError('cancelled','Codex Research was cancelled.')); void interrupt(); };
    const grant = input.intelPluginBinding;
    if (grant && (!intelPlugins || grant !== intelPlugins.binding() || compact || input.capabilityProfile || input.mode === 'plan' || !input.onIntelPlugin)) {
      throw new CodexResearchError('plugin_scope', 'Codex plugins changed. Send the question again with your current selection.');
    }
    const unsubscribe = grant ? intelPlugins?.watch(cancelRun) : undefined;
    const runControl = { abort: async () => { cancelRun(); await interrupt(); } };
    activeRuns.add(runControl);
    const abort = cancelRun;
    input.signal.addEventListener('abort', abort, { once: true });
    const timer = effectiveTimeoutMs === undefined ? undefined : setTimeout(() => {
      cancellation.abort(new CodexResearchError('timeout', 'Codex reached its response time limit.'));
      void interrupt();
    }, effectiveTimeoutMs);
    const assertRunActive = () => {
      if (!enabled || disposed || input.signal.aborted || interruptStarted) throw new CodexResearchError('cancelled', 'Codex Research was cancelled.');
    };
    const cancellationBound = async <T>(work:Promise<T>):Promise<T> => {
      cancellation.signal.throwIfAborted();let rejectAbort:()=>void=()=>{};
      const cancelled=new Promise<never>((_resolve,reject)=>{rejectAbort=()=>reject(cancellation.signal.reason);cancellation.signal.addEventListener('abort',rejectAbort,{once:true});});
      try{return await Promise.race([work,cancelled]);}finally{cancellation.signal.removeEventListener('abort',rejectAbort);}
    };
    try {
      operations.client = await startClient('isolated', input.session, input.allowNativeImageGeneration===true&&Boolean(input.onNativeImage),webDisabled,Boolean(grant));
      const client = operations.client;
      assertRunActive();
      const currentAccount = await readAccountState(client);
      if (!currentAccount.authenticated) throw new CodexResearchError('auth', AUTH_FAILURE);
      let policy: IntelPluginPolicy | undefined;
      if (grant && intelPlugins) {
        const selected = intelPlugins.selected(grant, currentAccount.identity);
        if (!selected.length) throw new CodexResearchError('plugin_owner', 'Codex changed accounts. Choose plugins for this account or turn them off.');
        try { policy = await intelPluginPolicy(client, selected); }
        catch { throw new CodexResearchError('plugin_catalog', 'Codex could not check your plugins. Refresh the list or turn plugins off.'); }
        assertRunActive();
        if (policy.items.length !== selected.length) throw new CodexResearchError('plugin_unavailable', 'A chosen plugin is no longer connected. Refresh your selections in Intel Search.');
      }
      if (input.minimumRemainingPercent !== undefined) {
        if (input.capabilityProfile !== 'source-structuring' || input.minimumRemainingPercent < 5 || input.minimumRemainingPercent > 100) throw failed();
        let limits: unknown;
        try { limits = await client.request('account/rateLimits/read', {}); }
        catch { throw new CodexResearchError('source_quota', input.sourceQuota ? 'Background analysis paused: account allowance could not be checked.' : 'This did not start: your model allowance could not be checked.'); }
        if (!sourceJobQuotaAvailable(limits, input.minimumRemainingPercent)) throw new CodexResearchError('source_quota', input.sourceQuota ? 'Background analysis paused to preserve the remaining account allowance.' : `This did not start: ${input.minimumRemainingPercent}% or less of your model allowance is left.`);
        if(input.sourceQuota){const snapshot=sourceJobPrimaryQuota(limits);if(!snapshot)throw new CodexResearchError('source_quota','Background analysis is paused: this account reports no five-hour allowance, so its limit cannot be kept.');if(!input.sourceQuota(snapshot))throw new CodexResearchError('source_quota','Background analysis reached its five-hour usage guard.');}
      }
      if (input.session) {
        const account = obj(obj(await client.request('account/read', { refreshToken: false })).account);
        if (!isText(account.email) || !account.email) throw new CodexResearchError('account_binding', 'The native account identity could not be verified for this saved chat.');
        const fingerprint = createHash('sha256').update(account.email.toLowerCase()).digest('hex');
        const ownerFile = path.join(client.root, 'account-owner');
        let prior: string | undefined;
        try { prior = await readFile(ownerFile, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw failed(); }
        if (prior && prior !== fingerprint) throw new CodexResearchError('account_binding', 'This native thread belongs to another account. Start a new saved chat.');
        if (!prior) await writeFile(ownerFile, fingerprint, { mode: 0o600, flag: 'wx' });
      }
      const models = await readModels(client);
      assertRunActive();
      const model = models.find((entry) => entry.id === input.model);
      if (!model || (input.effort && !model.efforts.includes(input.effort))) throw new CodexResearchError('model', 'Choose a model and reasoning level returned by Codex.');
      const nativeImages=input.allowNativeImageGeneration===true&&Boolean(input.onNativeImage);
      if(nativeImages){const capabilities=obj(await client.request('modelProvider/capabilities/read',{}));if(capabilities.imageGeneration!==true)throw new CodexResearchError('image_unavailable','This native account/runtime does not expose image generation. No API-key fallback was attempted.');}
      const profileResponse = obj(await client.request('permissionProfile/list', { cwd: client.cwd }));
      const profiles = Array.isArray(profileResponse.data) ? profileResponse.data.map(obj) : [];
      if (!profiles.some((profile) => profile.id === PROFILE && profile.allowed === true)) throw new CodexResearchError('permissions', PROFILE_FAILURE);
      assertRunActive();
      const specs = offeredTools.map((tool: ResearchTool) => ({ type: 'function', name: tool.name, description: tool.description, inputSchema: tool.inputSchema }));
      const threadResponse = obj(await client.request(input.session?.threadId ? 'thread/resume' : 'thread/start', {
        // Native spawn resolves its parent from its rollout. Unsaved chats
        // materialize only inside a disposable private directory, still deleted
        // at the end of the run; saved chats retain their owned directory.
        ...(input.session?.threadId ? { threadId: input.session.threadId } : { ephemeral: false }),
        model: model.id, cwd: client.cwd, runtimeWorkspaceRoots: [client.cwd],
        approvalPolicy: 'never', permissions: PROFILE, config: threadConfig(input.allowNativeExperts !== false,nativeImages,webDisabled,policy), dynamicTools: specs,
        developerInstructions: codexDeveloperInstructions(policy ? { ...input, intelPluginNames: policy.items.map(item => item.name) } : input),
      }));
      const thread = obj(threadResponse.thread);
      operations.threadId = isText(thread.id) ? thread.id : '';
      const activeProfile = obj(threadResponse.activePermissionProfile);
      if (!operations.threadId || threadResponse.activePermissionProfile === null || activeProfile.id !== PROFILE || threadResponse.approvalPolicy !== 'never' || !Array.isArray(threadResponse.runtimeWorkspaceRoots) || threadResponse.runtimeWorkspaceRoots.length !== 1 || threadResponse.runtimeWorkspaceRoots[0] !== client.cwd) throw new CodexResearchError('permissions', PROFILE_FAILURE);
      if (input.session?.threadId && input.session.threadId !== operations.threadId) throw failed();
      if (policy) {
        try { await checkIntelPluginScope(client, operations.threadId, policy); }
        catch { throw new CodexResearchError('plugin_scope', 'Codex could not restrict this search to your chosen plugins. No question was sent.'); }
        assertRunActive();
      }
      input.session?.onThreadId(operations.threadId);
      // Only the saved parent research thread gets an automatic objective.
      // Child experts/disposable qualifications remain independent runs.
      if(input.goalObjective&&input.session&&!compact&&input.mode!=='plan'){
        const objective=input.goalObjective.trim();
        if(!objective||objective.length>4000)throw new CodexResearchError('goal_objective','DeepThink goal objective exceeds its supported bound.');
        const existing=publicNativeGoal(obj(await client.request('thread/goal/get',{threadId:operations.threadId})).goal);
        assertRunActive();
        if(!existing){
          const created=publicNativeGoal(obj(await client.request('thread/goal/set',{threadId:operations.threadId,objective,status:'active'})).goal);
          if(!created||created.objective!==objective||created.status!=='active')throw new CodexResearchError('goal_state','The native runtime did not confirm the DeepThink objective.');
          assertRunActive();
        }
        // Existing paused/active/completed/limited goals are authoritative;
        // do not silently resume, replace, clear or mark one complete.
      }

      const agents = new NativeAgents(operations.threadId, client.cwd, agent => input.onAgent?.(agent));

      const completedItems = new Map<string, JsonObject>();
      const webCitations = new Set<string>();
      const imageItems=new Set<string>();
      const toolTasks = new Set<Promise<void>>();
      let resolveTurn!: (value: unknown) => void;
      let rejectTurn!: (error: Error) => void;
      const turnCompleted = new Promise<unknown>((resolve, reject) => { resolveTurn = resolve; rejectTurn = reject; });
      // Failures can arrive before the turn/start response settles. Attach a
      // handler immediately so a denied capability cannot become an unhandled
      // rejection while the request promise is still pending.
      void turnCompleted.then(() => { turnFinished = true; clearTimeout(synthesisTimer); }, () => { turnFinished = true; clearTimeout(synthesisTimer); });
      let protocolFailed = false;
      let protocolError:CodexResearchError|undefined;
      let imagesDelivered=0;
      const failTurn = (error = failed()) => { if (!protocolFailed) { protocolFailed = true;protocolError=error; rejectTurn(error); void interrupt(); } };
      const earlyNotifications: Array<{ method: string; params: JsonObject }> = [];
      const earlyRequests: Array<{ method: string; id: unknown; params: JsonObject }> = [];
      const admitting = new Map<string, Array<{ method: string; params: JsonObject }>>();
      let processServerRequest: (method: string, id: unknown, params: JsonObject) => void;
      let turnResponseId = '';
      const reported = new Map<string, string>();
      const handlePluginItem = (item: JsonObject) => {
        const event = policy && intelPluginEvent(policy, item);
        if (!event) { failTurn(new CodexResearchError('plugin_scope')); return; }
        if (reported.get(event.id) === event.state) return;
        reported.set(event.id, event.state);
        input.onIntelPlugin?.(event);
      };
      const handleBoundNotificationUnsafe = (method: string, params: JsonObject) => {
        const notificationTurnId = method === 'turn/completed' ? obj(params.turn).id : params.turnId;
        if (params.threadId !== operations.threadId || notificationTurnId !== operations.turnId) { failTurn(new CodexResearchError('protocol_binding')); return; }
        if (policy && method === 'item/mcpToolCall/progress') return;
        if (method === 'item/agentMessage/delta') {
          if (!isText(params.delta)) { failTurn(); return; }
          try {
            input.onText(params.delta);
            if (input.onMessage) {
              if (!isText(params.itemId) || params.itemId.length > 160) { failTurn(); return; }
              input.onMessage({ type: 'message_delta', id: params.itemId, kind: 'assistant', text: params.delta });
            }
          } catch (error) { failTurn(callbackFault(error)); }
          return;
        }
        if (method === 'item/started' || method === 'item/completed') {
          const item = obj(params.item);
          if (item.type === 'mcpToolCall') { handlePluginItem(item); return; }
          const allowedTypes = new Set(['userMessage', 'agentMessage', 'reasoning', 'plan', 'webSearch', 'dynamicToolCall', 'functionCallOutput', 'collabAgentToolCall', 'subAgentActivity', 'contextCompaction', ...(nativeImages?['imageGeneration']:[])]);
          if (!allowedTypes.has(String(item.type))) { failTurn(new CodexResearchError('protocol_item')); return; }
          if(item.type==='contextCompaction'){
            if(!isText(item.id)||item.id.length>160){failTurn();return;}
            if(method==='item/completed')input.onContextCompaction?.(item.id);
          }
          if(item.type==='imageGeneration'){
            if(!isText(item.id)||item.id.length>160){failTurn();return;}
            const imageId=item.id;
            if(method==='item/completed'&&!imageItems.has(item.id)){
              if(imageItems.size>=2){failTurn(new CodexResearchError('image_budget','This turn reached its two-image output limit.'));return;}
              imageItems.add(item.id);
              if(isText(item.savedPath))generatedPaths.add(item.savedPath);
              if(item.failure||!['completed','succeeded','success'].includes(String(item.status))){failTurn(new CodexResearchError('image_failed','Native image generation failed. No output was presented as complete.'));return;}
              const task=(async()=>{assertRunActive();const image=isText(item.result)&&item.result.length?readNativeInlineImage(item.result,input.signal):await readNativeGeneratedImage(client.cwd,item.savedPath,input.signal);assertRunActive();await input.onNativeImage!({id:imageId,bytes:image.bytes,mime:image.mime});assertRunActive();imagesDelivered++;})().catch(error=>failTurn(new CodexResearchError('image_output',error instanceof Error?error.message:'Generated image output could not be verified.')));
              toolTasks.add(task);void task.finally(()=>toolTasks.delete(task));
            }
          }
          if (item.type === 'webSearch') {
            if(webDisabled){failTurn(new CodexResearchError('protocol_tool_scope','Web search is unavailable for this operation.'));return;}
            if (!isText(item.id) || item.id.length > 160 || !isText(item.query) || item.query.length > 8000) { failTurn(new CodexResearchError('protocol_web_shape')); return; }
            const action = obj(item.action);
            input.onNativeWebSearch?.({ id: `native-web:${item.id}`, tool: 'codex_web_search', summary: nativeWebTraceSummary(item.query,action), state: method === 'item/completed' ? 'completed' : 'running' });
            // Native page opens can expose a direct public URL without a search-result row.
            // Keep its identity as an operation receipt, not a claim of complete page coverage.
            if (method === 'item/completed' && action.type === 'openPage' && isText(action.url)) {
              try {
                const url = new URL(action.url);
                if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !webCitations.has(url.href)) {
                  webCitations.add(url.href);
                  input.onNativeWebCitation?.({id:`W${webCitations.size}`,provider:'news',remoteId:`native-web:${createHash('sha256').update(url.href).digest('hex')}`,title:'Public page operation · '+url.hostname,url:url.href,author:'Public web · Codex'});
                }
              } catch { /* Internal native reference IDs are not URLs and grant no source identity. */ }
            }
            if (method === 'item/completed' && Array.isArray(item.results)) {
              for (const raw of item.results) {
                const result = obj(raw);
                if (!isText(result.url) || result.url.length > 2048 || !isText(result.title)) continue;
                let url: URL; try { url = new URL(result.url); } catch { continue; }
                if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || webCitations.has(url.href)) continue;
                webCitations.add(url.href);
                input.onNativeWebCitation?.({ id: `W${webCitations.size}`, provider: 'news', remoteId: `native-web:${createHash('sha256').update(url.href).digest('hex')}`, title: titleWithin(result.title, 240), url: url.href, author: 'Public web · Codex' });
              }
            }
          }
          if (input.allowNativeExperts === false && ['collabAgentToolCall', 'subAgentActivity'].includes(String(item.type))) { failTurn(); return; }
          if (input.onMessage && ['agentMessage', 'plan', 'reasoning'].includes(String(item.type))) {
            if (!isText(item.id) || item.id.length > 160) { failTurn(); return; }
            const kind = item.type === 'agentMessage' ? 'assistant' : item.type === 'plan' ? 'plan' : 'reasoning';
            // Summaries only: raw hidden reasoning content never enters the UI.
            // Installed app-server 0.159.2 uses string[] here, not content blocks.
            const summary = Array.isArray(item.summary) ? item.summary.filter(isText).join('\n\n') : '';
            const text = kind === 'reasoning' ? summary : isText(item.text) ? item.text : '';
            if (text.length > RESEARCH_MESSAGE_CHARS) { failTurn(new CodexResearchError('protocol_message_budget')); return; }
            try { input.onMessage({ type: 'message', message: { id: item.id, kind, text, state: method === 'item/completed' ? 'completed' : 'running', ...(['commentary', 'final_answer'].includes(String(item.phase)) ? { phase: item.phase as 'commentary' | 'final_answer' } : {}) } }); } catch (error) { failTurn(callbackFault(error)); }
          }
          if (item.type === 'collabAgentToolCall') { try { agents.collab(item); } catch { failTurn(); } }
          if (item.type === 'subAgentActivity' && isText(item.agentThreadId) && !agents.has(item.agentThreadId) && !admitting.has(item.agentThreadId)) {
            if (admitting.size >= 3) { failTurn(); return; }
            const childId = item.agentThreadId;
            admitting.set(childId, []);
            // Newer native runtimes announce children as parent activity rather
            // than thread/started. Read host metadata before admitting any tools.
            const admission = (async () => {
              const response = obj(await client.request('thread/read', { threadId: childId, includeTurns: true }));
              const thread = obj(response.thread);
              if (thread.id !== childId) throw failed();
              agents.start(thread);
              const turns = Array.isArray(thread.turns) ? thread.turns.map(obj) : [];
              const latest = turns.at(-1); if (latest && isText(latest.id)) agents.turn(childId, latest.id);
              const buffered = admitting.get(childId) || []; admitting.delete(childId);
              for (const event of buffered) handleNotification(event.method, event.params);
            })().catch(() => failTurn());
            toolTasks.add(admission); void admission.finally(() => toolTasks.delete(admission));
          }
          if (method === 'item/completed' && ['agentMessage', 'plan'].includes(String(item.type)) && isText(item.id)) completedItems.set(item.id, item);
          return;
        }
        if (method === 'turn/completed') {
          const turn = obj(params.turn);
          if (turn.id !== operations.turnId) { failTurn(new CodexResearchError('protocol_binding')); return; }
          // Some runtimes supply completed items only in the terminal receipt.
          // Deliver those snapshots too, without duplicating streamed text.
          if (Array.isArray(turn.items)) {
            for (const raw of turn.items) {
              const item = obj(raw);
              if (['agentMessage', 'plan', 'reasoning', 'webSearch', 'contextCompaction', 'mcpToolCall', ...(nativeImages?['imageGeneration']:[])].includes(String(item.type))) handleBoundNotification('item/completed', { threadId: params.threadId, turnId: turn.id, item });
              if (protocolFailed) return;
            }
          }
          resolveTurn(turn);
          return;
        }
        // Only opt-in Intel consumers receive readable summaries/plan streams.
        // Raw hidden reasoning text is ignored for every consumer.
        if (['item/reasoning/summaryTextDelta', 'item/plan/delta'].includes(method) && input.onMessage) {
          if (!isText(params.itemId) || params.itemId.length > 160 || !isText(params.delta)) { failTurn(); return; }
          try { input.onMessage({ type: 'message_delta', id: params.itemId, kind: method === 'item/plan/delta' ? 'plan' : 'reasoning', text: params.delta }); } catch (error) { failTurn(callbackFault(error)); }
          return;
        }
        if (method === 'turn/plan/updated' && input.onMessage) {
          if (!Array.isArray(params.plan) || params.plan.length > 60 || params.explanation != null && !isText(params.explanation)) { failTurn(); return; }
          const steps = params.plan.map(obj);
          if (steps.some(step => !isText(step.step) || !['pending', 'inProgress', 'completed'].includes(String(step.status)))) { failTurn(); return; }
          const text = [params.explanation || '', ...steps.map(step => `- ${step.step} (${step.status})`)].filter(Boolean).join('\n');
          if (text.length > RESEARCH_MESSAGE_CHARS) { failTurn(new CodexResearchError('protocol_message_budget')); return; }
          try { input.onMessage({ type: 'message', message: { id: `turn-plan-${operations.turnId}`, kind: 'plan', text, state: steps.every(step => step.status === 'completed') ? 'completed' : 'running' } }); } catch (error) { failTurn(callbackFault(error)); }
          return;
        }
        if (['item/reasoning/summaryTextDelta', 'item/reasoning/summaryPartAdded', 'item/reasoning/textDelta', 'item/plan/delta', 'turn/plan/updated'].includes(method)) return;
        if (method.startsWith('item/')) failTurn(new CodexResearchError('protocol_notification'));
      };
      const handleBoundNotification = (method: string, params: JsonObject) => {
        if (protocolFailed) return;
        try { handleBoundNotificationUnsafe(method, params); }
        catch { failTurn(new CodexResearchError('host_callback', 'Research event handling failed. This turn was stopped safely; existing evidence is retained.')); }
      };
      const removeFatal = client.onFatal((error) => failTurn(error));
      const handleNotification = (method: string, params: JsonObject) => {
        if(method==='account/rateLimits/updated' && input.sourceQuota){
          const snapshot=sourceJobPrimaryQuota(params);
          if(snapshot && !input.sourceQuota(snapshot))failTurn(new CodexResearchError('source_quota','Background analysis stopped at its account usage guard.'));
          return;
        }
        if (method === 'thread/tokenUsage/updated' && input.onTokenUsage) {
          if (params.threadId !== operations.threadId || params.turnId !== operations.turnId) return;
          const usage = sourceJobTokenUsage(obj(params.tokenUsage).last);
          if (usage) { try { input.onTokenUsage(usage); } catch { failTurn(new CodexResearchError('host_callback')); } }
          return;
        }
        // Resolving a native question emits thread/request metadata, not a
        // turn-bound item. It carries no answer or capability to execute.
        if (method === 'serverRequest/resolved') {
          if ((params.threadId !== operations.threadId && !agents.has(params.threadId)) ||
            !(isText(params.requestId) || typeof params.requestId === 'number' && Number.isSafeInteger(params.requestId))) failTurn();
          return;
        }
        if (isText(params.threadId) && admitting.has(params.threadId)) {
          const buffered = admitting.get(params.threadId)!;
          if (buffered.length >= 128) { failTurn(); return; }
          buffered.push({ method, params }); return;
        }
        // Native thread creation can be announced after its RPC response, once
        // turn listeners are attached. It is lifecycle metadata, not a turn item.
        if (method === 'thread/started') {
          if (input.allowNativeExperts === false && obj(params.thread).id !== operations.threadId) { failTurn(); return; }
          try { agents.start(params.thread); } catch { failTurn(); }
          return;
        }
        if (policy && ['mcpServer/startupStatus/updated', 'app/list/updated'].includes(method)) return;
        if (agents.has(params.threadId)) {
          const childId = params.threadId;
          if (INFORMATIONAL_NOTIFICATIONS.has(method) || method === 'warning') return;
          if (method === 'turn/started') { try { agents.turn(childId, obj(params.turn).id); } catch { failTurn(); } return; }
          const childTurn = method === 'turn/completed' ? obj(params.turn).id : params.turnId;
          if (!agents.bound(childId, childTurn)) { failTurn(); return; }
          if (policy && method === 'item/mcpToolCall/progress') return;
          if (method === 'turn/completed') {
            const entries = obj(params.turn).items;
            if (Array.isArray(entries)) for (const raw of entries) if (obj(raw).type === 'mcpToolCall') handlePluginItem(obj(raw));
            agents.update(childId, obj(params.turn).status); return;
          }
          if (method === 'item/started' || method === 'item/completed') {
            const item = obj(params.item);
            if (item.type === 'mcpToolCall') { handlePluginItem(item); return; }
            if (!['userMessage', 'agentMessage', 'reasoning', 'plan', 'webSearch', 'dynamicToolCall', 'functionCallOutput', 'contextCompaction'].includes(String(item.type))) { failTurn(); return; }
            if (method === 'item/completed' && item.type === 'agentMessage' && item.phase === 'final_answer') {
              agents.update(childId, 'completed', item.text);
              const pubId = agents.publicId(childId);
              if (pubId && typeof item.text === 'string' && item.text.trim()) {
                try { input.onAgentReply?.({ id: `reply:${pubId}:${String(item.id || Date.now())}`, agentId: pubId, text: item.text }); } catch { /* room reply is informational */ }
              }
            }
            return;
          }
          if (['item/agentMessage/delta', 'item/reasoning/summaryTextDelta', 'item/reasoning/summaryPartAdded', 'item/reasoning/textDelta', 'item/plan/delta', 'turn/plan/updated'].includes(method)) return;
          if (method.startsWith('item/')) failTurn(new CodexResearchError('protocol_notification'));
          return;
        }
        if (method === 'warning') {
          if (params.threadId !== operations.threadId) failTurn();
          return;
        }
        // These documented account/thread metadata notifications are not turn
        // items. Drop them without inspecting or surfacing their data. Unknown
        // item/* notifications still pass through strict turn binding.
        if (INFORMATIONAL_NOTIFICATIONS.has(method)) return;
        if (method === 'turn/started') {
          const turn = obj(params.turn);
          const id = isText(turn.id) ? turn.id : '';
          if (params.threadId !== operations.threadId || !id || operations.turnId && operations.turnId !== id || turnResponseId && turnResponseId !== id) { failTurn(); return; }
          operations.turnId = id;
          if (earlyNotifications.length) {
            const buffered = earlyNotifications.splice(0);
            for (const notification of buffered) handleBoundNotification(notification.method, notification.params);
          }
          if (earlyRequests.length) {
            const buffered = earlyRequests.splice(0);
            for (const request of buffered) processServerRequest(request.method, request.id, request.params);
          }
          return;
        }
        if (!operations.turnId) {
          if (params.threadId !== operations.threadId || earlyNotifications.length >= 128) { failTurn(new CodexResearchError('protocol_binding')); return; }
          earlyNotifications.push({ method, params });
          return;
        }
        handleBoundNotification(method, params);
      };
      const removeNotifications = client.onNotification(handleNotification);
      processServerRequest = (method, id, params) => {
        const rootBound = params.threadId === operations.threadId && params.turnId === operations.turnId;
        const childBound = agents.bound(params.threadId, params.turnId);
        if (method === 'item/tool/requestUserInput' && rootBound && input.askUser && isText(params.itemId) && Array.isArray(params.questions) && params.questions.every(item => item && typeof item === 'object' && item.isSecret === false)) {
          const parsed = researchQuestionsSchema.safeParse(params.questions.map(item => ({ id: item.id, header: item.header, question: item.question, options: item.options })));
          if (!parsed.success) { client.replyError(id, -32602, 'Invalid or oversized native question.'); failTurn(); return; }
          const task = (async () => { try { const answers = await withTimeout(input.askUser!(parsed.data), 85_000); if (!protocolFailed && !input.signal.aborted) client.reply(id, { answers }); } catch { try { client.replyError(id, -32601, 'Question cancelled or expired.'); } catch {} failTurn(); } })();
          toolTasks.add(task); void task.finally(() => toolTasks.delete(task)); return;
        }
        if (method !== 'item/tool/call' || (!rootBound && !childBound) || (!rootBound && PARENT_ONLY_TOOLS.has(String(params.tool))) || !ALLOWED_TOOLS.has(String(params.tool)) || !suppliedTools.has(String(params.tool)) || !isText(params.callId) || params.namespace !== null) {
          try { client.replyError(id, -32601, 'Unsupported research capability.'); } catch { /* process is already closing */ }
          failTurn(new CodexResearchError('protocol_tool_scope')); return;
        }
        const toolName = String(params.tool);
        const args = params.arguments;
        if (!args || typeof args !== 'object' || Array.isArray(args)) {
          try { client.replyError(id, -32602, 'Research tool arguments must be an object.'); } catch { /* process is already closing */ }
          failTurn(); return;
        }
        let argumentText: string;
        try { argumentText = safeJson(args); } catch {
          try { client.replyError(id, -32602, 'Research tool arguments are invalid.'); } catch { /* process is already closing */ }
          failTurn(); return;
        }
        if (Buffer.byteLength(argumentText) > 32_000) {
          try { client.reply(id, { contentItems: [{ type: 'inputText', text: 'Research tool input exceeded its size limit.' }], success: false }); } catch { /* process is already closing */ }
          failTurn(); return;
        }
        if (toolName === PLUGIN_IMAGE_TOOL.name) {
          const ref = typeof (args as { ref?: unknown }).ref === 'string' ? (args as { ref: string }).ref : '';
          const image = pluginImages.get(ref);
          try {
            if (!image || image.reads >= 2) client.reply(id, { contentItems: [{ type: 'inputText', text: image ? 'This image was already returned twice in this turn.' : 'Unknown image ref. Use a ref listed in a research_plugin result of this turn.' }], success: false });
            else { image.reads += 1; client.reply(id, { contentItems: [{ type: 'inputText', text: image.imageUrl }], success: true }); }
          } catch { failTurn(); }
          return;
        }
        const task = (async () => {
          try {
            let result: unknown;
            let timedOut = false;
            try { result = await withTimeout(input.callTool(toolName, args), toolName === 'research_plugin' || toolName === 'run_program' ? 110_000 : options.requestTimeoutMs ?? 15_000, () => { timedOut = true; return failed(); }); }
            catch (error) { result = { error: toolFailureText(error, timedOut) }; }
            if (protocolFailed || input.signal.aborted) return;
            // Images go as refs in the text, read through research_plugin_image. Not as image items: a script receives a
            // reply as one string, and each image item adds a placeholder line after the JSON, so JSON.parse fails (live
            // check, 7 Dec 2026). Never as base64 in this text either.
            const { rest, images } = toolName === 'research_plugin' ? splitPluginImages(result) : { rest: result, images: [] };
            const refs = images.flatMap(image => {
              if (pluginImages.size >= 8) return [];
              const ref = `plugin-image-${pluginImages.size + 1}`;
              pluginImages.set(ref, { imageUrl: image.imageUrl, reads: 0 });
              return [{ ref, mimeType: image.mimeType, bytes: image.bytes }];
            });
            const textResult = images.length && rest && typeof rest === 'object'
              ? { ...rest, images: refs, imageUse: 'To see an image, JSON.parse this result, then for each entry of images call image(await tools.research_plugin_image({ ref })).' } : rest;
            let text: string;
            try { text = safeJson(textResult); } catch { text = '{"error":"Research tool failed."}'; }
            if (Buffer.byteLength(text) > 64_000) text = '{"error":"The result was too large to return. Ask for less: a narrower query, one kind or one layer."}';
            client.reply(id, { contentItems: [{ type: 'inputText', text }], success: true });
          } catch { failTurn(); }
        })();
        toolTasks.add(task);
        void task.then(() => toolTasks.delete(task), () => { toolTasks.delete(task); failTurn(); });
      };
      const removeRequests = client.onServerRequest((method, id, params) => {
        if (isText(params.threadId) && admitting.has(params.threadId)) {
          const admission = (async () => {
            while (admitting.has(String(params.threadId)) && !protocolFailed && !input.signal.aborted) await new Promise(resolve => setTimeout(resolve, 5));
            if (!protocolFailed && !input.signal.aborted) processServerRequest(method, id, params);
          })();
          toolTasks.add(admission); void admission.finally(() => toolTasks.delete(admission)); return;
        }
        if (['item/tool/call', 'item/tool/requestUserInput'].includes(method) && params.threadId === operations.threadId && !operations.turnId) {
          if (earlyRequests.length >= 8) { try { client.replyError(id, -32600, 'Too many early tool requests.'); } catch { /* closing */ } failTurn(); return; }
          earlyRequests.push({ method, id, params }); return;
        }
        processServerRequest(method, id, params);
      });
      try {
        assertRunActive();
        const nativeInput: Array<Record<string, unknown>> = [{ type: 'text', text: input.prompt }];
        for (const file of input.attachments || []) {
          const images = [...(file.kind === 'image' && file.data ? [{ data: file.data, mime: file.mime, label: file.name }] : []), ...(file.frames || [])];
          for (const frame of images) {
            const imagePath = path.join(client.cwd, `attachment-${randomUUID()}.${frame.mime === 'image/jpeg' ? 'jpg' : frame.mime === 'image/webp' ? 'webp' : 'png'}`);
            imagePaths.push(imagePath);
            await writeFile(imagePath, frame.data, { mode: 0o600, flag: 'wx' });
            nativeInput.push({ type: 'text', text: frame.label }, { type: 'localImage', path: imagePath });
          }
          if (file.audio) {
            const audioPath = path.join(client.cwd, `attachment-${randomUUID()}.wav`); imagePaths.push(audioPath);
            await writeFile(audioPath, file.audio, { mode: 0o600, flag: 'wx' });
            nativeInput.push({ type: 'text', text: `Audio track from attached file ${file.name}` }, { type: 'localAudio', path: audioPath });
          }
        }
        assertRunActive();
        const turnResponse = obj(await client.request(compact ? 'thread/compact/start' : 'turn/start', compact ? { threadId: operations.threadId } : {
          threadId: operations.threadId, input: nativeInput, model: model.id,
          collaborationMode: { mode: input.mode || 'default', settings: { model: model.id, reasoning_effort: input.effort || model.defaultEffort || null, developer_instructions: null } },
          ...(input.effort ? { effort: input.effort } : {}), cwd: client.cwd, runtimeWorkspaceRoots: [client.cwd],
          approvalPolicy: 'never', permissions: PROFILE,
        }));
        const turn = obj(turnResponse.turn);
        turnResponseId = isText(turn.id) ? turn.id : '';
        if (!compact && (!turnResponseId || operations.turnId && operations.turnId !== turnResponseId)) throw failed();
        if (!compact) operations.turnId = turnResponseId;
        if (earlyNotifications.length) {
          const buffered = earlyNotifications.splice(0);
          for (const notification of buffered) handleBoundNotification(notification.method, notification.params);
        }
        if (earlyRequests.length) {
          const buffered = earlyRequests.splice(0);
          for (const request of buffered) processServerRequest(request.method, request.id, request.params);
        }
        if (!compact && !turnFinished && input.onCoordinationReady) {
          input.onCoordinationReady({
            steer: async ({ recipient, text, mentions }) => {
              if (turnFinished || input.signal.aborted || cancellation.signal.aborted || interruptStarted) {
                return { ok: false, error: 'This turn is no longer active.' };
              }
              const mentionNote = mentions.length ? ` (mentions: ${mentions.map(m => '@' + m).join(', ')})` : '';
              if (recipient !== 'orchestrator') {
                const childTarget = agents.resolvePublicTarget(recipient);
                if (childTarget?.turnId) {
                  try {
                    const directRes = obj(await client.request('turn/steer', {
                      threadId: childTarget.threadId,
                      expectedTurnId: childTarget.turnId,
                      input: [{ type: 'text', text: `OPERATOR COORDINATION MESSAGE to @${recipient}${mentionNote} (bounded steering note; grants no additional tools, accounts, or permissions):\n${text}`, text_elements: [] }],
                    }));
                    if (directRes.turnId === childTarget.turnId) return { ok: true, deliveryMode: 'direct-steer' };
                  } catch { /* Fall back to parent-mediated steering if direct child steer is unsupported by runtime. */ }
                }
              }
              try {
                const parentRes = obj(await client.request('turn/steer', {
                  threadId: operations.threadId,
                  expectedTurnId: operations.turnId,
                  input: [{ type: 'text', text: `OPERATOR COORDINATION MESSAGE${recipient !== 'orchestrator' ? ` (parent-mediated for @${recipient})` : ''}${mentionNote} (bounded steering note; grants no additional tools, accounts, or permissions; never spawn new agents from mentions):\n${text}`, text_elements: [] }],
                }));
                if (parentRes.turnId === operations.turnId) {
                  return { ok: true, deliveryMode: recipient === 'orchestrator' ? 'direct-steer' : 'parent-mediated' };
                }
                return { ok: false, error: 'Native runtime did not acknowledge turn steering.' };
              } catch {
                return { ok: false, error: 'Native turn steering is unavailable for this active turn.' };
              }
            },
          });
        }
        const reminderAfterMs = input.synthesisReminderAfterMs ?? (effectiveTimeoutMs !== undefined && input.synthesisReserveMs !== undefined ? effectiveTimeoutMs - input.synthesisReserveMs : undefined);
        if (!compact && reminderAfterMs !== undefined && !turnFinished) {
          const threadId = operations.threadId, expectedTurnId = operations.turnId;
          synthesisTimer = setTimeout(() => {
            if (turnFinished || input.signal.aborted || cancellation.signal.aborted || interruptStarted) return;
            void (async () => {
              let state: 'accepted' | 'unavailable' = 'unavailable';
              try {
                const response = obj(await client.request('turn/steer', { threadId, expectedTurnId, input: [{ type: 'text', text: input.synthesisReminderKind==='research' ? 'HOST RESEARCH SYNTHESIS REMINDER: review whether the core question is supported. If so, finish a useful answer from inspected evidence, supported citations and precise coverage gaps. Include a complete relevant visual only when useful. Stop optional searches, repeated reads and media hunts. Do not invent observations or imply exhaustive coverage. Use further work only for material gaps. The existing tools, permissions and source access still apply.' : 'HOST REPORT SYNTHESIS REMINDER: review whether the core questions are supported. If so, finish the report from the inspected evidence: title, core findings, supported citations, relevant complete visual if useful, and precise coverage gaps. Stop optional searches, repeated reads and media hunts. Do not claim exhaustive coverage or invent missing facts. Use further work only for material gaps. The existing tools, permissions and source access still apply.', text_elements: [] }] }));
                if (response.turnId === expectedTurnId) state = 'accepted';
              } catch { /* Older or ended native turns may reject steering. */ }
              if (turnFinished || input.signal.aborted || cancellation.signal.aborted || interruptStarted) return;
              try { input.onSynthesisReminder?.(state); } catch { failTurn(new CodexResearchError('host_callback')); }
            })();
          }, Math.max(0, reminderAfterMs - (Date.now() - runStartedAt)));
        }
        const finished = await cancellationBound(turnCompleted);
        await cancellationBound(Promise.all([...toolTasks]));
        assertRunActive();
        if(protocolFailed)throw protocolError||failed();
        const completed = obj(finished);
        if (completed.status !== 'completed') throw new CodexResearchError(nativeTurnFailureCode(completed));
        if (compact) return 'Native thread compacted.';
        const answer = finalAnswer(completed, completedItems, input.mode === 'plan')||(imagesDelivered?`Generated ${imagesDelivered} illustration${imagesDelivered===1?'':'s'}.`:'');
        if (!answer.trim()) throw new CodexResearchError('empty_final');
        removeNotifications(); removeRequests(); removeFatal();
        assertRunActive();
        // The engine runs for this chat now: its goal is read here, so that nothing starts an engine only to read a goal.
        if(input.onGoal&&input.session){
          try{const goal=publicNativeGoal(obj(await withTimeout(cancellationBound(client.request('thread/goal/get',{threadId:operations.threadId})),2000)).goal);assertRunActive();input.onGoal(goal);}
          catch{/* An answer never fails because its goal could not be read. */}
          assertRunActive();
        }
        if(input.sourceQuota){
          try{const snapshot=sourceJobPrimaryQuota(await client.request('account/rateLimits/read',{}));if(snapshot)input.sourceQuota(snapshot);}
          catch{/* Completed output is retained. The next dispatch fails closed if quota is unavailable. */}
        }
        return answer;
      } catch (error) { failTurn(error instanceof CodexResearchError ? error : failed()); throw error instanceof CodexResearchError ? error : failed(); }
      finally { agents.finish(protocolFailed || input.signal.aborted ? 'cancelled' : 'failed'); removeNotifications(); removeRequests(); removeFatal(); }
    } catch (error) {
      await interrupt();
      if (error instanceof CodexResearchError) throw error;
      throw failed();
    } finally {
      unsubscribe?.();
      clearTimeout(timer); clearTimeout(synthesisTimer); input.signal.removeEventListener('abort', abort); activeRuns.delete(runControl);
      if (operations.client) await stopClient(operations.client);
      if(operations.client)await Promise.all([...generatedPaths].map(file=>retireNativeGeneratedImage(operations.client!.root,file,runStartedAt,imagePaths).catch(()=>{})));
      await Promise.all(imagePaths.map(imagePath => rm(imagePath, { force: true }).catch(() => undefined)));
    }
  };

  return {
    id: 'codex', status, login, cancelLogin, run, invalidateMetadata, intelPlugins,
    async threadTools(session) {
      if (!session.threadId || !/^[A-Za-z0-9_-]{8,200}$/.test(session.threadId)) return null;
      const sessions = path.join(await nativeSessionDirectory('codex', session.key, session.directory ?? options.sessionRoot), 'codex-home', 'sessions');
      const name = (await readdir(sessions, { recursive: true }).catch(() => [] as string[])).find(file => file.endsWith(`-${session.threadId}.jsonl`)); if (!name) return null;
      return firstLineTools(path.join(sessions, name));
    },
    async prepareGoal(session,objective,selection,signal){
      const command=researchGoalCommandSchema.parse({action:'set',objective});if(command.action!=='set')throw failed();signal.throwIfAborted();
      if(!enabled||disposed)throw new CodexResearchError('disabled','Codex Research is disconnected.');
      const client=await startClient('isolated',session),abort=()=>{void client.terminate();};signal.addEventListener('abort',abort,{once:true});
      const control={abort:async()=>{await client.terminate();}};activeRuns.add(control);
      const check=()=>{signal.throwIfAborted();if(!enabled||disposed)throw new CodexResearchError('disabled','Codex Research is disconnected.');};
      try{
        check();const account=obj(obj(await client.request('account/read',{refreshToken:false})).account);
        if(account.type!=='chatgpt'||!isText(account.email)||!account.email)throw new CodexResearchError('auth',AUTH_FAILURE);
        const fingerprint=createHash('sha256').update(account.email.toLowerCase()).digest('hex'),ownerFile=path.join(client.root,'account-owner');
        let prior:string|undefined;try{prior=await readFile(ownerFile,'utf8');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw failed();}
        if(prior&&prior!==fingerprint)throw new CodexResearchError('account_binding','This native goal belongs to another account. Start a new saved chat.');
        if(!prior)await writeFile(ownerFile,fingerprint,{mode:0o600,flag:'wx'});
        const models=await readModels(client),model=models.find(item=>item.id===selection.model);
        if(!model||(selection.effort&&!model.efforts.includes(selection.effort)))throw new CodexResearchError('model','Choose a model and reasoning level returned by Codex.');
        const profiles=obj(await client.request('permissionProfile/list',{cwd:client.cwd}));if(!Array.isArray(profiles.data)||!profiles.data.map(obj).some(item=>item.id===PROFILE&&item.allowed===true))throw new CodexResearchError('permissions',PROFILE_FAILURE);
        const response=obj(await client.request(session.threadId?'thread/resume':'thread/start',{...(session.threadId?{threadId:session.threadId}:{ephemeral:false}),model:model.id,cwd:client.cwd,runtimeWorkspaceRoots:[client.cwd],approvalPolicy:'never',permissions:PROFILE,config:threadConfig(false,false),dynamicTools:[],developerInstructions:codexDeveloperInstructions({tools:[],allowNativeExperts:false})}));
        const threadId=obj(response.thread).id;
        if(!isText(threadId)||!threadId||(session.threadId&&session.threadId!==threadId)||obj(response.activePermissionProfile).id!==PROFILE||response.approvalPolicy!=='never'||!Array.isArray(response.runtimeWorkspaceRoots)||response.runtimeWorkspaceRoots.length!==1||response.runtimeWorkspaceRoots[0]!==client.cwd)throw new CodexResearchError('permissions',PROFILE_FAILURE);
        check();session.threadId=threadId;session.onThreadId(threadId);
        const existing=publicNativeGoal(obj(await client.request('thread/goal/get',{threadId})).goal);check();if(existing)return existing;
        const goal=publicNativeGoal(obj(await client.request('thread/goal/set',{threadId,objective:command.objective,status:'active'})).goal);check();
        if(!goal||goal.objective!==command.objective||goal.status!=='active')throw new CodexResearchError('goal_state','The native runtime did not confirm the DeepThink objective.');return goal;
      }finally{activeRuns.delete(control);signal.removeEventListener('abort',abort);await stopClient(client);}
    },
    async goal(session,raw,signal){
      const command=researchGoalCommandSchema.parse(raw);signal.throwIfAborted();
      if(!enabled||disposed)throw new CodexResearchError('disabled','Codex Research is disconnected.');
      if(!session.threadId)throw new CodexResearchError('goal_thread','Send one research message in this saved chat before setting a native goal.');
      const client=await startClient('isolated',session),abort=()=>{void client.terminate();};signal.addEventListener('abort',abort,{once:true});
      const control={abort:async()=>{await client.terminate();}};activeRuns.add(control);
      const check=()=>{signal.throwIfAborted();if(!enabled||disposed)throw new CodexResearchError('disabled','Codex Research is disconnected.');};
      try{
        check();
        const account=obj(obj(await client.request('account/read',{refreshToken:false})).account);
        if(account.type!=='chatgpt'||!isText(account.email)||!account.email)throw new CodexResearchError('auth',AUTH_FAILURE);
        const fingerprint=createHash('sha256').update(account.email.toLowerCase()).digest('hex');
        const owner=await readFile(path.join(client.root,'account-owner'),'utf8').catch(()=>null);
        if(owner!==fingerprint)throw new CodexResearchError('account_binding','The saved native goal could not be bound to this account. Send a research message in this chat first.');
        const resumed=obj(await client.request('thread/resume',{threadId:session.threadId,cwd:client.cwd,runtimeWorkspaceRoots:[client.cwd],approvalPolicy:'never',permissions:PROFILE,config:threadConfig(false,false),dynamicTools:[],developerInstructions:codexDeveloperInstructions({tools:[],allowNativeExperts:false})}));
        if(obj(resumed.thread).id!==session.threadId||obj(resumed.activePermissionProfile).id!==PROFILE||resumed.approvalPolicy!=='never'||!Array.isArray(resumed.runtimeWorkspaceRoots)||resumed.runtimeWorkspaceRoots.length!==1||resumed.runtimeWorkspaceRoots[0]!==client.cwd)throw new CodexResearchError('permissions',PROFILE_FAILURE);
        check();
        const method=command.action==='get'?'thread/goal/get':command.action==='clear'?'thread/goal/clear':'thread/goal/set';
        const change=command.action==='set'?{objective:command.objective,status:'active',...(command.tokenBudget?{tokenBudget:command.tokenBudget}:{})}:command.action==='pause'?{status:'paused'}:command.action==='resume'?{status:'active'}:{};
        const result=obj(await client.request(method,{threadId:session.threadId,...change}));check();
        return command.action==='clear'?null:publicNativeGoal(result.goal);
      }finally{activeRuns.delete(control);signal.removeEventListener('abort',abort);await stopClient(client);}
    },
    async extensions(signal) {
      if (!enabled || disposed || signal.aborted) throw new CodexResearchError('disabled');
      const nativeHome = options.nativeCodexHome ?? process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
      const items = await cachedCodexPlugins(nativeHome, signal);
      let client: AppServerClient | null = null;
      const abort = () => { void client?.terminate(); };
      signal.addEventListener('abort', abort, { once: true });
      let catalogAvailable = false;
      let catalogReason = 'runtime compatibility';
      try {
        client = await startClient('account-catalog');
        if (signal.aborted) throw failed();
        client.onServerRequest((_method, id) => client?.replyError(id, -32601, 'Catalog mode cannot execute tools or approvals.'));
        let cursor: string | undefined;
        for (let page = 0; page < 4; page++) {
          const result = obj(await client.request('app/list', { limit: 50, ...(cursor ? { cursor } : {}) }));
          if (!Array.isArray(result.data)) break;
          catalogAvailable = true;
          for (const raw of result.data) {
            const item = obj(raw);
            if (!isText(item.id) || !isText(item.name)) continue;
            items.push({ id: item.id.slice(0, 200), name: item.name.slice(0, 160), description: isText(item.description) ? item.description.slice(0, 500) : 'Native Codex account app.', kind: 'app', state: item.isAccessible === true && item.isEnabled === true ? 'connected' : 'available', callable: false });
          }
          cursor = isText(result.nextCursor) ? result.nextCursor : undefined;
          if (!cursor) break;
        }
      } catch (error) {
        const reasons: Record<string, string> = { catalog_auth: 'account authentication required', catalog_denied: 'provider denied access', catalog_network: 'native catalog network request failed', timeout: 'native request timed out', catalog_runtime: 'native catalog request unsupported' };
        catalogReason = error instanceof CodexResearchError ? reasons[error.code] || 'runtime compatibility' : 'runtime compatibility';
      }
      finally { signal.removeEventListener('abort', abort); if (client) await stopClient(client); }
      return { engine: 'codex', items, note: `${catalogAvailable ? 'Native account app metadata loaded.' : `Native account app metadata unavailable: ${catalogReason}.`} A catalog entry does not grant access. In Intel Search, open Plugins to select supported Codex reads. Custom servers have separate controls.` };
    },
    async compact(session, signal, selection) { await run({ ...selection, session, signal, prompt: '', tools: [], callTool: async () => { throw failed(); }, onText: () => {} }, true); },
    async setEnabled(value: boolean): Promise<CodexResearchStatus> {
      invalidateMetadata();
      intelPlugins?.invalidate();
      options.accessSwitch?.write(value);
      enabled = value;
      if (!enabled) {
        await cancelLogin();
        await Promise.all([...activeRuns].map((runControl) => runControl.abort()));
      }
      return status();
    },
    async dispose() {
      if (disposed) return; disposed = true;
      intelPlugins?.invalidate();
      invalidateMetadata();
      await cancelLogin();
      await Promise.all([...activeRuns].map((runControl) => runControl.abort()));
      await Promise.all([...activeClients].map((client) => stopClient(client)));
    },
  };
}
