/** A company's peer table (F-331). Peers are the symbols the provider relates to this one plus peers the operator
 * adds; the provider's relation is "related", not a verified same-industry list, and the view says so. Every value in
 * the table comes from one batched quote read and keeps its own currency: nothing is converted, ranked or filled in.
 * The company profile gives the stated industry and sector and the officers the provider lists (name and title only).
 * Reads are bounded and kept: related symbols and the profile for a day, quotes for ten minutes. */
import { providerDisplayName } from '../shared/providerName';

export type PeerQuote = {
  symbol: string; name: string; currency?: string; exchange?: string; quoteType?: string;
  price?: number; changePercent?: number; marketCap?: number; trailingPE?: number; forwardPE?: number; priceToBook?: number;
};
export type CompanyOfficer = { name: string; title: string };
export type CompanyPeers = {
  symbol: string; related: string[]; added: string[]; rows: PeerQuote[]; missing: string[];
  profile: { industry?: string; sector?: string; officers: CompanyOfficer[] } | null;
  source: string; retrievedAt: string;
};
export type PeerReaders = {
  related(symbol: string, signal: AbortSignal): Promise<unknown>;
  quotes(symbols: string[], signal: AbortSignal): Promise<unknown>;
  profile(symbol: string, signal: AbortSignal): Promise<unknown>;
};

export const PEER_LIMIT = 12, RELATED_LIMIT = 6, OFFICER_LIMIT = 8;
const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
const SOURCE = 'Yahoo Finance';

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined;
const finite = (value: unknown) => {
  const raw = typeof value === 'number' ? value : typeof record(value).raw === 'number' ? record(value).raw as number : NaN;
  return Number.isFinite(raw) ? raw : undefined;
};

export function peerSymbol(raw: unknown) {
  const symbol = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return SYMBOL.test(symbol) ? symbol : null;
}
/** Operator-added peers from a request: valid, once each, never the company itself, at most twelve. */
export function addedPeers(raw: unknown, symbol: string): string[] {
  if (typeof raw !== 'string') return [];
  return [...new Set(raw.split(',').map(peerSymbol).filter((value): value is string => Boolean(value) && value !== symbol))].slice(0, PEER_LIMIT);
}
export function relatedSymbols(reply: unknown, symbol: string): string[] {
  const list = Array.isArray(record(reply).recommendedSymbols) ? record(reply).recommendedSymbols as unknown[] : [];
  return [...new Set(list.map(item => peerSymbol(record(item).symbol)).filter((value): value is string => Boolean(value) && value !== symbol))].slice(0, RELATED_LIMIT);
}
/** One row from a provider quote. The day's change is the provider's percent figure, as its quote contract states. */
export function peerQuote(raw: unknown): PeerQuote | null {
  const quote = record(raw), symbol = peerSymbol(quote.symbol);
  if (!symbol) return null;
  const row: PeerQuote = { symbol, name: providerDisplayName(quote.shortName, quote.longName, symbol) };
  const currency = text(quote.currency), exchange = text(quote.fullExchangeName) || text(quote.exchange), quoteType = text(quote.quoteType);
  if (currency) row.currency = currency.toUpperCase();
  if (exchange) row.exchange = exchange;
  if (quoteType) row.quoteType = quoteType;
  const numbers: Array<[keyof PeerQuote, unknown]> = [['price', quote.regularMarketPrice], ['changePercent', quote.regularMarketChangePercent], ['marketCap', quote.marketCap], ['trailingPE', quote.trailingPE], ['forwardPE', quote.forwardPE], ['priceToBook', quote.priceToBook]];
  for (const [key, value] of numbers) { const number = finite(value); if (number !== undefined) (row as Record<string, unknown>)[key] = number; }
  return row;
}
export function companyProfile(raw: unknown): CompanyPeers['profile'] {
  const profile = record(record(raw).assetProfile);
  if (!Object.keys(profile).length) return null;
  const officers = (Array.isArray(profile.companyOfficers) ? profile.companyOfficers : [])
    .map(item => ({ name: text(record(item).name), title: text(record(item).title) }))
    .filter((item): item is CompanyOfficer => Boolean(item.name && item.title)).slice(0, OFFICER_LIMIT);
  const industry = text(profile.industry), sector = text(profile.sector);
  return { ...(industry ? { industry } : {}), ...(sector ? { sector } : {}), officers };
}

type Kept<T> = { at: number; value: T };
class Shelf<T> {
  private kept = new Map<string, Kept<T>>();
  constructor(private ttl: number, private max = 200) {}
  get(key: string, now: number) { const kept = this.kept.get(key); return kept && now - kept.at < this.ttl ? kept : undefined; }
  set(key: string, value: T, now: number) { this.kept.delete(key); this.kept.set(key, { at: now, value }); while (this.kept.size > this.max) this.kept.delete(this.kept.keys().next().value!); }
}

export class CompanyPeersReader {
  private related = new Shelf<string[]>(24 * 3600_000);
  private profiles = new Shelf<CompanyPeers['profile']>(24 * 3600_000);
  private quotes = new Shelf<PeerQuote | null>(10 * 60_000, 600);
  constructor(private readers: PeerReaders, private now: () => Date = () => new Date()) {}

  async read(symbol: string, added: string[], signal: AbortSignal): Promise<CompanyPeers> {
    const now = this.now(), at = now.getTime();
    // A failed related or profile read leaves that part empty; the table still shows the company and added peers.
    const [related, profile] = await Promise.all([
      this.kept(this.related, symbol, at, async () => relatedSymbols(await this.readers.related(symbol, signal), symbol), []),
      this.kept(this.profiles, symbol, at, async () => companyProfile(await this.readers.profile(symbol, signal)), null),
    ]);
    signal.throwIfAborted();
    const wanted = [...new Set([symbol, ...related, ...added])].slice(0, 1 + PEER_LIMIT + RELATED_LIMIT);
    const due = wanted.filter(item => !this.quotes.get(item, at));
    if (due.length) {
      const reply = await this.readers.quotes(due, signal);
      signal.throwIfAborted();
      const rows = new Map((Array.isArray(reply) ? reply : [reply]).map(peerQuote).filter((row): row is PeerQuote => Boolean(row)).map(row => [row.symbol, row]));
      for (const item of due) this.quotes.set(item, rows.get(item) || null, at);
    }
    const rows: PeerQuote[] = [], missing: string[] = [];
    for (const item of wanted) { const row = this.quotes.get(item, at)?.value; if (row) rows.push(row); else missing.push(item); }
    return { symbol, related, added: added.filter(item => !related.includes(item)), rows, missing, profile, source: SOURCE, retrievedAt: now.toISOString() };
  }

  private async kept<T>(shelf: Shelf<T>, key: string, at: number, read: () => Promise<T>, empty: T): Promise<T> {
    const kept = shelf.get(key, at);
    if (kept) return kept.value;
    try { const value = await read(); shelf.set(key, value, at); return value; }
    catch { return empty; }
  }
}
