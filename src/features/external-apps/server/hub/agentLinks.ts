import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { AGENT_APPS, AGENT_APP_NAME, type AgentActivity, type AgentApp, type AgentAppState } from '../../shared/hub';
import type { ConnectorStore } from '../connectors/connectorStore';
import { HubError } from './hubConnection';

/** Lets an AI app on this computer use God's Eye (owner, 19 Dec 2026: "The agent access page … It's hard to use").
 *
 * The other app's settings hold one line: the address of a small starter file in God's Eye's own data folder. The
 * starter holds the current address of this app and of its bundled program, and is written again at every start, so an
 * update of God's Eye does not break the other app. The key sits beside the starter in a file only this person may read;
 * it never goes into the other app's settings or to the page.
 * Every call still passes the connector gateway: the switches here are its grants, a write waits for the person's yes,
 * and each call leaves a row in the activity list (what was asked for, never the words of it). */
export const AGENT_READS = ['godseye.memory.read', 'godseye.alerts.read', 'godseye.market.read', 'godseye.citations.read'] as const;
export const AGENT_PREPARES = ['godseye.reports.write', 'godseye.alerts.write', 'godseye.alerts.decide', 'godseye.maps.write'] as const;
export const AGENT_SENDS = ['godseye.messages.send'] as const;
export type AgentPermissions = { read: boolean; prepare: boolean; send: boolean };
const GROUPS = { read: AGENT_READS, prepare: AGENT_PREPARES, send: AGENT_SENDS } as const;
const NAME = 'gods-eye';

export type AgentLinkPlaces = { data: string; home: string; node: string; bridge: string; port: () => number; platform?: NodeJS.Platform; appData?: string };
type Deps = { store: ConnectorStore; places: AgentLinkPlaces; now?: () => number };

