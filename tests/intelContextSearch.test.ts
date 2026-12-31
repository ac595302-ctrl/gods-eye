import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-intel-catalog-'));
process.env.GODS_EYE_DATA_DIR = root;
const [{ ResearchService }, { registerResearchRoutes }, { intelContextSearchResultSchema }, { FeedResearchSourceIndex }] = await Promise.all([import('../src/features/ask-ai/server/research/researchService'), import('../src/features/ask-ai/server/research/routes'), import('../src/shared/intelInvestigation'), import('../src/features/ask-ai/server/research/feedSources')]);
const { MemoryCursorError } = await import('../src/features/ask-ai/server/research/neuralSources');
let modelCalls = 0, searches = 0;
const service = new ResearchService({ engines: [], scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { modelCalls++; throw Error('Unexpected invocation'); },
  feedSources: { search(query: string, limit: number, fallback: boolean, expand: boolean) { searches++; assert.equal(query, 'port authority'); assert.equal(limit, 100); assert.equal(fallback, false); assert.equal(expand, false); return Array.from({ length: 15 }, (_, id) => ({ id: `news-${id}`, title: `News ${id}`, url: 'https://example.com/article', publisher: 'Publisher', summary: 'x'.repeat(900), date: '2026-10-02' })); } } as any,
  neuralSources: {
    forAudience(receiver:string){assert.equal(receiver,'intel-search');return this;},
    async meaningMatches(){return [{id:'live',revision:2},{id:'withdrawn',revision:4}];},
    candidates(ids:string[]){
      assert.deepEqual(ids,['revised','live','withdrawn']);
      return {objects:[{id:'live',revision:2,displayLabel:'Current'},{id:'revised',revision:2,displayLabel:'Changed'}]};
    },
    search(query: string, offset: number, scope: unknown, cursor?: string) { searches++; assert.equal(query, 'port authority'); assert.deepEqual(scope, {});
    if (cursor === 'malformed') throw new MemoryCursorError('Invalid memory cursor. Start a new focused search.');
    if (cursor === 'stale') throw new MemoryCursorError('Unified Memory changed between pages. Restart the focused search.', 409);
    if(!offset)return {objects:[{id:'revised',revision:1,displayLabel:'Old'}],hasMore:false,graphRevision:29};
    assert.equal(offset, 12); return { objects: [{ id: 'memory-1', displayLabel: 'Canonical observation', description: 'x'.repeat(900) }], hasMore: true, graphRevision: 27 }; } } as any,
});
const app = express(); app.use(express.json());
registerResearchRoutes(app, { service, requireRead: (_req, _res, next) => next(), requireMutation: (_req, _res, next) => next(), assertOperator: () => {} });
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
const address = server.address(); assert.ok(address && typeof address !== 'string');
const url = `http://127.0.0.1:${address.port}/api/connectors/research/intel/context-search`;
const post = (body: unknown, authorization?: string) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) }, body: JSON.stringify(body) });
try {
  const index = new FeedResearchSourceIndex(':memory:');
  index.register([{ id: 'matching', title: 'Argon launch', source: 'Fixture', link: 'https://example.com/a', contentSnippet: 'Argon spacecraft launches.' }, { id: 'unrelated', title: 'Argon chemistry', source: 'Fixture', link: 'https://example.com/b', contentSnippet: 'Chemistry only.' }]);
  assert.deepEqual((await index.search('Argon launch', 100, false, false)).map(source => source.id), ['matching'], 'actual FTS excludes single-term filler'); index.close();
  const news = intelContextSearchResultSchema.parse(await (await post({ query: 'port authority', kind: 'news' })).json());
  assert.equal(news.sources.length, 12); assert.equal(news.nextOffset, 12); assert.equal(news.sources[0].excerpt.length, 700);
  const memory = await post({ query: 'port authority', kind: 'memory', offset: 12 });
  assert.equal(memory.headers.get('cache-control'), 'no-store');
  assert.deepEqual(intelContextSearchResultSchema.parse(await memory.json()), { sources: [{ id: 'memory-1', provider: 'memory', remoteId: 'memory-1', title: 'Canonical observation', excerpt: 'x'.repeat(700) }], nextOffset: 13, graphRevision: 27 });
  assert.equal((await post({ query: 'x', kind: 'news' })).status, 400);
  assert.equal((await post({ query: 'port authority', kind: 'memory', scope: { all: true } })).status, 400);
  assert.equal((await post({ query: 'port authority', kind: 'news' }, 'Bearer gek_v1.fake')).status, 403);
  const malformed = await post({ query: 'port authority', kind: 'memory', cursor: 'malformed' });
  assert.equal(malformed.status, 400); assert.match((await malformed.json()).error, /Start a new focused search/);
  const stale = await post({ query: 'port authority', kind: 'memory', cursor: 'stale' });
  assert.equal(stale.status, 409); assert.match((await stale.json()).error, /Restart the focused search/);
  const current=await post({query:'port authority',kind:'memory'});
  assert.deepEqual(intelContextSearchResultSchema.parse(await current.json()).sources.map(row=>row.title),['Current']);
  assert.equal(searches, 5); assert.equal(modelCalls, 0);
  console.log('Intel catalog: strict paging, no OR filler, canonical scope, bounded excerpts, no model calls and operator-only endpoint passed.');
} finally { await service.dispose(); await new Promise<void>(resolve => server.close(() => resolve())); fs.rmSync(root, { recursive: true, force: true }); }
