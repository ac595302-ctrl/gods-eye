/** A read-time view of retained reporting, not a measurement of events or risk. */
export type RegionalArea = 'north-america' | 'latin-america' | 'europe' | 'middle-east' | 'africa' | 'asia-pacific';

export type RegionalPlace = {
  label: string;
  lat: number;
  lng: number;
  precision: 'city' | 'coordinates';
  /** A place mentioned by this publication; not a confirmed event location. */
  basis: 'source-supported-place-mention';
};

export type RegionalSource = {
  articleId: string;
  revisionId: string;
  recordId: string;
  title: string;
  publisher: string;
  url: string;
  publishedAt: string;
  place?: RegionalPlace;
};

export type RegionalActivityRegion = {
  id: RegionalArea;
  label: string;
  articles: number;
  publishers: string[];
  publisherCount: number;
  /** Fraction of located publications in this 24-hour sample, from zero to one. */
  share: number;
  /** Four consecutive six-hour publication windows, oldest first. */
  trend: Array<{ start: string; end: string; count: number }>;
  /** Mean daily publications in the prior seven days, only with an adequate sampled archive. */
  baseline: { average24h: number; days: 7; articles: number } | null;
  changePercent: number | null;
  latest: RegionalSource[];
  /** A named place mentioned in one of this region's publications, if precise enough to focus. */
  topPlace?: RegionalPlace & { articleId: string; revisionId: string };
};

export type RegionalActivity = {
  version: 1;
  asOf: string;
  windowStart: string;
  scope: {
    sampleLimit: number;
    dayTruncated: boolean;
    historicalTruncated: boolean;
    locatedArticles: number;
    note: string;
  };
  regions: RegionalActivityRegion[];
};
