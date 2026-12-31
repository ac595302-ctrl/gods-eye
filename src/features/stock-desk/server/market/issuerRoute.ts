import Database from 'better-sqlite3';
import { smallPageCache } from '../../../../platform/process/server/pageCaches';
import type { Express, RequestHandler } from 'express';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { applyPublicIdentifiers, lookupSecRegistration, retainRegistrantIssuer } from './publicIdentifiers';
import { fetchSecSubmissions, parseSecSubmissions, retainIssuerFilings, type SecFiling } from './filings';
import { financialTable, retainIssuerFinancials } from './financials';
import { sharedFiledFacts } from './filedFactsTable';

/** Stock Desk instrument → issuer (owner, 20 Nov 2026). Reads the canonical instrument and the issuer the
 * retained equity profile names (created by workspaceMemory on a /profile capture), so the instrument page
 * can open both in Neural Map and show reporting about the issuer. Read-only; no provider or model call.
 * The issuer link is provider-reported context, not a verified legal-entity identity, and says so. */
/** Public identifiers already saved on the records (see publicIdentifiers.ts); read from Memory, never fetched here. */
export interface SavedPublicIdentifiers {
  cik?: string; registrantName?: string; secUrl?: string; formerNames?: Array<{ name: string; from: string; to: string }>; exchanges?: string[]; stateOfIncorporation?: string; sicDescription?: string;
  figi?: string; compositeFigi?: string; shareClassFigi?: string; securityType?: string; retrievedAt?: string;
}
export interface MarketIssuerLink {
  symbol: string;
  instrument: { objectId: string; label: string } | null;
  issuer: { objectId: string; label: string; basis: string } | null;
  identifiers: SavedPublicIdentifiers;
}

export function readMarketIssuer(db: Database.Database, rawSymbol: string): MarketIssuerLink {
  const symbol = rawSymbol.trim().toUpperCase();
  if (!/^[A-Z0-9.^=-]{1,24}$/.test(symbol)) throw Object.assign(Error('Choose a valid market symbol.'), { statusCode: 400 });
  const columns = new Set((db.prepare('PRAGMA table_info(intel_world_memory_objects)').all() as Array<{ name: string }>).map((column) => column.name));
  const extra = `${columns.has('identifiers_json') ? 'identifiers_json' : 'NULL identifiers_json'}, ${columns.has('metadata_json') ? 'metadata_json' : 'NULL metadata_json'}`;
  const row = (key: string) => db.prepare(`SELECT id, display_label label, description, ${extra} FROM intel_world_memory_objects WHERE canonical_key = ? AND deleted_at IS NULL LIMIT 1`).get(key) as { id: string; label: string; description: string; identifiers_json: string | null; metadata_json: string | null } | undefined;
  const parse = (value: string | null) => { try { return JSON.parse(value || '{}') as Record<string, any>; } catch { return {}; } };
  const instrument = row('market-symbol:stock-desk:' + symbol);
  const issuer = row('market-issuer:stock-desk:' + symbol);
  const issuerIds = parse(issuer?.identifiers_json ?? null), issuerMeta = parse(issuer?.metadata_json ?? null), sec = issuerMeta.secRegistration || {};
  const instrumentIds = parse(instrument?.identifiers_json ?? null), figi = parse(instrument?.metadata_json ?? null).figiRecord || {};
  const identifiers: SavedPublicIdentifiers = {
    ...(issuerIds.cik ? { cik: String(issuerIds.cik), registrantName: sec.name, secUrl: sec.url, formerNames: Array.isArray(sec.formerNames) ? sec.formerNames.slice(0, 20) : [], exchanges: sec.exchanges, stateOfIncorporation: sec.stateOfIncorporation, sicDescription: sec.sicDescription, retrievedAt: sec.retrievedAt } : {}),
    ...(instrumentIds.figi ? { figi: String(instrumentIds.figi), compositeFigi: instrumentIds.compositeFigi, shareClassFigi: instrumentIds.shareClassFigi, securityType: figi.securityType, retrievedAt: figi.retrievedAt || sec.retrievedAt } : {}),
  };
  return {
    symbol,
    instrument: instrument ? { objectId: instrument.id, label: instrument.label } : null,
    issuer: issuer ? { objectId: issuer.id, label: issuer.label, basis: issuer.description || 'Provider-reported issuer context; not an independently verified legal-entity identity.' } : null,
    identifiers,
  };
}

