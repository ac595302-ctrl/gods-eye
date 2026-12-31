import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';

/** Public identifiers for a Stock Desk instrument and its issuer (owner, 23 Nov 2026: "go for it").
 * Sources, both public and free, asked only when the operator presses "Look up public identifiers" (opening the issuer
 * card never calls them):
 * - SEC EDGAR: the entity search maps an exact ticker to a CIK; the registrant's submissions record (data.sec.gov)
 *   confirms the ticker and gives the registrant name, its dated former names, exchanges, SIC and state of
 *   incorporation. A CIK is a verified registrant identifier for SEC filers; non-US listings have none.
 * - OpenFIGI: maps a US ticker to its FIGI, composite FIGI and share-class FIGI and the security type.
 * ISIN and CUSIP are licensed identifiers with no free public source; they are not invented or scraped. Ticker history
 * is not published by either source; the registrant's dated former names are the history that is public.
 * Requests carry only the ticker or CIK and a generic client name (no personal contact). Results are written onto the
 * existing canonical issuer and instrument records with source, URL and retrieval time, so later reads need no call. */
export interface SecRegistration { cik: string; name: string; tickers: string[]; exchanges: string[]; formerNames: Array<{ name: string; from: string; to: string }>;
  sicDescription?: string; stateOfIncorporation?: string; url: string; retrievedAt: string }
export interface FigiRecord { figi: string; compositeFigi?: string; shareClassFigi?: string; securityType?: string; marketSector?: string; exchCode?: string; name?: string; retrievedAt: string }
export interface PublicIdentifierResult { symbol: string; sec: SecRegistration | null; secNote?: string; figi: FigiRecord | null; figiNote?: string;
  saved: { issuer: boolean; instrument: boolean }; notes: string[] }
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const CLIENT = 'GodsEye-desktop/1.0 (research app)';
const TIMEOUT_MS = 8_000;

