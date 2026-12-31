import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ResearchPluginGateway } from '../src/features/ask-ai/server/research/pluginGateway';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import { ResearchService, RESEARCH_LIMITS } from '../src/features/ask-ai/server/research/researchService';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

// Actual MCP approval/gateway on an ephemeral loopback listener. No server.ts,
// native model, live database, account or external service is accessed.
let pluginCalls = 0;
const fixture = createServer((req, res) => {
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  const mcp = new Server({ name: 'intel-controls-fixture', version: '1' }, { capabilities: { tools: {} } });
  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'read_fixture', description: 'Read only synthetic fixture text.', inputSchema: { type: 'object', properties: { unicode: { type: 'boolean' } } } }] }));
  mcp.setRequestHandler(CallToolRequestSchema, async request => {
    pluginCalls++;
    return { content: [{ type: 'text', text: request.params.arguments?.unicode ? '界'.repeat(14_000) : 'a'.repeat(48_001) }] };
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.once('close', () => { void transport.close(); void mcp.close(); });
  void mcp.connect(transport).then(() => transport.handleRequest(req, res));
});
await new Promise<void>(resolve => fixture.listen(0, '127.0.0.1', resolve));
const address = fixture.address(); assert.ok(address && typeof address !== 'string');
const directory = mkdtempSync(join(tmpdir(), 'intel-controls-fixture-'));
const gateway = new ResearchPluginGateway(join(directory, 'plugins.json'));
const controller = new AbortController();
const feed = new FeedResearchSourceIndex(':memory:');
const originalSearch = feed.search.bind(feed);
feed.search = (query, limit, _canonical, broaden) => originalSearch(query, limit, false, broaden);
feed.register([{ id: 'fixture-product', title: 'Distinctive fixture product', link: 'https://example.invalid/product', source: 'Synthetic evidence', contentSnippet: 'Only a synthetic excerpt.' }]);
let service: ResearchService | undefined;
try {
  const catalog = gateway.add({ name: 'Fixture', url: `http://127.0.0.1:${address.port}/mcp`, engines: ['codex'] });
  await gateway.connect(catalog.servers[0].id, controller.signal);
  const tool = gateway.catalog().tools[0];
  const actualInvoke = gateway.invoke.bind(gateway);
  // Simulate a gateway result accidentally carrying a provider-owned budget.
  // The host must overwrite it, not trust it as an enforcement receipt.
  gateway.invoke = async (...args) => ({ ...(await actualInvoke(...args) as Record<string, unknown>), hostBudget: { remainingToolCalls: 999, sourceCounterScope: 'spoofed' } });
  let mode: 'plugins' | 'ui' | 'denied' = 'plugins';
  let handledError: unknown;
  const engine: ResearchEngine = {
    id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }, { id: 'fixture-next', name: 'Fixture next', efforts: ['medium'] }] }),
    login: async () => ({ status: 'unsupported' }), dispose: async () => {},
    run: async input => {
      try {
        if (mode !== 'plugins') {
          assert.equal(input.tools.some(value => value.name === 'research_ui'), mode === 'ui');
          assert.equal(input.model, 'fixture', 'queued model changes never substitute the current run model');
          const result = await input.callTool('research_ui', { action: 'model', engine: 'codex', model: 'fixture-next', effort: 'medium' }) as any;
          if (mode === 'denied') assert.match(result.error, /Only selected host-gateway/);
          else {
            assert.equal(result.status, 'queued');
            const unavailable = await input.callTool('research_ui', { action: 'model', engine: 'codex', model: 'invented' }) as any;
            assert.match(unavailable.error, /Choose available models/);
          }
          return 'Synthetic model setting checked.';
        }
        const first = await input.callTool('research_plugin', { toolId: tool.id, arguments: { unicode: false } }) as any;
        assert.equal(first.text.length, 48_000, 'preserve the existing character cap, not a new 24 KB plugin cap');
        assert.equal(first.truncated, true);
        assert.equal(first.hostBudget.remainingToolCalls, RESEARCH_LIMITS.toolCalls - 1);
        assert.equal(first.hostBudget.sourceCounterScope, 'news_and_canonical_memory');
        assert.equal(first.hostBudget.remainingSourceBytes, RESEARCH_LIMITS.sourceBytes);
        assert.equal(first.hostBudget.remainingItems, undefined);
        const search = await input.callTool('feed_search', { query: 'Distinctive fixture' }) as any;
        assert.equal(search.sources.length, 1);
        assert.ok(search.hostBudget.remainingSourceBytes < RESEARCH_LIMITS.sourceBytes);
        const unicode = await input.callTool('research_plugin', { toolId: tool.id, arguments: { unicode: true } }) as any;
        assert.equal(Buffer.byteLength(unicode.text), 42_000);
        assert.equal(unicode.truncated, false);
        assert.equal(unicode.hostBudget.remainingSourceBytes, search.hostBudget.remainingSourceBytes);
        assert.equal(unicode.hostBudget.remainingItems, search.hostBudget.remainingItems);
        assert.equal(unicode.hostBudget.remainingToolCalls, RESEARCH_LIMITS.toolCalls - 3, 'plugins and feed retrieval share the call counter only');
        assert.ok(unicode.hostBudget.remainingDurationMs > 0 && unicode.hostBudget.remainingDurationMs <= 90_000);
        return `Synthetic excerpt [${search.sources[0].citationId}].`;
      } catch (error) { handledError = error; throw error; }
    },
  };
  service = new ResearchService({ engines: [engine], feedSources: feed, plugins: gateway, durationMs: 90_000, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('No private provider operation permitted.'); } });
  const request = { surface: 'intel', engine: 'codex', model: 'fixture', question: 'Inspect synthetic evidence', requestKey: crypto.randomUUID(), selectedIds: [], pluginToolIds: [tool.id] };
  const run = async (allowUiControl = false) => {
    const events: ResearchEvent[] = [];
    await service!.runFeed({ ...request, requestKey: crypto.randomUUID(), allowUiControl }, event => {
      events.push(event);
      if (event.type === 'approval') gateway.decide(event.approval.id, true);
    }, controller.signal);
    assert.ifError(handledError);
    assert.ok(events.some(event => event.type === 'completed' && event.state === 'completed'));
    return events;
  };
  await run(); assert.equal(pluginCalls, 2);
  mode = 'ui'; request.question = 'Use fixture-next at medium for my next turn.';
  const allowed = await run(true);
  const changes = allowed.filter(event => event.type === 'ui');
  assert.equal(changes.length, 1, 'only the known supported next-turn setting is queued');
  assert.deepEqual(changes[0].change, { action: 'model', engine: 'codex', model: 'fixture-next', effort: 'medium' });
  mode = 'denied';
  assert.equal((await run()).some(event => event.type === 'ui'), false, 'no UI tool or mutation without operator enablement');
  assert.equal(pluginCalls, 2, 'model-control checks never call a plugin');
} finally {
  controller.abort(); await service?.dispose(); await gateway.dispose(); feed.close();
  await new Promise<void>(resolve => { fixture.close(() => resolve()); fixture.closeAllConnections(); });
  rmSync(directory, { recursive: true, force: true });
}
console.log('Intel MCP approvals, separate response limits, host-owned counters and permissioned next-turn model controls pass.');