export function registerMarketIssuerRoute(app: Express, read: RequestHandler, dbPath: string) {
  let db: Database.Database | null = null;
  const handle = () => { if (!db) { db = smallPageCache(new Database(dbPath, { readonly: true, fileMustExist: true }), 4); db.pragma('busy_timeout = 3000'); } return db; };
  app.get('/api/market/issuer', read, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(readMarketIssuer(handle(), String(req.query.symbol || ''))); }
    catch (error: any) { res.status(Number(error?.statusCode) || 500).json({ error: error instanceof Error ? error.message : 'Issuer lookup failed.' }); }
  });
}

/** The operator asks SEC EDGAR and OpenFIGI for one symbol's public identifiers; results go onto the canonical records. */
export function registerMarketIdentifierRoute(app: Express, mutate: RequestHandler, store: () => IntelRuntimeStore) {
  const handle = memoryReadHandle(store);
  app.post('/api/market/issuer/identifiers', mutate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const memory = store(), link = readMarketIssuer(handle(), String(req.body?.symbol || req.query.symbol || ''));
      res.json(await applyPublicIdentifiers(memory, link.symbol, { issuerId: link.issuer?.objectId, instrumentId: link.instrument?.objectId }));
    } catch (error: any) { res.status(Number(error?.statusCode) || 502).json({ error: error instanceof Error ? error.message : 'Identifier lookup failed.' }); }
  });
}

/** SEC filings for one issuer, retained in Memory as filing and 8-K event records (24 Nov 2026). One SEC request per issuer
 * per 10 minutes; the CIK comes from the issuer record, or from the public-identifier lookup when it is not saved yet.
 * A POST because it writes canonical records; a replay of unchanged filings writes nothing new. */
export function registerMarketFilingsRoute(app: Express, mutate: RequestHandler, store: () => IntelRuntimeStore) {
  const handle = memoryReadHandle(store);
  app.post('/api/market/issuer/filings', mutate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(await refreshIssuerFilings(store, handle, String(req.body?.symbol || req.query.symbol || ''))); }
    catch (error: any) { res.status(Number(error?.statusCode) || 502).json({ error: error instanceof Error ? error.message : 'Filings lookup failed.' }); }
  });
}

/** A read-only connection to the Memory database, opened on first use. */
export function memoryReadHandle(store: () => IntelRuntimeStore) {
  let db: Database.Database | null = null;
  return () => { if (!db || !db.open) { db = smallPageCache(new Database(store().path, { readonly: true, fileMustExist: true }), 4); db.pragma('busy_timeout = 3000'); } return db; };
}

export type IssuerFilings = { symbol: string; cik: string; registrantName: string; issuerObjectId: string; sourceId: string | null; retrievedAt: string; source: string;
  filings: Array<SecFiling & { objectId: string; eventIds: string[] }> };
const recentFilings = new Map<string, { at: number; value: IssuerFilings }>();
/** Retains one issuer's recent SEC filings in Memory (idempotent) and returns them. The filings panel and market rules
 * share this: one SEC request per registrant per 10 minutes, whoever asks. */
/** The issuer record and its SEC registrant number, looked up once from SEC EDGAR and OpenFIGI when not saved yet. */
export async function resolveIssuerCik(store: () => IntelRuntimeStore, handle: () => Database.Database, rawSymbol: string, fetcher: typeof fetch = fetch) {
  let link = readMarketIssuer(handle(), rawSymbol);
  if (!link.issuer) {
    // The company was never opened in Stock Desk: the SEC's own registration gives its name and number.
    const registration = await lookupSecRegistration(link.symbol, fetcher as never);
    if (!registration) throw Object.assign(Error(`SEC EDGAR lists no registrant for ${link.symbol}. Funds, indexes and non-US listings usually have none.`), { statusCode: 404 });
    retainRegistrantIssuer(store(), link.symbol, registration, link.instrument?.objectId);
    link = readMarketIssuer(handle(), link.symbol);
    if (!link.issuer) throw Object.assign(Error(`The issuer record for ${link.symbol} was withdrawn.`), { statusCode: 409 });
  }
  if (!link.identifiers.cik) {
    await applyPublicIdentifiers(store(), link.symbol, { issuerId: link.issuer.objectId, instrumentId: link.instrument?.objectId });
    link = readMarketIssuer(handle(), link.symbol);
  }
  const cik = link.identifiers.cik;
  if (!cik) throw Object.assign(Error(`SEC EDGAR lists no registrant for ${link.symbol}. Funds, indexes and non-US listings usually have none.`), { statusCode: 404 });
  return { link, issuer: link.issuer!, cik };
}

