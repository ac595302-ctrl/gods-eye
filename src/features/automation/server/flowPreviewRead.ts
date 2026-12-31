import type Database from 'better-sqlite3';
import fs from 'node:fs';
import { readHandoffNamed } from '../../global-feed/server/canonical/newsHandoffNamed';
import { snapshotQuotes } from '../../stock-desk/server/market/workspaceMemory';
import { memoryRecordType } from '../../../shared/memoryRecordPresentation';
import { recordPlaceFrom } from '../../../shared/memoryRecordPlaces';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import { resolveCanonicalFeedReferences } from '../../../platform/memory/server/canonicalFeedReferences';
import type { FlowItem } from '../runtime/flowModel';
import { cutText, pageKey, phraseWords, sameWords } from '../runtime/flowText';

/**
 * What a step would find, from data on this computer (22 Dec 2026): the live result beside a step while a person changes
 * its words. It runs on the read worker, on read-only connections; it never asks a provider and never writes.
 *
 * Every read is bounded. News: one read of the publication-date index of the Feed's own search index, which holds the time
 * of each match without its row, then the rows of at most 600 matches for their page and publisher, and at most 48 checked
 * stories. The counts for each "how recent" choice come from the same read.
 */
export type FlowPreviewRead =
  | { read: 'news'; words: string; keywords?: string[]; category?: string; without?: string; publishers?: string; hours: number; choices: number[]; limit: number; now: number }
  | { read: 'records'; words: string; kind: string; limit: number }
  | { read: 'names'; items: { id: string; objectId?: string; revisionId?: string }[] }
  | { read: 'prices'; symbols: string[] }
  | { read: 'trading'; symbols: string[] };
export type FlowPreviewRows = { items: FlowItem[]; /** Everything that matches, also what the step does not keep. */ total: number; /** The computer holds more than was counted. */ atLeast?: true; choices?: Record<string, number> };
export type FlowPreviewNames = { names: Record<string, { objectId: string; label: string; type: string }[]>; places: Record<string, { lat: number; lon: number; label: string }> };
const MATCHES = 600, HOUR = 3_600_000;

const quoted = (word: string) => `"${word.replaceAll('"', '')}"`;
/** One phrase is found when each of its words is there, in any order; "port" also finds "ports". */
const allWords = (words: string[]) => words.map(word => { const forms = sameWords(word); return forms.length > 1 ? `(${forms.map(quoted).join(' OR ')})` : quoted(forms[0]); }).join(' AND ');
const anyPhrase = (text: string) => phraseWords(text).map(words => `(${allWords(words)})`).join(' OR ');
/** The full-text question for a step's words, or null when there is no word to look for. */
export function newsMatch(ask: { words: string; keywords?: string[]; without?: string; publishers?: string }): string | null {
  const wanted = ask.keywords?.length ? ask.keywords.map(keyword => phraseWords(keyword.replaceAll(',', ' '))[0]).filter(Boolean).map(words => quoted(words.join(' '))).join(' OR ') : anyPhrase(ask.words);
  if (!wanted) return null;
  const publishers = phraseWords(ask.publishers || '').map(words => quoted(words.join(' '))).join(' OR '), without = anyPhrase(ask.without || '');
  return `{title summary} : (${wanted})${publishers ? ` AND {publisher} : (${publishers})` : ''}${without ? ` NOT {title summary} : (${without})` : ''}`;
}