const scopeOf = (app: AgentApp) => `agent:${app}`;
const scopeHash = (scope: string) => createHash('sha256').update(scope).digest('hex');
const write = (file: string, text: string, mode: number) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.partial`;
  fs.writeFileSync(temporary, text, { mode });
  fs.chmodSync(temporary, mode);
  fs.renameSync(temporary, file);
};
const quoteShell = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/** Codex and Grok keep their settings in TOML. Only the table this app wrote is replaced; every other line stays as it is. */
export function codexSetting(current: string, command: string | null): string {
  const lines = current.split('\n'), kept: string[] = [];
  let inside = false;
  for (const line of lines) {
    const table = /^\s*\[+\s*([^\]]+?)\s*\]+/.exec(line)?.[1]?.replace(/["'\s]/g, '');
    if (table !== undefined) inside = table === `mcp_servers.${NAME}` || table.startsWith(`mcp_servers.${NAME}.`);
    if (!inside) kept.push(line);
  }
  const rest = kept.join('\n').replace(/\n{3,}$/g, '\n').trimEnd();
  if (!command) return rest ? rest + '\n' : '';
  return `${rest ? rest + '\n\n' : ''}[mcp_servers.${NAME}]\ncommand = ${JSON.stringify(command)}\n`;
}
/** Claude, Gemini and OpenCode keep theirs in JSON. Null when the file has comments or is damaged: it is not touched. */
export function jsonSetting(current: string, kind: 'mcpServers' | 'mcp', command: string | null): string | null {
  let settings: Record<string, unknown>;
  try { settings = current.trim() ? JSON.parse(current) as Record<string, unknown> : {}; } catch { return null; }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null;
  const known = settings[kind];
  if (known !== undefined && (typeof known !== 'object' || known === null || Array.isArray(known))) return null;
  const servers = { ...known as Record<string, unknown> | undefined };
  if (command) servers[NAME] = kind === 'mcp' ? { type: 'local', command: [command], enabled: true } : { command, args: [] };
  else delete servers[NAME];
  const indent = /^\{\r?\n(\s+)"/.exec(current)?.[1] ?? '  ';
  return JSON.stringify({ ...settings, [kind]: servers }, null, indent) + '\n';
}

export class AgentLinks {
  constructor(private readonly deps: Deps) {}
  private get windows() { return (this.deps.places.platform || process.platform) === 'win32'; }
  private folder() { return path.join(this.deps.places.data, 'agents'); }
  starter(app: AgentApp) { return path.join(this.folder(), this.windows ? `gods-eye-${app}.cmd` : `gods-eye-${app}`); }
  private keyFile(app: AgentApp) { return path.join(this.folder(), `${app}.key`); }
  settingFile(app: AgentApp): string {
    const { home } = this.deps.places;
    if (app === 'claude') return this.windows ? path.join(this.deps.places.appData || path.join(home, 'AppData/Roaming'), 'Claude/claude_desktop_config.json')
      : (this.deps.places.platform || process.platform) === 'linux' ? path.join(home, '.config/Claude/claude_desktop_config.json') : path.join(home, 'Library/Application Support/Claude/claude_desktop_config.json');
    if (app === 'codex') return path.join(home, '.codex/config.toml');
    if (app === 'grok') return path.join(home, '.grok/config.toml');
    // The Gemini app reads this file and the `gemini` command reads settings.json (23 Dec 2026: only the second one was
    // written, so the app never found God's Eye).
    if (app === 'gemini') return path.join(home, '.gemini/config/mcp_config.json');
    const folder = path.join(home, '.config/opencode'), commented = path.join(folder, 'opencode.jsonc');
    return fs.existsSync(commented) && !fs.existsSync(path.join(folder, 'opencode.json')) ? commented : path.join(folder, 'opencode.json');
  }
  /** Every file of the assistant that holds the setting; the first is the one that a person is told about. */
  private settingFiles(app: AgentApp) { return app === 'gemini' ? [this.settingFile(app), path.join(this.deps.places.home, '.gemini/settings.json')] : [this.settingFile(app)]; }
  private next(app: AgentApp, current: string, command: string | null): string | null {
    return app === 'codex' || app === 'grok' ? codexSetting(current, command) : jsonSetting(current, app === 'opencode' ? 'mcp' : 'mcpServers', command);
  }
  /** The setting as a person would paste it. */
  setting(app: AgentApp): string { return this.next(app, '', this.starter(app))!.trim(); }
  private read(file: string) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
  private hasSetting(app: AgentApp) { const text = this.read(this.settingFile(app)); return text.includes(this.starter(app)) || text.includes(JSON.stringify(this.starter(app)).slice(1, -1)); }
  private keysOf(app: AgentApp) { return this.deps.store.listAgentKeys().filter(key => key.grantScope === scopeOf(app) && !key.revokedAt); }
  private liveKey(app: AgentApp) { return this.keysOf(app).length > 0; }

  /** Written again at each start: the bundled program and the port move with every release. */
  refresh() { for (const app of AGENT_APPS) if (fs.existsSync(this.keyFile(app))) { try { this.writeStarter(app); } catch { /* the page says it is not added */ } } }
  private writeStarter(app: AgentApp) {
    const { node, bridge, port } = this.deps.places, origin = `http://127.0.0.1:${port()}`;
    const text = this.windows
      ? `@echo off\r\nrem Made by God's Eye for ${AGENT_APP_NAME[app]}. It is written again each time God's Eye starts.\r\nset "GODS_EYE_CONNECTOR_ORIGIN=${origin}"\r\nset /p GODS_EYE_AGENT_KEY=<"${this.keyFile(app)}"\r\n"${node}" "${bridge}"\r\n`
      : `#!/bin/sh\n# Made by God's Eye for ${AGENT_APP_NAME[app]}. It is written again each time God's Eye starts.\nexport GODS_EYE_CONNECTOR_ORIGIN=${quoteShell(origin)}\nGODS_EYE_AGENT_KEY="$(cat ${quoteShell(this.keyFile(app))})" || exit 1\nexport GODS_EYE_AGENT_KEY\nexec ${quoteShell(node)} ${quoteShell(bridge)}\n`;
    write(this.starter(app), text, 0o700);
  }

  permissions(app: AgentApp): AgentPermissions {
    const granted = (ids: readonly string[]) => ids.every(id => this.deps.store.isCapabilityEnabled('godseye', id) && this.deps.store.getGrant(scopeOf(app), 'godseye', id) !== null);
    return { read: granted(AGENT_READS), prepare: granted(AGENT_PREPARES), send: granted(AGENT_SENDS) };
  }
  setPermissions(app: AgentApp, next: AgentPermissions): AgentPermissions {
    const at = new Date((this.deps.now || Date.now)()).toISOString();
    for (const group of ['read', 'prepare', 'send'] as const) for (const id of GROUPS[group]) {
      if (next[group]) { this.deps.store.setCapabilityEnabled('godseye', id, true, at); this.deps.store.setGrant(scopeOf(app), 'godseye', id, {}, at); }
      else this.deps.store.removeGrant(scopeOf(app), 'godseye', id);
    }
    this.note(`agents.permissions:${app}`, 'permissions_changed', at);
    return this.permissions(app);
  }
  private note(operationId: string, outcome: string, at: string) { this.deps.store.appendAudit({ at, principal: { kind: 'operator' }, connectorId: 'godseye', operationId, kind: 'write', outcome }); }

  states(): AgentAppState[] {
    const used = new Map<string, string>();
    for (const row of this.deps.store.listAgentActivity(400)) if (!used.has(row.grantScopeHash)) used.set(row.grantScopeHash, row.at);
    return AGENT_APPS.map(app => {
      const file = this.settingFile(app), lastUsedAt = used.get(scopeHash(scopeOf(app)));
      return { app, ...this.opener(app), installed: this.settingFiles(app).some(entry => fs.existsSync(path.dirname(entry))), added: this.hasSetting(app) && this.liveKey(app) && fs.existsSync(this.starter(app)), settingFile: file.replace(this.deps.places.home, '~'), setting: this.setting(app), ...this.permissions(app), ...(lastUsedAt ? { lastUsedAt } : {}) };
    });
  }

  /** On the person's press: makes the key and the starter, and (unless they paste it themselves) writes the setting.
   * The other app's file is copied once before the first change. */
  add(app: AgentApp, writeSetting: boolean): AgentAppState {
    const at = new Date((this.deps.now || Date.now)()).toISOString();
    // The link is a program of its own, made by the build. Without it the assistant would start nothing and say so nowhere.
    if (!fs.existsSync(this.deps.places.bridge)) throw new HubError('This copy of God’s Eye has no link program for other assistants. Use the installed app.', 409);
    const changes = writeSetting ? this.settingFiles(app).map(file => { const current = this.read(file); return { file, current, next: this.next(app, current, this.starter(app)) }; }) : [];
    if (changes.some(change => change.next === null)) throw new HubError(`${AGENT_APP_NAME[app]}’s settings file has notes in it that this app could lose. Copy the setting and paste it yourself.`, 409);
    for (const key of this.keysOf(app)) this.deps.store.revokeAgentKey(key.id, at);
    const created = this.deps.store.createAgentKey(scopeOf(app), AGENT_APP_NAME[app], at);
    write(this.keyFile(app), created.credential, 0o600);
    this.writeStarter(app);
    const now = this.permissions(app);
    if (!now.read && !now.prepare && !now.send) this.setPermissions(app, { read: true, prepare: true, send: false });
    for (const { file, current, next } of changes) if (next !== null && next !== current) {
      const before = `${file}.before-gods-eye`;
      if (current && !fs.existsSync(before)) fs.writeFileSync(before, current, { mode: 0o600 });
      write(file, next, current ? fs.statSync(file).mode & 0o777 : 0o600);
    }
    this.note(`agents.add:${app}`, 'added', at);
    return this.states().find(state => state.app === app)!;
  }
  remove(app: AgentApp) {
    const at = new Date((this.deps.now || Date.now)()).toISOString();
    for (const key of this.keysOf(app)) this.deps.store.revokeAgentKey(key.id, at);
    for (const file of [this.keyFile(app), this.starter(app)]) fs.rmSync(file, { force: true });
    for (const file of this.settingFiles(app)) {
      const current = this.read(file);
      if (current.includes(NAME)) { const next = this.next(app, current, null); if (next !== null && next !== current) write(file, next, fs.statSync(file).mode & 0o777); }
    }
    this.note(`agents.remove:${app}`, 'removed', at);
  }
  /** Starts the link as the assistant does, and counts what it offers. No question is asked and nothing is read. */
  check(app: AgentApp): Promise<{ actions: number }> {
    if (!fs.existsSync(this.starter(app))) throw new HubError(`Add God’s Eye to ${AGENT_APP_NAME[app]} first.`, 409);
    return new Promise((resolve, reject) => {
      const run = spawn(this.starter(app), [], { stdio: ['pipe', 'pipe', 'ignore'], shell: this.windows, windowsHide: true });
      let text = '', over = false;
      const end = (actions?: number) => {
        if (over) return; over = true; clearTimeout(limit); run.kill();
        if (actions) resolve({ actions }); else reject(new HubError('The link did not answer. Take it out, add it again, and check once more.', 502));
      };
      const limit = setTimeout(() => end(), 9_000);
      run.on('error', () => end()); run.on('exit', () => end()); run.stdin.on('error', () => end());
      run.stdout.setEncoding('utf8');
      run.stdout.on('data', (part: string) => {
        text = (text + part).slice(-4_000_000);
        for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n')) {
          const line = text.slice(0, at); text = text.slice(at + 1);
          try { const answer = JSON.parse(line) as { id?: number; result?: { tools?: unknown[] } }; if (answer.id === 2) end(answer.result?.tools?.length); } catch { /* a line that is not an answer */ }
        }
      });
      const say = (message: object) => run.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
      say({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'gods-eye-check', version: '1' } } });
      say({ method: 'notifications/initialized' }); say({ id: 2, method: 'tools/list', params: {} });
    });
  }
  /** How a person gets to the assistant: its app when it is on this computer, else the word to type in a terminal. */
  private opener(app: AgentApp): { opens?: string; types?: string } {
    const word = { claude: undefined, grok: 'grok', codex: 'codex', gemini: 'gemini', opencode: 'opencode' }[app];
    const named = { claude: 'Claude', grok: undefined, codex: 'Codex', gemini: 'Gemini', opencode: 'OpenCode' }[app];
    const found = named && (this.deps.places.platform || process.platform) === 'darwin' && [path.join(this.deps.places.home, 'Applications'), '/Applications'].some(folder => fs.existsSync(path.join(folder, `${named}.app`)));
    return found ? { opens: named } : word ? { types: word } : {};
  }
  open(app: AgentApp) {
    const { opens } = this.opener(app);
    if (!opens) throw new HubError(`${AGENT_APP_NAME[app]} was not found on this computer.`, 404);
    spawn('/usr/bin/open', ['-a', opens], { stdio: 'ignore', detached: true }).on('error', () => undefined).unref();
    return { opened: opens };
  }
  /** Ends every key at once, also keys made before this page existed. */
  stopAll() {
    const at = new Date((this.deps.now || Date.now)()).toISOString();
    for (const app of AGENT_APPS) this.remove(app);
    for (const key of this.deps.store.listAgentKeys()) if (!key.revokedAt) this.deps.store.revokeAgentKey(key.id, at);
  }

  activity(limit = 40): AgentActivity[] {
    const names = new Map<string, string>(AGENT_APPS.map(app => [scopeHash(scopeOf(app)), AGENT_APP_NAME[app]]));
    for (const key of this.deps.store.listAgentKeys()) if (!names.has(scopeHash(key.grantScope))) names.set(scopeHash(key.grantScope), key.label);
    return this.deps.store.listAgentActivity(limit).map(row => {
      const app = names.get(row.grantScopeHash) || 'Another app', words = activityWords(row.operationId, row.approval || row.outcome);
      return { id: row.id, at: row.at, app, text: `${app} ${words}`, ...(row.approvalId && row.approval === 'pending' ? { waits: row.approvalId } : {}) };
    });
  }
}

