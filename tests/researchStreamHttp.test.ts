import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import express from 'express';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { registerResearchRoutes } from '../src/features/ask-ai/server/research/routes';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import { createResearchClient } from '../src/features/ask-ai/ui/research/researchClient';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

test('both HTTP routes deliver a fragmented long answer without aborting on socket backpressure', async () => {
  const answer = 'Synthetic response. '.repeat(1400);
  let runs = 0;
  const engine: ResearchEngine = {
    id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }),
    login: async () => ({ status: 'unsupported' }), dispose: async () => {},
    async run(input) {
      runs++;
      for (const character of answer) input.onText(character);
      assert.equal(input.signal.aborted, false, 'normal backpressure must not cancel the model');
      return answer;
    },
  };
  const index = new FeedResearchSourceIndex(':memory:');
  const service = new ResearchService({ engines: [engine], feedSources: index, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('Synthetic stream cannot access accounts'); } });
  const app = express(); app.use(express.json());
  registerResearchRoutes(app, { service, requireRead: (_req, _res, next) => next(), requireMutation: (_req, _res, next) => next(), assertOperator() {} });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const client = createResearchClient(((url: string, init: RequestInit) => fetch(`http://127.0.0.1:${address.port}${url}`, init)) as typeof fetch);
  try {
    for (const surface of ['run', 'runFeed'] as const) {
      const events: ResearchEvent[] = [];
      const base = { requestKey: crypto.randomUUID(), engine: 'codex' as const, model: 'fixture', question: 'Synthetic long stream' };
      if (surface === 'run') await client.run({ ...base, scope: { providers: [], dateFrom: '2026-09-30', dateTo: '2026-09-30', allowExternalProcessing: true } }, new AbortController().signal, event => events.push(event));
      else await client.runFeed!({ ...base, selectedIds: [] }, new AbortController().signal, event => events.push(event));
      assert.equal(events.filter(event => event.type === 'delta').map(event => event.text).join(''), answer);
      assert.deepEqual(events.at(-1), { type: 'completed', runId: events[0].type === 'started' ? events[0].runId : '', state: 'completed', answer, error: undefined });
    }
    assert.equal(runs, 2, 'neither transport automatically retries a model run');
  } finally {
    await service.dispose(); index.close();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
