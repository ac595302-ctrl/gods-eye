import { readPriceBars, isGeneratedHistory } from './candleEvidence';
type RecordValue = Record<string, any>;
const object = (value: unknown): RecordValue =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as RecordValue)
    : {};
/** Readable bounded observations; raw source packets remain immutable. No synthesized prices. */
export function marketEvidenceView(
  endpoint: string,
  symbols: string[],
  payload: unknown,
  maxQuotes=8,
) {
  if(isGeneratedHistory(object(payload)))return {title:'Unavailable price history',kind:'Legacy generated fallback · excluded from observations',quotes:[],history:[],observationCount:0,sourceRows:[],historySampling:'No actual source observations'};
  const data = object(payload),
    quoteRows: RecordValue[] = Object.entries(data)
      .filter(([, v]) => typeof object(v).c === "number")
      .filter(([symbol])=>symbols.includes(symbol))
      .slice(0,32)
      .map(([symbol, value]) => ({ symbol, ...object(value) }));
  if (typeof data.c === "number")
    quoteRows.unshift({ symbol: symbols[0] || data.symbol, ...data });
  const rows = quoteRows.map((row) => ({
    symbol: row.symbol,
    name: row.name || null,
    price: row.c,
    changePercent: row.dp ?? null,
    currency: row.currency || null,
    provider: row.attribution || row.provider || row.source || null,
    quality: row.sourceQuality || null,
    observedAt: Number.isSafeInteger(row.marketTimestamp) ? row.marketTimestamp : null,
    delayed: row.delayed, stale: row.stale,
    volume: row.v ?? null,
  }));
  // The retained packet may contain years of minute bars. Rendering stays capped below.
  const candles = readPriceBars(data, 100_000).rows;
  // Uniformly sample actual points including both endpoints; never invent interpolated bars.
  const history =
    candles.length <= 64
      ? candles
      : Array.from(
          { length: 64 },
          (_, i) => candles[Math.round((i * (candles.length - 1)) / 63)],
        );
  const path = endpoint.split("?")[0],
    label = path.startsWith("/stock-desk/peers/")
      ? "Peer quotes"
      : path.includes("chart")
      ? "Price history"
      : path.includes("quotes") || path.endsWith("/quote")
        ? "Quote observations"
        : path.includes("macro")
          ? "Macro observations"
          : path.includes("quiver")
            ? "Public disclosures"
            : path.includes("calendar")
              ? "Market calendar"
              : path.includes("analysis") || path.includes("analyses")
                ? "Analyst observations"
                : path.includes("opensecrets")
                  ? "Money-in-politics updates"
                  : path === "/news"
                    ? "Market news"
                : path.includes("flow")
                  ? "Market flow"
                  : "Market source observations";
  return {
    title: label + (symbols.length ? " · " + symbols.slice(0,8).join(", ") : ""),
    kind: label,
    quotes: rows.slice(0,Math.min(32,maxQuotes)),
    quoteCount: rows.length,
    history,
    observationCount:
      candles.length || rows.length || data.rows?.length || null,
    historySampling:
      candles.length > 64
        ? "64 actual observations sampled from " + candles.length + " bars"
        : "All retained bars in preview",
    sourceRows: Array.isArray(data.rows) ? data.rows.slice(0, 8) : undefined,
  };
}
