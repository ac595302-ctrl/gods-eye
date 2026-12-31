import type { Express } from 'express';
import type { StatedDividend } from '../shared/portfolioWhatIf';

/** Stated dividends of the symbols in a portfolio, from the provider's batch quote (one request for 50 symbols). Values
 * are kept for twelve hours. A symbol whose quote has no dividend field comes back as null, which is not "pays none". */
const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/, MOST = 100, KEPT_MS = 12 * 3600_000;
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

/** The provider's units, as its quote contract states them: `dividendRate` and `trailingAnnualDividendRate` are money for
 * one share in a year, `dividendYield` is a percent number, `trailingAnnualDividendYield` is a ratio. The coming year's
 * rate stands before the past year's. */
export function statedDividend(raw: unknown): StatedDividend | null {
  const quote = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, currency = typeof quote.currency === 'string' ? { currency: quote.currency.toUpperCase() } : {};
  const forward = finite(quote.dividendRate), forwardYield = finite(quote.dividendYield), past = finite(quote.trailingAnnualDividendRate), pastYield = finite(quote.trailingAnnualDividendYield);
  if (forward !== undefined) return { perShare: forward, basis: 'forward', ...currency };
  // A fund's quote can carry a past-year amount of 0 beside a real yield; the yield then stands.
  if (forwardYield !== undefined && !(past !== undefined && past > 0)) return { yieldPercent: forwardYield, basis: 'forward', ...currency };
  if (past !== undefined && (past > 0 || !pastYield)) return { perShare: past, basis: 'last-year', ...currency };
  return pastYield !== undefined ? { yieldPercent: pastYield * 100, basis: 'last-year', ...currency } : null;
}

export class DividendReader {
  private kept = new Map<string, { at: number; value: StatedDividend | null }>();
  constructor(private quotes: (symbols: string[], signal: AbortSignal) => Promise<unknown>, private now: () => number = Date.now) {}
  async read(symbols: string[], signal: AbortSignal) {
    const at = this.now(), due = symbols.filter((symbol) => { const kept = this.kept.get(symbol); return !kept || at - kept.at >= KEPT_MS; });
    for (let index = 0; index < due.length; index += 50) {
      const batch = due.slice(index, index + 50), reply = await this.quotes(batch, signal); signal.throwIfAborted();
      const rows = new Map((Array.isArray(reply) ? reply : [reply]).filter(Boolean).map((row) => [String((row as { symbol?: unknown }).symbol || '').toUpperCase(), statedDividend(row)]));
      for (const symbol of batch) { this.kept.delete(symbol); this.kept.set(symbol, { at, value: rows.get(symbol) ?? null }); }
    }
    const dividends = Object.fromEntries(symbols.map((symbol) => [symbol, this.kept.get(symbol)?.value ?? null]));
    while (this.kept.size > 600) this.kept.delete(this.kept.keys().next().value!);
    return { dividends, source: 'Yahoo Finance', readAt: new Date(at).toISOString() };
  }
}
export const dividendSymbols = (raw: unknown) => [...new Set(String(raw || '').split(',').map((item) => item.trim().toUpperCase()).filter((item) => SYMBOL.test(item)))].slice(0, MOST);
export function registerDividendRoute(app: Pick<Express, 'get'>, reader: DividendReader, lifetime: (req: never, res: never) => { signal: AbortSignal; dispose(): void }) {
  app.get('/api/stock-desk/dividends', async (req, res) => {
    const symbols = dividendSymbols(req.query.symbols); if (!symbols.length) { res.status(400).json({ error: 'Choose at least one valid market symbol.' }); return; }
    const owner = lifetime(req as never, res as never);
    try { const value = await reader.read(symbols, owner.signal); if (!owner.signal.aborted) res.json(value); }
    catch { if (!owner.signal.aborted) res.status(503).json({ error: 'The dividend source did not answer. Try again.' }); }
    finally { owner.dispose(); }
  });
}
