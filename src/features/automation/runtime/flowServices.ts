import { noJson } from '../../../shared/noJson';
import { localAlertRefusal, matchesAlertRuleId } from '../../alerts/shared/alertTypes';
import type { Article } from '../../../store/useNewsStore';
import type { CanonicalParentPin, CanonicalSelection } from '../../../shared/canonicalParentPins';
import type { RetainedPublisherPin } from '../../../shared/readerSource';
import type { ResolvedUniversalHandoff, ResolvedUniversalHandoffItem, UniversalHandoffDestination } from '../../../shared/universalHandoff';
import type { ResearchCitation } from '../../../shared/externalResearch';
import { useAppStore } from '../../../store/useAppStore';
import { clip, FLOW_LIMITS, type FlowItem, type FlowMade, type FlowModelChoice, type FlowOpen } from './flowModel';
import { onRest } from './flowClient';
import { StepProblem, type FlowServices, type ReportCitation, type Resolved, type Saved } from './flowSteps';
import { cutText, holdsPhrase, inOrder, itemText, itemTime, pageKey, withoutNumbers } from './flowText';

/**
 * The app's own services for the steps (21 Dec 2026). Each function calls the owner that the feature itself uses; nothing
 * here keeps a second copy of anything. Heavy parts load when a step needs them.
 *
 * What a run saves has one home each: stories in the canonical News store, reports in Report Studio's library, files in
 * Unified Files, and a saved set, a timeline or a map layer as one typed record through the shared Memory adapter.
 */
const json = { 'Content-Type': 'application/json' };
async function read<T>(url: string, signal: AbortSignal, body?: unknown, wait = 30_000): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(wait)]), ...(body === undefined ? {} : { method: 'POST', headers: json, body: JSON.stringify(body) }) });
  const value = await response.json().catch(noJson) as T & { error?: string };
  if (!response.ok) throw Object.assign(new Error(value.error && value.error.length < 300 ? value.error : `The source did not answer (${response.status}). Try again in a moment.`), { status: response.status });
  return value;
}
const iso = (value: unknown) => { const at = typeof value === 'number' ? value : typeof value === 'string' && value ? Date.parse(value) : NaN; return Number.isFinite(at) && at > 0 && at <= 8.64e15 ? new Date(at).toISOString() : undefined; };
const words = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
const picture = (value: unknown) => typeof value === 'string' && /^(https?:\/\/|\/)/.test(value) ? { picture: value } : {};
const FILES = (objectId: string, label = 'Open the record'): FlowOpen => ({ app: 'files', title: 'Unified Files', label, data: { objectId } });

// --- Stories --------------------------------------------------------------------------------------------------------------
/** The feed's own article of a story that was found in this window, so that Memory gets it as the feed gave it. Bounded. */
const articles = new Map<string, Article>();
onRest(() => { articles.clear(); marketReads.clear(); });
function rememberArticle(id: string, article: Article) {
  articles.delete(id);
  articles.set(id, article);
  if (articles.size > 200) articles.delete(articles.keys().next().value!);
}
/** The place that opens a result which came from this computer without one. */
export const withOpen = (item: FlowItem): FlowItem => item.open ? item : item.symbol ? { ...item, open: deskOf(item.symbol) } : item.kind === 'article' && item.url
  ? { ...item, open: { app: 'reader', title: 'Article Reader', label: 'Read the story', data: { title: item.title, link: item.url, url: item.url, source: item.source, pubDate: item.at, ...(item.picture ? { image: item.picture } : {}), ...(item.memory?.articleId ? { canonicalArticleId: item.memory.articleId, canonicalRevisionId: item.memory.revisionId } : {}) } } }
  : item.memory?.objectId ? { ...item, open: FILES(item.memory.objectId) } : item;
async function storyOf(article: Article): Promise<FlowItem> {
  const { newsReference } = await import('../../../shared/newsHandoff'), { articlePlaceResolution, isCurrentArticlePlace } = await import('../../world-map/runtime/geographic-data/articlePlace');
  const url = article.link || article.url || '', reference = newsReference(article), place = isCurrentArticlePlace(article.articlePlace) ? articlePlaceResolution(article.articlePlace) : null, at = iso(article.pubDate);
  const id = `story:${pageKey(url) || article.id}`.slice(0, 240);
  rememberArticle(id, article);
  return {
    id, kind: 'article', title: clip(article.title, 400), ...(article.contentSnippet ? { text: words(article.contentSnippet) } : {}), source: words(article.publisherDisplayName || article.source) || undefined,
    ...(at ? { at } : {}), ...(url ? { url } : {}), ...picture(article.image), ...(place ? { place: { lat: place.lat, lon: place.lng, label: place.label } } : {}),
    ...(reference ? { memory: { ...reference } } : {}),
    open: { app: 'reader', title: 'Article Reader', label: 'Read the story', data: { title: article.title, link: url, url, source: article.source, pubDate: article.pubDate, ...(article.image ? { image: article.image } : {}), ...(reference ? { canonicalArticleId: reference.articleId, canonicalRevisionId: reference.revisionId } : {}) } },
  };
}
/** A story that came from another place (a page, a stock's news) in the shape that the feed's admission takes. */
const articleOf = (item: FlowItem): Article => articles.get(item.id) || {
  id: item.id, title: item.title, link: item.url || '', url: item.url, pubDate: item.at || '', source: item.source || '', contentSnippet: cutText(item.text || '', 1_200), image: item.picture || '',
  ...(item.memory?.articleId ? { canonicalArticleId: item.memory.articleId, canonicalRevisionId: item.memory.revisionId } : {}),
};

/** The question for the Feed's own index: a name of one of the feed's topics means that topic, with its keywords. */
export async function newsAsk({ words: asked, hours, without, publishers }: { words: string; hours: number; without?: string; publishers?: string }) {
  const topic = await topicOf(asked);
  return { words: asked, hours, ...(topic?.keywords.length ? { keywords: topic.keywords } : topic ? { category: topic.base === 'NONE' ? topic.id : topic.base } : {}), ...(without ? { without } : {}), ...(publishers ? { publishers } : {}) };
}
async function topicOf(asked: string) {
  const { loadFeedTopics, feedTopicsNow } = await import('../../global-feed/ui/topics/feedTopicsClient'), name = asked.trim().toLowerCase();
  await loadFeedTopics();
  return feedTopicsNow().topics.find(item => item.label.toLowerCase() === name || item.id.toLowerCase() === name);
}
async function findNews(wanted: { words: string; hours: number; limit: number; without?: string; publishers?: string }, signal: AbortSignal): Promise<FlowItem[]> {
  const { words: asked, hours, limit } = wanted, topic = await topicOf(asked);
  // What this computer holds is a part of each answer, so that a run finds at least what the live result showed.
  const here = newsAsk(wanted).then(news => read<{ items?: FlowItem[] }>('/api/tools/flows/preview', signal, { read: 'news', ...news, limit: 40, choices: [] })).then(answer => (answer.items || []).map(withOpen));
  // One of the feed's own topics is read with its sources. Other words: each phrase between commas is its own search, in
  // what the app already keeps and in the free news index for the newest.
  const feed = topic ? [import('../../../utils/newsFeedClient').then(client => client.fetchNewsFeed(`/api/news/feed?topic=${encodeURIComponent(topic.id)}&page=0&pageSize=${FLOW_LIMITS.items}&region=global&language=any`, { signal }) as Promise<{ articles?: Article[] }>)]
    : asked.split(',').map(phrase => phrase.trim()).filter(Boolean).slice(0, 4).flatMap(phrase => [
      read<{ articles?: Article[] }>(`/api/news/feed/articles/search?q=${encodeURIComponent(phrase)}`, signal),
      read<{ articles?: Article[] }>(`/api/news/new-reports?q=${encodeURIComponent(phrase)}`, signal),
    ]);
  const [own, ...results] = await Promise.allSettled([here, ...feed] as [Promise<FlowItem[]>, ...Promise<{ articles?: Article[] }>[]]);
  signal.throwIfAborted();
  const answers = results.flatMap(result => result.status === 'fulfilled' ? [result.value.articles || []] : []);
  if (!answers.length && (own.status === 'rejected' || !own.value.length)) throw new StepProblem('The news source did not answer in time. It often works a minute later.', undefined, true);
  const since = Date.now() - hours * 3_600_000, found = new Map<string, Article>();
  for (const article of answers.flat()) {
    const url = article?.link || article?.url || '', key = pageKey(url), at = Date.parse(article?.pubDate || '');
    if (!article?.title || !key || !(at >= since) || found.has(key)) continue;
    if (!topic && !holdsPhrase(`${article.title} ${article.contentSnippet || ''}`, asked)) continue;
    found.set(key, article);
  }
  const stories = new Map((await Promise.all([...found.values()].map(storyOf))).map(item => [item.id, item]));
  if (own.status === 'fulfilled') for (const item of own.value) { const known = stories.get(item.id); stories.set(item.id, known ? { ...item, ...known, memory: known.memory || item.memory } : item); }
  return inOrder([...stories.values()]).slice(0, limit);
}
async function keepNews(items: FlowItem[], signal: AbortSignal): Promise<FlowItem[]> {
  const missing = items.filter(item => item.kind === 'article' && item.url && !item.private && !item.memory?.articleId && !item.memory?.objectId).slice(0, 60);
  if (!missing.length) return items;
  const { intelRuntimeClient } = await import('../../../application/clients/intelRuntimeClient'), { newsReference } = await import('../../../shared/newsHandoff');
  const result = await intelRuntimeClient.automaticallyProjectCanonicalNewsArticles(missing.map(articleOf), 'WORLD', signal);
  const kept = new Map<string, FlowItem>();
  missing.forEach((item, index) => {
    const article = result.articles[index] as Article | undefined, reference = article && newsReference(article);
    if (!article || !reference || !['promoted', 'reused'].includes(result.outcomes[index]?.status || '')) return;
    rememberArticle(item.id, article);
    kept.set(item.id, { ...item, memory: { ...reference }, ...(item.open?.app === 'reader' ? { open: { ...item.open, data: { ...item.open.data, canonicalArticleId: reference.articleId, canonicalRevisionId: reference.revisionId } } } : {}) });
  });
  return items.map(item => kept.get(item.id) || item);
}
type Parsed = { title?: string; content?: string; text?: string; excerpt?: string; byline?: string; siteName?: string; publisher?: string; publishedTime?: string; publishedAt?: string; image?: string; sourceUrl?: string; extractionMethod?: string };
async function readPage({ url, item }: { url: string; item?: FlowItem }, keep: boolean, signal: AbortSignal): Promise<FlowItem> {
  if (keep && item?.memory?.articleId && item.memory.revisionId) {
    const { retainReaderSource } = await import('../../../shared/readerSourceClient');
    const receipt = await retainReaderSource({ articleId: item.memory.articleId, revisionId: item.memory.revisionId }, AbortSignal.any([signal, AbortSignal.timeout(25_000)]));
    const body = await read<{ text?: string }>(`/api/world-memory/records/${encodeURIComponent(receipt.objectId)}/source-data?${new URLSearchParams({ sourceId: receipt.sourceId, namespace: receipt.namespace })}`, signal);
    return { ...item, ...(body.text ? { text: cutText(body.text, FLOW_LIMITS.itemText) } : {}), memory: { ...item.memory, objectId: receipt.objectId, original: { sourceId: receipt.sourceId, namespace: receipt.namespace, sha256: receipt.sha256 } } };
  }
  const page = await read<Parsed>('/api/news/parse', signal, { url, ...(item ? { fallbackTitle: item.title, fallbackContent: item.text, source: item.source } : {}) }, 25_000);
  const said = (page.content || page.text || page.excerpt || '').trim(), address = page.sourceUrl || url;
  if (/fallback/i.test(page.extractionMethod || '') && !item) throw new StepProblem('The page could not be read. It may need a sign-in, a payment, or a person.');
  if (item) return said ? { ...item, text: cutText(said, FLOW_LIMITS.itemText) } : item;
  const host = URL.canParse(address) ? new URL(address).hostname.replace(/^www\./, '') : '', at = iso(page.publishedTime || page.publishedAt);
  return { id: `story:${pageKey(address)}`.slice(0, 240), kind: 'article', title: clip(page.title || host || url, 400), ...(said ? { text: cutText(said, FLOW_LIMITS.itemText) } : {}), source: words(page.publisher || page.siteName) || host || undefined, ...(at ? { at } : {}), url: address, ...picture(page.image), open: { app: 'reader', title: 'Article Reader', label: 'Read the page', data: { title: page.title || host, link: address, url: address, source: page.siteName || host } } };
}

