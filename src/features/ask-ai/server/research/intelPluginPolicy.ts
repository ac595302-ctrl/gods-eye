import type { IntelPluginOption } from '../../../../shared/intelCodexPlugins';
import { ResearchError } from './researchError';

type ObjectMap = Record<string, unknown>;
type Client = { request(method: string, params: ObjectMap): Promise<unknown> };
type ReadTool = { id: string; label: string; name: string };
export type IntelPluginPolicy = { apps: ObjectMap; tools: Map<string, ReadTool>; items: IntelPluginOption[] };
const record = (value: unknown): ObjectMap => value && typeof value === 'object' && !Array.isArray(value) ? value as ObjectMap : {};
const safeId = /^(?:connector_|asdk_app_)[A-Za-z0-9_-]{1,160}$/;
const safeName = /^[a-zA-Z0-9_-]{1,100}\.[a-zA-Z0-9_-]{1,160}$/;
const internalResearch = new Set(['connector_openai_data_analytics', 'connector_openai_pages', 'connector_openai_video_tool']);
const invalid = () => new ResearchError('codex_plugin_policy', 'Codex could not confirm the chosen plugins. Refresh them in Intel Search.', 409);
const eligible = (id: string) => safeId.test(id) && (!id.startsWith('connector_openai_') || internalResearch.has(id));
const label = (name: unknown) => typeof name === 'string'
  ? name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 80) : '';

/** Some read-only annotations describe a service lookup, but that lookup can still
 * open an action flow or return secrets. Require a retrieval operation as well. */
function researchRead(key: string) {
  const operation = key.split('.')[1].replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replaceAll('-', '_');
  if (/(?:^|_)(?:secret|password|credential|token|api_?key|oauth|login|wallet|payment|billing|environment|webhook|session|account|permission|hook|invite|auth|log|clone|checkout|purchase|transfer|impersonate)s?(?:$|_)/.test(operation)) return false;
  if (/(?:^|_)(?:request_edit|edit_link|creator_card_event|sign_in|private_key|access_key|user_memory|send|publish|post_message|delete|modify|set|upload|save|approve|remix|execute|deploy|subscribe|start)(?:$|_)/.test(operation)) return false;
  return /^(?:batch_)?(?:read|find|search|get|list|lookup|inspect|fetch|compare|query|download)(?:_|$)/.test(operation)
    || /^(?:agents|ads_studio|voices|creative|workspace|alexandria_library|firecrawl_research)_(?:read|list|find|lookup|inspect|search|get|related)(?:_|$)/.test(operation)
    || /^(?:firecrawl_(?:[a-z]+_)?search|firecrawl_(?:map|scrape|parse)|jobs_search|people_company_search|shopping_search|recent_documents|export_file|video_view)$/.test(operation);
}

/** Describe only the operations that passed the runtime read-only policy. Prefer
 * concrete examples over service-wide marketing claims or raw tool metadata. */
function readActions(keys: string[], name: string): string[] {
  const operations = keys.map(key => key.split('.')[1].replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replaceAll('-', '_'));
  const examples: Record<string, string> = {
    video_view: 'Inspect the visible and audible content of a compatible video',
    read_design: 'Read existing design text, page previews and presenter notes',
    get_design_pages: 'Review existing design pages and thumbnails',
    search_designs: 'Find existing designs by keyword',
    list_comments: 'Read comments and discussion threads',
    get_assets: 'Inspect image and video asset details',
    firecrawl_scrape: 'Extract content from a web page',
    firecrawl_map: 'Discover pages on a website',
    firecrawl_search: 'Search the public web',
  };
  if (/\bcanva\b/i.test(name)) {
    examples.search = 'Find existing Canva designs by keyword';
    examples.fetch = 'Read text from an existing Canva design';
    examples.search_items = 'Find existing Canva designs and folders';
    examples.list_folder_items = 'Browse existing designs, folders and assets';
  }
  const described = operations.filter(operation => examples[operation]).map(operation => examples[operation]);
  const other = operations.filter(operation => !examples[operation]).sort().map(operation => {
    const words = operation.replace(/_+/g, ' ').slice(0, 100);
    return words.charAt(0).toUpperCase() + words.slice(1);
  });
  return [...new Set([...described, ...other])].slice(0, 5);
}

/** Hosted Codex tools only. A cached package, directory listing, or skill is never a grant.
 * The raw MCP inventory includes hidden tools. Intersect with the runtime's callable apps and
 * rebuild the closed-by-default tool policy for every run, including resumed native threads. */
