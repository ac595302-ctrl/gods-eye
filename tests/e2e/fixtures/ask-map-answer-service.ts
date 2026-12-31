/** The research service and the citation check of the app, for ask-map-answer-places.spec.ts, on a free local port. The
 * model is a stand-in that pages the map as the reported run did; every publisher refuses a program, as most news sites
 * do, and the app keeps some of the articles. SYNTHETIC. */
import express from 'express';
import { FeedResearchSourceIndex } from '../../../src/features/ask-ai/server/research/feedSources';
import { ResearchService } from '../../../src/features/ask-ai/server/research/researchService';
import { checkCitations, citationCheckRequest, clearCitationLinkCache } from '../../../src/platform/citations/server/citationCheck';
import type { ResearchEngine } from '../../../src/shared/externalResearch';

const pages: number[] = [];
const model = { id: 'fixture', name: 'Fixture model', efforts: ['low', 'medium', 'high', 'max'], defaultEffort: 'medium' };
const engine: ResearchEngine = {
  id: 'codex', login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [model] }),
  run: async input => {
    let offset: number | null = 0;
    const cited = new Map<string, string>();
    for (let read = 0; read < 12 && offset !== null; read++) {
      const page: any = await input.callTool('map_context', { offset });
      if (page.error) throw Error(page.error);
      pages.push(Buffer.byteLength(JSON.stringify(page)));
      for (const point of page.points) if (point.place && !cited.has(point.place)) cited.set(point.place, point.citationId);
      offset = page.nextOffset;
    }
    for (let read = 0; read < 3; read++) await input.callTool('map_context', { kind: 'reports' });
    const quakes: any = await input.callTool('map_context', { layerId: 'earthquakes' });
    const news: any = await input.callTool('feed_search', { query: 'harbour strike' });
    if (news.error) throw Error(news.error);
    return `Kyiv has the most reports on this map, ahead of Gaza [${cited.get('Kyiv')}][${cited.get('Gaza')}]. Washington, DC and Lagos follow with one report in ten each [${cited.get('Washington, DC')}]. The map also holds one earthquake in the last day [${quakes.points[0].citationId}].\n\nThe news index has a related story [${news.sources[0].citationId}].`;
  },
};
const index = new FeedResearchSourceIndex(':memory:');
index.register([{ id: 'feed-1', title: 'Synthetic harbour strike', source: 'Harbor Daily', link: 'https://harbor.example/strike', pubDate: '2026-12-12T11:00:00Z', contentSnippet: 'A synthetic excerpt.' }]);
const scope = { gmail: { granted: false, labelIds: [] }, x: { granted: false } };
const service = new ResearchService({ engines: [engine], feedSources: index, scope: () => scope, policyBinding: () => 'fixture', invoke: async () => { throw Error('No account access'); } });
const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'Map research', workspace: 'World Map' };
const chat = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Map chat', summary: '', turns: [], updatedAt: '2026-12-12T12:00:00Z' };
const app = express(); app.use(express.json({ limit: '8mb' }));
app.get('/pages', (_req, res) => { res.json({ largest: Math.max(0, ...pages) }); });
app.use(async (req, res) => {
  try {
    if (req.path.endsWith('/engines')) return void res.json({ engines: (await service.status(new AbortController().signal)).engines, scope });
    if (req.path.endsWith('/map/context')) return void res.json({ id: service.mapContexts.put(req.body) });
    if (req.path.endsWith('/feed/run')) { res.type('application/x-ndjson'); const { conversationId: _chat, ...question } = req.body; await service.runFeed(question, event => { res.write(JSON.stringify(event) + '\n'); }, new AbortController().signal); return void res.end(); }
    if (req.path.endsWith('/citations/check')) { clearCitationLinkCache(); return void res.json(await checkCitations(citationCheckRequest.parse(req.body), {
      fetch: (async (url: string) => ({ response: new Response(null, { status: 403 }), finalUrl: url })) as any,
      reads: () => ({ feedReferences: async ([{ url }]) => [/publisher[01]\./.test(url) || url.includes('harbor') ? { status: 'available', objectId: url.includes('harbor') ? 'article-text' : 'article' } : { status: 'missing' }],
        record: async id => id.startsWith('article') ? { object: { createdAt: '2026-12-12T11:05:00Z', description: 'A summary.' }, readerSource: id === 'article-text' ? { text: 'The text.' } : null } : null }),
    })); }
    if (req.path.endsWith('/conversations')) return void res.json(req.method === 'GET' ? { projects: [project], conversations: [chat] } : chat);
    if (req.path.includes('/conversations/')) return void res.json(chat);
    res.json({ text: '', enabled: false, items: [], tools: [], servers: [], links: [], objects: [] });
  } catch (error) { if (!res.headersSent) res.status(500).json({ error: String(error) }); else res.end(); }
});
const server = app.listen(0, '127.0.0.1', () => { process.stdout.write(`port ${(server.address() as { port: number }).port}\n`); });
process.on('SIGTERM', () => { server.close(); index.close(); void service.dispose().finally(() => process.exit(0)); });