// --- Stocks ---------------------------------------------------------------------------------------------------------------
const deskOf = (symbol: string): FlowOpen => ({ app: 'alco', title: 'Stock Desk', label: `Open ${symbol}`, data: { investigationContext: { kind: 'market', title: symbol, symbol } } });
const marketPrice = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 15 });
const signed = (value: number, digits = 2) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}`;
function watchlist(): string[] {
  try { const saved = JSON.parse(localStorage.getItem('alco_watchlist') || '[]') as unknown; return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).map(item => item.trim().toUpperCase()) : []; } catch { return []; }
}
/** A price or a volume has no record of its own. When a result with one is saved, Stock Desk keeps the answer that it was read
 * from, and the saved result names that record. At most the answers of the newest 120 results wait here (about 1 KB for a
 * price, 4 KB for a volume). */
type MarketReceipt=NonNullable<FlowItem['marketReceipt']>;
type MarketRead = {endpoint:string;data:unknown;receipt?:MarketReceipt};
function edition(receipt:MarketReceipt):MarketReceipt{
  const {snapshotId,snapshotRevision,sourceId,sourceVersion,sourceGeneration,policyRevision}=receipt;
  return {snapshotId,snapshotRevision,sourceId,sourceVersion,sourceGeneration,policyRevision};
}
const unavailableMarket=()=>new StepProblem('Stock Desk could not confirm this exact observation or its permissions. Refresh the source and run the workflow again.');
const marketReads = new Map<string, MarketRead>();
function rememberRead(answer:MarketRead) {
  // A symbol is a stable filter key, never the identity of a particular run's read.
  const id=crypto.randomUUID();
  marketReads.set(id, answer);
  if (marketReads.size > 120) marketReads.delete(marketReads.keys().next().value!);
  return id;
}
async function quotes(symbols: string[], signal: AbortSignal): Promise<FlowItem[]> {
  const {getQuotes,resolveMarketSymbol}=await import('../../stock-desk/ui/lib/api');
  const unique=[...new Set(symbols.map(resolveMarketSymbol).filter(Boolean))];
  const found=await getQuotes(unique,signal),groups=new Map<string,MarketRead>();
  for(let offset=0;offset<unique.length;offset+=32){
    const members=unique.slice(offset,offset+32);
    const answer={endpoint:'/alco/market/quotes?symbols='+encodeURIComponent(members.join(',')),
      data:Object.fromEntries(members.filter(key=>found[key]).map(key=>[key,found[key]]))};
    for(const symbol of members)groups.set(symbol,answer);
  }
  return unique.flatMap(symbol=>{
    const quote=found[symbol],answer=groups.get(symbol);
    if(!answer||!quote||quote.c<=0||!Number.isFinite(quote.c)||quote.symbol&&resolveMarketSymbol(quote.symbol)!==symbol)return [];
    const marketAt = quote.marketTimestamp;
    const at = iso(marketAt && marketAt < 1e12 ? marketAt * 1000 : marketAt);
    const name = words(quote.name);
    const currency = typeof quote.currency === 'string' && /^[a-zA-Z]{3}$/.test(quote.currency) ? quote.currency : '';
    return [{
      id: `quote:${symbol}`, kind: 'quote' as const, marketInput:rememberRead(answer), title: name && name.toUpperCase() !== symbol ? `${symbol}, ${name}` : symbol, symbol, source: words(quote.source || quote.provider) || 'Stock Desk', ...(at ? { at } : {}),
      ...(Number.isFinite(quote.dp) ? { changePercent: quote.dp } : {}),
      figures: [
        { label: 'Price', value: [marketPrice.format(quote.c), currency].filter(Boolean).join(' ') },
        ...(Number.isFinite(quote.dp) ? [{ label: 'Change', value: `${signed(quote.dp!)}%` }] : []),
        ...(Number.isFinite(quote.v) && quote.v! >= 0 ? [{ label: 'Volume', value: quote.v!.toLocaleString('en-US') }] : []),
      ],
      ...(quote.stale || quote.caveat ? { text: words([quote.stale ? 'This price is not from the present trading session.' : '', quote.caveat].filter(Boolean).join(' ')) } : {}), open: deskOf(symbol),
    }];
  });
}
async function companyNews(symbols: string[], signal: AbortSignal): Promise<FlowItem[]> {
  const { getCompanyNews } = await import('../../stock-desk/ui/lib/api'), day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const lists = await Promise.allSettled(symbols.map(symbol => getCompanyNews(symbol, day(7), day(0), signal)));
  signal.throwIfAborted();
  if (lists.every(list => list.status === 'rejected')) throw new Error('The stories could not be read.');
  const seen = new Set<string>();
  return lists.flatMap((list, index) => list.status !== 'fulfilled' ? [] : [...list.value].sort((a, b) => b.datetime - a.datetime).filter(story => { const key = pageKey(story.url || ''); if (!story.headline || !key || seen.has(key)) return false; seen.add(key); return true; }).slice(0, 3).map((story): FlowItem => {
    const at = iso(story.datetime < 1e12 ? story.datetime * 1000 : story.datetime);
    return { id: `story:${pageKey(story.url)}`.slice(0, 240), kind: 'article', title: clip(story.headline, 400), ...(story.summary ? { text: words(story.summary) } : {}), source: words(story.source) || undefined, ...(at ? { at } : {}), url: story.url, ...picture(story.image), symbol: symbols[index], ...(story.memory?.objectId ? { memory: { objectId: story.memory.objectId } } : {}), open: { app: 'reader', title: 'Article Reader', label: 'Read the story', data: { title: story.headline, link: story.url, url: story.url, source: story.source } } };
  }));
}
async function trading(symbols: string[], signal: AbortSignal) {
  const { getMarketFlows } = await import('../../stock-desk/ui/lib/api');
  const items: (FlowItem & { times: number })[] = [];
  let checked = 0;
  // Stock Desk reads sixteen stocks at a time.
  for (let start = 0; start < symbols.length; start += 16) {
    signal.throwIfAborted();
    const asked = symbols.slice(start, start + 16), found = await getMarketFlows(asked, 30, 'fast'), answer: MarketRead = { endpoint: `/flows?symbols=${asked.map(encodeURIComponent).join(',')}&lookback=30&depth=fast`, data: found };
    signal.throwIfAborted();
    for (const [symbol, flow] of Object.entries(found)) {
      if (!asked.includes(symbol) || flow?.symbol && flow.symbol !== symbol) continue;
      const day = flow?.latest;
      if (!day || !Number.isFinite(day.volumeVsAverage) || day.volumeVsAverage <= 0 ||
          !Number.isFinite(day.volume) || day.volume < 0 || !Number.isFinite(day.close) || day.close <= 0 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(day.date) || iso(day.date)?.slice(0, 10) !== day.date) continue;
      checked += 1;
      const said = Array.isArray(day.rationale) ? day.rationale.join(' ') : words(day.rationale);
      items.push({ id: `trade:${symbol}:${day.date}`, kind: 'trade', marketInput:rememberRead(answer), title: `${symbol} traded ${day.volumeVsAverage.toFixed(1)} times its normal volume`, symbol, times: day.volumeVsAverage, source: 'Stock Desk', at: day.date, ...(said ? { text: said } : {}), figures: [{ label: 'Volume', value: Math.round(day.volume).toLocaleString('en-US') }, { label: 'Times normal', value: day.volumeVsAverage.toFixed(1) }, { label: 'Close', value: marketPrice.format(day.close) }], open: deskOf(symbol) });
    }
  }
  return { items, checked };
}

// --- Connected apps -------------------------------------------------------------------------------------------------------
const IMPORTANT = /\b(breaking|urgent|alert|developing|evacuation|explosion|attack|earthquake|outage|halt|default|breach|war|missile|cyberattack|bankruptcy|fatal|casualties|emergency|critical)\b/i;
async function appItems({ important }: { hours: number; important: boolean }, signal: AbortSignal): Promise<FlowItem[]> {
  const [{ hubRequest }, { HUB_APP_NAME }, { useFlashWireStore }, { retainedMarketReadReceipt }] = await Promise.all([import('../../external-apps/runtime/hub'), import('../../external-apps/shared/hub'), import('../../../store/useFlashWireStore'), import('../../stock-desk/ui/lib/retainMarketReads')]);
  const inbox = await hubRequest<{ rows: import('../../external-apps/shared/hub').HubRow[]; states: import('../../external-apps/shared/hub').HubAppState[] }>('inbox', undefined, signal);
  const events = useFlashWireStore.getState().events;
  if (!inbox.states.some(state => state.connected) && !events.length) throw new StepProblem('No app is connected. Connect one, such as Gmail, Slack or Discord.', CONNECT);
  // What a person or an account sent is private: it stays on this Mac, and no model, report or file gets it.
  const messages = inbox.rows.filter(row => !important || row.kind === 'direct' || row.kind === 'mention' || row.rule).map((row): FlowItem => ({
    id: `app:${row.app}:${row.id}`.slice(0, 240), kind: 'event', title: clip(row.title || `${row.from.name}: ${row.text}`, 240), text: cutText(row.text, 2_000), source: [HUB_APP_NAME[row.app], row.kind === 'mail' ? row.from.name : row.place.name].filter(Boolean).join(', '), at: iso(row.at), ...(row.url ? { url: row.url } : {}), private: true,
    open: { app: 'flash-wire', title: 'EXTERNAL APPS', label: `Open in ${HUB_APP_NAME[row.app]}`, data: { tab: 'inbox' } },
  }));
  // An event that came from an answer which Stock Desk keeps names that record.
  const recordOf = (key: unknown) => {
    if(key===undefined)return {};
    const kept=typeof key==='string'?retainedMarketReadReceipt(key):undefined;
    return kept?{marketReceipt:edition(kept),memory:{objectId:kept.snapshotId}}:{marketInput:'missing-wire-receipt'};
  };
  const wire = events.filter(event => !important || IMPORTANT.test(`${event.title} ${event.summary}`)).map((event): FlowItem => ({
    id: `wire:${event.id}`.slice(0, 240), kind: 'event', title: clip(event.title, 400), ...(event.summary ? { text: cutText(event.summary, 2_000) } : {}), source: [words(event.source), event.metadata?.generatedBy === 'model' ? 'written by a model' : ''].filter(Boolean).join(', ') || undefined, at: iso(event.timestamp), ...recordOf(event.metadata?.marketRead), ...(/^https?:/.test(event.url || '') ? { url: event.url } : {}), ...(['email', 'twitter', 'telegram', 'discord'].includes(event.sourceType) ? { private: true as const } : {}),
    open: { app: 'flash-wire', title: 'EXTERNAL APPS', label: 'Open External Apps', data: {} },
  }));
  return [...messages, ...wire];
}
export const CONNECT: FlowOpen = { app: 'flash-wire', title: 'EXTERNAL APPS', label: 'Connect an app', data: { tab: 'inbox' } };

// --- Memory ---------------------------------------------------------------------------------------------------------------
type HandoffItem = ResolvedUniversalHandoffItem;
/** Checks records with their owner. A record that is refused does not stop the others: the list is halved until it is found. */
async function checkRecords(ids: string[], destination: UniversalHandoffDestination, signal: AbortSignal): Promise<HandoffItem[]> {
  if (!ids.length) return [];
  if (ids.length > 60) return [...await checkRecords(ids.slice(0, 60), destination, signal), ...await checkRecords(ids.slice(60), destination, signal)];
  try {
    const value = await read<ResolvedUniversalHandoff>('/api/world-memory/handoff', signal, { version: 1, origin: 'tools', destination, intent: destination === 'files' ? 'open' : 'send', records: ids.map(objectId => ({ objectId })) }, 20_000);
    return value.items;
  } catch (error) {
    // Only an answer that refuses says something about the records. A Memory that does not answer says nothing.
    const { status = 0 } = error as { status?: number };
    if (signal.aborted || ![403, 404, 409, 410].includes(status)) throw error;
    if (ids.length === 1) return [];
    const half = Math.ceil(ids.length / 2);
    return [...await checkRecords(ids.slice(0, half), destination, signal), ...await checkRecords(ids.slice(half), destination, signal)];
  }
}
const recordItem = (item: HandoffItem): FlowItem => ({
  id: `record:${item.objectId}`, kind: item.publication ? 'article' : 'record', title: clip(item.displayTitle || item.title, 400), text: cutText(item.evidenceText || item.description || '', FLOW_LIMITS.itemText) || undefined,
  source: words(item.publication?.publisher) || 'Memory', at: iso(item.publication?.publishedAt), ...(item.publication?.url ? { url: item.publication.url } : {}), ...(item.location?.basis === 'recorded' ? { place: { lat: item.location.lat, lon: item.location.lng, label: clip(item.title, 120) } } : {}), ...(item.marketSymbol ? { symbol: item.marketSymbol } : {}),
  ...(item.marketEdition?{marketReceipt:item.marketEdition}:{}),
  sourcePins:[{objectId:item.objectId,revision:item.revision,sources:item.sourceIds.map(({sourceId,version})=>({sourceId,version}))}],
  memory: { objectId: item.objectId }, ...(item.sensitivity === 'sensitive' || item.sensitivity === 'restricted' ? { private: true as const } : {}), open: FILES(item.objectId),
});
async function record(objectId: string, signal: AbortSignal) { const [item] = await checkRecords([objectId], 'files', signal); return item ? recordItem(item) : null; }
const SCOPES: Record<string, { kinds?: string[]; subtypes?: string[] }> = { all: {}, article: { subtypes: ['news_article'] }, person: { kinds: ['entity'] }, organization: { kinds: ['entity'] }, location: { kinds: ['location', 'entity'] }, event: { kinds: ['event'] }, note: { subtypes: ['note', 'memo'] } };
async function records({ words: asked, kind, limit }: { words: string; kind: string; limit: number }, signal: AbortSignal): Promise<FlowItem[]> {
  const [{ searchMemory }, { memoryRecordType }] = await Promise.all([import('../../unified-memory/ui/search/useUnifiedMemorySearch'), import('../../../shared/memoryRecordPresentation')]);
  const { coverageOf } = await import('../../../shared/questionCoverage'), scope = SCOPES[kind] || {}, typed = kind === 'person' || kind === 'organization' || kind === 'location';
  const found = await searchMemory(asked, { id: kind, label: kind, ...scope } as Parameters<typeof searchMemory>[1], Math.min(100, typed ? limit * 3 : limit * 2), AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
  const want = kind === 'location' ? 'place' : kind;
  return found.hits.flatMap((hit): FlowItem[] => {
    const { object } = hit, meta = (object.metadata || {}) as Record<string, any>, type = memoryRecordType(object as never);
    if (typed && type !== want) return [];
    // A record that only sounds near is not "about" the words: some of them must be in it, unless the meaning search is sure.
    if (!hit.lanes.includes('keyword') && coverageOf(`${object.displayLabel} ${object.description || ''}`, asked).share < 0.34) return [];
    const url = String(meta.url || meta.sourceUrl || meta.publisherCanonicalUrl || ''), at = iso(meta.publishedAt || meta.pubDate || meta.eventTime || meta.date), publisher = words(meta.publisherDisplayName || meta.publisher || meta.source);
    return [{
      id: `record:${object.id}`, kind: object.subtype === 'news_article' ? 'article' : type === 'place' ? 'place' : type === 'person' || type === 'organization' ? 'entity' : 'record', title: clip(object.displayLabel, 400), ...(object.description ? { text: cutText(object.description, FLOW_LIMITS.itemText) } : {}), source: typeof meta.publisher === 'object' || !publisher ? 'Memory' : publisher, ...(at ? { at } : {}), ...(/^https?:/.test(url) ? { url } : {}), ...picture(meta.image || meta.imageUrl),
      ...(type === 'person' || type === 'organization' ? { figures: [{ label: 'Kind', value: type === 'person' ? 'Person' : 'Organization' }] } : {}), memory: { objectId: object.id }, ...(object.sensitivity === 'sensitive' || object.sensitivity === 'restricted' ? { private: true as const } : {}), open: FILES(object.id),
    }];
  }).slice(0, limit);
}
/** Stories carry an article and a revision; the names that Memory links to them, and their record, come from the feed. */
// The handoff accepts at most one version of each article in a single request.
// Keep concurrent versions distinct, and never demote refused evidence to free text.
const citesArticle = (item: FlowItem) => item.memory?.articleId !== undefined || item.memory?.revisionId !== undefined;
const refKey = (ref?: { articleId?: string; revisionId?: string }) => JSON.stringify([ref?.articleId, ref?.revisionId]);
async function resolveStories(items: FlowItem[], signal: AbortSignal) {
  const { resolveNewsReferences } = await import('../../../shared/newsHandoff');
  type Batch = Map<string, { articleId: string; revisionId: string }>;
  const batches: Batch[] = [], seen = new Set<string>();
  for (const { memory } of items) {
    if (!memory?.articleId || !memory.revisionId || seen.has(refKey(memory))) continue;
    seen.add(refKey(memory));
    let batch = batches.find(part => part.size < 60 && !part.has(memory.articleId!));
    if (!batch) { batch = new Map(); batches.push(batch); }
    batch.set(memory.articleId, { articleId: memory.articleId, revisionId: memory.revisionId });
  }
  const found = new Map<string, Awaited<ReturnType<typeof resolveNewsReferences>>[number]>();
  const resolve = async (list: { articleId: string; revisionId: string }[]): Promise<void> => {
    signal.throwIfAborted();
    try {
      for (const story of await resolveNewsReferences(list, 'global-feed', signal, undefined, true)) {
        if (story.objectId && story.parentPin?.objectId === story.objectId) found.set(refKey(story.reference), story);
      }
    } catch (error) {
      const { status = 0 } = error as { status?: number };
      if (signal.aborted || ![403, 404, 409, 410].includes(status)) throw error;
      if (list.length === 1) return;
      const half = Math.ceil(list.length / 2);
      await resolve(list.slice(0, half));
      await resolve(list.slice(half));
    }
  };
  for (const batch of batches) await resolve([...batch.values()]);
  return found;
}
function authorizedStory(item: FlowItem, stories: Awaited<ReturnType<typeof resolveStories>>) {
  if (!citesArticle(item)) return true;
  const resolved = stories.get(refKey(item.memory));
  return Boolean(resolved && (!item.memory?.objectId || item.memory.objectId === resolved.objectId));
}
const NAME_KIND = { person: 'Person', organization: 'Organization' } as const;
async function names(items: FlowItem[], signal: AbortSignal) {
  const stories = await resolveStories(items, signal);
  const allowed = items.filter(item => authorizedStory(item, stories));
  const collected = await collectNames(allowed, new Map(allowed.flatMap(item => { const named = stories.get(refKey(item.memory))?.named; return named?.length ? [[item.id, named] as const] : []; })));
  return { ...collected, items: await places(collected.items, signal) };
}
/** One line for each name in the results, most named first. `linked` holds the names that Memory gives for a result. */
export async function collectNames(items: FlowItem[], linked: ReadonlyMap<string, readonly { objectId: string; label: string; type: string }[]>) {
  const found = new Map<string, { item: FlowItem; from: Set<string> }>();
  const add = (key: string, from: string, item: () => FlowItem) => { const known = found.get(key); if (known) known.from.add(from); else found.set(key, { item: item(), from: new Set([from]) }); };
  const loose: FlowItem[] = [];
  for (const item of items) {
    if (item.kind === 'entity' || item.kind === 'place') { add(item.memory?.objectId || item.title.toLowerCase(), item.id, () => item); continue; }
    const own = linked.get(item.id);
    for (const named of own || []) {
      if (named.type !== 'person' && named.type !== 'organization' && named.type !== 'place') continue;
      const type = named.type;
      add(named.objectId, item.id, () => ({ id: `record:${named.objectId}`, kind: type === 'place' ? 'place' : 'entity', title: clip(named.label, 200), source: 'Memory', ...(type === 'place' ? {} : { figures: [{ label: 'Kind', value: NAME_KIND[type] }] }), memory: { objectId: named.objectId }, open: FILES(named.objectId) }));
    }
    if (item.place && !item.private && !item.memory&&!item.marketInput&&!item.marketReceipt&&!item.sourcePins?.length&&item.kind!=='trade'&&item.kind!=='quote') add(`place:${item.place.label.toLowerCase()}`, item.id, () => ({ id: `place:${item.place!.label.toLowerCase()}`, kind: 'place', title: item.place!.label, source: item.source, place: item.place }));
    if (!own?.length && !item.private && !item.memory && !item.marketInput && !item.marketReceipt && !item.sourcePins?.length && item.kind!=='trade' && item.kind!=='quote') loose.push(item);
  }
  // Text that Memory has no names for yet: the app's own rules find the capitalised names, without a guess of what they are.
  if (loose.length) {
    const { buildProvisionalNewsKnowledge } = await import('../../global-feed/runtime/sources-review/provisionalNewsKnowledge');
    for (const item of loose.slice(0, 30)) {
      const packet = buildProvisionalNewsKnowledge({ id: item.id, title: item.title, link: item.url || '', pubDate: item.at || '', source: item.source || '', contentSnippet: item.text || '', image: '' });
      for (const entity of packet?.entities || []) {
        const name = words((entity as { name?: string; surface?: string }).name || (entity as { surface?: string }).surface), type = String((entity as { type?: string }).type || '');
        if (name.length < 3 || name.toLowerCase() === (item.source || '').toLowerCase() || !['organization', 'person', 'other', 'location'].includes(type)) continue;
        add(`name:${name.toLowerCase()}`, item.id, () => ({ id: `name:${name.toLowerCase()}`.slice(0, 240), kind: 'entity', title: clip(name, 200), source: item.source, ...(type === 'organization' || type === 'person' ? { figures: [{ label: 'Kind', value: NAME_KIND[type] }] } : {}) }));
      }
    }
  }
  // The same place under two names (its record and the story's place) stays one line.
  const byTitle = new Map<string, { item: FlowItem; from: Set<string> }>();
  for (const entry of found.values()) {
    const key = entry.item.title.toLowerCase(), known = byTitle.get(key);
    if (!known) { byTitle.set(key, entry); continue; }
    for (const id of entry.from) known.from.add(id);
    known.item = { ...entry.item, ...known.item, ...(known.item.place || entry.item.place ? { place: known.item.place || entry.item.place } : {}), ...(known.item.memory || entry.item.memory ? { memory: known.item.memory || entry.item.memory, open: known.item.memory ? known.item.open : entry.item.open } : {}) };
  }
  const all = [...byTitle.values()].sort((a, b) => b.from.size - a.from.size).map(({ item, from }) => ({ ...item, text: `Named in ${from.size} of ${items.length} results.` }));
  return { items: all, untyped: all.filter(item => item.kind === 'entity' && !item.figures?.length).length };
}
async function places(items: FlowItem[], signal: AbortSignal): Promise<FlowItem[]> {
  const stories = await resolveStories(items, signal);
  items = items.filter(item => authorizedStory(item, stories));
  const open = items.filter(item => !item.place);
  if (!open.length) return items;
  const found = new Map<string, NonNullable<FlowItem['place']>>();
  const { articlePlaceResolution, isCurrentArticlePlace } = await import('../../world-map/runtime/geographic-data/articlePlace');
  for (const item of open) {
    const place = item.memory?.articleId ? stories.get(refKey(item.memory))?.article.articlePlace : undefined, known = isCurrentArticlePlace(place) ? articlePlaceResolution(place) : null;
    if (known) found.set(item.id, { lat: known.lat, lon: known.lng, label: known.label });
  }
  const records = open.filter(item => item.memory?.objectId && !found.has(item.id));
  if (records.length) {
    const { readRecordPlaces } = await import('../../neural-map/ui/sendMapLayer'), ids = records.map(item => item.memory!.objectId!);
    const [mentioned, checked] = await Promise.all([readRecordPlaces(ids, signal), checkRecords([...new Set(ids)], 'files', signal)]);
    const recorded = new Map(checked.flatMap(item => item.location?.basis === 'recorded' ? [[item.objectId, item.location] as const] : []));
    for (const item of records) {
      const id = item.memory!.objectId!, own = recorded.get(id), place = mentioned.get(id);
      if (own) found.set(item.id, { lat: own.lat, lon: own.lng, label: item.title }); else if (place) found.set(item.id, { lat: place.lat, lon: place.lng, label: place.label });
    }
  }
  // Stories that Memory does not hold yet (a try): the server names the place that the text gives, or none.
  const loose = open.filter(item => item.kind === 'article' && !item.private && !found.has(item.id) && !item.memory);
  if (loose.length) {
    const [{ fetchArticlePlaces }, { newsArticlePlaceItem }] = await Promise.all([import('../../world-map/ui/articlePlaces'), import('../../world-map/runtime/geographic-data/newsGeoExtraction')]);
    const asked = loose.map(item => ({ item, request: newsArticlePlaceItem(articleOf(item)) }));
    const answers = await fetchArticlePlaces(asked.map(entry => entry.request), signal).catch(error => { if (signal.aborted) throw error; return new Map<string, never>(); });
    for (const { item, request } of asked) { const answer = answers.get(request.key), known = isCurrentArticlePlace(answer) ? articlePlaceResolution(answer) : null; if (known) found.set(item.id, { lat: known.lat, lon: known.lng, label: known.label }); }
  }
  return items.map(item => item.place || !found.has(item.id) ? item : { ...item, place: found.get(item.id)! });
}

// --- Models ---------------------------------------------------------------------------------------------------------------
export const SIGN_IN: FlowOpen = { app: 'flash-wire', title: 'EXTERNAL APPS', label: 'Sign in to a model', data: { tab: 'codex' } };
export async function model(choice: FlowModelChoice | null, signal: AbortSignal): Promise<Resolved> {
  const [{ isResearchEngineValidated }, { engines }] = await Promise.all([import('../../../shared/researchDiscovery'), read<{ engines: import('../../../shared/externalResearch').ResearchEngineStatus[] }>('/api/connectors/research/engines', signal)]);
  const ready = engines.filter(engine => isResearchEngineValidated(engine) && engine.models.length);
  if (!ready.length) throw new StepProblem('No AI model is signed in. Sign in to one, or take out this step.', SIGN_IN);
  const engine = choice ? ready.find(item => item.id === choice.engine) : ready[0], found = choice ? engine?.models.find(item => item.id === choice.model) : engine?.models[0];
  if (!engine || !found) throw new StepProblem(`${choice?.name || choice?.model || 'The chosen model'} is not ready. Sign in to it, or choose another model for this workflow.`, SIGN_IN);
  const effort = choice?.effort && found.efforts.includes(choice.effort) ? choice.effort : found.defaultEffort || found.efforts[0], name = found.name || found.id;
  return { choice: { engine: engine.id, model: found.id, ...(effort ? { effort } : {}), name }, name };
}
const sourcePins = (selection: CanonicalSelection) => selection.map(({ objectId, expectedRevision, expectedSources }) =>
  ({ objectId, revision: expectedRevision!, sources: expectedSources! }));
// A previous answer is still governed by every source the model saw, even
// when a later step uses only the answer or the model omitted a citation.
async function checkDerived(items: FlowItem[], current: Map<string, CanonicalParentPin>) {
  const expected = items.flatMap(item => item.sourcePins || []);
  if (!expected.length) return;
  const { sameCanonicalSourceVersions } = await import('../../../shared/canonicalParentPins');
  for (const pin of expected) {
    const found = current.get(pin.objectId);
    if (!found || pin.revision !== found.revision || !sameCanonicalSourceVersions(pin.sources, found.sources)) {
      throw new StepProblem('An earlier answer used a source that changed or became unavailable. Run the workflow again.');
    }
  }
}
/** What a model on the internet may get: checked records by their identity, and the plain text of public results. */
async function forModel(items: FlowItem[], destination: 'intel-search' | 'report-studio', signal: AbortSignal) {
  items=await bindMarkets(items,signal,false);
  const stories = await resolveStories(items, signal);
  const idOf = (item: FlowItem) => item.memory?.objectId || stories.get(refKey(item.memory))?.objectId;
  const eligible = items.filter(item => !item.private && authorizedStory(item, stories));
  const ids = [...new Set([...eligible.map(idOf).filter((id): id is string => Boolean(id)),
    ...eligible.flatMap(item => (item.sourcePins || []).map(pin => pin.objectId))])];
  const checked = new Map((await checkRecords(ids, destination, signal)).map(item => [item.objectId, item]));
  requireMarketEditions(eligible,checked);
  const selection: CanonicalSelection = [...checked.values()].map(item => ({ objectId: item.objectId, expectedRevision: item.revision, expectedSources: item.sourceIds.map(source => ({ sourceId: source.sourceId, version: source.version })) }));
  if (selection.length > 60) throw new StepProblem('Narrow the workflow to 60 Memory records including earlier sources.');
  const pins = sourcePins(selection);
  await checkDerived(eligible, new Map(pins.filter(pin => !checked.get(pin.objectId)?.promptReferenceOnly).map(pin => [pin.objectId, pin])));
  const loose: FlowItem[] = [], readable: FlowItem[] = [];
  let left = items.length - eligible.length;
  for (const item of eligible) {
    const id = idOf(item), known = id ? checked.get(id) : undefined;
    if (!id && !item.memory) { loose.push(item); readable.push(item); }
    else if (!known) left += 1;
    else if (!known.promptReferenceOnly) readable.push({ ...item, memory: { ...item.memory, objectId: id }, text: item.text || known.evidenceText });
  }
  return { selection, sourcePins: pins, loose, readable, left, hidden: items.length - readable.length - left };
}
const lineOf = (item: FlowItem) => [item.title, [item.source, item.at?.slice(0, 16).replace('T', ' ')].filter(Boolean).join(', '), (item.figures || []).map(figure => `${figure.label} ${figure.value}`).join(', '), item.url, item.text ? cutText(item.text, 500) : ''].filter(Boolean).join(' | ');
function packed(items: FlowItem[], limit: number) {
  const lines: string[] = [];
  let used = 0;
  for (const item of items) { const line = lineOf(item); if (used + line.length + 1 > limit) break; lines.push(line); used += line.length + 1; }
  return lines.join('\n');
}
const citationItem = (citation: ResearchCitation): FlowItem => ({
  id: citation.provider === 'memory' ? `record:${citation.remoteId}` : `story:${pageKey(citation.url || citation.remoteId)}`.slice(0, 240), kind: citation.provider === 'memory' && !citation.url ? 'record' : 'article', title: clip(citation.title, 400), source: words(citation.author) || undefined, at: iso(citation.date), ...(citation.url ? { url: citation.url } : {}), ...picture(citation.image),
  ...(citation.provider === 'memory' ? { memory: { objectId: citation.remoteId }, open: FILES(citation.remoteId) } : citation.url ? { open: { app: 'reader', title: 'Article Reader', label: 'Read the source', data: { title: citation.title, link: citation.url, url: citation.url, source: citation.author || '' } } } : {}),
});
const reportCitation = ({ id, provider, remoteId, title, url, image, author, date }: ResearchCitation): ReportCitation => ({ id, provider: provider as ReportCitation['provider'], remoteId, title, ...(url ? { url } : {}), ...(image ? { image } : {}), ...(author ? { author } : {}), ...(date ? { date } : {}) });

async function research(ask: { question: string; items: FlowItem[]; model: Resolved; report?: string }, progress: (sentence: string) => void, signal: AbortSignal) {
  const { researchClient } = await import('../../ask-ai/ui/research/researchClient'), { choice } = ask.model;
  const { selection, sourcePins, loose, left } = await forModel(ask.items, ask.report ? 'report-studio' : 'intel-search', signal);
  const answers = loose.filter(item => item.kind === 'text' || item.kind === 'report');
  const context = packed(loose.filter(item => !answers.includes(item)), 3_000), citations = new Map<string, ResearchCitation>();
  if (ask.items.length && !selection.length && !loose.length) throw new StepProblem('No current workflow evidence may be used. Refresh the sources.');
  let answer = '', state = '', problem = '';
  await researchClient.runFeed!({
    requestKey: crypto.randomUUID(), engine: choice.engine, model: choice.model, ...(choice.effort ? { effort: choice.effort } : {}), surface: 'intel', ...(ask.report && choice.engine === 'codex' ? { purpose: 'report' as const } : {}),
    question: clip(ask.question, 4_000), selectedIds: [], ...(selection.length ? { memorySelection: selection.slice(0, 60) } : {}), ...(context ? { attachedContext: { label: 'Results of the workflow', text: context } } : {}),
    ...(answers.length ? { history: answers.slice(0, 3).map(item => ({ role: 'assistant' as const, text: cutText(withoutNumbers(item.text || item.title), 4_000) })) } : {}),
  }, signal, event => {
    if (event.type === 'citation') { citations.set(event.citation.id, event.citation); progress(`Read ${citations.size} ${citations.size === 1 ? 'source' : 'sources'}.`); }
    else if (event.type === 'completed') { answer = event.answer; state = event.state; problem = event.error || ''; }
  });
  signal.throwIfAborted();
  if (state !== 'completed' || !answer.trim()) throw new StepProblem(problem && problem.length < 300 ? problem : `${ask.model.name} did not finish the answer. Try again, or choose another model.`);
  const list = [...citations.values()];
  return { text: answer, sourcePins, items: list.map(citationItem), citations: list.map(reportCitation), left };
}
async function ask({ task, items, model: chosen }: { task: string; items: FlowItem[]; model: Resolved }, signal: AbortSignal) {
  const { readable, left, hidden, selection, sourcePins } = await forModel(items, 'intel-search', signal);
  if (!readable.length) throw new StepProblem('No model may read these records, because of how they are kept. Use a step that needs no model.');
  const { answer, used } = await read<{ answer: string; used: number }>('/api/tools/flows/answer', signal, { task, engine: chosen.choice.engine, model: chosen.choice.model, effort: chosen.choice.effort || '', ...(selection.length ? { memorySelection: selection } : {}), items: readable.map(({ title, text: said, source, at, url, figures, symbol }) => ({ title, ...(said ? { text: withoutNumbers(said) } : {}), ...(source ? { source } : {}), ...(at ? { at } : {}), ...(url ? { url } : {}), ...(symbol ? { symbol } : {}), ...(figures ? { figures } : {}) })) }, 5 * 60_000);
  // [3] in the answer is the third result.
  const text = answer.replace(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\](?!\()/g, (_all, numbers: string) => `[${numbers.split(',').map(number => `C${number.trim()}`).join(', ')}]`);
  return { text, sourcePins, items: readable.slice(0, used), left: left + hidden, citations: readable.slice(0, used).map((item, index): ReportCitation => ({ id: `C${index + 1}`, provider: item.memory?.objectId ? 'memory' : 'news', remoteId: clip(item.memory?.objectId || item.memory?.articleId || item.id, 256), title: clip(item.title, 1_000), ...(item.url ? { url: item.url } : {}) })) };
}

// --- Saving ---------------------------------------------------------------------------------------------------------------
/** A UUID that is the same for the same step of the same run, so "Try again" replaces its report. */
export async function stableUuid(seed: string): Promise<string> {
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
// Source-level queue state can describe another save. Verify the exact
// payload and recheck its live locator before publishing an Open action.
async function verifiedOutput(sourceId:string,signal:AbortSignal,match:(body:any)=>boolean){
  const {findRetainedAppRecord,receiveAppRecord}=await import('../../../platform/memory/adapter/appDataReceiver');
  const timeout=AbortSignal.any([signal,AbortSignal.timeout(12_000)]);
  const current=await findRetainedAppRecord(sourceId,timeout);
  if(!current||current.sourceId!==sourceId)return null;
  const receipt=await receiveAppRecord(current,value=>match(value)?true:null,timeout);
  if(receipt.status!=='received')return null;
  const latest=await findRetainedAppRecord(sourceId,timeout);
  timeout.throwIfAborted();
  return latest?.recordId===current.recordId&&latest.sourceId===sourceId&&latest.namespace===current.namespace?latest:null;
}
/** The library that Report Studio's list shows has the report when this returns, and so has Unified Memory: another window,
 * and the app after a new start, find it. A Memory that is switched off or full does not lose the report. */
async function saveReport(input: { inputs?: FlowItem[]; sourcePins?: FlowItem['sourcePins']; id: string; title: string; markdown: string; question: string; citations: ReportCitation[] }, signal: AbortSignal): Promise<Saved> {
  const [{ createReadyReport }, { useReportStudioStore }, { reportMemoryItemId }, { appDataSourceId }] = await Promise.all([import('../../report-studio/runtime/reportCreate'), import('../../report-studio/runtime/reportStore'), import('../../report-studio/runtime/reportMemory'), import('../../../platform/memory/adapter/appDataAdapter')]);
  const checked = await withRecords(input.inputs || [], signal,'report-studio'), flowParents = input.sourcePins?.length ? input.sourcePins : [...checked.pins.values()];
  if (checked.items.length !== (input.inputs?.length || 0) || checked.items.some(item => item.private)) {
    throw new StepProblem('The report sources changed or access ended. Review them before saving.');
  }
  if (input.sourcePins?.length) {
    const records = await checkRecords(input.sourcePins.map(pin => pin.objectId), 'report-studio', signal);
    if(records.some(item=>!item.workflowTargets?.includes('report-studio')))throw new StepProblem('The source permissions do not allow a saved report.');
    await checkDerived([{ id: input.id, kind: 'report', title: input.title, sourcePins: input.sourcePins }],
      new Map(records.map(({ objectId, revision, sourceIds }) => [objectId, { objectId, revision, sources: sourceIds }])));
  }
  const report = createReadyReport({ id: await stableUuid(input.id), ...(flowParents.length ? { flowParents } : {}), title: input.title, markdown: input.markdown, question: input.question, citations: input.citations }), sourceId = appDataSourceId('files', reportMemoryItemId(report.id));
  // Saving sends the report to Memory by itself; this call takes the place of that one and says when it is on its way.
  const delivery=await useReportStudioStore.getState().retryMemory(report);
  signal.throwIfAborted();
  const notice=delivery.state==='committed'?undefined:'Report saved on this device. Unified Memory has not confirmed this edition; review or retry delivery in Report Studio.';
  const open: FlowOpen = { app: 'report-studio', title: 'Report Studio', label: 'Open the report', data: { reportId: report.id } };
  return { open, sourcePins: flowParents, made: [{ kind: 'report', id: report.id, title: report.title, sourceId, open }], ...(notice?{notice}:{}) };
}
const PRIVATE_POLICY = { sensitivity: 'sensitive' as const, policy: { retention: '30_days' as const, modelProcessing: 'prohibited' as const, exportPolicy: 'prohibited' as const } };
/** Saves one typed record through the shared adapter and says whether Memory has committed it. */
async function saveRecord(feature: string, input: { id: string; type: string; title: string; summary: string; data: Record<string, unknown>; labels: string[]; parents: string[]; record?: 'automation_artifact' | 'geo_layer_snapshot'; hidden?: boolean; scope?: string; pins?: CanonicalParentPin[]; originals?: RetainedPublisherPin[]; tag?: string }, signal: AbortSignal) {
  const { planAppMemoryWrite, writeAppMemory, flushAppMemory, appDataSourceId } = await import('../../../platform/memory/adapter/appDataAdapter');
  const plan = planAppMemoryWrite(feature, { id: input.id, type: input.type, timestamp: Date.now(), ...(input.scope ? { scope: input.scope } : {}), content: { title: input.title, summary: input.summary, ...input.data } }, { memory: { record: input.record || 'automation_artifact', labels: input.labels, titleFields: ['content.title'], ...(input.pins?.length ? { parentRecordPins: input.pins } : input.parents.length ? { parentRecordIds: [...new Set(input.parents)].slice(0, PARENTS) } : {}), ...(input.hidden ? PRIVATE_POLICY : {}) } });
  // The person can switch this part of Memory off in Settings: the run says so and keeps its own results.
  if (plan.mode !== 'retained') throw new StepProblem(/off/i.test(plan.reason) ? 'Saving to Memory is off for workflows. Switch it on in Settings, under Memory.' : 'Memory did not take these results.', { app: 'settings', title: 'Settings', label: 'Open the Memory settings', data: { initialTab: 'memory' } });
  if (input.originals?.length) plan.packet.metadata = { ...plan.packet.metadata, automationPublisherOriginals: input.originals };
  if (input.tag) plan.packet.tags = [...plan.packet.tags || [], input.tag];
  const accepted=await writeAppMemory(plan);
  const sourceId=appDataSourceId(feature,input.id);
  if(!accepted||!('sourceId' in accepted)||accepted.sourceId!==sourceId||
    !['stored-pending','session-pending'].includes(accepted.status))
    throw new StepProblem('This save was replaced before delivery. Review the current results in Memory.');
  const {waitForMemoryDelivery}=await import('../../unified-memory/runtime/memoryDeliveryState');
  const settled=waitForMemoryDelivery(sourceId,AbortSignal.any([signal,AbortSignal.timeout(20_000)])).catch(()=>null);
  await flushAppMemory(sourceId);
  const state=await settled;
  signal.throwIfAborted();
  if(state?.phase!=='committed')throw new StepProblem(state?.reason&&state.reason.length<240?state.reason:'Memory has not confirmed this save. Review the latest results before trying again.');
  const expected=JSON.parse(plan.packet.text!);
  const kept=await verifiedOutput(sourceId,signal,body=>{
    // An identical body can reuse the first kept save time. Nothing else may differ.
    return body&&JSON.stringify({...body,timestamp:expected.timestamp})===plan.packet.text;
  });
  if(!kept)throw new StepProblem('Memory did not confirm this exact workflow result. Review the saved edition in Unified Files.');
  window.dispatchEvent(new CustomEvent('world-memory:invalidated'));
  const open = FILES(kept.recordId);
  const made: FlowMade[] = [{ kind: 'record', id: kept.recordId, title: input.title, sourceId, open }];
  return { open, made, waiting: false };
}
const PARENTS = 200;
const parentsOf = (items: FlowItem[]) => [...new Set(items.flatMap(item => [
  ...(item.memory?.objectId ? [item.memory.objectId] : []), ...(item.sourcePins || []).map(pin => pin.objectId),
]))];
/** What a saved set keeps of each result: enough to recognise it and to go back to its source. */
const keptItem = ({ kind, title, text, source, at, url, symbol, figures, place, memory }: FlowItem) => ({ kind, title, ...(text ? { text: cutText(text, 1_500) } : {}), ...(source ? { source } : {}), ...(at ? { at } : {}), ...(url ? { url } : {}), ...(symbol ? { symbol } : {}), ...(figures ? { figures } : {}), ...(place ? { place } : {}), ...(memory ? { memory } : {}) });
/**
 * What is saved names the Memory records that it came from: a story by its article, a price by the answer of Stock Desk. A
 * result whose record was deleted after it was found is left out, so a deleted text does not come back as a copy. A result
 * without any source reference can stand alone. A failed reference must never become an unlinked copy.
 */
async function withRecords(items: FlowItem[], signal: AbortSignal, target?:'timeline'|'report-studio'|'world-map'|'files') {
  items=await bindMarkets(items,signal,true);
  const own = parentsOf(items), pins = new Map<string, CanonicalParentPin>();
  const [checked, stories] = await Promise.all([checkRecords(own, 'files', signal), resolveStories(items, signal)]);
  requireMarketEditions(items,new Map(checked.map(item=>[item.objectId,item])));
  if(target&&checked.some(item=>!item.workflowTargets?.includes(target)))
    throw new StepProblem('This destination is outside the source permissions. Keep the linked result in Memory or choose another source.');
  for (const { objectId, revision, sourceIds } of checked) pins.set(objectId, { objectId, revision, sources: sourceIds.map(({ sourceId, version }) => ({ sourceId, version })) });
  await checkDerived(items, pins);
  const refused = new Set(own.filter(id => !pins.has(id)));
  for (const story of stories.values()) if (story.objectId && story.parentPin && !refused.has(story.objectId)) pins.set(story.objectId, story.parentPin);
  const kept = items.filter(item => !item.memory || (authorizedStory(item, stories)
    && pins.has(item.memory.objectId || stories.get(refKey(item.memory))?.objectId || ''))).map(item => {
    const objectId = item.memory?.objectId || (item.memory?.articleId ? stories.get(refKey(item.memory))?.objectId : undefined);
    return objectId ? { ...item, memory: { ...item.memory, objectId } } : item;
  });
  if (items.length && !kept.length) throw new StepProblem('These results are no longer in Memory, so nothing was saved. Run the workflow again for new ones.');
  return { items: kept, pins };
}

/** Only deliberate saves retain new data. A model cannot implicitly publish a
 * read, and an evicted checkpoint cannot silently acquire today's observation. */
async function bindMarkets(items:FlowItem[],signal:AbortSignal,saving:boolean){
  const bound:FlowItem[]=[];
  for(const item of items){
    if(!item.marketInput&&!item.marketReceipt&&item.kind!=='quote'&&item.kind!=='trade'){bound.push(item);continue;}
    const answer=item.marketInput?marketReads.get(item.marketInput):undefined;
    let receipt=item.marketReceipt||answer?.receipt;
    if(!receipt&&answer&&saving&&!item.private){
      const {retainMarketReadNow}=await import('../../stock-desk/ui/lib/retainMarketReads');
      try{receipt=answer.receipt=edition(await retainMarketReadNow(answer.endpoint,answer.data,signal));}
      catch{signal.throwIfAborted();throw unavailableMarket();}
    }
    if(!receipt||item.memory?.objectId&&item.memory.objectId!==receipt.snapshotId)throw unavailableMarket();
    bound.push({...item,marketReceipt:receipt,memory:{...item.memory,objectId:receipt.snapshotId}});
  }
  return bound;
}

function requireMarketEditions(items:FlowItem[],checked:Map<string,HandoffItem>){
  for(const item of items){
    const wanted=item.marketReceipt;
    if(!wanted)continue;
    const current=checked.get(wanted.snapshotId),receipt=current?.marketEdition;
    if(!current||!receipt||current.revision!==wanted.snapshotRevision||
       receipt.snapshotId!==wanted.snapshotId||receipt.snapshotRevision!==wanted.snapshotRevision||
       receipt.sourceId!==wanted.sourceId||receipt.sourceVersion!==wanted.sourceVersion||
       receipt.sourceGeneration!==wanted.sourceGeneration||receipt.policyRevision!==wanted.policyRevision||
       !current.sourceIds.some(source=>source.sourceId===wanted.sourceId&&source.version===wanted.sourceVersion))
      throw unavailableMarket();
  }
}
/** The complete page texts behind these results, for the ones whose record still holds that text. */
const originalsOf = (items: FlowItem[], pins: ReadonlyMap<string, CanonicalParentPin>) => items.flatMap(({ memory }) => memory?.objectId && memory.original && pins.get(memory.objectId)?.sources.some(source => source.sourceId === memory.original!.sourceId) ? [{ objectId: memory.objectId, ...memory.original }] : []).slice(0, 60);
async function saveRecords(input: { id: string; title: string; summary: string; markdown: string; items: FlowItem[] }, signal: AbortSignal) {
  const { textFile } = await import('./flowText');
  const work = async () => {
    const { items, pins } = await withRecords(input.items, signal), open = items.filter(item => !item.private), hidden = items.filter(item => item.private);
    // The exact versions are named, so that Analytics opens these results with what they were made from.
    const save = (id: string, title: string, list: FlowItem[], secret: boolean) => {
      const parents = parentsOf(list);
      if (parents.length > PARENTS || parents.some(id => !pins.has(id))) throw new StepProblem('Review the sources before saving these results.');
      const summary = list === items && items.length === input.items.length ? input.summary : `${list.length} workflow result${list.length === 1 ? '' : 's'}`;
      return saveRecord('automation-artifacts', { id, type: 'workflow_results', title, summary, data: { text: list === items && items.length === input.items.length ? input.markdown : textFile(title, list), results: list.map(keptItem) }, labels: ['Workflow'], parents, pins: parents.map(id => pins.get(id)!), originals: originalsOf(list, pins), hidden: secret }, signal);
    };
    // Private messages stay in a record of their own, with their own rules.
    const first = open.length ? await save(input.id, input.title, hidden.length ? open : items, false) : null, second = hidden.length ? await save(`${input.id}-private`, open.length ? `${input.title} (private)` : input.title, hidden, true) : null;
    return { ...(first || second!), made: [...first?.made || [], ...second?.made || []] };
  };
  // A replacement source must never be paired with earlier result text.
  return work();
}
const TIMELINE_EVENTS = 400;
const flowKey = (flowId: string) => flowId.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 90);
/**
 * The records that grow with a workflow: its timeline, and its layer of the map. Memory names at most 200 source records in
 * one record, and takes a record away together with a source of it (a story that the person deleted). So a growing record
 * goes on in a new one when it is full or gone. Each carries the tag of its workflow; the newest that is there is the present
 * one, and a full one stays as it is.
 */
async function growing(feature: string, id: string, signal: AbortSignal) {
  const [{ appDataSourceId }, { findRetainedAppRecord, listRetainedAppRecords, receiveAppRecord }] = await Promise.all([import('../../../platform/memory/adapter/appDataAdapter'), import('../../../platform/memory/adapter/appDataReceiver')]);
  const tag = `workflow:${id}`, [newest] = await listRetainedAppRecords(feature, { limit: 1, topic: tag, signal }), ref = newest || await findRetainedAppRecord(appDataSourceId(feature, id), signal);
  if (!ref) return { tag, id: `${id}-${Date.now().toString(36)}`, had: null, again: false };
  const read = await receiveAppRecord<Record<string, unknown>>(ref, payload => { const content = (payload as { content?: unknown })?.content; return content && typeof content === 'object' ? content as Record<string, unknown> : null; }, signal);
  if (read.status !== 'received') throw new StepProblem('What this workflow saved before could not be read from Memory, so nothing was added to it. Try again.');
  return { tag, id: ref.sourceId.slice(appDataSourceId(feature, '').length), had: read.value, again: true };
}
const linkedOf = (had: Record<string, unknown> | null) => Array.isArray(had?.linked) ? had.linked.filter((id): id is string => typeof id === 'string') : [];
async function saveTimeline(input: { flowId: string; name: string; items: FlowItem[]; order: 'newest' | 'oldest' }, signal: AbortSignal) {
  const id = `flow-${flowKey(input.flowId)}`, [{ items }, before] = await Promise.all([withRecords(input.items, signal,'timeline'), growing('timeline', id, signal)]);
  // One timeline for one workflow: what it had stays, and the new events join it.
  const old = (Array.isArray(before.had?.events) ? before.had.events : []).filter((event): event is FlowItem => Boolean(event && typeof event.id === 'string' && typeof event.title === 'string'));
  const events = new Map(old.map(event => [event.id, event])), came = items.map((item): FlowItem => ({ id: item.id, ...keptItem(item), ...(item.text ? { text: cutText(item.text, 400) } : {}), ...(item.private ? { private: true as const } : {}) }));
  for (const event of came) events.set(event.id, event);
  let linked = [...new Set([...linkedOf(before.had), ...parentsOf([...events.values()])])], place = before.id, since = typeof before.had?.since === 'string' ? before.had.since : '';
  if (before.again && (events.size > TIMELINE_EVENTS || linked.length > PARENTS)) {
    const fresh = came.filter(event => !old.some(({ id: known }) => known === event.id));
    if (fresh.length) { events.clear(); for (const event of fresh) events.set(event.id, event); linked = parentsOf(fresh); place = `${id}-${Date.now().toString(36)}`; since = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); }
    else { events.clear(); for (const event of old) events.set(event.id, event); linked = linkedOf(before.had); }
  }
  const all = inOrder([...events.values()], 'newest'), { datedList, plural } = await import('./flowText'), title = `Timeline: ${clip(input.name, 160)}${since ? `, from ${since}` : ''}`;
  const saved = await saveRecord('timeline', { id: place, type: 'workflow_timeline', scope: `workflow-timeline:${place}`, tag: before.tag, title, summary: `${plural(all.length, 'event')}, made by the workflow “${input.name}”.`, data: { text: datedList(all, input.order), order: input.order, events: all, linked, ...(since ? { since } : {}) }, labels: ['Workflow', 'Timeline'], parents: linked, hidden: all.some(event => event.private) }, signal);
  const open = saved.open && { ...saved.open, label: 'Open the timeline' };
  return { ...saved, ...(open ? { open, made: saved.made.map(made => ({ ...made, open })) } : {}), total: all.length };
}
async function saveFile(input: { id: string; name: string; type: string; text: string; items: FlowItem[] }, signal: AbortSignal): Promise<Saved> {
  const { items, pins } = await withRecords(input.items, signal,'files'), parents = parentsOf(items);
  if (items.length !== input.items.length || items.some(item => item.private) || parents.length > PARENTS || parents.some(id => !pins.has(id))) {
    throw new StepProblem('Some file sources are private, changed or unavailable. Review them before saving.');
  }
  signal.throwIfAborted();
  const settled = await new Promise<Error | null>((resolve, reject) => {
    const abort = () => finish(new Error('Workflow stopped.'));
    const timer = setTimeout(() => finish(new Error('File delivery was not confirmed.')), 15_000);
    function finish(error: Error | null) {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      resolve(error);
    }
    signal.addEventListener('abort', abort, {once:true});
    try {
      const receipt = useAppStore.getState().addAppData('files', { id: input.id, type: 'file', scope: `workflow-file:${input.id}`, content: { name: input.name, type: input.type, kind: input.type, data: input.text, sourceApp: 'Workflows' } }, { memory: { record: 'saved_file', labels: ['Workflow'], ...(parents.length ? { parentRecordIds: parents, parentRecordPins: parents.map(id => pins.get(id)!) } : {}) }, onDelivered: finish });
      if (receipt.status === 'rejected') {
        finish(new StepProblem('Unified Files has no room for this file. Remove some files and try again.', { app: 'files', title: 'Unified Files', label: 'Open Unified Files' }));
      }
    } catch (error) {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      reject(error);
    }
  });
  if (settled instanceof StepProblem) throw settled;
  signal.throwIfAborted();
  const {appDataSourceId}=await import('../../../platform/memory/adapter/appDataAdapter');
  const sourceId=appDataSourceId('files',input.id);
  const kept=!settled&&await verifiedOutput(sourceId,signal,body=>body?.feature==='files'&&body.id===input.id&&
    body.scope==='workflow-file:'+input.id&&body.type==='file'&&body.content?.sourceApp==='Workflows'&&
    body.content.name===input.name&&body.content.type===input.type&&body.content.data===input.text);
  if(!kept)throw new StepProblem('Check the device copy in Unified Files. Memory has not confirmed this exact file.');
  const open = FILES(kept.recordId, 'Open the file');
  return { open, sourcePins: parents.map(id => pins.get(id)!), made: [{ kind: 'file', id: input.id, title: input.name, sourceId, open }], waiting: false };
}
async function saveMap(input: { flowId: string; name: string; items: FlowItem[] }, signal: AbortSignal) {
  const { LAYER_COLORS, MEMORY_MAP_LAYER_FEATURE, MEMORY_MAP_LAYER_SCHEMA, memoryMapLayerSchema } = await import('../../../shared/memoryMapLayer'), id = `layer-flow-${flowKey(input.flowId)}`, [{ items }, before] = await Promise.all([withRecords(input.items, signal,'world-map'), growing(MEMORY_MAP_LAYER_FEATURE, id, signal)]);
  // One layer for one workflow: a new run shows its own results in place of the last ones.
  const layer = memoryMapLayerSchema.parse({
    schema: MEMORY_MAP_LAYER_SCHEMA, id, name: clip(input.name, 160), createdAt: new Date().toISOString(), from: { feature: 'workflow', scope: clip(`Workflow · ${input.name}`, 400) }, color: LAYER_COLORS[1], relations: [], records: items.length, unplaced: 0,
    placements: items.map(item => ({ id: (item.memory?.objectId || item.id).slice(0, 256), label: clip(item.title, 400), type: item.kind === 'article' ? 'source' : item.kind, lat: item.place!.lat, lng: item.place!.lon, basis: clip(item.place!.label === item.title ? 'Coordinate in the record' : `Place named in the source: ${item.place!.label}`, 200) })),
  });
  // Memory keeps the sources of every version of a record, so a layer that had many goes on in a new one. The map shows the newest.
  const all = [...new Set([...linkedOf(before.had), ...parentsOf(items)])], full = all.length > PARENTS, linked = full ? parentsOf(items) : all, place = full ? `${id}-${Date.now().toString(36)}` : before.id;
  const saved = await saveRecord(MEMORY_MAP_LAYER_FEATURE, { id: place, type: 'geo_layer_snapshot', scope: `${MEMORY_MAP_LAYER_FEATURE}:${place}`, tag: before.tag, record: 'geo_layer_snapshot', title: `Map layer: ${layer.name}`, summary: `${items.length} places from the workflow “${input.name}”.`, data: { data: layer, linked }, labels: ['World Map', 'Map layer', 'Workflow'], parents: linked, hidden: items.some(item => item.private) }, signal);
  const open: FlowOpen = { app: 'world-map', title: 'World Map', label: 'Open the map', data: { memoryLayer: layer, focus: { lat: items[0].place!.lat, lng: items[0].place!.lon, title: clip(items[0].title, 200) } } };
  // The reference opens the record of the layer; the layer itself is in `open` once.
  return { open, made: saved.made, waiting: saved.waiting };
}

// --- Telling --------------------------------------------------------------------------------------------------------------
const tell: FlowServices['tell'] = async message => {
  const { notify } = await import('../../../platform/notifications/notify');
  // A private message does not go to the system's notification list, where other people could read it.
  return notify({ key: `flow:${message.runId}${message.about ? `:${message.about}` : ''}`, featureId: 'workflows', level: message.level || 'success', title: message.title, message: message.text, timeoutMs: 12_000, ...(message.private || message.about ? { personal: true } : {}), ...(message.private ? { systemMessage: 'It found something for you.' } : {}),
    ...(message.open ? { action: { type: 'open-window', app: message.open.app, title: message.open.title, ...(message.open.data ? { data: message.open.data } : {}) } } : {}) });
};

async function newestCause(when: import('./flowModel').FlowWhen, signal: AbortSignal): Promise<{ items: FlowItem[]; cause?: string }> {
  if (when.kind === 'story') {
    const asked = when.words.length ? (when.match === 'all' ? [when.words.join(' ')] : when.words) : when.topics, hours = 24 * 30;
    const lists = await Promise.allSettled(asked.slice(0, 4).map(word => findNews({ words: word, hours, limit: 20 }, signal)));
    signal.throwIfAborted();
    const newest = inOrder(lists.flatMap(list => list.status === 'fulfilled' ? list.value : []))[0];
    return newest ? { items: [newest], cause: newest.title } : { items: [] };
  }
  if (when.kind !== 'alert') return { items: [] };
  const { alerts = [] } = await read<{ alerts?: import('../../alerts/shared/alertTypes').Alert[] }>('/api/alerts', signal);
  const alert = alerts.filter(item => !localAlertRefusal(item) && (!when.ruleId || matchesAlertRuleId(item, when.ruleId))).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
  if (!alert) return { items: [] };
  return { cause: alert.title, items: [
    { id: `alert:${alert.id}`, kind: 'alert', title: clip(alert.title, 400), ...(alert.signals[0]?.text ? { text: alert.signals.map(signal => signal.text).join(' ') } : {}), source: alert.ruleName, at: alert.updatedAt, open: { app: 'alerts', title: 'Alerts', label: 'Open the alert', data: { alertsRequest: { alertId: alert.id } } } },
    ...alert.sources.slice(0, 20).map((source): FlowItem => ({ id: `story:${pageKey(source.url)}`.slice(0, 240), kind: 'article', title: clip(source.title, 400), source: source.publisher, at: iso(source.publishedAt), url: source.url, memory: { articleId: source.articleId, revisionId: source.revisionId } })),
  ] };
}

export const appFlowServices: FlowServices = {
  findNews, keepNews, readPage, watchlist, quotes, companyNews, trading, appItems, records, record, names, places, model, research, ask, saveReport, saveRecords, saveTimeline, saveFile, saveMap, tell, newestCause,
  fresh: async (flowId, keys, signal) => (await read<{ ids: string[] }>(`/api/tools/flows/${encodeURIComponent(flowId)}/fresh`, signal, { ids: keys })).ids,
};