export async function refreshIssuerFilings(store: () => IntelRuntimeStore, handle: () => Database.Database, rawSymbol: string): Promise<IssuerFilings> {
  const memory = store();
  const { link, cik } = await resolveIssuerCik(store, handle, rawSymbol);
  const cached = recentFilings.get(cik);
  if (cached && Date.now() - cached.at < 10 * 60_000) return { ...cached.value, symbol: link.symbol };
  const issuer = memory.getWorldMemoryObject(link.issuer!.objectId);
  if (!issuer) throw Object.assign(Error('The issuer record was withdrawn.'), { statusCode: 409 });
  const retained = retainIssuerFilings(memory, issuer, cik, parseSecSubmissions(await fetchSecSubmissions(cik)));
  const value: IssuerFilings = { symbol: link.symbol, cik, registrantName: link.identifiers.registrantName || issuer.displayLabel, issuerObjectId: issuer.id, sourceId: retained.sourceId,
    retrievedAt: new Date().toISOString(), source: 'SEC EDGAR submissions (public domain)', filings: retained.filings };
  recentFilings.set(cik, { at: Date.now(), value });
  if (recentFilings.size > 200) recentFilings.delete(recentFilings.keys().next().value!);
  return value;
}

/** Financial statements as filed (SEC XBRL company facts), annual or quarterly, as known on an as-of date. One SEC
 * request per registrant per 6 hours, shared by the Stock Desk panel and Ask AI's market_fundamentals tool. Reading the
 * current view (no as-of date) retains it in Memory: one source per new filing and one "Financial statements as filed"
 * record on the issuer, revised in place; an as-of view only reads. */
export async function readIssuerFinancials(store: () => IntelRuntimeStore, handle: () => Database.Database, input: { symbol: string; view?: 'annual' | 'quarterly'; asOf?: string }) {
  const view = input.view === 'quarterly' ? 'quarterly' : 'annual', today = new Date().toISOString().slice(0, 10);
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(String(input.asOf || '')) ? String(input.asOf) : today;
  if (asOf > today || asOf < '2009-01-01') throw Object.assign(Error('Choose an as-of date between 2009 and today.'), { statusCode: 400 });
  const { link, cik } = await resolveIssuerCik(store, handle, input.symbol);
  // The filings owner's shared copy (filedFactsTable.ts): one SEC request per filer per 6 hours for Stock Desk, Ask AI
  // and live datasets together.
  const entry = await sharedFiledFacts().facts(cik);
  const table = financialTable(entry.facts, view, asOf);
  if (!table.periods.length) throw Object.assign(Error(`SEC XBRL data for ${link.symbol} has no annual or quarterly income statement.`), { statusCode: 404 });
  const issuer = store().getWorldMemoryObject(link.issuer!.objectId);
  const memory = asOf === today && issuer ? retainIssuerFinancials(store(), issuer, cik, entry.facts) : null;
  return { symbol: link.symbol, cik, entityName: entry.facts.entityName, view, asOf, retrievedAt: new Date(entry.at).toISOString(), source: 'SEC EDGAR XBRL company facts (public domain)',
    ...table, ...(memory ? { memory } : {}) };
}
export function registerMarketFinancialsRoute(app: Express, mutate: RequestHandler, store: () => IntelRuntimeStore) {
  const handle = memoryReadHandle(store);
  app.post('/api/market/issuer/financials', mutate, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(await readIssuerFinancials(store, handle, { symbol: String(req.body?.symbol || ''), view: req.body?.view, asOf: req.body?.asOf })); }
    catch (error: any) { res.status(Number(error?.statusCode) || 502).json({ error: error instanceof Error ? error.message : 'Financials unavailable.' }); }
  });
}

/** Ask AI's view of an issuer's fundamentals: recent SEC filings and 8-K events, and the financial statements as filed.
 * Both are retained in Memory as they are read (filings and events on the issuer; statements as one revised record). */
