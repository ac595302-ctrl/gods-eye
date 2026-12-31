import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { registerLiveSourceRoutes } from '../src/platform/live-sources/server/liveSourceRoutes';
import { createLiveSources } from '../src/platform/live-sources/server/liveSources';
import { connectedXLiveSource } from '../src/features/global-feed/server/live/feedLiveSources';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

const live = createLiveSources();
let boundary = 'synthetic-a', calls = 0;
live.register(connectedXLiveSource({
  missing: () => null, accessKey: () => boundary,
  async search() { calls++; return [{ id: '43', text: 'Private observation' }]; },
}));
const input = { query: 'Recent reports', sources: ['x_search'] };
const app = express();
registerLiveSourceRoutes(app, { read: (_req, _res, next) => next(), sources: live });
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const url = 'http://127.0.0.1:' + address.port + '/api/live-sources';
  const agent = { Authorization: 'Bearer gek_v1.synthetic' };
  for (const path of ['', '/search', '/map']) {
    const response = await fetch(url + path, { method: path ? 'POST' : 'GET', headers: agent });
    assert.equal(response.status, 403);
  }
  assert.equal(calls, 0);
  const result = await fetch(url + '/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  const text = await result.text();
  assert.match(text, /Private observation/);
  assert.doesNotMatch(text, /synthetic-a/);
  assert.equal(calls, 1);
} finally {
  server.closeAllConnections();
  await new Promise<void>(done => server.close(() => done()));
}

for (const when of ['before-read', 'after-read'] as const) {
  boundary = 'synthetic-a';
  calls = 0;
  let observed = '';
  const engine: ResearchEngine = {
    id: 'codex', login: async () => ({ status: 'unsupported' }), dispose: async () => { },
    status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['high'] }] }),
    run: async request => {
      if (when === 'before-read') boundary = 'synthetic-b';
      observed = JSON.stringify(await request.callTool('live_search', input));
      if (when === 'after-read') {
        boundary = 'synthetic-b';
        request.onText('Do not publish after revocation');
      }
      return 'No source available.';
    },
  };
  const index = new FeedResearchSourceIndex(':memory:');
  const service = new ResearchService({     engines: [engine], feedSources: index, liveSources: live, liveXBinding: () => boundary,
    scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: true } }), policyBinding: () => boundary,
    invoke: async () => { throw Error('Unexpected provider call'); },
  });
  const events: ResearchEvent[] = [];
  try {
    await service.runFeed({      requestKey: randomUUID(), surface: 'feed', engine: 'codex', model: 'fixture', effort: 'high',
      timeZone: 'America/Chicago', question: 'What is the latest news?', selectedIds: []    }, event => events.push(event), new AbortController().signal);
    if (when === 'before-read') {
      assert.equal(calls, 0);
      assert.match(observed, /not_connected/);
      assert.doesNotMatch(observed, /Private observation/);
    } else {
      assert.equal(calls, 1);
      assert.match(observed, /Private observation/);
      assert.ok(events.some(event => event.type === 'citation' && event.citation.provider === 'x' && event.citation.remoteId === '43'));
      assert.doesNotMatch(JSON.stringify(events), /Do not publish after revocation/);
      assert.ok(events.some(event => event.type === 'completed' && event.state !== 'completed' && !event.answer));
    }
  } finally {
    await service.dispose(); index.close();
  }
}
console.log('Live HTTP and research ownership transitions passed');
