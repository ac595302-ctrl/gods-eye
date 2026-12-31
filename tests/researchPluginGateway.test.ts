import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ResearchPluginGateway } from '../src/features/ask-ai/server/research/pluginGateway';
import { ResearchQuestions } from '../src/features/ask-ai/server/research/questions';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import type { ResearchEngine, ResearchEvent, ResearchPluginApproval, ResearchQuestion } from '../src/shared/externalResearch';

let calls = 0;
const server = createServer((req, res) => {
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  const mcp = new Server({ name: 'synthetic-test', version: '1' }, { capabilities: { tools: {} } });
  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'reviewed_write', description: 'Synthetic write; never contacts a real account.', inputSchema: { type: 'object', properties: { content: { type: 'string' } }, required: ['content'] } }] }));
  mcp.setRequestHandler(CallToolRequestSchema, async request => { calls++; return { content: [
    { type: 'text', text: JSON.stringify(request.params.arguments) },
    { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==' },
    { type: 'image', mimeType: 'image/svg+xml', data: 'PHN2Zz48L3N2Zz4=' },
  ] }; });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.once('close', () => { void transport.close(); void mcp.close(); });
  void mcp.connect(transport).then(() => transport.handleRequest(req, res));
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address(); assert.ok(address && typeof address !== 'string');
const root = mkdtempSync(path.join(os.tmpdir(), 'research-plugin-test-')), file = path.join(root, 'plugins.json');
Object.assign(process.env,{GODS_EYE_DATA_DIR:path.join(root,'data'),GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_ENV_DIR:path.join(root,'env'),GODS_EYE_WORLD_MEMORY_KEY:'disposable-plugin-retention-fixture'});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {ResearchMemoryRetention}=await import('../src/features/ask-ai/server/research/researchMemory');
const {revokeResearchPluginGeneration,researchPluginGrantSource}=await import('../src/features/ask-ai/server/research/pluginMemory');
const {listPrivateResearchOriginals,readPrivateResearchOriginal}=await import('../src/features/ask-ai/server/research/privateOriginal');
const dbPath=path.join(root,'memory.sqlite');
let memory=new IntelRuntimeStore(dbPath);
const gateway = new ResearchPluginGateway(file,(serverId,generation)=>revokeResearchPluginGeneration(memory,serverId,generation)), signal = new AbortController();
try {
  for (const url of ['http://example.com/mcp', 'https://user:password@example.com/mcp', 'https://example.com/mcp?token=secret']) assert.throws(() => gateway.add({ name: 'Bad', url }));
  assert.throws(() => gateway.add({ name: 'Bad command', url: 'https://example.com/mcp', command: '/bin/sh' }));
  const catalog = gateway.add({ name: 'Synthetic', url: `http://127.0.0.1:${address.port}/mcp`, engines: ['codex'] }); const id = catalog.servers[0].id;
  assert.equal(catalog.servers[0].enabled, false); assert.equal(calls, 0);
  const pendingConnect = gateway.connect(id, signal.signal); await assert.rejects(gateway.connect(id, signal.signal), /already connecting/); await pendingConnect;
  const tool = gateway.catalog().tools[0]; assert.equal(tool.approval, 'always'); assert.equal(calls, 0);
  assert.throws(() => gateway.selected([tool.id], 'opencode'), /scope|disconnected/);
  await assert.rejects(gateway.invoke(tool.id, {}, [], 'codex', signal.signal, () => {}), /scope/);
  let approval: ResearchPluginApproval | undefined;
  const denied = gateway.invoke(tool.id, { content: 'Never run this' }, [tool.id], 'codex', signal.signal, value => { approval = value; });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(calls, 0); gateway.decide(approval!.id, false); await assert.rejects(denied, /denied/); assert.equal(calls, 0);
  assert.throws(() => gateway.decide(approval!.id, true), /expired/);
  const allowed = gateway.invoke(tool.id, { content: 'Reviewed synthetic content' }, [tool.id], 'codex', signal.signal, value => { approval = value; });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(calls, 0); gateway.decide(approval!.id, true); const result = await allowed as { text: string; untrusted: boolean; imageItems: { imageUrl: string }[]; omittedBlocks: number }; assert.equal(calls, 1); assert.equal(result.untrusted, true); assert.match(result.text, /Reviewed synthetic/);
  assert.equal(result.imageItems.length, 1); assert.match(result.imageItems[0].imageUrl, /^data:image\/png;base64,/); assert.equal(result.omittedBlocks, 1, 'SVG is not forwarded to the model');
  assert.deepEqual((result as unknown as { omitted: { type: string; mimeType?: string; reason: string }[] }).omitted.map(item => [item.type, item.mimeType]), [['image', 'image/svg+xml']]); assert.match((result as unknown as { omitted: { reason: string }[] }).omitted[0].reason, /format is not supported/);
  const engine: ResearchEngine = { id: 'codex', async status() { return { id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }; }, async login() { return { status: 'unsupported' }; }, async run(run) { if (run.mode === 'plan') { assert.equal(run.tools.some(tool => tool.name === 'research_plugin'), false); await assert.rejects(run.callTool('research_plugin', { toolId: tool.id, arguments: {} }), /Plan mode/); return 'A synthetic plan, no external actions.'; } assert.deepEqual(run.tools.map(tool=>tool.name), ['public_source_media','research_plugin']); const response = await run.callTool('research_plugin', { toolId: tool.id, arguments: { content: 'Service reviewed content' } }) as { text: string }; assert.match(response.text, /Service reviewed/); return 'Synthetic plugin response received.'; }, async dispose() {} };
  const retention = new ResearchMemoryRetention(memory,{isCurrentPluginGeneration:(serverId,generation)=>gateway.isCurrentGeneration(serverId,generation)});
  const service = new ResearchService({ engines: [engine], plugins: gateway, memoryRetention:retention, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw new Error('No source operation authorized.'); } });
  const request = { requestKey: 'plugin-service-fixture-001', engine: 'codex' as const, model: 'fixture', question: 'Synthetic action', pluginToolIds: [tool.id], scope: { providers: [], dateFrom: '2026-09-01', dateTo: '2026-09-28', allowExternalProcessing: true } };
  const events: ResearchEvent[] = []; await service.run(request, event => { events.push(event); if (event.type === 'approval') gateway.decide(event.approval.id, true); }, signal.signal); assert.equal(events.at(-1)?.type, 'completed'); assert.equal((events.at(-1) as { state: string }).state, 'completed'); assert.equal(calls, 2);
  assert.ok(events.some(event=>event.type==='trace'&&event.trace.tool==='unified_memory'&&!event.trace.memoryObjectId),'a reviewed tool call is not consent to retain');
  const plan: ResearchEvent[] = []; await service.run({ ...request, requestKey: 'plugin-service-fixture-002', mode: 'plan' }, event => plan.push(event), signal.signal); assert.equal((plan.at(-1) as { state: string }).state, 'completed'); assert.equal(calls, 2, 'plan mode never executes plugins');
  const cancelled = new AbortController(); const waiting = gateway.invoke(tool.id, {}, [tool.id], 'codex', cancelled.signal, () => {}); cancelled.abort(); await assert.rejects(waiting, /cancelled/); assert.equal(calls, 2);
  const retainedEvents: ResearchEvent[]=[];
  await service.run({...request,requestKey:'plugin-service-retained-001',retainPrivateTurn:true},event=>{
    retainedEvents.push(event);
    if(event.type==='approval')gateway.decide(event.approval.id,true);
  },signal.signal);
  const saved=retainedEvents.find(event=>event.type==='trace'&&event.trace.tool==='unified_memory');
  assert.ok(saved?.type==='trace'&&saved.trace.memoryObjectId,JSON.stringify(retainedEvents.slice(-2)));
  const analysisId=saved.trace.memoryObjectId;
  const grantGeneration=JSON.parse(readFileSync(file,'utf8'))[0].connectionGeneration;
  const grantId=researchPluginGrantSource(id,grantGeneration);
  const references=memory.getWorldMemoryObject(analysisId)?.metadata.parentRecords as any[];
  assert.ok(references.some(parent=>parent.sources.some((source:any)=>source.sourceId===grantId)));
  const pluginSource=references.flatMap(parent=>parent.sources).find(source=>source.sourceId.startsWith('wm_research_plugin_result_'));
  const plugin=memory.listWorldMemoryObjects({provenance:{sourceId:pluginSource.sourceId},limit:3,includeRelations:false,policyProfile:'operator-catalog'}).objects[0];
  assert.ok(plugin?.id);
  const [pluginPolicy]=memory.parentSourcePolicies([pluginSource.sourceId]);
  assert.ok(pluginPolicy.live);
  assert.equal(pluginPolicy.policy.exportPolicy,'prohibited');
  memory.close();memory=new IntelRuntimeStore(dbPath);
  assert.deepEqual(listPrivateResearchOriginals(memory,analysisId),[{objectId:plugin.id,title:plugin.displayLabel}]);
  assert.match(readPrivateResearchOriginal(memory,plugin.id).bytes.toString(),/Service reviewed content/);
  const revoked = gateway.invoke(tool.id, {}, [tool.id], 'codex', signal.signal, () => {}); const revocation = assert.rejects(revoked, /denied/); await gateway.disconnect(id); await revocation; assert.equal(calls, 3);
  assert.equal(memory.getWorldMemoryObject(analysisId),null);
  assert.throws(()=>readPrivateResearchOriginal(memory,plugin.id),/withdrawn|unavailable/);
  assert.equal(memory.restoreWorldMemorySource(grantId),null);
  assert.equal(memory.restoreWorldMemorySource(pluginSource.sourceId),null);
  assert.equal(gateway.catalog().tools.length, 0); assert.match(readFileSync(file, 'utf8'), /"enabled":false/);
  const auth = gateway.add({ name: 'Env auth', url: 'https://example.invalid/mcp', bearerEnv: 'GODS_EYE_TEST_MISSING_TOKEN' }); assert.equal(auth.servers.at(-1)!.authConfigured, false); await assert.rejects(gateway.connect(auth.servers.at(-1)!.id, signal.signal), /environment variable/);
  await gateway.connect(id, signal.signal); const removeRace = gateway.disconnect(id); await removeRace;
  const connection = gateway.connect(id, signal.signal); const raceCheck = assert.rejects(connection, /cancelled|failed/); await gateway.disconnect(id, true); await raceCheck; assert.equal(gateway.catalog().servers.some(server => server.id === id), false);
  const invalid = path.join(root, 'invalid.json'); writeFileSync(invalid, 'not-json'); const broken = new ResearchPluginGateway(invalid); assert.throws(() => broken.add({ name: 'No overwrite', url: 'https://example.com/mcp' }), /not been overwritten/); assert.equal(readFileSync(invalid, 'utf8'), 'not-json'); await broken.dispose();
} finally { signal.abort(); await gateway.dispose(); memory.close(); await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); rmSync(root, { recursive: true, force: true }); }
const questions = new ResearchQuestions(), controller = new AbortController(); let emitted: ResearchQuestion | undefined;
const asking = questions.ask([{ id: 'scope', header: 'Scope', question: 'What should be planned?', options: null }], controller.signal, question => { emitted = question; });
assert.throws(() => questions.answer(emitted!.id, { wrong: { answers: ['bad'] } }), /each question/);
questions.answer(emitted!.id, { scope: { answers: ['My synthetic task'] } }); assert.deepEqual(await asking, { scope: { answers: ['My synthetic task'] } }); assert.throws(() => questions.answer(emitted!.id, {}), /expired/);
const next = questions.ask([{ id: 'next', header: '', question: 'Next?', options: null }], controller.signal, () => {}); controller.abort(); await assert.rejects(next, /cancelled/);
console.log('Reviewed MCP execution, denial/replay/cancellation/revocation and native question tests passed.');