const DID: Record<string, string> = {
  'godseye.memory.search': 'searched your Memory', 'godseye.memory.record': 'read a record in your Memory', 'godseye.alerts.matches': 'read your alerts', 'godseye.market.candles': 'read a price chart', 'godseye.citations.check': 'checked citations',
  'godseye.maps.requests': 'asked about its map pictures', 'godseye.messages.places': 'looked up where it may write',
  'gmail.search': 'searched Gmail', 'gmail.message.get': 'read a mail', 'gmail.thread.get': 'read a mail thread', 'gmail.labels.list': 'read your Gmail labels',
  'x.timeline': 'read your X timeline', 'x.search': 'searched X', 'x.mentions': 'read your X mentions', 'x.post': 'read a post on X', 'x.following': 'read who you follow on X',
};
const PROPOSED: Record<string, string> = {
  'godseye.alerts.propose': 'an alert rule', 'godseye.alerts.decide': 'decisions on alerts', 'godseye.reports.draft': 'a report', 'godseye.maps.request': 'a map picture', 'godseye.messages.send': 'a message', 'gmail.send': 'a mail', 'gmail.draft': 'a mail draft',
};
export function activityWords(operationId: string, outcome: string): string {
  if (['not_granted', 'capability_disabled', 'permission_changed'].includes(outcome)) return 'asked for something you do not allow';
  const proposed = PROPOSED[operationId];
  if (proposed) return ['pending', 'pending_approval', 'executing'].includes(outcome) ? `prepared ${proposed}. It waits for your yes` : outcome === 'approved' ? `prepared ${proposed}, and you said yes` : outcome === 'denied' ? `prepared ${proposed}, and you said no`
    : outcome === 'expired' ? `prepared ${proposed}. You did not answer in time` : `tried to prepare ${proposed}, and it did not work`;
  if (outcome === 'completed') return DID[operationId] || 'used God’s Eye';
  return 'asked for something, and it did not work';
}
export const defaultHome = () => os.homedir();
