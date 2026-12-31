import assert from 'node:assert/strict';
import type { ResearchEngine, ResearchEvent, ResearchRunRequest } from '../src/shared/externalResearch';
import { ResearchError, ResearchService } from '../src/features/ask-ai/server/research/researchService';

const calls: Array<{ operation: string; input: unknown; operator: boolean }> = [];
const engine: ResearchEngine = {
  id: 'codex',
  status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }),
  login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  run: async input => {
    const result = await input.callTool('research_search', { provider: 'gmail', query: 'from:old@example.com project notes' }) as { sources: Array<{ excerpt: string }> };
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].excerpt, 'A project update.');
    const opened = await input.callTool('research_read', { provider: 'gmail', remoteId: 'oldmail' }) as { sources: Array<{ excerpt: string; coverage: string }> };
    assert.equal(opened.sources[0].excerpt, 'Full plain-text project update.');
    assert.equal(opened.sources[0].coverage, 'bounded_plain_body');
    return 'The older project update is available [C1].';
  },
};
const service = new ResearchService({
  engines: [engine], scope: () => ({ gmail: { granted: true, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'connected-account-generation-1',
  invoke: async (operation, input, _signal, _runId, operator) => {
    calls.push({ operation, input, operator: Boolean(operator) });
    return { status: 'completed', operationId: operation, result: operation === 'gmail.search'
      ? { messages: [{ id: 'oldmail', labelIds: ['INBOX'], subject: 'Project notes', from: 'old@example.com', receivedAt: '2020-01-01T00:00:00Z', snippet: 'A project update.' }] }
      : { message: { id: 'oldmail', labelIds: ['INBOX'], subject: 'Project notes', from: 'old@example.com', receivedAt: '2020-01-01T00:00:00Z', bodyText: 'Full plain-text project update.', bodyHtml: '<script>untrusted</script>' } } };
  },
});
const request: ResearchRunRequest = { requestKey: 'interactive-mailbox-test-01', engine: 'codex', model: 'fixture', question: 'What did the old project email say?',
  scope: { providers: ['gmail'], dateFrom: '2026-09-28', dateTo: '2026-09-29', allowExternalProcessing: true } };
await assert.rejects(service.run(request, () => {}, new AbortController().signal), (error: unknown) => error instanceof ResearchError && error.code === 'not_granted', 'unattended runs never inherit all-mail access');
const events: ResearchEvent[] = [];
await service.run(request, event => events.push(event), new AbortController().signal, undefined, true);
assert.equal(events.at(-1)?.type, 'completed');
assert.equal((events.at(-1) as { state: string }).state, 'completed');
assert.deepEqual(calls.map(call => call.operation), ['gmail.search', 'gmail.message.get']);
assert.ok(calls.every(call => call.operator), 'only the host-marked interactive run uses the operator read boundary');
assert.deepEqual(calls[0].input, { query: 'from:old@example.com project notes', limit: 10 });
assert.deepEqual(calls[1].input, { messageId: 'oldmail', includeBody: true });
assert.ok(!JSON.stringify(events).includes('<script>'), 'HTML never reaches the model or emitted result');
console.log('Interactive mailbox research tests passed.');