function news(db: Database.Database, feed: Database.Database | null, ask: Extract<FlowPreviewRead, { read: 'news' }>): FlowPreviewRows {
  const hours = [...new Set([ask.hours, ...ask.choices])].filter(value => value > 0 && value <= 24 * 90), since = ask.now - Math.max(...hours) * HOUR, empty: FlowPreviewRows = { items: [], total: 0, choices: Object.fromEntries(ask.choices.map(choice => [choice, 0])) };
  if (!feed) return empty;
  type Hit = { row: number; at: number };
  let hits: Hit[];
  if (ask.category && !ask.keywords?.length) hits = inCategory(db, feed, ask.category, since, ask.now);
  else {
    const match = newsMatch(ask);
    if (!match) return empty;
    hits = feed.prepare(`SELECT rowid AS row, published_at AS at FROM feed_research_articles INDEXED BY feed_research_publication
      WHERE published_at>=? AND published_at<=? AND rowid IN (SELECT rowid FROM feed_research_fts WHERE feed_research_fts MATCH ?) ORDER BY published_at DESC LIMIT ?`).all(since, ask.now, match, MATCHES + 1) as Hit[];
  }
  const atLeast = hits.length > MATCHES, first = hits.slice(0, MATCHES);
  const page = new Map((feed.prepare('SELECT rowid AS row, url FROM feed_research_articles WHERE rowid IN (SELECT value FROM json_each(?))').all(JSON.stringify(first.map(hit => hit.row))) as { row: number; url: string }[]).map(row => [row.row, pageKey(row.url)]));
  const seen = new Set<string>(), stories = first.filter(hit => { const key = page.get(hit.row); if (!key || seen.has(key)) return false; seen.add(key); return true; });
  const within = (choice: number) => stories.filter(hit => hit.at >= ask.now - choice * HOUR);
  // A few more than the step keeps: a story that was withdrawn or refused in Memory leaves here, as everywhere else.
  const wanted = within(ask.hours).slice(0, Math.min(40, ask.limit) + 8);
  const rows = new Map((feed.prepare('SELECT rowid AS row, * FROM feed_research_articles WHERE rowid IN (SELECT value FROM json_each(?))').all(JSON.stringify(wanted.map(hit => hit.row))) as Record<string, any>[]).map(row => [Number(row.row), row]));
  const list = wanted.flatMap(hit => rows.has(hit.row) ? [rows.get(hit.row)!] : []), checked = resolveCanonicalFeedReferences(db, list.map(row => ({ id: String(row.id), url: String(row.url) })));
  let gone = 0;
  const items = list.flatMap((row, index): FlowItem[] => {
    const known = checked[index];
    if (known.status === 'withdrawn') { gone += 1; return []; }
    const now = known.status === 'available' ? known : null, url = String(row.url), image = now?.image || String(row.image || '');
    return [{
      id: `story:${pageKey(url)}`.slice(0, 240), kind: 'article', title: String(now?.title || row.title).slice(0, 400), text: cutText(String(row.summary || ''), 1_200) || undefined, source: String(now?.publisher || row.publisher) || undefined, at: new Date(Number(row.published_at)).toISOString(), url,
      ...(/^(https?:\/\/|\/)/.test(image) ? { picture: image } : {}), ...(now ? { memory: { articleId: now.articleId, revisionId: now.revisionId, ...(now.objectId ? { objectId: now.objectId } : {}) } } : {}),
    }];
  }).slice(0, ask.limit);
  return { items, total: Math.max(items.length, within(ask.hours).length - gone), choices: Object.fromEntries(ask.choices.map(choice => [choice, within(choice).length])), ...(atLeast ? { atLeast: true as const } : {}) };
}
/** A built-in topic without keywords of its own: the newest stories that the Feed filed under it. */
function inCategory(db: Database.Database, feed: Database.Database, category: string, since: number, now: number) {
  const urls = (db.prepare(`SELECT a.normalized_url AS url FROM (SELECT id, normalized_url FROM intel_news_articles INDEXED BY idx_news_articles_recent WHERE last_observed_at>=? ORDER BY last_observed_at DESC LIMIT 800) a
    JOIN intel_news_story_members m ON m.article_id=a.id JOIN intel_news_stories s ON s.id=m.story_id WHERE s.topic=? AND a.normalized_url IS NOT NULL`).all(new Date(since).toISOString(), category) as { url: string }[]).map(row => row.url);
  return feed.prepare('SELECT rowid AS row, published_at AS at FROM feed_research_articles INDEXED BY feed_research_url WHERE url IN (SELECT value FROM json_each(?)) AND published_at>=? AND published_at<=? ORDER BY published_at DESC LIMIT ?').all(JSON.stringify(urls), since, now, MATCHES + 1) as { row: number; at: number }[];
}

