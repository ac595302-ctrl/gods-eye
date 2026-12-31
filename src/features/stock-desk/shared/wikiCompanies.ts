/** Curated page identity, not a ticker-title guess. Unknown mappings stay unavailable. */
export const COMPANY_WIKIPEDIA_PAGES: Record<string, string> = {
  NVDA: "Nvidia",
  TSLA: "Tesla,_Inc.",
  AAPL: "Apple_Inc.",
  AMD: "Advanced_Micro_Devices",
  MSFT: "Microsoft",
  AMZN: "Amazon_(company)",
  META: "Meta_Platforms",
  GOOG: "Alphabet_Inc.",
  GOOGL: "Alphabet_Inc.",
  NFLX: "Netflix",
  INTC: "Intel",
  ORCL: "Oracle_Corporation",
  CRM: "Salesforce",
  AVGO: "Broadcom",
};
export function companyWikipediaPage(symbol: string) {
  return COMPANY_WIKIPEDIA_PAGES[symbol.toUpperCase()] || null;
}
