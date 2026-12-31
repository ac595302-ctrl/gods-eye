import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import type { ResearchPluginApproval, ResearchPluginServer, ResearchPluginTool } from '../../../../shared/externalResearch';

const serverBase = z.object({ id: z.string().uuid(), name: z.string().min(1).max(80),
  url: z.string().max(2000).optional(), bearerEnv: z.string().regex(/^[A-Z][A-Z0-9_]{0,100}$/).optional(),
  command: z.string().max(500).optional(), args: z.array(z.string().max(1000)).max(24).optional(),
  enabled: z.boolean(), engines: z.array(z.enum(['codex', 'opencode'])).min(1).max(2),
  connectionGeneration: z.string().uuid().optional(),
}).strict();
const serverSchema = serverBase.refine(value => Boolean(value.url) !== Boolean(value.command));
type Server = z.infer<typeof serverSchema>;
const addSchema = serverBase.omit({ id: true, enabled: true, command: true, args: true, connectionGeneration: true }).partial({ engines: true }).extend({ url: z.string().min(1).max(2000) });
function safeUrl(raw: string) {
  const url = new URL(raw), loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.hash || url.search || url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error('Use an HTTPS MCP URL, or HTTP loopback, without embedded credentials or query parameters.');
  return url;
}
const identifier = (server: Server, name: string) => `${server.id}:${name}`;
export interface PrivatePluginResult {
  serverId: string;
  generation: string;
  callId: string;
  tool: string;
  output: unknown;
}
/** Native runtimes only receive this gateway tool; they never inherit arbitrary MCP or plugin code. */
export class ResearchPluginGateway {
  private servers: Server[] = [];
  private clients = new Map<string, Client>();
  private tools = new Map<string, { server: Server; nativeName: string; value: ResearchPluginTool }>();
  private pending = new Map<string, { approval: ResearchPluginApproval; decide(allow: boolean): void }>();
  private generation = 0;
  private connecting = new Map<string, Client>();
  private loadIssue = '';
  constructor(
    private readonly file = godsEyeDataPath('research-plugin-servers.json'),
    private readonly revokeGeneration?: (serverId: string, generation: string) => void,
  ) {
    try { const bytes = fs.readFileSync(file); if (bytes.length > 64 * 1024) throw new Error(); this.servers = z.array(serverSchema).max(24).parse(JSON.parse(bytes.toString('utf8'))); if (new Set(this.servers.map(server => server.id)).size !== this.servers.length) throw new Error(); for (const server of this.servers) { if (server.url) safeUrl(server.url); if (server.command && !path.isAbsolute(server.command)) throw new Error(); } }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { this.servers = []; this.loadIssue = 'Plugin configuration is invalid. Repair or move aside research-plugin-servers.json on the server; it has not been overwritten.'; } }
  }
  private save() {
    if (this.loadIssue) throw new Error(this.loadIssue);
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 }); const temp = `${this.file}.${crypto.randomUUID()}.tmp`;
    try { fs.writeFileSync(temp, JSON.stringify(this.servers), { flag: 'wx', mode: 0o600 }); fs.renameSync(temp, this.file); } finally { try { fs.unlinkSync(temp); } catch {} }
    this.generation++;
  }
  binding() { return `${this.generation}:${crypto.createHash('sha256').update(JSON.stringify(this.servers)).digest('hex')}`; }
  isCurrentGeneration(serverId: string, generation: string) {
    return this.servers.some(server => server.id === serverId && server.enabled &&
      server.connectionGeneration === generation && this.clients.has(serverId));
  }
  catalog(): { servers: ResearchPluginServer[]; tools: ResearchPluginTool[] } {
    if (this.loadIssue) throw new Error(this.loadIssue);
    return { servers: this.servers.map(server => ({ id: server.id, name: server.name, engines: server.engines, enabled: server.enabled, connected: this.clients.has(server.id), transport: server.command ? 'stdio' : 'http', endpoint: server.command ? `Local executable: ${path.basename(server.command)}` : safeUrl(server.url!).origin, authConfigured: !server.bearerEnv || Boolean(process.env[server.bearerEnv]) })), tools: [...this.tools.values()].map(tool => tool.value) };
  }
  add(input: unknown) {
    if (this.loadIssue) throw new Error(this.loadIssue);
    const value = addSchema.parse(input); if (this.servers.length >= 24) throw new Error('Plugin server capacity reached.'); safeUrl(value.url!);
    const server: Server = { ...value, id: crypto.randomUUID(), enabled: false, engines: value.engines || ['codex', 'opencode'] };
    this.servers.push(server); try { this.save(); } catch (error) { this.servers.pop(); throw error; } return this.catalog();
  }
  /** Import a reviewed host-owned stdio entry, never commands from a model or HTTP request. */
  importHostServer(value: Server) { const server = serverSchema.parse(value); if (server.command && !path.isAbsolute(server.command)) throw new Error('Local MCP executable must be absolute.'); if (server.url) safeUrl(server.url); if (this.servers.some(item => item.id === server.id)) return; if (this.servers.length >= 24) throw new Error('Plugin server capacity reached.'); this.servers.push({ ...server, enabled: false }); this.save(); }
  async disconnect(id: string, remove = false) {
    const server = this.servers.find(server => server.id === id); if (!server) throw new Error('Unknown plugin server.');
    if (server.connectionGeneration) this.revokeGeneration?.(id, server.connectionGeneration);
    delete server.connectionGeneration;
    server.enabled = false; if (remove) this.servers = this.servers.filter(item => item.id !== id); this.save();
    for (const [key, tool] of this.tools) if (tool.server.id === id) this.tools.delete(key);
    for (const request of this.pending.values()) if (request.approval.serverId === id) request.decide(false);
    const client = this.clients.get(id); this.clients.delete(id); await client?.close().catch(() => undefined);
    const pending = this.connecting.get(id); this.connecting.delete(id); await pending?.close().catch(() => undefined);
    return this.catalog();
  }
  async connect(id: string, signal: AbortSignal) {
    const server = this.servers.find(server => server.id === id); if (!server) throw new Error('Unknown plugin server.');
    if (this.clients.has(id)) return this.catalog();
    if (this.connecting.has(id)) throw new Error('This plugin is already connecting.');
    const client = new Client({ name: 'godseye-reviewed-plugin-gateway', version: '1' });
    this.connecting.set(id, client);
    const abort = () => { void client.close(); }; signal.addEventListener('abort', abort, { once: true });
    try {
      if (signal.aborted) throw new Error('Plugin connection cancelled.');
      const token = server.bearerEnv ? process.env[server.bearerEnv] : undefined;
      if (server.bearerEnv && !token) throw new Error('Set the configured bearer-token environment variable on the server, then restart.');
      const transport = server.command ? new StdioClientTransport({ command: server.command, args: server.args || [], env: Object.fromEntries(Object.entries({ PATH: process.env.PATH, LANG: 'C' }).filter((entry): entry is [string, string] => typeof entry[1] === 'string')), stderr: 'ignore' }) : new StreamableHTTPClientTransport(safeUrl(server.url!), { requestInit: { headers: token ? { Authorization: `Bearer ${token}` } : {} }, fetch: async (input, init) => { const response = await fetch(input, { ...init, redirect: 'error', signal: signal.aborted ? signal : init?.signal }); return response; } });
      await client.connect(transport, { signal, timeout: 15_000 });
      let cursor: string | undefined; const items: ResearchPluginTool[] = [];
      for (let page = 0; page < 4; page++) {
        const result = await client.listTools(cursor ? { cursor } : {}, { signal, timeout: 15_000 });
        for (const tool of result.tools) {
          if (!/^[a-zA-Z0-9_.:-]{1,160}$/.test(tool.name) || Buffer.byteLength(JSON.stringify(tool.inputSchema)) > 16_000 || items.length >= 100) continue;
          items.push({ id: identifier(server, tool.name), serverId: id, name: tool.name, description: (tool.description || '').slice(0, 1000), inputSchema: tool.inputSchema, approval: 'always' });
        }
        cursor = result.nextCursor; if (!cursor) break;
      }
      if (signal.aborted || this.connecting.get(id) !== client || !this.servers.includes(server)) throw new Error('Plugin connection cancelled.');
      if (server.connectionGeneration) this.revokeGeneration?.(id, server.connectionGeneration);
      server.connectionGeneration = crypto.randomUUID();
      server.enabled = true; this.clients.set(id, client);
      for (const value of items) this.tools.set(value.id, { server, nativeName: value.name, value }); this.save();
      return this.catalog();
    } catch (error) { if (this.clients.get(id) === client) { this.clients.delete(id); server.enabled = false; for (const [key, tool] of this.tools) if (tool.server.id === id) this.tools.delete(key); } await client.close().catch(() => undefined); throw new Error(error instanceof Error && /environment variable|cancelled/.test(error.message) ? error.message : 'MCP connection or tool discovery failed. Verify its URL, authentication and server availability. No tool was executed.'); }
    finally { signal.removeEventListener('abort', abort); if (this.connecting.get(id) === client) this.connecting.delete(id); }
  }
  selected(ids: string[], engine: string): ResearchPluginTool[] {
    if (ids.length > 12 || new Set(ids).size !== ids.length) throw new Error('Select up to twelve distinct plugin tools.');
    return ids.map(id => { const tool = this.tools.get(id); if (!tool || !tool.server.enabled || !this.clients.has(tool.server.id) || !tool.server.engines.includes(engine as 'codex' | 'opencode')) throw new Error('A selected plugin disconnected. Reconnect it and review tool selection.'); return tool.value; });
  }
  decide(id: string, allow: boolean) { const request = this.pending.get(id); if (!request) throw new Error('This plugin approval expired, was cancelled, or was already decided.'); request.decide(allow); }
  async invoke(id: string, args: unknown, selected: string[], engine: string, signal: AbortSignal, emit: (value: ResearchPluginApproval) => void,
    retainResult?: (receipt: PrivatePluginResult) => void): Promise<unknown> {
    this.selected(selected, engine); if (!selected.includes(id)) throw new Error('Plugin tool is outside the selected scope.');
    if (this.pending.size >= 4) throw new Error('Too many pending plugin approvals. Review the current actions first.');
    const tool = this.tools.get(id)!; const client = this.clients.get(tool.server.id)!; const binding = this.binding();
    if (!args || typeof args !== 'object' || Array.isArray(args) || Buffer.byteLength(JSON.stringify(args)) > 8000) throw new Error('Plugin input must be an object of at most 8 KB, reviewable in full.');
    const approval: ResearchPluginApproval = { id: crypto.randomUUID(), serverId: tool.server.id, server: tool.server.name, tool: tool.nativeName, arguments: args as Record<string, unknown> };
    const allowed = await new Promise<boolean>((resolve, reject) => {
      let done = false; const finish = (allow: boolean) => { if (done) return; done = true; clearTimeout(timer); signal.removeEventListener('abort', abort); this.pending.delete(approval.id); resolve(allow); };
      const abort = () => finish(false), timer = setTimeout(abort, 80_000);
      this.pending.set(approval.id, { approval, decide: finish }); signal.addEventListener('abort', abort, { once: true });
      try { if (signal.aborted) abort(); else emit(approval); } catch (error) { finish(false); reject(error); }
    });
    if (!allowed || signal.aborted || binding !== this.binding()) throw new Error('Plugin call denied, cancelled, expired, or invalidated by a connection change.');
    const result = await client.callTool({ name: tool.nativeName, arguments: args as Record<string, unknown> }, undefined, { signal, timeout: 20_000 });
    if (signal.aborted || binding !== this.binding()) throw new Error('Plugin result invalidated by cancellation or connection change.');
    const blocks = Array.isArray(result.content) ? result.content : [];
    const content = blocks.filter(item => item && typeof item === 'object' && item.type === 'text').map(item => String(item.text || '')).join('\n');
    // Codex's dynamic-tool protocol accepts image input. Preserve a small,
    // validated subset; never hand arbitrary resource URIs or binary blobs to
    // the model or silently fetch links supplied by an MCP server.
    const imageItems: { imageUrl: string }[] = [];
    // Each block that is not passed is named with its reason, so the answer can say what it did not see.
    const omitted: { type: string; mimeType?: string; reason: string }[] = [];
    const leaveOut = (type: unknown, reason: string, mime = '') => { if (omitted.length < 20) omitted.push({ type: String(type || 'unknown').slice(0, 40), ...(mime ? { mimeType: mime.slice(0, 60) } : {}), reason }); };
    let imageBytes = 0;
    for (const item of blocks) {
      if (!item || typeof item !== 'object' || item.type === 'text') continue;
      if (item.type !== 'image') { leaveOut(item.type, 'Not passed: resources, links and other non-image blocks are not fetched or executed.'); continue; }
      const mime = String(item.mimeType || '').toLowerCase();
      const data = String(item.data || '');
      if (imageItems.length >= 2) { leaveOut('image', 'Not passed: one result passes at most two images.', mime); continue; }
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) { leaveOut('image', 'Not passed: only PNG, JPEG and WEBP images are passed; this format is not supported.', mime); continue; }
      if (data.length > 2_800_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4 !== 0) { leaveOut('image', 'Not passed: the image data is malformed or over the 2 MB limit.', mime); continue; }
      const bytes = Buffer.from(data, 'base64');
      if (!bytes.length || bytes.length > 2_000_000 || imageBytes + bytes.length > 3_000_000 || bytes.toString('base64') !== data) { leaveOut('image', 'Not passed: the image data is malformed or over the size limit.', mime); continue; }
      imageBytes += bytes.length;
      imageItems.push({ imageUrl: `data:${mime};base64,${data}` });
    }
    const output = { untrusted: true, isError: result.isError === true, text: content.slice(0, 48_000), truncated: content.length > 48_000,
      imageItems, omittedBlocks: Math.max(0, blocks.length - blocks.filter(item => item?.type === 'text').length - imageItems.length), omitted,
      note: 'Reviewed plugin response. Up to two bounded images are passed as untrusted image input. Other binary/resource payloads are not executed or fetched. Network failure after approval can have an unknown external outcome; never retry automatically.' };
    const generation = tool.server.connectionGeneration;
    if (retainResult && generation) retainResult({ serverId:tool.server.id, generation, callId:approval.id, tool:tool.nativeName, output });
    return output;
  }
  async dispose() { for (const request of this.pending.values()) request.decide(false); const clients = [...this.clients.values(), ...this.connecting.values()]; this.clients.clear(); this.connecting.clear(); this.tools.clear(); this.generation++; await Promise.all(clients.map(client => client.close().catch(() => undefined))); }
}
