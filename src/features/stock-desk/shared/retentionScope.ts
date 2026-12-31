/** Only the mounted Stock Desk's public data reads participate in local retention. */
export const MARKET_READ_ENDPOINT =
  /^\/(?:alco\/(?:market\/(?:quote|quotes)|analysis|flow|alt-data|screener|level2|strategy-experiment|valuation-inputs)|profile|chart|market-movers|analysis|analyses|flow|flows|news|calendar\/(?:earnings(?:\/watched)?|ipo)|stock-desk\/peers\/[A-Z0-9.\-^=]{1,24}|alt\/(?:usaspending|reddit|sec|itunes|wikipedia|uspto|macro|yield-curve|fx-reference|economic-calendar|quiver)|opensecrets\/(?:entity|feed))(?:\?|$)/;
/** A read up to this size is kept inline, as before. */
export const MARKET_READ_INLINE_BYTES = 250_000;
/** A larger read, up to this size, is kept complete as a multipart original under its Memory source (18 Dec 2026). */
export const MARKET_READ_MAX_BYTES = 4 * 1024 * 1024;