async function getJson(fetcher: Fetch, url: string, init: RequestInit = {}) {
  const response = await fetcher(url, { ...init, headers: { 'User-Agent': CLIENT, Accept: 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw Object.assign(Error(`${new URL(url).host} answered ${response.status}`), { status: response.status });
  return response.json() as Promise<unknown>;
}
const cik10 = (cik: string | number) => String(cik).replace(/\D/g, '').padStart(10, '0');

/** Exact ticker → CIK through EDGAR's entity search, then confirmed by the registrant's own submissions record. */
export async function lookupSecRegistration(symbol: string, fetcher: Fetch = fetch, now = new Date()): Promise<SecRegistration | null> {
  const search = await getJson(fetcher, `https://efts.sec.gov/LATEST/search-index?keysTyped=${encodeURIComponent(symbol)}`) as { hits?: { hits?: Array<{ _id?: string; _source?: { tickers?: string } }> } };
  const match = (search.hits?.hits || []).find((hit) => String(hit._source?.tickers || '').split(/[,\s]+/).map((value) => value.toUpperCase()).includes(symbol));
  if (!match?._id || !/^\d{1,10}$/.test(match._id)) return null;
  const url = `https://data.sec.gov/submissions/CIK${cik10(match._id)}.json`;
  const record = await getJson(fetcher, url) as { cik?: string; name?: string; tickers?: string[]; exchanges?: string[]; formerNames?: Array<{ name?: string; from?: string; to?: string }>; sicDescription?: string; stateOfIncorporation?: string };
  const tickers = (record.tickers || []).map((value) => String(value).toUpperCase());
  // The search result is only a candidate: the registrant's own record must list the ticker.
  if (!tickers.includes(symbol) || !record.name) return null;
  return { cik: cik10(record.cik || match._id), name: String(record.name).slice(0, 200), tickers: tickers.slice(0, 12), exchanges: (record.exchanges || []).map(String).slice(0, 12),
    formerNames: (record.formerNames || []).filter((item) => item?.name).slice(0, 20).map((item) => ({ name: String(item.name).slice(0, 200), from: String(item.from || '').slice(0, 10), to: String(item.to || '').slice(0, 10) })),
    ...(record.sicDescription ? { sicDescription: String(record.sicDescription).slice(0, 120) } : {}), ...(record.stateOfIncorporation ? { stateOfIncorporation: String(record.stateOfIncorporation).slice(0, 8) } : {}),
    url: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik10(record.cik || match._id)}`, retrievedAt: now.toISOString() };
}

/** US ticker → FIGI identifiers (OpenFIGI mapping, keyless: low rate, so it runs only on request). */
export async function lookupFigi(symbol: string, fetcher: Fetch = fetch, now = new Date()): Promise<FigiRecord | null> {
  const body = await getJson(fetcher, 'https://api.openfigi.com/v3/mapping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([{ idType: 'TICKER', idValue: symbol, exchCode: 'US' }]) }) as Array<{ data?: Array<Record<string, string>> }>;
  const rows = (body?.[0]?.data || []).filter((row) => String(row.ticker || '').toUpperCase() === symbol);
  const row = rows.find((item) => /Common Stock|ETP|REIT|ADR|Depositary/i.test(String(item.securityType || ''))) || rows[0];
  if (!row?.figi) return null;
  return { figi: row.figi, ...(row.compositeFIGI ? { compositeFigi: row.compositeFIGI } : {}), ...(row.shareClassFIGI ? { shareClassFigi: row.shareClassFIGI } : {}),
    ...(row.securityType ? { securityType: row.securityType } : {}), ...(row.marketSector ? { marketSector: row.marketSector } : {}), ...(row.exchCode ? { exchCode: row.exchCode } : {}),
    ...(row.name ? { name: row.name.slice(0, 200) } : {}), retrievedAt: now.toISOString() };
}

/** Looks both up and writes them onto the existing canonical issuer and instrument records. Records are never created
 * here: the issuer exists once the company profile was saved to Memory or a filing was read (retainRegistrantIssuer), the
 * instrument once the symbol was. */
export async function applyPublicIdentifiers(store: Pick<IntelRuntimeStore, 'getWorldMemoryObject' | 'upsertWorldMemoryObject'>, rawSymbol: string, options: { issuerId?: string | null; instrumentId?: string | null; fetcher?: Fetch; now?: Date } = {}): Promise<PublicIdentifierResult> {
  const symbol = rawSymbol.trim().toUpperCase();
  if (!/^[A-Z0-9.^=-]{1,24}$/.test(symbol)) throw Object.assign(Error('Choose a valid market symbol.'), { statusCode: 400 });
  const fetcher = options.fetcher || fetch, now = options.now || new Date(), notes: string[] = [];
  const [sec, figi] = await Promise.allSettled([lookupSecRegistration(symbol, fetcher, now), lookupFigi(symbol, fetcher, now)]);
  const registration = sec.status === 'fulfilled' ? sec.value : null, figiRecord = figi.status === 'fulfilled' ? figi.value : null;
  const secNote = sec.status === 'rejected' ? `SEC EDGAR could not be reached (${(sec.reason as Error)?.message || 'error'}).` : registration ? undefined : `SEC EDGAR lists no registrant with the ticker ${symbol} (funds, indexes and non-US listings usually have none).`;
  const figiNote = figi.status === 'rejected' ? `OpenFIGI could not be reached (${(figi.reason as Error)?.message || 'error'}).` : figiRecord ? undefined : `OpenFIGI has no US listing for ${symbol}.`;
  // The caller resolves the canonical issuer and instrument IDs (issuerRoute reads them by canonical key).
  const issuer = options.issuerId ? store.getWorldMemoryObject(options.issuerId) : null, instrument = options.instrumentId ? store.getWorldMemoryObject(options.instrumentId) : null;
  const saved = { issuer: false, instrument: false };
  if (registration && issuer) {
    const sameName = registration.name.toLowerCase().replace(/[^a-z0-9]/g, '') === issuer.displayLabel.toLowerCase().replace(/[^a-z0-9]/g, '');
    store.upsertWorldMemoryObject({ ...issuer, identifiers: { ...issuer.identifiers, cik: registration.cik },
      metadata: { ...issuer.metadata, secRegistration: registration, identifierSources: { ...(issuer.metadata.identifierSources as Record<string, unknown> || {}), cik: { source: 'SEC EDGAR submissions', url: registration.url, retrievedAt: registration.retrievedAt } } } });
    saved.issuer = true;
    if (!sameName) notes.push(`SEC registrant name "${registration.name}" differs from the provider's "${issuer.displayLabel}"; both are kept.`);
  } else if (registration) notes.push(`Found SEC CIK ${registration.cik} for ${registration.name}, but no issuer record exists yet: save the company profile to Memory first.`);
  if (figiRecord && instrument) {
    store.upsertWorldMemoryObject({ ...instrument, identifiers: { ...instrument.identifiers, figi: figiRecord.figi, ...(figiRecord.compositeFigi ? { compositeFigi: figiRecord.compositeFigi } : {}), ...(figiRecord.shareClassFigi ? { shareClassFigi: figiRecord.shareClassFigi } : {}) },
      metadata: { ...instrument.metadata, figiRecord, identifierSources: { ...(instrument.metadata.identifierSources as Record<string, unknown> || {}), figi: { source: 'OpenFIGI mapping', url: 'https://www.openfigi.com/', retrievedAt: figiRecord.retrievedAt } } } });
    saved.instrument = true;
  } else if (figiRecord) notes.push(`Found FIGI ${figiRecord.figi}, but no instrument record exists yet for ${symbol}.`);
  notes.push('ISIN and CUSIP are licensed identifiers with no free public source, so they are not shown. Ticker history is not published; the SEC record lists former registrant names.');
  return { symbol, sec: registration, ...(secNote ? { secNote } : {}), figi: figiRecord, ...(figiNote ? { figiNote } : {}), saved, notes };
}


/** The issuer record of a company whose profile was never opened, from the SEC's own registration: its name, its number and
 * the ticker it lists. Ask AI and market rules read filings by symbol, and before 26 Dec 2026 they failed until the person
 * had opened that company in Stock Desk once. The record has the same key as the profile's, so the profile revises it. */
export function retainRegistrantIssuer(store: IntelRuntimeStore, symbol: string, registration: SecRegistration, instrumentId?: string | null) {
  const id = `sec-registration:${registration.cik}:${symbol}`, words = `${registration.name} is registered with the SEC under CIK ${registration.cik} and lists the ticker ${symbol}.`;
  const ingress = store.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: id, producerId: 'stock-filings-intake', originClass: 'raw_observation',
    packet: { id, title: `SEC registration · ${registration.name}`, sourceApp: 'stock-desk', sourceKind: 'market_context', scopeKey: 'stock-desk', sensitivity: 'public',
      text: [words, registration.exchanges.length ? `Exchanges: ${registration.exchanges.join(', ')}.` : '', registration.sicDescription ? `Industry: ${registration.sicDescription}.` : '', registration.formerNames.length ? `Former names: ${registration.formerNames.map(item => `${item.name} (${item.from} to ${item.to})`).join('; ')}.` : '', registration.url].filter(Boolean).join('\n'),
      tags: ['stock-desk', 'sec-filings'], labels: ['Regulatory filings', 'Source observation'],
      metadata: { schemaVersion: 1, basis: 'sec_registration', cik: registration.cik, symbol, url: registration.url, retrievedAt: registration.retrievedAt, provenance: { source: 'SEC EDGAR submissions', licence: 'public-domain' } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'possible' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('The SEC registration did not receive a Memory source receipt.');
  const saved = store.commitWorldMemoryPromotionBatch({ producerId: 'stock-filings-project', originSourceId: sourceId, idempotencyKey: 'market-issuer:' + id,
    objects: [{ clientRef: 'issuer', object: { canonicalKey: 'market-issuer:stock-desk:' + symbol, kind: 'entity', subtype: 'organization', displayLabel: registration.name.slice(0, 220),
      description: words, identifiers: { cik: registration.cik, providerIssuerSymbol: 'stock-desk:' + symbol }, epistemicClass: 'source_observation', sensitivity: 'public',
      metadata: { sourceApp: 'stock-desk', symbol, identityBasis: 'sec_registration', secRegistration: registration, identifierSources: { cik: { source: 'SEC EDGAR submissions', url: registration.url, retrievedAt: registration.retrievedAt } } } } }],
    relations: instrumentId ? [{ clientRef: 'issuer-for:' + symbol, sourceRef: instrumentId, targetRef: 'issuer', relation: { relationType: 'issued_by', description: words, evidence: [{ text: words }], metadata: { basis: 'regulatory_filing', sourceApp: 'stock-desk' } } }] : [] }, { clientSubmission: false });
  return saved.objects[0].object.id;
}
