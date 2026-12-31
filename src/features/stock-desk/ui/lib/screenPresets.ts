import type { AlcoScreenerFilters } from "./api";
export const SCREEN_PRESETS: Array<{
  name: string;
  description: string;
  filters: AlcoScreenerFilters;
}> = [
  {
    name: "Value technology",
    description:
      "Technology · P/E ≤24, P/B ≤3, or yield ≥2% · analyst target upside at least 10%",
    filters: { sector: "technology", valuation: "value", analyst: "upside" },
  },
  {
    name: "Active small caps",
    description: "Small cap · biotechnology · volume at least one million",
    filters: {
      marketCap: "small",
      industry: "biotechnology",
      volume: "over1m",
    },
  },
  {
    name: "Dividend income",
    description: "Yield at least 4% · P/E ≤24, P/B ≤3, or yield ≥2%",
    filters: { dividend: "over4", valuation: "value" },
  },
  {
    name: "High short interest",
    description: "Reported short float at least 8% · descending short float",
    filters: {
      ownership: "highShortFloat",
      sortBy: "shortFloat",
      sortDir: "desc",
    },
  },
  {
    name: "Near semiconductor lows",
    description: "Semiconductors · within 12% of the source 52-week low",
    filters: { industry: "semiconductors", performance: "nearLow" },
  },
  {
    name: "Active Nasdaq gainers",
    description: "Nasdaq · positive daily change · volume at least one million",
    filters: {
      exchange: "nasdaq",
      performance: "gainers",
      volume: "over1m",
      sortBy: "volume",
      sortDir: "desc",
    },
  },
];
