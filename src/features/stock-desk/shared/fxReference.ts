/** FX reference rates (adaptation plan §4 #15): the European Central Bank's daily reference rates (public, about 16:00
 * CET each business day) read through Frankfurter, an open-source service that republishes them. They are reference
 * rates, not tradable quotes; the cross of two currencies is calculated from their rates against the US dollar. */
export const FX_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'CNY'] as const;
export type FxCurrency = typeof FX_CURRENCIES[number];
export type FxReferenceSnapshot = {
  date: string; previousDate: string | null; currencies: FxCurrency[];
  /** Units of each currency per one US dollar, on `date` and on the previous published day. */
  perUsd: Record<string, number>; previousPerUsd: Record<string, number> | null;
  source: string; licence: string; note: string; retrievedAt: string;
};

/** The last two published days from a Frankfurter time series response ({ rates: { day: { code: rate } } }). */
export function fxSnapshotFromSeries(body: unknown, retrievedAt = new Date().toISOString()): FxReferenceSnapshot {
  const rates = body && typeof body === 'object' && (body as { rates?: unknown }).rates && typeof (body as { rates: unknown }).rates === 'object' ? (body as { rates: Record<string, unknown> }).rates : {};
  const days = Object.keys(rates).filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)).sort();
  const read = (day: string) => {
    const row = rates[day] && typeof rates[day] === 'object' ? rates[day] as Record<string, unknown> : {};
    const out: Record<string, number> = { USD: 1 };
    for (const code of FX_CURRENCIES) if (code !== 'USD') { const value = Number(row[code]); if (Number.isFinite(value) && value > 0) out[code] = value; }
    return out;
  };
  const latest = days.at(-1);
  if (!latest) throw Error('The reference-rate source returned no published day.');
  const perUsd = read(latest), previous = days.length > 1 ? days[days.length - 2] : null;
  const currencies = FX_CURRENCIES.filter((code) => perUsd[code] !== undefined);
  if (currencies.length < 3) throw Error('The reference-rate source returned too few currencies.');
  return { date: latest, previousDate: previous, currencies, perUsd, previousPerUsd: previous ? read(previous) : null,
    source: 'European Central Bank reference rates via Frankfurter', licence: 'ECB public reference rates',
    note: 'Reference rates published once each business day, about 16:00 CET; not tradable quotes.', retrievedAt };
}

/** Units of `quote` per one `base`, and its change since the previous published day (%), from the dollar rates. */
export function fxCross(snapshot: Pick<FxReferenceSnapshot, 'perUsd' | 'previousPerUsd'>, base: string, quote: string) {
  const rate = (table: Record<string, number> | null) => table && table[base] && table[quote] ? table[quote] / table[base] : undefined;
  const now = rate(snapshot.perUsd), before = rate(snapshot.previousPerUsd);
  return { rate: now, changePct: now !== undefined && before ? ((now / before) - 1) * 100 : undefined };
}