export async function intelPluginPolicy(client: Client, selected?: readonly string[]): Promise<IntelPluginPolicy> {
  const apps: ObjectMap = { _default: { enabled: false, destructive_enabled: false, default_tools_approval_mode: 'writes' } };
  const tools = new Map<string, ReadTool>();
  const available = new Map<string, string>();
  const snapshot = record(await client.request('app/installed', { forceRefresh: true }));
  if (!Array.isArray(snapshot.apps) || snapshot.apps.length > 2000) throw invalid();
  for (const value of snapshot.apps) {
    const { id, runtimeName, enabled, callable } = record(value);
    if (typeof id !== 'string' || !eligible(id) || !label(runtimeName) || !enabled || !callable) continue;
    if (enabled !== true || callable !== true || available.has(id)) throw invalid();
    if (!selected || selected.includes(id)) available.set(id, label(runtimeName));
  }
  if (!available.size) return { apps, tools, items: [] };
  const result = record(await client.request('mcpServerStatus/list', { serverName: 'codex_apps', limit: 2,
    ...(available.size === 1 ? { connectorId: available.keys().next().value } : {}) }));
  if (!Array.isArray(result.data) || result.data.length !== 1 || result.nextCursor) throw invalid();
  const server = record(result.data[0]);
  if (server.name !== 'codex_apps') throw invalid();
  const permitted = new Map<string, ObjectMap>();
  for (const [key, value] of Object.entries(record(server.tools))) {
    const { name, annotations, _meta } = record(value);
    const id = record(_meta).connector_id ?? record(_meta).connectorId;
    const hints = record(annotations);
    if (typeof id !== 'string' || !available.has(id) || key !== name || !safeName.test(key)
      || hints.readOnlyHint !== true || (hints.destructiveHint != null && hints.destructiveHint !== false)) continue;
    if (!researchRead(key)) continue;
    const rules = permitted.get(id) ?? {};
    rules[key] = { enabled: true };
    permitted.set(id, rules);
    tools.set(key, { id, name: key, label: available.get(id)! });
  }
  const items: IntelPluginOption[] = [];
  for (const [id, rules] of permitted) {
    apps[id] = { enabled: true, destructive_enabled: false, default_tools_enabled: false,
      default_tools_approval_mode: 'writes', tools: rules };
    const name = available.get(id)!;
    const keys = Object.keys(rules);
    items.push({ id, name, readTools: keys.length, readActions: readActions(keys, name) });
  }
  return { apps, tools, items: items.sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)) };
}

/** Confirm that the running thread actually enforced the overrides before any model input. */
export async function checkIntelPluginScope(client: Client, threadId: string, policy: IntelPluginPolicy) {
  const result = record(await client.request('app/installed', { threadId, forceRefresh: false }));
  if (!Array.isArray(result.apps)) throw invalid();
  const expected = new Set(policy.items.map(item => item.id));
  for (const value of result.apps) {
    const entry = record(value);
    if (entry.callable === false) continue;
    if (entry.callable !== true || entry.enabled !== true || typeof entry.id !== 'string' || !expected.delete(entry.id)) throw invalid();
  }
  if (expected.size) throw invalid();
}

/** Only the chosen tool identity may leave the native transcript. No arguments, receipts, URLs, or tool bodies. */
export function intelPluginEvent(policy: IntelPluginPolicy, item: ObjectMap) {
  if (item.server !== 'codex_apps' || typeof item.tool !== 'string' || typeof item.id !== 'string' || !item.id || item.id.length > 160
    || item.readOnlyHint === false || !['inProgress', 'completed', 'failed'].includes(String(item.status))) return;
  const app = record(item.appContext);
  let tool = policy.tools.get(item.tool);
  // Some clients shorten the name. Resolve it only with the same connector and a single exact action.
  if (!tool && typeof app.connectorId === 'string' && !item.tool.includes('.')) {
    const match = [...policy.tools.values()].filter(t => t.id === app.connectorId && t.name.split('.')[1] === item.tool);
    if (match.length === 1) tool = match[0];
  }
  if (!tool || (item.appContext != null && app.connectorId !== tool.id)) return;
  return { label: tool.label, id: item.id, state: item.status === 'inProgress' ? 'running' as const
    : item.status === 'completed' && !item.error ? 'completed' as const : 'failed' as const };
}