const RECORD_KINDS = ['article', 'person', 'organization', 'location', 'event', 'note'];
const HIT_LIMIT = 160;
function records(store: IntelRuntimeStore, ask: Extract<FlowPreviewRead, { read: 'records' }>): FlowPreviewRows {
  const hits = store.lexicalRecordSearch(ask.words, { limit: HIT_LIMIT }).filter(hit => hit.coverage >= 0.34), byId = new Map(store.listWorldMemoryObjectsByIds(hits.map(hit => hit.id)).map(object => [object.id, object]));
  const usable = hits.flatMap(hit => {
    const object = byId.get(hit.id);
    if (!object || object.reviewStatus === 'rejected' || (object.quarantineStatus || 'clear') !== 'clear') return [];
    const type = memoryRecordType(object), kind = object.subtype === 'news_article' ? 'article' : type === 'place' ? 'location' : type;
    return [{ object, kind }];
  });
  const kept = ask.kind === 'all' ? usable : usable.filter(entry => entry.kind === ask.kind);
  return {
    total: kept.length, ...(hits.length >= HIT_LIMIT ? { atLeast: true as const } : {}), choices: Object.fromEntries(['all', ...RECORD_KINDS].map(kind => [kind, kind === 'all' ? usable.length : usable.filter(entry => entry.kind === kind).length])),
    items: kept.slice(0, ask.limit).map(({ object, kind }): FlowItem => {
      const meta = (object.metadata || {}) as Record<string, any>, url = String(meta.url || meta.sourceUrl || meta.publisherCanonicalUrl || ''), at = Date.parse(String(meta.publishedAt || meta.pubDate || meta.eventTime || meta.date || '')), publisher = [meta.publisherDisplayName, meta.publisher, meta.source].find(value => typeof value === 'string' && value.trim());
      return {
        id: `record:${object.id}`, kind: kind === 'article' ? 'article' : kind === 'location' ? 'place' : kind === 'person' || kind === 'organization' ? 'entity' : 'record', title: object.displayLabel.slice(0, 400), ...(object.description ? { text: cutText(object.description, 1_200) } : {}), source: publisher || 'Memory',
        ...(Number.isFinite(at) ? { at: new Date(at).toISOString() } : {}), ...(/^https?:/.test(url) ? { url } : {}), ...(typeof meta.image === 'string' && /^(https?:\/\/|\/)/.test(meta.image) ? { picture: meta.image } : {}), ...(kind === 'person' || kind === 'organization' ? { figures: [{ label: 'Kind', value: kind === 'person' ? 'Person' : 'Organization' }] } : {}),
        memory: { objectId: object.id }, ...(object.sensitivity === 'sensitive' || object.sensitivity === 'restricted' ? { private: true as const } : {}),
      };
    }),
  };
}
/** The people, organizations and places that Memory links to stories, and the place each story has. */
function names(store: IntelRuntimeStore, ask: Extract<FlowPreviewRead, { read: 'names' }>): FlowPreviewNames {
  const items = ask.items.slice(0, 60), linked = readHandoffNamed(store, items.flatMap(item => item.objectId ? [item.objectId] : [])), placed = store.readCanonicalNewsRevisionPlaces(items.flatMap(item => item.revisionId ? [item.revisionId] : []));
  const result: FlowPreviewNames = { names: {}, places: {} };
  for (const item of items) {
    const found = item.objectId ? linked.get(item.objectId) : undefined, place = item.revisionId ? recordPlaceFrom({ id: item.id }, placed.get(item.revisionId)) : null;
    if (found?.length) result.names[item.id] = found.filter(entry => ['person', 'organization', 'place'].includes(entry.type)).map(({ objectId, label, type }) => ({ objectId, label, type }));
    if (place) result.places[item.id] = { lat: place.lat, lon: place.lng, label: place.label };
  }
  return result;
}
/** The last price that Stock Desk kept in Memory for each symbol, with its own time. */
function prices(store: IntelRuntimeStore, ask: Extract<FlowPreviewRead, { read: 'prices' }>): FlowPreviewRows {
  const wanted = new Set(ask.symbols.slice(0, 60).map(symbol => symbol.toUpperCase())), last = new Map<string, ReturnType<typeof snapshotQuotes>[number]>();
  for (const { snapshot, symbols } of store.listMarketSnapshotPayloads(60)) for (const quote of snapshotQuotes(snapshot, symbols)) if (wanted.has(quote.symbol) && (quote.at || 0) > (last.get(quote.symbol)?.at || -1)) last.set(quote.symbol, quote);
  const items = [...wanted].flatMap((symbol): FlowItem[] => {
    const quote = last.get(symbol);
    if (!quote) return [];
    const at = quote.at ? new Date(quote.at < 1e12 ? quote.at * 1000 : quote.at) : null;
    return [{ id: `quote:${symbol}`, kind: 'quote', title: quote.name && quote.name.toUpperCase() !== symbol ? `${symbol}, ${quote.name}` : symbol, symbol, source: quote.source || 'Stock Desk', ...(at && Number.isFinite(at.getTime()) ? { at: at.toISOString() } : {}), figures: [{ label: 'Price', value: quote.c.toLocaleString('en-US', { maximumFractionDigits: quote.c < 1 ? 4 : 2 }) }, ...(quote.dp === undefined ? [] : [{ label: 'Change', value: `${quote.dp > 0 ? '+' : ''}${quote.dp.toFixed(2)}%` }])] }];
  });
  return { items, total: items.length };
}
/** The last kept day of trading of each symbol: its volume against its own average, as Stock Desk measured it. */
function trading(store: IntelRuntimeStore, ask: Extract<FlowPreviewRead, { read: 'trading' }>): FlowPreviewRows {
  const wanted = new Set(ask.symbols.slice(0, 48).map(symbol => symbol.toUpperCase())), last = new Map<string, FlowItem>();
  for (const { snapshot, symbols } of store.listMarketSnapshotPayloads(60)) {
    const data = (snapshot as { data?: Record<string, any> } | null)?.data;
    if (!data || typeof data !== 'object') continue;
    for (const [symbol, flow] of data.latest ? [[String(data.symbol || symbols[0]), data] as const] : Object.entries(data)) {
      const day = flow?.latest, times = Number(day?.volumeVsAverage), date = String(day?.date || '');
      if (!wanted.has(symbol) || !(times > 0) || !/^\d{4}-\d{2}-\d{2}/.test(date) || date <= (last.get(symbol)?.at || '')) continue;
      last.set(symbol, { id: `trade:${symbol}:${date}`, kind: 'trade', title: `${symbol} traded ${times.toFixed(1)} times its normal volume`, symbol, source: 'Stock Desk', at: date.slice(0, 10), figures: [{ label: 'Volume', value: Math.round(Number(day.volume) || 0).toLocaleString('en-US') }, { label: 'Times normal', value: times.toFixed(1) }, { label: 'Close', value: Number(day.close || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) }] });
    }
  }
  return { items: [...last.values()], total: last.size };
}
/** What a window may ask, checked. Null when it cannot be read. */
export function previewAsk(value: unknown, now: number): FlowPreviewRead | null {
  const body = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const text = (name: string, max = 200) => typeof body[name] === 'string' ? (body[name] as string).trim().slice(0, max) : '', limit = Math.max(1, Math.min(40, Math.round(Number(body.limit)) || 10));
  const list = (name: string, max: number) => Array.isArray(body[name]) ? (body[name] as unknown[]).slice(0, max) : [], hours = (entry: unknown) => { const count = Math.round(Number(entry)); return count > 0 && count <= 24 * 90 ? [count] : []; };
  const symbols = list('symbols', 60).flatMap(symbol => typeof symbol === 'string' && /^[A-Z0-9.\-^=]{1,24}$/.test(symbol) ? [symbol] : []);
  if (body.read === 'news') return { read: 'news', words: text('words'), keywords: list('keywords', 60).filter((word): word is string => typeof word === 'string').map(word => word.slice(0, 80)), category: /^[A-Z][A-Z0-9-]{1,39}$/.test(text('category')) ? text('category') : undefined, without: text('without'), publishers: text('publishers'), hours: hours(body.hours)[0] || 72, choices: list('choices', 8).flatMap(hours), limit, now };
  if (body.read === 'records') return text('words') ? { read: 'records', words: text('words'), kind: text('kind', 20) || 'all', limit } : null;
  if (body.read === 'names') return { read: 'names', items: list('items', 60).flatMap(entry => { const item = (entry || {}) as Record<string, unknown>, part = (name: string) => typeof item[name] === 'string' ? (item[name] as string).slice(0, 260) : undefined; return part('id') ? [{ id: part('id')!, objectId: part('objectId'), revisionId: part('revisionId') }] : []; }) };
  return body.read === 'prices' || body.read === 'trading' ? { read: body.read, symbols } : null;
}
/** A computer that has read no news yet has no search index. */
export const feedIndexIfThere = (path: string, open: (path: string) => Database.Database) => fs.existsSync(path) ? open(path) : null;
export function readFlowPreview(store: IntelRuntimeStore, db: Database.Database, feed: () => Database.Database | null, ask: FlowPreviewRead): FlowPreviewRows | FlowPreviewNames {
  return db.transaction(() => ask.read === 'news' ? news(db, feed(), ask) : ask.read === 'records' ? records(store, ask) : ask.read === 'names' ? names(store, ask) : ask.read === 'trading' ? trading(store, ask) : prices(store, ask))();
}
