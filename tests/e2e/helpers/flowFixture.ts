import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { ARTICLE_PLACE_RESOLVER_VERSION, ARTICLE_PLACE_SCHEMA } from '../../../src/features/world-map/runtime/geographic-data/articlePlace';
import { normalizeArticleTopicResult } from '../../../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import type { FlowItem, FlowListItem } from '../../../src/features/automation/runtime/flowModel';
import type { FlowPreviewNames, FlowPreviewRead, FlowPreviewRows } from '../../../src/features/automation/server/flowPreviewRead';

/** SYNTHETIC stories for Workflows and automations: "Sample" publishers and the app's own artwork as photos.
 * The saved feed, the model and (without `runner: 'real'`) the runner are answered here; the list of workflows, its runs,
 * Report Studio and Memory are the fixture server's own. */
type Sample = [hours: number, title: string, source: string, photo: string | null, place?: [string, number, number], text?: string];
const SAMPLES: Sample[] = [
  [2, 'Queue at the Panama canal grows to 41 ships after two days of rain', 'Sample Canal Daily', 'water', ['Panama City', 8.98, -79.52]],
  [4, 'Balboa terminal adds a night shift to clear containers at Panama’s ports', 'Sample Port Journal', 'junction', ['Balboa', 8.95, -79.56]],
  [7, 'New lock fee starts in January and shippers at the Panama ports ask for more time', 'Sample Trade Review', 'delta', ['Colón', 9.36, -79.9]],
  [11, 'Dock workers and two Panama terminals reach a pay agreement', 'Sample Wire', 'city'],
  [16, 'Container rates from Asia to the Gulf coast rise 6 percent as Panama ports fill', 'Sample Market Desk', 'wing', ['Houston', 29.76, -95.37]],
  [21, 'Colón free zone reports its busiest week since March', 'Sample Port Journal', 'archive', ['Colón', 9.36, -79.9], 'Panama ports moved more boxes.'],
  [23, 'Port authority of Panama publishes its plan for a third rail link', 'Sample Port Journal', null],
  [30, 'Water level in the Panama lake is normal again and the draft limit goes up', 'Sample Canal Daily', 'ripple', ['Gamboa', 9.12, -79.7]],
  [41, 'Three carriers move one weekly service back to the Panama ports', 'Sample Trade Review', null],
  [52, 'Inspectors check crane safety at four Panama terminals', 'Sample Wire', 'receiver', ['Cristóbal', 9.35, -79.91]],
  [66, 'Panama port union calls off its strike vote', 'Sample Daily', 'binding'],
  [90, 'Panama asks for bids to run two port terminals', 'Sample Wire', 'newsprint', ['Panama City', 8.98, -79.52]],
  [130, 'Old rail line across Panama gets new freight cars', 'Sample Daily', null],
  [3, 'Taiwan chips maker starts a second line for memory', 'Sample Technology Post', 'binding', ['Hsinchu', 24.8, 120.97]],
  [26, 'Export rule adds two types of Taiwan chips tools', 'Sample Technology Post', 'city', ['Taipei', 25.03, 121.57]],
  [74, 'Power cut in Tainan stops one Taiwan chips line for three hours', 'Sample Wire', 'archive', ['Tainan', 22.99, 120.2]],
];
/** All specs of one run share one server: each test begins without a workflow of another one. */
export async function clearFlows(page: Page) {
  const read = await page.request.get('/api/tools/flows'), { flows = [] } = await read.json() as { flows?: { id: string }[] }, headers = { Origin: new URL(read.url()).origin };
  for (const flow of flows) await page.request.delete(`/api/tools/flows/${encodeURIComponent(flow.id)}`, { headers });
}
/** Names and symbols as the instrument search gives them, each with a SYNTHETIC price and change. */
const COMPANIES = [['NVDA', 'NVIDIA Corporation', 101.4, 2.6], ['TSLA', 'Tesla, Inc.', 202.8, -4.1], ['AAPL', 'Apple Inc.', 303.2, 0.4], ['MSFT', 'Microsoft Corporation', 404.6, -0.7], ['RHM.DE', 'Rheinmetall AG', 505.1, 3.3], ['AMD', 'Advanced Micro Devices, Inc.', 106.5, 1.2]] as const;
const priceOf = (symbol: string) => COMPANIES.find(company => company[0] === symbol);
export function sampleArticles(now = Date.now()) {
  return SAMPLES.map(([hours, title, source, photo, place, text], index) => {
    const contentSnippet = text || `${title}. A synthetic summary for the browser check.`;
    return {
      id: `sample-${index}`, title, link: `https://example.com/sample-${index}`, pubDate: new Date(now - hours * 3_600_000 - 900_000).toISOString(), source, publisherDisplayName: source, contentSnippet,
      image: photo ? `https://photos.example.com/${photo}.avif?story=${index}` : '', canonicalArticleId: `sample-article-${index}`, canonicalRevisionId: `sample-revision-${index}`,
      articleTopics: normalizeArticleTopicResult(undefined, { title, snippet: contentSnippet }),
      ...(place ? { articlePlace: { schemaVersion: ARTICLE_PLACE_SCHEMA, resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION, inputDigest: `sample-${index}`, basis: 'source_supported_place_mention', eventLocation: false, status: 'resolved', place: { label: place[0], lat: place[1], lng: place[2], region: 'Global', precision: 'city', confidence: 0.9, method: 'deterministic', evidence: [], spans: [] } } } : {}),
    };
  });
}
/** What the read route would answer from these stories: every word must be there, as in the app's own search. */
function previewOf(ask: FlowPreviewRead, stories: FlowItem[]): FlowPreviewRows | FlowPreviewNames {
  if (ask.read === 'prices') { const items = ask.symbols.flatMap((symbol): FlowItem[] => { const found = priceOf(symbol); return found ? [{ id: `quote:${symbol}`, kind: 'quote', title: `${symbol}, ${found[1]}`, symbol, source: 'Sample prices', at: new Date(Date.now() - 600_000).toISOString(), figures: [{ label: 'Price', value: String(found[2]) }, { label: 'Change', value: `${found[3] > 0 ? '+' : ''}${found[3]}%` }] }] : []; }); return { items, total: items.length }; }
  if (ask.read !== 'news') return ask.read === 'names' ? { names: {}, places: {} } : { items: [], total: 0 };
  const phrases = (ask.keywords?.length ? ask.keywords : ask.words.split(',')).map(phrase => phrase.toLowerCase().split(/\s+/).filter(Boolean).map(word => word.replace(/s$/, ''))).filter(words => words.length);
  const about = stories.filter(item => phrases.some(words => words.every(word => `${item.title} ${item.text}`.toLowerCase().includes(word)))).sort((a, b) => Date.parse(b.at!) - Date.parse(a.at!));
  const within = (hours: number) => about.filter(item => Date.parse(item.at!) > Date.now() - hours * 3_600_000);
  return { items: within(ask.hours).slice(0, ask.limit), total: within(ask.hours).length, choices: Object.fromEntries((ask.choices || []).map(hours => [hours, within(hours).length])) };
}
type Options = { list?: FlowListItem[]; watchlist?: string[]; look?: 'dark' | 'blue'; wait?: number; failAt?: string; askAt?: string; stories?: boolean; /** The app's own server does not answer the questions of this screen. */ offline?: boolean; /** The app's own runner; only the model's answer is synthetic. */ runner?: 'real' };
export async function flowFixture(page: Page, options: Options = {}) {
  const articles = options.stories === false ? [] : sampleArticles(), errors: string[] = [];
  // The real runner rechecks every article and revision with the canonical
  // owner. Feed-only fixtures intentionally use local display IDs instead.
  if (options.runner === 'real') {
    const session = crypto.randomUUID();
    for (const item of articles) {
      const {id, title, source, pubDate, contentSnippet} = item;
      item.link = `https://example.test/flows/${session}/${id}`;
      const article = {id: session + '-' + id, title, source, pubDate, contentSnippet, link:item.link, provider:'rss', category:'world'};
      const response = await page.request.post('/api/news/canonical/admit', {data:{article,topic:'WORLD'}});
      if (!response.ok()) throw Error('Could not admit a synthetic workflow article (' + response.status() + ')');
      const admitted = await response.json();
      const path = '/api/news/canonical/projections/' + admitted.projection.id;
      const reason = 'Disposable workflow qualification';
      for (const [step,data] of [['review',{decision:'approve',reason}],['promote',{reason}]] as const) {
        const result = await page.request.post(path + '/' + step, {data});
        if (!result.ok()) throw Error('Synthetic workflow ' + step + ' failed (' + result.status() + ')');
      }
      item.canonicalArticleId = admitted.article.id;
      item.canonicalRevisionId = admitted.revision.id;
    }
  }
  let failed = false;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource|net::ERR/.test(message.text())) errors.push(message.text()); });
  await page.route('https://photos.example.com/**', route => route.fulfill({ contentType: 'image/avif', body: fs.readFileSync(`public/art/${new URL(route.request().url()).pathname.slice(1)}`) }));
  await page.route('**/api/news/feed/articles/search?**', route => {
    const words = (new URL(route.request().url()).searchParams.get('q') || '').toLowerCase().split(/\s+/).map(word => word.replace(/s$/, ''));
    return route.fulfill({ json: { articles: articles.filter(item => words.every(word => `${item.title} ${item.contentSnippet}`.toLowerCase().includes(word))) } });
  });
  await page.route('**/api/news/feed/articles/published?**', route => route.fulfill({ json: { articles, nextOffset: null } }));
  await page.route('**/api/market/search?**', route => {
    const asked = (new URL(route.request().url()).searchParams.get('q') || '').toLowerCase();
    return route.fulfill({ json: { result: COMPANIES.filter(([symbol, name]) => symbol.toLowerCase().startsWith(asked) || name.toLowerCase().includes(asked)).map(([symbol, description]) => ({ symbol, displaySymbol: symbol, description, type: 'EQUITY' })) } });
  });
  await page.route('**/market/quotes?**', route => {
    const symbols = (new URL(route.request().url()).searchParams.get('symbols') || '').split(',');
    return route.fulfill({ json: Object.fromEntries(symbols.flatMap(symbol => { const found = priceOf(symbol); return found ? [[symbol, { c: found[2], dp: found[3], d: 0, h: 0, l: 0, o: 0, pc: 0, t: Date.now(), name: found[1], source: 'Sample prices', marketTimestamp: Date.now() - 600_000 }]] : []; })) });
  });
  await page.route('**/api/news/new-reports?**', route => route.fulfill({ json: { articles: [] } }));
  await page.route('**/api/connectors/research/engines**', route => route.fulfill({ json: { scope: {}, engines: [{ id: 'codex', name: 'Codex', label: 'Codex', installed: true, authenticated: true, health: 'healthy', displayOnly: false, disabled: false, models: [{ id: 'sample-model', name: 'Sample model', label: 'Sample model', efforts: ['low', 'medium'], defaultEffort: 'medium' }] }] } }));
  await page.route('**/api/connectors/research/feed/run', async route => {
    if (options.wait) await new Promise(done => setTimeout(done, options.wait));
    if (options.failAt === 'report' && !failed) { failed = true; return route.fulfill({ contentType: 'application/x-ndjson', body: `${JSON.stringify({ type: 'completed', runId: 'sample', state: 'failed', answer: '', error: 'The model did not answer in 5 minutes.' })}\n` }); }
    const cited = articles.slice(0, 3).map((item, index) => ({ type: 'citation', citation: { id: `C${index + 1}`, provider: 'news', remoteId: item.id, title: item.title, url: item.link, sourceName: item.source, observedAt: item.pubDate } }));
    const answer = '## What happened\n\nThe queue at the sample canal grew after two days of rain [C1]. Two berths opened again [C2].\n\n## What to watch\n\nThe new lock fee starts in January [C3].';
    return route.fulfill({ contentType: 'application/x-ndjson', body: [...cited, { type: 'completed', runId: 'sample', state: 'completed', answer }].map(event => `${JSON.stringify(event)}\n`).join('') });
  });
  if (options.runner !== 'real') await page.route('**/features/automation/runtime/flowRunner.ts*', route => route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync('tests/e2e/fixtures/flowRunnerFake.js', 'utf8') }));
  if (options.list) await page.route('**/api/tools/flows', route => route.fulfill({ json: { flows: options.list } }));
  const stories: FlowItem[] = articles.map(item => ({ id: item.canonicalArticleId, kind: 'article' as const, title: item.title, text: item.contentSnippet, source: item.source, at: item.pubDate, url: item.link, ...(item.image ? { picture: item.image } : {}), ...('articlePlace' in item && item.articlePlace ? { place: { lat: item.articlePlace.place.lat, lon: item.articlePlace.place.lng, label: item.articlePlace.place.label } } : {}) }));
  await page.route('**/api/tools/flows/preview', route => route.fulfill({ json: previewOf(route.request().postDataJSON() as FlowPreviewRead, stories) }));
  if (options.offline) for (const path of ['**/api/tools/flows**', '**/api/tools/flows/**', '**/api/news/feed/articles/**', '**/api/market/search?**']) await page.route(path, route => route.abort('connectionrefused'));
  await page.addInitScript(([fake, watchlist, look]) => {
    (globalThis as Record<string, unknown>).__flowFake = fake;
    if (watchlist) localStorage.setItem('alco_watchlist', JSON.stringify(watchlist));
    if (look) localStorage.setItem('ge-app-look', look as string);
  }, [{ stories, wait: options.wait, failAt: options.failAt, askAt: options.askAt }, options.watchlist || null, options.look || null] as const);
  /** The next answer of the synthetic model is a failure. */
  const failNext = () => { options.failAt = 'report'; failed = false; };
  return { errors, failNext };
}