export async function readMarketFundamentals(store: () => IntelRuntimeStore, input: { symbol: string; view?: 'annual' | 'quarterly'; asOf?: string }) {
  const handle = fundamentalsHandle || (fundamentalsHandle = memoryReadHandle(store));
  const [filings, financials] = await Promise.allSettled([refreshIssuerFilings(store, handle, input.symbol), readIssuerFinancials(store, handle, input)]);
  if (filings.status === 'rejected' && financials.status === 'rejected') throw filings.reason;
  return {
    filings: filings.status === 'fulfilled' ? { source: filings.value.source, registrantName: filings.value.registrantName, cik: filings.value.cik,
      items: filings.value.filings.slice(0, 20).map((filing) => ({ form: filing.form, formLabel: filing.formLabel, filed: filing.filedDate, reportDate: filing.reportDate, items: filing.items.map((item) => item.label), url: filing.url })) }
      : { unavailable: filings.reason instanceof Error ? filings.reason.message : 'Filings unavailable.' },
    financials: financials.status === 'fulfilled' ? financials.value : { unavailable: financials.reason instanceof Error ? financials.reason.message : 'Financials unavailable.' },
  };
}
let fundamentalsHandle: (() => Database.Database) | null = null;

/** Dated Memory records about the issuer (earnings and 8-K events, periodic reports, Memory articles) for chart markers,
 * read in the Memory reader worker. Dates are YYYY-MM-DD; at most 400 days. */
export function registerMarketIssuerTimelineRoute(app: Express, read: RequestHandler, reads: { issuerTimeline(query: { symbol: string; name?: string; from: string; to: string }, signal?: AbortSignal): Promise<unknown> }) {
  app.get('/api/market/issuer/timeline', read, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const symbol = String(req.query.symbol || '').trim().toUpperCase(), from = String(req.query.from || ''), to = String(req.query.to || '');
      if (!/^[A-Z0-9.^=-]{1,24}$/.test(symbol)) return res.status(400).json({ error: 'Choose a valid market symbol.' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to || Date.parse(to) - Date.parse(from) > 400 * 86_400_000) return res.status(400).json({ error: 'Choose a date range of at most 400 days.' });
      res.json({ symbol, from, to, markers: await reads.issuerTimeline({ symbol, name: String(req.query.name || '').slice(0, 200), from, to }) });
    } catch (error: any) { res.status(Number(error?.statusCode) || 502).json({ error: error instanceof Error ? error.message : 'Issuer timeline unavailable.' }); }
  });
}

/** Reporting about the issuer from canonical Memory articles (recorded links first, then labelled name matches), read in
 * the Memory reader worker. `name` is the provider's name for the symbol, used when no issuer record exists yet. */
export function registerMarketIssuerNewsRoute(app: Express, read: RequestHandler, reads: { issuerNews(query: { symbol: string; name?: string; includeSubsidiaries?: boolean }, signal?: AbortSignal): Promise<unknown> }) {
  app.get('/api/market/issuer/news', read, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const symbol = String(req.query.symbol || '').trim().toUpperCase();
      if (!/^[A-Z0-9.^=-]{1,24}$/.test(symbol)) return res.status(400).json({ error: 'Choose a valid market symbol.' });
      res.json({ symbol, items: await reads.issuerNews({ symbol, name: String(req.query.name || '').slice(0, 200), includeSubsidiaries: req.query.includeSubsidiaries === 'true' }) });
    } catch (error: any) { res.status(Number(error?.statusCode) || 502).json({ error: error instanceof Error ? error.message : 'Issuer reporting unavailable.' }); }
  });
}

/** The issuer's business relationships from Unified Memory (suppliers, customers, competitors, owners, people) with their
 * source articles, and same-name company records the operator may confirm or keep apart (F-331). Read in the Memory
 * reader worker; no provider or model call. */
export function registerMarketIssuerRelationshipsRoute(app: Express, read: RequestHandler, reads: { issuerRelationships(query: { symbol: string }, signal?: AbortSignal): Promise<unknown> }) {
  app.get('/api/market/issuer/relationships', read, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const symbol = String(req.query.symbol || '').trim().toUpperCase();
      if (!/^[A-Z0-9.^=-]{1,24}$/.test(symbol)) return res.status(400).json({ error: 'Choose a valid market symbol.' });
      res.json(await reads.issuerRelationships({ symbol }));
    } catch (error: any) { res.status(Number(error?.statusCode) || 502).json({ error: error instanceof Error ? error.message : 'Business relationships unavailable.' }); }
  });
}
